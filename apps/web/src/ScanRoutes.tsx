import { useRef, useState } from 'react';
import { ReportUpgradeLock } from './use-report-upgrade';

import { canOneTapBasic, OneTapBasic } from './OneTapBasic';
import { AlertDialog } from './components';
import type { Account, SiteProfile } from './api';
import { planLanguageFromSearch } from './plan-language';
import type { AppModel } from './app-model';
import { CheckoutPending, type PendingCheckout } from './Checkout';
import { copy } from './i18n';
import { NewScanScreen } from './NewScanScreen';
import { PrintReport } from './PrintReport';
import { reportLanguage } from './report-language';
import { IssuesScreen } from './Issues';
import { ResultsScreen } from './Report';
import { ScanScreen } from './ScanProgress';

/** The window that waits for the provider to confirm a payment made in another tab. */
export function CheckoutRoute({
  app,
  pendingCheckout,
}: {
  readonly app: AppModel;
  readonly pendingCheckout: PendingCheckout;
}) {
  const { dismissCheckout, endCheckout, language, onScanCreated, setError, setNotice } = app;
  return (
    <CheckoutPending
      language={language}
      checkout={pendingCheckout}
      onConfirmed={(scan) => {
        endCheckout();
        onScanCreated(scan);
      }}
      onCancel={dismissCheckout}
      onError={setError}
      onNotFound={() => {
        // Dropped from storage as well as from the screen: a reload would
        // otherwise put the same unknown checkout back in front of the buyer.
        endCheckout();
        setNotice(copy[language].checkout.notFound);
      }}
    />
  );
}

/** The scan form, opened on the site and the plan the owner picked. */
export function NewScanRoute({
  app,
  account,
}: {
  readonly app: AppModel;
  readonly account: Account;
}) {
  const { language, navigate, newScanPlan, onScanCreated, setError, startCheckout } = app;
  const { openProfileCreation, profiles, rememberScanProfile, selectedProfile } = app;
  const { profilesFailed, reloadProfiles } = app;
  const refreshProfiles = async (): Promise<void> => {
    await reloadProfiles();
  };
  return (
    <NewScanScreen
      profiles={profiles}
      selectedProfile={selectedProfile}
      accountId={account.accountId}
      internalFreeAccess={account.internalFreeAccess === true}
      freeCheckUsed={account.freeCheckUsed === true}
      language={language}
      onCreated={onScanCreated}
      initialPlan={newScanPlan}
      onCheckoutStarted={startCheckout}
      // The site goes in the address (`/scan?profile=…`), so a reload reopens
      // the form on it; making the first site stays inside the app, so the plan
      // picked on a pricing card is not lost to a page load.
      onTargetChange={rememberScanProfile}
      onCreateProfile={openProfileCreation}
      onProfilesChanged={refreshProfiles}
      // A list that could not be read is not an account with no sites: the form
      // says so and offers a retry instead of "create your first site".
      profilesFailed={profilesFailed}
      onRetryProfiles={refreshProfiles}
      onClose={() => navigate('desktop')}
      onError={setError}
    />
  );
}

/** A running scan's progress window. */
export function ScanRoute({ app }: { readonly app: AppModel }) {
  const { freeAiAskScanId, language, navigate, selectedScan, setError, setSelectedScan } = app;
  return (
    <ScanScreen
      scan={selectedScan}
      language={language}
      askFreeAi={selectedScan !== null && selectedScan.id === freeAiAskScanId}
      onUpdate={setSelectedScan}
      onDone={() => (selectedScan ? navigate('results', selectedScan.id) : navigate('reports'))}
      onReports={() => navigate('reports')}
      onError={setError}
    />
  );
}

/** A finished scan's report. */
export function ResultsRoute({ app }: { readonly app: AppModel }) {
  const { language, navigate, openScanById, profiles, retryScan, selectedScan, setError } = app;
  const { setIssueRuleFilter, setNewScanPlan, setSelectedProfile, updateSelectedScan } = app;
  const [basicProfile, setBasicProfile] = useState<SiteProfile | null>(null);
  const upgrading = useRef(false);
  return (
    <ReportUpgradeLock.Provider value={upgrading}>
      <ResultsScreen
        scan={selectedScan}
        language={language}
        onScan={updateSelectedScan}
        onIssues={() => {
          setIssueRuleFilter(null);
          if (selectedScan) navigate('issues', selectedScan.id);
          else navigate('reports');
        }}
        onOpenProblem={(ruleId) => {
          setIssueRuleFilter(ruleId);
          if (selectedScan) navigate('issues', selectedScan.id);
        }}
        onUpgrade={(scan, plan) => {
          const profile = profiles.find((candidate) => candidate.id === scan.profileId);
          if (profile) setSelectedProfile(profile);
          setNewScanPlan(plan);
          if (
            canOneTapBasic({
              plan,
              scan,
              account: app.account,
              profile,
              pendingCheckout: app.pendingCheckout,
            })
          ) {
            setBasicProfile(profile ?? null);
            return;
          }
          navigate('new-scan');
        }}
        onPrint={(scan) => navigate('print', scan.id)}
        onOpenScan={(scanId) => void openScanById(scanId)}
        targetLanguages={
          profiles.find((profile) => profile.id === selectedScan?.profileId)?.targetLanguages
        }
        onRetry={(scan) => retryScan(scan.id)}
        onReports={() => navigate('reports')}
        onError={setError}
      />
      {basicProfile && app.account && (
        <OneTapBasic
          account={app.account}
          profile={basicProfile}
          language={language}
          onClose={() => {
            upgrading.current = false;
            setBasicProfile(null);
          }}
          onOpenScanForm={() => {
            setBasicProfile(null);
            navigate('new-scan');
          }}
          startCheckout={app.startCheckout}
        />
      )}
    </ReportUpgradeLock.Provider>
  );
}

/** The Issue Center for the open report, on the problem the owner came for. */
export function IssuesRoute({ app }: { readonly app: AppModel }) {
  const { issueRuleFilter, language, selectedScan, setError, setNotice } = app;
  return (
    <IssuesScreen
      scan={selectedScan}
      language={language}
      initialRuleId={issueRuleFilter}
      onError={setError}
      onNotice={setNotice}
    />
  );
}

/** The client report on its own page, with the alert over it when something fails. */
export function PrintRoute({
  app,
  printScanId,
}: {
  readonly app: AppModel;
  readonly printScanId: string;
}) {
  const { error, language, navigate, setError } = app;
  return (
    <>
      {error ? (
        <AlertDialog message={error} language={language} floating onClose={() => setError(null)} />
      ) : null}
      <PrintReport
        scanId={printScanId}
        language={language}
        planLanguage={planLanguageFromSearch(window.location.search) ?? reportLanguage(language)}
        onBack={() => navigate('results', printScanId)}
        onError={setError}
      />
    </>
  );
}
