import { useState } from 'react';
import { formatProspectResult, type ProspectResult } from './admin-prospect-scan';

/** One prospect scan's evidence, with copy buttons for each piece and for the whole record. */
export function AdminProspectResult({ result }: { result: ProspectResult }) {
  const [notice, setNotice] = useState('');
  const { homepage, findings, geo } = result;
  const details = JSON.stringify(result, null, 2);
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice('Copied.');
    } catch {
      setNotice('Clipboard unavailable. Select the text to copy it.');
    }
  }
  return (
    <section className="admin-stats__prospect-result" aria-label="Prospect scan result">
      <h3>{result.brand}</h3>
      <p>
        {result.origin} · {result.finishedAt}
      </p>
      <p>
        {homepage.read ? 'Homepage read' : `Homepage unreadable (${homepage.reason ?? 'unknown'})`}
        {homepage.httpStatus === null ? '' : ` · HTTP ${homepage.httpStatus}`}
        {homepage.finalUrl === null ? '' : ` · ${homepage.finalUrl}`}
      </p>
      <h4>Homepage findings</h4>
      {homepage.read && !findings.length && <p>No findings.</p>}
      {findings.map((item, index) => (
        <article key={`${item.ruleId}:${item.targetUrl}:${index}`}>
          <h5>
            {item.title} · {item.ruleId}
          </h5>
          <p>
            {item.severity ?? 'informational'} · {item.targetUrl}
          </p>
          <pre>{item.evidenceExcerpt}</pre>
          <p>{item.recommendation}</p>
          <button type="button" className="button" onClick={() => void copy(item.evidenceExcerpt)}>
            Copy evidence
          </button>
        </article>
      ))}
      <h4>GEO answer</h4>
      {geo.kind === 'asked' ? (
        <>
          <p>{geo.question}</p>
          <p>
            {geo.provider} · {geo.modelId} · {geo.createdAt}
          </p>
          <pre>{geo.answerText}</pre>
          <button type="button" className="button" onClick={() => void copy(geo.answerText)}>
            Copy answer
          </button>
          <details>
            <summary>Exact prompt</summary>
            <pre>{geo.promptText}</pre>
            <button type="button" className="button" onClick={() => void copy(geo.promptText)}>
              Copy prompt
            </button>
          </details>
        </>
      ) : (
        <p>
          {geo.kind} · {geo.statusReason ?? geo.status}
        </p>
      )}
      <details>
        <summary>Full evidence record</summary>
        <pre>{details}</pre>
      </details>
      <button
        type="button"
        className="button"
        onClick={() => void copy(formatProspectResult(result))}
      >
        Copy all as text (includes prompt and site excerpts)
      </button>
      <span role="status">{notice}</span>
    </section>
  );
}
