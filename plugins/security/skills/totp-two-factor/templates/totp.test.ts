import { describe, expect, it } from 'vitest';
import { findTotpStep, randomBase32 } from '../../src/lib/totp.js';

// RFC 6238, appendix B: the key "12345678901234567890" in base32, and the last 6 digits of each SHA-1 value.
const SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const RFC_VALUES: [seconds: number, code: string][] = [
  [59, '287082'],
  [1111111109, '081804'],
  [1111111111, '050471'],
  [1234567890, '005924'],
  [2000000000, '279037'],
  [20000000000, '353130'],
];

describe('findTotpStep', () => {
  it.each(RFC_VALUES)('accepts the RFC 6238 code at %i seconds', (seconds, code) => {
    expect(findTotpStep(SECRET, code, seconds * 1000)).toBe(Math.floor(seconds / 30));
  });

  it('allows one step of clock drift, not two', () => {
    const at = 1234567890 * 1000;
    const step = Math.floor(1234567890 / 30);
    expect(findTotpStep(SECRET, '005924', at + 30_000)).toBe(step);
    expect(findTotpStep(SECRET, '005924', at - 30_000)).toBe(step);
    expect(findTotpStep(SECRET, '005924', at + 60_000)).toBeUndefined();
    expect(findTotpStep(SECRET, '005924', at - 60_000)).toBeUndefined();
  });

  it.each(['', '12345', '1234567', 'abcdef', '28708２', '287082\n'])('refuses malformed input %j', (code) => {
    expect(findTotpStep(SECRET, code, 59_000)).toBeUndefined();
  });
});

describe('randomBase32', () => {
  it('has the right length and alphabet, and does not repeat', () => {
    expect(randomBase32(32)).toMatch(/^[A-Z2-7]{32}$/);
    expect(randomBase32(32)).not.toBe(randomBase32(32));
  });
});
