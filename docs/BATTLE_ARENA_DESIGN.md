# CryptoZombies NFT Arena — Tactical Battle Arena Design Document

> **Status:** Final Spec v5 (All Deep-Dives 1–4 Locked — Ready for Implementation)  
> **Branch:** `battle-arena-feature`  
> **Target Stack:** Solidity `^0.4.25` (Truffle + Ganache), Web3.js, Vanilla HTML/CSS/JS `<canvas>`

---

## 1. High-Level Vision & Narrative Flavor

- **Genre:** Async PvP Tactical RPG (Duelyst / Fire Emblem–inspired) with King-of-the-Hill zone control.
- **Fantasy:** Players act as rival **Necromancers** commanding **5v5 squads of undead NFTs** across a cursed crypt battlefield containing **3 Soul Wells** (control points). Zombies channel **Soul Essence** (Influence Points) from these Wells; felled zombies crumble into **Gravestones** and reanimate after 3 turns. The first Necromancer to harvest **250 Essence** wins the battle.
- **Core Design Pillars:**
  1. **Positional Strategy Over Stat-Checking:** Three staggered control points reward splitting squads, flanking, displacement (pushes/slows), and counterplay against "deathballing."
  2. **Deterministic Combat:** No RNG miss chance — damage is a transparent function of `ATK`, `DEF`, and skill multipliers so every turn feels tactical and fair.
  3. **NFT Utility & Economy Synergy:** Zombie `dna` deterministically rolls class, a named stat **Trait/Nature** (Pokémon-style modifier), base stat variance, and skill loadouts, giving marketplace zombies real tactical and collector value beyond cosmetics.

---

## 2. Blockchain Architecture (Option B: Hybrid On-Chain Lifecycle + Replay Commitment)

Rather than forcing 20+ MetaMask popups per match or executing 5v5 pathfinding inside Solidity `0.4.25`, responsibilities are divided cleanly:

### On-Chain Responsibilities (Smart Contracts)
- **Deterministic Character Derivation (`pure` / `view`):**
  - Derive **Class**, **Trait / Nature** (named stat modifier), **Base Stats**, **Level-Scaled Stats** (capped at Level 20), and **Skill Loadout IDs** directly from `zombie.dna` and `zombie.level` using **domain-separated `keccak256` hashing** (e.g., `keccak256(abi.encodePacked(dna, "CLASS"))`, `"TRAIT"`, `"HP"`, etc.). This keeps the existing 16-digit `dna` format and sprite renderer untouched while ensuring zero correlation between limb colors, class, trait, stats, and skills.
  - Update minting DNA generation (`_generateRandomDna`) to mix in `msg.sender`, `zombies.length`, and `now` (rather than hashing `_name` alone) so every minted zombie rolls a unique NFT even if names match.
  - Shared single source of truth for **My Zombies**, **Marketplace**, and **Battle Arena**.
- **Battle Lifecycle State Machine (2-Tx Flow, 5v5 Only, Free Gas-Only):**
  1. `startPresetBattle(uint[5] playerZombieIds, uint8 presetId)` / `startWalletBattle(uint[5] playerZombieIds, uint[5] opponentZombieIds)`:
     - Validates caller owns all **5** distinct selected zombies, none are on cooldown, none are locked in another active match, and none are actively listed on the Marketplace.
     - Locks only the challenger's 5 zombies, generates a `battleId`, records the opponent squad snapshot (defending wallet squads are never locked or penalized offline), and emits `BattleStarted`.
  2. `completeBattle(uint battleId, bool playerWon, uint16 playerScore, uint16 enemyScore, uint8 turnsPlayed, bytes32 replayHash)`:
     - Validates caller owns the active battle and battle is still open.
     - Stores/emits `replayHash = keccak256(serializedActionLog)` on-chain for auditability.
     - Awards **tier-scaled XP** (full XP on win, partial XP on loss) and processes automatic **Level Ups** (up to Lv 20) on-chain.
     - Updates `winCount` / `lossCount` **only on the challenger's piloted squad** (offline AI-controlled defending squads never receive losses) and sets a **60-second battle cooldown**.
     - Emits `BattleCompleted` with full post-match summary (XP gained, level-ups, scores, replay hash).
  3. `abandonBattle(uint battleId)` *(disconnect/forfeit escape hatch)*:
     - Unlocks the challenger's 5 zombies, applies the 60-second cooldown, records a loss (`0 XP`), and emits `BattleAbandoned`.
- **Squad Onboarding & Cooldown Fixes:**
  - Newly minted zombies start **ready immediately** (`readyTime = uint32(now)`) rather than locked for 24 hours.
  - Every wallet receives **5 free mints** via `createRandomZombie(name)` **or** a 1-tx `mintStarterSquad()` demo helper, plus optional paid extra mints (`0.01 ETH` via `mintExtraZombie(name)`) and unlimited Marketplace trading.
  - Keep existing paid `levelUp` (`0.001 ETH`) **for demo convenience only** (flagged as demo-only, not part of intended long-term game balance).
  - Seed **4 curated 5v5 AI opponent squads** scaling from **Lv 1 to Lv 20** in `migrations/2_deploy_contracts.js` (`accounts[6..9]`), plus async 5v5 battles against other wallets' squads.

### Off-Chain Responsibilities (Frontend Engine)
- Full `21×13` tactical grid state, deployment UI, pathfinding, combat math, status effects, push physics, gravestone timers, and AI opponent decision-making.
- Recording every turn's actions into a compact replay log and computing `web3.utils.keccak256(...)` to submit as `replayHash` in `completeBattle`.
- Rendering the battlefield, 6-layer DNA-tinted sprites, animations, and HUD.

> **Architectural Tradeoff Note (for Documentation/Presentation):**  
> Running 5v5 pathfinding and multi-unit AI inside Solidity `0.4.25` would risk hitting block gas limits and the 24 KB contract bytecode cap. Option B keeps gameplay responsive (2 transactions total) while anchoring NFT stats, squad locking, progression, cooldowns, and a tamper-evident `replayHash` on-chain. A future v2 could add an off-chain verifier/oracle or ZK-proof to validate `replayHash` trustlessly.

### Contract Modularity (Locked — See Section 6)
- **2-Contract Split:** Minimal battle-hook additions on `ZombieMarketplace` (XP, battle lock flag, 5 free mints + extra minting, owner-only AI seeding) paired with a dedicated **`ZombieBattleArena.sol`** contract (pure DNA/stat derivation, 2-tx 5v5 battle lifecycle, tier-scaled XP progression, and 4 curated 5v5 AI presets). Full Solidity `^0.4.25` interfaces, migration layout, and test coverage are locked in **Section 6**.

---

## 3. Battlefield, Deployment & Core Loop

