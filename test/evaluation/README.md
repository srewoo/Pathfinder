# Evaluation

Does Pathfinder find the bug, and does it keep quiet when there isn't one?

The unit and integration suites answer "is the code correct". This answers a
different question, and it is deliberately a separate command because the two
should not be confused: a run that reports **7 of 7 defects detected, 0 false
positives** is a measurement, not a pass.

## Commands

| Command | Tier | Needs |
|---|---|---|
| `npm run evaluate` | `deterministic-dom` | Nothing — runs anywhere |
| `npm run evaluate:browser` | `real-browser` | Playwright + Chromium, and a **display** |
| `npm run evaluate:model` | `live-model` | An API key and model id in the environment — **skips** without them |

No production access is needed for the first two. The fixtures are local files served
on `127.0.0.1`; no outbound network is used. The live-model tier is the exception by
design: it sends prompts (page DOM and a one-line test intent — no application
data) to the configured model provider, and only when you give it a key.

The browser tier cannot run headless: a persistent context is the only way to
load an unpacked MV3 extension, and headless Chrome does not start MV3 service
workers. On a headless CI box it needs `xvfb-run`. If it cannot launch, it
**fails** — a tier that did not run must never report success.

### The tier is the driver

Both tiers run the *same* `SCENARIOS` against the *same* fixtures. Only the
`Driver` implementation changes — `JsdomDriver` or `PlaywrightDriver` — and both
call the shipped `evaluateActionability`, so there is one implementation of
actionability across tiers. A different conclusion between them is therefore a
difference in what can be *observed*, never in what was tested.

## The tiers, and what each one entitles you to claim

This distinction is the point. A number is only as good as the tier it came
from, so every report states its tier and carries the caveat inline.

**`mocked`** — hand-built page models (`fake-driver.ts`), used by the unit
suite. Says something about internal consistency and nothing about real HTML.

**`deterministic-dom`** — real fixture HTML in jsdom **with the page scripts
executing**, and the engine under test unstubbed: locator resolution, the
actionability evaluator, the healing ladder, verdict computation. This is what
`npm run evaluate` runs.

It cannot see:

- **layout** — jsdom computes none, so visibility comes from attributes and
  inline styles. An element hidden by a stylesheet rule reads as visible, and
  occlusion and motion-stability cannot be evaluated at all.
- **trusted input** — actions dispatch synthetic events.
- **the real network** — `fetch` is stubbed per scenario.
- **the content script and CDP dispatch** — not exercised at all.

The full list lives in the header of `jsdom-driver.ts`, next to the code that
has the limitation.

**`real-browser`** — a real Chrome page with the built extension loaded,
against the served fixture. Adds what the deterministic tier structurally
cannot see:

- **real layout** — an element hidden by a stylesheet rule, collapsed to zero
  height, or scrolled out of the document is judged correctly;
- **trusted input** — real browser events, so a control that ignores synthetic
  ones behaves as it does for a user;
- **occlusion** — Playwright refuses a click on a covered element;
- **the real network** — requests leave the browser and are answered by the
  fixture server, so a failing response is observed rather than simulated;
- **request interception that actually blocks**, which the deterministic tier
  has to refuse rather than pretend to enforce.

It still does **not** drive the extension's side panel. It exercises the engine
through the `Driver` port against a real browser, and the extension is loaded
(so a manifest or service-worker failure surfaces), but no scenario clicks
through the panel's own UI.

**`live-model`** — a real model generates the tests; the harness runs them.
`npm run evaluate:model`. This is the only tier that says anything about
generation quality, and the only one whose numbers vary run to run.

Configuration (environment):

| Variable | Default | Meaning |
|---|---|---|
| `PATHFINDER_EVAL_API_KEY` | — | Required. Absent → **SKIPPED** |
| `PATHFINDER_EVAL_MODEL` | — | Required, exact model id. Absent → **SKIPPED** |
| `PATHFINDER_EVAL_PROVIDER` | `openai` | `openai`, `anthropic` or `google`. Anything else throws |
| `PATHFINDER_EVAL_TEMPERATURE` | `0` | Unparseable → **SKIPPED**, not assumed to be 0 |
| `PATHFINDER_EVAL_SAMPLES` | `3` | Plans generated per scenario. Must be a whole number ≥ 1 |
| `PATHFINDER_EVAL_MAX_USD` | `2` | Spend cap. New samples stop once it is reached and the run is labelled partial |

How a sample works. For each defect-detection scenario that jsdom can judge (7
of the 9 — `renamed-control-still-reached` measures healing and
`css-hidden-confirmation` needs real layout), the model is given the
`testPlanning` prompt, the compressed DOM of the page, and a one-line intent such
as "a user enters an invalid email and submits the form". It is not told the
defect, the variant, or what a good oracle would be. The reply is parsed with the
product's own `parsePlanResponse`, and that **one plan is run on both variants**.
Pairing is what lets a result be attributed to the application rather than to the
model writing a different test the second time.

| Outcome | Meaning |
|---|---|
| Detected | Passed `correct/`, failed `broken/` — only the seeded defect can explain it |
| Missed | Passed both |
| False positive | Failed an **assertion** on `correct/`. Always wrong; the hard gate |
| Not executable | A step could not run on `correct/` — invented selector, unsupported action. A generation failure, excluded from both detection and false-positive denominators |
| Unparseable | The reply had no usable steps |
| Errored | Provider or harness failure; no plan to judge. Never a success |
| Not run | Spend cap reached first |

