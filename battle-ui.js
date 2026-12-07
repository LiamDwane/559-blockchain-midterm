/*
 * CryptoZombies NFT Arena — Battle Arena 5-State UI Controller (battle-ui.js)
 * UMD/IIFE module (DOM + CryptoZombiesWalletBridge + BattleEngine + BattleAI + BattleRenderer).
 * Strictly visual (zero Web Audio).
 * Implements Section 7.4:
 *   - 5-state machine: RECOVERY -> LOBBY -> DEPLOY -> COMBAT -> SUMMARY
 *   - 5v5 Squad Picker + 4 AI Presets & Async Wallet PvP loaders
 *   - Visible Enemy-First Counter-Deployment on 19x13 Canvas
 *   - Unified 500-Point Mirrored Essence Race Bar (left-to-center Player / right-to-center Enemy
 *     toward 250 midpoint with live semi-transparent next-turn projections & lethal pulse)
 *   - 280px Right Unit Inspector & Scrollable Combat Log Sidebar + Bottom Skill Dock
 *   - Undo Move (Esc / Z), AI Speed 1x / 2x, rich hover previews
 *   - CryptoZombiesWalletBridge tx flows: startPresetBattle, startWalletBattle, completeBattle, abandonBattle
 */
(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    var BE = null, BAI = null, BR = null;
    try { BE = require("./battle-engine.js"); } catch (e) {}
    try { BAI = require("./battle-ai.js"); } catch (e) {}
    try { BR = require("./battle-renderer.js"); } catch (e) {}
    module.exports = factory(root, BE, BAI, BR);
  } else {
    root.BattleUI = factory(root, root.BattleEngine, root.BattleAI, root.BattleRenderer);
  }
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this), function (root, BE, BAI, BR) {
  "use strict";

  // =========================================================================
  // Pure Formatting & Tier Helpers (Also Unit-Testable in Node)
  // =========================================================================

  var TIER_XP_TABLE = Object.freeze([
    Object.freeze({ tier: 0, label: "Tier 0 · Beginner",   levelRange: "Lv 1–4",   winXp: 80,  lossXp: 30 }),
    Object.freeze({ tier: 1, label: "Tier 1 · Mid",        levelRange: "Lv 5–10",  winXp: 120, lossXp: 45 }),
    Object.freeze({ tier: 2, label: "Tier 2 · High",       levelRange: "Lv 11–16", winXp: 160, lossXp: 60 }),
    Object.freeze({ tier: 3, label: "Tier 3 · Boss",       levelRange: "Lv 17–20", winXp: 200, lossXp: 75 })
  ]);

  var STATUS_LABELS = Object.freeze({
    slow:         { name: "Slow (-2 MOV)",       isDebuff: true },
    snare:        { name: "Snared (MOV 0)",      isDebuff: true },
    weaken:       { name: "Weakened",            isDebuff: true },
    vulnerable:   { name: "Vulnerable (+30%)",   isDebuff: true },
    soulDrain:    { name: "Soul Drain (0 Ess)",  isDebuff: true },
    atkUp:        { name: "ATK Up",              isDebuff: false },
    movUp:        { name: "MOV Up",              isDebuff: false },
    defUp:        { name: "DEF Up (+50%)",       isDebuff: false },
    pushImmunity: { name: "Push Immune",         isDebuff: false }
  });

  function escapeHtml(str) {
    return String(str === undefined || str === null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function shortAddr(addr) {
    if (!addr || addr.length < 10) return String(addr || "");
    return addr.slice(0, 6) + "..." + addr.slice(-4);
  }

  function getTierXpInfo(tier) {
    var idx = Math.max(0, Math.min(3, Number(tier) || 0));
    return TIER_XP_TABLE[idx];
  }

  function computeWalletPvpTier(levels) {
    if (!Array.isArray(levels) || levels.length === 0) {
      return { avgLevel: 1, tier: 0, xp: TIER_XP_TABLE[0] };
    }
    var sum = 0;
    for (var i = 0; i < levels.length; i++) {
      var lv = Math.min(20, Math.max(1, Number(levels[i]) || 1));
      sum += lv;
    }
    var avg = Math.floor(sum / levels.length);
    var tier = avg <= 4 ? 0 : (avg <= 10 ? 1 : (avg <= 16 ? 2 : 3));
    return { avgLevel: avg, tier: tier, xp: TIER_XP_TABLE[tier] };
  }

  function computeEssenceBarMetrics(state) {
    var target = BE ? BE.WIN_ESSENCE_TARGET : 250;
    var pScore = state && state.scores ? state.scores.player : 0;
    var eScore = state && state.scores ? state.scores.enemy : 0;
    var proj = (state && BE) ? BE.getProjectedNextTick(state) : {
      player: { total: 0, reachesWin: false },
      enemy: { total: 0, reachesWin: false },
      wells: []
    };

    var pSolidPct = Math.min(100, (pScore / target) * 100);
    var pProjPct = Math.min(100 - pSolidPct, (proj.player.total / target) * 100);
    var eSolidPct = Math.min(100, (eScore / target) * 100);
    var eProjPct = Math.min(100 - eSolidPct, (proj.enemy.total / target) * 100);

    return {
      target: target,
      playerScore: pScore,
      enemyScore: eScore,
      playerTick: proj.player.total,
      enemyTick: proj.enemy.total,
      playerSolidPct: Number(pSolidPct.toFixed(2)),
      playerProjPct: Number(pProjPct.toFixed(2)),
      enemySolidPct: Number(eSolidPct.toFixed(2)),
      enemyProjPct: Number(eProjPct.toFixed(2)),
      playerLethal: Boolean(proj.player.reachesWin),
      enemyLethal: Boolean(proj.enemy.reachesWin),
      anyLethal: Boolean(proj.player.reachesWin || proj.enemy.reachesWin),
      wells: proj.wells
    };
  }

  function formatClassIcon(classId) {
    if (classId === 0) return "S";
    if (classId === 1) return "T";
    return "+";
  }

  function formatClassClass(classId) {
    if (classId === 0) return "class-scout";
    if (classId === 1) return "class-tank";
    return "class-support";
  }

  function buildSkillTooltip(skill) {
    if (!skill) return "";
    return skill.name + " (" + skill.cost + " EN) — " + skill.description;
  }

  function buildPreviewSummaryText(state, preview) {
    if (!preview || !preview.valid || !preview.skill) return "";
    var sk = preview.skill;
    if (sk.shape === "stride") {
      return sk.name + " (" + sk.cost + " EN) → Glide to (" + preview.moveTo.x + ", " + preview.moveTo.y + ")";
    }
    if (sk.shape === "self") {
      return sk.name + " (" + sk.cost + " EN) → Self Buff: +50% DEF and Push Immunity for 2 turns";
    }
    if (sk.shape === "ally_range") {
      var ally = BE.getUnitById(state, preview.allyTargetId);
      return sk.name + " (" + sk.cost + " EN) → " + (ally ? ally.name : "Ally") + ": " + sk.description;
    }
    if (sk.shape === "gravestone_range") {
      var grave = BE.getUnitById(state, preview.reviveTargetId);
      return sk.name + " (" + sk.cost + " EN) → Instant Revive " + (grave ? grave.name : "Ally") + " at 100% HP / 75% EN (acts immediately!)";
    }

    var parts = [];
    for (var i = 0; i < preview.hits.length; i++) {
      var h = preview.hits[i];
      var tu = BE.getUnitById(state, h.targetUnitId);
      var tName = tu ? tu.name : h.targetUnitId;
      var seg = tName + " -" + h.damage + " HP";
      if (h.isVulnerable) seg += " [VULN +30%]";
      if (h.bonusCondition === "isolated") seg += " [ISOLATED 230%]";
      if (h.bonusCondition === "backstab") seg += " [BACKSTAB 400%]";
      if (h.push) {
        if (h.push.immune) {
          seg += " (Push Immune)";
        } else {
          seg += " + Push " + sk.pushDistance;
          if (h.push.collision) {
            var obsLabel = h.push.obstacleType === "well"
              ? "Soul Well pillar"
              : (h.push.obstacleType === "unit" && h.push.blocker ? h.push.blocker.name : h.push.obstacleType);
            seg += " (-" + h.push.targetCollisionDmg + " collision into " + obsLabel;
            if (h.push.blocker && h.push.blockerCollisionDmg > 0) {
              seg += ", -" + h.push.blockerCollisionDmg + " to " + h.push.blocker.name;
            }
            seg += ")";
          }
          if (h.push.ejectedFromWell) seg += " · EJECTS FROM WELL!";
          if (h.push.pushedIntoOtherWell) seg += " · WARNING: pushes into another Well!";
        }
      }
      if (h.targetLethal) seg += " · LETHAL!";
      parts.push(seg);
    }

    var line = sk.name + " (" + sk.cost + " EN) → " + parts.join(" | ");
    if (preview.bonusEssence > 0) {
      line += " · +" + preview.bonusEssence + " Bonus Essence!";
    }
    return line;
  }

  // Shortest-path visual step array for hover preview on walkable BFS tiles
  function computeVisualMovePath(state, unit, destX, destY) {
    if (!BE || !unit) return [];
    if (unit.x === destX && unit.y === destY) return [];
    var W = BE.GRID_WIDTH;
    var H = BE.GRID_HEIGHT;
    var cells = W * H;
    var maxDist = BE.getEffectiveMov(unit);
    var dist = new Int16Array(cells);
    var parent = new Int16Array(cells);
    var queue = new Int16Array(cells);
    dist.fill(-1);
    parent.fill(-1);

    var occ = new Int8Array(cells);
    for (var wi = 0; wi < BE.SOUL_WELLS.length; wi++) {
      occ[BE.SOUL_WELLS[wi].cy * W + BE.SOUL_WELLS[wi].cx] = 1;
    }
    for (var ui = 0; ui < state.units.length; ui++) {
      var u = state.units[ui];
      if (u.unitId === unit.unitId || u.x < 0 || u.y < 0) continue;
      occ[u.y * W + u.x] = u.team === unit.team ? 2 : 3;
    }

    var startIdx = unit.y * W + unit.x;
    var targetIdx = destY * W + destX;
    dist[startIdx] = 0;
    var head = 0, tail = 0;
    queue[tail++] = startIdx;

    while (head < tail) {
      var cur = queue[head++];
      if (cur === targetIdx) break;
      var cd = dist[cur];
      if (cd >= maxDist) continue;
      var cx = cur % W;
      var cy = (cur - cx) / W;
      for (var d = 0; d < 4; d++) {
        var nx = cx + BE.DIRECTIONS[d].dx;
        var ny = cy + BE.DIRECTIONS[d].dy;
        if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
        var nIdx = ny * W + nx;
        if (dist[nIdx] !== -1) continue;
        if (occ[nIdx] === 1 || occ[nIdx] === 3) continue;
        dist[nIdx] = cd + 1;
        parent[nIdx] = cur;
        queue[tail++] = nIdx;
      }
    }

    if (dist[targetIdx] === -1) return [];
    var rev = [];
    var step = targetIdx;
    while (step !== -1) {
      var sx = step % W;
      var sy = (step - sx) / W;
      rev.push({ x: sx, y: sy });
      step = parent[step];
    }
    rev.reverse();
    return rev;
  }

  // =========================================================================
  // BattleArenaController (Singleton UI Module)
  // =========================================================================

  var ctrl = {
    initialized: false,
    rootEl: null,
    marketplace: null,
    arena: null,
    bridge: null,
    account: null,
    onGlobalRefresh: null,
    onSwitchTab: null,

    // View State Machine: "DISCONNECTED" | "RECOVERY" | "LOBBY" | "DEPLOY" | "COMBAT" | "SUMMARY"
    view: "DISCONNECTED",

    // Lobby State
    freeMintsUsed: 0,
    ownedZombies: [],        // [{ id, name, dna, level, readyTime, winCount, lossCount, xp, locked, listed, profile }]
    selectedSquadIds: [],    // up to 5 numeric IDs
    opponentTab: "presets",  // "presets" | "wallet"
    presets: [],             // [{ presetId, name, tier, zombieIds, active, units }]
    selectedPresetId: 0,
    walletPvpAddress: "",
    walletPvpZombies: [],
    selectedOppIds: [],
    discoveredWallets: [],   // [{ address, label }]
    lobbyLoading: false,
    cooldownTimerId: null,

    // Recovery State
    recoveryInfo: null,      // { battleId, record, playerUnits, oppUnits, hasSnapshot, snapshot }

    // Active Battle State
    battleState: null,
    opponentMeta: null,      // { mode, presetId, name, tier, opponentOwner }
    preBattleSquad: [],      // [{ id, name, dna, level, xp, winCount, lossCount }]
    combatLog: [],           // [{ round, text, tone }]
    undoCombatLogLengths: [], // parallel to battleState.undoStack for rolling back Combat Log lines
    aiSpeed: 1,              // 1 | 2
    animating: false,
    playbackToken: 0,
    abandonConfirmOpen: false,

    // Interaction & Canvas State
    renderer: null,
    deploySelectedUnitId: null,
    selectedUnitId: null,
    inspectedEnemyId: null,
    armedSkillId: null,
    hoveredTile: null,
    preferredDashTile: null,
    livePreviewText: "",

    // Summary State
    summaryReplayHash: "",
    summarySettled: false,
    summarySettlement: null, // { xpAwarded, beforeSquad, afterSquad, txHash }

    // Keyboard listener guard
    _keydownHandler: null
  };

  function setStatusText(msg) {
    if (typeof document === "undefined") return;
    var el = document.getElementById("txStatus");
    if (el) el.textContent = msg;
  }

  function delay(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function stepDelayMs() {
    return ctrl.aiSpeed === 2 ? 220 : 450;
  }

  // =========================================================================
  // LocalStorage Battle Snapshot Persistence (For RECOVERY / Resume Match)
  // =========================================================================

  function getSnapshotKey(battleId) {
    var arenaAddr = ctrl.arena && ctrl.arena.options && ctrl.arena.options.address
      ? ctrl.arena.options.address.toLowerCase()
      : "local";
    var acct = ctrl.account ? ctrl.account.toLowerCase() : "anon";
    return "cz_battle_snapshot_" + arenaAddr + "_" + acct + "_" + String(battleId);
  }

  function saveBattleSnapshot() {
    if (typeof localStorage === "undefined" || !ctrl.battleState || !ctrl.battleState.battleId) return;
    try {
      var payload = {
        version: 1,
        savedAt: Date.now(),
        battleId: ctrl.battleState.battleId,
        view: ctrl.view,
        opponentMeta: ctrl.opponentMeta,
        preBattleSquad: ctrl.preBattleSquad,
        combatLog: ctrl.combatLog.slice(-120),
        undoCombatLogLengths: ctrl.undoCombatLogLengths.slice(),
        aiSpeed: ctrl.aiSpeed,
        state: BE.cloneState(ctrl.battleState)
      };
      localStorage.setItem(getSnapshotKey(ctrl.battleState.battleId), JSON.stringify(payload));
    } catch (e) {
      // Ignore quota/private-mode storage errors
    }
  }

  function loadBattleSnapshot(battleId) {
    if (typeof localStorage === "undefined") return null;
    try {
      var raw = localStorage.getItem(getSnapshotKey(battleId));
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.state || Number(parsed.battleId) !== Number(battleId)) return null;
      return parsed;
    } catch (e) {
      return null;
    }
  }

  function clearBattleSnapshot(battleId) {
    if (typeof localStorage === "undefined" || !battleId) return;
    try {
      localStorage.removeItem(getSnapshotKey(battleId));
    } catch (e) {}
  }

  function saveRecentWallet(addr) {
    if (typeof localStorage === "undefined" || !addr) return;
    try {
      var key = "cz_battle_recent_wallets";
      var list = JSON.parse(localStorage.getItem(key) || "[]");
      if (!Array.isArray(list)) list = [];
      var lower = addr.toLowerCase();
      list = list.filter(function (a) { return String(a).toLowerCase() !== lower; });
      list.unshift(addr);
      localStorage.setItem(key, JSON.stringify(list.slice(0, 6)));
    } catch (e) {}
  }

  function loadRecentWallets() {
    if (typeof localStorage === "undefined") return [];
    try {
      var list = JSON.parse(localStorage.getItem("cz_battle_recent_wallets") || "[]");
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  }

  // =========================================================================
  // On-Chain Data Loaders
  // =========================================================================

  async function fetchZombieRecord(id) {
    var numId = Number(id);
    var z = await ctrl.marketplace.methods.zombies(numId).call();
    var xp = 0;
    var locked = false;
    var listed = false;
    try {
      if (ctrl.marketplace.methods.zombieXp) {
        xp = Number(await ctrl.marketplace.methods.zombieXp(numId).call());
      }
    } catch (e) {}
    try {
      if (ctrl.marketplace.methods.zombieLocked) {
        locked = Boolean(await ctrl.marketplace.methods.zombieLocked(numId).call());
      }
    } catch (e) {}
    try {
      if (ctrl.marketplace.methods.listings) {
        var lst = await ctrl.marketplace.methods.listings(numId).call();
        listed = Boolean(lst && (lst.active === true || lst.active === "true"));
      }
    } catch (e) {}

    var dnaStr = String(z.dna);
    var level = Number(z.level);
    var profile = BE.getZombieProfile(dnaStr, level);
    return {
      id: numId,
      name: z.name,
      dna: dnaStr,
      level: level,
      readyTime: Number(z.readyTime),
      winCount: Number(z.winCount),
      lossCount: Number(z.lossCount),
      xp: xp,
      locked: locked,
      listed: listed,
      profile: profile
    };
  }

  async function loadPresetsFromChain() {
    if (!ctrl.arena || !ctrl.arena.methods.getPreset) return [];
    var count = 4;
    try {
      if (ctrl.arena.methods.presetCount) {
        var c = Number(await ctrl.arena.methods.presetCount().call());
        if (c > 0) count = c;
      }
    } catch (e) {}

    var list = [];
    for (var i = 0; i < count; i++) {
      try {
        var p = await ctrl.arena.methods.getPreset(i).call();
        var active = p.active === true || p.active === "true" || p[3] === true;
        if (!active) continue;
        var ids = (p.zombieIds || p[2] || []).map(Number);
        var units = await Promise.all(ids.map(fetchZombieRecord));
        var owner = null;
        try {
          owner = await ctrl.marketplace.methods.zombieToOwner(ids[0]).call();
        } catch (e) {}
        list.push({
          presetId: i,
          name: p.name || p[0] || ("Preset #" + i),
          tier: Number(p.tier !== undefined ? p.tier : p[1]),
          zombieIds: ids,
          active: true,
          owner: owner,
          units: units
        });
      } catch (e) {
        // Ignore missing preset slot
      }
    }
    return list;
  }

  async function discoverOpponentWallets(presets) {
    var map = new Map();
    var myLower = ctrl.account ? ctrl.account.toLowerCase() : "";

    function addCandidate(addr, label) {
      if (!addr || !/^0x[0-9a-fA-F]{40}$/.test(addr)) return;
      var low = addr.toLowerCase();
      if (low === myLower || low === "0x0000000000000000000000000000000000000000") return;
      if (!map.has(low)) {
        map.set(low, { address: addr, label: label });
      }
    }

    // 1. Seeded preset owners (accounts[6..9] hold 5 zombies each!)
    for (var i = 0; i < presets.length; i++) {
      if (presets[i].owner) {
        addCandidate(presets[i].owner, presets[i].name + " (" + shortAddr(presets[i].owner) + ")");
      }
    }

    // 2. Recent user-entered opponent wallets
    var recents = loadRecentWallets();
    for (var r = 0; r < recents.length; r++) {
      addCandidate(recents[r], "Recent (" + shortAddr(recents[r]) + ")");
    }

    // 3. Active Marketplace sellers
    try {
      if (ctrl.marketplace && ctrl.marketplace.methods.getActiveListings) {
        var listedIds = await ctrl.marketplace.methods.getActiveListings().call();
        for (var j = 0; j < listedIds.length; j++) {
          var lst = await ctrl.marketplace.methods.listings(listedIds[j]).call();
          if (lst && lst.seller) {
            addCandidate(lst.seller, "Marketplace Seller (" + shortAddr(lst.seller) + ")");
          }
        }
      }
    } catch (e) {}

    return Array.from(map.values());
  }

  async function checkActiveBattleAndRoute() {
    if (!ctrl.arena || !ctrl.marketplace || !ctrl.account) {
      ctrl.view = "DISCONNECTED";
      renderCurrentView();
      return;
    }

    try {
      var activeId = Number(await ctrl.arena.methods.activeBattleByPlayer(ctrl.account).call());
      if (activeId > 0) {
        var rec = await ctrl.arena.methods.battles(activeId).call();
        var squads = await ctrl.arena.methods.getBattleSquads(activeId).call();
        var pIds = (squads.playerZombieIds || squads[0] || []).map(Number);
        var oIds = (squads.opponentZombieIds || squads[1] || []).map(Number);
        var pUnits = await Promise.all(pIds.map(fetchZombieRecord));
        var oUnits = await Promise.all(oIds.map(fetchZombieRecord));
        var snap = loadBattleSnapshot(activeId);

        ctrl.recoveryInfo = {
          battleId: activeId,
          record: rec,
          playerIds: pIds,
          opponentIds: oIds,
          playerUnits: pUnits,
          opponentUnits: oUnits,
          hasSnapshot: Boolean(snap),
          snapshot: snap
        };
        ctrl.view = "RECOVERY";
        stopCooldownTicker();
        renderCurrentView();
        return;
      }
    } catch (err) {
      console.error("Failed to query active battle:", err);
    }

    ctrl.recoveryInfo = null;
    await loadLobbyData();
  }

  async function loadLobbyData() {
    ctrl.lobbyLoading = true;
    ctrl.view = "LOBBY";
    renderCurrentView();

    try {
      var ownedIds = await ctrl.marketplace.methods.getZombiesByOwner(ctrl.account).call();
      var owned = await Promise.all(ownedIds.map(fetchZombieRecord));
      ctrl.ownedZombies = owned;

      if (ctrl.marketplace.methods.freeMintsUsed) {
        ctrl.freeMintsUsed = Number(await ctrl.marketplace.methods.freeMintsUsed(ctrl.account).call());
      } else {
        ctrl.freeMintsUsed = 0;
      }

      // Prune any previously selected squad IDs that are no longer ready/owned
      var nowSec = Math.floor(Date.now() / 1000);
      var ownedById = {};
      for (var i = 0; i < owned.length; i++) ownedById[owned[i].id] = owned[i];
      ctrl.selectedSquadIds = ctrl.selectedSquadIds.filter(function (id) {
        var z = ownedById[id];
        return z && !z.locked && !z.listed && z.readyTime <= nowSec;
      });

      if (ctrl.presets.length === 0) {
        ctrl.presets = await loadPresetsFromChain();
      }
      ctrl.discoveredWallets = await discoverOpponentWallets(ctrl.presets);
    } catch (err) {
      console.error("Failed to load Battle Lobby:", err);
      setStatusText("Failed to load Battle Arena lobby data. Verify Ganache & contract migration.");
    } finally {
      ctrl.lobbyLoading = false;
      renderCurrentView();
      startCooldownTicker();
    }
  }

  function startCooldownTicker() {
    stopCooldownTicker();
    if (typeof setInterval === "undefined") return;
    ctrl.cooldownTimerId = setInterval(function () {
      if (ctrl.view !== "LOBBY" || !ctrl.rootEl) {
        stopCooldownTicker();
        return;
      }
      var nowSec = Math.floor(Date.now() / 1000);
      var badges = ctrl.rootEl.querySelectorAll("[data-cooldown-ready]");
      var expiredAny = false;
      for (var i = 0; i < badges.length; i++) {
        var readySec = Number(badges[i].getAttribute("data-cooldown-ready"));
        var diff = readySec - nowSec;
        if (diff <= 0) {
          expiredAny = true;
        } else {
          badges[i].textContent = diff >= 60 ? (Math.floor(diff / 60) + "m " + (diff % 60) + "s") : (diff + "s cooldown");
        }
      }
      if (expiredAny) {
        renderCurrentView();
      }
    }, 1000);
  }

  function stopCooldownTicker() {
    if (ctrl.cooldownTimerId !== null && typeof clearInterval !== "undefined") {
      clearInterval(ctrl.cooldownTimerId);
      ctrl.cooldownTimerId = null;
    }
  }

  // =========================================================================
  // Lobby Actions (Squad Selection, Auto-Pick, Wallet PvP Loader, Start Tx)
  // =========================================================================

  function isZombieReadyForBattle(z, nowSec) {
    var now = nowSec !== undefined ? nowSec : Math.floor(Date.now() / 1000);
    return !z.locked && !z.listed && z.readyTime <= now;
  }

  function toggleSquadZombie(zombieId) {
    var id = Number(zombieId);
    var idx = ctrl.selectedSquadIds.indexOf(id);
    if (idx !== -1) {
      ctrl.selectedSquadIds.splice(idx, 1);
      renderCurrentView();
      return;
    }
    if (ctrl.selectedSquadIds.length >= 5) return;
    var z = ctrl.ownedZombies.find(function (item) { return item.id === id; });
    if (!z || !isZombieReadyForBattle(z)) return;
    ctrl.selectedSquadIds.push(id);
    renderCurrentView();
  }

  function autoPickReadyFive() {
    var nowSec = Math.floor(Date.now() / 1000);
    var ready = ctrl.ownedZombies.filter(function (z) { return isZombieReadyForBattle(z, nowSec); });
    // Sort by highest level, then lowest ID for deterministic pick
    ready.sort(function (a, b) {
      if (b.level !== a.level) return b.level - a.level;
      return a.id - b.id;
    });

    // Prefer balanced class comp: up to 2 Tanks, 2 Scouts, 1 Support, then fill remaining
    var picked = [];
    var used = {};
    var quotas = [
      { classId: 1, limit: 2 },
      { classId: 0, limit: 2 },
      { classId: 2, limit: 1 }
    ];
    for (var q = 0; q < quotas.length; q++) {
      var taken = 0;
      for (var i = 0; i < ready.length && taken < quotas[q].limit && picked.length < 5; i++) {
        if (!used[ready[i].id] && ready[i].profile.classId === quotas[q].classId) {
          picked.push(ready[i].id);
          used[ready[i].id] = true;
          taken++;
        }
      }
    }
    for (var j = 0; j < ready.length && picked.length < 5; j++) {
      if (!used[ready[j].id]) {
        picked.push(ready[j].id);
        used[ready[j].id] = true;
      }
    }

    ctrl.selectedSquadIds = picked;
    renderCurrentView();
  }

  function clearSelectedSquad() {
    ctrl.selectedSquadIds = [];
    renderCurrentView();
  }

  async function loadWalletPvpSquad(addressInput) {
    var addr = String(addressInput || "").trim();
    ctrl.walletPvpAddress = addr;
    ctrl.walletPvpZombies = [];
    ctrl.selectedOppIds = [];

    if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) {
      setStatusText("Enter a valid 42-character Ethereum wallet address (0x...).");
      renderCurrentView();
      return;
    }
    if (ctrl.account && addr.toLowerCase() === ctrl.account.toLowerCase()) {
      setStatusText("You cannot battle your own wallet. Choose another opponent address.");
      renderCurrentView();
      return;
    }

    setStatusText("Loading opponent squad for " + shortAddr(addr) + "...");
    try {
      var ids = await ctrl.marketplace.methods.getZombiesByOwner(addr).call();
      var zombies = await Promise.all(ids.map(fetchZombieRecord));
      zombies.sort(function (a, b) {
        if (b.level !== a.level) return b.level - a.level;
        return a.id - b.id;
      });
      ctrl.walletPvpZombies = zombies;
      ctrl.selectedOppIds = zombies.slice(0, 5).map(function (z) { return z.id; });
      if (zombies.length >= 5) {
        saveRecentWallet(addr);
        ctrl.discoveredWallets = await discoverOpponentWallets(ctrl.presets);
        setStatusText("Loaded " + zombies.length + " zombies for " + shortAddr(addr) + ".");
      } else {
        setStatusText("Wallet " + shortAddr(addr) + " owns only " + zombies.length + " zombie(s). 5 are required for 5v5 battle.");
      }
    } catch (err) {
      console.error("Failed to load wallet PvP squad:", err);
      setStatusText("Could not load opponent wallet: " + (err.message || err));
    }
    renderCurrentView();
  }

  function toggleWalletOppZombie(zombieId) {
    var id = Number(zombieId);
    var idx = ctrl.selectedOppIds.indexOf(id);
    if (idx !== -1) {
      ctrl.selectedOppIds.splice(idx, 1);
      renderCurrentView();
      return;
    }
    if (ctrl.selectedOppIds.length >= 5) return;
    ctrl.selectedOppIds.push(id);
    renderCurrentView();
  }

  function autoPickTopFiveOpponent() {
    ctrl.selectedOppIds = ctrl.walletPvpZombies.slice(0, 5).map(function (z) { return z.id; });
    renderCurrentView();
  }

  async function mintStarterSquadFromLobby(btn) {
    if (!ctrl.bridge || !ctrl.marketplace) return;
    var receipt = await ctrl.bridge.send({
      contract: ctrl.marketplace,
      methodName: "mintStarterSquad",
      args: [],
      label: "Mint Starter Squad (Gas Only)",
      button: btn
    });
    if (receipt) {
      if (typeof ctrl.onGlobalRefresh === "function") await ctrl.onGlobalRefresh();
      await loadLobbyData();
      autoPickReadyFive();
    }
  }

  async function startBattleTransaction(btn) {
    if (!ctrl.bridge || !ctrl.arena) return;
    if (ctrl.selectedSquadIds.length !== 5) {
      setStatusText("Select exactly 5 ready zombies for your squad.");
      return;
    }

    var playerIds = ctrl.selectedSquadIds.slice(0, 5);
    var playerRecords = playerIds.map(function (id) {
      return ctrl.ownedZombies.find(function (z) { return z.id === id; });
    });

    var methodName, args, oppRecords, oppMeta;

    if (ctrl.opponentTab === "presets") {
      var preset = ctrl.presets.find(function (p) { return p.presetId === ctrl.selectedPresetId; });
      if (!preset || preset.units.length !== 5) {
        setStatusText("Select a valid 5v5 AI Preset tier.");
        return;
      }
      methodName = "startPresetBattle";
      args = [playerIds, preset.presetId];
      oppRecords = preset.units;
      oppMeta = {
        mode: "preset",
        presetId: preset.presetId,
        name: preset.name,
        tier: preset.tier,
        opponentOwner: preset.owner || ""
      };
    } else {
      if (ctrl.selectedOppIds.length !== 5) {
        setStatusText("Select 5 opponent zombies from the target wallet.");
        return;
      }
      var oppIds = ctrl.selectedOppIds.slice(0, 5);
      oppRecords = oppIds.map(function (id) {
        return ctrl.walletPvpZombies.find(function (z) { return z.id === id; });
      });
      var tierInfo = computeWalletPvpTier(oppRecords.map(function (z) { return z.level; }));
      methodName = "startWalletBattle";
      args = [playerIds, oppIds];
      oppMeta = {
        mode: "wallet",
        presetId: 0,
        name: "Wallet " + shortAddr(ctrl.walletPvpAddress),
        tier: tierInfo.tier,
        opponentOwner: ctrl.walletPvpAddress
      };
    }

    var receipt = await ctrl.bridge.send({
      contract: ctrl.arena,
      methodName: methodName,
      args: args,
      label: "Start 5v5 Battle vs " + oppMeta.name,
      button: btn
    });
    if (!receipt) return;

    var battleId = 0;
    try {
      if (receipt.events && receipt.events.BattleStarted && receipt.events.BattleStarted.returnValues) {
        battleId = Number(receipt.events.BattleStarted.returnValues.battleId);
      }
    } catch (e) {}
    if (!battleId) {
      battleId = Number(await ctrl.arena.methods.activeBattleByPlayer(ctrl.account).call());
    }

    // Create fresh battle state & run Phase 0 Enemy AI Deployment (visible first!)
    var pSpecs = playerRecords.map(function (z) {
      return { id: z.id, name: z.name, dna: z.dna, level: z.level };
    });
    var eSpecs = oppRecords.map(function (z) {
      return { id: z.id, name: z.name, dna: z.dna, level: z.level };
    });

    ctrl.preBattleSquad = playerRecords.map(function (z) {
      return { id: z.id, name: z.name, dna: z.dna, level: z.level, xp: z.xp, winCount: z.winCount, lossCount: z.lossCount };
    });
    ctrl.opponentMeta = oppMeta;
    ctrl.battleState = BE.createBattleState(pSpecs, eSpecs, { battleId: battleId, phase: "deploy" });
    BAI.deploySquad(ctrl.battleState, "enemy");

    ctrl.combatLog = [{
      round: 0,
      text: "Battle #" + battleId + " started vs " + oppMeta.name + ". Inspect enemy positioning & counter-deploy!",
      tone: "system"
    }];
    ctrl.undoCombatLogLengths = [];
    ctrl.deploySelectedUnitId = "P1";
    ctrl.selectedUnitId = null;
    ctrl.inspectedEnemyId = null;
    ctrl.armedSkillId = null;
    ctrl.hoveredTile = null;
    ctrl.abandonConfirmOpen = false;
    ctrl.summarySettled = false;
    ctrl.summarySettlement = null;

    stopCooldownTicker();
    ctrl.view = "DEPLOY";
    saveBattleSnapshot();
    renderCurrentView();
    if (typeof ctrl.onGlobalRefresh === "function") {
      ctrl.onGlobalRefresh();
    }
  }

  // =========================================================================
  // Recovery Actions (Resume Match / Abandon Battle)
  // =========================================================================

  function resumeRecoveredMatch() {
    if (!ctrl.recoveryInfo || !ctrl.recoveryInfo.snapshot) return;
    var snap = ctrl.recoveryInfo.snapshot;
    ctrl.battleState = snap.state;
    ctrl.opponentMeta = snap.opponentMeta || { mode: "preset", name: "Recovered Opponent", tier: 0 };
    ctrl.preBattleSquad = snap.preBattleSquad || [];
    ctrl.combatLog = Array.isArray(snap.combatLog) ? snap.combatLog : [];
    ctrl.undoCombatLogLengths = Array.isArray(snap.undoCombatLogLengths) ? snap.undoCombatLogLengths.slice() : [];
    ctrl.aiSpeed = snap.aiSpeed === 2 ? 2 : 1;
    ctrl.selectedUnitId = null;
    ctrl.inspectedEnemyId = null;
    ctrl.armedSkillId = null;
    ctrl.hoveredTile = null;
    ctrl.preferredDashTile = null;
    ctrl.abandonConfirmOpen = false;
    ctrl.summarySettled = false;
    ctrl.summarySettlement = null;

    if (ctrl.battleState.phase === "ended" || ctrl.battleState.winner) {
      ctrl.summaryReplayHash = BE.computeReplayHash(ctrl.battleState);
      ctrl.view = "SUMMARY";
    } else if (ctrl.battleState.phase === "deploy") {
      var unplaced = ctrl.battleState.units.find(function (u) { return u.team === "player" && u.x < 0; });
      ctrl.deploySelectedUnitId = unplaced ? unplaced.unitId : "P1";
      ctrl.view = "DEPLOY";
    } else {
      ctrl.view = "COMBAT";
    }
    ctrl.recoveryInfo = null;
    renderCurrentView();

    // If snapshot was saved right on enemy turn, run AI turn automatically
    if (ctrl.view === "COMBAT" && ctrl.battleState.activeTeam === "enemy" && ctrl.battleState.phase === "combat") {
      runEnemyAiTurn();
    }
  }

  async function abandonActiveBattle(battleId, btn) {
    if (!ctrl.bridge || !ctrl.arena || !battleId) return;
    ctrl.playbackToken++;
    ctrl.animating = false;

    var receipt = await ctrl.bridge.send({
      contract: ctrl.arena,
      methodName: "abandonBattle",
      args: [battleId],
      label: "Abandon Battle #" + battleId + " & Unlock Squad",
      button: btn
    });
    if (!receipt) return;

    clearBattleSnapshot(battleId);
    destroyRenderer();
    ctrl.battleState = null;
    ctrl.recoveryInfo = null;
    ctrl.abandonConfirmOpen = false;

    if (typeof ctrl.onGlobalRefresh === "function") {
      await ctrl.onGlobalRefresh();
    }
    await loadLobbyData();
  }

  // =========================================================================
  // Settlement Transaction (completeBattle in SUMMARY)
  // =========================================================================

  async function submitCompleteBattle(btn) {
    if (!ctrl.bridge || !ctrl.arena || !ctrl.battleState || ctrl.summarySettled) return;
    var st = ctrl.battleState;
    var playerWon = st.winner === "player";
    var pScore = Math.min(65535, Math.max(0, Math.floor(st.scores.player)));
    var eScore = Math.min(65535, Math.max(0, Math.floor(st.scores.enemy)));
    var turns = Math.max(1, Math.min(255, Math.floor(st.turnsPlayed || 1)));
    var replayHash = ctrl.summaryReplayHash || BE.computeReplayHash(st);

    var receipt = await ctrl.bridge.send({
      contract: ctrl.arena,
      methodName: "completeBattle",
      args: [st.battleId, playerWon, pScore, eScore, turns, replayHash],
      label: "Record Battle #" + st.battleId + " & Claim XP",
      button: btn
    });
    if (!receipt) return;

    clearBattleSnapshot(st.battleId);

    var xpAwarded = getTierXpInfo(ctrl.opponentMeta ? ctrl.opponentMeta.tier : 0)[playerWon ? "winXp" : "lossXp"];
    try {
      if (receipt.events && receipt.events.BattleCompleted && receipt.events.BattleCompleted.returnValues) {
        xpAwarded = Number(receipt.events.BattleCompleted.returnValues.xpAwarded);
      }
    } catch (e) {}

    // Fetch updated on-chain progression for all 5 player zombies
    var pUnits = st.units.filter(function (u) { return u.team === "player"; });
    var afterSquad = await Promise.all(pUnits.map(function (u) { return fetchZombieRecord(u.zombieId); }));

    ctrl.summarySettled = true;
    ctrl.summarySettlement = {
      xpAwarded: xpAwarded,
      beforeSquad: ctrl.preBattleSquad,
      afterSquad: afterSquad,
      txHash: receipt.transactionHash || ""
    };

    renderCurrentView();

    // Animate XP bars shortly after DOM paint
    setTimeout(function () {
      if (!ctrl.rootEl) return;
      var fills = ctrl.rootEl.querySelectorAll(".summary-xp-fill[data-target-pct]");
      for (var i = 0; i < fills.length; i++) {
        fills[i].style.width = fills[i].getAttribute("data-target-pct") + "%";
      }
    }, 80);

    if (typeof ctrl.onGlobalRefresh === "function") {
      ctrl.onGlobalRefresh();
    }
  }

  // =========================================================================
  // Deployment Phase Controls (DEPLOY)
  // =========================================================================

  function selectDeployUnit(unitId) {
    ctrl.deploySelectedUnitId = unitId;
    ctrl.inspectedEnemyId = null;
    updateBattlePanels();
  }

  function handleDeployTileClick(x, y) {
    var st = ctrl.battleState;
    if (!st || st.phase !== "deploy") return;

    var clickedUnit = BE.getUnitAt(st, x, y);
    if (clickedUnit && clickedUnit.team === "enemy") {
      ctrl.inspectedEnemyId = ctrl.inspectedEnemyId === clickedUnit.unitId ? null : clickedUnit.unitId;
      updateBattlePanels();
      return;
    }

    if (!BE.isInDeployZone("player", x, y)) {
      if (ctrl.inspectedEnemyId) {
        ctrl.inspectedEnemyId = null;
        updateBattlePanels();
      }
      return;
    }

    // If clicking an already-placed player zombie while no unit is selected or clicking same unit
    if (!ctrl.deploySelectedUnitId) {
      if (clickedUnit && clickedUnit.team === "player") {
        ctrl.deploySelectedUnitId = clickedUnit.unitId;
        ctrl.inspectedEnemyId = null;
        updateBattlePanels();
      }
      return;
    }

    var activeUnit = BE.getUnitById(st, ctrl.deploySelectedUnitId);
    if (!activeUnit || activeUnit.team !== "player") return;

    if (clickedUnit && clickedUnit.unitId === activeUnit.unitId) {
      ctrl.inspectedEnemyId = null;
      updateBattlePanels();
      return;
    }

    try {
      if (clickedUnit && clickedUnit.team === "player") {
        if (BE.inBounds(activeUnit.x, activeUnit.y)) {
          BE.placeUnit(st, activeUnit.unitId, x, y, { swap: true });
        } else {
          // Select clicked placed unit to reposition or unplace it first
          var oldX = clickedUnit.x, oldY = clickedUnit.y;
          clickedUnit.x = -1;
          clickedUnit.y = -1;
          BE.placeUnit(st, activeUnit.unitId, oldX, oldY);
          ctrl.deploySelectedUnitId = clickedUnit.unitId;
        }
      } else {
        BE.placeUnit(st, activeUnit.unitId, x, y);
        // Auto-select next unplaced player unit for smooth 5-click setup
        var nextUnplaced = st.units.find(function (u) { return u.team === "player" && !BE.inBounds(u.x, u.y); });
        if (nextUnplaced) {
          ctrl.deploySelectedUnitId = nextUnplaced.unitId;
        }
      }
      ctrl.inspectedEnemyId = null;
      saveBattleSnapshot();
      updateBattlePanels();
    } catch (e) {
      setStatusText(e.message || String(e));
    }
  }

  function autoDeployPlayerSquad() {
    var st = ctrl.battleState;
    if (!st || st.phase !== "deploy") return;
    for (var i = 0; i < st.units.length; i++) {
      if (st.units[i].team === "player") {
        st.units[i].x = -1;
        st.units[i].y = -1;
      }
    }
    BAI.deploySquad(st, "player");
    ctrl.deploySelectedUnitId = "P1";
    ctrl.inspectedEnemyId = null;
    saveBattleSnapshot();
    updateBattlePanels();
  }

  function clearPlayerDeploy() {
    var st = ctrl.battleState;
    if (!st || st.phase !== "deploy") return;
    for (var i = 0; i < st.units.length; i++) {
      if (st.units[i].team === "player") {
        st.units[i].x = -1;
        st.units[i].y = -1;
      }
    }
    ctrl.deploySelectedUnitId = "P1";
    ctrl.inspectedEnemyId = null;
    saveBattleSnapshot();
    updateBattlePanels();
  }

  function startCombatFromDeploy() {
    var st = ctrl.battleState;
    if (!st || st.phase !== "deploy") return;
    var allPlaced = st.units.every(function (u) { return BE.inBounds(u.x, u.y); });
    if (!allPlaced) {
      setStatusText("Place all 5 of your zombies inside the blue deployment zone (x: 0–2) first.");
      return;
    }
    BE.beginBattle(st);
    ctrl.view = "COMBAT";
    ctrl.selectedUnitId = "P1";
    ctrl.inspectedEnemyId = null;
    ctrl.armedSkillId = null;
    ctrl.preferredDashTile = null;
    ctrl.undoCombatLogLengths = [];
    appendCombatLog(1, "Round 1 begins! Your turn — harvest 250 Soul Essence first to win.", "system");
    saveBattleSnapshot();
    renderCurrentView();
  }

  // =========================================================================
  // Combat Interaction, Hover Previews, Move, Undo, Skills & AI Playback
  // =========================================================================

  function appendCombatLog(round, text, tone) {
    ctrl.combatLog.push({ round: round, text: text, tone: tone || "neutral" });
    if (ctrl.combatLog.length > 150) {
      ctrl.combatLog.splice(0, ctrl.combatLog.length - 150);
    }
  }

  function getSelectedUnit() {
    if (!ctrl.battleState || !ctrl.selectedUnitId) return null;
    return BE.getUnitById(ctrl.battleState, ctrl.selectedUnitId);
  }

  function getInspectedEnemy() {
    if (!ctrl.battleState || !ctrl.inspectedEnemyId) return null;
    var u = BE.getUnitById(ctrl.battleState, ctrl.inspectedEnemyId);
    if (!u || u.team !== "enemy" || u.state !== "alive" || !BE.inBounds(u.x, u.y)) return null;
    return u;
  }

  // Unit Inspector resolution:
  // 1. Live hover over any unit on the board takes priority.
  // 2. When mouse moves off a unit, falls back to the default state:
  //    - COMBAT: selected living player unit (when bottom action bar is shown), else blank (null)
  //    - DEPLOY: selected deploy-tray unit if any, else blank (null)
  function getInspectorUnit(state) {
    if (!state) return null;
    if (ctrl.hoveredTile) {
      var hov = BE.getUnitAt(state, ctrl.hoveredTile.x, ctrl.hoveredTile.y);
      if (hov) return hov;
    }
    if (state.phase === "combat") {
      if (ctrl.selectedUnitId) {
        var sel = BE.getUnitById(state, ctrl.selectedUnitId);
        if (sel && sel.team === "player" && sel.state === "alive") {
          return sel;
        }
      }
      return null;
    }
    if (state.phase === "deploy") {
      if (ctrl.deploySelectedUnitId) {
        var dep = BE.getUnitById(state, ctrl.deploySelectedUnitId);
        if (dep) return dep;
      }
      return null;
    }
    return null;
  }

  function resolveCleaveDirectionForHover(unit, validTargets, tile) {
    if (!unit || !tile || !validTargets || validTargets.length === 0) return null;
    var dx = tile.x - unit.x;
    var dy = tile.y - unit.y;
    var wantDir = Math.abs(dx) >= Math.abs(dy)
      ? (dx >= 0 ? "E" : "W")
      : (dy >= 0 ? "S" : "N");

    // 1. Prefer a valid cleave arc containing the hovered tile that also matches wantDir
    var firstContaining = null;
    for (var i = 0; i < validTargets.length; i++) {
      var vt = validTargets[i];
      for (var j = 0; j < vt.tiles.length; j++) {
        if (vt.tiles[j].x === tile.x && vt.tiles[j].y === tile.y) {
          if (vt.dir === wantDir) return vt;
          if (!firstContaining) firstContaining = vt;
          break;
        }
      }
    }
    if (firstContaining) return firstContaining;

    // 2. Otherwise pick cardinal direction matching vector from unit
    for (var k = 0; k < validTargets.length; k++) {
      if (validTargets[k].dir === wantDir) return validTargets[k];
    }
    return null;
  }

  function resolveDashTargetForHover(unit, skillId, validTargets, tile) {
    if (!tile || !validTargets || validTargets.length === 0) return null;
    var matchingEnemy = validTargets.filter(function (vt) {
      return vt.x === tile.x && vt.y === tile.y;
    });
    if (matchingEnemy.length > 0) {
      if (ctrl.preferredDashTile) {
        var pref = matchingEnemy.find(function (m) {
          return m.dashTo.x === ctrl.preferredDashTile.x && m.dashTo.y === ctrl.preferredDashTile.y;
        });
        if (pref) return pref;
      }
      // Prefer Backstab landing tile when using Backstab Lunge, then shortest dash distance
      var targetObj = ctrl.battleState ? BE.getUnitById(ctrl.battleState, matchingEnemy[0].targetUnitId) : null;
      matchingEnemy.sort(function (a, b) {
        if (skillId === "backstab_lunge" && targetObj) {
          var aBack = BE.isStrikingFromBehind(a.dashTo.x, a.dashTo.y, targetObj) ? 0 : 1;
          var bBack = BE.isStrikingFromBehind(b.dashTo.x, b.dashTo.y, targetObj) ? 0 : 1;
          if (aBack !== bBack) return aBack - bBack;
        }
        var da = BE.manhattan(unit.x, unit.y, a.dashTo.x, a.dashTo.y);
        var db = BE.manhattan(unit.x, unit.y, b.dashTo.x, b.dashTo.y);
        return da - db;
      });
      return matchingEnemy[0];
    }
    return null;
  }

  function buildCanvasOverlay() {
    var st = ctrl.battleState;
    if (!st) return null;

    var overlay = {
      mode: st.phase === "deploy" ? "deploy" : (ctrl.armedSkillId ? "skill" : "move"),
      selectedUnitId: st.phase === "deploy" ? ctrl.deploySelectedUnitId : ctrl.selectedUnitId,
      inspectedEnemyId: null,
      hoveredTile: ctrl.hoveredTile,
      reachableTiles: [],
      enemyReachableTiles: [],
      movePath: [],
      skillRangeTiles: [],
      aoePreviewTiles: [],
      dashPreview: null,
      pushPreview: null,
      hitPreviews: [],
      previewDamageByUnit: {}
    };

    ctrl.livePreviewText = "";

    var inspEnemy = getInspectedEnemy();

    if (st.phase === "deploy") {
      if (inspEnemy) {
        overlay.inspectedEnemyId = inspEnemy.unitId;
        overlay.enemyReachableTiles = BE.getReachableTiles(st, inspEnemy, { includeOrigin: false });
      }
      return overlay;
    }

    if (st.phase !== "combat" || st.activeTeam !== "player" || ctrl.animating) {
      return overlay;
    }

    var unit = getSelectedUnit();
    if (!unit || unit.team !== "player" || unit.state !== "alive") {
      if (inspEnemy) {
        var eReach = BE.getReachableTiles(st, inspEnemy, { includeOrigin: false });
        var eMov = BE.getEffectiveMov(inspEnemy);
        overlay.inspectedEnemyId = inspEnemy.unitId;
        overlay.enemyReachableTiles = eReach;
        ctrl.livePreviewText = eMov <= 0
          ? (inspEnemy.name + " is Snared (MOV 0) — cannot move next turn.")
          : (inspEnemy.name + " movement range (MOV " + eMov + ") — click empty tile or right-click to clear.");
      }
      return overlay;
    }

    // Mode A: Skill Armed -> Highlight valid skill targets + hover tactical preview
    if (ctrl.armedSkillId && !unit.hasActed) {
      var sk = BE.SKILLS[ctrl.armedSkillId];
      var validTargets = BE.getValidSkillTargets(st, unit, ctrl.armedSkillId);

      if (sk.shape === "stride") {
        for (var s = 0; s < validTargets.length; s++) {
          overlay.skillRangeTiles.push({ x: validTargets[s].x, y: validTargets[s].y, kind: "dash" });
        }
      } else if (sk.shape === "dash_melee") {
        var dashSeen = {};
        var enemySeen = {};
        for (var dm = 0; dm < validTargets.length; dm++) {
          var dk = validTargets[dm].dashTo.x + "," + validTargets[dm].dashTo.y;
          if (!dashSeen[dk]) {
            dashSeen[dk] = true;
            overlay.skillRangeTiles.push({ x: validTargets[dm].dashTo.x, y: validTargets[dm].dashTo.y, kind: "dash" });
          }
          var ek = validTargets[dm].x + "," + validTargets[dm].y;
          if (!enemySeen[ek]) {
            enemySeen[ek] = true;
            overlay.skillRangeTiles.push({ x: validTargets[dm].x, y: validTargets[dm].y, kind: "attack" });
          }
        }
      } else if (sk.shape === "cleave_front_4") {
        var cSeen = {};
        for (var ci = 0; ci < validTargets.length; ci++) {
          for (var ct = 0; ct < validTargets[ci].tiles.length; ct++) {
            var cTile = validTargets[ci].tiles[ct];
            var ck = cTile.x + "," + cTile.y;
            if (!cSeen[ck]) {
              cSeen[ck] = true;
              overlay.skillRangeTiles.push({ x: cTile.x, y: cTile.y, kind: "attack" });
            }
          }
        }
      } else if (sk.shape === "cross_4") {
        var crossTiles = BE.getCrossAoETiles(unit.x, unit.y);
        for (var xi = 0; xi < crossTiles.length; xi++) {
          overlay.skillRangeTiles.push({ x: crossTiles[xi].x, y: crossTiles[xi].y, kind: "attack" });
        }
      } else if (sk.shape === "self") {
        overlay.skillRangeTiles.push({ x: unit.x, y: unit.y, kind: "self" });
      } else if (sk.shape === "ally_range" || sk.shape === "gravestone_range") {
        for (var ai = 0; ai < validTargets.length; ai++) {
          overlay.skillRangeTiles.push({ x: validTargets[ai].x, y: validTargets[ai].y, kind: "ally" });
        }
      } else {
        for (var mi = 0; mi < validTargets.length; mi++) {
          overlay.skillRangeTiles.push({ x: validTargets[mi].x, y: validTargets[mi].y, kind: "attack" });
        }
      }

      // Compute hover preview when pointer is over a valid target
      var preview = null;
      var ht = ctrl.hoveredTile;
      if (ht) {
        if (sk.shape === "cleave_front_4") {
          var cleavePick = resolveCleaveDirectionForHover(unit, validTargets, ht);
          if (cleavePick) {
            overlay.aoePreviewTiles = cleavePick.tiles;
            preview = BE.previewSkill(st, unit.unitId, sk.id, { dir: cleavePick.dir });
          }
        } else if (sk.shape === "cross_4") {
          var onCross = (ht.x === unit.x && ht.y === unit.y) || BE.manhattan(unit.x, unit.y, ht.x, ht.y) === 1;
          if (onCross && validTargets.length > 0) {
            overlay.aoePreviewTiles = validTargets[0].tiles;
            preview = BE.previewSkill(st, unit.unitId, sk.id, { x: unit.x, y: unit.y });
          }
        } else if (sk.shape === "self") {
          if (ht.x === unit.x && ht.y === unit.y) {
            preview = BE.previewSkill(st, unit.unitId, sk.id, { x: unit.x, y: unit.y });
          }
        } else if (sk.shape === "dash_melee") {
          var dashPick = resolveDashTargetForHover(unit, sk.id, validTargets, ht);
          if (dashPick) {
            overlay.dashPreview = { fromX: unit.x, fromY: unit.y, toX: dashPick.dashTo.x, toY: dashPick.dashTo.y };
            preview = BE.previewSkill(st, unit.unitId, sk.id, {
              targetUnitId: dashPick.targetUnitId,
              x: dashPick.x,
              y: dashPick.y,
              dashTo: dashPick.dashTo
            });
          } else {
            // Check if hovering a valid dash landing tile -> remember it & highlight preview dash line
            var isDashLand = validTargets.some(function (vt) { return vt.dashTo.x === ht.x && vt.dashTo.y === ht.y; });
            if (isDashLand) {
              ctrl.preferredDashTile = { x: ht.x, y: ht.y };
              overlay.dashPreview = { fromX: unit.x, fromY: unit.y, toX: ht.x, toY: ht.y };
              ctrl.livePreviewText = sk.name + ": Dash landing (" + ht.x + "," + ht.y + ") selected — click an adjacent enemy to strike!";
            }
          }
        } else if (sk.shape === "stride") {
          preview = BE.previewSkill(st, unit.unitId, sk.id, { x: ht.x, y: ht.y });
          if (preview.valid) {
            overlay.dashPreview = { fromX: unit.x, fromY: unit.y, toX: ht.x, toY: ht.y };
          }
        } else {
          preview = BE.previewSkill(st, unit.unitId, sk.id, { x: ht.x, y: ht.y });
        }
      } else if (sk.shape === "self") {
        preview = BE.previewSkill(st, unit.unitId, sk.id, { x: unit.x, y: unit.y });
      }

      if (preview && preview.valid) {
        ctrl.livePreviewText = buildPreviewSummaryText(st, preview);
        if (Array.isArray(preview.hits)) {
          for (var hi = 0; hi < preview.hits.length; hi++) {
            var h = preview.hits[hi];
            var tu = BE.getUnitById(st, h.targetUnitId);
            if (!tu) continue;
            var colDmg = (h.push && !h.lethalFromStrike && h.push.collision) ? h.push.targetCollisionDmg : 0;
            overlay.hitPreviews.push({
              targetUnitId: tu.unitId,
              x: tu.x,
              y: tu.y,
              damage: h.damage,
              collisionDmg: colDmg,
              targetLethal: h.targetLethal
            });
            overlay.previewDamageByUnit[tu.unitId] = h.damage + colDmg;

            if (h.push) {
              overlay.pushPreview = Object.assign({}, h.push, {
                dx: Math.sign(tu.x - unit.x),
                dy: Math.sign(tu.y - unit.y)
              });
              if (h.push.blocker && h.push.blockerCollisionDmg > 0) {
                overlay.previewDamageByUnit[h.push.blocker.unitId] = h.push.blockerCollisionDmg;
              }
            }
          }
        }
      } else if (!ctrl.livePreviewText) {
        ctrl.livePreviewText = validTargets.length > 0
          ? (sk.name + " (" + sk.cost + " EN) armed — click a highlighted target tile (Right-click or Esc to cancel).")
          : (sk.name + " has no valid targets from this position.");
      }

      return overlay;
    }

    // Mode B: Standard Selection -> Show walkable BFS tiles if unit hasn't moved
    if (!unit.hasMoved) {
      var reach = BE.getReachableTiles(st, unit, { includeOrigin: false });
      overlay.reachableTiles = reach;
      if (ctrl.hoveredTile) {
        var onReach = reach.some(function (t) { return t.x === ctrl.hoveredTile.x && t.y === ctrl.hoveredTile.y; });
        if (onReach) {
          overlay.movePath = computeVisualMovePath(st, unit, ctrl.hoveredTile.x, ctrl.hoveredTile.y);
          var destWell = BE.getWellForTile(ctrl.hoveredTile.x, ctrl.hoveredTile.y);
          ctrl.livePreviewText = "Move " + unit.name + " to (" + ctrl.hoveredTile.x + "," + ctrl.hoveredTile.y + ")" +
            (destWell ? (" — inside " + destWell.name) : "") + ".";
        }
      }
      if (!ctrl.livePreviewText) {
        ctrl.livePreviewText = unit.name + " — click a cyan tile to move or choose a skill below.";
      }
    } else if (!unit.hasActed) {
      var anyUsableSkill = ["basic_attack"].concat(unit.skillIds).some(function (sid) {
        var skObj = BE.SKILLS[sid];
        return skObj && unit.en >= skObj.cost && BE.getValidSkillTargets(st, unit, sid).length > 0;
      });
      ctrl.livePreviewText = anyUsableSkill
        ? (unit.name + " — choose a skill below, Wait (W), or Undo (Z).")
        : (unit.name + " has no targets in range — click Wait (W), Undo (Z), select another unit, or End Turn.");
    } else {
      ctrl.livePreviewText = unit.name + " has finished its turn.";
    }

    return overlay;
  }

  function syncRendererOverlay() {
    if (!ctrl.renderer) return;
    ctrl.renderer.setState(ctrl.battleState);
    ctrl.renderer.setOverlay(buildCanvasOverlay());
    var previewEl = ctrl.rootEl ? ctrl.rootEl.querySelector("#battlePreviewLine") : null;
    if (previewEl) {
      previewEl.textContent = ctrl.livePreviewText || "Select a player zombie to move/cast, or click an enemy to inspect its movement range.";
    }
  }

  function armSkill(skillId) {
    var st = ctrl.battleState;
    if (!st || st.phase !== "combat" || st.activeTeam !== "player" || ctrl.animating) return;
    var unit = getSelectedUnit();
    if (!unit || unit.team !== "player" || unit.state !== "alive" || unit.hasActed) return;

    // Clicking the already-armed self buff executes it cleanly on 2nd click
    if (ctrl.armedSkillId === skillId) {
      var sk = BE.SKILLS[skillId];
      if (sk && sk.shape === "self") {
        executePlayerSkill(unit.unitId, skillId, { x: unit.x, y: unit.y });
        return;
      }
      ctrl.armedSkillId = null;
      ctrl.preferredDashTile = null;
      updateBattlePanels();
      return;
    }

    var targets = BE.getValidSkillTargets(st, unit, skillId);
    if (targets.length === 0) return;

    ctrl.armedSkillId = skillId;
    ctrl.preferredDashTile = null;
    updateBattlePanels();
  }

  function cancelArmedSkill() {
    if (!ctrl.armedSkillId) return false;
    ctrl.armedSkillId = null;
    ctrl.preferredDashTile = null;
    updateBattlePanels();
    return true;
  }

  async function animateSkillOutcome(unit, outcome, casterPrevX, casterPrevY, skillMeta) {
    if (!ctrl.renderer) return;
    var spd = ctrl.aiSpeed === 2 ? 0.55 : 1.0;

    // 1. Dash / Stride slide animation
    if (outcome.movedTo && (outcome.movedTo.x !== casterPrevX || outcome.movedTo.y !== casterPrevY)) {
      await ctrl.renderer.playUnitAnim(unit.unitId, "walk", {
        fromX: casterPrevX,
        fromY: casterPrevY,
        toX: outcome.movedTo.x,
        toY: outcome.movedTo.y,
        durationMs: Math.round(240 * spd)
      });
    }

    // 2. Self / Ally buff / Revive aura
    if (outcome.buffedUnitId) {
      var bu = BE.getUnitById(ctrl.battleState, outcome.buffedUnitId);
      if (bu) {
        ctrl.renderer.spawnAuraVfx(bu.x, bu.y, "#34d399");
        ctrl.renderer.spawnFloatingText(bu.x, bu.y, skillMeta.name.toUpperCase() + "!", { color: "#6ee7b7" });
      }
      await delay(Math.round(240 * spd));
      return;
    }

    if (outcome.revivedUnitId) {
      var ru = BE.getUnitById(ctrl.battleState, outcome.revivedUnitId);
      if (ru) {
        ctrl.renderer.spawnAuraVfx(ru.x, ru.y, "#38bdf8");
        ctrl.renderer.spawnFloatingText(ru.x, ru.y, "REVIVED!", { color: "#fde047", fontSize: 14 });
      }
      await delay(Math.round(300 * spd));
      return;
    }

    // 3. Attack lunge + slash/AoE VFX + hurt/push/ko
    if (outcome.hits && outcome.hits.length > 0) {
      var firstTarget = BE.getUnitById(ctrl.battleState, outcome.hits[0].targetUnitId);
      var lungeX = firstTarget ? firstTarget.x : unit.x + (unit.team === "enemy" ? -1 : 1);
      var lungeY = firstTarget ? firstTarget.y : unit.y;

      if (skillMeta.shape === "cross_4") {
        ctrl.renderer.spawnCrossVfx(unit.x, unit.y, "#fbbf24");
      } else if (skillMeta.shape === "cleave_front_4") {
        var cleaveVfxTiles = (outcome.tiles && outcome.tiles.length > 0)
          ? outcome.tiles
          : outcome.hits.map(function (h) {
              var tu = BE.getUnitById(ctrl.battleState, h.targetUnitId);
              return tu ? { x: tu.x, y: tu.y } : null;
            }).filter(Boolean);
        ctrl.renderer.spawnCleaveVfx(cleaveVfxTiles, "#f43f5e");
      }

      ctrl.renderer.playUnitAnim(unit.unitId, "attack", {
        targetX: lungeX,
        targetY: lungeY,
        durationMs: Math.round(230 * spd)
      });

      for (var i = 0; i < outcome.hits.length; i++) {
        var h = outcome.hits[i];
        var tu = BE.getUnitById(ctrl.battleState, h.targetUnitId);
        if (!tu) continue;

        var preX = h.push ? h.push.startX : tu.x;
        var preY = h.push ? h.push.startY : tu.y;

        ctrl.renderer.spawnSlashVfx(unit.x, unit.y, preX, preY, "#fda4af");
        ctrl.renderer.spawnFloatingText(tu.x, tu.y, "-" + h.damage, {
          color: (h.isVulnerable || h.bonusCondition === "backstab") ? "#fde047" : "#fda4af",
          fontSize: 15
        });
        if (h.bonusCondition === "backstab") {
          ctrl.renderer.spawnFloatingText(tu.x, tu.y, "BACKSTAB!", {
            color: "#fde047",
            delayMs: 110,
            offsetY: -14,
            fontSize: 11
          });
        }

        if (h.push && !h.push.immune) {
          if (h.push.movedTiles > 0 || h.push.collision) {
            ctrl.renderer.spawnPushVfx(h.push.startX, h.push.startY, h.push.endX, h.push.endY, h.push.collision);
          }
          if (h.push.collision && h.push.targetCollisionDmg > 0) {
            ctrl.renderer.spawnFloatingText(tu.x, tu.y, "COLLISION -" + h.push.targetCollisionDmg, {
              color: "#fb923c",
              delayMs: 140,
              offsetY: -12,
              fontSize: 12
            });
          }
          if (h.push.blocker && h.push.blockerCollisionDmg > 0) {
            var blk = BE.getUnitById(ctrl.battleState, h.push.blocker.unitId);
            if (blk) {
              ctrl.renderer.spawnFloatingText(blk.x, blk.y, "COLLISION -" + h.push.blockerCollisionDmg, {
                color: "#fb923c",
                delayMs: 160,
                fontSize: 12
              });
              if (h.blockerDied) {
                ctrl.renderer.playUnitAnim(blk.unitId, "ko", { durationMs: Math.round(360 * spd) });
              } else {
                ctrl.renderer.playUnitAnim(blk.unitId, "hurt", { durationMs: Math.round(220 * spd) });
              }
            }
          }
        }

        if (h.targetDied) {
          ctrl.renderer.playUnitAnim(tu.unitId, "ko", { durationMs: Math.round(380 * spd) });
          ctrl.renderer.spawnFloatingText(tu.x, tu.y, "GRAVESTONE (3t)", {
            color: "#cbd5e1",
            delayMs: 220,
            offsetY: 10,
            fontSize: 11
          });
        } else {
          ctrl.renderer.playUnitAnim(tu.unitId, "hurt", { durationMs: Math.round(220 * spd) });
          // Status floating callouts
          if (skillMeta.vulnerableTurns) {
            ctrl.renderer.spawnFloatingText(tu.x, tu.y, "VULN +30%", { color: "#f472b6", delayMs: 150, offsetY: -14, fontSize: 11 });
          } else if (skillMeta.snareTurns) {
            ctrl.renderer.spawnFloatingText(tu.x, tu.y, "SNARED", { color: "#fca5a5", delayMs: 150, offsetY: -14, fontSize: 11 });
          } else if (skillMeta.slowTurns) {
            ctrl.renderer.spawnFloatingText(tu.x, tu.y, "SLOW -2", { color: "#c4b5fd", delayMs: 150, offsetY: -14, fontSize: 11 });
          } else if (skillMeta.weakenTurns) {
            ctrl.renderer.spawnFloatingText(tu.x, tu.y, "WEAKENED", { color: "#fcd34d", delayMs: 150, offsetY: -14, fontSize: 11 });
          } else if (skillMeta.soulDrainTurns) {
            ctrl.renderer.spawnFloatingText(tu.x, tu.y, "SOUL DRAIN", { color: "#e879f9", delayMs: 150, offsetY: -14, fontSize: 11 });
          }
        }
      }

      if (outcome.bonusEssence > 0) {
        ctrl.renderer.spawnEssenceOrbs([{ x: unit.x, y: unit.y }], unit.team);
        ctrl.renderer.spawnFloatingText(unit.x, unit.y, "+" + outcome.bonusEssence + " ESSENCE", {
          color: unit.team === "player" ? "#7dd3fc" : "#fda4af",
          delayMs: 120,
          fontSize: 13
        });
      }

      await delay(Math.round(300 * spd));
    }
  }

  function logSkillOutcome(unit, outcome) {
    var r = ctrl.battleState ? ctrl.battleState.round : 1;
    var tone = unit.team === "player" ? "player" : "enemy";

    if (outcome.movedTo && outcome.hits.length === 0) {
      appendCombatLog(r, unit.name + " used " + outcome.skillName + " → (" + outcome.movedTo.x + "," + outcome.movedTo.y + ").", tone);
      return;
    }
    if (outcome.revivedUnitId) {
      var rev = BE.getUnitById(ctrl.battleState, outcome.revivedUnitId);
      appendCombatLog(r, unit.name + " cast " + outcome.skillName + " — REVIVED " + (rev ? rev.name : outcome.revivedUnitId) + "!", tone);
      return;
    }
    if (outcome.buffedUnitId) {
      var bu = BE.getUnitById(ctrl.battleState, outcome.buffedUnitId);
      appendCombatLog(r, unit.name + " cast " + outcome.skillName + (bu && bu.unitId !== unit.unitId ? (" on " + bu.name) : "") + ".", tone);
      return;
    }

    var hitSummaries = [];
    for (var i = 0; i < outcome.hits.length; i++) {
      var h = outcome.hits[i];
      var tu = BE.getUnitById(ctrl.battleState, h.targetUnitId);
      var s = (tu ? tu.name : h.targetUnitId) + " -" + h.damage;
      if (h.bonusCondition === "backstab") s += " [BACKSTAB]";
      if (h.push && !h.push.immune && (h.push.movedTiles > 0 || h.push.collision)) {
        s += " Push";
        if (h.push.collision) s += " (-" + h.push.targetCollisionDmg + " col)";
      }
      if (h.targetDied) s += " [KO]";
      hitSummaries.push(s);
    }
    var msg = unit.name + " used " + outcome.skillName + " → " + hitSummaries.join(", ");
    if (outcome.bonusEssence > 0) msg += " (+" + outcome.bonusEssence + " Essence)";
    appendCombatLog(r, msg, tone);
  }

  async function executePlayerMove(unit, destX, destY) {
    var st = ctrl.battleState;
    ctrl.animating = true;
    var logLenBefore = ctrl.combatLog.length;
    try {
      var res = BE.moveUnit(st, unit.unitId, destX, destY);
      ctrl.undoCombatLogLengths.push(logLenBefore);
      ctrl.armedSkillId = null;
      ctrl.preferredDashTile = null;
      syncRendererOverlay();
      if (ctrl.renderer) {
        await ctrl.renderer.playUnitAnim(unit.unitId, "walk", {
          fromX: res.fromX,
          fromY: res.fromY,
          toX: res.toX,
          toY: res.toY,
          durationMs: 220
        });
      }
      saveBattleSnapshot();
    } catch (e) {
      setStatusText(e.message || String(e));
    } finally {
      ctrl.animating = false;
      updateBattlePanels();
    }
  }

  async function executePlayerSkill(unitId, skillId, targetSpec) {
    var st = ctrl.battleState;
    var unit = BE.getUnitById(st, unitId);
    if (!unit) return;
    var prevX = unit.x, prevY = unit.y;
    var sk = BE.SKILLS[skillId];

    ctrl.animating = true;
    var logLenBefore = ctrl.combatLog.length;
    try {
      var outcome = BE.executeSkill(st, unitId, skillId, targetSpec);
      ctrl.undoCombatLogLengths.push(logLenBefore);
      ctrl.armedSkillId = null;
      ctrl.preferredDashTile = null;
      logSkillOutcome(unit, outcome);
      updateBattlePanels();
      await animateSkillOutcome(unit, outcome, prevX, prevY, sk);

      if (st.winner || st.phase === "ended") {
        enterSummaryState();
        return;
      }

      // If unit still has Move (Act -> Move!), keep it selected so player can move cleanly!
      if (unit.state !== "alive" || (unit.hasMoved && unit.hasActed)) {
        ctrl.selectedUnitId = null;
      }
      saveBattleSnapshot();
    } catch (e) {
      setStatusText(e.message || String(e));
    } finally {
      ctrl.animating = false;
      if (ctrl.view === "COMBAT") updateBattlePanels();
    }
  }

  function performUndoMove() {
    var st = ctrl.battleState;
    if (!st || st.phase !== "combat" || st.activeTeam !== "player" || ctrl.animating) return false;
    if (!BE.canUndo(st)) return false;
    try {
      var res = BE.undo(st);
      if (ctrl.undoCombatLogLengths.length > 0) {
        var prevLogLen = ctrl.undoCombatLogLengths.pop();
        if (typeof prevLogLen === "number" && prevLogLen >= 0 && prevLogLen <= ctrl.combatLog.length) {
          ctrl.combatLog.length = prevLogLen;
        }
      }
      var restored = BE.getUnitById(st, res.unitId);
      ctrl.selectedUnitId = (restored && restored.team === "player" && restored.state === "alive") ? res.unitId : null;
      ctrl.inspectedEnemyId = null;
      ctrl.armedSkillId = null;
      ctrl.preferredDashTile = null;
      saveBattleSnapshot();
      updateBattlePanels();
      return true;
    } catch (e) {
      return false;
    }
  }

  function performWaitUnit() {
    var st = ctrl.battleState;
    if (!st || st.phase !== "combat" || st.activeTeam !== "player" || ctrl.animating) return;
    var unit = getSelectedUnit();
    if (!unit || unit.team !== "player" || unit.state !== "alive") return;
    var logLenBefore = ctrl.combatLog.length;
    BE.waitUnit(st, unit.unitId);
    ctrl.undoCombatLogLengths.push(logLenBefore);
    ctrl.armedSkillId = null;
    ctrl.selectedUnitId = null;
    ctrl.inspectedEnemyId = null;
    saveBattleSnapshot();
    updateBattlePanels();
  }

  function spawnScoringTickVfx(endResult) {
    if (!ctrl.renderer || !endResult || !endResult.tick || endResult.tick.total <= 0) return;
    var team = endResult.endingTeam;
    var sources = [];
    for (var wi = 0; wi < endResult.wells.length; wi++) {
      if (endResult.wells[wi].controller === team) {
        sources.push({ x: endResult.wells[wi].cx, y: endResult.wells[wi].cy });
        ctrl.renderer.spawnFloatingText(
          endResult.wells[wi].cx,
          endResult.wells[wi].cy,
          "+" + endResult.tick.wellBonus + " WELL",
          { color: team === "player" ? "#7dd3fc" : "#fda4af", fontSize: 12 }
        );
      }
    }
    var units = ctrl.battleState ? ctrl.battleState.units : [];
    for (var i = 0; i < units.length; i++) {
      var u = units[i];
      if (u.state === "alive" && u.team === team && BE.getWellIndexForTile(u.x, u.y) !== -1 && !u.statuses.soulDrain) {
        sources.push({ x: u.x, y: u.y });
      }
    }
    if (sources.length > 0) {
      ctrl.renderer.spawnEssenceOrbs(sources, team);
    }
  }

  async function endPlayerTurn() {
    var st = ctrl.battleState;
    if (!st || st.phase !== "combat" || st.activeTeam !== "player" || ctrl.animating) return;

    ctrl.armedSkillId = null;
    ctrl.selectedUnitId = null;
    ctrl.inspectedEnemyId = null;
    ctrl.preferredDashTile = null;
    ctrl.undoCombatLogLengths = [];

    var res = BE.endTurn(st);
    var label = res.tick.total > 0
      ? ("Player Turn End: +" + res.tick.total + " Essence (" + res.tick.occupancyPoints + " unit + " + res.tick.controlPoints + " Well) → " + st.scores.player + "/250")
      : ("Player Turn End: +0 Essence (" + st.scores.player + "/250)");
    appendCombatLog(res.round, label, "player");
    spawnScoringTickVfx(res);

    if (res.revivedUnitIds && res.revivedUnitIds.length > 0) {
      for (var r = 0; r < res.revivedUnitIds.length; r++) {
        var ru = BE.getUnitById(st, res.revivedUnitIds[r]);
        if (ru) {
          appendCombatLog(res.nextRound || res.round, ru.name + " reanimated from its gravestone!", "enemy");
          if (ctrl.renderer) {
            ctrl.renderer.spawnAuraVfx(ru.x, ru.y, "#f43f5e");
            ctrl.renderer.spawnFloatingText(ru.x, ru.y, "REANIMATED!", { color: "#fda4af" });
          }
        }
      }
    }

    saveBattleSnapshot();
    updateBattlePanels();

    if (res.winner || st.phase === "ended") {
      await delay(350);
      enterSummaryState();
      return;
    }

    await runEnemyAiTurn();
  }

  async function runEnemyAiTurn() {
    var st = ctrl.battleState;
    if (!st || st.phase !== "combat" || st.activeTeam !== "enemy") return;

    var myToken = ++ctrl.playbackToken;
    ctrl.animating = true;
    updateBattlePanels();

    try {
      await delay(Math.round(stepDelayMs() * 0.75));
      if (myToken !== ctrl.playbackToken || ctrl.view !== "COMBAT") return;

      var guard = 0;
      while (st.phase === "combat" && st.activeTeam === "enemy" && guard < 12) {
        guard++;
        var decision = BAI.pickNextUnitPlan(st, "enemy");
        if (!decision.plan) break;

        var plan = decision.plan;
        var unit = BE.getUnitById(st, plan.unitId);
        if (!unit || unit.state !== "alive") break;

        updateBattlePanels();

        if (plan.order === "act_move") {
          if (plan.skillId && !unit.hasActed) {
            var prevX1 = unit.x, prevY1 = unit.y;
            var sk1 = BE.SKILLS[plan.skillId];
            var out1 = BE.executeSkill(st, unit.unitId, plan.skillId, plan.targetSpec);
            logSkillOutcome(unit, out1);
            updateBattlePanels();
            await animateSkillOutcome(unit, out1, prevX1, prevY1, sk1);
            if (myToken !== ctrl.playbackToken) return;
            if (st.winner || st.phase === "ended") {
              enterSummaryState();
              return;
            }
          }
          if (st.phase === "combat" && unit.state === "alive" && plan.moveTo && !unit.hasMoved) {
            if (plan.moveTo.x !== unit.x || plan.moveTo.y !== unit.y) {
              var m1 = BE.moveUnit(st, unit.unitId, plan.moveTo.x, plan.moveTo.y);
              updateBattlePanels();
              if (ctrl.renderer) {
                await ctrl.renderer.playUnitAnim(unit.unitId, "walk", {
                  fromX: m1.fromX, fromY: m1.fromY, toX: m1.toX, toY: m1.toY,
                  durationMs: Math.round(stepDelayMs() * 0.65)
                });
              }
            }
          }
        } else {
          if (plan.moveTo && !unit.hasMoved) {
            if (plan.moveTo.x !== unit.x || plan.moveTo.y !== unit.y) {
              var m2 = BE.moveUnit(st, unit.unitId, plan.moveTo.x, plan.moveTo.y);
              updateBattlePanels();
              if (ctrl.renderer) {
                await ctrl.renderer.playUnitAnim(unit.unitId, "walk", {
                  fromX: m2.fromX, fromY: m2.fromY, toX: m2.toX, toY: m2.toY,
                  durationMs: Math.round(stepDelayMs() * 0.65)
                });
              }
              if (myToken !== ctrl.playbackToken) return;
            }
          }
          if (st.phase === "combat" && unit.state === "alive" && plan.skillId && !unit.hasActed) {
            var prevX2 = unit.x, prevY2 = unit.y;
            var sk2 = BE.SKILLS[plan.skillId];
            var out2 = BE.executeSkill(st, unit.unitId, plan.skillId, plan.targetSpec);
            logSkillOutcome(unit, out2);
            updateBattlePanels();
            await animateSkillOutcome(unit, out2, prevX2, prevY2, sk2);
            if (myToken !== ctrl.playbackToken) return;
            if (st.winner || st.phase === "ended") {
              enterSummaryState();
              return;
            }
          }
        }

        if (st.phase === "combat" && unit.state === "alive") {
          unit.hasMoved = true;
          unit.hasActed = true;
        }

        updateBattlePanels();
        await delay(Math.round(stepDelayMs() * 0.55));
        if (myToken !== ctrl.playbackToken) return;
      }

      if (st.phase === "combat" && st.activeTeam === "enemy") {
        var endRes = BE.endTurn(st);
        var eMsg = endRes.tick.total > 0
          ? ("Enemy Turn End: +" + endRes.tick.total + " Essence (" + endRes.tick.occupancyPoints + " unit + " + endRes.tick.controlPoints + " Well) → " + st.scores.enemy + "/250")
          : ("Enemy Turn End: +0 Essence (" + st.scores.enemy + "/250)");
        appendCombatLog(endRes.round, eMsg, "enemy");
        spawnScoringTickVfx(endRes);

        if (endRes.winner || st.phase === "ended") {
          updateBattlePanels();
          await delay(350);
          if (myToken === ctrl.playbackToken) enterSummaryState();
          return;
        }

        // Player's new round starts
        appendCombatLog(endRes.nextRound, "Round " + endRes.nextRound + " (+" + BE.getWellControlBonus(endRes.nextRound) + "/Well) — Your turn!", "system");
        if (endRes.revivedUnitIds && endRes.revivedUnitIds.length > 0) {
          for (var ri = 0; ri < endRes.revivedUnitIds.length; ri++) {
            var revU = BE.getUnitById(st, endRes.revivedUnitIds[ri]);
            if (revU) {
              appendCombatLog(endRes.nextRound, revU.name + " reanimated at 100% HP / 50% EN and can act now!", "player");
              if (ctrl.renderer) {
                ctrl.renderer.spawnAuraVfx(revU.x, revU.y, "#38bdf8");
                ctrl.renderer.spawnFloatingText(revU.x, revU.y, "REANIMATED!", { color: "#7dd3fc" });
              }
            }
          }
        }
        saveBattleSnapshot();
      }
    } finally {
      if (myToken === ctrl.playbackToken) {
        ctrl.animating = false;
        if (ctrl.view === "COMBAT") updateBattlePanels();
      }
    }
  }

  function enterSummaryState() {
    ctrl.animating = false;
    ctrl.armedSkillId = null;
    ctrl.selectedUnitId = null;
    ctrl.inspectedEnemyId = null;
    ctrl.hoveredTile = null;
    ctrl.undoCombatLogLengths = [];
    ctrl.summaryReplayHash = BE.computeReplayHash(ctrl.battleState);
    ctrl.view = "SUMMARY";
    saveBattleSnapshot();
    destroyRenderer();
    renderCurrentView();
  }

  function handleCombatTileClick(x, y) {
    var st = ctrl.battleState;
    if (!st || st.phase !== "combat" || st.activeTeam !== "player" || ctrl.animating) return;

    var selected = getSelectedUnit();

    // 1. If a skill is armed, check whether clicked tile executes that skill
    if (selected && ctrl.armedSkillId && !selected.hasActed) {
      var sk = BE.SKILLS[ctrl.armedSkillId];
      var validTargets = BE.getValidSkillTargets(st, selected, ctrl.armedSkillId);

      if (sk.shape === "cleave_front_4") {
        var cleavePick = resolveCleaveDirectionForHover(selected, validTargets, { x: x, y: y });
        if (cleavePick) {
          executePlayerSkill(selected.unitId, sk.id, { dir: cleavePick.dir });
          return;
        }
      } else if (sk.shape === "cross_4") {
        var onCross = (x === selected.x && y === selected.y) || BE.manhattan(selected.x, selected.y, x, y) === 1;
        if (onCross && validTargets.length > 0) {
          executePlayerSkill(selected.unitId, sk.id, { x: selected.x, y: selected.y });
          return;
        }
      } else if (sk.shape === "self") {
        if (x === selected.x && y === selected.y) {
          executePlayerSkill(selected.unitId, sk.id, { x: selected.x, y: selected.y });
          return;
        }
      } else if (sk.shape === "dash_melee") {
        var dashPick = resolveDashTargetForHover(selected, sk.id, validTargets, { x: x, y: y });
        if (dashPick) {
          executePlayerSkill(selected.unitId, sk.id, {
            targetUnitId: dashPick.targetUnitId,
            x: dashPick.x,
            y: dashPick.y,
            dashTo: dashPick.dashTo
          });
          return;
        }
        // Clicking a dash landing tile sets preferredDashTile
        var isDashLand = validTargets.some(function (vt) { return vt.dashTo.x === x && vt.dashTo.y === y; });
        if (isDashLand) {
          ctrl.preferredDashTile = { x: x, y: y };
          syncRendererOverlay();
          return;
        }
      } else {
        var preview = BE.previewSkill(st, selected.unitId, sk.id, { x: x, y: y });
        if (preview.valid) {
          executePlayerSkill(selected.unitId, sk.id, { x: x, y: y });
          return;
        }
      }

      // Clicking outside valid targets cancels armed skill
      ctrl.armedSkillId = null;
      ctrl.preferredDashTile = null;
    }

    // 2. Clicking a unit on the board
    var clickedUnit = BE.getUnitAt(st, x, y);
    if (clickedUnit) {
      if (clickedUnit.team === "player" && clickedUnit.state === "alive") {
        ctrl.selectedUnitId = clickedUnit.unitId;
        ctrl.inspectedEnemyId = null;
        ctrl.armedSkillId = null;
        ctrl.preferredDashTile = null;
      } else if (clickedUnit.team === "enemy" && clickedUnit.state === "alive") {
        ctrl.inspectedEnemyId = ctrl.inspectedEnemyId === clickedUnit.unitId ? null : clickedUnit.unitId;
        ctrl.selectedUnitId = null;
        ctrl.armedSkillId = null;
        ctrl.preferredDashTile = null;
      } else {
        ctrl.selectedUnitId = null;
        ctrl.inspectedEnemyId = null;
        ctrl.armedSkillId = null;
        ctrl.preferredDashTile = null;
      }
      updateBattlePanels();
      return;
    }

    // 3. Clicking a reachable BFS movement tile for the selected unit
    if (selected && selected.team === "player" && selected.state === "alive" && !selected.hasMoved) {
      var reach = BE.getReachableTiles(st, selected, { includeOrigin: false });
      var canReach = reach.some(function (t) { return t.x === x && t.y === y; });
      if (canReach) {
        executePlayerMove(selected, x, y);
        return;
      }
    }

    // 4. Clicking empty non-reachable tile deselects
    ctrl.selectedUnitId = null;
    ctrl.inspectedEnemyId = null;
    ctrl.armedSkillId = null;
    ctrl.preferredDashTile = null;
    updateBattlePanels();
  }

  function cycleNextReadyUnit() {
    var st = ctrl.battleState;
    if (!st || st.phase !== "combat" || st.activeTeam !== "player" || ctrl.animating) return;
    var ready = st.units.filter(function (u) {
      return u.team === "player" && u.state === "alive" && (!u.hasMoved || !u.hasActed);
    });
    if (ready.length === 0) return;
    var curIdx = ready.findIndex(function (u) { return u.unitId === ctrl.selectedUnitId; });
    var next = ready[(curIdx + 1) % ready.length];
    ctrl.selectedUnitId = next.unitId;
    ctrl.inspectedEnemyId = null;
    ctrl.armedSkillId = null;
    ctrl.preferredDashTile = null;
    updateBattlePanels();
  }

  function toggleAiSpeed() {
    ctrl.aiSpeed = ctrl.aiSpeed === 1 ? 2 : 1;
    saveBattleSnapshot();
    updateBattlePanels();
  }

  // =========================================================================
  // Global Keyboard Shortcuts (Esc / Z Undo Move, 1-4 Skills, Tab Cycle)
  // =========================================================================

  function attachKeyboardShortcuts() {
    if (ctrl._keydownHandler || typeof window === "undefined") return;
    ctrl._keydownHandler = function (ev) {
      if (ctrl.view !== "COMBAT") return;
      var battleSection = document.getElementById("battle");
      if (battleSection && battleSection.style.display === "none") return;

      var tag = ev.target && ev.target.tagName ? ev.target.tagName.toLowerCase() : "";
      if (tag === "input" || tag === "textarea" || tag === "select") return;

      var key = ev.key;
      if ((key === "z" || key === "Z") && !ev.altKey) {
        if (performUndoMove()) ev.preventDefault();
      } else if (key === "w" || key === "W") {
        var waitUnitTarget = getSelectedUnit();
        if (waitUnitTarget && waitUnitTarget.team === "player" && waitUnitTarget.state === "alive" && (!waitUnitTarget.hasMoved || !waitUnitTarget.hasActed)) {
          ev.preventDefault();
          performWaitUnit();
        }
      } else if (key === "Escape") {
        if (cancelArmedSkill()) {
          ev.preventDefault();
        } else if (ctrl.inspectedEnemyId || ctrl.selectedUnitId) {
          ctrl.inspectedEnemyId = null;
          ctrl.selectedUnitId = null;
          updateBattlePanels();
          ev.preventDefault();
        }
      } else if (key === "Tab") {
        ev.preventDefault();
        cycleNextReadyUnit();
      } else if (key === "1" || key === "2" || key === "3" || key === "4") {
        var unit = getSelectedUnit();
        if (!unit || unit.team !== "player" || unit.state !== "alive" || unit.hasActed) return;
        var slotSkillId = key === "1" ? "basic_attack" : unit.skillIds[Number(key) - 2];
        if (slotSkillId) {
          ev.preventDefault();
          armSkill(slotSkillId);
        }
      }
    };
    window.addEventListener("keydown", ctrl._keydownHandler);
  }

  // =========================================================================
  // Canvas Binding & Renderer Lifecycle
  // =========================================================================

  function destroyRenderer() {
    if (ctrl.renderer) {
      ctrl.renderer.destroy();
      ctrl.renderer = null;
    }
  }

  function mountBattleCanvas() {
    if (!ctrl.rootEl) return;
    var canvas = ctrl.rootEl.querySelector("#battleCanvas");
    if (!canvas || !BR) return;

    destroyRenderer();
    ctrl.renderer = new BR.BattleArenaRenderer(canvas, { autoStart: true });
    ctrl.renderer.setState(ctrl.battleState);
    ctrl.renderer.setOverlay(buildCanvasOverlay());

    canvas.addEventListener("mousemove", function (ev) {
      if (!ctrl.renderer) return;
      var tile = ctrl.renderer.clientToTile(ev.clientX, ev.clientY);
      var prev = ctrl.hoveredTile;
      if ((tile && !prev) || (!tile && prev) || (tile && prev && (tile.x !== prev.x || tile.y !== prev.y))) {
        var prevInsp = ctrl.battleState ? getInspectorUnit(ctrl.battleState) : null;
        ctrl.hoveredTile = tile;
        var nextInsp = ctrl.battleState ? getInspectorUnit(ctrl.battleState) : null;
        if ((prevInsp ? prevInsp.unitId : null) !== (nextInsp ? nextInsp.unitId : null)) {
          renderUnitInspectorOnly();
        }
        syncRendererOverlay();
      }
    });

    canvas.addEventListener("mouseleave", function () {
      var prevInsp = ctrl.battleState ? getInspectorUnit(ctrl.battleState) : null;
      ctrl.hoveredTile = null;
      var nextInsp = ctrl.battleState ? getInspectorUnit(ctrl.battleState) : null;
      if ((prevInsp ? prevInsp.unitId : null) !== (nextInsp ? nextInsp.unitId : null)) {
        renderUnitInspectorOnly();
      }
      syncRendererOverlay();
    });

    canvas.addEventListener("click", function (ev) {
      if (!ctrl.renderer) return;
      var tile = ctrl.renderer.clientToTile(ev.clientX, ev.clientY);
      if (!tile) return;
      if (ctrl.view === "DEPLOY") {
        handleDeployTileClick(tile.x, tile.y);
      } else if (ctrl.view === "COMBAT") {
        handleCombatTileClick(tile.x, tile.y);
      }
    });

    canvas.addEventListener("contextmenu", function (ev) {
      ev.preventDefault();
      if (ctrl.view === "COMBAT") {
        if (!cancelArmedSkill()) {
          ctrl.selectedUnitId = null;
          ctrl.inspectedEnemyId = null;
          updateBattlePanels();
        }
      } else if (ctrl.view === "DEPLOY" && ctrl.inspectedEnemyId) {
        ctrl.inspectedEnemyId = null;
        updateBattlePanels();
      }
    });
  }

  // =========================================================================
  // HTML Builders for All 5 Views (RECOVERY, LOBBY, DEPLOY, COMBAT, SUMMARY)
  // =========================================================================

  function renderMiniSkillChips(skills) {
    return skills.map(function (sk) {
      return '<span class="skill-chip skill-slot-' + sk.slot + '" title="' + escapeHtml(buildSkillTooltip(sk)) + '">' +
        '<span class="skill-chip-name">' + escapeHtml(sk.name) + '</span>' +
        '<span class="skill-chip-cost">' + sk.cost + '</span>' +
      '</span>';
    }).join("");
  }

  function renderDisconnectedView() {
    return (
      '<div class="empty-panel">' +
        '<h3>Battle Arena — Connect Wallet</h3>' +
        '<p>Connect MetaMask to your local Ganache network and ensure <code>ZombieBattleArena</code> is deployed via <code>truffle migrate --reset</code>.</p>' +
      '</div>'
    );
  }

  function renderRecoveryView() {
    var rec = ctrl.recoveryInfo;
    if (!rec) return "";
    var squadCards = rec.playerUnits.map(function (z) {
      var cid = "rec-p-" + z.id;
      return (
        '<div class="battle-mini-unit">' +
          '<canvas id="' + cid + '" width="48" height="48"></canvas>' +
          '<div class="battle-mini-meta">' +
            '<div class="battle-mini-name">' + escapeHtml(z.name) + ' <span>#' + z.id + '</span></div>' +
            '<div class="battle-mini-sub">' +
              '<span class="class-pill ' + formatClassClass(z.profile.classId) + '">' + escapeHtml(z.profile.className) + '</span>' +
              '<span>Lv ' + z.level + '</span>' +
            '</div>' +
          '</div>' +
        '</div>'
      );
    }).join("");

    var oppCards = rec.opponentUnits.map(function (z) {
      var cid = "rec-e-" + z.id;
      return (
        '<div class="battle-mini-unit enemy">' +
          '<canvas id="' + cid + '" width="48" height="48"></canvas>' +
          '<div class="battle-mini-meta">' +
            '<div class="battle-mini-name">' + escapeHtml(z.name) + ' <span>#' + z.id + '</span></div>' +
            '<div class="battle-mini-sub">' +
              '<span class="class-pill ' + formatClassClass(z.profile.classId) + '">' + escapeHtml(z.profile.className) + '</span>' +
              '<span>Lv ' + z.level + '</span>' +
            '</div>' +
          '</div>' +
        '</div>'
      );
    }).join("");

    var resumeBtn = rec.hasSnapshot
      ? '<button class="btn btn-primary" data-action="resume-match">Resume Match (Battle #' + rec.battleId + ')</button>'
      : '<span class="battle-recovery-note">No matching local browser snapshot found for Battle #' + rec.battleId + '. Abandon to unlock your 5 zombies safely.</span>';

    return (
      '<div class="battle-recovery-card">' +
        '<div class="battle-recovery-header">' +
          '<div>' +
            '<span class="badge-inline badge-warn">ACTIVE ON-CHAIN BATTLE #' + rec.battleId + '</span>' +
            '<h2>Unfinished Battle Detected</h2>' +
            '<p>Your 5 zombies are currently locked in Battle #' + rec.battleId + '. Resume your saved match or abandon to unlock your squad (records a loss, 0 XP, 60s cooldown).</p>' +
          '</div>' +
          '<div class="battle-recovery-actions">' +
            resumeBtn +
            '<button class="btn btn-danger" data-action="abandon-recovery" data-battle-id="' + rec.battleId + '">Abandon Battle &amp; Unlock Squad</button>' +
          '</div>' +
        '</div>' +
        '<div class="battle-recovery-squads">' +
          '<div><h4>Your Locked Squad</h4><div class="battle-mini-grid">' + squadCards + '</div></div>' +
          '<div><h4>Opponent Squad</h4><div class="battle-mini-grid">' + oppCards + '</div></div>' +
        '</div>' +
      '</div>'
    );
  }

  function renderLobbyView() {
    var nowSec = Math.floor(Date.now() / 1000);
    var freeRem = Math.max(0, 5 - ctrl.freeMintsUsed);

    // 1. Onboarding Strip (when wallet owns < 5 zombies)
    var onboardingHtml = "";
    if (ctrl.ownedZombies.length < 5) {
      onboardingHtml =
        '<div class="battle-onboarding-strip">' +
          '<div class="battle-onboarding-info">' +
            '<strong>Need 5 Zombies for 5v5 Battle</strong>' +
            '<span>You own <b>' + ctrl.ownedZombies.length + ' / 5</b> zombies · Free Mints Remaining: <b>' + freeRem + ' / 5</b></span>' +
          '</div>' +
          '<div class="battle-onboarding-actions">' +
            (freeRem > 0
              ? '<button class="btn btn-primary" data-action="mint-starter-squad">Mint Starter Squad (Gas Only, 1 Tx)</button>'
              : '') +
            '<button class="btn btn-outline" data-action="goto-marketplace">Browse Marketplace</button>' +
          '</div>' +
        '</div>';
    }

    // 2. Selected 5-Slot Squad Tray + Class Comp Summary
    var compCounts = [0, 0, 0];
    var slotsHtml = "";
    for (var s = 0; s < 5; s++) {
      var sid = ctrl.selectedSquadIds[s];
      var z = sid !== undefined ? ctrl.ownedZombies.find(function (item) { return item.id === sid; }) : null;
      if (z) {
        compCounts[z.profile.classId]++;
        slotsHtml +=
          '<div class="squad-slot filled" data-action="toggle-squad" data-zombie-id="' + z.id + '" title="Click to remove">' +
            '<canvas id="lobby-slot-' + z.id + '" width="44" height="44"></canvas>' +
            '<div class="squad-slot-info">' +
              '<span class="squad-slot-name">' + escapeHtml(z.name) + '</span>' +
              '<span class="squad-slot-meta"><span class="class-pill ' + formatClassClass(z.profile.classId) + '">' + formatClassIcon(z.profile.classId) + '</span> Lv ' + z.level + '</span>' +
            '</div>' +
          '</div>';
      } else {
        slotsHtml += '<div class="squad-slot empty"><span>Slot ' + (s + 1) + '</span></div>';
      }
    }

    var compParts = [];
    if (compCounts[1]) compParts.push(compCounts[1] + " Tank");
    if (compCounts[0]) compParts.push(compCounts[0] + " Scout");
    if (compCounts[2]) compParts.push(compCounts[2] + " Support");
    var compSummary = compParts.length > 0 ? compParts.join(" · ") : "No zombies selected";

    // 3. Owned Zombie Selectable Roster
    var rosterHtml = "";
    if (ctrl.lobbyLoading) {
      rosterHtml = '<div class="empty-panel"><p>Loading your zombie roster...</p></div>';
    } else if (ctrl.ownedZombies.length === 0) {
      rosterHtml = '<div class="empty-panel"><p>No zombies found. Mint your free starter squad above!</p></div>';
    } else {
      rosterHtml = ctrl.ownedZombies.map(function (z) {
        var isSelected = ctrl.selectedSquadIds.indexOf(z.id) !== -1;
        var ready = isZombieReadyForBattle(z, nowSec);
        var disabledReason = "";
        var statusBadge = '<span class="lobby-status ready">Ready</span>';
        if (z.locked) {
          disabledReason = "In Battle";
          statusBadge = '<span class="lobby-status locked">In Battle</span>';
        } else if (z.listed) {
          disabledReason = "Listed on Marketplace";
          statusBadge = '<span class="lobby-status listed">Listed</span>';
        } else if (z.readyTime > nowSec) {
          var diff = z.readyTime - nowSec;
          disabledReason = "On Cooldown";
          statusBadge = '<span class="lobby-status cooldown" data-cooldown-ready="' + z.readyTime + '">' + diff + 's cooldown</span>';
        }

        var fullLock = (!isSelected && (ctrl.selectedSquadIds.length >= 5 || !ready));
        return (
          '<div class="lobby-unit-card ' + (isSelected ? "selected " : "") + (!ready ? "unavailable " : "") + (fullLock ? "dimmed" : "") + '" ' +
            (ready ? ('data-action="toggle-squad" data-zombie-id="' + z.id + '"') : '') +
            ' title="' + escapeHtml(disabledReason || "Click to toggle in 5v5 squad") + '">' +
            '<div class="lobby-unit-top">' +
              '<canvas id="lobby-owned-' + z.id + '" width="48" height="48"></canvas>' +
              '<div class="lobby-unit-head">' +
                '<div class="lobby-unit-title"><strong>' + escapeHtml(z.name) + '</strong><span>#' + z.id + ' · Lv ' + z.level + '</span></div>' +
                '<div class="lobby-unit-pills">' +
                  '<span class="class-pill ' + formatClassClass(z.profile.classId) + '">' + escapeHtml(z.profile.className) + '</span>' +
                  '<span class="trait-pill" title="' + escapeHtml(z.profile.trait.name + ': ' + z.profile.trait.label) + '">' + escapeHtml(z.profile.trait.name) + ' · ' + escapeHtml(z.profile.trait.label) + '</span>' +
                  statusBadge +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="mini-stat-strip">' +
              '<span>HP <b>' + z.profile.maxHp + '</b></span>' +
              '<span>ATK <b>' + z.profile.atk + '</b></span>' +
              '<span>DEF <b>' + z.profile.def + '</b></span>' +
              '<span>EN <b>' + z.profile.maxEn + '</b></span>' +
              '<span>MOV <b>' + z.profile.mov + '</b></span>' +
            '</div>' +
            '<div class="skill-chip-row">' + renderMiniSkillChips(z.profile.skills) + '</div>' +
          '</div>'
        );
      }).join("");
    }

    // 4. Right Column: Opponent Selector (AI Presets vs Wallet PvP)
    var oppPanelHtml = "";
    var oppReady = false;
    var ctaOppLabel = "";

    if (ctrl.opponentTab === "presets") {
      var presetCards = ctrl.presets.map(function (p) {
        var xp = getTierXpInfo(p.tier);
        var active = p.presetId === ctrl.selectedPresetId;
        var minLv = Math.min.apply(null, p.units.map(function (u) { return u.level; }));
        var maxLv = Math.max.apply(null, p.units.map(function (u) { return u.level; }));
        return (
          '<button class="preset-tier-card ' + (active ? "selected" : "") + '" data-action="select-preset" data-preset-id="' + p.presetId + '">' +
            '<div class="preset-tier-top">' +
              '<span class="preset-tier-tag">Tier ' + p.tier + '</span>' +
              '<span class="preset-xp-tag">' + xp.winXp + ' / ' + xp.lossXp + ' XP</span>' +
            '</div>' +
            '<div class="preset-tier-name">' + escapeHtml(p.name) + '</div>' +
            '<div class="preset-tier-sub">Lv ' + minLv + '–' + maxLv + ' · 5v5 AI Squad</div>' +
          '</button>'
        );
      }).join("");

      var selPreset = ctrl.presets.find(function (p) { return p.presetId === ctrl.selectedPresetId; });
      if (selPreset && selPreset.units.length === 5) {
        oppReady = true;
        ctaOppLabel = selPreset.name;
      }

      var previewUnits = selPreset ? selPreset.units.map(function (u) {
        return (
          '<div class="opp-preview-row">' +
            '<canvas id="lobby-preset-u-' + u.id + '" width="44" height="44"></canvas>' +
            '<div class="opp-preview-info">' +
              '<div class="opp-preview-head">' +
                '<strong>' + escapeHtml(u.name) + '</strong>' +
                '<span>Lv ' + u.level + '</span>' +
                '<span class="class-pill ' + formatClassClass(u.profile.classId) + '">' + escapeHtml(u.profile.className) + '</span>' +
                '<span class="trait-pill">' + escapeHtml(u.profile.trait.name) + ' (' + escapeHtml(u.profile.trait.label) + ')</span>' +
              '</div>' +
              '<div class="skill-chip-row">' + renderMiniSkillChips(u.profile.skills) + '</div>' +
            '</div>' +
          '</div>'
        );
      }).join("") : '<div class="empty-panel"><p>No seeded AI presets found on chain.</p></div>';

      oppPanelHtml =
        '<div class="preset-tier-grid">' + presetCards + '</div>' +
        '<div class="opp-preview-box">' +
          '<div class="opp-preview-title">Enemy Squad Preview' + (selPreset ? (' — ' + escapeHtml(selPreset.name)) : '') + '</div>' +
          previewUnits +
        '</div>';
    } else {
      // Wallet PvP sub-tab
      var quickOpts = '<option value="">-- Quick-pick opponent wallet --</option>' +
        ctrl.discoveredWallets.map(function (w) {
          var sel = ctrl.walletPvpAddress && w.address.toLowerCase() === ctrl.walletPvpAddress.toLowerCase() ? " selected" : "";
          return '<option value="' + escapeHtml(w.address) + '"' + sel + '>' + escapeHtml(w.label) + '</option>';
        }).join("");

      var selOppUnits = ctrl.selectedOppIds.map(function (id) {
        return ctrl.walletPvpZombies.find(function (z) { return z.id === id; });
      }).filter(Boolean);

      var bracketHtml = "";
      if (selOppUnits.length === 5) {
        oppReady = true;
        ctaOppLabel = "Wallet " + shortAddr(ctrl.walletPvpAddress);
        var tierCalc = computeWalletPvpTier(selOppUnits.map(function (z) { return z.level; }));
        bracketHtml =
          '<div class="pvp-bracket-banner">' +
            '<span>Avg Opponent Level: <b>Lv ' + tierCalc.avgLevel + '</b></span>' +
            '<span>Bracket: <b>' + tierCalc.xp.label + '</b> (' + tierCalc.xp.winXp + ' Win / ' + tierCalc.xp.lossXp + ' Loss XP)</span>' +
          '</div>';
      }

      var oppListHtml = "";
      if (ctrl.walletPvpZombies.length > 0) {
        oppListHtml =
          '<div class="pvp-roster-head">' +
            '<span>Select 5 Defending Zombies (' + ctrl.selectedOppIds.length + '/5)</span>' +
            '<button class="btn btn-outline btn-sm" data-action="autopick-opp">Auto-Pick Top 5</button>' +
          '</div>' +
          '<div class="pvp-opp-list">' +
            ctrl.walletPvpZombies.map(function (u) {
              var picked = ctrl.selectedOppIds.indexOf(u.id) !== -1;
              return (
                '<div class="opp-preview-row selectable ' + (picked ? "selected" : "") + '" data-action="toggle-opp" data-zombie-id="' + u.id + '">' +
                  '<canvas id="lobby-pvp-u-' + u.id + '" width="44" height="44"></canvas>' +
                  '<div class="opp-preview-info">' +
                    '<div class="opp-preview-head">' +
                      '<strong>' + escapeHtml(u.name) + ' #' + u.id + '</strong>' +
                      '<span>Lv ' + u.level + '</span>' +
                      '<span class="class-pill ' + formatClassClass(u.profile.classId) + '">' + escapeHtml(u.profile.className) + '</span>' +
                      '<span class="trait-pill">' + escapeHtml(u.profile.trait.name) + '</span>' +
                    '</div>' +
                    '<div class="skill-chip-row">' + renderMiniSkillChips(u.profile.skills) + '</div>' +
                  '</div>' +
                '</div>'
              );
            }).join("") +
          '</div>';
      } else {
        oppListHtml = '<div class="empty-panel compact"><p>Choose a wallet above or paste any opponent address owning 5+ zombies. Async PvP never locks or penalizes the defending wallet.</p></div>';
      }

      oppPanelHtml =
        '<div class="pvp-loader-box">' +
          '<select id="pvpQuickWallet" data-action="pvp-quick-select">' + quickOpts + '</select>' +
          '<div class="inline-form">' +
            '<input type="text" id="pvpWalletInput" value="' + escapeHtml(ctrl.walletPvpAddress) + '" placeholder="0x... opponent wallet address" />' +
            '<button class="btn btn-secondary" data-action="load-pvp-wallet">Load Squad</button>' +
          '</div>' +
        '</div>' +
        bracketHtml +
        oppListHtml;
    }

    var canStart = ctrl.selectedSquadIds.length === 5 && oppReady;

    return (
      '<div class="battle-lobby">' +
        onboardingHtml +
        '<div class="battle-lobby-grid">' +
          '<div class="battle-panel">' +
            '<div class="battle-panel-head">' +
              '<div><h3>Your 5-Zombie Squad (' + ctrl.selectedSquadIds.length + '/5)</h3><span class="battle-comp-summary">' + escapeHtml(compSummary) + '</span></div>' +
              '<div class="toolbar-group">' +
                '<button class="btn btn-secondary btn-sm" data-action="autopick-squad">Auto-Pick Ready 5</button>' +
                '<button class="btn btn-outline btn-sm" data-action="clear-squad">Clear</button>' +
              '</div>' +
            '</div>' +
            '<div class="squad-tray">' + slotsHtml + '</div>' +
            '<div class="lobby-roster-grid">' + rosterHtml + '</div>' +
          '</div>' +
          '<div class="battle-panel">' +
            '<div class="battle-panel-head">' +
              '<h3>Select 5v5 Opponent</h3>' +
              '<div class="subtab-group">' +
                '<button class="subtab-btn ' + (ctrl.opponentTab === "presets" ? "active" : "") + '" data-action="opp-tab" data-tab="presets">AI Presets (4 Tiers)</button>' +
                '<button class="subtab-btn ' + (ctrl.opponentTab === "wallet" ? "active" : "") + '" data-action="opp-tab" data-tab="wallet">Wallet PvP</button>' +
              '</div>' +
            '</div>' +
            oppPanelHtml +
          '</div>' +
        '</div>' +
        '<div class="battle-cta-bar">' +
          '<div class="battle-cta-summary">' +
            '<strong>' + (canStart ? ('Ready: 5v5 vs ' + escapeHtml(ctaOppLabel)) : 'Select 5 ready zombies & a 5v5 opponent to begin') + '</strong>' +
            '<span>Free gas-only battle · 2 transactions total (Start + Claim XP) · First to 250 Soul Essence wins</span>' +
          '</div>' +
          '<button class="btn btn-primary btn-lg" data-action="start-battle" ' + (canStart ? "" : "disabled") + '>Start 5v5 Battle (Gas Only)</button>' +
        '</div>' +
      '</div>'
    );
  }

  function renderEssenceRaceBarHtml(state) {
    var m = computeEssenceBarMetrics(state);
    var wellBonus = BE.getWellControlBonus(state.round);
    var wellsPills = m.wells.map(function (w) {
      var lbl = w.id === "CENTER" ? "C" : w.id;
      var ownerTxt = w.controller === "player" ? "YOU" : (w.controller === "enemy" ? "ENEMY" : "NEUTRAL");
      return '<span class="well-pill well-' + w.controller + '" title="' + w.name + ' (' + w.playerCount + ' You vs ' + w.enemyCount + ' Enemy)">' +
        lbl + ': ' + ownerTxt +
      '</span>';
    }).join("");

    var readyCount = state.units.filter(function (u) {
      return u.team === "player" && u.state === "alive" && (!u.hasMoved || !u.hasActed);
    }).length;
    var alivePlayerCount = state.units.filter(function (u) { return u.team === "player" && u.state === "alive"; }).length;
    var undoDepth = (state.phase === "combat" && state.activeTeam === "player" && !ctrl.animating) ? BE.getUndoDepth(state) : 0;
    var canUndo = undoDepth > 0;
    var isPlayerTurn = state.phase === "combat" && state.activeTeam === "player" && !ctrl.animating;
    var allDonePulse = isPlayerTurn && readyCount === 0;

    return (
      '<div class="essence-hud">' +
        '<div class="essence-readouts">' +
          '<div class="essence-readout player">' +
            '<span class="team-tag">YOU</span>' +
            '<strong>' + m.playerScore + '</strong>' +
            '<span class="proj-delta">(+' + m.playerTick + ')</span>' +
          '</div>' +
          '<div class="essence-center-label ' + (m.anyLethal ? "lethal-pulse" : "") + '" title="' + (m.anyLethal ? "Projected next scoring tick reaches 250 Victory!" : "Current round and Soul Well control bonus") + '">' +
            (m.anyLethal ? ('⚡ LETHAL · R' + state.round + ' (+' + wellBonus + '/Well)') : ('Round ' + state.round + ' · +' + wellBonus + '/Well')) +
          '</div>' +
          '<div class="essence-readout enemy">' +
            '<span class="proj-delta">(+' + m.enemyTick + ')</span>' +
            '<strong>' + m.enemyScore + '</strong>' +
            '<span class="team-tag">ENEMY</span>' +
          '</div>' +
        '</div>' +
        '<div class="essence-race-track">' +
          '<div class="race-half race-left">' +
            '<div class="race-fill player-solid" style="width:' + m.playerSolidPct + '%;"></div>' +
            '<div class="race-fill player-proj" style="left:' + m.playerSolidPct + '%;width:' + m.playerProjPct + '%;"></div>' +
          '</div>' +
          '<div class="race-midpoint ' + (m.anyLethal ? "lethal-pulse" : "") + '" title="First to 250 Soul Essence wins"><span>250</span></div>' +
          '<div class="race-half race-right">' +
            '<div class="race-fill enemy-solid" style="width:' + m.enemySolidPct + '%;"></div>' +
            '<div class="race-fill enemy-proj" style="right:' + m.enemySolidPct + '%;width:' + m.enemyProjPct + '%;"></div>' +
          '</div>' +
        '</div>' +
        '<div class="combat-subbar">' +
          '<div class="combat-meta-group">' +
            '<div class="well-pill-group">' + wellsPills + '</div>' +
          '</div>' +
          '<div class="combat-controls-group">' +
            '<span class="turn-indicator ' + (state.activeTeam === "player" ? "turn-player" : "turn-enemy") + '">' +
              (state.activeTeam === "player"
                ? ('PLAYER (' + readyCount + '/' + alivePlayerCount + ' Ready)')
                : 'ENEMY AI...') +
            '</span>' +
            '<button class="btn btn-outline btn-sm" data-action="undo-move" ' + (canUndo ? "" : "disabled") + ' title="' + (canUndo ? ('Undo last action — ' + undoDepth + ' step(s) back to start of turn (Z / Ctrl+Z)') : 'Undo moves, skills, or waits back to start of turn (Z / Ctrl+Z)') + '">Undo (Z)' + (canUndo ? (' · ' + undoDepth) : '') + '</button>' +
            '<button class="btn btn-outline btn-sm" data-action="toggle-speed" title="Toggle Enemy AI playback speed">AI Speed: ' + ctrl.aiSpeed + '×</button>' +
            '<button class="btn btn-primary btn-sm ' + (allDonePulse ? "endturn-ready" : "") + '" data-action="end-turn" ' + (isPlayerTurn ? "" : "disabled") + '>End Turn</button>' +
            '<button class="btn btn-danger btn-sm" data-action="ask-abandon">Abandon</button>' +
          '</div>' +
        '</div>' +
        (ctrl.abandonConfirmOpen
          ? '<div class="abandon-confirm-bar">' +
              '<span>Abandon Battle #' + state.battleId + '? Your squad unlocks with a 60s cooldown and 1 recorded loss (0 XP).</span>' +
              '<div>' +
                '<button class="btn btn-danger btn-sm" data-action="confirm-abandon" data-battle-id="' + state.battleId + '">Confirm Abandon</button> ' +
                '<button class="btn btn-outline btn-sm" data-action="cancel-abandon">Cancel</button>' +
              '</div>' +
            '</div>'
          : '') +
      '</div>'
    );
  }

  function renderUnitInspectorHtml(state) {
    var unit = getInspectorUnit(state);
    if (!unit) return '<div class="inspector-empty">Hover any unit to inspect stats &amp; skills.<br/>Click an enemy to view its movement range.</div>';

    var effAtk = BE.getEffectiveAtk(unit);
    var effDef = BE.getEffectiveDef(unit);
    var effMov = BE.getEffectiveMov(unit);
    var trait = BE.TRAITS[unit.traitId];
    var hpPct = unit.maxHp > 0 ? Math.round((unit.hp / unit.maxHp) * 100) : 0;
    var enPct = unit.maxEn > 0 ? Math.round((unit.en / unit.maxEn) * 100) : 0;
    var enRegen = BE.getEnRegen(unit.maxEn);

    var statusKeys = Object.keys(unit.statuses || {});
    var statusesHtml = "";
    if (unit.state === "gravestone") {
      statusesHtml = '<span class="status-tag debuff">GRAVESTONE · Respawns in ' + unit.respawnTimer + ' turn(s)</span>';
    } else if (statusKeys.length === 0) {
      statusesHtml = '<span class="status-tag none">No active statuses</span>';
    } else {
      statusesHtml = statusKeys.map(function (k) {
        var meta = STATUS_LABELS[k] || { name: k, isDebuff: false };
        var st = unit.statuses[k];
        var extra = st.pct ? (" " + (meta.isDebuff ? "-" : "+") + st.pct + "%") : "";
        return '<span class="status-tag ' + (meta.isDebuff ? "debuff" : "buff") + '">' +
          escapeHtml(meta.name) + (k === "weaken" || k === "atkUp" ? extra : "") + ' (' + st.turns + 't)' +
        '</span>';
      }).join("");
    }

    var skillsHtml = unit.skillIds.map(function (sid) {
      var sk = BE.SKILLS[sid];
      if (!sk) return "";
      return (
        '<div class="inspector-skill-item" title="' + escapeHtml(sk.description) + '">' +
          '<div class="inspector-skill-head"><strong>' + escapeHtml(sk.name) + '</strong><span>' + sk.cost + ' EN</span></div>' +
          '<div class="inspector-skill-desc">' + escapeHtml(sk.description) + '</div>' +
        '</div>'
      );
    }).join("");

    return (
      '<div class="inspector-content">' +
        '<div class="inspector-top">' +
          '<canvas id="inspectorUnitCanvas" width="52" height="52"></canvas>' +
          '<div class="inspector-ident">' +
            '<div class="inspector-name">' + escapeHtml(unit.name) + ' <span>#' + unit.zombieId + '</span></div>' +
            '<div class="inspector-badges">' +
              '<span class="faction-badge ' + unit.team + '">' + (unit.team === "player" ? "YOU" : "ENEMY") + '</span>' +
              '<span class="class-pill ' + formatClassClass(unit.classId) + '">' + escapeHtml(unit.className) + '</span>' +
              '<span class="lv-tag">Lv ' + unit.level + '</span>' +
            '</div>' +
            '<div class="inspector-trait">' + escapeHtml(trait.name) + ' · ' + escapeHtml(trait.label) + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="inspector-bars">' +
          '<div class="bar-row">' +
            '<div class="bar-labels"><span>HP</span><span>' + unit.hp + ' / ' + unit.maxHp + '</span></div>' +
            '<div class="bar-track"><div class="bar-fill ' + (unit.team === "player" ? "hp-player" : "hp-enemy") + '" style="width:' + hpPct + '%;"></div></div>' +
          '</div>' +
          '<div class="bar-row">' +
            '<div class="bar-labels"><span>EN (+' + enRegen + '/t)</span><span>' + unit.en + ' / ' + unit.maxEn + '</span></div>' +
            '<div class="bar-track"><div class="bar-fill en-gold" style="width:' + enPct + '%;"></div></div>' +
          '</div>' +
        '</div>' +
        '<div class="inspector-stats-row">' +
          '<span>ATK <b>' + (effAtk !== unit.atk ? (unit.atk + '→' + effAtk) : unit.atk) + '</b></span>' +
          '<span>DEF <b>' + (effDef !== unit.def ? (unit.def + '→' + effDef) : unit.def) + '</b></span>' +
          '<span>MOV <b>' + (effMov !== unit.mov ? (unit.mov + '→' + effMov) : unit.mov) + '</b></span>' +
        '</div>' +
        '<div class="inspector-statuses">' + statusesHtml + '</div>' +
        '<div class="inspector-skills">' + skillsHtml + '</div>' +
      '</div>'
    );
  }

  function renderCombatLogHtml() {
    if (ctrl.combatLog.length === 0) {
      return '<div class="log-entry system">Battle log initialized.</div>';
    }
    return ctrl.combatLog.map(function (entry) {
      var prefix = entry.round > 0 ? ('<b>R' + entry.round + ':</b> ') : '';
      return '<div class="log-entry ' + entry.tone + '">' + prefix + escapeHtml(entry.text) + '</div>';
    }).join("");
  }

  function renderSkillDockHtml(state) {
    var unit = getSelectedUnit();
    if (!unit || unit.team !== "player" || unit.state !== "alive") {
      var inspEnemy = getInspectedEnemy();
      var dockLabel = inspEnemy
        ? ('Inspecting Enemy: <strong>' + escapeHtml(inspEnemy.name) + '</strong> (MOV ' + BE.getEffectiveMov(inspEnemy) + ') — click a cyan unit to act or empty tile to clear')
        : 'No Player Zombie Selected — click any cyan unit on the board (or press Tab)';
      var defaultPreview = inspEnemy
        ? (inspEnemy.name + ' movement range highlighted in crimson.')
        : 'Click a ready player zombie to move/cast, or click an enemy to inspect its movement range.';
      return (
        '<div class="skill-dock-top">' +
          '<span class="dock-unit-label">' + dockLabel + '</span>' +
        '</div>' +
        '<div id="battlePreviewLine" class="dock-preview-line">' + escapeHtml(ctrl.livePreviewText || defaultPreview) + '</div>'
      );
    }

    var isTurn = state.phase === "combat" && state.activeTeam === "player" && !ctrl.animating;
    var skillIds = ["basic_attack"].concat(unit.skillIds);
    var usableSkillCount = 0;
    var btnsHtml = skillIds.map(function (sid, idx) {
      var sk = BE.SKILLS[sid];
      var armed = ctrl.armedSkillId === sid;
      var hasEn = unit.en >= sk.cost;
      var targets = (!unit.hasActed && hasEn && isTurn) ? BE.getValidSkillTargets(state, unit, sid) : [];
      var disabled = !isTurn || unit.hasActed || !hasEn || targets.length === 0;
      if (!disabled) usableSkillCount++;
      var reason = "";
      if (unit.hasActed) reason = "Already acted this turn";
      else if (!hasEn) reason = "Need " + sk.cost + " EN (have " + unit.en + ")";
      else if (targets.length === 0) reason = "No valid targets in range";

      return (
        '<button class="skill-dock-btn slot-' + sk.slot + (armed ? " armed" : "") + '" ' +
          'data-action="arm-skill" data-skill-id="' + sk.id + '" ' +
          (disabled ? "disabled" : "") +
          ' title="' + escapeHtml(buildSkillTooltip(sk) + (reason ? (" [" + reason + "]") : "")) + '">' +
          '<span class="dock-hotkey">' + (idx + 1) + '</span>' +
          '<span class="dock-sk-name">' + escapeHtml(sk.name) + '</span>' +
          '<span class="dock-sk-cost">' + sk.cost + ' EN</span>' +
        '</button>'
      );
    }).join("");

    var canWait = isTurn && (!unit.hasMoved || !unit.hasActed);
    var highlightWait = canWait && unit.hasMoved && usableSkillCount === 0;

    return (
      '<div class="skill-dock-top">' +
        '<div class="dock-unit-label">' +
          '<strong>' + escapeHtml(unit.name) + '</strong>' +
          '<span class="dock-en-pill" title="Available Energy for skills">EN ' + unit.en + '/' + unit.maxEn + '</span>' +
        '</div>' +
        '<div class="skill-dock-buttons">' +
          btnsHtml +
          '<button class="btn ' + (highlightWait ? "btn-secondary" : "btn-outline") + ' btn-sm" data-action="wait-unit" ' + (canWait ? "" : "disabled") + ' title="End this zombie\'s turn (W)">Wait (W)</button>' +
        '</div>' +
      '</div>' +
      '<div id="battlePreviewLine" class="dock-preview-line">' + escapeHtml(ctrl.livePreviewText) + '</div>'
    );
  }

  function renderDeployDockHtml(state) {
    var pUnits = state.units.filter(function (u) { return u.team === "player"; });
    var placedCount = pUnits.filter(function (u) { return BE.inBounds(u.x, u.y); }).length;

    var cards = pUnits.map(function (u) {
      var placed = BE.inBounds(u.x, u.y);
      var sel = ctrl.deploySelectedUnitId === u.unitId;
      return (
        '<button class="deploy-unit-btn ' + (sel ? "selected " : "") + (placed ? "placed" : "unplaced") + '" data-action="select-deploy" data-unit-id="' + u.unitId + '">' +
          '<canvas id="deploy-tray-' + u.unitId + '" width="40" height="40"></canvas>' +
          '<div class="deploy-unit-meta">' +
            '<strong>' + escapeHtml(u.name) + '</strong>' +
            '<span><span class="class-pill ' + formatClassClass(u.classId) + '">' + formatClassIcon(u.classId) + '</span> ' +
              (placed ? ('(' + u.x + ',' + u.y + ')') : 'Click zone to place') +
            '</span>' +
          '</div>' +
        '</button>'
      );
    }).join("");

    return (
      '<div class="deploy-dock">' +
        '<div class="deploy-dock-head">' +
          '<span>Counter-Deploy Your 5 Zombies in Blue Zone (x: 0–2) · Placed: <b>' + placedCount + ' / 5</b></span>' +
          '<div class="toolbar-group">' +
            '<button class="btn btn-secondary btn-sm" data-action="auto-deploy">Auto-Deploy</button>' +
            '<button class="btn btn-outline btn-sm" data-action="clear-deploy">Clear</button>' +
            '<button class="btn btn-primary" data-action="begin-battle" ' + (placedCount === 5 ? "" : "disabled") + '>Begin Battle</button>' +
          '</div>' +
        '</div>' +
        '<div class="deploy-tray-row">' + cards + '</div>' +
      '</div>'
    );
  }

  function renderDeployOrCombatShell() {
    var st = ctrl.battleState;
    if (!st) return "";
    var isDeploy = ctrl.view === "DEPLOY";

    var enemyRangeTxt = BE ? (BE.ENEMY_DEPLOY_ZONE.minX + "–" + BE.ENEMY_DEPLOY_ZONE.maxX) : "18–20";
    var topBar = isDeploy
      ? ('<div class="deploy-header-bar">' +
          '<div>' +
            '<span class="badge-inline">DEPLOYMENT</span>' +
            '<strong>Battle #' + st.battleId + ' vs ' + escapeHtml(ctrl.opponentMeta ? ctrl.opponentMeta.name : "Enemy") + '</strong>' +
            '<span class="deploy-hint">Hover any unit to inspect skills · click an enemy (x: ' + enemyRangeTxt + ') to view Turn-1 movement range.</span>' +
          '</div>' +
          '<button class="btn btn-danger btn-sm" data-action="ask-abandon">Abandon</button>' +
        '</div>' +
        (ctrl.abandonConfirmOpen
          ? '<div class="abandon-confirm-bar">' +
              '<span>Abandon Battle #' + st.battleId + '? Your squad unlocks with a 60s cooldown and 1 recorded loss (0 XP).</span>' +
              '<div>' +
                '<button class="btn btn-danger btn-sm" data-action="confirm-abandon" data-battle-id="' + st.battleId + '">Confirm Abandon</button> ' +
                '<button class="btn btn-outline btn-sm" data-action="cancel-abandon">Cancel</button>' +
              '</div>' +
            '</div>'
          : ''))
      : renderEssenceRaceBarHtml(st);

    var bottomDock = isDeploy ? renderDeployDockHtml(st) : renderSkillDockHtml(st);

    return (
      '<div class="battle-arena-shell">' +
        '<div id="battleTopHud">' + topBar + '</div>' +
        '<div class="battle-stage-grid">' +
          '<div class="battle-canvas-column">' +
            '<div class="battle-canvas-wrap">' +
              '<canvas id="battleCanvas" width="' + (BR ? BR.CANVAS_WIDTH : 1008) + '" height="' + (BR ? BR.CANVAS_HEIGHT : 624) + '"></canvas>' +
            '</div>' +
            '<div id="battleBottomDock" class="battle-bottom-dock">' + bottomDock + '</div>' +
          '</div>' +
          '<aside class="battle-sidebar">' +
            '<div class="battle-sidebar-inner">' +
              '<div class="battle-sidebar-card inspector-card">' +
                '<div class="sidebar-card-title">UNIT INSPECTOR</div>' +
                '<div id="battleUnitInspector">' + renderUnitInspectorHtml(st) + '</div>' +
              '</div>' +
              '<div class="battle-sidebar-card log-card">' +
                '<div class="sidebar-card-title">COMBAT LOG</div>' +
                '<div id="battleCombatLog" class="combat-log-list">' + renderCombatLogHtml() + '</div>' +
              '</div>' +
            '</div>' +
          '</aside>' +
        '</div>' +
      '</div>'
    );
  }

  function renderSummaryView() {
    var st = ctrl.battleState;
    if (!st) return "";
    var won = st.winner === "player";
    var tierInfo = getTierXpInfo(ctrl.opponentMeta ? ctrl.opponentMeta.tier : 0);
    var estXp = won ? tierInfo.winXp : tierInfo.lossXp;
    var wells = BE.evaluateWells(st);

    var wellsSummary = wells.map(function (w) {
      var lbl = w.id === "CENTER" ? "Center" : w.id;
      var owner = w.controller === "player" ? "YOU" : (w.controller === "enemy" ? "ENEMY" : "NEUTRAL");
      return '<span class="well-pill well-' + w.controller + '">' + lbl + ': ' + owner + '</span>';
    }).join("");

    var pUnits = st.units.filter(function (u) { return u.team === "player"; });
    var squadRows = pUnits.map(function (u, idx) {
      var pre = ctrl.preBattleSquad.find(function (p) { return p.id === u.zombieId; }) || { level: u.level, xp: 0 };
      var post = ctrl.summarySettlement && ctrl.summarySettlement.afterSquad
        ? ctrl.summarySettlement.afterSquad.find(function (a) { return a.id === u.zombieId; })
        : null;

      var curLv = post ? post.level : pre.level;
      var curXp = post ? post.xp : pre.xp;
      var leveledUp = post && post.level > pre.level;
      var needXp = BE.xpForNextLevel(curLv);
      var preNeed = BE.xpForNextLevel(pre.level);
      var startPct = leveledUp ? 0 : (pre.level >= 20 ? 100 : (preNeed > 0 ? Math.min(100, Math.round((pre.xp / preNeed) * 100)) : 0));
      var targetPct = curLv >= 20 ? 100 : (needXp > 0 ? Math.min(100, Math.round((curXp / needXp) * 100)) : 0);
      var xpDisplay = curLv >= 20
        ? "LV 20 STAT CAP"
        : (post ? ("XP " + curXp + " / " + needXp) : ("XP " + pre.xp + " / " + preNeed + " (+" + estXp + " pending)"));

      return (
        '<div class="summary-unit-row ' + (leveledUp ? "leveled-up" : "") + '">' +
          '<canvas id="summary-u-' + u.zombieId + '" width="48" height="48"></canvas>' +
          '<div class="summary-unit-info">' +
            '<div class="summary-unit-head">' +
              '<strong>' + escapeHtml(u.name) + ' #' + u.zombieId + '</strong>' +
              '<span class="class-pill ' + formatClassClass(u.classId) + '">' + escapeHtml(u.className) + '</span>' +
              (leveledUp
                ? '<span class="levelup-badge">LEVEL UP! Lv ' + pre.level + ' → Lv ' + curLv + '</span>'
                : '<span class="lv-tag">Lv ' + curLv + '</span>') +
            '</div>' +
            '<div class="xp-bar-wrap">' +
              '<div class="xp-bar-track">' +
                '<div class="xp-bar-fill summary-xp-fill" style="width:' + (post ? startPct : startPct) + '%;" data-target-pct="' + targetPct + '"></div>' +
              '</div>' +
              '<span class="xp-bar-text">' + xpDisplay + '</span>' +
            '</div>' +
          '</div>' +
        '</div>'
      );
    }).join("");

    var actionBlock = ctrl.summarySettled
      ? ('<div class="summary-settled-banner">' +
          '<strong>Battle Recorded On-Chain! +' + (ctrl.summarySettlement ? ctrl.summarySettlement.xpAwarded : estXp) + ' XP Awarded</strong>' +
          '<span>60-second cooldown applied to your squad.</span>' +
        '</div>' +
        '<div class="summary-actions">' +
          '<button class="btn btn-primary" data-action="return-lobby">Play Again (Lobby)</button>' +
          '<button class="btn btn-outline" data-action="goto-my-zombies">View My Zombies</button>' +
        '</div>')
      : ('<div class="summary-actions">' +
          '<button class="btn btn-primary btn-lg" data-action="complete-battle">Record Battle &amp; Claim +' + estXp + ' XP</button>' +
        '</div>');

    return (
      '<div class="battle-summary-modal">' +
        '<div class="summary-banner ' + (won ? "victory" : "defeat") + '">' +
          '<div class="summary-verdict">' + (won ? "VICTORY!" : "DEFEAT") + '</div>' +
          '<div class="summary-subtitle">Battle #' + st.battleId + ' vs ' + escapeHtml(ctrl.opponentMeta ? ctrl.opponentMeta.name : "Enemy") + ' · ' + tierInfo.label + '</div>' +
        '</div>' +
        '<div class="summary-metrics-grid">' +
          '<div class="summary-metric"><span>Final Essence</span><strong><em class="cyan">' + st.scores.player + '</em> — <em class="crimson">' + st.scores.enemy + '</em></strong></div>' +
          '<div class="summary-metric"><span>Rounds / Turns</span><strong>R' + st.round + ' (' + st.turnsPlayed + ' turns)</strong></div>' +
          '<div class="summary-metric"><span>Final Soul Wells</span><div class="well-pill-group">' + wellsSummary + '</div></div>' +
        '</div>' +
        '<div class="summary-replay-box">' +
          '<span class="summary-replay-label">On-Chain Replay Commitment (keccak256)</span>' +
          '<div class="summary-replay-row">' +
            '<code id="summaryReplayHash">' + escapeHtml(ctrl.summaryReplayHash) + '</code>' +
            '<button class="btn btn-outline btn-sm" data-action="copy-replay">Copy Hash</button>' +
          '</div>' +
        '</div>' +
        '<div class="summary-squad-box">' +
          '<h4>Squad Progression (' + (won ? "Win" : "Loss") + ' Payout: +' + estXp + ' XP)</h4>' +
          squadRows +
        '</div>' +
        actionBlock +
      '</div>'
    );
  }

  // =========================================================================
  // DOM Rendering, Targeted Panel Updates & Shared Sprite Registration
  // =========================================================================

  function registerVisibleSpriteCanvases() {
    if (!BR || !BR.ZombieSpriteCache || !ctrl.rootEl) return;
    var cache = BR.ZombieSpriteCache;

    if (ctrl.view === "RECOVERY" && ctrl.recoveryInfo) {
      ctrl.recoveryInfo.playerUnits.forEach(function (z) { cache.registerCardCanvas("rec-p-" + z.id, z.dna); });
      ctrl.recoveryInfo.opponentUnits.forEach(function (z) { cache.registerCardCanvas("rec-e-" + z.id, z.dna, { facing: -1 }); });
    } else if (ctrl.view === "LOBBY") {
      ctrl.selectedSquadIds.forEach(function (id) {
        var z = ctrl.ownedZombies.find(function (item) { return item.id === id; });
        if (z) cache.registerCardCanvas("lobby-slot-" + z.id, z.dna);
      });
      ctrl.ownedZombies.forEach(function (z) { cache.registerCardCanvas("lobby-owned-" + z.id, z.dna); });
      if (ctrl.opponentTab === "presets") {
        var selP = ctrl.presets.find(function (p) { return p.presetId === ctrl.selectedPresetId; });
        if (selP) selP.units.forEach(function (u) { cache.registerCardCanvas("lobby-preset-u-" + u.id, u.dna, { facing: -1 }); });
      } else {
        ctrl.walletPvpZombies.forEach(function (u) { cache.registerCardCanvas("lobby-pvp-u-" + u.id, u.dna, { facing: -1 }); });
      }
    } else if ((ctrl.view === "DEPLOY" || ctrl.view === "COMBAT") && ctrl.battleState) {
      registerInspectorCanvas();
      if (ctrl.view === "DEPLOY") {
        ctrl.battleState.units.forEach(function (u) {
          if (u.team === "player") cache.registerCardCanvas("deploy-tray-" + u.unitId, u.dna);
        });
      }
    } else if (ctrl.view === "SUMMARY" && ctrl.battleState) {
      ctrl.battleState.units.forEach(function (u) {
        if (u.team === "player") cache.registerCardCanvas("summary-u-" + u.zombieId, u.dna);
      });
    }
  }

  function registerInspectorCanvas() {
    if (!BR || !BR.ZombieSpriteCache || !ctrl.battleState) return;
    var unit = getInspectorUnit(ctrl.battleState);
    if (unit) {
      BR.ZombieSpriteCache.registerCardCanvas("inspectorUnitCanvas", unit.dna, { facing: unit.team === "enemy" ? -1 : 1 });
    }
  }

  function renderUnitInspectorOnly() {
    if (!ctrl.rootEl || !ctrl.battleState) return;
    var el = ctrl.rootEl.querySelector("#battleUnitInspector");
    if (el) {
      el.innerHTML = renderUnitInspectorHtml(ctrl.battleState);
      registerInspectorCanvas();
    }
  }

  function updateBattlePanels() {
    if (!ctrl.rootEl || !ctrl.battleState) return;
    if (ctrl.view !== "DEPLOY" && ctrl.view !== "COMBAT") return;

    var topEl = ctrl.rootEl.querySelector("#battleTopHud");
    var dockEl = ctrl.rootEl.querySelector("#battleBottomDock");
    var inspEl = ctrl.rootEl.querySelector("#battleUnitInspector");
    var logEl = ctrl.rootEl.querySelector("#battleCombatLog");

    if (ctrl.view === "DEPLOY") {
      if (topEl) {
        var enemyRangeTxt = BE ? (BE.ENEMY_DEPLOY_ZONE.minX + "–" + BE.ENEMY_DEPLOY_ZONE.maxX) : "18–20";
        topEl.innerHTML =
          '<div class="deploy-header-bar">' +
            '<div>' +
              '<span class="badge-inline">DEPLOYMENT</span>' +
              '<strong>Battle #' + ctrl.battleState.battleId + ' vs ' + escapeHtml(ctrl.opponentMeta ? ctrl.opponentMeta.name : "Enemy") + '</strong>' +
              '<span class="deploy-hint">Hover any unit to inspect skills · click an enemy (x: ' + enemyRangeTxt + ') to view Turn-1 movement range.</span>' +
            '</div>' +
            '<button class="btn btn-danger btn-sm" data-action="ask-abandon">Abandon</button>' +
          '</div>' +
          (ctrl.abandonConfirmOpen
            ? '<div class="abandon-confirm-bar">' +
                '<span>Abandon Battle #' + ctrl.battleState.battleId + '? Your squad unlocks with a 60s cooldown and 1 recorded loss (0 XP).</span>' +
                '<div>' +
                  '<button class="btn btn-danger btn-sm" data-action="confirm-abandon" data-battle-id="' + ctrl.battleState.battleId + '">Confirm Abandon</button> ' +
                  '<button class="btn btn-outline btn-sm" data-action="cancel-abandon">Cancel</button>' +
                '</div>' +
              '</div>'
            : '');
      }
      if (dockEl) dockEl.innerHTML = renderDeployDockHtml(ctrl.battleState);
      if (ctrl.battleState) {
        ctrl.battleState.units.forEach(function (u) {
          if (u.team === "player" && BR && BR.ZombieSpriteCache) {
            BR.ZombieSpriteCache.registerCardCanvas("deploy-tray-" + u.unitId, u.dna);
          }
        });
      }
    } else {
      if (topEl) topEl.innerHTML = renderEssenceRaceBarHtml(ctrl.battleState);
      if (dockEl) dockEl.innerHTML = renderSkillDockHtml(ctrl.battleState);
    }

    if (inspEl) {
      inspEl.innerHTML = renderUnitInspectorHtml(ctrl.battleState);
      registerInspectorCanvas();
    }
    if (logEl) {
      logEl.innerHTML = renderCombatLogHtml();
      logEl.scrollTop = logEl.scrollHeight;
    }

    syncRendererOverlay();
  }

  function renderCurrentView() {
    if (!ctrl.rootEl) return;

    var html = "";
    if (ctrl.view === "DISCONNECTED") {
      destroyRenderer();
      html = renderDisconnectedView();
    } else if (ctrl.view === "RECOVERY") {
      destroyRenderer();
      html = renderRecoveryView();
    } else if (ctrl.view === "LOBBY") {
      destroyRenderer();
      html = renderLobbyView();
    } else if (ctrl.view === "DEPLOY" || ctrl.view === "COMBAT") {
      html = renderDeployOrCombatShell();
    } else if (ctrl.view === "SUMMARY") {
      destroyRenderer();
      html = renderSummaryView();
    }

    ctrl.rootEl.innerHTML = html;

    if (ctrl.view === "DEPLOY" || ctrl.view === "COMBAT") {
      mountBattleCanvas();
      var logEl = ctrl.rootEl.querySelector("#battleCombatLog");
      if (logEl) logEl.scrollTop = logEl.scrollHeight;
    }

    registerVisibleSpriteCanvases();
  }

  // =========================================================================
  // Delegated DOM Event Handler
  // =========================================================================

  function bindRootEvents() {
    if (!ctrl.rootEl || ctrl.rootEl.__battleUiBound) return;
    ctrl.rootEl.__battleUiBound = true;

    ctrl.rootEl.addEventListener("click", function (ev) {
      var target = ev.target && ev.target.closest ? ev.target.closest("[data-action]") : null;
      if (!target) return;
      var action = target.getAttribute("data-action");

      if (action === "resume-match") {
        resumeRecoveredMatch();
      } else if (action === "abandon-recovery") {
        abandonActiveBattle(Number(target.getAttribute("data-battle-id")), target);
      } else if (action === "mint-starter-squad") {
        mintStarterSquadFromLobby(target);
      } else if (action === "goto-marketplace") {
        if (typeof ctrl.onSwitchTab === "function") ctrl.onSwitchTab("marketplace");
      } else if (action === "goto-my-zombies") {
        if (typeof ctrl.onSwitchTab === "function") ctrl.onSwitchTab("my-zombies");
      } else if (action === "toggle-squad") {
        toggleSquadZombie(target.getAttribute("data-zombie-id"));
      } else if (action === "autopick-squad") {
        autoPickReadyFive();
      } else if (action === "clear-squad") {
        clearSelectedSquad();
      } else if (action === "opp-tab") {
        ctrl.opponentTab = target.getAttribute("data-tab") || "presets";
        renderCurrentView();
      } else if (action === "select-preset") {
        ctrl.selectedPresetId = Number(target.getAttribute("data-preset-id"));
        renderCurrentView();
      } else if (action === "load-pvp-wallet") {
        var inp = ctrl.rootEl.querySelector("#pvpWalletInput");
        loadWalletPvpSquad(inp ? inp.value : "");
      } else if (action === "toggle-opp") {
        toggleWalletOppZombie(target.getAttribute("data-zombie-id"));
      } else if (action === "autopick-opp") {
        autoPickTopFiveOpponent();
      } else if (action === "start-battle") {
        startBattleTransaction(target);
      } else if (action === "select-deploy") {
        selectDeployUnit(target.getAttribute("data-unit-id"));
      } else if (action === "auto-deploy") {
        autoDeployPlayerSquad();
      } else if (action === "clear-deploy") {
        clearPlayerDeploy();
      } else if (action === "begin-battle") {
        startCombatFromDeploy();
      } else if (action === "arm-skill") {
        armSkill(target.getAttribute("data-skill-id"));
      } else if (action === "wait-unit") {
        performWaitUnit();
      } else if (action === "undo-move") {
        performUndoMove();
      } else if (action === "toggle-speed") {
        toggleAiSpeed();
      } else if (action === "end-turn") {
        endPlayerTurn();
      } else if (action === "ask-abandon") {
        ctrl.abandonConfirmOpen = !ctrl.abandonConfirmOpen;
        updateBattlePanels();
      } else if (action === "cancel-abandon") {
        ctrl.abandonConfirmOpen = false;
        updateBattlePanels();
      } else if (action === "confirm-abandon") {
        abandonActiveBattle(Number(target.getAttribute("data-battle-id")), target);
      } else if (action === "complete-battle") {
        submitCompleteBattle(target);
      } else if (action === "copy-replay") {
        if (typeof navigator !== "undefined" && navigator.clipboard && ctrl.summaryReplayHash) {
          navigator.clipboard.writeText(ctrl.summaryReplayHash).then(function () {
            setStatusText("Copied replayHash to clipboard.");
          }).catch(function () {});
        }
      } else if (action === "return-lobby") {
        ctrl.battleState = null;
        ctrl.summarySettled = false;
        ctrl.summarySettlement = null;
        loadLobbyData();
      }
    });

    ctrl.rootEl.addEventListener("change", function (ev) {
      var target = ev.target;
      if (!target || target.getAttribute("data-action") !== "pvp-quick-select") return;
      var val = target.value;
      if (val) {
        var inp = ctrl.rootEl.querySelector("#pvpWalletInput");
        if (inp) inp.value = val;
        loadWalletPvpSquad(val);
      }
    });
  }

  // =========================================================================
  // Public Initialization & Tab Lifecycle Hooks
  // =========================================================================

  async function init(options) {
    options = options || {};
    ctrl.rootEl = options.rootEl || (typeof document !== "undefined" ? document.getElementById("battleArenaRoot") : null);
    ctrl.marketplace = options.marketplaceContract || null;
    ctrl.arena = options.arenaContract || null;
    ctrl.account = options.userAccount || null;
    ctrl.onGlobalRefresh = typeof options.onGlobalRefresh === "function" ? options.onGlobalRefresh : null;
    ctrl.onSwitchTab = typeof options.onSwitchTab === "function" ? options.onSwitchTab : null;

    bindRootEvents();
    attachKeyboardShortcuts();

    if (!ctrl.marketplace || !ctrl.arena || !ctrl.account) {
      ctrl.view = "DISCONNECTED";
      renderCurrentView();
      return false;
    }

    if (options.walletBridge) {
      ctrl.bridge = options.walletBridge;
    } else if (root && root.CryptoZombiesWalletBridge) {
      ctrl.bridge = new root.CryptoZombiesWalletBridge({
        provider: root.ethereum,
        web3: root.web3,
        expectedChainId: root.CRYPTOZOMBIES_GANACHE_CHAIN_ID === undefined ? null : root.CRYPTOZOMBIES_GANACHE_CHAIN_ID,
        onStatus: function (ev) { setStatusText(ev.message); }
      });
      try {
        await ctrl.bridge.connect();
        await ctrl.bridge.checkContract(ctrl.arena);
      } catch (err) {
        console.warn("BattleUI wallet bridge init warning:", err);
      }
    }

    ctrl.initialized = true;
    await checkActiveBattleAndRoute();
    return true;
  }

  function onTabActivated() {
    if (!ctrl.rootEl) {
      ctrl.rootEl = typeof document !== "undefined" ? document.getElementById("battleArenaRoot") : null;
      bindRootEvents();
    }
    if (!ctrl.initialized || !ctrl.arena || !ctrl.account) {
      ctrl.view = "DISCONNECTED";
      renderCurrentView();
      return;
    }
    // Preserve active in-memory match if user tabbed away and came right back
    if (ctrl.view === "DEPLOY" || ctrl.view === "COMBAT" || ctrl.view === "SUMMARY") {
      if (ctrl.renderer) ctrl.renderer.refreshTheme();
      return;
    }
    checkActiveBattleAndRoute();
  }

  function getViewState() {
    return {
      view: ctrl.view,
      battleState: ctrl.battleState,
      aiSpeed: ctrl.aiSpeed,
      selectedSquadIds: ctrl.selectedSquadIds.slice(),
      selectedUnitId: ctrl.selectedUnitId,
      inspectedEnemyId: ctrl.inspectedEnemyId,
      armedSkillId: ctrl.armedSkillId
    };
  }

  // =========================================================================
  // Public API Export
  // =========================================================================

  return {
    TIER_XP_TABLE: TIER_XP_TABLE,
    init: init,
    onTabActivated: onTabActivated,
    refresh: checkActiveBattleAndRoute,
    getViewState: getViewState,

    // Pure testable helpers
    getTierXpInfo: getTierXpInfo,
    computeWalletPvpTier: computeWalletPvpTier,
    computeEssenceBarMetrics: computeEssenceBarMetrics,
    buildPreviewSummaryText: buildPreviewSummaryText,
    computeVisualMovePath: computeVisualMovePath
  };
});
