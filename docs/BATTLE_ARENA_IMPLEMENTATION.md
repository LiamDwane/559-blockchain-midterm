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
| `13` | `1` | Soul Weaver | `7` | `9123456789124300` | Support | Restless (`++EN, +ATK`) | Withering Touch / Dark Empowerment / Necrotic Surge |
| `14` | `1` | Hex Cantrip | `8` | `1928374655642800` | Support | Spectral (`++EN, +DEF`) | Cursed Sweep / Enervating Cleave / Rite of Frenzy |
| `15` | `2` | Marrow Titan | `13` | `2837465564735900` | Tank | Putrid (`++HP, +DEF`) | Shove Strike / Mire Stomp / Colossus Punt |
| `16` | `2` | Night Ripper | `13` | `3746556473821200` | Scout | Frenzied (`++ATK, +EN`) | Marrow Pierce / Reaping Arc / Soul Siphon |
| `17` | `2` | Wraith Blade | `14` | `4655647382914800` | Scout | Frenzied (`++ATK, +EN`) | Marrow Pierce / Reaping Arc / Execution Lunge |
| `18` | `2` | Plague Matron | `14` | `5564738291191600` | Support | Spectral (`++EN, +DEF`) | Withering Touch / Plague Miasma / Necrotic Surge |
| `19` | `2` | Dread Oracle | `15` | `6473829119134200` | Support | Restless (`++EN, +ATK`) | Cursed Sweep / Enervating Cleave / Rite of Frenzy |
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


---

## Phase 2: Pure Battle Engine, Deterministic 5v5 AI & Node Test Suites

**Status:** Complete & Verified (40/40 Node tests passing across all 6 suites in `tests/`, full 5-unit AI turns averaging `1.83–3.12 ms` and peaking at `6.62 ms < 10 ms`)

### 1. Files Added

| Action | File | Summary of Changes |
| :--- | :--- | :--- |
| **Added** | `battle-engine.js` | Pure UMD/IIFE headless rules engine (`BattleEngine`, zero DOM/Web3 dependency): built-in pure-JS Ethereum Keccak-256 + injectable `setKeccak256()` hook, exact `ZombieBattleArena.sol` parity DNA → Class/Trait/Stats/Skills derivation, full 21-skill catalog (+ Basic Attack) & 12-trait metadata, `19×13` map & 3 Soul Wells (`(7,2)`, `(9,6)`, `(11,10)`), BFS & straight-line dash pathing, hyperbolic combat math ($K = 25$), status effects, push physics (`10%` Max HP terrain & dual-unit collision + lethal push gravestone order), 3-turn gravestone respawn, non-sticky Well scoring & `R+1` escalation, live `getProjectedNextTick(state)` calculator, `Undo Move` pre-action snapshot, and deterministic action log serializer + `computeReplayHash()`. |
| **Added** | `battle-ai.js` | Pure UMD/IIFE deterministic 5v5 tactical AI (`BattleAI`, depends only on `BattleEngine`, zero RNG): Phase 0 visible role-aware deployment (`x: 16..18`), Layer 1 Enemy Danger Map (`incomingDamage`, `cleaveThreat`, pillar-aware `pushOutRisk`), Layer 2 Macro Well Planner (`WIN_NOW` / `DENY_LETHAL` / `STANDARD` anti-deathball splits), Layer 3 4-phase synergy activation order, `Move → Act` & `Act → Move` utility scorer with fast multi-source `Ghost Stride` BFS, centralized `AI_WEIGHTS` config, and strict deterministic tie-breakers. |
| **Added** | `tests/battle-engine.test.js` | 12 Node test cases covering all Section 7.6 engine requirements, including exact Solidity parity vectors across all 3 classes, 12 traits, skill indices, Lv `0/1/10/20/25` clamping, all 20 seeded AI presets, `Web3.utils.keccak256` injection parity, BFS/dash rules, `K=25` combat & all skill mechanics, push collision & lethal push gravestone order, 3-turn respawn, non-sticky Well scoring & `getProjectedNextTick()`, `Undo Move`, and `computeReplayHash()`. |
| **Added** | `tests/battle-ai.test.js` | 8 Node test cases covering all Section 7.6 AI requirements: Phase 0 `x: 16..18` deterministic deployment, Layer 1 Danger Map, `STANDARD`/`DENY_LETHAL`/`WIN_NOW` urgency modes & anti-deathball splitting, `Necrotic Surge` revive-first activation order, Well ejection vs cross-buffer hazard avoidance & `Push Immunity` steering, `Act → Move` execution, zero-RNG repeatability across full 5v5 matches, and `< 10 ms` full 5-unit turn benchmark. |
| **Modified** | `docs/BATTLE_ARENA_IMPLEMENTATION.md` | Appended this Phase 2 implementation section (`docs/BATTLE_ARENA_DESIGN.md`, `index.html`, and `style.css` left untouched). |

