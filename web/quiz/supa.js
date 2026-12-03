/* Talks to the quiz database. Shared by the tutorial, the quiz and the host screen. */
(function () {
  "use strict";

  const URL = "https://xswgmppmyzqlzzidejog.supabase.co";
  const KEY = "sb_publishable_fPLrdWEFQC52q3AnpMTe3w_xX96QVP4";
  const realFetch = window.fetch.bind(window);

  async function rpc(fn, args) {
    let res;
    try {
      res = await realFetch(`${URL}/rest/v1/rpc/${fn}`, {
        method: "POST",
        headers: { apikey: KEY, "Content-Type": "application/json" },
        body: JSON.stringify(args || {}),
      });
    } catch (e) {
      throw Object.assign(new Error("offline"), { code: "offline" });
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    if (!res.ok) {
      const code = (data && data.message) || `http_${res.status}`;
      throw Object.assign(new Error(code), { code });
    }
    return data;
  }

  const MESSAGES = {
    offline: "Can't reach the quiz server. Check your connection.",
    no_quiz: "The quiz is not open yet. Wait for the host.",
    bad_name: "Use 2 to 24 characters for your name.",
    bad_code: "That quiz code doesn't exist. Finish the hands-on to get yours.",
    code_used: "This quiz code is already used by someone else.",
    name_taken: "Someone already uses that name. Add your last name.",
    kicked: "The host removed you from this quiz.",
    bad_player: "Your seat in this quiz expired. Join again.",
    ended: "The quiz has ended.",
    bad_pin: "Wrong host PIN.",
    not_lobby: "Open a new quiz first.",
    not_ended: "End the quiz first.",
  };

  function store(key, value) {
    try {
      if (value === undefined) return JSON.parse(localStorage.getItem(key));
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch (e) { return null; }
    return value;
  }

  function device() {
    let id = store("quiz-device");
    if (!id) {
      id = (crypto.randomUUID && crypto.randomUUID()) || Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
      store("quiz-device", id);
    }
    return id;
  }

  /* Proof that this device went through the hands-on. */
  const handson = {
    async begin() {
      if (store("quiz-run")) return store("quiz-run");
      const run = await rpc("handson_begin", { p_device: device() });
      store("quiz-run", run);
      return run;
    },
    async finish() {
      if (store("quiz-code")) return { code: store("quiz-code") };
      const run = await handson.begin();
      const res = await rpc("handson_finish", { p_run: run });
      if (res && res.code) store("quiz-code", res.code);
      return res;
    },
    code() {
      return store("quiz-code");
    },
  };

  window.Quiz = {
    rpc,
    store,
    handson,
    message: (code) => MESSAGES[code] || "Something went wrong. Try again.",
  };
})();
