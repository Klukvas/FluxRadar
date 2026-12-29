// The words of the question set screen, in every interface language.

import type { Language } from '../i18n';
import type { GenerationNotice, NicheKey, QuestionSource } from './questions-api';

export interface QuestionsCopy {
  /** The title bar: the area ("Monitoring"), so it does not repeat the page heading. */
  readonly windowTitle: string;
  readonly intro: string;
  /** The intro for a site that is paused or has no access: nothing is asked weekly. */
  readonly introReadOnly: string;
  readonly pageTitle: string;
  readonly loading: string;
  readonly loadFailed: string;
  readonly retry: string;
  readonly siteLine: (name: string, domain: string, language: string) => string;
  readonly siteNotActive: string;
  readonly counters: (counts: {
    counted: number;
    limit: number;
    priority: number;
    priorityLimit: number;
  }) => string;
  readonly questionCount: (counted: number, limit: number) => string;
  readonly allAskedWeekly: string;
  readonly pausedByLimit: (count: number) => string;
  readonly chooseNiche: string;
  readonly generationsLine: (used: number, allowed: number) => string;
  readonly emptyTitle: string;
  readonly emptyBody: string;
  readonly generate: string;
  readonly generating: string;
  readonly generationsUsedUp: string;
  readonly templatesTitle: string;
  readonly nicheLabel: string;
  readonly nicheNames: Readonly<Record<NicheKey, string>>;
  readonly addTemplates: string;
  readonly addTitle: string;
  readonly addLabel: string;
  readonly addPlaceholder: string;
  readonly addButton: string;
  readonly activeTitle: (count: number) => string;
  readonly savedTitle: (count: number) => string;
  readonly toolsTitle: string;
  readonly backToSites: string;
  /** The link that is on the screen in every state, whatever the subscription is doing. */
  readonly subscriptionLink: string;
  readonly dismiss: string;
  readonly loadRateLimited: string;
  readonly loadNotFound: string;
  readonly announceSaved: string;
  readonly announceTurnedOff: string;
  readonly announceTurnedOn: string;
  readonly announcePriorityOn: string;
  readonly announcePriorityOff: string;
  readonly announceAdded: string;
  /** Moves keyboard focus to the result shown beside a row, which can be far below the form. */
  readonly showNote: string;
  readonly sourceNames: Readonly<Record<QuestionSource, string>>;
  readonly pausedChip: string;
  readonly priority: string;
  readonly priorityLimitNote: string;
  readonly noRoom: string;
  readonly edit: string;
  readonly editLabel: string;
  readonly save: string;
  readonly cancel: string;
  readonly turnOff: string;
  readonly turnOn: string;
  readonly disabledTitle: (count: number) => string;
  readonly disabledHint: string;
  readonly tooShort: (min: number) => string;
  readonly tooLong: (max: number, length: number) => string;
  readonly noLetters: string;
  readonly invisibleCharacters: string;
  readonly generationAdded: (count: number) => string;
  readonly generationNotices: Readonly<Record<GenerationNotice, string>>;
  readonly templatesAdded: (count: number) => string;
  readonly errors: Readonly<Record<string, string>>;
  readonly genericError: string;
}

