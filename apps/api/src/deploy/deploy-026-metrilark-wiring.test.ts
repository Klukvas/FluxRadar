import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { API_PACKAGE_ROOT } from '../test-utils/template-db.ts';

// DEPLOY-026: Metrilark is switched on by one production variable. An empty
// value is a supported state, so a name mistyped anywhere on the way to the web
// build would look exactly like "not set up yet". This pins every step of it.

const REPO_ROOT = join(API_PACKAGE_ROOT, '..', '..');
const read = (...path: string[]): string => readFileSync(join(REPO_ROOT, ...path), 'utf8');

const NAME = 'VITE_METRILARK_PROJECT_ID';
const SOURCE = 'PRODUCTION_METRILARK_PROJECT_ID';

describe('DEPLOY-026 Metrilark wiring', () => {
  it('reaches the web image build from a production variable, by name only', () => {
    const workflow = read('.github', 'workflows', 'deploy.yml');
    const webLeg = workflow.slice(workflow.indexOf('- service: web'));

    expect(workflow).toContain(`${NAME}: \${{ vars.${SOURCE} }}`);
    expect(webLeg.slice(0, webLeg.indexOf('steps:'))).toContain(`--build-arg ${NAME}\n`);
    expect(workflow.split(`--build-arg ${NAME}`)).toHaveLength(2);
  });

  it('is declared by the web Dockerfile before the build, empty by default', () => {
    const dockerfile = read('Dockerfile.web');
    const declared = dockerfile.indexOf(`ARG ${NAME}=\nENV ${NAME}=$${NAME}\n`);

    expect(declared).toBeGreaterThan(-1);
    expect(dockerfile.indexOf('RUN pnpm --filter @fluxradar/web build')).toBeGreaterThan(declared);
  });

  it('is written down, empty, for whoever configures the environment', () => {
    const example = read('.env.example');

    expect(example).toMatch(new RegExp(`^${NAME}=$`, 'm'));
    expect(example).toContain(SOURCE);
  });
});
