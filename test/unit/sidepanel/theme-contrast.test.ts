/**
 * Our own palette, measured with our own WCAG checker.
 *
 * We ship an accessibility audit that flags contrast failures, and the panel it ships
 * in failed that audit in both themes: `--text-muted` at 2.37:1 across 125 elements,
 * white-on-amber pills at 2.15:1, and every semantic hue failing as light-mode text.
 *
 * These assertions read the real token values out of `index.css`, so the guard cannot
 * drift from the stylesheet — changing a colour to something illegible fails the build
 * rather than shipping.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assessContrast } from '../../../src/core/analysis/contrast';

// The system lives in two files: Console's tokens (with the light colourway) and
// the panel's own names mapped onto them in index.css.
const css = ['src/sidepanel/tokens.css', 'src/sidepanel/index.css']
  .map((file) => readFileSync(file, 'utf8'))
  .join('\n');

/** Every custom property declared in blocks with exactly this selector. */
function declarations(selector: ':root' | '.light'): Map<string, string> {
  const out = new Map<string, string>();
  const escaped = selector.replace('.', '\\.');
  const blocks = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`, 'g');
  for (const block of css.matchAll(blocks)) {
    for (const d of block[1].matchAll(/--([\w-]+):\s*([^;]+);/g)) out.set(d[1], d[2].trim());
  }
  return out;
}

const ROOT = declarations(':root');
const LIGHT = declarations('.light');

/** Resolve a custom property for a theme, following `var()` aliases. */
function token(name: string, theme: 'dark' | 'light'): string {
  const value = (theme === 'light' ? LIGHT.get(name) : undefined) ?? ROOT.get(name);
  if (!value) throw new Error(`token --${name} not found for the ${theme} theme`);
  const alias = /^var\(--([\w-]+)\)$/.exec(value);
  return alias ? token(alias[1], theme) : value;
}

/** The smallest size each token is actually used at. */
const BODY = 11;

function ratio(fg: string, bg: string, size = BODY): number {
  const v = assessContrast({ color: fg, backgroundColor: bg, fontSizePx: size, fontWeight: 400 });
  if (!v.assessable) throw new Error(`could not assess ${fg} on ${bg}`);
  return v.ratio;
}

describe.each(['dark', 'light'] as const)('%s theme text on --surface-2', (theme) => {
  const bg = () => token('surface-2', theme);

  it('given_the_three_content_text_tiers_then_each_passes_AA_at_11px', () => {
    // --text-muted is the one that mattered: 125 elements pair it with the smallest
    // size in the app, and at 2.3:1 it read as disabled, collapsing the hierarchy.
    for (const tier of ['text-primary', 'text-secondary', 'text-muted']) {
      expect(ratio(token(tier, theme), bg()), `${theme} --${tier}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('given_the_text_safe_semantic_variants_then_each_passes_AA', () => {
    // The fill/text split exists precisely because the base tokens do NOT pass here.
    for (const name of ['success-text', 'error-text', 'warning-text', 'primary-text', 'info-text']) {
      expect(ratio(token(name, theme), bg()), `${theme} --${name}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('given_a_tier_ordering_then_each_step_is_actually_dimmer_than_the_last', () => {
    // Four named tiers are worthless if two of them look the same. Primary must be
    // clearly stronger than secondary, and secondary than muted.
    const primary = ratio(token('text-primary', theme), bg());
    const secondary = ratio(token('text-secondary', theme), bg());
    const muted = ratio(token('text-muted', theme), bg());
    expect(primary).toBeGreaterThan(secondary * 1.3);
    expect(secondary).toBeGreaterThan(muted * 1.2);
  });

  it('given_text_faint_then_it_is_decoration_and_NOT_used_for_content', () => {
    // Deliberately below AA — it exists so decorative marks stop being written with a
    // content token. Anything failing AA must be unreadable-by-design, not by accident.
    expect(ratio(token('text-faint', theme), bg())).toBeLessThan(4.5);
  });
});

describe('white on a semantic fill', () => {
  it('given_a_mid_tone_semantic_then_white_text_is_NOT_used_on_it', () => {
    // The Positive/Negative/Edge pills used `text-white` on emerald (2.54:1) and amber
    // (2.15:1) — illegible. This records WHY tinted treatments are used instead: white
    // simply does not pass on these hues, so no future change should reintroduce it.
    // Console's light green is dark enough that white now clears AA on it (5.2:1),
    // so the premise holds for the amber in both modes and the green in dark only.
    // The ban itself no longer rests on this: the `text-white` source scan below
    // enforces it for every fill.
    for (const theme of ['dark', 'light'] as const) {
      expect(ratio('#ffffff', token('warning', theme)), `${theme} white on amber`).toBeLessThan(4.5);
    }
    expect(ratio('#ffffff', token('success', 'dark')), 'dark white on green').toBeLessThan(4.5);
  });

  it('given_the_amber_primary_fill_then_its_dark_ink_passes_and_white_does_not', () => {
    // Console's primary control is an amber fill carrying dark ink in both modes.
    // White fails on it, which is why `text-white` must not come back.
    for (const theme of ['dark', 'light'] as const) {
      expect(ratio(token('primary-ink', theme), token('primary', theme)), `${theme} ink on amber`).toBeGreaterThanOrEqual(4.5);
      expect(ratio('#ffffff', token('primary', theme)), `${theme} white on amber`).toBeLessThan(4.5);
    }
  });

  it('given_the_sidepanel_source_then_no_text_white_remains', () => {
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) { walk(full); continue; }
        if (!entry.name.endsWith('.tsx')) continue;
        for (const m of readFileSync(full, 'utf8').matchAll(/(?<![\w-])text-white(?![\w-])/g)) offenders.push(`${full}: ${m[0]}`);
      }
    };
    walk('src/sidepanel');
    expect(offenders).toEqual([]);
  });
});

describe('the panel does not use the raw semantic tokens as text', () => {
  it('given_the_sidepanel_source_then_no_bare_text_success_warning_error_remains', () => {
    // A sweep replaced 87 of these with the `-text` variants. This keeps them out:
    // `text-success` passes in dark and fails at 3.44:1 in light, so reintroducing one
    // would produce a bug only light-theme users ever see.
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) { walk(full); continue; }
        if (!entry.name.endsWith('.tsx')) continue;
        // Only the TEXT utility: bg-, border-, shadow-, ring- and /opacity forms are
        // fills and are meant to use the base token.
        const src = readFileSync(full, 'utf8');
        const rx = /(?<![\w-])text-(warning|success|error|primary-light|primary|info)(?![\w/-])/g;
        for (const m of src.matchAll(rx)) offenders.push(`${full}: ${m[0]}`);
      }
    };
    walk('src/sidepanel');
    expect(offenders).toEqual([]);
  });
});
