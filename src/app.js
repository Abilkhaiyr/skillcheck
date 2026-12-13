const express = require('express');
const helmet = require('helmet');
const path = require('path');

const app = express();

// За прокси Railway настоящий IP клиента приходит в заголовке; без этого rate limit считал бы всех одним IP
if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);

// helmet добавляет защитные HTTP-заголовки (CSP, X-Content-Type-Options и т.д.)
app.use(helmet());
// PostgreSQL не принимает в тексте нулевой символ (\u0000) и отвечал бы ошибкой 500.
// reviver вызывается для каждого значения при разборе JSON: находим такой символ и отклоняем запрос (400).
function rejectNullChar(key, value) {
  if (typeof value === 'string' && value.includes('\u0000')) throw new SyntaxError('Нулевой символ в строке');
  return value;
}
// Разбор JSON из тела запроса, не больше 100 КБ (защита от огромных запросов)
app.use(express.json({ limit: '100kb', reviver: rejectNullChar }));
// Отдаём фронтенд из папки public/
app.use(express.static(path.join(__dirname, '..', 'public')));

app.use('/api/auth', require('./routes/auth'));
app.use('/api/tests', require('./routes/tests'));
app.use('/api/public', require('./routes/public'));

// Неизвестный адрес API
app.use('/api', (req, res) => res.status(404).json({ error: 'Не найдено' }));

// Общий обработчик ошибок: сломанный JSON -> 400, остальное -> 500 без подробностей наружу
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Некорректный JSON' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Слишком большой запрос' });
  console.error(err);
  res.status(500).json({ error: 'Внутренняя ошибка сервера' });
});

module.exports = app;
