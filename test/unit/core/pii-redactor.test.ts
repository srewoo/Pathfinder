import { describe, it, expect } from 'vitest';
import { createRedactor } from '../../../src/core/ai/pii-redactor';

describe('createRedactor', () => {
  it.each([
    ['email', 'Contact jane.doe+qa@acme-corp.io today', '[EMAIL_1]'],
    ['Luhn-valid card', 'Card 4111 1111 1111 1111 on file', '[CARD_1]'],
    ['dashed card', 'Card 5555-5555-5555-4444', '[CARD_1]'],
    ['SSN', 'SSN 123-45-6789', '[SSN_1]'],
    ['international phone', 'Call +44 20 7946 0958', '[PHONE_1]'],
    ['NANP phone', 'Call (415) 555-0132', '[PHONE_1]'],
    ['JWT', 'token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U', '[JWT_1]'],
    ['OpenAI-style key', 'key sk-proj-abcdefghijklmnop1234567890', '[SECRET_1]'],
    ['AWS access key', 'AKIAIOSFODNN7EXAMPLE', '[SECRET_1]'],
    ['bearer token', 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456', 'Bearer [SECRET_1]'],
  ])('given_a_%s_then_it_is_replaced', (_label, input, placeholder) => {
    const redacted = createRedactor().redact(input);
    expect(redacted).toContain(placeholder);
  });

  it.each([
    ['a Luhn-invalid 16-digit number', 'Order 1234 5678 9012 3456'],
    ['a date', 'Due 2026-12-04'],
    ['a plain integer id', 'Record 4815162342'],
    ['a CSS value', 'width: 1024px; margin: 0 8px'],
    ['an ISO timestamp', '2026-12-04T10:30:00.000Z'],
    ['a version string', 'v1.6.0-beta.23'],
  ])('given_%s_then_it_is_left_alone', (_label, input) => {
    expect(createRedactor().redact(input)).toBe(input);
  });

  it('given_the_same_value_twice_then_it_reuses_one_placeholder', () => {
    const r = createRedactor();
    expect(r.redact('a@b.co and a@b.co and c@d.co')).toBe('[EMAIL_1] and [EMAIL_1] and [EMAIL_2]');
    expect(r.counts()).toEqual({ EMAIL: 2 });
  });

  it('given_a_reply_echoing_placeholders_then_restore_puts_the_originals_back', () => {
    const r = createRedactor();
    r.redact('Log in as admin@shop.test with card 4111111111111111');
    const reply = '{"steps":[{"action":"type","value":"[EMAIL_1]"},{"action":"type","value":"[CARD_1]"}]}';
    expect(r.restore(reply)).toBe(
      '{"steps":[{"action":"type","value":"admin@shop.test"},{"action":"type","value":"4111111111111111"}]}'
    );
  });

  it('given_an_unknown_placeholder_in_the_reply_then_it_is_left_as_is', () => {
    const r = createRedactor();
    r.redact('x@y.io');
    expect(r.restore('[EMAIL_7] and [EMAIL_1]')).toBe('[EMAIL_7] and x@y.io');
  });

  it('given_two_redactors_then_their_mappings_are_independent', () => {
    const a = createRedactor();
    const b = createRedactor();
    a.redact('one@a.io');
    b.redact('two@b.io');
    expect(a.restore('[EMAIL_1]')).toBe('one@a.io');
    expect(b.restore('[EMAIL_1]')).toBe('two@b.io');
  });
});
