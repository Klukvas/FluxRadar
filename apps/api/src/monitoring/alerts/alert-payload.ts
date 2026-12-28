// Reads what an alert episode stored in `Alert.payloadJson`. The column is free text, so every
// field is read defensively: a row written by an older or a hand-edited build never breaks a
// list or an email, it just reads as the least it can say.
//
// The writer is the health package's `alerts.ts`; this file only reads, so the two do not share
// code and can change one at a time as long as the keys stay (Interface E).

import { z } from 'zod';

import { plainText } from '../../email/monitoring-alert-email.ts';

const MAX_METRICS = 8;
const MAX_METRIC_TEXT = 120;
const MAX_DOMAIN = 100;

const metricSchema = z.object({
  name: z.string().min(1).max(40),
  value: z.union([z.number().finite(), z.string()]),
});

const payloadSchema = z.object({
  domain: z.string().optional(),
  healthRunId: z.string().min(1).optional(),
  notify: z.boolean().optional(),
  returned: z.boolean().optional(),
  appPath: z.string().optional(),
  retired: z.boolean().optional(),
  metric: z.array(z.unknown()).optional(),
  egressLocation: z.string().optional().catch(undefined),
});

export interface ReadAlertPayload {
  readonly domain: string;
  /** The health run that opened the episode; null for a row that never named one. */
  readonly healthRunId: string | null;
  /** Whether the episode won a daily-cap marker, so it may be sent. Absent reads as held back. */
  readonly notify: boolean;
  readonly returned: boolean;
  /** The episode was closed without a passing re-check (see `AlertView.retired`). */
  readonly retired: boolean;
  readonly appPath: string | null;
  readonly metric: readonly { readonly name: string; readonly value: number | string }[];
}

const EMPTY: ReadAlertPayload = {
  domain: '',
  healthRunId: null,
  notify: false,
  returned: false,
  retired: false,
  appPath: null,
  metric: [],
};

export function readAlertPayload(json: string): ReadAlertPayload {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return EMPTY;
  }
  const parsed = payloadSchema.safeParse(raw);
  if (!parsed.success) return EMPTY;
  const { data } = parsed;
  const metric = (data.metric ?? [])
    .flatMap((entry) => {
      const one = metricSchema.safeParse(entry);
      return one.success ? [one.data] : [];
    })
    .slice(0, MAX_METRICS)
    .map(({ name, value }) => ({
      name,
      value: typeof value === 'string' ? plainText(value, MAX_METRIC_TEXT) : value,
    }));
  // Stored beside the metrics, read with them: every surface words an alert from its metrics.
  const measuredFrom = plainText(data.egressLocation ?? '', MAX_METRIC_TEXT);
  return {
    domain: plainText(data.domain ?? '', MAX_DOMAIN),
    healthRunId: data.healthRunId ?? null,
    notify: data.notify === true,
    returned: data.returned === true,
    retired: data.retired === true,
    appPath: data.appPath ?? null,
    metric:
      measuredFrom === '' ? metric : [...metric, { name: 'egressLocation', value: measuredFrom }],
  };
}
