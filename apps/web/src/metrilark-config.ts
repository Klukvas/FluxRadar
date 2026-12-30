/**
 * Metrilark: the owner's own web analytics, off until the build is given a
 * project id in VITE_METRILARK_PROJECT_ID (in production the environment
 * variable PRODUCTION_METRILARK_PROJECT_ID). The id is public by design: it is
 * in the tag of every page that counts.
 *
 * The script path and its hash are the browser SDK release 0.2.1 as the
 * Metrilark repository publishes them (frontend/src/lib/integration/
 * sdk-release.ts there). They change together or not at all: the browser
 * refuses a script that does not match the hash, which is also what makes the
 * SDK behaviour metrilark.ts relies on a fixed fact rather than a hope.
 *
 * public/blog/blog.js is not part of the bundle and carries its own copy of
 * these values; metrilark-blog.test.ts keeps the two equal.
 */
export const METRILARK_ORIGIN = 'https://in.metrilark.com';
export const METRILARK_SCRIPT_URL = `${METRILARK_ORIGIN}/js/v0.2.1/script.js`;
export const METRILARK_SCRIPT_INTEGRITY =
  'sha384-wPzAEGFzqxyC574UQ/m0XgWvsNsFYADMLzr0nHD6xdBLpXp+QgRVDqp6kemTGf4g';
export const METRILARK_ENDPOINT = `${METRILARK_ORIGIN}/v1/events`;

/** The form the SDK accepts; it stays silent about anything else. */
const PROJECT_ID_SHAPE = /^mlk_(prod|stg)_pk_[0-9a-hjkmnp-tv-z]{33}$/;

/** Why this id cannot be used, or null when it can or when none is set. */
export function metrilarkProjectIdProblem(value: string | undefined): string | null {
  const id = value?.trim() ?? '';
  if (id === '' || PROJECT_ID_SHAPE.test(id)) return null;
  return 'it is not a public project id (mlk_prod_pk_ and 33 lower-case letters and digits)';
}

/** The project this build counts into, or null when it counts nothing. */
export function metrilarkProjectId(value: string | undefined): string | null {
  const id = value?.trim() ?? '';
  return id === '' || metrilarkProjectIdProblem(id) !== null ? null : id;
}

/** The line of public/blog/blog.js the build fills in. */
const BLOG_PROJECT_LINE = "var METRILARK_PROJECT_ID = '';";

/** blog.js with the build's project id in it, which it cannot read by itself. */
export function blogScriptWithMetrilark(source: string, projectId: string): string {
  if (source.split(BLOG_PROJECT_LINE).length !== 2) {
    throw new Error(`blog.js must hold exactly one line: ${BLOG_PROJECT_LINE}`);
  }
  return source.replace(BLOG_PROJECT_LINE, `var METRILARK_PROJECT_ID = '${projectId}';`);
}
