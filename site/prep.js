// Вкладка «Подготовка»: темы, карточки «знаю / повторить», квизы, тренажёр по калкулусу и «учитель» (поиск по материалам).
// Материалы лежат в prep.enc.json, зашифрованные тем же ключом, что и данные WSP.
'use strict';

const PREP_KEY = 'moyKbtu.prep';
let prepData = null, prepLoading = null, prepError = null, prepTried = null;
let pv = { s: null, mode: 'home' }; // что открыто
let quizRun = null, cardRun = null, drill = null, teacherQ = '';

function prepProgress() { return JSON.parse(localStorage.getItem(PREP_KEY) || '{"know":{},"best":{}}'); }
function savePrepProgress(p) { localStorage.setItem(PREP_KEY, JSON.stringify(p)); }

async function loadPrep() {
  if (prepData || prepLoading) return prepLoading;
  const pass = localStorage.getItem('moyKbtu.key');
  if (!pass) { prepError = 'Сначала введи ключ доступа во вкладке «Ещё» — им же открываются материалы.'; return; }
  if (prepTried === pass && prepError) return; // не долбим сервер, если с этим ключом уже не вышло
  prepTried = pass;
  prepLoading = (async () => {
    try {
      const r = await fetch('prep.enc.json');
      if (!r.ok) throw new Error('материалы ещё не опубликованы');
      try { prepData = await decryptBox(await r.json(), pass); } catch (e) { throw new Error('не подошёл ключ доступа'); }
      prepError = null;
      // запасные даты экзаменов, если сборщик их ещё не прислал
      if (!(state.exams || []).length && prepData.exams?.length) { state.exams = prepData.exams; if (!state.demo) saveData(state); else render(); }
    } catch (e) { prepError = e.message; }
    prepLoading = null;
    if (tab === 'prep' || tab === 'today' || tab === 'schedule') render();
  })();
  return prepLoading;
}

const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const subj = id => prepData.subjects.find(s => s.id === id);
const nl = s => esc(s).replace(/\n/g, '<br>');
const back = (label, to) => `<button class="link" data-pv='${JSON.stringify(to)}'>‹ ${esc(label)}</button>`;

// ---------- экзамен по предмету и план ----------
function examOf(s) { const c = normCode(s.code || ''); return (state.exams || []).find(e => normCode(e.code) === c); }
function planFor(s, n) {
  if (n == null) return '';
  if (n < 0) return 'Экзамен уже прошёл.';
  const tips = {
    calc: n <= 1 ? 'Сегодня: реши нулевой вариант целиком на время (2 часа), потом 20–30 задач в тренажёре по темам, где ошибся. Формулы повтори перед сном.'
      : 'Каждый день: 1 тема теории + 15 задач в тренажёре. За день до экзамена — нулевой вариант на время.',
    history: n <= 2 ? 'Последние дни: прогони все карточки с отметкой «повторить», перечитай «Міндетті оқу / білу» и тезисы — без них Жұмаділ может завалить.'
      : `Осталось ${n} дн.: по ${Math.ceil(82 / Math.max(1, n - 1))} карточек в день + раздел «Міндетті оқу / білу». Последний день — только повтор.`,
    kaz: n <= 1 ? 'Сегодня: перечитай 5 планов ответов и напиши один ойтолғам на время (40 мин). Абайтану и калька — обязательно.'
      : 'Каждый день: 2 темы конспекта + квиз. Потренируйся писать ответ по плану на время.',
  };
  return tips[s.id] || '';
}

// ---------- карточки ----------
function cardsOf(s) {
  if (s.cards) return s.cards.map(c => ({ id: `${s.id}:${c.n}`, q: `${c.n}. ${c.q}`, a: c.short, more: c.long, ticket: c.ticket }));
  if (s.id === 'calc') return s.topics.map(t => ({ id: `calc:${t.id}`, q: t.title, a: t.theory.join('\n') }));
  if (s.id === 'kaz') return s.topics.map(t => ({ id: `kaz:${t.id}`, q: t.title, a: t.theory.join('\n') }));
  return [];
}
function knownCount(s) { const k = prepProgress().know; return cardsOf(s).filter(c => k[c.id] === 1).length; }
function nextCard(s, skip) {
  const k = prepProgress().know, all = cardsOf(s);
  // сначала новые и «повторить», «знаю» — изредка
  const w = all.map(c => (c.id === skip ? 0 : k[c.id] === 1 ? 1 : k[c.id] === -1 ? 6 : 4));
  let r = Math.random() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < all.length; i++) { r -= w[i]; if (r <= 0) return all[i]; }
  return all[0];
}

