# CryptoZombies NFT Arena — Battle Arena Implementation Log

> **Branch:** `battle-arena-feature`  
> **Design Spec (Frozen):** [BATTLE_ARENA_DESIGN.md](./BATTLE_ARENA_DESIGN.md)  
> **Toolchain:** Truffle `v5.11.5`, Ganache `v7.9.1`, Solidity `0.4.25` (`solc-js`, optimizer `enabled: true, runs: 200`), Web3.js `v1.10.0`, Node.js `v24.21.0`

---

## Phase 1: Smart Contracts, Migration & Truffle Test Suite

**Status:** Complete & Verified (21/21 Truffle tests passing, 20/20 existing Node tests passing)

### 1. Files Added, Modified & Removed

| Action | File | Summary of Changes |
| :--- | :--- | :--- |
| **Modified** | `truffle-config.js` | Enabled Solidity `0.4.25` optimizer (`enabled: true, runs: 200`). |
| **Modified** | `contracts/zombiefactory.sol` | Preserved the 6-field `Zombie` struct unchanged; changed initial `readyTime` to `uint32(now)` (immediately ready); upgraded `_generateRandomDna` to hash `_str, msg.sender, zombies.length, now, prevBlockHash` while preserving `- randDna % 100`; added `FREE_MINT_LIMIT = 5`, `extraMintFee = 0.01 ether`, `freeMintsUsed`, `mintStarterSquad()`, `mintExtraZombie()`, `setExtraMintFee()`, and `onlyOwner` `mintSeededZombie()`. |
| **Modified** | `contracts/zombieownership.sol` | Fixed `_transfer` to decrement `ownerZombieCount[_from]` instead of `ownerZombieCount[msg.sender]`, added `_to != address(0)` check, changed `_transfer` visibility to `internal`, validated `zombieToOwner[_tokenId] == _from`, and cleared `zombieApprovals[_tokenId]` on transfer. |
| **Modified** | `contracts/zombiemarketplace.sol` | Added `battleArena`, `zombieXp`, `zombieLocked`, `BattleArenaUpdated`, `ZombieProgressed`, `onlyBattleArena`, `setBattleArena()`, `getZombieCount()`, `isZombieListed()`, `getZombieBattleData()`, `setSquadLocked()`, and `recordBattleOutcome()` (60s cooldown, win/loss tracking, `80 + 20*(L-1)` XP multi-level rollover capped at Lv 20); added `require(!zombieLocked[_zombieId])` lock guards on `listZombie`, `buyZombie`, overridden `transferFrom`, and overridden `changeDna`. |
| **Added** | `contracts/zombiebattlearena.sol` | Standalone Battle Arena contract implementing Section 6.3B–6.5: `BATTLE_COOLDOWN = 60`, `MAX_STAT_LEVEL = 20`, `WIN_ESSENCE_TARGET = 250`, pure DNA → Class/Trait/Stats/Skills derivation (`getZombieBuild`, `getZombieStats`), view helpers (`getZombieBuildById`, `getZombieStatsById`, `getPreset`, `getBattleSquads`, `getBattleCount`), `registerPreset()`, 2-tx 5v5 lifecycle (`startPresetBattle`, `startWalletBattle`, `completeBattle`, `abandonBattle`), tier-scaled XP + Wallet PvP dynamic brackets, and zero mutation on defending squads. |
| **Modified** | `migrations/2_deploy_contracts.js` | Removed unused standalone base-contract deploys; deploys `ZombieMarketplace` and `ZombieBattleArena(marketplace.address)`, calls `setBattleArena()`, preserves the 5 Marketplace demo listings on `accounts[1..5]` (IDs `0..4`), seeds 4 curated 5v5 AI squads on `accounts[6..9]` (IDs `5..24`) with pre-computed DNAs, registers Presets `0..3`, and writes both ABIs & addresses (`cryptoZombiesABI`, `cryptoZombiesAddress`, `battleArenaABI`, `battleArenaAddress`) into `cryptozombies_abi.js`. |
| **Modified** | `cryptozombies_abi.js` | Auto-generated output from migration exporting both `ZombieMarketplace` and `ZombieBattleArena` ABIs and addresses. |
| **Removed** | `test/CryptoZombies.js` | Removed broken legacy test referencing nonexistent `CryptoZombies` artifact. |
| **Modified** | `test/helpers/time.js` | Promisified `evm_increaseTime` and `evm_mine` RPC calls for reliable async execution under Truffle `v5.11.5` / Web3.js `v1.10.0`. |
| **Added** | `test/ZombieMarketplace.test.js` | 13 Truffle tests covering EIP-170 bytecode guard, 5 free mints + `mintStarterSquad` (full & partial) + anti-farming after sale/transfer, `0.01 ETH` `mintExtraZombie`, unique DNA on identical names, immediate `readyTime`, `mintSeededZombie`, Marketplace trading, `_transfer` approved-caller fix, battle lock guards (`listZombie`/`buyZombie`/`transferFrom`/`changeDna`), and `onlyOwner`/`onlyBattleArena` access control. |
| **Added** | `test/ZombieBattleArena.test.js` | 8 Truffle tests covering EIP-170 bytecode guards, migrated state & preset class compositions, bit-for-bit JS ↔ Solidity DNA/stat parity across all 3 classes, 12 traits, all skill roll indices, and Lv `1/10/20/25` clamping, 5v5 start validation, `completeBattle` + `replayHash` + 60s cooldown (`time.increase(61)`), Tier `0..3` & Wallet PvP dynamic XP brackets, multi-level rollover, Lv 20 cap, zero opponent mutation, and `abandonBattle` escape hatch. |
| **Added** | `docs/BATTLE_ARENA_IMPLEMENTATION.md` | This implementation report. |

