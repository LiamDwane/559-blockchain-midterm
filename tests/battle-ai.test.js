const test = require("node:test");
const assert = require("node:assert/strict");
const BE = require("../battle-engine.js");
const AI = require("../battle-ai.js");

const PRESET_0 = [
  { id: 5, name: "Crypt Brute",    dna: "1123456789011200", level: 1 }, // Tank
  { id: 6, name: "Tomb Guard",     dna: "2345678912341000", level: 1 }, // Tank
  { id: 7, name: "Ash Stalker",    dna: "3456789123451400", level: 1 }, // Scout
  { id: 8, name: "Grave Runner",   dna: "4567891234561400", level: 2 }, // Scout
  { id: 9, name: "Blight Acolyte", dna: "5678912345671700", level: 2 }  // Support
];

const PRESET_1 = [
  { id: 10, name: "Iron Ossuary", dna: "6789123456782100", level: 6 }, // Tank
  { id: 11, name: "Crypt Warden", dna: "7891234567894200", level: 6 }, // Tank
  { id: 12, name: "Dusk Reaver",  dna: "8912345678912600", level: 7 }, // Scout
  { id: 13, name: "Soul Weaver",  dna: "9123456789124300", level: 7 }, // Support
  { id: 14, name: "Hex Cantrip",  dna: "1928374655642800", level: 8 }  // Support
];

const PRESET_3 = [
  { id: 20, name: "Lich Bulwark",        dna: "7382911928377200", level: 19 }, // Tank
  { id: 21, name: "Obsidian Juggernaut", dna: "8291192837462700", level: 19 }, // Tank
  { id: 22, name: "Soul Harvester",      dna: "9119283746556100", level: 20 }, // Scout
  { id: 23, name: "Grim Executioner",    dna: "1357924680248900", level: 20 }, // Scout
  { id: 24, name: "Arch Necrolord",      dna: "2468013579132700", level: 20 }  // Support
];

// ============================================================================
// 1. Phase 0: Deterministic Pre-Battle Deployment on x: 16..18
// ============================================================================

test("Phase 0 deployment places all 5 AI units deterministically in x: 16..18 on role anchors without 3-unit clumping", () => {
  for (const squad of [PRESET_0, PRESET_1, PRESET_3]) {
    const s1 = BE.createBattleState(PRESET_0, squad);
    const s2 = BE.createBattleState(PRESET_0, squad);
    const p1 = AI.deploySquad(s1, "enemy");
    const p2 = AI.deploySquad(s2, "enemy");

    assert.deepEqual(p1, p2, "Deployment must be 100% deterministic");
    assert.equal(p1.length, 5);

    const occupied = new Set();
    for (const pl of p1) {
      assert.ok(pl.x >= 16 && pl.x <= 18, `x=${pl.x} must be in 16..18`);
      assert.ok(pl.y >= 0 && pl.y <= 12, `y=${pl.y} must be in 0..12`);
      const key = `${pl.x},${pl.y}`;
      assert.equal(occupied.has(key), false, "No overlapping deployment tiles");
      occupied.add(key);

      // No unit should have 2+ orthogonally adjacent allies (no 3-unit cleave cluster)
      const adj = p1.filter((o) => o.unitId !== pl.unitId && BE.manhattan(o.x, o.y, pl.x, pl.y) === 1).length;
      assert.ok(adj <= 1, `Deployed unit ${pl.unitId} has ${adj} adjacent allies (cleave cluster!)`);
    }
  }

  // Verify specific role anchors on Preset 1 (2 Tanks, 1 Scout, 2 Supports)
  const s = BE.createBattleState(PRESET_0, PRESET_1);
  const placements = AI.deploySquad(s, "enemy");
  const byPos = new Map(placements.map((p) => [`${p.x},${p.y}`, BE.getUnitById(s, p.unitId)]));
  assert.equal(byPos.get("16,6").className, "Tank", "Anchor 1 (16,6) must be primary Tank");
  assert.equal(byPos.get("16,10").className, "Tank", "Anchor 2 (16,10) must be secondary Tank");
  assert.equal(byPos.get("17,7").className, "Support", "Anchor 3 (17,7) must be primary Support");
  assert.equal(byPos.get("16,2").className, "Scout", "Anchor 4 (16,2) must be NW flanking Scout");
  assert.equal(byPos.get("17,10").className, "Support", "Anchor 5 (17,10) must be second Support");
});

