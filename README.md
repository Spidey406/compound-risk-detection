# Compound Risk Monitor

A deterministic monitoring engine and supervisor dashboard that correlates co-occurring equipment, activity, and environmental anomalies per zone into explainable compound risk alerts—scored independently from telemetry confidence.

**Live demo:** https://compound-risk-monitor.onrender.com (Render free tier: first load after idle typically takes 30–60 seconds)

**Try it in 30 seconds:** open the live demo → *Simulator* → pick **2 · Combined zone** → click **Start Scenario** → click **Step** three times (alert appears at 70, escalates to 100) → **Inspect incident**.

> **SIMULATED DATA · SYNTHETIC EVENTS**  
> All telemetry, baselines, zones, playbooks, and alerts in this application are synthetic and generated for demonstration purposes only. The system never controls machinery, and co-occurrence of abnormal signals warrants inspection rather than establishing causation.

### Scenario 2 (`2 · Combined zone`) at a Glance

| Overview (3 zones, compound alert at 100 critical / 100% confidence) | Incident Detail (explanation, timeline, evidence, playbook & history) |
|---|---|
| ![Scenario 2 Overview](docs/screenshots/scenario2-overview.png) | ![Scenario 2 Incident Detail](docs/screenshots/scenario2-incident.png) |

## Why This Matters

Traditional industrial alarms fire on isolated single-sensor thresholds—noisy during routine work and blind to combinations of moderate anomalies across equipment, human activity, and the surrounding environment within the same zone. Generating plain-language, non-causal explanations alongside a timestamped evidence timeline and illustrative inspection steps helps supervisors verify what co-occurred instead of guessing behind an opaque score. Scoring telemetry confidence separately from risk ensures missing, stale, or degraded feeds reduce confidence rather than hiding real danger as "safe" or inflating risk scores.

## How Detection Works

This is a hybrid of statistical anomaly detection (median/MAD) and explainable safety rules, as the brief allows. There is no black-box model.

The detection engine (`server/src/engine/` and `server/src/services/`) runs purely on event timestamps without wall-clock calls and re-evaluates zones deterministically as telemetry arrives:

1. **Seeded baselines**: Each numeric `(machine_id, signal_type)` stream lazily seeds a baseline of 30 deterministic normal samples around the catalog `typical` and `spread` values (`median = typical`, `MAD = 0.5 × spread`) and retains up to 50 samples by appending only `normal` readings (never `watch`, `anomaly`, or `missing`). Flag signals have no baseline and classify as `anomaly` whenever `value ≠ expected`.
2. **Robust z-score and the `"watch"` tier**: Before updating a baseline, each numeric reading is scored with `z = 0.6745 × (x − median) / MAD` (falling back to `0.5 × spread` if `MAD = 0`) and checked against catalog bounds `[min, max]`. A reading is `anomaly` only when **both** outside `[min, max]` **and** `|z| ≥ 3.5`; if **exactly one** condition holds, it is classified as `watch` (displayed on the zone card as unscored awareness, never added to risk or baselines); otherwise it is `normal` (null-value `missing` readings get `reading_state = 'missing'`).
3. **Severity factor and compound scoring**: Flag anomalies have severity factor `f = 1.0`, while numeric anomalies scale linearly from `f = 0.6` at `|z| = 3.5` to `f = 1.0` at `|z| ≥ 6.0`. Per zone, the engine keeps only the strongest active condition in each category (`equipment` weight 30, `activity` weight 25, `environmental` weight 30; `contribution = round(weight × f)`). When 2 or more categories are active in the same zone, `compound_active = true` and a `+15` correlation bonus is added (`risk = min(100, Σ contributions + 15)`), mapped to `low` (`<40`), `medium` (`40–59`), `high` (`60–79`), or `critical` (`≥80`). Zones never combine.
4. **Correlation window**: Evaluation anchors to the event-time watermark `as_of` (the maximum stored event timestamp) over a configurable sliding window (default `30` min; options `5`, `10`, `15`, `30`, `60` min). Only each `(machine_id, signal_type)` pair's latest non-null reading inside `[as_of − window, as_of]` is active; a later `normal` reading marks alert evidence `resolved`, a newer anomaly for that machine and signal marks the earlier row `superseded`, and aging outside the window marks it `expired`.
5. **Feed health and confidence**: Confidence is scored independently per zone starting at `100` (or `null` before any event arrives) by inspecting the latest event per category with precedence `missing > stale > degraded > ok`: `missing` (`−25`, no event in the window or `data_quality = 'missing'`), `stale` (`−15`, age `> 600 s`), and `degraded` (`−10`, `data_quality = 'degraded'`), with `stale` + `degraded` stacking to `−25` and a minimum floor of `20`. Feed health never changes risk.
6. **Late and duplicate handling**: Events with `timestamp < watermark − 60 s` are accepted with `is_late = 1`, counted as both `late` and `accepted`, and trigger full zone re-evaluation so out-of-order data can create or escalate alerts retroactively. Replays matching `(machine_id, signal_type, normalized timestamp, value)` return HTTP `409` (`DUPLICATE_EVENT`) without modifying state or history; invalid payloads return `422`.
7. **Never auto-closing**: Once created, an open alert (`active` → `acknowledged` → `investigating` → `closed`) updates in place as conditions clear or expire. Even if active categories drop below 2 (`compound_active = false`, residual risk shown with `"no longer compound — awaiting supervisor closure"`), it stays open until a supervisor closes it (`closed` is terminal, and consumed events cannot seed a new alert).

