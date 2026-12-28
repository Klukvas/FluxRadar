// The blog and the knowledge base run public/blog/blog.js, not this bundle, so
// it has its own Metrilark half. The shipped file is run here as the build
// would serve it, with and without a project id.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EVERYTHING_ALLOWED, NECESSARY_ONLY, saveCookieConsent } from './browser-consent';
import { METRILARK_SCRIPT_ID } from './metrilark';
import {
  METRILARK_ENDPOINT,
  METRILARK_SCRIPT_INTEGRITY,
  METRILARK_SCRIPT_URL,
  blogScriptWithMetrilark,
} from './metrilark-config';

const PROJECT_ID = `mlk_prod_pk_${'0'.repeat(33)}`;
const BLOG = resolve(process.cwd(), 'public/blog');
const shipped = readFileSync(resolve(BLOG, 'blog.js'), 'utf8');
const page = readFileSync(resolve(BLOG, 'index.html'), 'utf8');

const script = (): HTMLScriptElement | null =>
  document.getElementById(METRILARK_SCRIPT_ID) as HTMLScriptElement | null;

function visit(url: string): void {
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(url);
}

function boot(source: string): void {
  visit('https://fluxradar.net/blog');
  document.body.setAttribute('data-blog-page', 'index');
  document.body.innerHTML = (/<body[^>]*>([\s\S]*)<\/body>/.exec(page)?.[1] ?? '').replace(
    /<script[\s\S]*?<\/script>/g,
    '',
  );
  new Function(source)();
}

beforeEach(() => {
  window.localStorage.clear();
  const { settings } = (window as unknown as { happyDOM: { settings: Record<string, unknown> } })
    .happyDOM;
  settings.disableJavaScriptFileLoading = true;
  settings.handleDisabledFileLoadingAsSuccess = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(null, { status: 401 }))),
  );
});

afterEach(() => {
  document.head.querySelectorAll('script').forEach((element) => element.remove());
  document.body.innerHTML = '';
  document.body.removeAttribute('data-blog-page');
  delete window.metrilark;
  delete window.plausible;
  delete window.dataLayer;
  window.localStorage.clear();
  vi.unstubAllGlobals();
  visit('http://localhost:3000/');
});

describe('Metrilark on the static blog', () => {
  it('requests nothing as shipped, even with analytics allowed', () => {
    saveCookieConsent(EVERYTHING_ALLOWED);
    boot(shipped);
    expect(script()).toBeNull();
  });

  it('requests nothing without analytics consent', () => {
    saveCookieConsent(NECESSARY_ONLY);
    boot(blogScriptWithMetrilark(shipped, PROJECT_ID));
    expect(script()).toBeNull();
  });

  it('loads the same tag as the app and counts the page once', () => {
    saveCookieConsent(EVERYTHING_ALLOWED);
    boot(blogScriptWithMetrilark(shipped, PROJECT_ID));
    const tag = script();
    expect(tag?.src).toBe(METRILARK_SCRIPT_URL);
    expect(tag?.integrity).toBe(METRILARK_SCRIPT_INTEGRITY);
    expect(tag?.crossOrigin).toBe('anonymous');
    expect({ ...tag?.dataset }).toEqual({
      project: PROJECT_ID,
      endpoint: METRILARK_ENDPOINT,
      mode: 'manual',
    });

    const pageview = vi.fn(() => 'id');
    window.metrilark = { pageview, track: vi.fn(), destroy: vi.fn() };
    tag?.dispatchEvent(new Event('load'));
    tag?.dispatchEvent(new Event('load'));
    expect(pageview).toHaveBeenCalledOnce();
  });

  it('stops when the reader withdraws consent in another tab', () => {
    saveCookieConsent(EVERYTHING_ALLOWED);
    boot(blogScriptWithMetrilark(shipped, PROJECT_ID));
    const destroy = vi.fn();
    window.metrilark = { pageview: vi.fn(), track: vi.fn(), destroy };
    saveCookieConsent(NECESSARY_ONLY);
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    expect(destroy).toHaveBeenCalledOnce();
    expect(script()).toBeNull();
  });
});
