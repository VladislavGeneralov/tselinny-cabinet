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
  const ACT_RECHECK_MS = 45 * 1000;          // no answer / connection lost: the action may still be running → read the card again
  const REDRAW_RECHECK_MS = 90 * 1000;       // act redrawn:false — the live minute timer draws ПРОГРЕСС → read again
  const STALE_DAY_MS = 45 * 60 * 1000;       // the list's timer pass older than this (08–22 Almaty) → red line (Н1)
  const STALE_NIGHT_MS = 90 * 60 * 1000;     // at night the timer works only every ~25 min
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
  const freshP = {};                // d → the running «обновить» read (a doc button waits for it, then reads again: Н9)
  const away = {};                  // d → a link of this card was opened (doc, organiser page…): read fresh on return (У3)
  const stageOpen = {};             // d + ':' + stage index → a folded stage opened on the phone (У10)
  const recheck = {};               // d → timer of a later re-read after a button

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
    return true;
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
    [/в WORK \(RU\)/g, "в русских текстах"],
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
    if (x.state === "blocked") { const n = needsText(x, e, steps, roles); return "пока нельзя" + (n ? ". Ждём: " + n : "."); }
    if (x.state === "done") return /^docx_/.test(x.a) ? "уже скачано." : "уже сделано.";
    return "";
  }

  // One cluster of buttons (all the same size, one line); main = the first one is the white main button of the screen;
  // inMine = the cluster stands in «Ваш шаг» (its answer is shown there).
  function actsHtml(list, d, e, steps, roles, main, inMine) {
    if (!list.length) return "";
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
    return '<div class="acts' + (inMine ? " acts-main" : "") + '">' + btns + "</div>" + why + (mineRes ? actResHtml(res, mineRes, e, steps, roles) : "");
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

  // copy to the clipboard; the button says «Скопировано» for 2 s (old browsers: a hidden textarea)
  function copyText(text, btn) {
    const label = btn.textContent;
    const done = ok => { btn.textContent = ok ? "Скопировано" : "Не скопировалось — ссылка: " + text; setTimeout(() => { btn.textContent = label; }, ok ? 2000 : 8000); };
    const old = () => {
      const t = document.createElement("textarea"); t.value = text; t.style.position = "fixed"; t.style.opacity = "0";
      document.body.appendChild(t); t.select(); let ok = false; try { ok = document.execCommand("copy"); } catch (e) {} t.remove(); done(ok);
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(() => done(true), old); else old();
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

    // «Ваш шаг»: what waits for the chosen person, first and large. A past event waits for nobody (У13 — the list's
    // «Ждут меня» leaves it out too).
    const myWait = !past ? steps.filter(s => isMine(s, e, role) && st[s.id] === "wait") : [];
    // the action of my step is THE main button of the screen (one per screen: the first step that has one or a link)
    let mainUsed = false;
    const inMine = {}; // actions shown in «Ваш шаг» are not repeated in the stages (У7)
    const mineHtml = myWait.length ? '<div class="ev-mine"><div class="m-label">Ваш шаг</div>' + myWait.map(s => {
      const own = acts.filter(x => x.step === s.id);
      own.forEach(x => { inMine[x.a] = true; });
      const link = own.length ? null : stepLink(s, res ? e : {});
      const main = (own.length || link) && !mainUsed;
      if (main) mainUsed = true;
      const note = deptNote(s, e, role);
      return '<div class="m-step"><div class="m-title">' + esc(s.todo || s.title) + "</div>" +
        (note ? '<div class="m-note">' + esc(note) + "</div>" : "") +
        ((why[s.id] || []).length ? '<ul class="m-why">' + why[s.id].map(x => "<li>" + esc(human(x)) + "</li>").join("") + "</ul>" : "") +
        (own.length ? actsHtml(own, d, e, steps, roles, main, true)
          : link ? '<div class="acts acts-main"><a class="btn act' + (main ? " main" : "") + '" href="' + esc(link[1]) +
            '" target="_blank" rel="noopener" data-away>' + esc(link[0]) + "</a></div>" : "") + "</div>";
    }).join("") + "</div>" : "";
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
      return '<li class="step ' + state + (mine ? " mine" : "") + '"><div class="s-title">' + esc(s.title) + "</div>" +
        '<div class="s-state">' + line + "</div></li>";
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
    const side = '<div class="side">' + (forms ? '<div class="links forms"><ul>' + forms + "</ul></div>" : "") + '<div class="links"><ul>' + links + "</ul></div></div>";
    app.innerHTML = back + side +
      '<div class="ev-head"><div class="ev-facts"><h1 class="ev-title">' + esc(e.title || "Без названия") + "</h1>" +
      (e.speaker ? '<div class="ev-speaker">' + esc(e.speaker) + "</div>" : "") +
      '<div class="ev-meta">' + meta + "</div>" +
      atHtml + '</div><div class="ev-act">' + fresh + "</div></div>" + mineBlock +
      '<div class="ev-cols"><div class="stages">' + stagesHtml + "</div>" +
      "</div>";
    const fl = app.querySelector("[data-fresh]");
    if (fl) fl.addEventListener("click", ev => { ev.preventDefault(); freshCard(d); });
    app.querySelectorAll("[data-act]").forEach(b => b.addEventListener("click", ev => { ev.preventDefault(); runAct(d, b.getAttribute("data-act"), !!b.closest(".ev-mine")); }));
    app.querySelectorAll("[data-seg]").forEach(b => b.addEventListener("click", () => {
      const k = d + ":" + b.getAttribute("data-seg");
      stageOpen[k] = !stageOpen[k];
      render();
    }));
    // У3: back from the doc / the organiser page → the card is read fresh (wake)
    app.querySelectorAll("a[data-away]").forEach(a => a.addEventListener("click", () => { away[d] = true; }));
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
