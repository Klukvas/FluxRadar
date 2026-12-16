import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Window } from './components';
import { scanProspect, type ProspectResult } from './admin-prospect-scan';
import { AdminProspectResult } from './AdminProspectResult';
import { egressLocationLabel, useLaunchConfig } from './egress-location';

/**
 * Accepts what the owner pastes — a bare domain or a full page URL — and sends
 * its https origin, the only form the route takes; anything else is left as
 * typed so the API's own validation message explains it.
 */
function prospectOrigin(typed: string): string {
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
  try {
    const url = new URL(candidate);
    return url.protocol === 'https:' ? url.origin : typed;
  } catch {
    return typed;
  }
}

/** The owner's form for scanning a prospect's homepage before writing to them. */
export function AdminProspectScan() {
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ProspectResult | null>(null);
  // The same live list the launch screen offers: a location whose proxy is
  // down right now is not listed, and the server re-checks the one sent.
  const launchConfig = useLaunchConfig();
  const locations =
    launchConfig.status === 'ready' && launchConfig.egress.mode === 'proxy'
      ? launchConfig.egress.locations
      : [];
  useEffect(() => () => active.current?.abort(), []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current) return;
    const fields = new FormData(event.currentTarget);
    const brand = String(fields.get('brand')).trim();
    const language = fields.get('language');
    const egressLocation = String(fields.get('egress') ?? '');
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const data = await scanProspect(
        {
          url: prospectOrigin(String(fields.get('url')).trim()),
          ...(brand && { brand }),
          aiLanguage: language === 'ru' || language === 'uk' ? language : 'en',
          ...(egressLocation && { egressLocation }),
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setResult(data);
      if (!data) setError('Prospect scan unavailable.');
    } catch (caught) {
      if (!controller.signal.aborted)
        setError(caught instanceof Error ? caught.message : 'Prospect scan failed.');
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <Window title="Prospect scan">
      <form className="admin-stats__prospect-form" onSubmit={submit}>
        <label>
          Homepage URL
          <input name="url" type="text" required placeholder="example.com" />
        </label>
        <label>
          Brand (optional)
          <input name="brand" maxLength={120} />
        </label>
        <label>
          AI language
          <select name="language" defaultValue="en">
            <option value="en">English</option>
            <option value="uk">Українська</option>
            <option value="ru">Русский</option>
          </select>
        </label>
        {locations.length > 0 && (
          <label>
            Check from
            <select name="egress" defaultValue="">
              <option value="">Automatic (suggested for the site)</option>
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {egressLocationLabel(location, 'en')}
                </option>
              ))}
            </select>
          </label>
        )}
        <p className="muted">
          Running this scan sends the homepage to Anthropic under your own consent.
        </p>
        <button className="button" type="submit" disabled={busy}>
          Run
        </button>
      </form>
      <p role="status">
        {busy
          ? 'Scanning the homepage and checking the AI answer. This can take up to 4 minutes.'
          : error}
      </p>
      {result && <AdminProspectResult result={result} />}
    </Window>
  );
}
