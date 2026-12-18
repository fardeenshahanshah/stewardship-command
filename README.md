# Stewardship Command — ICU Sepsis De-escalation & PK/PD Simulator

> **Live Demo:** [https://fardeenshahanshah.github.io/stewardship-command/](https://fardeenshahanshah.github.io/stewardship-command/)

![Stewardship Command ICU Telemetry Console](docs/dashboard.png)

> **Educational Simulation Only:** This project uses simplified mock mathematical models for learning antibiotic stewardship and pharmacodynamics concepts. It is **not** clinical training, prescribing guidance, or medical advice.

---

## What It Does

**Stewardship Command** is a zero-backend, browser-based clinical telemetry simulator inspired by spec-driven procedural simulation design. You manage a 5-day simulated MICU course for a patient presenting with suspected Gram-negative urosepsis (*Escherichia coli*), balancing rapid hemodynamic stabilization against **Mutant Selection Window (MSW)** resistance amplification, sepsis-associated acute kidney injury, and gut microbiome disruption (*C. difficile* risk).

### Key Features
- **Dual Toggleable Clinical Views (`Tab`)**:
  - **ICU Console View**: Live sweeping synthetic Lead II ECG waveform, 8 bedside telemetry tiles (`HR`, `MAP`, `TEMP`, `SpO2`, `LACTATE`, `WBC`, `CrCl`, `FLORA`), synchronized **PK/PD Plasma Concentration $C(t)$ vs. MIC / MPC / MSW** chart, and **$\log_{10}\text{ CFU/mL}$ Synthetic Bacterial Population Dynamics** chart ($S$, $P$, $R$).
  - **Microbiology View**: Animated 1000× dark-field synthetic infection compartment canvas alongside a progressive **Blood Culture & Quantitative Antibiogram (AST / MIC)** lab panel.
- **6 Stage-Gated Stewardship Milestones**:
  1. Draw peripheral blood cultures prior to first antimicrobial dose
  2. Start timely carbapenem-sparing empiric IV coverage
  3. Interpret the 12h preliminary Gram stain & 22h rapid MALDI-TOF ID
  4. De-escalate on the 34h AST/MIC report to targeted IV Ceftriaxone
  5. Audit PK/PD peaks/troughs during transient sepsis-associated AKI (`CrCl` drop)
  6. Step down to renally adjusted oral Ciprofloxacin once clinically stable & lock a 7-day duration
- **Scripted Autopilot Demo Mode**: Runs the full 6-stage clinical course through the exact same `SimAction` pipeline as a human learner, narrating each decision in the Mentor panel and finishing with a **`100 / 100` (`Excellent`)** debrief.
- **Pure-Function Math Engine & Debrief Scorer**: Every pharmacokinetic equation, 4th-order Runge-Kutta (RK4) bacterial ODE step, ICU physiology transition, stage rule, and 11-item clinical debrief lives in pure TypeScript modules with zero DOM dependencies.
- **Web Audio Monitor Cues**: Optional SpO2-pitched QRS pulse tone and two-tone clinical alarms (`N` to toggle).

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

## Architecture & Pure-Function Design

All clinical constants live in a single typed file (`src/config/clinical.ts`), and all simulation logic is cleanly separated from Canvas/DOM rendering:

```text
src/
├── config/clinical.ts      Single source of truth for drugs, PK/PD, ODE, physiology & scoring constants
├── model/
│   ├── pkpd.ts             1-compartment IV/PO PK with CrCl scaling, Hill/Emax kill rate, MSW classifier
│   ├── population.ts       4th-order Runge-Kutta (RK4) ODE for Susceptible (S), Persister (P) & Resistant (R)
│   ├── physiology.ts       ICU vitals, renal clearance AKI/recovery, microbiome diversity & synthetic ECG
│   └── labs.ts             Progressive Gram stain (12h), rapid ID (22h) & AST/MIC (34h) reveal logic
├── procedure/
│   ├── stages.ts           6-stage workflow, latching sub-tasks, tool unlocks & calm mentor hints
│   ├── debrief.ts          Pure buildDebrief(summary) -> 0-100 score, grade, 11 teaching points
│   └── demo.ts             Autopilot demo driver & deliberately bad clinical case verification script
├── state/store.ts          Pure reducer + fixed-step simulation engine + in-memory subscribe/emit store
├── viz/                    High-DPI HTML5 Canvas renderers (ECG, PK/PD chart, ODE chart, dark-field colony)
├── ui/                     Clinical dashboard shell, drawers, overlays & responsive dark CSS (down to 400px)
└── audio/monitorAudio.ts   Web Audio API QRS pulse tone & two-tone clinical alarm
tests/                      20 Vitest unit & end-to-end simulation tests
```

---

## Test Coverage

**20 / 20 tests passing** across 5 Vitest suites (`npm test`):
- `tests/pkpd.test.ts` (6 tests) — CrCl elimination scaling, IV infusion & PO absorption curves, Hill/Emax EC50 monotonicity, MSW zone classification, renal dosing audit
- `tests/population.test.ts` (4 tests) — logistic growth, supra-MPC biphasic persister tail & eradication, MSW resistant mutant amplification, Gram-positive Vancomycin inactivity
- `tests/physiology.test.ts` (4 tests) — septic hemodynamic alarm, clinical stabilization for oral switch, Meropenem vs. Ceftriaxone microbiome collateral damage, synthetic Lead II ECG waveform
- `tests/stages.test.ts` (3 tests) — toolbar unlock gating, progressive lab turnaround timeline, culture-before-antibiotics tracking
- `tests/debrief_and_demo.test.ts` (3 tests) — headless end-to-end autopilot demo (`Excellent`, score ≥ 90), deliberately bad MSW + nephrotoxic case (`Needs work`, score < 50), and early-abort (`Incomplete`)

---

## What I Would Do Differently

1. **Multi-pathogen & resistance-mechanism scenario selector**: Right now the simulator focuses deeply on a single pan-susceptible *E. coli* urosepsis case; adding selectable ESBL-producing *Klebsiella* or *Pseudomonas* scenarios from the same config-driven architecture would test escalation as well as de-escalation.
2. **Extended vs. continuous IV infusion modeling**: Adding a toggle between 30-minute intermittent boluses and 3-hour extended β-lactam infusions would let learners directly observe how infusion duration increases `fT > MPC` without raising peak toxicity.
3. **Interactive CSV / JSON case export**: Exporting the time-series PK/PD and bacterial ODE trajectory after debrief would let pharmacology students inspect or plot their regimen choices externally.
