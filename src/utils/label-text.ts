/**
 * The text of a `<label>` that wraps its control.
 *
 * `label.textContent` includes the text of everything inside the label, so
 * `<label>Priority <select><option>Low</option><option>High</option></select></label>`
 * read as "Priority LowHigh". Form controls are removed from a copy first, so
 * the label is what a person reads as the label.
 */
const CONTROLS = 'select, textarea, input, button, option, datalist';

export function labelTextWithoutControls(label: Element): string {
  const copy = label.cloneNode(true) as Element;
  for (const control of Array.from(copy.querySelectorAll(CONTROLS))) control.remove();
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
}