### Worked Example: Scenario 2 (`combined_zone`)

All three events occur on `MCH_A01` in `ZONE_A` within 3 minutes (inside the default 30-minute window):

| Step | Event (`ZONE_A` / `MCH_A01`) | Reading Classification | Risk Calculation | Confidence Calculation | Alert State |
|---|---|---|---|---|---|
| `#0` (`t = 0s`) | `vibration = 9.2 mm/s` (bounds `2–5`, median `3.5`, MAD `0.25`) | `z = 15.38`, outside bounds → `anomaly`, `f = 1.0` | `equipment`: `round(30 × 1.0) = 30`; 1 category only → no bonus → **30 (`low`)** | `equipment` `ok` (`0`), `activity` `missing` (`−25`), `environmental` `missing` (`−25`) → **50%** | **0 alerts** (`compound = false`) |
| `#1` (`t = +90s`) | `maintenance_overdue = 1` (flag, expected `0`) | Flag `≠ 0` → `anomaly`, `f = 1.0` | `equipment` `30` + `activity` `25` + correlation bonus `15` = **70 (`high`)** | `equipment` `ok` (`0`), `activity` `ok` (`0`), `environmental` `missing` (`−25`) → **75%** | **1 alert created** (`active`, `compound = true`) |
| `#2` (`t = +180s`) | `ambient_temperature = 88 °C` (bounds `20–40`, median `30`, MAD `2`) | `z = 19.56`, outside bounds → `anomaly`, `f = 1.0` | `equipment` `30` + `activity` `25` + `environmental` `30` + bonus `15` = **100 (`critical`)** | `environmental` feed is now present and `ok` (`0s` old) → `75` → **100%** | **Same `alert_id` updated** (`score_updated` in history, 3 active evidence rows) |

## Architecture

```mermaid
flowchart LR
  subgraph Client["React + Vite Client (client/)"]
    UI["Overview, Incidents & Simulator Views<br/>(polls GET /api/state every 2s)"]
  end

  subgraph API["Express API + Static Host (server/src/app.js)"]
    Routes["REST Routes<br/>/api/state · /api/alerts · /api/config<br/>/api/events · /api/simulator · /api/health"]
    Ingest["ingestEvent (services/ingest.js)<br/>422 validate · 409 dedup · late check<br/>baseline & readingState classify"]
    EvalAll["evaluateAllZones / evaluateZone<br/>(services/evaluate.js)"]
    Engine["Pure Engine (server/src/engine/)<br/>conditions · risk · confidence<br/>explain · recommend"]
  end

  subgraph DB["SQLite Store (better-sqlite3)"]
    Tables[("events · baselines · ingest_log<br/>alerts · alert_evidence · alert_history · app_state")]
  end

  UI -->|"REST JSON + static bundle"| Routes
  Routes -->|"POST /events, /simulator/step"| Ingest
  Routes -->|"PUT /config"| EvalAll
  Routes -->|"GET /state, /alerts/:id, PATCH /alerts/:id/status"| DB
  Routes -->|"GET /alerts/:id"| Engine
  Ingest -->|"tx: store event + baseline"| DB
  Ingest -->|"tx: evaluate at watermark"| EvalAll
  EvalAll -->|"pure zone evaluation"| Engine
  EvalAll -->|"reconcile alerts & history"| DB
```