---

### 2. Exported Module APIs

#### `BattleEngine` (`battle-engine.js`)
- **Constants & Metadata:** `GRID_WIDTH` (`19`), `GRID_HEIGHT` (`13`), `GRID_CELLS` (`247`), `WIN_ESSENCE_TARGET` (`250`), `MAX_STAT_LEVEL` (`20`), `DAMAGE_K` (`25`), `RESPAWN_TURNS` (`3`), `INDIVIDUAL_WELL_ESSENCE` (`2`), `SOUL_SIPHON_BONUS` (`4`), `PLAYER_DEPLOY_ZONE`, `ENEMY_DEPLOY_ZONE`, `DIRECTIONS`, `DIR_BY_ID`, `SOUL_WELLS`, `CLASSES`, `TRAITS`, `BASIC_ATTACK`, `SKILLS`, `CLASS_SKILL_POOLS`.
- **Hashing & Solidity-Parity DNA Derivation:** `keccak256(input)`, `setKeccak256(fn)`, `getKeccak256()`, `packUint256AndString(dna, tag)`, `getZombieBuild(dna, opts)`, `getZombieStats(dna, level, opts)`, `getZombieProfile(dna, level, opts)`, `xpForNextLevel(level)`, `getWellControlBonus(round)`, `getStartingEn(maxEn)`, `getEnRegen(maxEn)`.
- **Map & Geometry:** `inBounds(x, y)`, `manhattan(x1, y1, x2, y2)`, `isWellCenter(x, y)`, `getWellIndexForTile(x, y)`, `getWellForTile(x, y)`, `isInDeployZone(team, x, y)`, `getFrontCleaveTiles(cx, cy, dir)`, `getCrossAoETiles(cx, cy)`.
- **Stats, Combat & Push:** `getEffectiveAtk(unit)`, `getEffectiveDef(unit, opts)`, `getEffectiveMov(unit)`, `applyStatus(unit, key, payload)`, `cleanseDebuffs(unit)`, `calculateDamage(effectiveAtk, skillPct, effectiveDef, isVulnerable)`, `calculateCollisionDamage(maxHp)`, `simulatePush(state, targetUnit, dx, dy, pushDist, opts)`.
- **State, Pathing & Turn Loop:** `createUnit(spec, team, slotIndex, opts)`, `createBattleState(playerSquad, enemySquad, opts)`, `cloneState(state)`, `getUnitById(state, unitId)`, `getOccupantAt(state, x, y)`, `getUnitAt(state, x, y)`, `placeUnit(state, unitId, x, y, opts)`, `beginBattle(state)`, `getReachableTiles(state, unit, opts)`, `getDashLineTiles(state, unit, maxDash, opts)`, `getValidSkillTargets(state, unit, skillId, opts)`, `previewSkill(state, unitId, skillId, targetSpec, opts)`, `moveUnit(state, unitId, destX, destY)`, `canUndoMove(state, unitId)`, `undoMove(state, unitId)`, `executeSkill(state, unitId, skillId, targetSpec)`, `waitUnit(state, unitId)`, `evaluateWells(state)`, `getProjectedNextTick(state)`, `endTurn(state)`.
- **Replay Serialization:** `serializeActionLog(stateOrLog)`, `computeReplayHash(stateOrLog, opts)`.

