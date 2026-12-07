/*
 * CryptoZombies NFT Arena — Deterministic 5v5 Tactical AI (battle-ai.js)
 * UMD/IIFE module depending only on BattleEngine. Zero DOM, zero Web3, zero RNG.
 * Implements Section 5: Phase 0 Deployment, Layer 1 Danger Map, Layer 2 Macro Well Planner,
 * Layer 3 4-Phase Synergy Activation Order, Move->Act & Act->Move Utility Scorer,
 * centralized AI_WEIGHTS config, and strict deterministic tie-breakers.
 */
(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./battle-engine.js"));
  } else {
    root.BattleAI = factory(root.BattleEngine);
  }
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this), function (BE) {
  "use strict";

  if (!BE) {
    throw new Error("BattleAI requires BattleEngine to be loaded first");
  }

  var W_GRID = BE.GRID_WIDTH;
  var H_GRID = BE.GRID_HEIGHT;
  var CELLS = BE.GRID_CELLS;
  var WELLS = BE.SOUL_WELLS;
  var DIRS = BE.DIRECTIONS;
  var SKILLS = BE.SKILLS;

  // =========================================================================
  // Centralized AI_WEIGHTS Config (Section 5 — Tunable Heuristics)
  // =========================================================================

  var AI_WEIGHTS = {
    // Urgency multipliers
    winNowZoneMult: 3,
    denyLethalWellMult: 2,

    // V_zone
    flipWellBase: 60,
    flipWellPerBonus: 8,
    neutralizeWellBase: 40,
    neutralizeWellPerNextBonus: 8,
    maintainWellBase: 50,
    maintainWellPerBonus: 6,
    wellOccupancy: 18,
    targetWellOccupancyBonus: 12,
    soulSiphonBonus: 36,
    soulSiphonWinNowBonus: 150,
    approachWellPerTile: 4,

    // V_combat
    lethalKillBase: 95,
    lethalWellControlShiftBonus: 35,
    lethalSquishyBonus: 15,
    damageScale: 55,
    damageSquishyMult: 1.2,
    damageContestedWellMult: 1.35,

    // V_push
    ejectFromWellBase: 55,
    lethalGraveEjectBonus: 20,
    friendlyCollisionScale: 50,
    friendlyCollisionLethalPenalty: 90,
    crossBufferHazardPenalty: 70,
    peelWoundedAllyBonus: 15,

    // V_utility
    necroticSurgeBase: 110,
    necroticSurgeInWellBonus: 30,
    necroticSurgeTimerGe2Bonus: 20,
    necroticSurgeTimer1Penalty: 60,
    riteOfFrenzyBase: 45,
    riteOfFrenzyCleanseBonus: 25,
    riteOfFrenzyEnThresholdBonus: 20,
    darkEmpowermentBase: 35,
    darkEmpowermentMovUnlockBonus: 25,
    plagueMiasmaPerHit: 28,
    plagueMiasmaSynergyBonus: 15,
    enervateCleavePerHit: 24,
    enervateCleaveDrainOrScoutBonus: 15,
    cursedSweepInWellPerHit: 16,
    graveAnchorVsScoutOrRusher: 30,
    graveAnchorPushRiskBonus: 20,
    mireStompPerHit: 18,
    cryptBulwarkThreatenedBonus: 45,
    cryptBulwarkUnthreatenedPenalty: 20,

    // P_danger
    lethalExposureSquishy: 75,
    lethalExposureTank: 25,
    nonLethalExposureScale: 28,
    nonLethalTankMult: 0.35,
    nonLethalBulwarkMult: 0.15,
    wellRimPushOutPenalty: 25,

    // P_clump
    clumpPenaltyPerAlly: 22,

    // P_en
    energyCostDivisor: 4
  };

  function resolveWeights(overrides) {
    if (!overrides) return AI_WEIGHTS;
    return Object.assign({}, AI_WEIGHTS, overrides);
  }

  // Reusable typed arrays for fast zero-allocation BFS inside AI
  var AI_BFS_DIST = new Int16Array(CELLS);
  var AI_BFS_QUEUE = new Int16Array(CELLS);
  var AI_OCC = new Int8Array(CELLS);
  var STRIDE_DIST = new Int16Array(CELLS);
  var STRIDE_PARENT = new Int16Array(CELLS);
  var STRIDE_QUEUE = new Int16Array(CELLS);
  var ENEMY_REACH_MARK = new Uint8Array(CELLS);
  var ENEMY_CLEAVE_MARK = new Uint8Array(CELLS);
  var TMP_AI_AFTER = new Int8Array(3);
  var TMP_OPP_AFTER = new Int8Array(3);

  // =========================================================================
  // Phase 0: Deterministic Pre-Battle Deployment (x: 18..20 for Enemy)
  // =========================================================================

  function classRolePriority(classId) {
    // Tank (1) -> 0, Support (2) -> 1, Scout (0) -> 2
    if (classId === 1) return 0;
    if (classId === 2) return 1;
    return 2;
  }

  function compareUnitsDeterministic(a, b) {
    var pa = classRolePriority(a.classId);
    var pb = classRolePriority(b.classId);
    if (pa !== pb) return pa - pb;
    if (b.maxHp !== a.maxHp) return b.maxHp - a.maxHp;
    return a.unitId < b.unitId ? -1 : (a.unitId > b.unitId ? 1 : 0);
  }

  function countAdjacentAssigned(assigned, x, y) {
    var count = 0;
    for (var i = 0; i < assigned.length; i++) {
      if (BE.manhattan(assigned[i].x, assigned[i].y, x, y) === 1) count++;
    }
    return count;
  }

  function isOccupiedAssigned(assigned, x, y) {
    for (var i = 0; i < assigned.length; i++) {
      if (assigned[i].x === x && assigned[i].y === y) return true;
    }
    return false;
  }

  function pickOpenDeployTile(team, preferred, assigned) {
    var zone = team === "player" ? BE.PLAYER_DEPLOY_ZONE : BE.ENEMY_DEPLOY_ZONE;
    for (var i = 0; i < preferred.length; i++) {
      var p = preferred[i];
      if (BE.isInDeployZone(team, p.x, p.y) && !isOccupiedAssigned(assigned, p.x, p.y)) {
        if (countAdjacentAssigned(assigned, p.x, p.y) <= 1) {
          return { x: p.x, y: p.y };
        }
      }
    }
    // Fallback scan across deploy zone minimizing adjacency
    var best = null;
    for (var x = zone.minX; x <= zone.maxX; x++) {
      for (var y = zone.minY; y <= zone.maxY; y++) {
        if (!BE.isInDeployZone(team, x, y) || isOccupiedAssigned(assigned, x, y)) continue;
        var adj = countAdjacentAssigned(assigned, x, y);
        if (!best || adj < best.adj) {
          best = { x: x, y: y, adj: adj };
        }
      }
    }
    return best ? { x: best.x, y: best.y } : { x: zone.minX, y: zone.minY };
  }

  function computeDeployment(units, team) {
    var t = team || "enemy";
    var pool = units.slice().sort(compareUnitsDeterministic);
    var assigned = [];
    var used = {};

    function takeBest(predicate) {
      for (var i = 0; i < pool.length; i++) {
        if (used[pool[i].unitId]) continue;
        if (predicate(pool[i])) {
          used[pool[i].unitId] = true;
          return pool[i];
        }
      }
      return null;
    }

    function takeHighestHp() {
      var best = null;
      for (var i = 0; i < pool.length; i++) {
        var u = pool[i];
        if (used[u.unitId]) continue;
        if (!best || u.maxHp > best.maxHp || (u.maxHp === best.maxHp && u.unitId < best.unitId)) {
          best = u;
        }
      }
      if (best) used[best.unitId] = true;
      return best;
    }

    var isEnemy = t === "enemy";
    var frontX = isEnemy ? BE.ENEMY_DEPLOY_ZONE.minX : BE.PLAYER_DEPLOY_ZONE.maxX;
    var midX = isEnemy ? (BE.ENEMY_DEPLOY_ZONE.minX + 1) : (BE.PLAYER_DEPLOY_ZONE.maxX - 1);

    // Anchor 1: Center Front (18, 6) [mirror: (2, 6)] — primary Tank or highest-HP frontline
    var u1 = takeBest(function (u) { return u.classId === 1; }) || takeHighestHp();
    if (u1) {
      var pos1 = pickOpenDeployTile(t, [{ x: frontX, y: 6 }], assigned);
      assigned.push({ unitId: u1.unitId, x: pos1.x, y: pos1.y, anchor: 1 });
    }

    // Anchor 2: SE Front (16, 10) [mirror: NW Front (2, 2)] — secondary Tank or Scout
    var anchor2Y = isEnemy ? 10 : 2;
    var u2 = takeBest(function (u) { return u.classId === 1; }) ||
             takeBest(function (u) { return u.classId === 0; }) ||
             takeHighestHp();
    if (u2) {
      var pos2 = pickOpenDeployTile(t, [{ x: frontX, y: anchor2Y }], assigned);
      assigned.push({ unitId: u2.unitId, x: pos2.x, y: pos2.y, anchor: 2 });
    }

    // Anchor 3: Mid Support (17, 7) [mirror: (1, 5)] — primary Support
    var anchor3Y = isEnemy ? 7 : 5;
    var u3 = takeBest(function (u) { return u.classId === 2; }) || takeHighestHp();
    if (u3) {
      var pos3 = pickOpenDeployTile(t, [{ x: midX, y: anchor3Y }], assigned);
      assigned.push({ unitId: u3.unitId, x: pos3.x, y: pos3.y, anchor: 3 });
    }

    // Anchor 4: Flanker / Flex — (16, 2) if Scout, else (16, 9) [mirror: (2, 10) if Scout, else (2, 3)]
    var u4 = takeBest(function (u) { return u.classId === 0; }) || takeHighestHp();
    if (u4) {
      var anchor4Pref = u4.classId === 0
        ? [{ x: frontX, y: isEnemy ? 2 : 10 }, { x: frontX, y: isEnemy ? 3 : 9 }]
        : [{ x: frontX, y: isEnemy ? 9 : 3 }, { x: frontX, y: isEnemy ? 8 : 4 }];
      var pos4 = pickOpenDeployTile(t, anchor4Pref, assigned);
      assigned.push({ unitId: u4.unitId, x: pos4.x, y: pos4.y, anchor: 4 });
    }

    // Anchor 5: Reinforcement — (17, 10) for Support, else (16, 5) [mirror: (1, 2) / (2, 7)]
    var remaining = takeHighestHp();
    while (remaining) {
      var anchor5Pref = remaining.classId === 2
        ? [{ x: midX, y: isEnemy ? 10 : 2 }, { x: midX, y: isEnemy ? 8 : 4 }]
        : [{ x: frontX, y: isEnemy ? 5 : 7 }, { x: frontX, y: isEnemy ? 4 : 8 }, { x: midX, y: 6 }];
      var pos5 = pickOpenDeployTile(t, anchor5Pref, assigned);
      assigned.push({ unitId: remaining.unitId, x: pos5.x, y: pos5.y, anchor: 5 });
      remaining = takeHighestHp();
    }

    return assigned;
  }

  function deploySquad(state, team) {
    var t = team || "enemy";
    var squadUnits = state.units.filter(function (u) { return u.team === t; });
    var placements = computeDeployment(squadUnits, t);
    for (var i = 0; i < placements.length; i++) {
      BE.placeUnit(state, placements[i].unitId, placements[i].x, placements[i].y);
    }
    return placements;
  }

  // =========================================================================
  // Fast Internal Helpers for BFS & Tile Threat Maps
  // =========================================================================

  function buildOccArray(state, movingTeam, ignoreUnitId, vacatedIdx, blockedIdx) {
    AI_OCC.fill(0);
    for (var wi = 0; wi < WELLS.length; wi++) {
      AI_OCC[WELLS[wi].cy * W_GRID + WELLS[wi].cx] = 1;
    }
    for (var i = 0; i < state.units.length; i++) {
      var u = state.units[i];
      if (u.unitId === ignoreUnitId) continue;
      if (u.x < 0 || u.y < 0) continue;
      var idx = u.y * W_GRID + u.x;
      if (idx === vacatedIdx) continue;
      AI_OCC[idx] = u.team === movingTeam ? 2 : 3;
    }
    if (blockedIdx !== undefined && blockedIdx >= 0 && blockedIdx < CELLS && AI_OCC[blockedIdx] === 0) {
      AI_OCC[blockedIdx] = 3;
    }
  }

  function runFastBfs(state, unit, maxDist, passThroughEnemies, fromX, fromY, vacatedIdx, blockedIdx) {
    buildOccArray(state, unit.team, unit.unitId, vacatedIdx, blockedIdx);
    AI_BFS_DIST.fill(-1);

    var sx = fromX !== undefined ? fromX : unit.x;
    var sy = fromY !== undefined ? fromY : unit.y;
    var startIdx = sy * W_GRID + sx;
    AI_BFS_DIST[startIdx] = 0;

    var head = 0;
    var tail = 0;
    AI_BFS_QUEUE[tail++] = startIdx;

    var landable = [startIdx];

    if (maxDist > 0) {
      while (head < tail) {
        var cur = AI_BFS_QUEUE[head++];
        var cd = AI_BFS_DIST[cur];
        if (cd >= maxDist) continue;
        var cx = cur % W_GRID;
        var cy = (cur - cx) / W_GRID;
        var nd = cd + 1;

        // N, E, S, W unrolled for speed
        if (cy > 0) {
          var nIdx = cur - W_GRID;
          if (AI_BFS_DIST[nIdx] === -1) {
            var o1 = AI_OCC[nIdx];
            if (o1 === 0 || o1 === 2 || (o1 === 3 && passThroughEnemies)) {
              AI_BFS_DIST[nIdx] = nd;
              AI_BFS_QUEUE[tail++] = nIdx;
              if (o1 === 0) landable.push(nIdx);
            }
          }
        }
        if (cx < W_GRID - 1) {
          var eIdx = cur + 1;
          if (AI_BFS_DIST[eIdx] === -1) {
            var o2 = AI_OCC[eIdx];
            if (o2 === 0 || o2 === 2 || (o2 === 3 && passThroughEnemies)) {
              AI_BFS_DIST[eIdx] = nd;
              AI_BFS_QUEUE[tail++] = eIdx;
              if (o2 === 0) landable.push(eIdx);
            }
          }
        }
        if (cy < H_GRID - 1) {
          var sIdx = cur + W_GRID;
          if (AI_BFS_DIST[sIdx] === -1) {
            var o3 = AI_OCC[sIdx];
            if (o3 === 0 || o3 === 2 || (o3 === 3 && passThroughEnemies)) {
              AI_BFS_DIST[sIdx] = nd;
              AI_BFS_QUEUE[tail++] = sIdx;
              if (o3 === 0) landable.push(sIdx);
            }
          }
        }
        if (cx > 0) {
          var wIdx = cur - 1;
          if (AI_BFS_DIST[wIdx] === -1) {
            var o4 = AI_OCC[wIdx];
            if (o4 === 0 || o4 === 2 || (o4 === 3 && passThroughEnemies)) {
              AI_BFS_DIST[wIdx] = nd;
              AI_BFS_QUEUE[tail++] = wIdx;
              if (o4 === 0) landable.push(wIdx);
            }
          }
        }
      }
    }

    return landable;
  }

  // =========================================================================
  // Layer 1: Lightweight Enemy Danger Map (Section 5)
  // =========================================================================

  var AOE_SKILL_IDS = {
    reaping_arc: true,
    plague_miasma: true,
    enervate_cleave: true,
    cursed_sweep: true,
    mire_stomp: true
  };

  function pushEscapesWell(x, y, dx, dy, pushDist) {
    var startWell = BE.getWellIndexForTile(x, y);
    if (startWell === -1) return false;
    var cx = x;
    var cy = y;
    for (var s = 1; s <= pushDist; s++) {
      var nx = cx + dx;
      var ny = cy + dy;
      if (!BE.inBounds(nx, ny) || BE.isWellCenter(nx, ny)) break;
      cx = nx;
      cy = ny;
    }
    return BE.getWellIndexForTile(cx, cy) !== startWell;
  }

  function computeDangerMap(state, aiTeam) {
    var team = aiTeam || "enemy";
    var incomingDamage = new Int32Array(CELLS);
    var cleaveThreat = new Uint8Array(CELLS);
    var pushOutRisk = new Uint8Array(CELLS);

    // Compute average living AI DEF for nominal damage map
    var defSum = 0;
    var aiAlive = 0;
    for (var a = 0; a < state.units.length; a++) {
      var au = state.units[a];
      if (au.state === "alive" && au.team === team) {
        defSum += BE.getEffectiveDef(au);
        aiAlive++;
      }
    }
    var avgAiDef = aiAlive > 0 ? Math.floor(defSum / aiAlive) : 10;

    for (var i = 0; i < state.units.length; i++) {
      var opp = state.units[i];
      if (opp.state !== "alive" || opp.team === team) continue;

      // Next-turn EN (opponent gets start-of-turn regen on their next turn)
      var nextEn = Math.min(opp.maxEn, opp.en + BE.getEnRegen(opp.maxEn));
      var effMov = BE.getEffectiveMov(opp);
      var effAtk = BE.getEffectiveAtk(opp);

      // Determine best affordable melee damage, dash skills, AoE skills, and push skills
      var bestMeleeDmg = BE.calculateDamage(effAtk, 100, avgAiDef, false);
      var bestDashRange = 0;
      var bestDashDmg = 0;
      var hasGhostStride = false;
      var hasFrontCleave = false;
      var hasCrossAoE = false;
      var maxPushDist = 0;

      for (var si = 0; si < opp.skillIds.length; si++) {
        var sk = SKILLS[opp.skillIds[si]];
        if (!sk || nextEn < sk.cost) continue;

        if (sk.id === "ghost_stride") {
          hasGhostStride = true;
          continue;
        }

        if (sk.multiplier > 0) {
          var defForSkill = sk.ignoreDefPct ? Math.floor((avgAiDef * (100 - sk.ignoreDefPct)) / 100) : avgAiDef;
          var dmg = BE.calculateDamage(effAtk, sk.multiplier, defForSkill, false);
          if (sk.shape === "dash_melee") {
            if (sk.dashRange > bestDashRange || (sk.dashRange === bestDashRange && dmg > bestDashDmg)) {
              bestDashRange = sk.dashRange;
              bestDashDmg = dmg;
            }
            if (dmg > bestMeleeDmg) bestMeleeDmg = dmg;
          } else {
            if (dmg > bestMeleeDmg) bestMeleeDmg = dmg;
          }
        }

        if (AOE_SKILL_IDS[sk.id]) {
          if (sk.shape === "cleave_front_4") hasFrontCleave = true;
          if (sk.shape === "cross_4") hasCrossAoE = true;
        }
        if (sk.pushDistance && sk.pushDistance > maxPushDist) {
          maxPushDist = sk.pushDistance;
        }
      }

      // Compute opponent reachable movement tiles next turn
      var moveTiles = runFastBfs(state, opp, effMov, false);

      ENEMY_REACH_MARK.fill(0);
      ENEMY_CLEAVE_MARK.fill(0);

      for (var mi = 0; mi < moveTiles.length; mi++) {
        var idx = moveTiles[mi];
        var mx = idx % W_GRID;
        var my = (idx - mx) / W_GRID;

        // Adjacent melee strikes & push-out checks
        for (var d = 0; d < 4; d++) {
          var tx = mx + DIRS[d].dx;
          var ty = my + DIRS[d].dy;
          if (tx < 0 || tx >= W_GRID || ty < 0 || ty >= H_GRID) continue;
          if (BE.isWellCenter(tx, ty)) continue;
          var tIdx = ty * W_GRID + tx;
          if (ENEMY_REACH_MARK[tIdx] < 2) ENEMY_REACH_MARK[tIdx] = 2; // full melee dmg

          if (hasCrossAoE) ENEMY_CLEAVE_MARK[tIdx] = 1;

          if (maxPushDist > 0 && pushOutRisk[tIdx] === 0 && BE.getWellIndexForTile(tx, ty) !== -1) {
            if (pushEscapesWell(tx, ty, DIRS[d].dx, DIRS[d].dy, maxPushDist)) {
              pushOutRisk[tIdx] = 1;
            }
          }
        }

        // Front 4-tile triangle cleave threat
        if (hasFrontCleave) {
          for (var cd = 0; cd < 4; cd++) {
            var dir = DIRS[cd];
            var fx = mx + dir.dx;
            var fy = my + dir.dy;
            var c1x = fx, c1y = fy;
            var c2x = fx - dir.dy, c2y = fy + dir.dx;
            var c3x = fx + dir.dy, c3y = fy - dir.dx;
            var c4x = fx + dir.dx, c4y = fy + dir.dy;
            if (BE.inBounds(c1x, c1y) && !BE.isWellCenter(c1x, c1y)) ENEMY_CLEAVE_MARK[c1y * W_GRID + c1x] = 1;
            if (BE.inBounds(c2x, c2y) && !BE.isWellCenter(c2x, c2y)) ENEMY_CLEAVE_MARK[c2y * W_GRID + c2x] = 1;
            if (BE.inBounds(c3x, c3y) && !BE.isWellCenter(c3x, c3y)) ENEMY_CLEAVE_MARK[c3y * W_GRID + c3x] = 1;
            if (BE.inBounds(c4x, c4y) && !BE.isWellCenter(c4x, c4y)) ENEMY_CLEAVE_MARK[c4y * W_GRID + c4x] = 1;
          }
        }

        // Dash + Melee extended reach from move tile (if affordable)
        if (bestDashRange > 0) {
          for (var dd = 0; dd < 4; dd++) {
            var ddir = DIRS[dd];
            for (var step = 1; step <= bestDashRange; step++) {
              var lx = mx + ddir.dx * step;
              var ly = my + ddir.dy * step;
              if (lx < 0 || lx >= W_GRID || ly < 0 || ly >= H_GRID) break;
              var lIdx = ly * W_GRID + lx;
              var occ = AI_OCC[lIdx];
              if (occ === 1 || occ === 3) break;
              if (occ === 0) {
                for (var ad = 0; ad < 4; ad++) {
                  var ax = lx + DIRS[ad].dx;
                  var ay = ly + DIRS[ad].dy;
                  if (ax >= 0 && ax < W_GRID && ay >= 0 && ay < H_GRID && !BE.isWellCenter(ax, ay)) {
                    var aIdx = ay * W_GRID + ax;
                    if (ENEMY_REACH_MARK[aIdx] === 0) ENEMY_REACH_MARK[aIdx] = 1; // dash dmg
                  }
                }
              }
            }
          }
        }
      }

      // Ghost Stride (+4 extended reach): opponent uses action on stride, so can't also attack that turn,
      // but threatens positioning; still, if Snared, Ghost Stride lets them reposition. (No extra attack same turn.)
      if (hasGhostStride && effMov === 0) {
        var strideOnly = runFastBfs(state, opp, 4, true);
        for (var gs = 0; gs < strideOnly.length; gs++) {
          var gIdx = strideOnly[gs];
          var gx = gIdx % W_GRID;
          var gy = (gIdx - gx) / W_GRID;
          // Mild threat mark for snared Scout striding into position
          if (ENEMY_REACH_MARK[gIdx] === 0 && BE.getWellIndexForTile(gx, gy) !== -1) {
            // No direct attack on Ghost Stride turn (consumes Action), so incomingDamage stays accurate
          }
        }
      }

      // Accumulate into global danger map
      for (var c = 0; c < CELLS; c++) {
        if (ENEMY_REACH_MARK[c] === 2) {
          incomingDamage[c] += bestMeleeDmg;
        } else if (ENEMY_REACH_MARK[c] === 1) {
          incomingDamage[c] += bestDashDmg;
        }
        if (ENEMY_CLEAVE_MARK[c]) {
          cleaveThreat[c] += 1;
        }
      }
    }

    return {
      incomingDamage: incomingDamage,
      cleaveThreat: cleaveThreat,
      pushOutRisk: pushOutRisk,
      avgAiDef: avgAiDef,
      at: function (x, y) {
        var idx = y * W_GRID + x;
        return {
          incomingDamage: incomingDamage[idx],
          cleaveThreat: cleaveThreat[idx],
          pushOutRisk: pushOutRisk[idx] === 1
        };
      }
    };
  }

  // =========================================================================
  // Layer 2: Squad Macro Objective Planner (Urgency Modes & Anti-Deathball)
  // =========================================================================

  function estimateMaxImmediateEssence(state, aiTeam, projected) {
    var oppTeam = aiTeam === "player" ? "enemy" : "player";
    var baseTick = projected[aiTeam].total;
    var bonusR = BE.getWellControlBonus(state.round);
    var extraOccupancy = 0;
    var extraSiphon = 0;

    // Count unacted living AI units outside a Well that can reach a Well this turn
    var reachWellFlags = [0, 0, 0];
    for (var i = 0; i < state.units.length; i++) {
      var u = state.units[i];
      if (u.state !== "alive" || u.team !== aiTeam || (u.hasMoved && u.hasActed)) continue;
      var curWell = BE.getWellIndexForTile(u.x, u.y);
      var effMov = u.hasMoved ? 0 : BE.getEffectiveMov(u);
      var reachBonus = (!u.hasActed && u.skillIds.indexOf("ghost_stride") !== -1 && u.en >= 45) ? 4 : 0;
      var maxReach = effMov + reachBonus;

      if (curWell === -1) {
        var canEnterAny = false;
        for (var wi = 0; wi < 3; wi++) {
          var distToZone = Math.max(0, BE.manhattan(u.x, u.y, WELLS[wi].cx, WELLS[wi].cy) - 2);
          if (distToZone <= maxReach) {
            reachWellFlags[wi]++;
            canEnterAny = true;
          }
        }
        if (canEnterAny && !u.statuses.soulDrain) {
          extraOccupancy += BE.INDIVIDUAL_WELL_ESSENCE;
        }
      }

      // Check Soul Siphon +4 immediate potential
      if (!u.hasActed && u.skillIds.indexOf("soul_siphon") !== -1 && u.en >= 75) {
        for (var j = 0; j < state.units.length; j++) {
          var opp = state.units[j];
          if (opp.state !== "alive" || opp.team !== oppTeam) continue;
          if (BE.manhattan(u.x, u.y, opp.x, opp.y) <= effMov + 1) {
            if (curWell !== -1 || BE.getWellIndexForTile(opp.x, opp.y) !== -1) {
              extraSiphon += BE.SOUL_SIPHON_BONUS;
              break;
            }
          }
        }
      }
    }

    var extraControl = 0;
    for (var w = 0; w < 3; w++) {
      var we = projected.wells[w];
      var aiC = aiTeam === "player" ? we.playerCount : we.enemyCount;
      var oppC = aiTeam === "player" ? we.enemyCount : we.playerCount;
      if (aiC <= oppC && aiC + reachWellFlags[w] > oppC) {
        extraControl += bonusR;
      }
    }

    return baseTick + extraOccupancy + extraControl + extraSiphon;
  }

  function planMacroObjectives(state, aiTeam) {
    var team = aiTeam || "enemy";
    var oppTeam = team === "player" ? "enemy" : "player";
    var projected = BE.getProjectedNextTick(state);

    var aiScore = state.scores[team];
    var oppScore = state.scores[oppTeam];
    var maxImmediate = estimateMaxImmediateEssence(state, team, projected);

    var urgencyMode = "STANDARD";
    if (aiScore + maxImmediate >= BE.WIN_ESSENCE_TARGET) {
      urgencyMode = "WIN_NOW";
    } else if (oppScore + projected[oppTeam].total >= BE.WIN_ESSENCE_TARGET) {
      urgencyMode = "DENY_LETHAL";
    }

    var livingAi = [];
    var alliedGraves = [];
    for (var i = 0; i < state.units.length; i++) {
      var u = state.units[i];
      if (u.team !== team) continue;
      if (u.state === "alive") livingAi.push(u);
      else if (u.state === "gravestone") alliedGraves.push(u);
    }

    var bonusR = BE.getWellControlBonus(state.round);
    var wellPriorities = [];

    for (var wi = 0; wi < 3; wi++) {
      var w = WELLS[wi];
      var we = projected.wells[wi];
      var aiC = team === "player" ? we.playerCount : we.enemyCount;
      var oppC = team === "player" ? we.enemyCount : we.playerCount;

      var avgDist = 0;
      if (livingAi.length > 0) {
        var dSum = 0;
        for (var li = 0; li < livingAi.length; li++) {
          dSum += BE.manhattan(livingAi[li].x, livingAi[li].y, w.cx, w.cy);
        }
        avgDist = Math.floor(dSum / livingAi.length);
      }

      var needToWin = Math.max(0, oppC - aiC + 1);
      var priority = bonusR * 10 - avgDist * 3;

      if (oppC > aiC) {
        // Opponent holds this Well
        priority += (bonusR + 1) * 6;
        if (urgencyMode === "DENY_LETHAL") priority += 80;
        if (needToWin === 1) priority += 30;
        else if (needToWin === 2) priority += 12;
      } else if (aiC === oppC) {
        // Contested / Neutral — 1 unit flips it!
        priority += 32;
      } else {
        // AI currently holds it — maintain
        priority += 16;
      }

      // Anti-deathball pivot: if opponent deathballs a Well with 3+ units in STANDARD mode,
      // strongly penalize diving into that Well so AI pivots to the other 2 Wells
      if (urgencyMode === "STANDARD" && oppC >= 3) {
        priority -= 95;
      }

      // Default 2-Well bias (SE + Center for enemy; NW + Center for player)
      if (team === "enemy") {
        if (wi === 2) priority += 8; // SE
        if (wi === 1) priority += 6; // Center
      } else {
        if (wi === 0) priority += 8; // NW
        if (wi === 1) priority += 6; // Center
      }

      wellPriorities.push({
        wellIndex: wi,
        wellId: w.id,
        priority: priority,
        aiCount: aiC,
        oppCount: oppC,
        needToWin: needToWin,
        avgDist: avgDist
      });
    }

    // Deterministic sort: higher priority, then lower wellIndex
    wellPriorities.sort(function (a, b) {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.wellIndex - b.wellIndex;
    });

    // Anti-deathball assignment cap
    var baseCap = livingAi.length <= 1 ? 1 : Math.min(2, Math.ceil(livingAi.length / 2));
    var assignedCounts = [0, 0, 0];
    var unitAssignments = {};

    function capForWell(wi) {
      var we = projected.wells[wi];
      var aiC = team === "player" ? we.playerCount : we.enemyCount;
      var oppC = team === "player" ? we.enemyCount : we.playerCount;
      if (urgencyMode === "DENY_LETHAL" && oppC > aiC) return Math.min(3, livingAi.length);
      if (urgencyMode === "WIN_NOW" && oppC === 2 && aiC <= 2) return Math.min(3, livingAi.length);
      // In STANDARD mode, strictly enforce baseCap (max 2 for 2..5 units) unless 1-unit majority flip vs 2 enemies
      if (oppC === 2 && aiC === 2 && livingAi.length >= 4) return 3;
      return baseCap;
    }

    // Sort living AI deterministically for assignment: Supports with Necrotic Surge first, then Tanks, then Scouts, then Supports
    var sortedUnits = livingAi.slice().sort(function (a, b) {
      var aRev = (a.skillIds.indexOf("necrotic_surge") !== -1 && a.en >= 75 && alliedGraves.length > 0) ? 0 : 1;
      var bRev = (b.skillIds.indexOf("necrotic_surge") !== -1 && b.en >= 75 && alliedGraves.length > 0) ? 0 : 1;
      if (aRev !== bRev) return aRev - bRev;
      var ra = a.classId === 1 ? 0 : (a.classId === 0 ? 1 : 2);
      var rb = b.classId === 1 ? 0 : (b.classId === 0 ? 1 : 2);
      if (ra !== rb) return ra - rb;
      return a.unitId < b.unitId ? -1 : 1;
    });

    for (var ui = 0; ui < sortedUnits.length; ui++) {
      var unit = sortedUnits[ui];
      var bestWellIdx = -1;
      var bestFit = -999999;

      // Support carrying Necrotic Surge with an allied gravestone prioritizes Well nearest gravestone
      var graveTargetWell = -1;
      if (unit.skillIds.indexOf("necrotic_surge") !== -1 && unit.en >= 75 && alliedGraves.length > 0) {
        var nearestGrave = alliedGraves[0];
        var bestGD = BE.manhattan(unit.x, unit.y, nearestGrave.x, nearestGrave.y);
        for (var gi = 1; gi < alliedGraves.length; gi++) {
          var gd = BE.manhattan(unit.x, unit.y, alliedGraves[gi].x, alliedGraves[gi].y);
          if (gd < bestGD) {
            bestGD = gd;
            nearestGrave = alliedGraves[gi];
          }
        }
        var gw = BE.getWellIndexForTile(nearestGrave.x, nearestGrave.y);
        if (gw !== -1) {
          graveTargetWell = gw;
        } else {
          var bestWG = 0;
          var bestWGD = 999;
          for (var wj = 0; wj < 3; wj++) {
            var dgw = BE.manhattan(nearestGrave.x, nearestGrave.y, WELLS[wj].cx, WELLS[wj].cy);
            if (dgw < bestWGD) {
              bestWGD = dgw;
              bestWG = wj;
            }
          }
          graveTargetWell = bestWG;
        }
      }

      for (var pi = 0; pi < wellPriorities.length; pi++) {
        var wp = wellPriorities[pi];
        var wi2 = wp.wellIndex;
        if (assignedCounts[wi2] >= capForWell(wi2)) continue;

        var dist = BE.manhattan(unit.x, unit.y, WELLS[wi2].cx, WELLS[wi2].cy);
        var fit = wp.priority - dist * 4;

        // Role affinity
        if (unit.classId === 1) {
          // Tank: prefers contested / high-traffic central Wells
          if (wi2 === 1) fit += 14;
          if (wp.oppCount > 0 && wp.oppCount <= 2) fit += 10;
        } else if (unit.classId === 0) {
          // Scout: prefers undefended/flippable Wells or Wells with wounded enemies
          if (wp.oppCount === 0) fit += 14;
          if (wp.needToWin === 1) fit += 10;
          if (wi2 === 0 || wi2 === 2) fit += 6;
        } else {
          // Support: pairs with already-assigned Tank/Scout, or moves toward allied gravestone
          if (graveTargetWell === wi2) fit += 60;
          if (assignedCounts[wi2] === 1) fit += 16;
        }

        if (fit > bestFit || (fit === bestFit && wi2 < bestWellIdx)) {
          bestFit = fit;
          bestWellIdx = wi2;
        }
      }

      // Fallback if all caps were saturated
      if (bestWellIdx === -1) {
        bestWellIdx = wellPriorities[0].wellIndex;
      }

      assignedCounts[bestWellIdx]++;
      unitAssignments[unit.unitId] = bestWellIdx;
    }

    return {
      urgencyMode: urgencyMode,
      projected: projected,
      maxImmediateEssence: maxImmediate,
      wellPriorities: wellPriorities,
      unitAssignments: unitAssignments,
      assignedCounts: assignedCounts
    };
  }

  // =========================================================================
  // Per-Unit Micro Utility Scorer (Move -> Act & Act -> Move)
  // =========================================================================

  function computeWellCounts(state, aiTeam) {
    var aiCounts = [0, 0, 0];
    var oppCounts = [0, 0, 0];
    for (var i = 0; i < state.units.length; i++) {
      var u = state.units[i];
      if (u.state !== "alive") continue;
      var wi = BE.getWellIndexForTile(u.x, u.y);
      if (wi === -1) continue;
      if (u.team === aiTeam) aiCounts[wi]++;
      else oppCounts[wi]++;
    }
    return { ai: aiCounts, opp: oppCounts };
  }

  function hasAdjacentAllyOfTarget(state, target) {
    for (var i = 0; i < state.units.length; i++) {
      var u = state.units[i];
      if (u.state !== "alive" || u.team !== target.team || u.unitId === target.unitId) continue;
      if (BE.manhattan(u.x, u.y, target.x, target.y) === 1) return true;
    }
    return false;
  }

  function isEnemyReachableByUnactedAlly(state, aiTeam, excludeUnitId, enemy) {
    for (var i = 0; i < state.units.length; i++) {
      var u = state.units[i];
      if (u.state !== "alive" || u.team !== aiTeam || u.unitId === excludeUnitId || u.hasActed) continue;
      var mov = u.hasMoved ? 0 : BE.getEffectiveMov(u);
      var dash = 0;
      if (u.skillIds.indexOf("ghoul_rush") !== -1 && u.en >= 45) dash = 3;
      else if (u.skillIds.indexOf("backstab_lunge") !== -1 && u.en >= 75) dash = Math.max(dash, 2);
      if (BE.manhattan(u.x, u.y, enemy.x, enemy.y) <= mov + dash + 1) {
        return true;
      }
    }
    return false;
  }

  function countAdjacentAiAllies(state, aiTeam, excludeUnitId, x, y) {
    var count = 0;
    for (var i = 0; i < state.units.length; i++) {
      var u = state.units[i];
      if (u.state !== "alive" || u.team !== aiTeam || u.unitId === excludeUnitId) continue;
      if (BE.manhattan(u.x, u.y, x, y) === 1) count++;
    }
    return count;
  }

  function scoreZoneDelta(origWellIdx, endWellIdx, targetWellIdx, wellCounts, unit, startDistToTarget, endDistToTarget, extraDeltas, round, urgencyMode, W) {
    var B_R = BE.getWellControlBonus(round);
    var vZone = 0;

    // Build before/after Well counts for all 3 Wells using reusable typed buffers
    TMP_AI_AFTER[0] = wellCounts.ai[0];
    TMP_AI_AFTER[1] = wellCounts.ai[1];
    TMP_AI_AFTER[2] = wellCounts.ai[2];
    TMP_OPP_AFTER[0] = wellCounts.opp[0];
    TMP_OPP_AFTER[1] = wellCounts.opp[1];
    TMP_OPP_AFTER[2] = wellCounts.opp[2];

    if (origWellIdx !== -1) TMP_AI_AFTER[origWellIdx]--;
    if (endWellIdx !== -1) TMP_AI_AFTER[endWellIdx]++;

    if (extraDeltas) {
      for (var k = 0; k < extraDeltas.length; k++) {
        var ed = extraDeltas[k];
        if (ed.wellIdx >= 0 && ed.wellIdx < 3) {
          TMP_AI_AFTER[ed.wellIdx] += ed.dAi;
          TMP_OPP_AFTER[ed.wellIdx] += ed.dOpp;
        }
      }
    }

    var flipsOrMaintainsControl = false;

    for (var wi = 0; wi < 3; wi++) {
      var bAi = wellCounts.ai[wi];
      var bOpp = wellCounts.opp[wi];
      var aAi = TMP_AI_AFTER[wi];
      var aOpp = TMP_OPP_AFTER[wi];

      var beforeCtrl = bAi > bOpp ? 1 : (bOpp > bAi ? -1 : 0);
      var afterCtrl = aAi > aOpp ? 1 : (aOpp > aAi ? -1 : 0);

      if (beforeCtrl !== afterCtrl) {
        if (beforeCtrl <= 0 && afterCtrl === 1) {
          // Flip Well to AI Majority
          var flipVal = W.flipWellBase + W.flipWellPerBonus * B_R;
          if (urgencyMode === "DENY_LETHAL" && beforeCtrl === -1) flipVal *= W.denyLethalWellMult;
          vZone += flipVal;
          flipsOrMaintainsControl = true;
        } else if (beforeCtrl === -1 && afterCtrl === 0) {
          // Neutralize Player Well
          var neutVal = W.neutralizeWellBase + W.neutralizeWellPerNextBonus * (B_R + 1);
          if (urgencyMode === "DENY_LETHAL") neutVal *= W.denyLethalWellMult;
          vZone += neutVal;
          flipsOrMaintainsControl = true;
        } else if (beforeCtrl === 1 && afterCtrl <= 0) {
          // Lost AI Majority (stepping out / leaving Well)
          vZone -= (W.maintainWellBase + W.maintainWellPerBonus * B_R);
        } else if (beforeCtrl === 0 && afterCtrl === -1) {
          // Handed Well to Opponent
          vZone -= (W.neutralizeWellBase + W.neutralizeWellPerNextBonus * (B_R + 1));
        }
      } else if (afterCtrl === 1 && endWellIdx === wi && aAi === aOpp + 1) {
        // Staying/being in this Well is actively maintaining AI majority (would drop to Tie without us)
        vZone += W.maintainWellBase + W.maintainWellPerBonus * B_R;
        flipsOrMaintainsControl = true;
      }
    }

    // Individual Well Occupancy (+2 Essence, non-Soul-Drained)
    if (endWellIdx !== -1 && !unit.statuses.soulDrain) {
      vZone += W.wellOccupancy;
      if (endWellIdx === targetWellIdx) {
        vZone += W.targetWellOccupancyBonus;
      }
    } else if (endWellIdx === -1) {
      // Approach Assigned Well when outside a Well
      var tilesCloser = startDistToTarget - endDistToTarget;
      if (tilesCloser !== 0) {
        vZone += tilesCloser * W.approachWellPerTile;
      }
    }

    if (urgencyMode === "WIN_NOW" && vZone > 0) {
      vZone *= W.winNowZoneMult;
    }

    return { vZone: Math.floor(vZone), flipsOrMaintainsControl: flipsOrMaintainsControl };
  }

  function scoreDangerAndClump(state, unit, aiTeam, endX, endY, endWellIdx, dangerMap, hasBulwarkNow, hasPushImmunityNow, urgencyMode, flipsControl, hasKill, killedUnitId, W) {
    var idx = endY * W_GRID + endX;
    var incDmg = dangerMap.incomingDamage[idx];

    // If we just killed an enemy that was threatening this tile, slightly discount incoming damage
    if (killedUnitId && incDmg > 0) {
      incDmg = Math.floor(incDmg * 70 / 100);
    }

    // Scale nominal dangerMap damage to this specific unit's effective DEF
    var unitDef = BE.getEffectiveDef(unit);
    if (hasBulwarkNow && !unit.statuses.defUp) {
      unitDef = Math.floor(unitDef * 150 / 100);
    }
    if (incDmg > 0 && unitDef !== dangerMap.avgAiDef) {
      incDmg = Math.max(1, Math.floor((incDmg * (25 + dangerMap.avgAiDef)) / (25 + unitDef)));
    }

    var pDanger = 0;
    var isTank = unit.classId === 1;
    var bulwarkActive = hasBulwarkNow || Boolean(unit.statuses.defUp);

    if (incDmg >= unit.hp) {
      var lethalPen = isTank ? W.lethalExposureTank : W.lethalExposureSquishy;
      if (urgencyMode === "WIN_NOW") {
        lethalPen = Math.floor(lethalPen / 4);
      } else if (flipsControl && hasKill) {
        lethalPen = Math.floor(lethalPen / 2);
      }
      pDanger += lethalPen;
    } else if (incDmg > 0) {
      var nonLethal = Math.floor((incDmg * W.nonLethalExposureScale) / unit.hp);
      if (bulwarkActive) {
        nonLethal = Math.floor(nonLethal * W.nonLethalBulwarkMult);
      } else if (isTank) {
        nonLethal = Math.floor(nonLethal * W.nonLethalTankMult);
      }
      pDanger += nonLethal;
    }

    // Well Rim Push-Out Vulnerability (ignored if unit has Push Immunity)
    var pushImmune = hasPushImmunityNow || Boolean(unit.statuses.pushImmunity);
    if (endWellIdx !== -1 && !pushImmune && dangerMap.pushOutRisk[idx] === 1) {
      pDanger += W.wellRimPushOutPenalty;
    }

    // P_clump: Anti-Deathball Spacing
    var pClump = 0;
    if (dangerMap.cleaveThreat[idx] > 0) {
      var adjAllies = countAdjacentAiAllies(state, aiTeam, unit.unitId, endX, endY);
      if (adjAllies > 0) {
        var pen = adjAllies * W.clumpPenaltyPerAlly;
        if (flipsControl) pen = Math.floor(pen / 2);
        pClump = pen;
      }
    }

    return { pDanger: pDanger, pClump: pClump };
  }

  function isBetterPlan(a, b) {
    if (!b) return true;
    // 1. Higher composite score
    if (a.score !== b.score) return a.score > b.score;
    // 2. Higher V_zone (prefer objective play)
    if (a.vZone !== b.vZone) return a.vZone > b.vZone;
    // 3. Lower EN spent
    if (a.enSpent !== b.enSpent) return a.enSpent < b.enSpent;
    // 4. Smaller Manhattan distance to assigned Target Well center
    if (a.distToTargetWell !== b.distToTargetWell) return a.distToTargetWell < b.distToTargetWell;
    // 5. Lower dest.x, then lower dest.y
    if (a.endX !== b.endX) return a.endX < b.endX;
    if (a.endY !== b.endY) return a.endY < b.endY;
    // 6. Lower action index (0=Basic, 1=Core, 2=Tactical, 3=Signature, 4=Wait)
    if (a.actionIndex !== b.actionIndex) return a.actionIndex < b.actionIndex;
    // 7. Total deterministic fallback
    if (a.orderRank !== b.orderRank) return a.orderRank < b.orderRank;
    if (a.tieKey !== b.tieKey) return a.tieKey < b.tieKey;
    return false;
  }

  function evaluateSkillEffectAt(state, unit, aiTeam, actX, actY, sk, targetObj, wellCounts, dangerMap, macro, W) {
    var oppTeam = aiTeam === "player" ? "enemy" : "player";
    var vCombat = 0;
    var vPush = 0;
    var vUtility = 0;
    var extraSiphonZone = 0;
    var extraWellDeltas = [];
    var hasKill = false;
    var killedUnitId = null;
    var pushedUnit = null;
    var pushEndIdx = -1;
    var pushOrigIdx = -1;
    var grantsBulwark = false;
    var grantsPushImmunity = false;
    var synergyPhase = 4;

    var urgency = macro.urgencyMode;
    var effAtk = BE.getEffectiveAtk(unit);

    // --- Self Buff: Crypt Bulwark ---
    if (sk.id === "crypt_bulwark") {
      grantsBulwark = true;
      grantsPushImmunity = true;
      var aWell = BE.getWellIndexForTile(actX, actY);
      var dIdx = actY * W_GRID + actX;
      var threatened = dangerMap.incomingDamage[dIdx] > 0;
      var adjEnemies = 0;
      for (var ae = 0; ae < state.units.length; ae++) {
        var eu = state.units[ae];
        if (eu.state === "alive" && eu.team === oppTeam && BE.manhattan(actX, actY, eu.x, eu.y) <= 2) {
          adjEnemies++;
        }
      }
      if (aWell !== -1 && (adjEnemies >= 2 || dangerMap.pushOutRisk[dIdx] === 1 || dangerMap.incomingDamage[dIdx] >= Math.floor(unit.maxHp * 35 / 100))) {
        vUtility += W.cryptBulwarkThreatenedBonus;
      } else if (!threatened && adjEnemies === 0) {
        vUtility -= W.cryptBulwarkUnthreatenedPenalty;
      } else {
        vUtility += 15;
      }
      synergyPhase = 4;
      return {
        vCombat: vCombat, vPush: vPush, vUtility: vUtility, extraSiphonZone: 0,
        extraWellDeltas: extraWellDeltas, hasKill: false, killedUnitId: null,
        pushedUnit: null, pushOrigIdx: -1, pushEndIdx: -1,
        grantsBulwark: true, grantsPushImmunity: true, synergyPhase: synergyPhase
      };
    }

    // --- Necrotic Surge (Instant Revive) ---
    if (sk.id === "necrotic_surge") {
      var grave = targetObj.unit;
      vUtility += W.necroticSurgeBase;
      var gWell = BE.getWellIndexForTile(grave.x, grave.y);
      if (gWell !== -1) {
        vUtility += W.necroticSurgeInWellBonus;
        extraWellDeltas.push({ wellIdx: gWell, dAi: 1, dOpp: 0 });
      }
      if (grave.respawnTimer >= 2) {
        vUtility += W.necroticSurgeTimerGe2Bonus;
      } else if (grave.respawnTimer === 1) {
        // Penalty unless Well flip or DENY_LETHAL / WIN_NOW
        var flipsWell = gWell !== -1 && wellCounts.ai[gWell] <= wellCounts.opp[gWell] && wellCounts.ai[gWell] + 1 >= wellCounts.opp[gWell];
        if (!flipsWell && urgency === "STANDARD") {
          vUtility -= W.necroticSurgeTimer1Penalty;
        }
      }
      synergyPhase = 1;
      return {
        vCombat: 0, vPush: 0, vUtility: vUtility, extraSiphonZone: 0,
        extraWellDeltas: extraWellDeltas, hasKill: false, killedUnitId: null,
        pushedUnit: null, pushOrigIdx: -1, pushEndIdx: -1,
        grantsBulwark: false, grantsPushImmunity: false, synergyPhase: synergyPhase
      };
    }

    // --- Rite of Frenzy ---
    if (sk.id === "rite_of_frenzy") {
      var allyRF = targetObj.unit;
      if (!allyRF.hasActed) {
        vUtility += W.riteOfFrenzyBase;
        synergyPhase = 1;
      } else {
        vUtility += Math.floor(W.riteOfFrenzyBase / 3);
        synergyPhase = 4;
      }
      if (allyRF.statuses.snare || allyRF.statuses.weaken) {
        vUtility += W.riteOfFrenzyCleanseBonus;
      }
      var newEn = Math.min(allyRF.maxEn, allyRF.en + 40);
      if ((allyRF.en < 45 && newEn >= 45) || (allyRF.en < 75 && newEn >= 75)) {
        vUtility += W.riteOfFrenzyEnThresholdBonus;
      }
      return {
        vCombat: 0, vPush: 0, vUtility: vUtility, extraSiphonZone: 0,
        extraWellDeltas: extraWellDeltas, hasKill: false, killedUnitId: null,
        pushedUnit: null, pushOrigIdx: -1, pushEndIdx: -1,
        grantsBulwark: false, grantsPushImmunity: false, synergyPhase: synergyPhase
      };
    }

    // --- Dark Empowerment ---
    if (sk.id === "dark_empowerment") {
      var allyDE = targetObj.unit;
      if (!allyDE.hasActed) {
        vUtility += W.darkEmpowermentBase;
        synergyPhase = 1;
        // Check if +1 MOV unlocks Well capture or enemy attack range this turn
        if (!allyDE.hasMoved) {
          var curMov = BE.getEffectiveMov(allyDE);
          var unlocks = false;
          for (var wde = 0; wde < 3; wde++) {
            var dToW = Math.max(0, BE.manhattan(allyDE.x, allyDE.y, WELLS[wde].cx, WELLS[wde].cy) - 2);
            if (dToW === curMov + 1) { unlocks = true; break; }
          }
          if (!unlocks) {
            for (var ede = 0; ede < state.units.length; ede++) {
              var oppDE = state.units[ede];
              if (oppDE.state === "alive" && oppDE.team === oppTeam) {
                if (BE.manhattan(allyDE.x, allyDE.y, oppDE.x, oppDE.y) === curMov + 2) {
                  unlocks = true;
                  break;
                }
              }
            }
          }
          if (unlocks) vUtility += W.darkEmpowermentMovUnlockBonus;
        }
      } else {
        vUtility += Math.floor(W.darkEmpowermentBase / 3);
        synergyPhase = 4;
      }
      return {
        vCombat: 0, vPush: 0, vUtility: vUtility, extraSiphonZone: 0,
        extraWellDeltas: extraWellDeltas, hasKill: false, killedUnitId: null,
        pushedUnit: null, pushOrigIdx: -1, pushEndIdx: -1,
        grantsBulwark: false, grantsPushImmunity: false, synergyPhase: synergyPhase
      };
    }

    // --- Offensive Skills (Melee, Dash+Melee, Cleave, Cross AoE) ---
    var targets = targetObj.targets; // array of living enemy units
    var casterX = targetObj.dashTo ? targetObj.dashTo.x : actX;
    var casterY = targetObj.dashTo ? targetObj.dashTo.y : actY;
    var allyFollowUpCount = 0;

    for (var ti = 0; ti < targets.length; ti++) {
      var enemy = targets[ti];
      var pct = sk.multiplier;
      if (sk.id === "rotting_slash" && !hasAdjacentAllyOfTarget(state, enemy)) {
        pct = sk.isolatedMultiplier;
      } else if (sk.id === "backstab_lunge" && BE.isStrikingFromBehind(casterX, casterY, enemy)) {
        pct = sk.backstabMultiplier;
      }

      var effDef = BE.getEffectiveDef(enemy, sk.ignoreDefPct ? { ignoreDefPct: sk.ignoreDefPct } : null);
      var dmg = BE.calculateDamage(effAtk, pct, effDef, Boolean(enemy.statuses.vulnerable));
      var enemyWell = BE.getWellIndexForTile(enemy.x, enemy.y);
      var isSquishy = enemy.classId === 0 || enemy.classId === 2;
      var lethalStrike = dmg >= enemy.hp;

      // Push evaluation
      var pushInfo = null;
      var targetTotalDmg = dmg;
      var targetLethal = lethalStrike;
      if (sk.pushDistance) {
        var pdx = Math.sign(enemy.x - casterX);
        var pdy = Math.sign(enemy.y - casterY);
        pushInfo = BE.simulatePush(state, enemy, pdx, pdy, sk.pushDistance, {
          ignoreCasterId: unit.unitId,
          casterAt: { x: casterX, y: casterY },
          casterUnit: unit
        });
        if (!pushInfo.immune) {
          pushedUnit = enemy;
          pushOrigIdx = enemy.y * W_GRID + enemy.x;
          pushEndIdx = pushInfo.endY * W_GRID + pushInfo.endX;

          if (!lethalStrike && pushInfo.collision) {
            targetTotalDmg += pushInfo.targetCollisionDmg;
            if (targetTotalDmg >= enemy.hp) targetLethal = true;
          }

          // Secondary blocker collision damage (ally vs enemy)
          if (pushInfo.collision && pushInfo.blocker) {
            var blk = pushInfo.blocker;
            var blkDmg = pushInfo.blockerCollisionDmg;
            if (blk.team === oppTeam) {
              // Enemy-into-enemy collision adds directly to V_combat!
              if (blkDmg >= blk.hp) {
                var blkWell = BE.getWellIndexForTile(blk.x, blk.y);
                vCombat += W.lethalKillBase + ((blk.classId === 0 || blk.classId === 2) ? W.lethalSquishyBonus : 0);
                if (blkWell !== -1) {
                  extraWellDeltas.push({ wellIdx: blkWell, dAi: 0, dOpp: -1 });
                  vCombat += W.lethalWellControlShiftBonus;
                }
                hasKill = true;
              } else {
                vCombat += Math.floor((blkDmg * W.damageScale) / blk.maxHp);
              }
            } else {
              // Friendly-fire collision penalty
              vPush -= Math.floor((blkDmg * W.friendlyCollisionScale) / blk.maxHp);
              if (blkDmg >= blk.hp) {
                vPush -= W.friendlyCollisionLethalPenalty;
              }
            }
          }

          // Cross-Buffer Hazard: pushing enemy INTO another Soul Well
          if (pushInfo.pushedIntoOtherWell) {
            vPush -= W.crossBufferHazardPenalty;
            if (!targetLethal) {
              extraWellDeltas.push({ wellIdx: pushInfo.endWellIdx, dAi: 0, dOpp: 1 });
            }
          }

          // Ejecting enemy OUT of a Soul Well
          if (pushInfo.ejectedFromWell) {
            if (targetLethal) {
              // Lethal Push Gravestone Ejection (+20 extra!)
              vPush += W.lethalGraveEjectBonus;
            } else {
              var ejectVal = W.ejectFromWellBase;
              if (urgency === "DENY_LETHAL" && wellCounts.opp[pushInfo.startWellIdx] > wellCounts.ai[pushInfo.startWellIdx]) {
                ejectVal *= W.denyLethalWellMult;
              }
              vPush += ejectVal;
              extraWellDeltas.push({ wellIdx: pushInfo.startWellIdx, dAi: 0, dOpp: -1 });
            }
          } else if (pushInfo.startWellIdx !== -1 && pushInfo.pushedIntoOtherWell && !targetLethal) {
            extraWellDeltas.push({ wellIdx: pushInfo.startWellIdx, dAi: 0, dOpp: -1 });
          }

          // Peel threat off wounded (<50% HP) AI Support/Scout
          if (!targetLethal && pushInfo.movedTiles > 0) {
            for (var pi = 0; pi < state.units.length; pi++) {
              var allyP = state.units[pi];
              if (allyP.state !== "alive" || allyP.team !== aiTeam || allyP.unitId === unit.unitId) continue;
              if ((allyP.classId === 0 || allyP.classId === 2) && allyP.hp * 2 < allyP.maxHp) {
                if (BE.manhattan(enemy.x, enemy.y, allyP.x, allyP.y) === 1 &&
                    BE.manhattan(pushInfo.endX, pushInfo.endY, allyP.x, allyP.y) > 1) {
                  vPush += W.peelWoundedAllyBonus;
                  break;
                }
              }
            }
          }
        }
      }

      // Combat damage / lethal kill score
      if (targetLethal) {
        hasKill = true;
        if (!killedUnitId) killedUnitId = enemy.unitId;
        var killVal = W.lethalKillBase;
        if (isSquishy) killVal += W.lethalSquishyBonus;
        if (enemyWell !== -1) {
          extraWellDeltas.push({ wellIdx: enemyWell, dAi: 0, dOpp: -1 });
          // Check if kill shifts Well control
          var bAi = wellCounts.ai[enemyWell];
          var bOpp = wellCounts.opp[enemyWell];
          if (bOpp >= bAi) {
            killVal += W.lethalWellControlShiftBonus;
            if (urgency === "DENY_LETHAL" && bOpp > bAi) {
              killVal += W.lethalWellControlShiftBonus;
            }
          }
        }
        vCombat += killVal;
      } else {
        var actualDmg = Math.min(enemy.hp, targetTotalDmg);
        var dmgScore = Math.floor((actualDmg * W.damageScale) / enemy.maxHp);
        if (isSquishy) dmgScore = Math.floor(dmgScore * W.damageSquishyMult);
        if (enemyWell !== -1) dmgScore = Math.floor(dmgScore * W.damageContestedWellMult);
        vCombat += dmgScore;

        // Debuff utility for surviving targets
        var reachableByAlly = isEnemyReachableByUnactedAlly(state, aiTeam, unit.unitId, enemy);
        if (reachableByAlly) allyFollowUpCount++;

        if (sk.id === "plague_miasma") {
          var pm = W.plagueMiasmaPerHit;
          if (enemyWell !== -1 || reachableByAlly) pm += W.plagueMiasmaSynergyBonus;
          if (urgency === "DENY_LETHAL" && enemyWell !== -1) pm *= W.denyLethalWellMult;
          vUtility += pm;
        } else if (sk.id === "enervate_cleave") {
          var ec = W.enervateCleavePerHit;
          var afterDrain = Math.max(0, enemy.en - 20);
          var dropsThreshold = (enemy.en >= 45 && afterDrain < 45) || (enemy.en >= 75 && afterDrain < 75);
          if (dropsThreshold || enemy.classId === 0) ec += W.enervateCleaveDrainOrScoutBonus;
          vUtility += ec;
        } else if (sk.id === "cursed_sweep") {
          if (enemyWell !== -1) {
            var cs = W.cursedSweepInWellPerHit;
            if (urgency === "DENY_LETHAL") cs *= W.denyLethalWellMult;
            vUtility += cs;
          }
        } else if (sk.id === "grave_anchor") {
          grantsPushImmunity = true;
          if (enemy.classId === 0 || enemyWell !== -1) {
            vUtility += W.graveAnchorVsScoutOrRusher;
          }
        } else if (sk.id === "mire_stomp") {
          vUtility += W.mireStompPerHit;
        } else if (sk.id === "bone_slam" || sk.id === "colossus_punt") {
          vUtility += 10;
        } else if (sk.id === "wither_touch") {
          vUtility += enemy.classId === 0 ? 18 : 10;
        }
      }
    }

    // Grave Anchor self Push Immunity value inside a Well with pushOutRisk
    if (sk.id === "grave_anchor") {
      grantsPushImmunity = true;
      var cWell = BE.getWellIndexForTile(casterX, casterY);
      if (cWell !== -1 && dangerMap.pushOutRisk[casterY * W_GRID + casterX] === 1) {
        vUtility += W.graveAnchorPushRiskBonus;
      }
    }

    // Soul Siphon immediate +4 Essence bonus when caster is inside a Soul Well
    if (sk.id === "soul_siphon" && BE.getWellIndexForTile(casterX, casterY) !== -1) {
      if (state.scores[aiTeam] + BE.SOUL_SIPHON_BONUS >= BE.WIN_ESSENCE_TARGET) {
        extraSiphonZone = W.soulSiphonWinNowBonus;
      } else {
        extraSiphonZone = W.soulSiphonBonus * (urgency === "WIN_NOW" ? W.winNowZoneMult : 1);
      }
    }

    // Determine Layer 3 Synergy Phase
    if ((sk.id === "plague_miasma" || sk.id === "enervate_cleave") && allyFollowUpCount > 0) {
      synergyPhase = 2;
    } else if (sk.pushDistance && (vPush > 0 || (pushedUnit && pushInfo && pushInfo.collision))) {
      synergyPhase = 2;
    } else if (hasKill || unit.classId === 0 || vCombat >= 30) {
      synergyPhase = 3;
    } else {
      synergyPhase = 4;
    }

    return {
      vCombat: vCombat,
      vPush: vPush,
      vUtility: vUtility,
      extraSiphonZone: extraSiphonZone,
      extraWellDeltas: extraWellDeltas,
      hasKill: hasKill,
      killedUnitId: killedUnitId,
      pushedUnit: pushedUnit,
      pushOrigIdx: pushOrigIdx,
      pushEndIdx: pushEndIdx,
      grantsBulwark: grantsBulwark,
      grantsPushImmunity: grantsPushImmunity,
      synergyPhase: synergyPhase
    };
  }

  function evaluateUnitBestPlan(state, unit, aiTeam, dangerMap, macro, weights) {
    var W = weights || AI_WEIGHTS;
    var oppTeam = aiTeam === "player" ? "enemy" : "player";
    var targetWellIdx = macro.unitAssignments[unit.unitId] !== undefined
      ? macro.unitAssignments[unit.unitId]
      : macro.wellPriorities[0].wellIndex;
    var targetWell = WELLS[targetWellIdx];
    var wellCounts = computeWellCounts(state, aiTeam);

    var origX = unit.x;
    var origY = unit.y;
    var origWellIdx = BE.getWellIndexForTile(origX, origY);
    var startDistToTarget = BE.manhattan(origX, origY, targetWell.cx, targetWell.cy);
    var effMov = unit.hasMoved ? 0 : BE.getEffectiveMov(unit);

    // Pre-collect living enemies, living allies, allied gravestones
    var enemies = [];
    var allies = [];
    var alliedGraves = [];
    for (var i = 0; i < state.units.length; i++) {
      var u = state.units[i];
      if (u.team === oppTeam && u.state === "alive") enemies.push(u);
      else if (u.team === aiTeam && u.state === "alive" && u.unitId !== unit.unitId) allies.push(u);
      else if (u.team === aiTeam && u.state === "gravestone") alliedGraves.push(u);
    }

    // Build list of affordable skills (Basic + loadout skills)
    var candidateSkills = [];
    if (!unit.hasActed) {
      candidateSkills.push(SKILLS.basic_attack);
      for (var si = 0; si < unit.skillIds.length; si++) {
        var sk = SKILLS[unit.skillIds[si]];
        if (sk && unit.en >= sk.cost) {
          candidateSkills.push(sk);
        }
      }
    }

    // Fast BFS reachable move tiles from origin (includes origin as index 0)
    var moveTiles = runFastBfs(state, unit, effMov, false);
    var bestPlan = null;

    // -----------------------------------------------------------------------
    // Branch A: Move -> Act (includes staying at origin & Wait)
    // -----------------------------------------------------------------------
    for (var mi = 0; mi < moveTiles.length; mi++) {
      var mIdx = moveTiles[mi];
      var destX = mIdx % W_GRID;
      var destY = (mIdx - destX) / W_GRID;
      var destWellIdx = BE.getWellIndexForTile(destX, destY);
      var distToTarget = BE.manhattan(destX, destY, targetWell.cx, targetWell.cy);
      var didMove = (destX !== origX || destY !== origY);

      // 1. Evaluate Wait at dest
      var waitZone = scoreZoneDelta(origWellIdx, destWellIdx, targetWellIdx, wellCounts, unit, startDistToTarget, distToTarget, null, state.round, macro.urgencyMode, W);
      var waitRisk = scoreDangerAndClump(state, unit, aiTeam, destX, destY, destWellIdx, dangerMap, false, false, macro.urgencyMode, waitZone.flipsOrMaintainsControl, false, null, W);
      var waitPlan = {
        unitId: unit.unitId,
        order: "move_act",
        orderRank: 0,
        moveTo: didMove ? { x: destX, y: destY } : null,
        skillId: null,
        targetSpec: null,
        endX: destX,
        endY: destY,
        actionIndex: 4,
        enSpent: 0,
        distToTargetWell: distToTarget,
        vZone: waitZone.vZone,
        vCombat: 0,
        vPush: 0,
        vUtility: 0,
        pDanger: waitRisk.pDanger,
        pClump: waitRisk.pClump,
        pEn: 0,
        score: waitZone.vZone - waitRisk.pDanger - waitRisk.pClump,
        synergyPhase: 4,
        tieKey: "W"
      };
      if (isBetterPlan(waitPlan, bestPlan)) bestPlan = waitPlan;

      // 2. Evaluate each affordable skill from dest
      for (var ki = 0; ki < candidateSkills.length; ki++) {
        var csk = candidateSkills[ki];
        if (csk.id === "ghost_stride") continue; // handled via fast 2-stage BFS below

        var pEn = Math.floor(csk.cost / W.energyCostDivisor);

        if (csk.shape === "self") {
          var effS = evaluateSkillEffectAt(state, unit, aiTeam, destX, destY, csk, {}, wellCounts, dangerMap, macro, W);
          var zS = scoreZoneDelta(origWellIdx, destWellIdx, targetWellIdx, wellCounts, unit, startDistToTarget, distToTarget, effS.extraWellDeltas, state.round, macro.urgencyMode, W);
          var rS = scoreDangerAndClump(state, unit, aiTeam, destX, destY, destWellIdx, dangerMap, effS.grantsBulwark, effS.grantsPushImmunity, macro.urgencyMode, zS.flipsOrMaintainsControl, false, null, W);
          var planS = {
            unitId: unit.unitId, order: "move_act", orderRank: 0,
            moveTo: didMove ? { x: destX, y: destY } : null,
            skillId: csk.id, targetSpec: { x: destX, y: destY },
            endX: destX, endY: destY, actionIndex: csk.actionIndex, enSpent: csk.cost,
            distToTargetWell: distToTarget,
            vZone: zS.vZone, vCombat: 0, vPush: 0, vUtility: effS.vUtility,
            pDanger: rS.pDanger, pClump: rS.pClump, pEn: pEn,
            score: zS.vZone + effS.vUtility - rS.pDanger - rS.pClump - pEn,
            synergyPhase: effS.synergyPhase,
            tieKey: "S:" + csk.id
          };
          if (isBetterPlan(planS, bestPlan)) bestPlan = planS;
          continue;
        }

        if (csk.shape === "melee") {
          for (var ei = 0; ei < enemies.length; ei++) {
            var en = enemies[ei];
            if (Math.abs(destX - en.x) + Math.abs(destY - en.y) !== 1) continue;
            var effM = evaluateSkillEffectAt(state, unit, aiTeam, destX, destY, csk, { targets: [en] }, wellCounts, dangerMap, macro, W);
            var zM = scoreZoneDelta(origWellIdx, destWellIdx, targetWellIdx, wellCounts, unit, startDistToTarget, distToTarget, effM.extraWellDeltas, state.round, macro.urgencyMode, W);
            var totalZoneM = zM.vZone + effM.extraSiphonZone;
            var rM = scoreDangerAndClump(state, unit, aiTeam, destX, destY, destWellIdx, dangerMap, effM.grantsBulwark, effM.grantsPushImmunity, macro.urgencyMode, zM.flipsOrMaintainsControl, effM.hasKill, effM.killedUnitId, W);
            var planM = {
              unitId: unit.unitId, order: "move_act", orderRank: 0,
              moveTo: didMove ? { x: destX, y: destY } : null,
              skillId: csk.id, targetSpec: { targetUnitId: en.unitId, x: en.x, y: en.y },
              endX: destX, endY: destY, actionIndex: csk.actionIndex, enSpent: csk.cost,
              distToTargetWell: distToTarget,
              vZone: totalZoneM, vCombat: effM.vCombat, vPush: effM.vPush, vUtility: effM.vUtility,
              pDanger: rM.pDanger, pClump: rM.pClump, pEn: pEn,
              score: totalZoneM + effM.vCombat + effM.vPush + effM.vUtility - rM.pDanger - rM.pClump - pEn,
              synergyPhase: effM.synergyPhase,
              tieKey: "M:" + en.x + "," + en.y + ":" + en.unitId
            };
            if (isBetterPlan(planM, bestPlan)) bestPlan = planM;
          }
          continue;
        }

        if (csk.shape === "cleave_front_4") {
          for (var di = 0; di < 4; di++) {
            var dir = DIRS[di];
            var fx = destX + dir.dx;
            var fy = destY + dir.dy;
            var f2x = fx + dir.dx;
            var f2y = fy + dir.dy;
            var hitList = [];
            for (var ei2 = 0; ei2 < enemies.length; ei2++) {
              var en2 = enemies[ei2];
              if (
                (en2.x === fx && en2.y === fy) ||
                (en2.x === fx - dir.dy && en2.y === fy + dir.dx) ||
                (en2.x === fx + dir.dy && en2.y === fy - dir.dx) ||
                (en2.x === f2x && en2.y === f2y)
              ) {
                hitList.push(en2);
              }
            }
            if (hitList.length === 0) continue;
            var effC = evaluateSkillEffectAt(state, unit, aiTeam, destX, destY, csk, { targets: hitList }, wellCounts, dangerMap, macro, W);
            var zC = scoreZoneDelta(origWellIdx, destWellIdx, targetWellIdx, wellCounts, unit, startDistToTarget, distToTarget, effC.extraWellDeltas, state.round, macro.urgencyMode, W);
            var rC = scoreDangerAndClump(state, unit, aiTeam, destX, destY, destWellIdx, dangerMap, false, false, macro.urgencyMode, zC.flipsOrMaintainsControl, effC.hasKill, effC.killedUnitId, W);
            var planC = {
              unitId: unit.unitId, order: "move_act", orderRank: 0,
              moveTo: didMove ? { x: destX, y: destY } : null,
              skillId: csk.id, targetSpec: { dir: dir.id },
              endX: destX, endY: destY, actionIndex: csk.actionIndex, enSpent: csk.cost,
              distToTargetWell: distToTarget,
              vZone: zC.vZone, vCombat: effC.vCombat, vPush: 0, vUtility: effC.vUtility,
              pDanger: rC.pDanger, pClump: rC.pClump, pEn: pEn,
              score: zC.vZone + effC.vCombat + effC.vUtility - rC.pDanger - rC.pClump - pEn,
              synergyPhase: effC.synergyPhase,
              tieKey: "C:" + di
            };
            if (isBetterPlan(planC, bestPlan)) bestPlan = planC;
          }
          continue;
        }

        if (csk.shape === "cross_4") {
          var crossHits = [];
          for (var ei3 = 0; ei3 < enemies.length; ei3++) {
            var en3 = enemies[ei3];
            if (Math.abs(destX - en3.x) + Math.abs(destY - en3.y) === 1) {
              crossHits.push(en3);
            }
          }
          if (crossHits.length === 0) continue;
          var effX = evaluateSkillEffectAt(state, unit, aiTeam, destX, destY, csk, { targets: crossHits }, wellCounts, dangerMap, macro, W);
          var zX = scoreZoneDelta(origWellIdx, destWellIdx, targetWellIdx, wellCounts, unit, startDistToTarget, distToTarget, effX.extraWellDeltas, state.round, macro.urgencyMode, W);
          var rX = scoreDangerAndClump(state, unit, aiTeam, destX, destY, destWellIdx, dangerMap, false, false, macro.urgencyMode, zX.flipsOrMaintainsControl, effX.hasKill, effX.killedUnitId, W);
          var planX = {
            unitId: unit.unitId, order: "move_act", orderRank: 0,
            moveTo: didMove ? { x: destX, y: destY } : null,
            skillId: csk.id, targetSpec: { x: destX, y: destY },
            endX: destX, endY: destY, actionIndex: csk.actionIndex, enSpent: csk.cost,
            distToTargetWell: distToTarget,
            vZone: zX.vZone, vCombat: effX.vCombat, vPush: 0, vUtility: effX.vUtility,
            pDanger: rX.pDanger, pClump: rX.pClump, pEn: pEn,
            score: zX.vZone + effX.vCombat + effX.vUtility - rX.pDanger - rX.pClump - pEn,
            synergyPhase: effX.synergyPhase,
            tieKey: "X"
          };
          if (isBetterPlan(planX, bestPlan)) bestPlan = planX;
          continue;
        }

        if (csk.shape === "ally_range") {
          for (var ai = 0; ai < allies.length; ai++) {
            var al = allies[ai];
            var da = Math.abs(destX - al.x) + Math.abs(destY - al.y);
            if (da < 1 || da > csk.range) continue;
            var effA = evaluateSkillEffectAt(state, unit, aiTeam, destX, destY, csk, { unit: al }, wellCounts, dangerMap, macro, W);
            var zA = scoreZoneDelta(origWellIdx, destWellIdx, targetWellIdx, wellCounts, unit, startDistToTarget, distToTarget, effA.extraWellDeltas, state.round, macro.urgencyMode, W);
            var rA = scoreDangerAndClump(state, unit, aiTeam, destX, destY, destWellIdx, dangerMap, false, false, macro.urgencyMode, zA.flipsOrMaintainsControl, false, null, W);
            var planA = {
              unitId: unit.unitId, order: "move_act", orderRank: 0,
              moveTo: didMove ? { x: destX, y: destY } : null,
              skillId: csk.id, targetSpec: { targetUnitId: al.unitId, x: al.x, y: al.y },
              endX: destX, endY: destY, actionIndex: csk.actionIndex, enSpent: csk.cost,
              distToTargetWell: distToTarget,
              vZone: zA.vZone, vCombat: 0, vPush: 0, vUtility: effA.vUtility,
              pDanger: rA.pDanger, pClump: rA.pClump, pEn: pEn,
              score: zA.vZone + effA.vUtility - rA.pDanger - rA.pClump - pEn,
              synergyPhase: effA.synergyPhase,
              tieKey: "A:" + al.unitId
            };
            if (isBetterPlan(planA, bestPlan)) bestPlan = planA;
          }
          continue;
        }

        if (csk.shape === "gravestone_range") {
          for (var gi = 0; gi < alliedGraves.length; gi++) {
            var gr = alliedGraves[gi];
            var dg = Math.abs(destX - gr.x) + Math.abs(destY - gr.y);
            if (dg < 1 || dg > csk.range) continue;
            var effG = evaluateSkillEffectAt(state, unit, aiTeam, destX, destY, csk, { unit: gr }, wellCounts, dangerMap, macro, W);
            var zG = scoreZoneDelta(origWellIdx, destWellIdx, targetWellIdx, wellCounts, unit, startDistToTarget, distToTarget, effG.extraWellDeltas, state.round, macro.urgencyMode, W);
            var rG = scoreDangerAndClump(state, unit, aiTeam, destX, destY, destWellIdx, dangerMap, false, false, macro.urgencyMode, zG.flipsOrMaintainsControl, false, null, W);
            var planG = {
              unitId: unit.unitId, order: "move_act", orderRank: 0,
              moveTo: didMove ? { x: destX, y: destY } : null,
              skillId: csk.id, targetSpec: { targetUnitId: gr.unitId, x: gr.x, y: gr.y },
              endX: destX, endY: destY, actionIndex: csk.actionIndex, enSpent: csk.cost,
              distToTargetWell: distToTarget,
              vZone: zG.vZone, vCombat: 0, vPush: 0, vUtility: effG.vUtility,
              pDanger: rG.pDanger, pClump: rG.pClump, pEn: pEn,
              score: zG.vZone + effG.vUtility - rG.pDanger - rG.pClump - pEn,
              synergyPhase: effG.synergyPhase,
              tieKey: "G:" + gr.unitId
            };
            if (isBetterPlan(planG, bestPlan)) bestPlan = planG;
          }
          continue;
        }

        if (csk.shape === "dash_melee") {
          // Quick distance bound check: skip dest if no enemy is within dashRange + 1
          var nearAnyDash = false;
          var maxDashReach = csk.dashRange + 1;
          for (var deCheck = 0; deCheck < enemies.length; deCheck++) {
            if (Math.abs(destX - enemies[deCheck].x) + Math.abs(destY - enemies[deCheck].y) <= maxDashReach) {
              nearAnyDash = true;
              break;
            }
          }
          if (!nearAnyDash) continue;

          // Check straight-line dashes from dest (including k=0 at dest)
          for (var dDir = -1; dDir < 4; dDir++) {
            var maxStep = dDir === -1 ? 0 : csk.dashRange;
            var minStep = dDir === -1 ? 0 : 1;
            for (var stp = minStep; stp <= maxStep; stp++) {
              var lx = dDir === -1 ? destX : destX + DIRS[dDir].dx * stp;
              var ly = dDir === -1 ? destY : destY + DIRS[dDir].dy * stp;
              if (lx < 0 || lx >= W_GRID || ly < 0 || ly >= H_GRID) break;
              var lIdx = ly * W_GRID + lx;
              if (stp > 0) {
                var locc = AI_OCC[lIdx];
                if (locc === 1 || locc === 3) break;
                if (locc !== 0) continue; // pass through ally, cannot land on ally
              }
              var lWellIdx = BE.getWellIndexForTile(lx, ly);
              var lDistTarget = BE.manhattan(lx, ly, targetWell.cx, targetWell.cy);
              for (var ei4 = 0; ei4 < enemies.length; ei4++) {
                var en4 = enemies[ei4];
                if (Math.abs(lx - en4.x) + Math.abs(ly - en4.y) !== 1) continue;
                var effD = evaluateSkillEffectAt(state, unit, aiTeam, destX, destY, csk, { targets: [en4], dashTo: { x: lx, y: ly } }, wellCounts, dangerMap, macro, W);
                var zD = scoreZoneDelta(origWellIdx, lWellIdx, targetWellIdx, wellCounts, unit, startDistToTarget, lDistTarget, effD.extraWellDeltas, state.round, macro.urgencyMode, W);
                var rD = scoreDangerAndClump(state, unit, aiTeam, lx, ly, lWellIdx, dangerMap, false, false, macro.urgencyMode, zD.flipsOrMaintainsControl, effD.hasKill, effD.killedUnitId, W);
                var planD = {
                  unitId: unit.unitId, order: "move_act", orderRank: 0,
                  moveTo: didMove ? { x: destX, y: destY } : null,
                  skillId: csk.id, targetSpec: { targetUnitId: en4.unitId, x: en4.x, y: en4.y, dashTo: { x: lx, y: ly } },
                  endX: lx, endY: ly, actionIndex: csk.actionIndex, enSpent: csk.cost,
                  distToTargetWell: lDistTarget,
                  vZone: zD.vZone, vCombat: effD.vCombat, vPush: 0, vUtility: effD.vUtility,
                  pDanger: rD.pDanger, pClump: rD.pClump, pEn: pEn,
                  score: zD.vZone + effD.vCombat + effD.vUtility - rD.pDanger - rD.pClump - pEn,
                  synergyPhase: effD.synergyPhase,
                  tieKey: "D:" + lx + "," + ly + ":" + en4.unitId
                };
                if (isBetterPlan(planD, bestPlan)) bestPlan = planD;
              }
            }
          }
        }
      }
    }

    // -----------------------------------------------------------------------
    // Special Case: Ghost Stride (Extended Movement up to MOV + 4 via fast multi-source BFS)
    // -----------------------------------------------------------------------
    var hasGhostStride = !unit.hasActed && unit.skillIds.indexOf("ghost_stride") !== -1 && unit.en >= SKILLS.ghost_stride.cost;
    if (hasGhostStride) {
      buildOccArray(state, unit.team, unit.unitId);
      STRIDE_DIST.fill(-1);
      STRIDE_PARENT.fill(-1);
      var sHead = 0;
      var sTail = 0;

      for (var sm = 0; sm < moveTiles.length; sm++) {
        var mSeed = moveTiles[sm];
        STRIDE_DIST[mSeed] = 0;
        STRIDE_PARENT[mSeed] = mSeed;
        STRIDE_QUEUE[sTail++] = mSeed;
      }

      var gsPEn = Math.floor(SKILLS.ghost_stride.cost / W.energyCostDivisor);
      while (sHead < sTail) {
        var curS = STRIDE_QUEUE[sHead++];
        var sd = STRIDE_DIST[curS];
        if (sd >= 4) continue;
        var scx = curS % W_GRID;
        var scy = (curS - scx) / W_GRID;
        var snd = sd + 1;
        var parentSeed = STRIDE_PARENT[curS];

        for (var gd = 0; gd < 4; gd++) {
          var gnx = scx + DIRS[gd].dx;
          var gny = scy + DIRS[gd].dy;
          if (gnx < 0 || gnx >= W_GRID || gny < 0 || gny >= H_GRID) continue;
          var gnIdx = gny * W_GRID + gnx;
          if (STRIDE_DIST[gnIdx] !== -1) continue;
          if (AI_OCC[gnIdx] === 1) continue; // Well centers still impassable

          STRIDE_DIST[gnIdx] = snd;
          STRIDE_PARENT[gnIdx] = parentSeed;
          STRIDE_QUEUE[sTail++] = gnIdx;

          if (AI_OCC[gnIdx] === 0 && gnIdx !== parentSeed) {
            var gsWell = BE.getWellIndexForTile(gnx, gny);
            var gsDist = BE.manhattan(gnx, gny, targetWell.cx, targetWell.cy);
            var gsZ = scoreZoneDelta(origWellIdx, gsWell, targetWellIdx, wellCounts, unit, startDistToTarget, gsDist, null, state.round, macro.urgencyMode, W);
            var gsR = scoreDangerAndClump(state, unit, aiTeam, gnx, gny, gsWell, dangerMap, false, false, macro.urgencyMode, gsZ.flipsOrMaintainsControl, false, null, W);
            var pX = parentSeed % W_GRID;
            var pY = (parentSeed - pX) / W_GRID;
            var didPreMove = (pX !== origX || pY !== origY);
            var gsPlan = {
              unitId: unit.unitId, order: "move_act", orderRank: 0,
              moveTo: didPreMove ? { x: pX, y: pY } : null,
              skillId: "ghost_stride", targetSpec: { x: gnx, y: gny },
              endX: gnx, endY: gny, actionIndex: SKILLS.ghost_stride.actionIndex, enSpent: SKILLS.ghost_stride.cost,
              distToTargetWell: gsDist,
              vZone: gsZ.vZone, vCombat: 0, vPush: 0, vUtility: 0,
              pDanger: gsR.pDanger, pClump: gsR.pClump, pEn: gsPEn,
              score: gsZ.vZone - gsR.pDanger - gsR.pClump - gsPEn,
              synergyPhase: 4,
              tieKey: "GS:" + gnx + "," + gny
            };
            if (isBetterPlan(gsPlan, bestPlan)) bestPlan = gsPlan;
          }
        }
      }
    }

    // -----------------------------------------------------------------------
    // Branch B: Act -> Move (from origin, simulate action outcome, then evaluate post-action move)
    // Enables Scout hit-and-run kiting, kill/push-then-step-into-Well, and buff-then-retreat!
    // -----------------------------------------------------------------------
    if (!unit.hasMoved && !unit.hasActed && effMov > 0) {
      var originActions = [];
      for (var bk = 0; bk < candidateSkills.length; bk++) {
        var bsk = candidateSkills[bk];
        if (bsk.id === "ghost_stride") continue;

        if (bsk.shape === "self") {
          originActions.push({ skill: bsk, targetObj: {}, targetSpec: { x: origX, y: origY }, tieKey: "BS:" + bsk.id });
        } else if (bsk.shape === "melee") {
          for (var be = 0; be < enemies.length; be++) {
            if (Math.abs(origX - enemies[be].x) + Math.abs(origY - enemies[be].y) === 1) {
              originActions.push({
                skill: bsk, targetObj: { targets: [enemies[be]] },
                targetSpec: { targetUnitId: enemies[be].unitId, x: enemies[be].x, y: enemies[be].y },
                tieKey: "BM:" + enemies[be].unitId
              });
            }
          }
        } else if (bsk.shape === "cleave_front_4") {
          for (var bd = 0; bd < 4; bd++) {
            var bdir = DIRS[bd];
            var bfx = origX + bdir.dx;
            var bfy = origY + bdir.dy;
            var bf2x = bfx + bdir.dx;
            var bf2y = bfy + bdir.dy;
            var bHits = [];
            for (var be2 = 0; be2 < enemies.length; be2++) {
              var ben = enemies[be2];
              if (
                (ben.x === bfx && ben.y === bfy) ||
                (ben.x === bfx - bdir.dy && ben.y === bfy + bdir.dx) ||
                (ben.x === bfx + bdir.dy && ben.y === bfy - bdir.dx) ||
                (ben.x === bf2x && ben.y === bf2y)
              ) {
                bHits.push(ben);
              }
            }
            if (bHits.length > 0) {
              originActions.push({ skill: bsk, targetObj: { targets: bHits }, targetSpec: { dir: bdir.id }, tieKey: "BC:" + bd });
            }
          }
        } else if (bsk.shape === "cross_4") {
          var bCross = [];
          for (var be3 = 0; be3 < enemies.length; be3++) {
            if (Math.abs(origX - enemies[be3].x) + Math.abs(origY - enemies[be3].y) === 1) bCross.push(enemies[be3]);
          }
          if (bCross.length > 0) {
            originActions.push({ skill: bsk, targetObj: { targets: bCross }, targetSpec: { x: origX, y: origY }, tieKey: "BX" });
          }
        } else if (bsk.shape === "ally_range") {
          for (var ba = 0; ba < allies.length; ba++) {
            var dba = Math.abs(origX - allies[ba].x) + Math.abs(origY - allies[ba].y);
            if (dba >= 1 && dba <= bsk.range) {
              originActions.push({
                skill: bsk, targetObj: { unit: allies[ba] },
                targetSpec: { targetUnitId: allies[ba].unitId, x: allies[ba].x, y: allies[ba].y },
                tieKey: "BA:" + allies[ba].unitId
              });
            }
          }
        } else if (bsk.shape === "gravestone_range") {
          for (var bg = 0; bg < alliedGraves.length; bg++) {
            var dbg = Math.abs(origX - alliedGraves[bg].x) + Math.abs(origY - alliedGraves[bg].y);
            if (dbg >= 1 && dbg <= bsk.range) {
              originActions.push({
                skill: bsk, targetObj: { unit: alliedGraves[bg] },
                targetSpec: { targetUnitId: alliedGraves[bg].unitId, x: alliedGraves[bg].x, y: alliedGraves[bg].y },
                tieKey: "BG:" + alliedGraves[bg].unitId
              });
            }
          }
        } else if (bsk.shape === "dash_melee") {
          var dashStarts = BE.getDashLineTiles(state, unit, bsk.dashRange, { fromX: origX, fromY: origY, includeOrigin: true });
          for (var dsi = 0; dsi < dashStarts.length; dsi++) {
            var ds = dashStarts[dsi];
            for (var be4 = 0; be4 < enemies.length; be4++) {
              if (Math.abs(ds.x - enemies[be4].x) + Math.abs(ds.y - enemies[be4].y) === 1) {
                originActions.push({
                  skill: bsk,
                  targetObj: { targets: [enemies[be4]], dashTo: { x: ds.x, y: ds.y } },
                  targetSpec: { targetUnitId: enemies[be4].unitId, x: enemies[be4].x, y: enemies[be4].y, dashTo: { x: ds.x, y: ds.y } },
                  dashLand: { x: ds.x, y: ds.y },
                  tieKey: "BD:" + ds.x + "," + ds.y + ":" + enemies[be4].unitId
                });
              }
            }
          }
        }
      }

      for (var oai = 0; oai < originActions.length; oai++) {
        var oa = originActions[oai];
        var effB = evaluateSkillEffectAt(state, unit, aiTeam, origX, origY, oa.skill, oa.targetObj, wellCounts, dangerMap, macro, W);
        var pEnB = Math.floor(oa.skill.cost / W.energyCostDivisor);

        // Compute post-action reachable tiles (starting from dashLand if dash_melee, else orig)
        var postStartX = oa.dashLand ? oa.dashLand.x : origX;
        var postStartY = oa.dashLand ? oa.dashLand.y : origY;
        var vacated = (effB.pushedUnit && effB.pushOrigIdx !== effB.pushEndIdx) ? effB.pushOrigIdx : -1;
        var newBlocked = (effB.pushedUnit && effB.pushOrigIdx !== effB.pushEndIdx) ? effB.pushEndIdx : -1;

        var postTiles = (postStartX === origX && postStartY === origY && vacated === -1)
          ? moveTiles
          : runFastBfs(state, unit, effMov, false, postStartX, postStartY, vacated, newBlocked);

        for (var pti = 0; pti < postTiles.length; pti++) {
          var pIdx = postTiles[pti];
          var px = pIdx % W_GRID;
          var py = (pIdx - px) / W_GRID;
          if (px === postStartX && py === postStartY) continue; // staying put already scored in Branch A

          var pWell = BE.getWellIndexForTile(px, py);
          var pDist = BE.manhattan(px, py, targetWell.cx, targetWell.cy);
          var zB = scoreZoneDelta(origWellIdx, pWell, targetWellIdx, wellCounts, unit, startDistToTarget, pDist, effB.extraWellDeltas, state.round, macro.urgencyMode, W);
          var totalZoneB = zB.vZone + effB.extraSiphonZone;
          var rB = scoreDangerAndClump(state, unit, aiTeam, px, py, pWell, dangerMap, effB.grantsBulwark, effB.grantsPushImmunity, macro.urgencyMode, zB.flipsOrMaintainsControl, effB.hasKill, effB.killedUnitId, W);

          var planB = {
            unitId: unit.unitId,
            order: "act_move",
            orderRank: 1,
            moveTo: { x: px, y: py },
            skillId: oa.skill.id,
            targetSpec: oa.targetSpec,
            endX: px,
            endY: py,
            actionIndex: oa.skill.actionIndex,
            enSpent: oa.skill.cost,
            distToTargetWell: pDist,
            vZone: totalZoneB,
            vCombat: effB.vCombat,
            vPush: effB.vPush,
            vUtility: effB.vUtility,
            pDanger: rB.pDanger,
            pClump: rB.pClump,
            pEn: pEnB,
            score: totalZoneB + effB.vCombat + effB.vPush + effB.vUtility - rB.pDanger - rB.pClump - pEnB,
            synergyPhase: effB.synergyPhase,
            tieKey: oa.tieKey
          };
          if (isBetterPlan(planB, bestPlan)) bestPlan = planB;
        }
      }
    }

    return bestPlan;
  }

  // =========================================================================
  // Layer 3: Dynamic 4-Phase Synergy Turn Orchestrator
  // =========================================================================

  function pickNextUnitPlan(state, aiTeam, opts) {
    var team = aiTeam || state.activeTeam;
    var W = resolveWeights(opts && opts.weights);
    var dangerMap = computeDangerMap(state, team);
    var macro = planMacroObjectives(state, team);

    var candidates = [];
    for (var i = 0; i < state.units.length; i++) {
      var u = state.units[i];
      if (u.state !== "alive" || u.team !== team) continue;
      if (u.hasMoved && u.hasActed) continue;
      var plan = evaluateUnitBestPlan(state, u, team, dangerMap, macro, W);
      if (plan) candidates.push(plan);
    }

    if (candidates.length === 0) {
      return { plan: null, macro: macro, dangerMap: dangerMap };
    }

    // Sort by Layer 3 phase (1 < 2 < 3 < 4), then highest plan score, then deterministic unitId
    candidates.sort(function (a, b) {
      if (a.synergyPhase !== b.synergyPhase) return a.synergyPhase - b.synergyPhase;
      if (b.score !== a.score) return b.score - a.score;
      return a.unitId < b.unitId ? -1 : (a.unitId > b.unitId ? 1 : 0);
    });

    return {
      plan: candidates[0],
      allPlans: candidates,
      macro: macro,
      dangerMap: dangerMap
    };
  }

  function executeUnitPlan(state, plan) {
    var step = {
      unitId: plan.unitId,
      order: plan.order,
      synergyPhase: plan.synergyPhase,
      score: plan.score,
      moveResult: null,
      skillResult: null
    };

    var unit = BE.getUnitById(state, plan.unitId);

    if (plan.order === "act_move") {
      if (plan.skillId && !unit.hasActed) {
        step.skillResult = BE.executeSkill(state, plan.unitId, plan.skillId, plan.targetSpec);
      }
      if (state.phase === "combat" && unit.state === "alive" && plan.moveTo && !unit.hasMoved) {
        if (plan.moveTo.x !== unit.x || plan.moveTo.y !== unit.y) {
          step.moveResult = BE.moveUnit(state, plan.unitId, plan.moveTo.x, plan.moveTo.y);
        }
      }
    } else {
      if (plan.moveTo && !unit.hasMoved) {
        if (plan.moveTo.x !== unit.x || plan.moveTo.y !== unit.y) {
          step.moveResult = BE.moveUnit(state, plan.unitId, plan.moveTo.x, plan.moveTo.y);
        }
      }
      if (state.phase === "combat" && unit.state === "alive" && plan.skillId && !unit.hasActed) {
        step.skillResult = BE.executeSkill(state, plan.unitId, plan.skillId, plan.targetSpec);
      }
    }

    // Mark unit done for this turn so it isn't picked again
    if (state.phase === "combat" && unit.state === "alive") {
      unit.hasMoved = true;
      unit.hasActed = true;
    }

    return step;
  }

  function executeTurn(state, opts) {
    var options = opts || {};
    var team = options.team || state.activeTeam;
    if (state.phase !== "combat") {
      throw new Error("Cannot execute AI turn outside combat phase");
    }
    if (state.activeTeam !== team) {
      throw new Error("It is not " + team + "'s turn (activeTeam=" + state.activeTeam + ")");
    }

    var steps = [];
    var initialMacro = null;
    var guard = 0;

    // Max 10 iterations (5 units + possible Necrotic Surge revives)
    while (state.phase === "combat" && state.activeTeam === team && guard < 12) {
      guard++;
      var decision = pickNextUnitPlan(state, team, options);
      if (!initialMacro) initialMacro = decision.macro;
      if (!decision.plan) break;

      var step = executeUnitPlan(state, decision.plan);
      step.urgencyMode = decision.macro.urgencyMode;
      steps.push(step);
    }

    var endResult = null;
    if (options.autoEndTurn !== false && state.phase === "combat") {
      endResult = BE.endTurn(state);
    }

    return {
      team: team,
      urgencyMode: initialMacro ? initialMacro.urgencyMode : "STANDARD",
      steps: steps,
      endTurnResult: endResult
    };
  }

  // =========================================================================
  // Public API Export
  // =========================================================================

  return {
    AI_WEIGHTS: AI_WEIGHTS,
    resolveWeights: resolveWeights,
    computeDeployment: computeDeployment,
    deploySquad: deploySquad,
    computeDangerMap: computeDangerMap,
    planMacroObjectives: planMacroObjectives,
    evaluateUnitBestPlan: evaluateUnitBestPlan,
    pickNextUnitPlan: pickNextUnitPlan,
    executeUnitPlan: executeUnitPlan,
    executeTurn: executeTurn
  };
});