// ============================================================================
// 2. Layer 1: Enemy Danger Map (incomingDamage, cleaveThreat, pushOutRisk)
// ============================================================================

test("Layer 1 Danger Map detects incomingDamage, cleaveThreat, and pillar-aware pushOutRisk", () => {
  const state = BE.createBattleState(
    [
      { unitId: "P1", classId: 1, maxHp: 140, atk: 12, def: 18, maxEn: 120, en: 100, mov: 5, x: 7, y: 6, skillIds: ["shove_strike", "battering_ram", "colossus_punt"] },
      { unitId: "P2", classId: 2, maxHp: 110, atk: 14, def: 12, maxEn: 130, en: 100, mov: 5, x: 5, y: 6, skillIds: ["cursed_sweep", "plague_miasma", "necrotic_surge"] }
    ],
    [
      { unitId: "E1", classId: 1, maxHp: 150, atk: 12, def: 18, maxEn: 120, en: 100, mov: 5, x: 11, y: 6 }
    ],
    { phase: "combat", activeTeam: "enemy" }
  );

  const dm = AI.computeDangerMap(state, "enemy");

  // Tile (11,6) is on the eastern rim of Center Well (9,6) — Player Tank P1 can reach (10,6) and push East OUT of Well!
  assert.equal(dm.at(11, 6).pushOutRisk, true, "Rim tile (11,6) must have pushOutRisk=true");
  assert.ok(dm.at(11, 6).incomingDamage > 0, "Reachable tile (11,6) must report incomingDamage > 0");
  assert.ok(dm.at(9, 5).cleaveThreat >= 1, "Support Plague Miasma / Cursed Sweep must register cleaveThreat");

  // Tile (18, 12) is far outside both player units' reach -> zero threat
  assert.equal(dm.at(18, 12).incomingDamage, 0);
  assert.equal(dm.at(18, 12).cleaveThreat, 0);
  assert.equal(dm.at(18, 12).pushOutRisk, false);
});

// ============================================================================
// 3. Layer 2: Urgency Modes (WIN_NOW / DENY_LETHAL / STANDARD Anti-Deathball)
// ============================================================================

