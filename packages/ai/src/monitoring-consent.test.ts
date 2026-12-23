import { describe, expect, it } from 'vitest';

import { ACCEPTED_AI_PROCESSING_NOTICE_VERSIONS, ensureConsent } from './consent.js';
import { ConsentMissingError } from './errors.js';
import {
  CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
  MONITORING_CONSENT_POLICY,
  MONITORING_PROCESSING_NOTICE_VERSIONS,
  grantScanAiConsent,
  monitoringAiConsent,
  monitoringConsentScanId,
} from './monitoring-consent.js';

const STORED = {
  providers: ['openai', 'perplexity', 'google', 'anthropic'],
  noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
};

describe('monitoring consent', () => {
  it('shares no notice version with paid scans', () => {
    const shared = MONITORING_PROCESSING_NOTICE_VERSIONS.filter((version) =>
      ACCEPTED_AI_PROCESSING_NOTICE_VERSIONS.includes(version),
    );
    expect(shared).toEqual([]);
  });

  it('builds the run consent under the synthetic scan id', () => {
    const consent = monitoringAiConsent('run-1', STORED);
    expect(consent).toEqual({
      scanId: 'mon:run-1',
      providers: ['anthropic', 'openai', 'google', 'perplexity'],
      noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
    });
    expect(monitoringConsentScanId('run-1')).toBe('mon:run-1');
  });

  it('authorises every named assistant under the monitoring policy', () => {
    const consent = monitoringAiConsent('run-1', STORED);
    for (const provider of ['anthropic', 'openai', 'google', 'perplexity'] as const) {
      expect(() => ensureConsent(consent, provider, MONITORING_CONSENT_POLICY)).not.toThrow();
    }
  });

  it('refuses a monitoring consent under the default scan policy', () => {
    const consent = monitoringAiConsent('run-1', STORED);
    expect(() => ensureConsent(consent, 'openai')).toThrow(ConsentMissingError);
  });

  it('returns no consent for a notice this release does not honour', () => {
    expect(monitoringAiConsent('run-1', { ...STORED, noticeVersion: 'monitoring-v0' })).toBeNull();
    expect(
      monitoringAiConsent('run-1', { ...STORED, noticeVersion: 'core-ai-processing-notice-v6' }),
    ).toBeNull();
  });

  it('ignores provider names it does not know', () => {
    const consent = monitoringAiConsent('run-1', { ...STORED, providers: ['openai', 'bogus'] });
    expect(consent?.providers).toEqual(['openai']);
  });
});

describe('grant scan consent', () => {
  it('derives a scan-notice consent for the default providers only', () => {
    const consent = grantScanAiConsent('scan-9', STORED);
    expect(consent?.scanId).toBe('scan-9');
    expect(consent?.providers).toEqual(['anthropic', 'openai']);
    expect(() => ensureConsent(consent, 'openai')).not.toThrow();
    expect(() => ensureConsent(consent, 'google')).toThrow(ConsentMissingError);
    expect(() => ensureConsent(consent, 'perplexity')).toThrow(ConsentMissingError);
  });

  it('derives nothing from a monitoring notice that is not honoured', () => {
    expect(grantScanAiConsent('scan-9', { ...STORED, noticeVersion: 'monitoring-v0' })).toBeNull();
  });

  it('derives nothing when the customer named no default provider', () => {
    expect(grantScanAiConsent('scan-9', { ...STORED, providers: ['google'] })).toBeNull();
  });
});
