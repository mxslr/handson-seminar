/* VS Code, Dark Modern theme, showing the real project files. */
(function () {
  "use strict";

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const Code = (window.Code = {});

  let S = null;
  let hooks = {};
  let root, sideEl, editorEl, statusEl;
  let expanded = new Set();
  let openTabs = [];
  let activePath = null;
  let pulse = new Set();
  let cache = {};
  let cursorLine = 1;

  /* ---------- highlighting ---------- */

  const PY_CONTROL = new Set("import from as if elif else for while return try except finally raise with pass break continue yield async await assert del global nonlocal".split(" "));
  const PY_STORAGE = new Set("def class lambda None True False and or not in is".split(" "));
  const PY_TYPES = new Set("int float str bool list dict tuple set bytes object".split(" "));

  function lines(tokens) {
    const out = [""];
    for (const [cls, text] of tokens) {
      const parts = text.split("\n");
      parts.forEach((p, i) => {
        if (i > 0) out.push("");
        if (p) out[out.length - 1] += cls ? `<span class="${cls}">${esc(p)}</span>` : esc(p);
      });
    }
    return out;
  }

  function hlPython(src) {
    const toks = [];
    const re = /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?''')|([rbfuRBFU]{0,2}"(?:\\.|[^"\\\n])*"|[rbfuRBFU]{0,2}'(?:\\.|[^'\\\n])*')|(@[A-Za-z_][\w.]*)|(\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|([A-Za-z_]\w*)|(\s+)|([^\s\w])/g;
    let m;
    let prev = "";
    let importLine = false;
    while ((m = re.exec(src))) {
      const [all, com, doc, str, dec, num, id, ws] = m;
      if (com) toks.push(["t-com", all]);
      else if (doc || str) toks.push(["t-str", all]);
      else if (dec) toks.push(["t-dec", all]);
      else if (num) toks.push(["t-num", all]);
      else if (id) {
        const lineStart = src.lastIndexOf("\n", m.index - 1) + 1;
        const head = src.slice(lineStart, m.index).trim();
        if (!head) importLine = id === "import" || id === "from";
        const next = src.slice(re.lastIndex).match(/^\s*(\S)/);
        let cls = "t-var";
        if (PY_CONTROL.has(id)) cls = "t-kw";
        else if (PY_STORAGE.has(id)) cls = "t-st";
        else if (importLine) cls = "t-cls";
        else if (prev === "def") cls = "t-fn";
        else if (prev === "class" || /^[A-Z]/.test(id)) cls = "t-cls";
        else if (next && next[1] === "(") cls = "t-fn";
        else if (PY_TYPES.has(id)) cls = "t-cls";
        toks.push([cls, all]);
        prev = id;
        continue;
      } else if (ws) {
        toks.push(["", all]);
        if (all.includes("\n")) importLine = false;
        continue;
      } else toks.push(["t-p", all]);
      prev = "";
    }
    return lines(toks);
  }

  const JS_CONTROL = new Set("if else return await import export from try catch finally throw for while do switch case break continue default of".split(" "));
  const JS_STORAGE = new Set("const let var function async class this true false null undefined new typeof instanceof in void".split(" "));

  function hlJs(src) {
    const toks = [];
    const re = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)|(\s+)|([^\s\w$])/g;
    let m;
    let prev = "";
    while ((m = re.exec(src))) {
      const [all, com, str, num, id, ws] = m;
      if (com) toks.push(["t-com", all]);
      else if (str) toks.push(["t-str", all]);
      else if (num) toks.push(["t-num", all]);
      else if (id) {
        const next = src.slice(re.lastIndex).match(/^\s*(\S)/);
        let cls = "t-var";
        if (JS_CONTROL.has(id)) cls = "t-kw";
        else if (JS_STORAGE.has(id)) cls = "t-st";
        else if (next && next[1] === "(") cls = "t-fn";
        else if (/^[A-Z]/.test(id) && prev !== ".") cls = "t-cls";
        toks.push([cls, all]);
        prev = id;
        continue;
      } else if (ws) { toks.push(["", all]); continue; }
      else toks.push(["t-p", all]);
      prev = all;
    }
    return lines(toks);
  }

  function hlJson(src) {
    const toks = [];
    const re = /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b|(\s+)|([^\s])/g;
    let m;
    while ((m = re.exec(src))) {
      const [all, str, colon, num, lit, ws] = m;
      if (str) { toks.push([colon ? "t-key" : "t-str", str]); if (colon) toks.push(["t-p", colon]); }
      else if (num) toks.push(["t-num", all]);
      else if (lit) toks.push(["t-st", all]);
      else if (ws) toks.push(["", all]);
      else toks.push(["t-p", all]);
    }
    return lines(toks);
  }

  function cssTokens(src) {
    const toks = [];
    const re = /(\/\*[\s\S]*?\*\/)|([^{}]+)(?=\{)|(\{|\})|([\w-]+)(\s*:)|(#[0-9a-fA-F]{3,8}\b)|(-?\d*\.?\d+(?:px|em|rem|%|s|ms|vh|vw|deg|fr)?)|("[^"]*"|'[^']*')|(\s+)|([^\s])/g;
    let m;
    let depth = 0;
    while ((m = re.exec(src))) {
      const [all, com, sel, brace, prop, colon, hex, num, str] = m;
      if (com) toks.push(["t-com", all]);
      else if (sel && depth === 0) toks.push(["t-sel", all]);
      else if (brace) { depth += brace === "{" ? 1 : -1; toks.push(["t-p", all]); }
      else if (prop && depth > 0) { toks.push(["t-key", prop]); toks.push(["t-p", colon]); }
      else if (hex || str) toks.push(["t-str", all]);
      else if (num) toks.push(["t-num", all]);
      else toks.push(["", all]);
    }
    return toks;
  }

  function hlHtml(src) {
    const toks = [];
    const re = /(<!--[\s\S]*?-->)|(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\3>)|(<\/?[A-Za-z][^>]*>)|([^<]+|<)/g;
    const tag = (t) => {
      const m = /^(<\/?)([\w-]+)([\s\S]*?)(\/?>)$/.exec(t);
      if (!m) return toks.push(["t-p", t]);
      toks.push(["t-pun", m[1]], ["t-tag", m[2]]);
      const ar = /([\w:@.-]+)(\s*=\s*)?("[^"]*"|'[^']*'|[^\s>]+)?|(\s+)|([^\s])/g;
      let a;
      while ((a = ar.exec(m[3]))) {
        if (a[1]) { toks.push(["t-attr", a[1]]); if (a[2]) toks.push(["t-p", a[2]]); if (a[3]) toks.push(["t-str", a[3]]); }
        else toks.push(["", a[0]]);
      }
      toks.push(["t-pun", m[4]]);
    };
    let m;
    while ((m = re.exec(src))) {
      if (m[1]) toks.push(["t-com", m[1]]);
      else if (m[2]) {
        tag(m[2]);
        if (m[3] === "script") {
          const sub = [];
          const re2 = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)|(\s+)|([^\s\w$])/g;
          let k;
          while ((k = re2.exec(m[4]))) {
            const [all, com, str, num, id] = k;
            if (com) sub.push(["t-com", all]);
            else if (str) sub.push(["t-str", all]);
            else if (num) sub.push(["t-num", all]);
            else if (id) {
              const next = m[4].slice(re2.lastIndex).match(/^\s*(\S)/);
              sub.push([JS_CONTROL.has(id) ? "t-kw" : JS_STORAGE.has(id) ? "t-st" : next && next[1] === "(" ? "t-fn" : /^[A-Z]/.test(id) ? "t-cls" : "t-var", all]);
            } else sub.push(["", all]);
          }
          toks.push(...sub);
        } else toks.push(...cssTokens(m[4]));
        tag(m[5]);
      } else if (m[6]) tag(m[6]);
      else toks.push(["", m[7]]);
    }
    return lines(toks);
  }

  function hlPlain(src, hashComments) {
    return src.split("\n").map((l) => (hashComments && /^\s*#/.test(l) ? `<span class="t-com">${esc(l)}</span>` : esc(l)));
  }

  function hlMd(src) {
    let fence = false;
    const inline = (s) =>
      esc(s)
        .replace(/`([^`]+)`/g, '<span class="t-str">`$1`</span>')
        .replace(/\*\*([^*]+)\*\*/g, '<span class="t-md-b">**$1**</span>');
    return src.split("\n").map((l) => {
      if (/^\s*```/.test(l)) { fence = !fence; return `<span class="t-str">${esc(l)}</span>`; }
      if (fence) return `<span class="t-str">${esc(l)}</span>`;
      if (/^#{1,6}\s/.test(l)) return `<span class="t-md-h">${esc(l)}</span>`;
      const li = l.match(/^(\s*)([-*]|\d+\.)(\s.*)$/);
      if (li) return `${li[1]}<span class="t-md-li">${esc(li[2])}</span>${inline(li[3])}`;
      return inline(l);
    });
  }

  function highlight(path, src) {
    src = src.replace(/\r\n/g, "\n");
    if (src.endsWith("\n")) src = src.slice(0, -1) + "\n";
    const ext = path.split(".").pop().toLowerCase();
    if (ext === "py") return hlPython(src);
    if (ext === "js" || ext === "mjs") return hlJs(src);
    if (ext === "json") return hlJson(src);
    if (ext === "html" || ext === "svg") return hlHtml(src);
    if (ext === "css") return lines(cssTokens(src));
    if (ext === "md") return hlMd(src);
    return hlPlain(src, ext === "gitignore" || path.endsWith(".gitignore") || ext === "txt");
  }

  /* ---------- explorer ---------- */

  const GLYPH = {
    js: ["JS", "#CBCB41"], mjs: ["JS", "#CBCB41"], json: ["{}", "#CBCB41"], html: ["<>", "#E37933"], css: ["#", "#519ABA"],
    md: ["M", "#519ABA"], csv: ["\u2261", "#8DC149"], txt: ["\u2261", "#8D8D8D"], svg: ["\u25C7", "#A074C4"], gitignore: ["\u25C6", "#E37933"],
  };

  function fileIcon(name) {
    const ext = name.startsWith(".") && !name.slice(1).includes(".") ? name.slice(1) : name.split(".").pop().toLowerCase();
    if (ext === "py") return `<span class="fi">${ICON.python}</span>`;
    const g = GLYPH[ext];
    if (g) return `<span class="fi" style="color:${g[1]}">${esc(g[0])}</span>`;
    return '<i class="codicon codicon-file" style="color:#8D8D8D"></i>';
  }

  function visibleTree() {
    const tree = JSON.parse(JSON.stringify(window.TREE || []));
    const outTree = tree.filter((n) => n.name !== ".venv" || S.venvMade);
    if (S.apiStarted) {
      const app = outTree.find((n) => n.name === "app");
      if (app && !app.children.some((c) => c.name === "__pycache__")) app.children.unshift({ name: "__pycache__", path: "app/__pycache__", children: [], ignored: true });
    }
    return outTree;
  }

  function rows(nodes, depth) {
    let html = "";
    for (const n of nodes) {
      const pad = 8 + depth * 8;
      const cls = ["vsc-item"];
      if (n.ignored) cls.push("ignored");
      if (pulse.has(n.path) && !(n.children ? expanded.has(n.path) : activePath === n.path)) cls.push("pulse");
      if (!n.children && n.path === activePath) cls.push("on");
      if (n.children) {
        const open = expanded.has(n.path);
        html += `<div class="${cls.join(" ")}" data-dir="${esc(n.path)}" style="padding-left:${pad}px"><i class="codicon codicon-chevron-${open ? "down" : "right"}"></i><span>${esc(n.name)}</span></div>`;
        if (open) html += rows(n.children, depth + 1);
      } else {
        html += `<div class="${cls.join(" ")}" data-file="${esc(n.path)}" style="padding-left:${pad + 16}px">${fileIcon(n.name)}<span>${esc(n.name)}</span></div>`;
      }
    }
    return html;
  }

  function renderSide() {
    if (!S.cloned) {
      sideEl.innerHTML = `<div class="vsc-side-head">EXPLORER</div><div class="vsc-empty">You have not yet opened a folder.</div>`;
      return;
    }
    sideEl.innerHTML = `<div class="vsc-side-head">EXPLORER</div>
      <div class="vsc-root"><i class="codicon codicon-chevron-down"></i>HANDSON-SEMINAR</div>
      ${rows(visibleTree(), 0)}`;
  }

  /* ---------- editor ---------- */

  function fileUrl(path) {
    if (path.startsWith("web/")) return path.slice(4);
    return "sim/files/" + path;
  }

  function find(path) {
    const walk = (nodes) => {
      for (const n of nodes) {
        if (n.path === path) return n;
        if (n.children) { const f = walk(n.children); if (f) return f; }
      }
      return null;
    };
    return walk(window.TREE || []);
  }

  async function content(path) {
    if (cache[path]) return cache[path];
    const node = find(path);
    if (node && node.binary) return (cache[path] = { binary: true });
    const res = await fetch(fileUrl(path));
    const text = await res.text();
    return (cache[path] = { lines: highlight(path, text) });
  }

  function renderStatus() {
    const venv = S.venvMade ? `3.13.3 ('.venv': venv)` : "3.13.3 64-bit";
    const file = activePath;
    const lang = file ? ({ py: "Python", js: "JavaScript", json: "JSON", html: "HTML", css: "CSS", md: "Markdown", csv: "CSV", txt: "Plain Text" }[file.split(".").pop()] || "Plain Text") : "";
    statusEl.innerHTML = `
      <div class="l"><span class="remote"><i class="codicon codicon-remote"></i></span>${S.cloned ? '<span><i class="codicon codicon-git-branch"></i>main</span>' : ""}<span><i class="codicon codicon-error"></i>0 <i class="codicon codicon-warning"></i>0</span></div>
      <div class="r">${file ? `<span>Ln ${cursorLine}, Col 1</span><span>Spaces: ${file.endsWith(".py") ? 4 : 2}</span><span>UTF-8</span><span>${S.os === "win" ? "CRLF" : "LF"}</span><span>{} ${lang}</span>` : ""}${file && file.endsWith(".py") ? `<span>${venv}</span>` : ""}<span><i class="codicon codicon-bell"></i></span></div>`;
  }

  async function renderEditor() {
    if (!activePath) {
      editorEl.className = "vsc-editor empty";
      editorEl.innerHTML = `<div class="vsc-welcome"><div><i class="codicon codicon-vscode"></i></div></div>`;
      renderStatus();
      return;
    }
    editorEl.className = "vsc-editor";
    const parts = activePath.split("/");
    const tabsHtml = openTabs.map((p) => {
      const name = p.split("/").pop();
      return `<div class="vsc-tab${p === activePath ? " on" : ""}" data-tab="${esc(p)}">${fileIcon(name)}<span>${esc(name)}</span><i class="codicon codicon-close" data-close="${esc(p)}"></i></div>`;
    }).join("");
    const crumbs = parts.map((p, i) => (i ? '<i class="codicon codicon-chevron-right"></i>' : "") + (i === parts.length - 1 ? fileIcon(p) : "") + `<span>${esc(p)}</span>`).join("");
    editorEl.innerHTML = `<div class="vsc-tabs">${tabsHtml}</div><div class="vsc-crumbs">${crumbs}</div><div class="vsc-code"></div>`;
    renderStatus();
    const codeEl = editorEl.querySelector(".vsc-code");
    const path = activePath;
    const c = await content(path);
    if (path !== activePath) return;
    if (c.binary) {
      codeEl.innerHTML = `<div class="vsc-binary">The file is not displayed in the text editor because it is either binary or uses an unsupported text encoding.<br><a>Open Anyway</a></div>`;
      return;
    }
    codeEl.innerHTML = c.lines.map((l, i) => `<div class="vsc-line" data-n="${i + 1}"><span class="n">${i + 1}</span><span>${l || " "}</span></div>`).join("");
    if (Code.onRendered) Code.onRendered(path);
  }

  function openFile(path, silent) {
    if (!openTabs.includes(path)) openTabs.push(path);
    activePath = path;
    cursorLine = 1;
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) expanded.add(parts.slice(0, i).join("/"));
    renderSide();
    const done = renderEditor();
    if (!silent && hooks.onOpen) hooks.onOpen(path);
    return done;
  }

  function closeFile(path) {
    const i = openTabs.indexOf(path);
    if (i < 0) return;
    openTabs.splice(i, 1);
    if (activePath === path) activePath = openTabs[Math.max(0, i - 1)] || null;
    renderSide();
    renderEditor();
  }

  /* ---------- public ---------- */

  Code.init = function (el, h) {
    root = el;
    hooks = h || {};
    root.innerHTML = `
      <div class="vsc-title">
        <div class="vsc-menu"><div class="lights"><i></i><i></i><i></i></div><i class="codicon codicon-vscode logo" style="color:#0078D4"></i><span>File</span><span>Edit</span><span>Selection</span><span>View</span><span>Go</span><span>Run</span><span>Terminal</span><span>Help</span></div>
        <div class="vsc-search"><i class="codicon codicon-search"></i><span class="q">handson-seminar</span></div>
        <div class="wctl"><span>${ICON.winMin}</span><span>${ICON.winMax}</span><span>${ICON.winClose}</span></div>
      </div>
      <div class="vsc-main">
        <div class="vsc-act">
          <i class="codicon codicon-files on"></i><i class="codicon codicon-search"></i><i class="codicon codicon-source-control"></i><i class="codicon codicon-debug-alt"></i><i class="codicon codicon-extensions"></i>
        </div>
        <div class="vsc-side"></div>
        <div class="vsc-editor"></div>
      </div>
      <div class="vsc-status"></div>`;
    sideEl = root.querySelector(".vsc-side");
    editorEl = root.querySelector(".vsc-editor");
    statusEl = root.querySelector(".vsc-status");

    sideEl.addEventListener("click", (e) => {
      const d = e.target.closest("[data-dir]");
      if (d) {
        const p = d.dataset.dir;
        if (expanded.has(p)) expanded.delete(p);
        else expanded.add(p);
        renderSide();
        return;
      }
      const f = e.target.closest("[data-file]");
      if (f) openFile(f.dataset.file);
    });
    editorEl.addEventListener("click", (e) => {
      const c = e.target.closest("[data-close]");
      if (c) { e.stopPropagation(); closeFile(c.dataset.close); return; }
      const t = e.target.closest("[data-tab]");
      if (t) { activePath = t.dataset.tab; renderSide(); renderEditor(); return; }
      const line = e.target.closest(".vsc-line");
      if (line) { cursorLine = +line.dataset.n; renderStatus(); }
    });
  };

  Code.reset = function (session) {
    S = session;
    expanded = new Set();
    openTabs = [];
    activePath = null;
    pulse = new Set();
    root.classList.toggle("mac", S.os !== "win");
    renderSide();
    renderEditor();
  };

  Code.refresh = function () {
    if (!S) return;
    renderSide();
    renderStatus();
  };

  Code.open = openFile;

  Code.setPulse = function (paths) {
    pulse = new Set(paths || []);
    if (S) renderSide();
  };

  Code.lineTexts = function () {
    return Array.from(editorEl.querySelectorAll(".vsc-line")).map((el) => el.lastElementChild.textContent);
  };

  Code.activePath = function () {
    return activePath;
  };

  /* Highlight the lines that match and scroll to the first one. */
  Code.mark = function (test) {
    const codeEl = editorEl.querySelector(".vsc-code");
    if (!codeEl) return;
    let first = null;
    codeEl.querySelectorAll(".vsc-line").forEach((el) => {
      const on = !!test && test(el.textContent.replace(/^\d+/, ""), +el.dataset.n);
      el.classList.toggle("hl", on);
      if (on && !first) first = el;
    });
    if (first) codeEl.scrollTop = Math.max(0, first.offsetTop - 60);
  };
})();
