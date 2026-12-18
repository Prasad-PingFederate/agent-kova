# Agent Kova — Master Test Cases & Automated Verification Matrix

Every feature in Agent Kova is backed by deterministic TypeScript unit/API tests (`npm test`, discovering all `src/**/*.test.ts` and `server/**/*.test.ts` suites) and Playwright headless Chromium E2E tests (`npm run test:e2e`, running [agent-kova.spec.ts](tests/e2e/agent-kova.spec.ts)). Both suites run automatically in GitHub Actions (`.github/workflows/deploy-vercel.yml`).

---

## 1. UI/UX Consistency, Accessibility & Navigation (`TC-001` – `TC-005`)

| Test ID | Feature / Screen | Steps | Expected Result | Automation |
|---|---|---|---|---|
| `TC-001` | Navigation & Page Parity | Open all sidebar sections (`Studio`, `Agent`, `Apps`) | Sidebar labels match breadcrumbs/headers (`Skills Registry`, `Soul & Identity`, `Sparks Studio`); zero duplicate header CTAs on `Device Monitor`, `Creative Studio`, `Decision Model`. | `tests/e2e/agent-kova.spec.ts` (`TC-001..005`) |
| `TC-002` | Primary & Outline CTA Consistency | Inspect CTA fills across all views | Primary action buttons use unified cobalt (`#1D4ED8`); secondary buttons use uniform zinc outlines (`border-zinc-*`). | `tests/e2e/agent-kova.spec.ts` (`TC-001..005`) |
| `TC-003` | Typography Minimum (`>= 12px`) | Measure computed `fontSize` across visible buttons, labels, links, inputs on all views | Zero interactive or body text elements render below `11.5px` (12px target minimum). | `tests/e2e/agent-kova.spec.ts` (`TC-001..005`) |
| `TC-004` | Clean Branding & Jargon Removal | Search rendered UI across Workspace, Skills, Automations, Decision Model, Sales Agent | Zero competitor names (`Hermes`, `OpenClaw`, `Mem0`, `Twenty CRM`, `Firecrawl`, `CrewAI`) and zero internal jargon (`+ noul`, `0-tok check`) displayed to users. | `tests/e2e/agent-kova.spec.ts` |
| `TC-005` | Model Engine Hub Modal | Open Model Engine Hub in dark/light mode | Displays 3 balanced cards (`Kova Cloud (Gemini 4)`, `NVIDIA & Open Cloud`, `Local LLM (Your PC)`) with neutral zinc surfaces and closes cleanly. | `tests/e2e/agent-kova.spec.ts` (`TC-001..005`) |

---

## 2. Workflow Studio (`TC-006` – `TC-010`)

| Test ID | Feature / Screen | Steps | Expected Result | Automation |
|---|---|---|---|---|
| `TC-006` | Canvas Auto-Fit & Edge Legibility | Open `Workflow Studio` on Desktop (`1440×900`) | All starter DAG node cards fit inside `[data-testid="workflow-canvas-surface"]` with no right-edge clipping; SVG edge badges render `>= 12px`. | `tests/e2e/agent-kova.spec.ts` (`TC-006..010`) |
| `TC-007` | Deterministic Workflow Execution | Click `Run Workflow` in Test Run panel | Graph resolves `{{#node.var#}}` templates, evaluates `IF/ELSE` branches, skips inactive branch cleanly, and renders `[data-testid="workflow-final-output"]`. | `tests/e2e/agent-kova.spec.ts`, `src/lib/workflowEngine.test.ts`, `server/apiSurface.test.ts` |
| `TC-008` | Studio Tabs Navigation | Switch `Workflow Canvas`, `Knowledge (RAG)`, `Prompt IDE`, `Logs & API` | Tabs wrap cleanly without horizontal clipping on desktop & mobile. | `tests/e2e/agent-kova.spec.ts` |
| `TC-009` | Hybrid BM25 RAG & Safe Transform | Query Knowledge Base chunks & run deterministic `transform` nodes | Returns ranked relevant excerpts and executes safe expressions without `eval`. | `src/lib/workflowEngine.test.ts` |
| `TC-010` | Portable DSL Round-Trip & Cycle Guard | Export and import workflow DSL JSON; submit cyclic graph | Valid DAG imports cleanly; cyclic graphs are rejected cleanly (`400` in API). | `src/lib/workflowEngine.test.ts`, `server/apiSurface.test.ts` |

---

## 3. Code Studio, Sandbox & Virtual Terminal (`TC-011` – `TC-014`)

