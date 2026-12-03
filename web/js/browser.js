/*
 * The browser. Pages on 127.0.0.1:8000 are the real FastAPI pages,
 * answered in this tab by sim/sim-api.js.
 */
(function () {
  "use strict";

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const Browser = (window.Browser = {});

  let S = null;
  let hooks = {};
  let root, tabEl, omni, view, loadBar, backBtn, fwdBtn;
  let history = [];
  let pos = -1;
  let current = null;
  let frames = {};
  let model = null;
  let spec = null;
  let favicon = false;

  const FAV_FASTAPI = "https://fastapi.tiangolo.com/img/favicon.png";

  function load(file) {
    return fetch("sim/" + file).then((r) => r.json());
  }

  function normalize(raw) {
    let t = String(raw || "").trim();
    if (!t) return null;
    if (!/^[a-z]+:\/\//i.test(t)) t = "http://" + t;
    try {
      const u = new URL(t);
      return u;
    } catch (e) {
      return null;
    }
  }

  function display(u) {
    return u.host + (u.pathname === "/" && !u.search ? "" : u.pathname) + u.search;
  }

  function setTab(title, icon) {
    tabEl.querySelector(".t").textContent = title;
    tabEl.querySelector(".ic").innerHTML = icon;
  }

  function show(node) {
    Array.from(view.children).forEach((c) => {
      if (c === loadBar) return;
      if (c.tagName === "IFRAME") c.style.visibility = c === node ? "visible" : "hidden";
      else if (c !== node) c.remove();
    });
    if (node && node.parentNode !== view) view.appendChild(node);
  }

  function loading() {
    loadBar.classList.remove("run");
    void loadBar.offsetWidth;
    loadBar.classList.add("run");
  }

  function jsonPage(text) {
    const box = document.createElement("div");
    box.className = "br-json";
    box.innerHTML = `<label><input type="checkbox"> Pretty-print</label><pre></pre>`;
    const pre = box.querySelector("pre");
    const cb = box.querySelector("input");
    const raw = text;
    pre.textContent = raw;
    cb.addEventListener("change", () => {
      try { pre.textContent = cb.checked ? JSON.stringify(JSON.parse(raw), null, 2) : raw; } catch (e) { pre.textContent = raw; }
    });
    return box;
  }

  function errorPage(host) {
    const box = document.createElement("div");
    box.className = "br-error";
    box.innerHTML = `
      <svg width="72" height="72" viewBox="0 0 72 72" aria-hidden="true"><rect x="16" y="10" width="40" height="52" rx="3" fill="none" stroke="#5F6368" stroke-width="3"/><circle cx="29" cy="32" r="2.5" fill="#5F6368"/><circle cx="43" cy="32" r="2.5" fill="#5F6368"/><path d="M27 47c5-5 13-5 18 0" fill="none" stroke="#5F6368" stroke-width="3" stroke-linecap="round"/></svg>
      <h2>This site can’t be reached</h2>
      <p><b>${esc(host)}</b> refused to connect.</p>
      <div class="code">ERR_CONNECTION_REFUSED</div>
      <button class="br-reload">Reload</button>`;
    box.querySelector(".br-reload").addEventListener("click", () => Browser.reload());
    return box;
  }

  function blank() {
    const box = document.createElement("div");
    box.className = "br-blank";
    return box;
  }

  function log(method, path, status) {
    if (hooks.log) hooks.log(method, path, status, "browser");
  }

  function iframe(name, file) {
    let f = frames[name];
    if (!f) {
      f = document.createElement("iframe");
      f.title = name;
      f.dataset.page = name;
      f.src = "sim/" + file;
      frames[name] = f;
      view.appendChild(f);
    }
    return f;
  }

  function updateNav() {
    backBtn.classList.toggle("off", pos <= 0);
    fwdBtn.classList.toggle("off", pos >= history.length - 1);
  }

  const JSON_ROUTES = ["/health", "/model-info", "/openapi.json"];

  /* Returns what the server sends for a GET, after redirects. */
  function route(path) {
    const hops = [];
    if (path === "/") { hops.push(["/", 307]); path = "/demo"; }
    if (path === "/demo") { hops.push(["/demo", 307]); path = "/demo/"; }
    if (path === "/demo/" || path === "/demo/index.html") return { hops, final: path, status: 200, page: "demo" };
    if (path === "/docs") return { hops, final: path, status: 200, page: "docs" };
    if (path === "/redoc") return { hops, final: path, status: 200, page: "redoc" };
    if (path === "/predict") return { hops, final: path, status: 405, json: '{"detail":"Method Not Allowed"}' };
    if (JSON_ROUTES.includes(path)) return { hops, final: path, status: 200, json: null };
    return { hops, final: path, status: 404, json: '{"detail":"Not Found"}' };
  }

  function jsonFor(path) {
    if (path === "/health") return JSON.stringify(model.health);
    if (path === "/model-info") return JSON.stringify(model.info);
    if (path === "/openapi.json") return JSON.stringify(spec);
    return "";
  }

  /*
   * opts.quiet: rebuild mode. Logs are written by the caller and
   * the page's own requests stay out of the server log.
   */
  async function visit(raw, opts) {
    opts = opts || {};
    const u = normalize(raw);
    if (!u) return;
    const local = /^(127\.0\.0\.1|localhost)$/.test(u.hostname);
    if (!local) {
      if (hooks.hint) hooks.hint("This browser only opens 127.0.0.1 in the tutorial.");
      omni.value = current ? display(current.url) : "";
      return;
    }
    if (!model) [model, spec] = await Promise.all([load("model.json"), load("openapi.json")]);

    if (opts.push !== false) {
      history = history.slice(0, pos + 1);
      history.push(u.href);
      pos = history.length - 1;
    }
    updateNav();
    omni.blur();
    if (!opts.quiet) loading();

    const port = u.port || "80";
    const up = port === "8000" ? S.api.running : port === "3000" ? S.backend.running : false;
    if (!up) {
      current = { url: u, status: 0 };
      omni.value = display(u);
      setTab(u.hostname, ICON.pageGlobe);
      show(errorPage(u.hostname));
      return report();
    }

    if (port === "3000") {
      const res = await hooks.backend("GET", u.pathname);
      current = { url: u, status: res.status };
      omni.value = display(u);
      setTab(display(u), ICON.pageGlobe);
      show(jsonPage(res.text));
      return report();
    }

    const r = route(u.pathname);
    if (!opts.quiet) {
      r.hops.forEach(([p, s]) => log("GET", p, s));
      log("GET", r.final, r.status);
      if (!favicon && !r.page) setTimeout(() => log("GET", "/favicon.ico", 404), 60);
    }
    if (!r.page) favicon = true;
    const final = new URL(r.final + u.search, u.origin);
    if (r.hops.length && opts.push !== false) history[pos] = final.href;
    current = { url: final, status: r.status, page: r.page };
    omni.value = display(final);

    if (r.page) {
      const file = r.page + ".html";
      const fresh = !frames[r.page];
      if (!fresh && !opts.keep) {
        frames[r.page].remove();
        delete frames[r.page];
      }
      if (opts.quiet) Browser.muteUntil = Date.now() + 2500;
      const f = iframe(r.page, file);
      show(f);
      const titles = { docs: "Certification Exam Predictor - Swagger UI", redoc: "Certification Exam Predictor - ReDoc", demo: "Exam Predictor" };
      setTab(titles[r.page], r.page === "demo" ? ICON.pageGlobe : `<img src="${FAV_FASTAPI}" alt="">`);
      if (r.page === "demo") Browser.demoLoadedAt = Date.now();
    } else {
      setTab(display(final), ICON.pageGlobe);
      show(jsonPage(r.json || jsonFor(r.final)));
    }
    return report();
  }

  function report() {
    if (hooks.visited && current) hooks.visited({ path: current.url.pathname, port: current.url.port, status: current.status, page: current.page });
  }

  Browser.init = function (el, h) {
    root = el;
    hooks = h || {};
    root.innerHTML = `
      <div class="br-tabs">
        <div class="lights"><i></i><i></i><i></i></div>
        <div class="br-tab"><span class="ic"></span><span class="t">New Tab</span><svg viewBox="0 0 10 10" width="9" height="9"><path d="m1 1 8 8M9 1 1 9" stroke="#444" stroke-width="1.3"/></svg></div>
        <div class="br-plus">${ICON.plus}</div>
        <div class="grow"></div>
        <div class="wctl"><span>${ICON.winMin}</span><span>${ICON.winMax}</span><span>${ICON.winClose}</span></div>
      </div>
      <div class="br-bar">
        <button class="ico b-back" aria-label="Back">${ICON.back}</button>
        <button class="ico b-fwd" aria-label="Forward">${ICON.fwd}</button>
        <button class="ico b-reload" aria-label="Reload">${ICON.reload}</button>
        <form class="omni"><span class="lock">${ICON.tune}</span><input spellcheck="false" autocomplete="off" placeholder="Search or type URL" aria-label="Address bar"></form>
        <span class="ico">${ICON.star}</span>
        <span class="ico">${ICON.dots}</span>
      </div>
      <div class="br-view"><div class="br-load"></div></div>`;
    tabEl = root.querySelector(".br-tab");
    omni = root.querySelector(".omni input");
    view = root.querySelector(".br-view");
    loadBar = root.querySelector(".br-load");
    backBtn = root.querySelector(".b-back");
    fwdBtn = root.querySelector(".b-fwd");

    root.querySelector(".omni").addEventListener("submit", (e) => {
      e.preventDefault();
      visit(omni.value);
    });
    omni.addEventListener("focus", () => setTimeout(() => omni.select(), 0));
    backBtn.addEventListener("click", () => {
      if (pos <= 0) return;
      pos--;
      visit(history[pos], { push: false });
    });
    fwdBtn.addEventListener("click", () => {
      if (pos >= history.length - 1) return;
      pos++;
      visit(history[pos], { push: false });
    });
    root.querySelector(".b-reload").addEventListener("click", () => Browser.reload());
  };

  Browser.reset = function (session) {
    S = session;
    history = [];
    pos = -1;
    current = null;
    favicon = false;
    Object.values(frames).forEach((f) => f.remove());
    frames = {};
    omni.value = "";
    root.classList.toggle("mac", S.os !== "win");
    setTab("New Tab", "");
    show(blank());
    updateNav();
  };

  Browser.visit = visit;

  Browser.reload = function () {
    if (!current) return;
    visit(current.url.href, { push: false });
  };

  Browser.paste = function (text) {
    omni.value = text;
    omni.focus();
  };

  Browser.current = function () {
    return current ? { path: current.url.pathname, port: current.url.port, status: current.status, page: current.page } : null;
  };

  Browser.muteUntil = 0;
  Browser.demoLoadedAt = 0;
})();