const EN: QuestionsCopy = {
  windowTitle: 'Monitoring',
  intro:
    'The questions FluxRadar asks the AI assistants about this site every week. They stay the same from week to week, so a trend means something. Editing a question turns the old one off and adds a new one; the old results are kept.',
  introReadOnly:
    'The questions saved for this site. They are not asked while monitoring is off, and the results already collected are kept.',
  pageTitle: 'Questions for this site',
  loading: 'Loading the questions…',
  loadFailed: 'The questions could not be loaded.',
  retry: 'Try again',
  siteLine: (name, domain, language) => `${name} (${domain}) · asked in ${language}`,
  siteNotActive:
    'This site is paused, so its questions are shown for reference. Switch the site on to change them.',
  counters: ({ counted, limit, priority, priorityLimit }) =>
    `${counted} of ${limit} questions · ${priority} priority of ${priorityLimit}`,
  questionCount: (counted, limit) => `${counted} of ${limit} questions`,
  allAskedWeekly: 'On your plan every question is asked every week.',
  pausedByLimit: (count) =>
    `Left off because your plan's limit is full: ${count}. They are kept but not asked. Free some room, then switch them on.`,
  chooseNiche: 'Choose a niche',
  generationsLine: (used, allowed) => `Generations this month: ${used} of ${allowed}`,
  emptyTitle: 'No questions yet',
  emptyBody:
    'Generate questions from your site profile, start from a template for your niche, or type your own below.',
  generate: 'Generate questions',
  generating: 'Generating…',
  generationsUsedUp:
    'Both generations of this month are used. Templates and your own questions are still available.',
  templatesTitle: 'Start from a template',
  nicheLabel: 'Niche',
  nicheNames: {
    dentistry: 'Dentistry',
    lawyers: 'Lawyers',
    'real-estate': 'Real estate',
    'online-store': 'Online store',
    'beauty-salon': 'Beauty salon',
    'car-service': 'Car service',
  },
  addTemplates: 'Add template questions',
  addTitle: 'Add your own question',
  addLabel: 'Question',
  addPlaceholder: 'For example: Which dentist in Kyiv would you recommend?',
  addButton: 'Add question',
  activeTitle: (count) => `Asked every week (${count})`,
  savedTitle: (count) => `Saved questions (${count})`,
  toolsTitle: 'Add or generate questions',
  backToSites: 'Back to sites',
  subscriptionLink: 'Subscription and billing',
  dismiss: 'Dismiss',
  loadRateLimited:
    'Too many requests just now, so the questions could not be loaded. Wait a moment and try again.',
  loadNotFound: 'This site was not found. It may have been removed from monitoring.',
  announceSaved: 'Saved. The old question is turned off and its results are kept.',
  announceTurnedOff: 'Turned off. It is now under Turned off.',
  announceTurnedOn: 'Turned on.',
  announcePriorityOn: 'Marked as priority.',
  announcePriorityOff: 'Priority removed.',
  announceAdded: 'Question added.',
  showNote: 'Show the result in the list',
  sourceNames: { generated: 'Generated', template: 'Template', custom: 'Your own' },
  pausedChip: 'Paused by your plan',
  priority: 'Priority',
  priorityLimitNote:
    'Your plan has as many priority questions as it allows. Remove priority from one to mark another.',
  noRoom: "Your plan's question limit is full. Turn a question off or free a place to add more.",
  edit: 'Edit',
  editLabel: 'Question text',
  save: 'Save',
  cancel: 'Cancel',
  turnOff: 'Turn off',
  turnOn: 'Turn on',
  disabledTitle: (count) => `Turned off (${count})`,
  disabledHint:
    'Turned-off questions are not asked, but keep their results. Typing the same question again brings it back with its history.',
  tooShort: (min) => `Write at least ${min} characters.`,
  tooLong: (max, length) => `Too long: ${length} of ${max} characters. Shorten it.`,
  noLetters: 'Write the question in words: it needs at least one letter.',
  invisibleCharacters:
    'The text has invisible characters (for example from copy and paste). Retype it.',
  generationAdded: (count) => `Added ${count} questions.`,
  generationNotices: {
    'ai-unavailable':
      'Generating with AI is not available right now, so ready templates for your niche were added instead. This did not use one of your monthly generations.',
    'no-niche':
      'We could not generate questions and could not tell your niche from the profile. Choose a niche below to start from a template, or add questions yourself.',
    'ai-unusable':
      'The AI did not return usable questions, so ready templates for your niche were added instead. This counts as one of your monthly generations.',
    'nothing-new': 'There was nothing new to add: these questions are already in your set.',
    'limit-reached':
      "The generation worked, but your plan's question limit filled up meanwhile, so no questions were added. Free some room and add questions yourself or use a template. This counts as one of your monthly generations.",
    'site-changed':
      'The site was switched off or the subscription changed while the questions were being written, so none were added. This counts as one of your monthly generations.',
  },
  templatesAdded: (count) => `Added ${count} template questions.`,
  errors: {
    QUESTION_LIMIT_REACHED:
      'Your plan has no room for more questions. Turn one off or remove a site to free a place.',
    PRIORITY_LIMIT_REACHED:
      'You have marked as many priority questions as your plan asks every week. Remove one first.',
    QUESTION_DUPLICATE: 'This question is already in your set.',
    QUESTION_NOT_ACTIVE: 'Turn the question on first.',
    SITE_NOT_ACTIVE: 'Switch the site on to change its questions.',
    MONITORING_NOT_AVAILABLE: 'Monitoring needs an active subscription.',
    MONITORING_IN_GRACE:
      'The last payment did not go through, so questions cannot be generated until it is paid.',
    GENERATION_LIMIT_REACHED: 'Both generations of this month are used.',
    MONITORING_GENERATION_HELD:
      'Question generation is paused for now. Nothing was charged and this month’s generation allowance was not reduced. Try again once it resumes.',
    NICHE_REQUIRED: 'Choose a niche to take templates from.',
    RATE_LIMITED: 'Too many requests. Wait a moment and try again.',
    VALIDATION:
      'That question cannot be saved. Check its length and that it is written in words, then try again.',
    NOT_FOUND: 'This site or question was not found.',
  },
  genericError: 'That did not work. Try again in a moment.',
};

