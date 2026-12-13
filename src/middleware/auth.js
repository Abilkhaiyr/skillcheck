// jsonwebtoken — библиотека для создания и проверки JWT (подписанных токенов)
const jwt = require('jsonwebtoken');
const db = require('../db');

// Достаём секрет из .env. Если его нет — лучше упасть сразу, чем выдавать токены с пустым секретом
function getSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET не задан в .env');
  return secret;
}

// Создаёт токен для пользователя. В токен кладём только id (не пароль и не email-хеш).
// Токен живёт 8 часов, потом HR придётся войти заново.
function signToken(userId) {
  return jwt.sign({ id: userId }, getSecret(), { algorithm: 'HS256', expiresIn: '8h' });
}

// Middleware: проверяет заголовок "Authorization: Bearer <токен>".
// Если токен верный — кладёт id в req.user и пропускает дальше (next), иначе отвечает 401.
async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ error: 'Требуется авторизация' });
  }
  let payload;
  try {
    // algorithms: ['HS256'] — разрешаем только наш алгоритм (защита от подмены алгоритма в токене)
    payload = jwt.verify(token, getSecret(), { algorithms: ['HS256'] });
  } catch (err) {
    // Токен подделан, повреждён или просрочен
    return res.status(401).json({ error: 'Недействительный токен' });
  }
  // Подпись верна, но пользователя могли удалить уже после выдачи токена — проверяем, что он есть
  const user = await db.query('SELECT id FROM users WHERE id = $1', [payload.id]);
  if (user.rows.length === 0) return res.status(401).json({ error: 'Недействительный токен' });

  req.user = { id: payload.id };
  next();
}

module.exports = { signToken, requireAuth };
