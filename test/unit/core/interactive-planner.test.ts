import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PageSnapshot } from '../../../src/storage/schemas';

vi.mock('../../../src/core/explorer/page-scanner', () => ({
  getPageSnapshot: vi.fn(),
}));
// Execution routes through the CDP driver (fix.md §3), not the content script.
vi.mock('../../../src/core/step-executor', () => ({
  executeStep: vi.fn(),
  canExecuteStep: vi.fn().mockReturnValue(true),
  releaseTab: vi.fn(),
}));
vi.mock('../../../src/utils/dom-compress', () => ({
  serializeCompressedDOM: vi.fn(() => 'compressed-dom'),
}));

const { interactivePlan } = await import('../../../src/core/planner/interactive-planner');
const { getPageSnapshot } = await import('../../../src/core/explorer/page-scanner');
const { executeStep } = await import('../../../src/core/step-executor');

const aiClient = { chat: vi.fn(), embed: vi.fn() };

const snap: PageSnapshot = {
  url: 'https://x.com/',
  title: 't',
  elements: [],
  domCompressed: '',
  capturedAt: new Date().toISOString(),
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getPageSnapshot).mockResolvedValue(snap);
  // The content script reports the real outcome; a successful action resolves
  // with { success: true }. executeStep now inspects this instead of treating
  // any resolved response as success.
  vi.mocked(executeStep).mockResolvedValue({ success: true } as never);
});

describe('interactivePlan', () => {
  it('given AI returns isDone immediately when planning then goalAchieved=true and zero steps', async () => {
    aiClient.chat.mockResolvedValueOnce(JSON.stringify({ action: 'click', isDone: true }));
    const result = await interactivePlan(1, 'goal', aiClient as never, 5);
    expect(result.goalAchieved).toBe(true);
    expect(result.stepsExecuted).toBe(0);
  });

  it('given isDone=true with assert step when planning then includes assert as final step', async () => {
    aiClient.chat.mockResolvedValueOnce(JSON.stringify({
      action: 'assert', selector: '.success', assertType: 'visible', isDone: true,
    }));
    const result = await interactivePlan(1, 'goal', aiClient as never, 5);
    expect(result.goalAchieved).toBe(true);
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0].action).toBe('assert');
  });

  it('given AI returns invalid JSON when planning then breaks with parse failure reason', async () => {
    aiClient.chat.mockResolvedValueOnce('not json at all');
    const result = await interactivePlan(1, 'goal', aiClient as never, 5);
    expect(result.goalAchieved).toBe(false);
    expect(result.failureReason).toBe('AI returned unparseable JSON');
  });

  it('given AI throws when planning then captures failure reason', async () => {
    aiClient.chat.mockRejectedValueOnce(new Error('rate limit'));
    const result = await interactivePlan(1, 'goal', aiClient as never, 5);
    expect(result.failureReason).toContain('rate limit');
  });

  it('given action alias "fill" when planning then normalizes to type', async () => {
    aiClient.chat
      .mockResolvedValueOnce(JSON.stringify({ action: 'fill', selector: '#x', value: 'v', description: 'fill x' }))
      .mockResolvedValue(JSON.stringify({ action: 'click', isDone: true }));
    const result = await interactivePlan(1, 'goal', aiClient as never, 3);
    expect(result.steps[0].action).toBe('type');
  });

  it('given an unknown action when planning then it is rejected (NOT silently turned into a click)', async () => {
    aiClient.chat
      .mockResolvedValueOnce(JSON.stringify({ action: 'frobnicate', selector: '#x', description: 'd' }))
      .mockResolvedValue(JSON.stringify({ action: 'click', isDone: true }));
    const result = await interactivePlan(1, 'goal', aiClient as never, 3);
    // The bogus action must not be fabricated into a real click on the page.
    expect(result.steps.some((s) => s.action === 'click' && s.description === 'd')).toBe(false);
    expect(result.goalAchieved).toBe(false);
  });

  it('given same action repeats more than threshold when planning then breaks with loop reason', async () => {
    aiClient.chat.mockResolvedValue(
      JSON.stringify({ action: 'click', selector: '#a', description: 'click a' })
    );
    const result = await interactivePlan(1, 'goal', aiClient as never, 10);
    expect(result.failureReason).toMatch(/Loop detected/);
  });

  it('given executeStep fails and retry succeeds when planning then completes step', async () => {
    aiClient.chat
      .mockResolvedValueOnce(JSON.stringify({ action: 'click', selector: '#bad', description: 'd' }))
      .mockResolvedValueOnce(JSON.stringify({ action: 'click', selector: '#good', description: 'd' }))
      .mockResolvedValue(JSON.stringify({ action: 'click', isDone: true }));
    vi.mocked(executeStep)
      .mockRejectedValueOnce(new Error('fail'))
      .mockResolvedValue({ success: true } as never);
    const result = await interactivePlan(1, 'goal', aiClient as never, 3);
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0].selector).toBe('#good');
  });

  it('given the driver reports success:false when planning then step is not recorded as passed', async () => {
    // Regression: executeStep previously treated any resolved response as
    // success, so a failed action was recorded as a verified step. It must
    // now honour { success: false } and route through the retry/stuck path.
    aiClient.chat
      .mockResolvedValueOnce(JSON.stringify({ action: 'click', selector: '#bad', description: 'd' }))
      .mockResolvedValueOnce(JSON.stringify({ action: 'click', selector: '#worse', description: 'd' }));
    vi.mocked(executeStep).mockResolvedValue({ success: false, error: 'element not found' } as never);
    const result = await interactivePlan(1, 'goal', aiClient as never, 3);
    expect(result.steps).toHaveLength(0);
    expect(result.failureReason).toMatch(/Stuck at step/);
  });

  it('given executeStep fails and retry also fails when planning then breaks with stuck reason', async () => {
    aiClient.chat
      .mockResolvedValueOnce(JSON.stringify({ action: 'click', selector: '#bad', description: 'd' }))
      .mockResolvedValueOnce(JSON.stringify({ action: 'click', selector: '#worse', description: 'd' }));
    vi.mocked(executeStep).mockRejectedValue(new Error('fail'));
    const result = await interactivePlan(1, 'goal', aiClient as never, 3);
    expect(result.failureReason).toMatch(/Stuck at step/);
  });

  it('given snapshot fetch fails when planning then continues with fallback context', async () => {
    vi.mocked(getPageSnapshot).mockRejectedValue(new Error('no snapshot'));
    aiClient.chat.mockResolvedValueOnce(JSON.stringify({ action: 'click', isDone: true }));
    const result = await interactivePlan(1, 'goal', aiClient as never, 3);
    expect(result.goalAchieved).toBe(true);
  });
});

