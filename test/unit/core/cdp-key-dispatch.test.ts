import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * Chrome inserts text for a `keyDown` that carries `text`. Following it with a
 * separate `char` event inserted the character a second time, so typing "Room"
 * produced "RRoooomm" in a live app. Each key press must carry its text on
 * exactly one event — and a modified press (Ctrl+A) must carry none.
 */
const sendCommand = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  sendCommand.mockResolvedValue({});
  vi.stubGlobal('chrome', {
    debugger: {
      attach: vi.fn().mockResolvedValue(undefined),
      sendCommand,
      onEvent: { addListener: vi.fn(), removeListener: vi.fn() },
      onDetach: { addListener: vi.fn() },
    },
    tabs: { onRemoved: { addListener: vi.fn() } },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function keyEvents(run: (c: typeof import('../../../src/core/cdp/cdp-client')) => Promise<void>) {
  vi.resetModules();
  const client = await import('../../../src/core/cdp/cdp-client');
  await client.attach(1);
  sendCommand.mockClear();
  await run(client);
  return sendCommand.mock.calls
    .filter(([, method]) => method === 'Input.dispatchKeyEvent')
    .map(([, , params]) => params as { type: string; text?: string });
}

const textCarrying = (events: { text?: string }[]) => events.filter((e) => e.text);

describe('CDP key dispatch', () => {
  it('given a printable key when pressed then exactly one event carries its text', async () => {
    const events = await keyEvents((c) => c.dispatchKeyPress(1, 'R', 'R'));
    expect(textCarrying(events)).toHaveLength(1);
    expect(textCarrying(events)[0].text).toBe('R');
  });

  it('given a word when typed then the text events spell it exactly once', async () => {
    const events = await keyEvents((c) => c.dispatchType(1, 'Room'));
    expect(textCarrying(events).map((e) => e.text).join('')).toBe('Room');
  });

  it('given a modifier is held when a letter is pressed then no event carries text (Ctrl+A must not type "a")', async () => {
    const events = await keyEvents((c) => c.dispatchKeyPress(1, 'a', undefined, 2));
    expect(textCarrying(events)).toHaveLength(0);
    expect(events.map((e) => e.type)).toEqual(['rawKeyDown', 'keyUp']);
  });

  it('given Enter when pressed then it carries "\\r" so the browser performs implicit form submission', async () => {
    const events = await keyEvents((c) => c.dispatchKeyPress(1, 'Enter'));
    expect(events.map((e) => e.type)).toEqual(['keyDown', 'keyUp']);
    expect(textCarrying(events).map((e) => e.text)).toEqual(['\r']);
  });

  it('given a named key without text like Escape when pressed then it is a raw key down and up', async () => {
    const events = await keyEvents((c) => c.dispatchKeyPress(1, 'Escape'));
    expect(events.map((e) => e.type)).toEqual(['rawKeyDown', 'keyUp']);
  });
});
