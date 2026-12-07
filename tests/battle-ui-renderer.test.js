const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const BE = require("../battle-engine.js");
const BAI = require("../battle-ai.js");
const BR = require("../battle-renderer.js");
const BUI = require("../battle-ui.js");

function createMockCtx() {
  const calls = [];
  const noop = () => {};
  return {
    calls,
    imageSmoothingEnabled: true,
    globalCompositeOperation: "source-over",
    globalAlpha: 1,
    fillStyle: "#000",
    strokeStyle: "#000",
    lineWidth: 1,
    font: "12px monospace",
    textAlign: "left",
    textBaseline: "top",
    save: noop,
    restore: noop,
    translate: noop,
    scale: noop,
    rotate: noop,
    clearRect: noop,
    fillRect: (...a) => calls.push(["fillRect", a]),
    strokeRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    ellipse: noop,
    fill: noop,
    stroke: noop,
    setLineDash: noop,
    fillText: (...a) => calls.push(["fillText", a]),
    strokeText: noop,
    drawImage: (...a) => calls.push(["drawImage", a]),
    measureText: (txt) => ({ width: String(txt).length * 7 }),
    createRadialGradient: () => ({ addColorStop: noop })
  };
}

function createMockCanvas(w, h) {
  const ctx = createMockCtx();
  const width = w || 1008;
  const height = h || 624;
  return {
    width,
    height,
    isConnected: true,
    _ctx: ctx,
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
    addEventListener: () => {}
  };
}

