const test = require('node:test');
const assert = require('node:assert/strict');
const WalletBridge = require('../wallet-bridge.js');
const MarketAdapter = require('../marketplace-adapter.js');
const account = '0x1111111111111111111111111111111111111111';
const another = '0x2222222222222222222222222222222222222222';
function makeProvider() {
  return {on:()=>{},request:async({method})=>{
    if (method==='eth_requestAccounts'||method==='eth_accounts') return [account];
    if (method==='eth_chainId') return '0x1691';
    throw Error(method);
  }};
}
function makeMarket({owner=account,seller=another,active=true,price='12000000000000000'}={}) {
  const sent=[];const calls=[];
  function method(name, action) {
    return (...args) => {
      calls.push([name,...args]);
      return {call: async()=>action(),send: opts=>{
        sent.push({name,args,opts});
        const p=Promise.resolve({status:true,transactionHash:'0xabc'});
        p.on=()=>p;
        return p;
      }};
    };
  }
  const contract={options:{address:'0x3333333333333333333333333333333333333333'},methods:{
    zombieToOwner:method('zombieToOwner',()=>owner),
    listings:method('listings',()=>({seller,active,price})),
    listZombie:method('listZombie',()=>null),
    buyZombie:method('buyZombie',()=>null),
    cancelListing:method('cancelListing',()=>null)
  }};
  return {contract,sent,calls};
}
async function createFixture(options){
  const x=makeMarket(options);
  const bridge=new WalletBridge({provider:makeProvider(),web3:{utils:{toWei:v=>({"0.02":"20000000000000000"})[v]}}});
  await bridge.connect();
  const refresh=[];
  const adapter=new MarketAdapter(bridge,{nftContract:x.contract,marketContract:x.contract,directListing:true,
    methods:{
      list:{name:'listZombie',args:({tokenId,priceWei})=>[tokenId,priceWei]},
      quote:{name:'listings',args:({listingId})=>[listingId],priceWei:l=>l.price,isActive:l=>l.active},
      buy:{name:'buyZombie',args:({listingId})=>[listingId],payable:true},
      cancel:{name:'cancelListing',args:({listingId})=>[listingId]}
    }, afterAction:async(action,id)=>refresh.push([action,id])});
  return {...x,bridge,adapter,refresh};
}
test('actual ZombieMarketplace listZombie does not prompt for unnecessary ERC-721 approval',async()=>{
  const x=await createFixture();
  const r=await x.adapter.list('3','0.02');
  assert.equal(r.status,true);
  assert.deepEqual(x.sent[0],{name:'listZombie',args:['3','20000000000000000'],opts:{from:account}});
  assert.equal(x.sent.length,1);
  assert.deepEqual(x.refresh,[['list','3']]);
});
test('cannot list a zombie owned by another wallet',async()=>{
  const x=await createFixture({owner:another});
  await assert.rejects(x.adapter.list('3','0.02'),/Only the zombie owner/);
  assert.equal(x.sent.length,0);
});
test('actual listings(zombieId) is quoted on-chain and exact Wei is sent',async()=>{
  const x=await createFixture({price:'9700000000000000'});
  const r=await x.adapter.buy('9');
  assert.equal(r.status,true);
  assert.equal(x.sent[0].name,'buyZombie');
  assert.equal(x.sent[0].opts.value,'9700000000000000');
  assert.ok(x.calls.some(x=>x[0]==='listings'&&x[1]==='9'));
  assert.deepEqual(x.refresh,[['buy','9']]);
});
test('cannot buy from your own listing',async()=>{
  const x=await createFixture({seller:account});
  await assert.rejects(x.adapter.buy('9'),/cannot buy your own/);
  assert.equal(x.sent.length,0);
});
test('cancelListing checks seller and calls actual contract method',async()=>{
  const x=await createFixture({seller:account});
  const r=await x.adapter.cancel('8');
  assert.equal(r.status,true);
  assert.equal(x.sent[0].name,'cancelListing');
  assert.deepEqual(x.refresh,[['cancel','8']]);
});
test('inactive listing cannot be purchased',async()=>{
  const x=await createFixture({active:false});
  await assert.rejects(x.adapter.buy('9'),/not currently listed/);
  assert.equal(x.sent.length,0);
});
