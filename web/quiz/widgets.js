/* The four question types: multiple choice, dropdown, drag into code, drag to order. */
(function () {
  "use strict";

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const SLOT = 0xE000;

  /* ---------- code highlighting ---------- */

  const CONTROL = new Set("if elif else for while return import from as with yield await async try except finally raise pass break continue in of new typeof".split(" "));
  const STORAGE = new Set("def class lambda None True False and or not is const let var function null true false undefined".split(" "));

  function highlight(code, lang, slotHtml) {
    const comment = lang === "javascript" ? "\\/\\/[^\\n]*" : lang === "python" ? "#[^\\n]*" : "(?!)";
    const re = new RegExp(`(${comment})|("(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*'|\`(?:\\\\.|[^\`\\\\])*\`)|(@[A-Za-z_][\\w.]*)|(\\b\\d+(?:\\.\\d+)?\\b)|([A-Za-z_$][\\w$]*)|([\\s\\S])`, "g");
    const src = code.replace(/\{\{(\d+)\}\}/g, (_, n) => String.fromCharCode(SLOT + +n));
    let out = "";
    let m;
    let first = true;
    const wrap = (cls, text) => {
      let html = esc(text).replace(/[-]/g, (ch) => slotHtml(ch.charCodeAt(0) - SLOT));
      return cls ? `<span class="${cls}">${html}</span>` : html;
    };
    while ((m = re.exec(src))) {
      const [all, com, str, dec, num, id] = m;
      if (com) out += wrap("t-com", all);
      else if (str) out += wrap("t-str", all);
      else if (dec) out += wrap("t-dec", all);
      else if (num) out += wrap("t-num", all);
      else if (id) {
        const next = src.slice(re.lastIndex).match(/^\s*(\S)/);
        let cls = "";
        if (lang === "bash") cls = first ? "t-fn" : "";
        else if (CONTROL.has(id)) cls = "t-kw";
        else if (STORAGE.has(id)) cls = "t-st";
        else if (next && next[1] === "(") cls = "t-fn";
        else if (/^[A-Z]/.test(id)) cls = "t-cls";
        out += wrap(cls, all);
        first = false;
      } else out += wrap("", all);
    }
    return out;
  }

  /* ---------- multiple choice ---------- */

  function mcq(q, host, api) {
    const opts = shuffle(q.payload.options);
    host.innerHTML = `<div class="tiles">${opts.map((o, i) => `<button class="tile" data-k="${esc(o.key)}"><span class="key">${"ABCD"[i]}</span>${esc(o.text)}</button>`).join("")}</div>`;
    const tiles = host.querySelector(".tiles");
    let locked = false;
    function choose(btn) {
      if (locked) return;
      locked = true;
      btn.classList.add("picked");
      tiles.classList.add("locked");
      FX.sound.pick();
      api.submit([btn.dataset.k]);
    }
    tiles.addEventListener("click", (e) => { const b = e.target.closest(".tile"); if (b) choose(b); });
    function onKey(e) {
      const i = "1234".indexOf(e.key) >= 0 ? "1234".indexOf(e.key) : "abcd".indexOf(e.key.toLowerCase());
      if (i >= 0 && tiles.children[i]) choose(tiles.children[i]);
    }
    document.addEventListener("keydown", onKey);
    return { instant: true, lock() { locked = true; tiles.classList.add("locked"); }, destroy() { document.removeEventListener("keydown", onKey); } };
  }

  /* ---------- dropdown inside code ---------- */

  function dropdown(q, host, api) {
    const p = q.payload;
    const html = highlight(p.code, p.lang, (i) =>
      `<select class="pick" data-i="${i}" aria-label="Blank ${i + 1}"><option value="" selected disabled>choose</option>${p.choices[i].map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("")}</select>`);
    host.innerHTML = `<div class="codeblock">${html}</div>`;
    const picks = Array.from(host.querySelectorAll(".pick"));
    // Each blank is as wide as what it shows, not as wide as its longest option.
    const fit = (s) => { s.style.width = `calc(${s.options[s.selectedIndex].text.length}ch + 42px)`; };
    picks.forEach((s) => {
      fit(s);
      s.addEventListener("change", () => { fit(s); s.classList.add("set"); FX.sound.place(); api.change(); });
    });
    return {
      value: () => picks.map((s) => s.value || ""),
      complete: () => picks.every((s) => s.value),
      lock() { picks.forEach((s) => (s.disabled = true)); },
    };
  }

  /* ---------- drag tokens into code ---------- */

  function dragFill(q, host, api) {
    const p = q.payload;
    const blanks = (p.code.match(/\{\{\d+\}\}/g) || []).length;
    const tokens = shuffle(p.tokens.map((t, i) => ({ t, i })));
    const filled = Array(blanks).fill(null);
    let selected = null;
    let locked = false;

    host.innerHTML = `<div class="codeblock">${highlight(p.code, p.lang, (i) => `<button class="slot" data-s="${i}" aria-label="Blank ${i + 1}">&nbsp;</button>`)}</div>
      <div class="bank">${tokens.map((x) => `<button class="token" data-t="${x.i}">${esc(x.t)}</button>`).join("")}</div>`;
    const slots = Array.from(host.querySelectorAll(".slot"));
    const bank = host.querySelector(".bank");
    const tokenEl = (i) => bank.querySelector(`[data-t="${i}"]`);

    function paint() {
      slots.forEach((s, i) => {
        const t = filled[i];
        s.classList.toggle("filled", t !== null);
        s.innerHTML = t === null ? "&nbsp;" : esc(p.tokens[t]);
        s.classList.toggle("ready", selected !== null && t === null);
      });
      bank.querySelectorAll(".token").forEach((el) => {
        const i = +el.dataset.t;
        el.classList.toggle("used", filled.includes(i));
        el.classList.toggle("sel", selected === i);
      });
      api.change();
    }

    function place(t, s) {
      const from = filled.indexOf(t);
      if (from >= 0) filled[from] = null;
      filled[s] = t;
      selected = null;
      FX.sound.place();
      paint();
      slots[s].animate([{ transform: "scale(1.25)" }, { transform: "scale(1)" }], { duration: 260, easing: "cubic-bezier(.34,1.56,.64,1)" });
    }

    let drag = null;
    function down(e) {
      if (locked) return;
      const tok = e.target.closest(".token");
      const slot = e.target.closest(".slot");
      if (!tok && !slot) return;
      const t = tok ? +tok.dataset.t : filled[+slot.dataset.s];
      drag = { t, from: slot ? +slot.dataset.s : null, x: e.clientX, y: e.clientY, moved: false, ghost: null, over: null, el: tok || slot };
      if (t !== null && t !== undefined) e.preventDefault();
    }
    function move(e) {
      if (!drag || drag.t === null || drag.t === undefined) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      if (!drag.moved) {
        drag.moved = true;
        drag.ghost = document.createElement("div");
        drag.ghost.className = "drag-ghost";
        drag.ghost.textContent = p.tokens[drag.t];
        document.body.appendChild(drag.ghost);
        FX.sound.pick();
      }
      const g = drag.ghost;
      g.style.transform = `translate(${e.clientX - g.offsetWidth / 2}px, ${e.clientY - g.offsetHeight - 14}px) rotate(-3deg)`;
      const lift = e.pointerType === "touch" ? [24, 0] : [0, 24];
      let s = null;
      for (const dy of lift) {
        const under = document.elementFromPoint(e.clientX, e.clientY - dy);
        s = under && under.closest(".slot");
        if (s) break;
      }
      if (drag.over && drag.over !== s) drag.over.classList.remove("hover");
      if (s && host.contains(s)) { s.classList.add("hover"); drag.over = s; } else drag.over = null;
    }
    function up(e) {
      if (!drag) return;
      const d = drag;
      drag = null;
      if (d.ghost) d.ghost.remove();
      if (d.over) d.over.classList.remove("hover");
      if (d.moved) {
        if (d.over) place(d.t, +d.over.dataset.s);
        else if (d.from !== null) { filled[d.from] = null; paint(); }
        return;
      }
      // A tap.
      const slot = d.el.classList.contains("slot") ? d.el : null;
      if (d.el.classList.contains("token")) {
        selected = selected === d.t ? null : d.t;
        FX.sound.pick();
        paint();
      } else if (slot) {
        const s = +slot.dataset.s;
        if (selected !== null) place(selected, s);
        else if (filled[s] !== null) { filled[s] = null; paint(); }
      }
    }
    host.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    paint();

    return {
      value: () => filled.map((t) => (t === null ? "" : p.tokens[t])),
      complete: () => filled.every((t) => t !== null),
      lock() { locked = true; host.querySelectorAll("button").forEach((b) => (b.disabled = true)); },
      destroy() { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); if (drag && drag.ghost) drag.ghost.remove(); },
    };
  }

  /* ---------- drag to order ---------- */

  function dragOrder(q, host, api) {
    const p = q.payload;
    const items = shuffle(p.items);
    host.innerHTML = `<ol class="order">${items.map((it) => `
      <li class="row" data-key="${esc(it.key)}">
        <span class="grip">${FX.ICONS.grip}</span>
        <span class="t${p.mono ? " mono" : ""}">${esc(it.text)}</span>
        <span class="mv"><button data-mv="-1" aria-label="Move up">${FX.ICONS.up}</button><button data-mv="1" aria-label="Move down">${FX.ICONS.down}</button></span>
      </li>`).join("")}</ol>`;
    const list = host.querySelector(".order");
    let locked = false;
    let drag = null;

    function rows() { return Array.from(list.children); }

    list.addEventListener("click", (e) => {
      const b = e.target.closest("[data-mv]");
      if (!b || locked) return;
      const row = b.closest(".row");
      const all = rows();
      const i = all.indexOf(row);
      const j = i + +b.dataset.mv;
      if (j < 0 || j >= all.length) return;
      FX.flip(list, () => { if (j < i) list.insertBefore(row, all[j]); else list.insertBefore(row, all[j].nextSibling); });
      FX.sound.place();
    });

    list.addEventListener("pointerdown", (e) => {
      if (locked || e.target.closest("[data-mv]")) return;
      const row = e.target.closest(".row");
      if (!row) return;
      // On touch, only the grip starts a drag so the rest of the row still scrolls the page.
      if (e.pointerType === "touch" && !e.target.closest(".grip")) return;
      e.preventDefault();
      drag = { row, y0: e.clientY, top0: row.getBoundingClientRect().top, lifted: false };
      row.setPointerCapture(e.pointerId);
    });
    list.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const { row } = drag;
      if (!drag.lifted) {
        if (Math.abs(e.clientY - drag.y0) < 5) return;
        drag.lifted = true;
        drag.shift = 0;
        row.classList.add("lift");
        FX.sound.pick();
      }
      const want = drag.top0 + (e.clientY - drag.y0);
      const center = want + row.offsetHeight / 2;
      const others = rows().filter((r) => r !== row);
      let index = others.findIndex((r) => { const b = r.getBoundingClientRect(); return center < b.top + b.height / 2; });
      if (index < 0) index = others.length;
      if (index !== rows().indexOf(row)) {
        const before = new Map(others.map((r) => [r, r.getBoundingClientRect().top]));
        list.insertBefore(row, others[index] || null);
        others.forEach((r) => {
          const dy = before.get(r) - r.getBoundingClientRect().top;
          if (dy) r.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 220, easing: "ease-out" });
        });
      }
      const layoutTop = row.getBoundingClientRect().top - drag.shift;
      drag.shift = want - layoutTop;
      row.style.transform = `translateY(${drag.shift}px)`;
    });
    function end() {
      if (!drag) return;
      const { row, lifted, shift } = drag;
      drag = null;
      if (!lifted) return;
      row.style.transform = "";
      row.classList.remove("lift");
      row.animate([{ transform: `translateY(${shift}px)` }, { transform: "none" }], { duration: 200, easing: "ease-out" });
      FX.sound.place();
    }
    list.addEventListener("pointerup", end);
    list.addEventListener("pointercancel", end);

    return {
      value: () => rows().map((r) => r.dataset.key),
      complete: () => true,
      lock() { locked = true; list.querySelectorAll("button").forEach((b) => (b.disabled = true)); },
    };
  }

  window.Widgets = {
    render(q, host, api) {
      const make = { mcq, dropdown, drag_fill: dragFill, drag_order: dragOrder }[q.kind];
      return make(q, host, api);
    },
    highlight,
    esc,
  };
})();
