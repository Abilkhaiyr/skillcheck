// Интеграционные тесты: настоящие HTTP-запросы к приложению и настоящая PostgreSQL (база skillcheck_test).
// Запуск: npm test

// ---------- Настройка окружения (ДО подключения приложения) ----------
const path = require('path');
const fs = require('fs');
require('dotenv').config({ quiet: true });

// Берём адрес тестовой базы: TEST_DATABASE_URL или тот же DATABASE_URL, но с базой skillcheck_test
function testDatabaseUrl() {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = '/skillcheck_test';
  return url.toString();
}
process.env.DATABASE_URL = testDatabaseUrl();
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.NODE_ENV = 'test';

// Предохранитель: тесты очищают таблицы, поэтому работаем только с базой, имя которой кончается на _test
if (!new URL(process.env.DATABASE_URL).pathname.endsWith('_test')) {
  throw new Error('Тесты запускаются только на базе с именем *_test');
}

const request = require('supertest');
const app = require('../src/app');
const db = require('../src/db');

// ---------- Помощники ----------
const PASSWORD = 'secret123';
const bearer = (token) => ({ Authorization: 'Bearer ' + token });

async function registerHr(email) {
  const res = await request(app).post('/api/auth/register').send({ email, password: PASSWORD });
  return res.body.token;
}

// Тест из двух вопросов; в каждом правильный вариант отмечен is_correct
const sampleTest = () => ({
  title: 'JavaScript',
  time_limit_min: 10,
  questions: [
    { text: '2 + 2?', options: [{ text: '3' }, { text: '4', is_correct: true }] },
    { text: 'typeof null?', options: [{ text: 'object', is_correct: true }, { text: 'null' }] },
  ],
});

let tokenA; // HR, владелец теста
let tokenB; // другой HR
let testId;
let publicToken;

beforeAll(async () => {
  // Создаём таблицы (если их нет) и очищаем данные прошлых запусков
  await db.query(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
  await db.query('TRUNCATE users, tests, questions, options, attempts RESTART IDENTITY CASCADE');

  tokenA = await registerHr('a@example.test');
  tokenB = await registerHr('b@example.test');
  const res = await request(app).post('/api/tests').set(bearer(tokenA)).send(sampleTest());
  testId = res.body.id;
  publicToken = res.body.public_token;
});

afterAll(async () => {
  await db.pool.end(); // закрываем соединения, иначе Jest не завершится
});

// Правильные и неправильные id вариантов берём из ответа для владельца
async function loadQuestions() {
  const res = await request(app).get(`/api/tests/${testId}`).set(bearer(tokenA));
  return res.body.questions.map((q) => ({
    id: q.id,
    right: q.options.find((o) => o.is_correct).id,
    wrong: q.options.find((o) => !o.is_correct).id,
  }));
}

const submit = (answers) =>
  request(app)
    .post(`/api/public/${publicToken}/submit`)
    .send({ candidate_name: 'Кандидат', candidate_email: 'c@example.test', answers });

// ---------- Тесты ----------
describe('Авторизация', () => {
  test('регистрация и вход выдают токен', async () => {
    const email = 'new@example.test';
    const reg = await request(app).post('/api/auth/register').send({ email, password: PASSWORD });
    expect(reg.status).toBe(201);
    expect(reg.body.token).toBeDefined();

    const login = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.token).toBeDefined();
  });

  test('пароль в базе хранится как bcrypt-хеш', async () => {
    const r = await db.query('SELECT password_hash FROM users WHERE email = $1', ['a@example.test']);
    expect(r.rows[0].password_hash).not.toContain(PASSWORD);
    expect(r.rows[0].password_hash).toMatch(/^\$2[aby]\$/);
  });

  test('повторная регистрация того же email → 409', async () => {
    const res = await request(app).post('/api/auth/register').send({ email: 'a@example.test', password: PASSWORD });
    expect(res.status).toBe(409);
  });

  test('неверный пароль → 401', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'a@example.test', password: 'wrong-password' });
    expect(res.status).toBe(401);
  });

  test("строка ' OR 1=1 -- в логине ничего не ломает", async () => {
    const res = await request(app).post('/api/auth/login').send({ email: "' OR 1=1 --", password: "' OR 1=1 --" });
    expect(res.status).toBe(401);
    expect(res.body.token).toBeUndefined();
    const users = await db.query('SELECT COUNT(*)::int AS n FROM users');
    expect(users.rows[0].n).toBeGreaterThanOrEqual(2); // таблица на месте
  });

  test('без токена и с поддельным токеном → 401', async () => {
    expect((await request(app).get('/api/tests')).status).toBe(401);
    expect((await request(app).get('/api/tests').set(bearer('abc.def.ghi'))).status).toBe(401);
  });
});

