// What the service writes to an item's history and reads back from it: when it was dismissed, the
// baseline a reopen carries (from the customer and from a refresh), and the log line of the
// history's safety bound.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { actionItemViewSchema, type ActionItemView } from '@fluxradar/contracts';

import { stdoutLogger } from '../../http/logger.ts';
import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { seedConsent } from '../dashboard/test-support.ts';
import type { HealthFindingDetail } from '../health/finding-kinds.ts';
import { MAX_HISTORY_ENTRIES, readItemState, storedBaselines, writeItemState } from './history.ts';
import {
  changeActionStatus,
  listActions,
  resetRefreshThrottle,
  viewOfItem,
  type ActionCommand,
} from './service.ts';
import {
  FIRST_NOW,
  readDeps,
  seedActionsWorld,
  seedHealthRun,
  testClock,
  type ActionsWorld,
} from './test-support.ts';

const ROBOTS: HealthFindingDetail = {
  kind: 'robots-blocks-ai',
  agents: ['GPTBot'],
  purposes: ['search'],
};
const MINUTE = 60_000;
const MINUTES_11 = 11 * MINUTE;
const DAYS_7 = 7 * 24 * 60 * MINUTE;

describeDb('action history as the service writes it', () => {
  let db: TestDb;
  let world: ActionsWorld;
  const clock = testClock();
  const deps = () => readDeps(db.prisma, clock.now);

  beforeEach(async () => {
    db = await createTestDb();
    resetRefreshThrottle();
    clock.set(FIRST_NOW);
    world = await seedActionsWorld(db.prisma);
    await seedConsent(db.prisma, world.accountId);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await db.cleanup();
  });

  const advance = (ms: number) => clock.set(new Date(clock.now().getTime() + ms));
  const list = async (): Promise<readonly ActionItemView[]> =>
    (await listActions(deps(), world.accountId, world.siteId)).items;
  const seedRun = (periodKey: string, finishedAt: string, findings: HealthFindingDetail[]) =>
    seedHealthRun(db.prisma, world, { periodKey, finishedAt: new Date(finishedAt), findings });
  /** One open item from one health run; its id. */
  async function openItem(): Promise<string> {
    await seedRun('2027-W02', '2027-01-18T09:00:00Z', [ROBOTS]);
    const [item] = await list();
    return item?.id ?? '';
  }
  const command = (id: string, name: ActionCommand) =>
    changeActionStatus(deps(), world.accountId, world.siteId, id, name);
  const rowOf = (id: string) => db.prisma.actionItem.findUniqueOrThrow({ where: { id } });
  const historyOf = async (id: string) => readItemState((await rowOf(id)).paramsJson).history;

  describe('dismissedAt', () => {
    const viewAfter = async (id: string, name: ActionCommand) =>
      viewOfItem(deps(), world.accountId, world.siteId, await command(id, name));

    it('is the latest dismissal while the item is dismissed, and null otherwise', async () => {
      const id = await openItem();
      expect((await list())[0]).toMatchObject({ status: 'open', dismissedAt: null });

      advance(MINUTE);
      const first = await viewAfter(id, 'dismiss');
      expect(first?.dismissedAt).toBe('2027-01-20T10:01:00.000Z');
      expect((await list())[0]?.dismissedAt).toBe('2027-01-20T10:01:00.000Z');

      advance(MINUTE);
      expect((await viewAfter(id, 'reopen'))?.dismissedAt).toBeNull();

      advance(MINUTE);
      await command(id, 'dismiss');
      const [again] = await list();
      expect(again).toMatchObject({
        status: 'dismissed',
        dismissedAt: '2027-01-20T10:03:00.000Z',
      });
      expect(actionItemViewSchema.parse(again)).toEqual(again);
    });

    it('is null once a later check resolves the dismissed item', async () => {
      const id = await openItem();
      await command(id, 'dismiss');
      await seedRun('2027-W03', '2027-01-19T09:00:00Z', []);
      advance(MINUTES_11);
      expect((await list())[0]).toMatchObject({ status: 'resolved', dismissedAt: null });
    });
  });

  describe('the baseline a reopen carries', () => {
    /** Done, reopened and done again in one instant, so both baselines are the same. */
    async function doneTwiceAlike(): Promise<string> {
      const id = await openItem();
      advance(MINUTE);
      await command(id, 'done');
      await command(id, 'reopen');
      await command(id, 'done');
      return id;
    }

    it('is not stored again by the customer’s reopen, and is when it changed', async () => {
      const id = await doneTwiceAlike();
      await command(id, 'reopen');
      const history = await historyOf(id);
      expect(history.map((entry) => entry.status)).toEqual([
        'open',
        'done',
        'open',
        'done',
        'open',
      ]);
      expect(history[2]?.baseline).toMatchObject({ doneAt: '2027-01-20T10:01:00.000Z' });
      expect(history[4]).not.toHaveProperty('baseline');

      advance(MINUTE);
      await command(id, 'done');
      await command(id, 'reopen');
      expect((await historyOf(id)).at(-1)?.baseline).toMatchObject({
        doneAt: '2027-01-20T10:02:00.000Z',
      });
    });

    it('is not stored again when a refresh reopens the item', async () => {
      const id = await doneTwiceAlike();
      await seedRun('2027-W04', '2027-01-27T09:00:00Z', [ROBOTS]);
      advance(DAYS_7);
      expect((await list())[0]).toMatchObject({ status: 'open', doneAt: null });
      const history = await historyOf(id);
      expect(history.at(-1)).toMatchObject({ status: 'open', reason: 'source-returned' });
      expect(history.at(-1)).not.toHaveProperty('baseline');
      expect(storedBaselines(history)).toHaveLength(1);
      expect((await rowOf(id)).baselineJson).toBeNull();
    });
  });

  describe('the history’s safety bound', () => {
    /** Makes the item's history as long as the bound allows; answers its id. */
    async function fill(id: string): Promise<string> {
      const state = readItemState((await rowOf(id)).paramsJson);
      const entry = { status: 'open' as const, at: FIRST_NOW.toISOString() };
      await db.prisma.actionItem.update({
        where: { id },
        data: {
          paramsJson: writeItemState({
            params: state.params,
            history: Array.from({ length: MAX_HISTORY_ENTRIES }, () => entry),
          }),
        },
      });
      return id;
    }
    const spyOnWarn = () => vi.spyOn(stdoutLogger, 'warn').mockImplementation(() => undefined);
    const expectBoundLogged = (warn: ReturnType<typeof spyOnWarn>, id: string) =>
      expect(warn).toHaveBeenCalledExactlyOnceWith('monitoring.action-history-bound-reached', {
        actionItemId: id,
      });
    /** An item marked done whose history is then filled up to the bound. */
    async function fullDoneItem(): Promise<string> {
      const id = await openItem();
      advance(MINUTE);
      await command(id, 'done');
      return fill(id);
    }

    it.each(['done', 'dismiss'] as const)(
      'logs the item id when the customer’s %s hits it',
      async (name) => {
        const id = await fill(await openItem());
        const warn = spyOnWarn();
        await command(id, name);
        expectBoundLogged(warn, id);
      },
    );

    it('logs the item id when the customer’s reopen hits it', async () => {
      const id = await fullDoneItem();
      const warn = spyOnWarn();
      await command(id, 'reopen');
      expectBoundLogged(warn, id);
    });

    it('logs the item id when a refresh that resolves hits it', async () => {
      const id = await fill(await openItem());
      await seedRun('2027-W03', '2027-01-19T09:00:00Z', []);
      advance(MINUTES_11);
      const warn = spyOnWarn();
      expect((await list())[0]?.status).toBe('resolved');
      expectBoundLogged(warn, id);
    });

    it('logs the item id when a refresh that reopens hits it', async () => {
      const id = await fullDoneItem();
      await seedRun('2027-W04', '2027-01-27T09:00:00Z', [ROBOTS]);
      advance(DAYS_7);
      const warn = spyOnWarn();
      expect((await list())[0]?.status).toBe('open');
      expect((await historyOf(id)).at(-1)).toMatchObject({ reason: 'source-returned' });
      expectBoundLogged(warn, id);
    });
  });
});
