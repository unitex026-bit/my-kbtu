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
const ABS_WARN = 0.2, ABS_BAD = 0.3;

let state = loadData();
let tab = ['today','schedule','grades','attendance','settings'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'today';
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
    if (passOverride) localStorage.setItem(KEY_KEY, passOverride);
    localStorage.setItem(RAW_KEY, JSON.stringify(d.raw || { pages: [] }));
    info.serverAt = d.updatedAt; info.ok = d.ok; info.error = d.ok ? null : `WSP: ошибка на этапе «${d.stage}»: ${d.error || ''}`;
    if (d.ok) {
      const next = state.demo ? { student: {}, schedule: [], courses: [] } : structuredClone(state);
      if (d.schedule?.length) next.schedule = d.schedule;
      if (d.courses?.length) next.courses = d.courses;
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
function gpa(courses) {
  const done = courses.filter(c => c.final != null).map(c => ({ ...c, credits: c.credits || 1 }));
  if (!done.length) return null;
  const cr = done.reduce((s, c) => s + c.credits, 0);
  return done.reduce((s, c) => s + letter(total(c))[2] * c.credits, 0) / cr;
}
function cls(score, max) { const p = score / max; return p >= 0.8 ? 'good' : p >= 0.6 ? 'warn' : 'bad'; }
function absRate(c) { return c.totalClasses ? (c.absences || 0) / c.totalClasses : 0; }
function absCls(c) { const r = absRate(c); return r >= ABS_BAD ? 'bad' : r > ABS_WARN ? 'warn' : 'good'; }
const esc = s => String(s ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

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
  let hero;
  const cur = list.find(l => toMin(l.start) <= now && now < toMin(l.end));
  const next = list.find(l => toMin(l.start) > now);
  if (cur) hero = `<div class="muted small">Сейчас идёт · до ${cur.end}</div><div class="big">${esc(cur.subject)}</div><div class="muted">каб. ${esc(cur.room)} · ${esc(cur.type)}</div>`;
  else if (next) hero = `<div class="muted small">Следующая пара · ${fmtLeft(toMin(next.start) - now)}</div><div class="big">${esc(next.subject)}</div><div class="muted">${next.start} · каб. ${esc(next.room)} · ${esc(next.type)}</div>`;
  else {
    let nd = d, tries = 0, nl = [];
    do { nd = nd % 7 + 1; nl = lessonsOf(nd); tries++; } while (!nl.length && tries < 7);
    hero = nl.length ? `<div class="muted small">На сегодня пар больше нет 🎉</div><div class="big">${DAYS_FULL[nd]}: ${esc(nl[0].subject)}</div><div class="muted">первая пара в ${nl[0].start}, каб. ${esc(nl[0].room)}</div>`
      : `<div class="big">Расписания пока нет</div>`;
  }
  const risky = state.courses.filter(c => absCls(c) !== 'good' || (c.att1 != null && c.att1 < 15));
  const g = gpa(state.courses);
  return `<div class="card hero">${hero}</div>
    <h2>Сегодня${d ? ', ' + DAYS_FULL[d].toLowerCase() : ''}</h2>
    ${list.length ? list.map(l => lessonCard(l, now >= toMin(l.end) ? 'past' : (toMin(l.start) <= now ? 'now' : ''))).join('') : '<div class="card empty">Сегодня пар нет</div>'}
    <h2>Коротко</h2>
    <div class="stats">
      <div class="card stat"><div class="v">${state.courses.length}</div><div class="small muted">предметов</div></div>
      <div class="card stat"><div class="v">${avgSoFar()}</div><div class="small muted">ср. % за аттест.</div></div>
      <div class="card stat"><div class="v">${g == null ? '—' : g.toFixed(2)}</div><div class="small muted">GPA</div></div>
    </div>
    ${risky.length ? `<h2>Обрати внимание</h2>` + risky.map(c => `<div class="card row"><div><b>${esc(c.name)}</b><div class="small muted">${absCls(c) !== 'good' ? `пропуски ${Math.round(absRate(c) * 100)}%` : 'низкая 1-я аттестация'}</div></div><div class="grade ${absCls(c) !== 'good' ? absCls(c) : 'warn'}">!</div></div>`).join('') : ''}`;
}
function avgSoFar() {
  let got = 0, max = 0;
  state.courses.forEach(c => { if (c.att1 != null) { got += c.att1; max += 30; } if (c.att2 != null) { got += c.att2; max += 30; } });
  return max ? Math.round(got / max * 100) + '%' : '—';
}

function viewSchedule() {
  const t = todayDay();
  const tabs = [1, 2, 3, 4, 5, 6, 7].map(d => `<button data-day="${d}" class="${d === selectedDay ? 'active' : ''} ${d === t ? 'today' : ''}">${DAYS[d]}</button>`).join('');
  const list = lessonsOf(selectedDay);
  return `<div class="days">${tabs}</div>
    <h2>${DAYS_FULL[selectedDay]}</h2>
    ${list.length ? list.map(l => lessonCard(l)).join('') : '<div class="card empty">Пар нет — отдыхай</div>'}`;
}

function viewGrades() {
  const g = gpa(state.courses);
  return `<div class="card row"><div><b>GPA за семестр</b><div class="small muted">считается по предметам с выставленным экзаменом</div></div><div class="grade">${g == null ? '—' : g.toFixed(2)}</div></div>
  <p class="small muted" style="margin:4px">Нажми на предмет — покажу, сколько нужно на экзамене для каждой оценки.</p>
  ${state.courses.map(c => {
    const t = total(c), max = (c.att1 != null ? 30 : 0) + (c.att2 != null ? 30 : 0) + (c.final != null ? 40 : 0);
    const shown = c.final != null ? f1(t) : max ? `${f1(t)}/${max}` : '—';
    const color = max ? cls(t, max) : '';
    const before = Math.round(((c.att1 ?? 0) + (c.att2 ?? 0)) * 100) / 100;
    const needRows = c.final == null ? SCALE.filter(s => s[0] >= 50).map(s => {
      const need = s[0] - before;
      const txt = need <= 0 ? '<span class="good">уже есть</span>' : need > 40 ? '<span class="muted">недостижимо</span>' : `<b>${f1(Math.ceil(need * 10) / 10)}</b> из 40`;
      return `<tr><td>${s[1]} (${s[0]}+)</td><td style="text-align:right">${txt}</td></tr>`;
    }).join('') : '';
    return `<details class="card"><summary>
      <div class="row"><div><b>${esc(c.name)}</b><div class="parts"><span>1 атт: ${f1(c.att1)}</span><span>2 атт: ${f1(c.att2)}</span><span>экз: ${f1(c.final)}</span></div></div>
      <div class="grade ${color}">${shown}${c.final != null ? `<div class="small">${c.letterWsp || letter(t)[1]}</div>` : ''}</div></div>
      <div class="progress"><div style="width:${Math.min(100, t)}%"></div></div></summary>
      ${needRows ? `<div class="need"><div class="small muted" style="margin-bottom:4px">Нужно на экзамене (при текущих ${before} баллах):</div><table>${needRows}</table></div>` : ''}
      ${journalRows(c)}
    </details>`;
  }).join('')}
  <p class="small muted" style="margin:4px">Аттестации и журнал — из WSP. Экзамен из 40 и шкала A/B/C — моё предположение по стандарту КБТУ.</p>`;
}

function journalRows(c) {
  const j = (c.journal || []).filter(e => !e.present || e.mark || e.comment).slice(-8).reverse();
  if (!j.length) return '';
  return `<div class="need"><div class="small muted" style="margin-bottom:4px">Последнее в журнале${c.journalSum != null ? ` · сумма ${f1(c.journalSum)}` : ''}:</div><table>${j.map(e =>
    `<tr><td>${e.date.slice(0, 5)} <span class="muted">${esc(e.lesson)}</span></td><td>${e.present ? '' : '<span class="bad">н/б</span>'}</td><td style="text-align:right">${e.mark ? '<b>+' + f1(e.mark) + '</b>' : ''}</td></tr>${e.comment ? `<tr><td colspan="3" class="small muted">${esc(e.comment)}</td></tr>` : ''}`).join('')}</table></div>`;
}

function viewAttendance() {
  const sorted = [...state.courses].sort((a, b) => absRate(b) - absRate(a));
  return `<p class="small muted" style="margin:4px">Сверху — где больше всего пропусков. Пороги 20% и 30% пока предположение.</p>
  ${sorted.map(c => {
    const r = absRate(c), left = c.totalClasses ? Math.max(0, Math.floor(c.totalClasses * ABS_BAD) - c.absences) : null;
    return `<div class="card"><div class="row"><div><b>${esc(c.name)}</b>
      <div class="small muted">пропущено ${c.absences ?? '?'} из ${c.totalClasses ?? '?'}${left != null ? ` · можно ещё ~${left}` : ''}</div></div>
      <div class="grade ${absCls(c)}">${Math.round(r * 100)}%</div></div>
      <div class="progress"><div style="width:${Math.min(100, r / ABS_BAD * 100)}%;background:var(--${absCls(c) === 'good' ? 'good' : absCls(c) === 'warn' ? 'warn' : 'bad'})"></div></div></div>`;
  }).join('')}`;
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
  const views = { today: viewToday, schedule: viewSchedule, grades: viewGrades, attendance: viewAttendance, settings: viewSettings };
  document.getElementById('view').innerHTML = views[tab]();
  document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('active', x.dataset.tab === tab));
  bindView();
}
function bindView() {
  document.querySelectorAll('.days button').forEach(x => x.onclick = () => { selectedDay = +x.dataset.day; render(); });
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
syncNow();
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
setInterval(() => { if (tab === 'today') render(); }, 60000); // «следующая пара через N мин» обновляется сама
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