describe('Тесты HR', () => {
  test.each([
    ['пустое название', { title: '' }],
    ['лимит времени 0', { time_limit_min: 0 }],
    ['нет вопросов', { questions: [] }],
    ['два правильных варианта', {
      questions: [{ text: 'q', options: [{ text: 'a', is_correct: true }, { text: 'b', is_correct: true }] }],
    }],
    ['нулевой символ в названии', { title: 'a\u0000b' }],
  ])('некорректные данные (%s) → 400', async (name, patch) => {
    const res = await request(app).post('/api/tests').set(bearer(tokenA)).send({ ...sampleTest(), ...patch });
    expect(res.status).toBe(400);
  });

  test('чужой тест → 404 на просмотр, результаты и удаление', async () => {
    const auth = bearer(tokenB);
    expect((await request(app).get(`/api/tests/${testId}`).set(auth)).status).toBe(404);
    expect((await request(app).get(`/api/tests/${testId}/results`).set(auth)).status).toBe(404);
    expect((await request(app).delete(`/api/tests/${testId}`).set(auth)).status).toBe(404);
    // и тест не удалился
    expect((await request(app).get(`/api/tests/${testId}`).set(bearer(tokenA))).status).toBe(200);
  });

  test('чужой тест не виден в списке', async () => {
    const res = await request(app).get('/api/tests').set(bearer(tokenB));
    expect(res.body).toEqual([]);
  });

  test('владелец может удалить свой тест', async () => {
    const created = await request(app).post('/api/tests').set(bearer(tokenA)).send(sampleTest());
    const del = await request(app).delete(`/api/tests/${created.body.id}`).set(bearer(tokenA));
    expect(del.status).toBe(204);
    expect((await request(app).get(`/api/tests/${created.body.id}`).set(bearer(tokenA))).status).toBe(404);
  });

  test('токен удалённого пользователя → 401', async () => {
    const token = await registerHr('gone@example.test');
    await db.query('DELETE FROM users WHERE email = $1', ['gone@example.test']);
    const res = await request(app).post('/api/tests').set(bearer(token)).send(sampleTest());
    expect(res.status).toBe(401);
  });
});

describe('Кандидат', () => {
  test('публичный тест не содержит is_correct', async () => {
    const res = await request(app).get(`/api/public/${publicToken}`);
    expect(res.status).toBe(200);
    expect(res.body.questions).toHaveLength(2);
    expect(JSON.stringify(res.body)).not.toContain('is_correct');
  });

  test('несуществующая ссылка → 404', async () => {
    expect((await request(app).get('/api/public/' + '0'.repeat(32))).status).toBe(404);
  });

  test('баллы считаются на сервере: все верные → 2 из 2', async () => {
    const [q1, q2] = await loadQuestions();
    const res = await submit({ [q1.id]: q1.right, [q2.id]: q2.right });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ score: 2, max_score: 2 });
  });

  test('один верный, один неверный → 1 из 2', async () => {
    const [q1, q2] = await loadQuestions();
    const res = await submit({ [q1.id]: q1.right, [q2.id]: q2.wrong });
    expect(res.body).toEqual({ score: 1, max_score: 2 });
  });

  test('вариант от другого вопроса балла не даёт', async () => {
    const [q1, q2] = await loadQuestions();
    const res = await submit({ [q1.id]: q2.right });
    expect(res.body).toEqual({ score: 0, max_score: 2 });
  });

  test('присланный клиентом score игнорируется', async () => {
    const res = await request(app)
      .post(`/api/public/${publicToken}/submit`)
      .send({ candidate_name: 'Хитрец', candidate_email: 'h@example.test', answers: {}, score: 100 });
    expect(res.body.score).toBe(0);
  });

  test('HR видит попытки в результатах', async () => {
    const res = await request(app).get(`/api/tests/${testId}/results`).set(bearer(tokenA));
    expect(res.status).toBe(200);
    expect(res.body.attempts.length).toBeGreaterThanOrEqual(4);
  });
});

describe('Защита от перебора', () => {
  test('после 10 попыток входа → 429', async () => {
    process.env.NODE_ENV = 'development'; // включаем лимит, который в тестах отключён
    try {
      let last;
      for (let i = 0; i < 11; i++) {
        last = await request(app).post('/api/auth/login').send({ email: 'a@example.test', password: 'wrong-password' });
      }
      expect(last.status).toBe(429);
    } finally {
      process.env.NODE_ENV = 'test';
    }
  });
});