---

### 2. Compiled Contract Bytecode Sizes (EIP-170 Limit: `24,576` Bytes)

Measured from `build/contracts/*.json` after `truffle compile --all` (`solc 0.4.25`, optimizer enabled, `runs: 200`):

| Contract | Deployed Bytecode | % of EIP-170 Limit | Creation Bytecode | Status |
| :--- | :---: | :---: | :---: | :---: |
| **`ZombieMarketplace`** | **13,462 bytes** | **54.8%** | 13,614 bytes | PASS (`< 24,576`) |
| **`ZombieBattleArena`** | **13,444 bytes** | **54.7%** | 14,033 bytes | PASS (`< 24,576`) |

Both contracts have > 11 KB of remaining EIP-170 headroom.

---

### 3. Migrated Seeded Entities (IDs `0..24`)

#### Preserved Marketplace Demo Listings (`accounts[1..5]`, IDs `0..4`)
- `#0` **Alpha** (`accounts[1]`, Lv 1, `0.25 ETH`)
- `#1` **Omega** (`accounts[2]`, Lv 3, `1.20 ETH`)
- `#2` **Rotten** (`accounts[3]`, Lv 2, `0.50 ETH`)
- `#3` **Vortex** (`accounts[4]`, Lv 5, `2.50 ETH`)
- `#4` **Biter** (`accounts[5]`, Lv 2, `0.80 ETH`)

#### Seeded Curated 5v5 AI Preset Squads (`accounts[6..9]`, IDs `5..24`)

| Preset ID | Tier | Account | Squad Name | Class Comp (Verified On-Chain) |
| :---: | :---: | :---: | :--- | :--- |
| **`0`** | `0` | `accounts[6]` | **Crypt Initiates** | 2 Tanks, 2 Scouts, 1 Support (Lv `1, 1, 1, 2, 2`) |
| **`1`** | `1` | `accounts[7]` | **Tomb Vanguard** | 2 Tanks, 1 Scout, 2 Supports (Lv `6, 6, 7, 7, 8`) |
| **`2`** | `2` | `accounts[8]` | **Dread Coven** | 1 Tank, 2 Scouts, 2 Supports (Lv `13, 13, 14, 14, 15`) |
| **`3`** | `3` | `accounts[9]` | **Lich King's Legion** | 2 Tanks, 2 Scouts, 1 Support (Lv `19, 19, 20, 20, 20`) |

