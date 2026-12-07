/*
 * CryptoZombies NFT Arena — 21x13 Canvas Renderer & Shared DNA Sprite Cache (battle-renderer.js)
 * UMD/IIFE module (Canvas 2D + BattleEngine). Zero Web Audio (strictly visual v1).
 * Implements Section 7.2 & 7.3:
 *   - Shared pre-baked 448x64 DNA sprite strip cache (ZombieSpriteCache) reused across all tabs
 *   - Extensible walk-cycle-only v1 SpriteController with ANIM_MANIFEST hooks
 *   - 1008x624 (21x13 x 48x48) procedural crypt map & 3 Soul Well obelisks with 12-tile diamond auras
 *   - Fixed semantic team colors (Player Cyan / Enemy Crimson / Neutral Amber) + live CSS theme reader
 *   - Reach/AoE/dash/push-collision hover previews, pixel-art gravestones, and floating combat text
 */
(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    var BE = null;
    try { BE = require("./battle-engine.js"); } catch (e) { BE = null; }
    module.exports = factory(root, BE);
  } else {
    root.BattleRenderer = factory(root, root.BattleEngine);
  }
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this), function (root, BE) {
  "use strict";

  // =========================================================================
  // Core Geometry & Fixed Semantic Palette (Section 7.2 & 7.3 — Frozen)
  // =========================================================================

  var GRID_WIDTH = BE ? BE.GRID_WIDTH : 21;
  var GRID_HEIGHT = BE ? BE.GRID_HEIGHT : 13;
  var TILE_SIZE = 48;
  var CANVAS_WIDTH = GRID_WIDTH * TILE_SIZE;   // 1008
  var CANVAS_HEIGHT = GRID_HEIGHT * TILE_SIZE; // 624

  var SPRITE_FRAME_W = 64;
  var SPRITE_FRAME_H = 64;
  var SPRITE_FRAMES = 7;
  var SPRITE_STRIP_W = SPRITE_FRAME_W * SPRITE_FRAMES; // 448
  var SPRITE_RENDER_SIZE = 56; // 56x56 anchored bottom-center (+8px upward 2.5D head overlap)

  var SEMANTIC_COLORS = Object.freeze({
    player: Object.freeze({
      fill: "#38bdf8",
      highlight: "#7dd3fc",
      dark: "#0369a1",
      tint: "rgba(56, 189, 248, 0.22)",
      strongTint: "rgba(56, 189, 248, 0.34)",
      glow: "rgba(56, 189, 248, 0.45)"
    }),
    enemy: Object.freeze({
      fill: "#f43f5e",
      highlight: "#fda4af",
      dark: "#9f1239",
      tint: "rgba(244, 63, 94, 0.22)",
      strongTint: "rgba(244, 63, 94, 0.34)",
      glow: "rgba(244, 63, 94, 0.45)"
    }),
    neutral: Object.freeze({
      fill: "#fbbf24",
      highlight: "#fde68a",
      dark: "#92400e",
      tint: "rgba(251, 191, 36, 0.16)",
      glow: "rgba(251, 191, 36, 0.40)"
    }),
    overlays: Object.freeze({
      walkFill: "rgba(56, 189, 248, 0.28)",
      walkStroke: "rgba(125, 211, 252, 0.72)",
      enemyWalkFill: "rgba(244, 63, 94, 0.24)",
      enemyWalkStroke: "rgba(253, 164, 175, 0.76)",
      dashFill: "rgba(251, 191, 36, 0.30)",
      dashStroke: "rgba(253, 224, 71, 0.80)",
      attackFill: "rgba(244, 63, 94, 0.34)",
      attackStroke: "rgba(253, 164, 175, 0.88)",
      allyFill: "rgba(52, 211, 153, 0.34)",
      allyStroke: "rgba(110, 231, 183, 0.88)",
      pushArrow: "#fb923c",
      pushImpact: "#f97316",
      pushFlash: "#fef08a",
      enBar: "#facc15"
    })
  });

  var CLASS_BADGE_STYLE = Object.freeze({
    0: Object.freeze({ code: "S", bg: "#0c4a6e", border: "#38bdf8", text: "#bae6fd" }), // Scout
    1: Object.freeze({ code: "T", bg: "#451a03", border: "#f59e0b", text: "#fde68a" }), // Tank
    2: Object.freeze({ code: "+", bg: "#2e1065", border: "#a78bfa", text: "#e9d5ff" })  // Support
  });

  var STATUS_PIP_META = Object.freeze({
    slow:         Object.freeze({ code: "SLW", bg: "#4c1d95", text: "#ddd6fe", isDebuff: true }),
    snare:        Object.freeze({ code: "SNR", bg: "#7f1d1d", text: "#fecaca", isDebuff: true }),
    vulnerable:   Object.freeze({ code: "VLN", bg: "#881337", text: "#fecdd3", isDebuff: true }),
    weaken:       Object.freeze({ code: "WKN", bg: "#78350f", text: "#fde68a", isDebuff: true }),
    soulDrain:    Object.freeze({ code: "DRN", bg: "#3b0764", text: "#f0abfc", isDebuff: true }),
    pushImmunity: Object.freeze({ code: "IMM", bg: "#1e3a8a", text: "#bfdbfe", isDebuff: false }),
    defUp:        Object.freeze({ code: "DEF", bg: "#064e3b", text: "#a7f3d0", isDebuff: false }),
    atkUp:        Object.freeze({ code: "ATK", bg: "#713f12", text: "#fef08a", isDebuff: false }),
    movUp:        Object.freeze({ code: "MOV", bg: "#164e63", text: "#a5f3fc", isDebuff: false })
  });

  // =========================================================================
  // Declarative Animation Manifest (Extensible v1 Walk-Cycle Fallback)
  // =========================================================================

  var ANIM_MANIFEST = {
    idle:   { sheet: "walk", frames: 7, fps: 3.5, loop: true,  procedural: "none" },
    walk:   { sheet: "walk", frames: 7, fps: 11,  loop: true,  procedural: "slide" },
    attack: { sheet: "walk", frames: 7, fps: 14,  loop: false, procedural: "lunge" },
    hurt:   { sheet: "walk", frames: 7, fps: 8,   loop: false, procedural: "flashShake" },
    ko:     { sheet: "walk", frames: 7, fps: 6,   loop: false, procedural: "crumbleToGrave" }
  };

  var SPRITE_SHEETS = {
    walk: {
      frames: SPRITE_FRAMES,
      frameWidth: SPRITE_FRAME_W,
      frameHeight: SPRITE_FRAME_H,
      layers: [
        { key: "backLeg",  src: "assets/559_Zombie_BW_Back_Leg.png" },
        { key: "backArm",  src: "assets/559_Zombie_BW_Back_Arm.png" },
        { key: "torso",    src: "assets/559_Zombie_BW_Torso.png" },
        { key: "frontLeg", src: "assets/559_Zombie_BW_Front_Leg.png" },
        { key: "frontArm", src: "assets/559_Zombie_BW_Front_Arm.png" },
        { key: "head",     src: "assets/559_Zombie_BW_Head.png" }
      ]
    }
  };

  // =========================================================================
  // DNA Coloring Pipeline (Exact Parity with Existing index.html Pipeline)
  // =========================================================================

  var LEG_COEFFS   = [[0.4, 0.5, 0.3], [0.4, 0.2, 0.15], [1, 1, 1], [0.0, 0.3, 0.5]];
  var TORSO_COEFFS = [[0.2, 0.3, 0.2], [0.25, 0.25, 0.15], [1, 1.5, 0.7], [0.35, 0.5, 0.8]];
  var ARM_COEFFS   = [[0.4, 0.5, 0.4], [0.3, 0.3, 0.2], [1.3, 1.2, 0.6], [0.0, 0.33, 0.67]];
  var HEAD_COEFFS  = [[0.4, 0.4, 0.3], [0.4, 0.6, 0.5], [2, 1.4, 1.5], [0.65, 0.55, 0.45]];

  function cosineGradient(t, a, b, c, d) {
    var r = a[0] + b[0] * Math.cos(6.28318 * (c[0] * t + d[0]));
    var g = a[1] + b[1] * Math.cos(6.28318 * (c[1] * t + d[1]));
    var blue = a[2] + b[2] * Math.cos(6.28318 * (c[2] * t + d[2]));

    var redInt = Math.min(255, Math.max(0, Math.floor(r * 255)));
    var greenInt = Math.min(255, Math.max(0, Math.floor(g * 255)));
    var blueInt = Math.min(255, Math.max(0, Math.floor(blue * 255)));
    return "rgb(" + redInt + ", " + greenInt + ", " + blueInt + ")";
  }

  function getPartColor(dna, digitOffset, coeffs) {
    var bigDna;
    try {
      bigDna = typeof dna === "bigint" ? dna : BigInt(String(dna || "0"));
    } catch (e) {
      bigDna = 0n;
    }
    var divisor = 10n ** BigInt(digitOffset);
    var numericDna = Number((bigDna / divisor) % 100n);
    return cosineGradient(numericDna / 100, coeffs[0], coeffs[1], coeffs[2], coeffs[3]);
  }

  function getZombieColors(dna) {
    return {
      backLeg:  getPartColor(dna, 0, LEG_COEFFS),
      backArm:  getPartColor(dna, 2, ARM_COEFFS),
      torso:    getPartColor(dna, 4, TORSO_COEFFS),
      frontLeg: getPartColor(dna, 6, LEG_COEFFS),
      frontArm: getPartColor(dna, 8, ARM_COEFFS),
      head:     getPartColor(dna, 10, HEAD_COEFFS)
    };
  }

  // =========================================================================
  // Live CSS Theme Palette Reader (10 On-Chain Themes)
  // =========================================================================

  var DEFAULT_THEME_PALETTE = {
    bg: "#0f0d0e",
    surface: "#181416",
    surfaceElevated: "#221c1f",
    border: "#30282c",
    borderStrong: "#4a3d43",
    accent: "#ff5e1a",
    accentRgb: "255, 94, 26",
    gold: "#fbbf24",
    text: "#f5f2f0",
    textMuted: "#a3959b"
  };

  function readThemePalette() {
    var palette = Object.assign({}, DEFAULT_THEME_PALETTE);
    if (typeof document === "undefined" || typeof getComputedStyle !== "function" || !document.body) {
      return palette;
    }
    var style = getComputedStyle(document.body);
    function pick(varName, fallback) {
      var val = style.getPropertyValue(varName);
      return val && val.trim() ? val.trim() : fallback;
    }
    palette.bg = pick("--bg", palette.bg);
    palette.surface = pick("--surface", palette.surface);
    palette.surfaceElevated = pick("--surface-elevated", palette.surfaceElevated);
    palette.border = pick("--border", palette.border);
    palette.borderStrong = pick("--border-strong", palette.borderStrong);
    palette.accent = pick("--accent", palette.accent);
    palette.accentRgb = pick("--accent-rgb", palette.accentRgb);
    palette.gold = pick("--gold", palette.gold);
    palette.text = pick("--text", palette.text);
    palette.textMuted = pick("--text-muted", palette.textMuted);
    return palette;
  }

  // =========================================================================
  // Shared Pre-Baked 448x64 DNA Sprite Strip Cache (ZombieSpriteCache)
  // Reused across My Zombies, Marketplace, Squad Picker, Inspector & Canvas
  // =========================================================================

  function createOffscreenCanvas(w, h) {
    if (typeof document === "undefined") return null;
    var c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  }

  var ZombieSpriteCache = (function () {
    var stripCache = new Map();
    var sheetStates = {};
    var scratchCanvas = null;
    var scratchCtx = null;

    // Shared animation clock for DOM card canvases across all tabs
    var cardEntries = new Map(); // HTMLCanvasElement -> { dna, sheetKey, facing, fps }
    var cardRafId = null;

    function ensureSheetState(sheetKey) {
      var key = sheetKey || "walk";
      if (!SPRITE_SHEETS[key]) key = "walk";
      if (sheetStates[key]) return sheetStates[key];

      var def = SPRITE_SHEETS[key];
      var state = {
        key: key,
        def: def,
        images: {},
        loadedCount: 0,
        totalCount: def.layers.length,
        ready: false,
        loading: false,
        listeners: []
      };
      sheetStates[key] = state;
      return state;
    }

    function preloadSheet(sheetKey, onReady) {
      var state = ensureSheetState(sheetKey);
      if (state.ready) {
        if (typeof onReady === "function") onReady(state);
        return state;
      }
      if (typeof onReady === "function") {
        state.listeners.push(onReady);
      }
      if (state.loading || typeof Image === "undefined") {
        return state;
      }

      state.loading = true;
      for (var i = 0; i < state.def.layers.length; i++) {
        (function (layerDef) {
          var img = new Image();
          img.onload = function () {
            state.loadedCount++;
            if (state.loadedCount >= state.totalCount) {
              state.ready = true;
              var cbs = state.listeners.splice(0, state.listeners.length);
              for (var k = 0; k < cbs.length; k++) {
                try { cbs[k](state); } catch (e) { /* ignore callback error */ }
              }
            }
          };
          img.onerror = function () {
            state.loadedCount++;
            if (state.loadedCount >= state.totalCount) {
              state.ready = true;
              var cbs = state.listeners.splice(0, state.listeners.length);
              for (var k = 0; k < cbs.length; k++) {
                try { cbs[k](state); } catch (e) { /* ignore callback error */ }
              }
            }
          };
          img.src = layerDef.src;
          state.images[layerDef.key] = img;
        })(state.def.layers[i]);
      }

      return state;
    }

    function registerSheet(sheetKey, sheetDef) {
      SPRITE_SHEETS[sheetKey] = sheetDef;
      delete sheetStates[sheetKey];
      // Clear cached strips for that sheet key so re-baking uses the new sheet
      stripCache.forEach(function (_val, k) {
        if (k.slice(-(sheetKey.length + 1)) === ":" + sheetKey) {
          stripCache.delete(k);
        }
      });
    }

    function isReady(sheetKey) {
      var st = ensureSheetState(sheetKey);
      return st.ready;
    }

    function getStrip(dna, sheetKey) {
      var key = sheetKey || "walk";
      if (!SPRITE_SHEETS[key]) key = "walk";
      var dnaKey = String(dna || "0");
      var cacheKey = dnaKey + ":" + key;

      if (stripCache.has(cacheKey)) {
        return stripCache.get(cacheKey);
      }

      var state = preloadSheet(key);
      if (!state.ready || typeof document === "undefined") {
        return null;
      }

      var stripW = state.def.frames * state.def.frameWidth;
      var stripH = state.def.frameHeight;
      var baked = createOffscreenCanvas(stripW, stripH);
      if (!baked) return null;
      var ctx = baked.getContext("2d");
      ctx.imageSmoothingEnabled = false;

      if (!scratchCanvas || scratchCanvas.width !== stripW || scratchCanvas.height !== stripH) {
        scratchCanvas = createOffscreenCanvas(stripW, stripH);
        scratchCtx = scratchCanvas.getContext("2d");
        scratchCtx.imageSmoothingEnabled = false;
      }

      var colors = getZombieColors(dnaKey);
      for (var i = 0; i < state.def.layers.length; i++) {
        var layerDef = state.def.layers[i];
        var img = state.images[layerDef.key];
        if (!img || !img.complete || img.naturalWidth === 0) continue;

        scratchCtx.globalCompositeOperation = "source-over";
        scratchCtx.clearRect(0, 0, stripW, stripH);
        scratchCtx.drawImage(img, 0, 0, stripW, stripH);

        scratchCtx.globalCompositeOperation = "multiply";
        scratchCtx.fillStyle = colors[layerDef.key];
        scratchCtx.fillRect(0, 0, stripW, stripH);

        scratchCtx.globalCompositeOperation = "destination-in";
        scratchCtx.drawImage(img, 0, 0, stripW, stripH);

        ctx.globalCompositeOperation = "source-over";
        ctx.drawImage(scratchCanvas, 0, 0);
      }

      stripCache.set(cacheKey, baked);
      return baked;
    }

    function drawFrame(ctx, dna, frameIndex, dx, dy, dw, dh, opts) {
      var options = opts || {};
      var sheetKey = options.sheetKey || "walk";
      var strip = getStrip(dna, sheetKey);
      if (!strip) return false;

      var def = SPRITE_SHEETS[sheetKey] || SPRITE_SHEETS.walk;
      var frame = ((Math.floor(frameIndex) % def.frames) + def.frames) % def.frames;
      var sx = frame * def.frameWidth;
      var facing = options.facing === -1 ? -1 : 1;

      ctx.save();
      ctx.imageSmoothingEnabled = false;
      if (options.alpha !== undefined && options.alpha < 1) {
        ctx.globalAlpha = Math.max(0, options.alpha);
      }
      if (facing === -1) {
        ctx.translate(dx + dw, dy);
        ctx.scale(-1, 1);
        ctx.drawImage(strip, sx, 0, def.frameWidth, def.frameHeight, 0, 0, dw, dh);
      } else {
        ctx.drawImage(strip, sx, 0, def.frameWidth, def.frameHeight, dx, dy, dw, dh);
      }
      ctx.restore();
      return true;
    }

    function tickCardCanvases(timestamp) {
      if (cardEntries.size === 0) {
        cardRafId = null;
        return;
      }

      var ready = isReady("walk");
      var toDelete = [];

      cardEntries.forEach(function (entry, canvas) {
        if (!canvas || !canvas.isConnected) {
          toDelete.push(canvas);
          return;
        }
        if (!ready) return;

        var fps = entry.fps || 4.16; // ~240ms/frame matching original card cadence
        var frameIdx = Math.floor((timestamp / 1000) * fps) % SPRITE_FRAMES;
        if (entry.lastDrawnFrame === frameIdx && entry.lastDrawnDna === entry.dna) {
          return;
        }

        var ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.imageSmoothingEnabled = false;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        var ok = drawFrame(ctx, entry.dna, frameIdx, 0, 0, canvas.width, canvas.height, {
          sheetKey: entry.sheetKey,
          facing: entry.facing
        });
        if (ok) {
          entry.lastDrawnFrame = frameIdx;
          entry.lastDrawnDna = entry.dna;
        }
      });

      for (var i = 0; i < toDelete.length; i++) {
        cardEntries.delete(toDelete[i]);
      }

      if (cardEntries.size > 0 && typeof requestAnimationFrame === "function") {
        cardRafId = requestAnimationFrame(tickCardCanvases);
      } else {
        cardRafId = null;
      }
    }

    function ensureCardLoop() {
      if (cardRafId === null && cardEntries.size > 0 && typeof requestAnimationFrame === "function") {
        cardRafId = requestAnimationFrame(tickCardCanvases);
      }
    }

    function registerCardCanvas(canvasOrId, dna, opts) {
      var canvas = typeof canvasOrId === "string" && typeof document !== "undefined"
        ? document.getElementById(canvasOrId)
        : canvasOrId;
      if (!canvas) return false;
      var options = opts || {};
      var sheetKey = options.sheetKey || "walk";
      preloadSheet(sheetKey);
      cardEntries.set(canvas, {
        dna: String(dna || "0"),
        sheetKey: sheetKey,
        facing: options.facing === -1 ? -1 : 1,
        fps: options.fps || 4.16,
        lastDrawnFrame: -1,
        lastDrawnDna: null
      });
      ensureCardLoop();
      return true;
    }

    function unregisterCardCanvas(canvasOrId) {
      var canvas = typeof canvasOrId === "string" && typeof document !== "undefined"
        ? document.getElementById(canvasOrId)
        : canvasOrId;
      if (canvas) cardEntries.delete(canvas);
    }

    function pruneDisconnectedCards() {
      var stale = [];
      cardEntries.forEach(function (_entry, canvas) {
        if (!canvas || !canvas.isConnected) stale.push(canvas);
      });
      for (var i = 0; i < stale.length; i++) cardEntries.delete(stale[i]);
      return stale.length;
    }

    function getCacheSize() {
      return stripCache.size;
    }

    function getRegisteredCardCount() {
      return cardEntries.size;
    }

    function clearCache() {
      stripCache.clear();
    }

    return {
      preload: preloadSheet,
      registerSheet: registerSheet,
      isReady: isReady,
      getStrip: getStrip,
      drawFrame: drawFrame,
      registerCardCanvas: registerCardCanvas,
      unregisterCardCanvas: unregisterCardCanvas,
      pruneDisconnectedCards: pruneDisconnectedCards,
      getCacheSize: getCacheSize,
      getRegisteredCardCount: getRegisteredCardCount,
      clearCache: clearCache,
      getZombieColors: getZombieColors,
      cosineGradient: cosineGradient
    };
  })();

  // =========================================================================
  // Extensible Walk-Cycle-Only v1 SpriteController
  // =========================================================================

  function easeOutCubic(t) {
    var u = 1 - Math.max(0, Math.min(1, t));
    return 1 - u * u * u;
  }

  function SpriteController(unitId, slotIndex) {
    this.unitId = unitId;
    this.state = "idle";
    this.startedAt = 0;
    this.durationMs = 0;
    this.params = null;
    this.phaseOffsetSec = ((slotIndex || 0) * 0.37) % 2.0;
    this._onComplete = null;
  }

  SpriteController.prototype.play = function (animState, params, onComplete) {
    // Resolve any prior pending callback so awaiting animations never hang
    var prevCb = this._onComplete;
    this._onComplete = null;
    if (prevCb) {
      try { prevCb(); } catch (e) {}
    }

    var def = ANIM_MANIFEST[animState] || ANIM_MANIFEST.idle;
    this.state = ANIM_MANIFEST[animState] ? animState : "idle";
    this.params = params || {};
    this.startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.durationMs = this.params.durationMs !== undefined
      ? this.params.durationMs
      : (def.loop ? 0 : Math.round((def.frames / def.fps) * 1000));
    this._onComplete = typeof onComplete === "function" ? onComplete : null;
  };

  SpriteController.prototype.resetIdle = function () {
    this.state = "idle";
    this.params = null;
    this.durationMs = 0;
    this._onComplete = null;
  };

  SpriteController.prototype.sample = function (nowMs, unitTileX, unitTileY) {
    var def = ANIM_MANIFEST[this.state] || ANIM_MANIFEST.idle;
    var elapsed = Math.max(0, nowMs - this.startedAt);
    var t = this.durationMs > 0 ? Math.min(1, elapsed / this.durationMs) : 0;

    var basePxX = unitTileX * TILE_SIZE;
    var basePxY = unitTileY * TILE_SIZE;
    var offsetX = 0;
    var offsetY = 0;
    var alpha = 1;
    var flashAlpha = 0;
    var flashColor = "#ffffff";
    var scaleY = 1;
    var frame = 0;

    if (def.loop) {
      var loopSec = (nowMs / 1000) + this.phaseOffsetSec;
      frame = Math.floor(loopSec * def.fps) % def.frames;
    } else {
      frame = Math.min(def.frames - 1, Math.floor((elapsed / 1000) * def.fps));
    }

    if (def.procedural === "slide" && this.params) {
      var eased = easeOutCubic(t);
      var fromPxX = (this.params.fromX !== undefined ? this.params.fromX : unitTileX) * TILE_SIZE;
      var fromPxY = (this.params.fromY !== undefined ? this.params.fromY : unitTileY) * TILE_SIZE;
      var toPxX = (this.params.toX !== undefined ? this.params.toX : unitTileX) * TILE_SIZE;
      var toPxY = (this.params.toY !== undefined ? this.params.toY : unitTileY) * TILE_SIZE;
      basePxX = fromPxX + (toPxX - fromPxX) * eased;
      basePxY = fromPxY + (toPxY - fromPxY) * eased;
      offsetY = -Math.sin(t * Math.PI) * 5;
    } else if (def.procedural === "lunge" && this.params) {
      var ldx = (this.params.targetX !== undefined ? this.params.targetX : unitTileX) - unitTileX;
      var ldy = (this.params.targetY !== undefined ? this.params.targetY : unitTileY) - unitTileY;
      var len = Math.sqrt(ldx * ldx + ldy * ldy) || 1;
      var lungePeak = t < 0.35 ? (t / 0.35) : Math.max(0, 1 - (t - 0.35) / 0.65);
      offsetX = (ldx / len) * 11 * lungePeak;
      offsetY = (ldy / len) * 11 * lungePeak - lungePeak * 2;
    } else if (def.procedural === "flashShake") {
      var shakeAmp = 3.5 * (1 - t);
      offsetX = Math.sin(t * Math.PI * 6) * shakeAmp;
      flashAlpha = t < 0.55 ? (1 - t / 0.55) * 0.85 : 0;
      flashColor = t < 0.25 ? "#ffffff" : "#f43f5e";
    } else if (def.procedural === "crumbleToGrave") {
      alpha = Math.max(0, 1 - t);
      offsetY = t * 10;
      scaleY = Math.max(0.35, 1 - t * 0.55);
    }

    if (this.durationMs > 0 && elapsed >= this.durationMs) {
      var cb = this._onComplete;
      this.resetIdle();
      if (cb) cb();
    }

    return {
      sheet: def.sheet,
      frame: frame,
      tilePxX: basePxX,
      tilePxY: basePxY,
      offsetX: offsetX,
      offsetY: offsetY,
      alpha: alpha,
      flashAlpha: flashAlpha,
      flashColor: flashColor,
      scaleY: scaleY,
      animState: this.state,
      progress: t
    };
  };

  // =========================================================================
  // Deterministic Tile Hash for Procedural Crypt Flagstones
  // =========================================================================

  function tileHash(x, y, salt) {
    var h = (x * 374761393 + y * 668265263 + (salt || 0) * 1442695041) | 0;
    h = ((h ^ (h >> 13)) * 1274126177) | 0;
    return ((h ^ (h >> 16)) >>> 0) / 4294967295;
  }

  // =========================================================================
  // BattleArenaRenderer Class (19x13 Tactical Canvas Engine)
  // =========================================================================

  function BattleArenaRenderer(canvas, opts) {
    var options = opts || {};
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext("2d") : null;
    if (this.canvas) {
      this.canvas.width = CANVAS_WIDTH;
      this.canvas.height = CANVAS_HEIGHT;
    }
    if (this.ctx) {
      this.ctx.imageSmoothingEnabled = false;
    }

    this.themePalette = readThemePalette();
    this.floorCache = null;
    this.state = null;
    this.overlay = null;

    this.controllers = new Map(); // unitId -> SpriteController
    this.vfxList = [];
    this.floatingTexts = [];
    this.screenShake = { until: 0, magnitude: 0 };

    this._rafId = null;
    this._running = false;
    this._themeListener = null;

    // Preload walk spritesheet immediately
    ZombieSpriteCache.preload("walk");

    // Subscribe to live CSS theme changes
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      var self = this;
      this._themeListener = function () {
        self.refreshTheme();
      };
      window.addEventListener("arena:themechange", this._themeListener);
    }

    if (options.autoStart !== false && this.canvas) {
      this.start();
    }
  }

  BattleArenaRenderer.prototype.refreshTheme = function () {
    this.themePalette = readThemePalette();
    this.floorCache = null; // Force re-bake of crypt perimeter & mortar tint
  };

  BattleArenaRenderer.prototype.setState = function (battleState) {
    this.state = battleState || null;
    if (!battleState || !Array.isArray(battleState.units)) return;
    for (var i = 0; i < battleState.units.length; i++) {
      var u = battleState.units[i];
      if (!this.controllers.has(u.unitId)) {
        this.controllers.set(u.unitId, new SpriteController(u.unitId, u.slotIndex));
      }
    }
  };

  BattleArenaRenderer.prototype.setOverlay = function (overlay) {
    this.overlay = overlay || null;
  };

  BattleArenaRenderer.prototype.getController = function (unitId, slotIndex) {
    if (!this.controllers.has(unitId)) {
      this.controllers.set(unitId, new SpriteController(unitId, slotIndex || 0));
    }
    return this.controllers.get(unitId);
  };

  BattleArenaRenderer.prototype.playUnitAnim = function (unitId, animState, params) {
    var ctrl = this.getController(unitId);
    var p = params || {};
    var def = ANIM_MANIFEST[animState] || ANIM_MANIFEST.idle;
    var expectedMs = p.durationMs !== undefined
      ? p.durationMs
      : (def.loop ? 0 : Math.round((def.frames / def.fps) * 1000));

    return new Promise(function (resolve) {
      var settled = false;
      var timerId = null;
      function finish() {
        if (settled) return;
        settled = true;
        if (timerId !== null) {
          clearTimeout(timerId);
          timerId = null;
        }
        resolve();
      }
      ctrl.play(animState, p, finish);
      // Defensive timeout guard if browser throttles RAF (e.g. background tab)
      if (expectedMs > 0 && typeof setTimeout === "function") {
        timerId = setTimeout(function () {
          if (!settled) {
            ctrl.resetIdle();
            finish();
          }
        }, expectedMs + 250);
      } else if (expectedMs <= 0) {
        finish();
      }
    });
  };

  BattleArenaRenderer.prototype.triggerScreenShake = function (magnitude, durationMs) {
    var now = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.screenShake.magnitude = magnitude || 4;
    this.screenShake.until = now + (durationMs || 150);
  };

  // --- Combat Visual Effects (Strictly Visual, Zero Audio) ---

  BattleArenaRenderer.prototype.spawnFloatingText = function (tileX, tileY, text, opts) {
    var options = opts || {};
    var now = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.floatingTexts.push({
      x: (tileX + 0.5) * TILE_SIZE + (options.offsetX || 0),
      y: (tileY + 0.25) * TILE_SIZE + (options.offsetY || 0),
      text: String(text),
      color: options.color || "#ffffff",
      stroke: options.stroke || "#090809",
      fontSize: options.fontSize || 13,
      createdAt: now + (options.delayMs || 0),
      durationMs: options.durationMs || 1050,
      risePx: options.risePx || 28
    });
  };

  BattleArenaRenderer.prototype.spawnSlashVfx = function (fromX, fromY, toX, toY, color) {
    var now = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.vfxList.push({
      kind: "slash",
      x: (toX + 0.5) * TILE_SIZE,
      y: (toY + 0.5) * TILE_SIZE,
      angle: Math.atan2(toY - fromY, toX - fromX),
      color: color || "#fda4af",
      createdAt: now,
      durationMs: 260
    });
  };

  BattleArenaRenderer.prototype.spawnCleaveVfx = function (tiles, color) {
    var now = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.vfxList.push({
      kind: "cleave",
      tiles: (tiles || []).slice(),
      color: color || "#f43f5e",
      createdAt: now,
      durationMs: 320
    });
  };

  BattleArenaRenderer.prototype.spawnCrossVfx = function (cx, cy, color) {
    var now = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.vfxList.push({
      kind: "cross",
      x: (cx + 0.5) * TILE_SIZE,
      y: (cy + 0.5) * TILE_SIZE,
      color: color || "#fbbf24",
      createdAt: now,
      durationMs: 360
    });
  };

  BattleArenaRenderer.prototype.spawnPushVfx = function (startX, startY, endX, endY, collision, impactX, impactY) {
    var now = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.vfxList.push({
      kind: "push",
      x1: (startX + 0.5) * TILE_SIZE,
      y1: (startY + 0.5) * TILE_SIZE,
      x2: (endX + 0.5) * TILE_SIZE,
      y2: (endY + 0.5) * TILE_SIZE,
      collision: Boolean(collision),
      ix: ((impactX !== undefined ? impactX : endX) + 0.5) * TILE_SIZE,
      iy: ((impactY !== undefined ? impactY : endY) + 0.5) * TILE_SIZE,
      createdAt: now,
      durationMs: 420
    });
    if (collision) {
      this.triggerScreenShake(4.5, 160);
    }
  };

  BattleArenaRenderer.prototype.spawnAuraVfx = function (tileX, tileY, color) {
    var now = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.vfxList.push({
      kind: "aura",
      x: (tileX + 0.5) * TILE_SIZE,
      y: (tileY + 0.55) * TILE_SIZE,
      color: color || "#34d399",
      createdAt: now,
      durationMs: 520
    });
  };

  BattleArenaRenderer.prototype.spawnEssenceOrbs = function (sources, team) {
    var now = typeof performance !== "undefined" ? performance.now() : Date.now();
    var color = team === "player" ? SEMANTIC_COLORS.player.fill : SEMANTIC_COLORS.enemy.fill;
    var targetX = team === "player" ? CANVAS_WIDTH * 0.25 : CANVAS_WIDTH * 0.75;
    for (var i = 0; i < sources.length; i++) {
      var s = sources[i];
      this.vfxList.push({
        kind: "orb",
        x1: (s.x + 0.5) * TILE_SIZE,
        y1: (s.y + 0.4) * TILE_SIZE,
        x2: targetX,
        y2: 8,
        color: color,
        createdAt: now + i * 55,
        durationMs: 650
      });
    }
  };

  // --- Coordinate Mapping ---

  BattleArenaRenderer.prototype.clientToTile = function (clientX, clientY) {
    if (!this.canvas) return null;
    var rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    var sx = (clientX - rect.left) * (CANVAS_WIDTH / rect.width);
    var sy = (clientY - rect.top) * (CANVAS_HEIGHT / rect.height);
    var tx = Math.floor(sx / TILE_SIZE);
    var ty = Math.floor(sy / TILE_SIZE);
    if (tx < 0 || tx >= GRID_WIDTH || ty < 0 || ty >= GRID_HEIGHT) return null;
    return { x: tx, y: ty };
  };

  // --- Lifecycle ---

  BattleArenaRenderer.prototype.start = function () {
    if (this._running) return;
    this._running = true;
    var self = this;
    function loop(ts) {
      if (!self._running) return;
      self.render(ts);
      if (typeof requestAnimationFrame === "function") {
        self._rafId = requestAnimationFrame(loop);
      }
    }
    if (typeof requestAnimationFrame === "function") {
      this._rafId = requestAnimationFrame(loop);
    }
  };

  BattleArenaRenderer.prototype.stop = function () {
    this._running = false;
    if (this._rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  };

  BattleArenaRenderer.prototype.destroy = function () {
    this.stop();
    if (this._themeListener && typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener("arena:themechange", this._themeListener);
      this._themeListener = null;
    }
  };

  // =========================================================================
  // Pre-Baked Procedural Crypt Flagstone Board (Re-baked on Theme Change)
  // =========================================================================

  BattleArenaRenderer.prototype._ensureFloorCache = function () {
    if (this.floorCache) return this.floorCache;
    var off = createOffscreenCanvas(CANVAS_WIDTH, CANVAS_HEIGHT);
    if (!off) return null;
    var ctx = off.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    var pal = this.themePalette;

    // Base dark crypt backdrop
    ctx.fillStyle = pal.bg || "#0f0d0e";
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    // Per-tile deterministic flagstones
    for (var y = 0; y < GRID_HEIGHT; y++) {
      for (var x = 0; x < GRID_WIDTH; x++) {
        var px = x * TILE_SIZE;
        var py = y * TILE_SIZE;
        var h1 = tileHash(x, y, 1);
        var h2 = tileHash(x, y, 2);
        var h3 = tileHash(x, y, 3);

        // Checkerboard + seeded stone tone variation
        var checker = (x + y) % 2 === 0 ? 0 : 1;
        var baseLum = 22 + checker * 4 + Math.floor(h1 * 7);
        var r = baseLum + 3;
        var g = baseLum;
        var b = baseLum + 4;
        ctx.fillStyle = "rgb(" + r + "," + g + "," + b + ")";
        ctx.fillRect(px + 1, py + 1, TILE_SIZE - 2, TILE_SIZE - 2);

        // Subtle stone top-left highlight & bottom-right bevel
        ctx.fillStyle = "rgba(255, 255, 255, 0.035)";
        ctx.fillRect(px + 2, py + 2, TILE_SIZE - 4, 2);
        ctx.fillRect(px + 2, py + 2, 2, TILE_SIZE - 4);
        ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
        ctx.fillRect(px + 2, py + TILE_SIZE - 3, TILE_SIZE - 4, 2);
        ctx.fillRect(px + TILE_SIZE - 3, py + 2, 2, TILE_SIZE - 4);

        // Occasional procedural flagstone split / hairline crack
        if (h2 > 0.72) {
          ctx.strokeStyle = "rgba(0, 0, 0, 0.32)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          var cx1 = px + 8 + Math.floor(h1 * 20);
          var cy1 = py + 8 + Math.floor(h3 * 22);
          ctx.moveTo(cx1, cy1);
          ctx.lineTo(cx1 + 6, cy1 + 4);
          ctx.lineTo(cx1 + 11, cy1 + (h2 > 0.86 ? 9 : 2));
          ctx.stroke();
        } else if (h2 < 0.16) {
          // Tiny weathered stone pebble
          ctx.fillStyle = "rgba(255, 255, 255, 0.045)";
          ctx.fillRect(px + 10 + Math.floor(h3 * 24), py + 10 + Math.floor(h1 * 24), 3, 2);
        }

        // Faint subtle grid mortar
        ctx.strokeStyle = "rgba(0, 0, 0, 0.42)";
        ctx.lineWidth = 1;
        ctx.strokeRect(px + 0.5, py + 0.5, TILE_SIZE - 1, TILE_SIZE - 1);
      }
    }

    // Subtle engraved deploy zone floor boundary dividers (x=3 and enemyZoneMinX)
    var playerZoneEndX = BE ? (BE.PLAYER_DEPLOY_ZONE.maxX + 1) : 3;
    var enemyZoneMinX = BE ? BE.ENEMY_DEPLOY_ZONE.minX : (GRID_WIDTH - 3);
    ctx.save();
    ctx.strokeStyle = "rgba(56, 189, 248, 0.22)";
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(playerZoneEndX * TILE_SIZE + 0.5, 2);
    ctx.lineTo(playerZoneEndX * TILE_SIZE + 0.5, CANVAS_HEIGHT - 2);
    ctx.stroke();

    ctx.strokeStyle = "rgba(244, 63, 94, 0.22)";
    ctx.beginPath();
    ctx.moveTo(enemyZoneMinX * TILE_SIZE - 0.5, 2);
    ctx.lineTo(enemyZoneMinX * TILE_SIZE - 0.5, CANVAS_HEIGHT - 2);
    ctx.stroke();
    ctx.restore();

    // Ambient corner theme vignette & perimeter trim using active CSS theme accent
    var gradTL = ctx.createRadialGradient(0, 0, 10, 0, 0, 260);
    gradTL.addColorStop(0, "rgba(" + pal.accentRgb + ", 0.10)");
    gradTL.addColorStop(1, "rgba(" + pal.accentRgb + ", 0)");
    ctx.fillStyle = gradTL;
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    var gradBR = ctx.createRadialGradient(CANVAS_WIDTH, CANVAS_HEIGHT, 10, CANVAS_WIDTH, CANVAS_HEIGHT, 260);
    gradBR.addColorStop(0, "rgba(" + pal.accentRgb + ", 0.10)");
    gradBR.addColorStop(1, "rgba(" + pal.accentRgb + ", 0)");
    ctx.fillStyle = gradBR;
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    // Outer crypt perimeter accent frame
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, CANVAS_WIDTH - 2, CANVAS_HEIGHT - 2);

    this.floorCache = off;
    return off;
  };

  // =========================================================================
  // Soul Wells (12-Tile Diamond Zones + Pixel-Art Impassable Obelisks)
  // =========================================================================

  BattleArenaRenderer.prototype._drawWellZones = function (ctx, wellsEval, nowMs) {
    var wells = BE ? BE.SOUL_WELLS : [];
    var pulse = 0.5 + 0.5 * Math.sin(nowMs / 460);

    for (var wi = 0; wi < wells.length; wi++) {
      var w = wells[wi];
      var evalInfo = wellsEval ? wellsEval[wi] : null;
      var ctrl = evalInfo ? evalInfo.controller : "neutral";
      var teamStyle = ctrl === "player"
        ? SEMANTIC_COLORS.player
        : (ctrl === "enemy" ? SEMANTIC_COLORS.enemy : SEMANTIC_COLORS.neutral);

      // Build lookup set for crisp outer diamond perimeter
      var tileSet = {};
      for (var ti = 0; ti < w.zoneTiles.length; ti++) {
        var t = w.zoneTiles[ti];
        tileSet[t.x + "," + t.y] = true;

        var px = t.x * TILE_SIZE;
        var py = t.y * TILE_SIZE;

        // Zone aura fill
        ctx.fillStyle = teamStyle.tint;
        ctx.fillRect(px + 1, py + 1, TILE_SIZE - 2, TILE_SIZE - 2);

        // Subtle inner corner rune specks
        ctx.fillStyle = teamStyle.fill;
        ctx.globalAlpha = 0.22 + pulse * 0.14;
        ctx.fillRect(px + 4, py + 4, 2, 2);
        ctx.fillRect(px + TILE_SIZE - 6, py + TILE_SIZE - 6, 2, 2);
        ctx.globalAlpha = 1;
      }

      // Draw crisp outer perimeter segments around the 12-tile diamond
      ctx.save();
      ctx.strokeStyle = teamStyle.fill;
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.62 + pulse * 0.22;
      ctx.beginPath();
      for (var bi = 0; bi < w.zoneTiles.length; bi++) {
        var bt = w.zoneTiles[bi];
        var bpx = bt.x * TILE_SIZE;
        var bpy = bt.y * TILE_SIZE;
        // Check 4 neighbors: draw border if neighbor is outside zone (and not the center tile)
        if (!tileSet[bt.x + "," + (bt.y - 1)] && !(bt.x === w.cx && bt.y - 1 === w.cy)) {
          ctx.moveTo(bpx, bpy + 1); ctx.lineTo(bpx + TILE_SIZE, bpy + 1);
        }
        if (!tileSet[bt.x + "," + (bt.y + 1)] && !(bt.x === w.cx && bt.y + 1 === w.cy)) {
          ctx.moveTo(bpx, bpy + TILE_SIZE - 1); ctx.lineTo(bpx + TILE_SIZE, bpy + TILE_SIZE - 1);
        }
        if (!tileSet[(bt.x - 1) + "," + bt.y] && !(bt.x - 1 === w.cx && bt.y === w.cy)) {
          ctx.moveTo(bpx + 1, bpy); ctx.lineTo(bpx + 1, bpy + TILE_SIZE);
        }
        if (!tileSet[(bt.x + 1) + "," + bt.y] && !(bt.x + 1 === w.cx && bt.y === w.cy)) {
          ctx.moveTo(bpx + TILE_SIZE - 1, bpy); ctx.lineTo(bpx + TILE_SIZE - 1, bpy + TILE_SIZE);
        }
      }
      ctx.stroke();
      ctx.restore();
    }
  };

  BattleArenaRenderer.prototype._drawWellObelisk = function (ctx, well, evalInfo, round, nowMs) {
    var px = well.cx * TILE_SIZE;
    var py = well.cy * TILE_SIZE;
    var cx = px + TILE_SIZE / 2;
    var cy = py + TILE_SIZE / 2;

    var ctrl = evalInfo ? evalInfo.controller : "neutral";
    var teamStyle = ctrl === "player"
      ? SEMANTIC_COLORS.player
      : (ctrl === "enemy" ? SEMANTIC_COLORS.enemy : SEMANTIC_COLORS.neutral);
    var pulse = 0.5 + 0.5 * Math.sin(nowMs / 320 + well.index * 1.4);

    // Impassable pedestal dark base
    ctx.fillStyle = "#120f14";
    ctx.fillRect(px + 2, py + 2, TILE_SIZE - 4, TILE_SIZE - 4);
    ctx.strokeStyle = teamStyle.dark;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(px + 3, py + 3, TILE_SIZE - 6, TILE_SIZE - 6);

    // Ground glow aura
    var glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, 24);
    glow.addColorStop(0, teamStyle.glow);
    glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(px - 4, py - 4, TILE_SIZE + 8, TILE_SIZE + 8);

    // Pixel-art stepped crypt obelisk (rises slightly above tile top for 2.5D depth)
    // Pedestal base
    ctx.fillStyle = "#3f3842";
    ctx.fillRect(px + 8, py + 32, 32, 10);
    ctx.fillStyle = "#574e5c";
    ctx.fillRect(px + 10, py + 30, 28, 4);
    ctx.fillStyle = "#262129";
    ctx.fillRect(px + 8, py + 40, 32, 3);

    // Obelisk shaft
    ctx.fillStyle = "#2f2933";
    ctx.fillRect(px + 14, py + 8, 20, 24);
    ctx.fillStyle = "#4c4352";
    ctx.fillRect(px + 15, py + 8, 7, 23);
    // Pointed obelisk cap
    ctx.fillStyle = "#3f3842";
    ctx.fillRect(px + 16, py + 3, 16, 6);
    ctx.fillRect(px + 19, py - 1, 10, 5);
    ctx.fillRect(px + 22, py - 4, 4, 4);

    // Glowing carved soul rune on shaft
    ctx.fillStyle = teamStyle.fill;
    ctx.fillRect(px + 22, py + 12, 4, 14);
    ctx.fillRect(px + 18, py + 16, 12, 4);
    ctx.fillStyle = teamStyle.highlight;
    ctx.globalAlpha = 0.55 + pulse * 0.45;
    ctx.fillRect(px + 23, py + 14, 2, 10);
    ctx.fillRect(px + 20, py + 17, 8, 2);

    // Pulsing soul flame atop obelisk
    var flameLift = Math.round(pulse * 3);
    ctx.fillStyle = teamStyle.fill;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(px + 20, py - 9 - flameLift, 8, 6);
    ctx.fillStyle = "#ffffff";
    ctx.globalAlpha = 0.7 + pulse * 0.3;
    ctx.fillRect(px + 22, py - 8 - flameLift, 4, 3);
    ctx.globalAlpha = 1;

    // Floating +(R+1) Well bonus & headcount pill
    var bonus = BE ? BE.getWellControlBonus(round || 1) : ((round || 1) + 1);
    var label = well.id === "CENTER" ? "C +" + bonus : well.id + " +" + bonus;
    if (evalInfo && (evalInfo.playerCount > 0 || evalInfo.enemyCount > 0)) {
      label += " (" + evalInfo.playerCount + ":" + evalInfo.enemyCount + ")";
    }

    ctx.save();
    ctx.font = "700 10px Consolas, monospace";
    var tw = ctx.measureText(label).width;
    var bx = Math.round(cx - tw / 2 - 5);
    var by = py + TILE_SIZE - 14;
    ctx.fillStyle = "rgba(10, 9, 12, 0.88)";
    ctx.fillRect(bx, by, tw + 10, 14);
    ctx.strokeStyle = teamStyle.fill;
    ctx.lineWidth = 1;
    ctx.strokeRect(bx + 0.5, by + 0.5, tw + 9, 13);
    ctx.fillStyle = teamStyle.highlight;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, cx, by + 7.5);
    ctx.restore();
  };

  // =========================================================================
  // Pixel-Art Gravestone Renderer (3 -> 2 -> 1 Respawn Countdown)
  // =========================================================================

  BattleArenaRenderer.prototype._drawGravestone = function (ctx, unit, nowMs) {
    var px = unit.x * TILE_SIZE;
    var py = unit.y * TILE_SIZE;
    var cx = px + TILE_SIZE / 2;
    var teamStyle = unit.team === "player" ? SEMANTIC_COLORS.player : SEMANTIC_COLORS.enemy;

    // Ground shadow
    ctx.fillStyle = "rgba(0, 0, 0, 0.48)";
    ctx.beginPath();
    ctx.ellipse(cx, py + 41, 16, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Pixel-art rounded headstone silhouette
    ctx.fillStyle = "#52525b";
    ctx.fillRect(px + 11, py + 14, 26, 26);
    ctx.fillRect(px + 14, py + 9, 20, 6);
    ctx.fillRect(px + 17, py + 6, 14, 4);

    // Highlight left bevel & shadow right edge
    ctx.fillStyle = "#71717a";
    ctx.fillRect(px + 12, py + 14, 4, 24);
    ctx.fillRect(px + 15, py + 9, 5, 5);
    ctx.fillStyle = "#27272a";
    ctx.fillRect(px + 34, py + 14, 3, 26);
    ctx.fillRect(px + 9, py + 38, 30, 4);

    // Carved stone crack detail
    ctx.fillStyle = "#3f3f46";
    ctx.fillRect(px + 28, py + 15, 2, 5);
    ctx.fillRect(px + 26, py + 19, 3, 2);

    // Team-colored ribbon band across headstone base
    ctx.fillStyle = teamStyle.fill;
    ctx.fillRect(px + 11, py + 33, 26, 4);
    ctx.fillStyle = teamStyle.highlight;
    ctx.fillRect(px + 12, py + 33, 24, 1);

    // Bold centered countdown number (3 / 2 / 1)
    var pulse = unit.respawnTimer <= 1 ? (0.75 + 0.25 * Math.sin(nowMs / 180)) : 1;
    ctx.save();
    ctx.globalAlpha = pulse;
    ctx.font = "900 18px Consolas, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#09090b";
    ctx.strokeText(String(unit.respawnTimer), cx, py + 22);
    ctx.fillStyle = teamStyle.highlight;
    ctx.fillText(String(unit.respawnTimer), cx, py + 22);
    ctx.restore();

    // If unit just transitioned to gravestone, render its crumbling sprite fade-out above it
    var ctrl = this.controllers.get(unit.unitId);
    if (ctrl && ctrl.state === "ko") {
      var sample = ctrl.sample(nowMs, unit.x, unit.y);
      if (sample.alpha > 0.02) {
        var drawW = SPRITE_RENDER_SIZE;
        var drawH = Math.round(SPRITE_RENDER_SIZE * sample.scaleY);
        var drawX = Math.round(cx - drawW / 2 + sample.offsetX);
        var drawY = Math.round(py + TILE_SIZE - 4 - drawH + sample.offsetY);
        ZombieSpriteCache.drawFrame(ctx, unit.dna, sample.frame, drawX, drawY, drawW, drawH, {
          sheetKey: sample.sheet,
          facing: unit.team === "enemy" ? -1 : 1,
          alpha: sample.alpha
        });
      }
    }
  };

  // =========================================================================
  // Tactical Overlays (Deploy Zones, BFS, Skills, Cleaves, Push Previews)
  // =========================================================================

  BattleArenaRenderer.prototype._drawDeployOverlay = function (ctx, nowMs) {
    var pulse = 0.5 + 0.5 * Math.sin(nowMs / 350);

    // Player deploy zone (x: 0..2)
    ctx.fillStyle = "rgba(56, 189, 248, " + (0.10 + pulse * 0.06).toFixed(3) + ")";
    ctx.fillRect(2, 2, 3 * TILE_SIZE - 4, CANVAS_HEIGHT - 4);
    ctx.strokeStyle = SEMANTIC_COLORS.player.fill;
    ctx.lineWidth = 2;
    ctx.strokeRect(3, 3, 3 * TILE_SIZE - 6, CANVAS_HEIGHT - 6);

    // Enemy deploy zone (right 3 columns)
    var enemyZoneMinX = BE ? BE.ENEMY_DEPLOY_ZONE.minX : (GRID_WIDTH - 3);
    ctx.fillStyle = "rgba(244, 63, 94, 0.09)";
    ctx.fillRect(enemyZoneMinX * TILE_SIZE + 2, 2, 3 * TILE_SIZE - 4, CANVAS_HEIGHT - 4);
    ctx.strokeStyle = "rgba(244, 63, 94, 0.65)";
    ctx.lineWidth = 2;
    ctx.strokeRect(enemyZoneMinX * TILE_SIZE + 3, 3, 3 * TILE_SIZE - 6, CANVAS_HEIGHT - 6);

    // Subtle zone header tags
    ctx.save();
    ctx.font = "700 11px Consolas, monospace";
    ctx.textBaseline = "top";
    ctx.fillStyle = "rgba(10, 12, 16, 0.82)";
    ctx.fillRect(8, 8, 128, 18);
    ctx.fillStyle = SEMANTIC_COLORS.player.highlight;
    ctx.fillText("DEPLOY ZONE (YOU)", 14, 12);

    ctx.fillStyle = "rgba(10, 12, 16, 0.82)";
    ctx.fillRect(enemyZoneMinX * TILE_SIZE + 8, 8, 128, 18);
    ctx.fillStyle = SEMANTIC_COLORS.enemy.highlight;
    ctx.fillText("ENEMY FORMATION", enemyZoneMinX * TILE_SIZE + 14, 12);
    ctx.restore();
  };

  BattleArenaRenderer.prototype._drawTacticalOverlays = function (ctx, overlay, nowMs) {
    if (!overlay) return;
    var pal = this.themePalette;
    var ov = SEMANTIC_COLORS.overlays;
    var pulse = 0.5 + 0.5 * Math.sin(nowMs / 280);

    if (overlay.mode === "deploy") {
      this._drawDeployOverlay(ctx, nowMs);
    }

    // 1. Walkable BFS movement tiles (soft cyan for player, crimson for inspected enemy)
    if (Array.isArray(overlay.reachableTiles)) {
      for (var i = 0; i < overlay.reachableTiles.length; i++) {
        var rt = overlay.reachableTiles[i];
        var rx = rt.x * TILE_SIZE;
        var ry = rt.y * TILE_SIZE;
        ctx.fillStyle = ov.walkFill;
        ctx.fillRect(rx + 2, ry + 2, TILE_SIZE - 4, TILE_SIZE - 4);
        ctx.strokeStyle = ov.walkStroke;
        ctx.lineWidth = 1;
        ctx.strokeRect(rx + 2.5, ry + 2.5, TILE_SIZE - 5, TILE_SIZE - 5);
      }
    }

    if (Array.isArray(overlay.enemyReachableTiles)) {
      for (var ei = 0; ei < overlay.enemyReachableTiles.length; ei++) {
        var ert = overlay.enemyReachableTiles[ei];
        var erx = ert.x * TILE_SIZE;
        var ery = ert.y * TILE_SIZE;
        ctx.fillStyle = ov.enemyWalkFill;
        ctx.fillRect(erx + 2, ery + 2, TILE_SIZE - 4, TILE_SIZE - 4);
        ctx.strokeStyle = ov.enemyWalkStroke;
        ctx.lineWidth = 1.25;
        ctx.strokeRect(erx + 2.5, ery + 2.5, TILE_SIZE - 5, TILE_SIZE - 5);
      }
    }

    // 2. Skill valid target / range tiles
    if (Array.isArray(overlay.skillRangeTiles)) {
      for (var s = 0; s < overlay.skillRangeTiles.length; s++) {
        var st = overlay.skillRangeTiles[s];
        var sx = st.x * TILE_SIZE;
        var sy = st.y * TILE_SIZE;
        var fill = ov.attackFill;
        var stroke = ov.attackStroke;
        if (st.kind === "dash") {
          fill = ov.dashFill; stroke = ov.dashStroke;
        } else if (st.kind === "ally" || st.kind === "revive" || st.kind === "self") {
          fill = ov.allyFill; stroke = ov.allyStroke;
        }
        ctx.fillStyle = fill;
        ctx.fillRect(sx + 2, sy + 2, TILE_SIZE - 4, TILE_SIZE - 4);
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(sx + 2.5, sy + 2.5, TILE_SIZE - 5, TILE_SIZE - 5);
      }
    }

    // 3. AoE hover footprint (Front 4-Tile Triangle Cleave / 4-Tile Cross)
    if (Array.isArray(overlay.aoePreviewTiles) && overlay.aoePreviewTiles.length > 0) {
      for (var a = 0; a < overlay.aoePreviewTiles.length; a++) {
        var at = overlay.aoePreviewTiles[a];
        var ax = at.x * TILE_SIZE;
        var ay = at.y * TILE_SIZE;
        ctx.fillStyle = "rgba(244, 63, 94, " + (0.36 + pulse * 0.16).toFixed(3) + ")";
        ctx.fillRect(ax + 1, ay + 1, TILE_SIZE - 2, TILE_SIZE - 2);
        ctx.strokeStyle = "#fda4af";
        ctx.lineWidth = 2;
        ctx.strokeRect(ax + 2, ay + 2, TILE_SIZE - 4, TILE_SIZE - 4);
      }
    }

    // 4. Dash line preview (Ghoul Rush / Backstab Lunge / Ghost Stride)
    if (overlay.dashPreview) {
      var dp = overlay.dashPreview;
      var x1 = (dp.fromX + 0.5) * TILE_SIZE;
      var y1 = (dp.fromY + 0.5) * TILE_SIZE;
      var x2 = (dp.toX + 0.5) * TILE_SIZE;
      var y2 = (dp.toY + 0.5) * TILE_SIZE;
      ctx.save();
      ctx.strokeStyle = "#fbbf24";
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "rgba(251, 191, 36, 0.35)";
      ctx.fillRect(dp.toX * TILE_SIZE + 5, dp.toY * TILE_SIZE + 5, TILE_SIZE - 10, TILE_SIZE - 10);
      ctx.strokeStyle = "#fde047";
      ctx.lineWidth = 2;
      ctx.strokeRect(dp.toX * TILE_SIZE + 5, dp.toY * TILE_SIZE + 5, TILE_SIZE - 10, TILE_SIZE - 10);
      ctx.restore();
    }

    // 5. Move hover path line
    if (Array.isArray(overlay.movePath) && overlay.movePath.length >= 2) {
      ctx.save();
      ctx.strokeStyle = "#7dd3fc";
      ctx.lineWidth = 2.5;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      for (var p = 0; p < overlay.movePath.length; p++) {
        var mp = overlay.movePath[p];
        var mpx = (mp.x + 0.5) * TILE_SIZE;
        var mpy = (mp.y + 0.5) * TILE_SIZE;
        if (p === 0) ctx.moveTo(mpx, mpy);
        else ctx.lineTo(mpx, mpy);
      }
      ctx.stroke();
      ctx.restore();
    }

    // 6. Hovered tile crisp reticle
    if (overlay.hoveredTile) {
      var hx = overlay.hoveredTile.x * TILE_SIZE;
      var hy = overlay.hoveredTile.y * TILE_SIZE;
      ctx.save();
      ctx.strokeStyle = pal.gold || "#fbbf24";
      ctx.lineWidth = 2;
      ctx.strokeRect(hx + 2, hy + 2, TILE_SIZE - 4, TILE_SIZE - 4);
      ctx.restore();
    }
  };

  BattleArenaRenderer.prototype._drawTopPreviews = function (ctx, overlay, nowMs) {
    if (!overlay) return;
    var ov = SEMANTIC_COLORS.overlays;
    var pulse = 0.5 + 0.5 * Math.sin(nowMs / 200);

    // Push trajectory arrow + collision impact burst (drawn ABOVE sprites for clarity)
    if (overlay.pushPreview && !overlay.pushPreview.immune) {
      var pp = overlay.pushPreview;
      var sx = (pp.startX + 0.5) * TILE_SIZE;
      var sy = (pp.startY + 0.5) * TILE_SIZE;
      var ex = (pp.endX + 0.5) * TILE_SIZE;
      var ey = (pp.endY + 0.5) * TILE_SIZE;

      ctx.save();
      // Landing tile indicator
      if (pp.movedTiles > 0) {
        ctx.fillStyle = "rgba(251, 146, 60, 0.30)";
        ctx.fillRect(pp.endX * TILE_SIZE + 4, pp.endY * TILE_SIZE + 4, TILE_SIZE - 8, TILE_SIZE - 8);
        ctx.strokeStyle = ov.pushArrow;
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(pp.endX * TILE_SIZE + 4, pp.endY * TILE_SIZE + 4, TILE_SIZE - 8, TILE_SIZE - 8);
        ctx.setLineDash([]);

        // Thick bright orange directional arrow
        ctx.strokeStyle = ov.pushArrow;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, ey);
        ctx.stroke();

        var ang = Math.atan2(ey - sy, ex - sx);
        ctx.fillStyle = ov.pushFlash;
        ctx.beginPath();
        ctx.moveTo(ex, ey);
        ctx.lineTo(ex - Math.cos(ang - 0.5) * 11, ey - Math.sin(ang - 0.5) * 11);
        ctx.lineTo(ex - Math.cos(ang + 0.5) * 11, ey - Math.sin(ang + 0.5) * 11);
        ctx.closePath();
        ctx.fill();
      }

      // Collision impact starburst icon
      if (pp.collision) {
        var dx = pp.dx || Math.sign(pp.endX - pp.startX);
        var dy = pp.dy || Math.sign(pp.endY - pp.startY);
        var ix = ex + dx * (TILE_SIZE * 0.46);
        var iy = ey + dy * (TILE_SIZE * 0.46);
        var rad = 9 + pulse * 3;
        ctx.fillStyle = ov.pushImpact;
        ctx.strokeStyle = ov.pushFlash;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (var sp = 0; sp < 10; sp++) {
          var r = sp % 2 === 0 ? rad : rad * 0.45;
          var a = (sp * Math.PI) / 5;
          var vx = ix + Math.cos(a) * r;
          var vy = iy + Math.sin(a) * r;
          if (sp === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // Hover target damage / LETHAL callout pills
    if (Array.isArray(overlay.hitPreviews) && overlay.hitPreviews.length > 0) {
      ctx.save();
      ctx.font = "800 11px Consolas, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (var i = 0; i < overlay.hitPreviews.length; i++) {
        var hp = overlay.hitPreviews[i];
        var cx = (hp.x + 0.5) * TILE_SIZE;
        var ty = hp.y * TILE_SIZE - 10;
        var text = "-" + hp.damage;
        if (hp.collisionDmg > 0) text += " (+" + hp.collisionDmg + ")";
        if (hp.targetLethal) text += " KO!";

        var tw = ctx.measureText(text).width;
        var bw = tw + 12;
        var bx = Math.max(4, Math.min(CANVAS_WIDTH - bw - 4, cx - bw / 2));
        var by = Math.max(4, ty - 8);

        ctx.fillStyle = hp.targetLethal ? "rgba(159, 18, 57, 0.95)" : "rgba(15, 13, 16, 0.92)";
        ctx.fillRect(bx, by, bw, 17);
        ctx.strokeStyle = hp.targetLethal ? "#fde047" : "#f43f5e";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, 16);
        ctx.fillStyle = hp.targetLethal ? "#fef08a" : "#fda4af";
        ctx.fillText(text, bx + bw / 2, by + 9);
      }
      ctx.restore();
    }
  };

  // =========================================================================
  // Living Unit Tile Rendering (Ground Ring, 56x56 Sprite, HP/EN Bars, Pips)
  // =========================================================================

  BattleArenaRenderer.prototype._drawLivingUnit = function (ctx, unit, isSelected, isActiveTeam, nowMs) {
    var ctrl = this.getController(unit.unitId, unit.slotIndex);
    var sample = ctrl.sample(nowMs, unit.x, unit.y);
    var tilePxX = sample.tilePxX;
    var tilePxY = sample.tilePxY;
    var cx = tilePxX + TILE_SIZE / 2;
    var teamStyle = unit.team === "player" ? SEMANTIC_COLORS.player : SEMANTIC_COLORS.enemy;
    var exhausted = this.state && this.state.phase === "combat" && isActiveTeam && unit.hasMoved && unit.hasActed;
    var readyPulse = (!exhausted && isActiveTeam && this.state && this.state.phase === "combat")
      ? (0.72 + 0.28 * Math.sin(nowMs / 300))
      : 1;

    // 1. Selected unit corner reticle (theme accent for player, crimson highlight for inspected enemy)
    if (isSelected) {
      var pal = this.themePalette;
      var sPad = 2;
      var corner = 10;
      ctx.save();
      ctx.strokeStyle = unit.team === "enemy" ? SEMANTIC_COLORS.enemy.highlight : (pal.accent || "#ff5e1a");
      ctx.lineWidth = 2.5;
      // 4 crisp corner brackets
      ctx.beginPath();
      ctx.moveTo(tilePxX + sPad, tilePxY + sPad + corner);
      ctx.lineTo(tilePxX + sPad, tilePxY + sPad);
      ctx.lineTo(tilePxX + sPad + corner, tilePxY + sPad);

      ctx.moveTo(tilePxX + TILE_SIZE - sPad - corner, tilePxY + sPad);
      ctx.lineTo(tilePxX + TILE_SIZE - sPad, tilePxY + sPad);
      ctx.lineTo(tilePxX + TILE_SIZE - sPad, tilePxY + sPad + corner);

      ctx.moveTo(tilePxX + sPad, tilePxY + TILE_SIZE - sPad - corner);
      ctx.lineTo(tilePxX + sPad, tilePxY + TILE_SIZE - sPad);
      ctx.lineTo(tilePxX + sPad + corner, tilePxY + TILE_SIZE - sPad);

      ctx.moveTo(tilePxX + TILE_SIZE - sPad - corner, tilePxY + TILE_SIZE - sPad);
      ctx.lineTo(tilePxX + TILE_SIZE - sPad, tilePxY + TILE_SIZE - sPad);
      ctx.lineTo(tilePxX + TILE_SIZE - sPad, tilePxY + TILE_SIZE - sPad - corner);
      ctx.stroke();
      ctx.restore();
    }

    // 2. Ground elliptical faction ring
    ctx.save();
    ctx.globalAlpha = exhausted ? 0.45 : (0.75 * readyPulse);
    ctx.fillStyle = teamStyle.tint;
    ctx.beginPath();
    ctx.ellipse(cx, tilePxY + TILE_SIZE - 13, 17, 5.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = isSelected ? teamStyle.highlight : teamStyle.fill;
    ctx.lineWidth = isSelected ? 2.2 : 1.6;
    ctx.stroke();
    ctx.restore();

    // 3. 56x56 2.5D Sprite anchored bottom-center above the bottom HUD bar
    var drawW = SPRITE_RENDER_SIZE;
    var drawH = Math.round(SPRITE_RENDER_SIZE * sample.scaleY);
    var drawX = Math.round(cx - drawW / 2 + sample.offsetX);
    var drawY = Math.round(tilePxY + TILE_SIZE - 9 - drawH + sample.offsetY);

    ctx.save();
    var unitAlpha = (exhausted ? 0.62 : 1) * sample.alpha;
    var drew = ZombieSpriteCache.drawFrame(ctx, unit.dna, sample.frame, drawX, drawY, drawW, drawH, {
      sheetKey: sample.sheet,
      facing: unit.team === "enemy" ? -1 : 1,
      alpha: unitAlpha
    });

    // Clean silhouette fallback while PNGs finish loading on very first frame
    if (!drew) {
      ctx.globalAlpha = unitAlpha;
      ctx.fillStyle = teamStyle.fill;
      ctx.fillRect(cx - 12, tilePxY + 4, 24, 30);
    }

    // Hurt white/crimson flash overlay
    if (sample.flashAlpha > 0.01) {
      ctx.globalAlpha = sample.flashAlpha;
      ctx.fillStyle = sample.flashColor;
      ctx.fillRect(drawX + 12, drawY + 6, drawW - 24, drawH - 10);
    }
    ctx.restore();

    // 4. Compact Class Badge (bottom-left of tile: S / T / +)
    var hudY = tilePxY + TILE_SIZE - 13;
    var clsStyle = CLASS_BADGE_STYLE[unit.classId] || CLASS_BADGE_STYLE[0];
    ctx.save();
    ctx.fillStyle = clsStyle.bg;
    ctx.fillRect(tilePxX + 2, hudY, 13, 11);
    ctx.strokeStyle = clsStyle.border;
    ctx.lineWidth = 1;
    ctx.strokeRect(tilePxX + 2.5, hudY + 0.5, 12, 10);
    ctx.font = "800 9px Consolas, monospace";
    ctx.fillStyle = clsStyle.text;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(clsStyle.code, tilePxX + 8.5, hudY + 6);
    ctx.restore();

    // 5. Dual HP + EN bars inline immediately to the right of the Class Badge
    var barX = tilePxX + 17;
    var barY = hudY + 1;
    var barW = TILE_SIZE - 20; // spans to tilePxX + 45 (2px right margin)
    var hpRatio = unit.maxHp > 0 ? Math.max(0, Math.min(1, unit.hp / unit.maxHp)) : 0;
    var enRatio = unit.maxEn > 0 ? Math.max(0, Math.min(1, unit.en / unit.maxEn)) : 0;

    // Bar outer frame aligned flush with class badge height (11px)
    ctx.fillStyle = "rgba(8, 7, 10, 0.92)";
    ctx.fillRect(barX - 1, hudY, barW + 2, 11);
    // HP track + fill (5px tall)
    ctx.fillStyle = "#1f1b24";
    ctx.fillRect(barX, barY, barW, 5);
    var hpFillW = Math.round(barW * hpRatio);
    ctx.fillStyle = teamStyle.fill;
    ctx.fillRect(barX, barY, hpFillW, 5);

    // Optional hover damage preview pulse on HP bar
    var previewDmg = this.overlay && this.overlay.previewDamageByUnit
      ? (this.overlay.previewDamageByUnit[unit.unitId] || 0)
      : 0;
    if (previewDmg > 0 && unit.maxHp > 0) {
      var remainRatio = Math.max(0, (unit.hp - previewDmg) / unit.maxHp);
      var remainW = Math.round(barW * remainRatio);
      var blinkAlpha = 0.5 + 0.5 * Math.sin(nowMs / 120);
      ctx.fillStyle = "rgba(254, 240, 138, " + blinkAlpha.toFixed(2) + ")";
      ctx.fillRect(barX + remainW, barY, Math.max(1, hpFillW - remainW), 5);
    }

    // EN track + fill (thin 3px directly below HP, inside the same inline bottom strip)
    ctx.fillStyle = "#1a171f";
    ctx.fillRect(barX, barY + 6, barW, 3);
    ctx.fillStyle = SEMANTIC_COLORS.overlays.enBar;
    ctx.fillRect(barX, barY + 6, Math.round(barW * enRatio), 3);

    // Ready indicator dot (top-left corner of tile, completely clear of head and bottom bar)
    if (this.state && this.state.phase === "combat" && isActiveTeam && (!unit.hasMoved || !unit.hasActed)) {
      ctx.fillStyle = "rgba(8, 7, 10, 0.85)";
      ctx.fillRect(tilePxX + 2, tilePxY + 2, 7, 7);
      ctx.fillStyle = !unit.hasActed ? "#4ade80" : "#38bdf8";
      ctx.fillRect(tilePxX + 3, tilePxY + 3, 5, 5);
    }

    // 6. Status effect micro-pips (bottom-right / right side, up to 3 visible)
    var statusKeys = unit.statuses ? Object.keys(unit.statuses) : [];
    if (statusKeys.length > 0) {
      ctx.save();
      ctx.font = "800 7px Consolas, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      var maxPips = Math.min(3, statusKeys.length);
      for (var si = 0; si < maxPips; si++) {
        var meta = STATUS_PIP_META[statusKeys[si]];
        if (!meta) continue;
        var pipX = tilePxX + TILE_SIZE - 19;
        var pipY = tilePxY + 3 + si * 10;
        ctx.fillStyle = meta.bg;
        ctx.fillRect(pipX, pipY, 18, 9);
        ctx.strokeStyle = meta.text;
        ctx.lineWidth = 0.75;
        ctx.strokeRect(pipX + 0.5, pipY + 0.5, 17, 8);
        ctx.fillStyle = meta.text;
        ctx.fillText(meta.code, pipX + 9, pipY + 5);
      }
      ctx.restore();
    }
  };

  // =========================================================================
  // Combat VFX & Floating Text Pass
  // =========================================================================

  BattleArenaRenderer.prototype._drawVfxAndTexts = function (ctx, nowMs) {
    // 1. VFX particles/arcs
    var aliveVfx = [];
    for (var i = 0; i < this.vfxList.length; i++) {
      var v = this.vfxList[i];
      if (nowMs < v.createdAt) {
        aliveVfx.push(v);
        continue;
      }
      var t = (nowMs - v.createdAt) / v.durationMs;
      if (t >= 1) continue;
      aliveVfx.push(v);

      ctx.save();
      if (v.kind === "slash") {
        ctx.translate(v.x, v.y);
        ctx.rotate(v.angle);
        ctx.strokeStyle = v.color;
        ctx.lineWidth = 4 * (1 - t) + 1;
        ctx.globalAlpha = 1 - t;
        ctx.beginPath();
        ctx.arc(-6, 0, 18 + t * 8, -0.95, 0.95);
        ctx.stroke();
      } else if (v.kind === "cleave") {
        ctx.globalAlpha = (1 - t) * 0.65;
        ctx.fillStyle = v.color;
        for (var ci = 0; ci < v.tiles.length; ci++) {
          var ct = v.tiles[ci];
          ctx.fillRect(ct.x * TILE_SIZE + 3, ct.y * TILE_SIZE + 3, TILE_SIZE - 6, TILE_SIZE - 6);
        }
      } else if (v.kind === "cross") {
        ctx.strokeStyle = v.color;
        ctx.lineWidth = 3 * (1 - t) + 1;
        ctx.globalAlpha = 1 - t;
        var rad = 12 + t * 48;
        ctx.beginPath();
        ctx.arc(v.x, v.y, rad, 0, Math.PI * 2);
        ctx.stroke();
      } else if (v.kind === "push") {
        ctx.strokeStyle = "#fb923c";
        ctx.lineWidth = 3;
        ctx.globalAlpha = (1 - t) * 0.85;
        ctx.beginPath();
        ctx.moveTo(v.x1, v.y1);
        ctx.lineTo(v.x2, v.y2);
        ctx.stroke();
        if (v.collision) {
          var br = 6 + t * 18;
          ctx.strokeStyle = "#fef08a";
          ctx.lineWidth = 2.5 * (1 - t);
          ctx.beginPath();
          ctx.arc(v.ix, v.iy, br, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else if (v.kind === "aura") {
        ctx.strokeStyle = v.color;
        ctx.lineWidth = 2.5;
        ctx.globalAlpha = 1 - t;
        ctx.beginPath();
        ctx.ellipse(v.x, v.y - t * 24, 16 + t * 6, 6, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (v.kind === "orb") {
        var et = easeOutCubic(t);
        var ox = v.x1 + (v.x2 - v.x1) * et;
        var oy = v.y1 + (v.y2 - v.y1) * et - Math.sin(t * Math.PI) * 28;
        ctx.globalAlpha = 1 - t * 0.35;
        ctx.fillStyle = v.color;
        ctx.beginPath();
        ctx.arc(ox, oy, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(ox, oy, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    this.vfxList = aliveVfx;

    // 2. Floating combat text
    var aliveTexts = [];
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (var j = 0; j < this.floatingTexts.length; j++) {
      var ft = this.floatingTexts[j];
      if (nowMs < ft.createdAt) {
        aliveTexts.push(ft);
        continue;
      }
      var fProg = (nowMs - ft.createdAt) / ft.durationMs;
      if (fProg >= 1) continue;
      aliveTexts.push(ft);

      var fy = ft.y - easeOutCubic(fProg) * ft.risePx;
      var fAlpha = fProg < 0.7 ? 1 : Math.max(0, 1 - (fProg - 0.7) / 0.3);
      ctx.globalAlpha = fAlpha;
      ctx.font = "900 " + ft.fontSize + "px Consolas, monospace";
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = ft.stroke;
      ctx.strokeText(ft.text, ft.x, fy);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, fy);
    }
    ctx.restore();
    this.floatingTexts = aliveTexts;
  };

  // =========================================================================
  // Master Frame Render (Strict Y-Sorted Depth Pass: y = 0 -> 12)
  // =========================================================================

  BattleArenaRenderer.prototype.render = function (timestamp) {
    if (!this.ctx) return;
    var nowMs = timestamp || (typeof performance !== "undefined" ? performance.now() : Date.now());
    var ctx = this.ctx;

    ctx.save();
    ctx.imageSmoothingEnabled = false;

    // Micro screen shake on collision impact
    if (nowMs < this.screenShake.until) {
      var sx = (Math.sin(nowMs * 0.09) * this.screenShake.magnitude);
      var sy = (Math.cos(nowMs * 0.11) * this.screenShake.magnitude * 0.6);
      ctx.translate(sx, sy);
    }

    // 1. Pre-baked crypt flagstones
    var floor = this._ensureFloorCache();
    if (floor) {
      ctx.drawImage(floor, 0, 0);
    } else {
      ctx.fillStyle = this.themePalette.bg;
      ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    }

    // 2. Soul Well 12-tile diamond zone floor auras
    var wellsEval = (this.state && BE) ? BE.evaluateWells(this.state) : null;
    this._drawWellZones(ctx, wellsEval, nowMs);

    // 3. Tactical tile overlays (deploy zones, BFS, skill range, cleave AoE, dash line)
    this._drawTacticalOverlays(ctx, this.overlay, nowMs);

    // 4. Y-sorted depth pass (rows y = 0 -> 12): Soul Well obelisks + Gravestones + Living Units
    var wells = BE ? BE.SOUL_WELLS : [];
    var units = this.state && Array.isArray(this.state.units) ? this.state.units : [];
    var selectedId = this.overlay ? this.overlay.selectedUnitId : null;
    var inspectedEnemyId = this.overlay ? this.overlay.inspectedEnemyId : null;
    var activeTeam = this.state ? this.state.activeTeam : "player";
    var round = this.state ? this.state.round : 1;

    for (var row = 0; row < GRID_HEIGHT; row++) {
      // Draw any Soul Well obelisk centered on this row
      for (var wi = 0; wi < wells.length; wi++) {
        if (wells[wi].cy === row) {
          this._drawWellObelisk(ctx, wells[wi], wellsEval ? wellsEval[wi] : null, round, nowMs);
        }
      }
      // Draw gravestones on this row
      for (var gi = 0; gi < units.length; gi++) {
        var gu = units[gi];
        if (gu.state === "gravestone" && gu.y === row && gu.x >= 0) {
          this._drawGravestone(ctx, gu, nowMs);
        }
      }
      // Draw living units on this row
      for (var ui = 0; ui < units.length; ui++) {
        var lu = units[ui];
        if (lu.state === "alive" && lu.y === row && lu.x >= 0) {
          this._drawLivingUnit(ctx, lu, lu.unitId === selectedId || lu.unitId === inspectedEnemyId, lu.team === activeTeam, nowMs);
        }
      }
    }

    // 5. Push arrow / collision starburst & hover damage pills (always crisp above sprites)
    this._drawTopPreviews(ctx, this.overlay, nowMs);

    // 6. Combat VFX & floating combat text
    this._drawVfxAndTexts(ctx, nowMs);

    ctx.restore();
  };

  // =========================================================================
  // Public API Export
  // =========================================================================

  return {
    TILE_SIZE: TILE_SIZE,
    CANVAS_WIDTH: CANVAS_WIDTH,
    CANVAS_HEIGHT: CANVAS_HEIGHT,
    SPRITE_FRAME_W: SPRITE_FRAME_W,
    SPRITE_FRAME_H: SPRITE_FRAME_H,
    SPRITE_FRAMES: SPRITE_FRAMES,
    SPRITE_STRIP_W: SPRITE_STRIP_W,
    SPRITE_RENDER_SIZE: SPRITE_RENDER_SIZE,
    SEMANTIC_COLORS: SEMANTIC_COLORS,
    CLASS_BADGE_STYLE: CLASS_BADGE_STYLE,
    STATUS_PIP_META: STATUS_PIP_META,
    ANIM_MANIFEST: ANIM_MANIFEST,
    SPRITE_SHEETS: SPRITE_SHEETS,
    ZombieSpriteCache: ZombieSpriteCache,
    SpriteController: SpriteController,
    BattleArenaRenderer: BattleArenaRenderer,
    readThemePalette: readThemePalette,
    getZombieColors: getZombieColors,
    cosineGradient: cosineGradient
  };
});
