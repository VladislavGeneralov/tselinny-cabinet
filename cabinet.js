// Events cabinet, stage 1: view (process/PRODUCT_PROPOSAL.md §2Б + Vlad's decisions); stage 2 (18.12): the doc buttons.
// A button press goes to the LIVE events web app (LIVE_URL, action «act», PROTOCOL.md) with the card's doc key k —
// the cabinet's own server stays read-only; after the answer the card is read fresh.
// Routes: #/ list, #/e/<docId> event, #/who «Кто вы?». Token from #t= / ?t= → localStorage once the server accepts it.
// Times are Almaty wall clock (UTC+5, no DST since 2024): taken from the ISO text itself, never converted by the browser.
// Server: same Apps Script web app as buy.js, POST text/plain JSON (no CORS preflight).
// ?mock=1 → answers come from mock.js, no network.
(() => {
  "use strict";

  const WEBAPP_URL = "https://script.google.com/macros/s/AKfycbyNQQql3IH4JsrGUOiVYuXUvz7YsW-dMlB5N-Vh4denDsp-zOJGLCCJSbDzXKqCbWzgbg/exec"; // cabinet Apps Script project (cabinet/gas), NOT the old events web app
  const LIVE_URL = "https://script.google.com/macros/s/AKfycbyRav8ow-BPFPI6V8MrIQiX0MBx0O_aObw_MBmNUvCNuXPowz78Epwz18eBa9ucahQ/exec"; // the live events web app (= form/buy.js): the doc buttons
  const MOCK = /[?&]mock=1(&|$)/.test(location.search);
  const LS = { t: "cab_t", role: "cab_role", list: "cab_list" };
  const NONE = "none";
  const WHO_ROLES = ["ROLE_TEXTS", "ROLE_SMM_PHOTO", "ROLE_DESIGN", "ROLE_APPROVE", "ROLE_MEDIATORS"]; // no translator: Vlad 18.12 — the translator only gets a link to the table, no cabinet
  // Vlad 18.12: the two organising departments instead of one «Организатор». They take the ROLE_ORGANISER steps of
  // events whose ORG 4а «Мероприятие относится к» (row.dept) is theirs — or unknown ('' / 'other'): then both see it.
  const DEPTS = { DEPT_EDU: "edu", DEPT_ART: "art" };
  const DEPT_NAMES = { edu: "Образовательный отдел", art: "Арт отдел" };
  const ORGANISER = "ROLE_ORGANISER";
  const SEGMENTS = [
    { name: "Заявка", steps: ["form", "org", "work"] },
    { name: "Тексты", steps: ["txtSite", "txtSoc", "photo", "design", "ruOk", "transl"] },
    { name: "Утверждение", steps: ["check", "approved", "tpl"] },
    { name: "Билеты", steps: ["sentYK", "links"], paid: true },
    { name: "Сайт", steps: ["sentSite"] },
  ];
  const LIST_STALE_MS = 60 * 1000;           // list / card older than this → re-read on return to the tab
  const FETCH_TIMEOUT_MS = 30 * 1000;
  const ACT_TIMEOUT_MS = 90 * 1000;          // a doc button may wait up to 60 s for the live script lock
  const ALMATY_MS = 5 * 3600 * 1000;
  const KEEP_PAST_DAYS = 365;                  // older past events are not kept in localStorage (the server still has them)

  const $ = s => document.querySelector(s);
  const app = $("#app"), meEl = $("#me"), statusEl = $("#status");

  const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) { /* private mode */ } };
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pad = n => String(n).padStart(2, "0");
  const cap = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;

  /* ---------------- state ---------------- */

  let token = null;
  let pending = null;               // a token from the link, not yet accepted by the server (the stored one stays)
  let notice = null;
  let fatal = null;                 // 'invalid' → dead link screen
  let data = null;                  // last cabList response
  let listState = "idle", listErr = null, listAt = 0;
  const cards = {};                 // d → cabCard response
  const cardAt = {};                // d → ms of the last good cabCard
  let backHash = null;              // the screen to return to after «Кто вы?»
  const cardState = {}, cardErr = {};
  const freshState = {};            // d → 'loading' | error kind | null
  let filter = null;                // 'mine' | 'all' | 'past'
  const actRun = {};                // d → the action running now (one at a time per event)
  const actRes = {};                // d → { a, ok, msg, error, blockers, lines, links, after } — the last answer

  try { data = JSON.parse(lsGet(LS.list) || "null"); } catch (e) { data = null; }

  /* ---------------- token ---------------- */

  function takeToken() {
    let t = null;
    const q = new URLSearchParams(location.search);
    if (q.has("t")) { t = q.get("t"); q.delete("t"); }
    let hash = location.hash;
    const m = /^#\/?t=([^&]*)/.exec(hash);
    const dec = s => { try { return decodeURIComponent(s); } catch (e) { return s; } };
    if (m) { t = dec(m[1]); hash = "#/"; }
    else {
      const m2 = /[?&]t=([^&]*)/.exec(hash);
      if (m2) { t = dec(m2[1]); hash = hash.replace(/[?&]t=[^&]*/, ""); }
    }
    if (t) {
      const qs = q.toString();
      history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + (hash || "#/"));
      if (t !== lsGet(LS.t)) { pending = t; return t; }
    }
    return lsGet(LS.t);
  }

  // The server answered ok to the link's token: now it replaces the stored one.
  function accept(sent) {
    if (!pending || sent !== pending) return;
    if (lsGet(LS.t) !== pending) lsSet(LS.list, null);
    lsSet(LS.t, pending);
    pending = null;
  }

  /* ---------------- server ---------------- */

  async function post(msg, url, ms) {
    if (MOCK) return window.CAB_MOCK.post(msg);
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), ms || FETCH_TIMEOUT_MS) : 0;
    let text;
    try {
      const r = await fetch(url || WEBAPP_URL, {
        method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(msg),
        signal: ctl ? ctl.signal : undefined
      });
      text = await r.text();
    } catch (e) {
      throw fail("net"); // no network or 30 s (an act: 90 s) without an answer
    } finally {
      clearTimeout(timer);
    }
    try { return JSON.parse(text); } catch (e) { throw fail("html"); } // a Google error / login page instead of JSON
  }

  const fail = kind => { const e = new Error(kind); e.kind = kind; return e; };

  async function call(action, extra) {
    const sent = token;
    let res;
    try { res = await post(Object.assign({ v: 1, action, t: sent }, extra)); }
    catch (e) { throw e && e.kind ? e : fail("net"); }
    if (!res || typeof res !== "object") throw fail("html");
    if (res.ok) { accept(sent); return res; }
    if (res.error === "invalid") {
      const f = res.fields || [];
      if (f.indexOf("d") >= 0 && f.indexOf("t") < 0) throw fail("notfound");
      if (pending && sent === pending) { // the new link is dead: back to the stored one, if any
        pending = null;
        const old = lsGet(LS.t);
        if (old) {
          token = old;
          notice = "Ссылка из адреса не работает — открыт кабинет по сохранённой ссылке.";
          return call(action, extra);
        }
      }
      if (sent !== token) return call(action, extra); // another request already switched the token
      throw fail("invalid");
    }
    if (res.error === "read") throw fail("read");
    throw fail("server");
  }

  function onFatal(e) {
    if (e.kind !== "invalid") return false;
    fatal = "invalid";
    if (lsGet(LS.t) === token) { lsSet(LS.t, null); lsSet(LS.list, null); }
    data = null;
    return true;
  }

  async function refreshList() {
    if (listState === "loading" || fatal) return;
    listState = "loading"; listErr = null; render();
    try {
      data = await call("cabList");
      listAt = Date.now();
      saveList();
      listState = "idle";
    } catch (e) {
      listState = "error"; listErr = e.kind;
      onFatal(e);
    }
    render();
  }

  async function fetchCard(d) {
    if (cardState[d] === "loading" || fatal) return;
    cardState[d] = "loading"; cardErr[d] = null; render();
    try {
      const res = await call("cabCard", { d });
      cards[d] = res;
      cardAt[d] = Date.now();
      cardState[d] = "idle";
      syncRow(res);
    } catch (e) {
      cardState[d] = "error"; cardErr[d] = e.kind;
      onFatal(e);
    }
    render();
  }

  // «обновить сейчас»: the server re-reads the doc (4–7 s); old data stays on screen meanwhile.
  async function freshCard(d, keepRes, afterAct) {
    if (freshState[d] === "loading" || fatal) return;
    if (!keepRes) actRes[d] = null;
    freshState[d] = "loading"; render();
    try {
      const res = await call("cabCard", afterAct ? { d, fresh: true, after: "act" } : { d, fresh: true });
      cards[d] = res;
      cardAt[d] = Date.now();
      syncRow(res);
      freshState[d] = null;
    } catch (e) {
      freshState[d] = e.kind;
      onFatal(e);
    }
    render();
  }

  // A doc button (stage 2): the LIVE web app runs it as the doc link would; then the card is read fresh.
  async function runAct(d, a, mine) { // mine: pressed in «Ваш шаг» (the answer goes there)
    const res = cards[d], e = res && res.event;
    if (actRun[d] || fatal || !e || !e.k) return;
    actRun[d] = a; actRes[d] = null; render();
    let r;
    try {
      r = await post({ v: 1, action: "act", d, k: e.k, a }, LIVE_URL, ACT_TIMEOUT_MS);
      if (!r || typeof r !== "object") r = { ok: false, error: "html" };
    } catch (err) {
      r = { ok: false, error: err && err.kind ? err.kind : "net" };
    }
    actRun[d] = null;
    actRes[d] = Object.assign({ a, mine: !!mine }, r);
    render();
    await freshCard(d, true, true); // after:'act' — read even if «обновить» was pressed < 20 s ago; also after an error: the doc may have changed (a timeout while it still ran)
    if (actRes[d] && actRes[d].a === a) { actRes[d].after = true; render(); }
  }

  // Keep the cached list row in step with a fresher card.
  function syncRow(res) {
    if (!data || !data.events || !res.event) return;
    const row = data.events.find(x => x.d === res.event.d);
    if (!row) return;
    ["title", "speaker", "dates", "last", "venue", "free", "st", "fin", "t", "docUrl", "archived"].forEach(k => {
      if (k in res.event) row[k] = res.event[k];
    });
    saveList();
  }

  // localStorage copy of the list: past events older than a year are left out; a full storage just drops the copy.
  function saveList() {
    if (!data) return;
    const cut = wall(Date.now() - KEEP_PAST_DAYS * 864e5).ymd;
    const keep = Object.assign({}, data, { events: (data.events || []).filter(e => !(isPast(e) && lastDay(e) < cut)) });
    try { localStorage.setItem(LS.list, JSON.stringify(keep)); }
    catch (e) { try { localStorage.removeItem(LS.list); } catch (e2) { /* private mode */ } }
  }

  /* ---------------- dates ---------------- */

  // 'YYYY-MM-DD' or 'YYYY-MM-DDTHH:MM…' → { ymd, y, mo, d, h, mi, time }; an impossible time keeps the date.
  function parseIso(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(s == null ? "" : String(s));
    if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31) return null;
    const time = m[4] != null && +m[4] < 24 && +m[5] < 60;
    return { ymd: m[1] + "-" + m[2] + "-" + m[3], y: +m[1], mo: +m[2], d: +m[3], h: time ? +m[4] : 0, mi: time ? +m[5] : 0, time };
  }
  const wall = ms => parseIso(new Date(ms + ALMATY_MS).toISOString()); // a moment → Almaty wall clock
  const today = () => wall(Date.now()).ymd;
  const dm = x => pad(x.d) + "." + pad(x.mo);
  const hm = x => pad(x.h) + ":" + pad(x.mi);
  const key = x => x.ymd + (x.time ? hm(x) : "");

  function evDates(e) {
    return (e.dates || []).map(parseIso).filter(Boolean).sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
  }
  function firstDay(e) { const ds = evDates(e); return ds.length ? ds[0].ymd : "9999-99-99"; }
  function lastDay(e) {
    const l = parseIso(e.last);
    if (l) return l.ymd;
    const ds = evDates(e);
    return ds.length ? ds[ds.length - 1].ymd : "9999-99-99";
  }
  const isPast = e => !!e.archived || lastDay(e) < today();

  function rowDate(e) {
    const ds = evDates(e);
    if (!ds.length) return "—";
    const a = dm(ds[0]), b = dm(ds[ds.length - 1]);
    return a === b ? a : a + "–" + b;
  }

  function longDates(e) {
    const thisYear = wall(Date.now()).y;
    return evDates(e).map(x => {
      const o = { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" }; // the calendar day as written
      if (x.y !== thisYear) o.year = "numeric";
      let s = new Date(Date.UTC(x.y, x.mo - 1, x.d)).toLocaleDateString("ru-RU", o);
      if (x.time && (x.h || x.mi)) s += ", " + hm(x);
      return s;
    }).join("; ");
  }

  function stamp(t) {
    if (t == null || t === "") return "";
    // ms, or an ISO moment with a zone (Z / +05:00) → Almaty wall clock; a bare ISO is already wall clock
    const w = typeof t === "number" ? wall(t) : /(Z|[+-]\d\d:?\d\d)$/.test(String(t)) && !isNaN(Date.parse(t)) ? wall(Date.parse(t)) : parseIso(t);
    if (!w) return "";
    return w.ymd === today() ? hm(w) : dm(w) + " " + hm(w);
  }

  /* ---------------- roles / steps ---------------- */

  // a role no longer offered (the translator, the single «Организатор» — removed 18.12) → ask «Кто вы?» again
  const myRole = () => { const r = lsGet(LS.role); return r && (WHO_ROLES.indexOf(r) >= 0 || DEPTS[r] || r === NONE) ? r : null; };
  const rolesOf = res => (res && res.roles) || (data && data.roles) || {};
  const titlesOf = res => (res && res.roleTitles) || (data && data.roleTitles) || {};
  const stepsOf = res => (res && res.steps) || (data && data.steps) || [];

  function roleName(key, roles) {
    if (key === NONE) return "только просмотр";
    if (DEPTS[key]) return DEPT_NAMES[DEPTS[key]];
    return roles[key] || "";
  }

  // the event's department as text: «Образовательный отдел» / «Арт отдел» / the «Другое» text; '' = unknown
  function deptName(e) {
    if (DEPT_NAMES[e.dept]) return DEPT_NAMES[e.dept];
    return e.dept === "other" ? e.deptText || "Другое" : "";
  }

  // who a step waits for, by name: the organiser steps name the event's department when it is known
  function whoName(who, e, roles) {
    if (!who) return "";
    return (who === ORGANISER && deptName(e)) || roles[who] || "";
  }

  // only: step ids to look at (a stage of the track); all steps when not given
  function waitNames(e, steps, roles, only) {
    const st = e.st || {}, out = [];
    steps.forEach(s => {
      if (st[s.id] !== "wait" || !s.who || (only && only.indexOf(s.id) < 0)) return;
      const n = whoName(s.who, e, roles);
      if (n && out.indexOf(n) < 0) out.push(n);
    });
    return out;
  }

  // is step s of event e mine? A department: the organiser steps of its own events and of those with no / other dept.
  function isMine(s, e, role) {
    if (!role || role === NONE || !s.who) return false;
    if (DEPTS[role]) return s.who === ORGANISER && (e.dept === DEPTS[role] || !e.dept || e.dept === "other");
    return s.who === role;
  }

  function waitsForMe(e, steps, role) {
    const st = e.st || {};
    return steps.some(s => st[s.id] === "wait" && isMine(s, e, role));
  }

  function segState(seg, e) {
    if (seg.paid && e.free) return "skip";
    const states = seg.steps.map(id => (e.st || {})[id] || "future");
    if (states.every(s => s === "skip")) return "skip";
    if (states.every(s => s === "done" || s === "skip")) return "done";
    if (states.some(s => s === "wait")) return "wait";
    return "future";
  }

  function segTip(seg, state, e, steps, roles) {
    if (state === "skip") return seg.name + ": не нужно";
    if (state === "done") return seg.name + ": готово";
    if (state === "future") return seg.name + ": ещё рано";
    const names = waitNames(e, steps, roles, seg.steps);
    return seg.name + ": ждём" + (names.length ? " " + names.join(", ") : "");
  }

  /* ---------------- doc buttons (stage 2) ---------------- */

  const stepById = steps => { const o = {}; steps.forEach(s => { o[s.id] = s; }); return o; };

  // «Ждём: Тексты для сайта (RU) — Тёма; Фото выбраны — Айсулу»
  function needsText(x, e, steps, roles) {
    const by = stepById(steps);
    return (x.needs || []).map(id => {
      const s = by[id]; if (!s) return "";
      const n = whoName(s.who, e, roles);
      return s.title + (n ? " — " + n : "");
    }).filter(Boolean).join("; ");
  }

  // After a done action: who is next — the waiting steps right after its step (through the automatic ones).
  function nextText(stepId, e, steps, roles) {
    const st = e.st || {}, found = [], seen = {};
    const walk = id => steps.filter(s => s.after.indexOf(id) >= 0).forEach(s => {
      if (seen[s.id]) return;
      seen[s.id] = true;
      if (st[s.id] === "wait" && s.who) found.push(s);
      else if (!s.who && st[s.id] === "done") walk(s.id);
    });
    walk(stepId);
    if (!found.length) return e.fin ? "Всё готово." : "";
    const by = {};
    found.forEach(s => { const n = whoName(s.who, e, roles) || "—"; (by[n] = by[n] || []).push(s.title); });
    return "Дальше — " + Object.keys(by).map(n => n + ": " + by[n].join(", ")).join("; ") + ".";
  }

  function actResHtml(r, x, e, steps, roles) {
    const links = (r.links || []).map(l => '<a href="' + esc(l[1]) + '" target="_blank" rel="noopener">' + esc(l[0]) + "</a>").join("");
    const linksHtml = links ? '<div class="a-links">' + links + "</div>" : "";
    if (r.ok) {
      const next = r.after ? nextText(x.step, e, steps, roles) : "";
      const more = (r.lines || []).length ? '<div class="a-more">' + r.lines.map(esc).join("<br>") + "</div>" : "";
      return '<div class="a-res" role="status">' + esc(r.msg) + (next ? " " + esc(next) : "") + more + linksHtml + "</div>";
    }
    let t;
    if (r.error === "blocked") {
      const list = r.blockers || [];
      t = esc(x.title + " пока нельзя.") + (list.length
        ? " Не хватает:<ul>" + list.map(b => "<li>" + esc(b) + "</li>").join("") + "</ul>" : " " + esc(r.msg || ""));
    } else if (r.error === "busy") t = esc(r.msg || "Действие уже выполняется — подождите.");
    else if (r.error === "invalid") t = esc((r.msg || "Ссылка на действие не подошла.") + " Обновите страницу.");
    else if (r.error === "server") t = esc("Сервер ответил ошибкой" + (r.msg ? ": " + r.msg : "."));
    else if (r.error === "net") t = esc("Нет ответа за 90 с. Действие могло выполниться — нажмите «Обновить сейчас» через минуту.");
    else t = esc(errText(r.error));
    return '<div class="a-res err-r" role="alert">' + t + linksHtml + "</div>";
  }

  // One cluster of buttons (all the same size, one line); main = the first one is the white main button of the screen.
  function actsHtml(list, d, e, steps, roles, main) {
    if (!list.length) return "";
    const run = actRun[d], res = actRes[d];
    const btns = list.map((x, i) => {
      const blocked = x.state === "blocked";
      const label = run === x.a ? "Выполняется…" : x.title;
      return '<button class="btn act' + (main && i === 0 ? " main" : "") + (blocked ? " blocked" : "") + '" data-act="' + esc(x.a) + '" title="' + esc(x.title) + '"' +
        (blocked || run ? " disabled" : "") + ">" + esc(label) + "</button>";
    }).join("");
    // the reason next to a grey button; one line for the cluster when every button waits for the same
    const blocked = list.filter(x => x.state === "blocked");
    const texts = blocked.map(x => needsText(x, e, steps, roles));
    const one = blocked.length === list.length && texts.every(t => t === texts[0]);
    const why = (one ? [""] : blocked.map(x => x.title + ": ")).map((pre, i) =>
      '<div class="a-why">' + esc(pre + (pre ? "пока нельзя" : "Пока нельзя") + (texts[i] ? ". Ждём: " + texts[i] : ".")) + "</div>").join("");
    // the answer stands under the button that was pressed: «Ваш шаг» (res.mine) or the stage
    const mineRes = res && !!res.mine === !!main && list.find(x => x.a === res.a);
    return '<div class="acts' + (main ? " acts-main" : "") + '">' + btns + "</div>" + why + (mineRes ? actResHtml(res, mineRes, e, steps, roles) : "");
  }

  /* ---------------- render ---------------- */

  function route() {
    const h = location.hash.replace(/^#/, "");
    if (h.indexOf("/e/") === 0) return { name: "event", d: decodeURIComponent(h.slice(3)) };
    if (h === "/who") return { name: "who" };
    return { name: "list" };
  }

  // at: «данные на …» shown while nothing else is
  function setStatus(state, err, retry, at) {
    statusEl.innerHTML = "";
    statusEl.className = "status";
    if (state === "loading") { statusEl.textContent = "обновляется…"; return; }
    if (state === "error" && err !== "invalid" && err !== "notfound") {
      statusEl.className = "status err";
      statusEl.innerHTML = esc(errText(err) + " Данные могут быть устаревшими.") + ' <a href="#" data-retry>Повторить</a>';
      statusEl.querySelector("[data-retry]").addEventListener("click", ev => { ev.preventDefault(); retry(); });
      return;
    }
    statusEl.textContent = [notice, at ? "данные на " + at : ""].filter(Boolean).join(" ");
  }

  const errText = k => k === "net" ? "Нет связи с сервером."
    : k === "html" ? "Сервер ответил не так, повторите."
    : k === "read" ? "Не удалось прочитать документ, повторите."
    : "Сервер ответил ошибкой.";

  function message(html) {
    app.innerHTML = '<div class="msg">' + html + "</div>";
  }

  function renderMe(role) {
    if (!token || fatal || !role) { meEl.hidden = true; return; }
    meEl.hidden = false;
    meEl.innerHTML = "Вы: " + esc(roleName(role, rolesOf()) || "…") + ' · <a href="#/who">сменить</a>';
  }

  function render() {
    statusEl.innerHTML = ""; statusEl.className = "status";
    if (fatal === "invalid") {
      meEl.hidden = true;
      return message("Эта ссылка больше не работает. Попросите у Влада новую.");
    }
    if (!token) { meEl.hidden = true; return message("Откройте кабинет по ссылке команды."); }
    const r = route(), role = myRole();
    renderMe(role);
    if (r.name === "who" || !role) return renderWho();
    if (r.name === "event") return renderEvent(r.d);
    renderList();
  }

  // Shown when there's no cached data yet: loading or a retryable error.
  function noData(state, err, retry) {
    if (state === "error") {
      app.innerHTML = '<div class="msg">' + esc(errText(err)) +
        ' <a href="#" data-retry>Повторить</a></div>';
      app.querySelector("[data-retry]").addEventListener("click", ev => { ev.preventDefault(); retry(); });
    } else message("Загрузка…");
  }

  /* «Кто вы?» */
  function renderWho() {
    if (!data) return noData(listState, listErr, refreshList);
    setStatus(listState, listErr, refreshList);
    const roles = rolesOf(), titles = titlesOf(), cur = myRole();
    const keys = WHO_ROLES.concat(Object.keys(DEPTS), [NONE]); // 8 blocks, 4 × 2 (Vlad 18.12)
    const btn = k => {
      const name = k === NONE ? "Открыть для просмотра" : DEPTS[k] ? DEPT_NAMES[DEPTS[k]] : cap(roles[k] || k);
      const t = k === NONE || DEPTS[k] ? "" : titles[k] || "";
      return '<button class="btn who-btn' + (k === cur ? " on" : "") + '" data-role="' + esc(k) + '">' +
        '<span class="who-name">' + esc(name) + "</span>" +
        (t ? '<span class="who-title">' + esc(t) + "</span>" : "") + "</button>";
    };
    app.innerHTML = '<h1 class="h1">Кто вы?</h1>' +
      '<p class="sub">Браузер запомнит выбор. Сменить можно в шапке.</p>' +
      '<div class="who">' + keys.map(btn).join("") + "</div>";
    app.querySelectorAll("[data-role]").forEach(b => b.addEventListener("click", () => {
      lsSet(LS.role, b.getAttribute("data-role"));
      filter = null;
      // back where the user was going: «сменить» → the previous screen; a first visit by a deep link → that link
      if (route().name === "who") location.hash = backHash || "#/"; else render();
    }));
  }

  /* List */
  function renderList() {
    if (!data) return noData(listState, listErr, refreshList);
    setStatus(listState, listErr, refreshList, stamp(data.now));
    const role = myRole(), steps = stepsOf(), roles = rolesOf();
    const events = data.events || [];
    const canMine = role && role !== NONE;
    if (!filter || (filter === "mine" && !canMine)) filter = canMine ? "mine" : "all";

    const upcoming = events.filter(e => !isPast(e)).sort((a, b) => firstDay(a) < firstDay(b) ? -1 : firstDay(a) > firstDay(b) ? 1 : 0);
    const past = events.filter(isPast).sort((a, b) => lastDay(a) > lastDay(b) ? -1 : lastDay(a) < lastDay(b) ? 1 : 0);
    const mine = upcoming.filter(e => waitsForMe(e, steps, role)); // past / archived events wait for nobody

    const f = (id, label, n) => '<button class="fbtn' + (filter === id ? " on" : "") + '" data-f="' + id + '">' +
      esc(label) + ' <span class="n">' + n + "</span></button>";
    let html = '<div class="filters">' +
      (canMine ? f("mine", "Ждут меня", mine.length) : "") +
      f("all", "Предстоящие", upcoming.length) + f("past", "Прошедшие", past.length) + "</div>";

    // column heads: the stage names stand once above the stage track
    const head = '<div class="row head"><span class="h-date">Дата</span><span class="h-main">Мероприятие</span>' +
      '<span class="bar">' + SEGMENTS.map(s => '<i class="seg"><span>' + esc(s.name) + "</span></i>").join("") + "</span>" +
      '<span class="h-wait">Ждём</span></div>';
    const rows = list => '<div class="rows">' + head + list.map(e => rowHtml(e, steps, roles)).join("") + "</div>";
    if (filter === "mine") html += mine.length ? rows(mine) : '<div class="empty">Вас сейчас ничего не ждёт.</div>';
    else if (filter === "past") html += past.length ? rows(past) : '<div class="empty">Прошедших мероприятий нет.</div>';
    else html += upcoming.length ? rows(upcoming) : '<div class="empty">Предстоящих мероприятий нет.</div>';

    app.innerHTML = html;
    app.querySelectorAll("[data-f]").forEach(b => b.addEventListener("click", () => { filter = b.getAttribute("data-f"); render(); }));
  }

  function rowHtml(e, steps, roles) {
    const segs = SEGMENTS.map(seg => {
      const s = e.fin ? "done" : segState(seg, e);
      // the stage that waits carries the names of whom we wait for (shown under it)
      return '<i class="seg ' + s + '" title="' + esc(segTip(seg, s, e, steps, roles)) + '"><span>' + esc(seg.name) + "</span>" +
        (s === "wait" ? "<em>" + waitNames(e, steps, roles, seg.steps).map(esc).join(", ") + "</em>" : "") + "</i>";
    }).join("");
    const role = myRole();
    const names = waitNames(e, steps, roles);
    // my name in «ждём»: whatever name my waiting steps carry (a department: its own, or «отдел-организатор» if unknown)
    const meNames = steps.filter(s => (e.st || {})[s.id] === "wait" && isMine(s, e, role)).map(s => whoName(s.who, e, roles));
    const nameHtml = n => meNames.indexOf(n) >= 0 ? '<b class="me-n">' + esc(n) + "</b>" : esc(n);
    const waitHtml = e.fin ? '<span class="r-wait fin">всё готово</span>'
      : '<span class="r-wait">' + (names.length ? '<span class="w-l">ждём: </span>' + names.map(nameHtml).join(", ") : "") + "</span>";
    const mineCls = !e.fin && !isPast(e) && waitsForMe(e, steps, role) ? " mine" : "";
    const mySteps = mineCls ? steps.filter(s => isMine(s, e, role) && (e.st || {})[s.id] === "wait").map(s => s.title) : [];
    const myHtml = mySteps.length ? '<span class="r-my">ваш шаг: ' + esc(mySteps.join(", ")) + "</span>" : "";
    return '<a class="row' + mineCls + '" href="#/e/' + encodeURIComponent(e.d) + '">' +
      '<span class="r-date">' + esc(rowDate(e)) + "</span>" +
      '<span class="r-main"><span class="r-title">' + esc(e.title || "Без названия") + "</span>" +
      '<span class="r-speaker">' + esc(e.speaker || "") + "</span>" + myHtml + "</span>" +
      '<span class="bar">' + segs + "</span>" +
      waitHtml + "</a>";
  }

  /* Event */
  function renderEvent(d) {
    const res = cards[d];
    const e = res ? res.event : data && (data.events || []).find(x => x.d === d);
    const back = '<a class="back" href="#/">← Все мероприятия</a>';
    const retry = () => fetchCard(d);
    if (!e) {
      if (cardErr[d] === "notfound") return message(back + "<p>Мероприятие не найдено. Откройте его из списка.</p>");
      if (cardState[d] === "error") return noData("error", cardErr[d], retry); // «read» = couldn't read, not «not found»
      return message(back + "<p>Загрузка…</p>");
    }
    if (cardErr[d] === "notfound") setStatus(null);
    else setStatus(cardState[d], cardErr[d], retry);

    const steps = stepsOf(res), roles = rolesOf(res), role = myRole();
    const st = e.st || {}, why = (res && e.why) || {};
    const meta = [longDates(e), e.venue, deptName(e), e.free ? "бесплатное" : "платное"].filter(Boolean).map(esc).join(" · ");
    const at = stamp(e.t);

    const stepsLi = steps.map(s => {
      const state = st[s.id] || "future";
      const mine = isMine(s, e, role);
      let line;
      if (state === "done") line = '<span class="ok">готово</span>';
      else if (state === "wait") {
        const n = whoName(s.who, e, roles);
        line = '<span class="wt">ждём' + (n ? ": " + esc(n) : "") + "</span>";
        const w = why[s.id] || [];
        if (w.length) line += '<ul class="why">' + w.map(x => "<li>" + esc(x) + "</li>").join("") + "</ul>";
      } else if (state === "skip") line = '<span class="mute">не нужно: мероприятие бесплатное</span>';
      else line = '<span class="mute">ещё рано</span>';
      return '<li class="step ' + state + (mine ? " mine" : "") + '"><div class="s-title">' + esc(s.title) + "</div>" +
        '<div class="s-state">' + line + "</div></li>";
    });
    // the 15 steps grouped into the same 5 stages as the list's track
    const byId = {}; steps.forEach((s, i) => { byId[s.id] = stepsLi[i]; });
    const gWord = { done: "готово", wait: "ждём", future: "ещё рано", skip: "не нужно" };
    // stage 2: every doc button, to everyone, under its stage (the card's acts; none for an archived event)
    const acts = res && !e.archived && e.k && Array.isArray(e.acts) ? e.acts : [];
    const stagesHtml = SEGMENTS.map(seg => {
      const gs = e.fin ? "done" : segState(seg, e);
      const ga = acts.filter(x => seg.steps.indexOf(x.step) >= 0);
      return '<section class="stage ' + gs + '"><h2 class="g-head"><span class="g-name">' + esc(seg.name) + '</span><span class="g-state">' + gWord[gs] + "</span></h2>" +
        '<ol class="steps">' + seg.steps.map(id => byId[id] || "").join("") + "</ol>" +
        (ga.length ? '<div class="g-acts">' + actsHtml(ga, d, e, steps, roles, false) + "</div>" : "") + "</section>";
    }).join("");

    // «Ваш шаг»: what waits for the chosen person, first and large
    const myWait = !e.archived ? steps.filter(s => isMine(s, e, role) && st[s.id] === "wait") : [];
    // the action of my step is THE main button of the screen (one per screen: the first step that has one)
    let mainUsed = false;
    const mineHtml = myWait.length ? '<div class="ev-mine"><div class="m-label">Ваш шаг</div>' + myWait.map(s => {
      const own = acts.filter(x => x.step === s.id);
      const main = own.length && !mainUsed;
      if (main) mainUsed = true;
      return '<div class="m-step"><div class="m-title">' + esc(s.title) + "</div>" +
        ((why[s.id] || []).length ? '<ul class="m-why">' + why[s.id].map(x => "<li>" + esc(x) + "</li>").join("") + "</ul>" : "") +
        actsHtml(own, d, e, steps, roles, main) + "</div>";
    }).join("") + "</div>" : "";
    // my step is done by my own button → «Ваш шаг» is gone; its answer stays where the button was
    const res0 = actRes[d], x0 = res0 && res0.mine && acts.find(x => x.a === res0.a);
    const mineBlock = mineHtml || (x0 ? '<div class="ev-mine"><div class="m-label">' + esc(x0.title) + "</div>" +
      actResHtml(res0, x0, e, steps, roles) + "</div>" : "");

    const link = (url, label, extra) => url
      ? '<li><a href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(label) + "</a>" + (extra || "") + "</li>" : "";
    const ev = res ? e : {};
    const orgMark = res && ev.orgUrl && typeof ev.orgDone === "boolean"
      ? (ev.orgDone ? ' <span class="ok small">проверено</span>' : ' <span class="wt small">ждёт проверки</span>') : "";
    const links = link(e.docUrl, "Открыть документ") + link(ev.workUrl, "Тексты и картинки") +
      link(ev.folderUrl, "Папка мероприятия") + link(ev.photosUrl, "Фото") +
      link(ev.orgUrl, "Страница организатора", orgMark) + link(ev.buyUrl, "Закупка");

    const fs = freshState[d];
    let fresh = "";
    if (!e.archived) {
      // the one main button of the screen — unless my step has an action: then that one is, and this is a text link
      fresh = '<button class="' + (mainUsed ? "linkbtn" : "btn main") + '" data-fresh' + (fs === "loading" ? " disabled>Читаю документ…" : ">Обновить сейчас") + "</button>";
    }
    let atHtml = at ? '<div class="ev-at">данные на ' + esc(at) + "</div>" : "";
    if (!e.archived && fs && fs !== "loading") atHtml += '<div class="ev-at err-t">' + esc(errText(fs === "server" ? "read" : fs)) + "</div>";

    app.innerHTML = back +
      '<div class="ev-head"><div class="ev-facts"><h1 class="ev-title">' + esc(e.title || "Без названия") + "</h1>" +
      (e.speaker ? '<div class="ev-speaker">' + esc(e.speaker) + "</div>" : "") +
      '<div class="ev-meta">' + meta + "</div>" +
      atHtml + '</div><div class="ev-act">' + fresh + "</div></div>" + mineBlock +
      '<div class="ev-cols"><div class="stages">' + stagesHtml + "</div>" +
      '<div class="links"><ul>' + links + "</ul></div></div>";
    const fl = app.querySelector("[data-fresh]");
    if (fl) fl.addEventListener("click", ev => { ev.preventDefault(); freshCard(d); });
    app.querySelectorAll("[data-act]").forEach(b => b.addEventListener("click", ev => { ev.preventDefault(); runAct(d, b.getAttribute("data-act"), !!b.closest(".ev-mine")); }));
  }

  /* ---------------- start ---------------- */

  function onRoute() {
    const r = route();
    if (r.name !== "who") backHash = location.hash || "#/";
    notice = null;
    if (token && !fatal) {
      if (r.name === "event") fetchCard(r.d);
      else if (Date.now() - listAt > LIST_STALE_MS) refreshList();
    }
    render();
    window.scrollTo(0, 0);
  }

  // Back to a tab left open: re-read what is on screen if older than a minute.
  function wake() {
    if (document.visibilityState === "hidden" || !token || fatal) return;
    const r = route();
    if (r.name === "event") { if (Date.now() - (cardAt[r.d] || 0) > LIST_STALE_MS) fetchCard(r.d); }
    else if (Date.now() - listAt > LIST_STALE_MS) refreshList();
  }

  function start() {
    token = takeToken();
    window.addEventListener("hashchange", onRoute);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    const r = route();
    if (r.name !== "who") backHash = location.hash || "#/";
    render();
    if (!token) return;
    refreshList();
    if (r.name === "event") fetchCard(r.d);
  }

  if (MOCK) {
    const s = document.createElement("script");
    s.src = "mock.js";
    s.onload = start;
    s.onerror = () => message("Не найден mock.js.");
    document.head.appendChild(s);
  } else start();
})();
