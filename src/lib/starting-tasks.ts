// Hand-picked research briefs, checked on 2026-12-12. Times are estimates for reading and analysis.
export const startingTasks = [
  {
    owner: "eza-community",
    repo: "eza",
    number: 2007,
    world: "Linux",
    minutes: 20,
    icon: "folders",
    title: "Сгруппировать скрытые файлы",
    focus:
      "Сравни порядок обычных и скрытых файлов при сортировке по расширению. Где в eza можно учесть начальную точку, сохранив группировку каталогов?",
    evidence:
      "Покажи текущий и ожидаемый порядок для .env, .config/, docs/ и notes.txt. Найди место в коде, которое определяет порядок.",
    setup: "Достаточно кода и примеров из issue.",
  },
  {
    owner: "website-local",
    repo: "mdn-local",
    number: 449,
    world: "Web",
    minutes: 30,
    icon: "search",
    title: "Поиск в локальной копии MDN",
    focus:
      "Как искать по заголовкам и адресам страниц MDN, если открыть зеркало через file://? Выясни, можно ли переиспользовать поиск MDN и как загрузить search-index.json.",
    evidence:
      "Проверь два запроса на маленьком индексе. Сравни поиск по заголовку и по части URL, укажи ограничения браузера.",
    setup: "Браузер и небольшой фрагмент индекса.",
  },
  {
    owner: "Yash-K-Jagani",
    repo: "blazy",
    number: 8,
    world: "Linux",
    minutes: 25,
    icon: "terminal",
    title: "Проверить вывод Nix и mise",
    focus:
      "Как парсеры в src/providers/unix.rs обрабатывают пустой вывод, пропущенные поля и цветовые коды ANSI?",
    evidence:
      "Подбери короткие примеры для обоих провайдеров. Укажи один случай, который пока не проверяется тестами.",
    setup: "Достаточно исходников Rust и примеров вывода.",
  },
  {
    owner: "valmirjunior2109-spec",
    repo: "stillworks",
    number: 9,
    world: "Web",
    minutes: 25,
    icon: "file",
    title: "Добавить правило для Windsurf",
    focus:
      "Проследи, как init --cursor создаёт правило для Cursor. Какие части этого пути можно использовать для init --windsurf?",
    evidence:
      "Укажи, где обрабатывается флаг и создаётся файл. Предложи проверку пути и содержимого по аналогии с тестом Cursor.",
    setup: "Достаточно кода CLI и тестов. Устанавливать Windsurf не нужно.",
  },
  {
    owner: "alekmaul",
    repo: "pvsneslib",
    number: 347,
    world: "GameDev",
    minutes: 45,
    icon: "chip",
    title: "Сбой компилятора tcc816",
    focus:
      "При каких условиях тернарное выражение с указателем вызывает внутреннюю ошибку tcc816? Сравни минимальный пример на C с вариантом на if/else.",
    evidence:
      "Запиши версию компилятора, команду и результат для обоих вариантов. Если запуск недоступен, явно укажи, что осталось проверить.",
    setup: "Для воспроизведения нужен tcc816 под Linux.",
  },
  {
    owner: "overpressure",
    repo: "phoenix",
    number: 160,
    world: "GameDev",
    minutes: 30,
    icon: "display",
    title: "Рывки интерфейса SteamVR",
    focus:
      "В Phoenix 2026.12.0b3 отключили MSAA для системного слоя SteamVR. Как проверить, исчезли ли рывки интерфейса при движении головы?",
    evidence:
      "Сравни опубликованные замеры до и после изменения. Предложи один контрольный замер, который отличит пропуски кадров от ошибки предсказания движения.",
    setup: "Достаточно обсуждения на GitHub. VR-шлем не нужен.",
  },

  {
    owner: "mdn",
    repo: "webextensions-examples",
    number: 655,
    world: "Web",
    minutes: 25,
    icon: "terminal",
    title: "Есть ли гонка при перезапуске таймера?",
    focus:
      "В chill-out/background.js сравни порядок вызовов alarms.clearAll() и alarms.create() в restartAlarm. Что гарантирует API и что наблюдали авторы в обсуждении?",
    evidence:
      "Покажи два возможных порядка завершения операций. Отдельно отметь, удалось ли получить сбой в браузере или только на имитации с задержкой.",
    setup: "Для начала хватит кода и документации WebExtensions.",
  },
  {
    owner: "dporkka",
    repo: "syntyr-css",
    number: 409,
    world: "Web",
    minutes: 30,
    icon: "display",
    title: "Проверить семь тем на узком экране",
    focus:
      "Открой examples/themes.html на ширине 320 и 390 CSS-пикселей. Проверь семь карточек с клавиатуры и повтори проверку при масштабе 200%.",
    evidence:
      "Запиши версию браузера и ширину. Для каждого сбоя укажи тему, что обрезалось или потеряло фокус и как это повторить.",
    setup: "Нужен браузер. Для снимков экрана используй вымышленные данные.",
  },
  {
    owner: "mdn",
    repo: "webextensions-examples",
    number: 524,
    world: "Web",
    minutes: 25,
    icon: "file",
    title: "Как находить расширения по манифесту",
    focus:
      "Сопоставь examples.json с manifest.json двух примеров WebExtensions. Какие ключи помогают понять назначение расширения, когда списка javascript_apis недостаточно?",
    evidence:
      "Покажи пример полезного и лишнего ключа. Проследи, где новое поле manifest_keys можно вывести в документации MDN.",
    setup: "Достаточно исходников примеров и шаблона документации.",
  },
  {
    owner: "tanaybhomia",
    repo: "Whisp",
    number: 112,
    world: "Linux",
    minutes: 20,
    icon: "search",
    title: "Почему перевод ломает напоминание",
    focus:
      "Сравни подсказки времени в src/whisp/editor.py с правилами в src/whisp/reminders.py. Какие слова из «at 6pm, tomorrow» распознаются после перевода?",
    evidence:
      "Предложи два примера ввода и проверь каждый по коду. Если перевод меняет результат, сформулируй короткую подсказку для переводчика.",
    setup: "Достаточно исходников Python. Проверь также свежие комментарии.",
  },
  {
    owner: "Angstrom-distribution",
    repo: "pico-init",
    number: 43,
    world: "Linux",
    minutes: 35,
    icon: "terminal",
    title: "Поймать гонку в тестах pico-init",
    focus:
      "Сопоставь два сбоя test-service в src/test-service.c. В какой момент crash_loop заканчивает ждать и когда read_pid_file впервые читает файл?",
    evidence:
      "Нарисуй порядок событий для каждого сбоя. Найди сигнал готовности, которого может дождаться тест, и предложи проверку с управляемой задержкой.",
    setup: "Для разбора достаточно кода и лога CI из issue.",
  },
  {
    owner: "m3lonxd",
    repo: "mad68-linux",
    number: 32,
    world: "Linux",
    minutes: 20,
    icon: "file",
    title: "Проверка правил udev без прав root",
    focus:
      "Изучи udev/install_udev.sh и раздели действия, которым нужны права администратора, и проверки, доступные обычному пользователю. Как должны работать --help и --check?",
    evidence:
      "Составь таблицу ожидаемых результатов для отсутствующего, изменённого и совпадающего файла правил. Отметь, что можно проверить без устройства.",
    setup: "Только чтение скрипта. Не запускай установку и не меняй настройки системы.",
  },
  {
    owner: "scenario-labs",
    repo: "skills",
    number: 476,
    world: "GameDev",
    minutes: 25,
    icon: "chip",
    title: "Почему Blender меняет цвет материала",
    focus:
      "Проследи, как bake_id в bx_uvbake.py выбирает цвет для материала HullPaint. Что меняется между двумя процессами Python при одинаковом имени?",
    evidence:
      "Сравни повторные вычисления в одном и в двух процессах. Предложи проверку стабильности цвета при повторной сборке модели.",
    setup: "Для проверки хеша достаточно Python. Полное запекание карты требует Blender.",
  },
  {
    owner: "scenario-labs",
    repo: "skills",
    number: 475,
    world: "GameDev",
    minutes: 20,
    icon: "terminal",
    title: "Найти лишний аргумент при рендере",
    focus:
      "Сравни обёртку patched в bx_hardsurface.py с вызовом _set_mode в bx_review.py. На каком шаге review прерывается до рендера?",
    evidence:
      "Укажи ожидаемые и фактические аргументы. Предложи минимальный тест для обычного вызова и вызова с параметром culling.",
    setup: "Для сравнения сигнатур достаточно исходников Python.",
  },
  {
    owner: "voxelwright",
    repo: "voxelwright",
    number: 1361,
    world: "GameDev",
    minutes: 20,
    icon: "file",
    title: "Проверить отступы в шаблонах документации",
    focus:
      "Сравни обработку строк в scripts/docs.mjs с шаблонами lines из guide/bindings.json. Почему начало строки с пробелами может никогда не совпасть?",
    evidence:
      "Покажи одну строку до и после trim и два варианта шаблона. Проверь, как совпадение другой ветки скрывает ошибку.",
    setup: "Достаточно исходников и небольшого примера на JavaScript.",
  },
  {
    owner: "DeraymaekerThibault",
    repo: "OpenProcyon",
    number: 834,
    world: "GameDev",
    minutes: 25,
    icon: "display",
    title: "Куда пропала подсказка в игре",
    focus:
      "Проследи путь значения mission.hint от правил миссии до виджета HUD. Проверь записи и очистку поля в rules/systems.rs и чтение в presentation.rs.",
    evidence:
      "Укажи последний участок, где текст мог измениться. Какие наблюдения позволят отличить неиспользуемое поле от ошибки отображения?",
    setup: "Понадобятся исходники Rust и схема интерфейса. Запуск игры необязателен.",
  },
  {
    owner: "are-you-fruits-studio",
    repo: "aphyn",
    number: 30,
    world: "GameDev",
    minutes: 30,
    icon: "chip",
    title: "Почему aphyn не стартует на Ubuntu",
    focus:
      "Сопоставь ошибку GLIBC_2.43 при запуске aphyn 0.21.1 с образом сборки в .github/workflows/build.yml. Какие версии glibc есть в сборочной и целевой системах?",
    evidence:
      "Проверь гипотезы об образе CI и версии компилятора по журналам сборок. Предложи одну проверку совместимости для следующего релиза.",
    setup: "Можно начать с лога из issue. Скачивать и запускать бинарные файлы не требуется.",
  },
] as const;

