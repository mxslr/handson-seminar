/* The host screen: open the lobby, start, watch, end, reveal. */
(function () {
  "use strict";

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

  const joinUrl = () => location.origin + location.pathname.replace(/host\.html$/, "");

  function gate(msg) {
    clearTimeout(timer);
    app.innerHTML = `
      <div class="wrap center"><div class="gate">
        <p class="kicker">Hands-on quiz</p>
        <h1 class="display" style="font-size:52px;margin:8px 0 6px">Host</h1>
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

  function topBar() {
    const s = state.status;
    const label = { none: "No quiz", lobby: "Lobby", live: "Live", ended: "Ended" }[s];
    return `
      <div class="bar-top">
        <h1>Hands-on quiz</h1>
        <span class="state ${s}">${label}</span>
        <div class="acts">
          <button class="btn ghost" data-act="open">Open new quiz</button>
          ${s === "lobby" ? '<button class="btn ok" data-act="start">Start quiz</button>' : ""}
          ${s === "live" ? '<button class="btn" data-act="end" style="background:var(--bad)">End quiz</button>' : ""}
          ${s === "ended" ? '<button class="btn" data-act="reveal">Reveal winners</button><button class="btn ghost" data-act="csv">Export CSV</button>' : ""}
        </div>
        <button class="icon-btn" id="snd" aria-label="Sound on or off">${FX.sound.muted ? FX.ICONS.mute : FX.ICONS.sound}</button>
      </div>`;
  }

  function bindTop() {
    app.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", () => {
      const a = b.dataset.act;
      const busy = state.status === "live" || (state.status === "lobby" && players.length);
      if (a === "open") act("host_open", busy ? "This ends the current quiz and opens a new lobby. Continue?" : null);
      if (a === "start") act("host_start");
      if (a === "end") {
        const left = players.filter((p) => !p.finished && !p.kicked).length;
        act("host_end", left ? `${left} players are still answering. End the quiz now?` : null);
      }
      if (a === "reveal") reveal();
      if (a === "csv") csv();
    }));
    const snd = app.querySelector("#snd");
    snd.addEventListener("click", () => { FX.sound.toggle(); snd.innerHTML = FX.sound.muted ? FX.ICONS.mute : FX.ICONS.sound; });
  }

  /* ---------- views ---------- */

  function render(force) {
    const key = state.status + (state.session || "");
    if (!force && view === key) return update();
    view = key;
    let body = "";
    if (state.status === "none") {
      body = `<div class="stage single"><div><h2 class="display" style="font-size:56px">No quiz open</h2></div></div>`;
    } else if (state.status === "lobby") {
      const qr = window.qrcode ? (() => { const q = qrcode(0, "M"); q.addData(joinUrl()); q.make(); return q.createSvgTag({ cellSize: 8, margin: 0, scalable: true }); })() : "";
      body = `
        <div class="stage">
          <div class="joinbox">
            <p class="kicker">Join at</p>
            <div class="joinurl">${esc(joinUrl().replace(/^https?:\/\//, "").replace(/\/$/, "")).replace(/([./])/g, "<wbr>$1")}</div>
            ${qr ? `<div class="qr">${qr}</div>` : ""}
          </div>
          <div class="crowd">
            <div class="count" id="count">0</div>
            <p class="muted" style="font-size:18px" id="countlabel">players</p>
            <div class="names" id="names"></div>
          </div>
        </div>`;
    } else if (state.status === "live") {
      body = `
        <div class="stage">
          <div><h2 class="section-title" style="font-size:22px;margin-top:0">Leaderboard</h2><p class="board-note">Final 3 hidden until the reveal</p><ol class="board" id="board"></ol></div>
          <div>
            <h2 class="section-title" style="font-size:22px;margin-top:0">Progress</h2>
            <div class="progress-list" id="prog"></div>
          </div>
        </div>`;
    } else {
      body = `
        <div class="stage single">
          <div>
            <div class="reveal-hint" id="hint" ${revealed ? "hidden" : ""}><div class="lt trophy"></div><b>Who made the top 3?</b></div>
            <div class="podium${revealed ? "" : " idle"}" id="podium"></div>
            <div id="finalwrap" ${revealed ? "" : "hidden"}>
              <h2 class="section-title" style="font-size:22px">Final leaderboard</h2>
              <ol class="board" id="board"></ol>
            </div>
          </div>
        </div>`;
    }
    app.innerHTML = `<div class="wrap">${topBar()}${body}</div>`;
    bindTop();
    FX.lottie(app.querySelector("#hint .lt"), "trophy", { loop: true });
    seen = new Set();
    update();
  }

  function update() {
    const bar = app.querySelector(".bar-top");
    if (bar) { bar.outerHTML = topBar(); bindTop(); }
    const active = players.filter((p) => !p.kicked);

    if (state.status === "lobby") {
      app.querySelector("#count").textContent = active.length;
      app.querySelector("#countlabel").textContent = active.length === 1 ? "player" : "players";
      const names = app.querySelector("#names");
      active.slice().reverse().forEach((p) => {
        if (seen.has(p.id)) return;
        if (seen.size) FX.sound.join();
        seen.add(p.id);
        const c = document.createElement("span");
        c.className = "chip pop";
        c.textContent = p.name;
        c.title = "Click to remove";
        c.addEventListener("click", async () => {
          if (!confirm(`Remove ${p.name} from the quiz?`)) return;
          try { await Quiz.rpc("host_kick", { p_pin: pin, p_player: p.id }); c.remove(); } catch (e) { FX.toast(Quiz.message(e.code)); }
        });
        names.prepend(c);
      });
    }

    if (state.status === "live" || state.status === "ended") {
      const board = app.querySelector("#board");
      // While live, the shared screen shows scores without each player's final 3.
      const live = state.status === "live";
      const rows = live ? active.slice().sort((a, b) => a.shown_rank - b.shown_rank).slice(0, 10) : active;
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
      app.querySelector("#prog").innerHTML = active.slice().sort((a, b) => a.name.localeCompare(b.name)).map((p) => `
        <div class="pl ${p.finished ? "done" : ""}"><span>${esc(p.name)}<div class="bar"><i style="width:${(p.answered / p.total) * 100}%"></i></div></span><span>${p.answered}/${p.total}</span></div>`).join("");
    }

    if (state.status === "ended" && revealed && !revealing) {
      podium(false);
      const hint = app.querySelector("#hint");
      if (hint) hint.hidden = true;
      const wrap = app.querySelector("#finalwrap");
      if (wrap) wrap.hidden = false;
    }
  }

  function podium(animate) {
    const el = app.querySelector("#podium");
    if (!el) return;
    el.classList.remove("idle");
    const active = players.filter((p) => !p.kicked);
    const top = [active[1], active[0], active[2]];
    el.innerHTML = top.map((x, i) => {
      const place = [2, 1, 3][i];
      return x ? `<div class="step p${place}${animate ? "" : " show"}" data-p="${place}"><div class="who">${esc(x.name)}</div><div class="pts">${x.score.toLocaleString("en-US")} points</div><div class="block">${place}</div></div>` : "<div></div>";
    }).join("");
  }

  /* Players' phones play the same reveal, timed from revealed_at. */
  const REVEAL_AT = { 3: 2500, 2: 3900, 1: 5300 };

  async function reveal() {
    if (revealing) return;
    revealing = true;
    FX.sound.unlock();
    try { state = await Quiz.rpc("host_reveal", { p_pin: pin }); } catch (e) { revealing = false; return FX.toast(Quiz.message(e.code)); }
    const hint = app.querySelector("#hint");
    if (hint) hint.hidden = true;
    const wrap = app.querySelector("#finalwrap");
    if (wrap) wrap.hidden = true;
    podium(true);
    FX.sound.drumroll(2.4);
    [3, 2, 1].forEach((p) => setTimeout(() => {
      const s = app.querySelector(`.step[data-p="${p}"]`);
      if (s) s.classList.add("show");
      if (p === 1) {
        FX.sound.fanfare(); FX.confetti(4200); revealing = false; revealed = true;
        setTimeout(() => { if (wrap) { wrap.hidden = false; wrap.animate([{ opacity: 0, transform: "translateY(16px)" }, { opacity: 1, transform: "none" }], { duration: 500, easing: "ease-out" }); } }, 1600);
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

  function start() { view = null; FX.preload(["trophy", "confetti"]); loop(); }

  if (pin) start(); else gate();
})();
