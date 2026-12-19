import { describe, expect, it } from 'vitest';
import { evaluateLabReport } from '../src/model/labs';
import { evaluateToolAvailability } from '../src/procedure/stages';
import {
  applyAction,
  createInitialState,
  getStageEvaluation,
  stepSimulation,
} from '../src/state/store';

describe('6-Stage Clinical Workflow & Tool Unlocking', () => {
  it('locks Lab Viewer until cultures are drawn and locks PK/PD Audit until an antibiotic is started', () => {
    let state = applyAction(createInitialState(), { type: 'START_CASE', demoMode: false });

    const toolsInitial = evaluateToolAvailability(
      state.simTimeH,
      state.lab,
      state.regimen,
      state.population,
      state.physiology,
      state.flags,
      '2×',
      'icu',
    );
    expect(toolsInitial.find((t) => t.id === 'cultures')?.unlocked).toBe(true);
    expect(toolsInitial.find((t) => t.id === 'labs')?.unlocked).toBe(false);
    expect(toolsInitial.find((t) => t.id === 'pkpd_audit')?.unlocked).toBe(false);

    // Draw blood cultures -> cultures locks, labs unlocks
    state = applyAction(state, { type: 'DRAW_CULTURES' });
    const toolsAfterCultures = evaluateToolAvailability(
      state.simTimeH,
      state.lab,
      state.regimen,
      state.population,
      state.physiology,
      state.flags,
      '2×',
      'icu',
    );
    expect(toolsAfterCultures.find((t) => t.id === 'cultures')?.unlocked).toBe(false);
    expect(toolsAfterCultures.find((t) => t.id === 'labs')?.unlocked).toBe(true);
    expect(toolsAfterCultures.find((t) => t.id === 'pkpd_audit')?.unlocked).toBe(false);

    // Start Pip-Tazo -> PK/PD audit unlocks
    state = applyAction(state, {
      type: 'ORDER_ANTIBIOTIC',
      drugId: 'pip_tazo',
      doseMg: 4500,
      intervalH: 6,
    });
    const toolsAfterAbx = evaluateToolAvailability(
      state.simTimeH,
      state.lab,
      state.regimen,
      state.population,
      state.physiology,
      state.flags,
      '2×',
      'icu',
    );
    expect(toolsAfterAbx.find((t) => t.id === 'pkpd_audit')?.unlocked).toBe(true);
  });

  it('reveals Gram stain at 12h, Species ID at 22h, and full AST/MIC panel at 34h after culture draw', () => {
    let state = applyAction(createInitialState(), { type: 'START_CASE', demoMode: false });
    state = stepSimulation(state, 1.0);
    state = applyAction(state, { type: 'DRAW_CULTURES' });

    expect(evaluateLabReport(state.lab, 10).gramStainReady).toBe(false);
    expect(evaluateLabReport(state.lab, 13.5).gramStainReady).toBe(true);
    expect(evaluateLabReport(state.lab, 13.5).speciesIdReady).toBe(false);
    expect(evaluateLabReport(state.lab, 23.5).speciesIdReady).toBe(true);
    expect(evaluateLabReport(state.lab, 30).astReady).toBe(false);

    const astReport = evaluateLabReport(state.lab, 36);
    expect(astReport.astReady).toBe(true);
    expect(astReport.astRows.length).toBe(5);
    expect(astReport.astRows.find((r) => r.drugId === 'vancomycin')?.interpretation).toBe('R');
    expect(astReport.astRows.find((r) => r.drugId === 'ceftriaxone')?.interpretation).toBe('S');
  });

  it('records culturesBeforeAbx = false when antibiotics are started prior to drawing cultures', () => {
    let state = applyAction(createInitialState(), { type: 'START_CASE', demoMode: false });
    state = applyAction(state, {
      type: 'ORDER_ANTIBIOTIC',
      drugId: 'pip_tazo',
      doseMg: 4500,
      intervalH: 6,
    });
    state = applyAction(state, { type: 'DRAW_CULTURES' });

    expect(state.lab.drawnBeforeAntibiotics).toBe(false);
    expect(getStageEvaluation(state).completedCount).toBe(2);
  });

  it('triggers lab-ready pop-ups at 12h (Gram stain), 22h (Species ID), and 34h (AST) and clears them on dismiss or review', () => {
    let state = applyAction(createInitialState(), { type: 'START_CASE', demoMode: false });
    state = applyAction(state, { type: 'DRAW_CULTURES' });
    expect(state.labAlert).toBeNull();

    // Advance past 12h Gram stain
    state = stepSimulation(state, 13);
    expect(state.labAlert?.milestone).toBe('gram');

    // Dismiss pop-up
    state = applyAction(state, { type: 'DISMISS_LAB_ALERT' });
    expect(state.labAlert).toBeNull();

    // Advance past 22h Species ID
    state = stepSimulation(state, 10);
    expect(state.labAlert?.milestone).toBe('species');

    // Advance past 34h Sensitivity Report
    state = stepSimulation(state, 12);
    expect(state.labAlert?.milestone).toBe('ast');

    // Reviewing labs clears the pop-up automatically
    state = applyAction(state, { type: 'REVIEW_LABS' });
    expect(state.labAlert).toBeNull();
  });
});