export type TaskRef = { owner: string; repo: string; number: number };
export type StartingTask = TaskRef & {
  title: string;
  world: string;
  minutes: number;
  icon: (typeof startingTasks)[number]["icon"];
  language?: string | null;
  originalTitle?: string;
  focus?: string;
  evidence?: string;
  setup?: string;
  checkedAt?: number;
  reason?: "file" | "behavior" | "reproduction";
};

const briefs = new Map(startingTasks.map((task) => [taskId(task).toLowerCase(), task]));
export function findStartingTask(id: string) {
  return briefs.get(id.toLowerCase());
}

export function taskId(task: TaskRef) {
  return `${task.owner}/${task.repo}#${task.number}`;
}

export function filterTasks(
  world: string,
  query: string,
  tasks: readonly StartingTask[] = startingTasks,
) {
  const words = query.trim().toLowerCase().split(/\s+/);
  return tasks.filter((task) => {
    if (world && task.world !== world) return false;
    const brief = findStartingTask(taskId(task)) ?? task;
    const text = [
      taskId(task),
      task.title,
      task.originalTitle,
      task.world,
      task.language,
      brief.focus,
      brief.evidence,
      brief.setup,
      task.reason && plans[task.reason].reason,
    ]
      .join(" ")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export const plans = {
  reproduction: {
    reason: "Есть шаги воспроизведения",
    minutes: 30,
    icon: "terminal",
    focus:
      "Проверь шаги из issue на текущей версии. Какой из них необходим, чтобы воспроизвести проблему?",
    evidence:
      "Запиши окружение, минимальный пример и результат. Если запустить проект не удалось, отдели выводы из кода от предположений.",
  },
  behavior: {
    reason: "Описаны ожидаемый и фактический результаты",
    minutes: 25,
    icon: "search",
    focus:
      "Сравни ожидаемое поведение из issue с фактическим. При каких входных данных возникает расхождение?",
    evidence:
      "Приведи пример сбоя и контрольный пример. Укажи место в коде или документации, которое объясняет различие.",
  },
  file: {
    reason: "В issue указан файл",
    minutes: 20,
    icon: "file",
    focus:
      "Найди упомянутый в issue файл в текущей версии проекта. Какая часть кода или документации отвечает за описанное поведение?",
    evidence:
      "Приложи ссылку на конкретные строки и предложи одну проверку, которая подтвердит или опровергнет вывод.",
  },
} as const;
export type PlanId = keyof typeof plans;
export function researchPlan(id: string, reason?: PlanId) {
  return (
    findStartingTask(id) ?? (reason && Object.hasOwn(plans, reason) ? plans[reason] : undefined)
  );
}
