import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { MethodNote } from './MethodNote';
import { methodNoteCopy } from './method-note-copy';

afterEach(cleanup);

describe.each(['en', 'uk', 'ru'] as const)('the method line in %s', (language) => {
  it('states the method and links to the full one', () => {
    const { container } = render(<MethodNote language={language} />);
    expect(container.textContent).toContain(methodNoteCopy[language].statement);
    expect(screen.getByRole('link', { name: methodNoteCopy[language].link })).toHaveAttribute(
      'href',
      `/monitoring/ai-visibility?lang=${language}#method`,
    );
  });
});
