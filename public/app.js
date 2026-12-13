// Общий скрипт всех страниц. Какая страница открыта — видно по <body data-page="...">.
// ВАЖНО: пользовательские данные выводим только через textContent (не innerHTML) — так нельзя внедрить скрипт (XSS).

// ---------- Помощники ----------

const $ = (id) => document.getElementById(id);

// Создаёт элемент: el('button', { class: 'x', onclick: fn }, 'Текст', другойЭлемент)
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else node.setAttribute(key, value);
  }
  node.append(...children); // строки добавляются как обычный текст
  return node;
}

// Запрос к нашему API. Добавляет JWT, разбирает JSON, на ошибке бросает Error с текстом от сервера.
async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const token = localStorage.getItem('token');
  if (token) headers.Authorization = 'Bearer ' + token;

  const res = await fetch(path, {
    method: options.method || 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error((data && data.error) || 'Ошибка запроса');
    err.status = res.status;
    throw err;
  }
  return data;
}

function showError(message) {
  $('error').textContent = message;
}

// Страницы HR: если токена нет или он просрочен (401) — отправляем на вход
function requireLogin() {
  if (!localStorage.getItem('token')) location.href = '/index.html';
}

function handleHrError(err) {
  if (err.status === 401) {
    localStorage.removeItem('token');
    location.href = '/index.html';
    return;
  }
  showError(err.message);
}

const formatDate = (iso) => new Date(iso).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
const candidateLink = (token) => `${location.origin}/take.html?t=${token}`;

// ---------- Вход и регистрация ----------

function initLogin() {
  if (localStorage.getItem('token')) location.href = '/dashboard.html';
  let mode = 'login'; // или 'register'

  function setMode(next) {
    mode = next;
    $('tab-login').classList.toggle('active', mode === 'login');
    $('tab-register').classList.toggle('active', mode === 'register');
    $('submit-btn').textContent = mode === 'login' ? 'Войти' : 'Зарегистрироваться';
    showError('');
  }
  $('tab-login').addEventListener('click', () => setMode('login'));
  $('tab-register').addEventListener('click', () => setMode('register'));

  $('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault(); // не перезагружаем страницу
    showError('');
    try {
      const data = await api('/api/auth/' + mode, {
        method: 'POST',
        body: { email: $('email').value, password: $('password').value },
      });
      localStorage.setItem('token', data.token);
      location.href = '/dashboard.html';
    } catch (err) {
      showError(err.message);
    }
  });
}

// ---------- Список тестов ----------

function initDashboard() {
  requireLogin();
  $('logout').addEventListener('click', () => {
    localStorage.removeItem('token');
    location.href = '/index.html';
  });

  async function load() {
    try {
      const tests = await api('/api/tests');
      const list = $('list');
      list.replaceChildren();
      if (tests.length === 0) {
        list.append(el('div', { class: 'card muted' }, 'Пока нет тестов. Создайте первый.'));
        return;
      }
      tests.forEach((t) => list.append(testCard(t)));
    } catch (err) {
      handleHrError(err);
    }
  }

  function testCard(t) {
    const link = candidateLink(t.public_token);
    const copyBtn = el('button', { type: 'button', class: 'secondary' }, 'Копировать ссылку');
    copyBtn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(link);
      copyBtn.textContent = 'Скопировано ✓';
      setTimeout(() => (copyBtn.textContent = 'Копировать ссылку'), 1500);
    });

    return el('div', { class: 'card' },
      el('h2', {}, t.title),
      el('p', { class: 'muted' },
        `${t.questions_count} вопр. · ${t.time_limit_min} мин · прохождений: ${t.attempts_count} · создан ${formatDate(t.created_at)}`),
      el('div', { class: 'link-box' }, link),
      el('div', { class: 'row', style: 'margin-top:12px' },
        copyBtn,
        el('a', { class: 'btn', href: `/results.html?id=${t.id}` }, 'Результаты'),
        el('button', {
          type: 'button',
          class: 'danger',
          onclick: async () => {
            if (!confirm(`Удалить тест «${t.title}» вместе с результатами?`)) return;
            try {
              await api('/api/tests/' + t.id, { method: 'DELETE' });
              load();
            } catch (err) {
              handleHrError(err);
            }
          },
        }, 'Удалить')));
  }

  load();
}

// ---------- Создание теста ----------

