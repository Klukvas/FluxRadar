// Whether a form is one a customer writes to the business through. Newsletter
// embeds are the common false positive: Mailchimp's carries an email field and a
// hidden honeypot text field, which looks like "email plus a name" to a naive
// count.

import type { HTMLElement } from 'node-html-parser';

const NON_ENTRY_INPUTS = new Set([
  'hidden',
  'submit',
  'button',
  'reset',
  'image',
  'checkbox',
  'radio',
  'file',
]);
/** Visually removed fields: honeypots and screen-reader-only traps. */
const OFF_SCREEN_STYLE =
  /(?:display\s*:\s*none|visibility\s*:\s*hidden|(?:left|top)\s*:\s*-\d{3,}px|position\s*:\s*absolute[^"]*-\d{3,}px)/i;
const SUBSCRIPTION =
  /(?:subscribe|subscription|newsletter|list-manage|mailchimp|підпис|подпис|розсилк|рассылк)/iu;
const MAX_HIDDEN_ANCESTOR_LEVELS = 3;

function isHiddenElement(element: HTMLElement): boolean {
  return (
    element.getAttribute('aria-hidden') === 'true' ||
    element.hasAttribute('hidden') ||
    OFF_SCREEN_STYLE.test(element.getAttribute('style') ?? '')
  );
}

/** A field a visitor actually sees and types into. */
function isVisibleEntry(field: HTMLElement, form: HTMLElement): boolean {
  const type = (field.getAttribute('type') ?? '').trim().toLowerCase();
  if (field.tagName.toLowerCase() === 'input' && NON_ENTRY_INPUTS.has(type)) return false;
  if (field.getAttribute('tabindex') === '-1' || isHiddenElement(field)) return false;
  let current = field.parentNode;
  for (
    let level = 0;
    current !== null && current !== form && level < MAX_HIDDEN_ANCESTOR_LEVELS;
    level += 1
  ) {
    if (isHiddenElement(current)) return false;
    current = current.parentNode;
  }
  return true;
}

function fieldType(field: HTMLElement): string {
  return field.tagName.toLowerCase() === 'input'
    ? (field.getAttribute('type') ?? '').trim().toLowerCase()
    : field.tagName.toLowerCase();
}

/** What the form says it does: its action address and the words on its submit control. */
function formPurpose(form: HTMLElement): string {
  const submits = form
    .querySelectorAll('button, input[type="submit"]')
    .map((control) => `${control.text} ${control.getAttribute('value') ?? ''}`);
  return `${form.getAttribute('action') ?? ''} ${submits.join(' ')}`;
}

/**
 * A message box, or a phone field beside another field (a callback form), in a
 * form that is not a subscription. Newsletter, search and login forms, and a
 * lone field of any kind, are not contact forms.
 */
export function isContactForm(form: HTMLElement): boolean {
  if (SUBSCRIPTION.test(formPurpose(form))) return false;
  const types = form
    .querySelectorAll('textarea, input, select')
    .filter((field) => isVisibleEntry(field, form))
    .map(fieldType);
  if (types.length < 2 || types.includes('password')) return false;
  return types.includes('textarea') || types.includes('tel');
}
