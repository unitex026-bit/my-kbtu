'use strict';
// «Мой КБТУ» — личный портал. Все данные хранятся только на этом устройстве (localStorage).

const STORE_KEY = 'moyKbtu.data';
const RAW_KEY = 'moyKbtu.raw';
const WSP_ORIGIN = 'https://wsp.kbtu.kz';
const DAYS = ['', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const DAYS_FULL = ['', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];

// Буквенная шкала кредитной системы РК (ПРЕДПОЛОЖЕНИЕ: проверить по правилам КБТУ).
const SCALE = [
  [95, 'A', 4.0], [90, 'A-', 3.67], [85, 'B+', 3.33], [80, 'B', 3.0], [75, 'B-', 2.67],
  [70, 'C+', 2.33], [65, 'C', 2.0], [60, 'C-', 1.67], [55, 'D+', 1.33], [50, 'D', 1.0], [0, 'F', 0]
];
// Порог пропусков (ПРЕДПОЛОЖЕНИЕ): >20% — внимание, ≥30% — опасно.

let state = loadData();
let tab = ['today','schedule','grades','attendance','prep','tips','settings'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'today';
let selectedDay = todayDay() || 1;

// ---------- данные ----------
function loadData() {
  try { const s = localStorage.getItem(STORE_KEY); if (s) return JSON.parse(s); } catch (e) {}
  return structuredClone(window.DEMO_DATA);
}
function saveData(d) {
  d.demo = false; d.updatedAt = d.updatedAt || new Date().toISOString();
  localStorage.setItem(STORE_KEY, JSON.stringify(d)); state = d; render();
}
function validate(d) {
  if (!d || typeof d !== 'object') throw new Error('Это не JSON-объект');
  if (!Array.isArray(d.schedule) && !Array.isArray(d.courses)) throw new Error('Нет ни schedule, ни courses');
  d.schedule = d.schedule || []; d.courses = d.courses || []; d.student = d.student || {};
  return d;
}


// ---------- автосинхронизация: зашифрованный файл data.enc.json, который раз в час обновляет GitHub ----------
const KEY_KEY = 'moyKbtu.key';
const SYNC_KEY = 'moyKbtu.sync';
const b64u = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function decryptBox(box, pass) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64u(box.salt), iterations: box.iter, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64u(box.iv) }, key, b64u(box.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}
function syncInfo() { return JSON.parse(localStorage.getItem(SYNC_KEY) || '{}'); }
async function syncNow(passOverride) {
  const pass = passOverride || localStorage.getItem(KEY_KEY);
  if (!pass) return { skipped: true };
  const info = { checkedAt: new Date().toISOString() };
  try {
    const r = await fetch('data.enc.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error('файл с данными пока не опубликован');
    let d;
    try { d = await decryptBox(await r.json(), pass); } catch (e) { throw new Error('не подошёл ключ доступа'); }
    if (passOverride) { localStorage.setItem(KEY_KEY, passOverride); if (typeof prepData !== 'undefined' && !prepData) prepError = null; }
    localStorage.setItem(RAW_KEY, JSON.stringify(d.raw || { pages: [] }));
    info.serverAt = d.updatedAt; info.ok = d.ok; info.error = d.ok ? null : `WSP: ошибка на этапе «${d.stage}»: ${d.error || ''}`;
    if (d.ok) {
      const next = state.demo ? { student: {}, schedule: [], courses: [] } : structuredClone(state);
      if (d.schedule?.length) next.schedule = d.schedule;
      if (d.courses?.length) next.courses = d.courses;
      if (Array.isArray(d.exams) && d.exams.length) next.exams = d.exams;
      if (d.student && Object.keys(d.student).length) next.student = d.student;
      next.updatedAt = d.updatedAt;
      if (!d.schedule?.length || !d.courses?.length) info.error = 'Вход в WSP работает, но часть страниц ещё не разобрана (сборщик настраивается).';
      if (next.schedule.length || next.courses.length) { localStorage.setItem(SYNC_KEY, JSON.stringify(info)); saveData(next); return info; }
    }
  } catch (e) { info.ok = false; info.error = e.message; }
  localStorage.setItem(SYNC_KEY, JSON.stringify(info)); render();
  return info;
}

// ---------- время ----------
function todayDay() { const g = new Date().getDay(); return g === 0 ? 7 : g; } // 1 = пн … 7 = вс
function toMin(t) { const [h, m] = t.split(':').map(Number); return h * 60 + m; }
function nowMin() { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); }
function lessonsOf(day) { return state.schedule.filter(l => l.day === day).sort((a, b) => toMin(a.start) - toMin(b.start)); }
function fmtLeft(min) { if (min < 60) return `через ${min} мин`; const h = Math.floor(min / 60), m = min % 60; return `через ${h} ч${m ? ' ' + m + ' мин' : ''}`; }

// ---------- оценки ----------
function total(c) { return c.totalWsp ?? Math.round(((c.att1 ?? 0) + (c.att2 ?? 0) + (c.final ?? 0)) * 100) / 100; }
const f1 = x => x == null ? '—' : (Math.round(x * 10) / 10).toString();
function letter(score) { return SCALE.find(s => score >= s[0]); }
function semPoints(c) { return Math.round(((c.att1 ?? 0) + (c.att2 ?? 0)) * 100) / 100; }
// Прогноз итога: если экзамена ещё нет — считаем, что экзамен сдан на том же уровне, что и семестр.
function projected(c, mode = 'trend') {
  if (c.final != null) return total(c);
  const sem = semPoints(c), semMax = (c.att1 != null ? 30 : 0) + (c.att2 != null ? 30 : 0);
  if (!semMax) return null;
  const exam = mode === 'max' ? 40 : mode === 'pass' ? 20 : sem / semMax * 40;
  return sem / semMax * 60 + exam;
}
function gpaOf(courses, mode) {
  const list = courses.map(c => ({ c, t: projected(c, mode) })).filter(x => x.t != null);
  if (!list.length) return null;
  const cr = list.reduce((s, x) => s + (x.c.credits || 1), 0);
  return list.reduce((s, x) => s + letter(x.t)[2] * (x.c.credits || 1), 0) / cr;
}
function gpa(courses) { const done = courses.filter(c => c.final != null); return done.length ? gpaOf(done) : null; }
function cls(score, max) { const p = score / max; return p >= 0.8 ? 'good' : p >= 0.6 ? 'warn' : 'bad'; }
const esc = s => String(s ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

// ---------- пропуски по правилу КБТУ ----------
// Пар в неделю × 15 недель = всего занятий; пропустил 30% и больше — ретейк.
const WEEKS = 15, RETAKE = 0.3;
const LAT = { 'А': 'A', 'В': 'B', 'Е': 'E', 'К': 'K', 'М': 'M', 'Н': 'H', 'О': 'O', 'Р': 'P', 'С': 'C', 'Т': 'T', 'Х': 'X' };
const normCode = s => String(s || '').toUpperCase().replace(/[АВЕКМНОРСТХ]/g, ch => LAT[ch]).replace(/\.$/, '');
function weekly(c) {
  const n = state.schedule.filter(l => normCode(l.code) === normCode(c.code))
    .reduce((s, l) => s + (l.slots || (toMin(l.end) - toMin(l.start) >= 110 ? 2 : 1)), 0);
  return n || null;
}
function absInfo(c) {
  const w = weekly(c);
  const planned = w ? w * WEEKS : (c.totalClasses || null);
  const limit = planned ? Math.ceil(planned * RETAKE) : null; // с этого числа пропусков — ретейк
  const abs = c.absences || 0;
  const left = limit != null ? Math.max(0, limit - abs - 1) : null; // сколько ещё можно и не уйти в ретейк
  const rate = planned ? abs / planned : 0;
  const level = limit == null ? 'good' : abs >= limit ? 'bad' : abs >= limit * 0.7 ? 'warn' : 'good';
  return { w, planned, limit, abs, left, rate, level };
}

// ---------- экзамены ----------
function examName(e) {
  const c = state.courses.find(c => normCode(c.code) === normCode(e.code));
  const l = state.schedule.find(l => normCode(l.code) === normCode(e.code));
  return e.subject || c?.name || l?.subject || e.code;
}
function todayISO() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function daysTo(iso) { const [y, m, d] = iso.split('-').map(Number); const t = new Date(); return Math.round((new Date(y, m - 1, d) - new Date(t.getFullYear(), t.getMonth(), t.getDate())) / 864e5); }
function upcomingExams() { const t = todayISO(); return (state.exams || []).filter(e => e.date >= t); }
function fmtDate(iso) { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' }); }
function inDays(n) { return n === 0 ? 'сегодня' : n === 1 ? 'завтра' : `через ${n} ${n % 10 === 1 && n % 100 !== 11 ? 'день' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'дня' : 'дней'}`; }
function examCard(e) {
  const n = daysTo(e.date);
  return `<div class="card lesson"><div class="time"><div>${e.start || '—'}</div><div>${e.end || ''}</div></div><div class="bar" style="background:var(--warn)"></div>
    <div><div><b>${esc(examName(e))}</b></div><div class="small muted"><span class="tag">${inDays(n)}</span>${fmtDate(e.date)}${e.room ? ' · ' + esc(e.room) : ''}</div></div></div>`;
}

// ---------- мотивация дня ----------
const MOTIVATION = [
  'Маленький шаг каждый день сильнее рывка раз в месяц.',
  'Сессия — это марафон. Темп важнее скорости.',
  'Ты уже прошёл 15 недель. Осталось чуть-чуть.',
  'Сделай сегодня то, за что завтрашний ты скажет спасибо.',
  'Не жди настроения. Начни, и настроение подтянется.',
  '25 минут фокуса, 5 минут отдыха. Повтори 4 раза.',
  'Ошибки на практике — это бесплатные уроки перед экзаменом.',
  'Один решённый билет лучше десяти прочитанных.',
  'Сон — тоже подготовка. Мозг запоминает ночью.',
  'Сравнивай себя только с собой вчерашним.',
  'Трудно — значит, ты растёшь.',
  'Хороший GPA собирается из обычных дней.',
  'Сначала самое сложное, потом всё остальное покажется лёгким.',
  'Объясни тему другу. Если получилось — ты её знаешь.',
  'Телефон в другую комнату, и час работы превращается в три.',
  'Каждый балл на аттестации — это минус стресс на финале.',
  'Дисциплина — это помнить, чего ты хочешь.',
  'Не обязательно идеально. Обязательно — сделано.',
  'Повторение через день, через неделю, через месяц: и тема твоя навсегда.',
  'Ты поступил в КБТУ. Значит, справишься и с этим.',
  'Пей воду, выходи на свежий воздух, потом снова в бой.',
  'План на день из трёх пунктов лучше, чем из двадцати.',
  'Спроси преподавателя. Вопрос — это не слабость.',
  'Лучшее время начать было вчера. Следующее лучшее — сейчас.',
  'Отдых — часть плана, а не награда за идеальность.',
  'Не можешь всё — сделай самое важное.',
  'Каждое «присутствовал» в журнале — твоя страховка от ретейка.',
  'Улыбнись: до каникул ближе, чем кажется.',
  'Нефть добывают глубоко. Знания тоже.',
  'Ты делаешь лучше, чем думаешь. Продолжай.'
];
function motivationOfDay() { const d = new Date(); const n = Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 864e5); return MOTIVATION[n % MOTIVATION.length]; }

// ---------- советы ----------
function buildTips() {
  const tips = []; // {p: приоритет (меньше = важнее), icon, title, text}
  for (const e of upcomingExams().slice(0, 4)) {
    const n = daysTo(e.date), c = state.courses.find(c => normCode(c.code) === normCode(e.code));
    let text = `${fmtDate(e.date)}${e.start ? ' в ' + e.start : ''}.`;
    if (c && c.final == null) {
      const sem = semPoints(c);
      const target = SCALE.find(s => s[0] - sem <= 40 * 0.85 && s[0] >= 50); // реалистичная цель: не больше 34/40
      if (target) text += ` Сейчас у тебя ${f1(sem)}/60. Для ${target[1]} нужно ${f1(Math.max(0, target[0] - sem))} из 40 на экзамене.`;
    }
    if (n <= 3) text += ' Сегодня повтори основные темы и реши пару задач на время.';
    else text += ` Раздели подготовку на ${Math.min(n, 5)} дней: каждый день — один блок тем.`;
    tips.push({ p: n <= 3 ? 0 : 2, icon: '📝', title: `Экзамен ${inDays(n)}: ${examName(e)}`, text });
  }
  for (const c of state.courses) {
    const a = absInfo(c);
    if (a.limit != null && a.abs >= a.limit) tips.push({ p: 0, icon: '🚨', title: `${c.name}: ретейк по пропускам`, text: `Пропущено ${a.abs} из ${a.planned} (лимит ${a.limit - 1}). Срочно поговори с эдвайзером или в офисе регистратора, есть ли справки или отработки.` });
    else if (a.level === 'warn') tips.push({ p: 1, icon: '⚠️', title: `${c.name}: мало запаса по пропускам`, text: `Пропущено ${a.abs}, до ретейка осталось ${a.left + 1}. Лучше больше не пропускать.` });
    if (c.final == null && c.att1 != null && c.att2 != null) {
      const sem = semPoints(c);
      if (sem < 30) tips.push({ p: 1, icon: '📉', title: `${c.name}: мало баллов за семестр`, text: `${f1(sem)} из 60. Чтобы закрыть хотя бы на D (50), нужно ${f1(50 - sem)} из 40 на экзамене. Возьми консультацию у преподавателя.` });
      if (c.att2 < c.att1 - 5) tips.push({ p: 3, icon: '↘️', title: `${c.name}: вторая аттестация ниже первой`, text: `Было ${f1(c.att1)}, стало ${f1(c.att2)}. Посмотри, какие темы второй половины курса просели, и начни с них.` });
      const next = SCALE.slice().reverse().find(s => s[0] > projected(c));
      const need = next ? next[0] - sem : null;
      if (next && need <= 34 && need > 0) tips.push({ p: 4, icon: '🎯', title: `${c.name}: можно дотянуть до ${next[1]}`, text: `Нужно ${f1(need)} из 40 на экзамене. По прогнозу ты сейчас на ${letter(projected(c))[1]}.` });
    }
  }
  const general = [
    'Перед экзаменом прорешай билеты прошлых лет: это лучший тренажёр.',
    'Составь шпаргалку-конспект на 1 страницу по каждому предмету. Писать её — уже повторение.',
    'Учись блоками по 25–50 минут, между ними короткий отдых без телефона.',
    'Ночь перед экзаменом — спать, а не зубрить. Утром повтори только главное.'
  ];
  tips.push({ p: 9, icon: '💡', title: 'Совет дня', text: general[new Date().getDate() % general.length] });
  return tips.sort((a, b) => a.p - b.p);
}

// ---------- экраны ----------
function lessonCard(l, mode) {
  return `<div class="card lesson ${mode || ''}">
    <div class="time"><div>${l.start}</div><div>${l.end}</div></div>
    <div class="bar"></div>
    <div><div><b>${esc(l.subject)}</b></div>
      <div class="small muted"><span class="tag">${esc(l.type)}</span>${esc(l.place || 'каб. ' + l.room)} · ${esc(l.teacher)}</div></div>
  </div>`;
}

function viewToday() {
  const d = todayDay(), now = nowMin();
  const list = d ? lessonsOf(d) : [];
  const exams = upcomingExams();
  let hero;
  const cur = list.find(l => toMin(l.start) <= now && now < toMin(l.end));
  const next = list.find(l => toMin(l.start) > now);
  if (exams.length && daysTo(exams[0].date) <= 14) {
    const e = exams[0];
    hero = `<div class="muted small">Ближайший экзамен · ${inDays(daysTo(e.date))}</div><div class="big">${esc(examName(e))}</div><div class="muted">${fmtDate(e.date)}${e.start ? ' · ' + e.start : ''}${e.room ? ' · ' + esc(e.room) : ''}</div>`;
  } else if (cur) hero = `<div class="muted small">Сейчас идёт · до ${cur.end}</div><div class="big">${esc(cur.subject)}</div><div class="muted">каб. ${esc(cur.room)} · ${esc(cur.type)}</div>`;
  else if (next) hero = `<div class="muted small">Следующая пара · ${fmtLeft(toMin(next.start) - now)}</div><div class="big">${esc(next.subject)}</div><div class="muted">${next.start} · каб. ${esc(next.room)} · ${esc(next.type)}</div>`;
  else {
    let nd = d, tries = 0, nl = [];
    do { nd = nd % 7 + 1; nl = lessonsOf(nd); tries++; } while (!nl.length && tries < 7);
    hero = nl.length ? `<div class="muted small">На сегодня пар больше нет 🎉</div><div class="big">${DAYS_FULL[nd]}: ${esc(nl[0].subject)}</div><div class="muted">первая пара в ${nl[0].start}, каб. ${esc(nl[0].room)}</div>`
      : `<div class="big">Расписания пока нет</div>`;
  }
  const tips = buildTips().filter(t => t.p <= 1);
  const g = gpa(state.courses), gp = gpaOf(state.courses);
  return `<div class="card hero">${hero}</div>
    <div class="card motiv">✨ ${esc(motivationOfDay())}</div>
    ${exams.length ? `<h2>Экзамены</h2>${exams.slice(0, 3).map(examCard).join('')}${exams.length > 3 ? `<div class="small muted" style="margin:0 4px 8px">ещё ${exams.length - 3} — во вкладке «Расписание»</div>` : ''}` : ''}
    <h2>Сегодня${d ? ', ' + DAYS_FULL[d].toLowerCase() : ''}</h2>
    ${list.length ? list.map(l => lessonCard(l, now >= toMin(l.end) ? 'past' : (toMin(l.start) <= now ? 'now' : ''))).join('') : '<div class="card empty">Сегодня пар нет</div>'}
    <h2>Коротко</h2>
    <div class="stats">
      <div class="card stat"><div class="v">${state.courses.length}</div><div class="small muted">предметов</div></div>
      <div class="card stat"><div class="v">${avgSoFar()}</div><div class="small muted">ср. % за аттест.</div></div>
      <div class="card stat"><div class="v">${g != null ? g.toFixed(2) : gp != null ? '≈' + gp.toFixed(2) : '—'}</div><div class="small muted">${g != null ? 'GPA' : 'прогноз GPA'}</div></div>
    </div>
    ${tips.length ? `<h2>Обрати внимание</h2>` + tips.map(t => `<div class="card row"><div><b>${t.icon} ${esc(t.title)}</b><div class="small muted">${esc(t.text)}</div></div></div>`).join('') : ''}`;
}
function avgSoFar() {
  let got = 0, max = 0;
  state.courses.forEach(c => { if (c.att1 != null) { got += c.att1; max += 30; } if (c.att2 != null) { got += c.att2; max += 30; } });
  return max ? Math.round(got / max * 100) + '%' : '—';
}

let schedMode = upcomingExams().length ? 'exams' : 'lessons'; // в сессию сразу показываем экзамены
function viewSchedule() {
  const exams = state.exams || [];
  const seg = `<div class="days seg"><button data-mode="lessons" class="${schedMode === 'lessons' ? 'active' : ''}">Пары</button><button data-mode="exams" class="${schedMode === 'exams' ? 'active' : ''}">Экзамены${exams.length ? ' (' + exams.length + ')' : ''}</button></div>`;
  if (schedMode === 'exams') {
    const t = todayISO(), up = exams.filter(e => e.date >= t), past = exams.filter(e => e.date < t);
    return seg + (exams.length ? `${up.map(examCard).join('') || '<div class="card empty">Все экзамены позади 🎉</div>'}
      ${past.length ? `<h2>Прошедшие</h2>${past.map(e => `<div class="card past">${esc(examName(e))} <span class="small muted">· ${fmtDate(e.date)}</span></div>`).join('')}` : ''}`
      : '<div class="card empty">Расписание экзаменов пока не пришло из WSP</div>');
  }
  const tt = todayDay();
  const tabs = [1, 2, 3, 4, 5, 6, 7].map(d => `<button data-day="${d}" class="${d === selectedDay ? 'active' : ''} ${d === tt ? 'today' : ''}">${DAYS[d]}</button>`).join('');
  const list = lessonsOf(selectedDay);
  return `${seg}<div class="days">${tabs}</div>
    <h2>${DAYS_FULL[selectedDay]}</h2>
    ${list.length ? list.map(l => lessonCard(l)).join('') : '<div class="card empty">Пар нет — отдыхай</div>'}`;
}

function viewGrades() {
  const g = gpa(state.courses), gp = gpaOf(state.courses), gmax = gpaOf(state.courses, 'max'), gmin = gpaOf(state.courses, 'pass');
  return `<div class="card"><div class="row"><div><b>${g != null ? 'GPA за семестр' : 'Прогноз GPA'}</b><div class="small muted">${g != null ? 'по выставленным экзаменам' : 'если сдашь экзамены на уровне семестра'}</div></div><div class="grade">${g != null ? g.toFixed(2) : gp != null ? gp.toFixed(2) : '—'}</div></div>
    ${g == null && gp != null ? `<div class="parts"><span>максимум (все экзамены на 40): <b>${gmax.toFixed(2)}</b></span><span>если экзамены на 20/40: <b>${gmin.toFixed(2)}</b></span></div>` : ''}</div>
  <button class="card subj" id="toTips"><b>💡 Советы</b><div class="small muted">Что подтянуть и сколько набрать на экзаменах</div></button>
  <p class="small muted" style="margin:4px">Нажми на предмет — покажу, сколько нужно на экзамене для каждой оценки.</p>
  ${state.courses.map(c => {
    const t = total(c), max = (c.att1 != null ? 30 : 0) + (c.att2 != null ? 30 : 0) + (c.final != null ? 40 : 0);
    const shown = c.final != null ? f1(t) : max ? `${f1(t)}/${max}` : '—';
    const color = max ? cls(t, max) : '';
    const before = semPoints(c), pr = projected(c);
    const needRows = c.final == null ? SCALE.filter(s => s[0] >= 50).map(s => {
      const need = s[0] - before;
      const txt = need <= 0 ? '<span class="good">уже есть</span>' : need > 40 ? '<span class="muted">недостижимо</span>' : `<b>${f1(Math.ceil(need * 10) / 10)}</b> из 40`;
      return `<tr><td>${s[1]} (${s[0]}+)</td><td style="text-align:right">${txt}</td></tr>`;
    }).join('') : '';
    return `<details class="card"><summary>
      <div class="row"><div><b>${esc(c.name)}</b><div class="parts"><span>1 атт: ${f1(c.att1)}</span><span>2 атт: ${f1(c.att2)}</span><span>экз: ${f1(c.final)}</span></div></div>
      <div class="grade ${color}">${shown}<div class="small">${c.final != null ? (c.letterWsp || letter(t)[1]) : pr != null ? 'прогноз ' + letter(pr)[1] : ''}</div></div></div>
      <div class="progress"><div style="width:${Math.min(100, t)}%"></div></div></summary>
      ${needRows ? `<div class="need"><div class="small muted" style="margin-bottom:4px">Нужно на экзамене (при текущих ${before} баллах):</div><table>${needRows}</table></div>` : ''}
      ${journalRows(c)}
    </details>`;
  }).join('')}
  <p class="small muted" style="margin:4px">Аттестации и журнал — из WSP. Экзамен из 40 и шкала A/B/C — по стандарту кредитной системы, прогноз — оценка, а не обещание.</p>`;
}

function journalRows(c) {
  const j = (c.journal || []).filter(e => !e.present || e.mark || e.comment).slice(-8).reverse();
  if (!j.length) return '';
  return `<div class="need"><div class="small muted" style="margin-bottom:4px">Последнее в журнале${c.journalSum != null ? ` · сумма ${f1(c.journalSum)}` : ''}:</div><table>${j.map(e =>
    `<tr><td>${e.date.slice(0, 5)} <span class="muted">${esc(e.lesson)}</span></td><td>${e.present ? '' : '<span class="bad">н/б</span>'}</td><td style="text-align:right">${e.mark ? '<b>+' + f1(e.mark) + '</b>' : ''}</td></tr>${e.comment ? `<tr><td colspan="3" class="small muted">${esc(e.comment)}</td></tr>` : ''}`).join('')}</table></div>`;
}

function viewAttendance() {
  const rows = state.courses.map(c => ({ c, a: absInfo(c) })).sort((x, y) => (y.a.limit ? y.a.abs / y.a.limit : 0) - (x.a.limit ? x.a.abs / x.a.limit : 0));
  return `<p class="small muted" style="margin:4px">Правило: пар в неделю × 15 недель. Пропустишь 30% — ретейк. Сверху — где запас меньше всего.</p>
  ${rows.map(({ c, a }) => {
    const fill = a.limit ? Math.min(100, a.abs / a.limit * 100) : 0;
    const status = a.limit == null ? '' : a.abs >= a.limit ? '<b class="bad">ретейк</b>' : `можно ещё <b>${a.left}</b>`;
    return `<div class="card"><div class="row"><div><b>${esc(c.name)}</b>
      <div class="small muted">пропущено ${a.abs} из ${a.planned ?? '?'}${a.w ? ` (${a.w} в нед. × ${WEEKS})` : ''} · ${status}</div></div>
      <div class="grade ${a.level}">${a.abs}/${a.limit ?? '?'}</div></div>
      <div class="progress"><div style="width:${fill}%;background:var(--${a.level})"></div></div></div>`;
  }).join('')}
  <p class="small muted" style="margin:4px">Справа: пропуски / порог ретейка (30%).</p>`;
}

function viewTips() {
  return `<button class="link" id="tipsBack">‹ Оценки</button><p class="small muted" style="margin:4px">Подсказки по твоим оценкам, пропускам и экзаменам. Обновляются вместе с данными.</p>
  ${buildTips().map(t => `<div class="card"><b>${t.icon} ${esc(t.title)}</b><div class="small" style="margin-top:4px">${esc(t.text)}</div></div>`).join('')}`;
}

function viewSettings() {
  const raw = JSON.parse(localStorage.getItem(RAW_KEY) || 'null');
  return `<h2>Данные</h2>
  <div class="card">
    <div>${state.demo ? 'Сейчас показаны <b>демо-данные</b> (выдуманные).' : `Данные из WSP, обновлены ${new Date(state.updatedAt).toLocaleString('ru-RU')}.`}</div>
    <div class="small muted" style="margin-top:6px">Всё хранится только на этом устройстве. Пароль от WSP приложение не знает и не хранит.</div>
  </div>
  <div class="card">
    <b>Автообновление из WSP</b>
    ${(() => { const i = syncInfo(); const has = !!localStorage.getItem(KEY_KEY);
      return `<div class="small muted" style="margin:6px 0">${has ? `Ключ сохранён. Последняя проверка: ${i.checkedAt ? new Date(i.checkedAt).toLocaleString('ru-RU') : '—'}${i.serverAt ? `, данные из WSP от ${new Date(i.serverAt).toLocaleString('ru-RU')}` : ''}.` : 'Введи ключ доступа (DATA_KEY из настроек GitHub), чтобы приложение само подтягивало данные.'}</div>
      ${i.error ? `<div class="small warn" style="margin-bottom:6px">${esc(i.error)}</div>` : ''}`; })()}
    <input id="keyBox" type="password" autocomplete="off" placeholder="Ключ доступа" style="width:100%;padding:10px;border-radius:12px;border:1px solid var(--line);background:var(--bg);color:var(--text);font-size:15px">
    <button class="btn" id="syncBtn">Обновить сейчас</button>
    <div class="small" id="syncMsg" style="margin-top:6px"></div>
  </div>
  <div class="card">
    <b>Импорт вручную</b>
    <div class="small muted" style="margin:6px 0">Вставь JSON с данными (его будет выдавать сборщик на странице WSP) и нажми «Загрузить».</div>
    <textarea id="importBox" placeholder='{"schedule":[...],"courses":[...]}'></textarea>
    <button class="btn" id="importBtn">Загрузить</button>
    <button class="btn ghost" id="exportBtn">Скопировать мои данные</button>
    <div class="small" id="importMsg" style="margin-top:6px"></div>
  </div>
  ${raw ? `<div class="card"><b>Сырые таблицы из WSP</b><div class="small muted">Получено ${raw.pages.length} стр. — нужно для настройки сборщика.</div>
    <button class="btn ghost" id="copyRaw">Скопировать сырые данные</button></div>` : ''}
  <div class="card">
    <button class="btn danger" id="resetBtn">Сбросить и показать демо</button>
  </div>
  <h2>Как поставить на главный экран</h2>
  <div class="card small">
    <b>iPhone (Safari):</b> кнопка «Поделиться» → «На экран „Домой“».<br>
    <b>Android (Chrome):</b> меню ⋮ → «Добавить на главный экран».<br>
    <b>MacBook:</b> Safari → Файл → «Добавить в Dock», или Chrome → значок установки в адресной строке.
  </div>`;
}

// ---------- отрисовка ----------
function render() {
  const s = state.student || {};
  if (s.name && !s.semester && s.program) s.semester = s.program;
  document.getElementById('hello').textContent = s.name && s.name !== 'Студент' ? `Привет, ${(s.name.split(' ')[1] || s.name.split(' ')[0])}!` : 'Привет!';
  const d = new Date();
  document.getElementById('sub').textContent = d.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }) + (s.semester ? ' · ' + s.semester : '');
  const b = document.getElementById('dataBadge');
  b.textContent = state.demo ? 'демо' : 'из WSP'; b.className = 'badge' + (state.demo ? ' demo' : '');
  const views = { today: viewToday, schedule: viewSchedule, grades: viewGrades, attendance: viewAttendance, tips: viewTips, prep: viewPrep, settings: viewSettings };
  document.getElementById('view').innerHTML = views[tab]();
  document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('active', x.dataset.tab === tab));
  bindView();
  if (tab === 'prep') bindPrep();
}
function bindView() {
  document.querySelectorAll('.days button[data-day]').forEach(x => x.onclick = () => { selectedDay = +x.dataset.day; render(); });
  document.querySelectorAll('.days button[data-mode]').forEach(x => x.onclick = () => { schedMode = x.dataset.mode; render(); });
  const ib = document.getElementById('importBtn');
  if (ib) ib.onclick = () => {
    const msg = document.getElementById('importMsg');
    try { saveData(validate(JSON.parse(document.getElementById('importBox').value))); tab = 'today'; render(); }
    catch (e) { msg.textContent = 'Ошибка: ' + e.message; msg.className = 'small bad'; }
  };
  const sb = document.getElementById('syncBtn');
  if (sb) sb.onclick = async () => {
    const v = document.getElementById('keyBox').value.trim();
    sb.textContent = 'Обновляю…';
    const i = await syncNow(v || undefined);
    if (i.skipped) { document.getElementById('syncMsg').textContent = 'Сначала введи ключ доступа.'; sb.textContent = 'Обновить сейчас'; }
  };
  const eb = document.getElementById('exportBtn');
  if (eb) eb.onclick = () => navigator.clipboard.writeText(JSON.stringify(state, null, 2)).then(() => { eb.textContent = 'Скопировано ✓'; });
  const cr = document.getElementById('copyRaw');
  if (cr) cr.onclick = () => navigator.clipboard.writeText(localStorage.getItem(RAW_KEY)).then(() => { cr.textContent = 'Скопировано ✓'; });
  const tbk = document.getElementById('tipsBack');
  if (tbk) tbk.onclick = () => { tab = 'grades'; render(); };
  const tt = document.getElementById('toTips');
  if (tt) tt.onclick = () => { tab = 'tips'; render(); window.scrollTo(0, 0); };
  const rb = document.getElementById('resetBtn');
  if (rb) rb.onclick = () => { localStorage.removeItem(STORE_KEY); localStorage.removeItem(RAW_KEY); localStorage.removeItem(KEY_KEY); localStorage.removeItem(SYNC_KEY); state = structuredClone(window.DEMO_DATA); render(); };
}
document.querySelectorAll('.tabs button').forEach(x => x.onclick = () => { tab = x.dataset.tab; render(); window.scrollTo(0, 0); });

// Приём данных от сборщика, запущенного на странице WSP (только с wsp.kbtu.kz).
window.addEventListener('message', e => {
  if (e.origin !== WSP_ORIGIN || !e.data || e.data.app !== 'moy-kbtu') return;
  if (e.data.kind === 'data') { try { saveData(validate(e.data.payload)); } catch (err) { return; } }
  if (e.data.kind === 'raw') {
    const raw = JSON.parse(localStorage.getItem(RAW_KEY) || '{"pages":[]}');
    raw.pages = raw.pages.filter(p => p.title !== e.data.payload.title).concat(e.data.payload);
    localStorage.setItem(RAW_KEY, JSON.stringify(raw)); render();
  }
  e.source && e.source.postMessage({ app: 'moy-kbtu', kind: 'ack' }, e.origin);
});

render();
syncNow().then(() => loadPrep());
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
setInterval(() => { if (tab === 'today') render(); }, 60000); // «следующая пара через N мин» обновляется сама
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
