// Fake server for local preview: cabinet/?mock=1#t=mock  (t=bad → «ссылка больше не работает»).
// Also fakes the LIVE web app's «act» (stage 2 doc buttons).
// Preview switches (review 22.12, for screenshots): &role=ROLE_… — «Кто вы?» answered; &stale=1 — the list's timer pass
// is 2 h old (daily limit); &fail=card — a card read fails (the red status line); &redraw=0 — act answers redrawn:false.
// Same answers as the cabList / cabCard contract; states computed like progressStates_ in progress.gs.
(() => {
  "use strict";
  const Q = typeof URLSearchParams === "function" ? new URLSearchParams((window.location && window.location.search) || "") : { get: () => null };
  if (Q.get("role")) { try { window.localStorage.setItem("cab_role", Q.get("role")); } catch (e) { /* private mode */ } }

  const ROLES = {
    ROLE_TEXTS: "Тёма", ROLE_SMM_PHOTO: "Айсулу", ROLE_DESIGN: "Жоодар", ROLE_APPROVE: "Айгерим",
    ROLE_MEDIATORS: "Кристина / Акния", ROLE_TRANSLATOR: "переводчик", ROLE_ORGANISER: "отдел-организатор", ROLE_SPEAKER: "спикер",
  };
  const ROLE_TITLES = {
    ROLE_TEXTS: "контент-менеджерка", ROLE_SMM_PHOTO: "СММ-менеджерка", ROLE_DESIGN: "арт-директор",
    ROLE_MEDIATORS: "старшие медиаторки", ROLE_APPROVE: "маркетолог", ROLE_TRANSLATOR: "", ROLE_ORGANISER: "",
  };
  const STEPS = [
    { id: "form", title: "Спикер заполнил форму", todo: "Заполнить форму спикера", who: "ROLE_SPEAKER", after: [] },
    { id: "org", title: "Форма проверена и дополнена", todo: "Проверить и дополнить заявку на странице организатора", who: "ROLE_ORGANISER", after: ["form"] },
    { id: "work", title: "Отправлено в работу", todo: "Запустить в работу", who: "ROLE_ORGANISER", after: ["org"] },
    { id: "txtSite", title: "Тексты для сайта (RU)", todo: "Написать тексты для сайта (RU)", who: "ROLE_TEXTS", after: ["work"] },
    { id: "txtSoc", title: "Тексты для соцсетей (RU)", todo: "Написать тексты для соцсетей (RU)", who: "ROLE_SMM_PHOTO", after: ["work"] },
    { id: "photo", title: "Фото выбраны", todo: "Выбрать фото", who: "ROLE_SMM_PHOTO", after: ["work"] },
    { id: "design", title: "Дизайн готов", todo: "Сделать афиши и вставить ссылки на них", who: "ROLE_DESIGN", after: ["work"] },
    { id: "ruOk", title: "Тексты на русском языке утверждены", todo: "Проверить и утвердить тексты на русском языке", who: "ROLE_APPROVE", after: ["txtSite", "txtSoc"] },
    { id: "transl", title: "Тексты переведены (EN, KZ)", todo: "Перевести тексты на EN и KZ", who: "ROLE_TRANSLATOR", after: ["ruOk"] },
    { id: "check", title: "Тексты готовы к проверке", todo: "", who: "", after: ["transl", "photo"] },
    { id: "approved", title: "Тексты утверждены к публикации", todo: "Проверить и утвердить тексты к публикации", who: "ROLE_APPROVE", after: ["check"] },
    { id: "tpl", title: "Готово к выгрузке шаблонов", todo: "", who: "", after: ["approved", "design"] },
    { id: "sentYK", title: "Шаблоны Яндекса и kino.kz отправлены", todo: "Скачать и отправить шаблоны Яндекса и kino.kz", who: "ROLE_MEDIATORS", after: ["tpl"], paid: true },
    { id: "links", title: "Готовы ссылки на kino.kz и Яндекс", todo: "Вставить ссылки на билеты kino.kz и Яндекса", who: "ROLE_MEDIATORS", after: ["sentYK"], paid: true },
    { id: "sentSite", title: "Шаблон сайта отправлен со ссылками", todo: "Скачать и отправить шаблон сайта со ссылками", who: "ROLE_TEXTS", after: ["links", "tpl"] },
  ];
  const ALL = STEPS.map(s => s.id);
  const upTo = id => ALL.slice(0, ALL.indexOf(id) + 1);

  function states(done, free) {
    const st = {};
    STEPS.forEach(s => {
      if (s.paid && free) st[s.id] = "skip";
      else if (done.indexOf(s.id) >= 0) st[s.id] = "done";
      else st[s.id] = s.after.every(a => st[a] === "done" || st[a] === "skip") ? "wait" : "future";
    });
    return st;
  }

  const EVENTS = [
    { d: "demo-sazgen", title: "Новогодний концерт ансамбля «Сазген»", speaker: "Асель Жумабаева",
      dates: ["2026-12-25T20:00:00+05:00"], venue: "Большой зал", free: false, orgDone: true, dept: "art",
      done: upTo("ruOk").concat(["photo", "design"]).filter((x, i, a) => a.indexOf(x) === i),
      why: { transl: ["Нет перевода EN: короткий текст для сайта", "Нет перевода KZ: текст для соцсетей"] } },
    // the texts are approved and the design is in → the mediators download both templates (two docx buttons)
    { d: "demo-film", title: "Кинопоказ «Жёлтая кошка» с обсуждением", speaker: "Самал Ерланова",
      dates: ["2026-12-30T19:00:00+05:00"], venue: "Кинозал", free: false, orgDone: true, dept: "art",
      done: upTo("tpl"), why: { sentYK: ["шаблоны Яндекса и kino.kz не скачаны (docx)"] } },
    { d: "demo-steppe", title: "Звук степи: лекция о казахской музыке XX века", speaker: "Айгуль Нурланова",
      dates: ["2026-12-20T19:00:00+05:00"], venue: "Лекторий", free: false, orgDone: true, dept: "edu",
      done: upTo("sentYK"), why: { links: ["Нет ссылки на kino.kz", "Нет ссылки на Яндекс Афишу"] } },
    { d: "demo-ceramics", title: "Мастер-класс по керамике для детей", speaker: "Дмитрий Ким",
      dates: ["2026-12-27T11:00:00+05:00", "2026-12-28T11:00:00+05:00"], venue: "Мастерская 2", free: true, orgDone: true, dept: "edu",
      done: ["form", "org", "work", "txtSoc", "photo"],
      why: { txtSite: ["Нет длинного текста RU", "Короткий текст RU длиннее 300 знаков"], design: ["Нет ссылки на афишу 1080×1350"] } },
    { d: "demo-kairat", title: "Кинопоказ «Кайрат» и разговор о казахской новой волне", speaker: "Ержан Сапаров",
      dates: ["2027-01-10T19:30:00+05:00"], venue: "Кинозал", free: false, orgDone: false, dept: "other", deptText: "Кино-клуб",
      done: ["form", "org"], why: { work: ["Не заполнено: время у даты 10.01", "Не указана цена билета"] } },
    { d: "demo-modernism", title: "Архитектура советского модернизма в Алматы", speaker: "Мария Петрова",
      dates: ["2027-01-15T18:00:00+05:00"], venue: "Лекторий", free: true, orgDone: true, dept: "art",
      done: ["form", "org", "work", "txtSite", "txtSoc", "photo"],
      why: { ruOk: ["Тексты на русском языке готовы, ждут утверждения"], design: ["Нет ссылки на афишу 1920×1080"] } },
    { d: "demo-artist", title: "Встреча с художником: процесс и материалы", speaker: "Тимур Абдрахманов",
      dates: ["2026-12-05T18:00:00+05:00"], venue: "Галерея", free: true, orgDone: true, dept: "art", done: ALL.slice() },
    // just came in: the organiser page isn't saved, the department is unknown → both departments see it
    { d: "demo-poetry", title: "Поэтический вечер: новые голоса", speaker: "Динара Сулейменова",
      dates: ["2027-01-22T19:00:00+05:00"], venue: "Лекторий", free: false, orgDone: false, done: ["form"],
      why: { org: ["страница организатора не сохранена"] } },
    { d: "demo-jazz", title: "Вечер джаза: Алматы 1970-х", speaker: "Ринат Исмаилов",
      dates: ["2026-11-02T19:00:00+05:00"], venue: "Большой зал", free: false, archived: true, dept: "edu", done: ALL.slice() },
    { d: "demo-print", title: "Шелкография: печать плакатов", speaker: "Жанна Ахметова",
      dates: ["2026-10-18T12:00:00+05:00", "2026-10-19T12:00:00+05:00"], venue: "Мастерская 1", free: true, archived: true, done: ALL.slice() },
  ];

  const ago = min => Date.now() - min * 60000;   // server sends t in ms

  function row(e, i) {
    const st = states(e.done, e.free);
    return {
      d: e.d, title: e.title, speaker: e.speaker, dates: e.dates.slice(), last: e.dates[e.dates.length - 1],
      venue: e.venue, free: e.free, st, fin: ALL.every(id => st[id] === "done" || st[id] === "skip"),
      t: e.t || ago(3 + i * 7), docUrl: "https://docs.google.com/document/d/" + e.d + "/edit",
      dept: e.dept || "", deptText: e.deptText || "",
      ...(e.archived ? { archived: true } : {}),
    };
  }

  // stage 2: the doc buttons — the same list and rule as cabActs_ in cabinet/gas/cabinet.gs
  const ACTS = [
    { a: "orgToWork", title: "Запустить в работу", step: "work", need: ["org"] },
    { a: "ruOk", title: "Утвердить тексты на русском языке", step: "ruOk", need: ["txtSite", "txtSoc"] },
    { a: "inWork", title: "Утвердить к публикации", step: "approved", need: ["work", "check"] },
    { a: "docx_yandex", title: "Скачать docx Яндекса", step: "sentYK", need: ["tpl"], paid: true },
    { a: "docx_kino", title: "Скачать docx kino.kz", step: "sentYK", need: ["tpl"], paid: true },
    { a: "docx_site", title: "Скачать docx сайта", step: "sentSite", need: ["tpl"] },
  ];
  function acts(st, free) {
    const byId = {}, memo = {};
    STEPS.forEach(s => { byId[s.id] = s; });
    const holders = id => {
      if (memo[id]) return memo[id];
      const s = byId[id], state = st[id];
      let out = [];
      if (!s || state === "done" || state === "skip") out = [];
      else if (s.who && state === "wait") out = [id];
      else {
        s.after.forEach(x => holders(x).forEach(h => { if (out.indexOf(h) < 0) out.push(h); }));
        if (!out.length && s.who) out = [id];
      }
      return (memo[id] = out);
    };
    return ACTS.filter(x => !(x.paid && free)).map(x => {
      const needs = [];
      x.need.forEach(id => holders(id).forEach(h => { if (needs.indexOf(h) < 0) needs.push(h); }));
      return { a: x.a, title: x.title, step: x.step, state: needs.length ? "blocked" : st[x.step] === "done" ? "done" : "ready", needs };
    });
  }

  function card(e, i) {
    const r = row(e, i);
    const base = "https://drive.google.com/drive/folders/" + e.d;
    const ev = Object.assign(r, { workUrl: r.docUrl + "#heading=work", folderUrl: base, photosUrl: base + "-photo", acts: [] });
    if (!e.archived) {
      ev.why = e.why || {};
      ev.orgUrl = "../org.html?d=" + e.d + "&k=mock";
      ev.buyUrl = "../buy.html?d=" + e.d + "&k=mock";
      ev.orgDone = !!e.orgDone;
      ev.k = "mock";
      ev.acts = acts(r.st, r.free);
    }
    return ev;
  }

  // the LIVE server's «act» (apps-script/buttons.gs handleAct_): a scripted block for «Кайрат», the rest succeed
  const ACT_OK = {
    orgToWork: () => "Запущено в работу. Письмо «В работе» отправлено.",
    ruOk: () => "Тексты на русском языке утверждены — можно отдавать на перевод.",
    inWork: e => "Тексты утверждены к публикации. Шаблон сайта заполнен" + (e.free ? "; мероприятие бесплатное — Яндекс и kino.kz не заполняются." : ", шаблоны Яндекса и kino.kz заполнены.") + " TECH обновлён.",
  };
  const DOCX = { docx_yandex: "ЯНДЕКС", docx_kino: "КИНО.КЗ", docx_site: "САЙТ" };
  function act(msg) {
    const e = EVENTS.find(x => x.d === msg.d);
    const x = ACTS.find(y => y.a === msg.a);
    if (!x) return { ok: false, error: "invalid", fields: ["a"], msg: "Такого действия нет.", blockers: [] };
    if (!e || e.archived || msg.k !== "mock") return { ok: false, error: "invalid", fields: ["k"], msg: "Ссылка неверная или устарела.", blockers: [] };
    e.acted = true; // the next «обновить» shows exactly this, without the demo step forward
    if (e.d === "demo-kairat" && x.a === "orgToWork") {
      return { ok: false, error: "blocked", msg: "Не готово к переносу в WORK — заполните в ORG:",
        blockers: ["Нет времени в РАСПИСАНИИ: 10.01.2027", "Цена за одно занятие: пусто (вход по билетам)"], links: [] };
    }
    if (DOCX[x.a]) {
      e.dx = Object.assign(e.dx || {}, { [x.a]: 1 });
      // = sent (live: noteDocxExport_); the site one counts only with the ticket links in (or a free event)
      if (x.a === "docx_site" ? e.free || e.done.indexOf("links") >= 0 : e.dx.docx_yandex && e.dx.docx_kino) e.done.push(x.step);
      const out = { ok: true, msg: "Шаблон готов: «" + DOCX[x.a] + " — " + e.title + ".docx» лежит в папке мероприятия.", lines: [],
        links: [["Скачать шаблон docx", "#mock-docx"], ["Открыть в Google Drive", "#mock-drive"]] };
      if (x.a === "docx_site") out.redrawn = Q.get("redraw") !== "0";
      return out;
    }
    if (e.done.indexOf(x.step) < 0) e.done.push(x.step);
    if (e.why) delete e.why[x.step];
    const out = { ok: true, msg: ACT_OK[x.a](e), lines: [], links: [] };
    if (x.a === "ruOk") out.redrawn = Q.get("redraw") !== "0"; // live: ruOk / docx_site redraw ПРОГРЕСС at once
    return out;
  }

  function answer(msg) {
    const now = Date.now(); // the real server sends ms
    if (msg && msg.v === 1 && msg.action === "act") return act(msg); // the live web app: no cabinet token, the doc key k
    if (!msg || msg.v !== 1 || !msg.t || msg.t === "bad") return { ok: false, error: "invalid", fields: ["t"] };
    const common = { ok: true, now, roles: ROLES, roleTitles: ROLE_TITLES, steps: STEPS };
    if (msg.action === "cabList") {
      // tickAt: the cabinet's last timer pass (cabinet.gs cabTickInfo_); &stale=1 → 2 h ago, the daily limit spent
      const tick = Q.get("stale") === "1" ? { tickAt: now - 120 * 60000, tickWhy: "budget" } : { tickAt: now - 4 * 60000, tickWhy: "" };
      return Object.assign(common, tick, { events: EVENTS.map(row) });
    }
    if (msg.action === "cabCard") {
      const i = EVENTS.findIndex(e => e.d === msg.d);
      if (i < 0) return { ok: false, error: "invalid", fields: ["d"] };
      if (Q.get("fail") === "card" && !msg.fresh) return { ok: false, error: "read" };
      if (msg.fresh) {   // «обновить сейчас»: pretend the doc moved one step forward (not right after a button)
        const e = EVENTS[i], st = states(e.done, e.free);
        const next = e.acted ? null : ALL.find(id => st[id] === "wait");
        if (next) { e.done.push(next); if (e.why) delete e.why[next]; }
        e.acted = false;
        e.t = Date.now();
      }
      return Object.assign(common, { event: card(EVENTS[i], i) });
    }
    return { ok: false, error: "unknown action" };
  }

  // act: slow on purpose (3 s for «утвердить тексты», 1.2 s the rest) — the button says «Выполняется…» meanwhile
  const delay = msg => !msg ? 600 : msg.action === "act" ? (msg.a === "ruOk" ? 3000 : 1200) : msg.fresh ? 2000 : 600;
  window.CAB_MOCK = {
    post: msg => new Promise(res => setTimeout(() => res(JSON.parse(JSON.stringify(answer(msg)))), delay(msg))),
  };
})();