test("Layer 2 Macro Planner transitions cleanly between STANDARD, DENY_LETHAL, and WIN_NOW", () => {
  // STANDARD mode with player deathballing 3 units in Center Well -> AI pivots away & caps <= 2 per Well!
  const stStd = BE.createBattleState(
    [
      { unitId: "P1", classId: 1, maxHp: 150, atk: 10, def: 16, maxEn: 100, x: 8, y: 6 },
      { unitId: "P2", classId: 1, maxHp: 150, atk: 10, def: 16, maxEn: 100, x: 9, y: 5 },
      { unitId: "P3", classId: 2, maxHp: 120, atk: 10, def: 12, maxEn: 120, x: 9, y: 7 },
      { unitId: "P4", classId: 0, maxHp: 90, atk: 16, def: 8, maxEn: 100, x: 2, y: 2 },
      { unitId: "P5", classId: 0, maxHp: 90, atk: 16, def: 8, maxEn: 100, x: 2, y: 10 }
    ],
    [
      { unitId: "E1", classId: 1, maxHp: 150, atk: 10, def: 16, maxEn: 100, x: 14, y: 6 },
      { unitId: "E2", classId: 1, maxHp: 150, atk: 10, def: 16, maxEn: 100, x: 14, y: 10 },
      { unitId: "E3", classId: 0, maxHp: 90, atk: 16, def: 8, maxEn: 100, x: 14, y: 2 },
      { unitId: "E4", classId: 0, maxHp: 90, atk: 16, def: 8, maxEn: 100, x: 14, y: 9 },
      { unitId: "E5", classId: 2, maxHp: 120, atk: 10, def: 12, maxEn: 120, x: 15, y: 7 }
    ],
    { phase: "combat", round: 4, activeTeam: "enemy", scores: { player: 60, enemy: 60 } }
  );

  const macroStd = AI.planMacroObjectives(stStd, "enemy");
  assert.equal(macroStd.urgencyMode, "STANDARD");
  // Center Well (index 1) has 3 player units -> must be lowest priority so AI splits across SE & NW!
  assert.equal(macroStd.wellPriorities[2].wellId, "CENTER", "AI must deprioritize 3-unit player deathball Well");
  for (let wi = 0; wi < 3; wi++) {
    assert.ok(macroStd.assignedCounts[wi] <= 2, `Anti-deathball cap violated on Well ${wi}: ${macroStd.assignedCounts[wi]}`);
  }
  const activeWells = macroStd.assignedCounts.filter((c) => c > 0).length;
  assert.ok(activeWells >= 2, "AI must split across at least 2 Wells");

  // DENY_LETHAL mode: player at 238, holding Center Well (3 units -> +6 + (R+2) = +13 at Round 5 -> 251 >= 250!)
  const stDeny = BE.cloneState(stStd);
  stDeny.round = 5;
  stDeny.scores.player = 238;
  stDeny.scores.enemy = 150;
  const macroDeny = AI.planMacroObjectives(stDeny, "enemy");
  assert.equal(macroDeny.urgencyMode, "DENY_LETHAL");

  // WIN_NOW mode: AI at 242 and can capture SE Well (at Round 5 -> +2 + 6 = +8 -> 250!)
  const stWin = BE.cloneState(stStd);
  stWin.round = 5;
  stWin.scores.player = 200;
  stWin.scores.enemy = 242;
  const macroWin = AI.planMacroObjectives(stWin, "enemy");
  assert.equal(macroWin.urgencyMode, "WIN_NOW");
});

// ============================================================================
// 4. Layer 3: Synergy Activation Order (Necrotic Surge Revive-First & Pre-Buffs)
// ============================================================================

test("Layer 3 activates Necrotic Surge FIRST and the revived ally immediately acts on the same AI turn", () => {
  const state = BE.createBattleState(
    [
      { unitId: "P1", classId: 0, maxHp: 80, hp: 80, atk: 14, def: 8, maxEn: 100, x: 9, y: 5 }
    ],
    [
      { unitId: "E_SCOUT", classId: 0, maxHp: 90, hp: 0, atk: 20, def: 8, maxEn: 100, en: 0, x: 10, y: 6, state: "gravestone", respawnTimer: 3, skillIds: ["rotting_slash", "reaping_arc", "soul_siphon"] },
      { unitId: "E_TANK",  classId: 1, maxHp: 150, hp: 150, atk: 12, def: 18, maxEn: 100, en: 80, x: 11, y: 6, skillIds: ["bone_slam", "battering_ram", "crypt_bulwark"] },
      { unitId: "E_SUPP",  classId: 2, maxHp: 110, hp: 110, atk: 12, def: 12, maxEn: 120, en: 100, x: 12, y: 6, skillIds: ["wither_touch", "plague_miasma", "necrotic_surge"] }
    ],
    { phase: "combat", round: 4, activeTeam: "enemy" }
  );

  const turn = AI.executeTurn(state, { autoEndTurn: false });

  // Support MUST activate first with Necrotic Surge (Phase 1)
  assert.equal(turn.steps[0].unitId, "E_SUPP");
  assert.equal(turn.steps[0].synergyPhase, 1);
  assert.equal(turn.steps[0].skillResult.skillId, "necrotic_surge");
  assert.equal(turn.steps[0].skillResult.revivedUnitId, "E_SCOUT");

  // Revived Scout MUST take its own turn immediately in the same AI turn!
  const scoutStep = turn.steps.find((s) => s.unitId === "E_SCOUT");
  assert.ok(scoutStep, "Revived ally E_SCOUT must act immediately on the same turn");
  assert.equal(BE.getUnitById(state, "E_SCOUT").state, "alive");
});

// ============================================================================
// 5. Push-Out-Of-Well vs Cross-Buffer Hazard Avoidance & Act -> Move
// ============================================================================