| ID | Preset | Name | Lv | Pre-Computed 16-Digit DNA | Class | Trait | Derived Skills (Core / Tactical / Signature) |
| :---: | :---: | :--- | :---: | :---: | :---: | :--- | :--- |
| `5` | `0` | Crypt Brute | `1` | `1123456789011200` | Tank | Ossified (`++DEF, +HP`) | Bone Slam / Battering Ram / Crypt Bulwark |
| `6` | `0` | Tomb Guard | `1` | `2345678912341000` | Tank | Putrid (`++HP, +DEF`) | Shove Strike / Battering Ram / Crypt Bulwark |
| `7` | `0` | Ash Stalker | `1` | `3456789123451400` | Scout | Restless (`++EN, +ATK`) | Marrow Pierce / Ghost Stride / Execution Lunge |
| `8` | `0` | Grave Runner | `2` | `4567891234561400` | Scout | Ravenous (`++ATK, +HP`) | Marrow Pierce / Reaping Arc / Execution Lunge |
| `9` | `0` | Blight Acolyte | `2` | `5678912345671700` | Support | Putrid (`++HP, +DEF`) | Cursed Sweep / Plague Miasma / Necrotic Surge |
| `10` | `1` | Iron Ossuary | `6` | `6789123456782100` | Tank | Ossified (`++DEF, +HP`) | Bone Slam / Grave Anchor / Colossus Punt |
| `11` | `1` | Crypt Warden | `6` | `7891234567894200` | Tank | Hulking (`++HP, +ATK`) | Shove Strike / Battering Ram / Colossus Punt |
| `12` | `1` | Dusk Reaver | `7` | `8912345678912600` | Scout | Vicious (`++ATK, +DEF`) | Rotting Slash / Reaping Arc / Soul Siphon |
| `13` | `1` | Soul Weaver | `7` | `9123456789124300` | Support | Restless (`++EN, +ATK`) | Wither Touch / Dark Empowerment / Necrotic Surge |
| `14` | `1` | Hex Cantrip | `8` | `1928374655642800` | Support | Spectral (`++EN, +DEF`) | Cursed Sweep / Enervate Cleave / Rite of Frenzy |
| `15` | `2` | Marrow Titan | `13` | `2837465564735900` | Tank | Putrid (`++HP, +DEF`) | Shove Strike / Mire Stomp / Colossus Punt |
| `16` | `2` | Night Ripper | `13` | `3746556473821200` | Scout | Frenzied (`++ATK, +EN`) | Marrow Pierce / Reaping Arc / Soul Siphon |
| `17` | `2` | Wraith Blade | `14` | `4655647382914800` | Scout | Frenzied (`++ATK, +EN`) | Marrow Pierce / Reaping Arc / Execution Lunge |
| `18` | `2` | Plague Matron | `14` | `5564738291191600` | Support | Spectral (`++EN, +DEF`) | Wither Touch / Plague Miasma / Necrotic Surge |
| `19` | `2` | Dread Oracle | `15` | `6473829119134200` | Support | Restless (`++EN, +ATK`) | Cursed Sweep / Enervate Cleave / Rite of Frenzy |
| `20` | `3` | Lich Bulwark | `19` | `7382911928377200` | Tank | Petrified (`++DEF, +EN`) | Shove Strike / Grave Anchor / Crypt Bulwark |
| `21` | `3` | Obsidian Juggernaut | `19` | `8291192837462700` | Tank | Hulking (`++HP, +ATK`) | Bone Slam / Grave Anchor / Colossus Punt |
| `22` | `3` | Soul Harvester | `20` | `9119283746556100` | Scout | Frenzied (`++ATK, +EN`) | Marrow Pierce / Ghoul Rush / Soul Siphon |
| `23` | `3` | Grim Executioner | `20` | `1357924680248900` | Scout | Vicious (`++ATK, +DEF`) | Marrow Pierce / Ghoul Rush / Execution Lunge |
| `24` | `3` | Arch Necrolord | `20` | `2468013579132700` | Support | Spectral (`++EN, +DEF`) | Cursed Sweep / Dark Empowerment / Necrotic Surge |

---

### 4. Verification Commands & Test Results

