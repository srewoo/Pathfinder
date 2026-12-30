import { describe, it, expect } from 'vitest';
import { isAssignedInputType, normalizeForInputType } from '../../../src/drivers/typed-values';

describe('isAssignedInputType', () => {
  it('given_composite_types_then_they_are_assigned', () => {
    for (const t of ['date', 'time', 'datetime-local', 'month', 'week', 'color', 'range', 'DATE']) {
      expect(isAssignedInputType(t)).toBe(true);
    }
  });
  it('given_text_like_types_or_none_then_they_are_typed', () => {
    for (const t of ['text', 'email', 'password', 'search', '', null, undefined]) expect(isAssignedInputType(t)).toBe(false);
  });
});

describe('normalizeForInputType', () => {
  it('given_iso_date_then_it_is_kept', () => {
    expect(normalizeForInputType('date', '2026-02-20')).toBe('2026-02-20');
    expect(normalizeForInputType('date', '2026-2-5')).toBe('2026-02-05');
  });
  it('given_us_and_european_dates_then_they_become_iso', () => {
    expect(normalizeForInputType('date', '02/20/2026')).toBe('2026-02-20');
    expect(normalizeForInputType('date', '20/02/2026')).toBe('2026-02-20');
    expect(normalizeForInputType('date', '20.02.2026')).toBe('2026-02-20');
  });
  it('given_an_impossible_or_unreadable_date_then_null', () => {
    expect(normalizeForInputType('date', '2026-02-30')).toBeNull();
    expect(normalizeForInputType('date', 'next Tuesday')).toBeNull();
    expect(normalizeForInputType('date', '')).toBeNull();
  });
  it('given_times_then_they_become_24_hour', () => {
    expect(normalizeForInputType('time', '09:30')).toBe('09:30');
    expect(normalizeForInputType('time', '2:05 pm')).toBe('14:05');
    expect(normalizeForInputType('time', '12:00 am')).toBe('00:00');
    expect(normalizeForInputType('time', '25:00')).toBeNull();
  });
  it('given_datetime_month_week_color_range_then_each_is_validated', () => {
    expect(normalizeForInputType('datetime-local', '2026-02-20 14:05')).toBe('2026-02-20T14:05');
    expect(normalizeForInputType('month', '2026-3')).toBe('2026-03');
    expect(normalizeForInputType('month', '2026-13')).toBeNull();
    expect(normalizeForInputType('week', '2026-W07')).toBe('2026-W07');
    expect(normalizeForInputType('color', '#FFAA00')).toBe('#ffaa00');
    expect(normalizeForInputType('color', 'red')).toBeNull();
    expect(normalizeForInputType('range', '42')).toBe('42');
    expect(normalizeForInputType('range', 'high')).toBeNull();
  });
});