| Test ID | Feature / Screen | Steps | Expected Result | Automation |
|---|---|---|---|---|
| `TC-011` | Isolated Test Sandbox Verification | Click `Run Tests` in Code Studio or call `POST /api/code/verify` | Executes virtual TypeScript unit tests under Node permission isolation and blocks `node:fs` / `node:child_process`. | `tests/e2e/agent-kova.spec.ts`, `server/apiSurface.test.ts`, `server/secretsProxy.test.ts` |
| `TC-012` | Static Code Defect Audit | Call `POST /api/code/audit` on code with unsafe patterns (`eval`) | Flags defect severity deterministically with 0 LLM tokens. | `src/lib/codeAnalyzer.test.ts`, `server/apiSurface.test.ts` |
| `TC-013` | Virtual Terminal & Git Operations | Open `Terminal`, count Clear buttons, run `help` & `git status` | Exactly 1 Clear button visible; virtual filesystem, `git add/commit/diff/branch/reset`, and command autocomplete work locally. | `tests/e2e/agent-kova.spec.ts`, `src/lib/terminalEngine.test.ts`, `src/lib/virtualGit.test.ts` |
| `TC-014` | GitHub OAuth & Push/Pull Sync | Encrypt OAuth session cookie, filter secrets/`.env`/`node_modules`, test GitHub Push/Import | AES-256-GCM session cookies reject tampering; secrets never stage or push; Pull/Import button opens repository sync modal. | `server/openRouterAndGithub.test.ts`, `src/lib/githubSync.test.ts` |

---

## 4. CI Autopilot & Standalone Runner (`TC-015` – `TC-018`)

| Test ID | Feature / Screen | Steps | Expected Result | Automation |
|---|---|---|---|---|
| `TC-015` | Zero-Run Empty State Accuracy | Open `CI Autopilot` before syncing or simulating runs | KPI card displays `"No data yet"` (never `"100% pass rate"` across 0 runs). | `tests/e2e/agent-kova.spec.ts` (`TC-015..018`), `src/lib/ciAutopilotEngine.test.ts` |
| `TC-016` | Simulated 2h Failed Run & Triage | Click `Simulate Failed Run` | Populates failed jobs/cases, displays `Retry Flaky Jobs`, `Send Update`, and `Auto-Fix` inspector actions. | `tests/e2e/agent-kova.spec.ts`, `server/ciAutopilot.test.ts` |
| `TC-017` | Webhook Security & Loop Prevention | `POST /api/ci-autopilot/webhook/github` without secret / bad HMAC / `kova-autofix/` branch | Fails closed without `CI_WEBHOOK_SECRET`, rejects bad HMAC signatures, blocks infinite auto-fix loops. | `server/ciAutopilot.test.ts` |
| `TC-018` | Standalone Runner Bundle & SSRF Block | Build `standalone-ci-autopilot/` package & test `/api/ci-autopilot/notify` | Generates valid `ci-autopilot-agent.mjs` using `gh auth login`; notification webhook rejects loopback/private IPs. | `src/lib/standaloneCiAppBundle.test.ts`, `server/ciAutopilot.test.ts` |

---

## 5. OpenSky Desktop Control, Voice Commands & Local OS Bridge (`TC-019` – `TC-024`)

| Test ID | Feature / Screen | Steps | Expected Result | Automation |
|---|---|---|---|---|
| `TC-019` | Instant Local Voice/Text Command | Type `"Hey Sky, open Google Chrome"` and press Enter in `Device Monitor` | Executes locally with `0-ms Local Command` privacy badge; normalizes app alias to `chrome` without cloud API call. | `tests/e2e/agent-kova.spec.ts` (`TC-019..024`), `src/lib/openskyEngine.test.ts` |
| `TC-020` | Stateful Scroll Follow-Up | Run `"scroll down"` then `"a little more"` within 15 seconds vs after 20 seconds | Follow-up scroll repeats same direction within 15s and expires after timeout. | `src/lib/openskyEngine.test.ts` |
| `TC-021` | Visual Numbered Pins & Labels | Run `"hide numbers"` / `"show numbers"` and `"point to Save"` | Toggles overlay button state & renders target marker ring/callout cleanly. | `tests/e2e/agent-kova.spec.ts`, `src/lib/openskyEngine.test.ts` |
| `TC-022` | 14-Action Batch Validation | Submit out-of-bounds coordinates (`x=1200`), un-allowlisted app, or malformed chord | Strict validator rejects invalid steps cleanly (`<= 8` steps, `0..1000` grid bounds, valid chord). | `src/lib/openskyEngine.test.ts` |
| `TC-023` | Ask-First Risk Gate & Voice Consent | Enter `"type rm -rf /"` or target `"Pay Now"` with LLM `effect: "none"` | Triggers interactive `Desktop action approval review` (`Risk: RUN` / `DELETE` / `PAY`); local classifier cannot be bypassed; voice parser accepts exact `"Allow"` and broad refusals. | `tests/e2e/agent-kova.spec.ts`, `src/lib/openskyEngine.test.ts` |
| `TC-024` | Local OS Bridge Loopback Server | Start generated `kova-local-bridge.mjs` on `127.0.0.1` | Rejects missing/bad `X-Kova-Token` (`401`), exposes `capabilities: ['fs', 'exec', 'opensky_desktop']`, runs safe overlay steps, blocks traversal & un-allowlisted apps. | `src/lib/localBridge.test.ts` |

