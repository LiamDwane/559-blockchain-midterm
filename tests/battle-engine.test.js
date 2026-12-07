const test = require("node:test");
const assert = require("node:assert/strict");
const BE = require("../battle-engine.js");

// Load web3.min.js in Node solely to cross-check Keccak-256 & soliditySha3 parity
global.self = global;
const Web3 = require("../web3.min.js");

// ============================================================================
// Solidity-Verified Parity Vectors (matching contracts/zombiebattlearena.sol
// and test/ZombieBattleArena.test.js across all 3 classes, all 12 traits,
// all skill roll indices, and Lv 1 / 10 / 20 / 25 clamping)
// ============================================================================
const SOLIDITY_PARITY_VECTORS = [
  { dna: "1000000000000000", classId: 2, traitId: 2,  coreSkill: 0, tacticalSkill: 0, sigSkill: 0, lv1: [48, 8, 5, 90, 5],   lv10: [68, 14, 8, 118, 5],  lv20: [92, 20, 12, 150, 5] },
  { dna: "1000000000000100", classId: 2, traitId: 10, coreSkill: 1, tacticalSkill: 2, sigSkill: 1, lv1: [52, 8, 5, 100, 5],  lv10: [74, 13, 8, 132, 5],  lv20: [99, 19, 12, 168, 5] },
  { dna: "1000000000000200", classId: 0, traitId: 11, coreSkill: 0, tacticalSkill: 2, sigSkill: 0, lv1: [56, 11, 5, 90, 7],  lv10: [80, 18, 8, 119, 7],  lv20: [107, 26, 12, 151, 7] },
  { dna: "1000000000000300", classId: 0, traitId: 1,  coreSkill: 1, tacticalSkill: 0, sigSkill: 1, lv1: [54, 12, 5, 90, 7],  lv10: [77, 21, 8, 118, 7],  lv20: [103, 30, 12, 150, 7] },
  { dna: "1000000000000400", classId: 1, traitId: 3,  coreSkill: 1, tacticalSkill: 0, sigSkill: 0, lv1: [90, 6, 10, 82, 5],  lv10: [136, 9, 18, 108, 5], lv20: [187, 13, 27, 137, 5] },
  { dna: "1000000000000500", classId: 1, traitId: 4,  coreSkill: 1, tacticalSkill: 1, sigSkill: 0, lv1: [80, 5, 10, 83, 5],  lv10: [121, 8, 18, 110, 5], lv20: [166, 12, 27, 140, 5] },
  { dna: "1000000000000600", classId: 1, traitId: 9,  coreSkill: 0, tacticalSkill: 2, sigSkill: 0, lv1: [76, 6, 9, 98, 5],   lv10: [115, 9, 16, 129, 5], lv20: [158, 14, 25, 163, 5] },
  { dna: "1000000000000800", classId: 1, traitId: 6,  coreSkill: 1, tacticalSkill: 1, sigSkill: 0, lv1: [95, 6, 9, 82, 5],   lv10: [143, 9, 17, 108, 5], lv20: [197, 14, 25, 137, 5] },
  { dna: "1000000000000900", classId: 1, traitId: 8,  coreSkill: 1, tacticalSkill: 0, sigSkill: 1, lv1: [96, 6, 9, 89, 5],   lv10: [145, 9, 16, 117, 5], lv20: [199, 13, 24, 149, 5] },
  { dna: "1000000000001000", classId: 1, traitId: 0,  coreSkill: 1, tacticalSkill: 2, sigSkill: 1, lv1: [80, 6, 9, 83, 5],   lv10: [120, 9, 16, 110, 5], lv20: [165, 14, 24, 140, 5] },
  { dna: "1000000000001100", classId: 0, traitId: 7,  coreSkill: 0, tacticalSkill: 2, sigSkill: 0, lv1: [56, 11, 4, 87, 7],  lv10: [80, 19, 7, 115, 7],  lv20: [107, 27, 11, 146, 7] },
  { dna: "1000000000001300", classId: 1, traitId: 5,  coreSkill: 1, tacticalSkill: 2, sigSkill: 1, lv1: [74, 6, 9, 91, 5],   lv10: [111, 10, 17, 120, 5], lv20: [153, 14, 25, 153, 5] }
];

const SEEDED_PRESET_VECTORS = [
  { dna: "1123456789011200", cls: "Tank",    trait: "Ossified",  skills: ["Bone Slam", "Battering Ram", "Crypt Bulwark"] },
  { dna: "2345678912341000", cls: "Tank",    trait: "Putrid",    skills: ["Shove Strike", "Battering Ram", "Crypt Bulwark"] },
  { dna: "3456789123451400", cls: "Scout",   trait: "Restless",  skills: ["Marrow Pierce", "Ghost Stride", "Backstab Lunge"] },
  { dna: "4567891234561400", cls: "Scout",   trait: "Ravenous",  skills: ["Marrow Pierce", "Reaping Arc", "Backstab Lunge"] },
  { dna: "5678912345671700", cls: "Support", trait: "Putrid",    skills: ["Cursed Sweep", "Plague Miasma", "Necrotic Surge"] },
  { dna: "6789123456782100", cls: "Tank",    trait: "Ossified",  skills: ["Bone Slam", "Grave Anchor", "Colossus Punt"] },
  { dna: "7891234567894200", cls: "Tank",    trait: "Hulking",   skills: ["Shove Strike", "Battering Ram", "Colossus Punt"] },
  { dna: "8912345678912600", cls: "Scout",   trait: "Vicious",   skills: ["Rotting Slash", "Reaping Arc", "Soul Siphon"] },
  { dna: "9123456789124300", cls: "Support", trait: "Restless",  skills: ["Withering Touch", "Dark Empowerment", "Necrotic Surge"] },
  { dna: "1928374655642800", cls: "Support", trait: "Spectral",  skills: ["Cursed Sweep", "Enervating Cleave", "Rite of Frenzy"] },
  { dna: "2837465564735900", cls: "Tank",    trait: "Putrid",    skills: ["Shove Strike", "Mire Stomp", "Colossus Punt"] },
  { dna: "3746556473821200", cls: "Scout",   trait: "Frenzied",  skills: ["Marrow Pierce", "Reaping Arc", "Soul Siphon"] },
  { dna: "4655647382914800", cls: "Scout",   trait: "Frenzied",  skills: ["Marrow Pierce", "Reaping Arc", "Backstab Lunge"] },
  { dna: "5564738291191600", cls: "Support", trait: "Spectral",  skills: ["Withering Touch", "Plague Miasma", "Necrotic Surge"] },
  { dna: "6473829119134200", cls: "Support", trait: "Restless",  skills: ["Cursed Sweep", "Enervating Cleave", "Rite of Frenzy"] },
  { dna: "7382911928377200", cls: "Tank",    trait: "Petrified", skills: ["Shove Strike", "Grave Anchor", "Crypt Bulwark"] },
  { dna: "8291192837462700", cls: "Tank",    trait: "Hulking",   skills: ["Bone Slam", "Grave Anchor", "Colossus Punt"] },
  { dna: "9119283746556100", cls: "Scout",   trait: "Frenzied",  skills: ["Marrow Pierce", "Ghoul Rush", "Soul Siphon"] },
  { dna: "1357924680248900", cls: "Scout",   trait: "Vicious",   skills: ["Marrow Pierce", "Ghoul Rush", "Backstab Lunge"] },
  { dna: "2468013579132700", cls: "Support", trait: "Spectral",  skills: ["Cursed Sweep", "Dark Empowerment", "Necrotic Surge"] }
];

