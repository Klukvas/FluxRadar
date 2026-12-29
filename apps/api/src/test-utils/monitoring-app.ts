// An app with monitoring switched on and a pinned clock, plus signed-in users.

import request from 'supertest';
import type { Express } from 'express';
import type { PrismaClient } from '@prisma/client';

import { createApp } from '../index.ts';
import { silentLogger } from '../http/logger.ts';
import { installLoopbackListen } from './loopback-listen.ts';
import { monitoringRuntimePlan } from '../monitoring/runtime-plan.ts';

// supertest binds the app it is given to the wildcard address; loopback keeps the port its own.
installLoopbackListen();

export const MONITORING_TEST_NOW = new Date('2027-01-20T10:00:00Z');

export function buildMonitoringApp(
  prisma: PrismaClient,
  options: {
    readonly now?: () => Date;
    readonly env?: Record<string, string | undefined>;
  } = {},
): Express {
  return createApp({
    prisma,
    autoProcess: false,
    logger: silentLogger,
    now: options.now ?? (() => MONITORING_TEST_NOW),
    optInAiProviders: [],
    monitoring: monitoringRuntimePlan({ MONITORING_ENABLED: 'true', ...options.env }),
  });
}

export interface SignedInUser {
  readonly cookie: string;
  readonly accountId: string;
  readonly profileId: string;
}

export async function signInWithProfile(
  app: Express,
  email: string,
  domain = `https://${email.split('@')[0]}.example.com`,
): Promise<SignedInUser> {
  const registered = await request(app)
    .post('/auth/register')
    .send({ email, password: 'correct-horse-1' });
  if (registered.status !== 201) throw new Error(`register failed: ${registered.status}`);
  const cookie = registered.headers['set-cookie']?.[0]?.split(';', 1)[0] ?? '';
  const profile = await request(app)
    .post('/profiles')
    .set('Cookie', cookie)
    .send({ name: 'Site', domain });
  if (profile.status !== 201) throw new Error(`profile failed: ${profile.status}`);
  return {
    cookie,
    accountId: registered.body.data.accountId as string,
    profileId: profile.body.data.id as string,
  };
}

export async function addProfile(
  app: Express,
  user: SignedInUser,
  domain: string,
): Promise<string> {
  const profile = await request(app)
    .post('/profiles')
    .set('Cookie', user.cookie)
    .send({ name: domain, domain });
  if (profile.status !== 201) throw new Error(`profile failed: ${profile.status}`);
  return profile.body.data.id as string;
}
