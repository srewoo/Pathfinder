/**
 * Parse a preset's plain-language setup step into an executable step.
 *
 * The command word is matched without regard to case; everything after it is
 * taken from the text exactly as written. The parser used to lowercase the whole
 * line first, so `Type S3cret!Pass into #Password` typed "s3cret!pass" into
 * "#password" — a wrong password and, on a case-sensitive selector, a wrong
 * field.
 *
 * Supported:
 *   Click #login-button
 *   Type admin@example.com into #email
 *   Type "a value with into inside it" into #field
 *   Navigate to /dashboard
 *   Wait 2000
 *   Press Enter
 *   Select "Europe/Berlin" in #timezone
 */
import type { ExecutionStep } from '../../storage/schemas';

/** Strip one pair of matching quotes, leaving inner text untouched. */
function unquote(text: string): string {
  const t = text.trim();
  const quoted = /^(["'`])([\s\S]*)\1$/.exec(t);
  return quoted ? quoted[2] : t;
}

export function parseSetupStep(description: string, order: number): ExecutionStep {
  const text = description.trim();

  // Quoted value first, so the value itself may contain " into " or " in ".
  const typeQuoted = /^type\s+(["'`])([\s\S]*?)\1\s+into\s+(.+)$/i.exec(text);
  if (typeQuoted) {
    return { order, action: 'type', value: typeQuoted[2], selector: typeQuoted[3].trim(), description };
  }
  const type = /^type\s+(.+?)\s+into\s+(.+)$/i.exec(text);
  if (type) {
    return { order, action: 'type', value: type[1].trim(), selector: type[2].trim(), description };
  }

  const click = /^click\s+(.+)$/i.exec(text);
  if (click) return { order, action: 'click', selector: click[1].trim(), description };

  const nav = /^navigate\s+to\s+(.+)$/i.exec(text);
  if (nav) return { order, action: 'navigate', value: nav[1].trim(), description };

  const wait = /^wait\s+(\d+)$/i.exec(text);
  if (wait) return { order, action: 'wait', timeout: parseInt(wait[1], 10), description };

  const press = /^press\s+(.+)$/i.exec(text);
  if (press) return { order, action: 'press_key', key: press[1].trim(), description };

  const select = /^select\s+(.+?)\s+in\s+(.+)$/i.exec(text);
  if (select) {
    return { order, action: 'select', value: unquote(select[1]), selector: select[2].trim(), description };
  }

  // Default: the whole line is a selector to click.
  return { order, action: 'click', selector: text, description };
}
