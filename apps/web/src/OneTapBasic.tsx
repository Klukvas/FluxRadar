import type { Account, Scan, SiteProfile } from './api';
import type { AppModel } from './app-model';
import { ExpressBasicDialog } from './ExpressBasicDialog';
import type { Language } from './i18n';
import type { Plan } from './plan-modules';

export function canOneTapBasic({
  plan,
  scan,
  account,
  profile,
  pendingCheckout,
}: {
  plan: Plan;
  scan: Pick<Scan, 'plan' | 'profileId'>;
  account: Account | null;
  profile: SiteProfile | undefined;
  pendingCheckout: AppModel['pendingCheckout'];
}): boolean {
  return (
    plan === 'Basic' &&
    scan.plan === 'Free' &&
    account !== null &&
    account.internalFreeAccess !== true &&
    profile !== undefined &&
    profile.id === scan.profileId &&
    profile.scanConfig == null &&
    pendingCheckout === null
  );
}

export function OneTapBasic(props: {
  account: Account;
  profile: SiteProfile;
  language: Language;
  onClose: () => void;
  onOpenScanForm: () => void;
  startCheckout: AppModel['startCheckout'];
}) {
  return (
    <ExpressBasicDialog
      language={props.language}
      onClose={props.onClose}
      onOpenScanForm={props.onOpenScanForm}
      known={{
        account: props.account,
        profile: props.profile,
        onCheckoutStarted: (pending) => {
          props.onClose();
          props.startCheckout(pending);
        },
      }}
    />
  );
}
