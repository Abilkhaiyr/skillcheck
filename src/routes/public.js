const express = require('express');
const { rateLimit } = require('express-rate-limit');
const db = require('../db');

const router = express.Router();

// Лимит на отправку ответов: не даём заспамить таблицу результатов (30 отправок с IP за 15 минут).
// В автотестах выключен.
const submitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  message: { error: 'Слишком много попыток, попробуйте позже' },
});

// Токен — ровно 32 символа hex (так мы его генерируем). Всё остальное сразу 404, до запроса в БД.
const TOKEN_RE = /^[a-f0-9]{32}$/;

// Находит тест по публичному токену. Возвращает строку теста или null.
async function findTest(token) {
  if (!TOKEN_RE.test(token)) return null;
  const r = await db.query('SELECT id, title, time_limit_min FROM tests WHERE public_token = $1', [token]);
  return r.rows[0] || null;
}

// GET /api/public/:token — тест для кандидата. В SELECT для options НЕТ is_correct,
// поэтому правильные ответы физически не могут уйти кандидату.
router.get('/:token', async (req, res) => {
  const test = await findTest(req.params.token);
  if (!test) return res.status(404).json({ error: 'Тест не найден' });

  const qs = await db.query('SELECT id, text FROM questions WHERE test_id = $1 ORDER BY position', [test.id]);
  const os = await db.query(
    `SELECT o.id, o.question_id, o.text FROM options o
     JOIN questions q ON q.id = o.question_id WHERE q.test_id = $1 ORDER BY o.id`,
    [test.id]
  );
  const questions = qs.rows.map((q) => ({
    id: q.id,
    text: q.text,
    options: os.rows.filter((o) => o.question_id === q.id).map((o) => ({ id: o.id, text: o.text })),
  }));
  res.json({ title: test.title, time_limit_min: test.time_limit_min, questions });
});

// POST /api/public/:token/submit — приём ответов и подсчёт баллов НА СЕРВЕРЕ.
// Тело: { candidate_name, candidate_email, answers: { "<id вопроса>": <id выбранного варианта> } }
router.post('/:token/submit', submitLimiter, async (req, res) => {
  const test = await findTest(req.params.token);
  if (!test) return res.status(404).json({ error: 'Тест не найден' });

  const body = req.body || {};
  const name = typeof body.candidate_name === 'string' ? body.candidate_name.trim() : '';
  const email = typeof body.candidate_email === 'string' ? body.candidate_email.trim().toLowerCase() : '';
  if (name.length < 1 || name.length > 100) return res.status(400).json({ error: 'Имя: от 1 до 100 символов' });
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Некорректный email' });
  }
  const given = body.answers;
  if (!given || typeof given !== 'object' || Array.isArray(given)) {
    return res.status(400).json({ error: 'answers должен быть объектом' });
  }

  // Берём из БД все варианты теста вместе с is_correct — правду знает только сервер
  const rows = await db.query(
    `SELECT q.id AS question_id, o.id AS option_id, o.is_correct
     FROM questions q JOIN options o ON o.question_id = q.id WHERE q.test_id = $1`,
    [test.id]
  );
  const questionIds = new Set(rows.rows.map((r) => r.question_id));
  let score = 0;
  const saved = {}; // сохраняем только ответы на реальные вопросы этого теста
  for (const qid of questionIds) {
    const chosen = given[qid];
    if (!Number.isInteger(chosen)) continue; // нет ответа или мусор — 0 баллов за вопрос
    saved[qid] = chosen;
    // Балл дан, если выбранный вариант принадлежит ЭТОМУ вопросу и он правильный
    if (rows.rows.some((r) => r.question_id === qid && r.option_id === chosen && r.is_correct)) score++;
  }
  const maxScore = questionIds.size;

  await db.query(
    `INSERT INTO attempts (test_id, candidate_name, candidate_email, answers, score, max_score)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [test.id, name, email, JSON.stringify(saved), score, maxScore]
  );
  // Кандидату возвращаем только итог, без разбора правильных ответов
  res.status(201).json({ score, max_score: maxScore });
});

module.exports = router;
