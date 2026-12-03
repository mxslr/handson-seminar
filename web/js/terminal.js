/*
 * The terminal. Windows Terminal with PowerShell 5.1, or macOS Terminal with zsh.
 * Output is copied from real runs of this project.
 */
(function () {
  "use strict";

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const span = (cls, text) => `<span class="${cls}">${esc(text)}</span>`;
  const L = (text) => esc(text);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rand = (a, b) => a + Math.floor(Math.random() * (b - a + 1));

  const API = "http://127.0.0.1:8000";
  const PHRASE = { 200: "OK", 307: "Temporary Redirect", 404: "Not Found", 405: "Method Not Allowed", 422: "Unprocessable Content", 500: "Internal Server Error" };
  const CLONE = { objects: 125, compressed: 112, deltas: 43, size: "134.80 KiB", speed: "2.38 MiB/s" };

  const Term = (window.Term = {});
  let S = null;
  let hooks = {};
  let epoch = 0;
  let root, barEl, macTabsEl, bodyEl, inputRow, hidden;
  let tabs = [];
  let active = 0;

  const win = () => S.os === "win";
  const home = () => (win() ? "C:\\Users\\you" : "/Users/you");
  const project = () => home() + (win() ? "\\" : "/") + "handson-seminar";
  const cwdPath = (tab) => (tab.cwd === "project" ? project() : home());

  /* ---------- building blocks ---------- */

  function promptHtml(tab) {
    if (win()) return (tab.venv ? span("c-green", "(.venv) ") : "") + esc("PS " + cwdPath(tab) + "> ");
    return esc((tab.venv ? "(.venv) " : "") + "you@MacBook-Air " + (tab.cwd === "project" ? "handson-seminar" : "~") + " % ");
  }

  /* PSReadLine colors: command yellow, parameters gray, strings cyan, numbers white. */
  function hl(text) {
    if (!win()) return esc(text);
    let out = "";
    let first = true;
    text.replace(/(\s+)|('[^']*'?|"[^"]*"?)|([^\s'"]+)/g, (m, ws, str, word) => {
      if (ws) out += esc(ws);
      else if (str) { out += span("c-cyan", str); first = false; }
      else {
        if (first) out += span("c-yellow", word);
        else if (/^-[A-Za-z]/.test(word)) out += span("c-gray", word);
        else if (/^-?\d+(\.\d+)?$/.test(word)) out += span("c-white", word);
        else out += esc(word);
        first = false;
      }
      return m;
    });
    return out;
  }

  function out(tab, html) {
    const div = document.createElement("div");
    div.innerHTML = html || "";
    tab.el.appendChild(div);
    if (tab === tabs[active]) scroll();
    if (tab === S.apiTab && hooks.onLog) hooks.onLog();
    return div;
  }

  function scroll() {
    bodyEl.scrollTop = bodyEl.scrollHeight;
  }

  const red = (text) => span("c-red", text);
  const info = (html) => span("c-green", "INFO") + ":     " + html;
  const errorLabel = (html) => span("c-red", "ERROR") + ":    " + html;

  function psBlock(msg, line, at, len, category, fqid) {
    let shown = line;
    if (shown.length > 74) shown = shown.slice(0, 70) + " ...";
    const under = len === "all" ? shown.length : len;
    return [
      ...String(msg).split("\n").map(red),
      red(`At line:1 char:${at + 1}`),
      red("+ " + shown),
      red("+ " + " ".repeat(at) + "~".repeat(Math.max(1, Math.min(under, shown.length - at)))),
      red(`    + CategoryInfo          : ${category}`),
      red(`    + FullyQualifiedErrorId : ${fqid}`),
      "",
    ];
  }

  function notRecognized(line, token) {
    if (!win()) return [L(`zsh: command not found: ${token}`)];
    return psBlock(
      `${token} : The term '${token}' is not recognized as the name of a cmdlet, function, script file, or operable program. Check the spelling of the name, or if a path was included, verify that the path is correct and try again.`,
      line, 0, token.length,
      `ObjectNotFound: (${token}:String) [], CommandNotFoundException`,
      "CommandNotFoundException",
    );
  }

  function pct(f) {
    return String(Math.round(f * 100)).padStart(3) + "%";
  }

  /* ---------- the project on disk ---------- */

  function venvEntries(name) {
    if (win()) {
      if (name === ".venv") return [["Include", 1], ["Lib", 1], ["Scripts", 1], ["pyvenv.cfg", 0, 337]];
      if (name === ".venv/Scripts") {
        const base = [["activate", 0, 2193], ["activate.bat", 0, 1029], ["Activate.ps1", 0, 26199], ["deactivate.bat", 0, 393], ["pip.exe", 0, 108424], ["pip3.13.exe", 0, 108424], ["pip3.exe", 0, 108424], ["python.exe", 0, 270104], ["pythonw.exe", 0, 258840]];
        if (S.installed) base.push(["uvicorn.exe", 0, 108416], ["f2py.exe", 0, 108424], ["normalizer.exe", 0, 108437]);
        return base.sort((a, b) => a[0].toLowerCase().localeCompare(b[0].toLowerCase()));
      }
    } else {
      if (name === ".venv") return [["bin", 1], ["include", 1], ["lib", 1], ["pyvenv.cfg", 0, 318]];
      if (name === ".venv/bin") {
        const base = [["activate", 0, 2165], ["activate.csh", 0, 920], ["activate.fish", 0, 2188], ["Activate.ps1", 0, 9033], ["pip", 0, 263], ["pip3", 0, 263], ["pip3.13", 0, 263], ["python", 0, 0], ["python3", 0, 0], ["python3.13", 0, 0]];
        if (S.installed) base.push(["uvicorn", 0, 255], ["f2py", 0, 255], ["normalizer", 0, 279]);
        return base.sort((a, b) => a[0].localeCompare(b[0]));
      }
    }
    return null;
  }

  /* Returns [{name, dir, size}] for a folder relative to the project, or null. */
  function listDir(tab, rel) {
    if (tab.cwd === "home" && !rel) {
      const names = win()
        ? ["Contacts", "Desktop", "Documents", "Downloads", "Favorites", "Links", "Music", "OneDrive", "Pictures", "Saved Games", "Searches", "Videos"]
        : ["Applications", "Desktop", "Documents", "Downloads", "Library", "Movies", "Music", "Pictures", "Public"];
      const list = names.map((n) => ({ name: n, dir: true, special: true }));
      if (S.cloned) list.push({ name: "handson-seminar", dir: true });
      return list.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    }
    let path = rel || "";
    if (tab.cwd === "home") {
      if (!S.cloned) return null;
      const parts = path.split("/");
      if (parts[0].toLowerCase() !== "handson-seminar") return null;
      path = parts.slice(1).join("/");
    }
    if (path === ".venv" || path.startsWith(".venv/")) {
      if (!S.venvMade) return null;
      const v = venvEntries(path.replace(/\/$/, ""));
      return v ? v.map(([name, dir, size]) => ({ name, dir: !!dir, size })) : null;
    }
    let node = { children: window.TREE || [] };
    if (path) {
      for (const part of path.split("/")) {
        const next = (node.children || []).find((c) => (win() ? c.name.toLowerCase() === part.toLowerCase() : c.name === part));
        if (!next || !next.children) return null;
        node = next;
      }
    }
    return node.children
      .filter((c) => !(c.name === ".venv" && !S.venvMade))
      .map((c) => ({ name: c.name, dir: !!c.children, size: c.size || 0 }));
  }

  function stamp() {
    const d = new Date();
    const date = `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
    let h = d.getHours();
    const ap = h >= 12 ? "PM" : "AM";
    h = h % 12 || 12;
    return [date, `${h}:${String(d.getMinutes()).padStart(2, "0")} ${ap}`];
  }

  function lsOps(tab, arg) {
    const rel = (arg || "").replace(/^\.[\\/]/, "").replace(/\\/g, "/").replace(/\/$/, "");
    const items = listDir(tab, rel);
    if (!items) {
      if (!win()) return [L(`ls: ${arg}: No such file or directory`)];
      const p = cwdPath(tab) + "\\" + arg.replace(/^\.[\\/]/, "");
      return psBlock(`ls : Cannot find path '${p}' because it does not exist.`, `ls ${arg}`, 0, "all",
        `ObjectNotFound: (${p}:String) [Get-ChildItem], ItemNotFoundException`, "PathNotFound,Microsoft.PowerShell.Commands.GetChildItemCommand");
    }
    if (!win()) {
      const names = items.filter((i) => !i.name.startsWith(".")).map((i) => i.name);
      if (!names.length) return [];
      const w = Math.max(...names.map((n) => n.length)) + 2;
      const per = Math.max(1, Math.floor(78 / w));
      const rows = Math.ceil(names.length / per);
      const lines = [];
      for (let r = 0; r < rows; r++) {
        let line = "";
        for (let c = 0; c < per; c++) {
          const n = names[c * rows + r];
          if (n) line += n.padEnd(w);
        }
        lines.push(L(line.trimEnd()));
      }
      return lines;
    }
    const where = cwdPath(tab) + (rel ? "\\" + rel.replace(/\//g, "\\") : "");
    const [date, time] = stamp();
    const dirs = items.filter((i) => i.dir);
    const files = items.filter((i) => !i.dir);
    const row = (i) => {
      const mode = i.dir ? (i.special ? "d-r---" : "d-----") : "-a----";
      const len = i.dir ? "" : String(i.size || 0);
      const dt = i.special ? ["6/14/2026", "8:12 PM"] : [date, time];
      return L(mode + " ".repeat(9) + dt[0].padStart(10) + " " + dt[1].padStart(8) + len.padStart(15) + " " + i.name);
    };
    return ["", L(`    Directory: ${where}`), "", "",
      L("Mode                 LastWriteTime         Length Name"),
      L("----                 -------------         ------ ----"),
      ...dirs.map(row), ...files.map(row), "", ""];
  }

  /* ---------- real program output ---------- */

  function cloneOps() {
    const { objects: N, compressed: C, deltas: D } = CLONE;
    const kib = parseFloat(CLONE.size);
    return [
      L("Cloning into 'handson-seminar'..."),
      { wait: 900 },
      L(`remote: Enumerating objects: ${N}, done.`),
      { progress: { dur: 260, render: (f, d) => esc(`remote: Counting objects: ${pct(f)} (${Math.round(f * N)}/${N})${d ? ", done." : ""}`) } },
      { progress: { dur: 380, render: (f, d) => esc(`remote: Compressing objects: ${pct(f)} (${Math.round(f * C)}/${C})${d ? ", done." : ""}`) } },
      L(`remote: Total ${N} (delta ${D}), reused ${N} (delta ${D}), pack-reused 0 (from 0)`),
      { progress: { dur: 900, render: (f, d) => esc(`Receiving objects: ${pct(f)} (${Math.round(f * N)}/${N})` + (d ? `, ${CLONE.size} | ${CLONE.speed}, done.` : f > 0.1 ? `, ${(f * kib).toFixed(2)} KiB | ${(f * 2.1 + 0.2).toFixed(2)} MiB/s` : "")) } },
      { progress: { dur: 160, render: (f, d) => esc(`Resolving deltas: ${pct(f)} (${Math.round(f * D)}/${D})${d ? ", done." : ""}`) } },
      { fn: () => { S.cloned = true; } },
    ];
  }

  const MAC_WHEELS = {
    "scikit_learn-1.9.1-cp313-cp313-win_amd64.whl": ["scikit_learn-1.9.1-cp313-cp313-macosx_12_0_arm64.whl", "8.6 MB"],
    "pydantic_core-2.50.5-cp313-cp313-win_amd64.whl": ["pydantic_core-2.50.5-cp313-cp313-macosx_11_0_arm64.whl", "1.9 MB"],
    "numpy-2.5.5-cp313-cp313-win_amd64.whl": ["numpy-2.5.5-cp313-cp313-macosx_14_0_arm64.whl", "5.2 MB"],
    "pandas-3.1.2-cp313-cp313-win_amd64.whl": ["pandas-3.1.2-cp313-cp313-macosx_11_0_arm64.whl", "10.4 MB"],
    "scipy-1.18.1-cp313-cp313-win_amd64.whl": ["scipy-1.18.1-cp313-cp313-macosx_14_0_arm64.whl", "20.9 MB"],
    "charset_normalizer-3.5.3-cp313-cp313-win_amd64.whl": ["charset_normalizer-3.5.3-cp313-cp313-macosx_10_13_universal2.whl", "199 kB"],
  };
  function wheel(file, size) {
    if (win()) return [file, size];
    const meta = file.endsWith(".metadata");
    const base = meta ? file.slice(0, -9) : file;
    const m = MAC_WHEELS[base];
    if (!m) return [file, size];
    return [m[0] + (meta ? ".metadata" : ""), meta ? size : m[1]];
  }

  function pipBar(total, speed) {
    const tot = parseFloat(total);
    const unit = total.split(" ")[1];
    const sp = parseFloat(speed);
    return (f, done) => {
      const W = 40;
      let bar;
      if (done) bar = span("c-lime", "━".repeat(W));
      else {
        const n = f * W;
        const full = Math.floor(n);
        const half = n - full >= 0.5;
        const rest = W - full - (half ? 1 : 0);
        bar = span("c-pink", "━".repeat(full) + (half ? "╸" : "")) + span("c-back", (!half && full > 0 && rest > 0 ? "╺" + "━".repeat(rest - 1) : "━".repeat(rest)));
      }
      const cur = done ? tot : Math.min(tot, f * tot);
      const s = done ? sp : sp * (0.85 + Math.random() * 0.25);
      const eta = done ? 0 : Math.ceil((tot - cur) / s);
      return "   " + bar + " " + span("c-green", `${cur.toFixed(1)}/${tot.toFixed(1)} ${unit}`) + " " + span("c-dred", `${s.toFixed(1)} MB/s`) + " " + span("c-cyan", `eta 0:00:${String(eta).padStart(2, "0")}`);
    };
  }

  function notice() {
    const tag = span("b", "[") + span("c-blue", "notice") + span("b", "]");
    return [
      "",
      `${tag} A new release of pip is available: ${span("c-dred", "25.0.1")} -> ${span("c-green", "26.3")}`,
      `${tag} To update, run: ${span("c-green", win() ? "python.exe -m pip install --upgrade pip" : "pip install --upgrade pip")}`,
    ];
  }

  function pipOps() {
    const P = window.PIP;
    const ops = [];
    P.collect.forEach(([spec, from, file, size], i) => {
      const [f, s] = wheel(file, size);
      ops.push(L(`Collecting ${spec} (from ${from})`));
      ops.push({ wait: i < 8 ? rand(160, 320) : rand(50, 140) });
      ops.push(L(`  Downloading ${f} (${s})`));
    });
    P.download.forEach(([file, size, speed]) => {
      const [f, s] = wheel(file, size);
      ops.push(L(`Downloading ${f} (${s})`));
      const mb = s.endsWith("MB") ? parseFloat(s) : 0;
      if (mb > 0.5) ops.push({ progress: { dur: Math.min(2600, Math.max(500, mb * 90)), render: pipBar(s, speed || "6.5 MB/s") } });
      else ops.push({ wait: rand(30, 90) });
    });
    ops.push(L(`Installing collected packages: ${P.installing}`));
    ops.push({ wait: 3400 });
    ops.push(L(`Successfully installed ${P.installed}`));
    ops.push(...notice());
    ops.push({ fn: () => { S.installed = true; } });
    return ops;
  }

  function pipSatisfied() {
    const site = win() ? "c:\\users\\you\\handson-seminar\\.venv\\lib\\site-packages" : "./.venv/lib/python3.13/site-packages";
    const lines = window.PIP.collect.map(([spec, from, file]) => L(`Requirement already satisfied: ${spec} in ${site} (from ${from}) (${file.split("-")[1]})`));
    return [...lines, ...notice()];
  }

  function pipList(freeze) {
    const pkgs = window.PIP.installed.split(" ").map((p) => {
      const i = p.lastIndexOf("-");
      return [p.slice(0, i), p.slice(i + 1)];
    });
    pkgs.push(["pip", "25.0.1"]);
    pkgs.sort((a, b) => a[0].toLowerCase().localeCompare(b[0].toLowerCase()));
    if (freeze) return pkgs.filter((p) => p[0] !== "pip").map(([n, v]) => L(`${n}==${v}`));
    const w = Math.max(...pkgs.map((p) => p[0].length), 7);
    const vw = Math.max(...pkgs.map((p) => p[1].length), 7);
    return [L("Package".padEnd(w) + " " + "Version"), L("-".repeat(w) + " " + "-".repeat(vw)), ...pkgs.map(([n, v]) => L(n.padEnd(w) + " " + v)), ...notice()];
  }

  function pyExe(tab) {
    if (win()) return tab.venv ? project() + "\\.venv\\Scripts\\python.exe" : "C:\\Users\\you\\AppData\\Local\\Programs\\Python\\Python313\\python.exe";
    return tab.venv ? project() + "/.venv/bin/python" : "/Library/Frameworks/Python.framework/Versions/3.13/bin/python3";
  }

  function traceback(file, line, code, type, msg) {
    return [
      L("Traceback (most recent call last):"),
      `  File ${span("c-mag", `"${file}"`)}, line ${span("c-mag", line)}, in ${span("c-mag", "<module>")}`,
      L("    " + code),
      span("c-mag b", type) + ": " + span("c-mag", msg),
    ];
  }

  function trainOps() {
    return [
      { wait: 1500 },
      L("1. Preparing the dataset"),
      { wait: 260 },
      L("   4000 rows, 5 features -> data/exam_candidates.csv"),
      L("   pass rate 53%"),
      L("2. Training LogisticRegression"),
      { wait: 750 },
      L("3. Evaluating on the test set"),
      { wait: 220 },
      L("   accuracy 0.786"),
      L("   ROC AUC  0.883"),
      L("4. Saved"),
      { wait: 120 },
      L("   model/model.joblib"),
      L("   model/metadata.json"),
      { fn: () => { S.trained = true; } },
    ];
  }

  function bindError() {
    return errorLabel(win()
      ? "[Errno 10048] error while attempting to bind on address ('127.0.0.1', 8000): only one usage of each socket address (protocol/network address/port) is normally permitted"
      : "[Errno 48] error while attempting to bind on address ('127.0.0.1', 8000): address already in use");
  }

  function uvicornOps(tab, reload) {
    const rp = rand(9000, 30000);
    const sp = rp + rand(800, 9000);
    const watch = win() ? "C:\\\\Users\\\\you\\\\handson-seminar" : "/Users/you/handson-seminar";
    const cb = (t) => span("c-cyan b", t);
    if (S.api.running) {
      if (reload) return { ok: false, ops: [info(`Will watch for changes in these directories: ['${esc(watch)}']`), bindError()] };
      return { ok: false, ops: [
        info(`Started server process [${span("c-cyan", sp)}]`), info("Waiting for application startup."), { wait: 500 },
        L("Model ready. Version 1.0.0"), info("Application startup complete."), bindError(),
        info("Waiting for application shutdown."), L("Server stopped"), info("Application shutdown complete."),
      ] };
    }
    const ops = [{ wait: 450 }];
    if (reload) ops.push(info(`Will watch for changes in these directories: ['${esc(watch)}']`));
    ops.push(info(`Uvicorn running on ${span("b", "http://127.0.0.1:8000")} (Press CTRL+C to quit)`));
    if (reload) ops.push(info(`Started reloader process [${cb(rp)}] using ${cb("StatReload")}`));
    ops.push({ wait: 1100 });
    ops.push(info(`Started server process [${span("c-cyan", sp)}]`));
    ops.push(info("Waiting for application startup."));
    ops.push({ wait: 450 });
    ops.push(L("Model ready. Version 1.0.0"));
    ops.push(info("Application startup complete."));
    ops.push({ fn: () => {
      S.api = { running: true, tab, rp, sp, reload };
      S.apiTab = tab;
      S.apiStarted = true;
      tab.busy = "uvicorn";
      if (!win()) tab.title = "Python";
      renderTabs();
      if (hooks.onLog) hooks.onLog();
    } });
    return { ok: true, ops };
  }

  function stopOps(tab) {
    if (tab.busy === "uvicorn") {
      const a = S.api;
      return [
        info("Shutting down"),
        info("Waiting for application shutdown."),
        L("Server stopped"),
        info("Application shutdown complete."),
        info(`Finished server process [${span("c-cyan", a.sp)}]`),
        ...(a.reload ? [info(`Stopping reloader process [${span("c-cyan b", a.rp)}]`)] : []),
      ];
    }
    return win() ? [] : [L("^C")];
  }

  function serverOps() {
    return [
      { wait: 180 },
      L("Backend running on http://127.0.0.1:3000"),
      L("Forwarding predictions to http://127.0.0.1:8000/predict"),
    ];
  }

  /* ---------- HTTP from the terminal ---------- */

  function parseHttp(line) {
    const url = (/(https?:\/\/[^\s'"]+)/i.exec(line) || [])[1];
    let method = ((/-Method\s+(\w+)/i.exec(line) || /\s-X\s*(\w+)/.exec(line) || [])[1] || "");
    const body = (/(?:-Body|\s-d|--data(?:-raw)?)\s+'([^']*)'/i.exec(line) || [])[1];
    method = (method || (body !== undefined ? "POST" : "GET")).toUpperCase();
    return { url, method, body };
  }

  function addDays(days) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  }

  const ADVICE = {
    practice_exam_score: "Take two more full practice exams",
    labs_completed: "Finish five more hands-on labs",
    study_hours_per_week: "Add three study hours a week",
    experience_months: "Build one small project with this technology",
    exam_level: "Consider starting with a lower level exam",
  };

  /* What backend/server.js does with a request. */
  async function backend(method, path, body) {
    const send = (status, payload) => ({ status, text: JSON.stringify(payload, null, 2) });
    if (method === "GET" && path === "/api/history") return send(200, { total: S.history.length, latest: S.history.slice(-10) });
    if (method !== "POST" || path !== "/api/readiness") return send(404, { message: "Route not found" });
    let input;
    try { input = body ? JSON.parse(body) : {}; } catch (e) { return send(502, { message: "Could not get a prediction", detail: "Body is not valid JSON" }); }
    if (!S.api.running) return send(502, { message: "Could not get a prediction", detail: "fetch failed" });
    const res = await fetch(API + "/predict", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
    const text = await res.text();
    if (!res.ok) return send(502, { message: "Could not get a prediction", detail: `Model API rejected the request (${res.status}): ${text}` });
    const prediction = JSON.parse(text);
    const p = prediction.pass_probability;
    const weakest = [...prediction.factors].sort((a, b) => a.impact - b.impact)[0];
    const result = {
      readiness: p >= 0.75 ? "Ready to book" : p >= 0.5 ? "Almost there" : "Needs more prep",
      chance: `${Math.round(p * 100)}% chance of passing`,
      advice: weakest.impact < 0 ? ADVICE[weakest.feature] : "Keep your current routine",
      suggested_exam_date: addDays(p >= 0.75 ? 7 : p >= 0.5 ? 21 : 42),
      model_version: prediction.model_version,
    };
    S.history.push({ input, readiness: result.readiness });
    return send(200, result);
  }

  function psLeaf(v) {
    if (v === null || v === undefined) return "";
    if (typeof v === "boolean") return v ? "True" : "False";
    if (Array.isArray(v)) return "System.Object[]";
    if (typeof v === "object") return "";
    return String(v);
  }
  function psObj(o) {
    return "@{" + Object.entries(o).map(([k, v]) => `${k}=${psLeaf(v)}`).join("; ") + "}";
  }
  function psValue(v) {
    if (Array.isArray(v)) return "{" + v.slice(0, 4).map((x) => (x && typeof x === "object" && !Array.isArray(x) ? psObj(x) : psLeaf(x))).join(", ") + (v.length > 4 ? "..." : "") + "}";
    if (v && typeof v === "object") return psObj(v);
    return psLeaf(v);
  }
  function psFormat(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) return ["", L(psValue(data)), ""];
    const keys = Object.keys(data);
    if (keys.length > 4) {
      const w = Math.max(...keys.map((k) => k.length));
      return ["", ...keys.map((k) => L(`${k.padEnd(w)} : ${psValue(data[k])}`)), "", ""];
    }
    const cols = keys.map((k) => {
      const val = psValue(data[k]);
      const num = typeof data[k] === "number";
      const w = Math.max(k.length, val.length);
      return { k, val, num, w };
    });
    const pad = (c, t) => (c.num ? t.padStart(c.w) : t.padEnd(c.w));
    return ["", L(cols.map((c) => pad(c, c.k)).join(" ").trimEnd()), L(cols.map((c) => pad(c, "-".repeat(c.k.length))).join(" ").trimEnd()),
      L(cols.map((c) => pad(c, c.val)).join(" ").trimEnd()), "", ""];
  }

  function httpOps(r, line, kind) {
    const { url, method, body } = parseHttp(line);
    let u;
    try { u = new URL(url); } catch (e) { return null; }
    if (!/^(127\.0\.0\.1|localhost)$/.test(u.hostname) || !/^(3000|8000)$/.test(u.port)) return null;
    const path = u.pathname;
    const refused = () => {
      r.ok = false;
      if (kind === "curl") return [L(`curl: (7) Failed to connect to ${u.hostname} port ${u.port} after 0 ms: Couldn't connect to server`)];
      return [{ wait: 2100 }, ...psBlock("Invoke-RestMethod : Unable to connect to the remote server", line, 0, "all",
        "NotSpecified: (:) [Invoke-RestMethod], WebException", "System.Net.WebException,Microsoft.PowerShell.Commands.InvokeRestMethodCommand")];
    };
    if (u.port === "3000" && !S.backend.running) return refused();
    if (u.port === "8000" && !S.api.running) return refused();
    return [{ async: async () => {
      let res;
      if (u.port === "3000") res = await backend(method, path, body);
      else {
        const opts = { method };
        if (body !== undefined) { opts.body = body; opts.headers = { "Content-Type": "application/json" }; }
        const x = await fetch(API + path + u.search, opts);
        res = { status: x.status, text: await x.text() };
      }
      if (kind === "curl") {
        const lines = res.text.split("\n").map(L);
        lines[lines.length - 1] += span("c-inv", "%");
        return lines;
      }
      if (res.status >= 400) {
        r.ok = false;
        return psBlock(`Invoke-RestMethod : ${res.text}`, line, 0, "all",
          "InvalidOperation: (System.Net.HttpWebRequest:HttpWebRequest) [Invoke-RestMethod], WebException",
          "WebCmdletWebResponseException,Microsoft.PowerShell.Commands.InvokeRestMethodCommand");
      }
      if (!(u.port === "3000" && path === "/api/readiness" && method === "POST")) r.id = "http";
      return psFormat(JSON.parse(res.text));
    } }];
  }

  async function callApiPy() {
    const candidate = { study_hours_per_week: 12, practice_exam_score: 80, labs_completed: 18, experience_months: 6, exam_level: "associate" };
    const res = await fetch(API + "/predict", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(candidate) });
    const result = await res.json();
    const p = result.pass_probability;
    const [readiness, days] = p >= 0.75 ? ["Ready to book", 7] : p >= 0.5 ? ["Almost there", 21] : ["Needs more prep", 42];
    const d = new Date();
    d.setDate(d.getDate() + days);
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const bad = await fetch(API + "/predict", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...candidate, practice_exam_score: 150 }) });
    const badJson = await bad.json();
    return [
      L("Input    : {'study_hours_per_week': 12, 'practice_exam_score': 80, 'labs_completed': 18, 'experience_months': 6, 'exam_level': 'associate'}"),
      L(`Chance   : ${Math.round(p * 100)}% chance of passing`),
      L(`Readiness: ${readiness}`),
      L(`Exam date: ${date}`),
      L(`Time     : ${result.processing_ms} ms`),
      "",
      L("Sending an invalid request (practice_exam_score = 150)"),
      L(`Status   : ${bad.status}`),
      L(`Message  : ${badJson.detail[0].msg}`),
    ];
  }

  /* ---------- the command line ---------- */

  function parse(tab, raw) {
    const line = raw.trim();
    const r = { id: null, ok: true, ops: [] };
    if (!line) return r;
    const W = win();
    const first = line.split(/\s+/)[0];
    const f = W ? first.toLowerCase() : first;
    const rest = line.slice(first.length).trim();
    const flat = rest.replace(/\s+/g, " ");
    const inProject = tab.cwd === "project";
    const hint = (h) => ({ hint: h });
    const lines = (arr, ok = true) => { r.ops = arr; r.ok = ok; return r; };
    const later = (id) => hooks.isLater && hooks.isLater(id);
    const laterHint = hint("That comes later. Follow the step on this page first.");
    const needProject = hint("Go into the project folder first: cd handson-seminar");

    if (/^(cls|clear|clear-host)$/i.test(line)) { r.ops = [{ fn: () => clearTab(tab) }]; return r; }
    if (/^exit$/i.test(line)) return hint("Keep this tab open for the tutorial.");

    // git
    if (f === "git") {
      if (/^(--version|version)$/.test(flat)) return lines([L(W ? "git version 2.49.0.windows.1" : "git version 2.39.5 (Apple Git-154)")]);
      const m = /^clone (\S+)$/.exec(flat);
      if (m && /^https:\/\/github\.com\/mxslr\/handson-seminar(\.git)?\/?$/i.test(m[1])) {
        r.id = "clone";
        if (later("clone")) return laterHint;
        if (inProject) return hint("You are already inside the project. Run cd .. first.");
        if (S.cloned) return lines([L("fatal: destination path 'handson-seminar' already exists and is not an empty directory.")], false);
        r.ops = cloneOps();
        return r;
      }
      if (m) return hint("Use the repository link shown above.");
      return hint("Check the command shown above.");
    }

    // cd
    if (f === "cd" || (W && /^(set-location|sl|chdir)$/.test(f))) {
      const arg = rest.replace(/^["']|["']$/g, "");
      const t = arg.replace(/^\.[\\/]/, "").replace(/[\\/]+$/, "");
      const same = (a, b) => (W ? a.toLowerCase() === b.toLowerCase() : a === b);
      r.id = "cd";
      const go = (where) => { r.ops = [{ fn: () => { tab.cwd = where; } }]; return r; };
      if (!arg) return W ? r : go("home");
      if (t === "~" || same(t, home())) return go("home");
      if (t === ".." || t === "../") return inProject ? go("home") : hint("Stay in your home folder for this tutorial.");
      if (t === ".") return r;
      const target = same(t, project()) ? project() : (inProject ? project() : home()) + (W ? "\\" : "/") + t;
      if (same(target, project()) && S.cloned) return go("project");
      if (!inProject && listDir(tab, "")?.some((i) => i.dir && same(i.name, t))) return hint("Stay in the tutorial folders. Use cd handson-seminar.");
      if (inProject && listDir(tab, t.replace(/\\/g, "/"))) return hint("Stay in the project folder for this tutorial.");
      r.ok = false;
      if (!W) { r.ops = [L(`cd: no such file or directory: ${arg}`)]; return r; }
      r.ops = psBlock(`${first} : Cannot find path '${target}' because it does not exist.`, line, 0, "all",
        `ObjectNotFound: (${target}:String) [Set-Location], ItemNotFoundException`, "PathNotFound,Microsoft.PowerShell.Commands.SetLocationCommand");
      return r;
    }

    if (/^(ls|dir|gci|get-childitem)$/i.test(f) && (W || f === "ls")) return lines(lsOps(tab, rest.replace(/^-\S+\s*/, "")));
    if (/^(pwd|get-location|gl)$/i.test(f) && (W || f === "pwd")) {
      return lines(W ? ["", L("Path"), L("----"), L(cwdPath(tab)), "", ""] : [L(cwdPath(tab))]);
    }
    if (/^(echo|write-output|write-host)$/i.test(f) && (W || f === "echo")) return lines(rest ? [L(rest.replace(/^["']|["']$/g, ""))] : []);
    if (/^(whoami)$/i.test(f)) return lines([L(W ? "laptop\\you" : "you")]);
    if (f === "deactivate") {
      if (!tab.venv) return lines(notRecognized(line, first), false);
      r.ops = [{ fn: () => { tab.venv = false; } }];
      return r;
    }
    if (f === "code" || f === "code.exe") {
      if (flat !== ".") return hint("Use code . to open this folder.");
      if (!inProject) return needProject;
      r.id = "code";
      r.ops = [{ wait: 300 }, { fn: () => hooks.openCode && hooks.openCode() }];
      return r;
    }

    // activate
    const act = W ? /^(&\s*)?(\.[\\/])?\.venv[\\/]scripts[\\/]activate(\.ps1)?$/i : /^(source|\.) (\.\/)?\.venv\/bin\/activate$/;
    if (act.test(line.replace(/\s+/g, " "))) {
      if (later("activate")) return laterHint;
      if (!inProject || !S.venvMade) {
        if (W) return lines(notRecognized(line, line.replace(/^&\s*/, "")), false);
        return lines([L("source: no such file or directory: .venv/bin/activate")], false);
      }
      r.id = "activate";
      r.ops = [{ fn: () => { tab.venv = true; } }];
      return r;
    }
    if (W && /^(\.[\\/])?\.venv[\\/]scripts[\\/]activate\.bat$/i.test(line)) return hint("In PowerShell, use Activate.ps1.");
    if (W && /^(\.[\\/])?\.venv[\\/]bin[\\/]activate$/i.test(line)) return hint("That is the macOS path. On Windows use .\\.venv\\Scripts\\Activate.ps1");
    if (!W && /\.venv\\Scripts\\/i.test(line)) return hint("That is the Windows path. On macOS use source .venv/bin/activate");

    // python
    if (W && /^python3(\.exe)?$/i.test(first)) {
      return lines([L("Python was not found; run without arguments to install from the Microsoft Store, or disable this shortcut from Settings > Apps > Advanced app settings > App execution aliases.")], false);
    }
    if (!W && first === "python" && !tab.venv) return lines([L("zsh: command not found: python")], false);
    const isPy = W ? /^(python|py)(\.exe)?$/.test(f) : /^python3?$/.test(first);
    let pyRest = null;
    if (isPy) {
      if (/^(--version|-V)$/.test(flat)) return lines([L("Python 3.13.3")]);
      if (/^-m venv \.venv$/.test(flat)) {
        r.id = "venv";
        if (later("venv")) return laterHint;
        if (!inProject) return needProject;
        r.ops = [{ wait: 2800 }, { fn: () => { S.venvMade = true; } }];
        return r;
      }
      if (/^-m venv \S+$/.test(flat)) return hint("Name it .venv so the next steps match.");
      if (/^(\.[\\/])?train_model\.py$/.test(flat)) {
        r.id = "train";
        if (later("train")) return laterHint;
        if (!inProject) {
          const file = W ? "C:\\\\Users\\\\you\\\\train_model.py" : "/Users/you/train_model.py";
          return lines([L(`${pyExe(tab)}: can't open file '${file}': [Errno 2] No such file or directory`)], false);
        }
        if (!(tab.venv && S.installed)) {
          const file = project() + (W ? "\\" : "/") + "train_model.py";
          return lines(traceback(file, 21, "import joblib", "ModuleNotFoundError", "No module named 'joblib'"), false);
        }
        r.ops = trainOps();
        return r;
      }
      if (/^(\.[\\/])?backend[\\/]call_api\.py$/.test(flat)) {
        if (!inProject) return needProject;
        if (!(tab.venv && S.installed)) return lines(traceback(project() + (W ? "\\backend\\" : "/backend/") + "call_api.py", 12, "import requests", "ModuleNotFoundError", "No module named 'requests'"), false);
        if (!S.api.running) return hint("Start the API first. It runs with uvicorn in the first tab.");
        r.id = "callpy";
        r.ops = [{ wait: 400 }, { async: callApiPy }];
        return r;
      }
      const m = /^-m (pip|uvicorn)(?: (.*))?$/.exec(flat);
      if (m) {
        if (!tab.venv && m[1] === "uvicorn") return lines([L(`${pyExe(tab)}: No module named uvicorn`)], false);
        pyRest = m;
      } else if (!flat) return hint("Add the rest of the command.");
      else return hint("Check the command shown above.");
    }

    // pip
    const pipArgs = pyRest && pyRest[1] === "pip" ? (pyRest[2] || "") : /^pip3?(\.exe)?$/i.test(first) ? flat : null;
    if (pipArgs !== null) {
      if (/^install -r requirements\.txt$/.test(pipArgs)) {
        r.id = "pip";
        if (later("pip")) return laterHint;
        if (!tab.venv) return hint("Activate the environment first. The line should start with (.venv)");
        if (!inProject) return lines([red("ERROR: Could not open requirements file: [Errno 2] No such file or directory: 'requirements.txt'")], false);
        r.ops = S.installed ? pipSatisfied() : pipOps();
        return r;
      }
      if (!tab.venv) return hint("Activate the environment first. The line should start with (.venv)");
      if (/^(--version|-V)$/.test(pipArgs)) {
        const site = W ? project() + "\\.venv\\Lib\\site-packages\\pip" : project() + "/.venv/lib/python3.13/site-packages/pip";
        return lines([L(`pip 25.0.1 from ${site} (python 3.13)`)]);
      }
      if (/^(list|freeze)$/.test(pipArgs)) {
        if (!S.installed) return lines(pipArgs === "list" ? [L("Package Version"), L("------- -------"), L("pip     25.0.1"), ...notice()] : []);
        return lines(pipList(pipArgs === "freeze"));
      }
      return hint("Check the command shown above.");
    }

    // uvicorn
    const uvArgs = pyRest && pyRest[1] === "uvicorn" ? (pyRest[2] || "") : /^uvicorn(\.exe)?$/i.test(first) ? flat : null;
    if (uvArgs !== null) {
      if (!tab.venv) return lines(notRecognized(line, first), false);
      const m = /^(\S+)((?: --reload| --port \d+| --host \S+)*)$/.exec(uvArgs);
      if (!m || m[1] !== "app.main:app") return hint("Check the command shown above.");
      r.id = "uvicorn";
      if (later("uvicorn")) return laterHint;
      if (!inProject) return needProject;
      const port = (/--port (\d+)/.exec(m[2]) || [])[1];
      const host = (/--host (\S+)/.exec(m[2]) || [])[1];
      if (S.api.running && port && port !== "8000") return hint("The API is already running in another tab.");
      if ((port && port !== "8000") || (host && host !== "127.0.0.1")) return hint("Keep the default address, 127.0.0.1:8000, for this tutorial.");
      const u = uvicornOps(tab, / --reload/.test(m[2]));
      r.ok = u.ok;
      r.ops = u.ops;
      return r;
    }

    // node
    if (f === "node" || f === "node.exe") {
      if (/^(-v|--version)$/.test(flat)) return lines([L("v22.14.0")]);
      if (!/^(\.[\\/])?backend[\\/]server\.js$/.test(flat)) return hint("Check the command shown above.");
      r.id = "node";
      if (later("node")) return laterHint;
      if (!inProject) return needProject;
      if (S.backend.running) return hint("The backend is already running in another tab.");
      r.ops = [...serverOps(), { fn: () => { S.backend = { running: true, tab }; tab.busy = "node"; if (!win()) tab.title = "node"; renderTabs(); } }];
      return r;
    }

    // HTTP
    if (W && /^curl$/i.test(first) && /\s-X\b/.test(line)) {
      const at = line.indexOf(" -X") + 1;
      return lines(psBlock("Invoke-WebRequest : A parameter cannot be found that matches parameter name 'X'.", line, at, 2,
        "InvalidArgument: (:) [Invoke-WebRequest], ParameterBindingException", "NamedParameterNotFound,Microsoft.PowerShell.Commands.InvokeWebRequestCommand"), false);
    }
    const kind = W ? (/^(invoke-restmethod|irm)$/.test(f) ? "irm" : null) : first === "curl" ? "curl" : null;
    if (kind) {
      r.id = "call";
      if (later("call")) return laterHint;
      const ops = httpOps(r, line, kind);
      if (!ops) return hint("Call http://127.0.0.1:3000 or http://127.0.0.1:8000 in this tutorial.");
      r.ops = ops;
      return r;
    }
    if (W && /^(curl\.exe|invoke-webrequest|iwr|wget)$/.test(f)) return hint("Use Invoke-RestMethod in PowerShell.");

    return lines(notRecognized(line, first), false);
  }

  async function play(tab, ops, instant, r) {
    const ep = epoch;
    for (const op of ops) {
      if (ep !== epoch || tab.closed) return false;
      if (typeof op === "string") { out(tab, op); continue; }
      if (op.wait) { if (!instant) await sleep(op.wait); continue; }
      if (op.fn) { op.fn(); continue; }
      if (op.progress) {
        const p = op.progress;
        const el = out(tab, p.render(instant ? 1 : 0, instant));
        if (instant) continue;
        const frames = Math.max(3, Math.round(p.dur / 70));
        for (let k = 1; k <= frames; k++) {
          await sleep(p.dur / frames);
          if (ep !== epoch || tab.closed) return false;
          el.innerHTML = p.render(k / frames, k === frames);
          if (tab === tabs[active]) scroll();
        }
        continue;
      }
      if (op.async) {
        let more;
        try { more = await op.async(); } catch (e) { more = [red(String(e.message || e))]; if (r) r.ok = false; }
        if (ep !== epoch) return false;
        if (!(await play(tab, more || [], instant, r))) return false;
      }
    }
    return true;
  }

  async function exec(tab, raw, instant, parsed) {
    const r = parsed || parse(tab, raw);
    if (r.hint) {
      if (!instant && hooks.onHint) hooks.onHint(r.hint);
      return { blocked: true };
    }
    out(tab, promptHtml(tab) + hl(raw));
    if (raw.trim()) tab.history.push(raw);
    tab.hIndex = tab.history.length;
    tab.running = true;
    if (tab === tabs[active]) renderInput();
    const done = await play(tab, r.ops, instant, r);
    if (!done) return { cancelled: true };
    tab.running = false;
    if (tab === tabs[active]) renderInput();
    if (r.id && r.ok && hooks.onCommand) hooks.onCommand(r.id, tabs.indexOf(tab), { instant });
    return { ok: r.ok, id: r.id };
  }

  /* ---------- tabs and input ---------- */

  function banner(tab) {
    if (win()) {
      ["Windows PowerShell", "Copyright (C) Microsoft Corporation. All rights reserved.", "",
        "Install the latest PowerShell for new features and improvements! https://aka.ms/PSWindows", ""].forEach((t) => out(tab, L(t)));
    } else {
      const d = new Date();
      const day = d.toLocaleDateString("en-US", { weekday: "short" });
      const mon = d.toLocaleDateString("en-US", { month: "short" });
      const time = d.toTimeString().slice(0, 8);
      out(tab, L(`Last login: ${day} ${mon} ${String(d.getDate()).padStart(2)} ${time} on ttys00${tabs.length - 1}`));
    }
  }

  function addTab() {
    const el = document.createElement("div");
    el.className = "term-lines";
    const tab = { el, cwd: "home", venv: false, busy: null, running: false, history: [], hIndex: 0, title: win() ? "Windows PowerShell" : "zsh" };
    tabs.push(tab);
    bodyEl.insertBefore(el, inputRow);
    banner(tab);
    select(tabs.length - 1);
    return tab;
  }

  function select(i) {
    active = i;
    tabs.forEach((t, k) => { t.el.style.display = k === i ? "" : "none"; });
    renderTabs();
    renderInput();
    scroll();
  }

  function closeTab(i) {
    if (tabs.length < 2) return;
    const tab = tabs[i];
    tab.closed = true;
    if (tab.busy === "uvicorn") { S.api = { running: false }; S.apiTab = null; hooks.onLog && hooks.onLog(); }
    if (tab.busy === "node") S.backend = { running: false };
    tab.el.remove();
    tabs.splice(i, 1);
    select(Math.min(active >= i && active > 0 ? active - 1 : active, tabs.length - 1));
  }

  function clearTab(tab) {
    tab.el.innerHTML = "";
  }

  function renderTabs() {
    if (win()) {
      barEl.innerHTML =
        '<div class="term-tabs">' +
        tabs.map((t, i) => `<div class="term-tab${i === active ? " on" : ""}" data-i="${i}">${ICON.ps}<span>${esc(t.title)}</span><span class="x" data-x="${i}">✕</span></div>`).join("") +
        `</div><div class="term-add"><button class="add" aria-label="New tab">${ICON.plus}</button><button aria-label="More">${ICON.down}</button></div>` +
        `<div class="term-drag"></div><div class="wctl"><span>${ICON.winMin}</span><span>${ICON.winMax}</span><span>${ICON.winClose}</span></div>`;
    } else {
      const t = tabs[active];
      barEl.innerHTML = `<div class="lights"><i></i><i></i><i></i></div><div class="mac-title">${esc(t ? t.title : "zsh")}</div>`;
      macTabsEl.innerHTML = tabs.map((t, i) => `<div class="${i === active ? "on" : ""}" data-i="${i}">${esc(t.title)}</div>`).join("") +
        `<button class="add" aria-label="New tab">${ICON.plus}</button>`;
    }
    root.querySelectorAll(".add").forEach((b) => b.classList.toggle("pulse", !!Term.pulseAdd));
  }

  /* Phone keyboards turn -- into a dash and straight quotes into curly ones. Commands need the plain characters. */
  const plain = (s) => s.replace(/—/g, "--").replace(/–/g, "-").replace(/[“”„]/g, '"').replace(/[‘’]/g, "'");

  function onInput(e) {
    // Some phone keyboards send Enter as a new line instead of a key press.
    if (e && (e.inputType === "insertLineBreak" || e.inputType === "insertParagraph")) {
      hidden.value = hidden.value.replace(/\r?\n/g, "");
      onKey({ key: "Enter", ctrlKey: false, preventDefault() {} });
      return;
    }
    const v = hidden.value;
    const fixed = plain(v).replace(/\r?\n/g, " ");
    if (fixed !== v) {
      const pos = plain(v.slice(0, hidden.selectionStart == null ? v.length : hidden.selectionStart)).replace(/\r?\n/g, " ").length;
      hidden.value = fixed;
      hidden.setSelectionRange(pos, pos);
    }
    renderInput();
    keepVisible();
  }

  /* Keeps the prompt line above a phone keyboard. While the keyboard is open the page gets
     extra room at the bottom, so it can always scroll far enough. */
  function keepVisible() {
    const vv = window.visualViewport;
    if (!vv || document.activeElement !== hidden) return;
    const kb = Math.round(window.innerHeight - vv.height);
    document.body.style.paddingBottom = kb > 80 ? kb + "px" : "";
    const r = inputRow.getBoundingClientRect();
    const bottom = vv.offsetTop + vv.height - 12;
    if (r.bottom > bottom) window.scrollBy(0, r.bottom - bottom);
  }

  function renderInput() {
    const tab = tabs[active];
    if (!tab) return;
    const prompt = inputRow.querySelector(".p");
    const typed = inputRow.querySelector(".t");
    if (tab.busy || tab.running) {
      prompt.innerHTML = "";
      typed.innerHTML = '<span class="term-cursor"></span>';
      return;
    }
    prompt.innerHTML = promptHtml(tab);
    const v = hidden.value;
    const pos = hidden.selectionStart == null ? v.length : hidden.selectionStart;
    if (pos >= v.length) typed.innerHTML = hl(v) + '<span class="term-cursor"></span>';
    else typed.innerHTML = esc(v.slice(0, pos)) + '<span class="term-cursor"></span>' + esc(v.slice(pos));
  }

  function complete(tab, value) {
    const m = /(^|\s)(\S*)$/.exec(value);
    const partial = m[2];
    const clean = partial.replace(/^\.[\\/]/, "").replace(/\\/g, "/");
    const slash = clean.lastIndexOf("/");
    const dir = slash >= 0 ? clean.slice(0, slash) : "";
    const pre = clean.slice(slash + 1);
    const items = listDir(tab, dir);
    if (!items) return value;
    const same = (a, b) => (win() ? a.toLowerCase().startsWith(b.toLowerCase()) : a.startsWith(b));
    const hit = items.filter((i) => same(i.name, pre) && (pre.startsWith(".") || !i.name.startsWith(".") || pre))[0];
    if (!hit) return value;
    const sep = win() ? "\\" : "/";
    const full = (dir ? dir.replace(/\//g, sep) + sep : "") + hit.name;
    const done = win() ? ".\\" + full + (hit.dir ? "\\" : "") : full + (hit.dir ? "/" : "");
    return value.slice(0, value.length - partial.length) + done;
  }

  function onKey(e) {
    const tab = tabs[active];
    if (!tab) return;
    if (e.ctrlKey && (e.key === "c" || e.key === "C")) {
      if (String(window.getSelection())) return;
      e.preventDefault();
      interrupt(tab);
      return;
    }
    if (tab.busy || tab.running) {
      if (e.key.length === 1 || e.key === "Enter" || e.key === "Backspace") e.preventDefault();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const v = hidden.value;
      const r = parse(tab, v);
      if (r.hint) {
        if (hooks.onHint) hooks.onHint(r.hint);
        return;
      }
      hidden.value = "";
      exec(tab, v, false, r).then(() => { if (tabs[active] === tab) renderInput(); });
      return;
    }
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      if (!tab.history.length) return;
      tab.hIndex = Math.max(0, Math.min(tab.history.length, tab.hIndex + (e.key === "ArrowUp" ? -1 : 1)));
      hidden.value = tab.history[tab.hIndex] || "";
      hidden.setSelectionRange(hidden.value.length, hidden.value.length);
      renderInput();
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      hidden.value = complete(tab, hidden.value);
      renderInput();
      return;
    }
    if (e.key === "Escape" && win()) { hidden.value = ""; renderInput(); return; }
    if (e.ctrlKey && (e.key === "l" || e.key === "L")) { e.preventDefault(); clearTab(tab); renderInput(); }
  }

  function interrupt(tab) {
    if (tab.busy) {
      const kind = tab.busy;
      play(tab, stopOps(tab), false).then(() => {
        if (kind === "uvicorn") S.api = { running: false };
        if (kind === "node") S.backend = { running: false };
        tab.busy = null;
        tab.title = win() ? "Windows PowerShell" : "zsh";
        renderTabs();
        renderInput();
        if (hooks.onLog) hooks.onLog();
        if (hooks.onStop) hooks.onStop(kind);
      });
      return;
    }
    if (tab.running) return;
    out(tab, promptHtml(tab) + hl(hidden.value) + (win() ? "" : esc("^C")));
    hidden.value = "";
    renderInput();
  }

  /* ---------- server log ---------- */

  const conn = {};
  let nextPort = 0;
  function clientPort(client) {
    if (!nextPort) nextPort = rand(52000, 61000);
    const now = Date.now();
    const c = conn[client];
    if (client === "browser" && c && now - c.t < 5000) { c.t = now; return c.port; }
    nextPort += rand(1, 3);
    conn[client] = { port: nextPort, t: now };
    return nextPort;
  }

  Term.serverLog = function (method, path, status, client) {
    if (!S || !S.api.running) return;
    const phrase = PHRASE[status] || "";
    const cls = status >= 500 ? "c-red" : status >= 400 ? "c-dred" : status >= 300 ? "c-dyellow" : "c-green";
    const port = clientPort(client || "browser");
    out(S.api.tab, info(`127.0.0.1:${port} - ${span("b", `"${method} ${path} HTTP/1.1"`)} ${span(cls, `${status} ${phrase}`)}`));
  };

  Term.apiTail = function (n) {
    if (!S || !S.apiTab) return [];
    const kids = S.apiTab.el.children;
    const res = [];
    for (let i = Math.max(0, kids.length - n); i < kids.length; i++) res.push(kids[i].innerHTML);
    return res;
  };

  /* ---------- public ---------- */

  Term.init = function (el, h) {
    root = el;
    hooks = h || {};
    // The hidden field sits on the prompt line. Browsers scroll a focused field into view while
    // typing and above a phone keyboard, so the line being typed is what stays on screen.
    // A textarea also keeps the iPhone AutoFill bar away.
    root.innerHTML = `
      <div class="term-bar"></div>
      <div class="mac-tabs"></div>
      <div class="term-body"><div class="term-input"><span class="p"></span><span class="t"></span><textarea class="term-hidden" rows="1" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="enter" aria-label="Terminal input"></textarea></div></div>`;
    barEl = root.querySelector(".term-bar");
    macTabsEl = root.querySelector(".mac-tabs");
    bodyEl = root.querySelector(".term-body");
    inputRow = root.querySelector(".term-input");
    hidden = root.querySelector(".term-hidden");

    hidden.addEventListener("keydown", onKey);
    hidden.addEventListener("input", onInput);
    if (window.visualViewport) visualViewport.addEventListener("resize", keepVisible);
    hidden.addEventListener("focus", () => setTimeout(keepVisible, 350));
    hidden.addEventListener("select", renderInput);
    document.addEventListener("selectionchange", () => { if (document.activeElement === hidden) renderInput(); });
    hidden.addEventListener("focus", () => root.classList.add("focus"));
    hidden.addEventListener("blur", () => { root.classList.remove("focus"); document.body.style.paddingBottom = ""; });
    hidden.addEventListener("paste", () => setTimeout(() => {
      hidden.value = hidden.value.replace(/\r?\n/g, " ");
      renderInput();
    }));
    bodyEl.addEventListener("mouseup", () => { if (!String(window.getSelection())) Term.focus(); });
    root.addEventListener("click", (e) => {
      const x = e.target.closest("[data-x]");
      if (x) { e.stopPropagation(); closeTab(+x.dataset.x); return; }
      const t = e.target.closest("[data-i]");
      if (t) { select(+t.dataset.i); Term.focus(); return; }
      if (e.target.closest(".add")) {
        addTab();
        Term.focus();
        if (hooks.onCommand) hooks.onCommand("newtab", tabs.length - 1, { instant: false });
      }
    });
  };

  Term.reset = function (session) {
    S = session;
    epoch++;
    tabs.forEach((t) => { t.closed = true; t.el.remove(); });
    tabs = [];
    active = 0;
    hidden.value = "";
    Object.keys(conn).forEach((k) => delete conn[k]);
    nextPort = 0;
    root.classList.toggle("mac", !win());
    macTabsEl.style.display = win() ? "none" : "";
    addTab();
  };

  Term.newTab = function () {
    addTab();
  };

  Term.run = async function (tabIndex, cmd) {
    const tab = tabs[tabIndex];
    if (!tab) return;
    select(tabIndex);
    await exec(tab, cmd, true);
  };

  Term.paste = function (text) {
    const tab = tabs[active];
    if (!tab || tab.busy || tab.running) return false;
    hidden.value = text;
    Term.focus();
    hidden.setSelectionRange(text.length, text.length);
    renderInput();
    return true;
  };

  Term.focus = function () {
    hidden.focus({ preventScroll: true });
    renderInput();
  };

  Term.activeBusy = function () {
    const t = tabs[active];
    return !!(t && (t.busy || t.running));
  };

  Term.tabInfo = function (i) {
    const t = tabs[i == null ? active : i];
    return t ? { cwd: t.cwd, venv: t.venv, busy: t.busy } : null;
  };

  Term.tabCount = function () {
    return tabs.length;
  };

  Term.setPulse = function (on) {
    Term.pulseAdd = on;
    root.querySelectorAll(".add").forEach((b) => b.classList.toggle("pulse", !!on));
  };

  Term.backend = backend;
  Term.scrollEnd = scroll;
})();
