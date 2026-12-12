# After Hours

Выбери публичную задачу на главной, открой проект в каталоге или вставь ссылку на GitHub issue или PR. На странице задачи есть план исследования и исходное описание. Скопируй задание для агента и проверь черновик перед публикацией. Время на карточке приблизительное.

Главная читает опубликованные подборки из PostgreSQL. Каждая рекомендация должна быть проверена за последние 48 часов. Кнопка обновления перечитывает подборку. На странице задачи можно отдельно запросить свежий статус GitHub. [Отбор и расписание](docs/catalog-discovery.md#home-page)

## Журнал и несколько окон

Без входа журнал хранится в браузере. После входа через GitHub используется журнал аккаунта в PostgreSQL. Если журнал аккаунта пуст, локальные записи переносятся автоматически один раз. Когда записи уже есть с обеих сторон, сохраняется серверная версия.

«Взято», «В работе» и «Готово» показывают личный прогресс. Отдельно видны состояние GitHub, ответ агента и публикация. Сохранение открытой задачи при успешном копировании не сбрасывает прежний статус. Во второй вкладке правки появляются автоматически. Если запись успела измениться, проверь свежую версию перед повторной правкой.

Один пользователь может вести одно активное исследование через MCP по каждой задаче. При потере связи вернись в чат агента. Если восстановить работу нельзя, останови агента у себя и отметь запуск прерванным на странице задачи. Удаление из журнала не останавливает агента. Повторное сохранение вернёт управление активным запуском.

## Подключить своего агента

Основной путь — удалённый MCP: открой `/connect`, добавь адрес сервера в свой
харнесс и разреши подключение через GitHub. Агент получает задачи, создаёт
исследование и отправляет публичный отчёт. After Hours не запускает модель.
Расход токенов через MCP остаётся неизвестным. Контракт, подключение и выпуск:
[After Hours MCP](docs/mcp.md). Codex-коннектор остаётся дополнительной интеграцией.

## Запуск

Нужен Node 22 и npm 11. Bundled npm 10 из Node 22 не устанавливает текущий lockfile; сначала обнови npm до 11.

```bash
npm install -g npm@11
npm ci
cp .env.example .env.local
```

Создай отдельную ветку **development** в Neon. В `.env.local` укажи её pooled URL в `DATABASE_URL`, direct URL в `DATABASE_URL_UNPOOLED`, затем:

```bash
npm run db:migrate
npm run dev
```

Открой [http://127.0.0.1:5173](http://127.0.0.1:5173). Для разработки приложения локальный Docker/PostgreSQL не нужен. Dev, start и миграции явно читают `.env.local`; переменные процесса имеют приоритет.

| Команда                   | Что делает                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------- |
| `npm run dev`             | dev-сервер на `:5173` с Neon development                                           |
| `npm run db:migrate`      | версионные SQL-миграции через direct URL                                           |
| `npm run build`           | Nitro node-server для локальной проверки                                           |
| `npm run build:vercel`    | frontend и backend в `.vercel/output`                                              |
| `npm start`               | собранный Node-сервер, по умолчанию `:3000`                                        |
| `npm run preview`         | собранное приложение на `:4173`                                                    |
| `npm run typecheck`       | `tsc --noEmit`                                                                     |
| `npm test`                | доменные тесты; с `TEST_DATABASE_URL` также PostgreSQL-контракты, гонки и rollback |
| `npm run test:production` | HTTP, PostgreSQL, перезапуск и доставка очереди после сборки Node |
| `npm run test:accounts` | Chromium, два тестовых аккаунта, гость и параллельные вкладки |
| `npm run test:performance` | Проверка числа запросов и размера ответа на локальных данных |
| `npm run test:vercel` | Запуск собранного кода Vercel и проверка фото при отказе оптимизатора |

## Переменные

- `DATABASE_URL` — pooled URL ветки Neon для runtime. Доступен только серверу.
- `DATABASE_URL_UNPOOLED` — direct URL той же ветки для `npm run db:migrate`.
- `GITHUB_TOKEN` — токен сборщика каталога и GraphQL для связанных PR. Публичные запросы REST к GitHub выполняются анонимно. При ограничении запросов возможны неполные данные.
- `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` — вход через GitHub. Существующий локальный OAuth App сохраняет Homepage `http://127.0.0.1:5173` и callback `http://127.0.0.1:5173/api/auth/callback`.
- `APP_ORIGIN` — origin сайта для OAuth redirect. В production — реальный HTTPS-адрес.
- `AUTH_SECRET` — постоянная случайная подпись сессии, от 32 байт; обязательна в production, включая Vercel Preview. Локально при отсутствии создаётся `data/.auth-secret`.
- `DATA_DIR` — только каталог локального ключа подписи в development, по умолчанию `./data`.

Бэкенд — TanStack Start server functions и HTTP routes в том же Vercel deployment, что и frontend. Runtime использует ограниченный `pg` pool и `attachDatabasePool` на Vercel. Схема изменяется отдельной командой, а не при HTTP-запросе. База начинается пустой; переноса старой SQLite нет.

## Vercel и проверка выпуска

Создавай отдельный проект на **Neon Free** во Frankfurt (`eu-central-1`), Vercel Functions — Frankfurt (`fra1`, задан в `vercel.json`). Если Free недоступен, повышение тарифа требует отдельного решения. Существующие ресурсы Velora не изменяются. Эти шаги описывают настройку, а не уже созданную инфраструктуру.

Используй отдельные ветки Neon: **production** для Production и **development** для локальной разработки/Preview. В Vercel настрой Node 22, npm 11 и Build Command `npm run build:vercel` (также задан в `vercel.json`). Для Production установи URLs production-ветки, `AUTH_SECRET`, `APP_ORIGIN` и credentials отдельного production GitHub OAuth App с callback `https://<реальный-домен>/api/auth/callback`.

Для Preview установи URLs development-ветки и отдельный `AUTH_SECRET`, оставь OAuth credentials пустыми. Код дополнительно отключает OAuth при `VERCEL_ENV=preview`. Для этой версии нужна схема до `008_task_progress.sql` включительно. Перед запуском кода получи отдельные разрешения на миграцию рабочей базы и выпуск. Применяй миграции только через direct URL нужной ветки, вне сборки и HTTP-запросов.

```bash
npm test
npm run typecheck
npm run lint
npm run build
# Требует отдельную локальную ephemeral PostgreSQL 17 и экспортированный TEST_DATABASE_URL.
npm run test:production
# По умолчанию используется /usr/bin/chromium. Другой путь задаёт CHROMIUM_PATH.
npm run test:accounts
npm run test:performance
npm run build:vercel
npm run test:vercel
```

CI поднимает PostgreSQL 17 без live Neon secrets. Тесты БД и smoke принимают только отдельный `TEST_DATABASE_URL` на localhost с именем базы `*_test`, создают случайные схемы и удаляют их. Они никогда не читают `.env.local` и не используют `DATABASE_URL`. Без `TEST_DATABASE_URL` PostgreSQL-тесты пропускаются, а smoke завершается с ошибкой.

Production-smoke использует синтетические сессии и отключённую внешнюю сеть сервера; он не подтверждает реальный OAuth или запуск модели. Полный сценарий, миграции, backup и откат: [проверка выпуска](docs/release-checklist.md). Подключение локального Codex: [коннектор исследования](docs/research-connector.md).

## Расход токенов

«Настроить MCP» открывает подключение агента для выбранной задачи. After Hours не запускает агента и не проксирует модель. Локальный харнес после GitHub-входа пишет расход в PostgreSQL (`usage_events`, ключ — id пользователя из сессии). GitHub-токены не храним.

Cookie `ah_session` копируется из браузера после OAuth.

```bash
curl -sS -X POST http://127.0.0.1:5173/api/usage \
  -H 'Content-Type: application/json' \
  -H "Cookie: ah_session=$AH_SESSION" \
  -d '{"harness":"codex","model":"gpt-6.1-sol","inputTokens":1200,"outputTokens":400,"missionId":"vitejs/vite#19909"}'
```

На `/log` у вошедших: токены за 7 дней, всего, имя последнего харнеса. Без входа блок прячется с просьбой войти. Публичные отчёты не раскрывают частные лимиты или thread id. Коннектор сохраняет очередь на компьютере исследователя и повторяет доставку без двойного расхода.

Прототип собран в Grok App Builder и вычищен в обычный TanStack Start репозиторий.
