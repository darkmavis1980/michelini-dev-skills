import { describe, it, expect } from 'vitest';
import { ok, fail, seg, label, bullet, bulletList, field, omit } from '../src/format';

describe('ok / fail', () => {
  it('ok returns a summary block then pretty-printed JSON', () => {
    expect(ok('summary', { a: 1 }).content).toEqual([
      { type: 'text', text: 'summary' },
      { type: 'text', text: JSON.stringify({ a: 1 }, null, 2) },
    ]);
  });

  it('fail returns one text block flagged as an error', () => {
    expect(fail('nope')).toEqual({ content: [{ type: 'text', text: 'nope' }], isError: true });
  });
});

describe('seg', () => {
  it('trims and URL-encodes, so input cannot change the path', () => {
    expect(seg('  hello world ')).toBe('hello%20world');
    expect(seg('../admin?x=1')).toBe('..%2Fadmin%3Fx%3D1');
  });
});

describe('label / bullet / bulletList', () => {
  it('prefers title, then name, then a placeholder', () => {
    expect(label({ title: 'T', name: 'N' })).toBe('T');
    expect(label({ name: 'N' })).toBe('N');
    expect(label({})).toBe('(untitled)');
  });

  it('includes category and slug only when present', () => {
    expect(bullet({ title: 'Bins', category: 'Waste', slug: 'bins' })).toBe('• Bins [Waste] — bins');
    expect(bullet({ name: 'Joe' })).toBe('• Joe');
  });

  it('counts rows, or shows the empty line', () => {
    expect(bulletList([{ title: 'A' }], 'item(s)', 'none')).toBe('1 item(s):\n• A');
    expect(bulletList([], 'item(s)', 'none')).toBe('none');
  });
});

describe('field / omit', () => {
  it('reads an envelope field and tolerates non-objects', () => {
    expect(field<number>({ a: 1 }, 'a')).toBe(1);
    expect(field(null, 'a')).toBeUndefined();
  });

  it('drops the named keys without mutating the input', () => {
    const input = { id: '1', email: 'x@y.z' };
    expect(omit(input, ['email'])).toEqual({ id: '1' });
    expect(input.email).toBe('x@y.z');
  });
});
