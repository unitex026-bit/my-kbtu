// Собирает материалы для вкладки «Подготовка» и шифрует их тем же ключом, что и данные WSP.
// Исходники (конспекты, билеты) в репозиторий не попадают: в открытом виде лежат только у владельца.
// Запуск: DATA_KEY=... node build-prep.mjs <папка с history.json, history-extra.json, calc.json, kaz.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encryptJson } from './crypto.mjs';

const dir = process.argv[2];
const key = process.env.DATA_KEY;
if (!dir || !key) { console.error('usage: DATA_KEY=... node build-prep.mjs <dir>'); process.exit(1); }
const read = f => JSON.parse(readFileSync(join(dir, f), 'utf8'));

const history = read('history.json');
const extra = read('history-extra.json');
const calc = read('calc.json');
const kaz = read('kaz.json');

// Короткий ответ, если в билетах его нет: начало длинного ответа.
const condense = (s, n = 900) => {
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  return cut.slice(0, Math.max(cut.lastIndexOf('.'), n * 0.6)) + '…';
};
const cards = history.map(h => ({
  n: h.n, ticket: h.ticket, q: h.q,
  short: h.short?.trim() || condense(h.long || ''),
  long: h.long || '',
}));

// Тест «вставь год»: предложения с годом из коротких ответов.
function yearQuiz() {
  const out = [];
  for (const c of cards) {
    const sentences = c.short.split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(s => s.length > 25 && s.length < 220);
    for (const s of sentences) {
      const m = s.match(/\b(1[0-9]{3}|20[0-2][0-9])\b/);
      if (!m) continue;
      const y = +m[1];
      const opts = new Set([y]);
      for (const d of [-1, 1, -10, 10, -5, 5, -3, 3, -20, 20]) { if (opts.size >= 4) break; opts.add(y + d); }
      const o = [...opts].sort(() => Math.random() - 0.5).map(String);
      out.push({ q: s.replace(m[1], '____'), o, a: o.indexOf(String(y)), ref: c.n });
      break; // одно предложение на вопрос, чтобы тест был разнообразным
    }
  }
  return out;
}

const prep = {
  v: 1,
  builtAt: new Date().toISOString(),
  subjects: [
    {
      id: 'history', name: 'История Казахстана', icon: '🏛️', lang: 'kk',
      about: 'Экзамен на казахском: билет из 3 вопросов. 82 вопроса: 75 из 25 билетов + 7 дополнительных. Оқытушы — Арман Жұмаділ: билеттен бөлек «міндетті оқу» тізімін де сұрайды.',
      cards, mustKnow: extra,
      quiz: [...extra.quiz, ...yearQuiz()],
    },
    { ...calc, icon: '📐' },
    { ...kaz, icon: '✍️' },
  ],
};

const box = await encryptJson(prep, key);
writeFileSync(new URL('../site/prep.enc.json', import.meta.url), JSON.stringify(box));
console.log('prep.enc.json:', cards.length, 'cards,', prep.subjects[0].quiz.length, 'history quiz,', Math.round(JSON.stringify(box).length / 1024), 'KB');
