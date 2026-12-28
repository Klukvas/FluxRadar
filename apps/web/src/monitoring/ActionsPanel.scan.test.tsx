import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { actionsCopy } from './actions-copy';
import { sample, stubApi, withItem, withList } from './actions-test-support';
import { ActionsPanel } from './ActionsPanel';
import { dashboardCopy } from './dashboard-copy';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const en = actionsCopy.en;
const SCAN_TITLE = 'Search engines blocked by robots.txt';
/** A button names the page of the issue too: the sample's is the home page. */
const SCAN_NAME = `${SCAN_TITLE} (/)`;

describe('opening the scan of a scan issue from the list', () => {
  it('turns the pointer into a button that opens the scan inside the app', async () => {
    stubApi(sample);
    const onOpenScan = vi.fn();
    render(<ActionsPanel language="en" siteId="site_1" onOpenScan={onOpenScan} />);
    const row = (await screen.findByText(SCAN_TITLE)).closest('li') as HTMLElement;
    // The API's own address is JSON, so nothing may be an <a> to it; the way in is a button.
    expect(row.querySelector('a')).toBeNull();
    expect(within(row).queryByText(en.scanPointer(dashboardCopy.en.reportsLink))).toBeNull();
    fireEvent.click(within(row).getByRole('button', { name: en.openScanFor(SCAN_NAME) }));
    expect(onOpenScan).toHaveBeenCalledWith('scan_jan');
  });

  it('still opens a scan while the list is read-only, because opening is only reading', async () => {
    stubApi(withList({ writable: false }));
    const onOpenScan = vi.fn();
    render(<ActionsPanel language="en" siteId="site_1" onOpenScan={onOpenScan} />);
    const row = (await screen.findByText(SCAN_TITLE)).closest('li') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: en.openScanFor(SCAN_NAME) }));
    expect(onOpenScan).toHaveBeenCalledWith('scan_jan');
  });

  it('offers no button to an item that is not about a scan, or to a foreign address', async () => {
    stubApi(
      withList({
        items: [
          withItem('act_robots', {}),
          withItem('act_scan', { link: 'https://elsewhere.example/scans/x/issues' }),
        ],
      }),
    );
    render(<ActionsPanel language="en" siteId="site_1" onOpenScan={vi.fn()} />);
    await screen.findByText(SCAN_TITLE);
    expect(screen.queryByRole('button', { name: en.openScan })).toBeNull();
    expect(document.querySelector('[data-scan-id]')).toBeNull();
  });

  it('says the scan button in every language', () => {
    expect(en.openScan).toBe('Open the scan’s issues');
    expect(actionsCopy.uk.openScan).toBe('Відкрити проблеми сканування');
    expect(actionsCopy.ru.openScan).toBe('Открыть проблемы сканирования');
    expect(actionsCopy.ru.openScan).not.toMatch(/месячн/);
  });
});
