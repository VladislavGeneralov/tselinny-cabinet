// Events cabinet, stage 1: view (process/PRODUCT_PROPOSAL.md §2Б + Vlad's decisions); stage 2 (18.12): the doc buttons.
// A button press goes to the LIVE events web app (LIVE_URL, action «act», PROTOCOL.md) with the card's doc key k —
// the cabinet's own server stays read-only; after the answer the card is read fresh.
// Routes: #/ list, #/e/<docId> event, #/who «Кто вы?». Token from #t= → localStorage once the server accepts it
// (a ?t= in the query is only wiped from the address, never used: the query reaches the page host's logs — review 22.12 Н13).
// Review 22.12 (process/REVIEW_2026-12-22.md): Н1 «данные на» = the server's last timer pass + a red line when old,
// Н3/У9 act timeout 180 s, «no network» ≠ «no answer», re-read later; Н9/Н11 card reads in order; У1–У15 below.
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
  const TL_STEP = "transl";                // «Тексты переведены»: «Скопировать ссылку для переводчика» (step 3)
  const SPEAKER_FORM_URL = "https://vladislavgeneralov.github.io/tselinny-speaker-form/"; // «Скопировать ссылку на анкету спикера» (Vlad 28.12)
  const SIGNAGE_URL = "https://docs.google.com/spreadsheets/d/1gkLKcoH0xOAZdtGQef567RFElbLpxQkmLTnVsKOKRkc/edit?gid=0"; // digital signage widget sheet, second to last (Vlad 28.12)
  const CALENDAR_URL = "https://docs.google.com/spreadsheets/d/1X6cM7LNa1t0gMz4S05mN-AHgTtvXP5JMn4VQMjGfHd0/edit?gid=763117181"; // the team's shared calendar, always the last link (Vlad 28.12)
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
  // a doc button: the live script lock (≤ 60 s) + the action + the redraw (Н3: 90 s was shorter than the server's worst case)
  const ACT_TIMEOUT_MS = 180 * 1000;
  const ACT_RECHECK_MS = 45 * 1000;
  const PEND_RECHECK_MS = 7 * 1000;          // a card read right after a save may be older than it (the server reads a doc at most once per 5 s)          // no answer / connection lost: the action may still be running → read the card again
  const REDRAW_RECHECK_MS = 90 * 1000;       // act redrawn:false — the live minute timer draws ПРОГРЕСС → read again
  const STALE_DAY_MS = 45 * 60 * 1000;       // the list's timer pass older than this (08–22 Almaty) → red line (Н1)
  const STALE_NIGHT_MS = 90 * 60 * 1000;     // at night the timer works only every ~25 min
  const ALMATY_MS = 5 * 3600 * 1000;
  const KEEP_PAST_DAYS = 365;                  // older past events are not kept in localStorage (the server still has them)

  // Stage 3 (Vlad 28.12): the WORK fields in the cabinet. Saved on the LIVE web app (action «workSave», PROTOCOL.md) with
  // the card's doc key k; the card brings the values (event.vals, the same wsNorm_ text the server compares «was» with).
  // Labels = the doc's, so the doc and the cabinet speak alike. one = a single line (Enter does nothing); max = counter;
  // drive = Google Drive links, at most N; paid = only for a ticketed event.
  const FIELDS = {
    "title.RU": { label: "Название", one: true },
    "longText.RU": { label: "Длинный текст для сайта и Яндекса" },
    "short300.RU": { label: "Короткий текст для сайта", max: 300 },
    "short500.RU": { label: "Короткий текст для kino.kz и соцсетей", max: 500 },
    sitePhotos: { label: "Сайт: фото", hint: "1–3 ссылки на Google Drive, каждая с новой строки", drive: 3, link: true },
    sitePreview: { label: "Сайт: превью", hint: "1 ссылка на Google Drive", drive: 1, one: true, link: true },
    yandexPhoto: { label: "Яндекс: фото", hint: "горизонтальное, от 1200×800, без надписей и логотипов", drive: 1, one: true, link: true, paid: true },
    designLink: { label: "Дизайн: ссылка на файлы", link: true },
    kinoPosterH: { label: "kino.kz: горизонтальная афиша", hint: "1192×597, ссылка на Google Drive", drive: 1, one: true, link: true, paid: true },
    kinoPosterV: { label: "kino.kz: вертикальная афиша", hint: "1200×1730, ссылка на Google Drive", drive: 1, one: true, link: true, paid: true },
    kinoLink: { label: "Ссылка на kino.kz", one: true, link: true },
    yandexLink: { label: "Ссылка на Яндекс", one: true, link: true },
  };
  const TEXT_KEYS = ["title", "longText", "short300", "short500"];
  const RU4 = TEXT_KEYS.map(k => k + ".RU");
  const TL8 = [].concat(...["EN", "KZ"].map(l => TEXT_KEYS.map(k => k + "." + l)));
  const TEXT12 = RU4.concat(TL8);
  // the fields of a step. Form steps are filled in «Ваш шаг» and shown under the step (with «Изменить») to everyone else;
  // mineOnly = shown only in «Ваш шаг» (Айгерим reads the texts above «Утвердить»); filled = the read view lists only the
  // filled ones («Изменить» opens all). EN / KZ (step 3): anyone may edit, the live workSave writes WORK and TRANSLATE.
  const GROUPS = {
    txtSite: { fields: ["title.RU", "longText.RU", "short300.RU"] },
    txtSoc: { fields: ["short500.RU"] },
    photo: { fields: ["sitePhotos", "sitePreview", "yandexPhoto"], wish: "imageWish" },
    design: { fields: ["designLink", "kinoPosterH", "kinoPosterV"], wish: "posterWish" },
    links: { fields: ["kinoLink", "yandexLink"] },
    transl: { fields: TL8, filled: true },
    ruOk: { fields: RU4, mineOnly: true },
    approved: { fields: TEXT12, mineOnly: true, langs: ["RU", "EN", "KZ"] }, // Айгерим fixes a typo in any language before approving
  };
  const LS_DRAFT = "cab_draft_";             // + docId → { fid: { val, was } } until the doc holds it
  const LINK_RE = /(https?:\/\/|www\.)[^\s,;«»"<>]+/g; // = readWork_ in the live system

  const $ = s => document.querySelector(s);
  const app = $("#app"), meEl = $("#me"), statusEl = $("#status");

  const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) { /* private mode */ } };
  const ssGet = k => { try { return sessionStorage.getItem(k); } catch (e) { return null; } };
  const ssSet = (k, v) => { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch (e) { /* private mode */ } };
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
  const freshP = {};                // d → the running «обновить» read (a doc button waits for it, then reads again: Н9)
  const away = {};                  // d → a link of this card was opened (doc, organiser page…): read fresh on return (У3)
  const stageOpen = {};             // d + ':' + stage index → a folded stage opened on the phone (У10)
  const recheck = {};               // d → timer of a later re-read after a button
  // stage 3: the fields
  const drafts = {};                // d → { fid: { val, was } } (also in localStorage): what was typed and the doc value it replaces
  const pend = {};                  // d → { fid: { val, at } } the doc value after a save, until a card read after `at` comes
  const fWarn = {};                 // d → { fid: [text] } the live server's warnings from the last save of the field
  const editOpen = {};              // d + ':' + group → opened with «Изменить»
  const saveRun = {};               // d → the group being saved
  const saveRes = {};               // d → { gid, ok, … } the last save answer
  const keepMine = {};              // d → { stepId: true } form steps shown in «Ваш шаг»: they stay there once done (this visit)
  const formFids = {};              // d + ':' + group → the fields that form shows (what «Сохранить» sends)
  const pendTry = {};               // d → re-reads asked for while the card is older than a save
  const tlLink = {};                // d → { run, url, ready, copied, manual, err } «Скопировать ссылку для переводчика»
  let deferRender = false;          // a render skipped while a field was focused (patched in place): done on blur
  let flushT = 0, ptrDown = false;
  try { Object.assign(pend, JSON.parse(ssGet("cab_pend") || "{}") || {}); } catch (e) { /* bad JSON: start empty */ }
  const savePend = () => { Object.keys(pend).forEach(d => { if (!Object.keys(pend[d] || {}).length) delete pend[d]; }); ssSet("cab_pend", Object.keys(pend).length ? JSON.stringify(pend) : null); };

  try { data = JSON.parse(lsGet(LS.list) || "null"); } catch (e) { data = null; }

  /* ---------------- token ---------------- */

  function takeToken() {
    let t = null;
    const q = new URLSearchParams(location.search);
    const inQuery = q.has("t");
    q.delete("t"); // never taken from the query (Н13), only wiped from the address
    let hash = location.hash;
    const m = /^#\/?t=([^&]*)/.exec(hash);
    const dec = s => { try { return decodeURIComponent(s); } catch (e) { return s; } };
    if (m) { t = dec(m[1]); hash = "#/"; }
    else {
      const m2 = /[?&]t=([^&]*)/.exec(hash);
      if (m2) { t = dec(m2[1]); hash = hash.replace(/[?&]t=[^&]*/, ""); }
    }
    if (t || inQuery) {
      const qs = q.toString();
      history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + (hash || "#/"));
      if (t && t !== lsGet(LS.t)) { pending = t; return t; }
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
      // our own timer fired (30 s; an act: 180 s) → «no answer»; anything else → the connection failed (У9)
      throw fail(e && e.name === "AbortError" ? "timeout" : "net");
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

  // A card answer replaces the shown one only if it isn't older (Н11: a slow cached read finishing after «обновить»
  // would put the old states back). t = when the server read the doc.
  function takeCard(d, res) {
    const cur = cards[d] && cards[d].event, neu = res && res.event;
    if (cur && neu && (neu.t || 0) < (cur.t || 0)) return false;
    cards[d] = res;
    cardAt[d] = Date.now();
    syncRow(res);
    pendCheck(d);
    return true;
  }
  // a save is newer than the card on screen (the card was read before it landed): read again a bit later, up to 3 times
  function pendCheck(d) {
    const e = cards[d] && cards[d].event, P = pend[d];
    if (!e || !P || recheck[d]) return;
    if (!Object.keys(P).some(f => P[f].at > (e.t || 0))) { pendTry[d] = 0; return; }
    if ((pendTry[d] || 0) >= 3) return;
    pendTry[d] = (pendTry[d] || 0) + 1;
    readLater(d, PEND_RECHECK_MS);
  }

  async function fetchCard(d) {
    if (cardState[d] === "loading" || fatal) return;
    const t0 = Date.now();
    cardState[d] = "loading"; cardErr[d] = null; render();
    try {
      takeCard(d, await call("cabCard", { d }));
      cardState[d] = "idle";
    } catch (e) {
      // a fresher card came meanwhile («обновить», a button): this failure says nothing about it
      if (!onFatal(e) && (cardAt[d] || 0) > t0) cardState[d] = "idle";
      else { cardState[d] = "error"; cardErr[d] = e.kind; }
    }
    render();
  }

  // «обновить сейчас»: the server re-reads the doc (4–7 s); old data stays on screen meanwhile.
  // afterAct: right after a doc button — if a read is already running, wait for it and read AGAIN (Н9: that read may
  // have started before the button changed the doc).
  function freshCard(d, keepRes, afterAct) {
    if (fatal) return Promise.resolve();
    if (freshP[d]) return afterAct ? freshP[d].then(() => freshCard(d, keepRes, afterAct)) : freshP[d];
    if (!keepRes) actRes[d] = null;
    freshState[d] = "loading"; render();
    freshP[d] = (async () => {
      try {
        takeCard(d, await call("cabCard", afterAct ? { d, fresh: true, after: "act" } : { d, fresh: true }));
        freshState[d] = null;
      } catch (e) {
        freshState[d] = e.kind;
        onFatal(e);
      }
      render();
    })().finally(() => { freshP[d] = null; });
    return freshP[d];
  }

  // a later re-read of the card after a button (only while that card is on screen)
  function readLater(d, ms) {
    clearTimeout(recheck[d]);
    recheck[d] = setTimeout(() => {
      recheck[d] = 0;
      const r = route();
      if (r.name === "event" && r.d === d && document.visibilityState !== "hidden") freshCard(d, true, true);
    }, ms);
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
    if (r.error === "net" && offline()) r.offline = true; // never reached the server: nothing ran
    // the doc may still change: no answer / a lost connection (the action may still be running, Н3), or the live
    // system left the ПРОГРЕСС redraw to its minute timer (redrawn:false, Н2)
    const later = !r.ok && (r.error === "timeout" || (r.error === "net" && !r.offline)) ? ACT_RECHECK_MS
      : r.ok && r.redrawn === false ? REDRAW_RECHECK_MS : 0;
    if (later) r.later = true;
    actRun[d] = null;
    actRes[d] = Object.assign({ a, mine: !!mine }, r);
    render();
    await freshCard(d, true, true); // after:'act' — read even if «обновить» was pressed < 20 s ago; also after an error: the doc may have changed (a timeout while it still ran)
    if (actRes[d] && actRes[d].a === a) { actRes[d].after = true; render(); }
    if (later) readLater(d, later);
  }

  const offline = () => typeof navigator !== "undefined" && navigator.onLine === false;

  // Keep the cached list row in step with a fresher card.
  function syncRow(res) {
    if (!data || !data.events || !res.event) return;
    const row = data.events.find(x => x.d === res.event.d);
    if (!row) return;
    ["title", "speaker", "dates", "last", "venue", "free", "st", "fin", "t", "docUrl", "dept", "deptText"].forEach(k => {
      if (k in res.event) row[k] = res.event[k];
    });
    if (res.event.archived) row.archived = true; else delete row.archived; // a card without the flag = not archived (any more)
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

  // The live system's texts are written for the doc (tab names, button labels in capitals): in the cabinet they get the
  // cabinet's words (У8). File names («САЙТ — ….docx») are left as they are.
  const HUMAN = [
    [/«ЗАПУСТИТЬ В РАБОТУ»|«В работу»/g, "«Запустить в работу»"],
    [/«УТВЕРДИТЬ К ПУБЛИКАЦИИ»/g, "«Утвердить к публикации»"],
    [/«УТВЕРДИТЬ ТЕКСТЫ НА РУССКОМ ЯЗЫКЕ»/g, "«Утвердить тексты на русском языке»"],
    [/^Вкладка пустая: сначала/, "Шаблон ещё пустой: сначала"],
    [/в ORG «РАСПИСАНИЕ»/gi, "в расписании заявки"],
    [/в РАСПИСАНИИ/g, "в расписании заявки"],
    [/РАСПИСАНИ([ЕИЯ])/g, "расписани$1"],
    [/TECH обновлён/g, "данные для техотдела обновлены"],
    [/в WORK \(RU\)/g, "в текстах на русском языке"],
    [/в WORK/g, "в «Тексты и картинки»"],
    [/в ORG/g, "в заявке"],
  ];
  const human = t => HUMAN.reduce((x, r) => x.replace(r[0], r[1]), String(t == null ? "" : t));
  const lowFirst = t => t && !/^.[A-ZА-ЯЁ]/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t;

  // where a refusal is fixed (У8): the doc for «в работу» (its first tab is the request), WORK for the rest
  function fixLink(x, e) {
    if (x.a === "orgToWork") return e.docUrl ? ["Открыть заявку в документе", e.docUrl] : null;
    return e.workUrl ? ["Открыть «Тексты и картинки»", e.workUrl] : null;
  }

  const linkA = l => '<a href="' + esc(l[1]) + '" target="_blank" rel="noopener" data-away>' + esc(l[0]) + "</a>";

  function actResHtml(r, x, e, steps, roles) {
    const list = (r.links || []).slice();
    const fix = (r.error === "blocked" || r.error === "server") && fixLink(x, e);
    if (fix && !list.some(l => l[1] === fix[1])) list.push(fix);
    const linksHtml = list.length ? '<div class="a-links">' + list.map(linkA).join("") + "</div>" : "";
    if (r.ok) {
      const next = r.after ? nextText(x.step, e, steps, roles) : "";
      const lines = (r.lines || []).map(human);
      if (r.later) lines.push("Схема обновится через пару минут.");
      const more = lines.length ? '<div class="a-more">' + lines.map(esc).join("<br>") + "</div>" : "";
      return '<div class="a-res" role="status">' + esc(human(r.msg)) + (next ? " " + esc(next) : "") + more + linksHtml + "</div>";
    }
    let t;
    if (r.error === "blocked") {
      const bl = (r.blockers || []).map(human);
      t = esc(x.title + " пока нельзя.") + (bl.length
        ? " Не хватает:<ul>" + bl.map(b => "<li>" + esc(b) + "</li>").join("") + "</ul>" : " " + esc(human(r.msg || "")));
    } else if (r.error === "busy") t = esc(human(r.msg) || "Действие уже выполняется — подождите.");
    // Н10: the cabinet's front came out before the live system knows «act» → not «the link is wrong»
    else if (r.error === "invalid" && (r.fields || []).indexOf("action") >= 0) t = esc("Кнопка пока только в документе.");
    else if (r.error === "invalid") t = esc((r.msg || "Ссылка на действие не подошла.") + " Обновите страницу.");
    else if (r.error === "server") t = esc("Не получилось" + (r.msg ? ": " + lowFirst(human(r.msg)).replace(/\.?$/, ".") : "."));
    else if (r.error === "timeout") t = esc("Нет ответа — проверим через минуту.");
    else if (r.error === "net" && r.offline) t = esc("Нет интернета — не отправлено.");
    else if (r.error === "net") t = esc("Связь прервалась — проверим через минуту.");
    else t = esc(errText(r.error));
    return '<div class="a-res err-r" role="alert">' + t + linksHtml + "</div>";
  }

  // the note under a button: blocked → why; done → pressing again is only for a change (У6)
  function actNote(x, e, steps, roles) {
    if (x.dirty) return "сначала сохраните правки текстов.";
    if (x.state === "blocked") { const n = needsText(x, e, steps, roles); return "пока нельзя" + (n ? ". Ждём: " + n : "."); }
    if (x.state === "done") return /^docx_/.test(x.a) ? "уже скачано." : "уже сделано.";
    return "";
  }

  // One cluster of buttons (all the same size, one line); main = the first one is the white main button of the screen;
  // inMine = the cluster stands in «Ваш шаг» (its answer is shown there).
  function actsHtml(list, d, e, steps, roles, main, inMine) {
    if (!list.length) return "";
    // stage 3: approving while texts are typed but not saved would approve the old ones
    const unsaved = TEXT12.some(f => isDirty(d, f));
    list = list.map(x => unsaved && (x.a === "ruOk" || x.a === "inWork") && x.state !== "blocked" ? Object.assign({}, x, { state: "blocked", dirty: true }) : x);
    const run = actRun[d], res = actRes[d];
    const btns = list.map((x, i) => {
      const blocked = x.state === "blocked";
      const label = run === x.a ? "Выполняется…" : x.title;
      return '<button class="btn act' + (main && i === 0 ? " main" : "") + (blocked ? " blocked" : "") + (x.state === "done" ? " done" : "") +
        '" data-act="' + esc(x.a) + '" title="' + esc(x.title) + '"' + (blocked || run ? " disabled" : "") + ">" + esc(label) + "</button>";
    }).join("");
    // the note next to a grey / done button; one line for the cluster when every button has the same one
    const notes = list.map(x => actNote(x, e, steps, roles));
    const one = notes.every(t => t === notes[0]);
    const why = (one ? [notes[0] ? cap(notes[0]) : ""] : notes.map((t, i) => t ? list[i].title + ": " + t : ""))
      .filter(Boolean).map(t => '<div class="a-why">' + esc(t) + "</div>").join("");
    // the answer stands under the button that was pressed: «Ваш шаг» (res.mine) or the stage
    const mineRes = res && !!res.mine === !!inMine && list.find(x => x.a === res.a);
    return '<div class="lv" data-live="a-' + (inMine ? "m-" : "s-") + esc(list.map(x => x.a).join(".")) + '"><div class="acts' + (inMine ? " acts-main" : "") + '">' + btns + "</div>" + why +
      (mineRes ? actResHtml(res, mineRes, e, steps, roles) : "") + "</div>";
  }

  // У1: a step without a doc button still says where to do it — its page / tab as the button of «Ваш шаг»
  const STEP_LINK = {
    org: ["orgUrl", "Открыть страницу организатора"],
    txtSite: ["workUrl", "Открыть «Тексты и картинки»"], txtSoc: ["workUrl", "Открыть «Тексты и картинки»"],
    design: ["workUrl", "Открыть «Тексты и картинки»"], transl: ["workUrl", "Открыть «Тексты и картинки»"],
    links: ["workUrl", "Открыть «Тексты и картинки»"],
    photo: ["photosUrl", "Открыть папку «Фото»"],
  };
  function stepLink(s, e) {
    const l = STEP_LINK[s.id];
    if (!l) return null;
    if (e[l[0]]) return [l[1], e[l[0]]];
    return s.id === "photo" && e.workUrl ? ["Открыть «Тексты и картинки»", e.workUrl] : null;
  }

  /* ---------------- WORK fields (stage 3) ---------------- */

  // = wsNorm_ (apps-script/fields.gs): what the card holds and what the live server compares «was» with
  const norm = s => String(s == null ? "" : s).replace(/\r\n?|\u000b/g, "\n").split("\n").map(l => l.replace(/\s+$/, "")).join("\n").trim();

  function draftsOf(d) {
    if (!drafts[d]) {
      try { drafts[d] = JSON.parse(lsGet(LS_DRAFT + d) || "{}") || {}; } catch (e) { drafts[d] = {}; }
      if (typeof drafts[d] !== "object" || Array.isArray(drafts[d])) drafts[d] = {};
    }
    return drafts[d];
  }
  function saveDrafts(d) { const o = draftsOf(d); lsSet(LS_DRAFT + d, Object.keys(o).length ? JSON.stringify(o) : null); }

  // the doc's value: the card's, or what a save just put there (until a card read after the save comes)
  function curVal(d, e, fid) {
    const p = pend[d] && pend[d][fid];
    if (p) { if ((e.t || 0) < p.at) return p.val; delete pend[d][fid]; savePend(); }
    const v = e.vals && e.vals[fid];
    return v == null ? "" : String(v);
  }
  const hasField = (e, fid) => !!e.vals && e.vals[fid] != null;
  const isDirty = (d, fid) => { const dr = draftsOf(d)[fid]; return !!dr && norm(dr.val) !== dr.was; };
  // the doc holds neither what I started from nor what I typed → someone changed it meanwhile (the doc value, else null)
  function conflictOf(d, e, fid) {
    const dr = draftsOf(d)[fid];
    if (!dr) return null;
    const cur = curVal(d, e, fid);
    return cur !== dr.was && cur !== norm(dr.val) ? cur : null;
  }
  // drafts the doc already holds (saved, or typed the same in the doc) or that change nothing are dropped
  // the field being typed in (its raw value stays as typed: a trailing space / Enter is not eaten)
  function focusedField() {
    const a = document.activeElement;
    return a && a.tagName === "TEXTAREA" && a.hasAttribute("data-fid") && app.contains(a) ? a : null;
  }
  function tidyDrafts(d, e) {
    const o = draftsOf(d), ft = focusedField(), skip = ft && ft.getAttribute("data-d") === d ? ft.getAttribute("data-fid") : null;
    let n = 0;
    Object.keys(o).forEach(fid => {
      const dr = o[fid];
      if (fid === skip && dr && typeof dr.was === "string") return;
      if (!dr || typeof dr.was !== "string" || norm(dr.val) === dr.was || (hasField(e, fid) && curVal(d, e, fid) === norm(dr.val))) { delete o[fid]; n++; }
    });
    if (n) saveDrafts(d);
  }
  const groupFids = (gid, e) => (GROUPS[gid] ? GROUPS[gid].fields : []).filter(f => hasField(e, f) && !(FIELDS[f] && FIELDS[f].paid && e.free));
  // EN / KZ texts take the RU field's rules (counter, one line): validateWork_ checks every language the same way
  const fieldDef = fid => FIELDS[fid] || (/\.(EN|KZ)$/.test(fid) && FIELDS[fid.slice(0, -3) + ".RU"]) || {};
  const labelOf = fid => { const p = fid.split("."); return (FIELDS[p[0] + (p[1] ? ".RU" : "")] || { label: fid }).label; };
  const langOf = fid => (/\.(EN|KZ)$/.test(fid) ? " (" + fid.slice(-2) + ")" : "");
  const fidOf = x => x.key + (x.lang ? "." + x.lang : "");

  // what the live server will warn about too (apps-script/worksave.gs wsWarns_, the same words); never blocks saving
  function clientWarns(fid, val) {
    const F = fieldDef(fid), v = norm(val), out = [];
    if (!v) return out;
    if (F.max && v.length > F.max) out.push(v.length + " знаков — больше " + F.max + ".");
    if (F.drive) {
      const found = (v.match(LINK_RE) || []).map(u => u.replace(/[.)\]]+$/, ""));
      const links = found.length ? found : [v];
      if (links.length > F.drive) out.push("Не больше " + F.drive + (F.drive === 1 ? " ссылки." : " ссылок."));
      links.forEach(u => { if (!/google\.com/.test(u) || !(/\/d\/[-\w]{20,}/.test(u) || /[?&]id=[-\w]{20,}/.test(u))) out.push("Не ссылка на Google Drive: " + u); });
    }
    return out;
  }
  function warnsHtml(d, fid, val) {
    const all = clientWarns(fid, val);
    ((fWarn[d] || {})[fid] || []).forEach(t => { if (all.indexOf(t) < 0) all.push(t); });
    return all.map(t => '<div class="f-warn">' + esc(t) + "</div>").join("");
  }
  const countText = (val, max) => norm(val).length + " / " + max;

  // a value as text: line breaks kept, http(s) links clickable
  function valHtml(v) {
    if (!v) return '<span class="v-empty">—</span>';
    const re = /https?:\/\/[^\s<>"«»]+/g;
    let out = "", i = 0, m;
    while ((m = re.exec(v))) {
      out += esc(v.slice(i, m.index)) + '<a href="' + esc(m[0]) + '" target="_blank" rel="noopener">' + esc(m[0]) + "</a>";
      i = m.index + m[0].length;
    }
    return out + esc(v.slice(i));
  }

  function fieldHtml(d, e, gid, fid) {
    const F = fieldDef(fid), dr = draftsOf(d)[fid];
    const val = dr ? String(dr.val) : curVal(d, e, fid);
    const id = "f-" + gid + "-" + fid.replace(".", "-");
    const count = F.max ? '<span class="f-count' + (norm(val).length > F.max ? " over" : "") + '" data-count>' + esc(countText(val, F.max)) + "</span>" : "";
    const conf = conflictOf(d, e, fid);
    return '<div class="f" data-g="' + esc(gid) + '" data-box="' + esc(fid) + '"><div class="f-head"><label class="f-label" for="' + esc(id) + '">' + esc(labelOf(fid) + langOf(fid)) + "</label>" + count + "</div>" +
      (F.hint ? '<div class="f-hint">' + esc(F.hint) + "</div>" : "") +
      // the newline right after <textarea> is dropped by the parser — so a value starting with one survives
      // data-was: the doc value the field shows — what a draft starts from even if a card read came meanwhile (no re-render while typing)
      '<textarea id="' + esc(id) + '" class="f-in" rows="1" data-d="' + esc(d) + '" data-g="' + esc(gid) + '" data-fid="' + esc(fid) + '" data-was="' + esc(dr ? dr.was : val) + '"' + (F.one ? " data-one" : "") +
      (F.link ? ' spellcheck="false"' : "") + ">\n" + esc(val) + "</textarea>" +
      '<div data-warns data-live="w-' + esc(id) + '">' + warnsHtml(d, fid, val) + "</div>" +
      '<div class="lv" data-live="c-' + esc(id) + '">' + (conf === null ? "" : '<div class="f-conf"><div class="f-conf-t">' + (conf ? "В документе уже другое:" : "В документе это поле уже очистили.") + "</div>" +
        (conf ? '<div class="f-conf-v">' + valHtml(conf) + "</div>" : "") +
        '<div class="acts"><button type="button" class="btn act" data-keep="' + esc(fid) + '">Оставить из документа</button>' +
        '<button type="button" class="btn act" data-mine="' + esc(fid) + '">Записать моё</button></div></div>') + "</div></div>";
  }

  // the wish of the organising department above the photo / poster fields (read only: «ЗАПУСТИТЬ В РАБОТУ» copies it from ORG)
  function wishHtml(gid, e) {
    const w = GROUPS[gid] && GROUPS[gid].wish, v = w && e.vals && e.vals[w];
    return v ? '<div class="f-wish"><div class="v-label">Пожелания отдела-организатора</div><div class="v-val">' + valHtml(v) + "</div></div>" : "";
  }

  // «Сохранить» (+ links, «Отменить»), the note «не сохранено», the answer. main = the white main button of the screen.
  function saveBarHtml(d, e, gid, fids, main, links, cancel, steps, roles) {
    formFids[d + ":" + gid] = fids;
    const run = saveRun[d] === gid, dirty = fids.some(f => isDirty(d, f));
    const btn = '<button type="button" class="btn act' + (main ? " main" : "") + '" data-save="' + esc(gid) + '"' + (saveRun[d] || !dirty ? " disabled" : "") + ">" +
      (run ? "Сохраняю…" : "Сохранить") + "</button>";
    const extra = (links || []).map(l => '<a class="linkbtn" href="' + esc(l[1]) + '" target="_blank" rel="noopener" data-away>' + esc(l[0]) + "</a>").join("") +
      (cancel ? '<button type="button" class="linkbtn" data-cancel="' + esc(gid) + '">Отменить</button>' : "");
    const note = dirty && !run ? '<span class="fg-note">Не сохранено в документе.</span>' : "";
    const r = saveRes[d];
    return '<div class="lv" data-live="bar-' + esc(gid) + '"><div class="fg-bar"><div class="acts' + (main ? " acts-main" : "") + '">' + btn + "</div>" + extra + note + "</div>" +
      (r && r.gid === gid ? saveResHtml(d, e, r, steps, roles) : "") + "</div>";
  }

  function saveResHtml(d, e, r, steps, roles) {
    if (r.ok) {
      const conf = (r.conflicts || []).length, saved = (r.saved || []).length;
      let t = conf && !saved ? "Не сохранено: в документе уже другое — выберите ниже." : conf ? "Сохранено, кроме полей ниже: в документе уже другое." : "Сохранено в документе.";
      // steps this save turned green → who is next (as after a doc button)
      if (r.after && !conf) {
        const next = [];
        (r.steps || []).forEach(id => {
          if ((r.prevSt || {})[id] === "done" || (e.st || {})[id] !== "done") return;
          const n = nextText(id, e, steps, roles);
          if (n && next.indexOf(n) < 0) next.push(n);
        });
        if (next.length) t += " " + next.join(" ");
      }
      // «тексты уже утверждены — предупредите Айгерим»: not to Айгерим herself
      const more = (r.warns || []).filter(x => !x.key && !(x.code === "ruOk" && myRole() === "ROLE_APPROVE")).map(x => String(x.msg));
      return '<div class="a-res" role="status">' + esc(t) + (more.length ? '<div class="a-warn">' + more.map(esc).join("<br>") + "</div>" : "") + "</div>";
    }
    const f = r.fields || [];
    const t = r.error === "busy" ? r.msg || "Документ как раз сохраняется — подождите."
      : r.error === "invalid" && f.indexOf("action") >= 0 ? "Поля пока только в документе." // the live system without workSave yet
      : r.error === "invalid" && f.indexOf("k") >= 0 ? (r.msg || "Ссылка не подошла.") + " Обновите страницу."
      : r.error === "invalid" ? r.msg || "Не сохранено."
      : r.error === "server" ? "Не получилось" + (r.msg ? ": " + lowFirst(human(r.msg)).replace(/\.?$/, ".") : ".")
      : r.error === "timeout" ? "Нет ответа — проверим через минуту."
      : r.error === "net" && r.offline ? "Нет интернета — не сохранено."
      : r.error === "net" ? "Связь прервалась — проверим через минуту."
      : errText(r.error);
    return '<div class="a-res err-r" role="alert">' + esc(t) + "</div>";
  }

  /* ---------------- the translator's link (stage 3 step 3) ---------------- */

  // «Скопировать ссылку для переводчика»: the card's translateUrl, or (an old doc without the tab) the LIVE web app makes
  // the tab first (translateLink, 5–10 s). After such a wait the browser may refuse the clipboard → «Ссылка готова —
  // скопировать», the next click copies. main = the white main button of the screen (Айгерим's «Ваш шаг»).
  function tlHtml(d, e, main, place) {
    const T = tlLink[d] || {}, url = T.url || e.translateUrl;
    const label = T.run ? "Готовлю ссылку…" : T.copied ? "Скопировано" : T.ready ? "Ссылка готова — скопировать" : main ? "Скопировать ссылку" : "Скопировать ссылку для переводчика"; // in «Ваш шаг» the heading says whose link (fits 390 px)
    const note = (e.st || {}).ruOk !== "done" ? '<div class="a-why">Тексты на русском языке ещё не утверждены.</div>' : "";
    const manual = T.manual && url ? '<div class="a-res">Не скопировалось — ссылка: <a href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(url) + "</a></div>" : "";
    const err = T.err ? '<div class="a-res err-r" role="alert">' + esc(T.err) + "</div>" : "";
    return '<div class="lv" data-live="tl-' + place + '"><div class="acts' + (place === "m" ? " acts-main" : "") + '"><button type="button" class="btn act' + (main ? " main" : "") +
      '" data-tl' + (T.run ? " disabled" : "") + ">" + esc(label) + "</button></div>" + note + manual + err + "</div>";
  }

  const tlErr = r => r.error === "busy" ? r.msg || "Ссылка как раз готовится — подождите."
    : r.error === "invalid" && (r.fields || []).indexOf("action") >= 0 ? "Сервер ещё не обновлён — попробуйте позже." // the live system without translateLink
    : r.error === "invalid" ? (r.msg || "Ссылка не подошла.") + " Обновите страницу."
    : r.error === "server" ? "Не получилось" + (r.msg ? ": " + lowFirst(human(r.msg)).replace(/\.?$/, ".") : ".")
    : r.error === "timeout" ? "Нет ответа — попробуйте ещё раз."
    : r.error === "net" && r.offline ? "Нет интернета — не отправлено."
    : r.error === "net" ? "Связь прервалась — попробуйте ещё раз."
    : errText(r.error);

  async function tlCopy(d) {
    const res = cards[d], e = res && res.event;
    const T = tlLink[d] || (tlLink[d] = {});
    if (!e || T.run || fatal) return;
    const done = ok => {
      T.ready = false; T.copied = ok; T.manual = !ok;
      render();
      if (ok) setTimeout(() => { T.copied = false; render(); }, 2000);
    };
    const url = T.url || e.translateUrl;
    if (url) { T.err = null; done(await clip(url)); return; }
    if (!e.k) return;
    T.run = true; T.err = null; T.manual = false;
    render();
    let r;
    try {
      r = await post({ v: 1, action: "translateLink", d, k: e.k }, LIVE_URL, ACT_TIMEOUT_MS);
      if (!r || typeof r !== "object") r = { ok: false, error: "html" };
    } catch (err) {
      r = { ok: false, error: err && err.kind ? err.kind : "net" };
    }
    if (r.error === "net" && offline()) r.offline = true;
    T.run = false;
    if (r.ok && r.url) {
      T.url = String(r.url);
      if (await clip(T.url)) done(true);
      else { T.ready = true; render(); } // the click is too old for the clipboard now: one more click
      if (r.created) freshCard(d, true, true); // the card learns translateUrl
      return;
    }
    T.err = tlErr(r);
    render();
  }

  // read view: label + value; langs → a grid RU | EN | KZ (Айгерим before «Утвердить к публикации»)
  function readHtml(d, e, gid, fids, edit, langs) {
    const btn = edit ? '<button type="button" class="linkbtn v-edit" data-edit="' + esc(gid) + '">Изменить</button>' : "";
    if (langs) {
      const keys = TEXT_KEYS.filter(k => hasField(e, k + ".RU"));
      return '<div class="vgrid"><span></span>' + langs.map(l => '<span class="vg-h">' + l + (l === "RU" ? btn : "") + "</span>").join("") +
        keys.map(k => '<span class="v-label">' + esc(labelOf(k + ".RU")) + "</span>" +
          langs.map(l => '<div class="v-val" data-lang="' + l + '">' + valHtml(curVal(d, e, k + "." + l)) + "</div>").join("")).join("") + "</div>";
    }
    return fids.map(fid => '<div class="v"><div class="v-label">' + esc(labelOf(fid) + langOf(fid)) + "</div>" +
      '<div class="v-val">' + valHtml(curVal(d, e, fid)) + "</div></div>").join("") + btn;
  }

  // a group opened with «Изменить» (or holding a draft not shown elsewhere): the form in place, a black «Сохранить»
  function editHtml(d, e, gid, fids, shown, steps, roles) {
    fids.forEach(f => { shown[f] = true; });
    return '<div class="fg">' + fids.map(f => fieldHtml(d, e, gid, f)).join("") +
      saveBarHtml(d, e, gid, fids, false, null, true, steps, roles) + "</div>";
  }
  const groupOpen = (d, gid, fids, shown) => !!editOpen[d + ":" + gid] || fids.some(f => !shown[f] && draftsOf(d)[f]);

  async function saveGroup(d, gid, only) {
    const res = cards[d], e = res && res.event;
    if (saveRun[d] || fatal || !e || !e.k) return;
    const fids = only || (formFids[d + ":" + gid] || []).filter(f => isDirty(d, f));
    const o = draftsOf(d);
    const fields = fids.filter(f => o[f]).map(fid => {
      const p = fid.split("."), f = { key: p[0], was: o[fid].was, val: norm(o[fid].val) };
      if (p[1]) f.lang = p[1];
      return f;
    });
    if (!fields.length) return;
    // the steps whose fields go out (for «Дальше — …» once they turn green)
    const stepIds = Object.keys(GROUPS).filter(id => !GROUPS[id].mineOnly && !GROUPS[id].ro && GROUPS[id].fields.some(f => fids.indexOf(f) >= 0));
    const prevSt = Object.assign({}, e.st || {});
    saveRun[d] = gid; saveRes[d] = null; pendTry[d] = 0; render();
    let r;
    try {
      r = await post({ v: 1, action: "workSave", d, k: e.k, fields }, LIVE_URL, ACT_TIMEOUT_MS);
      if (!r || typeof r !== "object") r = { ok: false, error: "html" };
    } catch (err) {
      r = { ok: false, error: err && err.kind ? err.kind : "net" };
    }
    if (r.error === "net" && offline()) r.offline = true; // never reached the server: the draft stays, nothing to re-read
    const later = !r.ok && (r.error === "timeout" || (r.error === "net" && !r.offline)); // it may still have been saved
    if (r.ok) applySave(d, fields, r);
    saveRun[d] = null;
    saveRes[d] = Object.assign({ gid, prevSt, steps: stepIds }, r);
    render();
    await freshCard(d, true, true); // after:'act' — the doc is read now even within the 20 s
    if (saveRes[d] && saveRes[d].gid === gid) { saveRes[d].after = true; render(); }
    if (later) readLater(d, ACT_RECHECK_MS);
    else pendCheck(d); // the read after the save may have come from before it (5 s gap): again in a few seconds
  }

  function applySave(d, fields, r) {
    const at = Number(r.at) || Date.now();
    const P = pend[d] || (pend[d] = {}), W = fWarn[d] || (fWarn[d] = {}), o = draftsOf(d);
    fields.forEach(f => { delete W[fidOf(f)]; });
    (r.saved || []).forEach(x => {
      const fid = fidOf(x), f = fields.find(y => fidOf(y) === fid);
      if (!f) return;
      P[fid] = { val: f.val, at };
      const dr = o[fid];
      if (dr) { if (norm(dr.val) === f.val) delete o[fid]; else dr.was = f.val; } // typed on while it was saving: still a draft
      app.querySelectorAll("textarea[data-fid]").forEach(t => { if (t.getAttribute("data-fid") === fid && t.getAttribute("data-d") === d) t.setAttribute("data-was", f.val); });
    });
    (r.conflicts || []).forEach(x => { P[fidOf(x)] = { val: norm(x.now), at }; }); // the doc value, shown at once
    (r.warns || []).forEach(x => { if (x.key) { const fid = fidOf(x); (W[fid] = W[fid] || []).push(String(x.msg)); } });
    saveDrafts(d);
    savePend();
  }

  const grow = t => { t.style.height = "auto"; t.style.height = (t.scrollHeight + 2) + "px"; };

  function onFieldInput(d, t) {
    const res = cards[d], e = res && res.event;
    if (!e) return;
    const fid = t.getAttribute("data-fid"), F = fieldDef(fid);
    if (F.one && /[\r\n]/.test(t.value)) t.value = t.value.replace(/\s*[\r\n]+\s*/g, " "); // a pasted line break in a one-line field
    const o = draftsOf(d), sig = () => Object.keys(o).filter(f => isDirty(d, f)).sort().join();
    const before = sig();
    // raw value kept while typing (norm only decides «changed»); a draft that changes nothing goes on blur
    if (!o[fid]) o[fid] = { was: t.hasAttribute("data-was") ? norm(t.getAttribute("data-was")) : curVal(d, e, fid), val: t.value }; else o[fid].val = t.value;
    if (fWarn[d]) delete fWarn[d][fid]; // the server's warnings were about the old value
    saveDrafts(d);
    grow(t);
    const box = t.closest(".f");
    const c = box && box.querySelector("[data-count]");
    if (c) { c.textContent = countText(t.value, F.max); c.classList.toggle("over", norm(t.value).length > F.max); }
    const w = box && box.querySelector("[data-warns]");
    if (w) w.innerHTML = warnsHtml(d, fid, t.value);
    if (sig() !== before) render(); // «Сохранить» / «Не сохранено» / «Утвердить» change: updated in place (renderEvent → patchLive)
  }

  function onFieldBlur(d, t) {
    const fid = t.getAttribute("data-fid"), o = draftsOf(d);
    if (o[fid] && !isDirty(d, fid)) { delete o[fid]; saveDrafts(d); }
    if (deferRender) flushLater();
  }
  // the render skipped while typing, once the focus left the fields — not in the middle of a tap (its click comes first)
  function flushLater() {
    clearTimeout(flushT);
    flushT = setTimeout(function go() {
      if (!deferRender || focusedField()) return; // moved to another field: its blur comes later
      if (ptrDown) { flushT = setTimeout(go, 150); return; }
      render();
    }, 300);
  }
  document.addEventListener("pointerdown", () => { ptrDown = true; }, true);
  document.addEventListener("pointerup", () => { ptrDown = false; }, true);
  document.addEventListener("pointercancel", () => { ptrDown = false; }, true);
  // a button pressed while a field is focused (iOS may keep it): leave the field, so the full render may run
  const unfocus = () => { const t = focusedField(); if (t) t.blur(); };

  // a render while a field is focused: only the [data-live] parts change (no innerHTML over the field — iOS closes
  // the keyboard, Gboard loses the word being composed); the rest waits for the blur
  function patchLive(d, html) {
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    const old = {};
    app.querySelectorAll("[data-live]").forEach(n => { old[n.getAttribute("data-live")] = n; });
    tpl.content.querySelectorAll("[data-live]").forEach(n => {
      const cur = old[n.getAttribute("data-live")];
      if (!cur || !cur.isConnected || cur.outerHTML === n.outerHTML) return;
      cur.replaceWith(n);
      bindFields(d, n);
    });
  }

  // root: the whole card (full render) or a part replaced in place (patchLive)
  function bindFields(d, root) {
    const full = !root;
    root = root || app;
    const on = (sel, fn) => root.querySelectorAll(sel).forEach(b => b.addEventListener("click", ev => { unfocus(); fn(b, ev); }));
    on("[data-fresh]", (b, ev) => { ev.preventDefault(); freshCard(d); });
    on("[data-act]", (b, ev) => { ev.preventDefault(); runAct(d, b.getAttribute("data-act"), !!b.closest(".ev-mine")); });
    on("[data-seg]", b => {
      const k = d + ":" + b.getAttribute("data-seg");
      stageOpen[k] = !stageOpen[k];
      render();
    });
    // У3: back from the doc / the organiser page → the card is read fresh (wake)
    root.querySelectorAll("a[data-away]").forEach(a => a.addEventListener("click", () => { away[d] = true; }));
    if (full) app.querySelectorAll("textarea[data-fid]").forEach(t => {
      grow(t);
      t.addEventListener("input", () => onFieldInput(d, t));
      t.addEventListener("blur", () => onFieldBlur(d, t));
      if (t.hasAttribute("data-one")) t.addEventListener("keydown", ev => { if (ev.key === "Enter") ev.preventDefault(); });
    });
    on("[data-save]", b => saveGroup(d, b.getAttribute("data-save")));
    on("[data-tl]", () => tlCopy(d));
    on("[data-edit]", b => {
      const gid = b.getAttribute("data-edit");
      editOpen[d + ":" + gid] = true;
      render();
      const t = app.querySelector('textarea[data-g="' + gid + '"]');
      if (t) t.focus();
    });
    on("[data-cancel]", b => {
      const gid = b.getAttribute("data-cancel"), o = draftsOf(d);
      (formFids[d + ":" + gid] || []).forEach(f => { delete o[f]; if (fWarn[d]) delete fWarn[d][f]; });
      saveDrafts(d);
      editOpen[d + ":" + gid] = false;
      if (saveRes[d] && saveRes[d].gid === gid) saveRes[d] = null;
      render();
    });
    // conflict: keep the doc's text (drop mine) / write mine over it (one field, at once)
    on("[data-keep]", b => {
      delete draftsOf(d)[b.getAttribute("data-keep")];
      saveDrafts(d);
      render();
    });
    on("[data-mine]", b => {
      const fid = b.getAttribute("data-mine"), dr = draftsOf(d)[fid], e = cards[d] && cards[d].event;
      if (!dr || !e) return;
      dr.was = curVal(d, e, fid);
      saveDrafts(d);
      saveGroup(d, b.closest(".f").getAttribute("data-g"), [fid]);
    });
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

  const errText = k => k === "net" ? (offline() ? "Нет интернета." : "Нет связи с сервером.")
    : k === "timeout" ? "Сервер не отвечает, повторите."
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
    const keys = ["DEPT_EDU", "DEPT_ART", "ROLE_SMM_PHOTO", "ROLE_TEXTS", "ROLE_DESIGN", "ROLE_APPROVE", "ROLE_MEDIATORS", NONE]; // order in pairs left→right (Vlad 28.12)
    const btn = k => {
      const name = k === NONE ? "👀 Открыть для просмотра" : DEPTS[k] ? DEPT_NAMES[DEPTS[k]] : cap(roles[k] || k);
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

  // Н1: the list is as old as the cabinet's last timer pass, not as the answer. Old → a red line with the reason.
  // The age is counted on the server's clock (now − tickAt) + the time since the answer came: a wrong device clock
  // can't hide it or invent it.
  function staleText(d0) {
    const at = d0 && Number(d0.tickAt), now = d0 && Number(d0.now);
    if (!at || !now) return "";
    const srvNow = now + (listAt ? Date.now() - listAt : 0);
    const h = wall(srvNow).h;
    if (srvNow - at <= (h >= 8 && h < 22 ? STALE_DAY_MS : STALE_NIGHT_MS)) return "";
    // the reason (tickWhy: budget / error) is not shown — the team does not need it (Vlad 28.12); it stays in the data for Vlad
    return "Список устарел (с " + stamp(at) + "). Обновите карточку.";
  }

  /* List */
  function renderList() {
    if (!data) return noData(listState, listErr, refreshList);
    setStatus(listState, listErr, refreshList, stamp(Number(data.tickAt) || data.now));
    const stale = listState !== "loading" && listState !== "error" && staleText(data);
    if (stale) { statusEl.className = "status err"; statusEl.textContent = [notice, stale].filter(Boolean).join(" "); }
    const role = myRole(), steps = stepsOf(), roles = rolesOf();
    const events = data.events || [];
    const canMine = role && role !== NONE;
    if (!filter || (filter === "mine" && !canMine)) filter = canMine ? "mine" : "all";

    const upcoming = events.filter(e => !isPast(e)).sort((a, b) => firstDay(a) < firstDay(b) ? -1 : firstDay(a) > firstDay(b) ? 1 : 0);
    const past = events.filter(isPast).sort((a, b) => lastDay(a) > lastDay(b) ? -1 : lastDay(a) < lastDay(b) ? 1 : 0);
    const mine = upcoming.filter(e => waitsForMe(e, steps, role)); // past / archived events wait for nobody

    const f = (id, label, n) => '<button class="fbtn' + (filter === id ? " on" : "") + '" data-f="' + id + '">' +
      esc(label) + ' <span class="n">' + n + "</span></button>";
    let html = '<div class="listbar"><div class="filters">' +
      (canMine ? f("mine", "Ждут меня", mine.length) : "") +
      f("all", "Предстоящие", upcoming.length) + f("past", "Прошедшие", past.length) + "</div>" +
      '<button type="button" class="fbtn copy" data-copy>Скопировать ссылку на анкету спикера</button></div>';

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
    const cp = app.querySelector("[data-copy]");
    if (cp) cp.addEventListener("click", () => copyText(SPEAKER_FORM_URL, cp));
  }

  // to the clipboard → Promise<bool> (old browsers / a refused clipboard: a hidden textarea + execCommand)
  function clip(text) {
    const old = () => {
      const t = document.createElement("textarea"); t.value = text; t.style.position = "fixed"; t.style.opacity = "0";
      document.body.appendChild(t); t.select(); let ok = false; try { ok = !!document.execCommand("copy"); } catch (e) { ok = false; } t.remove(); return ok;
    };
    if (navigator.clipboard && window.isSecureContext) {
      try { return navigator.clipboard.writeText(text).then(() => true, () => old()); } catch (e) { return Promise.resolve(old()); }
    }
    return Promise.resolve(old());
  }
  // the button says «Скопировано» for 2 s
  function copyText(text, btn) {
    const label = btn.textContent;
    clip(text).then(ok => { btn.textContent = ok ? "Скопировано" : "Не скопировалось — ссылка: " + text; setTimeout(() => { btn.textContent = label; }, ok ? 2000 : 8000); });
  }

  // a waiting name that is me → «… (вы)» (У12: «ждём: <другой отдел>» never told a department it is its step)
  const meMark = (n, isMe) => isMe ? '<b class="me-n">' + esc(n) + "</b> (вы)" : esc(n);

  function rowHtml(e, steps, roles) {
    const segs = SEGMENTS.map(seg => {
      const s = e.fin ? "done" : segState(seg, e);
      // the stage that waits carries the names of whom we wait for (shown under it)
      return '<i class="seg ' + s + '" title="' + esc(segTip(seg, s, e, steps, roles)) + '"><span>' + esc(seg.name) + "</span>" +
        (s === "wait" ? "<em>" + waitNames(e, steps, roles, seg.steps).map(esc).join(", ") + "</em>" : "") + "</i>";
    }).join("");
    const role = myRole();
    const names = waitNames(e, steps, roles);
    const past = isPast(e);
    // my name in «ждём»: whatever name my waiting steps carry (a department: its own, or «отдел-организатор» if unknown)
    const meNames = past ? [] : steps.filter(s => (e.st || {})[s.id] === "wait" && isMine(s, e, role)).map(s => whoName(s.who, e, roles));
    const waitHtml = e.fin ? '<span class="r-wait fin">всё готово</span>'
      : '<span class="r-wait">' + (names.length ? '<span class="w-l">ждём: </span>' + names.map(n => meMark(n, meNames.indexOf(n) >= 0)).join(", ") : "") + "</span>";
    const mineCls = !e.fin && !past && waitsForMe(e, steps, role) ? " mine" : "";
    const mySteps = mineCls ? steps.filter(s => isMine(s, e, role) && (e.st || {})[s.id] === "wait").map(s => s.todo || s.title) : [];
    const myHtml = mySteps.length ? '<span class="r-my">ваш шаг: ' + esc(mySteps.map(lowFirst).join(", ")) + "</span>" : "";
    return '<a class="row' + mineCls + '" href="#/e/' + encodeURIComponent(e.d) + '">' +
      '<span class="r-date">' + esc(rowDate(e)) + "</span>" +
      '<span class="r-main"><span class="r-title">' + esc(e.title || "Без названия") + "</span>" +
      '<span class="r-speaker">' + esc(e.speaker || "") + "</span>" + myHtml + "</span>" +
      '<span class="bar">' + segs + "</span>" +
      waitHtml + "</a>";
  }

  // a department sees an organiser step of an event whose department is unknown / «Другое» — say why (У12)
  function deptNote(s, e, role) {
    if (!DEPTS[role] || s.who !== ORGANISER || e.dept === DEPTS[role]) return "";
    const both = "шаг видят Образовательный и Арт отдел."; // name them, «оба» was unclear (Vlad 28.12)
    return e.dept === "other" && e.deptText ? "Отдел «" + e.deptText + "» — " + both : "Отдел не указан — " + both;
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
    const past = isPast(e);
    // stage 2: every doc button, to everyone, under its stage (the card's acts; none for an archived event)
    const acts = res && !e.archived && e.k && Array.isArray(e.acts) ? e.acts : [];

    // stage 3: the WORK fields. Editable with the card's doc key, not for an archived event.
    if (res) tidyDrafts(d, e);
    const canEdit = !!(res && !e.archived && e.k && e.vals);
    // step 3: «Скопировать ссылку для переводчика» — in the stage step «Тексты переведены»; right after the texts in
    // Russian are approved it is THE button of Айгерим's «Ваш шаг» (then not repeated in the stage, as the doc buttons — У7)
    const canLink = !!(res && !e.archived && e.k);
    const tlMine = canLink && !past && role === "ROLE_APPROVE" && st.ruOk === "done" && st[TL_STEP] !== "done" && st[TL_STEP] !== "skip";
    const shown = {};  // fields already on screen as inputs (a draft opens only the first group that has the field)
    const keep = keepMine[d] || (keepMine[d] = {});
    const isForm = s => canEdit && !!GROUPS[s.id] && !GROUPS[s.id].mineOnly && !GROUPS[s.id].ro && groupFids(s.id, e).length > 0;

    // «Ваш шаг»: what waits for the chosen person, first and large. A past event waits for nobody (У13 — the list's
    // «Ждут меня» leaves it out too). A step with fields stays here after saving made it green (this visit).
    const myWait = !past ? steps.filter(s => isMine(s, e, role) && (st[s.id] === "wait" || (keep[s.id] && isForm(s)))) : [];
    const formSteps = myWait.filter(isForm);
    formSteps.forEach(s => { keep[s.id] = true; });
    const mineFids = [].concat(...formSteps.map(s => groupFids(s.id, e)));
    const mineLinks = []; // the doc tab / the «Фото» folder: text links next to «Сохранить»
    // the action of my step is THE main button of the screen (one per screen: the first step that has one, a form or a link)
    let mainUsed = false, formMain = false;
    const inMine = {}; // actions shown in «Ваш шаг» are not repeated in the stages (У7)
    const mineSteps = myWait.map(s => {
      const note = deptNote(s, e, role);
      const head = '<div class="m-step"><div class="m-title">' + esc(s.todo || s.title) +
        (st[s.id] === "done" ? ' <span class="m-ok">готово</span>' : "") + "</div>" + (note ? '<div class="m-note">' + esc(note) + "</div>" : "");
      if (isForm(s)) { // all my steps with fields = one form, one «Сохранить» after the last of them
        if (s === formSteps[0]) { formMain = !mainUsed; mainUsed = true; }
        const l = stepLink(s, e);
        [l, s.id === "photo" && e.workUrl ? ["", e.workUrl] : null].forEach(x => {
          if (x && !mineLinks.some(y => y[1] === x[1])) mineLinks.push([x[1] === e.workUrl ? "Писать в документе" : x[0], x[1]]);
        });
        const fids = groupFids(s.id, e);
        fids.forEach(f => { shown[f] = true; });
        const ruNote = fids.some(f => /\.RU$/.test(f)) && st.ruOk === "done" && role !== "ROLE_APPROVE"
          ? "Тексты на русском языке уже утверждены — после правки предупредите " + (roles.ROLE_APPROVE || "") + "." : "";
        return head + (ruNote ? '<div class="m-note">' + esc(ruNote) + "</div>" : "") + wishHtml(s.id, e) +
          '<div class="fg">' + fids.map(f => fieldHtml(d, e, "mine", f)).join("") + "</div>" +
          (s === formSteps[formSteps.length - 1] ? saveBarHtml(d, e, "mine", mineFids, formMain, mineLinks, false, steps, roles) : "") + "</div>";
      }
      const own = acts.filter(x => x.step === s.id);
      own.forEach(x => { inMine[x.a] = true; });
      const link = own.length ? null : stepLink(s, res ? e : {});
      const main = (own.length || link) && !mainUsed;
      if (main) mainUsed = true;
      // Айгерим reads the texts right above «Утвердить», «Изменить» opens them in place (Vlad 28.12)
      const g = GROUPS[s.id], gf = g && g.mineOnly && res ? groupFids(s.id, e) : [];
      const texts = !gf.length ? "" : canEdit && groupOpen(d, s.id, gf, shown) ? editHtml(d, e, s.id, gf, shown, steps, roles)
        : '<div class="m-texts">' + readHtml(d, e, s.id, gf, canEdit, g.langs) + "</div>";
      return head +
        ((why[s.id] || []).length ? '<ul class="m-why">' + why[s.id].map(x => "<li>" + esc(human(x)) + "</li>").join("") + "</ul>" : "") + texts +
        (own.length ? actsHtml(own, d, e, steps, roles, main, true)
          : link ? '<div class="acts acts-main"><a class="btn act' + (main ? " main" : "") + '" href="' + esc(link[1]) +
            '" target="_blank" rel="noopener" data-away>' + esc(link[0]) + "</a></div>" : "") + "</div>";
    }).join("");
    let tlBlock = "";
    if (tlMine) {
      const main = !mainUsed;
      mainUsed = true;
      const r0 = actRes[d], xr = r0 && r0.mine && r0.a === "ruOk" && acts.find(x => x.a === "ruOk"); // the approval's answer stays above
      tlBlock = '<div class="m-step"><div class="m-title">Отправить ссылку переводчику</div>' + (xr ? actResHtml(r0, xr, e, steps, roles) : "") +
        tlHtml(d, e, main, "m") + "</div>";
    }
    const mineHtml = mineSteps || tlBlock ? '<div class="ev-mine"><div class="m-label">Ваш шаг</div>' + mineSteps + tlBlock + "</div>" : "";
    // my step is done by my own button → «Ваш шаг» is gone; its answer stays where the button was
    const res0 = actRes[d], x0 = res0 && res0.mine && acts.find(x => x.a === res0.a);
    const mineBlock = mineHtml || (x0 ? '<div class="ev-mine"><div class="m-label">' + esc(x0.title) + "</div>" +
      actResHtml(res0, x0, e, steps, roles) + "</div>" : "");

    const stepsLi = steps.map(s => {
      const state = st[s.id] || "future";
      const mine = isMine(s, e, role);
      let line;
      if (state === "done") line = '<span class="ok">готово</span>';
      else if (state === "wait") {
        const n = whoName(s.who, e, roles);
        line = '<span class="wt">ждём' + (n ? ": " + meMark(n, mine && !past) : "") + "</span>";
        const w = why[s.id] || [];
        if (w.length) line += '<ul class="why">' + w.map(x => "<li>" + esc(human(x)) + "</li>").join("") + "</ul>";
      } else line = ''; // inside a stage a status only for «готово» / «ждём»; «ещё рано» / «не нужно» only in the stage head (Vlad 28.12)
      // stage 3: the step's values under it, «Изменить» opens the same form in place (Vlad 28.12: anyone may edit, as in the
      // doc); not for a step filled in «Ваш шаг» right now; EN / KZ too (step 3: written into WORK and TRANSLATE)
      const g = GROUPS[s.id];
      let vals = "";
      if (g && !g.mineOnly && res && e.vals && state !== "skip" && myWait.indexOf(s) < 0) {
        const all = groupFids(s.id, e), fids = g.filled ? all.filter(f => curVal(d, e, f)) : all;
        if (all.length && (state === "done" || state === "wait" || fids.some(f => curVal(d, e, f)))) {
          vals = '<div class="s-vals">' + (canEdit && groupOpen(d, s.id, all, shown)
            ? editHtml(d, e, s.id, all, shown, steps, roles) : readHtml(d, e, s.id, fids, canEdit)) + "</div>";
        }
      }
      if (s.id === TL_STEP && canLink && !tlMine && state !== "skip") vals += '<div class="s-tl">' + tlHtml(d, e, false, "s") + "</div>";
      return '<li class="step ' + state + (mine ? " mine" : "") + '"><div class="s-title">' + esc(s.title) + "</div>" +
        '<div class="s-state">' + line + "</div>" + vals + "</li>";
    });
    // the 15 steps grouped into the same 5 stages as the list's track
    const byId = {}; steps.forEach((s, i) => { byId[s.id] = stepsLi[i]; });
    const gWord = { done: "готово", wait: "ждём", future: "ещё рано", skip: "не нужно" }; // the stage head always shows its status; steps inside don't repeat «ещё рано» (Vlad 28.12)
    const stagesHtml = SEGMENTS.map((seg, i) => {
      const gs = e.fin ? "done" : segState(seg, e);
      const ga = acts.filter(x => seg.steps.indexOf(x.step) >= 0 && !inMine[x.a]);
      // У10: on the phone a stage that is «ещё рано» / «не нужно» shows only its head; a tap opens it
      const fold = gs === "future" || gs === "skip";
      const open = fold && stageOpen[d + ":" + i];
      return '<section class="stage ' + gs + (fold ? " fold" : "") + (open ? " open" : "") + '"><h2 class="g-head"><span class="g-name">' + esc(seg.name) +
        '</span><span class="g-state">' + gWord[gs] + "</span></h2>" +
        (fold ? '<button type="button" class="g-tog" data-seg="' + i + '" aria-expanded="' + (open ? "true" : "false") + '">' + (open ? "Скрыть шаги" : "Показать шаги") + "</button>" : "") +
        '<ol class="steps">' + seg.steps.map(id => byId[id] || "").join("") + "</ol>" +
        (ga.length ? '<div class="g-acts">' + actsHtml(ga, d, e, steps, roles, false, false) + "</div>" : "") + "</section>";
    }).join("");

    const link = (url, label, extra) => url
      ? '<li><a href="' + esc(url) + '" target="_blank" rel="noopener" data-away>' + esc(label) + "</a>" + (extra || "") + "</li>" : "";
    const ev = res ? e : {};
    const orgMark = res && ev.orgUrl && typeof ev.orgDone === "boolean"
      ? (ev.orgDone ? ' <span class="ok small">проверено</span>' : ' <span class="wt small">ждёт проверки</span>') : "";
    const links = link(ev.workUrl || e.docUrl, "Открыть документ", ' <span class="small dim">редактировать документ мероприятия</span>') + // opens on WORK; «Тексты и картинки» was the same doc (Vlad 28.12)
      link(ev.folderUrl, "Папка мероприятия", ' <span class="small dim">материалы по мероприятию</span>') + // no separate «Фото» link (Vlad 28.12)
      // «Закупка» hidden for now (Vlad 28.12)
      link(SIGNAGE_URL, "Виджет", ' <span class="small dim">digital signage</span>') + link(CALENDAR_URL, "Календарь", ' <span class="small dim">крупное расписание</span>');

    // second row (Vlad 28.12): both forms with their status next to them
    const st0 = e.st || {};
    const formMark = res && ev.rawUrl ? (st0.form === 'done' ? ' <span class="ok small">заполнена</span>' : ' <span class="wt small">не заполнена</span>') : '';
    const forms = link(ev.rawUrl, "Анкета спикера", formMark) + link(ev.orgUrl, "Анкета организатора", orgMark);
    const fs = freshState[d];
    let fresh = "";
    if (!e.archived) {
      // the one main button of the screen — unless my step has an action or a link: then that one is, and this is a text link
      fresh = '<button class="' + (mainUsed ? "linkbtn" : "btn main") + '" data-fresh' + (fs === "loading" ? " disabled>Читаю документ…" : ">Обновить сейчас") + "</button>";
    }
    let atHtml = at ? '<div class="ev-at">данные на ' + esc(at) + "</div>" : "";
    if (!e.archived && fs && fs !== "loading") atHtml += '<div class="ev-at err-t">' + esc(errText(fs === "server" ? "read" : fs)) + "</div>";

    // forms + «Открыть в Google» as a top menu above the event (Vlad 28.12)
    // the focused field survives the re-render (a card read, a button state): focus, caret and scroll come back
    const ae = document.activeElement;
    const foc = ae && ae.tagName === "TEXTAREA" && ae.getAttribute("data-fid")
      ? { g: ae.getAttribute("data-g"), f: ae.getAttribute("data-fid"), a: ae.selectionStart, b: ae.selectionEnd, y: window.scrollY || 0 } : null;
    const side = '<div class="side">' + (forms ? '<div class="links forms"><ul>' + forms + "</ul></div>" : "") + '<div class="links"><ul>' + links + "</ul></div></div>";
    const html = back + side +
      '<div class="ev-head"><div class="ev-facts"><h1 class="ev-title">' + esc(e.title || "Без названия") + "</h1>" +
      (e.speaker ? '<div class="ev-speaker">' + esc(e.speaker) + "</div>" : "") +
      '<div class="ev-meta">' + meta + "</div>" +
      atHtml + '</div><div class="ev-act" data-live="fresh">' + fresh + "</div></div>" + mineBlock +
      '<div class="ev-cols"><div class="stages">' + stagesHtml + "</div>" +
      "</div>";
    if (foc && ae.getAttribute("data-d") === d && app.contains(ae)) { deferRender = true; patchLive(d, html); return; }
    deferRender = false;
    app.innerHTML = html;
    bindFields(d);
    if (foc) {
      const t = app.querySelector('textarea[data-g="' + foc.g + '"][data-fid="' + foc.f + '"]');
      if (t) {
        t.focus({ preventScroll: true });
        try { t.setSelectionRange(foc.a, foc.b); } catch (err) { /* not a text field any more */ }
        window.scrollTo(0, foc.y);
      }
    }
  }

  /* ---------------- start ---------------- */

  function onRoute() {
    const r = route();
    if (r.name !== "who") backHash = location.hash || "#/";
    notice = null;
    // leaving a card: its opened forms, kept steps and save answer go (the drafts stay in the browser)
    Object.keys(keepMine).forEach(k => {
      if (r.name === "event" && r.d === k) return;
      delete keepMine[k]; delete saveRes[k];
      Object.keys(editOpen).forEach(x => { if (x.indexOf(k + ":") === 0) delete editOpen[x]; });
    });
    if (token && !fatal) {
      if (r.name === "event") fetchCard(r.d);
      else if (Date.now() - listAt > LIST_STALE_MS) refreshList();
    }
    render();
    window.scrollTo(0, 0);
  }

  // Back to a tab left open: re-read what is on screen if older than a minute. Back from a link of the card (the doc,
  // the organiser page — the person likely changed something there): the doc is read now (У3).
  function wake() {
    if (document.visibilityState === "hidden" || !token || fatal) return;
    const r = route();
    if (r.name === "event") {
      if (away[r.d]) { away[r.d] = false; freshCard(r.d, true); }
      else if (Date.now() - (cardAt[r.d] || 0) > LIST_STALE_MS) fetchCard(r.d);
    } else if (Date.now() - listAt > LIST_STALE_MS) refreshList();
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