// ---------- тренажёр по калкулусу: задачи генерируются заново каждый раз ----------
const ri = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const nz = (a, b) => { let x = 0; while (!x) x = ri(a, b); return x; };
const gcd = (a, b) => b ? gcd(b, a % b) : Math.abs(a);
function frac(p, q) { if (q < 0) { p = -p; q = -q; } const g = gcd(p, q) || 1; p /= g; q /= g; return q === 1 ? String(p) : `${p}/${q}`; }
const sg = (n, first) => (n < 0 ? (first ? '−' : ' − ') : (first ? '' : ' + ')) + Math.abs(n);
function poly(cs) { // [[коэф, степень]]
  let s = '';
  for (const [c, p] of cs) { if (!c) continue; const a = Math.abs(c); const t = p === 0 ? String(a) : (a === 1 ? '' : a) + (p === 1 ? 'x' : 'x' + String(p).replace(/\d/g, d => '⁰¹²³⁴⁵⁶⁷⁸⁹'[d])); s += (c < 0 ? (s ? ' − ' : '−') : (s ? ' + ' : '')) + t; }
  return s || '0';
}
function opts(ans, wrong) {
  const set = [ans]; for (const w of wrong) if (!set.includes(w) && set.length < 4) set.push(w);
  let k = 1; while (set.length < 4) { const w = /^-?\d+$/.test(ans) ? String(+ans + k * (k % 2 ? 1 : -1) * 2) : ans + ' + ' + k; if (!set.includes(w)) set.push(w); k++; }
  const o = shuffle(set); return { o, a: o.indexOf(ans) };
}
const GEN = [
  { t: 'Предел: сократить дробь', topic: 'limits', f() {
    const r = nz(-5, 5), s = nz(-6, 6); const b = -(r + s), c = r * s;
    return { q: `lim x→${r} (${poly([[1, 2], [b, 1], [c, 0]])}) / (x${sg(-r)})`, ...opts(String(r - s), [String(r + s), String(s - r), '0', '∞']),
      steps: [`Разложи числитель: (x${sg(-r)})(x${sg(-s)})`, `Сократи (x${sg(-r)}) → остаётся x${sg(-s)}`, `Подставь x = ${r}: ${r}${sg(-s)} = ${r - s}`] };
  } },
  { t: 'Предел на бесконечности', topic: 'limits', f() {
    const a = nz(-6, 6), c = nz(1, 7), b = ri(-9, 9), d = ri(-9, 9);
    return { q: `lim x→∞ (${poly([[a, 2], [b, 1]])}) / (${poly([[c, 2], [d, 0]])})`, ...opts(frac(a, c), [frac(c, a), '0', '∞', frac(a + b, c)]),
      steps: ['Старшие степени равны (x²) → предел = отношение старших коэффициентов', `${a}/${c} = ${frac(a, c)}`] };
  } },
  { t: 'Предел с корнем (сопряжённое)', topic: 'limits', f() {
    const b = nz(-9, 9);
    return { q: `lim x→∞ (√(x²${sg(b)}x) − x)`, ...opts(frac(b, 2), [String(b), '0', '∞', frac(b, 4)]),
      steps: ['Умножь и раздели на сопряжённое (√(x²+bx) + x)', `Получится ${b}x / (√(x²${sg(b)}x) + x)`, `Раздели на x: ${b} / (√(1+${b}/x) + 1) → ${b}/2 = ${frac(b, 2)}`] };
  } },
  { t: 'Замечательный предел (1+ax)^(b/x)', topic: 'limits', f() {
    const a = nz(-4, 4), b = nz(1, 5);
    return { q: `lim x→0 (1${sg(a)}x)^(${b}/x)`, ...opts(`e^${a * b}`, [`e^${a}`, `e^${b}`, '1', `e^${a + b}`]),
      steps: ['Формула: lim (1 + ax)^(b/x) = e^(a·b)', `a·b = ${a}·${b} = ${a * b}`] };
  } },
  { t: 'Лопиталь: sin(ax)/(bx)', topic: 'lhopital', f() {
    const a = nz(1, 9), b = nz(1, 9);
    return { q: `lim x→0 sin(${a}x) / (${b}x)`, ...opts(frac(a, b), [frac(b, a), '1', '0', String(a * b)]),
      steps: ['Неопределённость 0/0 → берём производные', `(${a}cos(${a}x)) / ${b} → при x=0: ${a}/${b} = ${frac(a, b)}`] };
  } },
  { t: 'Производная в точке', topic: 'derivatives', f() {
    const a = nz(-3, 3), b = ri(-5, 5), c = ri(-6, 6), p = ri(-3, 3);
    const v = 3 * a * p * p + 2 * b * p + c;
    return { q: `f(x) = ${poly([[a, 3], [b, 2], [c, 1], [ri(-5, 5), 0]])}. Найди f′(${p}).`, ...opts(String(v), [String(v + 2 * b), String(a * p ** 3 + b * p * p + c * p), String(-v)]),
      steps: [`f′(x) = ${poly([[3 * a, 2], [2 * b, 1], [c, 0]])}`, `f′(${p}) = ${3 * a}·${p * p}${sg(2 * b * p)}${sg(c)} = ${v}`] };
  } },
  { t: 'Цепное правило', topic: 'derivatives', f() {
    const a = nz(-4, 4), b = nz(1, 3), n = ri(2, 4); const v = n * a * b ** (n - 1);
    return { q: `f(x) = (${a}x + ${b})^${n}. Найди f′(0).`, ...opts(String(v), [String(n * b ** (n - 1)), String(a * b ** n), String(n * a)]),
      steps: [`f′(x) = ${n}·(${a}x + ${b})^${n - 1}·${a}`, `f′(0) = ${n}·${b}^${n - 1}·${a} = ${v}`] };
  } },
  { t: 'Касательная', topic: 'tangent', f() {
    const b = ri(-5, 5), c = ri(-6, 6), x0 = ri(-3, 3);
    const y0 = x0 * x0 + b * x0 + c, m = 2 * x0 + b, k = y0 - m * x0;
    const line = (mm, kk) => `y = ${mm === 0 ? '' : mm === 1 ? 'x' : mm === -1 ? '−x' : (mm < 0 ? '−' : '') + Math.abs(mm) + 'x'}${mm === 0 ? kk : kk ? sg(kk) : ''}`;
    return { q: `Уравнение касательной к y = ${poly([[1, 2], [b, 1], [c, 0]])} в точке x = ${x0}`, ...opts(line(m, k), [line(m, y0), line(y0, k), line(-m, k), line(m + 1, k)]),
      steps: [`y(${x0}) = ${y0}`, `y′ = 2x${sg(b)} → y′(${x0}) = ${m}`, `y − ${y0} = ${m}(x − ${x0}) → ${line(m, k)}`] };
  } },
  { t: 'Наибольшее и наименьшее на отрезке', topic: 'extrema', f() {
    const v = ri(-3, 3), L = v - ri(1, 3), R = v + ri(2, 4), c = ri(-5, 5);
    const f = x => x * x - 2 * v * x + c, mn = f(v), mx = Math.max(f(L), f(R));
    return { q: `f(x) = ${poly([[1, 2], [-2 * v, 1], [c, 0]])} на [${L}; ${R}]. Найди max и min.`, ...opts(`max ${mx}, min ${mn}`, [`max ${Math.min(f(L), f(R))}, min ${mn}`, `max ${mx}, min ${Math.min(f(L), f(R))}`, `max ${f(R)}, min ${f(L)}`]),
      steps: [`f′(x) = 2x${sg(-2 * v)} = 0 → x = ${v}`, `f(${L}) = ${f(L)}, f(${v}) = ${mn}, f(${R}) = ${f(R)}`, `Сравни: max ${mx}, min ${mn}`] };
  } },
  { t: 'Определённый интеграл', topic: 'antiderivative', f() {
    const p = 2 * nz(-3, 3), q = ri(-5, 5), n = ri(1, 4); const v = p * n * n / 2 + q * n;
    return { q: `∫₀^${n} (${poly([[p, 1], [q, 0]])}) dx`, ...opts(String(v), [String(p * n + q), String(p * n * n + q * n), String(v + q)]),
      steps: [`Первообразная: ${poly([[p / 2, 2], [q, 1]])}`, `Подставь ${n} и 0: ${p / 2}·${n * n}${sg(q * n)} = ${v}`] };
  } },
  { t: 'Неопределённый интеграл', topic: 'antiderivative', f() {
    const k = ri(2, 5), a = ri(1, 3) * (k + 1), m = nz(-6, 6);
    const ans = `${poly([[a / (k + 1), k + 1], [m, 1]])} + C`;
    return { q: `∫ (${poly([[a, k], [m, 0]])}) dx`, ...opts(ans, [`${poly([[a * k, k - 1]])} + C`, `${poly([[a, k + 1], [m, 1]])} + C`, `${poly([[a / (k + 1), k + 1], [m, 0]])} + C`]),
      steps: ['∫xⁿdx = xⁿ⁺¹/(n+1) + C', ans] };
  } },
  { t: 'Дифференциал: приближённое значение', topic: 'differential', f() {
    const n = ri(3, 10), d = ri(1, 5) / 10 * (Math.random() < .5 ? 1 : -1); const v = +(n + d / (2 * n)).toFixed(3);
    return { q: `С помощью дифференциала оцени √${(n * n + d).toFixed(1)}`, ...opts(String(v), [String(+(n + d / n).toFixed(3)), String(+(n + d).toFixed(3)), String(+(n + d / 4).toFixed(3))]),
      steps: [`f(x) = √x, x₀ = ${n * n}, Δx = ${d}`, `f′(x₀) = 1/(2·${n})`, `≈ ${n} + ${d}/(${2 * n}) = ${v}`] };
  } },
  { t: 'Вертикальные асимптоты', topic: 'curve', f() {
    const r = nz(-5, 5); let s = nz(-5, 5); if (s === r) s = r + 1;
    const fmt = (a, b) => `x = ${Math.min(a, b)}, x = ${Math.max(a, b)}`;
    return { q: `Вертикальные асимптоты f(x) = (x${sg(ri(1, 9))}) / ((x${sg(-r)})(x${sg(-s)}))`, ...opts(fmt(r, s), [fmt(-r, -s), fmt(-r, s), `x = ${r}`]),
      steps: ['Знаменатель = 0, числитель ≠ 0', `x = ${r} и x = ${s}`] };
  } },
];

