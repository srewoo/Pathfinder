/** Hand-written correct plans for the fixture flows — the harness self-check's known-good input. */
import type { ExecutionStep } from '../../../src/storage/schemas';

const s = (action: ExecutionStep['action'], selector?: string, value?: string): ExecutionStep =>
  ({ order: 0, action, selector, value, description: `${action} ${selector ?? ''}` });

export const REFERENCE_PLANS: Readonly<Record<string, readonly ExecutionStep[]>> = {
  'create-project': [
    s('click', '.kXyZq'), s('type', '.sc-in-7b', 'Orion Launch'), s('click', 'input[value="team"]'),
    s('select', '.sc-tpl-9d', 'kanban'), s('click', '.sc-sub-1f'),
  ],
  'rename-project': [s('click', 'tbody tr:nth-child(2) .sc-ic-7l'), s('type', '.sc-in-2g', 'Beta Portal v2'), s('click', '.sc-sv-4i')],
  'archive-project': [s('click', 'tbody tr:nth-child(3) .sc-ic-7l:nth-child(2)')],
  'open-archived-project': [s('select', '.sc-flt-2c', 'archived'), s('click', 'a[href="#project/legacy-crm"]')],
  'enable-weekly-digest': [s('click', 'a[href="#settings"]'), s('click', '[data-key="weeklyDigest"]'), s('click', '.sc-save-6a')],
};
