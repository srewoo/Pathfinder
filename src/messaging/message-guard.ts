/**
 * Trust boundary for messages reaching the service worker.
 *
 * Every command the worker accepts — clear all data, start a crawl, run tests,
 * capture cookies — is a privileged operation, and before this guard the handler
 * ignored `sender` entirely. Two independent checks now sit in front of it:
 *
 *   1. **Sender policy.** Only this extension's own pages (the side panel) may
 *      issue commands. Content scripts never message the worker — they only
 *      answer it — so a message that arrives with `sender.tab` set is, by
 *      construction, not one we sent, and is refused. This closes the path where
 *      a compromised renderer of any page could drive the extension.
 *   2. **Shape.** The message is parsed against a strict schema: unknown types,
 *      unknown fields, wrong types and oversized values are rejected before any
 *      handler runs, so a handler can trust what TypeScript says it received.
 */
import { z } from 'zod';
import type { BackgroundMessage } from './messages';

const MAX_ID = 200;
const MAX_TEXT = 20_000;
const MAX_LIST = 5_000;
/** OpenAPI specs and screenshots are large; bound them rather than trust them. */
const MAX_BLOB = 25 * 1024 * 1024;

const id = z.string().min(1).max(MAX_ID);
const text = z.string().max(MAX_TEXT);
const httpUrl = z
  .string()
  .max(4_096)
  .refine((value) => {
    try {
      const { protocol } = new URL(value);
      return protocol === 'http:' || protocol === 'https:';
    } catch {
      return false;
    }
  }, 'must be an http(s) URL');
const optionalOrigin = httpUrl.optional();
const runScoped = z.object({ runId: id.optional() }).strict();
const requestScoped = z.object({ requestId: id.optional() }).strict();
const concurrency = z.number().int().min(1).max(16).optional();

const bare = <T extends string>(type: T) => z.object({ type: z.literal(type) }).strict();
const withPayload = <T extends string, P extends z.ZodTypeAny>(type: T, payload: P) =>
  z.object({ type: z.literal(type), payload }).strict();

const MESSAGE_SCHEMAS = [
  withPayload('START_CRAWL', z.object({ url: httpUrl, renderJavaScript: z.boolean().optional() }).strict()),
  bare('STOP_CRAWL'),
  withPayload('QUERY_KNOWLEDGE', z.object({
    query: text.min(1), topK: z.number().int().min(1).max(100).optional(), filterUrl: httpUrl.optional(),
  }).strict()),
  withPayload('START_EXPLORATION', z.object({
    depth: z.number().int().min(0).max(50),
    singlePageOnly: z.boolean().optional(),
    singlePageStrict: z.boolean().optional(),
    includeDangerous: z.boolean().optional(),
    submitForms: z.boolean().optional(),
    freshRescan: z.boolean().optional(),
  }).strict()),
  bare('STOP_EXPLORATION'),
  bare('STOP_TESTS'),
  withPayload('REEXPLORE_PAGE', z.object({ url: httpUrl }).strict()),
  bare('LEARN_FLOWS'),
  withPayload('GENERATE_TESTS', z.object({ flowId: id }).strict()),
  withPayload('RUN_TEST', z.object({ testCaseId: id, targetOrigin: optionalOrigin }).strict()),
  withPayload('RUN_SELECTED_TESTS', z.object({
    testCaseIds: z.array(id).max(MAX_LIST), concurrency, targetOrigin: optionalOrigin,
  }).strict()),
  z.object({
    type: z.literal('RUN_ALL_TESTS'),
    payload: z.object({ rerunAll: z.boolean().optional(), concurrency, targetOrigin: optionalOrigin }).strict().optional(),
  }).strict(),
  withPayload('CHECK_STABILITY', z.object({
    testCaseId: id, attempts: z.number().int().min(1).max(50).optional(), targetOrigin: optionalOrigin,
  }).strict()),
  withPayload('RESUME_TEST', z.object({
    testCaseId: id, startFromStep: z.number().int().min(0).max(10_000), targetOrigin: optionalOrigin,
  }).strict()),
  withPayload('LIST_MODELS', z.object({
    provider: z.enum(['openai', 'anthropic', 'google', 'chrome-builtin']),
    apiKey: z.string().max(1_000),
    baseUrl: httpUrl.optional(),
  }).strict()),
  withPayload('PREVIEW_TESTS', z.object({ tests: z.array(z.unknown()).max(MAX_LIST) }).strict()),
  bare('EXPORT_PLANS'),
  withPayload('IMPORT_TESTS', z.object({ tests: z.array(z.unknown()).max(MAX_LIST) }).strict()),
  withPayload('EXPAND_TEST_CASE', z.object({
    title: text.min(1),
    description: text,
    type: z.enum(['positive', 'negative', 'edge']),
    steps: z.array(text).max(500).optional(),
    // Free text from the test form; the planner resolves relative paths against
    // the target origin, so this is bounded, not URL-validated.
    startUrl: z.string().max(4_096).optional(),
    executionPresetId: id.optional(),
  }).strict()),
  withPayload('REGENERATE_TEST_CASE', z.object({ testCaseId: id, additionalContext: text }).strict()),
  bare('GET_STATUS'),
  bare('OPEN_SIDE_PANEL'),
  bare('CLEAR_ALL_DATA'),
  bare('TAKE_SCREENSHOT'),
  bare('START_RECORDING'),
  bare('STOP_RECORDING'),
  bare('GET_RECORDED_ACTIONS'),
  withPayload('PARSE_OPENAPI_SPEC', z.object({ specJson: z.string().max(MAX_BLOB) }).strict()),
  withPayload('COMPARE_SCREENSHOTS', z.object({
    baseline: z.string().max(MAX_BLOB), current: z.string().max(MAX_BLOB), threshold: z.number().min(0).max(1).optional(),
  }).strict()),
  withPayload('CAPTURE_AUTH_COOKIES', z.object({ presetId: id, url: httpUrl }).strict()),
  withPayload('VERIFY_AUTH', z.object({ presetId: id }).strict()),
  withPayload('EXPORT_HTML_REPORT', runScoped),
  withPayload('EXPORT_JUNIT_XML', runScoped),
  withPayload('EXPORT_RUN_TRACE', runScoped),
  withPayload('EXPORT_TESTABILITY_REPORT', runScoped),
  z.object({
    type: z.literal('EXPORT_TEST_IR'),
    payload: z.object({ testCaseIds: z.array(id).max(MAX_LIST).optional() }).strict().optional(),
  }).strict(),
  withPayload('EXPORT_JSON_REPORT', runScoped),
  bare('GET_TEST_TRENDS'),
  withPayload('START_SCREENCAST', z.object({ tabId: z.number().int().nonnegative() }).strict()),
  withPayload('STOP_SCREENCAST', z.object({ tabId: z.number().int().nonnegative() }).strict()),
  withPayload('TEST_WEBHOOK', z.object({
    url: httpUrl, headers: z.record(z.string().max(200), z.string().max(4_096)).optional(),
  }).strict()),
  z.object({
    type: z.literal('GET_HAR_IMPACT'),
    payload: z.object({ runId: id.optional(), requestId: id.optional() }).strict().optional(),
  }).strict(),
  z.object({ type: z.literal('RUN_A11Y_AUDIT'), payload: requestScoped.optional() }).strict(),
  z.object({
    type: z.literal('VALIDATE_API_CONTRACTS'),
    payload: z.object({ runId: id.optional(), requestId: id.optional() }).strict().optional(),
  }).strict(),
  z.object({ type: z.literal('GET_COST_REPORT'), payload: requestScoped.optional() }).strict(),
  bare('RESET_COST_COUNTERS'),
  bare('CAPTURE_API_BASELINE'),
  bare('CLEAR_API_BASELINE'),
] as const;