function makeTestState(playerSpecs, enemySpecs, opts) {
  return BE.createBattleState(playerSpecs, enemySpecs, Object.assign({ phase: "combat" }, opts));
}

// ============================================================================
// 1. DNA -> Class / Trait / Stats / Skills Parity & Injectable Keccak-256
// ============================================================================

test("DNA derivation matches ZombieBattleArena.sol parity vectors across all 3 classes, 12 traits, skill slots, and Lv 1/10/20/25 clamping", () => {
  const seenClasses = new Set();
  const seenTraits = new Set();
  const seenCore = new Set();
  const seenTact = new Set();
  const seenSig = new Set();

  for (const v of SOLIDITY_PARITY_VECTORS) {
    const build = BE.getZombieBuild(v.dna);
    assert.equal(build.classId, v.classId, `classId mismatch for ${v.dna}`);
    assert.equal(build.traitId, v.traitId, `traitId mismatch for ${v.dna}`);
    assert.equal(build.coreSkill, v.coreSkill, `coreSkill mismatch for ${v.dna}`);
    assert.equal(build.tacticalSkill, v.tacticalSkill, `tacticalSkill mismatch for ${v.dna}`);
    assert.equal(build.sigSkill, v.sigSkill, `sigSkill mismatch for ${v.dna}`);

    seenClasses.add(build.classId);
    seenTraits.add(build.traitId);
    seenCore.add(build.coreSkill);
    seenTact.add(build.tacticalSkill);
    seenSig.add(build.sigSkill);

    const s0 = BE.getZombieStats(v.dna, 0);
    const s1 = BE.getZombieStats(v.dna, 1);
    const s10 = BE.getZombieStats(v.dna, 10);
    const s20 = BE.getZombieStats(v.dna, 20);
    const s25 = BE.getZombieStats(v.dna, 25);

    assert.deepEqual([s1.maxHp, s1.atk, s1.def, s1.maxEn, s1.mov], v.lv1);
    assert.deepEqual([s0.maxHp, s0.atk, s0.def, s0.maxEn, s0.mov], v.lv1, "Lv 0 clamps to L=0 (Lv 1)");
    assert.deepEqual([s10.maxHp, s10.atk, s10.def, s10.maxEn, s10.mov], v.lv10);
    assert.deepEqual([s20.maxHp, s20.atk, s20.def, s20.maxEn, s20.mov], v.lv20);
    assert.deepEqual([s25.maxHp, s25.atk, s25.def, s25.maxEn, s25.mov], v.lv20, "Lv 25 clamps identically to Lv 20");
    assert.ok(s1.maxEn >= 75, "Every Lv 1 zombie must have >= 75 EN for Signature casts");
  }

  assert.equal(seenClasses.size, 3);
  assert.equal(seenTraits.size, 12);
  assert.equal(seenCore.size, 2);
  assert.equal(seenTact.size, 3);
  assert.equal(seenSig.size, 2);
});

test("matches all 20 Phase-1 migrated AI preset zombies and Web3.utils.keccak256 injection", () => {
  // Cross-verify built-in pure-JS Keccak-256 against Web3.utils.sha3Raw / keccak256
  assert.equal(BE.keccak256(""), Web3.utils.sha3Raw(""));
  assert.equal(BE.keccak256("cryptozombies-arena-v1"), Web3.utils.keccak256("cryptozombies-arena-v1"));

  for (const row of SEEDED_PRESET_VECTORS) {
    const builtinBuild = BE.getZombieBuild(row.dna);
    const web3Build = BE.getZombieBuild(row.dna, { keccak256: Web3.utils.keccak256 });
    assert.equal(builtinBuild.className, row.cls);
    assert.equal(builtinBuild.trait.name, row.trait);
    assert.deepEqual(builtinBuild.skills.map((s) => s.name), row.skills);
    assert.deepEqual(builtinBuild.skillIds, web3Build.skillIds);

    const builtinStats = BE.getZombieStats(row.dna, 15);
    const web3Stats = BE.getZombieStats(row.dna, 15, { keccak256: Web3.utils.keccak256 });
    assert.deepEqual(builtinStats, web3Stats);
  }

  // Test global setKeccak256 injection & reset
  let calls = 0;
  BE.setKeccak256((input) => {
    calls++;
    return Web3.utils.keccak256(input);
  });
  try {
    const b = BE.getZombieBuild("1123456789011200");
    assert.equal(b.className, "Tank");
    assert.equal(calls, 3);
  } finally {
    BE.setKeccak256(null);
  }
});