#### `BattleAI` (`battle-ai.js`)
- **Config:** `AI_WEIGHTS`, `resolveWeights(overrides)`.
- **Deployment (Phase 0):** `computeDeployment(units, team)`, `deploySquad(state, team)`.
- **3-Layer Turn Pipeline:** `computeDangerMap(state, aiTeam)`, `planMacroObjectives(state, aiTeam)`, `evaluateUnitBestPlan(state, unit, aiTeam, dangerMap, macro, weights)`, `pickNextUnitPlan(state, aiTeam, opts)`, `executeUnitPlan(state, plan)`, `executeTurn(state, opts)`.

---

### 3. Centralized `AI_WEIGHTS` Defaults (`battle-ai.js`)

| Category | Key | Default | Category | Key | Default |
| :--- | :--- | :---: | :--- | :--- | :---: |
| **Urgency** | `winNowZoneMult` | `3` | **`V_utility`** | `necroticSurgeBase` | `110` |
| | `denyLethalWellMult` | `2` | | `necroticSurgeInWellBonus` | `30` |
| **`V_zone`** | `flipWellBase` / `flipWellPerBonus` | `60` / `8` | | `necroticSurgeTimerGe2Bonus` | `20` |
| | `neutralizeWellBase` / `neutralizeWellPerNextBonus` | `40` / `8` | | `necroticSurgeTimer1Penalty` | `60` |
| | `maintainWellBase` / `maintainWellPerBonus` | `50` / `6` | | `riteOfFrenzyBase` | `45` |
| | `wellOccupancy` / `targetWellOccupancyBonus` | `18` / `12` | | `riteOfFrenzyCleanseBonus` | `25` |
| | `soulSiphonBonus` / `soulSiphonWinNowBonus` | `36` / `150` | | `riteOfFrenzyEnThresholdBonus` | `20` |
| | `approachWellPerTile` | `4` | | `darkEmpowermentBase` | `35` |
| **`V_combat`** | `lethalKillBase` | `95` | | `darkEmpowermentMovUnlockBonus` | `25` |
| | `lethalWellControlShiftBonus` | `35` | | `plagueMiasmaPerHit` / `SynergyBonus` | `28` / `15` |
| | `lethalSquishyBonus` | `15` | | `enervateCleavePerHit` / `DrainOrScoutBonus` | `24` / `15` |
| | `damageScale` | `55` | | `cursedSweepInWellPerHit` | `16` |
| | `damageSquishyMult` / `damageContestedWellMult` | `1.2` / `1.35` | | `graveAnchorVsScoutOrRusher` / `PushRiskBonus` | `30` / `20` |
| | `thornsReflectScale` / `thornsLethalPenalty` | `45` / `80` | | `mireStompPerHit` | `18` |
| **`V_push`** | `ejectFromWellBase` | `55` | | `cryptBulwarkThreatenedBonus` / `UnthreatenedPenalty` | `45` / `20` |
| | `lethalGraveEjectBonus` | `20` | **`P_danger`** | `lethalExposureSquishy` / `lethalExposureTank` | `75` / `25` |
| | `friendlyCollisionScale` / `LethalPenalty` | `50` / `90` | | `nonLethalExposureScale` | `28` |
| | `crossBufferHazardPenalty` | `70` | | `nonLethalTankMult` / `nonLethalBulwarkMult` | `0.35` / `0.15` |
| | `peelWoundedAllyBonus` | `15` | | `wellRimPushOutPenalty` | `25` |
| **`P_clump`** | `clumpPenaltyPerAlly` | `22` | **`P_en`** | `energyCostDivisor` | `4` |

---

### 4. Node Test Results & Full 5-Unit AI Turn Benchmarks

#### Automated Node Test Run (`node --test tests\*.test.js`)

