/**
 * Values for inputs that cannot be typed key by key.
 *
 * A date, time or colour input is a composite control: keystrokes go to
 * whichever segment has focus, in the browser locale's order, so typing
 * "2026-02-20" produced "60115-02-20". These types take their value in one
 * canonical format, which is set directly and announced with input and change
 * events, the same way a user picking from the control's own popup would.
 */

/** Input types whose value must be assigned rather than typed. */
const ASSIGNED_TYPES = new Set(['date', 'time', 'datetime-local', 'month', 'week', 'color', 'range']);

export function isAssignedInputType(type: string | null | undefined): boolean {
  return ASSIGNED_TYPES.has((type ?? '').toLowerCase());
}

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

function isRealDate(y: number, m: number, d: number): boolean {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Accepts ISO, `MM/DD/YYYY`, `DD.MM.YYYY`, and `DD/MM/YYYY` when the day exceeds 12. */
function toIsoDate(text: string): string | null {
  const t = text.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (m) return isRealDate(+m[1], +m[2], +m[3]) ? `${m[1]}-${pad(+m[2])}-${pad(+m[3])}` : null;
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(t);
  if (m) return isRealDate(+m[3], +m[2], +m[1]) ? `${m[3]}-${pad(+m[2])}-${pad(+m[1])}` : null;
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(t);
  if (m) {
    const [a, b, y] = [+m[1], +m[2], +m[3]];
    if (a > 12 && isRealDate(y, b, a)) return `${y}-${pad(b)}-${pad(a)}`;
    return isRealDate(y, a, b) ? `${y}-${pad(a)}-${pad(b)}` : null;
  }
  return null;
}

/** Accepts `HH:MM`, `HH:MM:SS` and `h:MM am/pm`. */
function toIsoTime(text: string): string | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(text.trim());
  if (!m) return null;
  let h = +m[1];
  const meridiem = m[4]?.toLowerCase();
  if (meridiem === 'pm' && h < 12) h += 12;
  if (meridiem === 'am' && h === 12) h = 0;
  if (h > 23 || +m[2] > 59 || (m[3] !== undefined && +m[3] > 59)) return null;
  return `${pad(h)}:${m[2]}${m[3] ? `:${m[3]}` : ''}`;
}

/**
 * The canonical value for an assigned input type, or null when `text` cannot be
 * read as one. Null is a failure to surface, never a value to guess at.
 */
export function normalizeForInputType(type: string, text: string): string | null {
  const t = text.trim();
  switch (type.toLowerCase()) {
    case 'date':
      return toIsoDate(t);
    case 'time':
      return toIsoTime(t);
    case 'datetime-local': {
      const [datePart, timePart] = t.split(/[T ]+/, 2);
      const date = toIsoDate(datePart ?? '');
      const time = toIsoTime(timePart ?? '00:00');
      return date && time ? `${date}T${time}` : null;
    }
    case 'month': {
      const m = /^(\d{4})-(\d{1,2})$/.exec(t);
      return m && +m[2] >= 1 && +m[2] <= 12 ? `${m[1]}-${pad(+m[2])}` : null;
    }
    case 'week':
      return /^\d{4}-W\d{2}$/.test(t) ? t : null;
    case 'color':
      return /^#[0-9a-f]{6}$/i.test(t) ? t.toLowerCase() : null;
    case 'range':
      return /^-?\d+(\.\d+)?$/.test(t) ? t : null;
    default:
      return null;
  }
}