test("catalog integrity: 21 class skills + Basic Attack, 12 ++/+ traits, and XP curve", () => {
  const allSkills = Object.values(BE.SKILLS);
  assert.equal(allSkills.length, 22, "21 class skills + 1 Basic Attack");
  for (let c = 0; c < 3; c++) {
    assert.equal(BE.CLASS_SKILL_POOLS[c].core.length, 2);
    assert.equal(BE.CLASS_SKILL_POOLS[c].tactical.length, 3);
    assert.equal(BE.CLASS_SKILL_POOLS[c].signature.length, 2);
    BE.CLASS_SKILL_POOLS[c].core.forEach((s) => assert.equal(s.cost, 20));
    BE.CLASS_SKILL_POOLS[c].tactical.forEach((s) => assert.equal(s.cost, 45));
    BE.CLASS_SKILL_POOLS[c].signature.forEach((s) => assert.equal(s.cost, 75));
  }
  assert.equal(BE.TRAITS.length, 12);
  for (const t of BE.TRAITS) {
    assert.equal(t.mult.filter((m) => m === 112).length, 1);
    assert.equal(t.mult.filter((m) => m === 105).length, 1);
    assert.equal(t.mult.filter((m) => m === 100).length, 2);
  }
  assert.equal(BE.xpForNextLevel(1), 80);
  assert.equal(BE.xpForNextLevel(19), 440);
  assert.equal(BE.xpForNextLevel(20), 0);
  let totalXp = 0;
  for (let lv = 1; lv <= 19; lv++) totalXp += BE.xpForNextLevel(lv);
  assert.equal(totalXp, 4940);
});

// ============================================================================
// 2. Map Geometry, Soul Wells & BFS / Dash Pathing
// ============================================================================

test("21x13 map geometry & 3 Soul Wells ((8,2), (10,6), (12,10)) have 12-tile non-overlapping diamond zones", () => {
  assert.equal(BE.GRID_WIDTH, 21);
  assert.equal(BE.GRID_HEIGHT, 13);
  assert.equal(BE.PLAYER_DEPLOY_ZONE.minX, 0);
  assert.equal(BE.PLAYER_DEPLOY_ZONE.maxX, 2);
  assert.equal(BE.ENEMY_DEPLOY_ZONE.minX, 18);
  assert.equal(BE.ENEMY_DEPLOY_ZONE.maxX, 20);
  assert.equal(BE.SOUL_WELLS.length, 3);

  const expectedCenters = [[8, 2], [10, 6], [12, 10]];
  const seenZoneTiles = new Set();

  for (let i = 0; i < 3; i++) {
    const w = BE.SOUL_WELLS[i];
    assert.equal(w.cx, expectedCenters[i][0]);
    assert.equal(w.cy, expectedCenters[i][1]);
    assert.equal(BE.isWellCenter(w.cx, w.cy), true);
    assert.equal(BE.getWellForTile(w.cx, w.cy), null, "Impassable center tile is excluded from walkable 12-tile zone");
    assert.equal(w.zoneTiles.length, 12);
    for (const tile of w.zoneTiles) {
      assert.equal(BE.inBounds(tile.x, tile.y), true);
      assert.equal(BE.getWellForTile(tile.x, tile.y).id, w.id);
      const key = `${tile.x},${tile.y}`;
      assert.equal(seenZoneTiles.has(key), false, "Well zones must not overlap");
      seenZoneTiles.add(key);
    }
  }

  // Verify zero orthogonal adjacency between distinct Soul Well zones
  for (let i = 0; i < 3; i++) {
    for (let j = i + 1; j < 3; j++) {
      for (const a of BE.SOUL_WELLS[i].zoneTiles) {
        for (const b of BE.SOUL_WELLS[j].zoneTiles) {
          assert.ok(BE.manhattan(a.x, a.y, b.x, b.y) >= 2, "Zones must have at least 1 neutral buffer tile");
        }
      }
    }
  }
});

test("BFS pathing respects allied pass-through, impassable Well centers, enemy/grave blocking, and Ghost Stride / Dash lines", () => {
  const state = makeTestState(
    [
      { unitId: "P1", classId: 0, mov: 7, maxHp: 80, atk: 15, def: 8, maxEn: 100, en: 100, x: 8, y: 6, skillIds: ["marrow_pierce", "ghost_stride", "backstab_lunge"] },
      { unitId: "P2", classId: 1, mov: 5, maxHp: 120, atk: 10, def: 15, maxEn: 100, x: 9, y: 6 }, // living ally
      { unitId: "P3", classId: 1, mov: 5, maxHp: 120, atk: 10, def: 15, maxEn: 100, x: 8, y: 5, state: "gravestone", respawnTimer: 2 } // allied grave
    ],
    [
      { unitId: "E1", classId: 1, mov: 5, maxHp: 120, atk: 10, def: 15, maxEn: 100, x: 7, y: 6 }, // living enemy
      { unitId: "E2", classId: 1, mov: 5, maxHp: 120, atk: 10, def: 15, maxEn: 100, x: 8, y: 7, state: "gravestone", respawnTimer: 2 } // enemy grave
    ]
  );

  const p1 = BE.getUnitById(state, "P1");
  const reach = BE.getReachableTiles(state, p1, { maxDist: 2 });
  const has = (x, y) => reach.some((t) => t.x === x && t.y === y);

  // Can pass through allied gravestone (8,5) to reach (8,4), but cannot land on (8,5)
  assert.equal(has(8, 5), false, "Cannot end movement on allied gravestone");
  assert.equal(has(8, 4), true, "Can pass through allied gravestone to reach tile behind it");
  // Cannot land on living ally (9,6) or impassable Center Well (10,6)
  assert.equal(has(9, 6), false, "Cannot end movement on living ally");
  assert.equal(has(10, 6), false, "Cannot enter impassable Center Well (10,6)");
  // Can pass through living ally (9,6) to reach (9,5)
  assert.equal(has(9, 5), true, "Can pass through living ally");
  // Blocked by living enemy (7,6) and enemy gravestone (8,7) at distance 2 straight through them
  assert.equal(has(6, 6), false, "Cannot pass through living enemy at (7,6)");
  assert.equal(has(8, 8), false, "Cannot pass through enemy gravestone at (8,7)");

  // Snare blocks normal movement (MOV=0), but Ghost Stride still allows passing through enemies (not Well center)!
  BE.applyStatus(p1, "snare", { turns: 1 });
  assert.equal(BE.getEffectiveMov(p1), 0);
  assert.equal(BE.getReachableTiles(state, p1).length, 0);

  const strideTargets = BE.getValidSkillTargets(state, p1, "ghost_stride");
  assert.ok(strideTargets.some((t) => t.x === 6 && t.y === 6), "Ghost Stride passes through enemy at (7,6) even while Snared");
  assert.ok(!strideTargets.some((t) => t.x === 10 && t.y === 6), "Ghost Stride cannot land on impassable Well center");

  // Linear Dash (Execution Lunge, dash 2) passes through allies, stops before enemies/Well centers
  const dashTiles = BE.getDashLineTiles(state, p1, 2);
  assert.ok(dashTiles.some((t) => t.x === 8 && t.y === 4), "Dash passes through allied gravestone at (8,5)");
  assert.ok(!dashTiles.some((t) => t.x === 10 && t.y === 6), "Dash blocked by Well center (10,6)");
  assert.ok(!dashTiles.some((t) => t.x === 6 && t.y === 6), "Dash blocked by enemy at (7,6)");
});

