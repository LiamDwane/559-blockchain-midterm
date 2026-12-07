# CryptoZombies NFT Arena - CPSC 559 Final Project

This is a Web3 decentralized application (DApp) for the CPSC 559 course at California State University, Fullerton, expanding our midterm CryptoZombies project into an interactive blockchain trading and battle game. Built with Solidity, Truffle, Ganache, MetaMask, Web3.js, and an HTML/CSS/JavaScript frontend.

<div align="center">
  <img width="856" height="829" alt="HTML Page with Zombie Walking" src="https://github.com/user-attachments/assets/35b616a2-27ea-48f1-acbc-d56b40b425a7" />
</div>

**GitHub Repository:** https://github.com/LiamDwane/559-blockchain-midterm

## Team Members
- **Name:** Liam Dwane | **CWID:** 888470812 | **Email:** lpdwane@csu.fullerton.edu
- **Name:** Noemi Pantoja Morales | **CWID:** 888595816 | **Email:** noemi_900@csu.fullerton.edu
- **Name:** Jasmine Rodriguez | **CWID:** 884544784 | **Email:** jasminerrodriguez@csu.fullerton.edu
- **Name:** Ammar Mohiuddin | **CWID:** 882421753 | **Email:** Mohiuddin2004@csu.fullerton.edu

---

## Improvements Made

### Final Project Additions (NFT Marketplace, Battle Arena & Frontend Redesign)
- **Marketplace Smart Contract (`contracts/zombiemarketplace.sol`):** Added a `ZombieMarketplace` contract inheriting from `ZombieOwnership` that supports listing zombies for sale (`listZombie`), canceling listings (`cancelListing`), purchasing zombies with test Ether (`buyZombie`), and querying active listings (`getActiveListings`).
- **Automated Marketplace & Arena Seeding (`migrations/2_deploy_contracts.js`):** Updated the deployment script to deploy `ZombieMarketplace` and `ZombieBattleArena`, auto-update `cryptozombies_abi.js` with both ABIs/addresses, seed 5 demo marketplace zombies (Ganache accounts 1–5), and seed 4 curated Lv 1–20 5v5 AI opponent squads (accounts 6–9).
- **Tabbed Arena UI & Redesign (`index.html`, `style.css`):** Redesigned the site with a cohesive dark arena theme across four navigation tabs (**My Zombies**, **Marketplace**, **Battle Arena**, and **Info** — an in-app game guide with live synced class/skill/trait references), a persistent wallet/ETH balance header, readable cooldown timers, and collector-style zombie cards displaying RPG stats, classes, traits, skills, and XP.
- **Tactical 5v5 Battle Arena & Deterministic AI (`battle-engine.js`, `battle-ai.js`, `battle-renderer.js`, `battle-ui.js`):** Built an async PvP King-of-the-Hill tactical RPG on a `21×13` `<canvas>` grid where 5-zombie squads contest 3 Soul Wells to reach 250 Soul Essence first, featuring a mirrored Essence Race Bar, knockback collision damage, 3-turn gravestone respawns, full-turn Undo, and a deterministic 5v5 AI opponent.
- **DNA-Derived RPG System & Progression (`contracts/zombiebattlearena.sol`, `battle-engine.js`):** Added bit-identical `keccak256` derivation mapping each zombie's 16-digit DNA to 3 melee classes (Scout, Tank, Support), 12 stat traits, 5 core stats, and 21 deterministic skills — paired with tier-scaled battle XP, automatic leveling up to Level 20, and 5 free starter mints (gas only, including 1-tx `mintStarterSquad`).
- **Hybrid Web3 Battle Architecture (`contracts/zombiebattlearena.sol`, `contracts/zombiemarketplace.sol`):** Separated battle logic into a standalone `ZombieBattleArena` contract (keeping both contracts well under Ethereum's 24 KB EIP-170 limit) with a 2-transaction gas-only battle lifecycle (`startPresetBattle` / `startWalletBattle` → `completeBattle` with a `keccak256` `replayHash`, plus `abandonBattle`), `zombieLocked` anti-trading guards, and 60-second cooldowns. (See `docs/WEB3_ARCHITECTURE.md` and `docs/BATTLE_ARENA_DESIGN.md` for full details.)
- **Marketplace Trading & Sorting:** Added full Buy, Sell, and Cancel Listing workflows with a self-buy guard (preventing owners from buying their own listings), live animated 6-layer zombie sprites on marketplace cards, class filtering, and sorting by price (Low to High / High to Low) and level.
- **Custom Naming & Paid Renaming:** Replaced the default wallet-address zombie name with a custom starter name input, plus an on-chain paid rename feature (`paidChangeName`, `0.005 ETH`) directly on each owned zombie card.
- **On-Chain 10-Preset Theme Switcher:** Added 10 selectable color themes stored on-chain (`setTheme`) with live previewing and dynamic theme-matched glows across cards and backgrounds. A user's first theme selection is free, and subsequent theme changes cost `0.005 ETH`.

### Midterm Foundation
- Automated contract deployment so the contract address and ABI are written directly into `cryptozombies_abi.js` on every migration, removing hard-coded addresses.
- Added `cryptozombies_abi.js` to `.gitignore` to prevent local Ganache address conflicts across team members.
- Animated a 6-layer zombie walk cycle rendered on HTML `<canvas>`, with limb colors generated from zombie DNA using modulus logic and transformed cosine color palettes.
- Added clearer transaction status and error feedback when creating zombies.

<div align="center">
  <img width="900" height="40" alt="Leg Palette" src="https://github.com/user-attachments/assets/63a0c427-c45b-4290-8ed6-8e7afb976250" />
  <br />
  <p><sub><i>Zombie Leg Palette</i></sub></p>
</div>

<div align="center">
  <img width="900" height="40" alt="image" src="https://github.com/user-attachments/assets/f0f4209a-3674-4d5d-96f2-04111322c8e8" />
  <br />
  <p><sub><i>Zombie Torso Palette</i></sub></p>
</div>

<div align="center">
  <img width="900" height="40" alt="image" src="https://github.com/user-attachments/assets/d5d17dfe-dce7-460c-a115-0928ba175cd4" />
  <br />
  <p><sub><i>Zombie Arm Palette</i></sub></p>
</div>

<div align="center">
  <img width="900" height="40" alt="image" src="https://github.com/user-attachments/assets/670b0b88-22c6-489b-9926-b067f4adc65a" />
  <br />
  <p><sub><i>Zombie Head Palette</i></sub></p>
</div>

---

## Instructions for Setup and Running
*Note: Manual ABI copy-pasting is not required—running `truffle migrate --reset` automatically generates `cryptozombies_abi.js` and seeds 5 demo zombies into the marketplace.*

### Prerequisites
- **Node.js & npm**
- **Truffle** (to install: `npm install -g truffle`)
- **Ganache** (Desktop UI app)
- **MetaMask** (Browser extension)
- **VS Code** with Live Server extension

### 1. Local Blockchain Setup
1. Open the Ganache desktop app and ensure the RPC Server is running on `HTTP://127.0.0.1:7545`.
2. Open a terminal in the root directory of this repository and deploy the smart contracts:
```bash
truffle migrate --reset
