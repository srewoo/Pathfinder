import { describe, it, expect } from 'vitest';
import { OMITTED_REQUEST_BODY, redactRequestBody } from '../../../src/core/analysis/body-redaction';
import { graphqlOperation } from '../../../src/core/analysis/api-baseline';
import type { CapturedNetworkEntry } from '../../../src/storage/schemas';

describe('redactRequestBody', () => {
  it('given_a_json_login_body_then_the_password_and_email_are_masked_and_other_fields_kept', () => {
    const out = redactRequestBody('https://app.test/api/login', JSON.stringify({ username: 'dana', password: 'S3cret!Pass', email: 'dana@example.com', remember: true }))!;
    expect(out).not.toContain('S3cret');
    expect(out).not.toContain('dana@example.com');
    expect(JSON.parse(out)).toMatchObject({ username: 'dana', remember: true });
  });

  it('given_a_form_encoded_login_body_then_the_password_is_masked', () => {
    const out = redactRequestBody('https://app.test/login', 'username=dana&password=S3cret%21Pass&next=%2Fhome')!;
    expect(out).not.toContain('S3cret');
    expect(out).toContain('username=dana');
    expect(out).toContain('next=%2Fhome');
  });

  it('given_a_graphql_body_then_the_operation_survives_and_variables_do_not', () => {
    const url = 'https://app.test/graphql';
    const out = redactRequestBody(url, JSON.stringify({ operationName: 'UpdateUser', query: 'mutation UpdateUser($p: String!) { updateUser(password: $p) { id } }', variables: { p: 'S3cret!Pass' } }))!;
    expect(out).not.toContain('S3cret');
    expect(graphqlOperation({ url, requestBody: out } as CapturedNetworkEntry)).toBe('UpdateUser');
  });

  it('given_a_body_that_cannot_be_inspected_then_only_a_marker_is_kept', () => {
    expect(redactRequestBody('https://app.test/upload', '------WebKitFormBoundary\r\nsecret file contents')).toBe(OMITTED_REQUEST_BODY);
    expect(redactRequestBody('https://app.test/graphql', 'not json')).toBe(OMITTED_REQUEST_BODY);
  });

  it('given_no_body_then_undefined', () => {
    expect(redactRequestBody('https://app.test/x', undefined)).toBeUndefined();
    expect(redactRequestBody('https://app.test/x', '')).toBeUndefined();
  });

  it('given_a_token_under_an_innocent_key_then_the_value_pattern_still_masks_it', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop';
    expect(redactRequestBody('https://app.test/api/x', JSON.stringify({ data: jwt }))).not.toContain(jwt);
    expect(redactRequestBody('https://app.test/x', `data=${jwt}&page=2`)).not.toContain(jwt);
  });
});
