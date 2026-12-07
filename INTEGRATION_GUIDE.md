# Ammar's contribution — CryptoZombies NFT Arena (CPSC 559)

## What this adds

- Connects MetaMask and reads the active account and chain ID.
- Checks that the wallet is on the expected Ganache chain before sending.
- Handles user rejection, contract reverts, missing contracts and low balance with readable messages.
- Prevents duplicate transaction clicks; restores buttons afterward.
- Reports MetaMask approval, Ganache submission and receipt confirmation.
- Includes reusable NFT owner/approval validation before a marketplace listing.
- Adds a configurable marketplace adapter for list/buy/cancel *after* matching the teammate's ABI. Purchase price is read on-chain rather than trusted from HTML.
- Includes mock unit tests that run without a blockchain.
- Includes `wallet-diagnostics.html`, a read-only page for inspecting wallet, chain ID, deployed contract and owned zombie IDs on Ganache.

**Does not modify the team's HTML, CSS, sprites, Solidity, or Truffle setup.**

## 1. Installation (safe, separate files)

Copy `wallet-bridge.js` and `marketplace-adapter.js` into the project's existing web directory (next to `index.html`). Put the scripts **after** Web3.js is loaded, and before your new marketplace button handlers:

```html
<script src="wallet-bridge.js"></script>
<script src="marketplace-adapter.js"></script>
```

Your existing `index.html` already initializes `window.web3`, `cryptoZombies`, and `userAccount`. Add this initialization after those objects are ready (for example, inside `startApp()` after the contract is created), without replacing your teammates' functions:

```js
const walletBridge = new CryptoZombiesWalletBridge({
  provider: window.ethereum,
  web3: window.web3,
  // Set to the chain ID shown in YOUR Ganache instance, e.g. 5777 or 1337.
  expectedChainId: 5777,
  onStatus: ({message, type}) => {
    document.getElementById('txStatus').textContent = message;
  },
  onWalletChanged: ({account}) => {
    userAccount = account;
    if (account && cryptoZombies) getZombiesByOwner(account).then(displayZombies);
  }
});

// Trigger from a user's Connect or marketplace action, not repeatedly on page load.
await walletBridge.connect();
await walletBridge.checkContract(cryptoZombies);
```

If your existing code already connects MetaMask on startup, **do not add a second auto-connect**. Instead, call `walletBridge.connect()` when the user clicks your own Connect button or before the first marketplace transaction. `startApp` is currently synchronous; do not use `await` directly in it unless you make it `async`. Alternatively use `walletBridge.connect().then(() => walletBridge.checkContract(cryptoZombies))`.

## 2. Transaction handling — example

A new marketplace button can use this general pattern:

```js
const receipt = await walletBridge.send({
  contract: marketplaceContract,
  methodName: 'YOUR_REAL_SOLIDITY_METHOD_NAME',
  args: [/* arguments from your ABI */],
  valueWei: undefined, // for payable buy(): use web3.utils.toWei(priceEth,'ether')
  label: 'Buy zombie',
  button: document.querySelector('.buyButton'),
  onSuccess: async () => { /* refresh on-chain listings/ownership */ }
});
if (receipt) console.log('Confirmed transaction:', receipt.transactionHash);
```

**IMPORTANT:** The marketplace may expose `buyZombie`, `purchaseZombie`, `buyItem`, or another method. The function name, parameter order, and whether a payment is required must match your teammate's deployed Solidity contract. Don't invent a function name or a price.

## 3. Marketplace adapter — configure against actual ABI

```js
const marketplaceContract = new web3.eth.Contract(marketplaceAbi, marketplaceAddress);
const market = new CryptoZombiesMarketAdapter(walletBridge, {
  nftContract: cryptoZombies,
  marketContract: marketplaceContract,
  methods: {
    // EXAMPLES ONLY. CHANGE THESE to match Liam's / Noemi's deployed ABI.
    list: {
      name: 'listZombie',
      args: ({tokenId, priceWei}) => [tokenId, priceWei]
    },
    quote: {
      name: 'getListing',
      args: ({listingId}) => [listingId],
      // Adjust to your Solidity listing struct! Example: { price: '...' }.
      priceWei: (listing) => listing.price,
      isActive: (listing) => listing.active === true
    },
    buy: {
      name: 'buyZombie',
      args: ({listingId}) => [listingId],
      payable: true
    },
    cancel: {
      name: 'cancelListing',
      args: ({listingId}) => [listingId]
    }
  }
});

// Only call from explicit button clicks after confirming the live listing price.
// market.list('3', '0.02', document.getElementById('listButton'));
// market.buy('7', document.getElementById('buyButton'));
```

`list()` checks NFT ownership and asks for ERC-721 approval before listing. Contract implementations that use other authorization approaches require updating the adapter. The `buy()` method queries the contract for the listing price (using the configured `quote` getter), so purchase amounts are not taken from stale or edited HTML. The adapter does not imply that payment escrow or ownership transfer is implemented in your Solidity contract.

## 4. Quick unit tests

With Node.js 18+ installed, run from this directory:

```bash
node --test tests/*.test.js
```

Open `wallet-diagnostics.html` with **VS Code Live Server** next to your deployed `cryptozombies_abi.js`, Web3.js and `wallet-bridge.js`. Click Connect to see the active Ganache wallet, network, deployed contract and owned zombie IDs; no state-changing transactions are made.

These use mock provider and contract methods, so they do **not** prove the DApp works on Ganache. Always run the on-chain manual tests below.

## 5. Ganache integration checklist (record screenshots/video)

- [ ] Ganache RPC and chain ID match MetaMask and Truffle.
- [ ] `truffle migrate --reset` generates correct *ZombieOwnership* ABI/address (your team's setup).
- [ ] Wallet A connects; wallet B connects; UI updates after account switch.
- [ ] Existing zombie owner can view their zombie.
- [ ] Listing only works if wallet owns the NFT and has approved marketplace, if required.
- [ ] Listing records correct zombie ID, seller and price (read back from contract).
- [ ] Wallet B buys using test ETH. Confirm **seller paid**, **ownership transferred**, and **listing inactive**.
- [ ] Insufficient payment / canceled MetaMask request shows a readable error.
- [ ] The wrong network blocks transactions.
- [ ] Double-clicking one action does not create two transactions.
- [ ] Disconnect/reconnect does not leave the page claiming the wrong account.
- [ ] A canceled listing cannot be purchased (contract must enforce).
- [ ] The demo is recorded using only test wallets. Never share real wallet secrets or Ganache private keys in recordings or commits.

## 6. Recommended team collaboration

Do NOT overwrite `index.html` or `contracts/*.sol` that teammates have been editing. Commit the new JavaScript files and guide in a new branch. Ask Liam/Noemi to share the actual marketplace contract ABI and the newest frontend (or ZIP), then wire the adapter to the real method names and add buttons to the live UI.

Suggested commit:

```bash
git checkout -b feature/ammar-wallet-integration
git add wallet-bridge.js marketplace-adapter.js wallet-diagnostics.html INTEGRATION_GUIDE.md tests/
git commit -m "Add MetaMask wallet bridge, transaction feedback, marketplace adapter and tests"
```

## 7. Presentation summary (team voice)

"For wallet integration, we connected MetaMask to our Ganache blockchain through Web3.js. We added transaction status updates and validation so users can see when a wallet confirmation is required, when a transaction is pending and when it has succeeded or failed. We also added checks for network consistency, NFT ownership and marketplace approval, and tested different wallet and transaction scenarios. These checks make NFT trading easier to demonstrate and reduce avoidable user errors."

Only describe features as **fully working** once they've passed tests against the deployed final contracts.