function initCreate() {
  requireLogin();
  const box = $('questions');
  let counter = 0; // уникальное имя для группы radio каждого вопроса

  function addOption(list, group) {
    if (list.children.length >= 6) return;
    const radio = el('input', { type: 'radio', name: group, title: 'Правильный ответ' });
    const input = el('input', { type: 'text', maxlength: '200', placeholder: 'Вариант ответа' });
    input.required = true;
    const row = el('div', { class: 'option-row' }, radio, input,
      el('button', {
        type: 'button',
        class: 'danger',
        onclick: () => {
          if (list.children.length > 2) row.remove();
        },
      }, '✕'));
    list.append(row);
  }

  function addQuestion() {
    const group = 'q' + ++counter;
    const textInput = el('input', { type: 'text', maxlength: '500', placeholder: 'Текст вопроса', class: 'q-text' });
    textInput.required = true;
    const list = el('div', { class: 'options' });
    const card = el('div', { class: 'question' },
      el('div', { class: 'row between' },
        el('strong', {}, 'Вопрос'),
        el('button', { type: 'button', class: 'danger', onclick: () => card.remove() }, 'Удалить вопрос')),
      el('div', { style: 'margin-top:8px' }, textInput),
      el('p', { class: 'muted' }, 'Отметьте кружком правильный вариант'),
      list,
      el('button', { type: 'button', class: 'secondary', style: 'margin-top:10px', onclick: () => addOption(list, group) }, '+ вариант'));
    addOption(list, group);
    addOption(list, group);
    box.append(card);
  }

  $('add-question').addEventListener('click', addQuestion);
  addQuestion();

  $('test-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    const questions = [...box.querySelectorAll('.question')].map((card) => ({
      text: card.querySelector('.q-text').value,
      options: [...card.querySelectorAll('.option-row')].map((row) => ({
        text: row.querySelector('input[type=text]').value,
        is_correct: row.querySelector('input[type=radio]').checked,
      })),
    }));
    if (questions.length === 0) return showError('Добавьте хотя бы один вопрос');
    const missing = questions.findIndex((q) => !q.options.some((o) => o.is_correct));
    if (missing !== -1) return showError(`Вопрос ${missing + 1}: отметьте правильный вариант`);

    try {
      await api('/api/tests', {
        method: 'POST',
        body: { title: $('title').value, time_limit_min: Number($('time').value), questions },
      });
      location.href = '/dashboard.html';
    } catch (err) {
      handleHrError(err);
    }
  });
}

// ---------- Результаты ----------

function initResults() {
  requireLogin();
  const id = new URLSearchParams(location.search).get('id');

  api(`/api/tests/${encodeURIComponent(id)}/results`)
    .then(({ test, attempts }) => {
      $('title').textContent = 'Результаты: ' + test.title;
      if (attempts.length === 0) {
        $('table').append(el('p', { class: 'muted' }, 'Пока никто не проходил этот тест.'));
        return;
      }
      const head = el('tr', {}, ...['Кандидат', 'Email', 'Баллы', 'Дата'].map((h) => el('th', {}, h)));
      const rows = attempts.map((a) => {
        const percent = a.max_score ? Math.round((a.score / a.max_score) * 100) : 0;
        return el('tr', {},
          el('td', {}, a.candidate_name),
          el('td', {}, a.candidate_email),
          el('td', {}, el('span', { class: 'badge ' + (percent >= 70 ? 'good' : percent < 40 ? 'bad' : '') },
            `${a.score}/${a.max_score} (${percent}%)`)),
          el('td', {}, formatDate(a.finished_at)));
      });
      $('table').append(el('table', {}, el('thead', {}, head), el('tbody', {}, ...rows)));
    })
    .catch(handleHrError);
}

// ---------- Прохождение теста кандидатом ----------

function initTake() {
  const token = new URLSearchParams(location.search).get('t') || '';
  const url = '/api/public/' + encodeURIComponent(token);
  let test = null;
  let candidate = null;
  let timerId = null;
  let sending = false;

  api(url)
    .then((data) => {
      test = data;
      $('test-title').textContent = data.title;
      $('test-info').textContent = `Вопросов: ${data.questions.length} · время: ${data.time_limit_min} мин`;
      $('step-start').classList.remove('hidden');
    })
    .catch((err) => showError(err.message));

  $('start-form').addEventListener('submit', (e) => {
    e.preventDefault();
    candidate = { candidate_name: $('name').value, candidate_email: $('email').value };
    renderQuestions();
    $('step-start').classList.add('hidden');
    $('step-quiz').classList.remove('hidden');
    startTimer(test.time_limit_min * 60);
  });

  function renderQuestions() {
    test.questions.forEach((q, i) => {
      const choices = q.options.map((o) =>
        el('label', { class: 'choice' },
          el('input', { type: 'radio', name: 'q' + q.id, value: String(o.id) }), o.text));
      $('questions').append(el('div', { class: 'card' }, el('h2', {}, `${i + 1}. ${q.text}`), ...choices));
    });
  }

  function startTimer(seconds) {
    // Считаем от конечного времени, а не вычитаем по секунде: фоновая вкладка может "тормозить" таймер
    const endsAt = Date.now() + seconds * 1000;
    const tick = () => {
      const left = Math.max(0, Math.round((endsAt - Date.now()) / 1000));
      $('time-left').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
      $('timer').classList.toggle('low', left <= 60);
      if (left === 0) {
        clearInterval(timerId);
        submit(); // время вышло — отправляем то, что успели отметить
      }
    };
    tick();
    timerId = setInterval(tick, 500);
  }

  async function submit() {
    if (sending) return; // защита от двойной отправки (кнопка + таймер)
    sending = true;
    $('finish-btn').disabled = true;
    showError('');
    const answers = {};
    test.questions.forEach((q) => {
      const checked = document.querySelector(`input[name="q${q.id}"]:checked`);
      if (checked) answers[q.id] = Number(checked.value);
    });
    try {
      const result = await api(url + '/submit', { method: 'POST', body: { ...candidate, answers } });
      clearInterval(timerId);
      $('score').textContent = `${result.score} / ${result.max_score}`;
      $('step-quiz').classList.add('hidden');
      $('step-done').classList.remove('hidden');
      window.scrollTo(0, 0);
    } catch (err) {
      showError(err.message + ' — попробуйте отправить ещё раз');
      sending = false;
      $('finish-btn').disabled = false;
    }
  }

  $('step-quiz').addEventListener('submit', (e) => {
    e.preventDefault();
    submit();
  });
}

// ---------- Запуск нужной страницы ----------

const pages = { login: initLogin, dashboard: initDashboard, create: initCreate, results: initResults, take: initTake };
pages[document.body.dataset.page]();
