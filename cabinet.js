// Events cabinet, stage 1: view only (process/PRODUCT_PROPOSAL.md §2Б + Vlad's decisions).
// Routes: #/ list, #/e/<docId> event, #/who «Кто вы?». Token from #t= / ?t= → localStorage.
// Server: same Apps Script web app as buy.js, POST text/plain JSON (no CORS preflight).
// ?mock=1 → answers come from mock.js, no network.
(() => {
  "use strict";

  const WEBAPP_URL = "https://script.google.com/macros/s/AKfycbyNQQql3IH4JsrGUOiVYuXUvz7YsW-dMlB5N-Vh4denDsp-zOJGLCCJSbDzXKqCbWzgbg/exec"; // cabinet Apps Script project (cabinet/gas), NOT the old events web app
  const MOCK = /[?&]mock=1(&|$)/.test(location.search);
  const LS = { t: "cab_t", role: "cab_role", list: "cab_list" };
  const NONE = "none";
  const WHO_ROLES = ["ROLE_TEXTS", "ROLE_SMM_PHOTO", "ROLE_DESIGN", "ROLE_APPROVE", "ROLE_MEDIATORS", "ROLE_TRANSLATOR"];
  const SEGMENTS = [
    { name: "Заявка", steps: ["form", "org", "work"] },
    { name: "Тексты", steps: ["txtSite", "txtSoc", "photo", "design", "ruOk", "transl"] },
    { name: "Утверждение", steps: ["check", "approved", "tpl"] },
    { name: "Билеты", steps: ["sentYK", "links"], paid: true },
    { name: "Сайт", steps: ["sentSite"] },
  ];
  const LIST_STALE_MS = 60 * 1000;

  const $ = s => document.querySelector(s);
  const app = $("#app"), meEl = $("#me"), statusEl = $("#status");

  const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) { /* private mode */ } };
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pad = n => String(n).padStart(2, "0");
  const cap = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;

  /* ---------------- state ---------------- */

  let token = null;
  let fatal = null;                 // 'invalid' → dead link screen
  let data = null;                  // last cabList response
  let listState = "idle", listErr = null, listAt = 0;
  const cards = {};                 // d → cabCard response
  const cardState = {}, cardErr = {};
  const freshState = {};            // d → 'loading' | error kind | null
  let filter = null;                // 'mine' | 'all' | 'past'

  try { data = JSON.parse(lsGet(LS.list) || "null"); } catch (e) { data = null; }

  /* ---------------- token ---------------- */

  function takeToken() {
    let t = null;
    const q = new URLSearchParams(location.search);
    if (q.has("t")) { t = q.get("t"); q.delete("t"); }
    let hash = location.hash;
    const m = /^#\/?t=([^&]*)/.exec(hash);
    if (m) { t = decodeURIComponent(m[1]); hash = "#/"; }
    else {
      const m2 = /[?&]t=([^&]*)/.exec(hash);
      if (m2) { t = decodeURIComponent(m2[1]); hash = hash.replace(/[?&]t=[^&]*/, ""); }
    }
    if (t) {
      if (t !== lsGet(LS.t)) { lsSet(LS.list, null); data = null; }
      lsSet(LS.t, t);
      const qs = q.toString();
      history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + (hash || "#/"));
    }
    return lsGet(LS.t);
  }

  /* ---------------- server ---------------- */

  async function post(msg) {
    if (MOCK) return window.CAB_MOCK.post(msg);
    const r = await fetch(WEBAPP_URL, {
      method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(msg)
    });
    return r.json();
  }

  const fail = kind => { const e = new Error(kind); e.kind = kind; return e; };

  async function call(action, extra) {
    let res;
    try { res = await post(Object.assign({ v: 1, action, t: token }, extra)); }
    catch (e) { throw fail("net"); }
    if (!res || typeof res !== "object") throw fail("server");
    if (res.ok) return res;
    if (res.error === "invalid") {
      const f = res.fields || [];
      if (f.indexOf("d") >= 0 && f.indexOf("t") < 0) throw fail("notfound");
      throw fail("invalid");
    }
    throw fail("server");
  }

  function onFatal(e) {
    if (e.kind !== "invalid") return false;
    fatal = "invalid";
    lsSet(LS.t, null); lsSet(LS.list, null);
    data = null;
    return true;
  }

  async function refreshList() {
    if (listState === "loading" || fatal) return;
    listState = "loading"; listErr = null; render();
    try {
      data = await call("cabList");
      listAt = Date.now();
      lsSet(LS.list, JSON.stringify(data));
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
      cardState[d] = "idle";
      syncRow(res);
    } catch (e) {
      cardState[d] = "error"; cardErr[d] = e.kind;
      onFatal(e);
    }
    render();
  }

  // «обновить сейчас»: the server re-reads the doc (4–7 s); old data stays on screen meanwhile.
  async function freshCard(d) {
    if (freshState[d] === "loading" || fatal) return;
    freshState[d] = "loading"; render();
    try {
      const res = await call("cabCard", { d, fresh: true });
      cards[d] = res;
      syncRow(res);
      freshState[d] = null;
    } catch (e) {
      freshState[d] = e.kind;
      onFatal(e);
    }
    render();
  }

  // Keep the cached list row in step with a fresher card.
  function syncRow(res) {
    if (!data || !data.events || !res.event) return;
    const row = data.events.find(x => x.d === res.event.d);
    if (!row) return;
    ["title", "speaker", "dates", "last", "venue", "free", "st", "fin", "t", "docUrl", "archived"].forEach(k => {
      if (k in res.event) row[k] = res.event[k];
    });
    lsSet(LS.list, JSON.stringify(data));
  }

  /* ---------------- dates ---------------- */

  function parseIso(s) {
    if (s == null || s === "") return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (m) return { d: new Date(+m[1], +m[2] - 1, +m[3]), time: false };
    const d = new Date(s);
    return isNaN(d) ? null : { d, time: true };
  }
  const ymd = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  const dm = d => pad(d.getDate()) + "." + pad(d.getMonth() + 1);
  const hm = d => pad(d.getHours()) + ":" + pad(d.getMinutes());

  function evDates(e) {
    return (e.dates || []).map(parseIso).filter(Boolean).sort((a, b) => a.d - b.d);
  }
  function firstDay(e) { const ds = evDates(e); return ds.length ? ymd(ds[0].d) : "9999-99-99"; }
  function lastDay(e) {
    const l = parseIso(e.last);
    if (l) return ymd(l.d);
    const ds = evDates(e);
    return ds.length ? ymd(ds[ds.length - 1].d) : "9999-99-99";
  }
  const isPast = e => !!e.archived || lastDay(e) < ymd(new Date());

  function rowDate(e) {
    const ds = evDates(e);
    if (!ds.length) return "—";
    const a = dm(ds[0].d), b = dm(ds[ds.length - 1].d);
    return a === b ? a : a + "–" + b;
  }

  function longDates(e) {
    const thisYear = new Date().getFullYear();
    return evDates(e).map(x => {
      const o = { weekday: "short", day: "numeric", month: "long" };
      if (x.d.getFullYear() !== thisYear) o.year = "numeric";
      let s = x.d.toLocaleDateString("ru-RU", o);
      if (x.time && (x.d.getHours() || x.d.getMinutes())) s += ", " + hm(x.d);
      return s;
    }).join("; ");
  }

  function stamp(t) {
    if (t == null || t === "") return "";
    const d = typeof t === "number" ? new Date(t) : new Date(t);
    if (isNaN(d)) return "";
    return ymd(d) === ymd(new Date()) ? hm(d) : dm(d) + " " + hm(d);
  }

  /* ---------------- roles / steps ---------------- */

  const myRole = () => lsGet(LS.role);
  const rolesOf = res => (res && res.roles) || (data && data.roles) || {};
  const titlesOf = res => (res && res.roleTitles) || (data && data.roleTitles) || {};
  const stepsOf = res => (res && res.steps) || (data && data.steps) || [];

  function roleName(key, roles) {
    if (key === NONE) return "просто смотрю";
    if (key === "ROLE_ORGANISER") return "Организатор";
    return roles[key] || "";
  }

  function waitNames(e, steps, roles) {
    const st = e.st || {}, out = [];
    steps.forEach(s => {
      if (st[s.id] !== "wait" || !s.who) return;
      const n = roles[s.who];
      if (n && out.indexOf(n) < 0) out.push(n);
    });
    return out;
  }

  function waitsForMe(e, steps, role) {
    if (!role || role === NONE) return false;
    const st = e.st || {};
    return steps.some(s => s.who === role && st[s.id] === "wait");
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
    const names = waitNames({ st: pick(e.st, seg.steps) }, steps, roles);
    return seg.name + ": ждём" + (names.length ? " " + names.join(", ") : "");
  }
  function pick(o, keys) { const r = {}; keys.forEach(k => { if (o && k in o) r[k] = o[k]; }); return r; }

  /* ---------------- render ---------------- */

  function route() {
    const h = location.hash.replace(/^#/, "");
    if (h.indexOf("/e/") === 0) return { name: "event", d: decodeURIComponent(h.slice(3)) };
    if (h === "/who") return { name: "who" };
    return { name: "list" };
  }

  function setStatus(state, err, retry) {
    statusEl.innerHTML = "";
    statusEl.className = "status";
    if (state === "loading") { statusEl.textContent = "обновляется…"; return; }
    if (state === "error" && err !== "invalid" && err !== "notfound") {
      statusEl.className = "status err";
      statusEl.innerHTML = esc(errText(err)) + ' <a href="#" data-retry>Повторить</a>';
      statusEl.querySelector("[data-retry]").addEventListener("click", ev => { ev.preventDefault(); retry(); });
    }
  }

  const errText = k => k === "net" ? "Нет связи с сервером. Данные могут быть устаревшими."
    : "Сервер ответил ошибкой. Данные могут быть устаревшими.";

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
      app.innerHTML = '<div class="msg">' + esc(err === "net" ? "Нет связи с сервером." : "Сервер ответил ошибкой.") +
        ' <a href="#" data-retry>Повторить</a></div>';
      app.querySelector("[data-retry]").addEventListener("click", ev => { ev.preventDefault(); retry(); });
    } else message("Загрузка…");
  }

  /* «Кто вы?» */
  function renderWho() {
    if (!data) return noData(listState, listErr, refreshList);
    setStatus(listState, listErr, refreshList);
    const roles = rolesOf(), titles = titlesOf(), cur = myRole();
    const keys = WHO_ROLES.concat(["ROLE_ORGANISER", NONE]);
    const btn = k => {
      const name = k === NONE ? "Просто смотрю" : k === "ROLE_ORGANISER" ? "Организатор" : cap(roles[k] || k);
      const t = k === NONE ? "" : titles[k] || "";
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
      if (location.hash === "#/") render(); else location.hash = "#/";
    }));
  }

  /* List */
  function renderList() {
    if (!data) return noData(listState, listErr, refreshList);
    setStatus(listState, listErr, refreshList);
    const role = myRole(), steps = stepsOf(), roles = rolesOf();
    const events = data.events || [];
    const canMine = role && role !== NONE;
    if (!filter || (filter === "mine" && !canMine)) filter = canMine ? "mine" : "all";

    const upcoming = events.filter(e => !isPast(e)).sort((a, b) => firstDay(a) < firstDay(b) ? -1 : firstDay(a) > firstDay(b) ? 1 : 0);
    const past = events.filter(isPast).sort((a, b) => lastDay(a) > lastDay(b) ? -1 : lastDay(a) < lastDay(b) ? 1 : 0);
    const mine = upcoming.concat(past).filter(e => waitsForMe(e, steps, role));

    const f = (id, label, n) => '<button class="fbtn' + (filter === id ? " on" : "") + '" data-f="' + id + '">' +
      esc(label) + ' <span class="n">' + n + "</span></button>";
    let html = '<div class="filters">' +
      (canMine ? f("mine", "Ждут меня", mine.length) : "") +
      f("all", "Предстоящие", upcoming.length) + f("past", "Прошедшие", past.length) + "</div>";

    const rows = list => '<div class="rows">' + list.map(e => rowHtml(e, steps, roles)).join("") + "</div>";
    if (filter === "mine") html += mine.length ? rows(mine) : '<div class="empty">Вас сейчас ничего не ждёт.</div>';
    else if (filter === "past") html += past.length ? rows(past) : '<div class="empty">Прошедших мероприятий нет.</div>';
    else html += upcoming.length ? rows(upcoming) : '<div class="empty">Предстоящих мероприятий нет.</div>';

    app.innerHTML = html;
    app.querySelectorAll("[data-f]").forEach(b => b.addEventListener("click", () => { filter = b.getAttribute("data-f"); render(); }));
  }

  function rowHtml(e, steps, roles) {
    const segs = SEGMENTS.map(seg => {
      const s = e.fin ? "done" : segState(seg, e);
      return '<i class="seg ' + s + '" title="' + esc(segTip(seg, s, e, steps, roles)) + '"></i>';
    }).join("");
    const names = waitNames(e, steps, roles);
    const waitHtml = e.fin ? '<span class="r-wait fin">всё готово</span>'
      : '<span class="r-wait">' + (names.length ? "ждём: " + esc(names.join(", ")) : "") + "</span>";
    return '<a class="row" href="#/e/' + encodeURIComponent(e.d) + '">' +
      '<span class="r-date">' + esc(rowDate(e)) + "</span>" +
      '<span class="r-main"><span class="r-title">' + esc(e.title || "Без названия") + "</span>" +
      '<span class="r-speaker">' + esc(e.speaker || "") + "</span></span>" +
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
      if (cardState[d] === "error") return noData("error", cardErr[d], retry);
      return message(back + "<p>Загрузка…</p>");
    }
    if (cardErr[d] === "notfound") setStatus(null);
    else setStatus(cardState[d], cardErr[d], retry);

    const steps = stepsOf(res), roles = rolesOf(res), role = myRole();
    const st = e.st || {}, why = (res && e.why) || {};
    const meta = [longDates(e), e.venue, e.free ? "бесплатное" : "платное"].filter(Boolean).map(esc).join(" · ");
    const at = stamp(e.t);

    const stepsHtml = steps.map(s => {
      const state = st[s.id] || "future";
      const mine = role && role !== NONE && s.who === role;
      let line;
      if (state === "done") line = '<span class="ok">✓ готово</span>';
      else if (state === "wait") {
        const n = s.who ? roles[s.who] : "";
        line = '<span class="wt">ждём' + (n ? ": " + esc(n) : "") + "</span>";
        const w = why[s.id] || [];
        if (w.length) line += '<ul class="why">' + w.map(x => "<li>" + esc(x) + "</li>").join("") + "</ul>";
      } else if (state === "skip") line = '<span class="mute">не нужно: мероприятие бесплатное</span>';
      else line = '<span class="mute">ещё рано</span>';
      return '<li class="step ' + state + (mine ? " mine" : "") + '"><div class="s-title">' + esc(s.title) + "</div>" +
        '<div class="s-state">' + line + "</div></li>";
    }).join("");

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
      fresh = fs === "loading" ? '<span class="mute">читаю документ…</span>' : '<a href="#" data-fresh>обновить сейчас</a>';
      if (fs && fs !== "loading") fresh += ' <span class="err-t">' + (fs === "net" ? "Нет связи с сервером." : "Не удалось прочитать документ.") + "</span>";
    }
    const atParts = [at ? "данные на " + esc(at) : "", fresh].filter(Boolean);
    const atHtml = atParts.length ? '<div class="ev-at">' + atParts.join(" · ") + "</div>" : "";

    app.innerHTML = back +
      '<div class="ev-head"><h1 class="ev-title">' + esc(e.title || "Без названия") + "</h1>" +
      (e.speaker ? '<div class="ev-speaker">' + esc(e.speaker) + "</div>" : "") +
      '<div class="ev-meta">' + meta + "</div>" +
      atHtml + "</div>" +
      '<div class="ev-cols"><ol class="steps">' + stepsHtml + "</ol>" +
      '<div class="links"><ul>' + links + "</ul></div></div>";
    const fl = app.querySelector("[data-fresh]");
    if (fl) fl.addEventListener("click", ev => { ev.preventDefault(); freshCard(d); });
  }

  /* ---------------- start ---------------- */

  function onRoute() {
    const r = route();
    if (token && !fatal) {
      if (r.name === "event") fetchCard(r.d);
      else if (Date.now() - listAt > LIST_STALE_MS) refreshList();
    }
    render();
    window.scrollTo(0, 0);
  }

  function start() {
    token = takeToken();
    window.addEventListener("hashchange", onRoute);
    render();
    if (!token) return;
    const r = route();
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