test("AI Tank ejects enemy out of Soul Well, and avoids cross-buffer hazard pushing enemy into another Well", () => {
  // Scenario A: Player unit on SE Well rim (13,10) — Tank at (12,10) can push East to (15,10) (neutral!) -> ejects!
  const stEject = BE.createBattleState(
    [{ unitId: "P1", classId: 0, maxHp: 100, hp: 100, atk: 14, def: 8, maxEn: 100, x: 13, y: 10 }],
    [{ unitId: "E1", classId: 1, maxHp: 160, hp: 160, atk: 12, def: 18, maxEn: 120, en: 100, x: 12, y: 10, skillIds: ["shove_strike", "battering_ram", "colossus_punt"] }],
    { phase: "combat", round: 5, activeTeam: "enemy" }
  );
  const pickEject = AI.pickNextUnitPlan(stEject, "enemy");
  assert.ok(
    pickEject.plan.skillId === "shove_strike" || pickEject.plan.skillId === "battering_ram" || pickEject.plan.skillId === "colossus_punt",
    `Expected push skill to eject enemy from SE Well, got ${pickEject.plan.skillId}`
  );
  AI.executeUnitPlan(stEject, pickEject.plan);
  assert.equal(BE.getWellForTile(BE.getUnitById(stEject, "P1").x, BE.getUnitById(stEject, "P1").y), null, "Enemy must be ejected out of SE Well");

  // Scenario B: Cross-Buffer Hazard — P1 is on neutral buffer tile (10,8) right between Center Well and SE Well.
  // Tank E1 at (10,7) pushing P1 South by 2 (Battering Ram) would knock P1 INTO SE Well at (10,10)!
  // Compare Battering Ram from (10,7) vs Bone Slam (non-push) from (10,7): Tank must NOT push P1 into SE Well!
  const stHazard = BE.createBattleState(
    [{ unitId: "P1", classId: 1, maxHp: 180, hp: 180, atk: 8, def: 18, maxEn: 100, x: 10, y: 8 }],
    [{ unitId: "E1", classId: 1, maxHp: 180, hp: 180, atk: 10, def: 18, maxEn: 120, en: 100, mov: 0, x: 10, y: 7, skillIds: ["bone_slam", "battering_ram", "crypt_bulwark"] }],
    { phase: "combat", round: 6, activeTeam: "enemy" }
  );
  const pickHazard = AI.pickNextUnitPlan(stHazard, "enemy");
  assert.notEqual(pickHazard.plan.skillId, "battering_ram", "AI must penalize (-70) pushing enemy across buffer into SE Well");

  // Scenario C: Push Immunity target steers Tank away from push toward Grave Anchor / Bone Slam
  const stImm = BE.createBattleState(
    [{ unitId: "P1", classId: 1, maxHp: 160, hp: 160, atk: 10, def: 18, maxEn: 100, x: 13, y: 10 }],
    [{ unitId: "E1", classId: 1, maxHp: 160, hp: 160, atk: 12, def: 18, maxEn: 120, en: 100, mov: 0, x: 12, y: 10, skillIds: ["shove_strike", "grave_anchor", "crypt_bulwark"] }],
    { phase: "combat", round: 5, activeTeam: "enemy" }
  );
  BE.applyStatus(BE.getUnitById(stImm, "P1"), "pushImmunity", { turns: 2 });
  const pickImm = AI.pickNextUnitPlan(stImm, "enemy");
  assert.equal(pickImm.plan.skillId, "grave_anchor", "Against Push-Immune target, Tank should prefer Grave Anchor over Shove Strike");
});

