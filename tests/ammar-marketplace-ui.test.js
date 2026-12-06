const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname,'../ammar-marketplace-ui.js'),'utf8');
function setup() {
  const seen = []; const notices=[];
  const elements = {txStatus:{textContent:''},'price-3':{value:'0.02'}};
  const document={
    getElementById:id=>elements[id]||null,
    querySelectorAll:()=>[]
  };
  class Bridge {
    constructor(options){ this.account='0x1111111111111111111111111111111111111111';this.options=options; }
    async connect(){ return this.account; }
    async checkContract(){ return true; }
    async read(){ return []; }
    static errorMessage(e){ return e.message; }
  }
  class Adapter {
    constructor(w,cfg){ this.cfg=cfg;seen.push({action:'created',direct:cfg.directListing}); }
    async list(id,p){seen.push({action:'list',id,p});return {status:true};}
    async buy(id){seen.push({action:'buy',id});return {status:true};}
    async cancel(id){seen.push({action:'cancel',id});return {status:true};}
  }
  const contract={methods:{},options:{address:'0x123'}};
  for (const fn of ['listZombie','cancelListing','buyZombie','listings','zombieToOwner','getActiveListings']) contract.methods[fn]=()=>({});
  const win={ethereum:{},web3:{},userAccount:'0x1111111111111111111111111111111111111111',
    CryptoZombiesWalletBridge:Bridge,CryptoZombiesMarketAdapter:Adapter,
    loadMarketplace:async()=>notices.push('load'),getZombiesByOwner:async()=>[],
    displayZombies:async()=>notices.push('display'),updateWalletDisplay:async()=>notices.push('wallet')};
  const ctx={window:win,document,console};vm.runInNewContext(source,ctx);
  return {win,contract,seen,elements,notices};
}
test('UI integration initializes with the actual shared NFT/marketplace contract and bypasses approval',async()=>{
  const x=setup();assert.equal(await x.win.AmmarNFTIntegration.initialize({contract:x.contract}),true);
  assert.deepEqual(x.seen,[{action:'created',direct:true}]);
});
test('UI integration delegates list, cancel, and buy without trusting an HTML purchase quote',async()=>{
  const x=setup();await x.win.AmmarNFTIntegration.initialize({contract:x.contract});
  await x.win.AmmarNFTIntegration.listZombieForSale(3);
  await x.win.AmmarNFTIntegration.cancelListing(3);
  await x.win.AmmarNFTIntegration.buyZombie(3,'99999999');
  assert.deepEqual(x.seen.slice(1),[
    {action:'list',id:3,p:'0.02'},{action:'cancel',id:3},{action:'buy',id:3}
  ]);
});
