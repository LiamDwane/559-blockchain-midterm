# Ammar's final NFT marketplace wallet integration

This work was built for the team's current `ZombieMarketplace.sol` (Solidity ^0.4.25), which inherits `ZombieOwnership`. It **does not replace** the smart contract, CSS, HTML card layout, battle work, or zombie animations.

## What changed

- Added `wallet-bridge.js` for MetaMask connection, chain verification (when configured), receipt states, readable transaction failures, duplicate-transaction prevention and deployed-bytecode checks.
- Updated `marketplace-adapter.js` to match real Solidity methods: `listZombie(id, priceWei)`, `cancelListing(id)`, `buyZombie(id)` and `listings(id)`.
- This is a **same-contract marketplace**: `listZombie` checks `onlyOwnerOf` itself, so no separate NFT approval transaction is needed.
- Added `ammar-marketplace-ui.js` to connect the existing List, Cancel and Buy buttons to the adapter, refresh UI/balance after confirmed transactions, and validate ownership.
- The purchase amount is always re-read in Wei from `listings(id)` immediately before `buyZombie`; the cached price embedded in the Buy button is not trusted.
- Limited edits to `index.html`: three new script tags, one initialization call, and small wrappers around the three marketplace actions. No other team UI or game code changed.
- Unit tests cover wallet outcomes, contract adaptation and UI delegation. These are mocked tests, not deployed-Ganache proof.

## Apply on Windows (safe)

1. In PowerShell, from `C:\Users\azher\559-blockchain-midterm`, make sure your branch is `feature/ammar-wallet-integration`. Ensure no teammate changes are uncommitted to `index.html`.
2. Extract the package and copy `wallet-bridge.js`, `marketplace-adapter.js`, `ammar-marketplace-ui.js`, `wallet-diagnostics.html`, `tests/`, `index.ammar-ready.html`, `apply-ammar.js`, and this guide next to the project `index.html`. **Do not manually overwrite `index.html`.**
3. Run `node .\apply-ammar.js`. The script checks that `index.html` is exactly the uploaded version, backs it up and makes only the intended changes. It stops safely if a teammate has changed the file.
4. Run `git diff -- index.html` and verify the narrow changes. Run `node --test .\tests\*.test.js` (PowerShell: `node --test (Get-ChildItem .\tests\*.test.js | ForEach-Object FullName)`).
5. Run `node --check .\wallet-bridge.js`, `node --check .\marketplace-adapter.js`, and `node --check .\ammar-marketplace-ui.js`.
6. Follow your team's README to run Ganache and use its Truffle setup. Ensure the ABI/address file is updated from the actual **ZombieMarketplace** deployment; if the page shows “Missing marketplace ABI method”, it has an old ABI.
7. Open the project `index.html` with VS Code Live Server, then perform the manual scenarios below using **only Ganache test ETH**. Do not use real networks, funds or secret wallet phrases.

## Network configuration

The code verifies there is deployed bytecode at the contract address on MetaMask's current chain, but a **strict chain-ID lock** must be explicitly configured if desired. Add `window.CRYPTOZOMBIES_GANACHE_CHAIN_ID = 5777;` (change to your actual Ganache **chain ID**, possibly 1337) in a short script BEFORE the new integration script tags, or ask the team to set it. Truffle's network ID and the Ethereum chain ID are not always identical. Avoid guessing.

## Ganache test checklist (record screenshot/video)

- [ ] MetaMask wallet A is on the team's Ganache chain and owns Zombie A.
- [ ] List Zombie A at 0.02 test ETH. Confirm one MetaMask transaction and successful listing.
- [ ] Click Cancel Listing; confirm the listing becomes inactive.
- [ ] Re-list with wallet A; switch to wallet B and refresh the page.
- [ ] Wallet B buys Zombie A; verify seller is paid and ownership moves to B; check the marketplace listing disappears.
- [ ] Try buying the same zombie again and verify it is not for sale.
- [ ] Try rejecting a MetaMask request; verify clear error message and button re-enables.
- [ ] Try clicking purchase twice while pending; confirm only one transaction is sent.
- [ ] Test wallet/account/network changes and check balance/owner display.

The automated tests do **not** demonstrate these on-chain steps. Test against Ganache before presenting them as completed.

## Commit only team code, not the backups or temporary patch helper

```powershell
git status
git diff -- index.html
# Do not run git add .; selectively stage reviewed files.
git add index.html wallet-bridge.js marketplace-adapter.js ammar-marketplace-ui.js wallet-diagnostics.html README_AMMAR_FINAL.md tests/
git diff --cached --stat
git commit -m "Integrate marketplace MetaMask transactions and test flows"
git push -u origin feature/ammar-wallet-integration
```

Create a pull request from `feature/ammar-wallet-integration` to `main`. Ask the teammate maintaining the frontend to review it; do not force push.

Note: the temporary `index.ammar-ready.html`, `index.before-ammar.html` backup and `apply-ammar.js` should **not** be included in the PR. The uploaded source `ZombieMarketplace.sol` is used as a reference and is **not modified** by this package.
