import { LAB_TIMELINE_H } from '../config/clinical';
import { evaluateLabReport } from '../model/labs';
import { isStableForOralSwitch } from '../model/physiology';
import type { SimAction, SimulationState } from '../state/store';

export interface DemoInstruction {
  readonly narration: string;
  readonly action?: SimAction;
}

/**
 * Scripted autopilot performing the complete 6-stage stewardship workflow through
 * the EXACT same SimAction path as a human learner. Ends with an Excellent debrief.
 */
export function getNextDemoInstruction(state: SimulationState): DemoInstruction {
  if (!state.started || state.caseEnded) {
    return { narration: 'DEMO complete — review your clinical debrief scorecard.' };
  }

  const report = evaluateLabReport(state.lab, state.simTimeH);
  const stableForPo = isStableForOralSwitch(state.physiology, state.population);

  // Stage 1: Draw blood cultures at t >= 0.5h
  if (!state.flags.culturesDrawn) {
    if (state.simTimeH >= 0.5) {
      return {
        narration: 'DEMO Stage 1: Drawing 2 sets of peripheral blood cultures before starting antibiotics.',
        action: { type: 'DRAW_CULTURES' },
      };
    }
    return {
      narration: 'DEMO Stage 1: Reviewing sepsis vitals (Temp 39.2 °C, MAP 61, Lactate 3.6) prior to sampling.',
    };
  }

  // Stage 2: Start carbapenem-sparing empiric Pip-Tazo at t >= 1.5h
  if (!state.flags.empiricStarted) {
    if (state.simTimeH >= 1.5) {
      return {
        narration: 'DEMO Stage 2: Starting empiric IV Piperacillin-Tazobactam 4500 mg q6h (high supra-MPC exposure, carbapenem-sparing).',
        action: {
          type: 'ORDER_ANTIBIOTIC',
          drugId: 'pip_tazo',
          doseMg: 4500,
          intervalH: 6,
        },
      };
    }
    return { narration: 'DEMO Stage 2: Preparing broad-spectrum empiric Gram-negative IV coverage.' };
  }

  // Stage 3: Review Gram stain once ready (~12.5h)
  if (!state.flags.gramStainReviewed) {
    if (report.gramStainReady) {
      return {
        narration: 'DEMO Stage 3: Preliminary Gram stain positive for Gram-negative rods — logging lab review.',
        action: { type: 'REVIEW_LABS' },
      };
    }
    return {
      narration: 'DEMO Stage 3: Monitoring rapid susceptible clearance (S) while blood cultures incubate for Gram stain.',
    };
  }

  // Stage 4a: Review full AST/MIC panel once ready (~34.5h)
  if (!state.flags.astReviewed) {
    if (report.astReady) {
      return {
        narration: 'DEMO Stage 4: Quantitative AST/MIC panel resulted — pan-susceptible ESBL-negative E. coli confirmed.',
        action: { type: 'REVIEW_LABS' },
      };
    }
    return {
      narration: 'DEMO Stage 4: Awaiting 34h quantitative AST/MIC susceptibilities. Notice persisters (P) lagging behind active cells.',
    };
  }

  // Stage 4b: De-escalate to targeted Ceftriaxone IV
  if (!state.flags.deescalatedToTargetedIv) {
    return {
      narration: 'DEMO Stage 4: De-escalating from Pip-Tazo to targeted IV Ceftriaxone 1000 mg q24h to preserve gut microbiome.',
      action: {
        type: 'ORDER_ANTIBIOTIC',
        drugId: 'ceftriaxone',
        doseMg: 1000,
        intervalH: 24,
      },
    };
  }

  // Stage 5: Perform PK/PD & Renal Audit once sepsis-associated AKI dip occurs (>= 53h)
  if (!state.flags.renalAuditCompleted || !state.flags.renalDosingVerified) {
    if (state.simTimeH >= LAB_TIMELINE_H.renalShiftStartH + 1) {
      return {
        narration: 'DEMO Stage 5: CrCl dipped with transient AKI — running PK/PD Audit to verify Ceftriaxone trough > MPC and renal safety.',
        action: { type: 'RUN_PKPD_AUDIT' },
      };
    }
    return {
      narration: 'DEMO Stage 5: Tracking targeted Ceftriaxone exposure while monitoring renal clearance (CrCl).',
    };
  }

  // Stage 6a: Switch to renally adjusted oral Ciprofloxacin once clinically stable
  if (!state.flags.switchedToPo) {
    if (stableForPo && state.simTimeH >= 72) {
      return {
        narration: 'DEMO Stage 6: Patient is afebrile and hemodynamically stable — stepping down to renally adjusted Ciprofloxacin 250 mg PO q12h.',
        action: {
          type: 'ORDER_ANTIBIOTIC',
          drugId: 'ciprofloxacin',
          doseMg: 250,
          intervalH: 12,
        },
      };
    }
    return {
      narration: 'DEMO Stage 6: Waiting for clinical stability criteria and persister tail clearance prior to oral step-down.',
    };
  }

  // Stage 6b: Lock discharge stewardship plan once burden < 100 CFU/mL (or t >= 96h)
  if (!state.flags.dischargePlanLocked) {
    if (state.simTimeH >= 94 || state.population.susceptible + state.population.persister + state.population.resistant <= 90) {
      return {
        narration: 'DEMO Stage 6: Bacterial burden eradicated — locking 7-day stewardship discharge plan.',
        action: { type: 'LOCK_DISCHARGE_PLAN' },
      };
    }
    return {
      narration: 'DEMO Stage 6: Confirming oral Ciprofloxacin exposure clears remaining persisters before discharge lock.',
    };
  }

  return { narration: 'DEMO complete — Excellent stewardship achieved.' };
}

/**
 * Deterministic "deliberately bad clinical case" script used to verify failure modes
 * (skip cultures, start under-dosed reserve Meropenem 250 mg q24h inside MSW + Vancomycin
 * nephrotoxicity, never de-escalate) -> resistance amplification + "Needs work" debrief.
 */
export function getNextBadCaseAction(state: SimulationState): SimAction | null {
  if (state.caseEnded) return null;

  // Mistake 1: Skip blood cultures and start inactive nephrotoxic Vancomycin at t=1h
  if (state.simTimeH >= 1 && state.regimen === null && !state.metrics.usedInactiveVancomycin) {
    return {
      type: 'ORDER_ANTIBIOTIC',
      drugId: 'vancomycin',
      doseMg: 1500,
      intervalH: 12,
    };
  }

  // Mistake 2: Switch at t=14h to severely under-dosed reserve Meropenem 250 mg q24h
  // that hovers inside the Mutant Selection Window (0.25 - 2.0 mg/L), amplifying R mutants!
  if (state.simTimeH >= 14 && state.regimen?.drugId === 'vancomycin') {
    return {
      type: 'ORDER_ANTIBIOTIC',
      drugId: 'meropenem',
      doseMg: 250,
      intervalH: 24,
    };
  }

  return null;
}
