/*
 * CryptoZombies NFT Arena — Pure Tactical Battle Engine (battle-engine.js)
 * UMD/IIFE module with zero DOM or Web3 dependencies.
 * Matches ZombieBattleArena.sol (Solidity ^0.4.25) DNA -> Build/Stats derivation bit-for-bit.
 */
(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = factory(root);
  } else {
    root.BattleEngine = factory(root);
  }
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this), function (root) {
  "use strict";

  // =========================================================================
  // Core Constants & Map Geometry (Section 3 & 4 — Frozen Spec)
  // =========================================================================

  var GRID_WIDTH = 21;
  var GRID_HEIGHT = 13;
  var GRID_CELLS = GRID_WIDTH * GRID_HEIGHT;
  var WIN_ESSENCE_TARGET = 250;
  var MAX_STAT_LEVEL = 20;
  var DAMAGE_K = 25;
  var RESPAWN_TURNS = 3;
  var INDIVIDUAL_WELL_ESSENCE = 2;
  var SOUL_SIPHON_BONUS = 4;

  var PLAYER_DEPLOY_ZONE = Object.freeze({ minX: 0, maxX: 2, minY: 0, maxY: 12 });
  var ENEMY_DEPLOY_ZONE = Object.freeze({ minX: 18, maxX: 20, minY: 0, maxY: 12 });

  var DIRECTIONS = Object.freeze([
    Object.freeze({ id: "N", dx: 0, dy: -1 }),
    Object.freeze({ id: "E", dx: 1, dy: 0 }),
    Object.freeze({ id: "S", dx: 0, dy: 1 }),
    Object.freeze({ id: "W", dx: -1, dy: 0 })
  ]);

  var DIR_BY_ID = Object.freeze({
    N: DIRECTIONS[0],
    E: DIRECTIONS[1],
    S: DIRECTIONS[2],
    W: DIRECTIONS[3]
  });

  function buildWell(id, index, name, cx, cy) {
    var tiles = [];
    for (var y = cy - 2; y <= cy + 2; y++) {
      for (var x = cx - 2; x <= cx + 2; x++) {
        var d = Math.abs(x - cx) + Math.abs(y - cy);
        if (d >= 1 && d <= 2 && x >= 0 && x < GRID_WIDTH && y >= 0 && y < GRID_HEIGHT) {
          tiles.push(Object.freeze({ x: x, y: y }));
        }
      }
    }
    return Object.freeze({
      id: id,
      index: index,
      name: name,
      cx: cx,
      cy: cy,
      zoneTiles: Object.freeze(tiles)
    });
  }

  var SOUL_WELLS = Object.freeze([
    buildWell("NW", 0, "NW Soul Well", 8, 2),
    buildWell("CENTER", 1, "Center Soul Well", 10, 6),
    buildWell("SE", 2, "SE Soul Well", 12, 10)
  ]);

  // Fast O(1) tile lookup tables for Well centers and 12-tile diamond zones
  var WELL_CENTER_LOOKUP = new Int8Array(GRID_CELLS);
  var WELL_ZONE_LOOKUP = new Int8Array(GRID_CELLS);
  WELL_CENTER_LOOKUP.fill(-1);
  WELL_ZONE_LOOKUP.fill(-1);
  for (var wi = 0; wi < SOUL_WELLS.length; wi++) {
    var w = SOUL_WELLS[wi];
    WELL_CENTER_LOOKUP[w.cy * GRID_WIDTH + w.cx] = wi;
    for (var ti = 0; ti < w.zoneTiles.length; ti++) {
      var zt = w.zoneTiles[ti];
      WELL_ZONE_LOOKUP[zt.y * GRID_WIDTH + zt.x] = wi;
    }
  }

  // =========================================================================
  // Classes & 12 Traits (Exact Parity with ZombieBattleArena.sol)
  // =========================================================================

  var CLASSES = Object.freeze([
    Object.freeze({
      id: 0,
      key: "scout",
      name: "Scout",
      shortCode: "S",
      role: "Skirmisher / Capper / Flanker",
      mov: 7
    }),
    Object.freeze({
      id: 1,
      key: "tank",
      name: "Tank",
      shortCode: "T",
      role: "Frontline / Zone Control",
      mov: 5
    }),
    Object.freeze({
      id: 2,
      key: "support",
      name: "Support",
      shortCode: "+",
      role: "Utility / Anti-Deathball / Necromancer",
      mov: 5
    })
  ]);

  var TRAITS = Object.freeze([
    Object.freeze({ id: 0,  name: "Frenzied",   primary: "ATK", secondary: "EN",  mult: Object.freeze([100, 112, 100, 105]), label: "++ATK, +EN" }),
    Object.freeze({ id: 1,  name: "Ravenous",   primary: "ATK", secondary: "HP",  mult: Object.freeze([105, 112, 100, 100]), label: "++ATK, +HP" }),
    Object.freeze({ id: 2,  name: "Vicious",    primary: "ATK", secondary: "DEF", mult: Object.freeze([100, 112, 105, 100]), label: "++ATK, +DEF" }),
    Object.freeze({ id: 3,  name: "Ossified",   primary: "DEF", secondary: "HP",  mult: Object.freeze([105, 100, 112, 100]), label: "++DEF, +HP" }),
    Object.freeze({ id: 4,  name: "Petrified",  primary: "DEF", secondary: "EN",  mult: Object.freeze([100, 100, 112, 105]), label: "++DEF, +EN" }),
    Object.freeze({ id: 5,  name: "Bony",       primary: "DEF", secondary: "ATK", mult: Object.freeze([100, 105, 112, 100]), label: "++DEF, +ATK" }),
    Object.freeze({ id: 6,  name: "Putrid",     primary: "HP",  secondary: "DEF", mult: Object.freeze([112, 100, 105, 100]), label: "++HP, +DEF" }),
    Object.freeze({ id: 7,  name: "Bloated",    primary: "HP",  secondary: "EN",  mult: Object.freeze([112, 100, 100, 105]), label: "++HP, +EN" }),
    Object.freeze({ id: 8,  name: "Hulking",    primary: "HP",  secondary: "ATK", mult: Object.freeze([112, 105, 100, 100]), label: "++HP, +ATK" }),
    Object.freeze({ id: 9,  name: "Restless",   primary: "EN",  secondary: "ATK", mult: Object.freeze([100, 105, 100, 112]), label: "++EN, +ATK" }),
    Object.freeze({ id: 10, name: "Spectral",   primary: "EN",  secondary: "DEF", mult: Object.freeze([100, 100, 105, 112]), label: "++EN, +DEF" }),
    Object.freeze({ id: 11, name: "Channeling", primary: "EN",  secondary: "HP",  mult: Object.freeze([105, 100, 100, 112]), label: "++EN, +HP" })
  ]);

  // =========================================================================
  // Full 21-Skill Catalog + Universal 0-EN Basic Attack (Section 4)
  // =========================================================================

  var BASIC_ATTACK = Object.freeze({
    id: "basic_attack",
    name: "Basic Attack",
    classId: -1,
    slot: "basic",
    actionIndex: 0,
    cost: 0,
    range: 1,
    targetType: "enemy",
    shape: "melee",
    multiplier: 100,
    isMelee: true,
    description: "Melee (1): 100% ATK (0 EN)."
  });

  var SKILL_LIST = [
    BASIC_ATTACK,

    // --- Scout (classId: 0) ---
    Object.freeze({
      id: "rotting_slash",
      name: "Rotting Slash",
      classId: 0,
      slot: "core",
      poolIndex: 0,
      actionIndex: 1,
      cost: 20,
      range: 1,
      targetType: "enemy",
      shape: "melee",
      multiplier: 200,
      isolatedMultiplier: 230,
      isMelee: true,
      description: "Melee (1): 200% ATK (230% if target has no adjacent allies)."
    }),
    Object.freeze({
      id: "marrow_pierce",
      name: "Marrow Pierce",
      classId: 0,
      slot: "core",
      poolIndex: 1,
      actionIndex: 1,
      cost: 20,
      range: 1,
      targetType: "enemy",
      shape: "melee",
      multiplier: 180,
      ignoreDefPct: 50,
      isMelee: true,
      description: "Melee (1): 180% ATK; ignores 50% of target's DEF."
    }),
    Object.freeze({
      id: "ghost_stride",
      name: "Ghost Stride",
      classId: 0,
      slot: "tactical",
      poolIndex: 0,
      actionIndex: 2,
      cost: 45,
      range: 4,
      targetType: "tile",
      shape: "stride",
      multiplier: 0,
      isMelee: false,
      isDash: true,
      description: "Self (Move): Move up to 4 additional tiles (can pass through enemies; cannot end on occupied tile)."
    }),
    Object.freeze({
      id: "ghoul_rush",
      name: "Ghoul Rush",
      classId: 0,
      slot: "tactical",
      poolIndex: 1,
      actionIndex: 2,
      cost: 45,
      range: 1,
      dashRange: 3,
      targetType: "enemy",
      shape: "dash_melee",
      multiplier: 240,
      isMelee: true,
      isDash: true,
      description: "Linear Dash 3 + Melee: Dash up to 3 tiles straight (through allies), then strike an adjacent enemy for 240% ATK."
    }),
    Object.freeze({
      id: "reaping_arc",
      name: "Reaping Arc",
      classId: 0,
      slot: "tactical",
      poolIndex: 2,
      actionIndex: 2,
      cost: 45,
      range: 1,
      targetType: "direction",
      shape: "cleave_front_4",
      multiplier: 220,
      isMelee: true,
      isAoE: true,
      description: "4-Tile Front Cleave: 220% ATK to all enemies in the 4-tile forward triangle."
    }),
    Object.freeze({
      id: "soul_siphon",
      name: "Soul Siphon",
      classId: 0,
      slot: "signature",
      poolIndex: 0,
      actionIndex: 3,
      cost: 75,
      range: 1,
      targetType: "enemy",
      shape: "melee",
      multiplier: 310,
      bonusEssenceInWell: SOUL_SIPHON_BONUS,
      isMelee: true,
      description: "Melee (1): 310% ATK; if caster is inside a Soul Well, immediately harvest +4 Bonus Soul Essence."
    }),
    Object.freeze({
      id: "backstab_lunge",
      name: "Backstab Lunge",
      classId: 0,
      slot: "signature",
      poolIndex: 1,
      actionIndex: 3,
      cost: 75,
      range: 1,
      dashRange: 2,
      targetType: "enemy",
      shape: "dash_melee",
      multiplier: 280,
      backstabMultiplier: 400,
      isMelee: true,
      isDash: true,
      description: "Linear Dash 2 + Melee: Lunge up to 2 tiles straight and strike for 280% ATK (400% if striking from behind)."
    }),

    // --- Tank (classId: 1) ---
    Object.freeze({
      id: "bone_slam",
      name: "Bone Slam",
      classId: 1,
      slot: "core",
      poolIndex: 0,
      actionIndex: 1,
      cost: 20,
      range: 1,
      targetType: "enemy",
      shape: "melee",
      multiplier: 170,
      slowTurns: 1,
      isMelee: true,
      description: "Melee (1): 170% ATK + Slow (-2 MOV, 1 turn)."
    }),
    Object.freeze({
      id: "shove_strike",
      name: "Shove Strike",
      classId: 1,
      slot: "core",
      poolIndex: 1,
      actionIndex: 1,
      cost: 20,
      range: 1,
      targetType: "enemy",
      shape: "melee",
      multiplier: 150,
      pushDistance: 1,
      isMelee: true,
      description: "Melee (1): 150% ATK + Push 1 tile directly away."
    }),
    Object.freeze({
      id: "battering_ram",
      name: "Battering Ram",
      classId: 1,
      slot: "tactical",
      poolIndex: 0,
      actionIndex: 2,
      cost: 45,
      range: 1,
      targetType: "enemy",
      shape: "melee",
      multiplier: 200,
      pushDistance: 2,
      isMelee: true,
      description: "Melee (1): 200% ATK + Push 2 tiles directly away (10% Max HP collision damage)."
    }),
    Object.freeze({
      id: "mire_stomp",
      name: "Mire Stomp",
      classId: 1,
      slot: "tactical",
      poolIndex: 1,
      actionIndex: 2,
      cost: 45,
      range: 1,
      targetType: "self_aoe",
      shape: "cross_4",
      multiplier: 140,
      slowTurns: 2,
      isMelee: true,
      isAoE: true,
      description: "4-Tile Cross AoE: 140% ATK to adjacent enemies + Slow (-2 MOV, 2 turns)."
    }),
    Object.freeze({
      id: "grave_anchor",
      name: "Grave Anchor",
      classId: 1,
      slot: "tactical",
      poolIndex: 2,
      actionIndex: 2,
      cost: 45,
      range: 1,
      targetType: "enemy",
      shape: "melee",
      multiplier: 170,
      snareTurns: 1,
      selfPushImmunityTurns: 1,
      isMelee: true,
      description: "Melee (1): 170% ATK + Snare (MOV = 0, 1 turn), and caster gains Push Immunity for 1 turn."
    }),
    Object.freeze({
      id: "crypt_bulwark",
      name: "Crypt Bulwark",
      classId: 1,
      slot: "signature",
      poolIndex: 0,
      actionIndex: 3,
      cost: 75,
      range: 0,
      targetType: "self",
      shape: "self",
      multiplier: 0,
      defUpPct: 50,
      defUpTurns: 2,
      pushImmunityTurns: 2,
      isMelee: false,
      description: "Self Buff: For 2 turns, +50% DEF and Push Immunity."
    }),
    Object.freeze({
      id: "colossus_punt",
      name: "Colossus Punt",
      classId: 1,
      slot: "signature",
      poolIndex: 1,
      actionIndex: 3,
      cost: 75,
      range: 1,
      targetType: "enemy",
      shape: "melee",
      multiplier: 240,
      pushDistance: 3,
      slowTurns: 2,
      isMelee: true,
      description: "Melee (1): 240% ATK + Push 3 tiles directly away + Slow (-2 MOV, 2 turns)."
    }),

    // --- Support (classId: 2) ---
    Object.freeze({
      id: "wither_touch",
      name: "Withering Touch",
      classId: 2,
      slot: "core",
      poolIndex: 0,
      actionIndex: 1,
      cost: 20,
      range: 1,
      targetType: "enemy",
      shape: "melee",
      multiplier: 180,
      weakenPct: 25,
      weakenTurns: 2,
      isMelee: true,
      description: "Melee (1): 180% ATK + Weaken (-25% ATK, 2 turns)."
    }),
    Object.freeze({
      id: "cursed_sweep",
      name: "Cursed Sweep",
      classId: 2,
      slot: "core",
      poolIndex: 1,
      actionIndex: 1,
      cost: 20,
      range: 1,
      targetType: "direction",
      shape: "cleave_front_4",
      multiplier: 150,
      soulDrainTurns: 1,
      isMelee: true,
      isAoE: true,
      description: "4-Tile Front Cleave: 150% ATK + Soul Drain (1 turn)."
    }),
    Object.freeze({
      id: "dark_empowerment",
      name: "Dark Empowerment",
      classId: 2,
      slot: "tactical",
      poolIndex: 0,
      actionIndex: 2,
      cost: 45,
      range: 2,
      targetType: "ally",
      shape: "ally_range",
      multiplier: 0,
      atkUpPct: 30,
      atkUpTurns: 2,
      movUpAmount: 1,
      movUpTurns: 2,
      isMelee: false,
      description: "Ally (Range 2): Target ally gains +30% ATK and +1 MOV for 2 turns."
    }),
    Object.freeze({
      id: "plague_miasma",
      name: "Plague Miasma",
      classId: 2,
      slot: "tactical",
      poolIndex: 1,
      actionIndex: 2,
      cost: 45,
      range: 1,
      targetType: "direction",
      shape: "cleave_front_4",
      multiplier: 170,
      vulnerableTurns: 2,
      soulDrainTurns: 2,
      isMelee: true,
      isAoE: true,
      description: "4-Tile Front Cleave: 170% ATK + Vulnerable (+30% damage taken) & Soul Drain for 2 turns."
    }),
    Object.freeze({
      id: "enervate_cleave",
      name: "Enervating Cleave",
      classId: 2,
      slot: "tactical",
      poolIndex: 2,
      actionIndex: 2,
      cost: 45,
      range: 1,
      targetType: "direction",
      shape: "cleave_front_4",
      multiplier: 170,
      weakenPct: 30,
      weakenTurns: 2,
      drainEn: 20,
      isMelee: true,
      isAoE: true,
      description: "4-Tile Front Cleave: 170% ATK + Weaken (-30% ATK, 2 turns) + drains -20 EN from each hit enemy."
    }),
    Object.freeze({
      id: "necrotic_surge",
      name: "Necrotic Surge",
      classId: 2,
      slot: "signature",
      poolIndex: 0,
      actionIndex: 3,
      cost: 75,
      range: 3,
      targetType: "ally_gravestone",
      shape: "gravestone_range",
      multiplier: 0,
      reviveEnPct: 75,
      isMelee: false,
      description: "Allied Gravestone (Range 3): Instant revive at 100% HP / 75% EN; ally can act immediately this turn."
    }),
    Object.freeze({
      id: "rite_of_frenzy",
      name: "Rite of Frenzy",
      classId: 2,
      slot: "signature",
      poolIndex: 1,
      actionIndex: 3,
      cost: 75,
      range: 2,
      targetType: "ally",
      shape: "ally_range",
      multiplier: 0,
      grantEn: 40,
      cleanseDebuffs: true,
      atkUpPct: 35,
      atkUpTurns: 2,
      isMelee: false,
      description: "Ally (Range 2): Target ally gains +40 EN, cleanses all debuffs, and gains +35% ATK for 2 turns."
    })
  ];

  var SKILLS = {};
  var CLASS_SKILL_POOLS = {
    0: { core: [], tactical: [], signature: [] },
    1: { core: [], tactical: [], signature: [] },
    2: { core: [], tactical: [], signature: [] }
  };

  for (var si = 0; si < SKILL_LIST.length; si++) {
    var sk = SKILL_LIST[si];
    SKILLS[sk.id] = sk;
    if (sk.classId >= 0) {
      CLASS_SKILL_POOLS[sk.classId][sk.slot][sk.poolIndex] = sk;
    }
  }
  Object.freeze(SKILLS);

  // =========================================================================
  // Built-In Pure-JS Ethereum Keccak-256 (Zero Dependencies) + Injection Hook
  // =========================================================================

  var MASK64 = 0xffffffffffffffffn;

  var KECCAK_RC = [
    0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
    0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
    0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
    0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
    0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
    0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n
  ];

  var KECCAK_ROTC = [
    1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14,
    27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44
  ];

  var KECCAK_PILN = [
    10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4,
    15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1
  ];

  function rotl64(x, s) {
    var shift = BigInt(s);
    return ((x << shift) | (x >> (64n - shift))) & MASK64;
  }

  function keccakF1600(st) {
    var bc = new Array(5);
    for (var round = 0; round < 24; round++) {
      // Theta
      for (var i = 0; i < 5; i++) {
        bc[i] = st[i] ^ st[i + 5] ^ st[i + 10] ^ st[i + 15] ^ st[i + 20];
      }
      for (var i2 = 0; i2 < 5; i2++) {
        var t = bc[(i2 + 4) % 5] ^ rotl64(bc[(i2 + 1) % 5], 1);
        for (var j = 0; j < 25; j += 5) {
          st[j + i2] ^= t;
        }
      }
      // Rho & Pi
      var tmp = st[1];
      for (var k = 0; k < 24; k++) {
        var idx = KECCAK_PILN[k];
        bc[0] = st[idx];
        st[idx] = rotl64(tmp, KECCAK_ROTC[k]);
        tmp = bc[0];
      }
      // Chi
      for (var row = 0; row < 25; row += 5) {
        for (var c = 0; c < 5; c++) bc[c] = st[row + c];
        for (var c2 = 0; c2 < 5; c2++) {
          st[row + c2] ^= (~bc[(c2 + 1) % 5] & MASK64) & bc[(c2 + 2) % 5];
        }
      }
      // Iota
      st[0] ^= KECCAK_RC[round];
    }
  }

  function utf8ToBytes(str) {
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var code = str.charCodeAt(i);
      if (code < 0x80) {
        out.push(code);
      } else if (code < 0x800) {
        out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
      } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
        var next = str.charCodeAt(++i);
        var cp = 0x10000 + (((code & 0x3ff) << 10) | (next & 0x3ff));
        out.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f)
        );
      } else {
        out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
      }
    }
    return new Uint8Array(out);
  }

  function hexToBytes(hexStr) {
    var clean = hexStr.slice(2);
    if (clean.length % 2 !== 0) clean = "0" + clean;
    var bytes = new Uint8Array(clean.length / 2);
    for (var i = 0; i < bytes.length; i++) {
      bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return bytes;
  }

  function builtinKeccak256(input) {
    var bytes;
    if (input instanceof Uint8Array) {
      bytes = input;
    } else if (typeof input === "string") {
      if (input.length >= 2 && input[0] === "0" && (input[1] === "x" || input[1] === "X")) {
        bytes = hexToBytes(input);
      } else {
        bytes = utf8ToBytes(input);
      }
    } else {
      bytes = utf8ToBytes(String(input));
    }

    var rate = 136;
    var st = new Array(25);
    for (var i = 0; i < 25; i++) st[i] = 0n;

    var offset = 0;
    while (bytes.length - offset >= rate) {
      for (var lane = 0; lane < 17; lane++) {
        var base = offset + lane * 8;
        var v = 0n;
        for (var b = 7; b >= 0; b--) {
          v = (v << 8n) | BigInt(bytes[base + b]);
        }
        st[lane] ^= v;
      }
      keccakF1600(st);
      offset += rate;
    }

    // Pad remaining block with Ethereum Keccak 0x01 ... 0x80
    var block = new Uint8Array(rate);
    var rem = bytes.length - offset;
    for (var r = 0; r < rem; r++) block[r] = bytes[offset + r];
    block[rem] ^= 0x01;
    block[rate - 1] ^= 0x80;

    for (var lane2 = 0; lane2 < 17; lane2++) {
      var base2 = lane2 * 8;
      var v2 = 0n;
      for (var b2 = 7; b2 >= 0; b2--) {
        v2 = (v2 << 8n) | BigInt(block[base2 + b2]);
      }
      st[lane2] ^= v2;
    }
    keccakF1600(st);

    var hex = "0x";
    for (var outLane = 0; outLane < 4; outLane++) {
      var word = st[outLane];
      for (var ob = 0; ob < 8; ob++) {
        var byteVal = Number((word >> BigInt(ob * 8)) & 0xffn);
        hex += byteVal < 16 ? "0" + byteVal.toString(16) : byteVal.toString(16);
      }
    }
    return hex;
  }

  var injectedKeccak256 = null;

  function setKeccak256(fn) {
    if (fn !== null && fn !== undefined && typeof fn !== "function") {
      throw new Error("keccak256 provider must be a function or null");
    }
    injectedKeccak256 = fn || null;
  }

  function resolveKeccak256(opts) {
    if (opts && typeof opts.keccak256 === "function") return opts.keccak256;
    if (injectedKeccak256) return injectedKeccak256;
    if (root && root.web3 && root.web3.utils && typeof root.web3.utils.keccak256 === "function") {
      return root.web3.utils.keccak256;
    }
    if (root && root.Web3 && root.Web3.utils && typeof root.Web3.utils.keccak256 === "function") {
      return root.Web3.utils.keccak256;
    }
    return builtinKeccak256;
  }

  function packUint256AndString(dna, tag) {
    var dnaBig = typeof dna === "bigint" ? dna : BigInt(String(dna));
    if (dnaBig < 0n) throw new Error("DNA must be a non-negative integer");
    var dnaHex = dnaBig.toString(16);
    if (dnaHex.length > 64) throw new Error("DNA exceeds uint256 range");
    dnaHex = dnaHex.padStart(64, "0");

    var tagBytes = utf8ToBytes(String(tag));
    var tagHex = "";
    for (var i = 0; i < tagBytes.length; i++) {
      var b = tagBytes[i];
      tagHex += b < 16 ? "0" + b.toString(16) : b.toString(16);
    }
    return "0x" + dnaHex + tagHex;
  }

  function hashDnaTag(dna, tag, opts) {
    var k256 = resolveKeccak256(opts);
    return k256(packUint256AndString(dna, tag));
  }

  // =========================================================================
  // Solidity-Parity DNA -> Build / Stats / XP Derivation (Section 4 & 6.4)
  // =========================================================================

  function getZombieBuild(dna, opts) {
    var hClass = hashDnaTag(dna, "CLASS", opts);
    var hTrait = hashDnaTag(dna, "TRAIT", opts);
    var hSkills = hashDnaTag(dna, "SKILLS", opts);

    // Solidity uint8(bytes32) extracts least significant byte (byte 31)
    var classId = parseInt(hClass.slice(-2), 16) % 3;
    var traitId = parseInt(hTrait.slice(-2), 16) % 12;

    // Solidity skHash[0..2] extracts most significant bytes 0, 1, 2
    var coreSkill = parseInt(hSkills.slice(2, 4), 16) % 2;
    var tacticalSkill = parseInt(hSkills.slice(4, 6), 16) % 3;
    var sigSkill = parseInt(hSkills.slice(6, 8), 16) % 2;

    var cls = CLASSES[classId];
    var trait = TRAITS[traitId];
    var pool = CLASS_SKILL_POOLS[classId];
    var skills = [
      pool.core[coreSkill],
      pool.tactical[tacticalSkill],
      pool.signature[sigSkill]
    ];

    return {
      classId: classId,
      classKey: cls.key,
      className: cls.name,
      traitId: traitId,
      trait: trait,
      coreSkill: coreSkill,
      tacticalSkill: tacticalSkill,
      sigSkill: sigSkill,
      skills: skills,
      skillIds: [skills[0].id, skills[1].id, skills[2].id]
    };
  }

  function getBaseStatsForClass(classId, L) {
    var normEn = 85 + 3 * L;
    if (classId === 0) {
      return {
        base: [
          52 + Math.floor((5 * L) / 2),
          11 + Math.floor((4 * L) / 5),
          5 + Math.floor((2 * L) / 5),
          normEn
        ],
        mov: 7
      };
    } else if (classId === 1) {
      return {
        base: [
          80 + Math.floor((9 * L) / 2),
          6 + Math.floor((2 * L) / 5),
          9 + Math.floor((4 * L) / 5),
          normEn
        ],
        mov: 5
      };
    }
    // Support matches Scout HP & DEF scaling and shares normalized EN scaling
    return {
      base: [
        52 + Math.floor((5 * L) / 2),
        8 + Math.floor((3 * L) / 5),
        5 + Math.floor((2 * L) / 5),
        normEn
      ],
      mov: 5
    };
  }

  function deriveStat(dna, tag, base, traitMult, opts) {
    var h = hashDnaTag(dna, tag, opts);
    var iv = 93 + Number(BigInt(h) % 16n);
    return Math.floor((base * iv * traitMult) / 10000);
  }

  function getZombieStats(dna, level, opts) {
    var numLevel = Number(level) || 0;
    var L = numLevel <= 0 ? 0 : (numLevel > MAX_STAT_LEVEL ? MAX_STAT_LEVEL - 1 : Math.floor(numLevel) - 1);
    var hClass = hashDnaTag(dna, "CLASS", opts);
    var hTrait = hashDnaTag(dna, "TRAIT", opts);
    var classId = parseInt(hClass.slice(-2), 16) % 3;
    var traitId = parseInt(hTrait.slice(-2), 16) % 12;

    var baseInfo = getBaseStatsForClass(classId, L);
    var mult = TRAITS[traitId].mult;

    return {
      maxHp: deriveStat(dna, "HP", baseInfo.base[0], mult[0], opts),
      atk: deriveStat(dna, "ATK", baseInfo.base[1], mult[1], opts),
      def: deriveStat(dna, "DEF", baseInfo.base[2], mult[2], opts),
      maxEn: deriveStat(dna, "EN", baseInfo.base[3], mult[3], opts),
      mov: baseInfo.mov,
      classId: classId,
      traitId: traitId,
      level: numLevel,
      clampedLevel: L + 1
    };
  }

  function getZombieProfile(dna, level, opts) {
    var build = getZombieBuild(dna, opts);
    var stats = getZombieStats(dna, level, opts);
    return Object.assign({}, build, stats);
  }

  function xpForNextLevel(level) {
    var lv = Math.floor(Number(level) || 1);
    if (lv < 1) lv = 1;
    if (lv >= MAX_STAT_LEVEL) return 0;
    return 80 + 20 * (lv - 1);
  }

  function getWellControlBonus(round) {
    return (Number(round) || 1) + 1;
  }

  function getStartingEn(maxEn) {
    return Math.floor((maxEn * 75) / 100);
  }

  function getEnRegen(maxEn) {
    return 15 + Math.floor((maxEn * 20) / 100);
  }

  // =========================================================================
  // Map & Geometry Helpers
  // =========================================================================

  function inBounds(x, y) {
    return x >= 0 && x < GRID_WIDTH && y >= 0 && y < GRID_HEIGHT;
  }

  function manhattan(x1, y1, x2, y2) {
    return Math.abs(x1 - x2) + Math.abs(y1 - y2);
  }

  function isWellCenter(x, y) {
    if (!inBounds(x, y)) return false;
    return WELL_CENTER_LOOKUP[y * GRID_WIDTH + x] !== -1;
  }

  function getWellIndexForTile(x, y) {
    if (!inBounds(x, y)) return -1;
    return WELL_ZONE_LOOKUP[y * GRID_WIDTH + x];
  }

  function getWellForTile(x, y) {
    var idx = getWellIndexForTile(x, y);
    return idx === -1 ? null : SOUL_WELLS[idx];
  }

  function isInDeployZone(team, x, y) {
    if (!inBounds(x, y) || isWellCenter(x, y)) return false;
    var zone = team === "player" ? PLAYER_DEPLOY_ZONE : ENEMY_DEPLOY_ZONE;
    return x >= zone.minX && x <= zone.maxX && y >= zone.minY && y <= zone.maxY;
  }

  function getFrontCleaveTiles(cx, cy, dirInput) {
    var dir = typeof dirInput === "string" ? DIR_BY_ID[dirInput] : dirInput;
    if (!dir) return [];
    var fx = cx + dir.dx;
    var fy = cy + dir.dy;
    var candidates = [
      { x: fx, y: fy },
      { x: fx - dir.dy, y: fy + dir.dx },
      { x: fx + dir.dy, y: fy - dir.dx },
      { x: fx + dir.dx, y: fy + dir.dy }
    ];
    var out = [];
    for (var i = 0; i < candidates.length; i++) {
      if (inBounds(candidates[i].x, candidates[i].y)) {
        out.push(candidates[i]);
      }
    }
    return out;
  }

  function getCrossAoETiles(cx, cy) {
    var out = [];
    for (var i = 0; i < 4; i++) {
      var nx = cx + DIRECTIONS[i].dx;
      var ny = cy + DIRECTIONS[i].dy;
      if (inBounds(nx, ny)) out.push({ x: nx, y: ny });
    }
    return out;
  }

  // =========================================================================
  // Effective Stats & Status Effects
  // =========================================================================

  function getTeamFacing(team) {
    return team === "enemy" ? -1 : 1;
  }

  // Player always faces right (+1) so behind is left (x - 1, closer to player deploy zone).
  // Enemy always faces left (-1) so behind is right (x + 1, closer to enemy deploy zone).
  function isStrikingFromBehind(attackerX, attackerY, targetUnit) {
    if (!targetUnit) return false;
    var targetFacing = getTeamFacing(targetUnit.team);
    return attackerX === (targetUnit.x - targetFacing) && attackerY === targetUnit.y;
  }

  var DEBUFF_KEYS = ["slow", "snare", "weaken", "vulnerable", "soulDrain"];
  var BUFF_KEYS = ["atkUp", "movUp", "defUp", "pushImmunity"];

  function getEffectiveAtk(unit) {
    var mult = 100;
    if (unit.statuses.atkUp) mult += unit.statuses.atkUp.pct;
    if (unit.statuses.weaken) mult -= unit.statuses.weaken.pct;
    if (mult < 1) mult = 1;
    return Math.max(1, Math.floor((unit.atk * mult) / 100));
  }

  function getEffectiveDef(unit, opts) {
    var def = unit.def;
    if (unit.statuses.defUp) {
      def = Math.floor((def * (100 + unit.statuses.defUp.pct)) / 100);
    }
    if (opts && opts.ignoreDefPct) {
      def = Math.floor((def * (100 - opts.ignoreDefPct)) / 100);
    }
    return def;
  }

  function getEffectiveMov(unit) {
    if (unit.statuses.snare) return 0;
    var mov = unit.mov;
    if (unit.statuses.movUp) mov += unit.statuses.movUp.amount;
    if (unit.statuses.slow) mov = Math.max(1, mov - unit.statuses.slow.amount);
    return mov;
  }

  function applyStatus(unit, key, payload) {
    if (unit.state !== "alive") return;
    var existing = unit.statuses[key];
    if (!existing) {
      unit.statuses[key] = Object.assign({}, payload);
      return;
    }
    // Non-stacking by type: refresh duration (keep stronger magnitude & longer remaining duration)
    var merged = Object.assign({}, existing, payload);
    if (typeof existing.turns === "number" && typeof payload.turns === "number") {
      merged.turns = Math.max(existing.turns, payload.turns);
    }
    if (typeof existing.pct === "number" && typeof payload.pct === "number") {
      merged.pct = Math.max(existing.pct, payload.pct);
    }
    if (typeof existing.amount === "number" && typeof payload.amount === "number") {
      merged.amount = Math.max(existing.amount, payload.amount);
    }
    unit.statuses[key] = merged;
  }

  function cleanseDebuffs(unit) {
    var removed = [];
    for (var i = 0; i < DEBUFF_KEYS.length; i++) {
      var k = DEBUFF_KEYS[i];
      if (unit.statuses[k]) {
        delete unit.statuses[k];
        removed.push(k);
      }
    }
    return removed;
  }

  function tickStatusGroup(unit, keys) {
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var st = unit.statuses[k];
      if (!st) continue;
      st.turns -= 1;
      if (st.turns <= 0) {
        delete unit.statuses[k];
      }
    }
  }

  // =========================================================================
  // Combat Math & Push Physics (Section 3 & 4)
  // =========================================================================

  function calculateDamage(effectiveAtk, skillPct, effectiveDef, isVulnerable) {
    var raw = Math.max(1, Math.floor((effectiveAtk * skillPct * DAMAGE_K) / (100 * (DAMAGE_K + effectiveDef))));
    if (isVulnerable) {
      return Math.floor((raw * 130) / 100);
    }
    return raw;
  }

  function calculateCollisionDamage(maxHp) {
    return Math.max(5, Math.floor((maxHp * 10) / 100));
  }

  // =========================================================================
  // Unit & Battle State Management
  // =========================================================================

  function createUnit(spec, team, slotIndex, opts) {
    var dna = spec.dna !== undefined ? String(spec.dna) : "1000000000000000";
    var level = spec.level !== undefined ? Number(spec.level) : 1;
    var build = getZombieBuild(dna, opts);
    var derivedStats = getZombieStats(dna, level, opts);

    var classId = spec.classId !== undefined ? spec.classId : build.classId;
    var traitId = spec.traitId !== undefined ? spec.traitId : build.traitId;
    var maxHp = spec.maxHp !== undefined ? spec.maxHp : derivedStats.maxHp;
    var atk = spec.atk !== undefined ? spec.atk : derivedStats.atk;
    var def = spec.def !== undefined ? spec.def : derivedStats.def;
    var maxEn = spec.maxEn !== undefined ? spec.maxEn : derivedStats.maxEn;
    var mov = spec.mov !== undefined ? spec.mov : (spec.classId !== undefined ? CLASSES[classId].mov : derivedStats.mov);
    var skillIds = Array.isArray(spec.skillIds) ? spec.skillIds.slice(0, 3) : build.skillIds.slice();

    var unitId = spec.unitId !== undefined
      ? String(spec.unitId)
      : (team === "player" ? "P" : "E") + (slotIndex + 1);

    return {
      unitId: unitId,
      zombieId: spec.id !== undefined ? Number(spec.id) : (spec.zombieId !== undefined ? Number(spec.zombieId) : slotIndex),
      name: spec.name || ("Zombie #" + (spec.id !== undefined ? spec.id : slotIndex)),
      dna: dna,
      level: level,
      team: team,
      slotIndex: slotIndex,
      classId: classId,
      classKey: CLASSES[classId].key,
      className: CLASSES[classId].name,
      traitId: traitId,
      traitName: TRAITS[traitId].name,
      skillIds: skillIds,
      maxHp: maxHp,
      hp: spec.hp !== undefined ? spec.hp : maxHp,
      atk: atk,
      def: def,
      maxEn: maxEn,
      en: spec.en !== undefined ? spec.en : getStartingEn(maxEn),
      mov: mov,
      x: typeof spec.x === "number" ? spec.x : -1,
      y: typeof spec.y === "number" ? spec.y : -1,
      facing: getTeamFacing(team),
      state: spec.state || "alive", // "alive" | "gravestone"
      respawnTimer: spec.respawnTimer || 0,
      hasMoved: Boolean(spec.hasMoved),
      hasActed: Boolean(spec.hasActed),
      statuses: spec.statuses ? cloneStatuses(spec.statuses) : {}
    };
  }

  function cloneStatuses(statuses) {
    var out = {};
    var keys = Object.keys(statuses);
    for (var i = 0; i < keys.length; i++) {
      out[keys[i]] = Object.assign({}, statuses[keys[i]]);
    }
    return out;
  }

  function cloneUnit(u) {
    return {
      unitId: u.unitId,
      zombieId: u.zombieId,
      name: u.name,
      dna: u.dna,
      level: u.level,
      team: u.team,
      slotIndex: u.slotIndex,
      classId: u.classId,
      classKey: u.classKey,
      className: u.className,
      traitId: u.traitId,
      traitName: u.traitName,
      skillIds: u.skillIds.slice(),
      maxHp: u.maxHp,
      hp: u.hp,
      atk: u.atk,
      def: u.def,
      maxEn: u.maxEn,
      en: u.en,
      mov: u.mov,
      x: u.x,
      y: u.y,
      facing: u.facing,
      state: u.state,
      respawnTimer: u.respawnTimer,
      hasMoved: u.hasMoved,
      hasActed: u.hasActed,
      statuses: cloneStatuses(u.statuses)
    };
  }

  function createBattleState(playerSquad, enemySquad, opts) {
    var options = opts || {};
    var units = [];
    for (var i = 0; i < playerSquad.length; i++) {
      units.push(createUnit(playerSquad[i], "player", i, options));
    }
    for (var j = 0; j < enemySquad.length; j++) {
      units.push(createUnit(enemySquad[j], "enemy", j, options));
    }

    var allPlaced = units.length > 0 && units.every(function (u) { return inBounds(u.x, u.y); });
    var initialPhase = options.phase || (allPlaced ? "combat" : "deploy");

    return {
      battleId: options.battleId || 0,
      phase: initialPhase, // "deploy" | "combat" | "ended"
      round: options.round || 1,
      activeTeam: options.activeTeam || "player",
      turnsPlayed: options.turnsPlayed || 0,
      scores: {
        player: (options.scores && options.scores.player) || 0,
        enemy: (options.scores && options.scores.enemy) || 0
      },
      winner: null, // null | "player" | "enemy"
      units: units,
      undoStack: [],
      actionLog: [],
      combatEvents: []
    };
  }

  function cloneUndoEntry(entry) {
    return {
      actionType: entry.actionType,
      unitId: entry.unitId,
      units: entry.units.map(cloneUnit),
      scores: {
        player: entry.scores.player,
        enemy: entry.scores.enemy
      },
      phase: entry.phase,
      winner: entry.winner,
      logLengthBefore: entry.logLengthBefore
    };
  }

  function cloneState(state) {
    return {
      battleId: state.battleId,
      phase: state.phase,
      round: state.round,
      activeTeam: state.activeTeam,
      turnsPlayed: state.turnsPlayed,
      scores: {
        player: state.scores.player,
        enemy: state.scores.enemy
      },
      winner: state.winner,
      units: state.units.map(cloneUnit),
      undoStack: Array.isArray(state.undoStack) ? state.undoStack.map(cloneUndoEntry) : [],
      actionLog: state.actionLog.map(function (e) { return Object.assign({}, e); }),
      combatEvents: state.combatEvents ? state.combatEvents.slice() : []
    };
  }

  function getUnitById(state, unitId) {
    for (var i = 0; i < state.units.length; i++) {
      if (state.units[i].unitId === unitId) return state.units[i];
    }
    return null;
  }

  function getOccupantAt(state, x, y, ignoreUnitId, ignoreUnitId2) {
    if (!inBounds(x, y)) return { type: "edge" };
    var wellCenterIdx = WELL_CENTER_LOOKUP[y * GRID_WIDTH + x];
    if (wellCenterIdx !== -1) {
      return { type: "well", well: SOUL_WELLS[wellCenterIdx] };
    }
    for (var i = 0; i < state.units.length; i++) {
      var u = state.units[i];
      if (ignoreUnitId && u.unitId === ignoreUnitId) continue;
      if (ignoreUnitId2 && u.unitId === ignoreUnitId2) continue;
      if (u.x === x && u.y === y) {
        return { type: u.state === "alive" ? "unit" : "gravestone", unit: u };
      }
    }
    return null;
  }

  function getUnitAt(state, x, y, ignoreUnitId) {
    for (var i = 0; i < state.units.length; i++) {
      var u = state.units[i];
      if (ignoreUnitId && u.unitId === ignoreUnitId) continue;
      if (u.x === x && u.y === y) return u;
    }
    return null;
  }

  function placeUnit(state, unitId, x, y, opts) {
    var options = opts || {};
    var unit = getUnitById(state, unitId);
    if (!unit) throw new Error("Unknown unit: " + unitId);
    if (state.phase !== "deploy" && !options.allowOutsideDeploy) {
      throw new Error("Units can only be placed during deployment phase");
    }
    if (!options.ignoreZone && !isInDeployZone(unit.team, x, y)) {
      throw new Error("Tile (" + x + "," + y + ") is outside " + unit.team + " deployment zone");
    }
    if (isWellCenter(x, y) || !inBounds(x, y)) {
      throw new Error("Cannot place unit on impassable or out-of-bounds tile");
    }
    var existing = getUnitAt(state, x, y, unit.unitId);
    if (existing) {
      if (options.swap && existing.team === unit.team && inBounds(unit.x, unit.y)) {
        existing.x = unit.x;
        existing.y = unit.y;
      } else {
        throw new Error("Tile (" + x + "," + y + ") is already occupied by " + existing.unitId);
      }
    }
    unit.x = x;
    unit.y = y;
    return unit;
  }

  function beginBattle(state) {
    if (state.phase !== "deploy") throw new Error("Battle is not in deploy phase");
    for (var i = 0; i < state.units.length; i++) {
      var u = state.units[i];
      if (!inBounds(u.x, u.y) || isWellCenter(u.x, u.y)) {
        throw new Error("Unit " + u.unitId + " is not validly deployed");
      }
    }
    // Log canonical deployment positions sorted by unitId
    var sorted = state.units.slice().sort(function (a, b) {
      return a.unitId < b.unitId ? -1 : (a.unitId > b.unitId ? 1 : 0);
    });
    for (var k = 0; k < sorted.length; k++) {
      state.actionLog.push({
        type: "deploy",
        unitId: sorted[k].unitId,
        x: sorted[k].x,
        y: sorted[k].y
      });
    }
    state.phase = "combat";
    state.round = 1;
    state.activeTeam = "player";
    state.undoStack = [];
    return state;
  }

  // =========================================================================
  // BFS Pathing & Straight-Line Dash Pathing (Section 3 & 4)
  // =========================================================================

  // Reusable typed arrays for zero-GC fast BFS
  var BFS_DIST = new Int16Array(GRID_CELLS);
  var BFS_QUEUE = new Int16Array(GRID_CELLS);
  var OCC_MAP = new Int8Array(GRID_CELLS); // 0=empty, 1=wellCenter, 2=ally, 3=enemy

  function fillOccMap(state, unitTeam, ignoreUnitId) {
    OCC_MAP.fill(0);
    for (var wi = 0; wi < SOUL_WELLS.length; wi++) {
      OCC_MAP[SOUL_WELLS[wi].cy * GRID_WIDTH + SOUL_WELLS[wi].cx] = 1;
    }
    for (var i = 0; i < state.units.length; i++) {
      var u = state.units[i];
      if (u.unitId === ignoreUnitId) continue;
      if (u.x < 0 || u.y < 0) continue;
      OCC_MAP[u.y * GRID_WIDTH + u.x] = u.team === unitTeam ? 2 : 3;
    }
  }

  function getReachableTiles(state, unit, opts) {
    var options = opts || {};
    var startX = options.fromX !== undefined ? options.fromX : unit.x;
    var startY = options.fromY !== undefined ? options.fromY : unit.y;
    var maxDist = options.maxDist !== undefined ? options.maxDist : getEffectiveMov(unit);
    var passThroughEnemies = Boolean(options.passThroughEnemies);
    var includeOrigin = Boolean(options.includeOrigin);

    if (!inBounds(startX, startY) || maxDist <= 0) {
      return includeOrigin && inBounds(startX, startY) ? [{ x: startX, y: startY, dist: 0 }] : [];
    }

    fillOccMap(state, unit.team, unit.unitId);
    BFS_DIST.fill(-1);

    var startIdx = startY * GRID_WIDTH + startX;
    BFS_DIST[startIdx] = 0;
    var head = 0;
    var tail = 0;
    BFS_QUEUE[tail++] = startIdx;

    var results = includeOrigin ? [{ x: startX, y: startY, dist: 0 }] : [];

    while (head < tail) {
      var curIdx = BFS_QUEUE[head++];
      var curDist = BFS_DIST[curIdx];
      if (curDist >= maxDist) continue;

      var cx = curIdx % GRID_WIDTH;
      var cy = (curIdx - cx) / GRID_WIDTH;
      var nextDist = curDist + 1;

      // 4 cardinal neighbors
      for (var d = 0; d < 4; d++) {
        var nx = cx + DIRECTIONS[d].dx;
        var ny = cy + DIRECTIONS[d].dy;
        if (nx < 0 || nx >= GRID_WIDTH || ny < 0 || ny >= GRID_HEIGHT) continue;
        var nIdx = ny * GRID_WIDTH + nx;
        if (BFS_DIST[nIdx] !== -1) continue;

        var occ = OCC_MAP[nIdx];
        if (occ === 1) continue; // Impassable Soul Well center
        if (occ === 3 && !passThroughEnemies) continue; // Blocked by enemy / enemy gravestone

        BFS_DIST[nIdx] = nextDist;
        BFS_QUEUE[tail++] = nIdx;

        // Can only END movement on an empty tile (cannot end on ally, gravestone, or enemy)
        if (occ === 0) {
          results.push({ x: nx, y: ny, dist: nextDist });
        }
      }
    }

    return results;
  }

  function getDashLineTiles(state, unit, maxDash, opts) {
    var options = opts || {};
    var startX = options.fromX !== undefined ? options.fromX : unit.x;
    var startY = options.fromY !== undefined ? options.fromY : unit.y;
    var includeOrigin = options.includeOrigin !== false;

    if (!inBounds(startX, startY)) return [];
    fillOccMap(state, unit.team, unit.unitId);

    var results = [];
    if (includeOrigin) {
      results.push({ x: startX, y: startY, dist: 0, dir: null });
    }

    for (var d = 0; d < 4; d++) {
      var dir = DIRECTIONS[d];
      for (var step = 1; step <= maxDash; step++) {
        var nx = startX + dir.dx * step;
        var ny = startY + dir.dy * step;
        if (nx < 0 || nx >= GRID_WIDTH || ny < 0 || ny >= GRID_HEIGHT) break;
        var occ = OCC_MAP[ny * GRID_WIDTH + nx];
        if (occ === 1 || occ === 3) break; // Blocked by Soul Well center, enemy, or enemy gravestone
        // Can pass through allies / allied gravestones (occ === 2), but can only land on empty (occ === 0)
        if (occ === 0) {
          results.push({ x: nx, y: ny, dist: step, dir: dir.id });
        }
      }
    }

    return results;
  }

  // =========================================================================
  // Push Simulation (Pure — Used by Both Preview/AI and Execution)
  // =========================================================================

  function simulatePush(state, targetUnit, dx, dy, pushDist, opts) {
    var options = opts || {};
    var startWellIdx = getWellIndexForTile(targetUnit.x, targetUnit.y);
    var ignorePushImmunity = Boolean(options.ignorePushImmunity);

    if (!pushDist || pushDist <= 0 || (!ignorePushImmunity && targetUnit.statuses.pushImmunity)) {
      return {
        immune: Boolean(targetUnit.statuses.pushImmunity),
        startX: targetUnit.x,
        startY: targetUnit.y,
        endX: targetUnit.x,
        endY: targetUnit.y,
        movedTiles: 0,
        collision: false,
        obstacleType: null,
        blocker: null,
        targetCollisionDmg: 0,
        blockerCollisionDmg: 0,
        startWellIdx: startWellIdx,
        endWellIdx: startWellIdx,
        ejectedFromWell: false,
        pushedIntoOtherWell: false
      };
    }

    var curX = targetUnit.x;
    var curY = targetUnit.y;
    var moved = 0;
    var collision = false;
    var obstacleType = null;
    var blocker = null;

    for (var step = 1; step <= pushDist; step++) {
      var nx = curX + dx;
      var ny = curY + dy;
      var occ = getOccupantAt(state, nx, ny, targetUnit.unitId, options.ignoreCasterId);
      if (!occ && options.casterAt && nx === options.casterAt.x && ny === options.casterAt.y) {
        occ = { type: "unit", unit: options.casterUnit };
      }
      if (occ) {
        collision = true;
        obstacleType = occ.type; // "edge" | "well" | "gravestone" | "unit"
        if (occ.type === "unit") {
          blocker = occ.unit;
        }
        break;
      }
      curX = nx;
      curY = ny;
      moved++;
    }

    var endWellIdx = getWellIndexForTile(curX, curY);
    var targetCollisionDmg = collision ? calculateCollisionDamage(targetUnit.maxHp) : 0;
    var blockerCollisionDmg = (collision && blocker) ? calculateCollisionDamage(blocker.maxHp) : 0;

    return {
      immune: false,
      startX: targetUnit.x,
      startY: targetUnit.y,
      endX: curX,
      endY: curY,
      movedTiles: moved,
      collision: collision,
      obstacleType: obstacleType,
      blocker: blocker,
      targetCollisionDmg: targetCollisionDmg,
      blockerCollisionDmg: blockerCollisionDmg,
      startWellIdx: startWellIdx,
      endWellIdx: endWellIdx,
      ejectedFromWell: startWellIdx !== -1 && endWellIdx === -1,
      pushedIntoOtherWell: endWellIdx !== -1 && endWellIdx !== startWellIdx
    };
  }

  // =========================================================================
  // Skill Validation, Target Enumeration & Pure Preview
  // =========================================================================

  function unitHasSkill(unit, skillId) {
    if (skillId === "basic_attack") return true;
    return unit.skillIds.indexOf(skillId) !== -1;
  }

  function hasAdjacentLivingAlly(state, targetUnit) {
    for (var i = 0; i < state.units.length; i++) {
      var u = state.units[i];
      if (u.state !== "alive" || u.team !== targetUnit.team || u.unitId === targetUnit.unitId) continue;
      if (manhattan(u.x, u.y, targetUnit.x, targetUnit.y) === 1) return true;
    }
    return false;
  }

  function getValidSkillTargets(state, unit, skillId, opts) {
    var options = opts || {};
    var sk = SKILLS[skillId];
    if (!sk) return [];
    if (!unitHasSkill(unit, skillId) && !options.ignoreLoadout) return [];
    if (!options.ignoreEn && unit.en < sk.cost) return [];

    var fromX = options.fromX !== undefined ? options.fromX : unit.x;
    var fromY = options.fromY !== undefined ? options.fromY : unit.y;
    var targets = [];

    if (sk.shape === "melee") {
      for (var i = 0; i < state.units.length; i++) {
        var u = state.units[i];
        if (u.state !== "alive" || u.team === unit.team) continue;
        if (manhattan(fromX, fromY, u.x, u.y) === 1) {
          targets.push({ x: u.x, y: u.y, targetUnitId: u.unitId });
        }
      }
      return targets;
    }

    if (sk.shape === "stride") {
      var tiles = getReachableTiles(state, unit, {
        fromX: fromX,
        fromY: fromY,
        maxDist: sk.range,
        passThroughEnemies: true,
        includeOrigin: false
      });
      for (var t = 0; t < tiles.length; t++) {
        targets.push({ x: tiles[t].x, y: tiles[t].y, dist: tiles[t].dist });
      }
      return targets;
    }

    if (sk.shape === "dash_melee") {
      var dashTiles = getDashLineTiles(state, unit, sk.dashRange, {
        fromX: fromX,
        fromY: fromY,
        includeOrigin: true
      });
      for (var di = 0; di < dashTiles.length; di++) {
        var dt = dashTiles[di];
        for (var j = 0; j < state.units.length; j++) {
          var enemy = state.units[j];
          if (enemy.state !== "alive" || enemy.team === unit.team) continue;
          if (manhattan(dt.x, dt.y, enemy.x, enemy.y) === 1) {
            targets.push({
              x: enemy.x,
              y: enemy.y,
              targetUnitId: enemy.unitId,
              dashTo: { x: dt.x, y: dt.y }
            });
          }
        }
      }
      return targets;
    }

    if (sk.shape === "cleave_front_4") {
      for (var dirIdx = 0; dirIdx < 4; dirIdx++) {
        var dir = DIRECTIONS[dirIdx];
        var cleaveTiles = getFrontCleaveTiles(fromX, fromY, dir);
        var hitIds = [];
        for (var ci = 0; ci < cleaveTiles.length; ci++) {
          var occ = getUnitAt(state, cleaveTiles[ci].x, cleaveTiles[ci].y);
          if (occ && occ.state === "alive" && occ.team !== unit.team) {
            hitIds.push(occ.unitId);
          }
        }
        if (hitIds.length > 0) {
          targets.push({
            dir: dir.id,
            x: fromX + dir.dx,
            y: fromY + dir.dy,
            tiles: cleaveTiles,
            hitUnitIds: hitIds
          });
        }
      }
      return targets;
    }

    if (sk.shape === "cross_4") {
      var crossTiles = getCrossAoETiles(fromX, fromY);
      var crossHits = [];
      for (var xi = 0; xi < crossTiles.length; xi++) {
        var occ2 = getUnitAt(state, crossTiles[xi].x, crossTiles[xi].y);
        if (occ2 && occ2.state === "alive" && occ2.team !== unit.team) {
          crossHits.push(occ2.unitId);
        }
      }
      if (crossHits.length > 0) {
        targets.push({ x: fromX, y: fromY, tiles: crossTiles, hitUnitIds: crossHits });
      }
      return targets;
    }

    if (sk.shape === "self") {
      targets.push({ x: fromX, y: fromY, targetUnitId: unit.unitId });
      return targets;
    }

    if (sk.shape === "ally_range") {
      for (var ai = 0; ai < state.units.length; ai++) {
        var ally = state.units[ai];
        if (ally.state !== "alive" || ally.team !== unit.team || ally.unitId === unit.unitId) continue;
        var distA = manhattan(fromX, fromY, ally.x, ally.y);
        if (distA >= 1 && distA <= sk.range) {
          targets.push({ x: ally.x, y: ally.y, targetUnitId: ally.unitId });
        }
      }
      return targets;
    }

    if (sk.shape === "gravestone_range") {
      for (var gi = 0; gi < state.units.length; gi++) {
        var grave = state.units[gi];
        if (grave.state !== "gravestone" || grave.team !== unit.team) continue;
        var distG = manhattan(fromX, fromY, grave.x, grave.y);
        if (distG >= 1 && distG <= sk.range) {
          targets.push({ x: grave.x, y: grave.y, targetUnitId: grave.unitId });
        }
      }
      return targets;
    }

    return targets;
  }

  function resolveDirectionFromSpec(fromX, fromY, spec) {
    if (spec && spec.dir && DIR_BY_ID[spec.dir]) return DIR_BY_ID[spec.dir];
    if (spec && typeof spec.x === "number" && typeof spec.y === "number") {
      var dx = spec.x - fromX;
      var dy = spec.y - fromY;
      if (Math.abs(dx) >= Math.abs(dy)) {
        if (dx > 0) return DIR_BY_ID.E;
        if (dx < 0) return DIR_BY_ID.W;
      } else {
        if (dy > 0) return DIR_BY_ID.S;
        if (dy < 0) return DIR_BY_ID.N;
      }
    }
    return null;
  }

  function resolveDashAndTarget(state, unit, sk, targetSpec, fromX, fromY) {
    var targetUnit = null;
    if (targetSpec.targetUnitId) {
      targetUnit = getUnitById(state, targetSpec.targetUnitId);
    } else if (typeof targetSpec.x === "number" && typeof targetSpec.y === "number") {
      targetUnit = getUnitAt(state, targetSpec.x, targetSpec.y);
    }
    if (!targetUnit || targetUnit.state !== "alive" || targetUnit.team === unit.team) {
      return null;
    }

    var dashTiles = getDashLineTiles(state, unit, sk.dashRange, {
      fromX: fromX,
      fromY: fromY,
      includeOrigin: true
    });

    var chosenDash = null;
    if (targetSpec.dashTo && typeof targetSpec.dashTo.x === "number" && typeof targetSpec.dashTo.y === "number") {
      for (var i = 0; i < dashTiles.length; i++) {
        if (dashTiles[i].x === targetSpec.dashTo.x && dashTiles[i].y === targetSpec.dashTo.y) {
          if (manhattan(dashTiles[i].x, dashTiles[i].y, targetUnit.x, targetUnit.y) === 1) {
            chosenDash = dashTiles[i];
            break;
          }
        }
      }
    } else {
      // Auto-select valid landing tile adjacent to target (prefer Backstab tile for Backstab Lunge, then shortest dash)
      var chosenBackstab = false;
      for (var j = 0; j < dashTiles.length; j++) {
        if (manhattan(dashTiles[j].x, dashTiles[j].y, targetUnit.x, targetUnit.y) === 1) {
          var isBack = sk.id === "backstab_lunge" && isStrikingFromBehind(dashTiles[j].x, dashTiles[j].y, targetUnit);
          if (
            !chosenDash ||
            (isBack && !chosenBackstab) ||
            (isBack === chosenBackstab && dashTiles[j].dist < chosenDash.dist)
          ) {
            chosenDash = dashTiles[j];
            chosenBackstab = isBack;
          }
        }
      }
    }

    if (!chosenDash) return null;
    return { targetUnit: targetUnit, dashTo: chosenDash };
  }

  function computeSingleHitPreview(state, caster, casterX, casterY, sk, targetUnit) {
    var effAtk = getEffectiveAtk(caster);
    var effDef = getEffectiveDef(targetUnit, sk.ignoreDefPct ? { ignoreDefPct: sk.ignoreDefPct } : null);
    var pct = sk.multiplier;
    var bonusCondition = null;

    if (sk.id === "rotting_slash" && !hasAdjacentLivingAlly(state, targetUnit)) {
      pct = sk.isolatedMultiplier;
      bonusCondition = "isolated";
    } else if (sk.id === "backstab_lunge" && isStrikingFromBehind(casterX, casterY, targetUnit)) {
      pct = sk.backstabMultiplier;
      bonusCondition = "backstab";
    }

    var isVuln = Boolean(targetUnit.statuses.vulnerable);
    var damage = calculateDamage(effAtk, pct, effDef, isVuln);
    var lethalFromStrike = damage >= targetUnit.hp;

    var pushInfo = null;
    if (sk.pushDistance) {
      var pdx = Math.sign(targetUnit.x - casterX);
      var pdy = Math.sign(targetUnit.y - casterY);
      pushInfo = simulatePush(state, targetUnit, pdx, pdy, sk.pushDistance, {
        ignoreCasterId: caster.unitId,
        casterAt: { x: casterX, y: casterY },
        casterUnit: caster
      });
    }

    var totalTargetDmg = damage + (pushInfo && !lethalFromStrike ? pushInfo.targetCollisionDmg : 0);
    var targetLethal = lethalFromStrike || totalTargetDmg >= targetUnit.hp;
    var blockerLethal = Boolean(pushInfo && pushInfo.blocker && pushInfo.blockerCollisionDmg >= pushInfo.blocker.hp);

    return {
      targetUnitId: targetUnit.unitId,
      damage: damage,
      multiplier: pct,
      bonusCondition: bonusCondition,
      isVulnerable: isVuln,
      lethalFromStrike: lethalFromStrike,
      targetLethal: targetLethal,
      push: pushInfo,
      blockerLethal: blockerLethal,
      reflectedDmg: 0
    };
  }

  function previewSkill(state, unitId, skillId, targetSpec, opts) {
    var options = opts || {};
    var caster = getUnitById(state, unitId);
    var sk = SKILLS[skillId];
    if (!caster || caster.state !== "alive" || !sk) {
      return { valid: false, reason: "Invalid caster or skill" };
    }
    if (!options.ignoreLoadout && !unitHasSkill(caster, skillId)) {
      return { valid: false, reason: "Unit does not know skill " + skillId };
    }
    if (!options.ignoreEn && caster.en < sk.cost) {
      return { valid: false, reason: "Insufficient EN" };
    }

    var fromX = options.fromX !== undefined ? options.fromX : caster.x;
    var fromY = options.fromY !== undefined ? options.fromY : caster.y;
    var spec = targetSpec || {};

    if (sk.shape === "stride") {
      var strideTiles = getReachableTiles(state, caster, {
        fromX: fromX,
        fromY: fromY,
        maxDist: sk.range,
        passThroughEnemies: true,
        includeOrigin: false
      });
      var validStride = strideTiles.some(function (t) { return t.x === spec.x && t.y === spec.y; });
      if (!validStride) return { valid: false, reason: "Invalid Ghost Stride destination" };
      return { valid: true, skill: sk, moveTo: { x: spec.x, y: spec.y }, hits: [], bonusEssence: 0, totalReflected: 0 };
    }

    if (sk.shape === "self") {
      return { valid: true, skill: sk, selfBuff: true, hits: [], bonusEssence: 0, totalReflected: 0 };
    }

    if (sk.shape === "ally_range") {
      var ally = spec.targetUnitId ? getUnitById(state, spec.targetUnitId) : getUnitAt(state, spec.x, spec.y);
      if (!ally || ally.state !== "alive" || ally.team !== caster.team || ally.unitId === caster.unitId) {
        return { valid: false, reason: "Invalid ally target" };
      }
      var dAlly = manhattan(fromX, fromY, ally.x, ally.y);
      if (dAlly < 1 || dAlly > sk.range) return { valid: false, reason: "Ally out of range" };
      return { valid: true, skill: sk, allyTargetId: ally.unitId, hits: [], bonusEssence: 0, totalReflected: 0 };
    }

    if (sk.shape === "gravestone_range") {
      var grave = spec.targetUnitId ? getUnitById(state, spec.targetUnitId) : getUnitAt(state, spec.x, spec.y);
      if (!grave || grave.state !== "gravestone" || grave.team !== caster.team) {
        return { valid: false, reason: "Invalid allied gravestone target" };
      }
      var dGrave = manhattan(fromX, fromY, grave.x, grave.y);
      if (dGrave < 1 || dGrave > sk.range) return { valid: false, reason: "Gravestone out of range" };
      return { valid: true, skill: sk, reviveTargetId: grave.unitId, hits: [], bonusEssence: 0, totalReflected: 0 };
    }

    if (sk.shape === "melee") {
      var target = spec.targetUnitId ? getUnitById(state, spec.targetUnitId) : getUnitAt(state, spec.x, spec.y);
      if (!target || target.state !== "alive" || target.team === caster.team) {
        return { valid: false, reason: "Invalid enemy target" };
      }
      if (manhattan(fromX, fromY, target.x, target.y) !== 1) {
        return { valid: false, reason: "Target not in melee range" };
      }
      var hit = computeSingleHitPreview(state, caster, fromX, fromY, sk, target);
      var bonusEss = (sk.bonusEssenceInWell && getWellIndexForTile(fromX, fromY) !== -1) ? sk.bonusEssenceInWell : 0;
      return {
        valid: true,
        skill: sk,
        hits: [hit],
        bonusEssence: bonusEss,
        totalReflected: hit.reflectedDmg
      };
    }

    if (sk.shape === "dash_melee") {
      var resolved = resolveDashAndTarget(state, caster, sk, spec, fromX, fromY);
      if (!resolved) return { valid: false, reason: "Invalid dash or melee target" };
      var dashHit = computeSingleHitPreview(state, caster, resolved.dashTo.x, resolved.dashTo.y, sk, resolved.targetUnit);
      return {
        valid: true,
        skill: sk,
        dashTo: { x: resolved.dashTo.x, y: resolved.dashTo.y },
        hits: [dashHit],
        bonusEssence: 0,
        totalReflected: dashHit.reflectedDmg
      };
    }

    if (sk.shape === "cleave_front_4") {
      var dir = resolveDirectionFromSpec(fromX, fromY, spec);
      if (!dir) return { valid: false, reason: "Invalid cleave direction" };
      var cleaveTiles = getFrontCleaveTiles(fromX, fromY, dir);
      var hits = [];
      var totalRef = 0;
      for (var ci = 0; ci < cleaveTiles.length; ci++) {
        var u = getUnitAt(state, cleaveTiles[ci].x, cleaveTiles[ci].y);
        if (u && u.state === "alive" && u.team !== caster.team) {
          var h = computeSingleHitPreview(state, caster, fromX, fromY, sk, u);
          hits.push(h);
          totalRef += h.reflectedDmg;
        }
      }
      if (hits.length === 0) return { valid: false, reason: "No living enemies in cleave arc" };
      return {
        valid: true,
        skill: sk,
        dir: dir.id,
        tiles: cleaveTiles,
        hits: hits,
        bonusEssence: 0,
        totalReflected: totalRef
      };
    }

    if (sk.shape === "cross_4") {
      var crossTiles = getCrossAoETiles(fromX, fromY);
      var cHits = [];
      var cRef = 0;
      for (var xi = 0; xi < crossTiles.length; xi++) {
        var cu = getUnitAt(state, crossTiles[xi].x, crossTiles[xi].y);
        if (cu && cu.state === "alive" && cu.team !== caster.team) {
          var ch = computeSingleHitPreview(state, caster, fromX, fromY, sk, cu);
          cHits.push(ch);
          cRef += ch.reflectedDmg;
        }
      }
      if (cHits.length === 0) return { valid: false, reason: "No adjacent living enemies" };
      return {
        valid: true,
        skill: sk,
        tiles: crossTiles,
        hits: cHits,
        bonusEssence: 0,
        totalReflected: cRef
      };
    }

    return { valid: false, reason: "Unsupported skill shape" };
  }

  // =========================================================================
  // Turn Execution: Move, Undo Move, Execute Skill, Wait
  // =========================================================================

  function convertToGravestone(unit) {
    unit.state = "gravestone";
    unit.hp = 0;
    unit.en = 0;
    unit.respawnTimer = RESPAWN_TURNS;
    unit.statuses = {};
    unit.hasMoved = true;
    unit.hasActed = true;
  }

  function checkVictory(state) {
    if (state.winner) return state.winner;
    var p = state.scores.player;
    var e = state.scores.enemy;
    if (p >= WIN_ESSENCE_TARGET || e >= WIN_ESSENCE_TARGET) {
      if (p >= WIN_ESSENCE_TARGET && e >= WIN_ESSENCE_TARGET) {
        // Tie-breaker: higher total score, then player advantage
        state.winner = p >= e ? "player" : "enemy";
      } else {
        state.winner = p >= WIN_ESSENCE_TARGET ? "player" : "enemy";
      }
      state.phase = "ended";
      return state.winner;
    }
    return null;
  }

  function pushUndoSnapshot(state, actionType, unitId) {
    if (!Array.isArray(state.undoStack)) state.undoStack = [];
    state.undoStack.push({
      actionType: actionType,
      unitId: unitId,
      units: state.units.map(cloneUnit),
      scores: {
        player: state.scores.player,
        enemy: state.scores.enemy
      },
      phase: state.phase,
      winner: state.winner,
      logLengthBefore: state.actionLog.length
    });
  }

  function moveUnit(state, unitId, destX, destY) {
    if (state.phase !== "combat") throw new Error("Cannot move outside combat phase");
    var unit = getUnitById(state, unitId);
    if (!unit || unit.state !== "alive") throw new Error("Unit cannot move: " + unitId);
    if (unit.team !== state.activeTeam) throw new Error("Not " + unit.team + "'s turn");
    if (unit.hasMoved) throw new Error("Unit " + unitId + " has already moved this turn");

    var reachable = getReachableTiles(state, unit, { includeOrigin: false });
    var found = null;
    for (var i = 0; i < reachable.length; i++) {
      if (reachable[i].x === destX && reachable[i].y === destY) {
        found = reachable[i];
        break;
      }
    }
    if (!found) {
      throw new Error("Destination (" + destX + "," + destY + ") is not reachable by " + unitId);
    }

    pushUndoSnapshot(state, "move", unit.unitId);

    var prevX = unit.x;
    var prevY = unit.y;

    unit.x = destX;
    unit.y = destY;
    unit.facing = getTeamFacing(unit.team);
    unit.hasMoved = true;

    state.actionLog.push({
      type: "move",
      round: state.round,
      team: unit.team,
      unitId: unit.unitId,
      fromX: prevX,
      fromY: prevY,
      toX: destX,
      toY: destY
    });

    return {
      unitId: unit.unitId,
      fromX: prevX,
      fromY: prevY,
      toX: destX,
      toY: destY,
      dist: found.dist
    };
  }

  function getUndoDepth(state) {
    if (!state || state.phase !== "combat" || !Array.isArray(state.undoStack)) return 0;
    return state.undoStack.length;
  }

  function canUndo(state, unitId) {
    if (!state || state.phase !== "combat" || !Array.isArray(state.undoStack) || state.undoStack.length === 0) {
      return false;
    }
    var top = state.undoStack[state.undoStack.length - 1];
    if (unitId && top.unitId !== unitId) return false;
    return true;
  }

  function undo(state, unitId) {
    if (!canUndo(state, unitId)) {
      throw new Error("No undoable action available");
    }
    var snap = state.undoStack.pop();
    if (state.units.length === snap.units.length) {
      for (var i = 0; i < snap.units.length; i++) {
        Object.assign(state.units[i], cloneUnit(snap.units[i]));
      }
    } else {
      state.units = snap.units.map(cloneUnit);
    }
    state.scores.player = snap.scores.player;
    state.scores.enemy = snap.scores.enemy;
    state.phase = snap.phase;
    state.winner = snap.winner;
    state.actionLog.length = snap.logLengthBefore;

    var restored = getUnitById(state, snap.unitId);
    return {
      unitId: snap.unitId,
      actionType: snap.actionType,
      remainingUndos: state.undoStack.length,
      restoredX: restored ? restored.x : -1,
      restoredY: restored ? restored.y : -1
    };
  }

  // Backward-compatible aliases
  var canUndoMove = canUndo;
  var undoMove = undo;

  function executeSkill(state, unitId, skillId, targetSpec) {
    if (state.phase !== "combat") throw new Error("Cannot act outside combat phase");
    var caster = getUnitById(state, unitId);
    if (!caster || caster.state !== "alive") throw new Error("Invalid acting unit: " + unitId);
    if (caster.team !== state.activeTeam) throw new Error("Not " + caster.team + "'s turn");
    if (caster.hasActed) throw new Error("Unit " + unitId + " has already acted this turn");

    var preview = previewSkill(state, unitId, skillId, targetSpec);
    if (!preview.valid) {
      throw new Error("Illegal skill execution (" + skillId + "): " + preview.reason);
    }

    pushUndoSnapshot(state, "skill", caster.unitId);

    var sk = preview.skill;
    caster.en = Math.max(0, caster.en - sk.cost);
    caster.hasActed = true;

    var outcome = {
      unitId: caster.unitId,
      skillId: sk.id,
      skillName: sk.name,
      enSpent: sk.cost,
      movedTo: null,
      hits: [],
      bonusEssence: 0,
      revivedUnitId: null,
      buffedUnitId: null,
      casterReflectedDmg: 0,
      casterDied: false,
      winner: null
    };

    var logEntry = {
      type: "action",
      round: state.round,
      team: caster.team,
      unitId: caster.unitId,
      skillId: sk.id
    };

    // 1. Ghost Stride (pure movement action)
    if (sk.shape === "stride") {
      caster.x = preview.moveTo.x;
      caster.y = preview.moveTo.y;
      outcome.movedTo = { x: caster.x, y: caster.y };
      logEntry.x = caster.x;
      logEntry.y = caster.y;
      state.actionLog.push(logEntry);
      return outcome;
    }

    // 2. Self Buff (Crypt Bulwark)
    if (sk.shape === "self") {
      if (sk.defUpPct) applyStatus(caster, "defUp", { turns: sk.defUpTurns, pct: sk.defUpPct });
      if (sk.pushImmunityTurns) applyStatus(caster, "pushImmunity", { turns: sk.pushImmunityTurns });
      outcome.buffedUnitId = caster.unitId;
      logEntry.x = caster.x;
      logEntry.y = caster.y;
      state.actionLog.push(logEntry);
      return outcome;
    }

    // 3. Ally Buffs (Dark Empowerment, Rite of Frenzy)
    if (sk.shape === "ally_range") {
      var ally = getUnitById(state, preview.allyTargetId);
      if (sk.cleanseDebuffs) cleanseDebuffs(ally);
      if (sk.grantEn) ally.en = Math.min(ally.maxEn, ally.en + sk.grantEn);
      if (sk.atkUpPct) applyStatus(ally, "atkUp", { turns: sk.atkUpTurns, pct: sk.atkUpPct });
      if (sk.movUpAmount) applyStatus(ally, "movUp", { turns: sk.movUpTurns, amount: sk.movUpAmount });
      outcome.buffedUnitId = ally.unitId;
      logEntry.targetUnitId = ally.unitId;
      logEntry.x = ally.x;
      logEntry.y = ally.y;
      state.actionLog.push(logEntry);
      return outcome;
    }

    // 4. Instant Revive (Necrotic Surge)
    if (sk.shape === "gravestone_range") {
      var grave = getUnitById(state, preview.reviveTargetId);
      grave.state = "alive";
      grave.hp = grave.maxHp;
      grave.en = Math.floor((grave.maxEn * sk.reviveEnPct) / 100);
      grave.respawnTimer = 0;
      grave.statuses = {};
      grave.hasMoved = false;
      grave.hasActed = false;
      outcome.revivedUnitId = grave.unitId;
      logEntry.targetUnitId = grave.unitId;
      logEntry.x = grave.x;
      logEntry.y = grave.y;
      state.actionLog.push(logEntry);
      return outcome;
    }

    // 5. Dash + Melee movement step before strike
    if (sk.shape === "dash_melee" && preview.dashTo) {
      caster.x = preview.dashTo.x;
      caster.y = preview.dashTo.y;
      outcome.movedTo = { x: caster.x, y: caster.y };
      logEntry.dashX = caster.x;
      logEntry.dashY = caster.y;
    }

    if (preview.dir) logEntry.dir = preview.dir;
    if (preview.tiles) outcome.tiles = preview.tiles.slice();

    // 6. Resolve Attack Hits (including Lethal Push Order, Collision Damage, Statuses)
    for (var hi = 0; hi < preview.hits.length; hi++) {
      var hp = preview.hits[hi];
      var target = getUnitById(state, hp.targetUnitId);

      if (preview.hits.length === 1 && !preview.dir) {
        logEntry.targetUnitId = target.unitId;
        logEntry.x = target.x;
        logEntry.y = target.y;
      }

      // Apply initial strike damage (do NOT turn into gravestone yet if push exists!)
      target.hp = Math.max(0, target.hp - hp.damage);

      var pushResult = null;
      if (sk.pushDistance && hp.push) {
        pushResult = hp.push;
        if (!pushResult.immune) {
          // Move target to final push endpoint FIRST (even if lethal!)
          target.x = pushResult.endX;
          target.y = pushResult.endY;

          // Apply collision damage
          if (pushResult.collision) {
            if (target.hp > 0) {
              target.hp = Math.max(0, target.hp - pushResult.targetCollisionDmg);
            }
            if (pushResult.blocker) {
              var blocker = getUnitById(state, pushResult.blocker.unitId);
              blocker.hp = Math.max(0, blocker.hp - pushResult.blockerCollisionDmg);
              if (blocker.hp <= 0) {
                convertToGravestone(blocker);
              }
            }
          }
        }
      }

      // Now check target death -> spawn Gravestone at final push endpoint
      var targetDied = false;
      if (target.hp <= 0) {
        convertToGravestone(target);
        targetDied = true;
      } else {
        // Apply debuffs / EN drain only to surviving target
        if (sk.slowTurns) applyStatus(target, "slow", { turns: sk.slowTurns, amount: 2 });
        if (sk.snareTurns) applyStatus(target, "snare", { turns: sk.snareTurns });
        if (sk.weakenTurns) applyStatus(target, "weaken", { turns: sk.weakenTurns, pct: sk.weakenPct });
        if (sk.vulnerableTurns) applyStatus(target, "vulnerable", { turns: sk.vulnerableTurns, pct: 30 });
        if (sk.soulDrainTurns) applyStatus(target, "soulDrain", { turns: sk.soulDrainTurns });
        if (sk.drainEn) target.en = Math.max(0, target.en - sk.drainEn);
      }

      outcome.hits.push({
        targetUnitId: target.unitId,
        damage: hp.damage,
        multiplier: hp.multiplier,
        bonusCondition: hp.bonusCondition,
        isVulnerable: hp.isVulnerable,
        push: pushResult,
        targetDied: targetDied,
        blockerDied: Boolean(pushResult && pushResult.blocker && getUnitById(state, pushResult.blocker.unitId).state === "gravestone"),
        reflectedDmg: 0
      });
    }

    // 7. Caster self-effects (Grave Anchor Push Immunity, Soul Siphon +4 Essence)
    if (sk.selfPushImmunityTurns && caster.state === "alive") {
      applyStatus(caster, "pushImmunity", { turns: sk.selfPushImmunityTurns });
    }

    if (preview.bonusEssence > 0) {
      state.scores[caster.team] += preview.bonusEssence;
      outcome.bonusEssence = preview.bonusEssence;
    }

    state.actionLog.push(logEntry);
    outcome.winner = checkVictory(state);
    return outcome;
  }

  function waitUnit(state, unitId) {
    if (state.phase !== "combat") throw new Error("Cannot wait outside combat phase");
    var unit = getUnitById(state, unitId);
    if (!unit || unit.state !== "alive" || unit.team !== state.activeTeam) {
      throw new Error("Invalid wait unit: " + unitId);
    }
    pushUndoSnapshot(state, "wait", unit.unitId);
    unit.hasMoved = true;
    unit.hasActed = true;
    return unit;
  }

  // =========================================================================
  // Soul Well Evaluation, Projected Next Tick & End-of-Turn Tick (Section 3)
  // =========================================================================

  function evaluateWells(state) {
    var result = [];
    for (var wi = 0; wi < SOUL_WELLS.length; wi++) {
      var w = SOUL_WELLS[wi];
      var pCount = 0;
      var eCount = 0;
      var pUnits = [];
      var eUnits = [];

      for (var i = 0; i < state.units.length; i++) {
        var u = state.units[i];
        if (u.state !== "alive") continue;
        if (getWellIndexForTile(u.x, u.y) === wi) {
          if (u.team === "player") {
            pCount++;
            pUnits.push(u.unitId);
          } else {
            eCount++;
            eUnits.push(u.unitId);
          }
        }
      }

      var controller = pCount > eCount ? "player" : (eCount > pCount ? "enemy" : "neutral");
      result.push({
        id: w.id,
        index: wi,
        name: w.name,
        cx: w.cx,
        cy: w.cy,
        playerCount: pCount,
        enemyCount: eCount,
        playerUnits: pUnits,
        enemyUnits: eUnits,
        controller: controller
      });
    }
    return result;
  }

  function computeTeamTick(state, team, tickRound, wellEval) {
    var wells = wellEval || evaluateWells(state);
    var wellBonus = getWellControlBonus(tickRound);
    var occupancyPoints = 0;
    var controlPoints = 0;
    var controlledWells = [];

    for (var i = 0; i < state.units.length; i++) {
      var u = state.units[i];
      if (u.state !== "alive" || u.team !== team) continue;
      if (getWellIndexForTile(u.x, u.y) !== -1 && !u.statuses.soulDrain) {
        occupancyPoints += INDIVIDUAL_WELL_ESSENCE;
      }
    }

    for (var wi = 0; wi < wells.length; wi++) {
      if (wells[wi].controller === team) {
        controlPoints += wellBonus;
        controlledWells.push(wells[wi].id);
      }
    }

    var total = occupancyPoints + controlPoints;
    var projectedScore = state.scores[team] + total;

    return {
      round: tickRound,
      wellBonus: wellBonus,
      occupancyPoints: occupancyPoints,
      controlPoints: controlPoints,
      total: total,
      controlledWells: controlledWells,
      projectedScore: projectedScore,
      reachesWin: projectedScore >= WIN_ESSENCE_TARGET
    };
  }

  function getProjectedNextTick(state) {
    var wells = evaluateWells(state);
    var playerRound = state.activeTeam === "player" ? state.round : state.round + 1;
    var enemyRound = state.round;
    return {
      player: computeTeamTick(state, "player", playerRound, wells),
      enemy: computeTeamTick(state, "enemy", enemyRound, wells),
      wells: wells
    };
  }

  function startTeamTurn(state, team) {
    var revivedUnitIds = [];
    for (var i = 0; i < state.units.length; i++) {
      var u = state.units[i];
      if (u.team !== team) continue;

      if (u.state === "gravestone") {
        u.respawnTimer -= 1;
        if (u.respawnTimer <= 0) {
          u.state = "alive";
          u.hp = u.maxHp;
          u.en = Math.floor((u.maxEn * 50) / 100);
          u.respawnTimer = 0;
          u.statuses = {};
          u.hasMoved = false;
          u.hasActed = false;
          revivedUnitIds.push(u.unitId);
        }
      } else {
        // Living unit: decrement active buffs, regenerate EN (from Round 2 onward), reset move/act flags
        tickStatusGroup(u, BUFF_KEYS);
        if (state.round >= 2) {
          u.en = Math.min(u.maxEn, u.en + getEnRegen(u.maxEn));
        }
        u.hasMoved = false;
        u.hasActed = false;
      }
    }
    return revivedUnitIds;
  }

  function endTurn(state) {
    if (state.phase !== "combat") {
      throw new Error("Cannot end turn when battle phase is " + state.phase);
    }

    state.undoStack = [];

    var endingTeam = state.activeTeam;
    var endingRound = state.round;
    var wells = evaluateWells(state);
    var tick = computeTeamTick(state, endingTeam, endingRound, wells);

    state.scores[endingTeam] += tick.total;
    state.turnsPlayed += 1;

    // Decrement ending team's debuffs AFTER scoring tick (so 1t Slow/Snare/SoulDrain apply for 1 full turn)
    for (var i = 0; i < state.units.length; i++) {
      var u = state.units[i];
      if (u.team === endingTeam && u.state === "alive") {
        tickStatusGroup(u, DEBUFF_KEYS);
      }
    }

    state.actionLog.push({
      type: "end_turn",
      round: endingRound,
      team: endingTeam,
      playerScore: state.scores.player,
      enemyScore: state.scores.enemy
    });

    var winner = checkVictory(state);
    if (winner) {
      return {
        endingTeam: endingTeam,
        round: endingRound,
        tick: tick,
        wells: wells,
        winner: winner,
        revivedUnitIds: []
      };
    }

    // Advance to next team / next round
    if (endingTeam === "player") {
      state.activeTeam = "enemy";
    } else {
      state.activeTeam = "player";
      state.round += 1;
    }

    var revivedUnitIds = startTeamTurn(state, state.activeTeam);

    return {
      endingTeam: endingTeam,
      round: endingRound,
      nextTeam: state.activeTeam,
      nextRound: state.round,
      tick: tick,
      wells: wells,
      winner: null,
      revivedUnitIds: revivedUnitIds
    };
  }

  // =========================================================================
  // Deterministic Action Log Serializer & Replay Hash (Section 2 & 7.1)
  // =========================================================================

  function serializeActionEntry(e) {
    if (e.type === "deploy") {
      return "D:" + e.unitId + "@" + e.x + "," + e.y;
    }
    if (e.type === "move") {
      return "M:R" + e.round + ":" + (e.team === "player" ? "P" : "E") + ":" + e.unitId + ":" + e.fromX + "," + e.fromY + "->" + e.toX + "," + e.toY;
    }
    if (e.type === "action") {
      var parts = ["A:R" + e.round, e.team === "player" ? "P" : "E", e.unitId, e.skillId];
      if (e.dashX !== undefined) parts.push("d" + e.dashX + "," + e.dashY);
      if (e.dir) parts.push("dir=" + e.dir);
      if (e.targetUnitId) parts.push("t=" + e.targetUnitId);
      if (e.x !== undefined && e.y !== undefined && !e.dir) parts.push("@" + e.x + "," + e.y);
      return parts.join(":");
    }
    if (e.type === "end_turn") {
      return "E:R" + e.round + ":" + (e.team === "player" ? "P" : "E") + ":" + e.playerScore + "/" + e.enemyScore;
    }
    return "X:" + JSON.stringify(e);
  }

  function serializeActionLog(stateOrLog) {
    if (Array.isArray(stateOrLog)) {
      return "v1|" + stateOrLog.map(serializeActionEntry).join(";");
    }
    var state = stateOrLog;
    var pHeader = state.units
      .filter(function (u) { return u.team === "player"; })
      .sort(function (a, b) { return a.slotIndex - b.slotIndex; })
      .map(function (u) { return u.zombieId + ":" + u.dna + ":" + u.level; })
      .join(",");
    var eHeader = state.units
      .filter(function (u) { return u.team === "enemy"; })
      .sort(function (a, b) { return a.slotIndex - b.slotIndex; })
      .map(function (u) { return u.zombieId + ":" + u.dna + ":" + u.level; })
      .join(",");
    var body = state.actionLog.map(serializeActionEntry).join(";");
    return "v1|B" + (state.battleId || 0) + "|P=" + pHeader + "|E=" + eHeader + "|L=" + body;
  }

  function computeReplayHash(stateOrLog, opts) {
    var serialized = typeof stateOrLog === "string" ? stateOrLog : serializeActionLog(stateOrLog);
    var k256 = resolveKeccak256(opts);
    return k256(serialized);
  }

  // =========================================================================
  // Public API Export
  // =========================================================================

  return {
    // Constants
    GRID_WIDTH: GRID_WIDTH,
    GRID_HEIGHT: GRID_HEIGHT,
    GRID_CELLS: GRID_CELLS,
    WIN_ESSENCE_TARGET: WIN_ESSENCE_TARGET,
    MAX_STAT_LEVEL: MAX_STAT_LEVEL,
    DAMAGE_K: DAMAGE_K,
    RESPAWN_TURNS: RESPAWN_TURNS,
    INDIVIDUAL_WELL_ESSENCE: INDIVIDUAL_WELL_ESSENCE,
    SOUL_SIPHON_BONUS: SOUL_SIPHON_BONUS,
    PLAYER_DEPLOY_ZONE: PLAYER_DEPLOY_ZONE,
    ENEMY_DEPLOY_ZONE: ENEMY_DEPLOY_ZONE,
    DIRECTIONS: DIRECTIONS,
    DIR_BY_ID: DIR_BY_ID,
    SOUL_WELLS: SOUL_WELLS,
    CLASSES: CLASSES,
    TRAITS: TRAITS,
    BASIC_ATTACK: BASIC_ATTACK,
    SKILLS: SKILLS,
    CLASS_SKILL_POOLS: CLASS_SKILL_POOLS,

    // Hashing & Solidity-parity DNA Derivation
    keccak256: builtinKeccak256,
    setKeccak256: setKeccak256,
    getKeccak256: function () { return resolveKeccak256(); },
    packUint256AndString: packUint256AndString,
    getZombieBuild: getZombieBuild,
    getZombieStats: getZombieStats,
    getZombieProfile: getZombieProfile,
    xpForNextLevel: xpForNextLevel,
    getWellControlBonus: getWellControlBonus,
    getStartingEn: getStartingEn,
    getEnRegen: getEnRegen,

    // Map & Geometry
    inBounds: inBounds,
    manhattan: manhattan,
    isWellCenter: isWellCenter,
    getWellIndexForTile: getWellIndexForTile,
    getWellForTile: getWellForTile,
    isInDeployZone: isInDeployZone,
    getFrontCleaveTiles: getFrontCleaveTiles,
    getCrossAoETiles: getCrossAoETiles,
    getTeamFacing: getTeamFacing,
    isStrikingFromBehind: isStrikingFromBehind,

    // Stats & Statuses
    getEffectiveAtk: getEffectiveAtk,
    getEffectiveDef: getEffectiveDef,
    getEffectiveMov: getEffectiveMov,
    applyStatus: applyStatus,
    cleanseDebuffs: cleanseDebuffs,

    // Combat Math & Push
    calculateDamage: calculateDamage,
    calculateCollisionDamage: calculateCollisionDamage,
    simulatePush: simulatePush,

    // State & Pathing
    createUnit: createUnit,
    createBattleState: createBattleState,
    cloneState: cloneState,
    getUnitById: getUnitById,
    getOccupantAt: getOccupantAt,
    getUnitAt: getUnitAt,
    placeUnit: placeUnit,
    beginBattle: beginBattle,
    getReachableTiles: getReachableTiles,
    getDashLineTiles: getDashLineTiles,
    getValidSkillTargets: getValidSkillTargets,
    previewSkill: previewSkill,

    // Actions & Turn Loop
    moveUnit: moveUnit,
    getUndoDepth: getUndoDepth,
    canUndo: canUndo,
    undo: undo,
    canUndoMove: canUndoMove,
    undoMove: undoMove,
    executeSkill: executeSkill,
    waitUnit: waitUnit,
    evaluateWells: evaluateWells,
    getProjectedNextTick: getProjectedNextTick,
    endTurn: endTurn,

    // Replay Serialization & Hashing
    serializeActionLog: serializeActionLog,
    computeReplayHash: computeReplayHash
  };
});
