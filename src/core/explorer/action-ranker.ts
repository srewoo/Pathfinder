/**
 * AI-Guided Exploration Agent (Chrome Extension)
 *
 * Instead of clicking every visible button on a page, this module asks the AI
 * to look at the interactive elements and rank which ones are most likely to
 * reveal NEW functionality — forms, modals, navigation paths, settings panels, etc.
 *
 * The AI returns a prioritised list (up to MAX_AI_ACTIONS). The explorer clicks
 * those first, then every other safe control on the page — ranking decides
 * order, not coverage.
 * One AI call per page.
 */

import type { AIClientInterface } from '../ai/ai-client';
import type { InteractiveElement } from '../../storage/schemas';
import { PROMPTS } from '../ai/prompt-templates';
import { parseJSON, isAgentActionsShape } from '../ai/validators';
import { createLogger } from '../../utils/logger';

const log = createLogger('action-ranker');
/** The ranker orders the work; every gated target is still clicked afterwards. */
const MAX_AI_ACTIONS = 60;
/** Elements shown to the ranker (was 100 — dense pages lost the rest from ranking). */
const MAX_RANKER_CANDIDATES = 300;

export interface AgentAction {
  selector: string;
  action: 'click';
  description: string;
  expectedOutcome: 'new_page' | 'modal' | 'dropdown' | 'form' | 'unknown';
  priority: number;
}

/**
 * Ask the AI which interactive elements on the current page are worth clicking
 * to discover new functionality. Returns a priority-sorted list (highest first).
 *
 * @param currentUrl       - URL of the page being explored.
 * @param title            - Page title.
 * @param elements         - Visible interactive elements from scanPage().
 * @param discoveredUrls   - Pages already found (AI avoids re-navigating to these).
 * @param exploredSelectors - Selectors already clicked on this page (AI skips these).
 * @param aiClient         - AI client for the ranking call.
 */
export async function getAgentActions(
  currentUrl: string,
  title: string,
  elements: InteractiveElement[],
  discoveredUrls: Set<string>,
  exploredSelectors: Set<string>,
  aiClient: AIClientInterface
): Promise<AgentAction[]> {
  // Filter to clickable, unexplored candidates. Off-viewport elements are kept
  // (the click action scrolls them into view) but in-viewport ones are ranked
  // first so the AI's token budget favours what's immediately on screen.
  const candidates = elements.filter((el) => {
    if (exploredSelectors.has(el.selector)) return false;
    const isClickable =
      el.tag === 'button' ||
      el.tag === 'a' ||
      el.role === 'button' ||
      el.role === 'tab' ||
      el.role === 'menuitem' ||
      el.role === 'option';
    return isClickable;
  });

  if (candidates.length === 0) return [];

  const elementList = [...candidates.filter((el) => el.visible), ...candidates.filter((el) => !el.visible)]
    .slice(0, MAX_RANKER_CANDIDATES) // stay within token budget
    .map((el, i) => {
      const label = el.ariaLabel || el.text || '';
      const testId = el.testId ? ` data-testid="${el.testId}"` : '';
      return `${i + 1}. selector="${el.selector}"${testId} text="${label.slice(0, 60)}" tag=${el.tag}`;
    })
    .join('\n');

  const knownUrlsList = [...discoveredUrls].slice(0, 50).join('\n') || '(none yet)';

  const prompt = PROMPTS.explorationGuidance;
  let raw: string;
  try {
    raw = await aiClient.chat(
      [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user(currentUrl, title, elementList, knownUrlsList) },
      ],
      { temperature: 0.1, jsonMode: true, maxTokens: 4500 }
    );
  } catch (err) {
    log.warn(`Agent explorer AI call failed for ${currentUrl}: ${err}`);
    return [];
  }

  // Validate the LLM output against a schema guard rather than trusting a raw
  // JSON.parse — the model can return prose, truncated JSON, or the wrong shape.
  const result = parseJSON(raw, isAgentActionsShape);
  if (!result.ok) {
    log.warn(`Agent explorer discarded malformed AI response for "${title || currentUrl}": ${result.error}`);
    return [];
  }

  const actions: AgentAction[] = result.value.actions
    .map((a) => ({
      selector: a.selector,
      action: 'click' as const,
      description: a.description ?? '',
      expectedOutcome: (a.expectedOutcome as AgentAction['expectedOutcome']) ?? 'unknown',
      priority: a.priority ?? 0,
    }))
    .sort((a, b) => b.priority - a.priority)
    .slice(0, MAX_AI_ACTIONS);
  log.info(`Agent explorer: ${actions.length} actions ranked for "${title || currentUrl}"`);
  return actions;
}
