import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { ipPrefix, snapshotIpHash, snapshotIpSecret } from './ip-key.ts';

describe('the address key of a snapshot', () => {
  it('cuts IPv6 to its /56 and keeps IPv4 whole', () => {
    expect(ipPrefix('2001:db8:1:ab01::1')).toBe(ipPrefix('2001:0DB8:0001:abff:1:2:3:4'));
    expect(ipPrefix('2001:db8:1:ab00::1')).not.toBe(ipPrefix('2001:db8:1:ac00::1'));
    expect(ipPrefix('203.0.113.7')).toBe('203.0.113.7');
    expect(ipPrefix('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(ipPrefix('unknown')).toBe('unknown');
  });

  it('never holds the address', () => {
    const hash = snapshotIpHash('secret', '203.0.113.7');

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain('203.0.113.7');
    expect(snapshotIpHash('other', '203.0.113.7')).not.toBe(hash);
  });

  it('hashes with a key derived from the secret, not with the secret', () => {
    const withSecret = createHmac('sha256', 'secret')
      .update('snapshot-ip:203.0.113.7')
      .digest('hex');

    expect(snapshotIpHash('secret', '203.0.113.7')).not.toBe(withSecret);
  });

  // HMAC-SHA256 of `snapshot-ip:203.0.113.7`, keyed with
  // HMAC-SHA256('secret', 'snapshot-ip-key-v1'). A change of either resets every count.
  it('is stable for a given secret and address', () => {
    expect(snapshotIpHash('secret', '203.0.113.7')).toBe(
      '0449267f50c1ed83680964ab0dac1207cad793eac614df8c1f799361ca772799',
    );
  });

  it('takes the session secret, else the encryption key, and never an empty one', () => {
    expect(snapshotIpSecret({ SESSION_SECRET: 's', INTEGRATION_ENCRYPTION_KEY: 'k' })).toBe('s');
    expect(snapshotIpSecret({ SESSION_SECRET: ' ', INTEGRATION_ENCRYPTION_KEY: 'k' })).toBe('k');
    expect(snapshotIpSecret({})).toBeNull();
  });
});
