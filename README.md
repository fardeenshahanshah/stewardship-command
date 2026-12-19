# Stewardship Command — Antibiotic Stewardship & PK/PD Simulator

> **Live Demo:** [https://fardeenshahanshah.github.io/stewardship-command/](https://fardeenshahanshah.github.io/stewardship-command/)

![Stewardship Command Light-Mode Dashboard](docs/dashboard.png)

> **Educational Simulation Only:** This project uses simplified mock mathematical models for learning antibiotic stewardship and pharmacodynamics concepts. It is **not** clinical training, prescribing guidance, or medical advice.

---

## What It Does

**Stewardship Command** is a clean, browser-based educational simulator that makes the hidden three-way balancing act of hospital antibiotic stewardship visible in real time over a 5-day Gram-negative urosepsis case (*Escherichia coli*):

1. **Infection & Sepsis Control** — Track live infection clearance rate (`%` cleared & $\log_{10}$/day) alongside a plain-English **Sepsis Shock** indicator (fever, blood pressure, lactate).
2. **Preventing Superbugs (Resistance)** — Keep plasma antibiotic levels above the amber **Superbug Danger Zone (Mutant Selection Window)** so resistant mutants cannot multiply and take over.
3. **Protecting Kidneys & Gut Health** — Narrow from broad-spectrum IV therapy to targeted antibiotics once lab results arrive to spare kidney clearance (`CrCl`) and healthy gut microbiome diversity (*C. difficile* risk).

### Key Features
- **Clean 3-Zone Light Interface**: Single top bar (`Simulation` vs. `Lab & Microscope` tabs), three plain-English health pillar cards above two synchronized Canvas charts, and one unified step-by-step **Guide & Action** panel.
- **6 Guided Clinical Milestones**:
  1. Draw blood sample (cultures) before starting antibiotics
  2. Start timely carbapenem-sparing empiric IV coverage
  3. Review the 12-hour preliminary Gram stain clue
  4. Narrow to targeted IV Ceftriaxone once the 34-hour sensitivity report arrives
  5. Run a Day 3 kidney & dose safety audit during transient sepsis-associated AKI
  6. Step down to renally adjusted oral Ciprofloxacin and lock a 7-day finish plan
- **Guided Autopilot Demo**: Runs the full 6-stage course through the exact same `SimAction` pipeline as a human learner and finishes with a **`100 / 100` (`Excellent`)** scorecard.
- **Pure-Function Math Engine & Scorecard**: Every pharmacokinetic equation, 4th-order Runge-Kutta (RK4) bacterial ODE step, physiology model, stage rule, and 11-item clinical scorecard lives in pure TypeScript modules with zero DOM dependencies.

---

## Quick Start

```bash
npm install && npm run dev
```

Run the full unit and end-to-end simulation test suite:

```bash
npm test
```

Typecheck and build for production:

```bash
npm run build
```

---

## Architecture

All clinical constants live in a single typed file (`src/config/clinical.ts`), cleanly separated from Canvas and DOM rendering:

```text
src/
├── config/clinical.ts      Single source of truth for drugs, PK/PD, ODE, physiology & scoring constants
├── model/
│   ├── pkpd.ts             1-compartment IV/PO PK with CrCl scaling, Hill/Emax kill rate, MSW classifier
│   ├── population.ts       4th-order Runge-Kutta (RK4) ODE for Susceptible (S), Persister (P) & Resistant (R)
│   ├── physiology.ts       Sepsis vitals, kidney clearance AKI/recovery & gut microbiome diversity
│   └── labs.ts             Progressive Gram stain (12h), rapid ID (22h) & AST/MIC (34h) reveal logic
├── procedure/
│   ├── stages.ts           6-stage workflow, latching sub-tasks & contextual coach hints
│   ├── debrief.ts          Pure buildDebrief(summary) -> 0-100 score, grade & 11 teaching points
│   └── demo.ts             Autopilot demo driver & deliberately bad clinical case verification script
├── state/store.ts          Pure reducer + fixed-step simulation engine + in-memory store
├── viz/                    High-DPI light-mode Canvas renderers (PK/PD chart, ODE chart, bright-field slide)
├── ui/                     Simplified 3-pillar dashboard shell & airy light CSS
└── audio/monitorAudio.ts   Optional Web Audio clinical alert cues
tests/                      21 Vitest unit & end-to-end simulation tests
```

---

## Test Coverage

**21 / 21 tests passing** across 5 Vitest suites (`npm test`):
- `tests/pkpd.test.ts` (6 tests) — `CrCl` elimination scaling, IV infusion & PO absorption kinetics, Hill/Emax EC50 monotonicity, MSW classification, renal dosing audit
- `tests/population.test.ts` (5 tests) — logistic growth, supra-MPC biphasic persister tail & eradication, MSW resistant mutant amplification, Gram-positive Vancomycin inactivity, clearance % & $\log_{10}$/day clearance rate
- `tests/physiology.test.ts` (4 tests) — septic shock alarm, clinical stabilization for oral switch, Meropenem vs. Ceftriaxone gut microbiome collateral damage, synthetic ECG
- `tests/stages.test.ts` (3 tests) — tool unlock gating, progressive lab turnaround timeline, culture-before-antibiotics tracking
- `tests/debrief_and_demo.test.ts` (3 tests) — headless end-to-end autopilot demo (`Excellent`, score ≥ 90), deliberately bad MSW + nephrotoxic case (`Needs work`, score < 50), and early-abort (`Incomplete`)

---

## What I Would Do Differently

1. **Multi-pathogen scenario selector**: Right now the simulator focuses deeply on a single pan-susceptible *E. coli* urosepsis case; adding selectable ESBL-producing *Klebsiella* or *Pseudomonas* cases from the same config-driven architecture would teach escalation as well as de-escalation.
2. **Extended vs. intermittent IV infusion toggle**: Adding a toggle between 30-minute boluses and 3-hour extended β-lactam infusions would let learners directly compare how infusion duration extends time above target without raising peak toxicity.
3. **Exportable case report**: Exporting the PK/PD and bacterial population time-series as CSV/JSON at the end of a case would make it easy for students to compare regimens side-by-side.
