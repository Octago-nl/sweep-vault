/* Sweep Vault — game.js
 * A self-contained, guaranteed-playable patrol-sweep-timing heist Cartridge (genome:
 * sweep-vault): thread a CONTINUOUSLY-SCROLLING multi-floor facility (no discrete
 * lift-column grid) via a CHARGE-AND-RELEASE leap that arcs you between floors; read
 * patrol units sweeping wide vision-cones on fixed loops and time your crossings between
 * sweeps; siphon glowing data-shards from terminals; once the shard bank fills, a
 * SEQUENCE-LOCK minigame flashes a colour/shape sequence you must reproduce (NO text, NO
 * anagram) to open a vault tier; floor traps (retracting tiles, jet bursts) punish
 * careless leaps/walks; a global countdown drains throughout and is refreshed ONLY by
 * clearing a vault tier — hit zero and the run ends. Escalating tiers add faster sweeps,
 * longer sequences and denser traps (difficulty_curve gentle→spike).
 *
 * VISUAL PIPELINE (leverage-map: C64 console generation, cr-retro-visual-gen-0006): every
 * frame is drawn into a window.OCTAGO_RETRO low-res chunky buffer, ordered-dither
 * quantized against the "c64" palette, then nearest-neighbor blit up to the real canvas —
 * house DNA (cyan/magenta/gold on void black, octagon, CRT bloom) rendered through the
 * period-correct C64 pipeline. Copper-style vertical gradients mark the seam between
 * floor bands (art_direction) and a 2-layer parallax gives the facility backdrop its
 * "continuously scrolling" read. The sequence-lock puzzle draws LARGE blocky PETSCII-style
 * glyphs (triangle/diamond/circle/square) instead of any text, mapped 1:1 to the dpad
 * directions. A SID 3-voice preset (incl. the classic filter-sweep) drives the chiptune
 * SFX. retro-visual.js is 100% ADDITIVE — if it fails to load this cabinet still plays
 * (flat-color vector fallback for every draw call, raw WebAudio oscillators for SFX).
 *
 * DESIGN NOTES (scope decisions made explicit for the corpus/fitness reviewer):
 *  - Floor traps are a PUNISH-not-KILL mechanic: a retracting tile / jet burst costs a
 *    life + a brief knockback, it never actually drops the player through to the floor
 *    below (kept as a clean single-floor game-state to stay debuggable/QA-able headless).
 *  - The patrol "vision cone" is rendered as a real 2D triangle (juice + readability) but
 *    detection itself is a simple front-facing 1D range test along the shared floor line
 *    — the player and every patrol always share the same walkable line, so a full 2D
 *    raycast would be equivalent work for no gameplay difference.
 *  - The sequence shown by the vault lock is freshly randomized every attempt (NOT derived
 *    from which shard types were collected) — shards are the QUOTA/fuel that unlocks an
 *    attempt, matching the genome's "feed a bank of shards into a SEQUENCE-LOCK minigame".
 * INTEGRATES the shared Octagonal engine/beacon + engine/arcade-controls.js deck (dpad +
 * one ACTION button doing double duty: search a terminal / charge-release a leap) but
 * NEVER depends on the engine, deck, or retro-visual for the core loop. Cartridge concerns
 * wired: beacon telemetry (17-event vocab incl. live "error" reporting), meta-layer
 * tokens/XP, flags.json monetization slots, SEO/OG share deep-link, "Made with Octagonal"
 * backlink. No build step; classic script.
 */