---

## 6. Decision Model, Sales Agent, Cloud LLMs & Security (`TC-025` – `TC-030`)

| Test ID | Feature / Screen | Steps | Expected Result | Automation |
|---|---|---|---|---|
| `TC-025` | Decision Model `+ Yes / No` | Open `Decision Model`, click `+ Yes / No`, test `/api/decision/evaluate` | Renders `Yes / No` in UI without exposing internal `'noul'` token; adds binary card cleanly; server validates empty requests with `400`. | `tests/e2e/agent-kova.spec.ts`, `server/apiSurface.test.ts` |
| `TC-026` | Sales Agent & Mail/Voice Pipeline | Verify `Sales Agent`, SMTP/IMAP mail SSRF checks, Brevo inbound webhook & WebRTC voice signaling | Displays neutral labels (`Omnichannel`, `CRM Kanban`, `4-Agent SDR Squad`, `Web Markdown Crawler`, `Account Memory`); autonomous loop & P2P WebRTC checks pass. | `tests/e2e/agent-kova.spec.ts`, `server/autonomousSalesLoop.test.ts`, `server/salesSimulator.test.ts` |
| `TC-027` | Google Workspace Single Sign-In | Open `Google Workspace` while unauthenticated | At most 1 Google Sign-In CTA displayed; calendar & tasks validators enforce clean schemas. | `tests/e2e/agent-kova.spec.ts`, `src/lib/googleTasks.test.ts`, `src/lib/googleWorkspace.test.ts` |
| `TC-028` | Skills Registry & Scheduled Tasks | Open `Skills Registry` & `Scheduled Tasks` modal | Displays `Featured Skills Starter Pack` and `Decision Condition Gate` without jargon or truncated card titles. | `tests/e2e/agent-kova.spec.ts` |
| `TC-029` | OpenRouter $5 Cap & NVIDIA NIM Cloud | Test catalog ranking (`amazon/ergo-1.0`, `openrouter/free`), $5 USD hard stop & `NVIDIA_API_KEY` SSE bridge | Free models filter cleanly, $5 cap halts overrun, NVIDIA/HF SSE streaming finishes cleanly on Vercel Node 22. | `server/openRouterAndGithub.test.ts`, `server/cloudOpenLlm.test.ts`, `src/lib/cloudOpenModels.test.ts` |
| `TC-030` | Cryptography, SSRF & Public SEO | Test HKDF/AES-256-GCM/HMAC ledger, `/api/web/extract` metadata block, `/overview`..`/sitemap.xml` | Tampered ciphertexts fail closed; private/loopback/metadata URLs return `>= 400`; SEO routes return `200`. | `server/cryptoSecurity.test.ts`, `server/publicPages.test.ts`, `server/apiSurface.test.ts` |

---

## 7. Mobile Responsive Layout (`375×812`) (`TC-031` – `TC-035`)

| Test ID | Feature / Screen | Steps | Expected Result | Automation |
|---|---|---|---|---|
| `TC-031` | Mobile Navigation Drawer | Open hamburger menu on `375×812`, toggle `Apps`, navigate modules | Drawer opens/closes smoothly with zero overlap or broken focus. | `tests/e2e/agent-kova.spec.ts` (`TC-031..035`) |
| `TC-032` | Mobile Code Studio Editor | Navigate to `Code Studio` at `375×812` | Code editor `<textarea>` is visible (`width >= 280px`, `height >= 180px`) via 3-tab mobile workbench switcher. | `tests/e2e/agent-kova.spec.ts` (`TC-031..035`) |
| `TC-033` | Mobile Workflow Studio | Navigate to `Workflow Studio` at `375×812` | Tabs wrap cleanly without horizontal page overflow (`scrollWidth <= clientWidth + 2`). | `tests/e2e/agent-kova.spec.ts` |
| `TC-034` | Mobile CI Autopilot & Sales Agent | Navigate to `CI Autopilot` and `Sales Agent` at `375×812` | Panels flow within single outer scroll with zero horizontal overflow. | `tests/e2e/agent-kova.spec.ts` |
| `TC-035` | Mobile Device Monitor (OpenSky) | Navigate to `Device Monitor` at `375×812` | OpenSky command input, Voice, Numbers, Stop buttons wrap cleanly without overflow or console errors. | `tests/e2e/agent-kova.spec.ts` |
