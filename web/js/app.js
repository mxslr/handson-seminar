/* The tutorial app: screens, progress and step checks. */
(function () {
  "use strict";

  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const API = "http://127.0.0.1:8000";
  const N = STEPS.length;
  const KEY = "model-to-api";

  /* ---------- saved progress ---------- */

  const saved = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } })();
  const store = {
    os: saved.os || (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "mac" : "win"),
    step: Number.isInteger(saved.step) ? saved.step : -1,
    done: new Set(saved.done || []),
  };
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify({ os: store.os, step: current, done: [...store.done] })); } catch (e) { /* private mode */ }
  }

  let S = null;
  let current = -1;
  let app = "terminal";
  let replaying = false;
  let rebuildId = 0;
  let ticks = new Set();
  let demoLoad = 0;
  let demoCount = 0;

  const screen = $("#screen");
  const nav = $("#nav");
  const dock = $("#dock");
  const next = $("#next");

  screen.innerHTML = `
    <section id="head"></section>
    <section id="desk" class="hidden">
      <div class="seg apps" role="tablist">
        <button data-app="terminal">Terminal</button>
        <button data-app="browser">Browser</button>
        <button data-app="code">VS Code</button>
      </div>
      <div class="app-term"><div class="win term ansi" id="term"></div></div>
      <div class="app-browser hidden"><div class="win browser" id="browser"></div>
        <div class="peek ansi hidden" id="peek"><div class="peek-head">Server log</div><div class="peek-lines"></div></div></div>
      <div class="app-code hidden"><div class="win vsc" id="vscode"></div></div>
    </section>
    <section id="foot"></section>`;
  const head = $("#head");
  const desk = $("#desk");
  const foot = $("#foot");
  const peek = $("#peek");

  const toastEl = document.createElement("div");
  toastEl.className = "toast";
  document.body.appendChild(toastEl);
  let toastTimer = 0;
  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 3200);
  }

  /* ---------- session ---------- */

  function freshSession() {
    return {
      os: store.os, through: -1,
      cloned: false, venvMade: false, installed: false, trained: false, apiStarted: false, apiTab: null,
      api: { running: false }, backend: { running: false }, history: [],
    };
  }
  window.__apiDown = () => !(S && S.api.running);

  const cardText = (c) => (store.os === "mac" && c.mac ? c.mac : c.win);

  async function replay(i) {
    const st = STEPS[i];
    const log = (m, p, s) => Term.serverLog(m, p, s, "browser");
    switch (st.id) {
      case "contract":
        await Code.open("app/schemas.py", true);
        break;
      case "health":
        await Browser.visit(API + "/health", { quiet: true });
        log("GET", "/health", 200);
        log("GET", "/favicon.ico", 404);
        break;
      case "swagger":
        await Browser.visit(API + "/docs", { quiet: true });
        log("GET", "/docs", 200);
        log("GET", "/openapi.json", 200);
        log("POST", "/predict", 200);
        break;
      case "break":
        log("POST", "/predict", 422);
        break;
      case "demo":
        await Browser.visit(API + "/demo", { quiet: true });
        log("GET", "/demo", 307);
        log("GET", "/demo/", 200);
        log("GET", "/model-info", 200);
        log("POST", "/predict", 200);
        log("POST", "/predict", 200);
        break;
      case "backend":
        Term.newTab();
        for (const c of st.cards) await Term.run(1, cardText(c));
        break;
      case "call":
        Term.newTab();
        await Term.run(2, cardText(st.cards[0]));
        break;
      default:
        for (const c of st.cards) await Term.run(0, cardText(c));
    }
  }

  async function rebuild(target) {
    const id = ++rebuildId;
    replaying = true;
    S = freshSession();
    Term.reset(S);
    Browser.reset(S);
    Code.reset(S);
    for (let i = 0; i <= target; i++) {
      await replay(i);
      if (id !== rebuildId) return false;
    }
    S.through = target;
    replaying = false;
    Code.refresh();
    renderPeek();
    return true;
  }

  /* ---------- step checks ---------- */

  function isComplete(st, ev) {
    switch (st.id) {
      case "cd": return ev.type === "cmd" && ev.id === "cd" && Term.tabInfo(ev.tab).cwd === "project";
      case "contract": return ev.type === "open" && ev.path === "app/schemas.py";
      case "health": return ev.type === "visit" && ev.port === "8000" && ev.path === "/health" && ev.status === 200;
      case "swagger": return ev.type === "api" && ev.page === "docs" && ev.method === "POST" && ev.path === "/predict" && ev.status === 200;
      case "break": return ev.type === "api" && ev.page === "docs" && ev.path === "/predict" && ev.status === 422;
      case "demo": return ev.type === "api" && ev.page === "demo" && ev.path === "/predict" && demoCount >= 2;
      default: {
        const last = st.cards[st.cards.length - 1];
        return ev.type === "cmd" && ev.id === last.id;
      }
    }
  }

  function onEvent(ev) {
    if (replaying || current < 0 || current >= N) return;
    const st = STEPS[current];
    if (ev.type === "cmd") {
      Code.refresh();
      const card = (st.cards || []).find((c) => c.id === ev.id);
      if (card && !(ev.id === "cd" && Term.tabInfo(ev.tab).cwd !== "project")) {
        ticks.add(ev.id);
        renderCards();
      }
    }
    if (!store.done.has(current) && isComplete(st, ev)) complete(current);
    updatePulse();
  }

  function complete(i) {
    store.done.add(i);
    S.through = Math.max(S.through, i);
    save();
    beginRun();
    renderFoot(true);
    renderDock();
    renderNav();
    if (STEPS[i].id === "contract") renderMarks();
  }

  function alreadyDone(st) {
    if (st.id === "health") {
      const c = Browser.current();
      return !!(c && c.port === "8000" && c.path === "/health" && c.status === 200 && S.api.running);
    }
    if (st.id === "contract") return Code.activePath() === "app/schemas.py";
    return false;
  }

  function updatePulse() {
    const st = STEPS[current];
    const needTab = st && !store.done.has(current) && (st.id === "backend" || st.id === "call") && Term.activeBusy();
    Term.setPulse(!!needTab);
    Code.setPulse(st && st.id === "contract" && !store.done.has(current) ? ["app", "app/schemas.py"] : []);
  }

  /* ---------- messages from the simulated pages ---------- */

  window.addEventListener("message", (e) => {
    const d = e.data;
    if (!d || d.source !== "sim-api") return;
    if (d.type === "navigate") {
      showApp("browser");
      Browser.visit(d.url);
      return;
    }
    if (d.type !== "request") return;
    const frame = d.page !== "index";
    if (frame && Date.now() < Browser.muteUntil) return;
    Term.serverLog(d.method, d.path, d.status, frame ? "browser" : "cli");
    if (!frame) return;
    if (d.page === "demo" && d.path === "/predict") {
      if (demoLoad !== Browser.demoLoadedAt) { demoLoad = Browser.demoLoadedAt; demoCount = 0; }
      demoCount++;
    }
    onEvent({ type: "api", page: d.page, method: d.method, path: d.path, status: d.status });
  });

  /* ---------- apps ---------- */

  function showApp(name) {
    app = name;
    desk.querySelectorAll(".apps button").forEach((b) => b.classList.toggle("on", b.dataset.app === name));
    desk.querySelector(".app-term").classList.toggle("hidden", name !== "terminal");
    desk.querySelector(".app-browser").classList.toggle("hidden", name !== "browser");
    desk.querySelector(".app-code").classList.toggle("hidden", name !== "code");
    if (name === "terminal") Term.scrollEnd();
    renderPeek();
  }

  desk.querySelector(".apps").addEventListener("click", (e) => {
    const b = e.target.closest("[data-app]");
    if (!b) return;
    showApp(b.dataset.app);
    if (b.dataset.app === "terminal") Term.focus();
  });

  function renderPeek() {
    if (!S) return;
    const lines = Term.apiTail(3);
    peek.classList.toggle("hidden", !S.apiStarted || !lines.length);
    peek.classList.toggle("mac", store.os === "mac");
    peek.querySelector(".peek-lines").innerHTML = lines.map((l) => `<div>${l}</div>`).join("");
  }

  Term.init($("#term"), {
    onCommand: (id, tab) => onEvent({ type: "cmd", id, tab }),
    onHint: toast,
    onLog: renderPeek,
    onStop: () => { renderPeek(); updatePulse(); },
    isLater: (id) => !replaying && current >= 0 && current < N && COMMAND_STEP[id] > current,
    openCode: () => { showApp("code"); Code.refresh(); },
  });
  Browser.init($("#browser"), {
    log: (m, p, s, c) => Term.serverLog(m, p, s, c),
    hint: toast,
    backend: (m, p, b) => Term.backend(m, p, b),
    visited: (info) => onEvent(Object.assign({ type: "visit" }, info)),
  });
  Code.init($("#vscode"), {
    onOpen: (path) => {
      onEvent({ type: "open", path });
      if (STEPS[current] && STEPS[current].id === "contract") renderMarks();
    },
  });

  /* ---------- rendering ---------- */

  function renderNav() {
    nav.classList.toggle("bare", current < 0 || current >= N);
    $("#navTitle").textContent = current >= 0 && current < N ? `${current + 1} of ${N}` : "";
    $("#progress").style.width = (store.done.size / N) * 100 + "%";
  }

  function renderDock() {
    const show = current >= 0 && current < N;
    dock.classList.toggle("hidden", !show);
    if (!show) return;
    const ok = store.done.has(current);
    next.classList.toggle("wait", !ok);
    next.textContent = current === N - 1 ? "Finish" : "Continue";
  }

  function cardHtml(c, i) {
    const text = cardText(c);
    const ok = ticks.has(c.id) || store.done.has(current);
    return `<div class="card cmd${ok ? " done" : ""}" data-card="${i}"><code>${esc(text)}</code>
      <span class="tick">${ICON.check}</span><button class="pill" data-paste="${i}">Paste</button></div>`;
  }

  function renderCards() {
    const st = STEPS[current];
    const box = head.querySelector(".cards");
    if (!box || !st) return;
    box.innerHTML = (st.cards || []).map(cardHtml).join("");
  }

  function renderMarks() {
    const st = STEPS[current];
    const box = head.querySelector(".marks");
    if (!box || !st.marks) return;
    const open = Code.activePath() === st.open;
    if (!open) { box.innerHTML = ""; return; }
    box.innerHTML = `<div class="chips">${st.marks.map((m, i) => `<button class="chip" data-mark="${i}">${esc(m.label)}</button>`).join("")}</div><p class="chip-note"></p>`;
  }

  function markContext() {
    const texts = Code.lineTexts();
    const start = texts.findIndex((t) => /^class PredictResponse/.test(t)) + 1;
    let end = start;
    while (end < texts.length && !/^class /.test(texts[end])) end++;
    while (end > start && !texts[end - 1].trim()) end--;
    return { respStart: start, respEnd: end };
  }

  head.addEventListener("click", (e) => {
    const p = e.target.closest("[data-paste]");
    if (p) {
      const st = STEPS[current];
      const c = st.cards[+p.dataset.paste];
      const text = cardText(c);
      if (c.url) {
        showApp("browser");
        Browser.paste(text);
      } else {
        showApp("terminal");
        if (!Term.paste(text)) toast(Term.tabCount() > 0 ? "This tab is busy. Open a new tab with +." : "Open a terminal tab first.");
      }
      return;
    }
    const m = e.target.closest("[data-mark]");
    if (m) {
      const st = STEPS[current];
      const mark = st.marks[+m.dataset.mark];
      const on = !m.classList.contains("on");
      head.querySelectorAll(".chip").forEach((c) => c.classList.remove("on"));
      showApp("code");
      if (on) {
        m.classList.add("on");
        const ctx = markContext();
        Code.mark((t, n) => mark.test(t, n, ctx));
        head.querySelector(".chip-note").textContent = mark.note;
      } else {
        Code.mark(null);
        head.querySelector(".chip-note").textContent = "";
      }
    }
  });

  function renderFoot(animate) {
    const st = STEPS[current];
    if (!st) { foot.innerHTML = ""; return; }
    const ok = store.done.has(current);
    const help = (st.help || []).filter((h) => !HELP[h].os || HELP[h].os === store.os);
    foot.innerHTML =
      (ok ? `<div class="card done-banner${animate ? "" : " still"}"><span class="ok">${ICON.check}</span><span>${esc(st.takeaway)}</span></div>` : "") +
      (help.length ? `<div class="card row-list"><button class="row" id="openHelp"><span class="help-ic">${ICON.help}</span><span class="grow">Seeing an error?</span><span class="chev">${ICON.chevron}</span></button></div>` : "");
    const b = foot.querySelector("#openHelp");
    if (b) b.addEventListener("click", () => openHelp(help));
    if (ok && animate) {
      const banner = foot.querySelector(".done-banner");
      const r = banner.getBoundingClientRect();
      if (r.bottom > window.innerHeight - 90) banner.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  function renderStep(i) {
    const st = STEPS[i];
    ticks = new Set();
    head.className = "";
    void head.offsetWidth;
    head.className = "screen-enter";
    head.innerHTML = `
      <div class="caption">${esc(CHAPTERS[st.chapter])}</div>
      <h1>${esc(st.title)}</h1>
      <p class="hint">${esc(st.hint)}</p>
      <div class="cards"></div>
      <div class="marks"></div>`;
    renderCards();
    renderMarks();
    desk.classList.remove("hidden");
    showApp(st.app);
    Term.scrollEnd();
    renderFoot(false);
    renderNav();
    renderDock();
    if (!store.done.has(i) && alreadyDone(st)) complete(i);
    updatePulse();
    if (st.app === "terminal" && window.matchMedia("(hover: hover)").matches) setTimeout(() => Term.focus(), 50);
  }

  function renderWelcome() {
    desk.classList.add("hidden");
    foot.innerHTML = "";
    const resume = store.step >= 0 && store.step < N;
    head.className = "screen-enter";
    head.innerHTML = `
      <div class="hero">
        <img class="app-icon" src="icon.svg" alt="">
        <div class="caption">Surviving the AI Era as an IT Student</div>
        <h1>From model to API</h1>
        <p class="hint">Wrap a machine learning model into an API, step by step.</p>
        <div class="features">
          <div class="feature"><span class="ic">${ICON.terminal}</span><div><b>Real commands</b><span>Type them like you would on your own laptop.</span></div></div>
          <div class="feature"><span class="ic">${ICON.brain}</span><div><b>A trained model</b><span>It predicts the chance of passing a certification exam.</span></div></div>
          <div class="feature"><span class="ic">${ICON.globe}</span><div><b>A working API</b><span>Call it from Swagger, a web page and a backend.</span></div></div>
        </div>
        <div class="os-pick"><div class="caption">YOUR LAPTOP</div>${osSeg()}</div>
        <div class="hero-actions">
          <button class="btn btn-primary" id="start">${resume ? `Continue at step ${store.step + 1}` : "Get started"}</button>
          ${resume || store.done.size ? '<button class="btn btn-plain" id="restart">Start over</button>' : ""}
        </div>
      </div>`;
    head.querySelector("#start").addEventListener("click", () => go(resume ? store.step : 0));
    const r = head.querySelector("#restart");
    if (r) r.addEventListener("click", startOver);
    bindOs(head);
    renderNav();
    renderDock();
  }

  /* ---------- quiz code ---------- */

  function beginRun() {
    if (window.Quiz) Quiz.handson.begin().catch(() => { /* retried on the next step */ });
  }

  let quizTimer = null;
  async function renderQuizCard(box) {
    clearTimeout(quizTimer);
    if (!box || !box.isConnected) return;
    const left = N - store.done.size;
    if (left > 0) {
      box.innerHTML = `<div class="quiz-card"><b>The quiz unlocks after all ${N} steps</b><span>${left === 1 ? "One step" : `${left} steps`} still open. Find them in the step list.</span><button class="btn btn-plain" id="openSteps">Show steps</button></div>`;
      box.querySelector("#openSteps").addEventListener("click", () => $("#openList").click());
      return;
    }
    box.innerHTML = `<div class="quiz-card"><b>Getting your quiz code</b><span>One moment.</span></div>`;
    let res;
    try { res = await Quiz.handson.finish(); } catch (e) {
      box.innerHTML = `<div class="quiz-card"><b>Can't reach the quiz server</b><span>Check your connection, then try again.</span><button class="btn btn-plain" id="retry">Try again</button></div>`;
      box.querySelector("#retry").addEventListener("click", () => renderQuizCard(box));
      return;
    }
    if (res.wait_ms) {
      const until = Date.now() + res.wait_ms;
      (function tick() {
        if (!box.isConnected) return;
        const ms = Math.max(0, until - Date.now());
        const m = Math.floor(ms / 60000);
        const sec = String(Math.floor((ms % 60000) / 1000)).padStart(2, "0");
        box.innerHTML = `<div class="quiz-card"><b>Your quiz code unlocks in ${m}:${sec}</b><span>That was fast. Look back at a step or two while you wait.</span></div>`;
        if (ms <= 0) return renderQuizCard(box);
        quizTimer = setTimeout(tick, 1000);
      })();
      return;
    }
    box.innerHTML = `
      <div class="quiz-card ready">
        <span>Your quiz code</span>
        <div class="quiz-code">${esc(res.code)}</div>
        <span>Keep it. You need it to join the quiz, on this device or another one.</span>
        <a class="btn btn-primary" data-leave href="quiz/?code=${encodeURIComponent(res.code)}">Join the quiz</a>
      </div>`;
  }

  function renderDone() {
    desk.classList.add("hidden");
    foot.innerHTML = "";
    head.className = "screen-enter";
    head.innerHTML = `
      <div class="hero">
        <div class="big-check">${ICON.checkBig}</div>
        <h1>You built a model API</h1>
        <p class="hint">Now do the same on your own laptop.</p>
        <div class="card row-list recap">
          ${["Trained a model and saved it", "Served it with FastAPI", "Tested it, then broke it on purpose", "Called it from a page and a backend"]
            .map((t) => `<div class="row"><span class="ok">${ICON.check}</span><span class="grow">${t}</span></div>`).join("")}
        </div>
        <div id="quizBox"></div>
        <div class="hero-actions">
          <a class="btn btn-plain" href="${REPO}" target="_blank" rel="noopener">${ICON.github} Open the repository</a>
          <button class="btn btn-plain" id="restart">Start over</button>
        </div>
      </div>`;
    head.querySelector("#restart").addEventListener("click", startOver);
    renderQuizCard(head.querySelector("#quizBox"));
    renderNav();
    renderDock();
  }

  /* ---------- navigation ---------- */

  async function go(i) {
    current = Math.max(-1, Math.min(N, i));
    save();
    closeSheet();
    window.scrollTo(0, 0);
    if (current < 0) return renderWelcome();
    if (current >= N) return renderDone();
    const target = store.done.has(current) ? current : current - 1;
    if (!S || S.through !== target || S.os !== store.os || replaying) {
      const ok = await rebuild(target);
      if (!ok) return;
    }
    renderStep(current);
  }

  function startOver() {
    store.done = new Set();
    store.step = -1;
    S = null;
    go(0);
  }

  next.addEventListener("click", () => {
    if (!store.done.has(current)) {
      toast(STEPS[current].hint);
      return;
    }
    go(current + 1);
  });
  $("#back").addEventListener("click", () => go(current - 1));

  /* ---------- sheets ---------- */

  const sheet = $("#sheet");
  const backdrop = $("#backdrop");
  const sheetBody = $("#sheetBody");

  function openSheet(title, html) {
    sheet.querySelector("h2").textContent = title;
    sheetBody.innerHTML = html;
    sheet.classList.add("show");
    backdrop.classList.add("show");
    sheet.setAttribute("aria-hidden", "false");
  }
  function closeSheet() {
    sheet.classList.remove("show");
    backdrop.classList.remove("show");
    sheet.setAttribute("aria-hidden", "true");
  }
  backdrop.addEventListener("click", closeSheet);
  $("#closeSheet").addEventListener("click", closeSheet);

  function osSeg() {
    return `<div class="seg os">${[["win", "Windows"], ["mac", "macOS"]].map(([k, v]) => `<button data-os="${k}" class="${store.os === k ? "on" : ""}">${v}</button>`).join("")}</div>`;
  }
  function bindOs(scope) {
    scope.querySelectorAll("[data-os]").forEach((b) => b.addEventListener("click", () => {
      if (store.os === b.dataset.os) return;
      store.os = b.dataset.os;
      save();
      scope.querySelectorAll("[data-os]").forEach((x) => x.classList.toggle("on", x === b));
      if (current >= 0 && current < N) go(current);
    }));
  }

  $("#openList").addEventListener("click", () => {
    let html = `<div class="group-title">Your laptop</div>${osSeg()}`;
    CHAPTERS.forEach((ch, c) => {
      html += `<div class="group-title">${esc(ch)}</div><div class="card row-list">`;
      STEPS.forEach((st, i) => {
        if (st.chapter !== c) return;
        const ok = store.done.has(i);
        html += `<button class="row${i === current ? " current" : ""}" data-go="${i}"><span class="num${ok ? " ok" : ""}">${ok ? ICON.check : i + 1}</span><span class="grow">${esc(st.title)}</span><span class="chev">${ICON.chevron}</span></button>`;
      });
      html += "</div>";
    });
    html += `<div class="card row-list" style="margin-top:24px"><button class="row" id="sheetRestart"><span class="grow" style="color:var(--red)">Start over</span></button></div>`;
    openSheet("Steps", html);
    bindOs(sheetBody);
    sheetBody.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => go(+b.dataset.go)));
    sheetBody.querySelector("#sheetRestart").addEventListener("click", startOver);
  });

  function openHelp(ids) {
    const os = store.os;
    const html = ids.map((id) => {
      const h = HELP[id];
      const err = (h.error[os] || h.error.win);
      const fix = (h.fix[os] || h.fix.win);
      const cmd = h.cmd ? (h.cmd[os] || h.cmd.win) : "";
      return `<div class="help-body"><h3>${esc(h.title)}</h3><pre>${esc(err)}</pre><p>${esc(fix)}</p>${cmd ? `<div class="card cmd"><code>${esc(cmd)}</code><button class="pill" data-copy="${esc(cmd)}">Copy</button></div>` : ""}</div>`;
    }).join('<div style="height:22px"></div>');
    openSheet("Seeing an error?", html);
    sheetBody.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", () => {
      const done = () => { b.textContent = "Copied"; setTimeout(() => { b.textContent = "Copy"; }, 1400); };
      if (navigator.clipboard) navigator.clipboard.writeText(b.dataset.copy).then(done, done);
      else done();
    }));
  }

  /* ---------- start ---------- */

  fetch("sim/tree.json").then((r) => r.json()).then((tree) => {
    window.TREE = tree;
    S = freshSession();
    Term.reset(S);
    Browser.reset(S);
    Code.reset(S);
    if (store.done.size) beginRun();
    go(store.step);
  });
})();
