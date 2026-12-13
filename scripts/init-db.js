// Создаёт таблицы из db/schema.sql. Запуск: npm run db:init
// Безопасно запускать повторно: в схеме везде IF NOT EXISTS, данные не удаляются.
const fs = require('fs');
const path = require('path');
const db = require('../src/db');

async function main() {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
  await db.query(sql);
  console.log('Схема применена');
  await db.pool.end();
}

main().catch((err) => {
  console.error('Не удалось применить схему:', err.message);
  process.exit(1); // ненулевой код — деплой остановится
});