// ---------- «учитель»: поиск по всем материалам ----------
let teacherIndex = null;
const norm = s => String(s).toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}\s]/gu, ' ');
const stem = w => w.length > 5 ? w.slice(0, Math.max(5, Math.ceil(w.length * 0.7))) : w; // казахский и русский: окончания отрезаем
function buildTeacher() {
  const out = [];
  const add = (src, title, text, open) => {
    for (const part of String(text).split(/\n{1,}/).reduce((acc, p) => { const l = acc[acc.length - 1]; if (l && l.length < 500) acc[acc.length - 1] = l + '\n' + p; else acc.push(p); return acc; }, []))
      if (part.trim().length > 20) out.push({ src, title, text: part.trim(), open, words: norm(title + ' ' + part).split(/\s+/).filter(Boolean).map(stem) });
  };
  for (const s of prepData.subjects) {
    if (s.cards) for (const c of s.cards) { add(s.name, `${c.n}. ${c.q}`, c.short, { s: s.id, mode: 'card', id: `${s.id}:${c.n}` }); add(s.name + ' · подробно', `${c.n}. ${c.q}`, c.long, { s: s.id, mode: 'card', id: `${s.id}:${c.n}` }); }
    if (s.mustKnow) for (const g of s.mustKnow.groups) for (const it of g.items) add(s.name + ' · міндетті', it.t, it.what, { s: s.id, mode: 'must' });
    if (s.topics) for (const t of s.topics) add(s.name, t.title, t.theory.join('\n') + (t.example ? '\n' + t.example.q + '\n' + t.example.steps.join('\n') : ''), { s: s.id, mode: 'topic', id: t.id });
  }
  teacherIndex = out;
}
function teacherSearch(q) {
  if (!teacherIndex) buildTeacher();
  const terms = [...new Set(norm(q).split(/\s+/).filter(w => w.length > 1).map(stem))];
  if (!terms.length) return [];
  return teacherIndex.map(ch => {
    let score = 0, hit = 0;
    for (const t of terms) { const n = ch.words.filter(w => w.startsWith(t)).length; if (n) { hit++; score += 1 + Math.log(1 + n); } }
    return { ch, score: hit ? score * hit / terms.length : 0 };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 6);
}
function snippet(text, q) {
  const terms = norm(q).split(/\s+/).filter(w => w.length > 2).map(stem);
  let s = esc(text.length > 600 ? text.slice(0, 600) + '…' : text);
  for (const t of terms) s = s.replace(new RegExp(`(${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\p{L}]*)`, 'giu'), '<mark>$1</mark>');
  return s.replace(/\n/g, '<br>');
}

// ---------- экраны ----------
function viewPrep() {
  if (!prepData) {
    loadPrep();
    return `<div class="card">${prepError ? `<b>Не получилось открыть материалы</b><div class="small warn" style="margin-top:6px">${esc(prepError)}</div>` : 'Открываю материалы…'}</div>`;
  }
  const s = pv.s && subj(pv.s);
  if (pv.mode === 'teacher') return viewTeacher();
  if (!s) return viewPrepHome();
  if (pv.mode === 'cards' || pv.mode === 'card') return viewCards(s);
  if (pv.mode === 'quiz') return viewQuiz(s);
  if (pv.mode === 'drill') return viewDrill(s);
  if (pv.mode === 'topic') return viewTopic(s);
  if (pv.mode === 'must') return viewMust(s);
  if (pv.mode === 'tickets') return viewTickets(s);
  if (pv.mode === 'variant') return viewVariant(s);
  if (pv.mode === 'plans') return viewPlans(s);
  return viewSubject(s);
}

function viewPrepHome() {
  return `<div class="card"><b>🎓 Спроси учителя</b><div class="small muted" style="margin:4px 0 8px">Напиши тему или вопрос своими словами — найду ответ в билетах, конспектах и формулах.</div>
    <form id="teacherForm"><input id="teacherBox" class="inp" placeholder="например: Алаш съезі, Лопиталь, калька" value="${esc(teacherQ)}"></form></div>
  ${prepData.subjects.slice().sort((a, b) => (examOf(a)?.date || '9') .localeCompare(examOf(b)?.date || '9')).map(s => { const all = cardsOf(s).length, k = knownCount(s), e = examOf(s), n = e ? daysTo(e.date) : null;
    return `<button class="card subj" data-pv='${JSON.stringify({ s: s.id, mode: 'subject' })}'>
      <div class="row"><b>${s.icon} ${esc(s.name)}</b><span class="small muted">${k}/${all} знаю</span></div>
      ${e ? `<div class="small ${n != null && n <= 2 && n >= 0 ? 'warn' : 'muted'}">Экзамен ${n >= 0 ? inDays(n) : 'прошёл'}: ${fmtDate(e.date)}, ${e.start}${e.room ? ', ауд. ' + esc(e.room) : ''}</div>` : ''}
      <div class="bar"><i style="width:${all ? Math.round(k / all * 100) : 0}%"></i></div></button>`; }).join('')}
  <p class="small muted" style="margin:4px">Прогресс хранится только на этом телефоне.</p>`;
}

function viewSubject(s) {
  const b = (mode, icon, title, sub) => `<button class="card subj" data-pv='${JSON.stringify({ s: s.id, mode })}'><b>${icon} ${title}</b><div class="small muted">${sub}</div></button>`;
  const best = prepProgress().best[s.id];
  return `${back('Все предметы', { mode: 'home' })}
  <h2>${s.icon} ${esc(s.name)}</h2>
  ${(() => { const e = examOf(s); if (!e) return ''; const n = daysTo(e.date);
    return `<div class="card ${n >= 0 && n <= 2 ? 'hero' : ''}"><b>Экзамен ${n >= 0 ? inDays(n) : 'прошёл'}</b> · ${fmtDate(e.date)}, ${e.start}–${e.end || ''}${e.room ? ', ауд. ' + esc(e.room) : ''}<div class="small" style="margin-top:6px">📋 ${esc(planFor(s, n))}</div></div>`; })()}
  <div class="card small">${nl(s.about || '')}</div>
  ${s.mustKnow ? b('must', '⚠️', 'Міндетті оқу / білу', 'Что оқытушы велел прочитать: книги, тезисы, факты') : ''}
  ${s.cards ? b('tickets', '🎫', 'Билеты', '25 билетов по 3 вопроса + вопросы 76–82') : ''}
  ${s.topics ? s.topics.slice().sort((a, b) => (b.weight || 0) - (a.weight || 0)).map(t => `<button class="card subj" data-pv='${JSON.stringify({ s: s.id, mode: 'topic', id: t.id })}'><b>📘 ${esc(t.title)}</b>${t.weight >= 3 ? ' <span class="small warn">важно</span>' : ''}</button>`).join('') : ''}
  ${b('cards', '🃏', 'Карточки', `Вопрос → ответ, отмечай «знаю» / «повторить». Знаю ${knownCount(s)} из ${cardsOf(s).length}`)}
  ${b('quiz', '⚡', 'Быстрый квиз', `10 вопросов${best != null ? ` · лучший результат ${best}/10` : ''}`)}
  ${s.id === 'calc' ? b('drill', '🔁', 'Тренажёр задач', 'Бесконечные новые задачи по темам финала, с решением') + b('variant', '📝', 'Нулевой вариант', '19 задач с ответами') : ''}
  ${s.plans ? b('plans', '🧭', 'Планы ответов', 'Пример экзаменационных вопросов и как на них отвечать') : ''}`;
}

function viewTopic(s) {
  const t = s.topics.find(x => x.id === pv.id);
  if (!t) return back(s.name, { s: s.id, mode: 'subject' });
  return `${back(s.name, { s: s.id, mode: 'subject' })}<h2>${esc(t.title)}</h2>
  <div class="card theory">${t.theory.map(l => `<p>${esc(l)}</p>`).join('')}</div>
  ${t.example ? `<div class="card"><b>Пример:</b> ${esc(t.example.q)}<ol class="small">${t.example.steps.map(x => `<li>${esc(x)}</li>`).join('')}</ol></div>` : ''}
  ${s.id === 'calc' && GEN.some(g => g.topic === t.id) ? `<button class="btn" data-pv='${JSON.stringify({ s: s.id, mode: 'drill', topic: t.id })}'>Решать задачи по этой теме</button>` : ''}`;
}

function viewMust(s) {
  const m = s.mustKnow;
  return `${back(s.name, { s: s.id, mode: 'subject' })}<h2>${esc(m.title)}</h2>
  <div class="card small">${esc(m.intro)}</div>
  <h2>Тезистер (айта білу керек)</h2><div class="card theory">${m.theses.map(t => `<p>• ${esc(t)}</p>`).join('')}</div>
  ${m.groups.map(g => `<h2>${esc(g.title)}</h2>${g.items.map(it => `<details class="card"><summary><b>${esc(it.t)}</b></summary><div class="small" style="margin-top:6px">${esc(it.what)}</div></details>`).join('')}`).join('')}
  <h2>Факты для проверки себя</h2>${m.facts.map(f => `<details class="card"><summary>${esc(f.q)}</summary><div class="small good" style="margin-top:6px">${esc(f.a)}</div></details>`).join('')}`;
}

function viewTickets(s) {
  const byT = {};
  for (const c of s.cards) (byT[c.ticket ?? 'доп'] ||= []).push(c);
  const k = prepProgress().know;
  const mark = c => k[`${s.id}:${c.n}`] === 1 ? '✅' : k[`${s.id}:${c.n}`] === -1 ? '🔁' : '◻️';
  return `${back(s.name, { s: s.id, mode: 'subject' })}<h2>Билеты</h2>
  ${Object.entries(byT).map(([t, cs]) => `<div class="card"><b>${t === 'доп' ? 'Дополнительные вопросы' : 'Билет ' + t}</b>
    ${cs.map(c => `<button class="link qline" data-pv='${JSON.stringify({ s: s.id, mode: 'card', id: `${s.id}:${c.n}` })}'>${mark(c)} ${c.n}. ${esc(c.q)}</button>`).join('')}</div>`).join('')}`;
}

function viewCards(s) {
  const all = cardsOf(s);
  if (!cardRun || cardRun.s !== s.id || (pv.mode === 'card' && cardRun.card.id !== pv.id)) {
    cardRun = { s: s.id, card: pv.mode === 'card' ? all.find(c => c.id === pv.id) || nextCard(s) : nextCard(s), shown: false };
  }
  const c = cardRun.card, k = prepProgress().know[c.id];
  return `${back(s.name, { s: s.id, mode: 'subject' })}
  <div class="small muted" style="margin:4px">Знаю ${knownCount(s)} из ${all.length}${k === 1 ? ' · эту уже знаешь' : k === -1 ? ' · эту надо повторить' : ''}</div>
  <div class="card flash"><div class="fq">${esc(c.q)}</div>
    ${cardRun.shown ? `<div class="fa">${nl(c.a)}</div>${c.more && c.more !== c.a ? `<details><summary class="small">Подробный ответ</summary><div class="small" style="margin-top:6px">${nl(c.more)}</div></details>` : ''}`
      : `<div class="small muted" style="margin-top:10px">Вспомни ответ сам, потом открой.</div><button class="btn" id="showAns">Показать ответ</button>`}
  </div>
  ${cardRun.shown ? `<div class="row2"><button class="btn ghost" id="cardAgain">🔁 Повторить</button><button class="btn" id="cardKnow">✅ Знаю</button></div>` : `<button class="btn ghost" id="cardSkip">Другая карточка</button>`}`;
}

function quizPool(s) { return s.quiz || []; }
function viewQuiz(s) {
  if (!quizRun || quizRun.s !== s.id) {
    const pool = quizPool(s);
    // для истории: половина из «міндетті», половина из годов
    quizRun = { s: s.id, qs: shuffle(pool).slice(0, 10).map(q => { const o = shuffle(q.o.map((t, i) => ({ t, ok: i === q.a }))); return { q: q.q, o, ref: q.ref }; }), i: 0, score: 0, picked: null };
  }
  const r = quizRun;
  if (r.i >= r.qs.length) {
    const p = prepProgress(); p.best[s.id] = Math.max(p.best[s.id] || 0, r.score); savePrepProgress(p);
    return `${back(s.name, { s: s.id, mode: 'subject' })}<div class="card" style="text-align:center"><div class="grade">${r.score}/${r.qs.length}</div>
      <div>${r.score >= 9 ? 'Отлично! 🔥' : r.score >= 7 ? 'Хорошо, ещё чуть-чуть 💪' : 'Повтори карточки и попробуй ещё раз 📚'}</div>
      <button class="btn" id="quizAgain">Ещё 10 вопросов</button></div>`;
  }
  const q = r.qs[r.i];
  return `${back(s.name, { s: s.id, mode: 'subject' })}
  <div class="small muted" style="margin:4px">Вопрос ${r.i + 1} из ${r.qs.length} · верно ${r.score}</div>
  <div class="card"><div class="fq">${esc(q.q)}</div>
    ${q.o.map((o, i) => `<button class="opt ${r.picked != null ? (o.ok ? 'right' : i === r.picked ? 'wrong' : '') : ''}" data-opt="${i}" ${r.picked != null ? 'disabled' : ''}>${esc(o.t)}</button>`).join('')}
    ${r.picked != null && q.ref ? `<button class="link small" data-pv='${JSON.stringify({ s: s.id, mode: 'card', id: `${s.id}:${q.ref}` })}'>Открыть вопрос №${q.ref}</button>` : ''}
  </div>
  ${r.picked != null ? `<button class="btn" id="quizNext">Дальше</button>` : ''}`;
}

function viewDrill(s) {
  const gens = pv.topic ? GEN.filter(g => g.topic === pv.topic) : GEN;
  if (!drill || drill.topic !== pv.topic) drill = { topic: pv.topic, n: 0, ok: 0 };
  if (!drill.cur) { const g = gens[Math.floor(Math.random() * gens.length)]; drill.cur = { t: g.t, ...g.f() }; drill.picked = null; }
  const c = drill.cur;
  const topicOpts = [...new Set(GEN.map(g => g.topic))].map(id => { const t = s.topics.find(x => x.id === id); return `<option value="${id}" ${pv.topic === id ? 'selected' : ''}>${esc(t ? t.title : id)}</option>`; }).join('');
  return `${back(s.name, { s: s.id, mode: 'subject' })}
  <select id="drillTopic" class="inp"><option value="">Все темы вперемешку</option>${topicOpts}</select>
  <div class="small muted" style="margin:6px 4px">Решено ${drill.ok} из ${drill.n}</div>
  <div class="card"><div class="small muted">${esc(c.t)}</div><div class="fq">${esc(c.q)}</div>
    ${c.o.map((o, i) => `<button class="opt ${drill.picked != null ? (i === c.a ? 'right' : i === drill.picked ? 'wrong' : '') : ''}" data-dopt="${i}" ${drill.picked != null ? 'disabled' : ''}>${esc(o)}</button>`).join('')}
    ${drill.picked != null ? `<div class="small" style="margin-top:8px"><b>Решение:</b><ol>${c.steps.map(x => `<li>${esc(x)}</li>`).join('')}</ol></div>` : ''}
  </div>
  ${drill.picked != null ? `<button class="btn" id="drillNext">Следующая задача</button>` : ''}`;
}

function viewVariant(s) {
  return `${back(s.name, { s: s.id, mode: 'subject' })}<h2>Нулевой вариант</h2><p class="small muted" style="margin:4px">Реши сам, потом открой ответ.</p>
  ${s.variant0.map(p => `<details class="card"><summary><b>${p.n}.</b> ${esc(p.q)} <span class="small muted">(${p.pts} б.)</span></summary>
    <div class="good" style="margin-top:6px">Ответ: ${esc(p.a)}</div>
    ${p.topic && s.topics.find(t => t.id === p.topic) ? `<button class="link small" data-pv='${JSON.stringify({ s: s.id, mode: 'topic', id: p.topic })}'>Теория: ${esc(s.topics.find(t => t.id === p.topic).title)}</button>` : ''}</details>`).join('')}`;
}

function viewPlans(s) {
  return `${back(s.name, { s: s.id, mode: 'subject' })}<h2>Планы ответов</h2>
  ${s.plans.map(p => { const t = s.topics.find(x => x.id === p.topic);
    return `<div class="card"><b>${esc(p.q)}</b>${t ? `<button class="link small" data-pv='${JSON.stringify({ s: s.id, mode: 'topic', id: t.id })}'>Конспект и план: ${esc(t.title)} ›</button>` : ''}</div>`; }).join('')}`;
}

function viewTeacher() {
  const res = teacherSearch(teacherQ);
  return `${back('Подготовка', { mode: 'home' })}
  <form id="teacherForm"><input id="teacherBox" class="inp" placeholder="Спроси: тема, имя, формула…" value="${esc(teacherQ)}"></form>
  ${!teacherQ.trim() ? '' : res.length ? res.map(x => `<div class="card"><div class="small muted">${esc(x.ch.src)}</div><b>${esc(x.ch.title)}</b>
      <div class="small" style="margin-top:6px">${snippet(x.ch.text, teacherQ)}</div>
      <button class="link small" data-pv='${JSON.stringify(x.ch.open)}'>Открыть ›</button></div>`).join('')
    : `<div class="card small">Ничего не нашёл. Попробуй другое слово (на казахском для истории и казахского, на русском для калкулуса).</div>`}`;
}

function bindPrep() {
  document.querySelectorAll('[data-pv]').forEach(x => x.onclick = () => {
    pv = JSON.parse(x.dataset.pv);
    if (pv.mode === 'quiz') quizRun = null;
    if (pv.mode === 'cards') cardRun = null;
    if (pv.mode === 'drill') drill = null;
    render(); window.scrollTo(0, 0);
  });
  const tf = document.getElementById('teacherForm');
  if (tf) tf.onsubmit = e => { e.preventDefault(); teacherQ = document.getElementById('teacherBox').value; pv = { mode: 'teacher' }; render(); };
  const s = pv.s && prepData && subj(pv.s);
  const mark = v => { const p = prepProgress(); p.know[cardRun.card.id] = v; savePrepProgress(p); const prev = cardRun.card.id; pv = { s: s.id, mode: 'cards' }; cardRun = { s: s.id, card: nextCard(s, prev), shown: false }; render(); window.scrollTo(0, 0); };
  const on = (id, f) => { const el = document.getElementById(id); if (el) el.onclick = f; };
  on('showAns', () => { cardRun.shown = true; render(); });
  on('cardKnow', () => mark(1));
  on('cardAgain', () => mark(-1));
  on('cardSkip', () => { pv = { s: s.id, mode: 'cards' }; cardRun = { s: s.id, card: nextCard(s, cardRun.card.id), shown: false }; render(); });
  document.querySelectorAll('[data-opt]').forEach(x => x.onclick = () => { const r = quizRun; r.picked = +x.dataset.opt; if (r.qs[r.i].o[r.picked].ok) r.score++; render(); });
  on('quizNext', () => { quizRun.i++; quizRun.picked = null; render(); });
  on('quizAgain', () => { quizRun = null; render(); });
  document.querySelectorAll('[data-dopt]').forEach(x => x.onclick = () => { drill.picked = +x.dataset.dopt; drill.n++; if (drill.picked === drill.cur.a) drill.ok++; render(); });
  on('drillNext', () => { drill.cur = null; render(); });
  const dt = document.getElementById('drillTopic');
  if (dt) dt.onchange = () => { pv = { s: s.id, mode: 'drill', topic: dt.value || undefined }; drill = null; render(); };
}
