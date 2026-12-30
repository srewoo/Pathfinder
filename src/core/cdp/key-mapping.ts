/**
 * Virtual-key mapping for typed characters.
 *
 * The key code used to be the character's own char code. That is right for
 * letters and digits and wrong for almost everything else: "." is 46, which is
 * VK_DELETE, and "-" is 45, which is VK_INSERT. Chrome honoured the key code, so
 * "alex@example.com" landed as "alex@examplecom". Punctuation now maps to its
 * real US-layout key, and anything unmapped is sent with no key code at all, so
 * only its text is inserted.
 */
export interface KeyDescriptor {
  /** DOM `code`, e.g. `KeyA`, `Digit5`, `Period`. Empty when unknown. */
  code: string;
  /** Windows virtual-key code, or 0 when the character has no safe mapping. */
  keyCode: number;
}

const PUNCTUATION: Readonly<Record<string, KeyDescriptor>> = {
  ' ': { code: 'Space', keyCode: 32 },
  '.': { code: 'Period', keyCode: 190 },
  ',': { code: 'Comma', keyCode: 188 },
  '-': { code: 'Minus', keyCode: 189 },
  '=': { code: 'Equal', keyCode: 187 },
  '/': { code: 'Slash', keyCode: 191 },
  ';': { code: 'Semicolon', keyCode: 186 },
  "'": { code: 'Quote', keyCode: 222 },
  '[': { code: 'BracketLeft', keyCode: 219 },
  ']': { code: 'BracketRight', keyCode: 221 },
  '\\': { code: 'Backslash', keyCode: 220 },
  '`': { code: 'Backquote', keyCode: 192 },
};

const UNMAPPED: KeyDescriptor = { code: '', keyCode: 0 };

/** The key a single typed character corresponds to. */
export function keyDescriptorFor(char: string): KeyDescriptor {
  if (char.length !== 1) return UNMAPPED;
  if (/[a-zA-Z]/.test(char)) return { code: `Key${char.toUpperCase()}`, keyCode: char.toUpperCase().charCodeAt(0) };
  if (/[0-9]/.test(char)) return { code: `Digit${char}`, keyCode: char.charCodeAt(0) };
  return PUNCTUATION[char] ?? UNMAPPED;
}
