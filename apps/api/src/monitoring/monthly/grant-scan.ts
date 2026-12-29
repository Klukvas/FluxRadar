// Creates the full scan a monthly grant pays for.
//
// Modelled on billing/internal-checkout.ts: a scan with no purchase behind it, its job, and
// the consent it was asked under, written in one transaction. What differs is what makes it
// safe: the scan carries the grant's marker (so "no purchase" never reads as "free"), it is
// bound to the account and the site profile explicitly, and the grant moves from `granted`
// to `scan-created` in the same transaction, so two workers can never make two scans.
//
// This is never the Free path. A plan outside Basic and Complete is refused, no
// `freeCheckUsedAt` is set and no `FreeCheckClaim` is written.

import { RULESET_VERSION } from '@fluxradar/contracts';
import type { AiConsent } from '@fluxradar/ai';
import type { MonthlyScanGrant, PrismaClient } from '@prisma/client';

import { JOB_TYPES } from '../../billing/constants.ts';
import { captureExecutionConfig, lockOwnProfile } from '../../profiles/execution-config.ts';
import type { LaunchEgress } from '../../scans/launch-egress.ts';
import { assertGrantScanPlan, grantScanAiLanguage, grantScanScope } from './grant-capabilities.ts';

export interface CreateGrantScanParams {
  readonly prisma: PrismaClient;
  readonly grant: Pick<MonthlyScanGrant, 'id' | 'accountId' | 'plan'>;
  /** The site profile of the monitored site the grant belongs to. */
  readonly siteProfileId: string;
  readonly marketLanguage: Parameters<typeof grantScanAiLanguage>[0];
  /** The default egress location, checked for this launch (scans/launch-egress.ts). */
  readonly egress: LaunchEgress;
  /** Builds the consent the scan is asked under, from the new scan's id. */
  readonly consentFor: (scanId: string) => AiConsent;
  readonly now: Date;
}

export type CreateGrantScanResult =
  | { readonly kind: 'created'; readonly scanId: string }
  /** Another worker made the scan first: the grant is no longer `granted`. */
  | { readonly kind: 'lost' };

/** Thrown inside the transaction to roll it back when the compare-and-set was lost. */
class GrantAlreadyClaimed extends Error {}

export async function createGrantScan(
  params: CreateGrantScanParams,
): Promise<CreateGrantScanResult> {
  const { prisma, grant, now } = params;
  const plan = assertGrantScanPlan(grant.plan);
  const scope = grantScanScope(params.egress);
  try {
    return await prisma.$transaction(async (tx) => {
      const profile = await lockOwnProfile(tx, grant.accountId, params.siteProfileId);
      const scan = await tx.scan.create({
        data: {
          purchaseId: null,
          monitoringGrantKey: grant.id,
          accountId: grant.accountId,
          siteProfileId: profile.id,
          plan,
          domain: profile.domain,
          status: 'Pending',
          scopeJson: JSON.stringify(scope),
          profileConfigVersion: profile.scanConfigVersion,
          executionConfigJson: JSON.stringify(
            captureExecutionConfig(
              profile,
              plan,
              scope,
              grantScanAiLanguage(params.marketLanguage),
            ),
          ),
          rulesetVersion: RULESET_VERSION,
          createdAt: now,
        },
      });
      await tx.job.create({
        data: { scanId: scan.id, type: JOB_TYPES.scan, status: 'Pending', createdAt: now },
      });
      const consent = params.consentFor(scan.id);
      await tx.aiConsent.create({
        data: {
          accountId: grant.accountId,
          scanId: scan.id,
          providersJson: JSON.stringify(consent.providers),
          noticeVersion: consent.noticeVersion,
        },
      });
      const { count } = await tx.monthlyScanGrant.updateMany({
        where: { id: grant.id, status: 'granted', scanId: null },
        data: { status: 'scan-created', scanId: scan.id },
      });
      if (count !== 1) throw new GrantAlreadyClaimed();
      return { kind: 'created' as const, scanId: scan.id };
    });
  } catch (error) {
    if (error instanceof GrantAlreadyClaimed) return { kind: 'lost' };
    throw error;
  }
}