test("Act -> Move branch lets Scout execute a lethal strike and then step into an open Soul Well", () => {
  // Scout E1 starts at (14,10) adjacent to 1-HP enemy P1 at (15,10) (outside SE Well),
  // while SE Well tile (13,10) is 1 tile West. With Act -> Move, E1 kills P1 at (15,10) FIRST, then moves West into SE Well!
  const state = BE.createBattleState(
    [{ unitId: "P1", classId: 0, maxHp: 80, hp: 1, atk: 15, def: 5, maxEn: 100, x: 15, y: 10 }],
    [{ unitId: "E1", classId: 0, maxHp: 100, hp: 100, atk: 20, def: 8, maxEn: 100, en: 100, mov: 7, x: 14, y: 10, skillIds: ["rotting_slash", "reaping_arc", "soul_siphon"] }],
    { phase: "combat", round: 6, activeTeam: "enemy" }
  );

  const pick = AI.pickNextUnitPlan(state, "enemy");
  assert.equal(pick.plan.order, "act_move", "Scout should use Act -> Move to kill P1 then capture SE Well");
  AI.executeUnitPlan(state, pick.plan);
  assert.equal(BE.getUnitById(state, "P1").state, "gravestone");
  assert.equal(BE.getWellForTile(BE.getUnitById(state, "E1").x, BE.getUnitById(state, "E1").y).id, "SE");
});

// ============================================================================
// 6. Zero-RNG Repeatability & Centralized AI_WEIGHTS
// ============================================================================

test("Zero-RNG repeatability: two identical 5v5 AI-vs-AI matches produce identical scores, action logs, and replayHash", () => {
  function runFullMatch() {
    const s = BE.createBattleState(PRESET_1, PRESET_1, { battleId: 42 });
    AI.deploySquad(s, "enemy");
    AI.deploySquad(s, "player");
    BE.beginBattle(s);
    while (s.phase === "combat" && s.round <= 25) {
      AI.executeTurn(s);
    }
    return {
      winner: s.winner,
      round: s.round,
      scores: s.scores,
      turnsPlayed: s.turnsPlayed,
      log: BE.serializeActionLog(s),
      replayHash: BE.computeReplayHash(s)
    };
  }

  const run1 = runFullMatch();
  const run2 = runFullMatch();

  assert.ok(run1.winner === "player" || run1.winner === "enemy", "Match must reach 250 Essence victory");
  assert.deepEqual(run1, run2, "Full 5v5 match must be 100% bit-for-bit repeatable");

  // Verify centralized AI_WEIGHTS config is exposed and customizable
  assert.equal(AI.AI_WEIGHTS.crossBufferHazardPenalty, 70);
  assert.equal(AI.AI_WEIGHTS.winNowZoneMult, 3);
  const custom = AI.resolveWeights({ winNowZoneMult: 5 });
  assert.equal(custom.winNowZoneMult, 5);
  assert.equal(AI.AI_WEIGHTS.winNowZoneMult, 3, "resolveWeights must not mutate default AI_WEIGHTS");
});

// ============================================================================
// 7. Full 5-Unit AI Turn Performance Benchmark (< 10 ms)
// ============================================================================

test("Full 5-unit AI turn executes in strictly < 10 ms (warm 5v5 combat benchmark)", () => {
  // Warm up V8 JIT with 1 match first
  const warmup = BE.createBattleState(PRESET_0, PRESET_3);
  AI.deploySquad(warmup, "enemy");
  AI.deploySquad(warmup, "player");
  BE.beginBattle(warmup);
  while (warmup.phase === "combat" && warmup.round <= 15) {
    AI.executeTurn(warmup);
  }

  // Benchmark a full evenly-matched 5v5 game (all 5 units active with full Lv 20 kits)
  const bench = BE.createBattleState(PRESET_3, PRESET_3);
  AI.deploySquad(bench, "enemy");
  AI.deploySquad(bench, "player");
  BE.beginBattle(bench);

  const turnTimes = [];
  while (bench.phase === "combat" && bench.round <= 20) {
    const t0 = performance.now();
    AI.executeTurn(bench);
    turnTimes.push(performance.now() - t0);
  }

  assert.ok(turnTimes.length >= 10, "Benchmark must sample at least 10 full 5v5 turns");
  const avgMs = turnTimes.reduce((a, b) => a + b, 0) / turnTimes.length;
  const maxMs = Math.max(...turnTimes);

  assert.ok(avgMs < 10, `Average 5-unit AI turn (${avgMs.toFixed(2)} ms) must be < 10 ms`);
  assert.ok(maxMs < 10, `Max 5-unit AI turn (${maxMs.toFixed(2)} ms) must be < 10 ms`);
});