// ============================================================================
// 3. Hyperbolic Combat Math (K = 25), Skills & Status Effects
// ============================================================================

test("K=25 hyperbolic damage, Vulnerable (+30%), Marrow Pierce DEF ignore, Rotting Slash isolation, Backstab Lunge (280%/400% behind), and locked team facing", () => {
  // Direct formula checks: floor(ATK * pct * 25 / (100 * (25 + DEF)))
  assert.equal(BE.calculateDamage(20, 200, 25, false), 20); // 20*200*25 / (100*50) = 20
  assert.equal(BE.calculateDamage(20, 200, 25, true), 26);  // floor(20 * 130 / 100) = 26
  assert.equal(BE.calculateDamage(1, 100, 200, false), 1);  // minimum 1 damage

  const state = makeTestState(
    [
      { unitId: "S1", classId: 0, maxHp: 100, atk: 20, def: 10, maxEn: 150, en: 150, x: 4, y: 6, skillIds: ["rotting_slash", "ghoul_rush", "backstab_lunge"] },
      { unitId: "S2", classId: 0, maxHp: 100, atk: 20, def: 10, maxEn: 150, en: 150, x: 6, y: 8, skillIds: ["marrow_pierce", "reaping_arc", "backstab_lunge"] }
    ],
    [
      { unitId: "T1", classId: 1, maxHp: 160, hp: 160, atk: 12, def: 20, maxEn: 120, en: 100, x: 5, y: 6, skillIds: ["bone_slam", "battering_ram", "crypt_bulwark"] }
    ]
  );

  // Rotting Slash isolated (no adjacent allies of T1) => 230% ATK
  const pIso = BE.previewSkill(state, "S1", "rotting_slash", { targetUnitId: "T1" });
  assert.equal(pIso.hits[0].multiplier, 230);
  assert.equal(pIso.hits[0].damage, BE.calculateDamage(20, 230, 20, false));

  // Marrow Pierce ignores 50% DEF (20 -> 10)
  const pPierce = BE.previewSkill(state, "S2", "marrow_pierce", { targetUnitId: "T1" }, { fromX: 5, fromY: 5 });
  assert.equal(pPierce.hits[0].damage, BE.calculateDamage(20, 180, 10, false));

  // Vulnerable (+30%) damage amplification & zero reflected damage
  const t1 = BE.getUnitById(state, "T1");
  BE.applyStatus(t1, "vulnerable", { turns: 2, pct: 30 });
  const res = BE.executeSkill(state, "S1", "rotting_slash", { targetUnitId: "T1" });
  const expectedDmg = BE.calculateDamage(20, 230, 20, true);
  assert.equal(res.hits[0].damage, expectedDmg);
  assert.equal(res.casterReflectedDmg, 0);
  assert.equal(BE.getUnitById(state, "S1").hp, 100);

  // Backstab Lunge from FRONT of enemy T1 at (5,6): Player S1 at (4,6) -> 280% base (NOT behind)
  const s1 = BE.getUnitById(state, "S1");
  s1.hasActed = false;
  s1.en = 100;
  const pFront = BE.previewSkill(state, "S1", "backstab_lunge", { targetUnitId: "T1", dashTo: { x: 4, y: 6 } });
  assert.equal(pFront.hits[0].multiplier, 280);
  assert.equal(pFront.hits[0].bonusCondition, null);

  // Backstab Lunge from BEHIND enemy T1 at (5,6): enemy faces LEFT (-1), so behind is (6,6) (closer to enemy deploy zone)
  // S2 starts at (6,8), lunges North 2 tiles to (6,6) -> strikes (5,6) from behind for 400% ATK!
  const pBack = BE.previewSkill(state, "S2", "backstab_lunge", { targetUnitId: "T1" });
  assert.deepEqual(pBack.dashTo, { x: 6, y: 6 });
  assert.equal(pBack.hits[0].multiplier, 400);
  assert.equal(pBack.hits[0].bonusCondition, "backstab");

  // Team facing remains strictly locked (Player = +1 right, Enemy = -1 left) even after moving West/East
  BE.moveUnit(state, "S1", 2, 6);
  assert.equal(s1.facing, 1, "Player unit must always face right (+1)");
  assert.equal(t1.facing, -1, "Enemy unit must always face left (-1)");

  // Mirror check: behind a Player unit at (2,6) is (1,6) (left side, closer to player deploy zone)
  assert.equal(BE.isStrikingFromBehind(1, 6, s1), true);
  assert.equal(BE.isStrikingFromBehind(3, 6, s1), false);
});

