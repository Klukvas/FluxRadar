import type { AppModel } from './app-model';
import { DesktopScreen } from './DesktopScreen';
import { IntegrationsScreen } from './Integrations';
import { ReportsScreen } from './Reports';

/** The owner's saved sites: where they add one, and start a scan or a report from it. */
export function DesktopRoute({ app }: { readonly app: AppModel }) {
  const { account, language, navigate, openScanById, retryScan, setError, setNotice } = app;
  const { profiles, setProfiles, setNewScanPlan, setReportsProfile, setSelectedProfile } = app;
  const { profilesFailed, reloadProfiles, tourOpen, setTourOpen } = app;
  // A failed read is shown by the list itself (kept, with a retry), so the
  // screen's own save and delete flows carry on rather than report an error.
  const refreshProfiles = async (): Promise<void> => {
    await reloadProfiles();
  };
  return (
    <DesktopScreen
      profiles={profiles}
      profilesFailed={profilesFailed}
      onRetryProfiles={refreshProfiles}
      initialDomain={new URLSearchParams(window.location.search).get('add')}
      // Null until the session has been read: the half-written profile the
      // browser kept belongs to one account and is restored for no other.
      accountId={account?.accountId ?? null}
      onOpenIntegrations={() => navigate('integrations')}
      onOpenScan={(scanId) => void openScanById(scanId)}
      onRetryScan={retryScan}
      onNotice={setNotice}
      tourActive={tourOpen}
      onRefresh={refreshProfiles}
      onProfileDeleted={(deleted) => {
        // Gone at once, so a refresh that then fails cannot show it again.
        setProfiles((current) => current.filter((profile) => profile.id !== deleted.id));
        // A deleted site must not stay the target of a new scan or the open report list.
        setSelectedProfile((current) => (current?.id === deleted.id ? null : current));
        setReportsProfile((current) => (current?.id === deleted.id ? null : current));
      }}
      onSelectProfile={(profile) => {
        setSelectedProfile(profile);
        setReportsProfile(profile);
        navigate('reports');
      }}
      onNewScan={(profile, plan) => {
        // A site just saved may be missing from a list whose refresh failed;
        // without it the scan form would fall back to the first site.
        setProfiles((current) =>
          current.some((listed) => listed.id === profile.id) ? current : [...current, profile],
        );
        setSelectedProfile(profile);
        // A row that names a plan chooses it; a row that does not leaves the
        // plan the owner has already chosen standing. Clearing it here was the
        // last step that dropped a choice made on a pricing card: an account
        // with no sites has to make one first, and the way back to the form is
        // the new site's own "New scan".
        if (plan !== undefined) setNewScanPlan(plan);
        navigate('new-scan');
      }}
      onError={setError}
      onOnboarding={() => {
        setTourOpen(true);
        navigate('desktop');
      }}
      language={language}
    />
  );
}

/** The reports list, for one site or for the whole account. */
export function ReportsRoute({ app }: { readonly app: AppModel }) {
  const { language, navigate, openReport, reportsProfile, setNewScanPlan, setReportsProfile } = app;
  const { setSelectedProfile } = app;
  return (
    <ReportsScreen
      language={language}
      profile={reportsProfile}
      onOpenScan={openReport}
      onNewScan={() => {
        // A site's report list starts a scan of that site, not of whichever
        // site was selected last.
        if (reportsProfile !== null) setSelectedProfile(reportsProfile);
        setNewScanPlan(null);
        navigate('new-scan');
      }}
      onShowAll={() => {
        setReportsProfile(null);
        navigate('reports');
      }}
    />
  );
}

/** The connections to Google data for each saved site. */
export function IntegrationsRoute({ app }: { readonly app: AppModel }) {
  const { language, navigate, profiles, reloadProfiles, setError } = app;
  return (
    <IntegrationsScreen
      profiles={profiles}
      language={language}
      onClose={() => navigate('desktop')}
      onAddProfile={() => navigate('desktop')}
      onProfilesChanged={async () => {
        // The Google panels catch a rejection to show their own error.
        if ((await reloadProfiles()) === null) throw new Error('Sites could not be refreshed');
      }}
      onError={setError}
    />
  );
}
