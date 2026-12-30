import { describe, it, expect } from 'vitest';
import { keyDescriptorFor } from '../../../src/core/cdp/key-mapping';

describe('keyDescriptorFor', () => {
  it('given_a_period_when_mapped_then_it_is_not_the_delete_key', () => {
    expect(keyDescriptorFor('.')).toEqual({ code: 'Period', keyCode: 190 });
    expect(keyDescriptorFor('.').keyCode).not.toBe(46);
  });

  it('given_a_hyphen_when_mapped_then_it_is_not_the_insert_key', () => {
    expect(keyDescriptorFor('-')).toEqual({ code: 'Minus', keyCode: 189 });
  });

  it('given_letters_and_digits_when_mapped_then_they_use_their_own_keys', () => {
    expect(keyDescriptorFor('a')).toEqual({ code: 'KeyA', keyCode: 65 });
    expect(keyDescriptorFor('Z')).toEqual({ code: 'KeyZ', keyCode: 90 });
    expect(keyDescriptorFor('7')).toEqual({ code: 'Digit7', keyCode: 55 });
  });

  it('given_an_unmapped_symbol_when_mapped_then_no_key_code_is_sent', () => {
    for (const ch of ['@', '!', '_', '€', 'é']) expect(keyDescriptorFor(ch)).toEqual({ code: '', keyCode: 0 });
  });

  it('given_every_char_of_an_email_when_mapped_then_none_collides_with_an_editing_key', () => {
    const editing = new Set([8, 9, 13, 27, 33, 34, 35, 36, 37, 38, 39, 40, 45, 46]);
    for (const ch of 'alex.o-neil+qa@example.co.uk') expect(editing.has(keyDescriptorFor(ch).keyCode)).toBe(false);
  });
});