test("Support & Tank utility skills: Dark Empowerment, Rite of Frenzy cleanse, Plague Miasma, Enervating Cleave, 4-tile triangle cleave, Mire Stomp, Grave Anchor, Crypt Bulwark", () => {
  assert.equal(BE.SKILLS.wither_touch.name, "Withering Touch");
  assert.equal(BE.SKILLS.enervate_cleave.name, "Enervating Cleave");

  // Verify 4-tile forward-triangle cleave geometry (front 3 tiles + 2 tiles straight ahead)
  const eastCleave = BE.getFrontCleaveTiles(6, 5, "E");
  assert.equal(eastCleave.length, 4);
  assert.deepEqual(eastCleave, [
    { x: 7, y: 5 },
    { x: 7, y: 6 },
    { x: 7, y: 4 },
    { x: 8, y: 5 }
  ]);
  const northCleave = BE.getFrontCleaveTiles(6, 5, "N");
  assert.deepEqual(northCleave, [
    { x: 6, y: 4 },
    { x: 7, y: 4 },
    { x: 5, y: 4 },
    { x: 6, y: 3 }
  ]);

  const state = makeTestState(
    [
      { unitId: "SUP1", classId: 2, maxHp: 120, atk: 12, def: 12, maxEn: 160, en: 160, x: 5, y: 6, skillIds: ["wither_touch", "dark_empowerment", "rite_of_frenzy"] },
      { unitId: "SUP2", classId: 2, maxHp: 120, atk: 12, def: 12, maxEn: 160, en: 160, x: 6, y: 5, skillIds: ["cursed_sweep", "plague_miasma", "necrotic_surge"] },
      { unitId: "SUP3", classId: 2, maxHp: 120, atk: 12, def: 12, maxEn: 160, en: 160, x: 6, y: 7, skillIds: ["wither_touch", "enervate_cleave", "rite_of_frenzy"] },
      { unitId: "TNK1", classId: 1, maxHp: 180, atk: 10, def: 20, maxEn: 140, en: 140, x: 5, y: 5, skillIds: ["bone_slam", "grave_anchor", "crypt_bulwark"] },
      { unitId: "SCT1", classId: 0, maxHp: 100, atk: 20, def: 8, maxEn: 120, en: 40, x: 4, y: 6, skillIds: ["rotting_slash", "ghoul_rush", "soul_siphon"] }
    ],
    [
      { unitId: "E1", classId: 1, maxHp: 160, atk: 12, def: 16, maxEn: 120, en: 80, x: 7, y: 5 },
      { unitId: "E2", classId: 0, maxHp: 100, atk: 18, def: 8, maxEn: 120, en: 80, x: 7, y: 6 },
      { unitId: "E3", classId: 2, maxHp: 100, atk: 14, def: 8, maxEn: 120, en: 80, x: 8, y: 5 }
    ]
  );

  const sct = BE.getUnitById(state, "SCT1");
  BE.applyStatus(sct, "snare", { turns: 1 });
  BE.applyStatus(sct, "weaken", { turns: 2, pct: 25 });
  assert.equal(BE.getEffectiveMov(sct), 0);

  // Rite of Frenzy cleanses debuffs, adds +40 EN, and grants +35% ATK
  BE.executeSkill(state, "SUP1", "rite_of_frenzy", { targetUnitId: "SCT1" });
  assert.equal(sct.statuses.snare, undefined);
  assert.equal(sct.statuses.weaken, undefined);
  assert.equal(sct.en, 80);
  assert.equal(BE.getEffectiveAtk(sct), Math.floor(20 * 135 / 100));

  // Dark Empowerment grants +1 MOV & +30% ATK (atkUp non-stacking retains max pct 35)
  BE.getUnitById(state, "SUP1").hasActed = false;
  BE.executeSkill(state, "SUP1", "dark_empowerment", { targetUnitId: "SCT1" });
  assert.equal(BE.getEffectiveMov(sct), 8);
  assert.equal(sct.statuses.atkUp.pct, 35);

  // Plague Miasma 4-tile forward-triangle cleave East from (6,5) hits E1 (7,5), E2 (7,6), and E3 (8,5) -> Vulnerable + Soul Drain
  const pmRes = BE.executeSkill(state, "SUP2", "plague_miasma", { dir: "E" });
  assert.equal(pmRes.hits.length, 3);
  assert.equal(pmRes.tiles.length, 4);
  assert.ok(BE.getUnitById(state, "E1").statuses.vulnerable);
  assert.ok(BE.getUnitById(state, "E1").statuses.soulDrain);
  assert.ok(BE.getUnitById(state, "E2").statuses.vulnerable);
  assert.ok(BE.getUnitById(state, "E3").statuses.vulnerable);
  assert.ok(BE.getUnitById(state, "E3").statuses.soulDrain);

  // Enervating Cleave East from (6,7) hits E2 (7,6) -> Weaken -30% & -20 EN
  const ecRes = BE.executeSkill(state, "SUP3", "enervate_cleave", { dir: "E" });
  assert.equal(ecRes.hits.length, 1);
  assert.equal(ecRes.tiles.length, 4);
  assert.equal(BE.getUnitById(state, "E2").en, 60);
  assert.equal(BE.getUnitById(state, "E2").statuses.weaken.pct, 30);

  // Crypt Bulwark grants +50% DEF and Push Immunity (no Bone Thorns)
  BE.executeSkill(state, "TNK1", "crypt_bulwark", {});
  const tnk = BE.getUnitById(state, "TNK1");
  assert.equal(BE.getEffectiveDef(tnk), 30);
  assert.ok(tnk.statuses.pushImmunity);
  assert.equal(tnk.statuses.boneThorns, undefined);
});

