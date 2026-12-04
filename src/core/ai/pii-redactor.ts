/**
 * Reversible PII and secret redaction for text sent to an LLM provider.
 *
 * Pathfinder feeds the model page text, DOM summaries, form values and test
 * descriptions from whatever app it is pointed at — which, for a QA team, is
 * often a staging copy holding real customer records. Before this, all of it
 * went to the provider verbatim.
 *
 * Redaction is **reversible within one call**: each distinct value becomes a
 * stable placeholder (`[EMAIL_1]`), and placeholders the model echoes back are
 * restored in its reply. That matters because the model's output is often
 * *about* those values — "type [EMAIL_1] into the email field" must come back as
 * a runnable step with the real address, or redaction would break generation.
 * The mapping lives only in memory for the duration of the call.
 *
 * Deliberately conservative. A pattern that fires on order numbers, dates or
 * CSS values would corrupt prompts for no privacy gain, so each detector
 * requires a strong shape (Luhn-valid card numbers, `+`-prefixed or classic
 * NANP phone formats, known token prefixes). Free-text names and addresses are
 * NOT detected — no regex can do that reliably — and screenshots sent to vision
 * models cannot be redacted at all. Both limits are documented, not hidden.
 */

export type PiiKind = 'EMAIL' | 'CARD' | 'SSN' | 'PHONE' | 'SECRET' | 'JWT';

interface Detector {
  kind: PiiKind;
  pattern: RegExp;
  /** Extra validation for shapes a regex alone over-matches. */
  accept?: (match: string) => boolean;
}

function luhnValid(candidate: string): boolean {
  const digits = candidate.replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** Ordered: tokens first, so a JWT is not half-consumed by another detector. */
const DETECTORS: readonly Detector[] = [
  { kind: 'JWT', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  {
    kind: 'SECRET',
    pattern:
      /\b(?:sk|pk|rk)[-_](?:live|test|proj|ant)?[-_]?[A-Za-z0-9_-]{16,}|\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9]{30,}\b|\bxox[abprs]-[A-Za-z0-9-]{10,}|\bAIza[0-9A-Za-z_-]{35}\b/g,
  },
  { kind: 'SECRET', pattern: /(?<=\bBearer\s+)[A-Za-z0-9._~+/-]{20,}=*/g },
  { kind: 'EMAIL', pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  { kind: 'SSN', pattern: /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g },
  { kind: 'CARD', pattern: /\b\d(?:[ -]?\d){12,18}\b/g, accept: luhnValid },
  {
    kind: 'PHONE',
    pattern: /\+\d{1,3}[\s.-]?\(?\d{1,4}\)?(?:[\s.-]?\d{2,4}){2,4}\b|\(\d{3}\)\s?\d{3}-\d{4}\b|\b\d{3}[-.]\d{3}[-.]\d{4}\b/g,
  },
];

const PLACEHOLDER_RX = /\[(EMAIL|CARD|SSN|PHONE|SECRET|JWT)_(\d+)\]/g;

export interface Redactor {
  /** Replace sensitive values with placeholders, reusing one per distinct value. */
  redact(text: string): string;
  /** Put the original values back wherever the model echoed a placeholder. */
  restore(text: string): string;
  /** How many values of each kind were redacted, for logging without content. */
  counts(): Readonly<Partial<Record<PiiKind, number>>>;
}

export function createRedactor(): Redactor {
  const byValue = new Map<string, string>();
  const byPlaceholder = new Map<string, string>();
  const tally: Partial<Record<PiiKind, number>> = {};

  const placeholderFor = (kind: PiiKind, value: string): string => {
    const existing = byValue.get(value);
    if (existing) return existing;
    const n = (tally[kind] ?? 0) + 1;
    tally[kind] = n;
    const placeholder = `[${kind}_${n}]`;
    byValue.set(value, placeholder);
    byPlaceholder.set(placeholder, value);
    return placeholder;
  };

  return {
    redact(text) {
      let out = text;
      for (const { kind, pattern, accept } of DETECTORS) {
        out = out.replace(pattern, (match) =>
          accept && !accept(match) ? match : placeholderFor(kind, match)
        );
      }
      return out;
    },
    restore(text) {
      if (byPlaceholder.size === 0) return text;
      return text.replace(PLACEHOLDER_RX, (placeholder) => byPlaceholder.get(placeholder) ?? placeholder);
    },
    counts: () => ({ ...tally }),
  };
}