| Suite | Tests | Result | Coverage |
| :--- | :---: | :---: | :--- |
| `tests/actual-contract-adapter.test.js` | 6 | **PASS (6/6)** | Existing contract adapter suite (zero regressions) |
| `tests/ammar-marketplace-ui.test.js` | 2 | **PASS (2/2)** | Existing Marketplace UI suite (zero regressions) |
| `tests/marketplace-adapter.test.js` | 2 | **PASS (2/2)** | Existing Marketplace adapter suite (zero regressions) |
| `tests/wallet-bridge.test.js` | 10 | **PASS (10/10)** | Existing WalletBridge suite (zero regressions) |
| `tests/battle-engine.test.js` | 12 | **PASS (12/12)** | Solidity parity vectors, all 20 presets, `Web3.utils.keccak256` injection, 21 skills, 12 traits, `19×13` Wells, BFS/dash, `K=25` combat, push physics & lethal push order, 3-turn respawn, non-sticky Well scoring & `getProjectedNextTick()`, `Undo Move`, `computeReplayHash()` |
| `tests/battle-ai.test.js` | 8 | **PASS (8/8)** | Phase 0 `x: 16..18` deployment, Layer 1 Danger Map, `STANDARD`/`DENY_LETHAL`/`WIN_NOW` & anti-deathball splits, `Necrotic Surge` revive-first, push ejection vs cross-buffer hazard & `Push Immunity`, `Act → Move`, zero-RNG repeatability, `< 10 ms` benchmark |
| **Total** | **40** | **PASS (40/40)** | **615.6 ms total runtime, 0 failures** |

#### Full 5v5 Warm AI Turn Timing Benchmarks (Budget: `< 10 ms` per 5-unit turn)

Measured across complete mirrored 5v5 AI-vs-AI matches for all 4 curated preset tiers on Node.js `v24.21.0`:

