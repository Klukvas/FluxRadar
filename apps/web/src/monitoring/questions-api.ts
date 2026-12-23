// What the question set screen asks the monitoring API.
//
// The web app does not depend on the contracts package, so these shapes mirror
// monitoring-questions.ts there by hand, the same way monitoring-api.ts does.

import { apiRequest } from '../api';
import type { MonitoringAccessDenialReason, MonitoringMarketLanguage } from './monitoring-api';

export const QUESTION_TEXT_MIN_LENGTH = 6;
export const QUESTION_TEXT_MAX_LENGTH = 300;

export const NICHE_KEYS = [
  'dentistry',
  'lawyers',
  'real-estate',
  'online-store',
  'beauty-salon',
  'car-service',
] as const;
export type NicheKey = (typeof NICHE_KEYS)[number];

export type QuestionSource = 'generated' | 'template' | 'custom';
export type QuestionStatus = 'active' | 'disabled' | 'paused';

export interface QuestionView {
  readonly id: string;
  readonly text: string;
  readonly language: MonitoringMarketLanguage;
  readonly source: QuestionSource;
  readonly templateKey: string | null;
  readonly status: QuestionStatus;
  readonly isPriority: boolean;
  readonly priorityRank: number;
  readonly createdAt: string;
  readonly disabledAt: string | null;
}

export interface QuestionLimitsView {
  readonly questionLimit: number;
  readonly countedQuestions: number;
  readonly priorityLimit: number;
  readonly countedPriority: number;
  readonly allAskedWeekly: boolean;
  readonly generationsAllowed: number;
  readonly generationsUsed: number;
  /** Questions kept but not asked, because they did not fit the plan's limit. */
  readonly pausedQuestions: number;
}

export interface QuestionsResponse {
  readonly site: {
    readonly id: string;
    readonly name: string;
    readonly domain: string;
    readonly status: 'active' | 'paused' | 'removed';
    readonly marketLanguage: MonitoringMarketLanguage;
  };
  readonly access: {
    readonly state: 'active' | 'grace' | 'none';
    readonly reason: MonitoringAccessDenialReason | null;
  };
  readonly limits: QuestionLimitsView | null;
  readonly detectedNiche: NicheKey | null;
  readonly questions: readonly QuestionView[];
}

export type GenerationNotice =
  'ai-unavailable' | 'ai-unusable' | 'no-niche' | 'nothing-new' | 'limit-reached' | 'site-changed';

export interface GenerationResponse extends QuestionsResponse {
  readonly generation: {
    readonly source: 'ai' | 'templates' | 'none';
    readonly added: number;
    readonly notice: GenerationNotice | null;
  };
}

export type QuestionChange =
  | { readonly text: string }
  | { readonly isPriority: boolean }
  | { readonly status: 'active' | 'disabled' };

function questionsPath(siteId: string, suffix = ''): string {
  return `/monitoring/sites/${encodeURIComponent(siteId)}/questions${suffix}`;
}

function post<T>(path: string, body: unknown): Promise<T> {
  return apiRequest<T>(path, { method: 'POST', body: JSON.stringify(body) });
}

export function loadQuestions(siteId: string): Promise<QuestionsResponse> {
  return apiRequest<QuestionsResponse>(questionsPath(siteId));
}

export function addQuestion(siteId: string, text: string): Promise<QuestionsResponse> {
  return post<QuestionsResponse>(questionsPath(siteId), { text });
}

export function changeQuestion(
  siteId: string,
  questionId: string,
  change: QuestionChange,
): Promise<QuestionsResponse> {
  return apiRequest<QuestionsResponse>(
    questionsPath(siteId, `/${encodeURIComponent(questionId)}`),
    {
      method: 'PATCH',
      body: JSON.stringify(change),
    },
  );
}

export function generateQuestions(siteId: string): Promise<GenerationResponse> {
  return post<GenerationResponse>(questionsPath(siteId, '/generate'), {});
}

export function addTemplateQuestions(
  siteId: string,
  nicheKey: NicheKey | null,
): Promise<GenerationResponse> {
  return post<GenerationResponse>(
    questionsPath(siteId, '/templates'),
    nicheKey === null ? {} : { nicheKey },
  );
}
