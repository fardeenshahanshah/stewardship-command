import { describe, expect, it } from 'vitest';
import { BACTERIA_CONFIG } from '../src/config/clinical';
import { getResistantFraction, getTotalBurden } from '../src/model/population';
import { buildDebrief } from '../src/procedure/debrief';
import { getNextBadCaseAction, getNextDemoInstruction } from '../src/procedure/demo';
import {
  applyAction,
  createInitialState,
  getDebriefResult,
  getStageEvaluation,
  stepSimulation,
} from '../src/state/store';

describe('End-to-End Autopilot Demo, Bad-Case Verification & Debrief Scoring', () => {
  it('runs the scripted autopilot demo across all 6 stages and ends on an Excellent debrief', () => {
    let state = applyAction(createInitialState(), { type: 'START_CASE', demoMode: true });

    // Simulate up to 120h in 0.5h increments applying autopilot decisions
    for (let step = 0; step < 260 && !state.caseEnded; step++) {
      state = stepSimulation(state, 0.5);
      const instr = getNextDemoInstruction(state);
      if (instr.action) {
        state = applyAction(state, instr.action);
      }
    }

    const stageEval = getStageEvaluation(state);
    const debrief = getDebriefResult(state);

    expect(state.caseEnded).toBe(true);
    expect(state.endReason).toBe('completed_all_steps');
    expect(stageEval.allCompleted).toBe(true);
    expect(stageEval.completedCount).toBe(6);
    expect(getTotalBurden(state.population)).toBeLessThanOrEqual(
      BACTERIA_CONFIG.clinicalClearanceCfu,
    );
    expect(getResistantFraction(state.population)).toBeLessThan(0.05);
    expect(state.physiology.microbiomeIndex).toBeGreaterThanOrEqual(65);
    expect(debrief.grade).toBe('Excellent');
    expect(debrief.score).toBeGreaterThanOrEqual(90);
    expect(debrief.pillars).toHaveLength(3);
    expect(debrief.pillars.reduce((s, p) => s + p.maxPoints, 0)).toBe(100);
    expect(debrief.pillars.reduce((s, p) => s + p.points, 0)).toBe(debrief.score);
  });

  it('ends automatically with endReason = septic_shock when sepsis is left untreated', () => {
    let state = applyAction(createInitialState(), { type: 'START_CASE', demoMode: false });
    for (let step = 0; step < 240 && !state.caseEnded; step++) {
      state = stepSimulation(state, 0.5);
    }
    expect(state.caseEnded).toBe(true);
    expect(state.endReason).toBe('septic_shock');
    expect(getDebriefResult(state).grade).toBe('Needs work');
  });

  it('produces resistant mutant amplification, clinical alarms, and a Needs work debrief on a deliberately bad case', () => {
    let state = applyAction(createInitialState(), { type: 'START_CASE', demoMode: false });

    // Run full 120h with bad clinical decisions (no cultures, inactive Vancomycin, then MSW under-dosed Meropenem)
    for (let step = 0; step < 260 && !state.caseEnded; step++) {
      state = stepSimulation(state, 0.5);
      const badAction = getNextBadCaseAction(state);
      if (badAction) {
        state = applyAction(state, badAction);
      }
    }

    const debrief = getDebriefResult(state);

    expect(state.caseEnded).toBe(true);
    expect(state.metrics.peakResistantCfu).toBeGreaterThan(1e5);
    expect(getResistantFraction(state.population)).toBeGreaterThan(0.25);
    expect(state.metrics.alarmTriggeredCount).toBeGreaterThan(0);
    expect(debrief.grade).toBe('Needs work');
    expect(debrief.score).toBeLessThan(50);
  });

  it('grades an immediately aborted case as Incomplete', () => {
    const debrief = buildDebrief({
      simTimeH: 4,
      stagesCompleted: 0,
      culturesDrawn: false,
      culturesBeforeAbx: false,
      firstActiveEmpiricAtH: null,
      usedCarbapenemEmpiric: false,
      usedInactiveVancomycin: false,
      gramStainReviewed: false,
      astReviewed: false,
      deescalatedAtH: null,
      renalAuditCompleted: false,
      renalDosingVerified: false,
      switchedToPo: false,
      dischargePlanLocked: false,
      finalTotalCfu: 3e6,
      finalResistantFraction: 0.001,
      peakResistantCfu: 20,
      mswExposureFraction: 0,
      toxicityHours: 0,
      finalCrCl: 66,
      minCrCl: 66,
      finalMicrobiome: 94,
      alarmTriggeredCount: 0,
    });
    expect(debrief.grade).toBe('Incomplete');
  });
});
