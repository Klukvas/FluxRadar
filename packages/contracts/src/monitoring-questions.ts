// Tracked questions: the set a site is asked about every week.
//
// Questions stay the same from week to week, because that is what makes a trend
// mean something. Editing one therefore never rewrites it: the old question is
// disabled (its history stays) and a new one takes its place.

import { z } from 'zod';

import {
  MONITORED_SITE_STATUSES,
  MONITORING_ACCESS_DENIAL_REASONS,
  MONITORING_ACCESS_STATES,
  MONITORING_MARKET_LANGUAGES,
} from './monitoring-sites.js';

export const MONITORED_QUESTION_STATUSES = ['active', 'disabled', 'paused'] as const;
export type MonitoredQuestionStatus = (typeof MONITORED_QUESTION_STATUSES)[number];

export const MONITORED_QUESTION_SOURCES = ['generated', 'template', 'custom'] as const;
export type MonitoredQuestionSource = (typeof MONITORED_QUESTION_SOURCES)[number];

/** The niches that have ready-made question templates. */
export const MONITORING_NICHE_KEYS = [
  'dentistry',
  'lawyers',
  'real-estate',
  'online-store',
  'beauty-salon',
  'car-service',
] as const;
export type MonitoringNicheKey = (typeof MONITORING_NICHE_KEYS)[number];

export const QUESTION_TEXT_MIN_LENGTH = 6;
export const QUESTION_TEXT_MAX_LENGTH = 300;
/** Service-month cap on AI generations per site (the cost model prices exactly this many). */
export const QUESTION_GENERATIONS_PER_SERVICE_MONTH = 2;

// eslint-disable-next-line no-control-regex -- the point is to refuse control characters
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;
/** Zero-width and direction-override characters: invisible, so two texts that look alike would differ. */
const INVISIBLE_FORMAT_CHARACTERS = /\p{Cf}/u;
const LETTER = /\p{L}/u;

/** A question as the customer types it: whitespace collapsed, no control or invisible characters, some letters. */
export const questionTextSchema = z
  .string()
  .transform((value) => value.replace(/\s+/g, ' ').trim())
  .pipe(
    z
      .string()
      .min(QUESTION_TEXT_MIN_LENGTH)
      .max(QUESTION_TEXT_MAX_LENGTH)
      .refine((value) => !CONTROL_CHARACTERS.test(value), 'must not contain control characters')
      .refine(
        (value) => !INVISIBLE_FORMAT_CHARACTERS.test(value),
        'must not contain invisible characters',
      )
      .refine((value) => LETTER.test(value), 'must contain letters'),
  );

export const createQuestionInputSchema = z.strictObject({ text: questionTextSchema });
export type CreateQuestionInput = z.infer<typeof createQuestionInputSchema>;

/** One change at a time: new wording (an edit), the priority mark, or on/off. */
export const updateQuestionInputSchema = z
  .strictObject({
    text: questionTextSchema.optional(),
    isPriority: z.boolean().optional(),
    status: z.enum(['active', 'disabled']).optional(),
  })
  .refine(
    (value) =>
      [value.text, value.isPriority, value.status].filter((part) => part !== undefined).length ===
      1,
    'send exactly one of text, isPriority, status',
  );
export type UpdateQuestionInput = z.infer<typeof updateQuestionInputSchema>;

export const generateQuestionsInputSchema = z.strictObject({});

export const applyTemplatesInputSchema = z.strictObject({
  nicheKey: z.enum(MONITORING_NICHE_KEYS).optional(),
});
export type ApplyTemplatesInput = z.infer<typeof applyTemplatesInputSchema>;

export const monitoredQuestionViewSchema = z.object({
  id: z.string(),
  text: z.string(),
  language: z.enum(MONITORING_MARKET_LANGUAGES),
  source: z.enum(MONITORED_QUESTION_SOURCES),
  templateKey: z.string().nullable(),
  status: z.enum(MONITORED_QUESTION_STATUSES),
  isPriority: z.boolean(),
  priorityRank: z.number().int(),
  createdAt: z.string(),
  disabledAt: z.string().nullable(),
});
export type MonitoredQuestionView = z.infer<typeof monitoredQuestionViewSchema>;

export const questionLimitsViewSchema = z.object({
  /** Active questions of active sites, across the account, against the plan's limit. */
  questionLimit: z.number().int(),
  countedQuestions: z.number().int(),
  /** Questions asked every week on the larger plans; marking more than this is refused. */
  priorityLimit: z.number().int(),
  countedPriority: z.number().int(),
  /** True when every counted question is asked weekly, so a priority mark changes nothing. */
  allAskedWeekly: z.boolean(),
  generationsAllowed: z.number().int(),
  generationsUsed: z.number().int(),
  /** This site's questions kept but not asked, because they did not fit the plan's limit. */
  pausedQuestions: z.number().int(),
});
export type QuestionLimitsView = z.infer<typeof questionLimitsViewSchema>;

export const monitoringQuestionsResponseSchema = z.object({
  site: z.object({
    id: z.string(),
    name: z.string(),
    domain: z.string(),
    status: z.enum(MONITORED_SITE_STATUSES),
    marketLanguage: z.enum(MONITORING_MARKET_LANGUAGES),
  }),
  access: z.object({
    state: z.enum(MONITORING_ACCESS_STATES),
    reason: z.enum(MONITORING_ACCESS_DENIAL_REASONS).nullable(),
  }),
  limits: questionLimitsViewSchema.nullable(),
  /** The niche read from the site profile, when it names one of the template niches. */
  detectedNiche: z.enum(MONITORING_NICHE_KEYS).nullable(),
  questions: z.array(monitoredQuestionViewSchema),
});
export type MonitoringQuestionsResponse = z.infer<typeof monitoringQuestionsResponseSchema>;

/** Why a generation request added fewer questions than asked, or none. */
export const QUESTION_GENERATION_NOTICES = [
  /** No call was made or it was refused before it cost anything: the generation is not used. */
  'ai-unavailable',
  /** The call may have been billed but gave nothing usable: the generation counts as used. */
  'ai-unusable',
  'no-niche',
  'nothing-new',
  /** The plan's question limit filled while the model was answering. */
  'limit-reached',
  /** The site was switched off or the subscription ended while the model was answering. */
  'site-changed',
] as const;
export type QuestionGenerationNotice = (typeof QUESTION_GENERATION_NOTICES)[number];

export const questionGenerationResponseSchema = monitoringQuestionsResponseSchema.extend({
  generation: z.object({
    source: z.enum(['ai', 'templates', 'none']),
    added: z.number().int(),
    notice: z.enum(QUESTION_GENERATION_NOTICES).nullable(),
  }),
});
export type QuestionGenerationResponse = z.infer<typeof questionGenerationResponseSchema>;