| Command | Result | Details |
| :--- | :---: | :--- |
| `truffle compile --all` | **PASS** | Compiled all 11 Solidity files cleanly under `solc 0.4.25` with optimizer (`runs: 200`), 0 warnings/errors. |
| `truffle test` | **PASS (21/21)** | `ZombieBattleArena`: 8 passing; `ZombieMarketplace`: 13 passing (40s total, including full migration + seeding). |
| `node --test tests\*.test.js` | **PASS (20/20)** | Zero regressions across `actual-contract-adapter.test.js`, `ammar-marketplace-ui.test.js`, `marketplace-adapter.test.js`, and `wallet-bridge.test.js` (~182 ms). |

---

### 5. Design Spec Notes, Workarounds & Minor Additions

No breaking deviations from [BATTLE_ARENA_DESIGN.md](./BATTLE_ARENA_DESIGN.md) were needed. The following Solidity `0.4.25` implementation workarounds and small helper additions were made:

1. **`getZombieBattleData(uint _zombieId)` View Helper on `ZombieMarketplace`:**  
   Solidity `0.4.25` (without `ABIEncoderV2`) cannot decode dynamic return types (`string name`) across external contract calls to the auto-generated `zombies(uint)` getter. Adding `getZombieBattleData(uint)` returning `(uint dna, uint32 level, uint32 readyTime)` lets `ZombieBattleArena` read zombie data cleanly with bounds checking while keeping the 6-field `Zombie` struct 100% untouched.
2. **Stack-Depth Mitigation in `ZombieBattleArena.getZombieStats`:**  
   Packing the 4 base stat curves and 4 trait multipliers into `uint256[4] memory` arrays inside internal helpers (`_getBaseStats`, `_getTraitMultipliers`) keeps `getZombieStats` well within Solidity `0.4.25`'s 16-slot EVM stack limit without altering any formula.
3. **Lock-Guarded `transferFrom` & `changeDna` Overrides:**  
   Changed `ZombieOwnership._transfer` from `private` to `internal` so `ZombieMarketplace` can override `transferFrom` (adding `!zombieLocked[_tokenId]`, stale-listing cleanup, and approval clearing) and `changeDna` (adding `!zombieLocked[_zombieId]`) without modifying `zombiehelper.sol`.
4. **XP Cap Behavior at Lv 20:**  
   In `recordBattleOutcome`, once a zombie reaches or starts at `level >= MAX_STAT_LEVEL (20)`, `zombieXp[id]` is set/kept at `0` and no further XP accumulates (and `ZombieProgressed` emits `xpGained = 0` for already-capped Lv 20 units).
5. **Wallet PvP Level Averaging Cap:**  
   In `_calculateBattleXp`, each defending zombie's level is clamped to `MAX_STAT_LEVEL (20)` before computing `avgLevel = sum / 5`, preventing demo-leveled Lv 20+ units from skewing Wallet PvP XP brackets above their actual Lv 20 stat cap.
6. **Additional Convenience Helper:**  
   Added `ZombieBattleArena.getBattleCount() external view returns (uint)` alongside the public `battles` array for convenient frontend/test inspection.
7. **JS ↔ Solidity Hash Extraction Note (for Phase 2 `battle-engine.js`):**  
   Matching the exact Solidity `0.4.25` spec expressions:
   - `uint8(keccak256(abi.encodePacked(dna, "CLASS"))) % 3` and `"TRAIT"` truncate `bytes32` to its **least-significant byte** (`hash[31]`, i.e., `parseInt(hashHex.slice(-2), 16)` in JS).
   - `skHash[0]`, `skHash[1]`, `skHash[2]` read the **most-significant bytes** `0, 1, 2` (`hashHex.slice(2, 4)`, `slice(4, 6)`, `slice(6, 8)` in JS).
   - Stat IVs (`"HP"`, `"ATK"`, `"DEF"`, `"EN"`) use `uint256(hash) % 16` (`Number(BigInt(hashHex) % 16n)` in JS).
   - Verified bit-for-bit across all 3 classes, 12 traits, all skill roll indices, and Lv `1/10/20/25` in `test/ZombieBattleArena.test.js`.
8. **Test Time Helper (`test/helpers/time.js`):**  
   Updated `time.increase()` to promisify `web3.currentProvider.send` / `sendAsync` so `await time.increase(61)` reliably advances Ganache block timestamps before subsequent assertions.
