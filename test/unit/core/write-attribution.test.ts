import { describe, it, expect } from 'vitest';
import type { LedgerEntry } from '../../../src/core/safety/mutation-ledger';
import { writesDuring, describeWrite } from '../../../src/core/safety/write-attribution';

const e = (over: Partial<LedgerEntry>): LedgerEntry => ({
  at: 1000, url: 'https://api.x.com/core/graphql?operationName=cloneRoom&token=secret', method: 'POST',
  outcome: 'refused', rule: 'method', tabId: 7, operation: 'cloneRoom', ...over,
});

describe('writesDuring', () => {
  it('given a refused write on this tab inside the click window then it is attributed', () => {
    expect(writesDuring([e({})], 7, 900, 1100)).toHaveLength(1);
  });

  it('given a write from another exploration tab at the same moment then it is not attributed', () => {
    expect(writesDuring([e({ tabId: 8 })], 7, 900, 1100)).toEqual([]);
  });

  it('given a write outside the click window then it is not attributed', () => {
    expect(writesDuring([e({ at: 1200 })], 7, 900, 1100)).toEqual([]);
  });

  it('given a refused off-allowlist GET navigation then it is not a write', () => {
    expect(writesDuring([e({ method: 'GET', rule: 'origin' })], 7, 900, 1100)).toEqual([]);
  });

  it('given a permitted write (mutations enabled) then it is attributed too', () => {
    expect(writesDuring([e({ outcome: 'permitted', rule: undefined })], 7, 900, 1100)).toHaveLength(1);
  });
});

describe('describeWrite', () => {
  it('given a request with a query string and an operation then the query string is dropped and the operation named', () => {
    expect(describeWrite(e({}))).toBe('POST https://api.x.com/core/graphql (cloneRoom)');
  });
});