describe('interactivePlan with indexed element selection', () => {
  const indexedSnap: PageSnapshot = {
    ...snap,
    elements: [
      { selector: '#project-name', tag: 'input', type: 'text', name: 'projectName', visible: true, position: { x: 0, y: 0, width: 1, height: 1 } },
      { selector: '#create-project', tag: 'button', text: 'Create project', visible: true, position: { x: 0, y: 0, width: 1, height: 1 } },
    ],
  };
  const done = JSON.stringify({ action: 'click', isDone: true });

  beforeEach(() => {
    vi.mocked(getPageSnapshot).mockResolvedValue(indexedSnap);
  });

  it('given the model picks an index when planning then the step uses that element\'s scanned selector', async () => {
    aiClient.chat
      .mockResolvedValueOnce(JSON.stringify({ action: 'click', index: 2, description: 'create project' }))
      .mockResolvedValue(done);
    const result = await interactivePlan(1, 'goal', aiClient as never, 3, { indexedElements: true });
    expect(result.steps[0].selector).toBe('#create-project');
    expect(result.elementSelection).toBe('index');
    expect(result.indexMisses).toBe(0);
  });

  it('given indexed mode when planning then the prompt carries the numbered list and the indexed system prompt', async () => {
    aiClient.chat.mockResolvedValue(done);
    await interactivePlan(1, 'goal', aiClient as never, 3, { indexedElements: true });
    const [messages] = aiClient.chat.mock.calls[0];
    expect(messages[0].content).toContain('ONLY by their [n] number');
    expect(messages[1].content).toContain('[2] <button> "Create project"');
  });

  it('given an out-of-range index when planning then nothing executes, the retry gets a hint, and the miss is counted', async () => {
    aiClient.chat
      .mockResolvedValueOnce(JSON.stringify({ action: 'click', index: 9, description: 'ghost' }))
      .mockResolvedValueOnce(JSON.stringify({ action: 'click', index: 1, description: 'project name' }))
      .mockResolvedValue(done);
    const result = await interactivePlan(1, 'goal', aiClient as never, 3, { indexedElements: true });
    expect(vi.mocked(executeStep)).toHaveBeenCalledTimes(1);
    expect(aiClient.chat.mock.calls[1][0][1].content).toMatch(/\[9\] does not exist/);
    expect(result.steps[0].selector).toBe('#project-name');
    expect(result.indexMisses).toBe(1);
  });

  it('given a click with a free-form selector instead of an index when planning then it is rejected as a miss', async () => {
    aiClient.chat
      .mockResolvedValueOnce(JSON.stringify({ action: 'click', selector: '#invented', description: 'x' }))
      .mockResolvedValueOnce(JSON.stringify({ action: 'click', selector: '#invented2', description: 'x' }));
    const result = await interactivePlan(1, 'goal', aiClient as never, 3, { indexedElements: true });
    expect(vi.mocked(executeStep)).not.toHaveBeenCalled();
    expect(result.steps).toHaveLength(0);
    expect(result.indexMisses).toBe(2);
    expect(result.failureReason).toMatch(/Stuck at step/);
  });

  it('given an assert on an element outside the list when planning then a selector is accepted', async () => {
    aiClient.chat
      .mockResolvedValueOnce(JSON.stringify({ action: 'assert', selector: '.toast', assertType: 'visible', description: 'toast' }))
      .mockResolvedValue(done);
    const result = await interactivePlan(1, 'goal', aiClient as never, 3, { indexedElements: true });
    expect(result.steps[0].selector).toBe('.toast');
    expect(result.indexMisses).toBe(0);
  });

  it('given navigate with a null index when planning then no element is required', async () => {
    aiClient.chat
      .mockResolvedValueOnce(JSON.stringify({ action: 'navigate', index: null, value: 'https://x.com/a', description: 'go' }))
      .mockResolvedValue(done);
    const result = await interactivePlan(1, 'goal', aiClient as never, 3, { indexedElements: true });
    expect(result.steps[0]).toMatchObject({ action: 'navigate', value: 'https://x.com/a' });
    expect(result.steps[0].selector).toBeUndefined();
  });

  it('given the flag is off when planning then the selector prompt is used and results report selector mode', async () => {
    aiClient.chat.mockResolvedValue(done);
    const result = await interactivePlan(1, 'goal', aiClient as never, 3);
    expect(aiClient.chat.mock.calls[0][0][0].content).not.toContain('[n] number');
    expect(result.elementSelection).toBe('selector');
  });
});

