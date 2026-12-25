import type { PrismaClient } from '@prisma/client';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { TEST_NOW, seedAccountWithSite } from '../alerts/test-support.ts';
import {
  LINK_CODE_TTL_MS,
  cleanUsername,
  consumeLinkCode,
  hashLinkCode,
  issueLinkCode,
  readLinkView,
  unlinkAccount,
  unlinkChat,
} from './link.ts';

const at = (offsetMs: number) => new Date(TEST_NOW.getTime() + offsetMs);
const chat = (chatId: string, username: string | null = null) => ({ chatId, username });

describeDb('Telegram link codes', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  async function account() {
    return (await seedAccountWithSite(db.prisma)).account.accountId;
  }

  async function linkOf(accountId: string) {
    return db.prisma.telegramLink.findUniqueOrThrow({ where: { accountId } });
  }

  it('is 128 random bits as base64url, and only its SHA-256 is stored', async () => {
    const accountId = await account();
    const { code, expiresAt } = await issueLinkCode(db.prisma, accountId, TEST_NOW);
    expect(code).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(Buffer.from(code, 'base64url')).toHaveLength(16);
    expect(code.length).toBeLessThanOrEqual(64);
    expect(expiresAt.getTime() - TEST_NOW.getTime()).toBe(LINK_CODE_TTL_MS);
    const row = await linkOf(accountId);
    expect(row.linkCodeHash).toBe(hashLinkCode(code));
    expect(row.linkCodeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(code);
    expect(row.status).toBe('pending');
    const second = await issueLinkCode(db.prisma, accountId, TEST_NOW);
    expect(second.code).not.toBe(code);
  });

  it('expires after 15 minutes, and an expired code still names its account', async () => {
    const accountId = await account();
    const late = await issueLinkCode(db.prisma, accountId, TEST_NOW);
    expect(await consumeLinkCode(db.prisma, late.code, chat('100'), at(LINK_CODE_TTL_MS))).toEqual({
      outcome: 'invalid',
      accountId,
    });
    const inTime = await issueLinkCode(db.prisma, accountId, TEST_NOW);
    expect(
      await consumeLinkCode(db.prisma, inTime.code, chat('100'), at(LINK_CODE_TTL_MS - 1)),
    ).toEqual({ outcome: 'linked', accountId });
  });

  it('links exactly one chat when the same code arrives many times at once, and never again', async () => {
    const accountId = await account();
    const { code } = await issueLinkCode(db.prisma, accountId, TEST_NOW);
    const results = await Promise.all(
      ['201', '202', '203', '204', '205'].map((chatId) =>
        consumeLinkCode(db.prisma, code, chat(chatId), at(1000)),
      ),
    );
    expect(results.filter((result) => result.outcome === 'linked')).toHaveLength(1);
    const row = await linkOf(accountId);
    expect(row.status).toBe('linked');
    expect(row.linkCodeHash).toBeNull();
    expect(row.codeExpiresAt).toBeNull();
    // A replayed update (D-C15: update_id is not stored) finds the code gone.
    expect(await consumeLinkCode(db.prisma, code, chat('999'), at(2000))).toEqual({
      outcome: 'invalid',
      accountId: null,
    });
    expect((await linkOf(accountId)).chatId).toBe(row.chatId);
  });

  it('keeps one live code per account: a new code makes the old one useless', async () => {
    const accountId = await account();
    const first = await issueLinkCode(db.prisma, accountId, TEST_NOW);
    const second = await issueLinkCode(db.prisma, accountId, at(1000));
    expect(await db.prisma.telegramLink.count({ where: { accountId } })).toBe(1);
    expect((await consumeLinkCode(db.prisma, first.code, chat('300'), at(2000))).outcome).toBe(
      'invalid',
    );
    expect((await consumeLinkCode(db.prisma, second.code, chat('300'), at(2000))).outcome).toBe(
      'linked',
    );
  });

  it('makes one row when two first codes are asked for at once', async () => {
    const accountId = await account();
    await Promise.all([1, 2, 3].map(() => issueLinkCode(db.prisma, accountId, TEST_NOW)));
    expect(await db.prisma.telegramLink.count({ where: { accountId } })).toBe(1);
  });

  it('leaves a linked chat linked while a new code is live, then moves the link to the new chat', async () => {
    const accountId = await account();
    const first = await issueLinkCode(db.prisma, accountId, TEST_NOW);
    await consumeLinkCode(db.prisma, first.code, chat('400', 'old_chat'), at(1000));
    const next = await issueLinkCode(db.prisma, accountId, at(2000));
    const during = await linkOf(accountId);
    expect(during).toMatchObject({ status: 'linked', chatId: '400', telegramUsername: 'old_chat' });
    expect(await readLinkView(db.prisma, accountId, true)).toEqual({
      configured: true,
      status: 'linked',
      username: 'old_chat',
      code: null,
    });
    expect(
      (await consumeLinkCode(db.prisma, next.code, chat('401', 'new_chat'), at(3000))).outcome,
    ).toBe('linked');
    expect(await linkOf(accountId)).toMatchObject({
      status: 'linked',
      chatId: '401',
      telegramUsername: 'new_chat',
    });
    // The old chat is not linked to anything any more.
    expect(await db.prisma.telegramLink.count({ where: { chatId: '400' } })).toBe(0);
  });

  it('unlinks on Disconnect, dropping the chat and any live code', async () => {
    const accountId = await account();
    const first = await issueLinkCode(db.prisma, accountId, TEST_NOW);
    await consumeLinkCode(db.prisma, first.code, chat('500', 'someone'), at(1000));
    const pendingCode = await issueLinkCode(db.prisma, accountId, at(2000));
    await unlinkAccount(db.prisma, accountId, 'user-disconnect', at(3000));
    expect(await linkOf(accountId)).toMatchObject({
      status: 'unlinked',
      chatId: null,
      telegramUsername: null,
      linkCodeHash: null,
      unlinkedReason: 'user-disconnect',
      unlinkedAt: at(3000),
    });
    expect(
      (await consumeLinkCode(db.prisma, pendingCode.code, chat('500'), at(4000))).outcome,
    ).toBe('invalid');
    // Connecting again starts from pending.
    const again = await issueLinkCode(db.prisma, accountId, at(5000));
    expect((await linkOf(accountId)).status).toBe('pending');
    expect((await consumeLinkCode(db.prisma, again.code, chat('501'), at(6000))).outcome).toBe(
      'linked',
    );
  });

  it('unlinks every account on a chat for /stop, and only rows still on that chat', async () => {
    const one = await account();
    const two = await account();
    const three = await account();
    for (const [accountId, chatId] of [
      [one, '600'],
      [two, '600'],
      [three, '601'],
    ] as const) {
      const { code } = await issueLinkCode(db.prisma, accountId, TEST_NOW);
      await consumeLinkCode(db.prisma, code, chat(chatId), at(1000));
    }
    expect([...(await unlinkChat(db.prisma, '600', 'user-stop', at(2000)))].sort()).toEqual(
      [one, two].sort(),
    );
    expect(await linkOf(one)).toMatchObject({ status: 'unlinked', unlinkedReason: 'user-stop' });
    expect(await linkOf(two)).toMatchObject({ status: 'unlinked', unlinkedReason: 'user-stop' });
    expect(await linkOf(three)).toMatchObject({ status: 'linked', chatId: '601' });
    expect(await unlinkChat(db.prisma, '600', 'user-stop', at(3000))).toEqual([]);
  });

  it('refuses a code of the wrong shape without a lookup that could match', async () => {
    const accountId = await account();
    await issueLinkCode(db.prisma, accountId, TEST_NOW);
    for (const code of ['', 'a b', 'x'.repeat(65), 'код']) {
      expect(await consumeLinkCode(db.prisma, code, chat('700'), at(1000))).toEqual({
        outcome: 'invalid',
        accountId: null,
      });
    }
    expect((await linkOf(accountId)).status).toBe('pending');
  });

  it('does not let an old code link when a new code replaced its hash between the lookup and the update', async () => {
    const accountId = await account();
    const old = await issueLinkCode(db.prisma, accountId, TEST_NOW);
    let replacement: string | null = null;
    // The lookup finds the row by the old hash; before the update runs, a new code replaces it.
    const racing = {
      telegramLink: {
        findUnique: async (args: Parameters<typeof db.prisma.telegramLink.findUnique>[0]) => {
          const found = await db.prisma.telegramLink.findUnique(args);
          replacement = (await issueLinkCode(db.prisma, accountId, at(500))).code;
          return found;
        },
        updateMany: (args: Parameters<typeof db.prisma.telegramLink.updateMany>[0]) =>
          db.prisma.telegramLink.updateMany(args),
      },
    } as unknown as PrismaClient;
    expect(await consumeLinkCode(racing, old.code, chat('800', 'racer_chat'), at(1000))).toEqual({
      outcome: 'invalid',
      accountId,
    });
    expect(await linkOf(accountId)).toMatchObject({
      status: 'pending',
      chatId: null,
      linkCodeHash: hashLinkCode(replacement ?? ''),
    });
    expect(replacement).not.toBeNull();
    expect(
      (await consumeLinkCode(db.prisma, replacement ?? '', chat('801', 'real_chat'), at(2000)))
        .outcome,
    ).toBe('linked');
  });

  it('stores only usernames Telegram can issue: 4 to 32 of letters, digits and _ (4 is a collectible one)', async () => {
    const accountId = await account();
    for (const [username, stored] of [
      ['abcde', 'abcde'],
      ['abcd', 'abcd'],
      ['a'.repeat(32), 'a'.repeat(32)],
      ['abc', null],
      ['a'.repeat(33), null],
      ['bad name', null],
    ] as const) {
      const { code } = await issueLinkCode(db.prisma, accountId, TEST_NOW);
      expect(cleanUsername(username)).toBe(stored);
      await consumeLinkCode(db.prisma, code, chat('900', cleanUsername(username)), at(1000));
      expect((await linkOf(accountId)).telegramUsername).toBe(stored);
    }
  });
});
