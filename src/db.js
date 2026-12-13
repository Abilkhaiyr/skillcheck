// Загружаем переменные из файла .env в process.env (DATABASE_URL, JWT_SECRET, PORT)
require('dotenv').config();
// Pool — это набор переиспользуемых соединений с PostgreSQL (быстрее, чем открывать новое на каждый запрос)
const { Pool } = require('pg');
// Создаём пул; адрес базы берём из переменной окружения, а не из кода — так секреты не попадают в git
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
module.exports = {
  // Обычный запрос: query('SELECT ... WHERE id = $1', [id]) — значения передаются отдельно, это защита от SQL-инъекций
  query: (text, params) => pool.query(text, params),
  // Отдельное соединение — нужно для транзакций (BEGIN / COMMIT / ROLLBACK); после работы обязательно client.release()
  getClient: () => pool.connect(),
  // Сам пул — чтобы закрывать его в конце автотестов (pool.end())
  pool,
};