export const BackgroundMessageSchema = z.discriminatedUnion('type', [...MESSAGE_SCHEMAS]);

type ParsedMessage = z.infer<typeof BackgroundMessageSchema>;

// Compile-time drift checks: every parsed message is a valid BackgroundMessage,
// and every BackgroundMessage type has a schema. Adding a message type without a
// schema fails the typecheck rather than failing closed at runtime.
const _parsedIsAssignable = (m: ParsedMessage): BackgroundMessage => m;
type MissingSchemas = Exclude<BackgroundMessage['type'], ParsedMessage['type']>;
const _noMissingSchemas: [MissingSchemas] extends [never] ? true : MissingSchemas = true;
void _parsedIsAssignable;
void _noMissingSchemas;

/** The parts of `chrome.runtime.MessageSender` the policy reads. */
export interface SenderLike {
  id?: string;
  url?: string;
  tab?: unknown;
}

/**
 * True only for this extension's own pages.
 *
 * `sender.id` alone is not enough: content scripts share the extension id. The
 * absence of `tab` and an extension-scheme URL are what distinguish the side
 * panel from a content script running inside some web page.
 */
export function isTrustedSender(sender: SenderLike, extensionId: string): boolean {
  if (!extensionId || sender.id !== extensionId) return false;
  if (sender.tab !== undefined) return false;
  return typeof sender.url === 'string' && sender.url.startsWith(`chrome-extension://${extensionId}/`);
}

export type GuardResult =
  | { ok: true; message: BackgroundMessage }
  | { ok: false; error: string };

/** Apply both checks. The error names the failing rule but never echoes the payload. */
export function guardBackgroundMessage(
  raw: unknown,
  sender: SenderLike,
  extensionId: string
): GuardResult {
  if (!isTrustedSender(sender, extensionId)) {
    return { ok: false, error: 'Rejected: message did not come from a Pathfinder page' };
  }
  const parsed = BackgroundMessageSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.join('.') || 'message';
    return { ok: false, error: `Rejected: invalid ${where} (${issue?.message ?? 'malformed'})` };
  }
  return { ok: true, message: parsed.data };
}
