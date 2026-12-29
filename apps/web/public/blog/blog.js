/*
 * Shared behaviour for every static blog page.
 *
 * Three things live here, and they are the three the React header also does:
 * the full-screen burger sheet, the language combobox (which closes on an
 * outside click and on Escape), and the language choice itself. On the blog
 * index that choice is a real filter — it hides the articles written in the
 * other language and re-labels the page — and on an article page it takes the
 * reader to the index already filtered, because a single-language article has
 * no translated twin to switch to.
 *
 * The chrome ships in English in the HTML, so a reader with JavaScript off
 * still gets a readable page; this file only swaps it when Ukrainian is chosen.
 */
(function () {
  'use strict';

  // The languages the blog's own articles and chrome are written in.
  var LANGUAGES = ['en', 'uk'];
  // The locales the product's public pages exist in. A reader whose interface
  // is Russian reads this page in Ukrainian, because nothing here is
  // translated into Russian; the links that leave for the product keep their
  // own locale.
  var PUBLIC_LOCALES = ['en', 'uk', 'ru'];
  // Which of the blog's own languages a public locale reads in when the blog
  // has none of its own. Ukrainian rather than English for a Russian reader:
  // their site, their report and this article set are Ukrainian, and
  // apps/web/src/report-language.ts states the same rule for the report.
  var PUBLIC_LOCALE_FALLBACK = { ru: 'uk' };
  // The same key the app writes, so a language chosen here survives the jump
  // from /blog back to the product and the other way round.
  var STORAGE_KEY = 'fluxradar.language';
  var CONSENT_KEY = 'fluxradar.cookieConsent';
  // The ChatGPT ad click the app keeps under the analytics category
  // (src/chatgpt-ad-click.ts). The blog never stores one — ads land on the app —
  // but a refusal given here has to remove it all the same.
  var CHATGPT_AD_CLICK_KEY = 'fluxradar.chatgptAdClick';
  var CHATGPT_AD_CLICK_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  // The app's click id rule (src/analytics-attribution.ts, OPENAI_CLICK_ID).
  var OPENAI_CLICK_ID = /^[\x21-\x7E]{1,512}$/;
  var CONSENT_VERSION = 'v5';
  // v1 predates the analytics category, v2 predates the Google Ads click
  // measurement inside it, v3 predates the ChatGPT ad click it now also covers
  // and v4 predates Metrilark. None is an answer any more, but the language
  // permission each gave still stands for the rest of its 180 days.
  var SUPERSEDED_CONSENT_VERSIONS = ['v1', 'v2', 'v3', 'v4'];
  var CONSENT_TTL_MS = 180 * 24 * 60 * 60 * 1000;
  var MAX_TIMEOUT_MS = 2147483647;
  var cookieSaveFailed = false;

  // The same GA4 stream as src/analytics-config.ts; blog-page.test.ts keeps the
  // two copies equal. Nothing is requested from Google before the visitor allows
  // analytics, and never on a host other than production.
  var GA_MEASUREMENT_ID = 'G-0N0B548CGE';
  var GA_SCRIPT_ORIGIN = 'https://www.googletagmanager.com';
  var ANALYTICS_HOSTNAME = 'fluxradar.net';
  var GA_SCRIPT_ID = 'fluxradar-ga';

  // The same Plausible site as src/plausible-config.ts, which is the source of
  // truth; blog-page.test.ts keeps this copy equal to it and DEPLOY-023 keeps
  // deploy/Caddyfile's rewrite equal to both. While the id reads
  // PLAUSIBLE_SITE_SCRIPT_PLACEHOLDER there is no site to count into and
  // nothing is requested.
  //
  // Unlike GA4 this asks for no consent, because it stores nothing on the
  // device: Plausible keeps no cookie and no identifier, and the only device
  // state it touches is a READ of localStorage.plausible_ignore, its documented
  // per-browser opt-out. The script and its events are served from this origin
  // (deploy/Caddyfile proxies them), which is why the CSP needs no Plausible
  // source.
  var PLAUSIBLE_SITE_SCRIPT = 'pa-RdP8FeGFozbbu7f5BnXd1';
  var PLAUSIBLE_SITE_SCRIPT_PLACEHOLDER = 'pa-REPLACE-WITH-PLAUSIBLE-SITE-SCRIPT-ID';
  var PLAUSIBLE_SCRIPT_PATH = '/js/script.js';
  var PLAUSIBLE_EVENT_PATH = '/js/event';
  var PLAUSIBLE_SCRIPT_ID = 'fluxradar-plausible';

  // Metrilark, as in src/metrilark-config.ts; metrilark-blog.test.ts keeps the
  // copies equal. The project id stays empty here, which means off: the build
  // writes VITE_METRILARK_PROJECT_ID into the served copy (vite.config.ts).
  var METRILARK_PROJECT_ID = '';
  var METRILARK_SCRIPT_URL = 'https://in.metrilark.com/js/v0.2.0/script.js';
  var METRILARK_SCRIPT_INTEGRITY =
    'sha384-Xbdm0QSKmP+HpNeh0h6m7EgSl+O6nGuaBn9MExl+2ncNlQfhpCgp7fUwLNbIGBm7';
  var METRILARK_ENDPOINT = 'https://in.metrilark.com/v1/events';
  var METRILARK_SCRIPT_ID = 'fluxradar-metrilark';

  var TEXT = {
    'nav.navigate': { en: 'Navigate', uk: 'Навігація' },
    'nav.system': { en: 'System', uk: 'Система' },
    'nav.home': { en: 'Home', uk: 'Головна' },
    'nav.profiles': { en: 'My sites', uk: 'Мої сайти' },
    'nav.scan': { en: 'Scan', uk: 'Перевірка' },
    'nav.reports': { en: 'Reports', uk: 'Звіти' },
    'nav.integrations': { en: 'Integrations', uk: 'Інтеграції' },
    'nav.profilesHint': {
      en: 'Your saved sites and their check history.',
      uk: 'Ваші збережені сайти та історія їхніх перевірок.',
    },
    'nav.scanHint': {
      en: 'Set up and start a new audit.',
      uk: 'Налаштуйте та запустіть нову перевірку.',
    },
    'nav.reportsHint': {
      en: 'Completed and in-progress audit results.',
      uk: 'Готові та поточні результати перевірок.',
    },
    'nav.integrationsHint': {
      en: 'Optional data connections. The public-site scan works without them.',
      uk: 'Необовʼязкові підключення даних. Публічна перевірка працює без них.',
    },
    'nav.faq': { en: 'FAQ', uk: 'FAQ' },
    'nav.blog': { en: 'Blog', uk: 'Блог' },
    'nav.language': { en: 'Language', uk: 'Мова' },
    'nav.systemStatus': {
      en: 'PUBLIC WEB AUDIT STATION · v0.1',
      uk: 'СТАНЦІЯ АУДИТУ ПУБЛІЧНИХ САЙТІВ · v0.1',
    },
    'nav.openMenu': { en: 'Open menu', uk: 'Відкрити меню' },
    'nav.closeMenu': { en: 'Close menu', uk: 'Закрити меню' },
    'blog.kicker': { en: 'PUBLIC WEBSITE OPERATIONS', uk: 'ЕКСПЛУАТАЦІЯ ПУБЛІЧНИХ САЙТІВ' },
    'blog.title': {
      en: 'Field notes for healthier websites.',
      uk: 'Польові нотатки для здоровіших сайтів.',
    },
    'blog.lede': {
      en: 'Evidence-led notes on the signals that search engines, AI crawlers and users can observe without private credentials. Available in English and Ukrainian.',
      uk: 'Нотатки на основі доказів про сигнали, які пошукові системи, AI-краулери та люди бачать без приватних доступів. Доступно англійською та українською.',
    },
    'blog.filterLabel': { en: 'Language:', uk: 'Мова:' },
    'blog.empty': {
      en: 'No articles in this language yet. Switch the language filter to see the rest.',
      uk: 'Статей цією мовою поки немає. Змініть фільтр мови, щоб побачити решту.',
    },
    'blog.footerHome': {
      en: 'FluxRadar — public website audits',
      uk: 'FluxRadar — аудит публічних сайтів',
    },
    // The key predates the wording. It credits the studio that built FluxRadar,
    // which is what both locales now say; the key itself is the contract every
    // static page carries in `data-t`, so it keeps its name.
    'blog.poweredBy': { en: 'Created by FluxLab', uk: 'Створено FluxLab' },
    // The link leaves the site, so the accessible name says so before it is followed.
    'blog.poweredByAria': {
      en: 'Created by FluxLab (opens in a new tab)',
      uk: 'Створено FluxLab (відкривається в новій вкладці)',
    },
  };

  var LANGUAGE_LABELS = { en: 'English', uk: 'Українська' };

  // The banner's own wording, because a static page cannot import the app's.
  // The analytics hint is the one line that has to be the app's word for word:
  // it is the permission this banner asks for, and the blog now saves the same
  // consent and reports the same Google Ads click id. blog-page.test.ts pins it
  // against src/cookie-copy.ts so the two cannot drift apart again.
  var COOKIE_TEXT = {
    en: {
      title: 'Cookies & storage',
      description:
        'Necessary storage keeps sign-in, checkout and this choice working. The two options below stay off until you turn them on.',
      duration:
        'We remember your choice for 180 days. You can change it anytime in Cookie settings.',
      optionalLegend: 'Optional storage',
      preferences: 'Preferences',
      preferencesHint: 'Remember your interface language on this device.',
      analytics: 'Analytics',
      analyticsHint:
        'Count visits with Google Analytics 4 and Metrilark so we can see which pages help, and measure whether a visit came from a Google Ads click so ads can be credited for sign-ups and purchases. If you came from an ad in ChatGPT, keep its ad-click id on this device for up to 30 days and, if you buy, send OpenAI the order amount and that id so the ad can be credited. No email or other contact details are sent. No remarketing, no ad personalisation, no Google Signals.',
      necessary: 'Only necessary',
      save: 'Save choice',
      allow: 'Allow all',
      details: 'Cookie details',
      settings: 'Cookie settings',
      saveError:
        'Your choice could not be saved. Optional storage is off in this tab. Check your browser storage settings and try again.',
      languageError:
        'Your language could not be saved. Optional preferences are off in this tab. Check your browser storage settings and try again.',
    },
    uk: {
      title: 'Cookies і сховище',
      description:
        'Необхідне сховище забезпечує вхід, оплату та збереження цього вибору. Два параметри нижче вимкнені, доки ви їх не ввімкнете.',
      duration:
        'Ми зберігаємо ваш вибір 180 днів. Його можна змінити будь-коли в налаштуваннях cookies.',
      optionalLegend: 'Необов’язкове сховище',
      preferences: 'Налаштування',
      preferencesHint: 'Запам’ятовувати мову інтерфейсу на цьому пристрої.',
      analytics: 'Аналітика',
      analyticsHint:
        'Рахувати відвідування через Google Analytics 4 і Metrilark, щоб ми бачили, які сторінки корисні, і визначати, чи прийшов візит з реклами Google, щоб приписати рекламі реєстрації та покупки. Якщо ви прийшли з реклами в ChatGPT, зберігати її ідентифікатор кліку на цьому пристрої до 30 днів і, якщо ви купите, передати OpenAI суму замовлення й цей ідентифікатор, щоб приписати рекламі покупку. Email та інші контактні дані не передаються. Без ремаркетингу, без персоналізації реклами, без Google Signals.',
      necessary: 'Лише необхідні',
      save: 'Зберегти вибір',
      allow: 'Дозволити все',
      details: 'Докладніше про cookies',
      settings: 'Налаштування cookies',
      saveError:
        'Не вдалося зберегти ваш вибір. Необов’язкове сховище вимкнено в цій вкладці. Перевірте налаштування сховища браузера та спробуйте ще раз.',
      languageError:
        'Не вдалося зберегти мову. Додаткові налаштування вимкнено в цій вкладці. Перевірте налаштування сховища браузера та спробуйте ще раз.',
    },
  };

  function isLanguage(value) {
    return LANGUAGES.indexOf(value) !== -1;
  }

  function isPublicLocale(value) {
    return PUBLIC_LOCALES.indexOf(value) !== -1;
  }

  /** The blog language a requested locale reads in, or null when it has none. */
  function blogLanguage(value) {
    if (isLanguage(value)) return value;
    var fallback = PUBLIC_LOCALE_FALLBACK[value];
    return fallback === undefined ? null : fallback;
  }

  /**
   * The locale the links that leave this page carry.
   *
   * It is the reader's own, taken from `?lang=` or the stored preference even
   * when the blog has no articles in it; the article filter below falls back
   * to English for the same value, because there is nothing to filter to.
   */
  function publicLocale() {
    var requested = new URLSearchParams(window.location.search).get('lang');
    if (isPublicLocale(requested)) return requested;
    var stored = readStoredLanguage();
    return isPublicLocale(stored) ? stored : currentLanguage;
  }

  function readStoredLanguage() {
    try {
      if (!preferencesAllowed()) {
        window.localStorage.removeItem(STORAGE_KEY);
        return null;
      }
      return window.localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  }

  function storeLanguage(language) {
    try {
      if (!preferencesAllowed()) {
        window.localStorage.removeItem(STORAGE_KEY);
        return;
      }
      window.localStorage.setItem(STORAGE_KEY, language);
    } catch {
      // A blocked storage context must not break the filter itself.
    }
  }

  function readParamLanguage() {
    var value = new URLSearchParams(window.location.search).get('lang');
    return blogLanguage(value);
  }

  // Match the app's versioned consent (src/browser-consent.ts). Language links
  // and the current filter remain usable without writing optional storage.
  function readStoredRecord() {
    var record = JSON.parse(window.localStorage.getItem(CONSENT_KEY) || 'null');
    return typeof record === 'object' && record !== null && !Array.isArray(record) ? record : null;
  }

  function hasLiveWindow(record) {
    return (
      Number.isSafeInteger(record.updatedAt) &&
      record.updatedAt > 0 &&
      record.updatedAt <= Date.now() &&
      Number.isSafeInteger(record.expiresAt) &&
      record.expiresAt > Date.now() &&
      record.expiresAt - record.updatedAt === CONSENT_TTL_MS
    );
  }

  function readConsentRecord() {
    if (cookieSaveFailed) return null;
    try {
      var record = readStoredRecord();
      return record !== null &&
        record.version === CONSENT_VERSION &&
        typeof record.preferences === 'boolean' &&
        typeof record.analytics === 'boolean' &&
        hasLiveWindow(record)
        ? record
        : null;
    } catch {
      return null;
    }
  }

  function legacyPreferencesAllowed() {
    try {
      var record = readStoredRecord();
      return (
        record !== null &&
        SUPERSEDED_CONSENT_VERSIONS.indexOf(record.version) !== -1 &&
        record.preferences === true &&
        hasLiveWindow(record)
      );
    } catch {
      return false;
    }
  }

  function preferencesAllowed() {
    if (cookieSaveFailed) return false;
    var consent = readConsentRecord();
    return consent === null ? legacyPreferencesAllowed() : consent.preferences;
  }

  function analyticsAllowed() {
    return readConsentRecord()?.analytics === true;
  }

  function removeChatGptAdClick() {
    try {
      window.localStorage.removeItem(CHATGPT_AD_CLICK_KEY);
    } catch {
      // Blocked storage holds nothing of ours to remove.
    }
  }

  /** A stored click still inside its 30 days, as src/chatgpt-ad-click.ts writes one. */
  function chatGptAdClickIsLive(raw) {
    try {
      var record = JSON.parse(raw);
      var now = Date.now();
      return (
        record !== null &&
        typeof record === 'object' &&
        typeof record.oppref === 'string' &&
        OPENAI_CLICK_ID.test(record.oppref) &&
        typeof record.expiresAt === 'number' &&
        record.expiresAt > now &&
        record.expiresAt - now <= CHATGPT_AD_CLICK_TTL_MS
      );
    } catch {
      return false;
    }
  }

  // The app's sync() (src/chatgpt-ad-click.ts) run as far as the blog needs it:
  // the blog stores no click of its own, but a visitor who only reads the blog
  // must not keep the app's copy once analytics is no longer allowed — refused,
  // expired or asked again under a newer version — or once it is past its 30
  // days.
  function pruneChatGptAdClick() {
    var raw;
    try {
      raw = window.localStorage.getItem(CHATGPT_AD_CLICK_KEY);
    } catch {
      return;
    }
    if (raw === null) return;
    if (!analyticsAllowed() || !chatGptAdClickIsLive(raw)) removeChatGptAdClick();
  }

  var root = document.documentElement;
  var isIndex = document.body.getAttribute('data-blog-page') === 'index';
  var cookieDock = document.createElement('div');
  cookieDock.className = 'blog-cookie-dock';
  document.body.appendChild(cookieDock);
  var cookieError = null;
  var cookieSettingsOpen = false;
  var cookieExpiryTimer;

  /**
   * The index offers both languages, so its filter decides; an article page is
   * written in one language and says so in its own `lang` attribute.
   */
  function initialLanguage() {
    if (!isIndex) return isLanguage(root.lang) ? root.lang : 'en';
    var requested = readParamLanguage();
    if (requested !== null) return requested;
    var stored = blogLanguage(readStoredLanguage());
    return stored === null ? 'en' : stored;
  }

  function translateChrome(language) {
    var nodes = document.querySelectorAll('[data-t]');
    for (var index = 0; index < nodes.length; index += 1) {
      var node = nodes[index];
      var entry = TEXT[node.getAttribute('data-t')];
      if (entry !== undefined) node.textContent = entry[language];
    }
    var labelled = document.querySelectorAll('[data-t-label]');
    for (var i = 0; i < labelled.length; i += 1) {
      var target = labelled[i];
      var labelEntry = TEXT[target.getAttribute('data-t-label')];
      if (labelEntry !== undefined) target.setAttribute('aria-label', labelEntry[language]);
    }
    var titled = document.querySelectorAll('[data-t-title]');
    for (var t = 0; t < titled.length; t += 1) {
      var tooltip = titled[t];
      var titleEntry = TEXT[tooltip.getAttribute('data-t-title')];
      if (titleEntry !== undefined) tooltip.setAttribute('title', titleEntry[language]);
    }
  }

  function updateEmptyState(language) {
    var empty = document.querySelector('[data-blog-empty]');
    if (empty === null) return;
    var visible = document.querySelectorAll('[data-article-lang="' + language + '"] article');
    empty.hidden = visible.length > 0;
  }

  var currentLanguage = initialLanguage();
  var destinationLanguage = currentLanguage;
  var signIn = document.createElement('a');
  signIn.className = 'menubar__item';
  signIn.setAttribute('data-sign-in', '');
  document.querySelector('.menubar__nav')?.append(signIn);
  document.querySelectorAll('button.menubar__item:disabled').forEach(function (button) {
    button.hidden = true;
  });
  var operator = document.createElement('span');
  var about = document.createElement('a');
  about.setAttribute('data-about', '');
  document.querySelector('.site-footer')?.append(operator, about);

  function syncPublicChrome(language) {
    destinationLanguage = language;
    signIn.textContent = { en: 'Sign in', uk: 'Увійти', ru: 'Войти' }[language];
    signIn.href = '/login?lang=' + language;
    operator.textContent = {
      en: 'Pavlenko Andrii Volodymyrovich',
      uk: 'ФОП Павленко Андрій Володимирович',
      ru: 'ФЛП Павленко Андрей Владимирович',
    }[language];
    about.textContent = { en: 'About FluxRadar', uk: 'Про FluxRadar', ru: 'О FluxRadar' }[language];
    about.href = (language === 'en' ? '' : '/' + language) + '/about';
  }

  function applyLanguage(language, options) {
    currentLanguage = language;
    translateChrome(language);
    // The destinations follow the reader, the chrome follows the blog: a
    // Russian reader gets a Ukrainian article list and Russian app links.
    // Picking a filter is picking a language, so that choice wins outright.
    var destination = options && options.pushUrl ? language : publicLocale();
    syncPublicChrome(destination);
    window.fluxradarPublicLinks?.(destination);
    syncWorkspaceTabs(destination);
    if (!isIndex) {
      renderCookieControls(language);
      return;
    }
    root.setAttribute('data-blog-lang', language);
    root.lang = language;
    storeLanguage(language);
    updateEmptyState(language);
    syncLanguageControls(language);
    if (options && options.pushUrl) {
      // Choosing a filter is choosing a language, so the address stops
      // carrying the locale the reader arrived with.
      var url = language === 'en' ? '/blog' : '/blog?lang=' + language;
      window.history.replaceState(null, '', url);
    }
    renderCookieControls(language);
  }

  function saveConsentRecord(choice) {
    var updatedAt = Date.now();
    var record = {
      version: CONSENT_VERSION,
      preferences: choice.preferences,
      analytics: choice.analytics,
      updatedAt: updatedAt,
      expiresAt: updatedAt + CONSENT_TTL_MS,
    };
    // On its own, so a refusal whose record cannot be written still removes it.
    if (!choice.analytics) removeChatGptAdClick();
    try {
      if (!choice.preferences) window.localStorage.removeItem(STORAGE_KEY);
      // A refusal removes the earlier allowance first, so a blocked write cannot
      // leave a stale opt-in behind for the next page load.
      if (!choice.preferences || !choice.analytics) window.localStorage.removeItem(CONSENT_KEY);
      var serialized = JSON.stringify(record);
      window.localStorage.setItem(CONSENT_KEY, serialized);
      if (window.localStorage.getItem(CONSENT_KEY) !== serialized) {
        throw new Error('Consent was not stored');
      }
      cookieSaveFailed = false;
      return true;
    } catch {
      cookieSaveFailed = true;
      return false;
    }
  }

  function chooseCookies(choice) {
    if (!saveConsentRecord(choice)) {
      cookieError = 'saveError';
      cookieSettingsOpen = true;
      syncAnalytics();
      renderCookieControls(currentLanguage);
      return;
    }
    if (choice.preferences) {
      try {
        window.localStorage.setItem(STORAGE_KEY, currentLanguage);
      } catch {
        saveConsentRecord({ preferences: false, analytics: choice.analytics });
        cookieError = 'languageError';
        cookieSettingsOpen = true;
        syncAnalytics();
        renderCookieControls(currentLanguage);
        return;
      }
    }
    cookieError = null;
    cookieSettingsOpen = false;
    syncAnalytics();
    renderCookieControls(currentLanguage);
  }

  function cookieButton(label, dataName, onClick) {
    var button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.setAttribute(dataName, '');
    button.addEventListener('click', onClick);
    return button;
  }

  function appendParagraph(parent, textContent) {
    var paragraph = document.createElement('p');
    paragraph.textContent = textContent;
    parent.appendChild(paragraph);
  }

  /**
   * The two optional categories as checkboxes, ticked from the standing
   * permissions so reopening the settings shows the choice already made.
   */
  function cookieOptions(text) {
    var fieldset = document.createElement('fieldset');
    fieldset.className = 'blog-cookie-consent__options';
    var legend = document.createElement('legend');
    legend.textContent = text.optionalLegend;
    fieldset.appendChild(legend);
    var inputs = {};
    [
      ['preferences', text.preferences, text.preferencesHint, preferencesAllowed()],
      ['analytics', text.analytics, text.analyticsHint, analyticsAllowed()],
    ].forEach(function (option) {
      var id = 'blog-cookie-' + option[0];
      var row = document.createElement('div');
      row.className = 'blog-cookie-consent__option';
      var input = document.createElement('input');
      input.type = 'checkbox';
      input.id = id;
      input.checked = option[3];
      input.setAttribute('data-cookie-option', option[0]);
      input.setAttribute('aria-describedby', id + '-hint');
      var label = document.createElement('label');
      label.htmlFor = id;
      label.textContent = option[1];
      row.append(input, label);
      var hint = document.createElement('p');
      hint.id = id + '-hint';
      hint.className = 'blog-cookie-consent__hint';
      hint.textContent = option[2];
      fieldset.append(row, hint);
      inputs[option[0]] = input;
    });
    return {
      element: fieldset,
      read: function () {
        return { preferences: inputs.preferences.checked, analytics: inputs.analytics.checked };
      },
    };
  }

  function renderCookieControls(language) {
    window.clearTimeout(cookieExpiryTimer);
    cookieDock.replaceChildren();
    var text = COOKIE_TEXT[language];
    var consent = readConsentRecord();
    if (consent !== null && cookieError === null && !cookieSettingsOpen) {
      var launcher = cookieButton(text.settings, 'data-cookie-settings', function () {
        window.clearTimeout(cookieExpiryTimer);
        cookieError = null;
        cookieSettingsOpen = true;
        cookieDock.replaceChildren();
        renderCookiePanel(currentLanguage);
      });
      launcher.className = 'blog-cookie-settings';
      cookieDock.appendChild(launcher);
      cookieExpiryTimer = window.setTimeout(
        function () {
          // The consent just ended, and the app's click with it.
          pruneChatGptAdClick();
          renderCookieControls(currentLanguage);
        },
        Math.min(consent.expiresAt - Date.now(), MAX_TIMEOUT_MS),
      );
      return;
    }
    renderCookiePanel(language);
  }

  function renderCookiePanel(language) {
    var text = COOKIE_TEXT[language];
    var panel = document.createElement('section');
    panel.className = 'blog-cookie-consent';
    panel.setAttribute('data-cookie-consent', '');
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-labelledby', 'blog-cookie-title');

    var titlebar = document.createElement('div');
    titlebar.className = 'blog-cookie-consent__titlebar';
    var title = document.createElement('h2');
    title.id = 'blog-cookie-title';
    title.textContent = text.title;
    titlebar.appendChild(title);
    panel.appendChild(titlebar);

    var body = document.createElement('div');
    body.className = 'blog-cookie-consent__body';
    appendParagraph(body, text.description);
    var options = cookieOptions(text);
    body.appendChild(options.element);
    appendParagraph(body, text.duration);
    var details = document.createElement('a');
    details.href = language === 'uk' ? '/uk/cookies' : '/cookies';
    details.textContent = text.details;
    body.appendChild(details);
    if (cookieError !== null) {
      var error = document.createElement('p');
      error.className = 'blog-cookie-consent__error';
      error.setAttribute('role', 'alert');
      error.textContent = text[cookieError];
      body.appendChild(error);
    }
    // Three equal buttons: refusing everything is exactly as direct as allowing it.
    var actions = document.createElement('div');
    actions.className = 'blog-cookie-consent__actions';
    actions.appendChild(
      cookieButton(text.necessary, 'data-cookie-choice', function () {
        chooseCookies({ preferences: false, analytics: false });
      }),
    );
    actions.lastElementChild.setAttribute('data-cookie-choice', 'necessary');
    actions.appendChild(
      cookieButton(text.save, 'data-cookie-choice', function () {
        chooseCookies(options.read());
      }),
    );
    actions.lastElementChild.setAttribute('data-cookie-choice', 'save');
    actions.appendChild(
      cookieButton(text.allow, 'data-cookie-choice', function () {
        chooseCookies({ preferences: true, analytics: true });
      }),
    );
    actions.lastElementChild.setAttribute('data-cookie-choice', 'all');
    body.appendChild(actions);
    panel.appendChild(body);
    cookieDock.appendChild(panel);
  }

  function syncLanguageControls(language) {
    var options = document.querySelectorAll('[data-language-option]');
    for (var index = 0; index < options.length; index += 1) {
      var option = options[index];
      var selected = option.getAttribute('data-language-option') === language;
      option.setAttribute('aria-selected', String(selected));
      option.classList.toggle('is-active', selected);
    }
    var current = document.querySelector('[data-language-current]');
    if (current !== null) current.textContent = LANGUAGE_LABELS[language];
    var filters = document.querySelectorAll('[data-language-filter]');
    for (var i = 0; i < filters.length; i += 1) {
      var filter = filters[i];
      filter.setAttribute(
        'aria-pressed',
        String(filter.getAttribute('data-language-filter') === language),
      );
    }
  }

  /** Article pages have no translated twin, so the choice goes to the filtered index. */
  function chooseLanguage(language) {
    if (isIndex) {
      applyLanguage(language, { pushUrl: true });
      return;
    }
    storeLanguage(language);
    window.location.assign(language === 'en' ? '/blog' : '/blog?lang=' + language);
  }

  // ── Analytics ───────────────────────────────────────────────────────────
  // The blog's half of src/analytics.ts: the same consent-gated GA4 tag, and a
  // page view without the query (the blog only ever carries ?lang= there). The
  // one query value that does travel is the Google Ads click id, on the hit
  // that opens the visit — see landingLocation().
  var analyticsActive = false;
  var analyticsLoaded = false;
  var landingReported = false;
  var landingClickId = null;
  var landingCampaign = null;

  function gtag() {
    // gtag.js reads dataLayer entries only as `arguments` objects.
    (window.dataLayer = window.dataLayer || []).push(arguments);
  }

  function setAnalyticsDisabled(disabled) {
    window['ga-disable-' + GA_MEASUREMENT_ID] = disabled;
  }

  // The conversion-linker cookies Google documents by name, and the prefix
  // everything it stores carries: support.google.com/tagmanager/answer/7549390.
  // The tag is now configured with conversion_linker:false, so nothing writes
  // them any more — but a reader who allowed analytics while the linker was
  // still on carries one until it is cleared, so the jar is swept by prefix as
  // well and a name Google renames goes with the documented ones.
  var LINKER_PREFIX = '_gcl_';
  var LINKER_COOKIES = ['_gcl_aw', '_gcl_au', '_gcl_dc', '_gcl_gb', '_gcl_gs'];

  function linkerCookieNames() {
    var present = document.cookie.split(';').map(function (pair) {
      return pair.split('=')[0].trim();
    });
    return LINKER_COOKIES.concat(
      present.filter(function (name, index) {
        return (
          name.indexOf(LINKER_PREFIX) === 0 &&
          LINKER_COOKIES.indexOf(name) === -1 &&
          present.indexOf(name) === index
        );
      }),
    );
  }

  function analyticsCookieNames() {
    return ['_ga', '_ga_' + GA_MEASUREMENT_ID.replace(/^G-/, '')].concat(linkerCookieNames());
  }

  /**
   * The linker's other copy: the _gcl_ls entry it keeps in localStorage, which
   * outlives a cleared cookie and is read by nothing here. Swept by prefix, so
   * a key Google renames goes too, and never by name — the reader's own
   * fluxradar.* keys answer to the consent record, not to this. Reading storage
   * can throw where the browser has blocked site data, and both callers have to
   * finish anyway — a withdrawal still clears the cookies, start-up still
   * starts — so a failure is passed over like storeLanguage's.
   */
  function clearLinkerStorage() {
    try {
      var storage = window.localStorage;
      var stale = [];
      for (var index = 0; index < storage.length; index += 1) {
        var key = storage.key(index);
        if (key !== null && key.indexOf(LINKER_PREFIX) === 0) stale.push(key);
      }
      stale.forEach(function (name) {
        storage.removeItem(name);
      });
    } catch {
      // A blocked storage context must not stop the caller.
    }
  }

  /**
   * Removes named cookies in both forms gtag may have written them: host-only,
   * and on the registrable domain its cookie_domain:'auto' picks. A leading dot
   * is ignored by browsers (RFC 6265 §5.2.3), so the dotted form also covers
   * domain=fluxradar.net.
   */
  function deleteCookies(names) {
    names.forEach(function (name) {
      ['', '; domain=.' + ANALYTICS_HOSTNAME].forEach(function (domain) {
        document.cookie =
          name + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; path=/' + domain;
      });
    });
  }

  function clearAnalyticsCookies() {
    deleteCookies(analyticsCookieNames());
  }

  /**
   * Drops everything the conversion linker ever stored, whatever the reader has
   * answered: _gcl_aw keeps the rest of its 90 days and _gcl_ls never expires,
   * and nothing here reads either one. Clearing them only on withdrawal would
   * leave both with every reader who never withdraws, so the sweep runs at
   * start-up too, consent or no consent, and on the production host alone — the
   * same check syncAnalytics makes before it clears gtag's cookies.
   *
   * Only the _gcl_ prefix goes: _ga and _ga_* are the tag's working cookies and
   * end with the consent that allowed them, and the reader's own fluxradar.*
   * keys and the session cookie are no business of this sweep.
   */
  function sweepLinkerData() {
    if (window.location.hostname !== ANALYTICS_HOSTNAME) return;
    try {
      deleteCookies(linkerCookieNames());
    } catch {
      // A context that refuses the cookie jar must not stop start-up.
    }
    clearLinkerStorage();
  }

  function loadAnalytics() {
    setAnalyticsDisabled(false);
    if (analyticsLoaded) return;
    analyticsLoaded = true;
    gtag('js', new Date());
    gtag(
      'config',
      GA_MEASUREMENT_ID,
      Object.assign(
        {
          send_page_view: false,
          allow_google_signals: false,
          allow_ad_personalization_signals: false,
          // Google's documented opt-out from the conversion linker and its own
          // first-party _gcl_* cookies, which nothing here reads: the click id
          // reaches GA4 in the landing page view's page_location, and no Google
          // Ads tag is loaded. It belongs in config, before gtag.js is
          // requested — support.google.com/google-ads/answer/2476688.
          conversion_linker: false,
          cookie_expires: CONSENT_TTL_MS / 1000,
          cookie_flags: 'SameSite=Lax;Secure',
          page_location: cleanLocation(),
          page_referrer: cleanReferrer(document.referrer) || '',
        },
        landingCampaign,
      ),
    );
    var script = document.createElement('script');
    script.id = GA_SCRIPT_ID;
    script.async = true;
    script.src = GA_SCRIPT_ORIGIN + '/gtag/js?id=' + encodeURIComponent(GA_MEASUREMENT_ID);
    document.head.appendChild(script);
  }

  var cleanReferrer =
    window.fluxradarCleanReferrer ||
    function () {
      return null;
    };

  function cleanLocation() {
    return window.location.origin + window.location.pathname;
  }

  /**
   * What the address said when this visit opened: the Google Ads click id and
   * the approved campaign pair, read there rather than when the hit that
   * carries each one is sent. The language filter rewrites the address before
   * the reader has answered the banner — applyLanguage() replaces
   * /blog?gclid=...&utm_source=... with /blog?lang=uk — so a send-time read
   * would drop the campaign and the id of the very click that brought the
   * reader here. src/analytics.ts captures both at start-up for the same kind
   * of reason.
   */
  function captureLandingAttribution() {
    var search = window.location.search;
    landingClickId = window.fluxradarApprovedClickId?.(search) ?? null;
    landingCampaign = window.fluxradarApprovedAttribution?.(search) ?? null;
  }

  /**
   * The cleaned page, plus the Google Ads click id while this is still the hit
   * that opens the visit: GA4 attributes a session from the location of its
   * first hit, and every hit after it reports the page alone. It therefore goes
   * into the parameters of that one page_view event and never into config or
   * set, which gtag reads for every later hit of the page as well.
   */
  function landingLocation() {
    var clean = cleanLocation();
    if (landingReported || landingClickId === null) return clean;
    return clean + '?gclid=' + landingClickId;
  }

  function sendPageView() {
    var page = { page_location: cleanLocation(), page_title: document.title };
    gtag('set', page);
    var hit = Object.assign({}, page, { page_location: landingLocation() });
    landingReported = true;
    var referrer = cleanReferrer(document.referrer);
    gtag(
      'event',
      'page_view',
      referrer === null ? hit : Object.assign({ page_referrer: referrer }, hit),
    );
  }

  function syncAnalytics() {
    syncMetrilark();
    var onProduction = window.location.hostname === ANALYTICS_HOSTNAME;
    if (!onProduction || !analyticsAllowed()) {
      // A withdrawal ends the visit as GA sees it, and takes gtag's cookies
      // with it: a new allowance is a new client, whose visit needs a landing
      // hit of its own or the ad click behind it goes unreported. On the landing
      // page a withdraw-and-allow cycle therefore reports the click once more.
      // That is the deliberate choice of the lesser error — one extra visit
      // credited to a click that really happened, against losing a real click
      // altogether. The address is read again there, so an id the reader has
      // meanwhile navigated away from is not resent.
      //
      // Only a running visit is re-opened that way: a sync that ends nothing —
      // the first one of the page, a focus with the banner still unanswered, a
      // refusal from another tab — must not re-read an address the language
      // filter may have rewritten by then, or the click is lost before the
      // reader has even answered. src/analytics.ts stop() keeps the same rule.
      if (analyticsActive) {
        setAnalyticsDisabled(true);
        landingReported = false;
        captureLandingAttribution();
      }
      analyticsActive = false;
      if (onProduction) {
        clearLinkerStorage();
        clearAnalyticsCookies();
      }
      return;
    }
    if (analyticsActive) return;
    analyticsActive = true;
    loadAnalytics();
    sendPageView();
  }

  // ── Metrilark ───────────────────────────────────────────────────────────
  // The blog's half of src/metrilark.ts: the same permission as GA4, one page
  // view per page load. Manual mode, because the language filter rewrites the
  // query string and the SDK would count each rewrite as another page.
  var metrilarkCounted = false;

  function syncMetrilark() {
    if (METRILARK_PROJECT_ID === '' || window.location.hostname !== ANALYTICS_HOSTNAME) return;
    var script = document.getElementById(METRILARK_SCRIPT_ID);
    if (!analyticsAllowed()) {
      metrilarkCounted = false;
      window.metrilark?.destroy();
      delete window.metrilark;
      script?.remove();
      return;
    }
    if (script === null) {
      script = document.createElement('script');
      script.id = METRILARK_SCRIPT_ID;
      script.async = true;
      script.src = METRILARK_SCRIPT_URL;
      script.integrity = METRILARK_SCRIPT_INTEGRITY;
      script.crossOrigin = 'anonymous';
      script.dataset.project = METRILARK_PROJECT_ID;
      script.dataset.endpoint = METRILARK_ENDPOINT;
      script.dataset.mode = 'manual';
      script.addEventListener('load', syncMetrilark);
      document.head.appendChild(script);
      return;
    }
    if (window.metrilark === undefined || metrilarkCounted) return;
    metrilarkCounted = true;
    window.metrilark.pageview();
  }

  // ── Plausible ───────────────────────────────────────────────────────────
  // The cookieless count, which every reader is part of. src/plausible.ts is
  // the same code for the React app; this copy exists because the blog is not
  // part of that bundle.

  /**
   * Last stop before an event leaves the browser, and the only place that can
   * refuse one: a null answer makes the tracker drop the request unsent.
   *
   * A page view is the one event this file sends, so anything else arriving
   * here was captured by the script itself — an outbound-link click, a file
   * download, a form submission — and is refused by name. Those are dashboard
   * settings baked into the script Plausible serves, so one can appear without
   * a change here, and the outbound capture carries props.url: the link's full
   * href. Every article links out, and startPlausible turns all three off
   * through init; this is the half that holds if one is switched back on.
   *
   * For the page view that does pass, the one field left to clean is the
   * referrer the tracker reads from document.referrer on its own. An article
   * reached from a report or a mailed link would otherwise hand Plausible a
   * same-origin URL with its query still on it, so it is reduced to the cleaned
   * form GA4 is given here too (cleanReferrer). The payload is copied rather
   * than edited in place, as src/plausible.ts does: it belongs to the tracker,
   * which keeps reading it after this returns.
   */
  function plausibleTransformRequest(payload) {
    if (payload.n !== 'pageview') return null;
    if (typeof payload.r !== 'string' || payload.r === '') return payload;
    return Object.assign({}, payload, { r: cleanReferrer(payload.r) || null });
  }

  /**
   * The page this view reports: the address without its query string, plus the
   * approved campaign pair when the reader arrived with one. Plausible reads
   * utm_source and utm_medium out of the address it is given, so an approved
   * pair has to travel there; nothing else a query holds ever does, and the
   * Google Ads click id goes to GA4 alone.
   */
  function plausiblePageUrl() {
    var clean = cleanLocation();
    if (landingCampaign === null) return clean;
    var query = new URLSearchParams({
      utm_source: landingCampaign.campaign_source,
      utm_medium: landingCampaign.campaign_medium,
    });
    return clean + '?' + query.toString();
  }

  /**
   * Starts the count, on the production host and nowhere else — the same check
   * syncAnalytics makes, and what keeps the tracker out of tests and a local
   * build. No consent is read, and one page view is sent per page load: the
   * blog navigates by real page loads, and the language filter only rewrites a
   * query string this page view does not carry.
   */
  function startPlausible() {
    if (PLAUSIBLE_SITE_SCRIPT === PLAUSIBLE_SITE_SCRIPT_PLACEHOLDER) return;
    if (window.location.hostname !== ANALYTICS_HOSTNAME) return;
    // Plausible's own snippet, run from this file rather than an inline
    // <script> because the production CSP allows neither (inline-script-policy.test.ts).
    var plausible =
      window.plausible ||
      function () {
        (plausible.q = plausible.q || []).push(arguments);
      };
    plausible.init =
      plausible.init ||
      function (options) {
        plausible.o = options || {};
      };
    window.plausible = plausible;
    plausible.init({
      endpoint: PLAUSIBLE_EVENT_PATH,
      autoCapturePageviews: false,
      // All four are dashboard settings compiled into the served script, and an
      // init option overrides that compiled config. Passed explicitly so
      // turning one on in Plausible cannot start sending link hrefs from here.
      outboundLinks: false,
      fileDownloads: false,
      formSubmissions: false,
      hashBasedRouting: false,
      transformRequest: plausibleTransformRequest,
    });
    var script = document.createElement('script');
    script.id = PLAUSIBLE_SCRIPT_ID;
    script.async = true;
    script.src = PLAUSIBLE_SCRIPT_PATH;
    document.head.appendChild(script);
    plausible('pageview', { url: plausiblePageUrl() });
  }

  // ── Session ─────────────────────────────────────────────────────────────
  // The blog's half of src/app-session.ts. Served outside the bundle, it keeps its
  // own copies of the API base and the tab paths; blog-session.test.ts holds them
  // to the VITE_API_URL default in Dockerfile.web and to src/workspace-paths.ts.
  var API_BASE = '/api';
  var WORKSPACE_TAB_PATHS = {
    'nav.profiles': '/profiles',
    'nav.scan': '/scan',
    'nav.reports': '/reports',
    'nav.integrations': '/integrations',
  };

  // The language rides along, as in MenuBar: it is stored only with consent.
  function syncWorkspaceTabs(language) {
    Object.keys(WORKSPACE_TAB_PATHS).forEach(function (key) {
      var link = document.querySelector('a.menubar__item[data-t="' + key + '"]');
      if (link !== null) link.setAttribute('href', WORKSPACE_TAB_PATHS[key] + '?lang=' + language);
    });
  }

  /** Once the envelope names an account, swaps each visitor tab for the link MenuBar draws. */
  function showSession(envelope) {
    var account = envelope?.success === true ? envelope.data : null;
    if (typeof account !== 'object' || account === null) throw new Error('No account');
    Object.keys(WORKSPACE_TAB_PATHS).forEach(function (key) {
      var button = document.querySelector('button.menubar__item[data-t="' + key + '"]');
      if (button === null) return;
      var link = document.createElement('a');
      ['class', 'title', 'data-t', 'data-t-title'].forEach(function (name) {
        if (button.hasAttribute(name)) link.setAttribute(name, button.getAttribute(name));
      });
      link.textContent = button.textContent;
      button.replaceWith(link);
    });
    signIn.remove();
    syncWorkspaceTabs(destinationLanguage);
  }

  // A visitor's 401 is the ordinary answer. Any other answer, or a failed request,
  // logs one line that never carries the body: a JSON parse error would quote it.
  function readSession() {
    window
      .fetch(API_BASE + '/auth/me', { credentials: 'same-origin' })
      .then(function (response) {
        if (response.status === 401) return undefined;
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json().then(showSession, function () {
          throw new Error('Not JSON');
        });
      })
      .catch(function (caught) {
        window.console.error('FluxRadar session unavailable', caught);
      });
  }

  // ── Burger sheet ────────────────────────────────────────────────────────
  var toggle = document.querySelector('[data-menu-toggle]');
  var sheet = document.getElementById('menubar-links');
  var closeButton = document.querySelector('[data-menu-close]');

  function setMenuOpen(open) {
    if (toggle === null || sheet === null) return;
    sheet.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    if (open && closeButton !== null) closeButton.focus();
    if (!open) toggle.focus();
  }

  if (toggle !== null && sheet !== null) {
    toggle.addEventListener('click', function () {
      setMenuOpen(!sheet.classList.contains('is-open'));
    });
  }
  if (closeButton !== null) {
    closeButton.addEventListener('click', function () {
      setMenuOpen(false);
    });
  }

  // ── Language combobox ───────────────────────────────────────────────────
  var languageBox = document.querySelector('[data-language]');
  var languageButton = document.querySelector('[data-language-button]');
  var listbox = document.getElementById('menubar-language-listbox');

  function setListboxOpen(open) {
    if (languageButton === null || listbox === null) return;
    listbox.hidden = !open;
    languageButton.setAttribute('aria-expanded', String(open));
    if (open) {
      var active = listbox.querySelector('[aria-selected="true"]') || listbox.firstElementChild;
      if (active !== null) active.focus();
    }
  }

  function isListboxOpen() {
    return listbox !== null && listbox.hidden === false;
  }

  if (languageButton !== null && listbox !== null) {
    languageButton.addEventListener('click', function () {
      setListboxOpen(!isListboxOpen());
    });
    var optionNodes = listbox.querySelectorAll('[data-language-option]');
    for (var index = 0; index < optionNodes.length; index += 1) {
      (function (option) {
        option.setAttribute('tabindex', '-1');
        option.addEventListener('click', function () {
          setListboxOpen(false);
          chooseLanguage(option.getAttribute('data-language-option'));
        });
        option.addEventListener('keydown', function (event) {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            setListboxOpen(false);
            chooseLanguage(option.getAttribute('data-language-option'));
          } else if (event.key === 'ArrowDown' && option.nextElementSibling !== null) {
            event.preventDefault();
            option.nextElementSibling.focus();
          } else if (event.key === 'ArrowUp' && option.previousElementSibling !== null) {
            event.preventDefault();
            option.previousElementSibling.focus();
          }
        });
      })(optionNodes[index]);
    }
  }

  // One listener for both overlays: a click outside the language menu closes
  // it, which is what a reader expects from a dropdown that covers the page.
  document.addEventListener('pointerdown', function (event) {
    if (!isListboxOpen()) return;
    if (languageBox !== null && languageBox.contains(event.target)) return;
    setListboxOpen(false);
  });

  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    if (isListboxOpen()) {
      setListboxOpen(false);
      if (languageButton !== null) languageButton.focus();
      return;
    }
    if (sheet !== null && sheet.classList.contains('is-open')) {
      setMenuOpen(false);
    }
  });

  // ── Filter bar (index only) ─────────────────────────────────────────────
  var filterButtons = document.querySelectorAll('[data-language-filter]');
  for (var filterIndex = 0; filterIndex < filterButtons.length; filterIndex += 1) {
    (function (button) {
      button.addEventListener('click', function () {
        chooseLanguage(button.getAttribute('data-language-filter'));
      });
    })(filterButtons[filterIndex]);
  }

  captureLandingAttribution();
  applyLanguage(currentLanguage, { pushUrl: false });
  syncLanguageControls(currentLanguage);
  sweepLinkerData();
  pruneChatGptAdClick();
  syncAnalytics();
  // Consent-free, so it does not wait for the banner and is not re-run by it.
  startPlausible();
  window.addEventListener('storage', function (event) {
    if (event.key === CONSENT_KEY || event.key === null) {
      cookieSaveFailed = false;
      cookieError = null;
      cookieSettingsOpen = false;
      pruneChatGptAdClick();
      syncAnalytics();
      renderCookieControls(currentLanguage);
    }
  });
  window.addEventListener('focus', function () {
    pruneChatGptAdClick();
    if (readConsentRecord() !== null) return;
    syncAnalytics();
    renderCookieControls(currentLanguage);
  });
  readSession();
})();
