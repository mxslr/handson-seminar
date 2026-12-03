/* The quiz, from a participant's side. */
(function () {
  "use strict";

  FX.hello();

  const app = document.getElementById("app");
  const esc = Widgets.esc;
  const root = document.documentElement;
  const RESULT_MS = 2300;

  let me = Quiz.store("quiz-player");
  let offset = 0;
  let timer = null;
  let raf = 0;
  let q = null;
  let widget = null;
  let deadline = 0;
  let answering = false;
  let lastSec = null;
  let score = 0;
  let seenNames = new Set();

  const sync = (serverNow) => { if (serverNow) offset = Date.parse(serverNow) - Date.now(); };
  const serverTime = () => Date.now() + offset;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  function stop() {
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    document.body.classList.remove("urgent");
    root.style.setProperty("--heat", 0);
    if (widget && widget.destroy) widget.destroy();
    widget = null;
  }

  function screen(html, cls) {
    stop();
    app.innerHTML = `<div class="wrap ${cls || ""}">${html}</div>`;
    window.scrollTo(0, 0);
    return app.firstElementChild;
  }

  function soundButton() {
    return `<button class="icon-btn" id="snd" aria-label="Sound on or off">${FX.sound.muted ? FX.ICONS.mute : FX.ICONS.sound}</button>`;
  }
  function bindSound(scope) {
    const b = scope.querySelector("#snd");
    if (b) b.addEventListener("click", () => { FX.sound.toggle(); b.innerHTML = FX.sound.muted ? FX.ICONS.mute : FX.ICONS.sound; });
  }

  async function call(fn, args, tries) {
    tries = tries || 3;
    for (let i = 0; ; i++) {
      try { return await Quiz.rpc(fn, args); } catch (e) {
        if (e.code !== "offline" || i >= tries - 1) throw e;
        FX.toast("Connection lost. Retrying");
        await wait(900 * (i + 1));
      }
    }
  }

  function fatal(e) {
    if (e.code === "bad_player" || e.code === "kicked") {
      Quiz.store("quiz-player", null);
      me = null;
      return showMessage(e.code === "kicked" ? "You were removed" : "Join again", Quiz.message(e.code), e.code !== "kicked");
    }
    FX.toast(Quiz.message(e.code));
  }

  function showMessage(title, text, rejoin) {
    const el = screen(`<div class="center"><h1 class="display" style="font-size:44px;margin-bottom:14px">${esc(title)}</h1><p class="muted" style="font-size:17px;line-height:1.5">${esc(text)}</p>${rejoin ? '<div class="actions"><button class="btn" id="again">Back to join</button></div>' : ""}</div>`, "center");
    const b = el.querySelector("#again");
    if (b) b.addEventListener("click", boot);
  }

  /* ---------- join ---------- */

  async function boot() {
    screen('<div class="center"><p class="muted">Loading the quiz</p></div>', "center");
    FX.preload();
    let state;
    try { state = await call("quiz_state"); } catch (e) {
      return showMessage("Can't reach the quiz", Quiz.message(e.code), true);
    }
    sync(state.now);
    if (me && me.session === state.session && state.status !== "none") return resume();
    if (me) { Quiz.store("quiz-player", null); me = null; }
    showJoin(state);
  }

  function showJoin(state) {
    const params = new URLSearchParams(location.search);
    const code = (params.get("code") || Quiz.handson.code() || "").toUpperCase();
    const name = Quiz.store("quiz-name") || "";
    const open = state.status === "lobby" || state.status === "live";
    const el = screen(`
      <div class="center join">
        <p class="kicker">Surviving the AI Era as an IT Student</p>
        <h1 class="display">The hands-on quiz</h1>
        <form id="join" autocomplete="off">
          <label class="field"><span>Quiz code</span><input class="input code" id="code" maxlength="6" placeholder="ABC123" value="${esc(code)}" inputmode="text" autocapitalize="characters" spellcheck="false"></label>
          <label class="field"><span>Your name</span><input class="input" id="name" maxlength="24" placeholder="Full name" value="${esc(name)}"></label>
          <p class="error" id="err" role="alert">${open ? "" : "Not open yet. Keep this page open."}</p>
          <button class="btn block" id="go" ${open ? "" : "disabled"}>Join the quiz</button>
        </form>
        ${code ? "" : `<div class="need-handson"><h2>No code yet?</h2><p>It's on the last screen of the hands-on.</p><a class="btn ghost" href="../">Open the hands-on</a></div>`}
      </div>`, "center");

    const codeIn = el.querySelector("#code");
    const nameIn = el.querySelector("#name");
    const err = el.querySelector("#err");
    const go = el.querySelector("#go");
    codeIn.addEventListener("input", () => { codeIn.value = codeIn.value.toUpperCase().replace(/[^A-Z0-9]/g, ""); });

    if (!open) {
      timer = setTimeout(async function poll() {
        try {
          const s = await Quiz.rpc("quiz_state");
          if (s.status === "lobby" || s.status === "live") { go.disabled = false; err.textContent = ""; FX.sound.join(); return; }
        } catch (e) { /* keep waiting */ }
        timer = setTimeout(poll, 3000);
      }, 3000);
    }

    el.querySelector("#join").addEventListener("submit", async (e) => {
      e.preventDefault();
      FX.sound.unlock();
      err.textContent = "";
      go.disabled = true;
      go.textContent = "Joining";
      try {
        const res = await call("quiz_join", { p_name: nameIn.value, p_code: codeIn.value });
        me = { session: res.session, player: res.player, token: res.token, name: res.name };
        Quiz.store("quiz-player", me);
        Quiz.store("quiz-name", res.name);
        FX.sound.join();
        resume();
      } catch (ex) {
        err.textContent = Quiz.message(ex.code);
        go.disabled = false;
        go.textContent = "Join the quiz";
        FX.buzz(80);
      }
    });
  }

  /* ---------- flow ---------- */

  async function resume() {
    let res;
    try { res = await call("quiz_next", { p_player: me.player, p_token: me.token }); } catch (e) { return fatal(e); }
    handle(res, false);
  }

  function handle(res, fromCountdown) {
    if (res.state === "wait") {
      sync(res.now);
      if (res.status === "live" && res.starts_at) return countdown(res.starts_at);
      return showLobby();
    }
    if (res.state === "question") return showQuestion(res);
    if (res.state === "done") {
      if (res.status === "ended") return showFinal();
      return showFinish(res);
    }
  }

  /* ---------- lobby ---------- */

  function showLobby() {
    seenNames = new Set();
    const el = screen(`
      <div class="hud"><span class="grow"></span>${soundButton()}</div>
      <div class="center lobby">
        <div class="lt wait"><div class="pulse-dot"><i></i></div></div>
        <h1 class="display you">You're in, ${esc(me.name.split(" ")[0])}</h1>
        <p class="muted">Waiting for the host</p>
        <div class="count" id="count">1</div>
        <p class="small" id="countlabel">player ready</p>
        <div class="names" id="names"></div>
      </div>`, "center");
    bindSound(el);
    FX.lottie(el.querySelector(".lt.wait"), "wait", { loop: true });
    const countEl = el.querySelector("#count");
    const names = el.querySelector("#names");

    async function poll() {
      try {
        const s = await Quiz.rpc("quiz_state");
        sync(s.now);
        if (s.session !== me.session) { Quiz.store("quiz-player", null); me = null; return boot(); }
        countEl.textContent = s.players;
        el.querySelector("#countlabel").textContent = s.players === 1 ? "player ready" : "players ready";
        const fresh = s.names.filter((n) => !seenNames.has(n));
        if (fresh.length && seenNames.size) FX.sound.join();
        fresh.slice().reverse().forEach((n) => {
          seenNames.add(n);
          const c = document.createElement("span");
          c.className = "chip pop" + (n === me.name ? " me" : "");
          c.textContent = n;
          names.prepend(c);
        });
        if (s.status === "live" && s.starts_at) return countdown(s.starts_at);
        if (s.status === "ended") return showFinal();
      } catch (e) { /* try again */ }
      timer = setTimeout(poll, 2000);
    }
    poll();
  }

  /* ---------- countdown ---------- */

  function countdown(startsAt) {
    FX.helloSkip();
    stop();
    const start = startsAt ? Date.parse(startsAt) : serverTime() + 3200;
    const target = Math.max(start, serverTime() + 3200);
    const ov = document.createElement("div");
    ov.className = "overlay";
    document.body.appendChild(ov);
    let last = null;
    (function frame() {
      const left = target - serverTime();
      const n = Math.ceil(left / 1000);
      if (n !== last && n <= 3 && n >= 1) {
        last = n;
        ov.innerHTML = `<div class="num">${n}</div>`;
        FX.sound.beep(false);
        FX.buzz(20);
      }
      if (left <= 0) {
        ov.innerHTML = '<div class="num go">Go</div>';
        FX.sound.beep(true);
        setTimeout(() => ov.remove(), 650);
        const first = () => call("quiz_next", { p_player: me.player, p_token: me.token })
          .then((res) => (res.state === "wait" ? setTimeout(first, 500) : handle(res, true)))
          .catch(fatal);
        first();
        return;
      }
      raf = requestAnimationFrame(frame);
    })();
  }

  /* ---------- question ---------- */

  function showQuestion(res) {
    FX.helloSkip();
    q = res;
    score = res.score;
    answering = false;
    lastSec = null;
    const R = 34;
    const C = 2 * Math.PI * R;
    const el = screen(`
      <div class="hud">
        <span><b>${res.index}</b> / ${res.total}</span>
        <span class="grow"></span>
        ${res.streak >= 2 ? `<span class="streak" title="Streak"><span class="lt fire">${FX.ICONS.flame}</span>${res.streak}</span>` : ""}
        <span class="score" id="score">${score.toLocaleString("en-US")}</span>
        ${soundButton()}
      </div>
      <div class="timebar" id="bar"><i></i></div>
      <div class="q-enter">
        <div class="q-top">
          <div class="clock" id="clock"><svg viewBox="0 0 80 80"><circle class="track" cx="40" cy="40" r="${R}"/><circle class="fill" cx="40" cy="40" r="${R}" stroke-dasharray="${C}" stroke-dashoffset="0"/></svg><span id="sec"></span></div>
          <div class="meta">
            <span class="level"><span class="${res.difficulty}">${res.difficulty === "hard" ? "Hard" : "Medium"}</span>${res.hidden ? '<span class="final">Final 3</span>' : ""}</span>
            <span class="worth"><span id="worth">${res.points}</span><small>points</small></span>
          </div>
        </div>
        <h1 class="prompt">${esc(res.prompt)}</h1>
        <div id="widget"></div>
        <div class="actions sticky" id="actions"></div>
      </div>`);
    bindSound(el);
    FX.lottie(el.querySelector(".lt.fire"), "fire", { loop: true });

    const actions = el.querySelector("#actions");
    widget = Widgets.render(res, el.querySelector("#widget"), {
      submit: (v) => submit(v),
      change: () => { const b = actions.querySelector("button"); if (b) b.disabled = !widget.complete(); },
    });
    if (!widget.instant) {
      actions.innerHTML = '<button class="btn block" id="send" disabled>Submit answer</button>';
      const b = actions.querySelector("#send");
      b.disabled = !widget.complete();
      b.addEventListener("click", () => submit(widget.value()));
    }

    const bar = el.querySelector("#bar");
    const barFill = bar.querySelector("i");
    const clock = el.querySelector("#clock");
    const ring = clock.querySelector(".fill");
    const sec = el.querySelector("#sec");
    const worth = el.querySelector("#worth");
    const limit = res.time_limit * 1000;
    deadline = performance.now() + res.remaining_ms;

    (function frame() {
      const left = Math.max(0, deadline - performance.now());
      const frac = left / limit;
      barFill.style.transform = `scaleX(${frac})`;
      ring.setAttribute("stroke-dashoffset", String(C * (1 - frac)));
      const s = Math.ceil(left / 1000);
      sec.textContent = s;
      worth.textContent = Math.round(res.points * (1 - 0.5 * (1 - frac))).toLocaleString("en-US");
      const level = frac < 0.25 ? "low" : frac < 0.5 ? "mid" : "";
      bar.className = "timebar " + level;
      clock.className = "clock " + level;
      root.style.setProperty("--heat", Math.max(0, Math.min(1, (0.5 - frac) / 0.5)).toFixed(3));
      const urgent = left > 0 && left <= 5000;
      document.body.classList.toggle("urgent", urgent);
      if (s !== lastSec) {
        if (urgent && !answering) { FX.sound.tick(s <= 3); if (s <= 3) FX.buzz(15); }
        lastSec = s;
      }
      if (left <= 0) {
        if (!answering) submit(null);
        return;
      }
      raf = requestAnimationFrame(frame);
    })();
  }

  async function submit(value) {
    if (answering) return;
    answering = true;
    if (widget) widget.lock();
    const send = document.getElementById("send");
    if (send) { send.disabled = true; send.textContent = "Sending"; }
    cancelAnimationFrame(raf);
    let r;
    try {
      r = await call("quiz_answer", { p_player: me.player, p_token: me.token, p_question: q.id, p_response: value }, 4);
    } catch (e) {
      if (e.code === "not_current") return resume();
      if (e.code === "ended") return showFinal();
      return fatal(e);
    }
    showResult(r);
  }

  function showResult(r) {
    const kind = r.correct ? "ok" : r.timeout ? "late" : "bad";
    const status = { ok: "200 OK", bad: "422", late: "408" }[kind];
    const label = { ok: "Correct", bad: "Not quite", late: "Time's up" }[kind];
    const ov = document.createElement("div");
    ov.className = "result " + kind;
    ov.innerHTML = `
      <div class="lt ${kind}"></div>
      <div class="status">${status}</div>
      <div class="label">${label}</div>
      <div class="pts">+<span id="pts">0</span></div>
      ${r.bonus ? `<div class="bonus">Streak bonus +${r.bonus}</div>` : ""}
      <div class="rank">${r.rank ? `You're ${FX.ordinal(r.rank)} of ${r.players}` : "Rank hidden"}</div>`;
    document.body.appendChild(ov);
    FX.lottie(ov.querySelector(".lt"), { ok: "correct", bad: "wrong", late: "sand" }[kind]);
    document.body.classList.remove("urgent");
    root.style.setProperty("--heat", 0);
    FX.countUp(ov.querySelector("#pts"), 0, r.base + r.bonus, 700);
    if (r.correct) { FX.sound.correct(); FX.buzz(30); }
    else if (r.timeout) { FX.sound.late(); FX.buzz([60, 40, 60]); }
    else { FX.sound.wrong(); FX.buzz([90, 50, 90]); }
    const prev = score;
    score = r.score;
    const intoFinal = !r.finished && q && q.index === q.total - 3;
    setTimeout(async () => {
      if (intoFinal) { ov.remove(); await finalThree(); }
      let res;
      try { res = await call("quiz_next", { p_player: me.player, p_token: me.token }); } catch (e) { ov.remove(); return fatal(e); }
      ov.remove();
      handle(res, true);
      const s = document.getElementById("score");
      if (s) FX.countUp(s, prev, score, 600);
    }, RESULT_MS);
  }

  /* Shown once, before the next question is served, so it costs no answer time. */
  function finalThree() {
    const ov = document.createElement("div");
    ov.className = "overlay final3";
    ov.innerHTML = '<div><div class="big">Final 3</div><p>The leaderboard is hidden until the reveal</p></div>';
    document.body.appendChild(ov);
    FX.sound.drumroll(1.4);
    FX.buzz([40, 60, 40]);
    return new Promise((done) => setTimeout(() => { ov.remove(); done(); }, 2600));
  }

  /* ---------- after the last question ---------- */

  function boardHtml(rows, limit) {
    const mine = me && rows.find((x) => x.name === me.name);
    let list = rows.slice(0, limit);
    if (mine && mine.rank > limit) list = list.concat([mine]);
    return list.map((x) => `
      <li data-key="${esc(x.name)}" class="${me && x.name === me.name ? "me" : ""}">
        <span class="r">${x.rank}</span>
        <span class="nm">${esc(x.name)}</span>
        <span class="sc">${x.score.toLocaleString("en-US")}${x.hidden ? '<span class="more">+?</span>' : ""}</span>
      </li>`).join("");
  }

  function showFinish(res) {
    const el = screen(`
      <div class="hud"><span class="grow"></span>${soundButton()}</div>
      <div class="finish">
        <h1 class="display" style="margin-top:22px"><span id="final">0</span> points</h1>
        <div class="stats">
          <div class="stat"><b>${res.correct}/${res.total}</b><span>correct</span></div>
          <div class="stat"><b>${res.best_streak}</b><span>best streak</span></div>
          <div class="stat"><b>${res.rank ? FX.ordinal(res.rank) : "?"}</b><span>rank</span></div>
        </div>
        <h2 class="section-title">Leaderboard</h2>
        <p class="board-note">Final 3 hidden until the reveal</p>
        <ol class="board" id="board"></ol>
      </div>`);
    bindSound(el);
    FX.countUp(el.querySelector("#final"), 0, res.score, 1200);
    const board = el.querySelector("#board");

    async function poll() {
      try {
        const [s, rows] = await Promise.all([Quiz.rpc("quiz_state"), Quiz.rpc("quiz_leaderboard")]);
        if (s.status === "ended" || s.session !== me.session) return showFinal();
        FX.flip(board, () => { board.innerHTML = boardHtml(rows, 10); });
      } catch (e) { /* try again */ }
      timer = setTimeout(poll, 3000);
    }
    poll();
  }

  /* The host's Reveal winners button starts the podium on every phone at once. */
  const REVEAL_AT = { 3: 2500, 2: 3900, 1: 5300 };

  async function showFinal() {
    let s = null;
    try { s = await call("quiz_state"); sync(s.now); } catch (e) { /* show what we have */ }
    if (s && s.status === "ended" && !s.revealed_at) return showAwait();
    const since = s && s.revealed_at ? serverTime() - Date.parse(s.revealed_at) : Infinity;
    showPodium(since);
  }

  async function showAwait() {
    let mine = null;
    if (me) { try { mine = await call("quiz_next", { p_player: me.player, p_token: me.token }); } catch (e) { /* score stays hidden */ } }
    const el = screen(`
      <div class="hud"><span class="grow"></span>${soundButton()}</div>
      <div class="center lobby">
        <div class="lt sand"><div class="pulse-dot"><i></i></div></div>
        <h1 class="display you">Time's up</h1>
        <p class="muted">Eyes on the host screen</p>
        ${mine && mine.state === "done" ? `<div class="stats two"><div class="stat"><b>${mine.score.toLocaleString("en-US")}</b><span>points</span></div><div class="stat"><b>${mine.correct}/${mine.total}</b><span>correct</span></div></div>` : ""}
      </div>`, "center");
    bindSound(el);
    FX.lottie(el.querySelector(".lt.sand"), "sand", { loop: true });
    (async function poll() {
      try {
        const st = await Quiz.rpc("quiz_state");
        sync(st.now);
        if (me && st.session !== me.session) { Quiz.store("quiz-player", null); me = null; return boot(); }
        if (st.revealed_at) return showPodium(serverTime() - Date.parse(st.revealed_at));
      } catch (e) { /* try again */ }
      timer = setTimeout(poll, 1000);
    })();
  }

  async function showPodium(since) {
    let rows = [];
    try { rows = await call("quiz_leaderboard"); } catch (e) { /* show what we have */ }
    const top = [rows[1], rows[0], rows[2]];
    const mine = rows.find((x) => me && x.name === me.name);
    const live = since < REVEAL_AT[1];
    const headline = mine ? `You placed ${FX.ordinal(mine.rank)}` : "The winners";
    const el = screen(`
      <div class="hud"><span class="grow"></span>${soundButton()}</div>
      <div class="finish">
        <div class="lt trophy${live ? " hold" : ""}"></div>
        <h1 class="display" id="headline">${live ? "And the top 3 are" : headline}</h1>
        <div class="podium">
          ${top.map((x, i) => x ? `<div class="step p${[2, 1, 3][i]}${live ? "" : " show"}" data-p="${[2, 1, 3][i]}"><div class="who">${esc(x.name)}</div><div class="pts">${x.score.toLocaleString("en-US")}</div><div class="block">${[2, 1, 3][i]}</div></div>` : "<div></div>").join("")}
        </div>
        <div id="after" ${live ? 'style="opacity:0"' : ""}>
          ${mine ? `<div class="stats"><div class="stat"><b>${mine.score.toLocaleString("en-US")}</b><span>points</span></div><div class="stat"><b>${mine.correct}/${mine.total}</b><span>correct</span></div><div class="stat"><b>${FX.ordinal(mine.rank)}</b><span>of ${rows.length}</span></div></div>` : ""}
          ${me ? '<button class="btn block ghost" id="review">Review my answers</button>' : ""}
          <h2 class="section-title">Leaderboard</h2>
          <ol class="board">${boardHtml(rows, 100)}</ol>
        </div>
      </div>`);
    bindSound(el);
    const cup = el.querySelector(".lt.trophy");
    const trophy = FX.lottie(cup, "trophy", live ? { autoplay: false } : { end: true });
    const rv = el.querySelector("#review");
    if (rv) rv.addEventListener("click", showReview);
    if (!live) return;

    if (since < 2400) FX.sound.drumroll((2400 - Math.max(0, since)) / 1000);
    [3, 2, 1].forEach((p) => setTimeout(() => {
      const st = el.querySelector(`.step[data-p="${p}"]`);
      if (st) st.classList.add("show");
      if (p !== 1) return FX.sound.beep(false);
      cup.classList.remove("hold");
      trophy.then((a) => a && a.play());
      FX.sound.fanfare();
      FX.confetti(mine && mine.rank <= 3 ? 4200 : 2600);
      if (mine && mine.rank <= 3) FX.buzz([60, 40, 60, 40, 120]);
      const h = el.querySelector("#headline");
      h.textContent = headline;
      h.animate([{ transform: "scale(.9)", opacity: 0 }, { transform: "scale(1)", opacity: 1 }], { duration: 420, easing: "cubic-bezier(.34,1.56,.64,1)" });
      const after = el.querySelector("#after");
      after.animate([{ opacity: 0, transform: "translateY(16px)" }, { opacity: 1, transform: "none" }], { duration: 500, delay: 1200, easing: "ease-out", fill: "forwards" });
    }, Math.max(0, REVEAL_AT[p] - since)));
  }

  async function showReview() {
    let items;
    try { items = await call("quiz_review", { p_player: me.player, p_token: me.token }); } catch (e) { return FX.toast(Quiz.message(e.code)); }
    const show = (it, arr) => {
      if (!arr) return "no answer";
      if (it.kind === "mcq") { const o = it.payload.options.find((x) => x.key === arr[0]); return o ? o.text : "no answer"; }
      if (it.kind === "drag_order") return arr.map((k) => (it.payload.items.find((x) => x.key === k) || {}).text).join(", then ");
      return arr.map((v) => v || "blank").join(", ");
    };
    const el = screen(`
      <div class="hud"><button class="btn ghost" id="back" style="min-height:40px;padding:0 14px;font-size:15px">Back to results</button><span class="grow"></span></div>
      <h1 class="display" style="font-size:40px;margin:20px 0 18px">Your answers</h1>
      <ol class="review">${items.map((it, i) => `
        <li>
          <div class="head"><span class="mark ${it.correct ? "ok" : "bad"}">${it.correct ? FX.ICONS.check : FX.ICONS.cross}</span><span class="small">Question ${i + 1}, ${it.points} points</span></div>
          <div class="p">${esc(it.prompt)}</div>
          ${it.correct ? "" : `<div class="ans">You answered <b>${esc(show(it, it.response))}</b></div>`}
          <div class="ans">Correct answer <b>${esc(show(it, it.answer))}</b></div>
          <div class="why">${esc(it.explain)}</div>
        </li>`).join("")}</ol>`);
    el.querySelector("#back").addEventListener("click", showFinal);
  }

  boot();
})();