## Demo Scenarios

All six built-in scenarios in [`shared/scenarios.json`](shared/scenarios.json) are deterministic and verified against [`docs/SPEC.md`](docs/SPEC.md) §6:

| # | Scenario | What It Proves | Expected Checkpoints (SPEC §6) |
|---|---|---|---|
| 1 | `separate_zones` | Zones are isolated and never combine across facility boundaries. | After step 2: **0 alerts**; 3 isolated anomalies (`ZONE_A` `30` low, `ZONE_B` `25` low, `ZONE_C` `30` low); confidence `50%` each; every zone `compound = false`. |
| 2 | `combined_zone` | Cross-category anomalies in one zone create an alert at 2 categories, escalate in place on the 3rd, and recover confidence as missing feeds arrive. | Step 0: **0 alerts** (`30` low). Step 1: **1 alert** in `ZONE_A`, risk `70` (`high`), confidence `75%` (`environmental` missing `−25`), `compound = true`. Step 2: **same `alert_id`**, risk `100` (`critical`), confidence `100%`, 3 evidence rows, `score_updated` in history. |
| 3 | `condition_resolved` | A returning normal reading resolves that signal's evidence without closing the alert; shrinking the window expires older evidence while keeping supervisor closure mandatory. | Step 2: `100` (`critical`), `100%` conf. Step 3 (`38 °C` at `+8 min`): **same `alert_id`**, risk `70` (`high`), confidence `100%`, `environmental` evidence `resolved` (`contribution 0`, `peak_contribution 30`), `score_updated` in history. Switching window to `5 min` expires the older two signals (`compound = false`, risk `0`), keeping the alert open. |
| 4 | `benign_activity` | Busy-but-in-bounds operations trigger the `"watch"` tier for awareness without generating anomalies, risk points, or baseline drift. | After step 3: **0 alerts**, **0 anomalies**, risk `0` (`low`), confidence `100%`, **2 watch readings** (`motor_current` `28 A`, `worker_count` `24 persons`). |
| 5 | `stale_and_degraded` | Stale (`> 600 s`) and `degraded` feeds penalize confidence independently without altering or suppressing risk. | After step 2: **1 alert** in `ZONE_B`, risk `70` (`high`), confidence `75%` (`environmental` stale `−15`, `equipment` degraded `−10`). |
| 6 | `late_and_duplicate` | Late events (`< watermark − 60 s`) retroactively re-evaluate and escalate alerts, while exact duplicate payloads return `409` with zero state mutation. | Step 1: `ZONE_A` alert, risk `75` (`high`), confidence `75%` (`activity` missing `−25`). Step 2 (late `maintenance_overdue`): **same `alert_id`**, risk `100` (`critical`), confidence `100%`, evidence tagged `late`. Step 3 (`dup_of: 2`): HTTP `409`, no change (`accepted: 3, late: 1, duplicate: 1, invalid: 0`). |

## Judging Criteria

### Innovation
Rather than treating telemetry gaps as "safe" or alerting on isolated threshold spikes, the monitor models compound risk across three orthogonal signal categories while scoring feed confidence separately and preserving borderline anomalies in an unscored `watch` tier.

### Technical Complexity
The core engine (`server/src/engine/`) is pure, wall-clock-free, and deterministic: every event passes robust median/MAD baseline classification before normal-only updates, late events retroactively re-run `evaluateAllZones` at the watermark, normalized deduplication prevents double counting (`409`), and SQLite reconciliation updates evidence states (`active`, `resolved`, `expired`, `superseded`) idempotently with full JSON audit trails.

