import { useEffect, useRef, useState } from 'react';
import { ApiRequestError } from './api';
import { Button, Window } from './components';
import { freeCheckLinkCopy, requestFreeCheckLink, submitFreeCheckSite } from './free-check-link';
import { trackUpgradeClicked } from './funnel-analytics';
import { copy, type Language } from './i18n';
import { normalizeSiteAddress } from './site-address-input';
import { useDialogHandoff } from './use-form-dialog';

export function FreeCheckLinkForm(props: {
  language: Language;
  signedIn?: boolean;
  site: string | null;
  error: string | null;
  onBasic: () => void;
  onClose: () => void;
}) {
  const t = freeCheckLinkCopy[props.language];
  const [site, setSite] = useState(props.site ?? '');
  // A prefilled site was already submitted. Keep retries local to this dialog.
  const requestedOrigin = useRef(props.site);
  const [email, setEmail] = useState('');
  const emailInput = useRef<HTMLInputElement>(null);
  const [inbox, setInbox] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (inbox) heading.current?.focus();
  }, [inbox]);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const openBasic = useDialogHandoff(() => {
    trackUpgradeClicked('Basic', 'free_check_domain_used');
    props.onBasic();
  });
  const [sentTo, setSentTo] = useState('');
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState(props.error);
  const [claimed, setClaimed] = useState(false);
  useEffect(() => {
    if (seconds === 0) return;
    const timer = window.setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds]);
  async function send() {
    if (sending.current) return;
    sending.current = true;
    const parsed = inbox
      ? normalizeSiteAddress(site)
      : submitFreeCheckSite(site, props.signedIn ?? false, requestedOrigin.current);
    if (!parsed.ok) {
      sending.current = false;
      setError(t.invalid);
      return;
    }
    if (!inbox) requestedOrigin.current = parsed.origin;
    const address = inbox ? sentTo : email.trim().toLowerCase();
    setBusy(true);
    setError(null);
    setClaimed(false);
    try {
      await requestFreeCheckLink(address, parsed.origin, props.language);
      setSentTo(address);
      setInbox(true);
      setSeconds(60);
    } catch (caught) {
      const used = caught instanceof ApiRequestError && caught.code === 'FREE_CHECK_DOMAIN_USED';
      setClaimed(used);
      setError(used ? t.claimed : t.failed);
      // Disabling the submit button can leave keyboard focus on the document body.
      emailInput.current?.focus();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  return (
    <Window
      title="FluxRadar"
      className="window--dialog"
      onClose={props.onClose}
      closeLabel={t.close}
    >
      <div className="stack">
        <h2 ref={heading} tabIndex={-1} id="auth-title">
          {inbox ? t.inbox : t.send}
        </h2>
        {inbox ? (
          <>
            <p role="status">{t.instruction.replace('{email}', () => sentTo)}</p>
            <Button disabled={busy || seconds > 0} onClick={() => void send()}>
              {busy ? t.sending : t.resend}
              {seconds > 0 ? ` (${seconds})` : ''}
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                setInbox(false);
                setError(null);
              }}
            >
              {t.change}
            </Button>
          </>
        ) : (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <p>{t.lead}</p>
            {props.site ? (
              <p>{props.site}</p>
            ) : (
              <label className="field">
                {t.site}
                <input
                  className="control"
                  required
                  autoComplete="url"
                  value={site}
                  onChange={(event) => setSite(event.target.value)}
                />
              </label>
            )}
            <label className="field">
              Email
              <input
                ref={emailInput}
                className="control"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <Button
              type="submit"
              variant="primary"
              disabled={busy || (seconds > 0 && sentTo === email.trim().toLowerCase())}
            >
              {busy ? t.sending : t.send}
            </Button>
          </form>
        )}
        {error && <p role="alert">{error}</p>}
        {claimed && <Button onClick={openBasic}>{copy[props.language].pricing.chooseBasic}</Button>}
      </div>
    </Window>
  );
}