| Matchup | Final Round | Turns | Final Score | Avg Turn | p95 Turn | Max Turn | Budget (`< 10 ms`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Tier 0 Mirror** (*Crypt Initiates*, Lv 1–2) | `13` | `25` | `279 – 227` | **`2.00 ms`** | `4.81 ms` | `5.77 ms` | **PASS** |
| **Tier 1 Mirror** (*Tomb Vanguard*, Lv 6–8) | `12` | `24` | `245 – 292` | **`2.10 ms`** | `4.98 ms` | `5.19 ms` | **PASS** |
| **Tier 2 Mirror** (*Dread Coven*, Lv 13–15) | `12` | `23` | `260 – 219` | **`3.12 ms`** | `6.19 ms` | `6.62 ms` | **PASS** |
| **Tier 3 Mirror** (*Lich King's Legion*, Lv 19–20) | `11` | `21` | `253 – 196` | **`1.83 ms`** | `3.06 ms` | `5.80 ms` | **PASS** |

All 4 balanced mirror matchups conclude naturally between **Rounds 11 and 13** (matching the spec's Rounds 11–14 target) while running **3×–5× faster** than the `10 ms` AI budget.

---

### 5. Design Spec Notes & Minor Implementation Clarifications

No breaking deviations from [BATTLE_ARENA_DESIGN.md](./BATTLE_ARENA_DESIGN.md) were introduced. The following implementation details clarify edge-case behavior cleanly:

1. **Built-In Pure-JS Keccak-256 + Injectable Override (`battle-engine.js`):**  
   In addition to supporting `BattleEngine.setKeccak256(fn)` and per-call `{ keccak256 }` (and auto-detecting browser `web3.utils.keccak256`), `battle-engine.js` embeds a compact pure-JS Ethereum Keccak-256 implementation so DNA derivation and `computeReplayHash()` work with **zero external dependencies** in pure Node.js and match `Web3.utils.keccak256` / `ZombieBattleArena.sol` bit-for-bit.
2. **Round 1 Starting Energy vs Round ≥ 2 Regen:**  
   All units start Round 1 at `75%` of `MaxEN` (`floor(maxEn * 75 / 100)`) with no start-of-turn EN regen on Round 1 for either team (preserving the Turn-1 Signature gate for both Player and Enemy); hybrid per-turn EN regen (`15 + floor(maxEn * 20 / 100)`) activates from Round 2 onward.
3. **Buff vs Debuff Duration Ticking:**  
   Active **buffs** (`atkUp`, `movUp`, `defUp`, `pushImmunity`, `boneThorns`) decrement at the **start** of their owner's turn, whereas active **debuffs** (`slow`, `snare`, `weaken`, `vulnerable`, `soulDrain`) decrement at the **end** of the affected unit's turn (immediately after that team's scoring tick). This guarantees 1-turn debuffs (`Bone Slam` Slow 1t, `Grave Anchor` Snare 1t, `Cursed Sweep` Soul Drain 1t) persist through the victim's upcoming turn & scoring tick before expiring, while 1-turn/2-turn self/ally buffs (`Grave Anchor` Push Immunity 1t, `Crypt Bulwark` 2t, `Dark Empowerment` 2t, `Rite of Frenzy` 2t) persist for the exact number of enemy/player turns specified.
4. **Immediate `Soul Siphon` Victory Check:**  
   When `Soul Siphon` harvests `+4` Bonus Soul Essence inside a Soul Well and pushes the acting team's score to `>= 250`, `executeSkill()` immediately marks the battle ended with that team as winner (matching Section 5's `+150` immediate-win heuristic while remaining consistent with end-of-turn `>= 250` checks).
5. **Mirrored Player Deployment Helper (`BattleAI.deploySquad(state, "player")`):**  
   `BattleAI.computeDeployment` and `BattleAI.deploySquad` support both `"enemy"` (`x: 16..18`) and mirrored `"player"` (`x: 0..2`) placement so Phase 3's **Auto-Deploy** button and AI-vs-AI test harnesses can reuse the same deterministic formation logic.

---

## Phase 3: Canvas Renderer, Battle Arena UI & My Zombies / Marketplace Card Upgrades

**Status:** Complete & Verified (45/45 Node tests passing across all 7 suites in `tests/`, zero regressions, strictly visual with zero Web Audio)

### 1. Files Added & Modified

| Action | File | Summary of Changes |
| :--- | :--- | :--- |
| **Added** | `battle-renderer.js` | UMD/IIFE Canvas 2D renderer & shared pre-baked `448×64` DNA sprite strip cache (`BattleRenderer.ZombieSpriteCache`) reused across My Zombies, Marketplace, Squad Picker, Inspector, and Battle Canvas via a single shared card animation loop; extensible walk-cycle-only v1 `SpriteController` (`ANIM_MANIFEST` hooks for `idle`/`walk`/`attack`/`hurt`/`ko` + slide/lunge/flashShake/crumbleToGrave procedural juice); `912×624` (`19×13 × 48×48` tile) procedural crypt flagstone map with `y`-sorted `56×56` 2.5D projection; 3 impassable Soul Well obelisks (`(7,2)`, `(9,6)`, `(11,10)`) with 12-tile diamond auras and `+(R+1)` badges; pixel-art gravestones with `3/2/1` countdowns; fixed semantic team colors (Player Cyan `#38bdf8` / Enemy Crimson `#f43f5e` / Neutral Amber `#fbbf24`); live `arena:themechange` CSS palette reader; reach/AoE/dash/push-collision hover previews; and visual-only combat VFX + floating combat text. |
| **Added** | `battle-ui.js` | UMD/IIFE 5-state Battle Arena controller (`RECOVERY → LOBBY → DEPLOY → COMBAT → SUMMARY`): automatic active-battle recovery with `localStorage` snapshot resume or `abandonBattle()` unlock; 5v5 squad picker with live class composition summary, live cooldown timers, `< 5` zombie onboarding strip, 4 curated AI Preset loaders, and async Wallet PvP loader with dynamic XP bracket calculation; visible enemy-first counter-deployment (`x: 16..18` vs `x: 0..2`) + `Auto-Deploy`; unified **500-point mirrored Essence Race Bar** (left-to-center Player / right-to-center Enemy toward `250` midpoint with live semi-transparent striped next-turn projections & lethal pulse); `280px` right Unit Inspector & scrollable Combat Log sidebar; bottom Skill Action Dock (`1–4` hotkeys, all 8 skill targeting shapes, Move→Act & Act→Move); `Undo Move` (`Esc`/`Z` or button); `AI Speed 1×/2×` sequential playback; and `CryptoZombiesWalletBridge` tx orchestration (`startPresetBattle`, `startWalletBattle`, `completeBattle`, `abandonBattle`, `mintStarterSquad`). |
| **Modified** | `index.html` | Loaded the 4 battle scripts in Section 7.1 order (`battle-engine.js` → `battle-ai.js` → `battle-renderer.js` → `battle-ui.js`); expanded `.app-container.battle-wide` (`1360px`) only when `#battle` is active; emitted `arena:themechange` from `applyTheme()`; wired My Zombies & Marketplace to `BattleEngine.getZombieProfile()` and `BattleRenderer.ZombieSpriteCache`; upgraded collector cards with Class/Trait pills, inline 5-stat strip, visible 3-skill chips with tooltips, XP bar / `LV 20 STAT CAP`, `In Battle` lock guard on List & Rename, `Level Up (0.001 ETH · Demo)` label, 5-free-mint counter + 1-tx `Mint Starter Squad (Free)` + `0.01 ETH` `Mint Extra Zombie` toolbar, and Marketplace Class filter dropdown (`#filterMarketplaceClass`), preserving all `AmmarNFTIntegration` hooks. |
| **Modified** | `style.css` | Added `.app-container.battle-wide { max-width: 1360px; }`, compact collector card styles (Class/Trait pills, inline 5-stat strip, 3-skill chips, XP bar, `In Battle` badge), and full responsive styling for all 5 Battle Arena states, 500-point mirrored Essence Race Bar with striped next-turn projections & `@keyframes lethalPulse`, `912×624` responsive `<canvas>`, `280px` Inspector/Log sidebar (stacking below Skill Dock at `< 1180px`), and post-battle Summary modal. |
| **Added** | `tests/battle-ui-renderer.test.js` | 5 Node tests verifying `index.html` script order, inline JS syntax, zero Web Audio usage, `BattleRenderer` geometry/palette/`ANIM_MANIFEST`/`SpriteController`/mock Canvas rendering, `BattleUI` Essence Race Bar & Wallet PvP bracket math, and full 5-state `RECOVERY → LOBBY → DEPLOY → COMBAT → SUMMARY` + `Resume Match` + `WalletBridge` tx orchestration (`abandonBattle`, `startPresetBattle`, `completeBattle`, `startWalletBattle`). |
| **Modified** | `docs/BATTLE_ARENA_IMPLEMENTATION.md` | Appended this Phase 3 implementation log (`docs/BATTLE_ARENA_DESIGN.md`, `wallet-bridge.js`, `marketplace-adapter.js`, and `ammar-marketplace-ui.js` left untouched). |

### 2. Verification Results

| Command | Result | Details |
| :--- | :---: | :--- |
| `node --check battle-renderer.js` & `battle-ui.js` | **PASS** | Clean syntax check (plus `vm.Script` parse check on inline `<script>` in `index.html`). |
| `node --test tests\*.test.js` | **PASS (45/45)** | All 4 existing wallet/marketplace suites (20/20), `battle-engine.test.js` (12/12), `battle-ai.test.js` (8/8), and `battle-ui-renderer.test.js` (5/5) pass with zero regressions. |

### 3. Post-Playtest Refinements
1. **Timed Walk Completion Fix (`battle-renderer.js`):** Fixed `SpriteController.sample()` so timed looping animations (`walk`, `durationMs > 0`) complete cleanly, resolve `playUnitAnim()`, and return to `"idle"` (plus added a defensive timeout guard and prior-callback settlement in `play()`).
2. **`21×13` Map Expansion (`1008×624`):** Added 1 column on both left and right edges (`GRID_WIDTH = 21`, `273` cells, center `(10, 6)`), keeping 3-wide margin deploy zones (`x: 0..2` Player, `x: 18..20` Enemy) and Soul Wells at the same offsets from center (`(8, 2)`, `(10, 6)`, `(12, 10)`). Updated `BATTLE_ARENA_DESIGN.md`, `battle-engine.js`, `battle-ai.js`, `battle-renderer.js`, `battle-ui.js`, `style.css`, and all Node tests.
3. **On-Tile & Combat HUD Polish:** Moved dual HP/EN bars inline immediately to the right of the bottom-left Class badge; highlighted **Wait (`W`)** when a moved unit has no valid targets; kept selected unit `EN` pill beside skill costs while removing redundant `MOV`/Class duplication from the bottom dock; stretched the `280px` Unit Inspector & Combat Log sidebar flush with the bottom of the Unit Actions dock with full unclipped Inspector height.
4. **Combat Balance & Facing Pass (`ZombieBattleArena.sol`, `battle-engine.js`, `battle-ai.js`, `battle-renderer.js`, `battle-ui.js`):**
   - Removed **Bone Thorns** from `Crypt Bulwark` (now cleanly grants `+50% DEF` + `Push Immunity` for 2 turns).
   - Reworked Scout Signature `Execution Lunge` → **`Backstab Lunge`** (`280%` base ATK, `400%` if striking from behind — the tile closer to the target's deployment zone).
   - Locked team sprite facing strictly: Player units **always face right** (`+1`, behind = `x - 1`), Enemy units **always face left** (`-1`, behind = `x + 1`).
   - Normalized `EN` scaling across all 3 classes to `85 + 3 * L` (`85 → 142` base, Lv 1 min `79 >= 75`) and aligned Support `HP` (`52 + (5 * L) / 2`) & `DEF` (`5 + (2 * L) / 5`) scaling with Scout in both `ZombieBattleArena.sol` and `battle-engine.js`.
5. **Skill Renames & 4-Tile Forward-Triangle Cleaves (`battle-engine.js`, `battle-ai.js`, `battle-ui.js`, `battle-renderer.js`):**
   - Renamed Support skills `Enervate Cleave` → **`Enervating Cleave`** and `Wither Touch` → **`Withering Touch`** (keeping internal IDs `enervate_cleave` / `wither_touch` for snapshot compatibility).
   - Expanded all 4 directional cleave skills (`Reaping Arc`, `Cursed Sweep`, `Plague Miasma`, `Enervating Cleave`) from `cleave_front_3` to **`cleave_front_4`** — adding the forward-tip tile 2 squares ahead `(cx + 2*dx, cy + 2*dy)` to form a 4-tile forward triangle, updated AI Danger Map + Move/Act/Act-Move evaluators, and flashed the full 4-tile triangle VFX on execution.
6. **Hover-Driven Unit Inspector & Enemy Threat Movement Range (`battle-ui.js`, `battle-renderer.js`, `style.css`):**
   - Unit Inspector now dynamically follows whichever unit is hovered on the canvas and immediately reverts when the cursor leaves the unit's tile (or canvas) to its default state: the selected player unit when its bottom action bar is shown, or a clean blank placeholder (with stabilized desktop `min-height: 430px` so the Combat Log never jumps).
   - Clicking any living enemy unit (in both DEPLOY and COMBAT, when not executing an armed skill) highlights its effective BFS movement range (`enemyReachableTiles`) in Enemy Crimson (`rgba(244, 63, 94, 0.24)`) with crimson corner brackets for easy threat assessment; clicking the enemy again, clicking an empty tile, right-clicking, or pressing `Esc` clears it.
7. **Full-Turn Undo Stack (`battle-engine.js`, `battle-ui.js`):**
   - Replaced single pre-action `undoSnapshot` with a lightweight per-turn `state.undoStack` capturing moves, skills/attacks, and waits all the way back to the start of the turn (restoring all 10 unit states, HP/EN, statuses, gravestones, bonus Essence scores, `actionLog`, and UI Combat Log entries; cleared on `End Turn`).
   - Updated the HUD button to **`Undo (Z)`** (with live step count `Undo (Z) · N`, supporting `Z` / `Ctrl+Z`, while keeping `Esc` strictly for canceling armed skills or clearing selection).

