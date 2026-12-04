/**
 * Flows for the planner A/B tier.
 *
 * The built-in set targets the dense fixture app and checks outcomes against its
 * in-memory state, so "reached the goal" never rests on the planner's own claim.
 * A real app can be measured by pointing PATHFINDER_EVAL_FLOWS at a JSON file of
 * ExternalFlow; its check is declarative (URL or visible text) because the
 * harness cannot read that app's state.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Page } from 'playwright';

export interface Flow {
  readonly name: string;
  readonly startUrl: string;
  readonly goal: string;
  /** Ground truth: did the app end in the goal state? */
  readonly reached: (page: Page) => Promise<boolean>;
}

export interface ExternalFlow {
  name: string;
  startUrl: string;
  goal: string;
  check: { urlIncludes?: string; textVisible?: string };
}

const APP = pathToFileURL(resolve(__dirname, '../planner-app/dashboard.html')).toString();

type AppState = {
  route: string;
  settingsSaved: Record<string, boolean> | null;
  projects: { name: string; status: string; visibility: string; template: string }[];
};

const state = (page: Page) => page.evaluate(() => (window as unknown as { __app: AppState }).__app);
const project = async (page: Page, name: string) => (await state(page)).projects.find((p) => p.name === name);

export const FIXTURE_FLOWS: readonly Flow[] = [
  {
    name: 'create-project',
    startUrl: `${APP}#projects`,
    goal: 'Create a new project named "Orion Launch" with Team visibility using the Kanban template',
    reached: async (p) => {
      const pr = await project(p, 'Orion Launch');
      return pr?.visibility === 'team' && pr.template === 'kanban';
    },
  },
  {
    name: 'rename-project',
    startUrl: `${APP}#projects`,
    goal: 'Rename the project "Beta Portal" to "Beta Portal v2"',
    reached: async (p) => (await project(p, 'Beta Portal v2')) !== undefined,
  },
  {
    name: 'archive-project',
    startUrl: `${APP}#projects`,
    goal: 'Archive the project "Gamma API"',
    reached: async (p) => (await project(p, 'Gamma API'))?.status === 'archived',
  },
  {
    name: 'open-archived-project',
    startUrl: `${APP}#projects`,
    goal: 'Show only archived projects, then open the project "Legacy CRM"',
    reached: async (p) => (await state(p)).route === 'project/legacy-crm',
  },
  {
    name: 'enable-weekly-digest',
    startUrl: `${APP}#home`,
    goal: 'Go to Settings, turn on the Weekly digest, and save the settings',
    reached: async (p) => (await state(p)).settingsSaved?.weeklyDigest === true,
  },
];

export function loadFlows(env: Readonly<Record<string, string | undefined>>): readonly Flow[] {
  const path = env.PATHFINDER_EVAL_FLOWS?.trim();
  const flows = path ? loadExternal(path) : FIXTURE_FLOWS;
  const only = env.PATHFINDER_EVAL_ONLY?.split(',').map((s) => s.trim()).filter(Boolean);
  return only?.length ? flows.filter((f) => only.includes(f.name)) : flows;
}

function loadExternal(path: string): Flow[] {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as ExternalFlow[];
  return raw.map((f) => {
    if (!f.name || !f.startUrl || !f.goal || !(f.check?.urlIncludes || f.check?.textVisible)) {
      throw new Error(`Flow "${f.name ?? '?'}" needs name, startUrl, goal and check.urlIncludes or check.textVisible`);
    }
    return {
      name: f.name,
      startUrl: f.startUrl,
      goal: f.goal,
      reached: async (page: Page) => {
        if (f.check.urlIncludes && !page.url().includes(f.check.urlIncludes)) return false;
        if (f.check.textVisible) {
          return page.getByText(f.check.textVisible).first().isVisible().catch(() => false);
        }
        return true;
      },
    };
  });
}
