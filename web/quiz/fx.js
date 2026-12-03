/* Sound, vibration, Lottie animations and confetti. Sounds are synthesized, no audio files. */
(function () {
  "use strict";

  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let ctx = null;
  let muted = Quiz.store("quiz-mute") === true;

  function audio() {
    if (muted) return null;
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }

  function tone(freq, dur, opts) {
    const a = audio();
    if (!a) return;
    const o = Object.assign({ type: "sine", gain: 0.18, at: 0, to: null }, opts);
    const t = a.currentTime + o.at;
    const osc = a.createOscillator();
    const g = a.createGain();
    osc.type = o.type;
    osc.frequency.setValueAtTime(freq, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(a.destination);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  function noise(dur, at, gain) {
    const a = audio();
    if (!a) return;
    const len = Math.floor(a.sampleRate * dur);
    const buf = a.createBuffer(1, len, a.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = a.createBufferSource();
    const g = a.createGain();
    const f = a.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = 900;
    g.gain.value = gain || 0.25;
    src.buffer = buf;
    src.connect(f).connect(g).connect(a.destination);
    src.start(a.currentTime + (at || 0));
  }

  const sound = {
    unlock() { audio(); },
    tick(urgent) { tone(urgent ? 1320 : 880, 0.05, { type: "square", gain: urgent ? 0.07 : 0.04 }); },
    beep(final) { tone(final ? 988 : 659, final ? 0.45 : 0.18, { type: "triangle", gain: 0.2 }); },
    pick() { tone(520, 0.06, { type: "triangle", gain: 0.12 }); },
    place() { tone(740, 0.07, { type: "triangle", gain: 0.12 }); },
    join() { tone(880, 0.08, { gain: 0.1 }); tone(1320, 0.1, { gain: 0.08, at: 0.07 }); },
    correct() { [784, 988, 1175, 1568].forEach((f, i) => tone(f, 0.22, { type: "triangle", gain: 0.16, at: i * 0.07 })); },
    wrong() { tone(220, 0.38, { type: "sawtooth", gain: 0.12, to: 110 }); tone(233, 0.38, { type: "sawtooth", gain: 0.08, to: 116 }); },
    late() { tone(660, 0.5, { type: "triangle", gain: 0.14, to: 220 }); },
    drumroll(sec) { const n = Math.floor(sec * 18); for (let i = 0; i < n; i++) noise(0.05, i / 18, 0.12 + (i / n) * 0.25); },
    fanfare() { [[523, 0], [659, 0.12], [784, 0.24], [1047, 0.36]].forEach(([f, at]) => tone(f, 0.6, { type: "triangle", gain: 0.15, at })); tone(1047, 1.2, { type: "sine", gain: 0.1, at: 0.5 }); },
    get muted() { return muted; },
    toggle() { muted = !muted; Quiz.store("quiz-mute", muted); return muted; },
  };

  function buzz(pattern) {
    if (navigator.vibrate) try { navigator.vibrate(pattern); } catch (e) { /* not allowed */ }
  }

  function countUp(el, from, to, ms) {
    if (reduced || from === to) { el.textContent = to.toLocaleString("en-US"); return; }
    const start = performance.now();
    function step(now) {
      const t = Math.min(1, (now - start) / ms);
      const e = 1 - Math.pow(1 - t, 3);
      el.textContent = Math.round(from + (to - from) * e).toLocaleString("en-US");
      if (t < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  /* Animates list items from their old position to the new one. */
  function flip(container, update) {
    const before = new Map();
    container.querySelectorAll("[data-key]").forEach((el) => before.set(el.dataset.key, el.getBoundingClientRect().top));
    update();
    if (reduced) return;
    container.querySelectorAll("[data-key]").forEach((el) => {
      const old = before.get(el.dataset.key);
      if (old === undefined) { el.animate([{ opacity: 0, transform: "scale(.9)" }, { opacity: 1, transform: "none" }], { duration: 350, easing: "ease-out" }); return; }
      const dy = old - el.getBoundingClientRect().top;
      if (dy) el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 550, easing: "cubic-bezier(.2,.8,.2,1)" });
    });
  }

  /* ---------- Lottie animations ---------- */

  const LOTTIE_LIB = "https://cdn.jsdelivr.net/npm/@lottiefiles/dotlottie-web@0.83.2/+esm";
  const ANIMS = {
    sand: "https://lottie.host/226ec2ad-880d-487c-9642-3d0bd63ddd37/gzjpbJvneL.json",
    fire: "https://lottie.host/e70e7c95-b677-4e09-ab42-4e4f302b58e7/yBdQFDzOVN.lottie",
    correct: "https://lottie.host/253b1eb0-bcd2-48a9-9948-e4f1299a305c/rv9gaawy5x.lottie",
    wrong: "https://lottie.host/93978985-e159-4098-a226-4c6d98dec7fa/Q0kdAOiVTk.json",
    wait: "https://lottie.host/92b0ac77-7c38-4e55-8bd3-6bb6ed467c8c/fPW84vtU2B.lottie",
    trophy: "https://lottie.host/d11d83fe-4cbc-41c0-aa74-c336a248165b/4v5XRzXY1K.lottie",
    confetti: "https://lottie.host/093ae8b0-5d24-4c3c-9b39-0ef273e07cc5/YdsJ19eGVl.json",
    hello: "https://lottie.host/d458aef6-4e72-45d0-b5d0-0b60c5950877/rZATVpvXxI.json",
    winner: "https://lottie.host/fa38d5a4-ceb3-46b1-9b8b-981a05586a6e/xvnVxqok8Y.json",
  };
  /* Only the host screen plays these, so phones don't download them. */
  const HOST_ONLY = ["winner"];
  let lib = null;
  const files = {};
  const playing = new Set();

  function loadLib() {
    if (!lib) lib = import(LOTTIE_LIB).then((m) => m.DotLottie).catch(() => null);
    return lib;
  }

  /* The hourglass and the hello are drawn in near black, which vanishes on the dark stage. Turn those lines white. */
  const LIGHTEN = { sand: true, hello: true };
  function lighten(text) {
    try {
      const json = JSON.parse(text);
      (function walk(o) {
        if (Array.isArray(o)) return o.forEach(walk);
        if (!o || typeof o !== "object") return;
        const k = (o.ty === "fl" || o.ty === "st") && o.c && o.c.k;
        if (Array.isArray(k) && typeof k[0] === "number" && k[0] + k[1] + k[2] < 0.3) o.c.k = [1, 1, 1, k.length > 3 ? k[3] : 1];
        // Gradients list their stops as position, r, g, b.
        const g = (o.ty === "gf" || o.ty === "gs") && o.g && o.g.k && o.g.k.k;
        if (Array.isArray(g) && typeof g[0] === "number") {
          for (let i = 0; i < (o.g.p || 0) * 4; i += 4) if (g[i + 1] + g[i + 2] + g[i + 3] < 0.3) g[i + 1] = g[i + 2] = g[i + 3] = 1;
        }
        Object.values(o).forEach(walk);
      })(json);
      return JSON.stringify(json);
    } catch (e) { return text; }
  }

  function loadAnim(name) {
    if (!files[name]) {
      const url = ANIMS[name];
      files[name] = fetch(url)
        .then((r) => {
          if (!r.ok) throw new Error(String(r.status));
          if (!url.endsWith(".json")) return r.arrayBuffer();
          return r.text().then((t) => (LIGHTEN[name] ? lighten(t) : t));
        })
        .catch(() => { delete files[name]; return null; });
    }
    return files[name];
  }

  function preload(names) {
    loadLib();
    (names || Object.keys(ANIMS).filter((n) => !HOST_ONLY.includes(n))).forEach(loadAnim);
  }

  /* Plays an animation inside host. What host held before stays as the fallback until the animation is ready. */
  async function lottie(host, name, opts) {
    opts = opts || {};
    if (!host) return null;
    const [DotLottie, src] = await Promise.all([loadLib(), loadAnim(name)]);
    if (!DotLottie || !src || !host.isConnected) return null;
    const canvas = document.createElement("canvas");
    host.appendChild(canvas);
    const still = reduced || opts.autoplay === false;
    const anim = new DotLottie({
      canvas,
      data: typeof src === "string" ? src : src.slice(0),
      autoplay: !still,
      loop: !!opts.loop && !reduced,
      speed: opts.speed || 1,
      ...(opts.segment ? { segment: opts.segment } : {}),
      layout: { fit: opts.fit || "contain", align: [0.5, 0.5] },
      renderConfig: { autoResize: true, devicePixelRatio: Math.min(2, window.devicePixelRatio || 1) },
    });
    anim.addEventListener("load", () => {
      [...host.children].forEach((c) => { if (c !== canvas) c.remove(); });
      host.classList.add("on");
      if (reduced || opts.end) anim.setFrame(Math.max(0, anim.totalFrames - 1));
    });
    playing.add(anim);
    return anim;
  }

  /* Frees animations whose screen is gone. */
  setInterval(() => {
    playing.forEach((a) => {
      if (a.canvas && a.canvas.isConnected) return;
      try { a.destroy(); } catch (e) { /* already gone */ }
      playing.delete(a);
    });
  }, 3000);

  async function confetti(ms) {
    if (reduced) return;
    const layer = document.createElement("div");
    layer.className = "lt confetti-layer";
    document.body.appendChild(layer);
    const anim = await lottie(layer, "confetti", { fit: "cover" });
    if (!anim) { layer.remove(); return burst(ms); }
    anim.addEventListener("complete", () => layer.remove());
    setTimeout(() => layer.remove(), 7000);
  }

  /* Drawn confetti, used when the animation file can't load. */
  function burst(ms) {
    const c = document.createElement("canvas");
    c.className = "confetti";
    document.body.appendChild(c);
    const g = c.getContext("2d");
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = (c.width = innerWidth * dpr);
    const H = (c.height = innerHeight * dpr);
    const colors = ["#FFD60A", "#0A84FF", "#30D158", "#FF9F0A", "#BF5AF2", "#FFFFFF"];
    const parts = Array.from({ length: 170 }, () => ({
      x: W * (0.2 + Math.random() * 0.6), y: H * 0.35, vx: (Math.random() - 0.5) * 22 * dpr, vy: (-Math.random() * 20 - 8) * dpr,
      w: (6 + Math.random() * 8) * dpr, h: (8 + Math.random() * 10) * dpr, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
      c: colors[(Math.random() * colors.length) | 0],
    }));
    const end = performance.now() + (ms || 3200);
    (function frame(now) {
      g.clearRect(0, 0, W, H);
      parts.forEach((p) => {
        p.vy += 0.55 * dpr; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.fillStyle = p.c; g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2))); g.restore();
      });
      if (now < end) requestAnimationFrame(frame);
      else c.remove();
    })(performance.now());
  }

  /* A handwritten hello each time the page opens. A tap or a key skips it, and a slow network never holds the page. */
  let helloEl = null;
  function hello() {
    if (reduced || helloEl) return;
    const el = document.createElement("div");
    el.className = "hello";
    el.innerHTML = '<div class="lt"></div>';
    document.body.appendChild(el);
    helloEl = el;
    el.addEventListener("pointerdown", helloSkip);
    addEventListener("keydown", helloSkip, { once: true });
    const giveUp = setTimeout(helloSkip, 1800);
    lottie(el.firstElementChild, "hello", { speed: 1.4, segment: [20, 330] }).then((anim) => {
      if (!anim) return helloSkip();
      anim.addEventListener("load", () => clearTimeout(giveUp));
      anim.addEventListener("complete", () => setTimeout(helloSkip, 250));
    });
  }
  function helloSkip() {
    const el = helloEl;
    if (!el || el.classList.contains("out")) return;
    el.classList.add("out");
    setTimeout(() => el.remove(), 550);
  }

  function toast(text, ms) {
    let el = document.querySelector(".toast");
    if (!el) { el = document.createElement("div"); el.className = "toast"; document.body.appendChild(el); }
    el.textContent = text;
    el.classList.add("show");
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove("show"), ms || 2600);
  }

  const ICONS = {
    flame: '<svg viewBox="0 0 16 16" fill="currentColor"><path d="M8.6 1c.3 2.3-1 3.4-2 4.6C5.6 6.8 5 8 5 9.4 5 11.4 6.4 13 8 13s3-1.4 3-3.3c0-1-.4-1.9-1-2.6.1 1.2-.5 2-1.2 2.2.6-2.3-.2-4.3-1-5.4C9.5 4.5 10.9 6 11.6 7.6c.5 1 .7 1.7.7 2.5C12.3 12.8 10.4 15 8 15s-4.5-2.2-4.5-4.9c0-1.9.9-3.4 2-4.8C6.6 3.9 7.8 2.7 8.6 1z"/></svg>',
    sound: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8v4h3l4 3.5v-11L6 8z" fill="currentColor"/><path d="M13.5 7.5a3.5 3.5 0 0 1 0 5M15.8 5.2a6.8 6.8 0 0 1 0 9.6"/></svg>',
    mute: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8v4h3l4 3.5v-11L6 8z" fill="currentColor"/><path d="M13.5 8l4 4M17.5 8l-4 4"/></svg>',
    grip: '<svg viewBox="0 0 22 22" fill="currentColor"><circle cx="8" cy="6" r="1.6"/><circle cx="14" cy="6" r="1.6"/><circle cx="8" cy="11" r="1.6"/><circle cx="14" cy="11" r="1.6"/><circle cx="8" cy="16" r="1.6"/><circle cx="14" cy="16" r="1.6"/></svg>',
    up: '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l4-4 4 4"/></svg>',
    down: '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5l4 4 4-4"/></svg>',
    check: '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5l2.6 2.6L11 4.5"/></svg>',
    cross: '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M4 4l6 6M10 4l-6 6"/></svg>',
    more: '<svg viewBox="0 0 20 20" fill="currentColor"><circle cx="4.5" cy="10" r="1.8"/><circle cx="10" cy="10" r="1.8"/><circle cx="15.5" cy="10" r="1.8"/></svg>',
  };

  const ordinal = (n) => n + (["st", "nd", "rd"][((n + 90) % 100 - 10) % 10 - 1] || "th");

  window.FX = { sound, buzz, countUp, flip, confetti, lottie, preload, hello, helloSkip, toast, ICONS, ordinal, reduced };
})();
