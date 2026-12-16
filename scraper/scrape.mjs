// Автосборщик «Мой КБТУ».
// Входит в WSP (wsp.kbtu.kz) с логином и паролем из секретов GitHub, собирает страницы,
// шифрует результат ключом DATA_KEY и кладёт в site/data.enc.json. Открытого текста
// с твоими данными нигде не остаётся: ни в логах, ни в репозитории.
//
// Переменные окружения: WSP_LOGIN, WSP_PASSWORD, DATA_KEY.
// Локальная отладка (на своём Маке): HEADFUL=1 node scrape.mjs — покажет окно браузера.
import { chromium } from 'playwright';
import { writeFile } from 'node:fs/promises';
import { encryptJson } from './crypto.mjs';

const BASE = 'https://wsp.kbtu.kz/';
// trim(): частая ошибка — лишний пробел или перенос строки при вставке секрета.
const WSP_LOGIN = process.env.WSP_LOGIN?.trim(), WSP_PASSWORD = process.env.WSP_PASSWORD?.trim(), DATA_KEY = process.env.DATA_KEY?.trim();
if (!WSP_LOGIN || !WSP_PASSWORD || !DATA_KEY) { console.error('Нужны WSP_LOGIN, WSP_PASSWORD, DATA_KEY'); process.exit(1); }

// Разделы, которые ищем в меню WSP после входа (рус/каз/англ). ПРЕДПОЛОЖЕНИЕ: точные
// названия пунктов уточним по скриншотам.
const SECTIONS = {
  // Названия ссылок на «Рабочем столе» WSP (по скриншоту от 16.12.2026, русский интерфейс).
  schedule: /^\s*Расписание\s+обучающегося\s*$/,
  exams: /Расписание\s+экзаменов\s+обучающегося/,
  grades: /^\s*Просмотр\s+аттестации\s*$/,
  journal: /^\s*Журнал\s+обучающегося\s*$/,
  transcript: /^\s*Транскрипт\s*$/
};

const log = (...a) => console.log('[moy-kbtu]', ...a); // без персональных данных!
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function waitVaadin(page) {
  // Vaadin показывает .v-loading-indicator, пока ждёт сервер.
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await sleep(1200);
}

async function login(page) {
  const step = name => { result.loginStep = name; log('вход:', name); };
  step('открываю WSP');
  const resp = await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  log('WSP ответил:', resp?.status());
  page.on('requestfailed', r => log('запрос не прошёл:', r.url().slice(0, 80), r.failure()?.errorText));
  // Кнопки-иконки Vaadin (флаг, «войти») могут иметь нулевой размер, пока не загрузилась картинка,
  // поэтому ждём их появления в DOM и нажимаем через JS, как это сделал бы обычный клик.
  const clickIcon = name => page.evaluate(n => {
    const img = [...document.querySelectorAll('img')].find(i => i.src.includes(n));
    const btn = img && img.closest('.v-button');
    if (btn) btn.click();
    return !!btn;
  }, name);
  await page.locator('img[src*="login_24.png"]').first().waitFor({ state: 'attached', timeout: 60000 });
  step('русский язык');
  if (await clickIcon('flags/ru.png')) {
    await page.getByText('Рабочий стол').first().waitFor({ timeout: 30000 }).catch(() => {});
    await waitVaadin(page);
    await page.locator('img[src*="login_24.png"]').first().waitFor({ state: 'attached', timeout: 60000 });
  }
  step('открываю форму входа');
  const pass = page.locator('input[type=password]').first();
  if (!(await pass.isVisible().catch(() => false))) await clickIcon('login_24.png');
  await pass.waitFor({ state: 'visible', timeout: 30000 });
  step('ввожу логин');
  // Поле «Пользователь» — Vaadin ComboBox (.v-filterselect-input).
  const user = page.locator('input.v-filterselect-input:visible, input.v-textfield:not([type=password]):visible').first();
  await user.click({ timeout: 15000 });
  await user.fill('');
  await user.pressSequentially(WSP_LOGIN, { delay: 30 });
  await sleep(800);
  // В Vaadin ComboBox введённое значение фиксируется по Enter (Tab может его сбросить).
  await page.keyboard.press('Enter');
  await waitVaadin(page);
  const kept = await user.inputValue().catch(() => '');
  log('логин в поле сохранился:', kept.trim().toLowerCase() === WSP_LOGIN.trim().toLowerCase() ? 'да' : `нет (длина ${kept.length} из ${WSP_LOGIN.length})`);
  step('ввожу пароль');
  await pass.click();
  await pass.fill(WSP_PASSWORD);
  step('нажимаю «Вход»');
  await page.locator('.v-button', { hasText: /^\s*(Вход|Кіру|Login)\s*$/ }).first().click({ timeout: 15000 });
  let gone = await pass.waitFor({ state: 'hidden', timeout: 15000 }).then(() => true, () => false);
  if (!gone) {
    log('после клика форма на месте, пробую Enter в поле пароля');
    await pass.press('Enter');
    gone = await pass.waitFor({ state: 'hidden', timeout: 20000 }).then(() => true, () => false);
  }
  if (!gone) {
    const st = await page.evaluate(() => ({ url: location.href, text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 250),
      passLen: document.querySelector('input[type=password]')?.value.length })).catch(() => ({}));
    log('состояние формы:', JSON.stringify(st));
  }
  if (!gone) {
    // Текст уведомления WSP («неверный пароль» и т.п.) — без персональных данных.
    const note = await page.locator('.v-Notification, .v-errorindicator, .v-label-failure, .v-tooltip').allInnerTexts().catch(() => []);
    throw new Error('LOGIN_FAILED: форма входа не исчезла. Сообщение WSP: ' + (note.join(' | ').replace(/\s+/g, ' ').slice(0, 200) || 'нет'));
  }
  await waitVaadin(page);
  step('готово');
}

