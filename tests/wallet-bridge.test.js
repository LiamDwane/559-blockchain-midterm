const test = require('node:test');
const assert = require('node:assert/strict');
const WalletBridge = require('../wallet-bridge.js');

function createProvider(overrides = {}) {
  const handlers = {};
  const provider = {
    request: async ({ method }) => {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return ['0xAbc0000000000000000000000000000000000000'];
      if (method === 'eth_chainId') return '0x1691'; // 5777
      throw new Error('Unexpected RPC: ' + method);
    },
    on: (name, fn) => { handlers[name] = fn; }, handlers
  };
  return Object.assign(provider, overrides);
}
function createContract(receipt = { status: true, transactionHash: '0x123456789abcdef' }) {
  let sends = 0;
  let sentFrom;
  const contract = { methods: { create: () => ({ send: (options) => {
    sends++; sentFrom = options.from;
    const p = Promise.resolve(receipt);
    p.on = (name, cb) => { if (name === 'transactionHash') queueMicrotask(() => cb('0x123456789')); return p; };
    return p;
  } }) } };
  return { contract, get sends() { return sends; }, get sentFrom() { return sentFrom; } };
}
test('connect reads wallet account and matching Ganache chain', async () => {
  const w = new WalletBridge({ provider: createProvider(), expectedChainId: 5777 });
  const account = await w.connect();
  assert.match(account, /^0xAbc/); assert.equal(w.chainId, 5777);
});
test('wrong chain is rejected before sending', async () => {
  const w = new WalletBridge({ provider: createProvider(), expectedChainId: 1337 });
  await assert.rejects(w.connect(), /Wrong network/);
});
test('contract transaction sends from connected wallet and reports success', async () => {
  const statuses = [];
  const fake = createContract();
  const w = new WalletBridge({ provider: createProvider(), expectedChainId: 5777, onStatus: s => statuses.push(s.message) });
  await w.connect();
  const receipt = await w.send({ contract: fake.contract, methodName: 'create', label: 'Create zombie' });
  assert.equal(fake.sends, 1); assert.equal(fake.sentFrom, w.account);
  assert.equal(receipt.status, true); assert.ok(statuses.some(s => s.includes('confirmed')));
});
test('duplicate clicks cannot submit a second pending transaction', async () => {
  let resolveTx;
  let sends = 0;
  const pending = new Promise(resolve => { resolveTx = resolve; });
  pending.on = () => pending;
  const contract = { methods: { create: () => ({ send: () => { sends++; return pending; } }) } };
  const w = new WalletBridge({ provider: createProvider(), expectedChainId: 5777 });
  await w.connect();
  const first = w.send({ contract, methodName: 'create' });
  const second = await w.send({ contract, methodName: 'create' });
  assert.equal(second, null);
  // Ensure the first request reaches send and resolves.
  await new Promise(resolve => setImmediate(resolve));
  resolveTx({ status: true }); await first;
  assert.equal(sends, 1);
});
test('reverted receipt is treated as failure and button reenabled', async () => {
  const statuses = []; const fake = createContract({ status: false }); const button = {disabled:false};
  const w = new WalletBridge({ provider: createProvider(), onStatus: s => statuses.push(s) });
  await w.connect();
  const result = await w.send({ contract: fake.contract, methodName: 'create', button });
  assert.equal(result, null); assert.equal(button.disabled, false);
  assert.ok(statuses.some(s => s.type === 'error'));
});
test('wallet account changes trigger callback', async () => {
  const provider = createProvider(); const changed = [];
  const w = new WalletBridge({ provider, onWalletChanged: v => changed.push(v) });
  await w.connect(); provider.handlers.accountsChanged(['0x222']);
  assert.equal(w.account, '0x222'); assert.equal(changed.at(-1).account, '0x222');
});
test('user rejected transaction returns clear message', () => {
  assert.match(WalletBridge.errorMessage({code:4001,message:'User rejected'}), /rejected in MetaMask/);
});
test('verify contract deployment requires non-empty code', async () => {
  const w = new WalletBridge({provider:createProvider(),web3:{eth:{getCode:async()=> '0x'}}});
  await w.connect();
  await assert.rejects(w.checkContract({options:{address:'0xabc'}}), /No contract deployed/);
});
test('approval helper rejects zombie not owned by connected account', async () => {
  const w=new WalletBridge({provider:createProvider()});await w.connect();
  const nft={methods:{ownerOf:()=>({call:async()=> '0xnotowner'}),getApproved:()=>({call:async()=> ''}),approve:()=>({send:()=>{throw Error('should not reach')}})}};
  await assert.rejects(w.approveForMarketplace({nftContract:nft,tokenId:'1',marketplaceAddress:'0xmarket'}),/does not own/);
});
test('transaction remains successful when only UI refresh fails', async () => {
  const statuses = [];
  const fake = createContract();
  const w = new WalletBridge({provider:createProvider(),onStatus:s=>statuses.push(s)});
  await w.connect();
  const result = await w.send({contract:fake.contract,methodName:'create',onSuccess:async()=>{throw Error('UI unavailable')}});
  assert.equal(result.status,true);
  assert.ok(statuses.some(s=>s.type==='warning' && /confirmed/.test(s.message)));
});