describe('interactivePlan rejects steps that cannot verify or do anything', () => {
  const done = JSON.stringify({ action: 'click', isDone: true });

  for (const sel of ['body', 'html', ' BODY ']) {
    it(`given an assert visible on "${sel.trim()}" when planning then it is rejected and the model is asked for a specific check`, async () => {
      aiClient.chat
        .mockResolvedValueOnce(JSON.stringify({ action: 'assert', selector: sel, assertType: 'visible', description: 'it worked' }))
        .mockResolvedValueOnce(JSON.stringify({ action: 'assert', selector: '.toast', assertType: 'visible', description: 'toast shown' }))
        .mockResolvedValue(done);
      const result = await interactivePlan(1, 'goal', aiClient as never, 3);
      expect(aiClient.chat.mock.calls[1][0][1].content).toMatch(/always passes/);
      expect(result.steps.map((s) => s.selector)).toEqual(['.toast']);
      expect(result.rejectedSteps).toBe(1);
    });
  }

  it('given a final done-assert on body when planning then the goal is not accepted as verified', async () => {
    aiClient.chat
      .mockResolvedValueOnce(JSON.stringify({ action: 'assert', selector: 'body', assertType: 'exists', description: 'done', isDone: true }))
      .mockResolvedValueOnce(JSON.stringify({ action: 'assert', selector: 'body', assertType: 'exists', description: 'done', isDone: true }));
    const result = await interactivePlan(1, 'goal', aiClient as never, 3);
    expect(result.goalAchieved).toBe(false);
    expect(result.steps).toHaveLength(0);
  });

  it('given a text assert on body with an expected value when planning then it is kept (it checks real content)', async () => {
    aiClient.chat
      .mockResolvedValueOnce(JSON.stringify({ action: 'assert', selector: 'body', assertType: 'text', assertExpected: 'Archived', description: 'shows archived' }))
      .mockResolvedValue(done);
    const result = await interactivePlan(1, 'goal', aiClient as never, 3);
    expect(result.steps[0]).toMatchObject({ selector: 'body', assertExpected: 'Archived' });
  });

  it('given press_key with no key when planning then it is rejected rather than guessed', async () => {
    aiClient.chat
      .mockResolvedValueOnce(JSON.stringify({ action: 'press_key', description: 'move to option' }))
      .mockResolvedValueOnce(JSON.stringify({ action: 'press_key', key: 'ArrowDown', description: 'move to option' }))
      .mockResolvedValue(done);
    const result = await interactivePlan(1, 'goal', aiClient as never, 3);
    expect(aiClient.chat.mock.calls[1][0][1].content).toMatch(/needs a "key"/);
    expect(result.steps[0]).toMatchObject({ action: 'press_key', key: 'ArrowDown' });
  });
});
