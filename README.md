# Pathfinder

**An AI test-authoring agent in your browser.** Crawl, explore, learn, generate, and execute browser tests.

Pathfinder is a Chrome extension that maps a web application, proposes end-to-end tests from what it found, and runs them — without test scripts, CI infrastructure, or a Selenium grid.

It does not produce a fully tested product, and it is not a replacement for a test suite a team owns. It produces a **starting point that is grounded in the application as it actually is**, labelled with how much of each claim was observed rather than inferred. What it covers, what it cannot, and how that is measured are set out in [Measured scope](#measured-scope) — read that before relying on a number from it.

---

## Objective

Reduce the manual effort of writing, maintaining and debugging browser-based end-to-end tests, and make the residual uncertainty visible rather than hidden. Pathfinder explores an application, proposes tests grounded in what it observed, executes them, and reports how much of each result rests on observation versus inference.

---

## The Problem

End-to-end testing is broken:

- **Writing tests is slow.** A single E2E test takes 30-60 minutes to author — locating selectors, handling async waits, managing test data, writing assertions.
- **Tests are fragile.** A single CSS class rename or layout change breaks dozens of tests. Teams spend more time fixing tests than writing features.
- **Infrastructure is heavy.** Playwright, Cypress, and Selenium require CI pipelines, Docker containers, headless browsers, and dedicated DevOps effort to run reliably.
- **Coverage is sparse.** Most teams only automate 10-20% of their test cases because the cost of writing and maintaining E2E tests is too high. The rest stays in spreadsheets as manual QA.
- **No application awareness.** Traditional tools record or script against raw DOM — they don't understand what the app does, what forms exist, or how pages connect.

The result: teams ship with either insufficient test coverage or unsustainable maintenance costs.

---

## The Solution

Pathfinder is an **AI-native testing agent** that runs entirely inside Chrome. It:

1. **Crawls your documentation** to understand your product (Knowledge Base)
2. **Explores your application** autonomously to map pages, forms, navigation, and modals (Explorer)
3. **Learns user workflows** from the exploration data and documentation (Flow Learning)
4. **Generates test cases** — positive, negative, and edge — grounded in real application data (Test Generation)
5. **Executes tests** against live pages with retry logic and self-healing selectors (Execution Engine)
6. **Reports results** with detailed step-by-step breakdowns, screenshots, and CI/CD-compatible exports (Results)

No backend. No cloud infrastructure. No test scripts. Just a Chrome extension and an LLM API key.


---

## Measured scope

Every number this product reports carries the thing that makes it readable: a
denominator, and the tier it was measured on. This section is the reference for
what those numbers mean — and for what the product does not do.

### Verdicts

A test result has one canonical verdict, computed in `src/core/report/result-adapter.ts`
and used identically by the panel, the exports and the reports.

| Verdict | Meaning |
|---|---|
| `PASS` | Every step passed, no high-severity finding, and no locator had to be healed. |
| `NEEDS_REVIEW` | Passed, but something undermines the pass: a high-severity oracle finding (the UI reported success while the server was never called), or any healed locator. |
| `FAIL` | A step failed, a generated assertion failed, or execution errored. |

A pass also becomes `NEEDS_REVIEW` when the run itself proved less than it appears to:

| Finding | When |
|---|---|
| `write-blocked` | The test triggered a POST/PUT/PATCH/DELETE and Pathfinder refused it because the run was read-only. The app never received the request, so "saved" was not tested. |
| `plan-incomplete` | The planner stopped before reaching the test's goal (stuck on a step, or looping). The steps that ran passed; the outcome was not checked. Such a plan is never saved for replay. |
| `outcome-unchecked` | The test submits a change and no assertion follows it. |

`NEEDS_REVIEW` is not a soft failure — it is a pass whose evidence is weaker
than a pass normally implies, and the reason is always shown alongside it.

### Coverage metrics

Exploration reports three distinct things, which are never merged into one
percentage:

| Metric | Denominator | Says |
|---|---|---|
| Coverage ratio | Pages discovered | How much of what was found was mapped. Self-referential: an explorer that finds one page and maps it scores 100%. |
| Risk-weighted coverage | Risk units across discovered pages | The same, weighted by forms, sensitive fields, observed mutating endpoints and auth gating — so skipping a checkout page costs more than skipping an about page. |
| Untested paths | — | Discovered but never visited. Resumable. |
| Unsupported | — | Structurally unreachable, e.g. cross-origin frames. **Not** resumable, and never added to untested paths. |

Discovery counts are never labelled as executed-test coverage.

### Flow provenance

A flow carries three independent dimensions (`src/core/flow/flow-provenance.ts`):

- **observed** — steps that match actions the explorer actually performed;
- **documented** — expectations backed by retrieved documentation;
- **replay-validated** — a generated test was executed and passed.

Generating a test is not evidence of anything. A passing run stops counting as
validation once the flow is re-learnt into a different shape, and that lapse is
reported as *out of date* rather than reverting to *never run*.

### Retrieval metrics

Retrieval evaluation runs on two tiers, and a report always names its tier,
embedding model, corpus version and sample size:

- **`synthetic-index`** — a hand-built index. Tests ranking arithmetic. Says
  nothing about semantic quality.
- **`actual-embeddings`** — the real model over the labelled corpus in
  `test/evaluation/retrieval-corpus.ts`. Needs credentials; **reports as SKIPPED
  when they are absent, never as a pass**.

### Defect-detection evaluation

`npm run evaluate` (deterministic DOM) and `npm run evaluate:browser` (real
Chrome, needs a display) run the same scenarios against paired working/broken
fixture applications and report detection, misses and false positives with
denominators. See `test/evaluation/README.md` for what each tier entitles you
to claim. The real-browser tier currently reports 16 of 16 seeded defects
detected across 8 defect scenarios, 0 false positives over 21 correct-variant
runs, in roughly 25 seconds of scenario time.

### Retention

Everything is local. Graphs, flows, tests, results, screenshots, screencast
frames and the vector index live in IndexedDB in the browser profile; settings
live in `chrome.storage.local`. Nothing is sent anywhere except to the LLM
provider (or gateway) you configure.

**Media is capped.** After every run, the oldest results lose their screenshots
and screencast frames until stored media fits under the cap (Settings → Privacy
& Data, default 200 MB). Verdicts, steps and errors are always kept, and a
pruned result says so rather than looking as if nothing was captured.
Exploration screenshots (opt-in) are not covered by the cap.

### Privacy and access

- **Site access is per app.** The content script is not declared for every
  site. It is registered only for origins you grant (Explore, Crawl and Run ask
  on first use) and injected on demand, so it never runs on pages you browse.
- **Only the side panel can command the worker.** Messages from anything other
  than the extension's own pages are refused, and every message is checked
  against a strict schema before a handler sees it
  (`src/messaging/message-guard.ts`).
- **Personal data is redacted before AI calls** (on by default). Emails, card
  numbers, phone numbers, SSNs and API tokens become placeholders on the way out
  and are restored in the reply, so generated tests still contain real values.
  Names, addresses and screenshots sent to vision models are **not** redacted.
- **The API key can stay off disk.** "Forget the API key when the browser
  closes" keeps it in `chrome.storage.session` only. Or point Pathfinder at
  your organisation's LLM gateway and leave the key empty, so no secret is
  stored in the browser at all.

### Limitations

- **Cross-origin frames are not scanned.** Same-origin frames are. A page whose
  sign-in or payment step lives in a third-party iframe is reported as having
  unsupported coverage, not as fully mapped.
- **The side panel's own UI is not driven by the evaluation harness.** The
  engine is exercised through the `Driver` port against a real browser; no
  scenario clicks through the panel.
- **The live-model tier needs your credentials** (`npm run evaluate:model`). It
  measures cold-start generation on the fixture apps, not the full planner; it
  reports SKIPPED without a key, never a pass. See `test/evaluation/README.md`.
- **Five repeats** on the timing and healing scenarios expose gross
  instability. They do not prove flake freedom and are not reported as if they
  did.
- **Link-derived in-page views are capped at five per page** (configurable via
  `maxLinkTabsPerPage`). The shortfall is warned about; the per-visit cost has
  not been measured against a real tabbed application, so the default has not
  been raised on a guess.

### Commands

| Command | What it does |
|---|---|
| `npm test` | Unit and integration suites |
| `npm run evaluate` | Defect-detection evaluation, deterministic DOM tier |
| `npm run evaluate:browser` | The same scenarios in real Chrome with the built extension (needs a display) |
| `npm run evaluate:model` | Live-model tier: a real model generates tests for the fixtures (needs `PATHFINDER_EVAL_API_KEY`, `PATHFINDER_EVAL_MODEL`) |
| `npm run test:ci -- plans.json` | Replay exported tests in headless Chromium (see Running in CI) |
| `npm run build` | Production extension bundle into `dist/` |
| `npx eslint .` | Lint |
| `npx tsc --noEmit` | Typecheck |

---

## Features

### Knowledge Base
- Automated site crawling with configurable depth (1-5 levels) and page limits
- Content extraction, semantic chunking (512-1024 tokens with overlap), and vector embedding
- **Local embeddings (free)** via Transformers.js all-MiniLM-L6-v2 — no API cost for indexing
- Optional vision LLM analysis of screenshots and images in documentation
- RAG-powered context injection into every AI operation
- Export/import knowledge bases as JSON for team sharing

### Explorer
- Autonomous breadth-first exploration of any web application
- Discovers pages, forms, modals, navigation paths, and interactive elements
- Captures form field metadata: types, constraints (required, minLength, maxLength, pattern), options, and CSS selectors
- **Read-only by default** — maps forms and fields without submitting. Form/modal submission (which mutates the live app with test data) is opt-in via `submitForms`; use only against a sandbox account.
- Records form submission outcomes — success messages, error messages, validation states (when `submitForms` is enabled)
- Builds an **Interaction Graph** (pages as nodes, navigation as edges) used by all downstream features
- Runs in a **dedicated background tab** so your active tab stays usable
- **Never visits a URL that ends the session** (`/logout`, `/signout`…), whether it was found as a link, in a framework's route list, or after a click
- **Holds back controls that cannot be undone** unless form submission is on: delete and its icon-only forms, and also pay, buy, place order, transfer, refund, publish, deploy, send, invite, approve, reject, disable, suspend (plus common Spanish, French, German and Portuguese labels)
- Stops, with the reason, if request protection cannot be installed on the tab
- On a mid-run auth-wall, attempts session recovery via an execution preset instead of aborting
- Configurable depth (1-5 levels), max pages, and per-page exploration budget (default 90s, configurable)

### Flow Learning
- AI-powered extraction of user workflows from exploration data + documentation
- A workflow that fills a form but omits the save gets the submit step added from the explored page
- Navigation checks are one per page (its shortest route), not one per path; flows are grouped into Workflows, Validation and limits, and Navigation
- Classifies flows as exploration-sourced, documentation-sourced, or hybrid
- Infers start URLs with confidence scoring (high/medium/low)
- One-click test generation from any learned flow

### Test Generation

**One-Line Runner** — paste natural language test descriptions, one per line:
```
User can sign in with valid credentials
Login shows an error for wrong password
Admin can create a new project
```
Pathfinder expands each line into a detailed, executable test plan with real selectors, real URLs, and realistic test data — all grounded in the application map and knowledge base.

**Flow-Based Generation** — generates 5+ test cases per workflow (positive, negative, edge cases) with field-constraint-aware test data.

**Structured Import** — import test cases from JSON files with schema validation.

### Test Execution Engine
- Converts plain-text test steps into executable browser actions via AI planning
- **Supported actions:** click, type, select, check/uncheck, scroll, hover, drag-drop, file upload, keyboard shortcuts, dialog handling, conditional logic, loops, value capture
- **Dual execution modes:** Content script events (fast) or Chrome DevTools Protocol trusted events (reliable)
- **Three-attempt retry:** original plan → doubled timeouts → fresh re-plan
- **Self-healing selectors:** DOM similarity matching → attribute-based generation → AI regeneration. Healing repairs locators only: an assertion that found its element and failed on content is never healed, a candidate must match exactly one element, and a selector that only names a kind of element (`button`, `[role="button"]`) is rejected. Any healed locator makes the result `NEEDS_REVIEW`.
- **Writes are opt-in.** Test runs block POST/PUT/PATCH/DELETE by default. Turn on **Allow tests to write to the app** on the Tests tab to let tests create, change and delete data — against a test environment. While it is off, a test that needs a write is reported as `NEEDS_REVIEW`, never `PASS`.
- **Outcome assertions from observation.** During interactive planning, after a submit, Pathfinder asserts what it saw happen: the write request and its status, the app's own message, the typed value appearing on the page, the new URL. Assertions that only confirm a clicked button is still visible are dropped.
- **Authentication management:** session verification and re-login by replaying the sign-in steps saved in a preset (typed exactly as written; sign-in is allowed to submit even in a read-only run). Pathfinder does not read the browser's cookie jar.
- **CAPTCHA and second factor:** not solved. A run that reaches one pauses, brings the tab forward, tells you in the panel, and continues once you are through (5-minute limit).
- **Preflight checks:** Tab availability, content script health, auth state, cross-origin detection
- Concurrent execution (1-4 tests in parallel, each in its own tab)

### Execution Presets
- Reusable personas with auth context (e.g., "Admin User", "Free Tier Customer")
- Setup steps executed before every test in the preset
- Bind any test to a preset for consistent execution context

### Record and Replay
- Capture real user interactions directly in the browser
- Generates reliable CSS selectors (data-testid > id > aria-label > name > DOM path)
- Converts recorded actions to executable test steps

### Results and Reporting
- Pass/fail/error dashboard with duration and healing metrics
- Step-by-step execution timeline with error messages and screenshots
- **Export formats:** JSON, HTML (viewable in browser), JUnit XML (CI/CD compatible)
- Webhook notifications for CI/CD integration (per-test or per-suite)

### AI Provider Support
| Provider | Chat Models | Embedding |
|----------|------------|-----------|
| **OpenAI** | GPT-4o, GPT-4 Turbo | text-embedding-3-small/large |
| **Anthropic** | Claude 3.5 Sonnet, Claude 3 Opus | API fallback |
| **Google** | Gemini 2.0 Flash, Gemini Pro | text-embedding-004 |
| **Chrome built-in** | Gemini Nano, on-device (Prompt API) | Local only |
| **Local** | — | all-MiniLM-L6-v2 (free, offline) |

**Chrome built-in (Gemini Nano)** runs fully offline: no API key, no cost, and
no page content leaves the machine. It needs desktop Chrome 138+, 22 GB of free
disk, and a GPU with more than 4 GB VRAM (or 16 GB RAM with 4+ cores). The model
downloads once, from a click in Settings. It is a much smaller model than the
cloud options: prompts that exceed its context window are trimmed (middle of
the largest block, marked), and planning quality is lower. **No measurement in
this repository covers its test quality.** The live-model evaluation runs in
Node, where the on-device model does not exist.

---

## How to Use

### Installation
1. Clone the repository and install dependencies:
   ```bash
   npm install
   ```
2. Build the extension:
   ```bash
   npm run build
   ```
3. Open Chrome → `chrome://extensions` → Enable Developer Mode → **Load unpacked** → select the `dist/` folder.

### Setup
1. Click the Pathfinder icon in Chrome to open the side panel.
2. Go to **Settings** (gear icon) and configure:
   - **AI Provider:** Choose OpenAI, Anthropic, Google, or Chrome built-in (on-device)
   - **API Key:** Enter your LLM API key (not needed for Chrome built-in — download the model instead)
   - **Embedding:** Local (free) is the default for a new install — no extra config needed. An install that already saved settings keeps its choice; check Settings → Embeddings.

### Workflow

**Step 1: Build Knowledge (optional but recommended)**
- Navigate to your product's documentation site
- Open the **Knowledge** tab → enter the docs URL → click **Crawl**
- Pathfinder indexes the content for RAG-powered test generation

**Step 2: Explore Your App**
- Navigate to your application's landing page
- Open the **Explore** tab → set depth (2-3 is typical) → click **Start Exploration**
- Pathfinder autonomously clicks through the app, mapping pages, forms, and navigation

**Step 3: Learn Flows**
- Open the **Flows** tab → click **Learn Flows**
- Pathfinder extracts user workflows from the exploration data and documentation

**Step 4: Generate Tests**

*Option A — One-Line Runner:*
- Open the **Tests** tab → switch to **One-Line Runner**
- Type test descriptions (one per line) → click **Expand and Run**

*Option B — From Flows:*
- Open the **Flows** tab → click **Generate Tests** on any flow

*Option C — Import:*
- Open the **Tests** tab → click **Import** → paste or upload a JSON file

**Step 5: Run Tests**
- Open the **Tests** tab → select tests → click **Run Selected** (or **Run All**)
- Watch live step-by-step execution in the **Results** tab

**Step 6: Review Results**
- Open the **Results** tab for pass/fail dashboard and detailed failure analysis
- Export as JSON, HTML, or JUnit XML for CI/CD

### Running in CI (no extension, no AI calls)

Tests that have passed in the extension can be replayed unattended in headless Chromium:

1. Tests tab → **More runs** → **Export plans**. This saves a JSON file with each test and the plan that last passed.
2. In CI:
   ```bash
   npx playwright install chromium
   npm run test:ci -- pathfinder-plans.json --base-url https://staging.example.com --junit results.xml
   ```

| Option | Effect |
|---|---|
| `--base-url <url>` | Run against this origin instead of the recorded one |
| `--allow-writes` | Let tests send POST/PUT/PATCH/DELETE (blocked by default, as in the extension) |
| `--fail-on-review` | Exit 1 when a test needs review, not only when one fails |
| `--grep <text>` | Only tests whose title contains the text |
| `--junit <file>` / `--json <file>` | Write a report |
| `--timeout <ms>` | Per-step timeout (default 10000) |

Exit code 0 means every test that ran passed; 1 means a failure (or nothing could run); 2 means bad arguments.

What it does not do: it makes no AI calls, so it cannot plan a test that has never passed (those are listed as skipped), and it does not heal selectors. File upload, conditional, loop and captured-value steps are not supported and fail the test that contains them.

---

## Who Benefits from Pathfinder

| Role | How Pathfinder Helps |
|------|-------------------|
| **Solo developers / indie hackers** | Get E2E test coverage without writing test code or setting up CI infrastructure. Just explore and generate. |
| **Startup engineering teams** | Ship faster with confidence. Generate tests from one-liners during sprint planning, run them before every deploy. |
| **Manual QA engineers** | Convert your spreadsheet test cases into automated tests instantly. Paste your manual checks into the One-Line Runner. |
| **QA leads and managers** | Raise automation coverage without writing each test by hand. How far depends on the app; this repository has not measured it. |
| **Frontend developers** | Catch regressions in minutes, not days. Self-healing selectors mean tests survive your CSS refactors. |
| **Product managers** | Write test cases in plain English ("User can create a project") and have them execute as real browser tests. |
| **DevOps / Platform teams** | JUnit XML export and webhook notifications integrate directly into existing CI/CD pipelines. |
| **Enterprise QA departments** | Fewer tests break on a renamed id or class, and a repaired locator is flagged for a person to confirm. The size of the saving has not been measured here. |

---

## Cost Analysis

### Pathfinder vs. Traditional E2E Tools

| Dimension | Pathfinder | Playwright / Cypress | Selenium Grid | Cloud Testing (BrowserStack, LambdaTest) |
|-----------|---------|---------------------|---------------|------------------------------------------|
| **Test authoring** | AI-generated from one-liners or exploration. Minutes per test. | Hand-written code. 30-60 min per test. | Hand-written code. 30-60 min per test. | Hand-written or recorded. 20-45 min per test. |
| **Infrastructure** | None. Runs in Chrome. | Local or CI runner. Docker for parallelism. | Selenium Hub + browser nodes. Significant DevOps. | Cloud-hosted. Managed but vendor-locked. |
| **Maintenance** | Self-healing selectors recover from renamed attributes and moved elements; a test whose locator had to be healed is flagged for review rather than silently passed. | Manual selector updates on every UI change. | Same as Playwright + grid maintenance. | Manual selector updates + vendor dashboard management. |
| **CI/CD integration** | Headless command-line runner (`npm run test:ci`), JUnit XML and webhooks. | Native. Excellent CI support. | Native but complex to configure. | API-based. Good but vendor-specific. |
| **Learning curve** | Paste one-liner. Click run. | Learn Playwright API, async patterns, selectors. | Learn Selenium API + grid setup + Docker. | Learn vendor API + dashboard + plan limits. |
| **Parallel execution** | 1-4 concurrent tabs (local). | Unlimited with CI workers. | Unlimited with grid nodes. | Unlimited (pay per parallel session). |
| **Application awareness** | Full — knows pages, forms, fields, navigation, docs. | None — works against raw DOM. | None. | None (some offer AI selectors but no app model). |

### Cost Breakdown

| Cost Category | Pathfinder | Playwright MCP / Playwright | Selenium | Cloud Testing |
|--------------|---------|---------------------------|----------|---------------|
| **Tool license** | Free (open source) | Free (open source) | Free (open source) | $29-$499+/month |
| **LLM API cost** | ~$0.01-0.05 per test generation (GPT-4o). ~$0.002 per healing attempt. Local embeddings are free. | N/A (no AI) or ~$0.01-0.10 per MCP call if using AI | N/A | Included or N/A |
| **Infrastructure** | $0 (runs in browser) | $0 local / $50-500/mo CI runners | $100-1000/mo for grid | $29-499/mo per plan |
| **Engineering time (authoring)** | ~5 min/test (one-liner + review) | ~45 min/test (code + debug) | ~45 min/test | ~30 min/test |
| **Engineering time (maintenance)** | Lower, not zero: healed locators need confirming (unmeasured) | ~15 min/test/month (selector fixes) | ~15 min/test/month | ~10 min/test/month |
| **Headcount** | 0 dedicated automation engineers needed | 1-3 automation engineers | 1-3 + DevOps for grid | 1-2 automation engineers |

### Example: 200 Test Cases

| Metric | Pathfinder | Playwright | Selenium Grid | BrowserStack |
|--------|---------|-----------|---------------|-------------|
| **Initial authoring** | ~17 hours | ~150 hours | ~150 hours | ~100 hours |
| **Monthly maintenance** | ~2 hours | ~50 hours | ~50 hours + infra | ~33 hours |
| **Monthly infra cost** | ~$5 (LLM API) | ~$200 (CI runners) | ~$500 (grid) | ~$199 (plan) |
| **Annual total cost** | ~$84 (API) + 41 eng-hours | ~$2,400 (infra) + 750 eng-hours | ~$6,000 (infra) + 750 eng-hours | ~$2,388 (license) + 496 eng-hours |

*Engineering hour costs not included — multiply by your loaded rate ($75-200/hr) for full comparison.*

### Pathfinder vs. Playwright MCP (AI-Assisted)

Playwright MCP adds AI capabilities to Playwright via Model Context Protocol. Key differences:

| Aspect | Pathfinder | Playwright MCP |
|--------|---------|---------------|
| **Setup** | Install extension. Enter API key. Done. | Install Playwright + MCP server + configure AI provider + write connection code. |
| **Application model** | Builds a persistent graph of your app (pages, forms, nav). Reuses across test runs. | No persistent app model. Each session starts fresh. |
| **Knowledge integration** | Crawls your docs, indexes them, uses RAG in every AI call. | No documentation awareness. Relies on prompt context only. |
| **Self-healing** | Three-strategy pipeline (DOM similarity → attribute selectors → AI). Runs automatically on failure. | Depends on MCP implementation. Typically requires re-prompting. |
| **Test persistence** | Tests saved in IndexedDB. Re-run anytime. Export to JUnit XML. | Tests are ephemeral prompts unless you save them as code. |
| **Execution presets** | Auth personas, setup steps, cookie management built-in. | Manual session management per test. |
| **Cost per test run** | ~$0.01-0.05 (planning + healing if needed). Cached plans are free. | ~$0.05-0.20 per run (every run requires AI planning — no caching). |

---

## Future Scope

### Near-Term
- **Visual regression testing** — pixel-diff screenshots between test runs to catch unintended UI changes
- **API contract testing** — leverage the OpenAPI parser to validate API responses alongside UI tests
- **Test case prioritization** — AI-powered risk scoring to run the most important tests first
- **Scheduled test runs** — cron-based execution with automatic result notifications

### Mid-Term
- **Multi-browser support** — extend beyond Chrome to Firefox and Edge via WebDriver BiDi
- **Team collaboration** — shared knowledge bases, test libraries, and execution presets via cloud sync
- **Natural language test editing** — modify existing tests by describing changes in plain English
- **Flaky test detection** — statistical analysis of test results to identify and quarantine unreliable tests
- **Performance metrics capture** — Core Web Vitals (LCP, INP, CLS) measured during test execution

### Long-Term
- **Autonomous regression agent** — continuous background testing that detects regressions as code is deployed
- **Test impact analysis** — map code changes to affected test cases using git diff + application graph
- **Cross-application testing** — test workflows that span multiple services (e.g., admin panel + customer portal)
- **Self-improving test suite** — feedback loops where test failures refine the application model and generate better tests over time
- **On-premise LLM support** — run with local models (Llama, Mistral) for organizations that cannot send data to external APIs

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| **Runtime** | Chrome Extension (Manifest V3) |
| **Language** | TypeScript (ES2023, strict mode) |
| **UI** | React 18, Zustand, TailwindCSS |
| **Build** | Vite 5 + @crxjs/vite-plugin |
| **AI** | OpenAI, Anthropic, Google, Chrome built-in Gemini Nano (multi-provider) |
| **Local ML** | Transformers.js (all-MiniLM-L6-v2) |
| **Storage** | IndexedDB (8 stores), Chrome Storage API |
| **Browser Automation** | Content Scripts + Chrome DevTools Protocol |
| **Testing** | Vitest, Playwright |

---

## Project Structure

```
pathfinder/
├── src/
│   ├── background/       # Service worker — orchestrates all operations
│   ├── content/          # Content scripts — DOM actions, element detection
│   ├── core/
│   │   ├── ai/           # LLM providers (OpenAI, Anthropic, Google, Chrome built-in, local)
│   │   ├── knowledge/    # Crawler, extractor, chunker, embedder, vector search
│   │   ├── explorer/     # Autonomous UI exploration, interaction graph
│   │   ├── flow/         # Workflow learning and persistence
│   │   ├── test-gen/     # Test generation, import, expansion
│   │   ├── planner/      # Test → execution plan conversion with caching
│   │   ├── executor/     # Test runner, auth manager, preflight, webhooks
│   │   ├── healing/      # Self-healing selectors (3-strategy pipeline)
│   │   ├── cdp/          # Chrome DevTools Protocol client
│   │   ├── recorder/     # User interaction recording
│   │   └── openapi/      # API spec parsing
│   ├── storage/          # IndexedDB, Chrome Storage, schemas
│   ├── messaging/        # Type-safe IPC between extension components
│   ├── sidepanel/        # React UI (components + Zustand stores)
│   └── utils/            # Logging, hashing, reporting, DOM utilities
├── test/                 # Unit, integration, and E2E tests
├── manifest.json         # Extension configuration
├── vite.config.ts        # Build configuration
└── package.json
```

---

## License

[Add your license here]