// Снимает со страницы все таблицы Vaadin/HTML и видимый текст.
async function snapshot(page, name) {
  return page.evaluate(name => {
    const clean = s => (s || '').replace(/\s+/g, ' ').trim();
    const tables = [];
    document.querySelectorAll('.v-table').forEach(t => {
      const head = [...t.querySelectorAll('.v-table-header .v-table-caption-container')].map(e => clean(e.textContent));
      const rows = [...t.querySelectorAll('.v-table-body tr')].map(tr => [...tr.querySelectorAll('td')].map(td => clean(td.innerText)));
      if (rows.length) tables.push({ kind: 'v-table', head, rows });
    });
    document.querySelectorAll('.v-grid').forEach(g => {
      const head = [...g.querySelectorAll('thead th')].map(e => clean(e.textContent));
      const rows = [...g.querySelectorAll('tbody tr')].map(tr => [...tr.querySelectorAll('td')].map(td => clean(td.innerText)));
      if (rows.length) tables.push({ kind: 'v-grid', head, rows });
    });
    document.querySelectorAll('table').forEach(t => {
      if (t.closest('.v-table, .v-grid')) return;
      const rows = [...t.rows].map(r => [...r.cells].map(c => clean(c.innerText)));
      if (rows.length > 1 && rows.some(r => r.length > 2)) tables.push({ kind: 'html', head: rows[0], rows: rows.slice(1) });
    });
    return { name, url: location.href, text: document.body.innerText.slice(0, 20000), tables };
  }, name);
}


// Расписание в WSP — сетка Пн..Вс, где пары нарисованы отдельными плашками поверх сетки
// (текст вида «MAT1247 Исчисление 1 Тұрсынжанова Ә.А. Л 312 (14:00-15:00)»).
// День определяем по тому, под каким заголовком (Пн, Вт, ...) стоит плашка.
async function scheduleBlocks(page) {
  return page.evaluate(() => {
    const DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
    const all = [...document.querySelectorAll('body *')];
    const heads = all.filter(e => DAYS.includes(e.textContent.trim()) && e.children.length === 0)
      .map(e => { const r = e.getBoundingClientRect(); return { day: DAYS.indexOf(e.textContent.trim()) + 1, x: r.left + r.width / 2 }; })
      .filter(h => h.x > 0);
    const TIME = /\(\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}\)\s*$/;
    const blocks = all.filter(e => TIME.test(e.innerText || '') && ![...e.children].some(c => TIME.test(c.innerText || '')));
    return blocks.map(e => {
      const r = e.getBoundingClientRect(), cx = r.left + r.width / 2;
      let best = null; for (const h of heads) if (!best || Math.abs(h.x - cx) < Math.abs(best.x - cx)) best = h;
      return { text: e.innerText.replace(/\s+/g, ' ').trim(), day: best ? best.day : null };
    });
  });
}

