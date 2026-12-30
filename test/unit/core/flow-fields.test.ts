// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../src/storage/indexed-db', () => ({ testCaseDB: {}, }));
vi.mock('../../../src/core/knowledge/vector-search', () => ({ searchByText: vi.fn(), formatSearchResults: vi.fn() }));
vi.mock('../../../src/core/flow/flow-store', () => ({ getAllFlows: vi.fn().mockResolvedValue([]) }));

import { fieldsOfFlow } from '../../../src/core/test-gen/test-generator';
import { labelTextWithoutControls } from '../../../src/utils/label-text';
import type { FlowStep, InteractionGraph, PageNode } from '../../../src/storage/schemas';

const page = (url: string, selectors: string[]): PageNode =>
  ({ id: url, url, title: url, visitedAt: '', elementCount: 1, formFields: selectors.map((selector) => ({ selector, type: 'text', required: true })) }) as PageNode;
const graph = { nodes: [page('https://a.test/tasks', ['#task-title', '#task-email']), page('https://a.test/projects', ['#project-name']), page('https://a.test/settings', ['#display-name'])], edges: [] } as unknown as InteractionGraph;
const step = (selector?: string): FlowStep => ({ order: 1, action: 'type', selector, description: 'x' });

describe('fieldsOfFlow', () => {
  it('given_steps_naming_a_pages_fields_then_only_that_pages_fields_are_returned', () => {
    const fields = fieldsOfFlow({ steps: [step('#task-title')], startUrl: 'https://a.test/' }, graph);
    expect(fields.map((f) => f.selector)).toEqual(['#task-title', '#task-email']);
  });
  it('given_no_matching_selectors_then_the_start_pages_fields_are_used', () => {
    const fields = fieldsOfFlow({ steps: [step(undefined)], startUrl: 'https://a.test/projects' }, graph);
    expect(fields.map((f) => f.selector)).toEqual(['#project-name']);
  });
  it('given_nothing_identifies_a_form_or_no_graph_then_no_fields', () => {
    expect(fieldsOfFlow({ steps: [step('#nope')], startUrl: 'https://a.test/elsewhere' }, graph)).toEqual([]);
    expect(fieldsOfFlow({ steps: [step('#task-title')], startUrl: undefined }, undefined)).toEqual([]);
  });
});

describe('labelTextWithoutControls', () => {
  const label = (html: string) => {
    const el = document.createElement('label');
    el.innerHTML = html;
    return el;
  };
  it('given_a_label_wrapping_a_select_then_option_text_is_not_part_of_the_label', () => {
    expect(labelTextWithoutControls(label('Priority <select><option>Low</option><option>Medium</option><option>High</option></select>'))).toBe('Priority');
  });
  it('given_a_label_wrapping_an_input_or_checkbox_then_only_the_words_remain', () => {
    expect(labelTextWithoutControls(label('Title <input value="typed">'))).toBe('Title');
    expect(labelTextWithoutControls(label('<input type="checkbox">  Private   project '))).toBe('Private project');
  });
  it('given_the_original_label_then_it_is_not_modified', () => {
    const el = label('Type <select><option>Internal</option></select>');
    labelTextWithoutControls(el);
    expect(el.querySelector('select')).not.toBeNull();
  });
});
