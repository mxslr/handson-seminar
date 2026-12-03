/* The host screen, made to be shared on a call: open the lobby, start, watch, end, reveal. */
(function () {
  "use strict";

  FX.hello();

  const app = document.getElementById("app");
  const esc = Widgets.esc;
  let pin = sessionStorage.getItem("quiz-pin");
  let state = null;
  let players = [];
  let view = null;
  let timer = null;
  let seen = new Set();
  let revealed = false;
  let revealing = false;
  let controlsKey = null;
  let podiumKey = null;
  let cup = null;
  let primed = false;

  const joinUrl = () => location.origin + location.pathname.replace(/host\.html$/, "");
  // What people type: no scheme and no www, since the bare domain forwards to www.
  const shownUrl = () => joinUrl().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/$/, "");
  const active = () => players.filter((p) => !p.kicked);

  function gate(msg) {
    clearTimeout(timer);
    app.innerHTML = `
      <div class="wrap center"><div class="gate">
        <h1 class="display" style="font-size:52px;margin:0 0 6px">Host</h1>
        <form id="f"><label class="field"><span>Host PIN</span><input class="input" id="pin" autocomplete="off" spellcheck="false" autofocus></label>
        <p class="error" role="alert">${esc(msg || "")}</p>
        <button class="btn block">Unlock</button></form>
      </div></div>`;
    app.querySelector("#f").addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = app.querySelector("#pin").value.trim().toUpperCase();
      try {
        await Quiz.rpc("host_check", { p_pin: v });
        pin = v;
        sessionStorage.setItem("quiz-pin", v);
        FX.sound.unlock();
        start();
      } catch (ex) { gate(Quiz.message(ex.code)); }
    });
  }

  async function act(fn, confirmText) {
    if (confirmText && !confirm(confirmText)) return;
    FX.sound.unlock();
    try {
      state = await Quiz.rpc(fn, { p_pin: pin });
      if (fn === "host_open") { seen = new Set(); revealed = false; }
      if (fn === "host_start") countdown(state);
      await refresh(true);
    } catch (e) { FX.toast(Quiz.message(e.code)); }
  }

  /* ---------- controls: one main button, the rest in a menu ---------- */

  const PRIMARY = {
    none: ["open", "Open new quiz", ""],
    lobby: ["start", "Start quiz", "ok"],
    live: ["end", "End quiz", "bad"],
    ended: ["reveal", "Reveal winners", ""],
  };

  function controls() {
    const s = state.status;
    const [a, label, cls] = PRIMARY[s] || [];
    const main = a && !(s === "ended" && (revealed || revealing));
    const items = [];
    if (s !== "none") items.push(["open", "Open new quiz"]);
    if (s === "live" || s === "ended") items.push(["csv", "Export CSV"]);
    items.push(["sound", FX.sound.muted ? "Turn sound on" : "Turn sound off"]);
    return `
      <div class="controls">
        ${main ? `<button class="btn ${cls}" data-act="${a}">${label}</button>` : ""}
        <div class="moremenu">
          <button class="icon-btn" id="more" aria-label="More" aria-haspopup="true" aria-expanded="false">${FX.ICONS.more}</button>
          <div class="menu" id="menu" hidden>${items.map(([k, t]) => `<button data-act="${k}">${t}</button>`).join("")}</div>
        </div>
      </div>`;
  }

  const keyOfControls = () => [state.status, revealed || revealing, FX.sound.muted].join("|");

  // Redrawn only when its buttons change, so the poll never closes an open menu.
  function syncControls(force) {
    const key = keyOfControls();
    if (!force && key === controlsKey) return;
    controlsKey = key;
    const box = app.querySelector(".controls");
    if (!box) return;
    box.outerHTML = controls();
    bindControls();
  }

  function bindControls() {
    const box = app.querySelector(".controls");
    box.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", () => { closeMenu(); run(b.dataset.act); }));
    box.querySelector("#more").addEventListener("click", (e) => {
      e.stopPropagation();
      const menu = box.querySelector("#menu");
      menu.hidden = !menu.hidden;
      e.currentTarget.setAttribute("aria-expanded", String(!menu.hidden));
    });
  }

  function closeMenu() {
    const menu = app.querySelector("#menu");
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    app.querySelector("#more").setAttribute("aria-expanded", "false");
  }
  document.addEventListener("click", (e) => { if (!e.target.closest(".moremenu")) closeMenu(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); });

  function run(a) {
    const n = active().length;
    const busy = state.status === "live" || (state.status === "lobby" && n);
    if (a === "open") act("host_open", busy ? "This ends the current quiz and opens a new lobby. Continue?" : null);
    if (a === "start") act("host_start");
    if (a === "end") {
      const left = active().filter((p) => !p.finished).length;
      act("host_end", left ? `${left} players are still answering. End the quiz now?` : null);
    }
    if (a === "reveal") reveal();
    if (a === "csv") csv();
    if (a === "sound") { FX.sound.toggle(); syncControls(true); }
  }

  /* ---------- views ---------- */

  function render(force) {
    const key = state.status + (state.session || "");
    if (!force && view === key) return update();
    view = key;
    let body = "";
    if (state.status === "none") {
      body = `<section class="screen none-screen"><h2 class="display">No quiz open</h2></section>`;
    } else if (state.status === "lobby") {
      const qr = window.qrcode ? (() => { const q = qrcode(0, "M"); q.addData(joinUrl()); q.make(); return q.createSvgTag({ cellSize: 8, margin: 0, scalable: true }); })() : "";
      body = `
        <section class="screen lobby-screen">
          <div class="join">
            <p class="kicker">Join at</p>
            <div class="joinurl" id="joinurl"><span>${esc(shownUrl())}</span></div>
          </div>
          <div class="lobby-grid">
            ${qr ? `<div class="qr">${qr}</div>` : ""}
            <div class="crowd">
              <p class="crowd-count"><b id="count">0</b><span id="countlabel">players</span></p>
              <div class="names" id="names"></div>
            </div>
          </div>
        </section>`;
    } else if (state.status === "live") {
      body = `
        <section class="screen live-screen">
          <div class="lb">
            <h2 class="title">Leaderboard</h2>
            <p class="board-note">Final 3 hidden until the reveal</p>
            <ol class="board" id="board"></ol>
          </div>
          <aside class="side">
            <div class="ring">
              <svg viewBox="0 0 120 120" aria-hidden="true"><circle class="track" cx="60" cy="60" r="52"/><circle class="val" id="ringval" cx="60" cy="60" r="52" pathLength="100"/></svg>
              <div class="ring-num"><b id="done">0</b><span id="of">of 0</span></div>
            </div>
            <p class="ring-label">finished</p>
            <div class="progress-list" id="prog"></div>
          </aside>
        </section>`;
    } else {
      body = `
        <section class="screen end-screen">
          <div class="reveal-hint" id="hint" ${revealed ? "hidden" : ""}><div class="lt winner"></div><b>Who made the top 3?</b></div>
          <div class="results" id="results" ${revealed ? "" : "hidden"}>
            <div class="podium" id="podium"></div>
            <div class="final${revealed ? "" : " later"}" id="finalwrap">
              <h2 class="title">Final leaderboard</h2>
              <ol class="board" id="board"></ol>
            </div>
          </div>
        </section>`;
    }
    app.innerHTML = `<div class="wrap">${controls()}${body}</div>`;
    controlsKey = keyOfControls();
    podiumKey = null;
    primed = false;
    bindControls();
    fitUrl();
    if (!revealed) FX.lottie(app.querySelector("#hint .lt"), "winner", { loop: true });
    seen = new Set();
    update();
  }

  /* The join address always fits on one line, as large as the column allows. */
  function fitUrl() {
    const box = app.querySelector("#joinurl");
    if (!box) return;
    const span = box.firstElementChild;
    span.style.fontSize = "100px";
    const w = span.getBoundingClientRect().width || 1;
    const size = Math.min(170, innerHeight * 0.16, (100 * box.clientWidth) / w);
    span.style.fontSize = Math.max(28, Math.floor(size)) + "px";
  }
  addEventListener("resize", fitUrl);
  if (document.fonts) document.fonts.ready.then(fitUrl);

  function update() {
    syncControls();
    const list = active();

    if (state.status === "lobby") {
      const count = app.querySelector("#count");
      if (count.textContent !== String(list.length)) {
        count.textContent = list.length;
        count.classList.remove("bump");
        void count.offsetWidth;
        count.classList.add("bump");
      }
      app.querySelector("#countlabel").textContent = list.length === 1 ? "player" : "players";
      const names = app.querySelector("#names");
      // Players arrive oldest first; prepending keeps the newest name at the front.
      const quiet = !primed;
      primed = true;
      list.forEach((p) => {
        if (seen.has(p.id)) return;
        if (!quiet) FX.sound.join();
        const c = document.createElement("button");
        c.className = `chip pop c${seen.size % 4}`;
        seen.add(p.id);
        c.textContent = p.name;
        c.title = "Remove from the quiz";
        c.addEventListener("click", async () => {
          if (!confirm(`Remove ${p.name} from the quiz?`)) return;
          try { await Quiz.rpc("host_kick", { p_pin: pin, p_player: p.id }); c.remove(); } catch (e) { FX.toast(Quiz.message(e.code)); }
        });
        names.prepend(c);
      });
      names.classList.toggle("full", names.scrollHeight > names.clientHeight + 2);
    }

    if (state.status === "live" || state.status === "ended") {
      const board = app.querySelector("#board");
      // While live, the shared screen shows scores without each player's final 3.
      const live = state.status === "live";
      const rows = live ? list.slice().sort((a, b) => a.shown_rank - b.shown_rank).slice(0, 8) : list.slice(0, 10);
      FX.flip(board, () => {
        board.innerHTML = rows.map((p, i) => {
          const hide = live && p.hidden;
          const score = live ? p.shown_score : p.score;
          return `
          <li data-key="${esc(p.id)}">
            <span class="r">${i + 1}</span>
            <span class="nm">${esc(p.name)}</span>
            <span class="sc">${score.toLocaleString("en-US")}${hide ? '<span class="more">+?</span>' : ""}</span>
          </li>`;
        }).join("");
      });
    }

    if (state.status === "live") {
      const done = list.filter((p) => p.finished).length;
      app.querySelector("#done").textContent = done;
      app.querySelector("#of").textContent = `of ${list.length}`;
      const val = app.querySelector("#ringval");
      val.style.strokeDasharray = `${list.length ? (done / list.length) * 100 : 0} 100`;
      val.classList.toggle("zero", !done);
      app.querySelector("#prog").innerHTML = list.slice().sort((a, b) => a.name.localeCompare(b.name)).map((p) => `
        <div class="pl ${p.finished ? "done" : ""}"><div class="who"><span class="nm">${esc(p.name)}</span><span class="bar"><i style="width:${(p.answered / p.total) * 100}%"></i></span></div><span class="n">${p.answered}/${p.total}</span></div>`).join("");
    }

    if (state.status === "ended" && revealed && !revealing) {
      podium(false);
      app.querySelector("#hint").hidden = true;
      app.querySelector("#results").hidden = false;
      app.querySelector("#finalwrap").classList.remove("later");
    }
  }

  function podium(animate) {
    const el = app.querySelector("#podium");
    if (!el) return;
    const list = active();
    const top = [list[1], list[0], list[2]];
    // The poll runs every 2 seconds; rebuilding would restart the trophy.
    const key = top.map((x) => (x ? x.id + ":" + x.score : "-")).join(",");
    if (!animate && key === podiumKey) return;
    podiumKey = key;
    el.innerHTML = top.map((x, i) => {
      const place = [2, 1, 3][i];
      return x ? `
        <div class="step p${place}${animate ? "" : " show"}" data-p="${place}">
          ${place === 1 ? '<div class="lt trophy"></div>' : ""}
          <div class="who">${esc(x.name)}</div>
          <div class="pts">${x.score.toLocaleString("en-US")} points</div>
          <div class="block">${place}</div>
        </div>` : "<div></div>";
    }).join("");
    const holder = el.querySelector(".lt.trophy");
    cup = holder ? FX.lottie(holder, "trophy", animate ? { autoplay: false } : { autoplay: false, end: true }) : null;
  }

  /* Players' phones play the same reveal, timed from revealed_at. */
  const REVEAL_AT = { 3: 2500, 2: 3900, 1: 5300 };

  async function reveal() {
    if (revealing) return;
    revealing = true;
    FX.sound.unlock();
    try { state = await Quiz.rpc("host_reveal", { p_pin: pin }); } catch (e) { revealing = false; return FX.toast(Quiz.message(e.code)); }
    syncControls();
    app.querySelector("#hint").hidden = true;
    app.querySelector("#results").hidden = false;
    const wrap = app.querySelector("#finalwrap");
    wrap.classList.add("later");
    podium(true);
    FX.sound.drumroll(2.4);
    [3, 2, 1].forEach((p) => setTimeout(() => {
      const s = app.querySelector(`.step[data-p="${p}"]`);
      if (s) s.classList.add("show");
      if (p === 1) {
        if (cup) cup.then((a) => a && a.play());
        FX.sound.fanfare(); FX.confetti(4200);
        setTimeout(() => { wrap.classList.remove("later"); revealing = false; revealed = true; syncControls(); }, 1600);
      } else FX.sound.beep(false);
    }, REVEAL_AT[p]));
  }

  function countdown(s) {
    const offset = Date.parse(s.now) - Date.now();
    const target = Date.parse(s.starts_at);
    const ov = document.createElement("div");
    ov.className = "overlay";
    document.body.appendChild(ov);
    let last = null;
    (function frame() {
      const left = target - (Date.now() + offset);
      const n = Math.ceil(left / 1000);
      if (n !== last && n >= 1 && n <= 5) { last = n; ov.innerHTML = `<div class="num">${n}</div>`; FX.sound.beep(false); }
      if (left <= 0) { ov.innerHTML = '<div class="num go">Go</div>'; FX.sound.beep(true); setTimeout(() => ov.remove(), 700); return; }
      requestAnimationFrame(frame);
    })();
  }

  function csv() {
    const rows = [["rank", "name", "score", "correct", "answered", "total", "answer_seconds", "best_streak", "handson_minutes", "removed"]];
    players.forEach((p, i) => rows.push([i + 1, p.name, p.score, p.correct, p.answered, p.total, (p.total_ms / 1000).toFixed(1), p.best_streak, p.handson_minutes, p.kicked ? "yes" : ""]));
    const text = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
    a.download = "quiz-results.csv";
    a.click();
  }

  /* ---------- loop ---------- */

  async function refresh(force) {
    const [s, p] = await Promise.all([Quiz.rpc("quiz_state"), Quiz.rpc("host_players", { p_pin: pin })]);
    state = s;
    players = p;
    if (s.status === "ended" && s.revealed_at && !revealing) revealed = true;
    render(force);
  }

  async function loop() {
    clearTimeout(timer);
    try { await refresh(false); } catch (e) {
      if (e.code === "bad_pin") { sessionStorage.removeItem("quiz-pin"); return gate(Quiz.message(e.code)); }
    }
    timer = setTimeout(loop, 2000);
  }

  function start() { view = null; FX.preload(["trophy", "confetti", "winner"]); loop(); }

  if (pin) start(); else gate();
})();
