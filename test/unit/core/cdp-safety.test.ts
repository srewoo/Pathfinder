import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createPolicy } from '../../../src/core/safety/origin-policy';
import { createMutationLedger } from '../../../src/core/safety/mutation-ledger';

/**
 * The interceptor as Chrome drives it: `Fetch.requestPaused` in, a
 * continue/fail command out. Pinned because a read-only exploration refused a
 * real app's GraphQL query POSTs and the page spun forever:
 *   POST https://dsr-svc-csv-internal…/core/graphql?operationName=rooms
 */
type Listener = (source: { tabId: number }, method: string, params?: object) => void;
let listener: Listener | undefined;
const sendCommand = vi.fn();

beforeEach(() => {
  listener = undefined;
  sendCommand.mockReset().mockResolvedValue({});
  vi.stubGlobal('chrome', {
    debugger: {
      sendCommand,
      onEvent: {
        addListener: (l: Listener) => (listener = l),
        removeListener: vi.fn(),
      },
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const TAB = 7;
const policy = createPolicy({ allowedOrigins: ['https://app.example.com'] });

async function pause(request: { url: string; method: string; postData?: string; postDataEntries?: { bytes: string }[] }) {
  const { installSafety } = await import('../../../src/drivers/cdp-safety');
  const ledger = createMutationLedger();
  await installSafety(TAB, policy, ledger);
  sendCommand.mockClear();
  listener!({ tabId: TAB }, 'Fetch.requestPaused', { requestId: 'r1', resourceType: 'Fetch', request });
  await vi.waitFor(() => expect(sendCommand).toHaveBeenCalled());
  const [, command] = sendCommand.mock.calls[0];
  return { command, ledger };
}

const graphql = (query: string) => JSON.stringify({ operationName: 'rooms', query });

describe('installSafety — GraphQL in a read-only run', () => {
  it('given a GraphQL query POST to a sibling API host then it is continued, not blocked', async () => {
    const { command, ledger } = await pause({
      url: 'https://api.example.net/core/graphql?operationName=rooms',
      method: 'POST',
      postData: graphql('query rooms { rooms { id } }'),
    });
    expect(command).toBe('Fetch.continueRequest');
    // A read is not a write: the run's mutation ledger must stay empty.
    expect(ledger.entries()).toEqual([]);
  });

  it('given a GraphQL query whose body only arrives as base64 postDataEntries then it is still recognised', async () => {
    const bytes = Buffer.from(graphql('query rooms { rooms { id } }')).toString('base64');
    const { command } = await pause({ url: 'https://app.example.com/graphql', method: 'POST', postDataEntries: [{ bytes }] });
    expect(command).toBe('Fetch.continueRequest');
  });

  it('given a GraphQL mutation POST then it is failed', async () => {
    const { command } = await pause({
      url: 'https://app.example.com/graphql',
      method: 'POST',
      postData: graphql('mutation del { deleteRoom(id: 1) }'),
    });
    expect(command).toBe('Fetch.failRequest');
  });

  it('given a refused write then the ledger entry names its tab and GraphQL operation, never the variables', async () => {
    const { ledger } = await pause({
      url: 'https://app.example.com/graphql',
      method: 'POST',
      postData: JSON.stringify({ operationName: 'cloneRoom', query: 'mutation cloneRoom($id: ID!) { cloneRoom(id: $id) { id } }', variables: { id: 'secret-42' } }),
    });
    const [entry] = ledger.entries();
    expect(entry).toMatchObject({ tabId: TAB, operation: 'cloneRoom', outcome: 'refused' });
    expect(JSON.stringify(entry)).not.toContain('secret-42');
  });

  it('given a POST whose body Chrome did not expose then it is failed (fail closed)', async () => {
    const { command } = await pause({ url: 'https://app.example.com/graphql', method: 'POST' });
    expect(command).toBe('Fetch.failRequest');
  });
});
