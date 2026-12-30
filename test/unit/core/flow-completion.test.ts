import { describe, it, expect } from 'vitest';
import { completeFormFlow, submitControlFor, urlOfNavigateStep } from '../../../src/core/flow/flow-completion';
import { enumerateSkeletons } from '../../../src/core/flow/skeleton-enumerator';
import type { FlowStep, InteractionGraph, PageNode } from '../../../src/storage/schemas';

const node = (over: Partial<PageNode>): PageNode =>
  ({ id: over.url, url: 'https://app.test/', title: 'Page', visitedAt: '', elementCount: 1, ...over }) as PageNode;

const settings = node({
  url: 'https://app.test/settings',
  title: 'Settings',
  formFields: [
    { selector: '#display-name', type: 'text', required: true },
    { selector: '#tz', type: 'select', required: false },
  ],
  actions: [
    { selector: '#cancel', label: 'Cancel', tag: 'button', kind: 'action' },
    { selector: '#save-profile', label: 'Save changes', tag: 'button', kind: 'action' },
  ],
});
const graph = (nodes: PageNode[], edges: InteractionGraph['edges'] = []): InteractionGraph =>
  ({ nodes, edges }) as InteractionGraph;

const fill = (order: number, selector: string): FlowStep => ({ order, action: 'type', selector, value: 'x', description: 'fill' });

describe('submitControlFor', () => {
  it('given_actions_then_it_picks_the_save_control_not_cancel', () => {
    expect(submitControlFor(settings)).toEqual({ selector: '#save-profile', label: 'Save changes' });
  });
  it('given_an_observed_submit_selector_then_it_wins', () => {
    const n = node({ ...settings, formOutcomes: [{ filledFields: [], submitSelector: '#go', result: 'success' }] });
    expect(submitControlFor(n)?.selector).toBe('#go');
  });
  it('given_only_destructive_or_dismiss_controls_then_none', () => {
    const n = node({ actions: [{ selector: '#d', label: 'Delete', tag: 'button', kind: 'action' }, { selector: '#n', label: 'New project', tag: 'button', kind: 'action' }] });
    expect(submitControlFor(n)).toBeUndefined();
  });
});

describe('completeFormFlow', () => {
  it('given_a_flow_that_fills_and_stops_then_the_save_click_is_appended', () => {
    const steps = completeFormFlow([fill(1, '#display-name'), fill(2, '#tz')], graph([settings]));
    expect(steps.map((s) => s.action)).toEqual(['type', 'type', 'click']);
    expect(steps[2].selector).toBe('#save-profile');
    expect(steps.map((s) => s.order)).toEqual([1, 2, 3]);
  });
  it('given_an_observed_success_message_then_a_verify_step_follows', () => {
    const n = node({ ...settings, formOutcomes: [{ filledFields: [], submitSelector: '#save-profile', result: 'success', resultMessage: 'Settings saved' }] });
    const steps = completeFormFlow([fill(1, '#display-name')], graph([n]));
    expect(steps.at(-1)).toMatchObject({ action: 'verify', target: 'Settings saved' });
  });
  it('given_a_flow_that_already_commits_then_it_is_unchanged', () => {
    const original: FlowStep[] = [fill(1, '#display-name'), { order: 2, action: 'click', selector: '#save-profile', description: 'save' }];
    expect(completeFormFlow(original, graph([settings]))).toEqual(original);
  });
  it('given_no_fills_or_unknown_fields_or_no_graph_then_it_is_unchanged', () => {
    const nav: FlowStep[] = [{ order: 1, action: 'navigate', value: 'https://app.test/', description: 'open' }];
    expect(completeFormFlow(nav, graph([settings]))).toEqual(nav);
    expect(completeFormFlow([fill(1, '#elsewhere')], graph([settings]))).toHaveLength(1);
    expect(completeFormFlow([fill(1, '#display-name')], undefined)).toHaveLength(1);
  });
});

describe('urlOfNavigateStep', () => {
  it('given_the_url_in_value_target_or_description_then_it_is_found', () => {
    expect(urlOfNavigateStep({ order: 1, action: 'navigate', value: 'https://a.test/x', description: '' })).toBe('https://a.test/x');
    expect(urlOfNavigateStep({ order: 1, action: 'navigate', target: 'https://a.test/y', description: '' })).toBe('https://a.test/y');
    expect(urlOfNavigateStep({ order: 1, action: 'navigate', description: 'Open https://a.test/projects.html to access the Projects page.' })).toBe('https://a.test/projects.html');
  });
  it('given_no_url_then_undefined', () => {
    expect(urlOfNavigateStep({ order: 1, action: 'navigate', description: 'Open the dashboard' })).toBeUndefined();
  });
});

describe('navigation skeletons', () => {
  const urls = ['https://app.test/', 'https://app.test/projects', 'https://app.test/tasks', 'https://app.test/settings'];
  const pages = urls.map((url, i) => node({ url, title: `Page ${i}` }));
  const fullMesh = urls.flatMap((from) =>
    urls.filter((to) => to !== from).map((to) => ({ from, to, action: 'link', selector: `a[href="${to}"]`, label: to }))
  ) as InteractionGraph['edges'];

  const navFlows = (g: InteractionGraph) => enumerateSkeletons(g).filter((f) => f.coverageType === 'navigation');

  it('given_every_page_linking_to_every_other_then_there_is_one_flow_per_reachable_page', () => {
    const flows = navFlows(graph(pages, fullMesh));
    expect(flows).toHaveLength(urls.length - 1);
    expect(new Set(flows.map((f) => f.name)).size).toBe(flows.length);
  });

  it('given_a_logout_page_or_error_page_in_the_graph_then_no_flow_walks_into_it', () => {
    const logout = node({ url: 'https://app.test/logout', title: 'Signed out' });
    const broken = node({ url: 'https://app.test/help', title: '404', isErrorPage: true });
    const edges = [
      ...fullMesh,
      { from: urls[0], to: logout.url, action: 'link', selector: '#logout', label: 'Log out' },
      { from: urls[0], to: broken.url, action: 'link', selector: '#help', label: 'Help' },
    ] as InteractionGraph['edges'];
    const flows = navFlows(graph([...pages, logout, broken], edges));
    expect(flows).toHaveLength(urls.length - 1);
    expect(JSON.stringify(flows)).not.toContain('logout');
  });

  it('given_a_chain_then_a_deep_page_is_reached_by_its_shortest_route', () => {
    const chain = [
      { from: urls[0], to: urls[1], action: 'link', selector: '#a', label: 'A' },
      { from: urls[1], to: urls[2], action: 'link', selector: '#b', label: 'B' },
    ] as InteractionGraph['edges'];
    const flows = navFlows(graph(pages.slice(0, 3), chain));
    expect(flows).toHaveLength(2);
    expect(flows[1].steps.filter((s) => s.action === 'click')).toHaveLength(2);
  });
});
