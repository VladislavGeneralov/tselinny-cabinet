// Fake server for local preview: cabinet/?mock=1#t=mock  (t=bad → «ссылка больше не работает»).
// Same answers as the cabList / cabCard contract; states computed like progressStates_ in progress.gs.
(() => {
  "use strict";

  const ROLES = {
    ROLE_TEXTS: "Тёма", ROLE_SMM_PHOTO: "Айсулу", ROLE_DESIGN: "Жоодар", ROLE_APPROVE: "Айгерим",
    ROLE_MEDIATORS: "Крис / Акния", ROLE_TRANSLATOR: "переводчик", ROLE_ORGANISER: "отдел-организатор", ROLE_SPEAKER: "спикер",
  };
  const ROLE_TITLES = {
    ROLE_TEXTS: "контент-менеджерка", ROLE_SMM_PHOTO: "СММ-менеджерка", ROLE_DESIGN: "арт-директор",
    ROLE_MEDIATORS: "старшие медиаторки", ROLE_APPROVE: "маркетолог", ROLE_TRANSLATOR: "", ROLE_ORGANISER: "",
  };
  const STEPS = [
    { id: "form", title: "Спикер заполнил форму", who: "ROLE_SPEAKER", after: [] },
    { id: "org", title: "Форма проверена и дополнена", who: "ROLE_ORGANISER", after: ["form"] },
    { id: "work", title: "Отправлено в работу", who: "ROLE_ORGANISER", after: ["org"] },
    { id: "txtSite", title: "Тексты для сайта (RU)", who: "ROLE_TEXTS", after: ["work"] },
    { id: "txtSoc", title: "Тексты для соцсетей (RU)", who: "ROLE_SMM_PHOTO", after: ["work"] },
    { id: "photo", title: "Фото выбраны", who: "ROLE_SMM_PHOTO", after: ["work"] },
    { id: "design", title: "Дизайн готов", who: "ROLE_DESIGN", after: ["work"] },
    { id: "ruOk", title: "Тексты на русском языке утверждены", who: "ROLE_APPROVE", after: ["txtSite", "txtSoc"] },
    { id: "transl", title: "Тексты переведены (EN, KZ)", who: "ROLE_TRANSLATOR", after: ["ruOk"] },
    { id: "check", title: "Тексты готовы к проверке", who: "", after: ["transl", "photo"] },
    { id: "approved", title: "Тексты утверждены к публикации", who: "ROLE_APPROVE", after: ["check"] },
    { id: "tpl", title: "Готово к выгрузке шаблонов", who: "", after: ["approved", "design"] },
    { id: "sentYK", title: "Шаблоны Яндекса и kino.kz отправлены", who: "ROLE_MEDIATORS", after: ["tpl"], paid: true },
    { id: "links", title: "Готовы ссылки на kino.kz и Яндекс", who: "ROLE_MEDIATORS", after: ["sentYK"], paid: true },
    { id: "sentSite", title: "Шаблон сайта отправлен со ссылками", who: "ROLE_TEXTS", after: ["links", "tpl"] },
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
      why: { ruOk: ["Тексты RU готовы, ждут утверждения"], design: ["Нет ссылки на афишу 1920×1080"] } },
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

  function card(e, i) {
    const r = row(e, i);
    const base = "https://drive.google.com/drive/folders/" + e.d;
    const ev = Object.assign(r, { workUrl: r.docUrl + "#heading=work", folderUrl: base, photosUrl: base + "-photo" });
    if (!e.archived) {
      ev.why = e.why || {};
      ev.orgUrl = "../org.html?d=" + e.d + "&k=mock";
      ev.buyUrl = "../buy.html?d=" + e.d + "&k=mock";
      ev.orgDone = !!e.orgDone;
    }
    return ev;
  }

  function answer(msg) {
    const now = Date.now(); // the real server sends ms
    if (!msg || msg.v !== 1 || !msg.t || msg.t === "bad") return { ok: false, error: "invalid", fields: ["t"] };
    const common = { ok: true, now, roles: ROLES, roleTitles: ROLE_TITLES, steps: STEPS };
    if (msg.action === "cabList") return Object.assign(common, { events: EVENTS.map(row) });
    if (msg.action === "cabCard") {
      const i = EVENTS.findIndex(e => e.d === msg.d);
      if (i < 0) return { ok: false, error: "invalid", fields: ["d"] };
      if (msg.fresh) {   // «обновить сейчас»: pretend the doc moved one step forward
        const e = EVENTS[i], st = states(e.done, e.free);
        const next = ALL.find(id => st[id] === "wait");
        if (next) { e.done.push(next); if (e.why) delete e.why[next]; }
        e.t = Date.now();
      }
      return Object.assign(common, { event: card(EVENTS[i], i) });
    }
    return { ok: false, error: "unknown action" };
  }

  window.CAB_MOCK = {
    post: msg => new Promise(res => setTimeout(() => res(JSON.parse(JSON.stringify(answer(msg)))), msg && msg.fresh ? 2000 : 600)),
  };
})();
