# SkillCheck

Мини-платформа для тестирования кандидатов. HR создаёт тест и отправляет кандидату ссылку, кандидат проходит его с таймером без регистрации, сервер считает баллы, HR видит таблицу результатов.

## Возможности

- Регистрация и вход HR (email и пароль, JWT).
- Конструктор тестов: название, лимит времени, вопросы с одним правильным вариантом.
- Уникальная публичная ссылка на каждый тест.
- Прохождение с таймером и автоматической отправкой, когда время вышло.
- Таблица результатов по каждому тесту.

## Стек

- **Backend:** Node.js, Express 5
- **База данных:** PostgreSQL, драйвер `pg`, без ORM: только параметризованный SQL
- **Frontend:** HTML, CSS, JavaScript без фреймворков и сборщиков
- **Безопасность:** bcrypt, JWT, helmet, express-rate-limit
- **Тесты:** Jest, Supertest

## Скриншоты

| Вход | Мои тесты |
|---|---|
| ![Вход](docs/screenshots/login.jpg) | ![Мои тесты](docs/screenshots/dashboard.jpg) |

| Создание теста | Прохождение |
|---|---|
| ![Создание теста](docs/screenshots/create.jpg) | ![Прохождение](docs/screenshots/take.jpg) |

**Результаты**

![Результаты](docs/screenshots/results.jpg)

## Запуск локально

Нужны Node.js 20+ и PostgreSQL. Команды для PowerShell.

1. Создать пользователя и две базы (для разработки и для тестов):

```powershell
psql -U postgres -c "CREATE USER skill WITH PASSWORD 'skill';"
psql -U postgres -c "CREATE DATABASE skillcheck OWNER skill;"
psql -U postgres -c "CREATE DATABASE skillcheck_test OWNER skill;"
```

2. Установить зависимости и создать `.env`:

```powershell
npm install
Copy-Item .env.example .env
```

В `.env` указать `DATABASE_URL` (например `postgres://skill:skill@localhost:5432/skillcheck`) и длинную случайную строку в `JWT_SECRET`. Сгенерировать её можно так:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

3. Создать таблицы и запустить:

```powershell
npm run db:init
npm start
```

Приложение откроется на http://localhost:3000. Для разработки с перезапуском при изменениях: `npm run dev`.

## API

| Метод и путь | Доступ | Что делает |
|---|---|---|
| `POST /api/auth/register` | все | регистрация HR, возвращает JWT |
| `POST /api/auth/login` | все | вход, возвращает JWT |
| `GET /api/tests` | JWT | список своих тестов |
| `POST /api/tests` | JWT | создание теста с вопросами (в транзакции) |
| `GET /api/tests/:id` | JWT | тест с вопросами и ответами |
| `DELETE /api/tests/:id` | JWT | удаление теста |
| `GET /api/tests/:id/results` | JWT | результаты кандидатов |
| `GET /api/public/:token` | по ссылке | тест для кандидата, без правильных ответов |
| `POST /api/public/:token/submit` | по ссылке | приём ответов и подсчёт баллов |

## Безопасность

- Пароли хранятся только как bcrypt-хеш.
- Все запросы к БД параметризованные (защита от SQL-инъекций).
- Защита от IDOR: каждый запрос HR проверяет `owner_id`, чужой тест выглядит как несуществующий (404).
- Правильные ответы не выбираются из БД при выдаче теста кандидату, баллы считает только сервер.
- Rate limit на вход, регистрацию и отправку ответов.
- Заголовки helmet, лимит размера JSON, валидация входных данных.
- Публичный токен теста создаётся через `crypto.randomBytes`.

## Тесты

Интеграционные тесты идут на отдельной базе `skillcheck_test`: настоящие HTTP-запросы и настоящая PostgreSQL. Перед запуском таблицы тестовой базы очищаются.

```powershell
npm test
```

## Резервная копия базы

В Git Bash, Linux или macOS:

```bash
bash scripts/backup.sh
```

Дамп появится в папке `backups/`.

## Структура

```
src/          сервер: app.js, server.js, db.js, middleware/, routes/
public/       страницы, стили и клиентский скрипт
db/           schema.sql
scripts/      init-db.js, backup.sh
tests/        api.test.js
```

## Ограничения MVP и что улучшить

- Таймер работает только в браузере. Нужен endpoint старта попытки, чтобы сервер проверял время.
- Один кандидат может пройти тест несколько раз.
- JWT хранится в `localStorage`; надёжнее `httpOnly` cookie с защитой от CSRF.
- Регистрация сообщает, что email уже занят.
- Нет редактирования теста: только создание и удаление.

## Работа с ИИ

Проект написан с помощью ИИ-ассистента. Ошибки и риски, найденные в сгенерированном коде, и способы их исправления собраны в [AI_REVIEW.md](AI_REVIEW.md).