// Шапка «Образовательная программа / ID / Студент / Год обучения».
function parseStudent(text) {
  const get = label => (text.match(new RegExp(label + '\\s*[\\t:]?\\s*([^\\n\\t]+)')) || [])[1]?.trim() || null;
  return { name: get('Студент'), program: get('Образовательная программа'), id: get('\\bID'), course: get('Год обучения') };
}


// «Журнал обучающегося»: у каждой дисциплины своя таблица (выбор в списке «Дисциплины»),
// внизу итог: «Общая сумма оценок:38.0 Итоговое количество присутствия: 11 Итоговое количество отсутствия: 1».
async function journalAll(page) {
  const out = [];
  // Третий выпадающий список на странице — «Дисциплины» (первые два: Год и Семестр).
  const combo = page.locator('.v-filterselect').nth(2);
  const openList = async () => { await combo.locator('.v-filterselect-button').click(); await sleep(800); };
  await openList();
  const options = await page.locator('.v-filterselect-suggestmenu td.gwt-MenuItem, .v-filterselect-suggestmenu .gwt-MenuItem')
    .allInnerTexts().then(a => a.map(t => t.trim()).filter(Boolean));
  await page.keyboard.press('Escape');
  for (const opt of options) {
    await openList();
    await page.locator('.v-filterselect-suggestmenu .gwt-MenuItem', { hasText: opt }).first().click();
    await waitVaadin(page);
    const data = await page.evaluate(() => {
      const clean = s => (s || '').replace(/\s+/g, ' ').trim();
      const rows = [...document.querySelectorAll('.v-table-body tr')].map(tr => [...tr.querySelectorAll('td')].map(td => clean(td.innerText)));
      const text = document.body.innerText;
      return { rows, total: (text.match(/Общая сумма оценок:\s*([\d.,]+)/) || [])[1] || null,
        present: (text.match(/количество присутствия:\s*(\d+)/) || [])[1] || null,
        absent: (text.match(/количество отсутствия:\s*(\d+)/) || [])[1] || null };
    });
    out.push({ option: opt, code: (opt.match(/\(([^()]+)\)\s*\([^()]+\)\s*$/) || [])[1]?.replace(/\.$/, '') || null, ...data });
  }
  return out;
}

// Все кликабельные пункты меню после входа — чтобы понять навигацию WSP.
async function menuItems(page) {
  return page.evaluate(() => [...document.querySelectorAll('.v-menubar-menuitem, .v-button, .v-link, .v-tree-node-caption, .v-tabsheet-tabitem')]
    .map(e => e.innerText.replace(/\s+/g, ' ').trim()).filter(t => t && t.length < 80));
}

async function openSection(page, re) {
  const loc = page.locator('.v-menubar-menuitem, .v-button, .v-link, .v-tree-node-caption, .v-tabsheet-tabitem, a', { hasText: re });
  if (!(await loc.count())) return false;
  await loc.first().click();
  await waitVaadin(page);
  // Подменю у Vaadin MenuBar раскрывается отдельным попапом — пробуем пункт внутри него.
  const sub = page.locator('.v-menubar-popup .v-menubar-menuitem', { hasText: re });
  if (await sub.count()) { await sub.first().click(); await waitVaadin(page); }
  return true;
}

// ---------- разбор (ПРЕДПОЛОЖЕНИЯ, уточним по настоящим страницам) ----------
const num = s => { const m = String(s ?? '').replace(',', '.').match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : null; };