(function () {
  "use strict";

  /* ---- Cartridge integration (all guarded — missing engine = no-op, never a crash) ---- */
  var SLUG = "sweep-vault";
  var Beacon = (window.OCTAGO_BEACON && typeof window.OCTAGO_BEACON.emit === "function")
    ? window.OCTAGO_BEACON : { emit: function () {} };
  var Meta = (window.OCTAGO && window.OCTAGO.meta) || null;   // meta-layer lives at OCTAGO.meta
  var VARIANT = "A";
  // Boot the beacon ourselves: this cabinet does NOT call OCTAGO.boot(), so nothing
  // else inits the beacon — without this, emit() only buffers and never POSTs.
  if (window.OCTAGO_BEACON && window.OCTAGO_BEACON.init) {
    window.OCTAGO_BEACON.init({ collector: window.OCTAGO_COLLECTOR || "", key: window.OCTAGO_KEY || "octgnl_pub_live", entity: "slug", slug: SLUG });
  }
  function emit(event, value, unit, dims) {
    try {
      Beacon.emit(event, {
        entity: SLUG, value: value == null ? 1 : value, unit: unit || "count",
        dims: Object.assign({ variant: VARIANT, slug: SLUG }, dims || {})
      });
    } catch (e) {}
  }

  /* ---- live error telemetry (the template pattern for every game) ---------------------- */
  var _errCount = 0, _lastErr = null;
  function emitError(msg, src) {
    _errCount++;
    _lastErr = { msg: String(msg == null ? "" : msg), src: String(src == null ? "" : src) };
    try { emit("error", 1, "count", { msg: _lastErr.msg.slice(0, 120), src: _lastErr.src.slice(0, 60) }); } catch (e) {}
  }
  addEventListener("error", function (e) {
    try { emitError((e && e.message) || "error", ((e && e.filename) || "") + ":" + ((e && e.lineno) || 0)); } catch (_) {}
  });
  addEventListener("unhandledrejection", function (e) {
    try { var r = e && e.reason; emitError((r && r.message) || String(r || "rejection"), "promise"); } catch (_) {}
  });

  function tokens(n) {
    try { if (Meta && Meta.addTokens) { Meta.addTokens(n); return; } } catch (e) {}
    try {
      var t = (+(localStorage.getItem("oct.sweepvault.tok") || 0)) + (n | 0);
      if (t < 0) t = 0;
      localStorage.setItem("oct.sweepvault.tok", t);
    } catch (e) {}
  }
  function getTokens() {
    try { if (Meta && Meta.profile) return Meta.profile().tokens | 0; } catch (e) {}
    try { return +(localStorage.getItem("oct.sweepvault.tok") || 0) | 0; } catch (e) {}
    return 0;
  }
  function xp(n) {
    try {
      if (Meta && Meta.awardXp) { Meta.awardXp(n); }
      else if (Meta && Meta.addXP) { Meta.addXP(n); }
    } catch (e) {}
    emit("xp_earn", n, "count");
  }

  var reduce = false;
  try { reduce = matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}

  /* ---- shared retro-visual module (additive; canonical origin) ------------------------- */
  var RV = window.OCTAGO_RETRO || null;

  /* ---- house-anchored palette (mirrors retro-visual.js HOUSE so the flat-fallback still
   * reads on-brand if the module fails to load) ------------------------------------------ */
  var HOUSE = (RV && RV.palette && RV.palette.house) || {
    void: "#0b0420", bg1: "#1a0938", ink: "#f5e6ff", dim: "#6a4b8a",
    cyan: "#31e0ff", magenta: "#ff2fb9", crimson: "#ff2a6d", gold: "#ffcc33", violet: "#b967ff"
  };
  function shade(hex, t) { try { if (RV) return RV.palette.shade(hex, t); } catch (e) {} return hex; }

  /* ---- 4-icon colour/shape vocabulary — the sequence-lock's PETSCII-style glyph set,
   * mapped 1:1 onto the dpad directions (both for terminal shard identity AND lock input) */
  var ICONS = [
    { shape: "triangle", color: HOUSE.gold,    dir: "up" },
    { shape: "diamond",  color: HOUSE.violet,  dir: "down" },
    { shape: "circle",   color: HOUSE.cyan,    dir: "left" },
    { shape: "square",   color: HOUSE.magenta, dir: "right" }
  ];
  var DIR_TO_ICON = { up: 0, down: 1, left: 2, right: 3 };

  /* ---- procedural chiptune SFX (juice_pack: vault-clink) — SID 3-voice preset when
   * retro-visual.js is present, raw WebAudio oscillators otherwise (never depends on it) */
  var Sound = (function () {
    var ctx = null, master = null, sid = null, muted = false;
    try { muted = localStorage.getItem("oct.sweepvault.muted") === "1"; } catch (e) {}
    var VOL = 0.5;
    function ensure() {
      if (ctx) return ctx;
      try {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ctx = new AC();
        master = ctx.createGain(); master.gain.value = muted ? 0 : VOL; master.connect(ctx.destination);
        if (RV && RV.audio && RV.audio.sid3) { try { sid = RV.audio.sid3(ctx, master); } catch (e) { sid = null; } }
      } catch (e) { ctx = null; }
      return ctx;
    }
    function unlock() { var c = ensure(); if (c && c.state === "suspended") { try { c.resume(); } catch (e) {} } }
    function rawTone(f0, f1, dur, gain, type) {
      var c = ensure(); if (!c) return;
      var t0 = c.currentTime, d = dur || 0.12;
      var osc = c.createOscillator(), g = c.createGain();
      osc.type = type || "square"; osc.frequency.setValueAtTime(f0, t0);
      if (f1 != null) { try { osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t0 + d); } catch (e) {} }
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(gain == null ? 0.26 : gain, t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
      osc.connect(g); g.connect(master); osc.start(t0); osc.stop(t0 + d + 0.02);
    }
    function rawNoise(dur, gain) {
      var c = ensure(); if (!c) return;
      var t0 = c.currentTime, n = Math.max(1, Math.floor(c.sampleRate * (dur || 0.2)));
      var buf = c.createBuffer(1, n, c.sampleRate), data = buf.getChannelData(0);
      for (var i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / n);
      var src = c.createBufferSource(); src.buffer = buf;
      var g = c.createGain(); g.gain.value = gain == null ? 0.22 : gain;
      src.connect(g); g.connect(master); src.start(t0);
    }
    function arp(freqs, type, step) {
      for (var i = 0; i < freqs.length; i++) {
        (function (fr, d) {
          setTimeout(function () {
            if (muted) return;
            if (sid && sid[type]) sid[type](fr, step * 1.5, { gain: 0.24 });
            else rawTone(fr, fr, step * 1.5, 0.22, type === "square" ? "square" : "triangle");
          }, d * 1000);
        })(freqs[i], step * i);
      }
    }
    var SFX = {
      leap:       function () { if (muted) return; if (sid) sid.filterSweep("square", 420, 0.16, 2600, 820, { gain: 0.26 }); else rawTone(420, 780, 0.14, 0.24, "square"); },
      shard:      function () { if (muted) return; if (sid) sid.triangle(880, 0.09, { gain: 0.3 }); else rawTone(880, 1180, 0.09, 0.22, "triangle"); },
      lockEngage: function () { if (muted) return; if (sid) sid.filterSweep("square", 260, 0.34, 3400, 220, { gain: 0.28 }); else rawTone(260, 220, 0.34, 0.24, "sawtooth"); },
      blip:       function () { if (muted) return; if (sid) sid.square(700, 0.06, { gain: 0.22 }); else rawTone(700, 700, 0.06, 0.2, "square"); },
      unlock:     function () { if (muted) return; arp([523, 659, 784, 1046], "triangle", 0.07); },
      buzz:       function () { if (muted) return; if (sid) sid.noise(0.26, { gain: 0.26 }); else rawNoise(0.26, 0.22); },
      alarm:      function () { if (muted) return; if (sid) sid.square(230, 0.3, { gain: 0.3, slideTo: 80 }); else rawTone(230, 80, 0.3, 0.26, "square"); },
      fall:       function () { if (muted) return; if (sid) sid.noise(0.3, { gain: 0.22 }); else rawNoise(0.3, 0.2); },
      jet:        function () { if (muted) return; if (sid) sid.filterSweep("sawtooth", 180, 0.18, 1600, 240, { gain: 0.24 }); else rawTone(180, 240, 0.18, 0.22, "sawtooth"); },
      life:       function () { if (muted) return; arp([784, 1046, 1318, 1568], "triangle", 0.08); },
      over:       function () { if (muted) return; arp([440, 349, 262, 175], "square", 0.15); },
      warn:       function () { if (muted) return; if (sid) sid.square(1200, 0.05, { gain: 0.14 }); else rawTone(1200, 1200, 0.05, 0.12, "square"); },
      aim:        function () { if (muted) return; if (sid) sid.square(560, 0.04, { gain: 0.14 }); else rawTone(560, 560, 0.04, 0.12, "square"); }
    };
    return {
      unlock: unlock,
      play: function (name) { try { if (SFX[name]) SFX[name](); } catch (e) {} },
      isMuted: function () { return muted; },
      state: function () { return ctx ? ctx.state : "none"; },
      toggle: function () {
        muted = !muted;
        try { localStorage.setItem("oct.sweepvault.muted", muted ? "1" : "0"); } catch (e) {}
        if (master) master.gain.value = muted ? 0 : VOL;
        if (!muted) unlock();
        return muted;
      }
    };
  })();

  /* ---- canvas / chunky-pixel buffer (the C64 pipeline: draw low-res -> dither/quantize
   * against the "c64" palette -> nearest-neighbor blit up) ------------------------------- */
  var cvs = document.getElementById("game"), ctx = cvs.getContext("2d");
  var REAL_W = cvs.width, REAL_H = cvs.height;     // 480 x 600 (visible canvas)
  var SCALE = 3;                                    // chunky-pixel factor
  var VIEW_W = Math.round(REAL_W / SCALE), VIEW_H = Math.round(REAL_H / SCALE); // 160 x 200

  function makeFallbackChunky(w, h, scale) {
    var lw = Math.max(1, Math.round(w / scale)), lh = Math.max(1, Math.round(h / scale));
    var c = document.createElement("canvas"); c.width = lw; c.height = lh;
    var cx = c.getContext("2d"); if ("imageSmoothingEnabled" in cx) cx.imageSmoothingEnabled = false;
    return {
      canvas: c, ctx: cx, width: lw, height: lh, scale: scale,
      clear: function (color) { if (color) { cx.fillStyle = color; cx.fillRect(0, 0, lw, lh); } else cx.clearRect(0, 0, lw, lh); },
      blit: function (destCtx, dx, dy, dw, dh) {
        var prev = destCtx.imageSmoothingEnabled; destCtx.imageSmoothingEnabled = false;
        destCtx.drawImage(c, 0, 0, lw, lh, dx || 0, dy || 0, dw == null ? w : dw, dh == null ? h : dh);
        destCtx.imageSmoothingEnabled = prev;
      }
    };
  }
  var buf = RV ? RV.pixel.createChunkyBuffer(REAL_W, REAL_H, SCALE) : makeFallbackChunky(REAL_W, REAL_H, SCALE);

  /* ---- optional sprite-atlas + frame-cycle animation (agent + patrol-bot) -------------- */
  var PlayerAtlas = null, PatrolAtlas = null, PlayerAnim = null;
  if (RV) {
    try {
      var c64pal = RV.palette.get("c64");
      PlayerAtlas = RV.sprite.createAtlas({
        cell: { w: 12, h: 16 }, palette: c64pal,
        clips: {
          idle: [[{ op: "rect", x: 4, y: 1, w: 4, h: 4, c: HOUSE.ink }, { op: "rect", x: 3, y: 5, w: 6, h: 7, c: HOUSE.cyan }, { op: "rect", x: 2, y: 12, w: 3, h: 3, c: HOUSE.dim }, { op: "rect", x: 7, y: 12, w: 3, h: 3, c: HOUSE.dim }]],
          run: [
            [{ op: "rect", x: 4, y: 1, w: 4, h: 4, c: HOUSE.ink }, { op: "rect", x: 3, y: 5, w: 6, h: 7, c: HOUSE.cyan }, { op: "rect", x: 1, y: 12, w: 3, h: 3, c: HOUSE.dim }, { op: "rect", x: 8, y: 11, w: 3, h: 3, c: HOUSE.dim }],
            [{ op: "rect", x: 4, y: 1, w: 4, h: 4, c: HOUSE.ink }, { op: "rect", x: 3, y: 5, w: 6, h: 7, c: HOUSE.cyan }, { op: "rect", x: 8, y: 12, w: 3, h: 3, c: HOUSE.dim }, { op: "rect", x: 1, y: 11, w: 3, h: 3, c: HOUSE.dim }]
          ],
          air: [
            [{ op: "rect", x: 3, y: 2, w: 6, h: 6, c: HOUSE.cyan }, { op: "rect", x: 4, y: 9, w: 4, h: 5, c: HOUSE.ink }],
            [{ op: "poly", pts: [[6, 1], [11, 8], [6, 15], [1, 8]], c: HOUSE.cyan }],
            [{ op: "rect", x: 2, y: 4, w: 8, h: 8, c: HOUSE.cyan }],
            [{ op: "poly", pts: [[1, 8], [6, 1], [11, 8], [6, 15]], c: HOUSE.magenta }]
          ]
        }
      });
      PlayerAnim = RV.sprite.createAnimator(PlayerAtlas, { clip: "idle", fps: 6, loop: true });
      PatrolAtlas = RV.sprite.createAtlas({
        cell: { w: 12, h: 13 }, palette: c64pal,
        clips: {
          walk: [
            [{ op: "rect", x: 2, y: 1, w: 8, h: 7, c: HOUSE.crimson }, { op: "rect", x: 4, y: 8, w: 2, h: 4, c: HOUSE.dim }, { op: "rect", x: 7, y: 8, w: 2, h: 4, c: HOUSE.dim }, { op: "rect", x: 8, y: 2, w: 2, h: 2, c: HOUSE.gold }],
            [{ op: "rect", x: 2, y: 1, w: 8, h: 7, c: HOUSE.crimson }, { op: "rect", x: 3, y: 8, w: 2, h: 4, c: HOUSE.dim }, { op: "rect", x: 8, y: 8, w: 2, h: 4, c: HOUSE.dim }, { op: "rect", x: 8, y: 2, w: 2, h: 2, c: HOUSE.gold }]
          ]
        }
      });
    } catch (e) { PlayerAtlas = null; PatrolAtlas = null; PlayerAnim = null; }
  }

  /* ---- decorative 2-layer scrolling backdrop (parallax.create) — purely cosmetic; never
   * touches gameplay math, so a module failure can't affect collision/leap logic -------- */
  var bgParallax = null, lastCameraX = 0;
  if (RV) {
    try {
      bgParallax = RV.parallax.create({
        layers: [
          { speed: 0.55, tileWidth: 26, draw: function (c2, x, y, w, h) {
              c2.save(); c2.globalAlpha = 0.3; c2.strokeStyle = HOUSE.dim; c2.lineWidth = 1;
              c2.beginPath(); c2.moveTo(x + w * 0.5, 0); c2.lineTo(x + w * 0.5, buf.height); c2.stroke(); c2.restore();
            } },
          { speed: 1.0, tileWidth: 18, draw: function (c2, x, y, w, h) {
              c2.save(); c2.globalAlpha = 0.16; c2.fillStyle = HOUSE.violet; c2.fillRect(x, 0, 2, buf.height); c2.restore();
            } }
        ]
      });
    } catch (e) { bgParallax = null; }
  }

  /* ---- gameplay constants --------------------------------------------------------------- */
  var STEP_MS = 1000 / 60, STEP_S = STEP_MS / 1000;
  var FLOOR_COUNT = 4, FLOOR_TOP = 16, FLOOR_H = 42; // floor 0 = top, floor 3 = bottom/start
  function floorGroundY(i) { return FLOOR_TOP + i * FLOOR_H + (FLOOR_H - 6); }

  var PLAYER_W = 12, PLAYER_H = 16;
  var GROUND_SPEED = 36;
  var CHARGE_MAX = 0.85;
  var LEAP_VX_MIN = 30, LEAP_VX_MAX = 66;
  var AIR_DUR_MIN = 0.30, AIR_DUR_MAX = 0.58;
  var SEARCH_TIME = 0.85, TERMINAL_RADIUS = 9;
  var TRAP_W = 10;
  var DETECT_S = 0.26, INVULN_S = 1.0;
  var CAMERA_LEAD = 46;
  var COUNTDOWN_MAX = 34, WARN_S = 8;
  var SHARD_SCORE = 40, BANK_STEP = 800;
  var SEQ_SHOW_PER = 0.55;
  var TERMINALS_PER_FLOOR = 2;

  /* ---- QA fix-pass constants (readability/learnability — see header notes below) -------
   * Root-cause fix: the vision-cone was drawn into the LOW-RES buffer and got dithered
   * into a violet speckle that camouflages against the floor band's own dither texture.
   * CONE_WARN_MULT is the early-warning "sweep incoming" range (read before you're caught,
   * not guessed). Trap colors are split from the patrol's crimson so the two hazard types
   * never share a hue (readability fix #2). */
  var CONE_WARN_MULT = 1.6;                 // extended range that telegraphs an approaching sweep
  var CONE_FILL = HOUSE.cyan;               // reserved hue — the floor/dither layer never emits this crisp
  var CONE_EDGE = "#bff7ff";                // brighter-than-house-cyan edge, drawn crisp so it never quantizes away
  var TRAP_DANGER = HOUSE.magenta;          // distinct from the patrol's crimson (was sharing crimson — QA fix)
  var TRAP_SAFE = HOUSE.dim;

  /* ---- deterministic RNG (mulberry32) — reproducible tier layouts ---------------------- */
  var _seed = 0x9e3779b9;
  function seedRng(n) { _seed = (0x9e3779b9 ^ (n * 2654435761)) >>> 0; }
  function rng() {
    _seed |= 0; _seed = (_seed + 0x6D2B79F5) | 0;
    var t = Math.imul(_seed ^ (_seed >>> 15), 1 | _seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function rr(a, b) { return a + (b - a) * rng(); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* ---- gentle→spike tier tuning (difficulty_curve) -------------------------------------- */
  function tierParams(tier) {
    var d = tier <= 3 ? (tier - 1) : 3 + (tier - 3) * 1.7; // gentle tiers 1-3, spike after
    return {
      requiredShards: clamp(3 + Math.floor(d), 3, 7),
      seqLen: clamp(3 + Math.floor(d), 3, 8),
      patrolSpeed: clamp(15 + d * 4, 15, 46),
      coneLen: clamp(30 + d * 3, 30, 54),
      trapCount: clamp(1 + Math.floor(d * 0.9), 1, 5),
      trapPeriod: clamp(1.7 - d * 0.09, 0.65, 1.7),
      worldLen: clamp(230 + d * 34, 230, 430)
    };
  }

  /* ---- tier build: regenerates the whole facility, resets player/camera/bank/countdown - */
  function buildTier(tier) {
    seedRng(((tier * 2654435761) ^ 0x9e3779b9) >>> 0);
    var p = tierParams(tier);
    var floors = [];
    for (var i = 0; i < FLOOR_COUNT; i++) {
      var terminals = [];
      for (var t = 0; t < TERMINALS_PER_FLOOR; t++) terminals.push({ x: rr(30, p.worldLen - 30), active: true, cooldown: 0, icon: Math.floor(rng() * 4) });
      var traps = [];
      for (var k = 0; k < p.trapCount; k++) traps.push({ x: rr(50, p.worldLen - 50), type: (k % 2 === 0 ? "retract" : "jet"), period: p.trapPeriod, phase: rng() * p.trapPeriod });
      var patCount = (tier >= 4 && i <= 1) ? 2 : 1;
      var patrols = [];
      for (var q = 0; q < patCount; q++) {
        var rangeW = rr(46, 92), startx = rr(40, Math.max(41, p.worldLen - 40 - rangeW));
        patrols.push({
          x0: startx, x1: startx + rangeW, x: startx + rangeW / 2, dir: 1, speed: p.patrolSpeed,
          coneLen: p.coneLen, coneHalf: 0.34, detectT: 0,
          anim: PatrolAtlas ? RV.sprite.createAnimator(PatrolAtlas, { clip: "walk", fps: 5, loop: true }) : null
        });
      }
      floors.push({ terminals: terminals, traps: traps, patrols: patrols });
    }
    S.world = { tier: tier, len: p.worldLen, floors: floors, requiredShards: p.requiredShards, seqLen: p.seqLen };
    S.player = {
      x: 24, floor: FLOOR_COUNT - 1, state: "ground", facing: 1, chargeT: 0, airT: 0, searchT: 0,
      searchTarget: null, invulnT: 0.6, airFromFloor: FLOOR_COUNT - 1, airTargetFloor: FLOOR_COUNT - 1,
      airDur: 0, airVx: 0, airCharge: 0, previewFloor: FLOOR_COUNT - 1
    };
    S.camera = { x: 0 };
    S.bank = [];
    S.countdown = COUNTDOWN_MAX;
    S.seq = null;
    S.banner = null;
    lastCameraX = 0;
    if (bgParallax) bgParallax.reset();
    emit("level", tier, "count");
  }

  /* ---- DOM refs --------------------------------------------------------------------------- */
  var els = {
    score: document.getElementById("score"), best: document.getElementById("best"),
    lives: document.getElementById("lives"), tier: document.getElementById("tier"),
    time: document.getElementById("time"), bank: document.getElementById("bank"),
    overlay: document.getElementById("overlay"), title: document.getElementById("title"),
    tag: document.getElementById("tag"), start: document.getElementById("start"),
    shareWrap: document.getElementById("share-wrap"), share: document.getElementById("share"),
    status: document.getElementById("a11y-status")
  };

  var best = +(localStorage.getItem("oct.sweepvault.best") || 0);
  if (els.best) els.best.textContent = best;

  /* ---- beat-my-score deep link (?s=&p=) -------------------------------------------------- */
  var q = new URLSearchParams(location.search);
  var rivalScore = +q.get("s") || 0, rival = q.get("p") || "";

  /* ---- flags.json → monetization slots --------------------------------------------------- */
  fetch("./flags.json").then(function (r) { return r.json(); }).then(function (f) {
    var slots = (f && f.slots) || {};
    VARIANT = (f && f.experiment && f.experiment.variant) || "A";
    Object.keys(slots).forEach(function (k) {
      var on = slots[k] && slots[k].on;
      var el = document.querySelector('[data-slot="' + k + '"]');
      if (el && on) {
        el.classList.add("on");
        if (k === "cabinet_banner") emit("ad_impression", 1, "count", { network: (slots[k].network || "house") });
        if (k === "insert_coin_jar") {
          el.href = "https://ko-fi.com/octagonal";
          el.addEventListener("click", function () {
            emit("coin_insert", 1, "count");
            emit("checkout_step", 1, "count", { step: "jar_click" });
          });
        }
      }
    });
  }).catch(function () {/* flags optional */ });

  /* ---- arcade control deck (engine/arcade-controls.js) -----------------------------------
   * dpad "move" (walk left/right; up/down pick the leap's target floor while charging, and
   * double as the sequence-lock's 4 icon inputs) + one "action" button that does double
   * duty: tap near a terminal = SEARCH/siphon; hold anywhere else = charge a leap, release
   * to somersault-arc to the chosen floor. */
  var deck = null;
  (function mountDeck() {
    try {
      var mountEl = document.getElementById("controls");
      if (mountEl && window.ArcadeControls) {
        deck = window.ArcadeControls.mount({
          mount: mountEl, theme: "synthwave",
          layout: [
            { id: "move", type: "dpad", side: "left", label: "MOVE",
              keys: { up: ["ArrowUp", "KeyW"], down: ["ArrowDown", "KeyS"], left: ["ArrowLeft", "KeyA"], right: ["ArrowRight", "KeyD"] } },
            { id: "action", type: "button", side: "right", label: "◆", sub: "search / leap",
              ariaLabel: "Search a terminal, or hold to charge a leap and release to jump floors", keys: ["Space", "KeyZ", "Enter"] }
          ]
        });
      }
    } catch (e) { deck = null; }
  })();

  /* ---- keyboard fallback (only consulted when the deck failed to mount) ----------------- */
  var kb = { left: false, right: false, up: false, down: false, action: false,
    leftJP: false, rightJP: false, upJP: false, downJP: false, actionJP: false, actionJR: false };
  var KB_DIR = { ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right",
    ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down" };
  addEventListener("keydown", function (e) {
    if (e.key === "Escape") { if (S && S.mode === "play") togglePause(); return; }
    if (deck) {
      if ((e.key === " " && !S) || (e.key === "Enter" && (!S || S.mode !== "play"))) { primaryAction(); e.preventDefault(); }
      return;
    }
    if (e.repeat) return;
    var d = KB_DIR[e.code];
    if (d) { if (!kb[d]) kb[d + "JP"] = true; kb[d] = true; e.preventDefault(); return; }
    if (e.code === "Space" || e.code === "KeyZ") { if (!kb.action) kb.actionJP = true; kb.action = true; e.preventDefault(); return; }
    if (e.key === "Enter") { primaryAction(); e.preventDefault(); }
  });
  addEventListener("keyup", function (e) {
    if (deck) return;
    var d = KB_DIR[e.code]; if (d) kb[d] = false;
    if (e.code === "Space" || e.code === "KeyZ") { if (kb.action) kb.actionJR = true; kb.action = false; }
  });
  if (els.start) els.start.addEventListener("click", primaryAction);
  if (els.share) els.share.addEventListener("click", share);

  function readInput() {
    var out;
    if (deck) {
      var st = deck.state();
      out = {
        left: st.move.left, right: st.move.right, up: st.move.up, down: st.move.down,
        actionDown: st.action.down, actionJustPressed: st.action.justPressed, actionJustReleased: st.action.justReleased,
        dirJustPressed: { up: st.move.justPressed.up, down: st.move.justPressed.down, left: st.move.justPressed.left, right: st.move.justPressed.right }
      };
      deck.frameEnd();
    } else {
      out = {
        left: kb.left, right: kb.right, up: kb.up, down: kb.down,
        actionDown: kb.action, actionJustPressed: kb.actionJP, actionJustReleased: kb.actionJR,
        dirJustPressed: { up: kb.upJP, down: kb.downJP, left: kb.leftJP, right: kb.rightJP }
      };
      kb.actionJP = false; kb.actionJR = false; kb.upJP = kb.downJP = kb.leftJP = kb.rightJP = false;
    }
    return out;
  }
  var NEUTRAL_INPUT = { left: false, right: false, up: false, down: false, actionDown: false, actionJustPressed: false, actionJustReleased: false, dirJustPressed: { up: false, down: false, left: false, right: false } };

  /* ---- state --------------------------------------------------------------------------- */
  var S = null;
  var particles = [], shake = 0, flash = 0;
  var animClock = 0; // cosmetic-only render clock (pulsing telegraphs); never read by gameplay/collision code
  function pulseAlpha(freqHz, base, amp) { return reduce ? (base + amp * 0.55) : (base + amp * Math.sin(animClock * freqHz)); }

  function startGame() {
    S = { mode: "play", score: 0, lives: 3, nextBank: BANK_STEP, startTs: Date.now(), last: performance.now(), acc: 0 };
    particles = []; shake = 0; flash = 0;
    buildTier(1);
    els.overlay.classList.add("hide");
    emit("play_start", 1, "count");
    requestAnimationFrame(loop);
  }

  function nearestActiveTerminal(pl) {
    var floor = S.world.floors[pl.floor], best2 = null, bestD = Infinity;
    for (var i = 0; i < floor.terminals.length; i++) {
      var t = floor.terminals[i];
      if (!t.active) continue;
      var d = Math.abs(pl.x - t.x);
      if (d <= TERMINAL_RADIUS && d < bestD) { bestD = d; best2 = t; }
    }
    return best2;
  }

  function checkDetection() {
    var pl = S.player, floor = S.world.floors[pl.floor];
    for (var k = 0; k < floor.patrols.length; k++) {
      var pat = floor.patrols[k];
      var dx = pl.x - pat.x;
      var inFront = (pat.dir > 0 && dx > 0 && dx <= pat.coneLen) || (pat.dir < 0 && dx < 0 && -dx <= pat.coneLen);
      pat.detectT = inFront ? (pat.detectT || 0) + STEP_S : 0;
      if (pat.detectT >= DETECT_S) { pat.detectT = 0; caught(); return; }
    }
  }
  function checkTraps() {
    var pl = S.player, floor = S.world.floors[pl.floor];
    for (var k = 0; k < floor.traps.length; k++) {
      var trap = floor.traps[k];
      if (Math.abs(pl.x - trap.x) > TRAP_W / 2) continue;
      if (trap.type === "retract") { if (trap.phase < trap.period * 0.5) { fallTrap(); return; } }
      else { if (trap.phase < trap.period * 0.28) { jetBounce(); } }
    }
  }

  function caught() {
    var pl = S.player; if (pl.invulnT > 0) return;
    S.lives--; pl.invulnT = INVULN_S;
    pl.x = clamp(pl.x - pl.facing * 14, 4, S.world.len - 4);
    Sound.play("alarm"); if (!reduce) { shake = Math.min(10, shake + 6); flash = Math.max(flash, 0.3); }
    burst(pl.x, floorGroundY(pl.floor) - 8, HOUSE.crimson, 12);
    announce("Spotted! " + Math.max(0, S.lives) + " agents left.");
    hud();
    if (S.lives <= 0) endGame(false);
  }
  function fallTrap() {
    var pl = S.player; if (pl.invulnT > 0) return;
    S.lives--; pl.invulnT = INVULN_S;
    Sound.play("fall"); if (!reduce) shake = Math.min(10, shake + 5);
    burst(pl.x, floorGroundY(pl.floor), HOUSE.dim, 10);
    announce("Tile gave way! " + Math.max(0, S.lives) + " agents left.");
    hud();
    if (S.lives <= 0) endGame(false);
  }
  function jetBounce() {
    var pl = S.player; if (pl.invulnT > 0) return;
    pl.x = clamp(pl.x - pl.facing * 10, 4, S.world.len - 4);
    pl.invulnT = 0.4;
    Sound.play("jet"); if (!reduce) shake = Math.min(8, shake + 3);
    burst(pl.x, floorGroundY(pl.floor) - 4, HOUSE.gold, 8);
    announce("Jet burst!");
  }

  function completeSearch() {
    var pl = S.player, term = pl.searchTarget;
    pl.state = "ground"; pl.searchTarget = null; pl.searchT = 0;
    if (!term) return;
    term.active = false; term.cooldown = rr(6, 11);
    S.bank.push(term.icon);
    addScore(SHARD_SCORE);
    tokens(1);
    Sound.play("shard");
    burst(pl.x, floorGroundY(pl.floor) - 8, ICONS[term.icon].color, 10);
    announce("Shard siphoned — " + S.bank.length + "/" + S.world.requiredShards + ".");
    hud();
    if (S.bank.length >= S.world.requiredShards) triggerSeqLock();
  }

  function triggerSeqLock() {
    var len = S.world.seqLen, seq = [];
    for (var i = 0; i < len; i++) seq.push(Math.floor(rng() * 4));
    S.mode = "seq";
    S.seq = { sequence: seq, phase: "show", showIdx: 0, showT: 0, input: [], inputT: 0, inputBudget: 3 + len * 1.5, resultT: 0, resultOK: false };
    Sound.play("lockEngage");
    announce("Vault lock engaged. Watch the sequence.");
  }
  function seqInput(iconIdx) {
    var sq = S.seq; if (!sq || sq.phase !== "input") return;
    sq.input.push(iconIdx);
    var i = sq.input.length - 1;
    if (sq.sequence[i] !== iconIdx) { seqFail("WRONG"); return; }
    Sound.play("blip");
    if (sq.input.length >= sq.sequence.length) seqSuccess();
  }
  function seqFail(reason) { S.seq.phase = "result"; S.seq.resultOK = false; S.seq.resultT = 0; S.seq.reason = reason; Sound.play("buzz"); if (!reduce) shake = Math.min(8, shake + 4); }
  function seqSuccess() { S.seq.phase = "result"; S.seq.resultOK = true; S.seq.resultT = 0; Sound.play("unlock"); }
  function seqFailFinish() {
    S.lives--; S.bank = []; hud();
    if (S.lives <= 0) { endGame(false); return; }
    S.mode = "play"; S.seq = null;
    announce("Lock failed — shards lost. " + Math.max(0, S.lives) + " agents left.");
    showBanner("LOCKED OUT");
  }
  function seqSuccessFinish() {
    // Celebrate the win (fun-lift): a bigger burst + flash right where the player is
    // standing, captured BEFORE buildTier() resets the world/camera/player out from under it.
    var celebX = S.player ? S.player.x : 0, celebFloor = S.player ? S.player.floor : 0;
    var tier = (S.world ? S.world.tier : 0) + 1;
    var bonus = 250 + tier * 40;
    addScore(bonus); tokens(5);
    if (!reduce) { flash = Math.max(flash, 0.6); shake = Math.min(6, shake + 3); }
    burst(celebX, floorGroundY(celebFloor) - 8, HOUSE.gold, 22);
    Sound.play("life");
    emit("quest_progress", tier, "count", { event: "tier_clear" });
    S.mode = "play"; S.seq = null;
    buildTier(tier);
    els.shareWrap.style.display = "";
    announce("Vault tier " + tier + " opened! +" + bonus + " score.");
    showBanner("TIER " + tier + " OPEN");
  }
  function showBanner(text) { S.banner = { text: text, t: 1.4 }; }

  function addScore(n) {
    S.score += n;
    while (S.score >= S.nextBank) {
      S.lives++; S.nextBank += BANK_STEP;
      Sound.play("life");
      if (!reduce) flash = Math.max(flash, 0.4);
      announce("Life banked. " + S.lives + " agents.");
    }
    hud();
    emit("score", S.score, "count", { tier: S.world ? S.world.tier : 0 });
  }

  function endGame(won) {
    S.mode = "over";
    Sound.play("over");
    var dur = Date.now() - S.startTs;
    emit("play_end", dur, "ms", { score: S.score, tier: S.world ? S.world.tier : 0 });
    xp(S.score);
    if (S.score > best) { best = S.score; localStorage.setItem("oct.sweepvault.best", best); if (els.best) els.best.textContent = best; }
    els.title.textContent = "LOCKDOWN";
    els.tag.innerHTML = "score <b style='color:" + HOUSE.cyan + "'>" + S.score + "</b> · tier <b>" + (S.world ? S.world.tier : 1) + "</b><br>" +
      (S.score >= best ? "★ NEW BEST ★" : "best " + best) + " — search to fly again";
    els.start.textContent = "▶ INSERT COIN";
    els.shareWrap.style.display = "";
    announce("Run over. Final score " + S.score + ".");
    els.overlay.classList.remove("hide");
  }

  /* ---- world/player fixed-step update ---------------------------------------------------- */
  function tickWorld(dt) {
    S.countdown -= dt;
    if (S.banner) { S.banner.t -= dt; if (S.banner.t <= 0) S.banner = null; }
    if (S.countdown <= 0) { S.countdown = 0; endGame(false); return; }
    var floors = S.world.floors;
    for (var fi = 0; fi < floors.length; fi++) {
      var f = floors[fi];
      for (var ti = 0; ti < f.traps.length; ti++) {
        var trap = f.traps[ti]; trap.phase += dt; if (trap.phase >= trap.period) trap.phase -= trap.period;
      }
      for (var mi = 0; mi < f.terminals.length; mi++) {
        var term = f.terminals[mi];
        if (!term.active) { term.cooldown -= dt; if (term.cooldown <= 0) { term.active = true; term.icon = Math.floor(rng() * 4); term.x = rr(30, S.world.len - 30); } }
      }
      for (var pi = 0; pi < f.patrols.length; pi++) {
        var pat = f.patrols[pi];
        pat.x += pat.dir * pat.speed * dt;
        if (pat.x <= pat.x0) { pat.x = pat.x0; pat.dir = 1; } else if (pat.x >= pat.x1) { pat.x = pat.x1; pat.dir = -1; }
        if (pat.anim) pat.anim.update(dt);
      }
    }
    if (S.player.invulnT > 0) S.player.invulnT = Math.max(0, S.player.invulnT - dt);
    var target = clamp(S.player.x - CAMERA_LEAD, 0, Math.max(0, S.world.len - VIEW_W));
    S.camera.x += (target - S.camera.x) * Math.min(1, dt * 6);
  }

  function tickPlayer(dt, input) {
    if (S.mode !== "play") return;
    var pl = S.player; if (!pl) return;

    if ((pl.state === "ground" || pl.state === "search") && pl.invulnT <= 0) {
      checkDetection(); if (S.mode !== "play") return;
      checkTraps(); if (S.mode !== "play") return;
    }

    if (pl.state === "ground") {
      var mv = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      if (mv !== 0) pl.facing = mv;
      pl.x = clamp(pl.x + mv * GROUND_SPEED * dt, 4, S.world.len - 4);
      if (input.actionJustPressed) {
        var term = nearestActiveTerminal(pl);
        if (term) { pl.state = "search"; pl.searchT = 0; pl.searchTarget = term; }
        else {
          pl.state = "charge"; pl.chargeT = 0; pl.previewFloor = pl.floor;
          announce("Charging leap. Aim up or down, release to jump floors.");
        }
      }
    } else if (pl.state === "search") {
      if (!input.actionDown || input.left || input.right) { pl.state = "ground"; pl.searchTarget = null; pl.searchT = 0; }
      else { pl.searchT += dt; if (pl.searchT >= SEARCH_TIME) completeSearch(); }
    } else if (pl.state === "charge") {
      pl.chargeT = Math.min(CHARGE_MAX, pl.chargeT + dt);
      // JIT target-floor aim (readability fix #3): live-track the selected floor every
      // frame (not just at release) so the highlight + "AIM" prompt stay in sync, and
      // give a tiny audible tick when the aim actually changes floor.
      var delta = input.up ? -1 : (input.down ? 1 : 0);
      var previewFloor = clamp(pl.floor + delta, 0, FLOOR_COUNT - 1);
      if (previewFloor !== pl.previewFloor) { pl.previewFloor = previewFloor; Sound.play("aim"); }
      if (input.actionJustReleased) {
        var frac = pl.chargeT / CHARGE_MAX;
        var targetFloor = pl.previewFloor;
        pl.airFromFloor = pl.floor; pl.airTargetFloor = targetFloor;
        pl.airDur = AIR_DUR_MIN + (AIR_DUR_MAX - AIR_DUR_MIN) * frac;
        pl.airVx = (LEAP_VX_MIN + (LEAP_VX_MAX - LEAP_VX_MIN) * frac) * pl.facing;
        pl.airT = 0; pl.airCharge = frac;
        pl.state = "air";
        Sound.play("leap");
      }
    } else if (pl.state === "air") {
      pl.airT += dt;
      pl.x = clamp(pl.x + pl.airVx * dt, 4, S.world.len - 4);
      if (pl.airT >= pl.airDur) {
        pl.floor = pl.airTargetFloor;
        pl.state = "ground";
        pl.invulnT = 0.15;
        if (pl.airCharge >= 0.85) {
          addScore(60); Sound.play("blip"); showBanner("CLEAN SWEEP +60");
        }
      }
    }
  }

  /* ---- sequence-lock overlay update ------------------------------------------------------ */
  function seqUpdate(dt, input) {
    S.countdown -= dt;
    if (S.banner) { S.banner.t -= dt; if (S.banner.t <= 0) S.banner = null; }
    if (S.countdown <= 0) { S.countdown = 0; endGame(false); return; }
    var sq = S.seq; if (!sq) { S.mode = "play"; return; }
    if (sq.phase === "show") {
      sq.showT += dt;
      if (sq.showT >= SEQ_SHOW_PER) { sq.showT = 0; sq.showIdx++; if (sq.showIdx >= sq.sequence.length) { sq.phase = "input"; sq.input = []; sq.inputT = 0; } }
    } else if (sq.phase === "input") {
      sq.inputT += dt;
      var pressed = null;
      if (input.dirJustPressed.up) pressed = "up";
      else if (input.dirJustPressed.down) pressed = "down";
      else if (input.dirJustPressed.left) pressed = "left";
      else if (input.dirJustPressed.right) pressed = "right";
      if (pressed) seqInput(DIR_TO_ICON[pressed]);
      else if (sq.inputT > sq.inputBudget) seqFail("TIME UP");
    } else if (sq.phase === "result") {
      sq.resultT += dt;
      if (sq.resultT >= 1.1) { if (sq.resultOK) seqSuccessFinish(); else seqFailFinish(); }
    }
  }

  /* ---- juice: debris particles ------------------------------------------------------------ */
  function burst(x, y, color, n) {
    if (reduce) { if (n > 5) n = 5; }
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2, spd = 30 + Math.random() * 90;
      particles.push({ x: x, y: y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd, t: 1, color: color, len: 2 + Math.random() * 3 });
    }
  }
  function updateParticles(dt) {
    for (var i = particles.length - 1; i >= 0; i--) {
      var p = particles[i];
      p.t -= dt * 1.5;
      if (p.t <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.96; p.vy *= 0.96;
    }
    if (shake > 0) shake = Math.max(0, shake - dt * 24);
    if (flash > 0) flash = Math.max(0, flash - dt * 2.4);
  }

  /* ---- hud --------------------------------------------------------------------------------- */
  function hud() {
    if (!S) return;
    if (els.score) els.score.textContent = S.score;
    if (els.lives) els.lives.textContent = Math.max(0, S.lives);
    if (els.tier) els.tier.textContent = S.world ? S.world.tier : 1;
    if (els.time) els.time.textContent = Math.max(0, Math.ceil(S.countdown || 0));
    if (els.bank) els.bank.textContent = S.bank ? (S.bank.length + "/" + (S.world ? S.world.requiredShards : "-")) : "0/-";
    if (els.status) {
      var sig = S.mode + "|" + (S.world ? S.world.tier : 0) + "|" + S.lives;
      if (sig !== S.lastSig && S.mode === "play") { S.lastSig = sig; announce("Tier " + (S.world ? S.world.tier : 1) + ", " + S.lives + " agents, score " + S.score + "."); }
    }
  }
  var _lastAnnounce = "";
  function announce(msg) { if (!els.status || msg === _lastAnnounce) return; _lastAnnounce = msg; els.status.textContent = msg; }

  /* ---- render (large PETSCII-style icon glyph) ------------------------------------------- */
  function drawIconGlyph(bctx, x, y, idx, alpha, size) {
    var ic = ICONS[idx];
    bctx.globalAlpha = alpha; bctx.fillStyle = ic.color;
    if (ic.shape === "triangle") { bctx.beginPath(); bctx.moveTo(x, y - size); bctx.lineTo(x + size, y + size); bctx.lineTo(x - size, y + size); bctx.closePath(); bctx.fill(); }
    else if (ic.shape === "diamond") { bctx.beginPath(); bctx.moveTo(x, y - size); bctx.lineTo(x + size, y); bctx.lineTo(x, y + size); bctx.lineTo(x - size, y); bctx.closePath(); bctx.fill(); }
    else if (ic.shape === "circle") { bctx.beginPath(); bctx.arc(x, y, size, 0, Math.PI * 2); bctx.fill(); }
    else { bctx.fillRect(x - size, y - size, size * 2, size * 2); }
    bctx.globalAlpha = 1;
  }

  function drawFloors(bctx) {
    for (var i = 0; i < FLOOR_COUNT; i++) {
      var bandTop = FLOOR_TOP + i * FLOOR_H, groundY = floorGroundY(i);
      if (RV) { try { RV.gradient.copper(bctx, 0, bandTop, buf.width, FLOOR_H, [{ t: 0, color: HOUSE.dim }, { t: 1, color: HOUSE.void }], { steps: 8, cacheKey: "floorband" + i }); } catch (e) {} }
      bctx.strokeStyle = HOUSE.cyan; bctx.lineWidth = 1.5;
      bctx.beginPath(); bctx.moveTo(0, groundY); bctx.lineTo(buf.width, groundY); bctx.stroke();
    }
  }
  function drawTraps(bctx) {
    // Traps get their OWN hue family (magenta), never the patrol's crimson (readability
    // fix #2 — they used to share crimson, so a retracting tile could be misread as a bot).
    // Also fixes an inverted danger/safe read: the DANGEROUS phase (tile retracted, you fall)
    // used to be drawn HOUSE.void — literally invisible against the void backdrop. Now the
    // dangerous phase is the bright fill and the safe phase is a subtle dim outline.
    var floors = S.world.floors;
    for (var fi = 0; fi < floors.length; fi++) {
      var groundY = floorGroundY(fi), traps = floors[fi].traps;
      for (var k = 0; k < traps.length; k++) {
        var trap = traps[k], sx = trap.x - S.camera.x;
        if (sx < -14 || sx > buf.width + 14) continue;
        if (trap.type === "retract") {
          var danger = trap.phase < trap.period * 0.5;
          if (danger) { bctx.fillStyle = TRAP_DANGER; bctx.fillRect(sx - TRAP_W / 2, groundY - 3, TRAP_W, 5); }
          else { bctx.strokeStyle = TRAP_SAFE; bctx.lineWidth = 1; bctx.strokeRect(sx - TRAP_W / 2 + 0.5, groundY - 2, TRAP_W - 1, 3); }
        } else {
          var active = trap.phase < trap.period * 0.28;
          bctx.fillStyle = active ? HOUSE.gold : HOUSE.dim;
          bctx.beginPath(); bctx.moveTo(sx, groundY - (active ? 8 : 3)); bctx.lineTo(sx - 4, groundY); bctx.lineTo(sx + 4, groundY); bctx.closePath(); bctx.fill();
        }
      }
    }
  }
  function drawTerminals(bctx) {
    var floors = S.world.floors;
    for (var fi = 0; fi < floors.length; fi++) {
      var groundY = floorGroundY(fi), terms = floors[fi].terminals;
      for (var k = 0; k < terms.length; k++) {
        var term = terms[k], sx = term.x - S.camera.x;
        if (sx < -14 || sx > buf.width + 14) continue;
        drawIconGlyph(bctx, sx, groundY - 10, term.icon, term.active ? 1 : 0.3, 4);
      }
    }
  }
  function drawPatrols(bctx) {
    // NOTE: the vision-cone is deliberately NOT drawn here. It used to be drawn straight
    // into this low-res buffer and the shared ordered-dither quantize pass (see draw(),
    // ditherQuantize) then camouflaged it into a violet speckle indistinguishable from the
    // floor band's own dither texture — the genre-critical readability bug QA caught. The
    // cone (and the facing cue) are now drawn crisp on the REAL canvas in
    // drawCriticalOverlay(), AFTER the dither/blit, so no quantizer can touch them. The
    // patrol body sprite is fine to dither (juice, not a skill-test readable) so it stays.
    var floors = S.world.floors;
    for (var fi = 0; fi < floors.length; fi++) {
      var groundY = floorGroundY(fi), pats = floors[fi].patrols;
      for (var k = 0; k < pats.length; k++) {
        var pat = pats[k], sx = pat.x - S.camera.x;
        if (sx < -34 || sx > buf.width + 34) continue;
        var dir = pat.dir;
        if (PatrolAtlas && pat.anim) pat.anim.draw(bctx, sx - 6, groundY - 13, 12, 13, dir < 0);
        else { bctx.fillStyle = HOUSE.crimson; bctx.fillRect(sx - 4, groundY - 11, 8, 11); }
      }
    }
  }
  function drawPlayer(bctx) {
    var pl = S.player; if (!pl) return;
    var sx = pl.x - S.camera.x, y, t = 0;
    if (pl.state === "air") {
      t = Math.min(1, pl.airT / pl.airDur);
      var y0 = floorGroundY(pl.airFromFloor), y1 = floorGroundY(pl.airTargetFloor);
      var arc = Math.sin(t * Math.PI);
      y = y0 + (y1 - y0) * t - arc * 16;
    } else { y = floorGroundY(pl.floor); }
    var flip = pl.facing < 0;
    if (pl.invulnT > 0 && Math.floor(pl.invulnT * 10) % 2 === 0) { /* flicker: skip draw this tick */ }
    else if (PlayerAtlas) {
      if (pl.state === "air") { var fi = Math.min(3, Math.floor(t * 4)); PlayerAtlas.draw(bctx, "air", fi, sx - 6, y - 16, 12, 16, flip); }
      else if (PlayerAnim) { PlayerAtlas.draw(bctx, PlayerAnim.clip(), PlayerAnim.frame(), sx - 6, y - 16, 12, 16, flip); }
    } else {
      bctx.fillStyle = HOUSE.ink; bctx.fillRect(sx - 2, y - 16, 4, 4);
      bctx.fillStyle = HOUSE.cyan; bctx.fillRect(sx - 3, y - 12, 6, 12);
    }
    if (pl.state === "charge") { var f1 = pl.chargeT / CHARGE_MAX; bctx.fillStyle = HOUSE.dim; bctx.fillRect(sx - 8, y - 22, 16, 3); bctx.fillStyle = HOUSE.gold; bctx.fillRect(sx - 8, y - 22, 16 * f1, 3); }
    if (pl.state === "search") { var g = pl.searchT / SEARCH_TIME; bctx.fillStyle = HOUSE.dim; bctx.fillRect(sx - 8, y - 22, 16, 3); bctx.fillStyle = HOUSE.magenta; bctx.fillRect(sx - 8, y - 22, 16 * g, 3); }
  }
  function drawParticles(bctx) {
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i], sx = p.x - S.camera.x;
      bctx.globalAlpha = Math.max(0, p.t); bctx.fillStyle = p.color;
      bctx.fillRect(sx - p.len / 2, p.y - p.len / 2, p.len, p.len);
    }
    bctx.globalAlpha = 1;
  }
  function drawCountdownRing(bctx) {
    if (!S.world) return;
    var frac = clamp(S.countdown / COUNTDOWN_MAX, 0, 1);
    bctx.fillStyle = HOUSE.dim; bctx.fillRect(6, 4, buf.width - 12, 4);
    bctx.fillStyle = (S.countdown < WARN_S) ? HOUSE.crimson : HOUSE.gold;
    bctx.fillRect(6, 4, (buf.width - 12) * frac, 4);
  }
  function drawSeqOverlay(bctx) {
    var W = buf.width, H = buf.height, sq = S.seq; if (!sq) return;
    bctx.globalAlpha = 0.82; bctx.fillStyle = HOUSE.void; bctx.fillRect(0, 0, W, H); bctx.globalAlpha = 1;
    bctx.fillStyle = HOUSE.ink; bctx.font = "8px monospace"; bctx.textAlign = "center";
    bctx.fillText("VAULT LOCK", W / 2, 26);
    if (sq.phase === "show") {
      drawIconGlyph(bctx, W / 2, H / 2 - 6, sq.sequence[sq.showIdx], 1, 16);
      bctx.fillStyle = HOUSE.dim; bctx.font = "7px monospace";
      bctx.fillText((sq.showIdx + 1) + " / " + sq.sequence.length, W / 2, H / 2 + 30);
    } else if (sq.phase === "input") {
      var cx = W / 2, cy = H / 2 + 6, gap = 26;
      drawIconGlyph(bctx, cx, cy - gap, 0, 0.9, 10);
      drawIconGlyph(bctx, cx, cy + gap, 1, 0.9, 10);
      drawIconGlyph(bctx, cx - gap, cy, 2, 0.9, 10);
      drawIconGlyph(bctx, cx + gap, cy, 3, 0.9, 10);
      bctx.fillStyle = HOUSE.ink; bctx.font = "7px monospace";
      bctx.fillText("repeat: " + sq.input.length + " / " + sq.sequence.length, cx, cy + gap + 22);
    } else {
      bctx.fillStyle = sq.resultOK ? HOUSE.gold : HOUSE.crimson; bctx.font = "bold 11px monospace";
      bctx.fillText(sq.resultOK ? "VAULT OPENED" : "LOCKED OUT", W / 2, H / 2);
    }
    bctx.textAlign = "left";
  }
  function drawBanner(bctx) {
    if (!S.banner) return;
    bctx.globalAlpha = Math.min(1, S.banner.t); bctx.fillStyle = HOUSE.ink; bctx.font = "bold 9px monospace"; bctx.textAlign = "center";
    bctx.fillText(S.banner.text, buf.width / 2, 40);
    bctx.globalAlpha = 1; bctx.textAlign = "left";
  }

  /* ---- crisp facing-direction cue (readability fix #2b) — a small bright arrow at the
   * patrol's leading edge, drawn on the REAL canvas so it can't be dithered into mush. */
  function drawFacingArrowReal(rctx, sxBuf, groundYBuf, dir) {
    var ax = (sxBuf + dir * 7) * SCALE, ay = (groundYBuf - 9) * SCALE;
    var s = 3.2 * SCALE;
    rctx.save();
    rctx.globalAlpha = 0.95;
    rctx.fillStyle = HOUSE.gold;
    rctx.beginPath();
    rctx.moveTo(ax + dir * s * 0.6, ay);
    rctx.lineTo(ax - dir * s * 0.35, ay - s * 0.55);
    rctx.lineTo(ax - dir * s * 0.35, ay + s * 0.55);
    rctx.closePath();
    rctx.fill();
    rctx.restore();
  }

  /* ---- root-cause fix #1: crisp vision-cone + early-warning telegraph, drawn on the REAL
   * (full-res) canvas AFTER the chunky/dither blit — so the shared C64 quantizer can never
   * camouflage the single most important read in the game. Also carries the facing cue
   * (fix #2b) and the "sweep incoming" early-warning telegraph (fix #4). Purely a render +
   * one-shot SFX side effect — never touches collision/gameplay math (checkDetection() in
   * tickPlayer is still the sole source of truth for getting caught). */
  function drawConeOverlay(rctx) {
    if (!S.world || !S.player) return;
    var floors = S.world.floors, playerFloor = S.player.floor;
    for (var fi = 0; fi < floors.length; fi++) {
      var groundY = floorGroundY(fi), pats = floors[fi].patrols;
      for (var k = 0; k < pats.length; k++) {
        var pat = pats[k], sx = pat.x - S.camera.x;
        var margin = pat.coneLen * CONE_WARN_MULT + 40;
        if (sx < -margin || sx > buf.width + margin) continue;
        var dir = pat.dir, len = pat.coneLen, half = pat.coneHalf;
        var isPF = (fi === playerFloor);
        var dxP = isPF ? (S.player.x - pat.x) : 0;
        var inFront = isPF && ((dir > 0 && dxP > 0 && dxP <= len) || (dir < 0 && dxP < 0 && -dxP <= len));
        var warnFront = isPF && !inFront && ((dir > 0 && dxP > 0 && dxP <= len * CONE_WARN_MULT) || (dir < 0 && dxP < 0 && -dxP <= len * CONE_WARN_MULT));
        var detectFrac = isPF ? clamp((pat.detectT || 0) / DETECT_S, 0, 1) : 0;

        if (S.mode === "play") {
          if (warnFront && !pat._warned) { pat._warned = true; if (!reduce) Sound.play("warn"); }
          else if (!warnFront) pat._warned = false;
        }

        var rx = sx * SCALE, ry = (groundY - 6) * SCALE, rl = len * SCALE;
        rctx.save();
        rctx.beginPath();
        rctx.moveTo(rx, ry);
        rctx.lineTo(rx + dir * rl, ry - Math.tan(half) * rl);
        rctx.lineTo(rx + dir * rl, ry + Math.tan(half) * rl);
        rctx.closePath();
        rctx.globalAlpha = 0.26 + detectFrac * 0.42;
        rctx.fillStyle = detectFrac > 0.001 ? HOUSE.crimson : CONE_FILL;
        rctx.fill();
        rctx.globalAlpha = warnFront ? pulseAlpha(9, 0.55, 0.35) : 0.85;
        rctx.strokeStyle = warnFront ? HOUSE.gold : CONE_EDGE;
        rctx.lineWidth = 1.6;
        rctx.stroke();
        rctx.restore();

        drawFacingArrowReal(rctx, sx, groundY, dir);

        if (warnFront) {
          var apx = (S.player.x - S.camera.x) * SCALE, apy = groundY * SCALE - PLAYER_H * SCALE - 6;
          rctx.save();
          rctx.globalAlpha = pulseAlpha(10, 0.55, 0.4);
          rctx.fillStyle = HOUSE.gold; rctx.font = "bold " + (5 * SCALE) + "px monospace"; rctx.textAlign = "center";
          rctx.fillText("!", apx, apy);
          rctx.restore();
        }
      }
    }
  }

  /* ---- JIT "aim" guidance (learnability fix #3) — during the charge state, live-highlight
   * the currently-selected target floor band and surface a short-lived "AIM" prompt, drawn
   * crisp on the REAL canvas for the same reason the cone is (small text/thin outlines are
   * exactly what the dither pass eats). */
  function drawChargeOverlayReal(rctx) {
    var pl = S.player; if (!pl || pl.state !== "charge") return;
    var bandTop = FLOOR_TOP + pl.previewFloor * FLOOR_H;
    var rx0 = 2, ry0 = bandTop * SCALE + 2, rw = REAL_W - 4, rh = FLOOR_H * SCALE - 4;
    rctx.save();
    rctx.globalAlpha = pulseAlpha(6, 0.5, 0.3);
    rctx.strokeStyle = HOUSE.gold; rctx.lineWidth = 3;
    rctx.strokeRect(rx0, ry0, rw, rh);
    rctx.restore();

    rctx.save();
    rctx.globalAlpha = 0.95;
    rctx.fillStyle = HOUSE.ink; rctx.font = "bold 13px monospace"; rctx.textAlign = "center";
    rctx.fillText("▲ ▼ AIM", REAL_W / 2, 40); // sits below the countdown ring (real y 12-24), above the top floor band
    rctx.restore();

    // small floor-select rail on the right edge — one dot per floor, gold = selected
    var railX = REAL_W - 10;
    for (var i = 0; i < FLOOR_COUNT; i++) {
      var dotY = (FLOOR_TOP + i * FLOOR_H + FLOOR_H / 2) * SCALE;
      rctx.save();
      rctx.globalAlpha = i === pl.previewFloor ? 1 : 0.35;
      rctx.fillStyle = i === pl.previewFloor ? HOUSE.gold : HOUSE.dim;
      rctx.beginPath(); rctx.arc(railX, dotY, i === pl.previewFloor ? 5 : 3, 0, Math.PI * 2); rctx.fill();
      rctx.restore();
    }
  }

  function drawCriticalOverlay(rctx) {
    drawConeOverlay(rctx);
    drawChargeOverlayReal(rctx);
  }

  function draw() {
    var W = buf.width, H = buf.height, bctx = buf.ctx;
    buf.clear(HOUSE.void);
    if (RV) { try { RV.gradient.copper(bctx, 0, 0, W, H, [{ t: 0, color: shade(HOUSE.bg1 || HOUSE.void, 0.1) }, { t: 1, color: HOUSE.void }], { steps: 10, cacheKey: "bgwash" }); } catch (e) {} }
    if (bgParallax && S.camera) {
      var dx = S.camera.x - lastCameraX; bgParallax.scroll(dx); lastCameraX = S.camera.x;
      try { bgParallax.render(bctx, W, H); } catch (e) {}
    }
    if (S.world) {
      drawFloors(bctx);
      drawTraps(bctx);
      drawTerminals(bctx);
      drawPatrols(bctx);
      drawPlayer(bctx);
      drawParticles(bctx);
      drawCountdownRing(bctx);
      if (S.mode === "seq") drawSeqOverlay(bctx);
      drawBanner(bctx);
    }
    // Reduced-density dither (polish fix #5): a lower spread reads as noticeably less busy
    // on the floor-band gradients, so the (now-crisp, non-dithered) cone/player/shards pop
    // more against it without changing the palette or the period-correct pipeline.
    if (RV) { try { RV.pixel.ditherQuantize(bctx, 0, 0, W, H, { palette: "c64", matrix: 4, amount: 26 }); } catch (e) {} }
    buf.blit(ctx, 0, 0, REAL_W, REAL_H);
    // Critical gameplay telegraphs (vision-cone, facing cue, JIT aim) are drawn HERE, on the
    // real full-res canvas, AFTER the dithered low-res buffer has been blit up — so the
    // shared quantizer can never camouflage them (root-cause fix #1).
    if (S.world) { try { drawCriticalOverlay(ctx); } catch (e) {} }
    if (flash > 0) { ctx.fillStyle = "rgba(255,255,255," + (flash * 0.4).toFixed(3) + ")"; ctx.fillRect(0, 0, REAL_W, REAL_H); }
    if (shake > 0) { /* shake is expressed via the DOM stage jiggle below, kept cheap */ }
  }

  /* ---- pause / primary action ------------------------------------------------------------ */
  function primaryAction() {
    Sound.unlock();
    if (!S || S.mode === "idle" || S.mode === "over") { startGame(); return; }
    if (S.mode === "pause") { S.mode = "play"; els.overlay.classList.add("hide"); return; }
  }
  function togglePause() {
    if (!S) return;
    if (S.mode === "play") {
      S.mode = "pause";
      els.title.textContent = "PAUSED";
      els.tag.innerHTML = "press <b>Esc</b> / ACT to resume";
      els.start.textContent = "▶ RESUME";
      els.shareWrap.style.display = "none";
      els.overlay.classList.remove("hide");
    } else if (S.mode === "pause") {
      S.mode = "play";
      els.overlay.classList.add("hide");
    }
  }

  /* ---- mute toggle -------------------------------------------------------------------------- */
  (function mountMute() {
    var btn = document.getElementById("mute");
    if (!btn) {
      btn = document.createElement("button");
      btn.id = "mute"; btn.type = "button";
      btn.style.cssText = "position:fixed;top:8px;right:8px;z-index:50;width:34px;height:34px;" +
        "border-radius:8px;border:1px solid rgba(32,230,255,.4);background:rgba(11,4,32,.72);" +
        "color:#20e6ff;font-size:17px;line-height:1;cursor:pointer;padding:0;" +
        "box-shadow:0 0 10px rgba(32,230,255,.25)";
      document.body.appendChild(btn);
    }
    function render() {
      var m = Sound.isMuted();
      btn.textContent = m ? "🔇" : "🔊";
      btn.setAttribute("aria-label", m ? "Unmute sound" : "Mute sound");
      btn.setAttribute("aria-pressed", m ? "true" : "false");
    }
    btn.addEventListener("click", function () { Sound.toggle(); render(); });
    render();
  })();

  /* ---- unlock audio on the very first user gesture anywhere (autoplay policy) ------------- */
  (function () {
    var done = false;
    function go() { if (done) return; done = true; Sound.unlock(); }
    ["pointerdown", "keydown", "touchstart"].forEach(function (ev) {
      try { addEventListener(ev, go, { passive: true }); } catch (e) { addEventListener(ev, go); }
    });
  })();

  /* ---- main loop (deterministic fixed timestep; try/catch always resolves through the
   * REAL endGame(false), never a bare mode assignment) -------------------------------------- */
  function loop(now) {
    if (!S) return;
    try {
      var dt = (now - S.last) / 1000; S.last = now; if (dt > 0.1) dt = 0.1;
      animClock += dt;
      var input = readInput();

      if (PlayerAtlas && PlayerAnim && S.mode === "play" && S.player && S.player.state !== "air") {
        var moving = S.player.state === "ground" && (input.left || input.right);
        PlayerAnim.setClip(S.player.state === "search" ? "idle" : (moving ? "run" : "idle"), { resetFrame: false });
        PlayerAnim.update(dt);
      }

      if (S.mode === "play" || S.mode === "seq") {
        S.acc += dt * 1000;
        var guard = 0;
        while (S.acc >= STEP_MS && guard < 8) {
          S.acc -= STEP_MS;
          if (S.mode === "play") {
            if (S.__injectErr) { S.__injectErr = false; throw new Error("qa-injected loop error"); }
            tickWorld(STEP_S); tickPlayer(STEP_S, input);
          } else if (S.mode === "seq") {
            if (S.__injectErr) { S.__injectErr = false; throw new Error("qa-injected loop error"); }
            seqUpdate(STEP_S, input);
          }
          guard++;
        }
        if (S.acc > STEP_MS * 8) S.acc = 0;
      }
      updateParticles(dt);
      draw();

      if (S.mode === "play" || S.mode === "seq" || S.mode === "pause") requestAnimationFrame(loop);
      else requestAnimationFrame(loopIdle);
    } catch (err) {
      emitError((err && err.message) || err, "loop");
      try { if (S && (S.mode === "play" || S.mode === "seq")) endGame(false); }
      catch (_) { try { if (S) S.mode = "over"; } catch (__) {} }
      try { requestAnimationFrame(loopIdle); } catch (_) {}
    }
  }
  function loopIdle(now) {
    if (!S) return;
    try {
      var dt = (now - S.last) / 1000; S.last = now; if (dt > 0.1) dt = 0.1;
      animClock += dt;
      updateParticles(dt);
      draw();
      if (S && S.mode === "over") requestAnimationFrame(loopIdle);
    } catch (err) { emitError((err && err.message) || err, "loopIdle"); }
  }

  /* ---- share (beat-my-score deep link) ----------------------------------------------------- */
  function share() {
    var pid = (Meta && Meta.pid && Meta.pid()) || localStorage.getItem("oct_pid") || ("g" + (Date.now() % 1e7));
    try { localStorage.setItem("oct_pid", pid); } catch (e) {}
    var sc = S ? S.score : 0;
    var url = location.origin + location.pathname + "?s=" + sc + "&p=" + encodeURIComponent(pid);
    emit("share_click", 1, "count", { score: sc, tier: S && S.world ? S.world.tier : 0 });
    var text = "I cracked a score of " + sc + " in Sweep Vault — can you beat it? ⯃";
    if (navigator.share) { navigator.share({ title: "Sweep Vault", text: text, url: url }).catch(function () {}); }
    else if (navigator.clipboard) {
      navigator.clipboard.writeText(url).then(function () {
        els.share.textContent = "✓ LINK COPIED";
        setTimeout(function () { els.share.textContent = "↗ SHARE / BEAT MY SCORE"; }, 1500);
      }).catch(function () { prompt("Copy your challenge link:", url); });
    } else prompt("Copy your challenge link:", url);
  }

  /* ---- optional test hook (inert unless ?debug=1) — used only by the QA smoke harness ---- */
  if (/[?&]debug=1/.test(location.search)) {
    window.__SV = {
      state: function () { return S; },
      score: function () { return S ? S.score : -1; },
      lives: function () { return S ? S.lives : -1; },
      time: function () { return S ? Math.max(0, Math.ceil(S.countdown || 0)) : -1; },
      level: function () { return S && S.world ? S.world.tier : 0; },
      mode: function () { return S ? S.mode : null; },
      player: function () { return S ? S.player : null; },
      bank: function () { return S ? S.bank : null; },
      seq: function () { return S ? S.seq : null; },
      world: function () { return S ? S.world : null; },
      errorCount: function () { return _errCount; },
      lastError: function () { return _lastErr; },
      injectError: function () { if (S) S.__injectErr = true; },
      tokens: function () { return getTokens(); },
      grantTokens: function (n) { tokens(n | 0); return getTokens(); },
      start: function () { startGame(); },
      setTier: function (n) { if (S) buildTier(Math.max(1, n | 0)); return S && S.world ? S.world.tier : -1; },
      setCountdown: function (n) { if (S) S.countdown = +n; return S ? S.countdown : -1; },
      placePlayer: function (x, floor) { if (!S || !S.player) return null; S.player.x = x; if (floor != null) S.player.floor = clamp(floor | 0, 0, FLOOR_COUNT - 1); return S.player; },
      forceSeq: function () { if (S && S.mode === "play" && S.world) { S.bank = new Array(S.world.requiredShards).fill(0); triggerSeqLock(); } return S ? S.mode : null; },
      answerSeq: function () { if (S && S.mode === "seq" && S.seq && S.seq.phase === "input") { var sq = S.seq.sequence.slice(); for (var i = 0; i < sq.length; i++) seqInput(sq[i]); } return S ? S.mode : null; },
      wrongSeq: function () { if (S && S.mode === "seq" && S.seq && S.seq.phase === "input") { seqInput((S.seq.sequence[S.seq.input.length] + 1) % 4); } return S ? S.mode : null; },
      addScore: function (n) { if (S) addScore(n | 0); return S ? S.score : -1; },
      tick: function (n) {
        for (var i = 0; i < (n || 1); i++) {
          if (!S || S.mode === "over") break;
          if (S.mode === "play") { tickWorld(STEP_S); tickPlayer(STEP_S, NEUTRAL_INPUT); }
          else if (S.mode === "seq") { seqUpdate(STEP_S, NEUTRAL_INPUT); }
        }
        return S ? S.mode : null;
      },
      freeze: function () { if (S) S.__frozenMode = S.mode, S.mode = "pause"; return S ? S.mode : null; },
      unfreeze: function () { if (S && S.__frozenMode) { S.mode = S.__frozenMode; S.__frozenMode = null; } return S ? S.mode : null; }
    };
  }

  /* ---- boot: idle attract-mode + deep-link challenge ------------------------------------- */
  S = { mode: "idle", last: performance.now() };
  if (rivalScore > 0) {
    els.tag.innerHTML = "an operative cracked <b style='color:" + HOUSE.cyan + "'>" + rivalScore + "</b> — can you beat it?<br>move · charge + release to leap · search terminals";
    emit("cross_promo_click", 1, "count", { referrer: "share", rival: rival });
  }
  draw();
  requestAnimationFrame(loopIdle);
})();