test("index.html script load order, inline JS syntax, theme event, battle-wide, card upgrades, and zero Web Audio", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "style.css"), "utf8");
  const rendererSrc = fs.readFileSync(path.join(ROOT, "battle-renderer.js"), "utf8");
  const uiSrc = fs.readFileSync(path.join(ROOT, "battle-ui.js"), "utf8");

  // 1. Exact script load order from Section 7.1
  const expectedScripts = [
    "cryptozombies_abi.js",
    "wallet-bridge.js",
    "marketplace-adapter.js",
    "ammar-marketplace-ui.js",
    "battle-engine.js",
    "battle-ai.js",
    "battle-renderer.js",
    "battle-ui.js"
  ];
  let lastIdx = -1;
  for (const scriptName of expectedScripts) {
    const idx = html.indexOf(`<script src="${scriptName}"></script>`);
    assert.ok(idx > lastIdx, `Expected ${scriptName} in exact script load order`);
    lastIdx = idx;
  }

  // 2. Inline <script> in index.html parses cleanly with zero syntax errors
  const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scriptMatches.length >= 1, "Expected inline script in index.html");
  for (const m of scriptMatches) {
    assert.doesNotThrow(() => new vm.Script(m[1]), "Inline script in index.html must parse cleanly");
  }

  // 3. Zero Web Audio usage across Phase 3 files
  const audioPattern = /\b(AudioContext|webkitAudioContext|OscillatorNode|createOscillator|HTMLAudioElement)\b|<audio\b/i;
  assert.ok(!audioPattern.test(rendererSrc), "battle-renderer.js must be strictly visual (no Web Audio)");
  assert.ok(!audioPattern.test(uiSrc), "battle-ui.js must be strictly visual (no Web Audio)");
  assert.ok(!audioPattern.test(html), "index.html must be strictly visual (no Web Audio)");

  // 4. Required index.html & style.css hooks
  assert.match(css, /\.app-container\.battle-wide\s*\{[\s\S]*?max-width:\s*1360px/);
  assert.match(html, /classList\.toggle\(["']battle-wide["'],\s*tabId\s*===\s*["']battle["']\)/);
  assert.match(html, /new CustomEvent\(["']arena:themechange["']/);
  assert.match(html, /Level Up \(0\.001 ETH · Demo\)/);
  assert.match(html, /mintStarterSquad/);
  assert.match(html, /mintExtraZombie/);
  assert.match(html, /filterMarketplaceClass/);
  assert.match(html, /zombieXp/);
  assert.match(html, /zombieLocked/);
  assert.match(html, /In Battle/);
  // Preserved AmmarNFTIntegration hooks
  assert.match(html, /id="txStatus"/);
  assert.match(html, /id="price-\$\{numId\}"/);
  assert.match(html, /onclick="listZombieForSale\(\$\{numId\}\)"/);
  assert.match(html, /onclick="cancelListing\(\$\{numId\}\)"/);
  assert.match(html, /onclick="buyZombie\(\$\{item\.id\}, '\$\{item\.priceWei\}'\)"/);
});

test("BattleRenderer exports exact geometry, fixed semantic colors, extensible ANIM_MANIFEST, and SpriteController polish", () => {
  assert.equal(BR.TILE_SIZE, 48);
  assert.equal(BR.CANVAS_WIDTH, 1008);
  assert.equal(BR.CANVAS_HEIGHT, 624);
  assert.equal(BR.SPRITE_STRIP_W, 448);
  assert.equal(BR.SPRITE_FRAME_H, 64);
  assert.equal(BR.SPRITE_RENDER_SIZE, 56);

  assert.equal(BR.SEMANTIC_COLORS.player.fill, "#38bdf8");
  assert.equal(BR.SEMANTIC_COLORS.enemy.fill, "#f43f5e");
  assert.equal(BR.SEMANTIC_COLORS.neutral.fill, "#fbbf24");

  for (const stateKey of ["idle", "walk", "attack", "hurt", "ko"]) {
    assert.ok(BR.ANIM_MANIFEST[stateKey], `Missing ANIM_MANIFEST.${stateKey}`);
    assert.equal(BR.ANIM_MANIFEST[stateKey].sheet, "walk");
  }

  // SpriteController procedural animations (including timed looping walk completion!)
  const ctrl = new BR.SpriteController("P1", 0);
  let walkCompleted = false;
  ctrl.play("walk", { fromX: 1, fromY: 2, toX: 4, toY: 2, durationMs: 200 }, () => { walkCompleted = true; });
  const midWalk = ctrl.sample(ctrl.startedAt + 100, 4, 2);
  assert.ok(midWalk.tilePxX > 48 && midWalk.tilePxX < 192, "Walk slide should interpolate smoothly");
  assert.ok(midWalk.offsetY < 0, "Walk slide should have subtle hop arc");
  assert.equal(walkCompleted, false);

  // CRITICAL regression check: timed walk MUST resolve onComplete and return to idle (never stay stuck at 11 fps!)
  ctrl.sample(ctrl.startedAt + 210, 4, 2);
  assert.equal(walkCompleted, true, "Timed walk slide must resolve completion callback");
  assert.equal(ctrl.state, "idle", "Timed walk slide must return to idle after durationMs");

  let completed = false;
  ctrl.play("attack", { targetX: 5, targetY: 2, durationMs: 200 });
  const midAtk = ctrl.sample(ctrl.startedAt + 70, 4, 2);
  assert.ok(midAtk.offsetX > 0, "Attack should lunge toward target");

  ctrl.play("hurt", { durationMs: 200 });
  const midHurt = ctrl.sample(ctrl.startedAt + 40, 4, 2);
  assert.ok(midHurt.flashAlpha > 0, "Hurt should emit flash alpha");

  ctrl.play("ko", { durationMs: 200 }, () => { completed = true; });
  const midKo = ctrl.sample(ctrl.startedAt + 100, 4, 2);
  assert.ok(midKo.alpha < 1 && midKo.scaleY < 1, "KO should fade and crumble");
  ctrl.sample(ctrl.startedAt + 250, 4, 2);
  assert.equal(completed, true);
  assert.equal(ctrl.state, "idle", "Non-looping animation should return to idle");
});

test("BattleArenaRenderer renders deploy/combat frames, Soul Wells, gravestones, push previews, and VFX cleanly on mock Canvas", () => {
  const prevDoc = global.document;
  global.document = {
    body: {},
    createElement: () => createMockCanvas(912, 624),
    getElementById: () => null
  };
  try {
    const pSquad = [
      { id: 1, name: "P-Tank", dna: "1123456789011200", level: 5 },
      { id: 2, name: "P-Scout", dna: "3456789123451400", level: 5 },
      { id: 3, name: "P-Supp", dna: "5678912345671700", level: 5 },
      { id: 4, name: "P-Tank2", dna: "2345678912341000", level: 5 },
      { id: 5, name: "P-Scout2", dna: "4567891234561400", level: 5 }
    ];
    const eSquad = [
      { id: 6, name: "E-Tank", dna: "6789123456782100", level: 5 },
      { id: 7, name: "E-Scout", dna: "8912345678912600", level: 5 },
      { id: 8, name: "E-Supp", dna: "9123456789124300", level: 5 },
      { id: 9, name: "E-Tank2", dna: "7891234567894200", level: 5 },
      { id: 10, name: "E-Supp2", dna: "1928374655642800", level: 5 }
    ];
    const state = BE.createBattleState(pSquad, eSquad, { battleId: 7 });
    BAI.deploySquad(state, "enemy");
    BAI.deploySquad(state, "player");
    BE.beginBattle(state);

    // Put one unit in gravestone state to test gravestone + countdown rendering
    state.units[6].state = "gravestone";
    state.units[6].respawnTimer = 2;

    const canvas = createMockCanvas(1008, 624);
    const renderer = new BR.BattleArenaRenderer(canvas, { autoStart: false });
    renderer.setState(state);
    renderer.setOverlay({
      mode: "skill",
      selectedUnitId: "P1",
      hoveredTile: { x: 18, y: 6 },
      reachableTiles: [{ x: 3, y: 6 }],
      skillRangeTiles: [{ x: 18, y: 6, kind: "attack" }],
      aoePreviewTiles: [{ x: 18, y: 6 }],
      pushPreview: { startX: 18, startY: 6, endX: 20, endY: 6, movedTiles: 2, collision: true, dx: 1, dy: 0 },
      hitPreviews: [{ targetUnitId: "E1", x: 18, y: 6, damage: 24, collisionDmg: 12, targetLethal: true }],
      previewDamageByUnit: { E1: 36 }
    });
    renderer.spawnSlashVfx(17, 6, 18, 6, "#fda4af");
    renderer.spawnPushVfx(18, 6, 20, 6, true);
    renderer.spawnEssenceOrbs([{ x: 10, y: 6 }], "player");
    renderer.spawnFloatingText(18, 6, "-24", { color: "#fda4af" });

    assert.doesNotThrow(() => renderer.render(1000));
    assert.ok(canvas._ctx.calls.length > 20, "Renderer should emit canvas draw calls");

    // Verify coordinate mapping on 21x13 (1008x624)
    assert.deepEqual(renderer.clientToTile(48 * 10 + 10, 48 * 6 + 10), { x: 10, y: 6 });
    assert.deepEqual(renderer.clientToTile(48 * 20 + 10, 48 * 12 + 10), { x: 20, y: 12 });

    // Verify theme refresh invalidates floor cache
    assert.ok(renderer.floorCache !== null);
    renderer.refreshTheme();
    assert.equal(renderer.floorCache, null);
    renderer.destroy();
  } finally {
    global.document = prevDoc;
  }
});

test("BattleUI pure helpers: 500-point Essence Race Bar metrics, Wallet PvP brackets, preview text, and visual BFS path", () => {
  // 1. Wallet PvP dynamic brackets (with Lv > 20 clamping)
  assert.equal(BUI.computeWalletPvpTier([1, 2, 3, 4, 4]).tier, 0);
  assert.equal(BUI.computeWalletPvpTier([5, 6, 7, 8, 9]).tier, 1);
  assert.equal(BUI.computeWalletPvpTier([11, 13, 14, 15, 16]).tier, 2);
  assert.equal(BUI.computeWalletPvpTier([17, 19, 20, 25, 30]).tier, 3);
  assert.equal(BUI.computeWalletPvpTier([25, 25, 25, 25, 25]).avgLevel, 20);

  // 2. 500-Point Mirrored Essence Race Bar + Lethal detection
  const state = BE.createBattleState(
    [{ id: 1, dna: "1123456789011200", level: 10, x: 9, y: 6 }], // Inside Center Well (10,6)
    [{ id: 2, dna: "6789123456782100", level: 10, x: 11, y: 10 }], // Inside SE Well (12,10)
    { round: 10, scores: { player: 240, enemy: 125 }, phase: "combat" }
  );
  const m = BUI.computeEssenceBarMetrics(state);
  // Round 10 -> Well bonus = 11, +2 unit occupancy = +13 each
  assert.equal(m.playerScore, 240);
  assert.equal(m.playerTick, 13);
  assert.equal(m.playerLethal, true);
  assert.equal(m.enemyScore, 125);
  assert.equal(m.enemySolidPct, 50);
  assert.equal(m.enemyLethal, false);
  assert.equal(m.anyLethal, true);
  assert.ok(m.playerSolidPct + m.playerProjPct <= 100.01, "Projection segment must clamp cleanly at 250 center line");

  // 3. Visual move path avoids impassable Center Soul Well pillar (10, 6)
  const pathState = BE.createBattleState([{ id: 10, dna: "3456789123451400", level: 1, x: 9, y: 6 }], [{ id: 11, dna: "6789123456782100", level: 1, x: 19, y: 6 }], { phase: "combat" });
  const steps = BUI.computeVisualMovePath(pathState, pathState.units[0], 11, 6);
  assert.ok(steps.length >= 4, "Path around impassable center pillar (10,6) should detour");
  assert.ok(!steps.some((p) => p.x === 10 && p.y === 6), "Path must never step onto impassable Soul Well center");

  // 4. Preview summary text includes collision & ejection callouts
  const tankPushState = BE.createBattleState(
    [{ id: 1, name: "Crusher", dna: "1123456789011200", level: 10, x: 8, y: 6, en: 90, skillIds: ["shove_strike", "battering_ram", "crypt_bulwark"] }],
    [{ id: 2, name: "Target", dna: "3456789123451400", level: 10, x: 9, y: 6 }],
    { phase: "combat" }
  );
  const prev = BE.previewSkill(tankPushState, "P1", "battering_ram", { x: 9, y: 6 });
  const text = BUI.buildPreviewSummaryText(tankPushState, prev);
  assert.match(text, /Battering Ram/);
  assert.match(text, /collision into Soul Well pillar/);
});

test("BattleUI 5-state lifecycle (RECOVERY -> LOBBY -> DEPLOY -> COMBAT -> SUMMARY) & WalletBridge tx flows", async () => {
  const prevDoc = global.document;
  const prevWin = global.window;
  const prevLS = global.localStorage;

  const store = new Map();
  global.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };

  const listeners = {};
  const mockCanvas = createMockCanvas(1008, 624);
  const canvasListeners = {};
  mockCanvas.addEventListener = (type, fn) => { canvasListeners[type] = fn; };
  const mockInspectorEl = { innerHTML: "" };
  const mockTopHudEl = { innerHTML: "" };
  const mockBottomDockEl = { innerHTML: "" };
  const mockPreviewEl = { textContent: "" };
  const rootEl = {
    innerHTML: "",
    addEventListener: (type, fn) => { listeners[type] = fn; },
    querySelector: (sel) => {
      if (sel === "#battleCanvas") return mockCanvas;
      if (sel === "#pvpWalletInput") return { value: "0x2222222222222222222222222222222222222222" };
      if (sel === "#battlePreviewLine") return mockPreviewEl;
      if (sel === "#battleCombatLog") return { innerHTML: "", scrollTop: 0, scrollHeight: 0 };
      if (sel === "#battleTopHud") return mockTopHudEl;
      if (sel === "#battleBottomDock") return mockBottomDockEl;
      if (sel === "#battleUnitInspector") return mockInspectorEl;
      return null;
    },
    querySelectorAll: () => []
  };

  global.document = {
    body: {},
    createElement: () => createMockCanvas(912, 624),
    getElementById: (id) => (id === "battleArenaRoot" ? rootEl : null)
  };
  global.window = {
    addEventListener: () => {},
    removeEventListener: () => {}
  };

  const USER = "0x1111111111111111111111111111111111111111";
  const OPP = "0x2222222222222222222222222222222222222222";
  const dnas = [
    "1123456789011200", "2345678912341000", "3456789123451400", "4567891234561400", "5678912345671700",
    "6789123456782100", "7891234567894200", "8912345678912600", "9123456789124300", "1928374655642800"
  ];
  const zombieDb = {};
  for (let i = 0; i < 10; i++) {
    zombieDb[i] = { name: "Z" + i, dna: dnas[i], level: String(i < 5 ? 2 : 6), readyTime: "0", winCount: "0", lossCount: "0" };
  }

  let activeBattleId = 42;
  const sentTxs = [];
  const mockBridge = {
    send: async (opts) => {
      sentTxs.push({ method: opts.methodName, args: opts.args });
      if (opts.methodName === "abandonBattle") {
        activeBattleId = 0;
        return { status: true, transactionHash: "0xabandon" };
      }
      if (opts.methodName === "startPresetBattle") {
        activeBattleId = 43;
        return { status: true, events: { BattleStarted: { returnValues: { battleId: "43" } } } };
      }
      if (opts.methodName === "startWalletBattle") {
        activeBattleId = 44;
        return { status: true, events: { BattleStarted: { returnValues: { battleId: "44" } } } };
      }
      if (opts.methodName === "completeBattle") {
        activeBattleId = 0;
        return { status: true, transactionHash: "0xcomplete", events: { BattleCompleted: { returnValues: { xpAwarded: "80" } } } };
      }
      return { status: true };
    }
  };

  const mockMarket = {
    options: { address: "0xMarket" },
    methods: {
      zombies: (id) => ({ call: async () => zombieDb[Number(id)] }),
      zombieXp: () => ({ call: async () => "20" }),
      zombieLocked: () => ({ call: async () => false }),
      listings: () => ({ call: async () => ({ active: false, price: "0" }) }),
      freeMintsUsed: () => ({ call: async () => "5" }),
      getZombiesByOwner: (addr) => ({
        call: async () => (addr.toLowerCase() === USER.toLowerCase() ? ["0", "1", "2", "3", "4"] : ["5", "6", "7", "8", "9"])
      }),
      zombieToOwner: (id) => ({ call: async () => (Number(id) < 5 ? USER : OPP) }),
      getActiveListings: () => ({ call: async () => [] })
    }
  };

  const mockArena = {
    options: { address: "0xArena" },
    methods: {
      activeBattleByPlayer: () => ({ call: async () => String(activeBattleId) }),
      battles: () => ({ call: async () => ({ id: String(activeBattleId), status: "1" }) }),
      getBattleSquads: () => ({ call: async () => ({ playerZombieIds: ["0", "1", "2", "3", "4"], opponentZombieIds: ["5", "6", "7", "8", "9"] }) }),
      presetCount: () => ({ call: async () => "1" }),
      getPreset: () => ({ call: async () => ({ name: "Crypt Initiates", tier: "0", zombieIds: ["5", "6", "7", "8", "9"], active: true }) })
    }
  };

  function clickAction(action, attrs = {}) {
    const target = {
      getAttribute: (k) => (k === "data-action" ? action : attrs[k] || null),
      closest: () => target
    };
    listeners.click({ target });
  }

  try {
    // 1. RECOVERY auto-detected when activeBattleByPlayer == 42
    await BUI.init({ rootEl, marketplaceContract: mockMarket, arenaContract: mockArena, walletBridge: mockBridge, userAccount: USER });
    assert.equal(BUI.getViewState().view, "RECOVERY");
    assert.match(rootEl.innerHTML, /Abandon Battle/);

    // 2. Abandon active battle -> transitions cleanly to LOBBY
    clickAction("abandon-recovery", { "data-battle-id": "42" });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(sentTxs[0].method, "abandonBattle");
    assert.deepEqual(sentTxs[0].args, [42]);
    assert.equal(BUI.getViewState().view, "LOBBY");

    // 3. Auto-Pick 5 & Start Preset Battle -> transitions to DEPLOY with Enemy AI placed in x: 16..18
    clickAction("autopick-squad");
    assert.equal(BUI.getViewState().selectedSquadIds.length, 5);
    clickAction("start-battle");
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(sentTxs[1].method, "startPresetBattle");
    assert.equal(sentTxs[1].args[0].length, 5);
    assert.equal(sentTxs[1].args[1], 0);
    assert.equal(BUI.getViewState().view, "DEPLOY");
    const enemyUnits = BUI.getViewState().battleState.units.filter((u) => u.team === "enemy");
    assert.ok(enemyUnits.every((u) => u.x >= 18 && u.x <= 20), "Enemy AI must deploy visibly in x: 18..20 before player deploys");

    // 4. Auto-Deploy player & Begin Battle -> transitions to COMBAT with Essence Race Bar
    clickAction("auto-deploy");
    clickAction("begin-battle");
    assert.equal(BUI.getViewState().view, "COMBAT");
    assert.match(rootEl.innerHTML, /essence-race-track/);
    assert.match(rootEl.innerHTML, /Undo \(Z\)/);
    assert.match(rootEl.innerHTML, /AI Speed: 1×/);
    assert.match(rootEl.innerHTML, /Wait \(W\)/);

    // 4b. Regression test: Move a player zombie with zero enemies in range -> Wait MUST work (not locked!)
    const p1 = BE.getUnitById(BUI.getViewState().battleState, "P1");
    const e1 = BE.getUnitById(BUI.getViewState().battleState, "E1");

    // 4a. Unit Inspector hover / default state + Enemy click movement range
    // With P1 selected (bottom action bar visible), hovering E1 switches inspector to E1,
    // and moving off E1 onto an empty square returns inspector to P1!
    canvasListeners.mousemove({ clientX: e1.x * 48 + 10, clientY: e1.y * 48 + 10 });
    assert.match(mockInspectorEl.innerHTML, new RegExp(e1.name), "Hovering E1 must display E1 in Unit Inspector");
    canvasListeners.mousemove({ clientX: 10 * 48 + 10, clientY: 0 * 48 + 10 }); // empty tile
    assert.match(mockInspectorEl.innerHTML, new RegExp(p1.name), "Moving off E1 while P1 is selected must return Inspector to P1");

    // Clicking E1 selects enemy movement range (clears player selection) and moving off E1 leaves Inspector blank!
    canvasListeners.click({ clientX: e1.x * 48 + 10, clientY: e1.y * 48 + 10 });
    assert.equal(BUI.getViewState().selectedUnitId, null, "Clicking enemy should clear player selection");
    assert.equal(BUI.getViewState().inspectedEnemyId, "E1", "Clicking enemy should activate enemy movement range");
    assert.match(mockPreviewEl.textContent, /movement range/, "Preview line should describe enemy movement range");
    canvasListeners.mousemove({ clientX: e1.x * 48 + 10, clientY: e1.y * 48 + 10 });
    assert.match(mockInspectorEl.innerHTML, new RegExp(e1.name), "Hovering E1 still shows E1 in Inspector");
    canvasListeners.mouseleave();
    assert.match(mockInspectorEl.innerHTML, /inspector-empty/, "Leaving canvas with no player unit selected must return Inspector to blank");

    // Re-click P1 to select P1 again before movement + Wait test
    canvasListeners.click({ clientX: p1.x * 48 + 10, clientY: p1.y * 48 + 10 });
    assert.equal(BUI.getViewState().selectedUnitId, "P1");
    assert.equal(BUI.getViewState().inspectedEnemyId, null);

    const origP1X = p1.x;
    const moveTargetX = p1.x + 2;
    const moveTargetY = p1.y;
    canvasListeners.click({ clientX: moveTargetX * 48 + 10, clientY: moveTargetY * 48 + 10 });
    await new Promise((r) => setTimeout(r, 520)); // wait for walk slide + fallback timer
    assert.equal(p1.x, moveTargetX, "P1 should have moved cleanly");
    assert.equal(p1.hasMoved, true);
    assert.equal(p1.hasActed, false);
    clickAction("wait-unit");
    assert.equal(p1.hasActed, true, "Wait must mark unit finished after moving with no targets in range");
    assert.match(mockInspectorEl.innerHTML, /inspector-empty/, "After Wait deselects unit, Inspector must return to blank");

    // 4c. Multi-step full-turn Undo rolls back Wait AND Move all the way to start of turn
    assert.equal(BE.getUndoDepth(BUI.getViewState().battleState), 2);
    clickAction("undo-move");
    assert.equal(p1.hasActed, false, "First Undo must roll back Wait");
    assert.equal(p1.hasMoved, true);
    assert.equal(BUI.getViewState().selectedUnitId, "P1");
    clickAction("undo-move");
    assert.equal(p1.x, origP1X, "Second Undo must roll back Move to turn-start square");
    assert.equal(p1.hasMoved, false);
    assert.equal(BE.getUndoDepth(BUI.getViewState().battleState), 0);

    // 5. Complete match via scoring threshold -> SUMMARY -> completeBattle tx
    const liveState = BUI.getViewState().battleState;
    liveState.scores.player = 250;
    liveState.turnsPlayed = 11;
    clickAction("end-turn");
    await new Promise((r) => setTimeout(r, 420));
    assert.equal(BUI.getViewState().view, "SUMMARY");
    assert.match(rootEl.innerHTML, /VICTORY!/);
    assert.match(rootEl.innerHTML, /Record Battle/);

    clickAction("complete-battle");
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(sentTxs[2].method, "completeBattle");
    assert.equal(sentTxs[2].args[0], 43);
    assert.equal(sentTxs[2].args[1], true);
    assert.ok(sentTxs[2].args[2] >= 250);
    assert.match(sentTxs[2].args[5], /^0x[0-9a-f]{64}$/);

    // 6. Return to Lobby & verify Wallet PvP startWalletBattle flow
    clickAction("return-lobby");
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(BUI.getViewState().view, "LOBBY");
    clickAction("opp-tab", { "data-tab": "wallet" });
    clickAction("load-pvp-wallet");
    await new Promise((r) => setTimeout(r, 25));
    clickAction("autopick-squad");
    clickAction("start-battle");
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(sentTxs[3].method, "startWalletBattle");
    assert.equal(sentTxs[3].args[0].length, 5);
    assert.equal(sentTxs[3].args[1].length, 5);
    assert.equal(BUI.getViewState().view, "DEPLOY");

    // 7. Reload RECOVERY with matching localStorage snapshot -> Resume Match restores DEPLOY cleanly
    await BUI.init({ rootEl, marketplaceContract: mockMarket, arenaContract: mockArena, walletBridge: mockBridge, userAccount: USER });
    assert.equal(BUI.getViewState().view, "RECOVERY");
    assert.match(rootEl.innerHTML, /Resume Match \(Battle #44\)/);
    clickAction("resume-match");
    assert.equal(BUI.getViewState().view, "DEPLOY");
    assert.equal(BUI.getViewState().battleState.battleId, 44);
  } finally {
    global.document = prevDoc;
    global.window = prevWin;
    global.localStorage = prevLS;
  }
});

test("Info tab structure, 4 left-rail sub-tabs, live BattleEngine codex hooks, and wording conventions", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "style.css"), "utf8");

  assert.match(html, /data-tab="info"[^>]*>Info<\/button>/);
  const infoStart = html.indexOf('<section id="info"');
  const infoEnd = html.indexOf("</section>", infoStart);
  assert.ok(infoStart > 0 && infoEnd > infoStart, "Expected #info section in index.html");
  const infoHtml = html.slice(infoStart, infoEnd);

  for (const subTab of ["overview", "rules", "classes", "traits"]) {
    assert.match(infoHtml, new RegExp(`data-info-tab="${subTab}"`));
    assert.match(infoHtml, new RegExp(`id="info-panel-${subTab}"`));
  }

  assert.match(infoHtml, /id="infoClassCards"/);
  assert.match(infoHtml, /id="infoSkillCodex"/);
  assert.match(infoHtml, /id="infoTraitGrid"/);
  assert.match(infoHtml, /Blue/);
  assert.match(infoHtml, /Red/);
  assert.ok(!/\b(cyan|crimson|non-sticky|lethal push|no healing|zero healing)\b/i.test(infoHtml),
    "Info tab copy must use simplified Blue/Red and agreed wording");

  assert.match(html, /function showInfoSubTab\(/);
  assert.match(html, /function filterInfoSkills\(/);
  assert.match(html, /function renderInfoCodex\(/);
  assert.match(css, /\.info-layout\s*\{[\s\S]*?grid-template-columns:\s*230px\s+1fr/);
});
