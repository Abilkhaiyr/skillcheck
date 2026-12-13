const express = require('express');
const bcrypt = require('bcrypt');
const { rateLimit } = require('express-rate-limit');
const db = require('../db');
const { signToken } = require('../middleware/auth');

const router = express.Router();

// Сколько раз bcrypt "перемешивает" пароль: больше — надёжнее, но медленнее. 10 — стандарт.
const SALT_ROUNDS = 10;
// Фиктивный хеш: если email не найден, всё равно сравниваем пароль с ним,
// чтобы время ответа не выдавало, существует ли такой пользователь.
const DUMMY_HASH = bcrypt.hashSync('dummy-password', SALT_ROUNDS);

// Ограничение попыток: максимум 10 запросов с одного IP за 15 минут (защита от подбора пароля).
// В автотестах (NODE_ENV=test) лимит выключен, иначе тесты упрутся в него.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  message: { error: 'Слишком много попыток, попробуйте позже' },
});

// Простая проверка формата email и длины пароля.
// У bcrypt предел 72 байта: всё, что дальше, он молча отбрасывает — поэтому ограничиваем пароль.
function validateCredentials(body) {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: 'Некорректный email' };
  }
  if (password.length < 8 || Buffer.byteLength(password) > 72) {
    return { error: 'Пароль: от 8 символов, не длиннее 72 байт' };
  }
  return { email, password };
}

// POST /api/auth/register — регистрация HR
router.post('/register', authLimiter, async (req, res) => {
  const v = validateCredentials(req.body || {});
  if (v.error) return res.status(400).json({ error: v.error });

  const hash = await bcrypt.hash(v.password, SALT_ROUNDS);
  try {
    // $1, $2 — параметры: значения идут отдельно от SQL, поэтому инъекция невозможна
    const result = await db.query(
      'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email',
      [v.email, hash]
    );
    const user = result.rows[0];
    res.status(201).json({ token: signToken(user.id), user });
  } catch (err) {
    // 23505 — код PostgreSQL "нарушено UNIQUE": такой email уже есть
    if (err.code === '23505') return res.status(409).json({ error: 'Email уже зарегистрирован' });
    throw err;
  }
});

// POST /api/auth/login — вход HR
router.post('/login', authLimiter, async (req, res) => {
  const v = validateCredentials(req.body || {});
  // Для логина не раскрываем, что именно не так — одна и та же ошибка 401
  if (v.error) return res.status(401).json({ error: 'Неверный email или пароль' });

  const result = await db.query('SELECT id, email, password_hash FROM users WHERE email = $1', [v.email]);
  const user = result.rows[0];
  // Сравниваем с реальным хешем или с фиктивным, если пользователя нет
  const ok = await bcrypt.compare(v.password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) return res.status(401).json({ error: 'Неверный email или пароль' });

  res.json({ token: signToken(user.id), user: { id: user.id, email: user.email } });
});

module.exports = router;