// ============================================================================
// 4. Push Physics, Collision Damage (Terrain & Dual-Zombie) & Lethal Push Order
// ============================================================================

test("Push physics: terrain/Well/gravestone 10% collision, dual-unit zombie collision, Push Immunity, and lethal push gravestone placement", () => {
  // Case A: Push into Soul Well center pillar (10,6) -> 10% Max HP collision
  const stA = makeTestState(
    [{ unitId: "T1", classId: 1, maxHp: 160, atk: 12, def: 18, maxEn: 120, en: 100, x: 7, y: 6, skillIds: ["shove_strike", "battering_ram", "colossus_punt"] }],
    [{ unitId: "E1", classId: 0, maxHp: 110, hp: 110, atk: 20, def: 8, maxEn: 100, x: 8, y: 6 }]
  );
  const resA = BE.executeSkill(stA, "T1", "battering_ram", { targetUnitId: "E1" });
  const e1 = BE.getUnitById(stA, "E1");
  // Pushed East from (8,6) by 2 -> hits (10,6) Center Well pillar -> stops at (9,6) + 11 collision dmg
  assert.equal(e1.x, 9);
  assert.equal(e1.y, 6);
  assert.equal(resA.hits[0].push.collision, true);
  assert.equal(resA.hits[0].push.obstacleType, "well");
  assert.equal(resA.hits[0].push.targetCollisionDmg, 11);
  assert.equal(e1.hp, 110 - resA.hits[0].damage - 11);

  // Case B: Lethal Push into blocking zombie (dual collision kills blocker too!)
  // NW Well center is (8,2). Put E1 at (10,2) (in NW Well, 1 HP), T1 at (9,2), E2 at (13,2) (outside NW Well, 5 HP, maxHp 90 -> 9 col dmg).
  const stB = makeTestState(
    [{ unitId: "T1", classId: 1, maxHp: 160, atk: 15, def: 18, maxEn: 120, en: 120, x: 9, y: 2, skillIds: ["shove_strike", "battering_ram", "colossus_punt"] }],
    [
      { unitId: "E1", classId: 0, maxHp: 100, hp: 1, atk: 15, def: 5, maxEn: 100, x: 10, y: 2 },
      { unitId: "E2", classId: 0, maxHp: 90, hp: 5, atk: 15, def: 5, maxEn: 100, x: 13, y: 2 }
    ]
  );
  // Colossus Punt pushes 3 tiles East: (10,2) -> (11,2) -> (12,2) -> collides with E2 at (13,2)!
  const resB = BE.executeSkill(stB, "T1", "colossus_punt", { targetUnitId: "E1" });
  const bE1 = BE.getUnitById(stB, "E1");
  const bE2 = BE.getUnitById(stB, "E2");
  assert.equal(resB.hits[0].targetDied, true);
  assert.equal(resB.hits[0].blockerDied, true);
  assert.equal(bE1.state, "gravestone");
  assert.equal(bE1.x, 12, "Lethal push resolves full displacement BEFORE spawning gravestone (ejected out of NW Well!)");
  assert.equal(bE1.y, 2);
  assert.equal(BE.getWellForTile(bE1.x, bE1.y), null, "E1 gravestone ejected cleanly outside NW Well");
  assert.equal(bE2.state, "gravestone");
  assert.equal(bE2.x, 13, "Blocker gravestone spawns on its own tile");
  assert.equal(bE2.y, 2);

  // Case C: Push Immunity blocks displacement & collision damage
  const stC = makeTestState(
    [{ unitId: "T1", classId: 1, maxHp: 160, atk: 12, def: 18, maxEn: 120, en: 100, x: 6, y: 6, skillIds: ["shove_strike", "battering_ram", "colossus_punt"] }],
    [{ unitId: "E1", classId: 1, maxHp: 150, hp: 150, atk: 10, def: 15, maxEn: 100, x: 7, y: 6 }]
  );
  BE.applyStatus(BE.getUnitById(stC, "E1"), "pushImmunity", { turns: 1 });
  const resC = BE.executeSkill(stC, "T1", "battering_ram", { targetUnitId: "E1" });
  assert.equal(resC.hits[0].push.immune, true);
  assert.equal(BE.getUnitById(stC, "E1").x, 7);
  assert.equal(BE.getUnitById(stC, "E1").hp, 150 - resC.hits[0].damage);
});

// ============================================================================
// 5. 3-Turn Gravestone Respawn & Necrotic Surge Instant Revive
// ============================================================================

test("3-turn gravestone respawn revives at 100% HP / 50% EN and can act immediately; Necrotic Surge revives at 100% HP / 75% EN", () => {
  const state = makeTestState(
    [
      { unitId: "P1", classId: 0, maxHp: 80, hp: 1, atk: 15, def: 5, maxEn: 100, en: 75, x: 3, y: 6 },
      { unitId: "P2", classId: 2, maxHp: 90, hp: 90, atk: 10, def: 10, maxEn: 120, en: 100, x: 2, y: 6, skillIds: ["wither_touch", "plague_miasma", "necrotic_surge"] }
    ],
    [{ unitId: "E1", classId: 0, maxHp: 80, hp: 80, atk: 15, def: 5, maxEn: 100, en: 75, x: 4, y: 6 }],
    { activeTeam: "enemy" }
  );

  // Enemy kills P1 -> becomes gravestone with timer 3
  BE.executeSkill(state, "E1", "basic_attack", { targetUnitId: "P1" });
  const p1 = BE.getUnitById(state, "P1");
  assert.equal(p1.state, "gravestone");
  assert.equal(p1.respawnTimer, 3);

  // Turn 1: Enemy ends -> Player turn starts (timer 3 -> 2)
  BE.endTurn(state);
  assert.equal(p1.state, "gravestone");
  assert.equal(p1.respawnTimer, 2);

  // Turn 2: Player ends -> Enemy ends -> Player turn starts (timer 2 -> 1)
  BE.endTurn(state);
  BE.endTurn(state);
  assert.equal(p1.state, "gravestone");
  assert.equal(p1.respawnTimer, 1);

  // Turn 3: Player ends -> Enemy ends -> Player turn starts (timer 1 -> 0 -> REVIVED!)
  const revEnd = BE.endTurn(state);
  assert.equal(revEnd.revivedUnitIds.length, 0);
  const revStart = BE.endTurn(state);
  assert.deepEqual(revStart.revivedUnitIds, ["P1"]);
  assert.equal(p1.state, "alive");
  assert.equal(p1.hp, 80);
  assert.equal(p1.en, 50, "Natural respawn revives at 50% EN");
  assert.equal(p1.hasMoved, false);
  assert.equal(p1.hasActed, false);

  // Verify Necrotic Surge instant revive at 100% HP / 75% EN and immediate action
  p1.state = "gravestone";
  p1.hp = 0;
  p1.en = 0;
  p1.respawnTimer = 3;
  const p2 = BE.getUnitById(state, "P2");
  p2.en = 100;
  p2.hasActed = false;
  BE.executeSkill(state, "P2", "necrotic_surge", { targetUnitId: "P1" });
  assert.equal(p1.state, "alive");
  assert.equal(p1.hp, 80);
  assert.equal(p1.en, 75, "Necrotic Surge revives at 75% EN");
  assert.equal(p1.hasMoved, false);
  assert.equal(p1.hasActed, false);
  // Revived unit acts immediately this same turn!
  const actRes = BE.executeSkill(state, "P1", "basic_attack", { targetUnitId: "E1" });
  assert.ok(actRes.hits[0].damage >= 1);
});

