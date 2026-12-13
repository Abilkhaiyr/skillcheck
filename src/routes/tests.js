const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// Все маршруты ниже доступны только с валидным JWT: requireAuth кладёт id HR в req.user.id
router.use(requireAuth);

// Превращает параметр :id из адреса в число. Если это не целое число — вернёт null (ответим 404).
// Проверяем и размер: больше 2147483647 не влезет в INTEGER, и PostgreSQL выдал бы ошибку.
function parseId(value) {
  if (!/^\d{1,10}$/.test(value)) return null;
  const n = Number(value);
  return n <= 2147483647 ? n : null;
}

// Проверка тела запроса при создании теста. Возвращает строку с ошибкой или null, если всё хорошо.
function validateTest(body) {
  if (!body || typeof body !== 'object') return 'Нужно тело запроса';
  const { title, time_limit_min, questions } = body;
  if (typeof title !== 'string' || title.trim().length < 1 || title.length > 200) {
    return 'Название: от 1 до 200 символов';
  }
  if (!Number.isInteger(time_limit_min) || time_limit_min < 1 || time_limit_min > 480) {
    return 'Лимит времени: целое число минут от 1 до 480';
  }
  if (!Array.isArray(questions) || questions.length < 1 || questions.length > 50) {
    return 'Вопросов должно быть от 1 до 50';
  }
  for (const q of questions) {
    if (!q || typeof q.text !== 'string' || q.text.trim().length < 1 || q.text.length > 500) {
      return 'Текст вопроса: от 1 до 500 символов';
    }
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 6) {
      return 'У вопроса должно быть от 2 до 6 вариантов';
    }
    for (const o of q.options) {
      if (!o || typeof o.text !== 'string' || o.text.trim().length < 1 || o.text.length > 200) {
        return 'Текст варианта: от 1 до 200 символов';
      }
    }
    // Ровно один правильный вариант
    if (q.options.filter((o) => o.is_correct === true).length !== 1) {
      return 'В каждом вопросе должен быть ровно один правильный вариант';
    }
  }
  return null;
}

// GET /api/tests — список тестов текущего HR (только его, WHERE owner_id)
router.get('/', async (req, res) => {
  const result = await db.query(
    `SELECT t.id, t.title, t.time_limit_min, t.public_token, t.created_at,
            (SELECT COUNT(*)::int FROM questions q WHERE q.test_id = t.id) AS questions_count,
            (SELECT COUNT(*)::int FROM attempts a WHERE a.test_id = t.id) AS attempts_count
     FROM tests t WHERE t.owner_id = $1 ORDER BY t.created_at DESC`,
    [req.user.id]
  );
  res.json(result.rows);
});

// POST /api/tests — создать тест целиком (тест + вопросы + варианты) в ОДНОЙ транзакции:
// либо сохраняется всё, либо ничего (не останется "полу-теста" при ошибке посередине)
router.post('/', async (req, res) => {
  const error = validateTest(req.body);
  if (error) return res.status(400).json({ error });

  const { title, time_limit_min, questions } = req.body;
  // Публичный токен: 16 случайных байт криптостойким генератором -> 32 hex-символа, угадать нельзя
  const publicToken = crypto.randomBytes(16).toString('hex');

  const client = await db.getClient(); // отдельное соединение — транзакция живёт в нём
  try {
    await client.query('BEGIN');
    const t = await client.query(
      'INSERT INTO tests (owner_id, title, time_limit_min, public_token) VALUES ($1, $2, $3, $4) RETURNING id',
      [req.user.id, title.trim(), time_limit_min, publicToken]
    );
    const testId = t.rows[0].id;
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      const qr = await client.query(
        'INSERT INTO questions (test_id, text, position) VALUES ($1, $2, $3) RETURNING id',
        [testId, q.text.trim(), i + 1]
      );
      for (const o of q.options) {
        await client.query(
          'INSERT INTO options (question_id, text, is_correct) VALUES ($1, $2, $3)',
          [qr.rows[0].id, o.text.trim(), o.is_correct === true]
        );
      }
    }
    await client.query('COMMIT');
    res.status(201).json({ id: testId, public_token: publicToken });
  } catch (err) {
    await client.query('ROLLBACK'); // при любой ошибке откатываем всё
    throw err;
  } finally {
    client.release(); // вернуть соединение в пул — обязательно, иначе пул "утечёт"
  }
});

// GET /api/tests/:id — один тест с вопросами и вариантами (HR видит is_correct)
router.get('/:id', async (req, res) => {
  const id = parseId(req.params.id);
  if (id === null) return res.status(404).json({ error: 'Тест не найден' });

  // owner_id в условии — защита от IDOR: чужой тест просто не найдётся -> 404
  const t = await db.query(
    'SELECT id, title, time_limit_min, public_token, created_at FROM tests WHERE id = $1 AND owner_id = $2',
    [id, req.user.id]
  );
  if (t.rows.length === 0) return res.status(404).json({ error: 'Тест не найден' });

  const qs = await db.query('SELECT id, text, position FROM questions WHERE test_id = $1 ORDER BY position', [id]);
  const os = await db.query(
    `SELECT o.id, o.question_id, o.text, o.is_correct FROM options o
     JOIN questions q ON q.id = o.question_id WHERE q.test_id = $1 ORDER BY o.id`,
    [id]
  );
  const questions = qs.rows.map((q) => ({ ...q, options: os.rows.filter((o) => o.question_id === q.id) }));
  res.json({ ...t.rows[0], questions });
});

// DELETE /api/tests/:id — удалить тест (вопросы, варианты и попытки удалятся каскадом)
router.delete('/:id', async (req, res) => {
  const id = parseId(req.params.id);
  if (id === null) return res.status(404).json({ error: 'Тест не найден' });
  const result = await db.query('DELETE FROM tests WHERE id = $1 AND owner_id = $2 RETURNING id', [id, req.user.id]);
  if (result.rows.length === 0) return res.status(404).json({ error: 'Тест не найден' });
  res.status(204).end();
});

// GET /api/tests/:id/results — таблица результатов кандидатов по тесту
router.get('/:id/results', async (req, res) => {
  const id = parseId(req.params.id);
  if (id === null) return res.status(404).json({ error: 'Тест не найден' });
  const t = await db.query('SELECT id, title FROM tests WHERE id = $1 AND owner_id = $2', [id, req.user.id]);
  if (t.rows.length === 0) return res.status(404).json({ error: 'Тест не найден' });

  const attempts = await db.query(
    `SELECT id, candidate_name, candidate_email, score, max_score, finished_at
     FROM attempts WHERE test_id = $1 ORDER BY finished_at DESC`,
    [id]
  );
  res.json({ test: t.rows[0], attempts: attempts.rows });
});

module.exports = router;