### Real-world Feasibility
Built around industrial safety constraints—it never issues machine commands, uses non-causal phrasing (`"co-occurred"`, `"warrants inspection"`), pairs matched evidence with illustrative inspection steps in [`shared/playbook.json`](shared/playbook.json), blocks silent auto-closure, and ships as a single self-contained Node 24 + SQLite service.

### UI/UX
The three-view dark dashboard (`Overview`, `Incidents`, `Simulator`) separates filled `RiskBadge` severity pills from outlined `ConfidenceMeter` gauges, distinguishes isolated vs. compound zone posture, visualizes active and out-of-window evidence on a shaded `EvidenceTimeline`, charts per-zone score composition with Recharts, and enforces explicit confirmation before terminal incident closure.

### Presentation
The `Simulator` view includes a sticky playback bar, expected-outcome previews, per-step presenter hints, `StepOutcomeCard` diffs, and a manual event injector, backed by deterministic test suites (`npm test`) and an end-to-end verification script (`npm run verify:live`).

## Honest Limits

- **Synthetic data only.** No real plant telemetry was used. Every signal, baseline, zone and incident is generated for demonstration.
- **Thresholds and weights are illustrative.** The category weights (30/25/30), the +15 correlation bonus, severity scaling and risk bands were chosen for the demo. They are not calibrated against incident data or any safety standard.
- **Baselines are seeded, not learned.** Each machine starts from catalog "typical" values and adapts only by adding normal readings. A real deployment needs per-asset history and drift handling.
- **Co-occurrence is not causation.** The system flags combinations worth inspecting. It does not diagnose causes or predict failures, has not been validated for operational use, and is not safety-certified. The playbook is illustrative.
- **Feed health assumes periodic reporting.** A sensor that reports only on change would show as "missing" after the window passes.
- **Scale.** Single-process SQLite with 2-second polling suits three zones and six machines, not thousands of sensors.
- **Single shared demo state; concurrent users interfere.** Starting a scenario (or `POST /api/reset`) clears the shared store for everyone.
- **Ephemeral hosting.** The Render free tier has no persistent disk, so data resets on restart, and the first request after idle takes about 30–60 seconds.

## Path Beyond the Hackathon

1. **Real sensor ingestion**: Replace scenario playback and manual JSON posts with authenticated streaming adapters (e.g., OPC-UA, MQTT, or plant historian connectors) backed by durable persistent storage.
2. **Calibrated thresholds with safety engineers**: Partner with site safety and reliability engineers to tune catalog bounds, category weights, correlation bonuses, staleness thresholds (`STALE_AFTER`), late cutoffs (`LATE_AFTER`), and site-certified response playbooks against historical incidents.
3. **Authentication and multi-tenant state**: Add identity authentication, role-based access control for supervisor lifecycle transitions (`acknowledged`, `investigating`, `closed`), and tenant/facility partitioning so teams never overwrite one another's state.

## Running Locally

### Install & Run

The root [`.npmrc`](.npmrc) sets `ignore-scripts=true` deliberately: `better-sqlite3` ships prebuilt native binaries, so `npm install` / `npm ci` does not require `node-gyp` or a C++ build toolchain.

- Development (Express API on `:3000` + Vite dev server on `:5173` with `/api` proxy): `npm run dev`
- Production build & start (Express serves `client/dist`): `npm ci` → `npm run build` → `npm start`
- Test suites (`server` + `client`): `npm test` (runs on a fresh clone without building `client/dist` first)
- Live E2E check against a running server (`BASE_URL`, defaults to `http://localhost:3000`): `npm run verify:live`

See [`docs/SPEC.md`](docs/SPEC.md) for the complete API, data-shape, and fixture specification.

## Deploy on Render

### Deploy Checklist

1. Ensure the GitHub repository visibility is **Public**.
2. Create a new **Blueprint** in Render connected to the repository (applies [`render.yaml`](render.yaml)).
3. Once live, verify all endpoints against the deployed URL:
   ```powershell
   $env:BASE_URL="https://compound-risk-monitor.onrender.com"; npm run verify:live
   ```