const UK: QuestionsCopy = {
  windowTitle: 'Моніторинг',
  intro:
    'Запитання, які FluxRadar щотижня ставить AI-асистентам про цей сайт. Вони не змінюються від тижня до тижня, тому тренд щось означає. Редагування вимикає старе запитання й додає нове; попередні результати зберігаються.',
  introReadOnly:
    'Запитання, збережені для цього сайту. Поки моніторинг вимкнено, їх не ставлять, а вже зібрані результати зберігаються.',
  pageTitle: 'Запитання для цього сайту',
  loading: 'Завантажуємо запитання…',
  loadFailed: 'Не вдалося завантажити запитання.',
  retry: 'Спробувати знову',
  siteLine: (name, domain, language) => `${name} (${domain}) · мова запитань: ${language}`,
  siteNotActive:
    'Сайт призупинено, тому запитання показано лише для довідки. Щоб їх змінювати, увімкніть сайт.',
  counters: ({ counted, limit, priority, priorityLimit }) =>
    `${counted} із ${limit} запитань · пріоритетних ${priority} із ${priorityLimit}`,
  questionCount: (counted, limit) => `${counted} із ${limit} запитань`,
  allAskedWeekly: 'У вашому тарифі щотижня ставлять усі запитання.',
  pausedByLimit: (count) =>
    `Не вмістилося в ліміт тарифу: ${count}. Ці запитання збережені, але не ставляться. Звільніть місце й увімкніть їх.`,
  chooseNiche: 'Оберіть нішу',
  generationsLine: (used, allowed) => `Генерацій цього місяця: ${used} із ${allowed}`,
  emptyTitle: 'Запитань ще немає',
  emptyBody:
    'Згенеруйте запитання за профілем сайту, почніть із шаблону для вашої ніші або напишіть власні нижче.',
  generate: 'Згенерувати запитання',
  generating: 'Генеруємо…',
  generationsUsedUp:
    'Обидві генерації цього місяця використано. Шаблони й власні запитання доступні.',
  templatesTitle: 'Почати з шаблону',
  nicheLabel: 'Ніша',
  nicheNames: {
    dentistry: 'Стоматологія',
    lawyers: 'Юридичні послуги',
    'real-estate': 'Нерухомість',
    'online-store': 'Інтернет-магазин',
    'beauty-salon': 'Салон краси',
    'car-service': 'Автосервіс',
  },
  addTemplates: 'Додати запитання із шаблону',
  addTitle: 'Додати власне запитання',
  addLabel: 'Запитання',
  addPlaceholder: 'Наприклад: Якого стоматолога в Києві ви порадите?',
  addButton: 'Додати запитання',
  activeTitle: (count) => `Ставимо щотижня (${count})`,
  savedTitle: (count) => `Збережені запитання (${count})`,
  toolsTitle: 'Додати або згенерувати запитання',
  backToSites: 'Назад до сайтів',
  subscriptionLink: 'Підписка та оплата',
  dismiss: 'Закрити',
  loadRateLimited:
    'Забагато запитів просто зараз, тому запитання не вдалося завантажити. Зачекайте трохи й спробуйте знову.',
  loadNotFound: 'Сайт не знайдено. Можливо, його прибрано з моніторингу.',
  announceSaved: 'Збережено. Старе запитання вимкнено, його результати зберігаються.',
  announceTurnedOff: 'Вимкнено. Тепер воно серед вимкнених.',
  announceTurnedOn: 'Увімкнено.',
  announcePriorityOn: 'Позначено пріоритетним.',
  announcePriorityOff: 'Пріоритет знято.',
  announceAdded: 'Запитання додано.',
  showNote: 'Показати результат у списку',
  sourceNames: { generated: 'Згенероване', template: 'Із шаблону', custom: 'Ваше' },
  pausedChip: 'Призупинено тарифом',
  priority: 'Пріоритет',
  priorityLimitNote:
    'Пріоритетних запитань стільки, скільки дозволяє тариф. Зніміть пріоритет з одного, щоб позначити інше.',
  noRoom: 'Ліміт запитань вашого тарифу заповнений. Вимкніть одне запитання, щоб звільнити місце.',
  edit: 'Редагувати',
  editLabel: 'Текст запитання',
  save: 'Зберегти',
  cancel: 'Скасувати',
  turnOff: 'Вимкнути',
  turnOn: 'Увімкнути',
  disabledTitle: (count) => `Вимкнені (${count})`,
  disabledHint:
    'Вимкнені запитання не ставлять, але їхні результати зберігаються. Якщо ввести те саме запитання знову, воно повернеться з історією.',
  tooShort: (min) => `Напишіть щонайменше ${min} символів.`,
  tooLong: (max, length) => `Задовге: ${length} із ${max} символів. Скоротіть.`,
  noLetters: 'Напишіть запитання словами: потрібна хоча б одна літера.',
  invisibleCharacters:
    'У тексті є невидимі символи (наприклад, після копіювання). Введіть його заново.',
  generationAdded: (count) => `Додано запитань: ${count}.`,
  generationNotices: {
    'ai-unavailable':
      'Генерація через AI зараз недоступна, тому замість неї додано готові шаблони для вашої ніші. Це не зменшило ваші місячні генерації.',
    'no-niche':
      'Не вдалося згенерувати запитання й визначити вашу нішу за профілем. Оберіть нішу нижче, щоб почати з шаблону, або додайте запитання самі.',
    'ai-unusable':
      'AI не повернув придатних запитань, тому замість них додано готові шаблони для вашої ніші. Це зараховано як одну з ваших місячних генерацій.',
    'nothing-new': 'Нічого нового додавати: ці запитання вже є у вашому наборі.',
    'limit-reached':
      'Генерація спрацювала, але ліміт запитань вашого тарифу тим часом заповнився, тому нічого не додано. Звільніть місце й додайте запитання самі або з шаблону. Це зараховано як одну з ваших місячних генерацій.',
    'site-changed':
      'Поки запитання створювалися, сайт вимкнули або змінилася підписка, тому нічого не додано. Це зараховано як одну з ваших місячних генерацій.',
  },
  templatesAdded: (count) => `Додано запитань із шаблону: ${count}.`,
  errors: {
    QUESTION_LIMIT_REACHED:
      'У вашому тарифі більше немає місця для запитань. Вимкніть одне або зупиніть моніторинг сайту, щоб звільнити місце.',
    PRIORITY_LIMIT_REACHED:
      'Пріоритетних запитань стільки, скільки тариф ставить щотижня. Спершу зніміть пріоритет з іншого.',
    QUESTION_DUPLICATE: 'Таке запитання вже є у вашому наборі.',
    QUESTION_NOT_ACTIVE: 'Спершу увімкніть запитання.',
    SITE_NOT_ACTIVE: 'Щоб змінювати запитання, увімкніть сайт.',
    MONITORING_NOT_AVAILABLE: 'Для моніторингу потрібна активна підписка.',
    MONITORING_IN_GRACE:
      'Останній платіж не пройшов, тому запитання не можна генерувати, доки його не сплачено.',
    GENERATION_LIMIT_REACHED: 'Обидві генерації цього місяця використано.',
    MONITORING_GENERATION_HELD:
      'Генерацію запитань зараз призупинено. Нічого не списано, і це не зменшило ваші місячні генерації. Спробуйте ще раз, коли її відновлять.',
    NICHE_REQUIRED: 'Оберіть нішу, з якої взяти шаблони.',
    RATE_LIMITED: 'Забагато запитів. Зачекайте трохи й спробуйте знову.',
    VALIDATION:
      'Це запитання не можна зберегти. Перевірте довжину й те, що воно написане словами, і спробуйте знову.',
    NOT_FOUND: 'Сайт або запитання не знайдено.',
  },
  genericError: 'Не вийшло. Спробуйте за хвилину.',
};

