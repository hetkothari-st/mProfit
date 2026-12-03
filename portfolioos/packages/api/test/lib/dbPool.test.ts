import { describe, expect, it } from 'vitest';
import { withPoolParams } from '../../src/lib/dbPool.js';

const base = 'postgresql://u:p@host:5432/db';

describe('withPoolParams', () => {
  it('applies role defaults', () => {
    expect(new URL(withPoolParams(base, { role: 'all', poolSize: undefined, poolTimeoutS: 20 })).searchParams.get('connection_limit')).toBe('20');
    expect(new URL(withPoolParams(base, { role: 'worker', poolSize: undefined, poolTimeoutS: 20 })).searchParams.get('connection_limit')).toBe('10');
  });
  it('env override beats the default', () => {
    expect(new URL(withPoolParams(base, { role: 'web', poolSize: 35, poolTimeoutS: 20 })).searchParams.get('connection_limit')).toBe('35');
  });
  it('keeps a connection_limit already in the URL', () => {
    const out = new URL(withPoolParams(`${base}?connection_limit=7&sslmode=require`, { role: 'all', poolSize: 35, poolTimeoutS: 20 }));
    expect(out.searchParams.get('connection_limit')).toBe('7');
    expect(out.searchParams.get('sslmode')).toBe('require');
  });
});