The report records the model id, provider, temperature, max tokens, the
`testPlanning` prompt version from `prompt-versions.ts`, the fixture version and
the sample size, then every count beside its denominator, calls made and cost.
**Without credentials it prints a SKIPPED report and the test is reported by
vitest as skipped** — not passed. With credentials the test fails if any false
positive occurred, and also if no plan reached a verdict at all (a bad key must
not look like a clean run).

What it can claim: that, for this model, these settings, this prompt version and
these 7 fixtures, N of M generated plans ran, and K of them caught the seeded
defect without flagging the working app.

What it cannot claim:

- **Not the shipped planner.** `planTest` needs `chrome.*` and IndexedDB, so the
  tier uses the product's prompt, DOM compression and plan parser but not the
  tab, the interaction graph, the knowledge base or selector validation. The model
  sees a first visit to an unexplored page — a harder prompt than the product's
  after exploration. This is cold-start generation quality.
- **Not the product's executor.** Plans run through a harness runner over
  `JsdomDriver`, because the CDP step runner is bound to Chrome and its
  `visible` assertion reads layout that jsdom lacks. Every limitation of the
  deterministic tier (no layout, synthetic events, stubbed network) applies.
- **Detection is bounded by the assertion vocabulary.** Plans can assert DOM state
  and network calls; they cannot read storage. The `save-persists` defect (banner
  without a write) is invisible to any plan the schema allows, so expect it to read
  as missed whatever the model does — that is a finding about the product's oracle,
  not about the model.
- **Small samples.** 7 scenarios x 3 samples is 21 plans. At temperature 0 the
  samples are near-duplicates, so the sample size measures consistency, not
  diversity. The response cache is cleared before each call so N samples are N real
  calls, but that does not make them independent.
- **Cost is an estimate** from published prices. If the model has no published
  price the report says "cost unknown" and the spend cap cannot be enforced; the
  sample count is then the only bound.
- **Not run in this repository's checks.** Nothing here has been executed against
  a real provider by the people who wrote it; the unit suite covers scoring,
  reporting and the loop with a scripted client.

## What is measured

Every scenario runs against **both** variants, so a detection and a false
positive are measured on the same code path. Counts always carry their
denominator; a rate with nothing to divide by is reported as absent, not as 0%
or 100%.

| Measure | Meaning |
|---|---|
| Detected | Flagged the seeded defect in `broken/` |
| Missed | Did not flag it |
| False positives | Flagged `correct/` — **always wrong**, whatever the recall |
| Inconclusive | Reached no conclusion; never counted as either |
| Unstable | Repeats of the same variant disagreed with each other |

Scenarios are tagged `defect-detection` or `healing`. Only the first kind is in
the detection denominator: a renamed selector that the locator ladder recovers
from is a *testability* regression, and the test still passed — counting it as a
missed defect would understate detection, and counting a flag as a detection
would reward crying wolf. Healing scenarios are scored on whether the ladder
reached the control and reported the tier drop.

## The gates

- **Zero false positives.** Never relaxed.
- **Zero scenario crashes.**
- **Zero false clean passes** on the T01/T02 verdict shapes — a stored pass with
  a failed step, a failed generated assertion, and a high-severity oracle
  finding. These are the defects P0 fixed; this is the gate that catches them
  coming back.
- **Detection ≥ the recorded baseline** (7 of 7 on fixtures 1.0.0). Measured,
  not chosen — an earlier draft guessed 8 and the first real run contradicted it
  immediately, which is exactly why the plan requires measuring first.
- **Five repeats minimum** on the timing, healing and session scenarios. This
  exposes gross instability. It does **not** prove flake freedom and is not
  reported as if it did.

## Fixture versioning

`FIXTURE_VERSION` in `harness.ts` is `1.0.0`. A measurement is comparable only
to another taken on the same fixtures, so changing a fixture's behaviour means
bumping it and re-measuring the baseline rather than editing the number to fit.

## Blind spots are excluded, not counted as misses

A scenario can declare `requiresTier`. On any other tier it is **excluded and
reported as excluded**, rather than run and scored as a missed defect — a known
blind spot must not degrade a number that is supposed to mean something.

`css-hidden-confirmation` is the worked example: the confirmation element is in
the DOM, has no `hidden` attribute and no inline style, and is collapsed purely
by a stylesheet rule. jsdom reads it as visible, so the deterministic tier would
report a *working* application as broken. A test asserts that deliberately —
with the exclusion disabled, the deterministic tier does get it wrong — which is
the standing evidence that the real-browser tier is not redundant.

## What remains

The side panel itself is not driven. Completing that needs:

1. Opening `chrome-extension://<id>/src/sidepanel/index.html` as an ordinary
   page — Playwright cannot focus the real panel. That exercises the panel's
   code and messaging while not being the panel's own surface, a difference any
   report produced that way must state.
2. Asserting on what the service worker broadcast. The worker is detected and
   its extension id reported, but nothing listens to it.
3. Re-expressing scenarios against the panel's UI, for the claims that are
   about the product rather than the engine.
