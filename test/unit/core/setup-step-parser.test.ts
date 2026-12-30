import { describe, it, expect } from 'vitest';
import { parseSetupStep } from '../../../src/core/executor/setup-step-parser';

describe('parseSetupStep', () => {
  it('given_a_mixed_case_password_and_selector_then_neither_is_lowercased', () => {
    const step = parseSetupStep('Type S3cret!Pass into #Password', 0);
    expect(step).toMatchObject({ action: 'type', value: 'S3cret!Pass', selector: '#Password' });
  });

  it('given_an_uppercase_command_word_then_it_still_parses', () => {
    expect(parseSetupStep('CLICK #LoginButton', 1)).toMatchObject({ action: 'click', selector: '#LoginButton' });
    expect(parseSetupStep('Navigate To https://App.test/Login?Next=/Home', 2)).toMatchObject({
      action: 'navigate',
      value: 'https://App.test/Login?Next=/Home',
    });
  });

  it('given_a_quoted_value_containing_into_then_the_whole_value_is_typed', () => {
    const step = parseSetupStep('Type "walk into Mordor" into [data-testid="Phrase"]', 0);
    expect(step).toMatchObject({ action: 'type', value: 'walk into Mordor', selector: '[data-testid="Phrase"]' });
  });

  it('given_wait_press_and_select_then_each_maps_to_its_action', () => {
    expect(parseSetupStep('wait 2000', 0)).toMatchObject({ action: 'wait', timeout: 2000 });
    expect(parseSetupStep('Press Enter', 0)).toMatchObject({ action: 'press_key', key: 'Enter' });
    expect(parseSetupStep('Select "Europe/Berlin" in #TimeZone', 0)).toMatchObject({
      action: 'select',
      value: 'Europe/Berlin',
      selector: '#TimeZone',
    });
  });

  it('given_an_unrecognised_line_then_it_is_a_click_on_that_selector_as_written', () => {
    expect(parseSetupStep('  .Btn-Primary  ', 3)).toMatchObject({ order: 3, action: 'click', selector: '.Btn-Primary' });
  });

  it('given_any_step_then_the_original_description_is_kept', () => {
    expect(parseSetupStep('Type Abc into #x', 0).description).toBe('Type Abc into #x');
  });
});
