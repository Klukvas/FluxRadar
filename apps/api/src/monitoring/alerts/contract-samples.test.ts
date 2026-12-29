// The three samples are the `data` payloads of the notification answers. The web renders them
// and the e2e stub serves them, so they must stay valid against the contract the API answers
// with, and the contract must refuse what a client could abuse (unknown keys, a bad zone).

import { readFileSync } from 'node:fs';

import {
  alertsListResponseSchema,
  notificationSettingsUpdateSchema,
  notificationSettingsViewSchema,
  telegramLinkViewSchema,
  unsubscribeBodySchema,
} from '@fluxradar/contracts';
import { describe, expect, it } from 'vitest';

function sample(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
}

describe('notification samples', () => {
  it('parse against the contract', () => {
    expect(
      notificationSettingsViewSchema.safeParse(sample('notification-settings.sample.json')).success,
    ).toBe(true);
    expect(alertsListResponseSchema.safeParse(sample('alerts-list.sample.json')).success).toBe(
      true,
    );
    expect(telegramLinkViewSchema.safeParse(sample('telegram-link.sample.json')).success).toBe(
      true,
    );
  });

  it('list open alerts before resolved ones, with checker-blocked among them', () => {
    const list = alertsListResponseSchema.parse(sample('alerts-list.sample.json'));
    const firstResolved = list.items.findIndex((item) => item.resolvedAt !== null);
    expect(list.items.slice(firstResolved).every((item) => item.resolvedAt !== null)).toBe(true);
    expect(list.items.some((item) => item.kind === 'checker-blocked')).toBe(true);
  });

  it('says a retired alert is closed without being fixed, and only a closed alert is retired', () => {
    const list = alertsListResponseSchema.parse(sample('alerts-list.sample.json'));
    const retired = list.items.filter((item) => item.retired);
    expect(retired.length).toBeGreaterThan(0);
    expect(retired.every((item) => item.resolvedAt !== null)).toBe(true);
    expect(
      alertsListResponseSchema.safeParse({
        ...list,
        items: [{ ...list.items[0], retired: undefined }],
      }).success,
    ).toBe(false);
  });
});

describe('notification contract', () => {
  const update = {
    timezone: 'Europe/Kyiv',
    notificationLanguage: 'uk',
    digestEnabled: true,
    emailAlertsEnabled: false,
    telegramAlertsEnabled: true,
  };

  it('takes exactly the five editable settings', () => {
    expect(notificationSettingsUpdateSchema.safeParse(update).success).toBe(true);
    expect(notificationSettingsUpdateSchema.safeParse({ ...update, telegram: {} }).success).toBe(
      false,
    );
    expect(
      notificationSettingsUpdateSchema.safeParse({ ...update, digestEnabled: undefined }).success,
    ).toBe(false);
  });

  it('accepts UTC and IANA zones and refuses everything else', () => {
    for (const timezone of ['UTC', 'America/New_York', 'Asia/Kolkata']) {
      expect(notificationSettingsUpdateSchema.safeParse({ ...update, timezone }).success).toBe(
        true,
      );
    }
    for (const timezone of ['', 'Mars/Base', '+03:00', 'EST5EDT; DROP']) {
      expect(notificationSettingsUpdateSchema.safeParse({ ...update, timezone }).success).toBe(
        false,
      );
    }
  });

  it('corrects only the letter case of a zone, never its name', () => {
    const stored = (timezone: string) =>
      notificationSettingsUpdateSchema.parse({ ...update, timezone }).timezone;
    // Kyiv is `Europe/Kiev` in the ICU tables of some runtimes; the submitted name must survive.
    expect(stored('Europe/Kyiv')).toBe('Europe/Kyiv');
    expect(stored('Asia/Kolkata')).toBe('Asia/Kolkata');
    expect(stored('America/New_York')).toBe('America/New_York');
    expect(stored('AMERICA/NEW_YORK')).toBe('America/New_York');
    expect(stored('america/new_york')).toBe('America/New_York');
    expect(stored('utc')).toBe('UTC');
    expect(stored('Europe/Berlin')).toBe('Europe/Berlin');
  });

  it('stores a lower-case alias zone as a name the runtime still accepts', () => {
    const value = notificationSettingsUpdateSchema.parse({
      ...update,
      timezone: 'europe/kyiv',
    }).timezone;
    // `Europe/Kyiv` where the runtime knows that spelling, otherwise the submitted `europe/kyiv`
    // (this runtime resolves it to `Europe/Kiev`, which is a different name, so it is not used).
    expect(['Europe/Kyiv', 'europe/kyiv']).toContain(value);
    expect(() => new Intl.DateTimeFormat('en', { timeZone: value })).not.toThrow();
  });

  it('never rewrites a zone when a settings view is read', () => {
    const view = {
      timezone: 'Europe/Kyiv',
      notificationLanguage: 'uk',
      digestEnabled: true,
      emailAlertsEnabled: false,
      telegramAlertsEnabled: true,
      telegram: { configured: false, status: 'none', username: null },
    };
    expect(notificationSettingsViewSchema.parse(view).timezone).toBe('Europe/Kyiv');
    expect(
      notificationSettingsViewSchema.parse({ ...view, timezone: 'Asia/Kolkata' }).timezone,
    ).toBe('Asia/Kolkata');
  });

  it('takes a 43-character base64url token and a known kind', () => {
    const token = 'A'.repeat(43);
    expect(unsubscribeBodySchema.safeParse({ token, kind: 'all' }).success).toBe(true);
    expect(unsubscribeBodySchema.safeParse({ token: 'short', kind: 'all' }).success).toBe(false);
    expect(unsubscribeBodySchema.safeParse({ token, kind: 'everything' }).success).toBe(false);
    expect(unsubscribeBodySchema.safeParse({ token: `${token}=`, kind: 'all' }).success).toBe(
      false,
    );
  });
});
