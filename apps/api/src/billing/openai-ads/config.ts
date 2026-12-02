import { CREEM_RETURN_PATH, FRONTEND_ORIGIN_ENV } from '../creem/config.ts';

// OpenAI Ads conversion reporting, server to server.
//
// Optional in every environment: without both variables nothing is stored and
// nothing is sent, and the API says so once at startup. There is no "invalid"
// state on purpose — a half-set pair is not a checkout that fails, it is a
// measurement that is off, and the startup line names which half is missing.
// The key is a credential and never appears in a log or an error message.

export const OPENAI_ADS_ENV_VARS = {
  pixelId: 'OPENAI_ADS_PIXEL_ID',
  apiKey: 'OPENAI_ADS_CONVERSIONS_API_KEY',
} as const;

export interface OpenAiAdsConfig {
  readonly pixelId: string;
  readonly apiKey: string;
  /**
   * The page the conversion happened on, as OpenAI requires for a web event:
   * the web app's own checkout return page, built from FRONTEND_ORIGIN like
   * Creem's default return address.
   */
  readonly sourceUrl: string;
}

export type OpenAiAdsConfigResult =
  | { readonly state: 'configured'; readonly config: OpenAiAdsConfig }
  | { readonly state: 'not_configured'; readonly reason: string };

function trimmed(value: string | undefined): string | null {
  const result = value?.trim() ?? '';
  return result === '' ? null : result;
}

/** `<origin>/checkout/return`, or null when the origin is not an http(s) URL. */
function checkoutReturnUrl(origin: string | null): string | null {
  if (origin === null) return null;
  try {
    const url = new URL(origin);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return `${url.origin}${CREEM_RETURN_PATH}`;
  } catch {
    return null;
  }
}

export function readOpenAiAdsConfig(env: NodeJS.ProcessEnv = process.env): OpenAiAdsConfigResult {
  const pixelId = trimmed(env[OPENAI_ADS_ENV_VARS.pixelId]);
  const apiKey = trimmed(env[OPENAI_ADS_ENV_VARS.apiKey]);
  const missing = [
    ...(pixelId === null ? [OPENAI_ADS_ENV_VARS.pixelId] : []),
    ...(apiKey === null ? [OPENAI_ADS_ENV_VARS.apiKey] : []),
  ];
  if (pixelId === null || apiKey === null) {
    return { state: 'not_configured', reason: `${missing.join(' and ')} not set` };
  }
  const sourceUrl = checkoutReturnUrl(trimmed(env[FRONTEND_ORIGIN_ENV]));
  if (sourceUrl === null) {
    return {
      state: 'not_configured',
      reason: `${FRONTEND_ORIGIN_ENV} is not an http(s) origin, so there is no page to report`,
    };
  }
  return { state: 'configured', config: { pixelId, apiKey, sourceUrl } };
}
