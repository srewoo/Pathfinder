import { describe, it, expect } from 'vitest';
import { blockedRequestFindings, incompletePlanFinding, unverifiedExpectationFinding } from '../../../src/core/executor/run-integrity';
import { verdictWithReason } from '../../../src/core/report/result-adapter';
import type { LedgerEntry } from '../../../src/core/safety/mutation-ledger';
import type { TestResult } from '../../../src/storage/schemas';

const refused = (method: string, url: string, rule: 'method' | 'origin' = 'method'): LedgerEntry => ({
  at: 1, url, method, outcome: 'refused', rule, reason: 'refused',
});

const passed = (findings: TestResult['oracleFindings']): TestResult =>
  ({ id: 'r', testCaseId: 't', status: 'passed', steps: [], healingAttempts: [], runId: 'run', oracleFindings: findings }) as unknown as TestResult;

describe('blockedRequestFindings', () => {
  it('given_no_refusals_then_no_findings', () => {
    expect(blockedRequestFindings([], false)).toEqual([]);
  });

  it('given_a_blocked_write_in_a_read_only_run_then_a_high_finding_names_the_endpoint_and_the_fix', () => {
    const [f] = blockedRequestFindings([refused('PUT', 'https://app.test/api/settings?token=abc')], false);
    expect(f.kind).toBe('write-blocked');
    expect(f.severity).toBe('high');
    expect(f.evidence).toBe('PUT https://app.test/api/settings');
    expect(f.evidence).not.toContain('token');
    expect(f.message).toContain('Allow tests to write');
  });

  it('given_the_same_endpoint_blocked_twice_then_it_is_counted_once', () => {
    const [f] = blockedRequestFindings([refused('POST', 'https://a.test/x'), refused('post', 'https://a.test/x')], false);
    expect(f.message).toContain('1 write request');
  });

  it('given_many_endpoints_then_the_list_is_capped', () => {
    const many = Array.from({ length: 8 }, (_, i) => refused('POST', `https://a.test/e${i}`));
    expect(blockedRequestFindings(many, false)[0].evidence).toContain('(+3 more)');
  });

  it('given_an_off_origin_get_then_it_is_not_reported_as_a_blocked_write', () => {
    expect(blockedRequestFindings([refused('GET', 'https://cdn.test/a.js', 'origin')], true)).toEqual([]);
  });

  it('given_an_off_origin_write_then_it_is_reported_separately', () => {
    const [f] = blockedRequestFindings([refused('POST', 'https://api.other.test/save', 'origin')], true);
    expect(f.kind).toBe('write-blocked-origin');
  });
});

describe('incompletePlanFinding', () => {
  it('given_no_reason_then_undefined', () => {
    expect(incompletePlanFinding(undefined)).toBeUndefined();
  });
  it('given_a_reason_then_a_high_finding_carries_it', () => {
    const f = incompletePlanFinding('Stuck at step 4');
    expect(f?.severity).toBe('high');
    expect(f?.evidence).toBe('Stuck at step 4');
  });
});

describe('verdict with run-integrity findings', () => {
  it('given_a_pass_with_a_blocked_write_then_the_verdict_is_needs_review', () => {
    const result = passed(blockedRequestFindings([refused('POST', 'https://a.test/api/projects')], false));
    expect(verdictWithReason(result).verdict).toBe('NEEDS_REVIEW');
  });
  it('given_a_pass_with_an_incomplete_plan_then_the_verdict_is_needs_review', () => {
    const result = passed([incompletePlanFinding('Loop detected')!]);
    expect(verdictWithReason(result).verdict).toBe('NEEDS_REVIEW');
  });
  it('given_a_clean_pass_then_the_verdict_is_pass', () => {
    expect(verdictWithReason(passed(undefined)).verdict).toBe('PASS');
  });
});

describe('unverifiedExpectationFinding', () => {
  it('given_no_expectation_then_undefined', () => {
    expect(unverifiedExpectationFinding(undefined)).toBeUndefined();
  });
  it('given_an_expectation_left_out_then_it_is_reported_without_changing_a_pass', () => {
    const finding = unverifiedExpectationFinding('Verify the due date is shown in the list')!;
    expect(finding.severity).toBe('low');
    expect(verdictWithReason(passed([finding])).verdict).toBe('PASS');
  });
});
