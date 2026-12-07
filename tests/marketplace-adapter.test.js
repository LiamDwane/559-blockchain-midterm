const test = require('node:test');
const assert = require('node:assert/strict');
const WalletBridge = require('../wallet-bridge.js');
const MarketAdapter = require('../marketplace-adapter.js');
const account = '0xAbc0000000000000000000000000000000000000';
function provider() {
  return {request:async({method})=>{
    if(method==='eth_chainId')return '0x1691';
    if(method==='eth_requestAccounts'||method==='eth_accounts')return [account];
    throw Error(method);
  },on:()=>{}};
}
function sendMock(record) {
  const p = Promise.resolve({status:true});p.on=()=>p;
  return (opts)=>{record.push(opts);return p;};
}
test('buy fetches listing price on-chain and uses exact wei value',async()=>{
  const sent=[];
  const market={options:{address:'0xMkt'},methods:{
    getListing:id=>({call:async()=>({price:'1234000000000000',active:true})}),
    buyZombie:id=>({send:sendMock(sent)})
  }};
  const nft={options:{address:'0xNFT'},methods:{}};
  const web3={};const w=new WalletBridge({provider:provider(),web3});await w.connect();
  const adapter=new MarketAdapter(w,{marketContract:market,nftContract:nft,methods:{
    quote:{name:'getListing',args:({listingId})=>[listingId],priceWei:x=>x.price,isActive:x=>x.active},
    buy:{name:'buyZombie',args:({listingId})=>[listingId],payable:true}
  }});
  const receipt=await adapter.buy('4');
  assert.equal(receipt.status,true);assert.equal(sent[0].value,'1234000000000000');
  assert.equal(sent[0].from,account);
});
test('unconfigured on-chain listing quote blocks buying',async()=>{
  const w=new WalletBridge({provider:provider()});await w.connect();
  const market={options:{address:'0xMkt'},methods:{buyZombie:()=>({send:()=>{throw Error('must not send')}})}};
  const adapter=new MarketAdapter(w,{marketContract:market,nftContract:{options:{address:'0xNFT'}},methods:{buy:{name:'buyZombie',args:()=>[],payable:true}}});
  await assert.rejects(adapter.buy('1'),/Configure quote/);
});