[`render.yaml`](render.yaml) and [`.node-version`](.node-version) configure a single combined Express + static Vite web service on Render:

- **Runtime**: `node` (`NODE_VERSION=24`, matching `engines.node >=24 <25`)
- **Build command**: `npm ci && npm run build`
- **Start command**: `npm start` (Express binds `0.0.0.0` on `process.env.PORT` and serves `client/dist`)
- **Health check path**: `/api/health`
- **Environment variables**: `NODE_VERSION=24`, `ENABLE_RESET=true`, `DB_PATH=./data/app.db`

## Related Work and Method Credits

- **Alarm management:** ISA-18.2 / IEC 62682 and EEMUA 191 address alarm floods and alarm rationalisation in process plants. This project does not implement them. It explores a complementary idea: correlating abnormal signals across categories and scoring evidence quality separately.
- **Anomaly method:** the modified z-score, using median and MAD with the 0.6745 constant and a 3.5 cutoff, follows Iglewicz and Hoaglin, *How to Detect and Handle Outliers* (1993).
- Commercial alarm-management and asset-performance platforms exist. This prototype does not claim to compete with them.
- **AI assistance:** development used AI coding assistants (the Google Antigravity agent, with Claude for planning and prompt design), as the HackStack rules allow. Behaviour is specified in `docs/SPEC.md` and verified by the test suite.

## Stack & Credits

Every runtime and development dependency declared in [`package.json`](package.json), [`server/package.json`](server/package.json), and [`client/package.json`](client/package.json), plus the embedded database and hosting platforms:

| Package / Platform | Scope | Purpose | Licence |
|---|---|---|---|
| `better-sqlite3` (`^13.2.0`) | Server (runtime) | Synchronous SQLite persistence for events, baselines, alerts, and history | MIT |
| `express` (`^4.21.2`) | Server (runtime) | HTTP API server and static `client/dist` bundle hosting | MIT |
| `react` (`^18.3.1`) | Client (runtime) | Component-based UI library | MIT |
| `react-dom` (`^18.3.1`) | Client (runtime) | Browser DOM rendering and SSR test markup rendering | MIT |
| `recharts` (`^2.15.1`) | Client (runtime) | Horizontal stacked bar chart for per-zone score composition | MIT |
| `supertest` (`^7.0.0`) | Server (dev) | HTTP API integration testing against Express | MIT |
| `vitest` (`^3.0.8`) | Server & Client (dev) | Unit, scenario integration, and client component test runner | MIT |
| `@tailwindcss/vite` (`^4.0.9`) | Client (dev) | Tailwind CSS v4 Vite integration plugin | MIT |
| `@vitejs/plugin-react` (`^4.3.4`) | Client (dev) | Vite React JSX transform plugin | MIT |
| `tailwindcss` (`^4.0.9`) | Client (dev) | Utility-first CSS framework and dark theme styling tokens | MIT |
| SQLite | Embedded database (bundled in `better-sqlite3`) | Local relational storage for events, baselines, alerts, and history | Public domain |
| Render | Hosting | Combined Node.js web service hosting ([`render.yaml`](render.yaml)) | Commercial (free tier) |
| GitHub | Source hosting | Git repository and Render Blueprint integration | Commercial |

**Runtime, Fonts & Icons:**
- **Node.js 24** (`engines.node: >=24 <25`, MIT) & **Vite** (bundled via `@vitejs/plugin-react` / `@tailwindcss/vite`, MIT).
- **Icons**: Custom inline SVGs in [`client/src/components/Icons.jsx`](client/src/components/Icons.jsx) and inline SVG favicon in [`client/index.html`](client/index.html) (no external icon library installed).
- **Fonts**: CSS font stacks in [`client/src/index.css`](client/src/index.css) reference locally installed `"Inter"` (`--font-sans`) and `"JetBrains Mono"` (`--font-mono`) with native system-UI and monospace fallbacks (no external font CDN or font packages loaded).

## License

MIT License — Copyright (c) 2026 NightRaid team: Swapnil Lokhande, Gaurav Wakle, Savinay Pathak, Pranad Bhale. See [`LICENSE`](LICENSE).