const LESSON_RE = /^(\S+?)\.?\s+(.+?)\s+(\S+\s+[^\s.]\.(?:[^\s.]\.?|\.)?)\s+(Л|П|Лаб|ЛБ)\s+(.*?)\s*\((\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\)\s*$/;
const TYPES = { 'Л': 'Лекция', 'П': 'Практика', 'Лаб': 'Лаб', 'ЛБ': 'Лаб' };
const pad = t => t.padStart(5, '0');

function parseSchedule(blocks) {
  const out = [];
  for (const b of blocks || []) {
    const m = b.text.match(LESSON_RE);
    if (!m || !b.day) continue;
    const [, code, subject, teacher, type, place, start, end] = m;
    out.push({ day: b.day, start: pad(start), end: pad(end), code, subject, type: TYPES[type] || type,
      room: place.replace(/\s*\(.*$/, '') || place, place, teacher: teacher.replace(/\.\.$/, '.') });
  }
  out.sort((a, b) => a.day - b.day || a.start.localeCompare(b.start));
  // Склеиваем подряд идущие часы одной пары (08:00-09:00 + 09:00-10:00 → 08:00-10:00).
  const merged = [];
  for (const l of out) {
    const p = merged[merged.length - 1];
    if (p && p.day === l.day && p.code === l.code && p.type === l.type && p.place === l.place && p.end === l.start) { p.end = l.end; p.slots++; }
    else merged.push({ ...l, slots: 1 }); // slots — сколько отдельных пар (часов) склеено
  }
  return merged;
}

// «Просмотр аттестации»: строки «КОД | Название | 1 атт | 2 атт | ... | ... | ...» без заголовков.
// ПРЕДПОЛОЖЕНИЕ: 5-я колонка — экзамен, дальше итог и буква (сейчас пустые, проверим после финалов).
function parseGrades(page) {
  const out = [], seen = new Set();
  for (const t of page?.tables || []) {
    for (const r of [t.head, ...t.rows]) {
      if (!r || r.length < 4 || !/^[A-Z]{2,4}\d{3,4}[A-Za-zА-Яа-я]?\.?$/.test(r[0]) || seen.has(r[0])) continue;
      seen.add(r[0]);
      out.push({ code: r[0].replace(/\.$/, ''), name: r[1], credits: null, att1: num(r[2]), att2: num(r[3]),
        final: num(r[4]), totalWsp: num(r[5]), letterWsp: r[6] || null, absences: null, totalClasses: null });
    }
  }
  return out;
}


// «Расписание экзаменов обучающегося». ПРЕДПОЛОЖЕНИЕ о формате: строки с датой дд.мм.гггг,
// временем и кодом дисциплины. Уточню по первому настоящему сбору (сырые данные сохраняются).
function parseExams(page) {
  const out = [];
  const CODE = /\b([A-Z]{2,4}\d{3,4}[A-Za-zА-Яа-я]?)\.?(?=\s|$)/;
  const rows = [];
  for (const t of page?.tables || []) for (const r of [t.head, ...t.rows]) if (r) rows.push(r.join(' | '));
  if (!rows.length && page?.text) rows.push(...page.text.split('\n'));
  for (const line of rows) {
    const date = line.match(/(\d{2})\.(\d{2})\.(\d{4})/);
    const code = line.match(CODE);
    if (!date || !code) continue;
    const time = line.match(/(\d{1,2}:\d{2})(?:\s*-\s*(\d{1,2}:\d{2}))?/);
    out.push({ date: `${date[3]}-${date[2]}-${date[1]}`, start: time ? time[1].padStart(5, '0') : null, end: time?.[2]?.padStart(5, '0') || null,
      code: code[1], raw: line.slice(0, 300) });
  }
  return out.sort((a, b) => (a.date + (a.start || '')).localeCompare(b.date + (b.start || '')));
}


// «Расписание экзаменов»: сетка, где колонки — даты («17 Дек.»), блоки «CODE Предмет, Преподаватель, ауд. (11:30-13:30)».
// По умолчанию WSP может показать не тот семестр, поэтому сначала выбираем нужный.
async function examBlocks(page) {
  const now = new Date(), m = now.getMonth() + 1, y0 = m >= 8 ? now.getFullYear() : now.getFullYear() - 1;
  const wantSem = (m >= 8 || m === 1) ? 'Осенний' : 'Весенний', wantYear = `${y0}-${y0 + 1}`;
  // На странице два списка: «Год» и «Семестр». По умолчанию они пустые, и сетка тоже пустая.
  const pick = async (input, value) => {
    await input.click(); await input.fill(''); await input.pressSequentially(value.slice(0, 4), { delay: 40 });
    const opt = page.locator('.v-filterselect-suggestmenu td, .v-filterselect-suggestmenu span').filter({ hasText: value }).first();
    if (await opt.isVisible({ timeout: 3000 }).catch(() => false)) await opt.click(); else await input.press('Enter');
    await waitVaadin(page); await page.waitForTimeout(1500);
    return input.inputValue().catch(() => '?');
  };
  const box = page.locator('input.v-filterselect-input');
  const n = await box.count();
  if (n >= 2) {
    const yr = box.nth(n - 2), sem = box.nth(n - 1);
    if ((await yr.inputValue().catch(() => '')) !== wantYear) log('год экзаменов →', await pick(yr, wantYear));
    if ((await sem.inputValue().catch(() => '')) !== wantSem) log('семестр экзаменов →', await pick(sem, wantSem));
  } else log('экзамены: не нашёл списки год/семестр, найдено', n);
  return page.evaluate(() => {
    const MON = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
    const HEAD = /^(\d{1,2})\s+([А-Яа-я]{3})/;
    const all = [...document.querySelectorAll('body *')];
    const heads = all.filter(e => e.children.length === 0 && HEAD.test(e.textContent.trim()) && MON.includes(e.textContent.trim().match(HEAD)[2]))
      .map(e => { const r = e.getBoundingClientRect(); const [, d, mon] = e.textContent.trim().match(HEAD); return { d: +d, m: MON.indexOf(mon) + 1, x: r.left + r.width / 2 }; })
      .filter(h => h.x > 0);
    const TIME = /\(\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}\)\s*$/;
    const blocks = all.filter(e => TIME.test(e.innerText || '') && ![...e.children].some(c => TIME.test(c.innerText || '')));
    return blocks.map(e => {
      const r = e.getBoundingClientRect(), cx = r.left + r.width / 2;
      let best = null; for (const h of heads) if (!best || Math.abs(h.x - cx) < Math.abs(best.x - cx)) best = h;
      return { text: e.innerText.replace(/\s+/g, ' ').trim(), d: best?.d, m: best?.m };
    });
  });
}
function parseExamBlocks(blocks) {
  const now = new Date(), y0 = now.getMonth() + 1 >= 8 ? now.getFullYear() : now.getFullYear() - 1;
  const out = [];
  for (const b of blocks || []) {
    const t = b.text.match(/^(\S+?)\.?\s+(.*?)\s*\((\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\)\s*$/);
    if (!t || !b.d) continue;
    const parts = t[2].split(/\s*,\s*/);
    const y = b.m >= 8 ? y0 : y0 + 1;
    out.push({ date: `${y}-${String(b.m).padStart(2, '0')}-${String(b.d).padStart(2, '0')}`, start: t[3].padStart(5, '0'), end: t[4].padStart(5, '0'),
      code: t[1], subject: parts[0], room: parts.length > 2 ? parts[parts.length - 1] : null });
  }
  return out.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
}

function mergeJournal(courses, journal) {
  for (const j of journal || []) {
    let c = courses.find(c => c.code === j.code);
    if (!c) { c = { code: j.code, name: j.option.replace(/\s*\(.*$/, ''), att1: null, att2: null, final: null }; courses.push(c); }
    // Итоговая строка внизу журнала есть не всегда — тогда считаем по самим записям.
    const dated = j.rows.filter(r => /^\d{2}\.\d{2}\.\d{4}$/.test(r[0]));
    const absent = j.absent != null ? Number(j.absent) : dated.filter(r => /отсутств/i.test(r[2])).length;
    const present = j.present != null ? Number(j.present) : dated.length - absent;
    c.absences = absent; c.totalClasses = present + absent;
    c.journalSum = num(j.total);
    // Последние записи журнала: дата, урок, присутствие, оценка, комментарий.
    c.journal = j.rows.filter(r => /^\d{2}\.\d{2}\.\d{4}$/.test(r[0]))
      .map(r => ({ date: r[0], lesson: r[1], present: !/отсутств/i.test(r[2]), mark: num(r[3]), comment: r[4] || '' }));
  }
  return courses;
}

// ---------- запуск ----------
const result = { v: 1, updatedAt: new Date().toISOString(), ok: false, stage: 'start', student: {}, schedule: [], courses: [], raw: { menu: [], pages: [] } };
// В GitHub Actions уже установлен Google Chrome — используем его (быстрее, чем скачивать Chromium).
const browser = await chromium.launch({ headless: !process.env.HEADFUL, channel: process.env.CI ? 'chrome' : undefined });
const page = await browser.newPage({ locale: 'ru-RU', timezoneId: 'Asia/Almaty', viewport: { width: 1400, height: 3000 } });
try {
  result.stage = 'login';
  await login(page);
  result.stage = 'menu';
  result.raw.menu = await menuItems(page);
  result.raw.pages.push(await snapshot(page, 'home'));
  // После входа WSP открывает «Новости», а ссылки на разделы есть только на «Рабочем столе».
  await page.goto(BASE).catch(() => {}); await waitVaadin(page);
  result.raw.menu = await menuItems(page);
  for (const [name, re] of Object.entries(SECTIONS)) {
    result.stage = name;
    if (await openSection(page, re)) {
      const snap = await snapshot(page, name);
      if (name === 'journal') { snap.journal = await journalAll(page).catch(e => ({ error: String(e.message).slice(0, 200) })); }
      if (name === 'exams') { snap.blocks = await examBlocks(page).catch(e => { log('экзамены: ошибка', String(e.message).slice(0, 120)); return []; }); }
      if (name === 'schedule') { snap.blocks = await scheduleBlocks(page); result.student = parseStudent(snap.text); }
      result.raw.pages.push(snap); log('раздел собран:', name);
    }
    else log('раздел не найден в меню:', name);
    await page.goto(BASE).catch(() => {}); await waitVaadin(page);
  }
  const byName = n => result.raw.pages.find(p => p.name === n);
  result.schedule = parseSchedule(byName('schedule')?.blocks);
  result.exams = parseExamBlocks(byName('exams')?.blocks);
  if (!result.exams.length) result.exams = parseExams(byName('exams'));
  result.courses = mergeJournal(parseGrades(byName('grades')), Array.isArray(byName('journal')?.journal) ? byName('journal').journal : []);
  result.ok = true; result.stage = 'done';
  log(`готово: пар ${result.schedule.length}, предметов ${result.courses.length}, экзаменов ${result.exams.length}`);
} catch (e) {
  result.error = String(e.message || e).split(WSP_PASSWORD).join('***').split(WSP_LOGIN).join('<login>').slice(0, 300);
  if (result.stage === 'login' && result.loginStep !== 'ввожу пароль' && result.loginStep !== 'нажимаю «Вход»') {
    // До ввода данных страница публичная — можно показать в логе, что на ней.
    const diag = await page.evaluate(() => ({ url: location.href, title: document.title, text: document.body?.innerText.slice(0, 200),
      vaadin: !!window.vaadin, imgs: [...document.images].map(i => i.src.split('/').pop()).slice(0, 8), pass: !!document.querySelector('input[type=password]') })).catch(e => ({ err: String(e).slice(0, 100) }));
    log('диагностика страницы:', JSON.stringify(diag));
  }
  log('ошибка на этапе', result.stage, result.loginStep ? `(${result.loginStep})` : '', '-', result.error.split('\n')[0].slice(0, 160));
} finally {
  await browser.close();
}
const box = await encryptJson(result, DATA_KEY);
await writeFile(new URL('../site/data.enc.json', import.meta.url), JSON.stringify(box));
log('зашифрованные данные записаны');
if (!result.ok) process.exitCode = 1;