// ============================================================================
// 6. Non-Sticky Soul Well Scoring, R+1 Escalation & getProjectedNextTick()
// ============================================================================

test("Non-sticky Soul Well scoring, Soul Drain (+0 individual but still counts for majority), R+1 escalation, and getProjectedNextTick()", () => {
  const state = makeTestState(
    [
      { unitId: "P1", classId: 0, maxHp: 80, atk: 15, def: 8, maxEn: 100, en: 100, x: 8, y: 1, skillIds: ["rotting_slash", "reaping_arc", "soul_siphon"] }, // NW Well (8,2)
      { unitId: "P2", classId: 1, maxHp: 120, atk: 10, def: 15, maxEn: 100, x: 10, y: 5 }, // Center Well (10,6)
      { unitId: "P3", classId: 1, maxHp: 120, atk: 10, def: 15, maxEn: 100, x: 10, y: 7, state: "gravestone", respawnTimer: 2 } // Grave in Center (does NOT count)
    ],
    [
      { unitId: "E1", classId: 1, maxHp: 120, atk: 10, def: 15, maxEn: 100, x: 9, y: 6 }, // Center Well (ties P2 1v1 -> Neutral!)
      { unitId: "E2", classId: 1, maxHp: 120, atk: 10, def: 15, maxEn: 100, x: 12, y: 9 } // SE Well (12,10) (Enemy majority)
    ],
    { round: 5, activeTeam: "player" }
  );

  // Apply Soul Drain to P1: P1 gives 0 individual Essence, STILL holds NW Well majority (1 vs 0 -> +6 at Round 5!)
  BE.applyStatus(BE.getUnitById(state, "P1"), "soulDrain", { turns: 1 });

  const proj = BE.getProjectedNextTick(state);
  assert.equal(proj.wells[0].controller, "player");
  assert.equal(proj.wells[1].controller, "neutral", "1v1 tie is immediately Neutral (gravestone does not count)");
  assert.equal(proj.wells[2].controller, "enemy");

  // Player tick at Round 5: P1 drained (+0) + P2 (+2) + NW control (R+1 = +6) = 8
  assert.equal(proj.player.wellBonus, 6);
  assert.equal(proj.player.occupancyPoints, 2);
  assert.equal(proj.player.controlPoints, 6);
  assert.equal(proj.player.total, 8);

  // Enemy tick at Round 5: E1 (+2) + E2 (+2) + SE control (+6) = 10
  assert.equal(proj.enemy.wellBonus, 6);
  assert.equal(proj.enemy.total, 10);

  // End Player turn -> score increases by exact projected amount (8)
  const endRes = BE.endTurn(state);
  assert.equal(endRes.tick.total, 8);
  assert.equal(state.scores.player, 8);
  assert.equal(state.activeTeam, "enemy");

  // During Enemy turn of Round 5: Enemy next tick uses Round 5 (+6), Player next tick uses Round 6 (+7)!
  // Also P1's 1-turn Soul Drain expired after Player's turn ended, so P1 now projects +2!
  const projDuringEnemy = BE.getProjectedNextTick(state);
  assert.equal(projDuringEnemy.enemy.round, 5);
  assert.equal(projDuringEnemy.enemy.wellBonus, 6);
  assert.equal(projDuringEnemy.player.round, 6);
  assert.equal(projDuringEnemy.player.wellBonus, 7);
  assert.equal(projDuringEnemy.player.occupancyPoints, 4, "P1 Soul Drain expired after 1 scoring tick");
  assert.equal(projDuringEnemy.player.total, 11);

  // Test Soul Siphon +4 immediate Essence & reaching 250 triggers victory
  state.activeTeam = "player";
  state.scores.player = 246;
  const p1 = BE.getUnitById(state, "P1");
  p1.hasActed = false;
  p1.en = 100;
  // Place an enemy adjacent to P1 (8,1) inside NW Well
  BE.getUnitById(state, "E1").x = 9;
  BE.getUnitById(state, "E1").y = 1;
  const siphonRes = BE.executeSkill(state, "P1", "soul_siphon", { targetUnitId: "E1" });
  assert.equal(siphonRes.bonusEssence, 4);
  assert.equal(state.scores.player, 250);
  assert.equal(state.winner, "player");
  assert.equal(state.phase, "ended");
});

// ============================================================================
// 7. Full-Turn Undo Stack Rollback & Deterministic Replay Hash
// ============================================================================

