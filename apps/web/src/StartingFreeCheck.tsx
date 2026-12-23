// What the owner sees while the free check of the site they typed is being
// started (auto-free-check.ts).
//
// Saving the site, asking it whether it answers and starting the check take
// three requests, and the site's answer alone can take several seconds. Without
// this the screen behind it stayed as it was — the home page, or an empty
// workspace right after sign-up — and the button that started it all looked
// dead. It names the site and says what is happening, and goes away by itself
// when the next screen opens.

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

import { displayDomain } from './scan-status';
import type { Language } from './i18n';
import { LoadingState } from './components';

const startingCopy: Readonly<Record<Language, { title: string; body: (site: string) => string }>> =
  {
    en: {
      title: 'Checking your site',
      body: (site) =>
        `Asking ${site} whether it answers, then starting the free homepage check. This takes a few seconds.`,
    },
    uk: {
      title: 'Перевіряємо ваш сайт',
      body: (site) =>
        `Питаємо ${site}, чи він відповідає, і запускаємо безкоштовну перевірку головної сторінки. Це займе кілька секунд.`,
    },
    ru: {
      title: 'Проверяем ваш сайт',
      body: (site) =>
        `Спрашиваем ${site}, отвечает ли он, и запускаем бесплатную проверку главной страницы. Это займёт несколько секунд.`,
    },
  };

export function StartingFreeCheck(props: { site: string | null; language: Language }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const open = props.site !== null;
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    const background = Array.from(document.body.children).filter(
      (element) => element !== backdrop.current && !element.hasAttribute('inert'),
    );
    // A backdrop click can leave focus on body. The heading is the only focus target.
    const trapFocus = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      event.preventDefault();
      heading.current?.focus();
    };
    document.addEventListener('keydown', trapFocus);
    heading.current?.focus();
    for (const element of background) element.setAttribute('inert', '');
    return () => {
      document.removeEventListener('keydown', trapFocus);
      for (const element of background) element.removeAttribute('inert');
      if (document.activeElement !== document.body) return;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
      // The pending form may have disabled and blurred the submitter before launch.
      if (document.activeElement === document.body) {
        document.querySelector<HTMLElement>('.home__site-input:enabled')?.focus();
      }
    };
  }, [open]);
  if (props.site === null) return null;
  const t = startingCopy[props.language];
  // Keep the dialog outside the inert app, even when launched deep inside a page.
  return createPortal(
    <div className="modal-backdrop" ref={backdrop}>
      <section
        className="window window--dialog"
        role="dialog"
        aria-modal="true"
        aria-busy="true"
        aria-labelledby="starting-free-check-title"
        aria-describedby="starting-free-check-body"
      >
        <div className="window__content">
          <h2 id="starting-free-check-title" ref={heading} tabIndex={-1}>
            {t.title}
          </h2>
          <p id="starting-free-check-body">{t.body(displayDomain(props.site))}</p>
          <LoadingState />
        </div>
      </section>
    </div>,
    document.body,
  );
}