### Map Geometry (v1 — Locked)
- **Grid Size:** `21` columns (`x: 0..20`) × `13` rows (`y: 0..12`) = `273` cells, providing an exact geometric center cell at `(10, 6)`.
- **Terrain (v1):** Open battlefield with **no extra walls or pillars**, except the **3 Soul Well center tiles**, which are **impassable terrain** (zombies cannot move onto, pass through, or be pushed onto a Well's center tile — keeping sprites cleanly separated from Well art and creating built-in collision obstacles).
- **Deployment Zones:**
  - **Player Zone:** Left `3×13` (`x: 0..2`, `y: 0..12`).
  - **Opponent AI Zone:** Right `3×13` (`x: 18..20`, `y: 0..12`).
- **3 Control Points (Soul Wells — Diagonal Layout):**
  - Each control point consists of 1 **impassable center cell** surrounded by a **12-tile walkable diamond influence zone** (all cells with Manhattan distance $1 \le |x - c_x| + |y - c_y| \le 2$).
  - **Locked Coordinates** (strictly in-bounds, center-to-center Manhattan distance = `6`, ensuring at least 1 neutral buffer tile between any two zones with zero orthogonal adjacency, and a subtle 2-tile horizontal offset from center `(10, 6)` on outer wells):
    - **NW Soul Well (Player-Side Diagonal):** `(8, 2)` — zone spans `x: 6..10`, `y: 0..4` *(excluding impassable center `(8, 2)`)*
    - **Center Soul Well (Exact Midpoint):** `(10, 6)` — zone spans `x: 8..12`, `y: 4..8` *(excluding impassable center `(10, 6)`)*
    - **SE Soul Well (Opponent-Side Diagonal):** `(12, 10)` — zone spans `x: 10..14`, `y: 8..12` *(excluding impassable center `(12, 10)`)*

### Match Flow
1. **Squad Selection & Start Tx:** Player selects **5** ready zombies and a 5v5 opponent (one of 4 AI tiers or another wallet's 5-zombie squad) → confirms `startPresetBattle` / `startWalletBattle` in MetaMask.
2. **Deployment Phase (UI-Driven — Visible AI First):** AI deploys its squad first in the right `3×13` zone (visible on the board, Fire Emblem style); player then places their zombies onto cells within the left `3×13` zone to counter-deploy → player clicks **Begin Battle**.
3. **Turn Loop (Player Always First):**
   - **Player Turn:**
     - Living player zombies regenerate Energy (`EN`), decrement active buff/debuff durations, and decrement gravestone respawn timers (any gravestone reaching `0` revives immediately and can act this turn).
     - Player activates their zombies in any order (Fire Emblem style): each zombie may **Move** (up to `MOV`) and perform **1 Action** (Skill or Basic Attack) in either order (**Move → Act** or **Act → Move**, with no split movement).
     - **End-of-Turn Scoring Tick (Player Turn):** Living, non-Soul-Drained player zombies inside any Soul Well's 12-tile influence zone award **+2 Influence Points** each, **and** each Soul Well evaluates active control and awards its escalating control bonus if the player holds strict majority.
   - **Enemy AI Turn:**
     - Living AI zombies regenerate `EN`, tick statuses/gravestones, and execute AI moves/actions.
     - **End-of-Turn Scoring Tick (Enemy Turn):** Living, non-Soul-Drained AI zombies inside any Soul Well's 12-tile influence zone award **+2 Influence Points** each, **and** each Soul Well evaluates active control and awards its escalating control bonus if the AI holds strict majority.
4. **Win Condition & Settlement Tx:**
   - First team to reach **250 Influence Points** wins immediately (checked after every individual turn's scoring tick; tie-breaker if both cross 250 on the same tick: higher total score, then player advantage).
   - Frontend computes `replayHash` and prompts `completeBattle` in MetaMask to record results, award XP/levels, and update the UI.

### Soul Well Capture & Escalation (Locked)
- **Non-Sticky Active Majority Rule:** To prevent stagnant play (especially with in-place gravestone respawns), Soul Well control is **not sticky**. At the end of a team's turn, a Well awards control points **only if that team currently has strictly more living units inside its 12-tile diamond zone** than the opponent.
- **Neutralization:** If a Well is empty (`0 vs 0`) or tied (`N vs N`) on a scoring tick, it is immediately **Neutral** and awards `0` control points. Knocking a lone defender out of a Well or turning them into a Gravestone immediately denies their control payout for that turn.
- **Global Round Escalation (No Hold Streaks):** Rather than tracking per-well streaks, every actively controlled Soul Well awards a flatly increasing control bonus tied directly to the current game round `R` (starting at Round `1`):
  $$\text{WellControlBonus}(R) = R + 1$$
  - **Round 1:** `+2` Essence per controlled Well *(typically reachable only by Scouts)*
  - **Round 2:** `+3` Essence per controlled Well
  - **Round 3:** `+4` Essence per controlled Well
  - **Round `R`:** `+(R + 1)` Essence per controlled Well *(uncapped — naturally escalates late-game stakes and guarantees matches conclude crisply around Rounds 11–14 without needing a separate surge rule)*

### Movement, Occupancy, Push Physics & Gravestones (Locked)
- **Single-Cell Occupancy:** Every living zombie, every gravestone, and each Soul Well center tile occupies 1 tile.
- **Pass-Through Rules:** Zombies can move **through** living allies and **allied gravestones**, but **cannot** move through Soul Well center tiles, living enemies, or enemy gravestones, and **cannot** end movement on any occupied or impassable tile.
- **Push Physics, Collision Damage & Lethal Push Order:**
  - Single-target pushes displace the target directly away from the attacker along the cardinal axis (`N/S/E/W`) for `N` tiles (blocked by Soul Well center tiles, map boundaries, gravestones, and other living zombies).
  - **Collision Damage (`10%` Max HP flat):**
    - **Terrain / Solid Obstacle (Map Edge, Soul Well Center, or Gravestone):** The pushed unit stops on the last open tile before the obstacle and takes **`max(5, floor(targetMaxHP * 10 / 100))`** (`10%` Max HP) collision damage.
    - **Living Zombie (Ally OR Enemy):** The pushed unit stops on the last open tile before the blocking zombie, and **both** zombies take **`max(5, floor(unitMaxHP * 10 / 100))`** (`10%` of each zombie's own Max HP) collision damage (applies even if pushed into an ally).
  - **Lethal Push Resolution Order:** If a push attack's initial strike reduces the target to `0 HP`, **resolve the full push displacement first** and spawn the target's **Gravestone at the final push endpoint** (letting Tanks knock dying enemies' graves out of Soul Wells). *(If collision damage with a blocking zombie defeats the blocking zombie as well, its Gravestone spawns on its own tile while the pushed zombie's Gravestone spawns on the tile immediately before it.)*
- **Death & Gravestones:**
  - At `0 HP`, a zombie turns into a **Gravestone** on its current cell with a **3-turn respawn timer** (all active buffs/debuffs are cleared).
  - Gravestones **do not** contribute to Influence Points or Soul Well majority control.
  - When the respawn timer reaches `0` at the start of its owner's turn, the zombie revives in place at **`100% HP / 50% EN`** and **can move and act immediately** on that same turn. *(Allies revived via Support's `Necrotic Surge` also act immediately that same turn at `100% HP / 75% EN`.)*

---

## 4. Classes, Traits, Stats, Combat Math & Skill Pools (Deep-Dive 1 Locked)

### DNA-Derived Classes (3 Melee Archetypes — Zero Healing)
Each zombie's class is deterministically assigned via `uint8(keccak256(abi.encodePacked(dna, "CLASS"))) % 3`. **All healing has been intentionally removed** so gravestones and revives drive match tempo without stalling.

| Class | Role | Fixed `MOV` | Durability / Damage | Signature Mechanics |
| :--- | :--- | :---: | :--- | :--- |
| **Scout** | Skirmisher / Capper / Flanker | **`7`** | Low HP (~120 cap) & DEF, High ATK | Pure-movement dash, lunge strikes, melee cleave, bonus Soul Essence siphon |
| **Tank** | Frontline / Zone Control | **`5`** | High HP (~200 cap) & DEF, Low ATK | Single-target knockback pushes (no AoE push), slows, snare/lockdown, defensive bulwark |
| **Support** | Utility / Anti-Deathball / Necromancer | **`5`** | Low HP (~120 cap) & DEF (matches Scout), Low–Mod ATK | Powerful melee-cleave debuffs (Vulnerability, Weaken, EN drain, Soul Drain), ally combat/EN buffs, instant gravestone revives |

### DNA-Derived Traits / Natures (`++ / +` Positive Modifier System)
Derived via `uint8(keccak256(abi.encodePacked(dna, "TRAIT"))) % 12`. Every zombie rolls one of **12 specialized traits** granting **`+12%` (`++`)** to a primary stat and **`+5%` (`+`)** to a distinct secondary stat (`MOV` is never modified by Traits):

| Primary (`+12%`) | Trait Name (`+5%` Secondary) |
| :--- | :--- |
| **`++ATK`** | **Frenzied** (`+EN`), **Ravenous** (`+HP`), **Vicious** (`+DEF`) |
| **`++DEF`** | **Ossified** (`+HP`), **Petrified** (`+EN`), **Bony** (`+ATK`) |
| **`++HP`** | **Putrid** (`+DEF`), **Bloated** (`+EN`), **Hulking** (`+ATK`) |
| **`++EN`** | **Restless** (`+ATK`), **Spectral** (`+DEF`), **Channeling** (`+HP`) |

### 5 Core Stats & Level Scaling (Lv 1–20 Cap)
All scalable stats (`HP`, `ATK`, `DEF`, `EN`) use pure integer math suitable for Solidity `^0.4.25` and JS parity:
- Let `L = min(level, 20) - 1` (`0..19`; levels > 20 are cosmetic/prestige).
- **DNA Variance (~15% spread):** Each stat independently rolls a deterministic IV multiplier `dnaIV = 93 + (uint256(keccak256(abi.encodePacked(dna, "<STAT>"))) % 16)` (`93..108%`).
- **Final Stat Formula:**
  $$\text{Stat} = \left\lfloor \frac{\text{BaseCurve}(L) \times \text{dnaIV} \times \text{traitMult}}{10000} \right\rfloor$$
  where `traitMult` is `112` (`++`), `105` (`+`), or `100` (neutral).

| Class | `MOV` | `HP` Curve (Lv 1 → 20 Base / Max w/ DNA+`++`) | `ATK` Curve (Lv 1 → 20 Base) | `DEF` Curve (Lv 1 → 20 Base) | `EN` Curve (Lv 1 → 20 Base / Lv 1 Min) |
| :--- | :---: | :--- | :--- | :--- | :--- |
| **Scout** | `7` | `52 + (5 * L) / 2` (`52 → 99` / **`120`**) | `11 + (4 * L) / 5` (`11 → 26`) | `5 + (2 * L) / 5` (`5 → 12`) | `85 + 3 * L` (`85 → 142` / `79`) |
| **Tank** | `5` | `80 + (9 * L) / 2` (`80 → 165` / **`199`**) | `6 + (2 * L) / 5` (`6 → 13`) | `9 + (4 * L) / 5` (`9 → 24`) | `85 + 3 * L` (`85 → 142` / `79`) |
| **Support** | `5` | `52 + (5 * L) / 2` (`52 → 99` / **`120`**) | `8 + (3 * L) / 5` (`8 → 19`) | `5 + (2 * L) / 5` (`5 → 12`) | `85 + 3 * L` (`85 → 142` / `79`) |

*(Normalized `EN` curve across all 3 classes: Lv 1 minimum `EN` is `79`, guaranteeing every Lv 1 zombie can cast its `75 EN` Signature skill. Support shares Scout's `HP` and `DEF` scaling.)*

### Deterministic Combat Math & Status Effects
- **Core Damage Formula (Hyperbolic Mitigation, $K = 25$):**
  $$\text{RawDamage} = \max\left(1,\ \left\lfloor \frac{\text{EffectiveATK} \times \text{SkillPct} \times 25}{100 \times (25 + \text{EffectiveDEF})} \right\rfloor\right)$$
  - If target has **Vulnerable (`+30%`)**: $\text{FinalDamage} = \lfloor \text{RawDamage} \times 130 / 100 \rfloor$.
  - **TTK Benchmarks (consistent from Lv 1 to Lv 20):** Solo Scout kills a Tank in **4–5 hits**, Support in **3–4 hits**, and Scout in **2–3 hits**. Tank deals roughly half a Scout's DPS (`5–7` hits vs Scout solo) to balance its push/slow/snare utility.
- **Status Effects (Non-Stacking by Type — Re-application Refreshes Duration):**
  - **Slow (`−2 MOV`):** Reduces movement range (min `1`).
  - **Snare (`MOV = 0`):** Blocks normal movement for 1 turn *(skill-based dashes such as `Ghost Stride` / `Ghoul Rush` and debuff cleanses remain valid counterplay)*.
  - **Weaken (`−X% ATK`):** Reduces `EffectiveATK` linearly (e.g., `−25%` adds `+33%` hits-to-kill; `−30%` adds `+43%`).
  - **Vulnerable (`+30%` Damage Taken):** Amplifies all incoming skill/basic damage by `30%` against any class.
  - **Soul Drain:** Target generates `0` individual Soul Essence (`+2`) on its team's next scoring tick *(still counts toward Well headcount majority)*.
  - **Push Immunity:** Target cannot be displaced by push effects (and takes no push collision damage).

### Energy Economy & Basic Attack
- **0-EN Basic Attack:** Universal melee attack (range 1, `100%` ATK, `0 EN`) — intentionally weak filler (~30–45% of real skill damage).
- **Skill Cost Tiers:** Slot 1 Core = **`20 EN`** | Slot 2 Tactical = **`45 EN`** | Slot 3 Signature = **`75 EN`** (no extra turn cooldown on Slot 3; its `75 EN` cost naturally prevents sustained back-to-back spamming).
- **Starting EN:** All units begin battle at **`75%` of Max EN** (`floor(MaxEN * 75 / 100)`).
- **Per-Turn EN Regen (Hybrid):** `15 + floor(MaxEN * 20 / 100)` at the start of the owner's turn (capped at `MaxEN`).
  - Lv 1 Base (`85 EN`): `+32 EN/turn` (can cast Core right after a Signature; never double-basic-attacks).
  - Lv 20 (`132–171 EN`): `+41 to +49 EN/turn` (net `−26 to −34 EN/turn` if attempting to spam Slot 3).

### Class Skill Pools & DNA Loadout Mapping (21 Skills Total — 12 Loadouts / Class)
Each zombie receives **Basic Attack (`0 EN`) + 3 Active Skills** rolled deterministically from its class sub-pools via `keccak256(abi.encodePacked(dna, "SKILLS"))`:
- **Slot 1 (Core, `20 EN`):** `hashByte0 % 2` (2 options)
- **Slot 2 (Tactical, `45 EN`):** `hashByte1 % 3` (3 options)
- **Slot 3 (Signature, `75 EN`):** `hashByte2 % 2` (2 options)

#### Scout Skill Pool (`MOV 7` — Skirmisher / Capper / Flanker)
| Slot | Cost | Skill Name | Range / Shape | Effect |
| :--- | :---: | :--- | :--- | :--- |
| **Core** | `20 EN` | **Rotting Slash** | Melee (1) | `200%` ATK (`230%` if target has no adjacent allies). |
| **Core** | `20 EN` | **Marrow Pierce** | Melee (1) | `180%` ATK; ignores `50%` of target's `DEF`. |
| **Tactical** | `45 EN` | **Ghost Stride** | Self (Move) | Pure movement: move up to **4 additional tiles** (can pass through enemies; cannot end on occupied tile). |
| **Tactical** | `45 EN` | **Ghoul Rush** | Linear Dash 3 + Melee | Dash up to 3 tiles in a straight line (through allies), then strike an adjacent enemy for `240%` ATK. |
| **Tactical** | `45 EN` | **Reaping Arc** | 4-Tile Front Cleave | `220%` ATK to all enemies in the 4-tile forward triangle (front 3 tiles + 2 tiles straight ahead). |
| **Signature** | `75 EN` | **Soul Siphon** | Melee (1) | `310%` ATK; if caster is inside a Soul Well, immediately harvest **+4 Bonus Soul Essence**. |
| **Signature** | `75 EN` | **Backstab Lunge** | Linear Dash 2 + Melee | Lunge up to 2 tiles straight and strike for `280%` ATK (`400%` if striking from behind — i.e., from the side closer to the target's deployment zone). |

#### Tank Skill Pool (`MOV 5` — Frontline / Zone Control)
| Slot | Cost | Skill Name | Range / Shape | Effect |
| :--- | :---: | :--- | :--- | :--- |
| **Core** | `20 EN` | **Bone Slam** | Melee (1) | `170%` ATK + **Slow (`−2 MOV`, 1 turn)**. |
| **Core** | `20 EN` | **Shove Strike** | Melee (1) | `150%` ATK + **Push 1 tile** directly away. |
| **Tactical** | `45 EN` | **Battering Ram** | Melee (1) | `200%` ATK + **Push 2 tiles** directly away *(collision dmg: `10%` Max HP into terrain/Well/grave, or `10%` Max HP to each unit on zombie collision)*. |
| **Tactical** | `45 EN` | **Mire Stomp** | 4-Tile Cross AoE | `140%` ATK to adjacent enemies + **Slow (`−2 MOV`, 2 turns)**. |
| **Tactical** | `45 EN` | **Grave Anchor** | Melee (1) | `170%` ATK + **Snare (`MOV = 0`, 1 turn)**, and caster gains **Push Immunity** for 1 turn. |
| **Signature** | `75 EN` | **Crypt Bulwark** | Self Buff | For 2 turns: **`+50% DEF`** and **Push Immunity**. |
| **Signature** | `75 EN` | **Colossus Punt** | Melee (1) | `240%` ATK + **Push 3 tiles** directly away + **Slow (`−2 MOV`, 2 turns)**. |

#### Support Skill Pool (`MOV 5` — Anti-Deathball / Revive / Melee-Cleave Debuffs)
| Slot | Cost | Skill Name | Range / Shape | Effect |
| :--- | :---: | :--- | :--- | :--- |
| **Core** | `20 EN` | **Withering Touch** | Melee (1) | `180%` ATK + **Weaken (`−25% ATK`, 2 turns)**. |
| **Core** | `20 EN` | **Cursed Sweep** | 4-Tile Front Cleave | `150%` ATK + **Soul Drain** (1 turn) in the 4-tile forward triangle. |
| **Tactical** | `45 EN` | **Dark Empowerment** | Ally (Range 2) | Target ally gains **`+30% ATK`** and **`+1 MOV`** for 2 turns. |
| **Tactical** | `45 EN` | **Plague Miasma** | 4-Tile Front Cleave | `170%` ATK + **Vulnerable (`+30%` damage taken)** & **Soul Drain** for 2 turns in the 4-tile forward triangle. |
| **Tactical** | `45 EN` | **Enervating Cleave** | 4-Tile Front Cleave | `170%` ATK + **Weaken (`−30% ATK`, 2 turns)** + drains **`−20 EN`** from each hit enemy in the 4-tile forward triangle. |
| **Signature** | `75 EN` | **Necrotic Surge** | Allied Gravestone (Range 3) | **Instant revive** (clears respawn timer): ally revives at **`100% HP / 75% EN`** and **can act immediately** this turn. |
| **Signature** | `75 EN` | **Rite of Frenzy** | Ally (Range 2) | Target ally gains **`+40 EN`**, cleanses all debuffs, and gains **`+35% ATK`** for 2 turns. |

### Progression & XP Summary (Locked — Full Table in Section 6.5)
- **Curve:** $\text{xpForNextLevel}(L) = 80 + 20 \times (L - 1)$ (`Lv 1 → 2` = `80 XP`, `Lv 19 → 20` = `440 XP`, total `Lv 1 → 20` = **`4,940 XP`**).
- **Tier-Scaled Payouts (Win / Loss):** Tier 0 Beginner `80 / 30` · Tier 1 Mid `120 / 45` · Tier 2 High `160 / 60` · Tier 3 Boss `200 / 75` (Wallet-vs-Wallet PvP uses the exact same 4 brackets based on the opponent squad's average level). Reaches **Lv 20 in ~36–41 wins** across a natural climb while guaranteeing an immediate **Lv 1 → 2** level-up on a player's first win.

---

## 5. Enemy AI Behavior (Deep-Dive 2 Locked)

### Core Principles & Constraints
- **Single Unified Tactical Engine:** One consistent tactical AI powers all **5v5** opponent modes (the 4 seeded Lv 1–20 AI tiers and player-owned wallet squads). Difficulty scales organically via enemy unit levels, traits, and skill loadouts rather than artificial handicaps.
- **100% Deterministic (Zero AI RNG):** All scoring weights, formation assignments, and tie-breakers use deterministic integer math — guaranteeing reproducible tests, clear debuggability, and fair tactical counterplay.
- **Fast Execution & Readable Pacing:** A full 5-unit AI turn evaluates in `< 10 ms` in vanilla JS (`273` cells, `≤ 5` units) and plays back sequentially on canvas (`~350–500 ms` per move/action) so the player can read every AI play. All scoring weights live in a single centralized `AI_WEIGHTS` config object for easy post-playtest tuning.

---

### Phase 0: Pre-Battle Deployment (`x: 18..20`, `y: 0..12`, Visible First)
The AI deploys **before** the player locks in their placement so the player can inspect enemy positioning and counter-deploy. Deployment exploits the `21×13` Turn-1 reach breakpoints from `x = 18` (`4` tiles to SE tip `(14, 10)`, `6` tiles to Center tip `(12, 6)`, `8` tiles to NW tip `(10, 2)`):

- **Deterministic 5v5 Unit Ordering:** All 5 AI units are sorted by `(ClassRolePriority, -MaxHP, unitId)` and assigned to open anchors in a balanced 2-Well core (`Center + SE`) plus optional NW flanker, without stacking `3+` units in a cleave-vulnerable cluster:
  - **Anchor 1 (Center Front):** `(18, 6)` — primary Tank (or highest-HP frontline; stages directly on the Center Well lane).
  - **Anchor 2 (SE Front):** `(18, 10)` — secondary Tank or Scout (reaches `(14, 10)` / `(13, 10)` inside SE Well on Turn 1).
  - **Anchor 3 (Mid Support):** `(19, 7)` — primary Support (1 tile behind frontline, within `Dark Empowerment` range 2 of Center/SE and outside Turn 1 Scout lunge reach).
  - **Anchor 4 (Flanker / Flex):** `(18, 2)` if unit is a Scout (pressures NW lane toward `(10, 2)`), else `(18, 9)`.
  - **Anchor 5 (Reinforcement):** `(18, 5)` for Tank/Scout or `(19, 10)` for second Support.

---

### Three-Layer Turn Pipeline

Each AI turn executes a lightweight **3-layer pipeline**, incrementally refreshing threat and board state after each AI unit finishes its turn so subsequent units immediately react to kills, revives, buffs, and push displacements:

#### Layer 1: Lightweight Enemy Danger Map
For every walkable tile `(x, y)` on the `21×13` grid (excluding the 3 impassable Soul Well center pillars), precompute three values from all living player units (accounting for current `MOV`, `Slow`/`Snare`, current `EN` + next-turn regen, and dash skills `Ghoul Rush` +3 / `Backstab Lunge` +2 / `Ghost Stride` +4):
1. **`incomingDamage[x][y]`:** Sum of each threatening player unit's highest-damage affordable skill that can strike `(x, y)` next turn.
2. **`cleaveThreat[x][y]`:** Count of enemy AoE threats (`Reaping Arc`, `Plague Miasma`, `Enervating Cleave`, `Cursed Sweep`, `Mire Stomp`) able to reach `(x, y)` next turn.
3. **`pushOutRisk[x][y]`:** `true` if `(x, y)` is inside a Soul Well's 12-tile zone and an enemy Tank with an affordable push skill (`Shove Strike`, `Battering Ram`, `Colossus Punt`) can reach an adjacent tile next turn and push a unit **out** of that Well *(accounting for impassable Well center pillars blocking push-out; ignored for AI units with active `Push Immunity`)*.

#### Layer 2: Squad Macro Objective Planner (Target Well Assignment & Urgency Modes)
At the start of the AI turn, the planner chooses a global **Urgency Mode** and assigns every living AI unit a **Target Well** (`NW`, `Center`, or `SE`):

- **Global Urgency Modes (Driven by `WellControlBonus(R) = R + 1`):**
  - **`WIN_NOW`:** Triggered if `aiScore + maxImmediateEssence >= 250` (including `Soul Siphon` `+4` and end-of-turn Well ticks at current round bonus `R + 1`). Multiplies Well-capture, occupancy, and `Soul Siphon` weights by **`3×`**; skips pure combat trades unless needed to flip a Well.
  - **`DENY_LETHAL`:** Triggered if `playerScore + projectedPlayerNextTick >= 250` (using next round's `R + 2` bonus). Boosts neutralizing/flipping player-held Wells, ejecting enemies out of Wells, lethal kills inside Wells, and `Soul Drain` by **`2×`**.
  - **`STANDARD`:** Pursues a disciplined **2-Well hold** (defaulting to `SE + Center`, or dynamically pivoting to `SE + NW` / `Center + NW` if the player deathballs one Well with `3+` units).
- **Per-Well Priority Score:**
  - Weighs `(1) Current Round Payout` (`R + 1` control bonus, naturally elevating objective priority over raw brawling as rounds progress), `(2) Flip Cost` (number of additional AI units needed to tie or win majority — strongly favoring `1`-unit flips/neutralizations over heavily fortified `3+`-enemy deathballs), and `(3) Proximity` (average BFS/Manhattan distance of living AI units).
- **Anti-Deathball Assignment Cap:**
  - For `1` living AI unit: assigns to the single highest-priority reachable Well.
  - For `2–5` living AI units: caps assignments per Well at `min(2, ceil(livingAI / 2))` in `STANDARD` mode (relaxed to `3` only to break a lethal player hold or secure a 1-unit majority flip), ensuring squads split across 2 Wells instead of deathballing.
  - **Role Affinity:** Tanks map to contested high-traffic Wells (`Center`/`SE`); Scouts map to undefended/flippable Wells (`NW`/`SE`) or Wells holding wounded targets; Supports pair with allied Tanks/Scouts (or prioritize moving within range `3` of an allied Gravestone when carrying `Necrotic Surge`).

#### Layer 3: Synergy-Aware Dynamic Activation Order (4 Phases)
Because units can activate in any order, the AI picks the next unacted unit dynamically in **4 phases** (re-evaluating remaining units after each action completes):
1. **Phase 1 — Instant Revives & Pre-Action Buffs (Support):**
   - Any Support able to cast `Necrotic Surge` on an allied Gravestone *(the revived ally enters the active turn queue immediately at `100% HP / 75% EN`)*.
   - Any Support whose best play is `Rite of Frenzy` or `Dark Empowerment` targeting an **unacted** allied Scout or Tank.
2. **Phase 2 — Debuff Setup & Knockback Displacement (Support / Tank):**
   - Supports casting `Plague Miasma` (`Vulnerable +30%` + `Soul Drain`) or `Enervating Cleave` onto enemies reachable by unacted allies.
   - Tanks executing a **high-value push** (`Shove Strike`, `Battering Ram`, `Colossus Punt`) that ejects an enemy from a Soul Well, triggers collision damage (into a Well center pillar, edge, gravestone, or second enemy), or opens a lane.
3. **Phase 3 — Finishers, Burst & Well Captures (Scout / Damage Dealers):**
   - Units with a **guaranteed lethal kill** (prioritizing enemies inside Soul Wells, then Supports/Scouts, then Tanks), followed by Scouts and remaining attackers capitalizing on `Vulnerable`, buffs, and flanking `Backstab Lunge` (`400%` behind) angles.
4. **Phase 4 — Anchors & Clean-Up:**
   - Remaining units executing defensive holds (`Crypt Bulwark` inside a contested Well), stepping into a Well to secure majority, or advancing toward their assigned Well.

---

### Per-Unit Micro Utility Scorer (`Move → Act` & `Act → Move`)

For the active AI unit, enumerate all legal plans via BFS movement (respecting allied pass-through and blocking by Soul Well center tiles, living enemies, and enemy gravestones):
- **Branch A (`Move → Act`):** For each reachable tile `dest` (including staying put), score `Wait` + every affordable skill/basic attack from `dest`.
- **Branch B (`Act → Move`):** From `origin`, score every affordable skill/basic attack with a valid target (or self-buff), simulate its immediate outcome (kill, push displacement/collision, buff), and evaluate the best post-action `dest` — enabling **Scout hit-and-run kiting**, **kill-then-step-into-Well**, and **buff-then-retreat**.
- *(Special case: `Ghost Stride` is evaluated as an extended movement action up to `MOV + 4` tiles, allowing enemy pass-through on the stride segment while still respecting impassable Soul Well center tiles.)*

#### Composite Utility Formula & Calibrated Heuristic Weights
$$\text{Score}(\text{plan}) = V_{\text{zone}} + V_{\text{combat}} + V_{\text{push}} + V_{\text{utility}} - P_{\text{danger}} - P_{\text{clump}} - P_{\text{en}}$$

Let $B_R = R + 1$ be the current round's flat Well control payout (`WellControlBonus(R)`).

| Term | Tactical Signal | Weight / Heuristic Rule |
| :--- | :--- | :--- |
| **`V_zone`** | **Flip Well to AI Majority** (`Tie/Loss → Win`) | `+60 + 8 × B_R` *(scales linearly with round escalation)* |
| | **Neutralize Player Well** (`Loss → Tie`, denies player tick) | `+40 + 8 × (B_R + 1)` *(values denying next-round player payout)* |
| | **Maintain AI Majority** (prevents drop to Tie) | `+50 + 6 × B_R` |
| | **Individual Well Occupancy** (`+2` Essence, non-Drained) | `+18` (`+12` bonus if inside assigned Target Well) |
| | **`Soul Siphon` Immediate `+4` Essence** (in Well) | `+36` (`+150` if it immediately reaches `250`) |
| | **Approach Assigned Well** (when out of Well reach) | `+4 × tilesCloserToTargetWell` |
| **`V_combat`** | **Guaranteed Lethal Kill** (`dmg ≥ targetHP`) | `+95` (`+35` if target is in a Well & kill shifts control; `+15` vs Support/Scout) |
| | **Non-Lethal Damage** | `floor(actualDmg / targetMaxHP × 55)` (`×1.2` vs Support/Scout; `×1.35` if target is in a contested Well) |
| **`V_push`** | **Eject Enemy Out of a Soul Well** (to neutral tile) | `+55` base + resulting `V_zone` flip/neutralize swing |
| | **Lethal Push Gravestone Ejection** | `+20` extra when a lethal push kicks the resulting **Gravestone outside a Soul Well** (denies future in-Well respawn/revive) |
| | **Obstacle / Enemy-Into-Enemy Collision (`10%` Max HP)** | Target collision damage (vs Well center pillar, edge, gravestone, or zombie) **and** secondary enemy collision damage are both added directly to `V_combat` (including double-kill bonuses) |
| | **Friendly-Fire Collision Penalty** (pushing into an AI ally) | `-floor(allyCollisionDmg / allyMaxHP × 50)` (`-90` extra if fatal to the AI ally) |
| | **Cross-Buffer Hazard** (`Push 2/3` into another Well) | **`-70`** penalty (prevents knocking enemies across the 1-tile gap into an adjacent Soul Well) |
| | **Peel Threat Off Wounded Ally** | `+15` if push removes enemy melee reach on a `< 50% HP` AI Support/Scout |
| | **Target Has `Push Immunity`** | Push component = `0` (steers AI toward `Bone Slam` / `Grave Anchor` / pure damage) |
| **`V_utility`** | **`Necrotic Surge` (Instant Revive)** | `+110` (`+30` if gravestone is inside a Well; `+20` if timer `≥ 2` turns; `-60` if timer `= 1` unless flip/lethal) |
| | **`Rite of Frenzy`** (`+40 EN`, cleanse, `+35% ATK`) | `+45` on unacted ally + `+25` if cleansing `Snare`/`Weaken` + `+20` if crossing a `45/75 EN` threshold |
| | **`Dark Empowerment`** (`+30% ATK`, `+1 MOV`) | `+35` on unacted ally + `+25` if `+1 MOV` unlocks Well capture or attack range this turn |
| | **`Plague Miasma`** (`Vulnerable` + `Soul Drain`) | `+28` per enemy hit (`+15` extra per hit enemy inside a Well or reachable by an unacted ally) |
| | **`Enervating Cleave`** (`Weaken -30%` + `-20 EN`) | `+24` per enemy hit (`+15` if draining drops target below `45/75 EN` or weakens a Scout) |
| | **`Cursed Sweep`** (`Soul Drain` 1t) | `+16` per enemy hit currently inside a Soul Well |
| | **`Grave Anchor`** (`Snare` + self `Push Immunity`) | `+30` vs Scout or Well-rushing enemy + `+20` if Tank is inside a Well with `pushOutRisk` |
| | **`Mire Stomp`** (4-tile Cross `Slow`) | `+18` per enemy hit (scales strongly at `2+` targets) |
| | **`Crypt Bulwark`** (`+50% DEF`, `Push Immunity`) | `+45` if inside a contested Well with `≥ 2` threats or `pushOutRisk`; `-20` if unthreatened |
| **`P_danger`** | **Lethal Exposure (`incomingDamage ≥ currentHP`)** | **`-75`** for Scout/Support (`-25` for Tank; relaxed in `WIN_NOW` or when trading for a Well flip + kill) |
| | **Non-Lethal Exposure** | `-floor(incomingDamage / currentHP × 28)` (`×0.35` for Tank; `×0.15` while `Crypt Bulwark` is active) |
| | **Well Rim Push-Out Vulnerability** (`pushOutRisk`) | `-25` if an interior or pillar-backed Well tile yields equal control & combat value |
| **`P_clump`** | **Anti-Deathball Spacing** | `-22` per extra orthogonally adjacent AI ally on tiles where `cleaveThreat > 0` *(halved when needed to win Well majority)* |
| **`P_en`** | **Energy Discipline** | `-floor(skillEN / 4)` (prevents spending `75 EN` when a `20 EN` Core achieves the same lethal kill, or wasting `Ghost Stride` for zero tactical gain) |

#### Deterministic Tie-Breaking Order
When two candidate plans produce the exact same integer `Score`, ties are broken deterministically in strict order:
1. Higher `V_zone` (prefer objective play)
2. Lower `EN` spent
3. Smaller Manhattan distance to assigned Target Well center
4. Lower `dest.x`, then lower `dest.y`
5. Lower action index (`0 = Basic`, `1 = Core`, `2 = Tactical`, `3 = Signature`, `4 = Wait`)

---

## 6. Smart Contract, Migration & Test Architecture (Deep-Dive 3 Locked)

### 6.1 Contract Modularity & EIP-170 Bytecode Budget
`ZombieMarketplace` inherits the 6-contract CryptoZombies chain (`Ownable → ZombieFactory → ZombieFeeding → ZombieHelper → ZombieAttack → ZombieOwnership → ZombieMarketplace`) and currently compiles to **13,413 bytes (54.6% of Ethereum's 24,576-byte EIP-170 limit)** with the compiler optimizer off. To keep both contracts cleanly modular and well under the 24 KB ceiling:

- **2-Contract Split:**
  1. **`ZombieMarketplace` (Core NFT + Trading + Minimal Battle Hooks):** Remains the single source of truth for zombie ownership, listings, themes, minting, XP storage, and battle locks. Keeps the existing 6-field `Zombie` struct (`name, dna, level, readyTime, winCount, lossCount`) **100% unchanged** so `index.html`, `marketplace-adapter.js`, and existing Node tests stay backward-compatible.
  2. **`ZombieBattleArena.sol` (Standalone Arena Contract):** Holds all battle state, pure DNA-to-stats derivation, tier-scaled XP rules, the 4 curated 5v5 AI presets, and the 2-tx battle lifecycle. Calls into `ZombieMarketplace` only through an authorized `onlyBattleArena` interface.
- **Compiler Optimization:** Enable Solidity `0.4.25` optimizer (`enabled: true, runs: 200`) in `truffle-config.js`, keeping both deployed contracts well under ~15 KB.
- **Existing Transfer Bug Fix & Lock Safety:**
  - Fix `ZombieOwnership._transfer` to decrement `ownerZombieCount[_from]` instead of `ownerZombieCount[msg.sender]`.
  - Enforce mutual exclusion between Marketplace listings and active battle locks: `listZombie`, `buyZombie`, `transferFrom`, and `changeDna` revert if `zombieLocked[_zombieId]` is `true`; `startPresetBattle` / `startWalletBattle` revert if any selected player zombie has `listings[id].active == true`.

```mermaid
flowchart LR
  UI["Frontend (index.html + battle-engine.js)"]
  ZM["ZombieMarketplace.sol\nNFTs, Listings, Themes, Minting\nzombieXp[], zombieLocked[]"]
  ZBA["ZombieBattleArena.sol\nPure DNA->Stats, 5v5 Presets\nstart / complete / abandonBattle"]

  UI -- "Mint / Buy / List / Theme" --> ZM
  UI -- "Read pure stats (0 gas)" --> ZBA
  UI -- "2-Tx 5v5 Lifecycle + replayHash" --> ZBA
  ZBA -- "onlyBattleArena:\nsetSquadLocked & recordBattleOutcome" --> ZM
```

---

### 6.2 Presentation Talking Points (~60-Second Architecture Pitch)
Use this concise summary during a 10-minute presentation to explain the smart contract design clearly:

> **Pitch Script (~45–60 sec):**
> *"Ethereum caps every smart contract at 24 KB of bytecode, and our existing NFT + Marketplace contract was already over half that limit. Instead of cramming a tactical RPG into one giant contract — or forcing 20+ MetaMask popups per match — we split the blockchain layer into two focused contracts using a **Hybrid On-Chain Lifecycle** model:*
> 1. ***ZombieMarketplace*** *remains the canonical NFT vault: it handles ownership, marketplace trading, 5 free starter mints, XP storage, and a battle lock that prevents a zombie from being sold mid-match.*
> 2. ***ZombieBattleArena*** *derives each zombie's RPG class, trait, stats, and 3 skills deterministically from its on-chain DNA via free read-only `pure` functions, and manages a **2-transaction 5v5 lifecycle**: `startBattle` locks your 5 zombies, the entire `21×13` tactical match and AI run smoothly off-chain in JavaScript with zero gas fees, and `completeBattle` anchors XP progression, level-ups, and a tamper-evident `keccak256` replay hash back on-chain."*

- **Quick Q&A Defenses:**
  - *"Why not run turns on-chain?"* → 5v5 pathfinding and AI in Solidity `0.4.25` would cost prohibitive gas and degrade UX with dozens of wallet popups; `replayHash` creates a verifiable commitment that a future v2 oracle or ZK-verifier could audit trustlessly.
  - *"What if a player closes their browser mid-battle?"* → Calling `abandonBattle()` safely unlocks their 5 zombies with a 60-second cooldown and a recorded loss (0 XP) so NFTs are never stuck.
  - *"Why doesn't beating another player's wallet give them a loss?"* → Defending squads in async PvP are piloted by AI offline, so only the active challenger's piloted squad records wins, losses, cooldowns, and XP.

---

### 6.3 Exact Solidity `^0.4.25` Contract Interfaces & State

#### A. Minimal Additions to Existing Contracts (`zombiefactory.sol`, `zombiehelper.sol`, `zombieownership.sol`, `zombiemarketplace.sol`)
- **`ZombieFactory` (`zombiefactory.sol`):**
  - `_createZombie`: Initialize `readyTime = uint32(now)` (ready immediately instead of `now + 1 days`).
  - `_generateRandomDna(string _str)`: Mix `keccak256(abi.encodePacked(_str, msg.sender, zombies.length, now, blockhash(block.number - 1))) % dnaModulus`, preserving `- randDna % 100` (16-digit sprite renderer format intact).
  - Onboarding & minting state/functions:
    - `uint8 public constant FREE_MINT_LIMIT = 5;`
    - `uint public extraMintFee = 0.01 ether;`
    - `mapping(address => uint8) public freeMintsUsed;`
    - `createRandomZombie(string _name) public`: Requires `freeMintsUsed[msg.sender] < FREE_MINT_LIMIT`; increments `freeMintsUsed[msg.sender]`, mints 1 free zombie.
    - `mintStarterSquad() external`: 1-tx demo helper; requires `freeMintsUsed[msg.sender] < FREE_MINT_LIMIT`; mints `5 - freeMintsUsed[msg.sender]` free zombies in one transaction using default roster names (`"Crypt Ghoul"`, `"Risen Revenant"`, `"Hollow Wraith"`, `"Bone Acolyte"`, `"Grave Banshee"`) so each receives distinct DNA via incrementing `zombies.length`.
    - `mintExtraZombie(string _name) external payable`: Requires `msg.value == extraMintFee`; mints an additional zombie with no hard wallet cap.
    - `setExtraMintFee(uint _fee) external onlyOwner`
    - `mintSeededZombie(address _to, string _name, uint _dna, uint32 _level) external onlyOwner returns (uint)`: Mints a curated-DNA, pre-leveled zombie directly to `_to` (`readyTime = uint32(now)`) for migration AI presets and tests.
- **`ZombieMarketplace` (`zombiemarketplace.sol`) Battle Hooks:**
  - State:
    - `address public battleArena;`
    - `mapping(uint => uint32) public zombieXp;`
    - `mapping(uint => bool) public zombieLocked;`
  - Events:
    - `event BattleArenaUpdated(address indexed arena);`
    - `event ZombieProgressed(uint indexed zombieId, uint32 xpGained, uint32 newXp, uint32 newLevel, bool won);`
  - Modifier: `modifier onlyBattleArena() { require(msg.sender == battleArena, "Caller is not BattleArena"); _; }`
  - Admin & hook functions:
    - `setBattleArena(address _arena) external onlyOwner`
    - `getZombieCount() external view returns (uint)` *(helper for arena bounds checks)*
    - `isZombieListed(uint _zombieId) external view returns (bool)` *(returns `listings[_zombieId].active`)*
    - `setSquadLocked(uint[5] _zombieIds, bool _locked) external onlyBattleArena`
    - `recordBattleOutcome(uint[5] _zombieIds, bool _won, uint32 _xpGain, uint32 _cooldownSeconds, uint32 _maxLevel) external onlyBattleArena returns (uint32[5] newLevels)`:
      - Unlocks each zombie, sets `readyTime = uint32(now + _cooldownSeconds)`, increments `winCount` or `lossCount`, adds `_xpGain` to `zombieXp[id]`, runs automatic multi-level rollover loop while `level < _maxLevel && zombieXp[id] >= xpNeeded(level)`, emits `ZombieProgressed`, and returns updated levels.
  - Lock guards added to `listZombie`, `buyZombie`, `transferFrom`, and `changeDna`: `require(!zombieLocked[_zombieId], "Zombie is locked in battle");`.
  - Keep existing `levelUp(uint _zombieId)` (`0.001 ETH`) in `zombiehelper.sol` unchanged as a **demo-only** convenience.

#### B. New Contract: `contracts/zombiebattlearena.sol`
- **Constants & Enums:**
  - `uint32 public constant BATTLE_COOLDOWN = 60;` *(60 seconds)*
  - `uint32 public constant MAX_STAT_LEVEL = 20;`
  - `uint16 public constant WIN_ESSENCE_TARGET = 250;`
  - `enum BattleStatus { None, Active, Completed, Abandoned }`
  - `enum OpponentMode { Preset, Wallet }`
- **Storage Structs & Mappings:**
  - `struct PresetSquad { string name; uint8 tier; uint[5] zombieIds; bool active; }`
  - `struct Battle { uint id; address player; uint[5] playerZombieIds; OpponentMode opponentMode; uint8 presetId; address opponentOwner; uint[5] opponentZombieIds; uint32 startedAt; BattleStatus status; bool playerWon; uint16 playerScore; uint16 enemyScore; uint8 turnsPlayed; bytes32 replayHash; }`
  - `IZombieMarketplace public zombieContract;`
  - `mapping(uint8 => PresetSquad) public presets;`
  - `uint8 public presetCount;`
  - `Battle[] public battles;` *(index `0` reserved as sentinel so `activeBattleByPlayer[addr] == 0` unambiguously means "no active battle")*
  - `mapping(address => uint) public activeBattleByPlayer;`
- **Events:**
  - `event PresetRegistered(uint8 indexed presetId, string name, uint8 tier, uint[5] zombieIds);`
  - `event BattleStarted(uint indexed battleId, address indexed player, uint[5] playerZombieIds, uint8 opponentMode, uint8 presetId, address opponentOwner, uint[5] opponentZombieIds);`
  - `event BattleCompleted(uint indexed battleId, address indexed player, bool playerWon, uint16 playerScore, uint16 enemyScore, uint8 turnsPlayed, uint32 xpAwarded, uint32[5] newLevels, bytes32 replayHash);`
  - `event BattleAbandoned(uint indexed battleId, address indexed player, uint[5] playerZombieIds);`
- **Lifecycle Functions:**
  - `registerPreset(uint8 _presetId, string _name, uint8 _tier, uint[5] _zombieIds) external onlyOwner`
  - `startPresetBattle(uint[5] _playerZombieIds, uint8 _presetId) external returns (uint battleId)`:
    - Validates preset is active, caller has no active battle, and all 5 player zombies are distinct, owned by `msg.sender`, ready (`readyTime <= now`), unlocked, and not listed on Marketplace.
    - Locks player's 5 zombies, pushes `Battle` record, sets `activeBattleByPlayer[msg.sender] = battleId`, emits `BattleStarted`.
  - `startWalletBattle(uint[5] _playerZombieIds, uint[5] _opponentZombieIds) external returns (uint battleId)`:
    - Runs the same player squad checks.
    - Validates all 5 opponent zombies exist, are distinct, and all belong to a single owner address `opponentOwner != address(0) && opponentOwner != msg.sender`.
    - Does **not** require opponent zombies to be off-cooldown or unlocked, and does **not** lock them (async AI snapshot).
  - `completeBattle(uint _battleId, bool _playerWon, uint16 _playerScore, uint16 _enemyScore, uint8 _turnsPlayed, bytes32 _replayHash) external`:
    - Validates `battle.status == Active`, `battle.player == msg.sender`, `_replayHash != bytes32(0)`, `_turnsPlayed > 0`, and winner score `>= 250`.
    - Computes tier-scaled `xpGain` (from preset tier or opponent squad's average level for Wallet PvP).
    - Calls `zombieContract.recordBattleOutcome(battle.playerZombieIds, _playerWon, xpGain, BATTLE_COOLDOWN, MAX_STAT_LEVEL)` — **never mutating opponent zombies**.
    - Marks `status = Completed`, clears `activeBattleByPlayer[msg.sender] = 0`, stores score/turns/`replayHash`, emits `BattleCompleted`.
  - `abandonBattle(uint _battleId) external`:
    - Validates `battle.status == Active` and `battle.player == msg.sender`.
    - Calls `zombieContract.recordBattleOutcome(battle.playerZombieIds, false, 0, BATTLE_COOLDOWN, MAX_STAT_LEVEL)` (unlocks squad, 60s cooldown, records loss, `0 XP`).
    - Marks `status = Abandoned`, clears `activeBattleByPlayer[msg.sender] = 0`, emits `BattleAbandoned`.
- **Read Helpers (Solidity `0.4.25` Stack-Safe — No External Struct Returns):**
  - `getZombieBuild(uint256 _dna) public pure returns (uint8 classId, uint8 traitId, uint8 coreSkill, uint8 tacticalSkill, uint8 sigSkill)`
  - `getZombieStats(uint256 _dna, uint32 _level) public pure returns (uint16 maxHp, uint16 atk, uint16 def, uint16 maxEn, uint8 mov)`
  - `getZombieBuildById(uint _zombieId) external view returns (uint8 classId, uint8 traitId, uint8 coreSkill, uint8 tacticalSkill, uint8 sigSkill)`
  - `getZombieStatsById(uint _zombieId) external view returns (uint16 maxHp, uint16 atk, uint16 def, uint16 maxEn, uint8 mov)`
  - `getPreset(uint8 _presetId) external view returns (string name, uint8 tier, uint[5] zombieIds, bool active)`
  - `getBattleSquads(uint _battleId) external view returns (uint[5] playerZombieIds, uint[5] opponentZombieIds)`

---

### 6.4 On-Chain DNA Derivation & Trait Mapping Table (JS ↔ Solidity Parity)
Both `ZombieBattleArena.sol` and frontend JS compute identical integers from `dna` (`uint256`) and `level` (`uint32`):
- **Class (`0..2`):** `uint8(keccak256(abi.encodePacked(dna, "CLASS"))) % 3` → `0 = Scout`, `1 = Tank`, `2 = Support`.
- **Trait (`0..11`):** `uint8(keccak256(abi.encodePacked(dna, "TRAIT"))) % 12`:
  - `0 = Frenzied (++ATK, +EN)`, `1 = Ravenous (++ATK, +HP)`, `2 = Vicious (++ATK, +DEF)`
  - `3 = Ossified (++DEF, +HP)`, `4 = Petrified (++DEF, +EN)`, `5 = Bony (++DEF, +ATK)`
  - `6 = Putrid (++HP, +DEF)`, `7 = Bloated (++HP, +EN)`, `8 = Hulking (++HP, +ATK)`
  - `9 = Restless (++EN, +ATK)`, `10 = Spectral (++EN, +DEF)`, `11 = Channeling (++EN, +HP)`
- **Stat IVs (`93..108`):** `93 + uint256(keccak256(abi.encodePacked(dna, "<TAG>"))) % 16` where `<TAG>` is `"HP"`, `"ATK"`, `"DEF"`, `"EN"`.
- **Skills:** `bytes32 skHash = keccak256(abi.encodePacked(dna, "SKILLS"));`
  - `coreSkill = uint8(skHash[0]) % 2`
  - `tacticalSkill = uint8(skHash[1]) % 3`
  - `sigSkill = uint8(skHash[2]) % 2`
- **Level Clamping:** `L = (level == 0 ? 0 : (level > 20 ? 19 : level - 1))`. Exact base curves and `floor(base * iv * traitMult / 10000)` match Section 4 bit-for-bit.

---

### 6.5 XP Curve & Tier-Scaled Progression (Lv 1–20 in ~40 Wins)
- **XP Required for Next Level (Lv `L` → `L + 1`, for `L ∈ [1..19]`):**
  $$\text{xpForNextLevel}(L) = 80 + 20 \times (L - 1)$$
  - `Lv 1 → 2`: **`80 XP`** *(1 win vs Tier 0 guarantees an immediate Level 2 pop in a live demo!)*
  - `Lv 5 → 6`: `160 XP` | `Lv 10 → 11`: `260 XP` | `Lv 15 → 16`: `360 XP` | `Lv 19 → 20`: `440 XP`
  - **Total Cumulative XP (`Lv 1 → 20`):** $\sum_{L=1}^{19}(80 + 20(L-1)) = \mathbf{4,940\ XP}$.
  - Excess XP carries over across level-ups; automatic XP level-ups cap at **Lv 20** (XP stops incrementing once `level >= 20` or is stored cleanly without exceeding Lv 20 stat scaling).

| Opponent Tier | Preset Squad (or Wallet PvP Avg Level Bracket) | Win XP | Loss XP | Solo-Tier Wins to Lv 20 |
| :---: | :--- | :---: | :---: | :---: |
| **Tier 0** | **Crypt Initiates** (Lv 1–2) / Wallet Avg `Lv 1–4` | **`80 XP`** | `30 XP` | 62 |
| **Tier 1** | **Tomb Vanguard** (Lv 6–8) / Wallet Avg `Lv 5–10` | **`120 XP`** | `45 XP` | 42 |
| **Tier 2** | **Dread Coven** (Lv 13–15) / Wallet Avg `Lv 11–16` | **`160 XP`** | `60 XP` | 31 |
| **Tier 3** | **Lich King's Legion** (Lv 19–20) / Wallet Avg `Lv 17–20` | **`200 XP`** | `75 XP` | 25 |

- **Natural Climb Pacing (~36–41 Wins to Lv 20):** ~8 wins at Tier 0 (`640 XP` → Lv 6) → ~10 wins at Tier 1 (`1,840 XP` → Lv 11) → ~11 wins at Tier 2 (`3,600 XP` → Lv 17) → ~7 wins at Tier 3 (`5,000 XP` → **Lv 20**) = **36 wins** (or **~38–42 wins** including occasional losses / mixed tiers).
- **Wallet-vs-Wallet Dynamic Tier Bracket:** Uses `avgOppLevel = floor(sum(oppLevels) / 5)` mapped to the exact 4 brackets above so low-level alt accounts cannot be farmed for Tier 3 XP while high-level PvP pays full rewards.

---

### 6.6 Migration Script & Seeded 5v5 AI Squads (`migrations/2_deploy_contracts.js`)
- **Clean Deployment:** Remove unused standalone deploys of `ZombieFactory`..`ZombieOwnership`; deploy only **`ZombieMarketplace`** and **`ZombieBattleArena(marketplace.address)`**, then call `marketplace.setBattleArena(arena.address)`.
- **Auto-Generated ABI Config (`cryptozombies_abi.js`):** Export both contracts for the frontend:
  ```js
  var cryptoZombiesABI = ...;
  var cryptoZombiesAddress = "0x...";
  var battleArenaABI = ...;
  var battleArenaAddress = "0x...";
  ```
- **Ganache Account Allocation (`accounts[0..9]`):**
  - `accounts[0]`: Deployer / Contract Owner (and default testing wallet).
  - `accounts[1..5]`: Existing **5 Marketplace Demo Listings** (`Alpha`, `Omega`, `Rotten`, `Vortex`, `Biter`, Zombie IDs `0..4`) — preserved unchanged.
  - `accounts[6..9]`: **4 Curated 5v5 AI Opponent Squads** (20 real minted NFTs, Zombie IDs `5..24`) minted via `mintSeededZombie()` with pre-computed deterministic DNAs guaranteeing balanced class comps:

| Preset ID | Tier | Account | Squad Name | Unit Levels | Curated 5v5 Class Comp |
| :---: | :---: | :---: | :--- | :---: | :--- |
| **`0`** | `0` | `accounts[6]` | **Crypt Initiates** | `1, 1, 1, 2, 2` | 2 Tanks, 2 Scouts, 1 Support |
| **`1`** | `1` | `accounts[7]` | **Tomb Vanguard** | `6, 6, 7, 7, 8` | 2 Tanks, 1 Scout, 2 Supports |
| **`2`** | `2` | `accounts[8]` | **Dread Coven** | `13, 13, 14, 14, 15` | 1 Tank, 2 Scouts, 2 Supports |
| **`3`** | `3` | `accounts[9]` | **Lich King's Legion** | `19, 19, 20, 20, 20` | 2 Tanks, 2 Scouts, 1 Support |

---

### 6.7 Automated Truffle & Node Test Coverage Plan
- **Replace Broken Legacy Test (`test/CryptoZombies.js`):** Currently references a nonexistent `CryptoZombies` artifact. Replace with two clean Truffle suites:
  1. **`test/ZombieMarketplace.test.js`:**
     - Starter minting (`5` free via `createRandomZombie` + 1-tx `mintStarterSquad`, 6th free reverts, selling a starter does NOT reset `freeMintsUsed`).
     - Paid `mintExtraZombie` (`0.01 ETH` succeeds, wrong ETH reverts), unique DNA on identical names, immediate `readyTime <= now`.
     - Marketplace list/buy/cancel, `_transfer` approved-caller ownership count fix, and lock enforcement (`listZombie` / `transferFrom` / `changeDna` revert while locked in battle).
     - `onlyBattleArena` and `onlyOwner` access control checks.
  2. **`test/ZombieBattleArena.test.js`:**
     - **DNA / Stat Parity:** Cross-check Solidity `getZombieBuild` & `getZombieStats` against a JS reference implementation across all 3 classes, all 12 traits, all skill roll indices, Lv 1, Lv 10, Lv 20, and Lv 25 clamping (exact integer equality).
     - **5v5 Start Validation:** Rejects non-owned zombie, duplicate zombie ID in squad, zombie on cooldown, zombie listed on Marketplace, player already in an active battle, invalid preset, or self-wallet battle.
     - **Complete & Progression:** Verifies `replayHash` stored & emitted, 60-second cooldown enforced then cleared via `time.increase(61)`, tier-scaled XP payouts across Tiers `0..3` & Wallet PvP dynamic brackets, multi-level rollover, Lv 20 cap, and **zero mutation** (`winCount`/`lossCount`/`readyTime`/`zombieLocked`) on opponent/defending zombies.
     - **Abandon Escape Hatch:** `abandonBattle()` unlocks squad, sets 60s cooldown, increments `lossCount`, awards `0 XP`, and allows starting a new battle after cooldown.
     - **Bytecode Budget Guard:** Asserts both `ZombieMarketplace` and `ZombieBattleArena` deployed bytecodes are strictly `< 24,576` bytes.
- **Existing Node Tests (`tests/*.test.js`):** Keep all 4 existing frontend/wallet/adapter Node test suites passing with zero regressions.

---

## 7. Frontend Battle Arena Architecture & Asset Spec (Deep-Dive 4 Locked)

### 7.1 Modular JS Architecture (4 UMD/IIFE Files — Browser + Node Testable)
Matching the existing vanilla UMD/IIFE script pattern in [wallet-bridge.js](file:///d:/Downloads/Cryptozombie%20demo%20package/Cryptozombie%20demo%20package/559-blockchain-midterm/wallet-bridge.js) and [ammar-marketplace-ui.js](file:///d:/Downloads/Cryptozombie%20demo%20package/Cryptozombie%20demo%20package/559-blockchain-midterm/ammar-marketplace-ui.js) (`window.*` + `module.exports`, zero bundler), all battle functionality is organized into **4 dedicated JS modules** loaded via `<script>` tags in [index.html](file:///d:/Downloads/Cryptozombie%20demo%20package/Cryptozombie%20demo%20package/559-blockchain-midterm/index.html):

**Script Load Order:** `cryptozombies_abi.js` → `wallet-bridge.js` → `marketplace-adapter.js` → `ammar-marketplace-ui.js` → **`battle-engine.js`** → **`battle-ai.js`** → **`battle-renderer.js`** → **`battle-ui.js`**.

| Module | Global / Export | Core Responsibilities | Dependencies |
| :--- | :--- | :--- | :--- |
| **`battle-engine.js`** | `BattleEngine` | Pure headless state machine & rules engine: Solidity-parity DNA → Class/Trait/Stats/Skills derivation (`keccak256` injectable for Node or `web3.utils.keccak256` in browser), full 21-skill catalog & trait metadata, `21×13` map geometry & Soul Well coordinates, BFS movement & dash pathing, deterministic combat math ($K=25$), status effects, push physics & lethal push order, gravestone 3-turn respawn, live **projected next-tick Essence calculator** (`getProjectedNextTick(state)`), `Undo Move` pre-action snapshot, compact action log serializer & `computeReplayHash()`. | **Zero DOM / Web3** (100% Node unit-testable) |
| **`battle-ai.js`** | `BattleAI` | Pure deterministic 5v5 tactical AI: Phase 0 visible deployment (`x: 18..20`), Layer 1 Enemy Danger Map, Layer 2 Macro Well Planner (`WIN_NOW` / `DENY_LETHAL` / `STANDARD`), Layer 3 4-phase synergy activation order, `Move → Act` & `Act → Move` utility scorer, centralized `AI_WEIGHTS` config, and strict deterministic tie-breakers. | `BattleEngine` only (100% Node unit-testable) |
| **`battle-renderer.js`** | `BattleRenderer` | `21×13` `<canvas>` 2D renderer & shared **DNA Sprite Strip Cache** (`ZombieSpriteCache` reused by My Zombies, Marketplace, and Battle Arena), extensible `SpriteController` (`idle`/`walk`/`attack`/`hurt`/`ko` hooks, v1 walk-cycle fallback + procedural juice), procedural crypt flagstones, Soul Well pillars & 12-tile diamond auras, pixel-art gravestones, reach/AoE/push-collision previews, floating combat text, and live CSS theme palette synchronization. | Canvas 2D + `BattleEngine` |
| **`battle-ui.js`** | `BattleUI` | Battle Arena tab controller: view state machine (`RECOVERY → LOBBY → DEPLOY → COMBAT → SUMMARY`), 5v5 squad picker, 4 AI preset + Wallet PvP loaders, canvas pointer hit-testing (`hover`/`click`), sequential AI turn playback (`1× / 2×` speed), live **500-point mirrored Essence Race Bar**, Unit Inspector & Combat Log bindings, `Undo Move` (`Esc`/`Z` or button), and `CryptoZombiesWalletBridge` tx orchestration (`startPresetBattle`, `startWalletBattle`, `completeBattle`, `abandonBattle`). | DOM + `WalletBridge` + `BattleEngine` + `BattleAI` + `BattleRenderer` |

```mermaid
flowchart TD
  BE["battle-engine.js\nPure Rules, DNA->Stats/Skills\nReplay Hash & Next-Tick Math"]
  BAI["battle-ai.js\nDeterministic 5v5 Tactical AI"]
  BR["battle-renderer.js\n21x13 Canvas + Shared DNA Sprite Cache\nExtensible SpriteController"]
  BUI["battle-ui.js\nArena State Machine, HUD, Inputs\nWalletBridge 2-Tx Lifecycle"]
  IDX["index.html\nMy Zombies & Marketplace Cards"]

  BE --> BAI
  BE --> BR
  BE --> BUI
  BE -- "DNA Class/Trait/Stats/Skills" --> IDX
  BAI --> BUI
  BR --> BUI
  BR -- "Shared Pre-Baked Sprite Strips" --> IDX
```

---

### 7.2 `21×13` `<canvas>` Layout, Scaling & 10-Theme Palette Strategy
- **Expanded Desktop Battle Viewport:** While the **Battle Arena** tab is active, `.app-container` expands cleanly via a modifier class (e.g. `.app-container.battle-wide { max-width: 1360px; }`) while **My Zombies** and **Marketplace** stay at the existing `1200px` width.
- **Logical Canvas Resolution (`1008×624`):**
  - Exact integer tile grid: **`21` cols × `13` rows × `48×48 px` per tile = `1008×624` logical pixels**.
  - Crisp pixel-art rendering (`ctx.imageSmoothingEnabled = false`) with responsive CSS scaling (`width: 100%; max-width: 1008px; aspect-ratio: 21 / 13;`) so the full battlefield, top race bar, right inspector/log sidebar (`280px`, aligned flush from the top of the canvas to the bottom of the Skill Action Dock), and bottom skill dock fit comfortably in a standard `1080p`/`900p` viewport without vertical scrolling.
  - On narrower screens (`< 1180px`), the right Inspector/Log sidebar stacks cleanly below the Skill Action Dock.
- **10 On-Chain CSS Theme Integration (`body[data-theme="0..9"]`):**
  - `applyTheme()` in [index.html](file:///d:/Downloads/Cryptozombie%20demo%20package/Cryptozombie%20demo%20package/559-blockchain-midterm/index.html) dispatches `window.dispatchEvent(new CustomEvent('arena:themechange', { detail: { themeId } }))`.
  - `battle-renderer.js` reads `getComputedStyle(document.body)` (`--bg`, `--surface`, `--surface-elevated`, `--border`, `--accent`, `--accent-rgb`, `--gold`, `--text`, `--text-muted`) into a live `themePalette` object on load and on every theme preview/save.
  - **Fixed Semantic Team Colors (Zero Theme Collision):** Because Themes 3 (`Crimson #ef4444`) and 5 (`Plasma #ec4899`) overlap with standard red enemy markers, canvas gameplay colors stay **fixed high-contrast semantic hues** across all 10 themes while the active CSS theme drives the **crypt perimeter trim, active selection reticle, ambient stone lighting, and all DOM HUD chrome**:
    - **Player Team:** Cyan (`#38bdf8` fill / `#7dd3fc` highlight / `rgba(56, 189, 248, 0.22)` Well & preview tint)
    - **Enemy Team:** Crimson (`#f43f5e` fill / `#fda4af` highlight / `rgba(244, 63, 94, 0.22)` Well & preview tint)
    - **Neutral Soul Well:** Amber (`#fbbf24` rune glow / `rgba(251, 191, 36, 0.16)` zone tint)
    - **Tactical Tile Overlays:** Walkable BFS = soft cyan (`rgba(56, 189, 248, 0.28)`), Dash/Stride range = amber (`rgba(251, 191, 36, 0.30)`), Attack/Cleaves/Targets = crimson (`rgba(244, 63, 94, 0.34)`), Ally Buff/Revive targets = emerald (`rgba(52, 211, 153, 0.34)`), Push landing & collision warning = bright orange arrow + impact burst icon.

---

### 7.3 Walk-Cycle-Only v1 Sprite Controller & Procedural Battlefield Assets
- **Measured User-Authored Spritesheets (`assets/*.png`):**
  - 6 grayscale PNG strips (`559_Zombie_BW_Back_Leg.png`, `Back_Arm`, `Torso`, `Front_Leg`, `Front_Arm`, `Head`), each **`448×64` px** (`7` frames × `64×64`).
  - Combined opaque pixel bounds in Frame 0: **`x = 16..56` (`41px` wide)**, **`y = 6..62` (`57px` tall)**, feet grounded near `y = 62`, naturally **facing RIGHT**.
  - **2.5D Board Projection:** Sprites render at **`56×56 px`** anchored to tile bottom-center above the inline bottom bar, drawn in strict **`y`-sorted row order** (`y = 0 → 12`). Facing is strictly fixed by team: Player units **always face right** (`scaleX = +1`, behind = left tile `x - 1`) and Enemy units **always face left** (`scaleX = -1`, behind = right tile `x + 1`), providing clean directional clarity for `Backstab Lunge`.
- **Shared Pre-Baked DNA Strip Cache (`ZombieSpriteCache`):**
  - Replaces the legacy per-card 60 FPS re-compositing loop in [index.html](file:///d:/Downloads/Cryptozombie%20demo%20package/Cryptozombie%20demo%20package/559-blockchain-midterm/index.html#L596-L651).
  - On first request for a `dna` + `animKey`, composites all 6 grayscale strips once using the exact existing `cosineGradient` + `multiply` + `destination-in` pipeline onto a single cached offscreen `448×64` `<canvas>` (`Map<string, HTMLCanvasElement>`).
  - Every card (My Zombies, Marketplace, Squad Picker) and every unit on the `21×13` battle canvas renders in **1 `drawImage` call**, synchronized to a single shared animation clock.
- **Extensible `SpriteController` (Walk-Cycle-Only v1, Zero-Refactor Drop-In for Future Sheets):**
  - Every animated unit owns a `SpriteController` reading from a declarative `ANIM_MANIFEST`:
    ```js
    const ANIM_MANIFEST = {
      idle:   { sheet: "walk", frames: 7, fps: 3.5, loop: true,  procedural: "none" },
      walk:   { sheet: "walk", frames: 7, fps: 11,  loop: true,  procedural: "slide" },
      attack: { sheet: "walk", frames: 7, fps: 14,  loop: false, procedural: "lunge" },
      hurt:   { sheet: "walk", frames: 7, fps: 8,   loop: false, procedural: "flashShake" },
      ko:     { sheet: "walk", frames: 7, fps: 6,   loop: false, procedural: "crumbleToGrave" }
    };
    ```
  - In **v1**, all 5 states fall back cleanly to the user's existing `"walk"` spritesheet, differentiated by animation cadence and lightweight procedural polish (tile-to-tile smooth interpolation during `walk`, directional `10px` lunge + slash/cleave/push VFX arc during `attack`, `120ms` white/red flash + `3px` micro-shake during `hurt`, fade-out into pixel-art Gravestone during `ko`). Adding dedicated `attack`/`hurt`/`ko` PNG strips in v2 requires **only** registering their asset paths in `ANIM_MANIFEST`.
- **Unit Tile Signifiers & Procedural Battlefield Art:**
  - **On-Tile Unit HUD:** Ground faction ring (Player Cyan / Enemy Crimson, brighter when ready, dimmed `0.55` saturation/opacity after acting), compact class badge (`S` Scout / `T` Tank / `+` Support) at bottom-left, crisp dual **HP bar + EN bar inline immediately to the right of the class badge** along the bottom edge (keeping the sprite head unobstructed), top-left ready dot, and tiny status pips (`SLW`/`SNR`/`VLN`/`WKN`/`DRN`/`IMM`/`DEF`/`ATK`/`MOV`).
  - **Procedural Crypt Board:** Deterministic per-tile seeded flagstone shading & subtle cracks (`21×13`), faint coordinate trim, glowing deployment zone borders (`x: 0..2` Player, `x: 18..20` Enemy).
  - **3 Soul Wells (`(8,2)`, `(10,6)`, `(12,10)`):** Impassable pixel-art crypt obelisk/brazier on the center cell with pulsing soul flame, bordered 12-tile diamond zone tinted by active majority (`Cyan` / `Crimson` / `Amber Neutral`), and a live `+(R+1)` floating badge on each Well.
  - **Gravestones:** Procedural pixel-art carved headstone with team-colored ribbon and bold centered respawn countdown (`3` → `2` → `1`).
  - **Combat VFX (Visual-Only v1, Zero Web Audio):** Slash/cleave arcs, knockback dust trails, collision impact starbursts, buff/debuff rising aura rings, Soul Essence orbs drifting toward the top bar on tick, and floating numbers (`-42`, `COLLISION -18`, `VULN`, `+4 ESSENCE`, `REVIVED!`).

---

### 7.4 Battle Arena UX State Machine, 500-Point Mirrored Essence Bar & Wireframes

The **Battle Arena** tab (`#battle`) runs a clean 5-state UI machine:

1. **`RECOVERY` (Auto-checked on tab open / wallet connect):** Queries `battleArena.activeBattleByPlayer(userAccount)`. If non-zero, displays a prominent top recovery banner offering **Resume Match** (if matching `localStorage` battle snapshot exists) or **Abandon Battle & Unlock Squad** (`abandonBattle(battleId)` via `WalletBridge`).
2. **`LOBBY` (Squad Selection & Opponent Picker):**
   - **Onboarding Strip** (shown when wallet owns `< 5` zombies): displays `Free Mints Remaining: X / 5`, a 1-click **`Mint Starter Squad (Free, 1 Tx)`** button calling `mintStarterSquad()`, and a quick jump to Marketplace.
   - **Your 5-Zombie Squad Tray (Left):** 5 slots with live class composition summary (e.g. `2 Tank · 2 Scout · 1 Support`), **`Auto-Pick Ready 5`** / **`Clear`** helpers, and a selectable grid of owned zombies (Listing / Cooldown with live countdown / Battle-Locked zombies visibly badged & disabled).
   - **Opponent Selector (Right):** Two sub-tabs:
     - **AI Presets (4 Tiers):** Tier 0 *Crypt Initiates* (`Lv 1–2 · 80/30 XP`), Tier 1 *Tomb Vanguard* (`Lv 6–8 · 120/45 XP`), Tier 2 *Dread Coven* (`Lv 13–15 · 160/60 XP`), Tier 3 *Lich King's Legion* (`Lv 19–20 · 200/75 XP`) — selecting any tier previews all 5 enemy zombies (class, level, trait, skills).
     - **Wallet PvP (Async 5v5):** Address input (plus quick-pick dropdown of seeded/recent wallets) → loads target wallet's zombies → choose 5 (or auto-pick top 5) → displays dynamically computed XP tier bracket.
   - **Primary CTA:** **`Start 5v5 Battle (Gas Only)`** → executes `startPresetBattle` or `startWalletBattle` via `WalletBridge`.
3. **`DEPLOY` (Pre-Battle Counter-Deployment on Live `21×13` Canvas):**
   - Enemy AI units are already visibly placed in `x: 18..20` (clickable/hoverable to inspect stats & skills before deploying).
   - Player's left `3×13` zone (`x: 0..2`) illuminates; player places their 5 units from the bottom tray (click-to-place, click-to-swap, plus **`Auto-Deploy`** button).
   - Once all 5 units are positioned → **`Begin Battle`** unlocks and starts Round 1 (Player Turn).
4. **`COMBAT` (Active `21×13` Tactical HUD + Mirrored 500-Point Essence Race Bar):**
   - **Unified 500-Point Mirrored Influence/Essence Race Bar (Top of HUD):**
     - Spans the full arena header width representing **`500` total points split at the exact center `250` Victory Line**:
       - **Left Half (`0 → 250`, Player Cyan):** Solid bar fills **left-to-center** for current Player Essence. Directly ahead of the solid edge, a **semi-transparent striped preview segment** (`rgba(56, 189, 248, 0.40)`) extends toward center showing the exact **projected next-turn Essence gain** (`+2` per living non-Soul-Drained player unit inside a Soul Well + `+(R + 1)` per player-controlled Well).
       - **Right Half (`250 ← 0`, Enemy Crimson):** Solid bar fills **right-to-center** for current Enemy Essence, with a matching **semi-transparent striped preview segment** (`rgba(244, 63, 94, 0.40)`) extending leftward showing the Enemy's exact projected next-turn Essence gain given current board control.
       - **Numeric Callouts & Lethal Telegraph:** Left readout `YOU 112 (+16) / 250`, right readout `250 / (+12) 98 ENEMY`, center `250` Victory Crest (pulses gold/warning whenever either team's projected semi-transparent segment reaches or crosses the `250` center line!).
       - Updates **live in real time** after every move, push, kill, revive, or Soul Drain so the player immediately sees the exact point swing of every tactical play.
   - **Combat Controls & v1 UX Polish (Strictly Visual, No Audio):**
     - **Full-Turn Undo (`Z` / `Ctrl+Z`):** Every move, skill/attack, and wait during the player's turn pushes a lightweight state snapshot onto `state.undoStack`, letting the player step back all the way to the start of the turn (rolling back positions, HP/EN, statuses, gravestones, bonus Essence, `actionLog`, and Combat Log entries; cleared on `End Turn`).
     - **AI Playback Speed (`1× / 2×`):** Toggle button in the top bar switching enemy turn animation pacing between `1×` (`~450 ms/step`) and `2×` (`~220 ms/step`).
     - **Rich Hover Previews:** Hovering a target tile with a skill armed previews exact deterministic damage (`K=25`), `Vulnerable` multiplier, **Lethal** skull tag, push trajectory arrow + collision damage warning, or Well control flip preview.
5. **`SUMMARY` (Post-Battle Settlement Modal):**
   - Displays **Victory / Defeat**, Final Essence (`Player vs Enemy`), Rounds Played, Well Control breakdown, computed `replayHash` (`0x...`), and **`Record Battle & Claim XP`** button (`completeBattle` via `WalletBridge`).
   - Upon transaction receipt, animates each zombie's XP gain and highlights any **`LEVEL UP!`** popups before returning to Lobby or My Zombies.

#### Combat HUD Wireframe (Expanded `1360px` Desktop Layout)
```text
+-----------------------------------------------------------------------------------------+
|  YOU  112 (+16)                      Round 5 · +6/Well                         (+12) 98 |
|  [=============:::::                         |250|                    :::::==========]  |
|   ^ solid cyan  ^ semi-transparent next-tick  ^ WIN LINE   next-tick ^     solid red ^  |
|  Wells: [NW: YOU] [C: NEUTRAL] [SE: ENEMY]                                              |
|  PLAYER (3/5 Ready)             [Undo (Z)]  [AI Speed: 1x]  [End Turn]  [Abandon]       |
+-------------------------------------------------------------+---------------------------+
|                                                             | UNIT INSPECTOR (full)     |
|                                                             | [Sprite] Bone Crusher #12 |
|             21 x 13 TACTICAL CANVAS (1008 x 624)            | [TANK]  Ossified (++DEF)  |
|                                                             | HP  148 / 165 [=======  ] |
|   - 48x48 tiles, 56x56 y-sorted DNA walk-cycle sprites      | EN   92 / 115 [======   ] |
|   - Inline bottom-left Class badge + HP/EN bars             | ATK 11 | DEF 21 | MOV 5   |
|   - Soul Wells at (8,2), (10,6), (12,10) w/ 12-tile aura    | Status: [DEF+ 2t] [IMM 2t]|
|   - Click unit -> Blue BFS tiles -> Pick skill -> Red AoE   | Skills: Shove / Ram /     |
|   - Hover enemy -> Exact dmg + Push arrow + Collision dmg   |         Crypt Bulwark     |
+-------------------------------------------------------------+---------------------------+
| Bone Crusher [EN 92/115] | [Basic 0] [Shove 20] [Ram 45]    | COMBAT LOG (scrollable,   |
|   [Bulwark 75] [Wait (W)]                                   | aligned flush w/ bottom   |
| Preview: "Battering Ram -> 24 dmg + Push 2 (+14 collision)" | of Unit Actions dock)     |
+-------------------------------------------------------------+---------------------------+
```

---

### 7.5 Zombie Card & Toolbar Upgrades (My Zombies & Marketplace)
Both **My Zombies** and **Marketplace** reuse `BattleEngine.getZombieBuild(dna)` / `getZombieStats(dna, level)` (zero extra RPC calls per card) and `BattleRenderer.ZombieSpriteCache` (single shared animation clock):

- **Compact Collector Card Layout (Shared Across Tabs):**
  - **Sprite Stage:** `LVL X` badge (top-left), **Class pill** (`Scout` / `Tank` / `Support` with distinct semantic icon/tint, bottom-left), and status badge (top-right: `Listed: X ETH` or `In Battle`).
  - **Title & Trait Row:** Zombie Name + `#id`, followed by **Named Trait pill** (e.g. `Frenzied · ++ATK +EN` with full modifier tooltip).
  - **Inline 5-Stat Strip:** Compact horizontal `HP | ATK | DEF | EN | MOV` bar replacing the old raw DNA-heavy box (full DNA still accessible on hover/subtitle).
  - **Visible 3-Skill Chip Row:** Three compact pills showing Core (`20`), Tactical (`45`), and Signature (`75`) skill names with rich hover tooltips (EN cost, range/shape, exact effect text) so buyers and players can evaluate loadouts at a glance.
  - **My Zombies Specifics:**
    - **XP Progress Bar:** Reads `zombieXp(id)` from `ZombieMarketplace` and renders `XP 40 / 80` to next level (or `LV 20 STAT CAP` badge once `level >= 20`).
    - **Battle Lock Guard:** While `zombieLocked(id) === true`, shows `In Battle` badge and disables `List for Sale` & `Rename` buttons with a clear tooltip.
    - **Demo Level-Up Label:** Existing `Level Up (0.001 ETH)` button is labeled `Level Up (0.001 ETH · Demo)`.
    - **Upgraded My Zombies Toolbar:** Shows **`Free Mints: X / 5`**, keeps name input + **`Create Free Zombie`** while free mints remain, adds 1-click **`Mint Starter Squad (Free)`** (`mintStarterSquad()`), and automatically switches to **`Mint Extra Zombie (0.01 ETH)`** (`mintExtraZombie()`) once all 5 free mints are used.
  - **Marketplace Specifics:**
    - Adds a **Class Filter dropdown** (`All Classes`, `Scout`, `Tank`, `Support`) alongside the existing sort dropdown (`Price: Low → High`, `Price: High → Low`, `Level: High → Low`).

---

### 7.6 Frontend & Engine Node Test Coverage
In addition to the Truffle smart contract suites in Section 6.7 and the 4 existing Node test suites (`tests/*.test.js`), add two pure-Node battle test suites:
- **`tests/battle-engine.test.js`:** DNA derivation parity vectors (matching `ZombieBattleArena.sol` across all 3 classes, 12 traits, skill slots, Lv 1–20 + Lv 25 clamping), BFS pass-through & impassable Soul Well centers, `K=25` damage & `Vulnerable` math, push collision (`10%` Max HP terrain & dual-unit zombie collision), lethal push gravestone placement, 3-turn gravestone respawn, non-sticky Well scoring & `R+1` escalation, `getProjectedNextTick()`, `Undo Move` rollback, and deterministic `computeReplayHash()`.
- **`tests/battle-ai.test.js`:** Deterministic Phase 0 deployment on `x: 18..20`, zero-RNG repeatability across repeated runs, `WIN_NOW` / `DENY_LETHAL` urgency transitions, anti-deathball Well splitting, `Necrotic Surge` revive-first activation order, push-out-of-Well vs cross-buffer-hazard avoidance, and `< 10 ms` full 5-unit turn execution benchmark.

---

## 8. Planned Deep-Dive Topics (Roadmap for Subsequent Sessions)

All 4 planned deep-dives are now **locked** and ready for phased implementation:

1. **Deep-Dive 1 — Skill Pools, Traits/Natures, Combat Math & Zone Scoring (`[LOCKED]`):**
   - Locked 12 `++ / +` (`+12% / +5%`) DNA Traits, fixed `MOV` (`7 / 5 / 5`), ~15% DNA variance, Lv 1–20 stat curves, hyperbolic combat math ($K = 25$), `20 / 45 / 75` EN economy (`15 + 20%` hybrid regen, `75%` starting EN), 21-skill class pools (12 loadouts/class, zero healing, zero AoE push), `21×13` diagonal Soul Wells, non-sticky active capture, and flat global round escalation (`+(R + 1)` per controlled Well).
2. **Deep-Dive 2 — Enemy AI Behavior (`[LOCKED]`):**
   - Locked single unified deterministic 5v5 tactical AI (zero RNG, `< 10 ms` turn eval), visible-first class-aware deployment on `x: 18..20`, 3-layer turn pipeline (lightweight Enemy Danger Map + Squad Macro Well Planner with `WIN_NOW`/`DENY_LETHAL`/`STANDARD` anti-deathball splits tied to `WellControlBonus(R) = R + 1` + 4-phase synergy activation order), `Move → Act` / `Act → Move` utility scoring with pillar-backed positioning, enemy-into-enemy vs friendly-fire collision evaluation, lethal push gravestone ejection, cross-buffer push safety, and skill-specific heuristics for all 21 skills.
3. **Deep-Dive 3 — Smart Contract, Migration & Test Architecture (`[LOCKED]`):**
   - Locked 2-contract split (`ZombieMarketplace` minimal battle hooks + standalone `ZombieBattleArena.sol`, solc `0.4.25` optimizer enabled, EIP-170 `< 24 KB` safe, struct backward-compatible), strictly **5v5** free gas-only battles with `abandonBattle()` escape hatch and Marketplace-vs-Battle lock safety, **5 free mints/wallet** (`createRandomZombie` + 1-tx `mintStarterSquad`) plus `0.01 ETH` `mintExtraZombie`, tier-scaled XP (`80 + 20*(L-1)`, `4,940 XP` total, ~36–41 wins to Lv 20, instant Lv 1→2 first win), **4 curated Lv 1–20 5v5 AI squads** on `accounts[6..9]` + Wallet-vs-Wallet async 5v5 with **zero offline loss penalty** for defending teams, ~60-second presentation talking points, and full Truffle + Node parity test plan.
4. **Deep-Dive 4 — Frontend Battle Arena Architecture & Asset Spec (`[LOCKED]`):**
   - Locked 4-file UMD/IIFE modular JS architecture (`battle-engine.js`, `battle-ai.js`, `battle-renderer.js`, `battle-ui.js`), expanded `1360px` Battle tab layout with `1008×624` (`21×13 × 48×48` tile) canvas + `280px` full-height Inspector/Log sidebar (flush with bottom of Skill Dock) + unified **500-point mirrored Essence Race Bar** (left-to-center Player / right-to-center Enemy toward the `250` midpoint with live semi-transparent next-turn gain projections), fixed semantic canvas team colors (Cyan / Crimson / Amber) paired with live 10-theme CSS chrome, shared pre-baked `448×64` DNA sprite strip cache + extensible walk-cycle-only v1 `SpriteController`, compact upgraded collector cards with visible 3-skill chips & Marketplace class filter, and visual-only v1 polish (**Undo Move** + **AI Speed `1×/2×`**).