test("Full-turn undo stack rolls back moves, skills (damage/KO/EN/Essence), and waits all the way to start of turn, and clears on endTurn", () => {
  const state = makeTestState(
    [
      { unitId: "P1", classId: 0, maxHp: 80, atk: 25, def: 8, maxEn: 100, en: 100, x: 5, y: 6, skillIds: ["rotting_slash", "ghoul_rush", "soul_siphon"] },
      { unitId: "P2", classId: 1, maxHp: 140, atk: 10, def: 15, maxEn: 100, en: 100, x: 2, y: 2, skillIds: ["bone_slam", "battering_ram", "crypt_bulwark"] }
    ],
    [
      // E1 sits inside Center Well (10,6) edge at (9,6) with low HP so Soul Siphon KOs it and grants +4 Essence
      { unitId: "E1", classId: 2, maxHp: 80, hp: 10, atk: 10, def: 5, maxEn: 100, en: 80, x: 9, y: 6 }
    ]
  );

  assert.equal(BE.canUndo(state), false);
  assert.equal(BE.getUndoDepth(state), 0);
  const logLenStart = state.actionLog.length;

  // Step 1: Move P1 into Center Well adjacent to E1 -> (8,6)
  BE.moveUnit(state, "P1", 8, 6);
  assert.equal(BE.getUndoDepth(state), 1);

  // Step 2: P1 casts Soul Siphon on E1 -> KOs E1 into Gravestone, spends 75 EN, adds +4 Essence
  BE.executeSkill(state, "P1", "soul_siphon", { targetUnitId: "E1" });
  assert.equal(BE.getUnitById(state, "E1").state, "gravestone");
  assert.equal(BE.getUnitById(state, "P1").en, 25);
  assert.equal(state.scores.player, 4);
  assert.equal(BE.getUndoDepth(state), 2);

  // Step 3: Move P2 -> (5,2)
  BE.moveUnit(state, "P2", 5, 2);
  assert.equal(BE.getUndoDepth(state), 3);

  // Step 4: Wait P2
  BE.waitUnit(state, "P2");
  assert.equal(BE.getUnitById(state, "P2").hasActed, true);
  assert.equal(BE.getUndoDepth(state), 4);

  // Undo 4 -> rolls back P2 Wait
  const u4 = BE.undo(state);
  assert.equal(u4.unitId, "P2");
  assert.equal(u4.actionType, "wait");
  assert.equal(BE.getUnitById(state, "P2").hasMoved, true);
  assert.equal(BE.getUnitById(state, "P2").hasActed, false);

  // Undo 3 -> rolls back P2 Move
  const u3 = BE.undo(state);
  assert.equal(u3.unitId, "P2");
  assert.equal(u3.actionType, "move");
  assert.equal(BE.getUnitById(state, "P2").x, 2);
  assert.equal(BE.getUnitById(state, "P2").hasMoved, false);

  // Undo 2 -> rolls back P1 Soul Siphon (revives E1 at 10 HP, refunds 75 EN, reverts +4 Essence)
  const u2 = BE.undo(state);
  assert.equal(u2.unitId, "P1");
  assert.equal(u2.actionType, "skill");
  assert.equal(BE.getUnitById(state, "E1").state, "alive");
  assert.equal(BE.getUnitById(state, "E1").hp, 10);
  assert.equal(BE.getUnitById(state, "P1").en, 100);
  assert.equal(BE.getUnitById(state, "P1").hasActed, false);
  assert.equal(state.scores.player, 0);

  // Undo 1 -> rolls back P1 Move back to start of turn
  const u1 = BE.undo(state);
  assert.equal(u1.unitId, "P1");
  assert.equal(u1.actionType, "move");
  assert.equal(BE.getUnitById(state, "P1").x, 5);
  assert.equal(BE.getUnitById(state, "P1").hasMoved, false);
  assert.equal(BE.getUndoDepth(state), 0);
  assert.equal(BE.canUndo(state), false);
  assert.equal(state.actionLog.length, logLenStart, "Action log rolled back cleanly to turn start");
  assert.throws(() => BE.undo(state));

  // Verify endTurn clears the undo stack
  BE.moveUnit(state, "P1", 8, 6);
  assert.equal(BE.getUndoDepth(state), 1);
  BE.endTurn(state);
  assert.equal(BE.getUndoDepth(state), 0);
  assert.equal(BE.canUndo(state), false);
});

test("Deterministic action log serializer and computeReplayHash() match Web3 keccak256 and detect diffs", () => {
  function runScriptedMatch(moveY) {
    const s = BE.createBattleState(
      [{ id: 1, name: "A", dna: "1123456789011200", level: 1 }],
      [{ id: 2, name: "B", dna: "3456789123451400", level: 1 }],
      { battleId: 7 }
    );
    BE.placeUnit(s, "P1", 2, 6);
    BE.placeUnit(s, "E1", 18, 6);
    BE.beginBattle(s);
    BE.moveUnit(s, "P1", 5, moveY);
    BE.endTurn(s);
    return s;
  }

  const s1 = runScriptedMatch(6);
  const s2 = runScriptedMatch(6);
  const s3 = runScriptedMatch(5);

  const ser1 = BE.serializeActionLog(s1);
  const ser2 = BE.serializeActionLog(s2);
  const ser3 = BE.serializeActionLog(s3);

  assert.equal(ser1, ser2);
  assert.notEqual(ser1, ser3);

  const hash1 = BE.computeReplayHash(s1);
  const hash2 = BE.computeReplayHash(s2);
  const hash3 = BE.computeReplayHash(s3);
  const web3Hash = BE.computeReplayHash(s1, { keccak256: Web3.utils.keccak256 });

  assert.match(hash1, /^0x[0-9a-f]{64}$/);
  assert.notEqual(hash1, "0x" + "00".repeat(32));
  assert.equal(hash1, hash2);
  assert.equal(hash1, web3Hash, "Built-in replayHash matches Web3.utils.keccak256 bit-for-bit");
  assert.notEqual(hash1, hash3);
});
