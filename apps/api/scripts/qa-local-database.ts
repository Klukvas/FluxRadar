// Shared guard of the monitoring QA scripts: they write, so they run only
// against a database on this machine.

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', '::1', 'localhost']);

/** Returns the URL when it names a loopback PostgreSQL database; throws otherwise. */
export function requireLocalDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.DATABASE_URL?.trim();
  if (raw === undefined || raw === '') {
    throw new Error('DATABASE_URL is not set: point it at a local development database.');
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('DATABASE_URL is not a valid URL.');
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('DATABASE_URL must be a PostgreSQL URL.');
  }
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error(
      `Refusing to run: the database host "${url.hostname}" is not this machine. ` +
        'These scripts write test data and only run against a local database.',
    );
  }
  for (const parameter of ['host', 'hostaddr', 'dbname', 'service', 'options']) {
    if (url.searchParams.has(parameter)) {
      throw new Error(`Refusing to run: DATABASE_URL carries the "${parameter}" parameter.`);
    }
  }
  return raw;
}

export function readFlag(args: readonly string[], name: string): string | null {
  const index = args.indexOf(`--${name}`);
  if (index === -1) return null;
  const value = args[index + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`--${name} needs a value`);
  }
  return value;
}
