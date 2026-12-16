import { useEffect, useRef, useState } from 'react';
import { ApiRequestError } from './api';
import { Button, Window } from './components';
import { freeCheckLinkCopy, requestFreeCheckLink } from './free-check-link';
import { copy, type Language } from './i18n';
import { normalizeSiteAddress } from './site-address-input';

export function FreeCheckLinkForm(props: {
  language: Language;
  site: string | null;
  error: string | null;
  onRegister: ((site: string | null) => void) | undefined;
  onBasic: () => void;
  onClose: () => void;
}) {
  const t = freeCheckLinkCopy[props.language];
  const [site, setSite] = useState(props.site ?? '');
  const [email, setEmail] = useState('');
  const [inbox, setInbox] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (inbox) heading.current?.focus();
  }, [inbox]);
  const [busy, setBusy] = useState(false);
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
    const parsed = normalizeSiteAddress(site);
    if (!parsed.ok) {
      setError(t.invalid);
      return;
    }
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
    } finally {
      setBusy(false);
    }
  }
  const parsed = normalizeSiteAddress(site);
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
            {props.onRegister && (
              <Button onClick={() => props.onRegister?.(parsed.ok ? parsed.origin : null)}>
                {copy[props.language].home.createAccount}
              </Button>
            )}
          </form>
        )}
        {error && <p role="alert">{error}</p>}
        {claimed && (
          <Button onClick={props.onBasic}>{copy[props.language].pricing.chooseBasic}</Button>
        )}
      </div>
    </Window>
  );
}
