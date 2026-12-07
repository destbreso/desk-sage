// What Sage does on the desk: a loop for each of the board's moods, drawn transitions between them, and acts (its
// fidgets, what it does for the author's work, the camera's moves, its moments made of the rain). Each is an exposure
// sheet of [drawing, ticks held] at 24 ticks a second; a drawing is a pose of design/sage-draw.js. The board's mood
// names are its interface; what Sage does in each is its own character (the website's rules for it: alive, never
// looping, its patience, its sleep), animated with a cartoon's licence: anticipation, overshoot and settle, squash and
// stretch, follow-through. Part of Sage's art: see LICENSE-ART.md.
(function () {
  const { between } = SageDraw;
  const FPS = 24;
  const D = {}, LOOPS = {}, TRANS = {}, CLIPS = {};
  const MOMENTS = ["idle", "working", "alert", "waiting", "done", "longhaul", "night", "meeting", "awake", "letter"];
  // (one hub: every mood is reached from idle and goes back through it, so every route the board asks for is drawn)
  const BASE = Object.fromEntries(MOMENTS.map((m) => [m, "idle"]));

  // ── timing ──
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const seg = (t, a, b) => clamp01((t - a) / (b - a));
  const ease = (u) => u * u * (3 - 2 * u);
  const easeOut = (u) => 1 - (1 - u) * (1 - u);
  /** past the mark and back: a cartoon's overshoot */
  const back = (u) => { const c = 1.7; return 1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2); };
  const wave = (t, period, lo = 0, hi = 1) => lo + (hi - lo) * (0.5 - 0.5 * Math.cos((2 * Math.PI * t) / period));
  const round = (v, q = 0.25) => Math.round(v / q) * q;
  const q = (v, step = 0.05) => round(v, step);
  const blink = (t, at) => { const d = t - at; return d >= 0 && d < 6 ? [0.5, 0.9, 0.9, 0.5, 0.2, 0][d] : 0; };
  /** a hop at tick `at`: a crouch to wind up, the lift (stretching), the landing (a crouch again), `h` mm high */
  function hop(t, at, dur = 14, h = 7) {
    const wind = seg(t, at - 5, at), air = seg(t, at, at + dur), land = seg(t, at + dur, at + dur + 5);
    if (t < at - 5 || t > at + dur + 5) return { lift: 0, crouch: 0 };
    if (t < at) return { lift: 0, crouch: q(3.5 * easeOut(wind), 0.25) };
    if (t <= at + dur) return { lift: q(h * Math.sin(Math.PI * air), 0.25), crouch: 0 };
    return { lift: 0, crouch: q(2.5 * Math.sin(Math.PI * land), 0.25) };
  }

  // ── the cartoon: follow-through and squash and stretch, from each animation's own motion ──
  const angle = (a, b) => ((a - b + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  /**
   * Springs run tick by tick over what a pose does: the antenna trails every move of the head and whips past when it
   * stops, the body stretches as it rises fast and squashes as it lands, the head rolls a little behind a sideways
   * move, and the eyes blink on a quick turn. A loop runs twice and keeps the second time round, so it closes on itself.
   */
  function cartoon(poseAt, ticks, loop) {
    const n = loop ? ticks * 2 : ticks, out = new Array(ticks);
    const s = { a: 0, av: 0, q: 0, qv: 0, r: 0, rv: 0 };
    let p0 = poseAt(loop ? ticks - 2 : 0), p1 = poseAt(loop ? ticks - 1 : 0);
    for (let i = 0; i < n; i++) {
      const t = i % ticks, p = poseAt(t);
      const vx = (p.x || 0) - (p1.x || 0), vy = (p.lift || 0) - (p1.lift || 0), vy0 = (p1.lift || 0) - (p0.lift || 0);
      const vc = (p.crouch || 0) - (p1.crouch || 0);
      const turn = angle(p.yaw || 0, p1.yaw || 0) + angle(p.headYaw || 0, p1.headYaw || 0) + ((p.roll || 0) - (p1.roll || 0));
      const ax = vx - ((p1.x || 0) - (p0.x || 0));
      // antenna: pushed against the head's motion, a light, lively spring
      s.av += (-(vx * 0.07 + turn * 1.6 + vy * 0.03) - s.a) * 0.32; s.av *= 0.74; s.a += s.av;
      // squash and stretch: stretched by vertical speed, squashed by landing and by crouching into a jump
      const land = vy0 < -0.6 && vy >= -0.2 ? -Math.abs(vy0) * 0.12 : 0;
      s.qv += (Math.min(0.9, Math.abs(vy) * 0.09) - vc * 0.25 - s.q) * 0.38 + land; s.qv *= 0.68; s.q += s.qv;
      // the head rolling a little behind a sideways start or stop
      s.rv += (-ax * 0.05 - s.r) * 0.3; s.rv *= 0.7; s.r += s.rv;
      if (!loop || i >= ticks) {
        const quick = Math.abs(turn) > 0.09 && !p.eyes;
        out[t] = { ...p, antennaBend: q(Math.max(-0.9, Math.min(0.9, s.a + (p.antennaBend || 0))), 0.02), squash: q(Math.max(-0.6, Math.min(0.6, s.q + (p.squash || 0))), 0.02),
          roll: q((p.roll || 0) + s.r, 0.01), shut: quick ? Math.max(p.shut || 0, 0.8) : p.shut };
      }
      p0 = p1; p1 = p;
    }
    return out;
  }

  // A sheet from the cartooned poses, drawn every `step` ticks; identical poses are one drawing. Step "auto" is on twos
  // (a drawing held two ticks, as cartoons are animated) except where the pose changes fast, which goes on ones.
  let made = 0;
  const ids = new Map();
  function drawing(pose) {
    const key = JSON.stringify(pose);
    if (!ids.has(key)) { const id = "s" + made++; ids.set(key, id); D[id] = pose; }
    return ids.get(key);
  }
  // (only its own moves count: the camera always moves on twos)
  const ANGLES = ["yaw", "headYaw", "bow", "roll", "lean", "squash", "antennaBend"], MM = ["lift", "crouch", "x", "foot"];
  const delta = (a, b) => ANGLES.reduce((d, k) => d + Math.abs((a[k] || 0) - (b[k] || 0)), 0) + MM.reduce((d, k) => d + Math.abs((a[k] || 0) - (b[k] || 0)) * 0.08, 0);
  function sheet(ticks, poseAt, step = 2, loop = false) {
    const P = cartoon(poseAt, ticks, loop), out = [];
    const push = (id, n) => { if (out.length && out[out.length - 1][0] === id) out[out.length - 1][1] += n; else out.push([id, n]); };
    if (step === "auto") {
      for (let t = 0; t < ticks; t += 2) {
        if (t + 1 < ticks && delta(P[t], P[t + 1]) > 0.07) { push(drawing(P[t]), 1); push(drawing(P[t + 1]), 1); }
        else push(drawing(P[t]), Math.min(2, ticks - t));
      }
      return out;
    }
    for (let t = 0; t < ticks; t += step) push(drawing(P[t]), step);
    return out;
  }

  // ── the loops ──
  const loopAt = {
    idle: (t) => ({ lift: q(wave(t, 48, 0, 0.6)), antenna: q(wave(t, 72, 0.55, 0.9)), shut: blink(t, 34) || blink(t, 118),
      headYaw: q(t < 52 ? 0 : t < 76 ? -0.35 * ease(seg(t, 52, 60)) : t < 88 ? -0.35 * (1 - ease(seg(t, 76, 84))) : t < 112 ? 0.35 * ease(seg(t, 88, 96)) : 0.35 * (1 - ease(seg(t, 112, 120)))) }),
    working: (t) => ({ crouch: 2, bow: 0.28, look: [0, 0.55], book: 1, light: 1, antenna: 0.8, page: t >= 96 && t < 120 ? q((t - 96) / 24, 0.125) : 0, shut: blink(t, 60), headYaw: q(wave(t, 144, -0.05, 0.05), 0.02) }),
    alert: (t) => ({ z: 1, mood: "worried", amber: true, signal: q((t % 24) / 24, 1 / 12), antenna: t % 12 < 6 ? 1 : 0.3, lift: q(wave(t, 24, 0, 0.6)) }),
    waiting: (t) => ({ mood: "annoyed", amber: true, footSide: 1, foot: t % 16 < 8 ? 4 : 0, roll: q(Math.sin((t / 48) * Math.PI * 2) * 0.05, 0.01), antenna: t % 16 < 8 ? 0.9 : 0.4 }),
    done: (t) => ({ mood: "content", bow: q(wave(t, 72, 0, 0.18), 0.02), rise: q((t % 72) / 72, 1 / 24), antenna: 0.95 }),
    longhaul: (t) => ({ crouch: 2, bow: q(wave(t, 96, 0.25, 0.45), 0.02), look: [0, 0.6], book: 1, light: 0.6, mood: "sleepy", shut: q(wave(t, 96, 0.2, 0.6), 0.1), antenna: 0.5 }),
    night: (t) => ({ crouch: 6, bow: 0.2, eyes: "sleep", antenna: q(wave(t, 96, 0.1, 0.3), 0.05) }),
    meeting: (t) => ({ z: 1, eyes: "shutter", antenna: 0.15, lift: q(wave(t, 96, 0, 0.3)) }),
    awake: (t) => ({ mood: "happy", ...hop(t % 24, 6, 12, 6), burst: t % 24 >= 10 ? q(((t % 24) - 10) / 14, 1 / 14) : 0, antenna: 1 }),
    letter: (t) => ({ headYaw: 0.5, bow: 0.25, roll: 0.1, look: [0.3, 0.5], antenna: 0.85, mood: t % 96 > 60 ? "happy" : "calm",
      things: [{ kind: "phone", x: 38, z: 30, buzz: t % 48 < 14 ? 1 : 0, yaw: 0.4 }] }),
  };
  const LENGTH = { idle: 144, working: 144, alert: 48, waiting: 48, done: 72, longhaul: 192, night: 96, meeting: 96, awake: 48, letter: 96 };
  for (const m of MOMENTS) LOOPS[m] = sheet(LENGTH[m], loopAt[m], 2, true);

  // ── transitions: from one mood's first pose to the next one's, with a little overshoot, on ones ──
  function transition(a, b, ticks = 14) {
    const from = loopAt[a](0), to = loopAt[b](0);
    return sheet(ticks, (t) => {
      const p = between(from, to, back(t / (ticks - 1)));
      for (const key of Object.keys(p)) if (typeof p[key] === "number") p[key] = q(p[key], 0.02);
      return p;
    }, 1);
  }
  for (const m of MOMENTS) if (m !== "idle") ((TRANS[`idle>${m}`] = transition("idle", m)), (TRANS[`${m}>idle`] = transition(m, "idle")));

  // ── acts, each from idle and back to it ──
  // (an act starts and ends in its home mood: the board walks there first; most are at home in idle)
  const act = (name, ticks, poseAt, step = "auto", home = "idle") => (CLIPS[name] = { home, seq: sheet(ticks, poseAt, step) });

  // fidgets: so it never looks like a loop
  act("fidget_glance", 72, (t) => ({ headYaw: q(t < 18 ? -0.55 * back(seg(t, 0, 10)) : t < 36 ? -0.55 + 1.1 * back(seg(t, 18, 28)) : t < 54 ? 0.55 * (1 - ease(seg(t, 36, 46))) : 0, 0.02), look: [0, t >= 36 && t < 54 ? -0.5 : -0.1], bow: t >= 36 && t < 54 ? -0.12 : 0 }));
  act("fidget_antenna", 40, (t) => ({ antenna: t % 8 < 4 ? 1 : 0.2, roll: q(Math.sin(t / 2.6) * 0.06 * (1 - seg(t, 20, 40)), 0.01), antennaBend: q(Math.sin(t / 2) * 0.5 * (1 - seg(t, 10, 40)), 0.02) }));
  act("fidget_stretch", 72, (t) => ({ lift: q(3 * Math.sin(Math.PI * seg(t, 10, 50)), 0.25), squash: q(0.35 * Math.sin(Math.PI * seg(t, 10, 50)), 0.02), roll: q(Math.sin(seg(t, 10, 60) * Math.PI * 2) * 0.08, 0.01), mood: t > 18 && t < 54 ? "sleepy" : "calm", shut: t > 24 && t < 48 ? 0.6 : 0 }));
  act("fidget_mark", 72, (t) => ({ eyes: t > 6 && t < 66 ? "mark" : null, antenna: 1 }));
  act("hello", 48, (t) => ({ mood: "happy", ...hop(t, 8, 14, 9), headYaw: q(Math.sin(t / 5) * 0.12, 0.02), burst: t >= 14 ? q(seg(t, 14, 34), 0.05) : 0, antenna: 1 }));
  act("tap_hello", 40, (t) => ({ mood: "happy", ...hop(t, 6, 12, 6), roll: t < 20 ? 0.06 : -0.04, antenna: 1 }));
  act("tap_dizzy", 72, (t) => ({ eyes: "dizzy", roll: q(Math.sin(t / 4) * 0.14 * (1 - seg(t, 48, 72)), 0.01), headYaw: q(Math.sin(t / 6) * 0.2 * (1 - seg(t, 48, 72)), 0.02), antenna: t % 6 < 3 ? 1 : 0.3 }));
  act("done_glider", 96, (t) => ({ eyes: "glider", rise: q((t % 48) / 48, 1 / 24), antenna: 1 }));
  // Its balance (sheets 20, 21 and 23): while its body answers a tilt or a push, the board shows one of these instead of
  // what was playing, chosen by its pendulums: the lean, 13 of them 5 degrees apart from -30 to +30 (top to the
  // right positive, as the board draws it), each swinging left, still and swinging right, so frame 3 * k + m for lean
  // (k - 6) * 5 and swing m - 1; then as many forward and back (toward you positive), then as many turned (spun on
  // the desk). Each is a pose of its own, not an animation: no cartoon() springs between them.
  const BALANCE_DEG = 5, BALANCE_STEPS = 13, BALANCE_SWING = 150;
  // It leans uphill, against the slope, to stay upright in the room, so the edge it would slide toward is on the side
  // opposite its lean. Holding still it braces, worried, its eyes on that edge; swung further into its lean
  // it hauls, eyes squeezed; swung back toward the edge it is startled, its eyes on it. Under 6 degrees, calm.
  const balancePhase = (th, thv) => { const s = Math.sign(th); return !s || Math.abs(th) < 6 ? "calm" : thv * s > 40 ? "haul" : thv * s < -40 ? "alarm" : "hold"; };
  // Sideways, falling: its eyes on where it falls, startled from 6 degrees. A variant the board no longer shows, and the
  // body balanceFight keeps.
  function balancePose(th, thv) {
    const r = (th * Math.PI) / 180, a = Math.abs(th);
    return {
      lean: q(r * 0.9, 0.01),                                                // the body over its hips, toward the fall
      footSide: th > 0 ? -1 : 1, foot: q(Math.min(12, a * 0.5), 0.5),         // standing on the foot it falls toward
      roll: q(-0.35 * r * 0.9 - 0.0007 * thv, 0.01),                         // the head kept nearer level, lagging the swing
      antennaBend: q(Math.max(-0.9, Math.min(0.9, -0.006 * thv)), 0.02),     // the antenna whipping against the swing
      look: [q(Math.sign(th) * Math.min(1, a / 20)), a > 12 ? 0.25 : 0],     // the eyes on where it falls
      eyes: a >= 6 ? "startled" : null,                                      // startled, as falling back (the author)
      mood: a < 6 ? "calm" : a < 18 ? "worried" : "upset",
      squash: a < 4 && Math.abs(thv) > 60 ? -0.3 : 0,                         // back on both feet, fast: a small squash
    };
  }
  // Sideways, fighting to keep its balance: balancePose's body on its uphill foot, the downhill one lifted; its eyes on
  // the edge it would slide toward and the effort as balancePhase says, its knees a little bent.
  function balanceFight(th, thv) {
    const a = Math.abs(th), u = Math.min(1, a / 20), ph = balancePhase(th, thv), p = balancePose(th, thv);
    return { ...p,
      look: ph === "alarm" ? [q(-Math.sign(th) * 0.9), 0.35] : [q(-Math.sign(th) * u), q(0.35 * u)],
      eyes: ph === "alarm" ? "startled" : null, squeezed: ph === "haul", mood: ph === "calm" ? "calm" : "worried",
      crouch: q(a >= 3 ? Math.min(4, 0.5 + a * 0.08 + (ph === "haul" ? 1.5 : 0)) : 0, 0.25), shut: ph === "hold" && a >= 15 ? 0.25 : 0,
      squash: q(ph === "haul" ? -0.2 : ph === "hold" ? -0.08 : p.squash, 0.02), nod: ph === "haul" ? 1.5 : 0,
      ...(ph === "calm" ? {} : { antenna: 1 }) };
  }
  // Forward and back, falling: toward you it looks down where it would land; back, marked more
  // (the author), it leans further, is startled, looks up, bends its knees and hops on its treads as it swings back. A
  // variant the board no longer shows.
  function pitchPose(th, thv) {
    const r = (th * Math.PI) / 180, a = Math.abs(th), back = th < 0;
    return {
      pitch: q(r * (back ? 1.2 : 0.9), 0.01),
      bow: q(-0.35 * r * 0.9 - 0.0007 * thv, 0.01),
      look: [0, q(Math.sign(th) * Math.min(0.7, a / 20))],
      eyes: back && a >= 6 ? "startled" : null,
      crouch: q(back ? Math.min(3, a * 0.12) : 0, 0.25),
      lift: q(back && thv < -60 ? Math.min(4, -thv / 40) : 0, 0.25),
      mood: a < 6 ? "calm" : a < 18 ? "worried" : "upset",
      squash: a < 4 && Math.abs(thv) > 60 ? -0.3 : 0,
    };
  }
  // Forward and back, fighting to keep its balance: tipped toward you it leans back, the edge in front of
  // it, and looks down at it; tipped away it leans toward you and looks over its shoulder at the edge behind. It plants
  // itself a little side-on, as a rope is pulled in a tug of war, because head-on a lean toward you or away all but
  // vanishes; rocked onto the uphill edge of its treads, the downhill end off the floor; knees bent, hunkered; its head
  // nearer level and lagging the swing, turned back toward the edge; the antenna whipping against the swing.
  function pitchFight(th, thv) {
    const r = (th * Math.PI) / 180, a = Math.abs(th), u = Math.min(1, a / 25), back = th < 0, ph = balancePhase(th, thv);
    // (a share of the lean taken by the treads, the rest by the body over its hips: 1.2 of it back, marked more as the
    // author chose, 1.0 forward)
    const rock = r * (back ? 0.45 : 0.4), pitch = r * (back ? 0.75 : 0.6), body = rock + pitch, stance = (back ? 0.35 : -0.3) * u;
    return {
      rock: q(rock, 0.01), pitch: q(pitch, 0.01), yaw: q(stance, 0.02),
      crouch: a >= 3 ? q(Math.min(6, 1 + a * 0.14 + (ph === "haul" ? 2 : ph === "alarm" ? -1 : 0)), 0.25) : 0,
      squash: q(ph === "haul" ? -0.22 : ph === "hold" ? -0.1 : a < 4 && Math.abs(thv) > 60 ? -0.3 : 0, 0.02),
      nod: ph === "haul" ? 2 : ph === "hold" ? 1 : 0,
      // (tipped back its head keeps some of the lean, which is what shows it; tipped forward a head that kept it
      // would read as drooping, so it is kept all but level)
      bow: q((back ? -0.5 * body + 0.06 * u : -0.85 * body) - 0.0009 * thv, 0.01),
      headYaw: q(back ? -0.85 * stance : 0.45 * u, 0.02),
      roll: back ? 0 : q(-0.1 * u, 0.01),
      look: back ? [0, q(0.85 * u)] : [q(u), q(-0.5 * u)],
      shut: ph === "hold" && a >= 15 ? 0.25 : 0,
      eyes: ph === "alarm" ? "startled" : null, squeezed: ph === "haul", mood: ph === "calm" ? "calm" : "worried",
      antennaBend: q(Math.max(-0.6, Math.min(0.6, -0.0028 * thv)), 0.02),
      ...(ph === "calm" ? {} : { antenna: 1 }),
    };
  }
  // Spun on the desk (sheet 23): its body turned against the spin, 13 turns 10 degrees apart from -60 to +60 (as the
  // figure's yaw: positive, its face to your right), its head back toward you a little and lagging, startled, its
  // eyes on you.
  function turnPose(th, thv) {
    const r = (th * Math.PI) / 180, a = Math.abs(th);
    return {
      yaw: q(r, 0.01),
      headYaw: q(-0.25 * r - 0.0006 * thv, 0.02),
      eyes: a >= 10 ? "startled" : null,
      look: [q(-Math.sign(th) * Math.min(1, a / 40)), 0],
      antennaBend: q(Math.max(-0.9, Math.min(0.9, -0.004 * thv)), 0.02),
      mood: a < 10 ? "calm" : a < 35 ? "worried" : "upset",
    };
  }
  const TURN_DEG = 10;
  CLIPS.balance = { home: "idle", seq: [] };
  for (const pose of [balanceFight, pitchFight, (th, thv) => turnPose((th / BALANCE_DEG) * TURN_DEG, (thv / BALANCE_SWING) * 200)])
    for (let k = 0; k < BALANCE_STEPS; k++)
      for (const m of [-1, 0, 1]) CLIPS.balance.seq.push([drawing(pose((k - 6) * BALANCE_DEG, m * BALANCE_SWING)), 1]);

  // it loves what it sees: its eyes the website's red hearts, beating, and hearts rising from its antenna
  act("done_hearts", 72, (t) => ({ eyes: "hearts", hearts: q((t % 48) / 48, 1 / 24), antenna: 1 }));
  // a turn on the spot, all the way round: its head leading, its body following, past the front and back to it
  act("fidget_turn", 108, (t) => { const u = seg(t, 6, 90), body = 2 * Math.PI * back(u) - 2 * Math.PI; return { yaw: q(((body % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI), 0.02), headYaw: q(0.45 * Math.sin(Math.PI * u), 0.02), mood: t > 92 ? "happy" : "calm", wheel: q(u * 6, 0.1), antenna: t > 92 ? 1 : 0.7 }; });
  act("fidget_look", 96, (t) => ({ headYaw: q(t < 30 ? -0.9 * back(seg(t, 0, 12)) : t < 60 ? -0.9 + 1.8 * back(seg(t, 30, 44)) : 0.9 * (1 - ease(seg(t, 60, 74))), 0.02), look: [0, -0.2] }));

  // ── what the author is doing: its desk is a board of the Game of Life ──
  const L = SageThings.life, idle0 = loopAt.idle(0);
  /** an act that starts from idle's first drawing and settles back into it, so neither end jumps */
  const settled = (ticks, poseAt, inT = 8, outT = 14, home = idle0) => (t) => {
    const p = poseAt(t);
    if (t < inT) return between(home, p, ease((t + 1) / (inT + 1)));
    if (t >= ticks - outT) return between(p, home, ease((t - (ticks - outT) + 1) / (outT + 1)));
    return p;
  };
  // (the camera rises over the desk for these, so the board reads)
  const DESKCAM = { tilt: 0.66, camY: -24 };

  // tests fail, a deploy and a build, each with what comes for it
  // tests fail: its visor's cells break into amber, a glitch scuttles in, it turns, rolls over leaning into it, winds
  // up and stomps it, then a glider crosses its visor
  act("work_tests_fail", 140, settled(140, (t) => {
    const turnOut = back(seg(t, 30, 44)), roll = ease(seg(t, 44, 72)), turnBack = back(seg(t, 98, 114));
    const x = q(22 * roll, 0.25), speed = 22 * (ease(seg(t + 1, 44, 72)) - ease(seg(t - 1, 44, 72))) / 2, squashed = t >= 90;
    const wind = seg(t, 74, 86), stomp = seg(t, 86, 90);
    return {
      eyes: t < 24 ? "ash" : t >= 116 ? "glider" : null, mood: t < 98 ? "worried" : "happy", amber: t < 98,
      headYaw: q(t < 30 ? 0.6 * back(seg(t, 10, 22)) : 0.6 * (1 - seg(t, 30, 38)), 0.02), yaw: q(Math.PI / 2 * (turnOut - turnBack), 0.02),
      x, wheel: q(x / 5.5, 0.1), lean: q(-speed * 0.12 + (t >= 72 && t < 82 ? 0.06 * Math.sin(Math.PI * seg(t, 72, 82)) : 0), 0.01),
      footSide: -1, foot: q(t < 86 ? 11 * easeOut(wind) : t < 90 ? 11 * (1 - stomp) : 0, 0.5), crouch: q(t < 86 ? 2 * wind : t < 96 ? 3 * Math.sin(Math.PI * seg(t, 88, 96)) : 0, 0.25),
      camY: t >= 89 && t < 95 ? q(Math.sin(t * 3) * 1.5, 0.5) : 0, camX: 14, zoom: 0.92, antenna: t >= 116 ? 1 : 0.6,
      things: [{ kind: "glitch", x: squashed ? 38 : q(90 - 50 * seg(t, 0, 30) - 4 * seg(t, 30, 84), 0.5), z: 20, step: q(t * 0.9, 0.3), squashed, fade: q(seg(t, 92, 132), 0.05) }],
    };
  }));
  // a deploy: the website's prompt rises out of the desk beside it, its visor's cells light one by one, the prompt
  // takes off on a column of light, it follows it up with its whole head, and joy rises from its antenna
  act("work_deploy", 150, settled(150, (t) => {
    const pop = seg(t, 0, 16), launch = seg(t, 72, 122), up = 260 * launch * launch;
    return {
      headYaw: q(0.6 * back(seg(t, 6, 18)), 0.02), bow: q(-0.35 * ease(seg(t, 76, 104)), 0.02), look: [0, q(-0.8 * ease(seg(t, 76, 104)))],
      eyes: t >= 16 && t < 66 ? "cells" : null, bar: q(seg(t, 16, 62), 0.1), mood: t >= 104 ? "happy" : "calm",
      ...(t >= 70 && t < 84 ? hop(t, 74, 8, 3) : {}), rise: t >= 108 ? q((t - 108) / 42, 1 / 24) : 0, antenna: t >= 104 ? 1 : 0.7, camX: 12, zoom: 0.92,
      things: [{ kind: "prompt", x: q(48 + (t >= 60 && t < 74 ? Math.sin(t * 2.3) * 0.7 : 0), 0.1), z: 6, scale: q(pop < 1 ? back(pop) : 1, 0.02), up: q(up, 0.5), thrust: q(t >= 62 ? (t < 74 ? 0.5 : 1) : 0, 0.5) }],
    };
  }));
  // a build: its own modules drop one by one onto a pile, it flinches at each landing, then nods, pleased
  act("work_build", 160, settled(160, (t) => {
    const drops = [[8, 0], [40, 22], [72, 44]];
    const mods = drops.map(([at, rest], i) => {
      if (t < at) return null;
      const fall = seg(t, at, at + 14), land = t - (at + 14);
      const y = fall < 1 ? rest + 150 * (1 - fall * fall) : rest + (land < 8 ? Math.max(0, Math.sin(Math.PI * land / 8)) * 3 : 0);
      return { kind: "module", x: 48 + (i === 1 ? -1 : i === 2 ? 1.5 : 0), y: q(y, 0.5), z: 12, size: 22, yaw: i === 2 ? 0.12 : 0, squash: q(fall >= 1 && land < 4 ? 0.22 * (1 - land / 4) : 0, 0.02) };
    }).filter(Boolean);
    const flinch = drops.some(([at]) => t >= at + 14 && t < at + 20);
    return { headYaw: q(0.55 * back(seg(t, 0, 10)) * (1 - ease(seg(t, 104, 116))), 0.02), look: [0, -0.2], squeezed: flinch, crouch: flinch ? 1.5 : 0, eyes: t >= 116 && t < 140 ? "glider" : null,
      bow: t >= 140 ? q(0.25 * Math.sin(Math.PI * seg(t, 140, 156)), 0.02) : 0, mood: t >= 140 ? "happy" : "calm", antenna: t >= 116 ? 1 : 0.7, camX: 14, zoom: 0.88, things: mods };
  }));

  // the same moments on the Life board, as variants of them
  // tests fail: a test run lights a grid of cells one by one, and one comes up amber and will not hold still. It
  // glances back at you as if nothing happened, does a double take, leans in to look, and turns to tell you.
  const FAILS = new Set([6, 9]);
  act("life_tests_fail", 168, settled(168, (t) => {
    const cells = [];
    for (let i = 0; i < 12; i++) {
      const at = 14 + i * 4.5; if (t < at) continue;
      const fail = FAILS.has(i), s = back(seg(t, at, at + 6)) * (1 - ease(seg(t, 132, 150)));
      cells.push([i % 4, Math.floor(i / 4), q(s, 0.05), fail ? "amber" : "green", fail && t > at + 6 && t < 132 ? (Math.floor(t / 3) % 2) * 2 : 0]);
    }
    const look = t < 47 ? 1 : t < 56 ? 1 - back(seg(t, 47, 53)) : t < 100 ? back(seg(t, 56, 61)) : 1 - ease(seg(t, 100, 112));
    const lean = t >= 62 && t < 100 ? ease(seg(t, 62, 74)) : 0, worried = t >= 56, into = ease(seg(t, 0, 10));
    return {
      ...DESKCAM, headYaw: q(0.55 * look * into, 0.01), bow: q(0.12 * look * into + 0.16 * lean, 0.01), look: [q(0.35 * look), q(0.45 * look)],
      lean: q(0.07 * lean, 0.01), crouch: q(1.5 * lean, 0.25), squeezed: t >= 56 && t < 60, mood: worried ? "worried" : "calm", amber: worried,
      eyes: t >= 76 && t < 98 ? "ash" : null, signal: t >= 112 && t < 140 ? q(((t - 112) % 24) / 24, 1 / 12) : 0, antenna: worried ? (t % 12 < 6 ? 1 : 0.4) : 0.7,
      camX: 26, zoom: 0.92, projecting: q(ease(seg(t, 0, 12)) * (1 - ease(seg(t, 136, 152))), 0.05), things: [{ kind: "board", projected: true, x: 44, z: 16, size: 13, c0: -1, r0: -1, c1: 4, r1: 3, alpha: q(0.18 * ease(seg(t, 0, 12)) * (1 - ease(seg(t, 136, 152))), 0.02) }, ...(cells.length ? [{ kind: "cells", x: 44, z: 16, size: 13, cells }] : [])],
    };
  }));

  // a deploy: a glider, the website's mark, is put together cell by cell on the desk while its visor counts the cells;
  // it gives it a nudge, the glider sets off by Life's own rule across the desk and away, and it watches it go
  const GLIDER = [[1, 0], [2, 1], [0, 2], [1, 2], [2, 2]], GLIDE = L.run(GLIDER, 60);
  act("life_deploy", 184, settled(184, (t) => {
    const g = t < 60 ? 0 : t < 84 ? (t - 60) / 6 : 4 + (t - 84) / 2.4, away = clamp01((g - 2) / 38);
    const cells = t < 60 ? GLIDER.map(([c, r], i) => [c, r, q(back(seg(t, 10 + i * 6, 16 + i * 6)), 0.05)]).filter(([, , s]) => s > 0)
      : L.between(GLIDE, g).map(([c, r, s]) => [c, r, q(s, 0.05)]);
    const into = ease(seg(t, 0, 10));
    return {
      ...DESKCAM, headYaw: q(0.45 * into + 0.4 * away, 0.01), bow: q(0.2 * into - 0.3 * away, 0.01), look: [q(0.3 + 0.3 * away), q(0.4 - 0.9 * away)],
      eyes: t >= 10 && t < 46 ? "cells" : null, bar: q(seg(t, 10, 40), 0.1), mood: t >= 120 ? "happy" : "calm",
      ...(t >= 44 && t < 70 ? hop(t, 54, 8, 4) : {}), rise: t >= 124 ? q(((t - 124) % 48) / 48, 1 / 24) : 0, antenna: t >= 50 ? 1 : 0.7,
      camX: q(22 + 14 * away, 0.25), zoom: q(0.94 - 0.08 * away, 0.01), projecting: q(ease(seg(t, 0, 12)) * (1 - ease(seg(t, 150, 168))), 0.05), things: [{ kind: "board", projected: true, x: 34, z: 30, size: 11, c0: -1, r0: -1, c1: 4, r1: 4, alpha: q(0.18 * ease(seg(t, 0, 12)) * (1 - ease(seg(t, 150, 168))), 0.02) }, ...(cells.length ? [{ kind: "cells", x: 34, z: 30, size: 11, cells }] : [])],
    };
  }));

  // a build: a handful of cells lands on the desk and Life computes them, generation by generation, cells born and
  // dying, until they settle into two loaves (still lifes); it watches every step, flinches when the pattern boils
  // over, and is pleased when it settles
  const SEED = [[1, 1], [1, 2], [2, 2], [3, 2], [4, 3], [0, 4], [1, 4], [4, 4]], BUILD = L.run(SEED, 17), POP = BUILD.map((s) => s.size);
  act("life_build", 184, settled(184, (t) => {
    const g = t < 34 ? 0 : Math.min(17, (t - 34) / 5), gi = Math.floor(g), done = t >= 34 + 17 * 5;
    const fade = 1 - ease(seg(t, 152, 168)), lit = done && t < 152 && Math.floor((t - 119) / 6) % 2 === 0;
    const cells = (t < 34 ? SEED.map(([c, r], i) => [c, r, back(seg(t, 8 + i * 3, 13 + i * 3))]).filter(([, , s]) => s > 0) : L.between(BUILD, g))
      .map(([c, r, s]) => [c, r, q(s * fade, 0.05), lit ? "lit" : "green"]);
    const boil = t >= 34 && gi < 17 && Math.abs(POP[gi + 1] - POP[gi]) >= 4 && (t - 34) % 5 < 3, into = ease(seg(t, 0, 10));
    return {
      ...DESKCAM, headYaw: q(0.6 * into * (1 - ease(seg(t, 126, 138))), 0.01), bow: q(0.22 * into * (1 - ease(seg(t, 126, 138))), 0.01), look: [q(0.4 * into), q(0.5 * into)],
      squeezed: boil, crouch: boil ? 1 : 0, eyes: done && t >= 124 && t < 146 ? "glider" : null, mood: done ? "happy" : "calm",
      rise: done && t >= 128 ? q(((t - 128) % 48) / 48, 1 / 24) : 0, antenna: done ? 1 : 0.7,
      camX: 40, zoom: 0.84, projecting: q(ease(seg(t, 0, 12)) * (1 - ease(seg(t, 152, 168))), 0.05), things: [{ kind: "board", projected: true, x: 66, z: 18, size: 9, c0: -4, r0: -2, c1: 7, r1: 7, alpha: q(0.16 * ease(seg(t, 0, 12)) * (1 - ease(seg(t, 152, 168))), 0.02) }, ...(cells.length ? [{ kind: "cells", x: 66, z: 18, size: 9, cells }] : [])],
    };
  }));

  // ── how it takes a touch, and the moments its mind had no act for ──
  // a knock (two quick taps after a quiet): it leans to the glass and looks about, who is there, until it sees it is you
  act("tap_knock", 100, settled(100, (t) => {
    const lean = ease(seg(t, 0, 14)) * (1 - ease(seg(t, 74, 86))), side = t < 38 ? -1 : t < 62 ? 1 : 0;
    return { z: q(0.55 * lean, 0.01), bow: q(-0.1 * lean, 0.01), mood: t >= 66 ? "happy" : "curious",
      headYaw: q(side * 0.35 * Math.sin(Math.PI * (t < 38 ? seg(t, 12, 38) : seg(t, 38, 62))), 0.01), look: [q(side * 0.6 * lean), q(-0.1 * lean)],
      squeezed: t >= 62 && t < 66, ...(t >= 76 ? hop(t, 82, 8, 4) : {}), antenna: t >= 66 ? 1 : 0.8 };
  }));
  // your taps in a rhythm: it catches the beat and dances to it, bobbing and swaying, and ends on a bigger hop
  act("rhythm_dance", 124, settled(124, (t) => {
    const u = t - 8, beat = Math.floor(u / 12), ph = (u % 12) / 12, on = t >= 8 && t < 104;
    return { mood: "happy", antenna: 1, lift: on ? q(3 * Math.sin(Math.PI * ph), 0.25) : 0, crouch: on && ph > 0.85 ? 1 : 0,
      roll: on ? q((beat % 2 ? 1 : -1) * 0.08 * Math.sin(Math.PI * ph), 0.01) : 0, headYaw: on ? q(0.14 * Math.sin((2 * Math.PI * u) / 24), 0.01) : 0,
      rise: on ? q((u % 24) / 24, 1 / 12) : 0, ...(t >= 102 ? hop(t, 106, 10, 7) : {}), burst: t >= 110 ? q(seg(t, 110, 122), 0.05) : 0 };
  }));
  // asleep, a tap stirs it: half an eye open, a groggy look, a little shuffle, and back to sleep
  const night0 = loopAt.night(0);
  act("sleep_stir", 96, settled(96, (t) => {
    const up = Math.sin(Math.PI * seg(t, 10, 80));
    return { ...loopAt.night(t % 96), eyes: up > 0.25 ? null : "sleep", mood: "sleepy", shut: q(0.85 - 0.35 * up, 0.05), crouch: q(6 - 2 * up, 0.25), bow: q(0.2 - 0.12 * up, 0.01),
      headYaw: t >= 34 && t < 64 ? q(0.15 * Math.sin(Math.PI * seg(t, 34, 64)), 0.01) : 0, squash: t >= 70 && t < 82 ? q(-0.18 * Math.sin(Math.PI * seg(t, 70, 82)), 0.02) : 0 };
  }, 8, 14, night0), "auto", "night");
  // out of patience, it minds it and sulks: it turns away, glances back to see if you are watching, turns away again
  // with a snap, and comes round in the end
  act("sulk", 156, settled(156, (t) => {
    const away = ease(seg(t, 0, 16)) * (1 - ease(seg(t, 118, 146))), peek = t >= 52 && t < 64 ? Math.sin(Math.PI * seg(t, 52, 64)) : 0;
    return { yaw: q(-0.75 * away, 0.01), bow: q(0.16 * away, 0.01), crouch: q(1 * away, 0.25), antenna: q(0.2 + 0.6 * (1 - away), 0.05),
      mood: away > 0.5 ? "annoyed" : "calm", headYaw: q(0.95 * peek, 0.01), look: [q(0.6 * peek), 0], squeezed: t >= 64 && t < 70,
      squash: t >= 128 && t < 140 ? q(-0.16 * Math.sin(Math.PI * seg(t, 128, 140)), 0.02) : 0 };
  }));
  // out of patience on its charger: do not disturb, its shutter comes down over its visor and goes up again
  act("dnd", 136, settled(136, (t) => {
    const down = ease(seg(t, 16, 30)) * (1 - ease(seg(t, 100, 116)));
    return { charger: q(ease(seg(t, 0, 14)) * (1 - ease(seg(t, 118, 132))), 0.05), crouch: 3, eyes: down > 0.02 ? "shutter" : null, shutter: q(down, 0.05),
      mood: "sleepy", antenna: q(0.15 + 0.2 * (1 - down), 0.05) };
  }));
  // a failed tool call: a start, the visor's cells breaking amber, and it shakes it off
  act("work_oops", 68, settled(68, (t) => ({ squeezed: t < 6, x: q(t < 4 ? -3 * seg(t, 0, 4) : -3 * (1 - ease(seg(t, 4, 24))), 0.25), ...hop(t, 2, 6, 2),
    eyes: t >= 4 && t < 26 ? "ash" : null, amber: t < 32, antenna: t < 32 ? (t % 8 < 4 ? 1 : 0.3) : 0.7, mood: t < 30 ? "worried" : "calm",
    roll: t >= 30 && t < 52 ? q(Math.sin((t - 30) / 1.8) * 0.1 * (1 - seg(t, 30, 52)), 0.01) : 0 })));
  // its battery near empty: it goes to charge by itself, settles on its pad, and dozes while it fills
  act("go_charge", 168, settled(168, (t) => {
    const on = ease(seg(t, 8, 30)) * (1 - ease(seg(t, 140, 160))), sit = ease(seg(t, 30, 50)) * (1 - ease(seg(t, 136, 150)));
    return { charger: q(on * (0.75 + 0.25 * Math.sin(t / 8)), 0.05), crouch: q(2 + 2.5 * sit, 0.25), bow: q(0.12 * sit, 0.01), mood: sit > 0.5 ? "content" : "sleepy",
      shut: q(0.2 + 0.55 * sit, 0.05), antenna: q(0.3 + 0.4 * sit * (0.5 + 0.5 * Math.sin(t / 10)), 0.05), rise: sit > 0.5 ? q((t % 48) / 48, 1 / 24) : 0 };
  }));
  // a nod: for a commit, or for "seen it" when you tap while it needs you
  act("nod", 60, settled(60, (t) => ({ mood: "content", bow: q(0.22 * Math.sin(Math.PI * seg(t, 8, 22)) + 0.16 * Math.sin(Math.PI * seg(t, 24, 36)), 0.01), shut: blink(t, 40), antenna: 0.85 })));


  // ── the camera's moves, and Sage minding the camera ──
  // (a block, a beehive and a blinker on the desk, so the world turns as the camera does)
  const BLINK = L.run([[0, 1], [1, 1], [2, 1]], 2);
  /** the desk at tick `t` of an act `ticks` long: it comes up out of the black as the act starts and goes as it ends */
  const DESK = (t, ticks) => {
    const k = q(ease(seg(t, 0, 16)) * (1 - ease(seg(t, ticks - 16, ticks - 1))), 0.05), at = (cells) => cells.map(([c, r, s = 1]) => [c, r, q(s * k, 0.05)]);
    return k <= 0 ? [] : [
      { kind: "board", x: -84, z: 84, size: 12, c0: 0, r0: 0, c1: 13, r1: 13, alpha: q(0.1 * k, 0.01) },
      { kind: "cells", x: -66, z: 34, size: 7, cells: at([[0, 0], [1, 0], [0, 1], [1, 1]]) },
      { kind: "cells", x: 44, z: -36, size: 7, cells: at([[1, 0], [2, 0], [0, 1], [3, 1], [1, 2], [2, 2]]) },
      { kind: "cells", x: -58, z: -34, size: 7, cells: at(L.between(BLINK, (t / 12) % 2)) },
    ];
  };
  // all the way round it: its head keeps you in sight, and its body catches up in three little hops
  act("cam_orbit", 192, (t) => {
    const u = seg(t, 0, 184), o = 2 * Math.PI * ease(u);
    let body = 0, h = { lift: 0, crouch: 0 };
    for (const at of [58, 102, 146]) { body += ((2 * Math.PI) / 3) * back(seg(t, at, at + 10)); const hh = hop(t, at, 9, 3); if (hh.lift || hh.crouch) h = hh; }
    const head = Math.max(-0.9, Math.min(0.9, o - body));
    return { orbit: o, yaw: body, headYaw: head, look: [q(Math.max(-0.7, Math.min(0.7, (o - body - head) * 1.2))), 0], ...h, wheel: q(body * 2, 0.05),
      tilt: 0.12 + 0.22 * Math.sin(Math.PI * u), zoom: 1 - 0.18 * Math.sin(Math.PI * u), mood: t > 170 ? "happy" : "calm", shut: blink(t, 176), things: DESK(t, 192) };
  });
  // from below to above: it looks down at the camera low, lifts its head to keep it in sight as it rises, and hops
  // for it at the top
  const craneTilt = (t) => (t < 20 ? 0.12 - 0.47 * ease(seg(t, 0, 20)) : t < 100 ? -0.35 + 1.5 * ease(seg(t, 20, 100)) : t < 128 ? 1.15 : 1.15 - 1.03 * ease(seg(t, 128, 152)));
  act("cam_crane", 156, (t) => {
    const tilt = craneTilt(t), seen = craneTilt(Math.max(0, t - 5)), top = t >= 104 && t < 128;
    return { tilt, orbit: 0.35 * Math.sin(Math.PI * seg(t, 0, 152)), zoom: 1 + 0.08 * Math.sin(Math.PI * seg(t, 0, 40)) - 0.06 * Math.sin(Math.PI * seg(t, 60, 152)),
      bow: q(Math.max(-0.6, Math.min(0.3, -0.55 * (seen - 0.12))), 0.01), look: [0, q(Math.max(-0.7, Math.min(0.5, -0.6 * (seen - 0.12))))],
      ...(top ? hop(t, 110, 10, 6) : {}), burst: t >= 114 && t < 128 ? q(seg(t, 114, 128), 0.05) : 0, mood: t >= 104 ? "happy" : "calm", antenna: top ? 1 : 0.75, things: DESK(t, 156) };
  });
  // from straight above: it looks up into the camera, then a glider crawls by on the desk and it turns to follow it
  const PASS = L.run(GLIDER, 44);
  act("cam_top", 172, (t) => {
    const up = ease(seg(t, 0, 24)) * (1 - ease(seg(t, 148, 170))), g = t < 30 ? 0 : Math.min(44, (t - 30) / 2.6);
    const gx = -15 + (g / 4) * 10 + 10, gz = 110 - (g / 4) * 10 - 10, want = Math.atan2(gx, gz), follow = t >= 34 && t < 140 ? 1 : 0;
    const body = follow ? want * 0.7 : t >= 140 ? want * 0.7 * (1 - ease(seg(t, 140, 160))) : 0;
    const looking = t < 30 || t >= 136 ? 1 : 0;
    return { tilt: 0.12 + 1.26 * up, zoom: 1 - 0.22 * up, yaw: q(body, 0.01), headYaw: q(follow ? want - body : 0, 0.01), wheel: q(body * 3, 0.05),
      bow: q(looking ? -0.6 * up : 0.12 * up, 0.01), look: [0, q(looking ? -0.6 * up : 0.5 * up)], mood: looking ? "happy" : "calm", shut: blink(t, 20) || blink(t, 150),
      things: [...DESK(t, 172), ...(t >= 30 && t < 150 ? [{ kind: "cells", x: -15, z: 110, size: 10, cells: L.between(PASS, g) }] : [])] };
  });
  act("cam_wake", 96, (t) => ({ z: 1, tilt: -0.45, shut: t < 24 ? 0.9 : t < 36 ? q(0.9 - ((t - 24) / 12) * 0.9, 0.1) : 0, bow: t < 48 ? 0 : 0.2, mood: t > 60 ? "happy" : "calm", antenna: t < 24 ? 0.2 : 1 }));
  // over its shoulder: it is reading, it feels the camera behind it, looks back at you, and the camera comes round
  act("cam_peek", 176, (t) => {
    const go = ease(seg(t, 0, 34)), back2 = ease(seg(t, 104, 146)), o = 2.2 * go * (1 - back2);
    const turn = t >= 84 ? back(seg(t, 84, 96)) : 0, reading = t < 150;
    return { orbit: o, tilt: 0.12 + 0.5 * go * (1 - back2), zoom: 1 - 0.04 * go * (1 - back2), camY: -16 * go * (1 - back2),
      bow: q(reading ? 0.28 * ease(seg(t, 0, 16)) * (1 - turn * 0.8) : 0.06, 0.01), book: reading ? 1 : 0, light: reading ? 1 : 0, page: t >= 46 && t < 62 ? q(seg(t, 46, 62), 0.125) : 0,
      look: [q(0.5 * turn * (1 - back2)), q(0.55 * (1 - turn))], headYaw: q(Math.min(1.35, o) * turn, 0.01),
      antennaBend: t >= 70 && t < 82 ? q(Math.sin((t - 70) * 1.3) * 0.4, 0.02) : 0, squeezed: t >= 84 && t < 88, mood: t >= 90 ? "happy" : "calm",
      ...(t >= 150 ? hop(t, 156, 9, 4) : {}), crouch: reading ? 2 * ease(seg(t, 0, 16)) : 0 };
  });

  // ── what it projects, from the lens on its head: holograms made only of light, as its mind shows on the website ──
  // (on the desk, standing on a ring of light it throws there, or in the air beside it; the camera set for each)
  const PLACE = {
    desk: { holo: { place: "desk", at: [76, 0, 34], w: 56, h: 50 }, pose: { headYaw: 0.45, bow: 0.16, look: [0.5, 0.4], camX: 30, zoom: 0.86, tilt: 0.3 } },
    air: { holo: { place: "air", at: [86, 116, 4], w: 60, h: 44 }, pose: { headYaw: 0.4, look: [0.5, -0.1], camX: 34, zoom: 0.84 } },
  };
  /** a hologram act: it turns to where it will throw it, switches it on, and off again; `show(t)` is what it shows,
   *  `poseAt(t)` what Sage does meanwhile */
  function holoAct(name, ticks, where, poseAt, show) {
    const P = PLACE[where];
    act(name, ticks, settled(ticks, (t) => {
      const open = q(Math.min(seg(t, 12, 28), 1 - seg(t, ticks - 38, ticks - 24)), 0.04), turn = ease(seg(t, 4, 14)) * (1 - ease(seg(t, ticks - 24, ticks - 14)));
      const pose = Object.fromEntries(Object.entries(P.pose).map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => q(x * turn, 0.01)) : k === "camX" || k === "zoom" || k === "tilt" ? v : q(v * turn, 0.01)]));
      return { ...pose, ...poseAt(t), holo: open > 0 ? { ...P.holo, open, ...show(t) } : null };
    }));
  }
  // a test run, a cell a test as each finishes; two come up amber, and it turns to tell you
  holoAct("holo_tests", 180, "desk", (t) => ({ mood: t >= 72 ? "worried" : "calm", amber: t >= 72, squeezed: t >= 72 && t < 76, antenna: t >= 72 ? (t % 12 < 6 ? 1 : 0.4) : 0.7,
    ...(t >= 112 && t < 146 ? { headYaw: 0, bow: 0, look: [0, 0], signal: q(((t - 112) % 24) / 24, 1 / 12) } : {}) }),
    (t) => ({ kind: "tests", count: 12, done: Math.max(0, Math.min(12, Math.floor((t - 28) / 5))), fails: [7, 10], glitch: t >= 72 && t < 110 ? 0.4 : 0 }));
  // a build's progress round a ring, a stall halfway, and a hop when it reaches a hundred
  const buildP = (t) => (t < 30 ? 0 : t < 64 ? 0.55 * seg(t, 30, 64) : t < 80 ? 0.55 : 0.55 + 0.45 * ease(seg(t, 80, 112)));
  holoAct("holo_build", 168, "air", (t) => ({ mood: t >= 112 ? "happy" : "calm", ...(t >= 112 && t < 136 ? hop(t, 118, 10, 5) : {}), burst: t >= 122 && t < 138 ? q(seg(t, 122, 138), 0.05) : 0, antenna: t >= 112 ? 1 : 0.7 }),
    (t) => ({ kind: "ring", progress: q(buildP(t), 0.01) }));
  // late at night: it shows you the time, yawns, and switches it off
  holoAct("holo_clock", 180, "air", (t) => ({ crouch: 2, mood: "sleepy", shut: t >= 80 && t < 104 ? q(0.7 * Math.sin(Math.PI * seg(t, 80, 104)), 0.1) : 0.2,
    squash: t >= 80 && t < 104 ? q(0.25 * Math.sin(Math.PI * seg(t, 80, 104)), 0.02) : 0, antenna: 0.4 }),
    () => ({ kind: "clock", time: "02:14" }));
  // its battery, the author's Claude usage, below a quarter: it droops and sighs
  holoAct("holo_battery", 164, "air", (t) => ({ crouch: q(3 * ease(seg(t, 20, 40)), 0.25), mood: "sleepy", antenna: q(0.35 + 0.1 * Math.sin(t / 6), 0.05),
    squash: t >= 76 && t < 96 ? q(-0.22 * Math.sin(Math.PI * seg(t, 76, 96)), 0.02) : 0 }),
    () => ({ kind: "battery", level: 0.23 }));
  // a board of the Game of Life in the air, a glider going round it
  holoAct("holo_life", 176, "air", (t) => ({ mood: "content", antenna: 0.85 }), (t) => ({ kind: "life", gen: Math.max(0, Math.floor((t - 26) / 4)) }));
  // itself, as a wireframe turning on the desk; it tilts its head at it, pleased
  holoAct("holo_self", 176, "desk", (t) => ({ roll: q(t >= 50 && t < 120 ? 0.1 * ease(seg(t, 50, 62)) * (1 - ease(seg(t, 108, 120))) : 0, 0.01), mood: t >= 120 ? "happy" : "calm", antenna: 0.9 }),
    (t) => ({ kind: "self", turn: q(Math.max(0, t - 20) / 22, 0.01) }));
  /**
   * A hologram that takes the whole screen: it bows its lens to you, the lens flares until its light fills the screen,
   * the picture opens over all of the screen and stays until it is done, closes to a line and a point, and Sage is back.
   */
  function screenAct(name, ticks, show, poseAt = () => ({})) {
    const on = 30, off = ticks - 44;
    act(name, ticks, settled(ticks, (t) => {
      if (t >= on && t < off) return { ...poseAt(t), bow: 0.4, screen: { open: q(Math.min(seg(t, on, on + 16), 1 - seg(t, off - 16, off)), 0.04), ...show(t) } };
      const toward = t < on ? ease(seg(t, 2, 16)) : 1 - ease(seg(t, off + 10, off + 24)), flare = t < on ? seg(t, 16, on) : 1 - seg(t, off, off + 12);
      return { ...poseAt(t), bow: q(0.4 * toward, 0.01), look: [0, q(0.6 * toward)], projecting: q(toward, 0.05), flare: q(flare, 0.04), shut: blink(t, off + 16) };
    }));
  }
  screenAct("holo_screen_tests", 176, (t) => ({ kind: "tests", count: 12, done: Math.max(0, Math.min(12, Math.floor((t - 46) / 4))), fails: [7, 10], glitch: t >= 74 && t < 100 ? 0.35 : 0 }),
    (t) => ({ mood: t >= 132 ? "worried" : "calm", amber: t >= 132 }));
  screenAct("holo_screen_self", 176, (t) => ({ kind: "self", turn: q(Math.max(0, t - 30) / 20, 0.01) }), (t) => ({ mood: t >= 132 ? "happy" : "calm" }));

  // ── made of the rain ──
  /**
   * A glyph act: it leaves the illustrated Sage by tearing like a bad signal into glyphs, and comes back the same way;
   * an act that starts in the rain (`handIn` false) or ends in it (`handOut` false) tears only where it meets Sage.
   */
  function glyphAct(name, ticks, poseAt, { handIn = true, handOut = true } = {}) {
    act(name, ticks, (t) => {
      const p = poseAt(t);
      if ((handIn && t < 2) || (handOut && t >= ticks - 2)) return { ...p, glyph: undefined };
      const torn = handIn && t < 10 ? 1 - (t - 2) / 8 : handOut && t >= ticks - 10 ? (t - (ticks - 10)) / 8 : 0;
      return { ...p, glyph: { ...p.glyph, t: t - (t % 2), glitch: q(Math.max(p.glyph.glitch || 0, torn), 0.05) } };
    }, 2);
  }
  const idleAt = (t) => loopAt.idle(t % 144);
  // made of glyphs, going about its idle, a ring going out through it now and then
  glyphAct("glyph_mode", 144, (t) => ({ ...idleAt(t), glyph: { rain: 0.35, pulse: t >= 64 && t < 88 ? q(seg(t, 64, 88), 0.05) : 0 } }));
  // just its eyes: the rest of it goes dark and only its eyes are left in the rain; they look about,
  // blink, and it forms round them
  glyphAct("glyph_eyes", 176, (t) => {
    const reveal = t < 12 ? 1 : t < 34 ? 1 - 0.95 * ease(seg(t, 12, 34)) : t < 92 ? 0.05 : t < 150 ? 0.05 + 0.95 * ease(seg(t, 92, 150)) : 1;
    return { ...idleAt(0), look: [t >= 40 && t < 56 ? -0.7 : t >= 60 && t < 76 ? 0.7 : 0, 0], shut: blink(t, 82) || blink(t, 30), mood: t >= 150 ? "happy" : "calm",
      glyph: { mode: "form", reveal: q(reveal, 0.02), rain: reveal < 0.5 ? 0.75 : 0.35, flash: t >= 92 ? 1 : 0 } };
  });
  // forming out of the rain, eyes first, for waking and after a reboot
  glyphAct("glyph_form", 96, (t) => ({ ...idleAt(t), glyph: { mode: "form", reveal: q(ease(seg(t, 0, 64)), 0.02), rain: q(0.9 - 0.6 * seg(t, 0, 64), 0.05) } }), { handIn: false });
  // dissolving into the rain, for when the bridge is gone
  glyphAct("glyph_dissolve", 96, (t) => ({ ...idleAt(t), mood: "calm", glyph: { mode: "dissolve", reveal: q(1 - ease(seg(t, 16, 80)), 0.02), rain: q(0.3 + 0.6 * seg(t, 16, 80), 0.05) } }), { handOut: false });
  // falling apart into the rain, and forming back out of it
  glyphAct("glyph_rain", 192, (t) => ({ ...idleAt(t), glyph: t < 74 ? { mode: "dissolve", reveal: q(1 - ease(seg(t, 12, 72)), 0.02), rain: q(0.3 + 0.6 * seg(t, 12, 72), 0.05) }
    : t < 100 ? { mode: "form", reveal: 0, rain: 0.9 } : { mode: "form", reveal: q(ease(seg(t, 100, 164)), 0.02), rain: q(0.9 - 0.6 * seg(t, 100, 164), 0.05) } }));
  // blown away to the right, glyph by glyph, and blown back in from the left; it shakes itself when it is whole
  glyphAct("glyph_wind", 176, (t) => ({ ...idleAt(0), headYaw: q(t < 74 ? -0.4 * ease(seg(t, 8, 16)) : 0, 0.02), squeezed: t >= 12 && t < 74, mood: t >= 132 ? "happy" : "calm",
    roll: t >= 132 && t < 154 ? q(Math.sin((t - 132) / 2.2) * 0.1 * (1 - seg(t, 132, 154)), 0.01) : 0,
    glyph: { rain: q(0.3 + 0.35 * Math.sin(Math.PI * seg(t, 16, 132)), 0.05), ...(t < 80 ? { wind: q(ease(seg(t, 16, 74)), 0.02) } : { windIn: q(ease(seg(t, 84, 132)), 0.02) }) } }));
  // a turn on the spot, all the way round, made of glyphs
  glyphAct("glyph_turn", 156, (t) => { const u = seg(t, 14, 128), body = 2 * Math.PI * back(u) - 2 * Math.PI;
    return { ...idleAt(0), yaw: q(((body % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI), 0.02), headYaw: q(0.45 * Math.sin(Math.PI * u), 0.02), wheel: q(u * 6, 0.1), mood: t > 130 ? "happy" : "calm", glyph: { rain: 0.35 } }; });
  // ASCII art: a line comes down it turning the rain into ASCII, it looks about and hops, and the line goes back up
  glyphAct("glyph_ascii", 168, (t) => ({ ...idleAt(0), headYaw: q(t >= 48 && t < 78 ? -0.5 * Math.sin(Math.PI * seg(t, 48, 78)) : t >= 80 && t < 110 ? 0.5 * Math.sin(Math.PI * seg(t, 80, 110)) : 0, 0.02),
    ...(t >= 108 && t < 136 ? hop(t, 116, 10, 6) : {}), mood: t >= 110 ? "happy" : "calm", glyph: { rain: 0.3, ascii: q(ease(seg(t, 12, 40)) * (1 - ease(seg(t, 136, 158))), 0.02) } }));
  // scrambled from the bottom up, then decoded row by row from the top, a bright line where it is decoding
  glyphAct("glyph_decode", 168, (t) => ({ ...idleAt(0), shut: blink(t, 96), mood: t >= 140 ? "happy" : "calm",
    glyph: { rain: 0.3, ...(t >= 12 && t < 144 ? { decode: q(t < 34 ? 1 - ease(seg(t, 12, 34)) : t < 50 ? 0 : ease(seg(t, 50, 140)), 0.02) } : {}) } }));
  // a scan passing down it and back up, its eyes following the bright band
  glyphAct("glyph_scan", 156, (t) => { const s = t < 74 ? ease(seg(t, 16, 70)) : 1 - ease(seg(t, 80, 134));
    return { ...idleAt(0), look: [0, q((s - 0.42) * 1.4)], bow: q((s - 0.42) * 0.3, 0.01), glyph: { rain: 0.3, ...(t >= 14 && t < 138 ? { scan: q(s, 0.02) } : {}) } }; });
  // tests failing, in glyphs: it tears like a bad signal and goes amber, shakes it off, and comes back whole
  glyphAct("glyph_glitch", 176, (t) => { const bad = t < 96;
    return { ...idleAt(0), mood: t >= 24 && bad ? "worried" : t >= 100 ? "content" : "calm", amber: t >= 24 && bad, antenna: t >= 24 && bad ? (t % 12 < 6 ? 1 : 0.4) : 0.7,
      roll: t >= 82 && t < 98 ? q(Math.sin((t - 82) / 1.6) * 0.12, 0.01) : 0, squash: t >= 98 && t < 110 ? q(-0.2 * Math.sin(Math.PI * seg(t, 98, 110)), 0.02) : 0,
      glyph: { rain: 0.3, ink: t >= 24 && bad ? "amber" : "cream", glitch: q(t < 80 ? 0.85 * ease(seg(t, 20, 80)) : 0.85 * (1 - ease(seg(t, 80, 96))), 0.05) } }; });
  // joy: it hops, flies apart into glyphs at the top, and they all come flying back
  glyphAct("glyph_joy", 136, (t) => ({ ...idleAt(0), mood: "happy", ...(t < 50 ? hop(t, 26, 14, 8) : {}), antenna: 1,
    glyph: { rain: 0.3, burst: q(t < 68 ? ease(seg(t, 32, 62)) : 1 - ease(seg(t, 70, 112)), 0.02) } }));
  // dozing, made of a slow, thin rain, z's rising from its head
  glyphAct("glyph_doze", 192, (t) => ({ ...loopAt.night(t % 96), glyph: { rain: 0.18, rainSpeed: 0.45, zzz: q(ease(seg(t, 20, 44)) * (1 - ease(seg(t, 160, 180))), 0.05) } }));
  // rained in: it falls apart, and the rain comes down and builds it again from the top, glyph by glyph
  glyphAct("glyph_catch", 176, (t) => ({ ...idleAt(0), mood: t >= 144 ? "happy" : "calm", shut: blink(t, 150),
    glyph: t < 44 ? { mode: "dissolve", reveal: q(1 - ease(seg(t, 10, 40)), 0.02), rain: q(0.3 + 0.6 * seg(t, 10, 40), 0.05) }
      : { mode: "catch", reveal: q(t < 56 ? 0 : ease(seg(t, 56, 140)), 0.01), rain: q(0.9 - 0.55 * seg(t, 56, 140), 0.05) } }));
  // thinking: glyphs stream down out of the rain into its head and its eyes churn, rings go out, and then it has it
  glyphAct("glyph_think", 176, (t) => ({ ...idleAt(0), headYaw: 0.15, look: [0.25, -0.5], bow: -0.12, antenna: 1, mood: t >= 138 ? "happy" : "calm", shut: blink(t, 140),
    glyph: { rain: 0.3, think: q(ease(seg(t, 16, 36)) * (1 - ease(seg(t, 120, 136))), 0.05), pulse: t >= 60 && t < 84 ? q(seg(t, 60, 84), 0.05) : t >= 136 && t < 160 ? q(seg(t, 136, 160), 0.05) : 0 } }));

  // ── what Claude Code is doing, kind by kind (sheet 28): reading, searching, writing, running, delegating, thinking ──
  // At home in the working mood: each starts from its book and settles back into it, so the working loop is only the
  // breath between them. Its head is up in all but one: what it works on is thrown from its lens.
  const work0 = loopAt.working(0);
  const workAct = (name, ticks, poseAt) => act(name, ticks, settled(ticks, (t) => ({ book: 0, light: 0, ...poseAt(t) }), 10, 14, work0), "auto", "working");
  /** a hologram's switch in a work act: it turns to where it throws it, the picture opens, and closes before it turns back */
  const opening = (t, ticks) => ({ open: q(Math.min(seg(t, 12, 28), 1 - seg(t, ticks - 38, ticks - 24)), 0.04), turn: ease(seg(t, 4, 14)) * (1 - ease(seg(t, ticks - 24, ticks - 14))) });
  const toward = (P, turn) => Object.fromEntries(Object.entries(P).map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => q(x * turn, 0.01)) : k === "camX" || k === "zoom" || k === "tilt" ? v : q(v * turn, 0.01)]));
  const AIR = PLACE.air.pose, SCREEN = { headYaw: 0.45, bow: 0.14, look: [0.5, 0.3], camX: 36, zoom: 0.8, tilt: 0.26 };

  // reading: a page held up in the air beside its head, its eyes going along each line and back, a little nod at the
  // end of each, the page scrolling on
  workAct("holo_read", 156, (t) => {
    const { open, turn } = opening(t, 156), r = Math.max(0, t - 30) / 20, line = Math.floor(r), col = r - line;
    const nod = col < 0.18 && t > 50 ? Math.sin((Math.PI * col) / 0.18) : 0;
    return { ...toward(AIR, turn), look: [q((0.15 + 0.6 * col) * turn, 0.01), q((-0.2 + 0.05 * Math.min(line, 3)) * turn, 0.01)], bow: q((-0.04 + 0.05 * nod) * turn, 0.01), antenna: 0.8,
      mood: t > 96 && t < 124 ? "curious" : "calm", shut: blink(t, 70),
      holo: open > 0 ? { kind: "page", place: "air", at: [90, 114, 4], w: 60, h: 56, open, scroll: q(Math.max(0, r - 3), 0.05), line, col: t < 30 ? 0 : q(col, 0.05) } : null };
  });
  // reading, with its book: it looks up and away between pages, thinking about what it read, and back down
  workAct("read_lookup", 132, (t) => {
    const up = ease(seg(t, 44, 58)) * (1 - ease(seg(t, 94, 108)));
    return { crouch: 2, book: 1, light: q(1 - up, 0.05), page: t >= 24 && t < 40 ? q(seg(t, 24, 40), 0.125) : 0, bow: q(0.28 - 0.42 * up, 0.01), look: [q(0.4 * up, 0.01), q(0.55 - 0.95 * up, 0.01)],
      headYaw: q(0.28 * up, 0.01), roll: q(0.07 * up * Math.sin(Math.PI * seg(t, 58, 94)), 0.01), antenna: q(0.8 + 0.2 * up, 0.05), mood: up > 0.5 ? "curious" : "calm", shut: blink(t, 76) };
  });
  // searching: its lens a searchlight swept across the desk, its head turning with it; files light as the beam passes,
  // and one keeps its light: found, it leans in, curious, then pleased
  const FILES = [[1, 1], [3, 3], [2, 0], [5, 2], [6, 0], [8, 3], [9, 1], [10, 3], [0, 3], [4, 1], [7, 2]], FOUND = [9, 1], FX = -66, FZ = 82, FS = 12;
  const beamAt = (t) => ({ x: -58 + 116 * ease(seg(t, 18, 104)) - 8 * ease(seg(t, 104, 118)), z: 50 + 12 * Math.sin(t / 9) * (1 - seg(t, 100, 112)) });
  workAct("search_beam", 156, (t) => {
    const b = beamAt(t), on = ease(seg(t, 8, 18)) * (1 - ease(seg(t, 128, 140))), k = ease(seg(t, 0, 14)) * (1 - ease(seg(t, 140, 155))), found = t >= 108, aim = Math.atan2(b.x, b.z + 20);
    const cells = FILES.map(([c, r]) => {
      const lit = on > 0.3 && Math.hypot(FX + c * FS - b.x, FZ - r * FS - b.z) < 16, it = found && c === FOUND[0] && r === FOUND[1];
      return [c, r, q((it || lit ? 1 : 0.55) * k, 0.05), it || lit ? "lit" : "green", it ? q(1.5 + Math.sin(t / 3), 0.25) : 0];
    });
    return { tilt: 0.5, camY: -20, zoom: 0.86, headYaw: q(Math.max(-0.9, Math.min(0.9, aim * 1.1)) * on, 0.01), bow: q(0.2 * on, 0.01),
      look: [q(0.45 * Math.sign(aim) * Math.min(1, Math.abs(aim) * 1.5) * on, 0.01), q(0.45 * on, 0.01)], projecting: q(on, 0.05),
      mood: found ? (t > 124 ? "happy" : "curious") : "calm", antenna: found ? 1 : 0.75, lean: found ? q(0.05 * ease(seg(t, 108, 118)) * (1 - ease(seg(t, 132, 142))), 0.01) : 0,
      ...(t >= 124 && t < 146 ? hop(t, 130, 9, 4) : {}), shut: blink(t, 44),
      things: [{ kind: "board", x: FX, z: FZ, size: FS, c0: 0, r0: 0, c1: 10, r1: 3, alpha: q(0.1 * k, 0.01) }, { kind: "cells", x: FX, z: FZ, size: FS, cells },
        ...(on > 0.02 ? [{ kind: "beam", x: q(b.x, 0.5), z: q(b.z, 0.5), on: q(on, 0.05) }] : [])] };
  });
  // writing: a screen of light standing on the desk, lines typed in with a block cursor, its head bobbing a little with
  // the keys; an edit strikes a line in amber and types its new one in its place; a nod when it is done
  workAct("holo_write", 156, (t) => {
    const { open, turn } = opening(t, 156), typed = (at, len = 14) => q(clamp01((t - at) / len), 0.05), rows = [];
    for (let k = 0; k < 4; k++) rows.push([k, typed(28 + k * 15)]);
    if (t >= 92) { rows[2] = [2, q(Math.min(1, (t - 92) / 8), 0.05), "struck"]; rows.splice(3, 0, [12, typed(104, 16), "new"]); }
    const typing = rows.some(([, u, tone]) => u > 0 && u < 1 && tone !== "struck"), key = typing ? Math.sin(t * 1.6) : 0, cur = rows.filter(([, u]) => u > 0).length;
    const nod = t >= 124 && t < 140 ? 0.1 * Math.sin(Math.PI * seg(t, 124, 140)) : 0;
    return { ...toward(SCREEN, turn), bow: q((0.14 + 0.025 * key) * turn + nod, 0.01), look: [q((0.35 + 0.2 * (cur % 2)) * turn, 0.01), q(0.25 * turn, 0.01)],
      antenna: typing ? (Math.floor(t / 4) % 2 ? 0.95 : 0.7) : 0.8, mood: t >= 126 ? "content" : "calm",
      holo: open > 0 ? { kind: "typed", place: "desk", at: [80, 0, 24], w: 72, h: 74, open, rows, typing } : null };
  });
  // running a command: a terminal in the air, the website's prompt and the command typed, its output in bursts, a band
  // going along the track while it runs; its antenna blinks with each burst, and halfway it glances back at you, on it
  const OUT_AT = [44, 50, 53, 58, 70, 74, 76, 79, 92, 98, 101, 104, 116, 119, 122];
  workAct("holo_term", 156, (t) => {
    const { open, turn } = opening(t, 156), out = OUT_AT.filter((a) => t >= a).length, burst = OUT_AT.some((a) => t >= a && t < a + 3);
    const glance = t >= 82 && t < 104 ? Math.sin(Math.PI * seg(t, 82, 104)) : 0;
    return { ...toward(AIR, turn), headYaw: q(0.4 * turn * (1 - 0.95 * glance), 0.01), look: [q(0.5 * turn * (1 - glance), 0.01), q(-0.1 * turn, 0.01)], antenna: burst ? 1 : 0.6,
      mood: glance > 0.5 ? "happy" : "calm", lean: q(-0.03 * turn, 0.01), shut: blink(t, 130),
      holo: open > 0 ? { kind: "term", place: "air", at: [92, 112, 4], w: 70, h: 54, open, cmd: q(seg(t, 28, 40), 0.05), out, band: q(0.5 - 0.5 * Math.cos(Math.max(0, t - 40) / 9), 0.02) } : null };
  });
  // delegating: it bows its lens to the desk and throws small copies of itself there, one for each agent sent out (one,
  // two or three); they turn and roll off to the sides, switching off as they go, and it watches them go, waving its
  // antenna, then nods
  const COPIES = [{ at: 14, x: 58, z: 24, to: [200, 24] }, { at: 24, x: -58, z: 24, to: [-200, 24] }, { at: 34, x: 96, z: -40, to: [230, -110] }];
  const copyAt = (c, t) => {
    const d = c.at * 0.6, u = ease(seg(t, 58 + d, 118 + d)), w = ease(seg(t, 50 + d, 60 + d)), side = Math.atan2(c.to[0] - c.x, c.to[1] - c.z);
    return { kind: "self", place: "desk", base: "ring", at: [q(c.x + (c.to[0] - c.x) * u * u, 0.5), 0, q(c.z + (c.to[1] - c.z) * u * u, 0.5)], w: 28, h: 38,
      open: q(Math.min(seg(t, c.at, c.at + 16), 1 - seg(t, 104 + d, 120 + d)), 0.04), turn: q(((t - c.at) / 20) * (1 - w) + side * w, 0.02), noCone: u > 0.02 };
  };
  for (const [name, n] of [["holo_delegate", 1], ["holo_delegate_two", 2], ["holo_delegate_three", 3]])
    workAct(name, 168, (t) => {
      const lead = n === 1 ? 0 : n === 2 ? (t < 90 ? 0 : 1) : t < 80 ? 0 : t < 105 ? 1 : 2, follow = [0.55, -0.6, 0.75][lead];
      const looking = ease(seg(t, 52, 64)) * (1 - ease(seg(t, 136, 150))), throwing = ease(seg(t, 6, 14)) * (1 - ease(seg(t, 46, 56))), copies = COPIES.slice(0, n).map((c) => copyAt(c, t)).filter((h) => h.open > 0);
      return { tilt: 0.34, zoom: 0.8, camY: -8, bow: q(t >= 140 && t < 160 ? 0.18 * Math.sin(Math.PI * seg(t, 140, 156)) : 0.24 * throwing + 0.05 * looking, 0.01),
        look: [q(0.6 * Math.sign(follow) * looking, 0.01), q(0.45 * throwing + 0.15 * looking, 0.01)], headYaw: q(follow * looking + 0.1 * throwing, 0.01), projecting: q(throwing, 0.05),
        antennaBend: t >= 64 && t < 112 ? q(Math.sin((t - 64) / 3.2) * 0.45 * (1 - seg(t, 96, 112)), 0.02) : 0, antenna: t >= 60 ? 1 : 0.8, mood: t >= 112 ? "happy" : "calm",
        holos: copies.length ? copies : null };
    });
  // an agent back: a copy rolls in from the side, its light caught by the lens, and folds into it; it nods
  workAct("holo_return", 104, (t) => {
    const u = ease(seg(t, 10, 58)), look = ease(seg(t, 4, 14)) * (1 - ease(seg(t, 80, 92))), open = q(Math.min(seg(t, 8, 16), 1 - seg(t, 52, 62)), 0.04);
    return { tilt: 0.34, zoom: 0.8, camY: -8, headYaw: q(0.55 * look * (1 - 0.6 * u), 0.01), look: [q(0.5 * look * (1 - 0.5 * u), 0.01), q(0.3 * look, 0.01)],
      bow: q(0.12 * look + (t >= 64 && t < 80 ? 0.16 * Math.sin(Math.PI * seg(t, 64, 80)) : 0), 0.01), projecting: q(seg(t, 34, 44) * (1 - seg(t, 60, 68)), 0.05),
      mood: t >= 60 ? "content" : "happy", antenna: 1,
      holos: open > 0 ? [{ kind: "self", place: "desk", base: "ring", at: [q(170 - 120 * u, 0.5), 0, 24], w: 28, h: 38, open, turn: q((-Math.PI / 2) * (1 - seg(t, 36, 50)), 0.02), noCone: t < 36 }] : null };
  });
  // thinking: it looks up and away, its head tilted, and a thought made of Life hangs in the air from its lens, cells
  // born and dying, until a glider (the website's mark) comes out of them and sets off: it has it
  const MULL = L.run([[3, 3], [4, 3], [2, 4], [3, 4], [3, 5]], 20), IDEA = L.run(GLIDER, 24);
  workAct("think_life", 156, (t) => {
    const { open, turn } = opening(t, 156), had = t >= 104;
    const cells = t < 30 ? [] : t < 100 ? L.between(MULL, Math.min(16, (t - 30) / 4.4)).map(([c, r, s]) => [c, r, q(s, 0.05)])
      : L.between(IDEA, (t - 100) / 2.2).map(([c, r, s]) => [c + 2, r + 3, q(s, 0.05), "hi"]);
    return { camX: 26, zoom: 0.86, headYaw: q(0.22 * turn, 0.01), look: [q(0.45 * turn, 0.01), q(-0.6 * turn, 0.01)], bow: q(-0.18 * turn, 0.01), roll: q(0.07 * turn * (had ? 0.3 : 1), 0.01),
      antenna: q(had ? 1 : 0.6 + 0.3 * Math.sin(t / 7), 0.05), mood: had ? "happy" : "calm", shut: blink(t, 64) || blink(t, 88),
      ...(t >= 108 && t < 130 ? hop(t, 114, 10, 5) : {}), burst: t >= 118 && t < 134 ? q(seg(t, 118, 134), 0.05) : 0,
      holo: open > 0 ? { kind: "thought", place: "air", at: [80, 126, 4], w: 54, h: 52, open, cells } : null };
  });

  // ── the interface the bake reads (tools/export_frames.py) ──
  const SEQ = (k) => LOOPS[k] || TRANS[k] || (CLIPS[k] && CLIPS[k].seq);
  const seqLen = (k) => SEQ(k).reduce((s, [, h]) => s + h, 0);
  function at(k, tick) {
    const L = SEQ(k), n = seqLen(k);
    let f = ((tick % n) + n) % n;
    for (let i = 0; i < L.length; i++) { if (f < L[i][1]) return { i, id: L[i][0] }; f -= L[i][1]; }
    return { i: L.length - 1, id: L[L.length - 1][0] };
  }
  function atSeq(k, tick) { return at(k, Math.max(0, Math.min(tick, seqLen(k) - 1))); }
  function render(ctx, _mood, id, tick) {
    ctx.fillStyle = "#000000"; ctx.fillRect(0, 0, 240, 240);
    // (a drawing made of the rain's glyphs goes through design/sage-glyphs.js, the rest is drawn as instructions)
    // (and what moves with time moves on even ticks, so a drawing held two ticks is the same frame twice)
    const even = tick - (tick % 2);
    if (D[id].screen && window.SageHolo) SageHolo.screen(ctx, D[id].screen, even);
    else if (D[id].glyph && window.SageGlyphs) SageGlyphs.draw(ctx, D[id], even);
    else SageDraw.drawSage(ctx, D[id], even);
  }
  const meta = () => ({
    moments: MOMENTS.map((m) => ({ name: m, base: MOMENTS.indexOf(BASE[m]) })),
    seqs: [
      ...MOMENTS.map((m) => ({ key: m, kind: 0, from: m, to: m, name: m })),
      ...Object.keys(TRANS).map((k) => { const [a, b] = k.split(">"); return { key: k, kind: 1, from: a, to: b, name: k }; }),
      ...Object.keys(CLIPS).map((n) => ({ key: n, kind: 2, from: CLIPS[n].home, to: CLIPS[n].home, name: n })),
    ],
  });
  window.__sage = {
    FPS, D, LOOPS, TRANS, CLIPS, MOMENTS, BASE, render, at, atSeq, seqLen, meta,
    // (poses kept as variants and not baked, for a sheet to draw)
    variants: { balancePose, pitchPose },
    fxFor: () => "none",
    // (the bake's colour switches belong to another character's palette: Sage keeps its own colours)
    setTint() {}, setLine() {},
  };
})();