const RU: QuestionsCopy = {
  windowTitle: 'Мониторинг',
  intro:
    'Вопросы, которые FluxRadar каждую неделю задаёт AI-ассистентам об этом сайте. Они не меняются от недели к неделе, поэтому тренд что-то значит. Редактирование выключает старый вопрос и добавляет новый; прежние результаты сохраняются.',
  introReadOnly:
    'Вопросы, сохранённые для этого сайта. Пока мониторинг выключен, их не задают, а уже собранные результаты сохраняются.',
  pageTitle: 'Вопросы для этого сайта',
  loading: 'Загружаем вопросы…',
  loadFailed: 'Не удалось загрузить вопросы.',
  retry: 'Попробовать снова',
  siteLine: (name, domain, language) => `${name} (${domain}) · язык вопросов: ${language}`,
  siteNotActive:
    'Сайт приостановлен, поэтому вопросы показаны только для справки. Чтобы менять их, включите сайт.',
  counters: ({ counted, limit, priority, priorityLimit }) =>
    `${counted} из ${limit} вопросов · приоритетных ${priority} из ${priorityLimit}`,
  questionCount: (counted, limit) => `${counted} из ${limit} вопросов`,
  allAskedWeekly: 'В вашем тарифе каждую неделю задают все вопросы.',
  pausedByLimit: (count) =>
    `Не поместилось в лимит тарифа: ${count}. Эти вопросы сохранены, но не задаются. Освободите место и включите их.`,
  chooseNiche: 'Выберите нишу',
  generationsLine: (used, allowed) => `Генераций в этом месяце: ${used} из ${allowed}`,
  emptyTitle: 'Вопросов пока нет',
  emptyBody:
    'Сгенерируйте вопросы по профилю сайта, начните с шаблона для вашей ниши или напишите свои ниже.',
  generate: 'Сгенерировать вопросы',
  generating: 'Генерируем…',
  generationsUsedUp: 'Обе генерации этого месяца использованы. Шаблоны и свои вопросы доступны.',
  templatesTitle: 'Начать с шаблона',
  nicheLabel: 'Ниша',
  nicheNames: {
    dentistry: 'Стоматология',
    lawyers: 'Юридические услуги',
    'real-estate': 'Недвижимость',
    'online-store': 'Интернет-магазин',
    'beauty-salon': 'Салон красоты',
    'car-service': 'Автосервис',
  },
  addTemplates: 'Добавить вопросы из шаблона',
  addTitle: 'Добавить свой вопрос',
  addLabel: 'Вопрос',
  addPlaceholder: 'Например: Какого стоматолога в Киеве вы посоветуете?',
  addButton: 'Добавить вопрос',
  activeTitle: (count) => `Задаём каждую неделю (${count})`,
  savedTitle: (count) => `Сохранённые вопросы (${count})`,
  toolsTitle: 'Добавить или сгенерировать вопросы',
  backToSites: 'Назад к сайтам',
  subscriptionLink: 'Подписка и оплата',
  dismiss: 'Закрыть',
  loadRateLimited:
    'Слишком много запросов прямо сейчас, поэтому вопросы не удалось загрузить. Подождите немного и попробуйте снова.',
  loadNotFound: 'Сайт не найден. Возможно, его убрали из мониторинга.',
  announceSaved: 'Сохранено. Старый вопрос выключен, его результаты сохраняются.',
  announceTurnedOff: 'Выключено. Теперь он среди выключенных.',
  announceTurnedOn: 'Включено.',
  announcePriorityOn: 'Отмечен как приоритетный.',
  announcePriorityOff: 'Приоритет снят.',
  announceAdded: 'Вопрос добавлен.',
  showNote: 'Показать результат в списке',
  sourceNames: { generated: 'Сгенерирован', template: 'Из шаблона', custom: 'Ваш' },
  pausedChip: 'Приостановлен тарифом',
  priority: 'Приоритет',
  priorityLimitNote:
    'Приоритетных вопросов столько, сколько позволяет тариф. Снимите приоритет с одного, чтобы отметить другой.',
  noRoom: 'Лимит вопросов вашего тарифа заполнен. Выключите один вопрос, чтобы освободить место.',
  edit: 'Редактировать',
  editLabel: 'Текст вопроса',
  save: 'Сохранить',
  cancel: 'Отмена',
  turnOff: 'Выключить',
  turnOn: 'Включить',
  disabledTitle: (count) => `Выключенные (${count})`,
  disabledHint:
    'Выключенные вопросы не задаются, но их результаты сохраняются. Если ввести тот же вопрос снова, он вернётся с историей.',
  tooShort: (min) => `Напишите не меньше ${min} символов.`,
  tooLong: (max, length) => `Слишком длинно: ${length} из ${max} символов. Сократите.`,
  noLetters: 'Напишите вопрос словами: нужна хотя бы одна буква.',
  invisibleCharacters:
    'В тексте есть невидимые символы (например, после копирования). Введите его заново.',
  generationAdded: (count) => `Добавлено вопросов: ${count}.`,
  generationNotices: {
    'ai-unavailable':
      'Генерация через AI сейчас недоступна, поэтому вместо неё добавлены готовые шаблоны для вашей ниши. Это не уменьшило ваши месячные генерации.',
    'no-niche':
      'Не удалось сгенерировать вопросы и определить вашу нишу по профилю. Выберите нишу ниже, чтобы начать с шаблона, или добавьте вопросы сами.',
    'ai-unusable':
      'AI не вернул пригодных вопросов, поэтому вместо них добавлены готовые шаблоны для вашей ниши. Это засчитано как одна из ваших месячных генераций.',
    'nothing-new': 'Добавлять нечего: эти вопросы уже есть в вашем наборе.',
    'limit-reached':
      'Генерация сработала, но лимит вопросов вашего тарифа тем временем заполнился, поэтому ничего не добавлено. Освободите место и добавьте вопросы сами или из шаблона. Это засчитано как одна из ваших месячных генераций.',
    'site-changed':
      'Пока вопросы создавались, сайт выключили или изменилась подписка, поэтому ничего не добавлено. Это засчитано как одна из ваших месячных генераций.',
  },
  templatesAdded: (count) => `Добавлено вопросов из шаблона: ${count}.`,
  errors: {
    QUESTION_LIMIT_REACHED:
      'В вашем тарифе больше нет места для вопросов. Выключите один или остановите мониторинг сайта, чтобы освободить место.',
    PRIORITY_LIMIT_REACHED:
      'Приоритетных вопросов столько, сколько тариф задаёт каждую неделю. Сначала снимите приоритет с другого.',
    QUESTION_DUPLICATE: 'Такой вопрос уже есть в вашем наборе.',
    QUESTION_NOT_ACTIVE: 'Сначала включите вопрос.',
    SITE_NOT_ACTIVE: 'Чтобы менять вопросы, включите сайт.',
    MONITORING_NOT_AVAILABLE: 'Для мониторинга нужна активная подписка.',
    MONITORING_IN_GRACE:
      'Последний платёж не прошёл, поэтому вопросы нельзя генерировать, пока он не оплачен.',
    GENERATION_LIMIT_REACHED: 'Обе генерации этого месяца использованы.',
    MONITORING_GENERATION_HELD:
      'Генерация вопросов сейчас приостановлена. Ничего не списано, и это не уменьшило ваши месячные генерации. Попробуйте ещё раз, когда её возобновят.',
    NICHE_REQUIRED: 'Выберите нишу, из которой взять шаблоны.',
    RATE_LIMITED: 'Слишком много запросов. Подождите немного и попробуйте снова.',
    VALIDATION:
      'Этот вопрос нельзя сохранить. Проверьте длину и то, что он написан словами, и попробуйте снова.',
    NOT_FOUND: 'Сайт или вопрос не найден.',
  },
  genericError: 'Не получилось. Попробуйте через минуту.',
};

export const questionsCopy: Readonly<Record<Language, QuestionsCopy>> = { en: EN, uk: UK, ru: RU };
