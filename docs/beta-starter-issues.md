# Стартовые задачи для закрытой беты

Статус задач, обсуждения, связанные pull request и отчёты After Hours проверены 1 декабря 2026 года. Все шесть задач открыты, без назначенного исполнителя и опубликованного разбора на момент проверки.

## Web

- **mdn-local #449 — поиск по локальной копии MDN.** Можно ли переиспользовать поиск из `fred/components/search-modal/element.js` при открытии зеркала через `file://`? Сверь чтение `search-index.json` и ранжирование с текущим кодом. Проверь поиск по заголовку и по части URL на небольшой копии индекса. [After Hours](https://after-hours-lovat.vercel.app/m/website-local/mdn-local/449) · [GitHub](https://github.com/website-local/mdn-local/issues/449) · [Последнее обсуждение](https://github.com/website-local/mdn-local/issues/449#issuecomment-4187021145)
- **stillworks #9 — установка правила для Windsurf.** Какие части `init --cursor` можно использовать для `init --windsurf`? Проследи путь флага от CLI до записи файла и проверь, что существующий тест Cursor показывает, как зафиксировать ожидаемый путь и содержимое правила. [After Hours](https://after-hours-lovat.vercel.app/m/valmirjunior2109-spec/stillworks/9) · [GitHub](https://github.com/valmirjunior2109-spec/stillworks/issues/9)

## Linux

- **osdoctor #20 — зависающий вызов внешней команды.** Где `run_capture` блокирует проверку, если дочерний процесс завис? Проследи результат до статуса проверки и предложи минимальный тест с управляемым процессом, который отличит тайм-аут от ненулевого кода выхода. [After Hours](https://after-hours-lovat.vercel.app/m/pablofc18/osdoctor/20) · [GitHub](https://github.com/pablofc18/osdoctor/issues/20)
- **blazy #8 — обработка вывода Nix и mise.** Какие из трёх случаев (пустой вывод, отсутствующие поля, ANSI-цвета) уже корректно обрабатывает `src/providers/unix.rs`? Проверь на коротких строковых фикстурах и укажи, для какого провайдера не хватает проверки. [After Hours](https://after-hours-lovat.vercel.app/m/Yash-K-Jagani/blazy/8) · [GitHub](https://github.com/Yash-K-Jagani/blazy/issues/8)

## GameDev

- **PVSnesLib #347 — внутренняя ошибка компилятора tcc816.** Какая минимальная форма тернарного выражения с указателем всё ещё вызывает ICE в текущей версии? Сравни пример из issue с вариантом на `if/else` и сохрани команду компиляции и вывод. Для проверки достаточно компилятора под Linux. [After Hours](https://after-hours-lovat.vercel.app/m/alekmaul/pvsneslib/347) · [GitHub](https://github.com/alekmaul/pvsneslib/issues/347)
- **Phoenix #160 — рывки интерфейса SteamVR.** Какое контрольное измерение поможет различить пропуски кадров и ошибки предсказания положения головы? Сопоставь три опубликованных замера с описанием показа кадров в Phoenix и сформулируй одну проверяемую гипотезу. Для разбора опубликованных данных шлем не нужен. [After Hours](https://after-hours-lovat.vercel.app/m/overpressure/phoenix/160) · [GitHub](https://github.com/overpressure/phoenix/issues/160)
