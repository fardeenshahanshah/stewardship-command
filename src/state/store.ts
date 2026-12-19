import {
  ANTIBIOTICS,
  LAB_TIMELINE_H,
  SIMULATION_CONFIG,
  type AntibioticId,
} from '../config/clinical';
import { createInitialLabState, evaluateLabReport, type LabState } from '../model/labs';
import {
  createInitialPhysiology,
  isStableForOralSwitch,
  stepPhysiology,
  type PhysiologyState,
} from '../model/physiology';
import {
  administerDose,
  classifyMswZone,
  createInitialPkState,
  runPkPdAudit,
  stepPkState,
  type ActiveRegimen,
  type PkPdAuditResult,
  type PkState,
} from '../model/pkpd';
import {
  createInitialPopulation,
  getResistantFraction,
  getTotalBurden,
  stepPopulationRk4,
  type PopulationState,
} from '../model/population';
import { buildDebrief, type CaseSummary, type DebriefResult } from '../procedure/debrief';
import {
  createInitialStageFlags,
  evaluateStages,
  type StageEvaluationResult,
  type StageFlags,
  type StageId,
} from '../procedure/stages';

export type ViewMode = 'icu' | 'micro' | 'about';
export type FeedbackTone = 'info' | 'ok' | 'warn' | 'danger';
export type DrawerPanel = 'none' | 'order_abx' | 'labs' | 'pkpd_audit' | 'oral_switch';
export type CaseEndReason = 'none' | 'completed_all_steps' | 'time_limit' | 'septic_shock' | 'manual_end';

export interface LabAlertPopup {
  readonly id: number;
  readonly milestone: 'gram' | 'species' | 'ast';
  readonly title: string;
  readonly summary: string;
  readonly atSimH: number;
}

export interface HistoryPoint {
  readonly tH: number;
  readonly concMgL: number;
  readonly micMgL: number;
  readonly mpcMgL: number;
  readonly toxicityMgL: number;
  readonly susceptible: number;
  readonly persister: number;
  readonly resistant: number;
  readonly map: number;
  readonly tempC: number;
  readonly crCl: number;
  readonly microbiome: number;
}

export interface FeedbackMessage {
  readonly id: number;
  readonly tone: FeedbackTone;
  readonly text: string;
  readonly atSimH: number;
}

export interface ClinicalEventLog {
  readonly atSimH: number;
  readonly text: string;
  readonly tone: FeedbackTone;
}

export interface MetricsTracker {
  readonly firstActiveEmpiricAtH: number | null;
  readonly usedCarbapenemEmpiric: boolean;
  readonly usedInactiveVancomycin: boolean;
  readonly deescalatedAtH: number | null;
  readonly treatedHours: number;
  readonly mswHours: number;
  readonly toxicityHours: number;
  readonly severeShockHours: number;
  readonly peakResistantCfu: number;
  readonly minCrCl: number;
  readonly alarmTriggeredCount: number;
  readonly wasAlarmActive: boolean;
}

export interface SimulationState {
  readonly started: boolean;
  readonly paused: boolean;
  readonly demoMode: boolean;
  readonly demoNarration: string | null;
  readonly speedIndex: number;
  readonly activeView: ViewMode;
  readonly activeDrawer: DrawerPanel;
  readonly mentorOpen: boolean;
  readonly soundEnabled: boolean;
  readonly helpOpen: boolean;
  readonly caseEnded: boolean;
  readonly endReason: CaseEndReason;
  readonly debriefOpen: boolean;
  readonly simTimeH: number;
  readonly lastSampledH: number;
  readonly regimen: ActiveRegimen | null;
  readonly pk: PkState;
  readonly population: PopulationState;
  readonly physiology: PhysiologyState;
  readonly lab: LabState;
  readonly labAlert: LabAlertPopup | null;
  readonly nextLabAlertId: number;
  readonly flags: StageFlags;
  readonly completedTimes: Readonly<Partial<Record<StageId, number>>>;
  readonly lastStageCompletedId: StageId | null;
  readonly lastAudit: PkPdAuditResult | null;
  readonly metrics: MetricsTracker;
  readonly history: readonly HistoryPoint[];
  readonly events: readonly ClinicalEventLog[];
  readonly feedback: FeedbackMessage | null;
  readonly nextFeedbackId: number;
}

export type SimAction =
  | { type: 'START_CASE'; demoMode: boolean }
  | { type: 'RESET_CASE'; demoMode: boolean; autoStart?: boolean }
  | { type: 'SET_PAUSED'; paused: boolean }
  | { type: 'CYCLE_SPEED' }
  | { type: 'SET_SPEED_INDEX'; index: number }
  | { type: 'SET_VIEW'; view: ViewMode }
  | { type: 'TOGGLE_VIEW' }
  | { type: 'SET_DRAWER'; drawer: DrawerPanel }
  | { type: 'TOGGLE_MENTOR' }
  | { type: 'TOGGLE_SOUND' }
  | { type: 'SET_HELP_OPEN'; open: boolean }
  | { type: 'CANCEL_DEMO' }
  | { type: 'SET_DEMO_NARRATION'; text: string | null }
  | { type: 'DISMISS_LAB_ALERT' }
  | { type: 'DRAW_CULTURES' }
  | { type: 'ORDER_ANTIBIOTIC'; drugId: AntibioticId; doseMg: number; intervalH: number }
  | { type: 'STOP_ANTIBIOTIC' }
  | { type: 'REVIEW_LABS' }
  | { type: 'RUN_PKPD_AUDIT' }
  | { type: 'LOCK_DISCHARGE_PLAN' }
  | { type: 'END_CASE' }
  | { type: 'KEEP_EXPLORING' };

function createInitialMetrics(pop: PopulationState, phys: PhysiologyState): MetricsTracker {
  return {
    firstActiveEmpiricAtH: null,
    usedCarbapenemEmpiric: false,
    usedInactiveVancomycin: false,
    deescalatedAtH: null,
    treatedHours: 0,
    mswHours: 0,
    toxicityHours: 0,
    severeShockHours: 0,
    peakResistantCfu: pop.resistant,
    minCrCl: phys.crCl,
    alarmTriggeredCount: 0,
    wasAlarmActive: false,
  };
}

function makeHistoryPoint(
  tH: number,
  regimen: ActiveRegimen | null,
  pk: PkState,
  pop: PopulationState,
  phys: PhysiologyState,
): HistoryPoint {
  const drug = regimen ? ANTIBIOTICS[regimen.drugId] : null;
  return {
    tH,
    concMgL: pk.plasmaMgL,
    micMgL: drug ? drug.micMgL : 0,
    mpcMgL: drug ? drug.mpcMgL : 0,
    toxicityMgL: drug ? drug.toxicityMgL : 0,
    susceptible: pop.susceptible,
    persister: pop.persister,
    resistant: pop.resistant,
    map: phys.map,
    tempC: phys.tempC,
    crCl: phys.crCl,
    microbiome: phys.microbiomeIndex,
  };
}

export function createInitialState(): SimulationState {
  const pk = createInitialPkState();
  const population = createInitialPopulation();
  const physiology = createInitialPhysiology();
  const initialPoint = makeHistoryPoint(0, null, pk, population, physiology);

  return {
    started: false,
    paused: false,
    demoMode: false,
    demoNarration: null,
    speedIndex: 1,
    activeView: 'icu',
    activeDrawer: 'none',
    mentorOpen: true,
    soundEnabled: false,
    helpOpen: false,
    caseEnded: false,
    endReason: 'none',
    debriefOpen: false,
    simTimeH: 0,
    lastSampledH: 0,
    regimen: null,
    pk,
    population,
    physiology,
    lab: createInitialLabState(),
    labAlert: null,
    nextLabAlertId: 1,
    flags: createInitialStageFlags(),
    completedTimes: {},
    lastStageCompletedId: null,
    lastAudit: null,
    metrics: createInitialMetrics(population, physiology),
    history: [initialPoint],
    events: [
      {
        atSimH: 0,
        tone: 'warn',
        text: 'Patient admitted to MICU-04 with suspected Gram-negative urosepsis.',
      },
    ],
    feedback: null,
    nextFeedbackId: 1,
  };
}

function withFeedback(
  state: SimulationState,
  tone: FeedbackTone,
  text: string,
  addToLog = false,
): SimulationState {
  // Suppress identical consecutive feedback messages
  const sameText = state.feedback?.text === text;
  const feedback: FeedbackMessage = sameText
    ? state.feedback!
    : {
        id: state.nextFeedbackId,
        tone,
        text,
        atSimH: state.simTimeH,
      };
  const events = addToLog
    ? [...state.events.slice(-24), { atSimH: state.simTimeH, tone, text }]
    : state.events;
  return {
    ...state,
    feedback,
    nextFeedbackId: sameText ? state.nextFeedbackId : state.nextFeedbackId + 1,
    events,
  };
}

export function getStageEvaluation(state: SimulationState): StageEvaluationResult {
  return evaluateStages({
    simTimeH: state.simTimeH,
    lab: state.lab,
    regimen: state.regimen,
    pk: state.pk,
    population: state.population,
    physiology: state.physiology,
    flags: state.flags,
    completedTimes: state.completedTimes,
  });
}

export function buildCaseSummary(state: SimulationState): CaseSummary {
  const stageEval = getStageEvaluation(state);
  const totalCfu = getTotalBurden(state.population);
  const mswExposureFraction =
    state.metrics.treatedHours > 0.1
      ? state.metrics.mswHours / state.metrics.treatedHours
      : 0;

  return {
    simTimeH: state.simTimeH,
    stagesCompleted: stageEval.completedCount,
    culturesDrawn: state.flags.culturesDrawn,
    culturesBeforeAbx: state.lab.drawnBeforeAntibiotics,
    firstActiveEmpiricAtH: state.metrics.firstActiveEmpiricAtH,
    usedCarbapenemEmpiric: state.metrics.usedCarbapenemEmpiric,
    usedInactiveVancomycin: state.metrics.usedInactiveVancomycin,
    gramStainReviewed: state.flags.gramStainReviewed,
    astReviewed: state.flags.astReviewed,
    deescalatedAtH: state.metrics.deescalatedAtH,
    renalAuditCompleted: state.flags.renalAuditCompleted,
    renalDosingVerified: state.flags.renalDosingVerified,
    switchedToPo: state.flags.switchedToPo,
    dischargePlanLocked: state.flags.dischargePlanLocked,
    finalTotalCfu: totalCfu,
    finalResistantFraction: getResistantFraction(state.population),
    peakResistantCfu: state.metrics.peakResistantCfu,
    mswExposureFraction,
    toxicityHours: state.metrics.toxicityHours,
    finalCrCl: state.physiology.crCl,
    minCrCl: state.metrics.minCrCl,
    finalMicrobiome: state.physiology.microbiomeIndex,
    alarmTriggeredCount: state.metrics.alarmTriggeredCount,
  };
}

export function getDebriefResult(state: SimulationState): DebriefResult {
  return buildDebrief(buildCaseSummary(state));
}

function syncStages(prev: SimulationState, next: SimulationState): SimulationState {
  const prevEval = getStageEvaluation(prev);
  const nextEval = getStageEvaluation(next);

  let newlyCompleted: StageId | null = next.lastStageCompletedId;
  for (const s of nextEval.stages) {
    const was = prevEval.stages.find((p) => p.id === s.id);
    if (s.completed && was && !was.completed) {
      newlyCompleted = s.id;
    }
  }

  let result: SimulationState = {
    ...next,
    completedTimes: nextEval.completedTimes,
    lastStageCompletedId: newlyCompleted,
  };

  if (nextEval.allCompleted && !prevEval.allCompleted && !result.caseEnded) {
    result = {
      ...result,
      labAlert: null,
      caseEnded: true,
      endReason: 'completed_all_steps',
      debriefOpen: true,
      paused: true,
    };
  }
  return result;
}

/**
 * Pure reducer handling all user and autopilot clinical actions.
 */
export function applyAction(state: SimulationState, action: SimAction): SimulationState {
  switch (action.type) {
    case 'START_CASE':
      return {
        ...createInitialState(),
        started: true,
        demoMode: action.demoMode,
        speedIndex: action.demoMode ? 2 : 1,
        soundEnabled: !action.demoMode,
      };

    case 'RESET_CASE': {
      const fresh = createInitialState();
      return {
        ...fresh,
        started: action.autoStart ?? true,
        demoMode: action.demoMode,
        speedIndex: action.demoMode ? 2 : 1,
        soundEnabled: state.soundEnabled,
      };
    }

    case 'SET_PAUSED':
      return { ...state, paused: action.paused };

    case 'CYCLE_SPEED':
      return {
        ...state,
        speedIndex: (state.speedIndex + 1) % SIMULATION_CONFIG.speedPresetsHPerSec.length,
      };

    case 'SET_SPEED_INDEX':
      return {
        ...state,
        speedIndex: Math.max(
          0,
          Math.min(SIMULATION_CONFIG.speedPresetsHPerSec.length - 1, action.index),
        ),
      };

    case 'SET_VIEW':
      return { ...state, activeView: action.view };

    case 'TOGGLE_VIEW':
      return { ...state, activeView: state.activeView === 'icu' ? 'micro' : 'icu' };

    case 'SET_DRAWER':
      return {
        ...state,
        activeDrawer: state.activeDrawer === action.drawer ? 'none' : action.drawer,
      };

    case 'TOGGLE_MENTOR':
      return { ...state, mentorOpen: !state.mentorOpen };

    case 'TOGGLE_SOUND':
      return { ...state, soundEnabled: !state.soundEnabled };

    case 'SET_HELP_OPEN':
      return { ...state, helpOpen: action.open };

    case 'CANCEL_DEMO':
      if (!state.demoMode) return state;
      return withFeedback(
        { ...state, demoMode: false, demoNarration: null },
        'info',
        'Demo autopilot paused — manual control handed to you.',
      );

    case 'SET_DEMO_NARRATION':
      return { ...state, demoNarration: action.text };

    case 'DRAW_CULTURES': {
      if (state.flags.culturesDrawn) {
        return withFeedback(state, 'info', 'Blood cultures were already drawn and sent to the lab.');
      }
      const beforeAbx = state.regimen === null && state.metrics.treatedHours < 0.05;
      const next: SimulationState = {
        ...state,
        lab: {
          ...state.lab,
          culturesDrawnAtH: state.simTimeH,
          drawnBeforeAntibiotics: beforeAbx,
        },
        flags: {
          ...state.flags,
          culturesDrawn: true,
        },
      };
      return syncStages(
        state,
        withFeedback(
          next,
          beforeAbx ? 'ok' : 'warn',
          beforeAbx
            ? '2 sets of blood cultures drawn prior to antibiotics. Gram stain expected in ~12h.'
            : 'Blood cultures drawn after antimicrobial start — diagnostic yield may be reduced.',
          true,
        ),
      );
    }

    case 'ORDER_ANTIBIOTIC': {
      const drug = ANTIBIOTICS[action.drugId];
      const switchingDrug = state.regimen?.drugId !== action.drugId;
      // Start fresh plasma compartment when switching to a different drug class
      const basePk = switchingDrug ? createInitialPkState() : state.pk;
      const nextPk = administerDose(basePk, drug, action.doseMg);
      const nextRegimen: ActiveRegimen = {
        drugId: action.drugId,
        doseMg: action.doseMg,
        intervalH: action.intervalH,
        startedAtH: state.simTimeH,
        lastDoseAtH: state.simTimeH,
      };

      const report = evaluateLabReport(state.lab, state.simTimeH);
      const isEmpiricActiveIv = drug.route === 'IV' && drug.activeAgainstPathogen;
      const firstActiveEmpiricAtH =
        state.metrics.firstActiveEmpiricAtH ?? (isEmpiricActiveIv ? state.simTimeH : null);

      const usedCarbapenemEmpiric =
        state.metrics.usedCarbapenemEmpiric ||
        (action.drugId === 'meropenem' && !report.astReady);

      const usedInactiveVancomycin =
        state.metrics.usedInactiveVancomycin || action.drugId === 'vancomycin';

      const isTargetedDeescalation =
        action.drugId === 'ceftriaxone' && (state.flags.astReviewed || report.astReady);

      const deescalatedAtH =
        state.metrics.deescalatedAtH ?? (isTargetedDeescalation ? state.simTimeH : null);

      const isPoSwitch =
        drug.route === 'PO' &&
        drug.activeAgainstPathogen &&
        (isStableForOralSwitch(state.physiology, state.population) || state.simTimeH >= 72);

      // Re-evaluate renal audit verification if the user adjusted dosing after renal shift
      const audit = runPkPdAudit(nextRegimen, nextPk.plasmaMgL, state.physiology.crCl);
      const renalDosingVerified =
        state.flags.renalDosingVerified ||
        (state.flags.renalAuditCompleted && audit.renalAdjustedOk);

      const next: SimulationState = {
        ...state,
        regimen: nextRegimen,
        pk: nextPk,
        lastAudit: state.flags.renalAuditCompleted ? audit : state.lastAudit,
        flags: {
          ...state.flags,
          empiricStarted: state.flags.empiricStarted || isEmpiricActiveIv,
          deescalatedToTargetedIv:
            state.flags.deescalatedToTargetedIv || isTargetedDeescalation,
          renalDosingVerified,
          switchedToPo: state.flags.switchedToPo || isPoSwitch,
        },
        metrics: {
          ...state.metrics,
          firstActiveEmpiricAtH,
          usedCarbapenemEmpiric,
          usedInactiveVancomycin,
          deescalatedAtH,
        },
      };

      let tone: FeedbackTone = 'ok';
      let msg = `Ordered ${drug.shortName} ${action.doseMg} mg ${drug.route} q${action.intervalH}h.`;
      if (!drug.activeAgainstPathogen) {
        tone = 'danger';
        msg = `Caution: ${drug.shortName} only covers Gram-positive organisms and has high nephrotoxicity.`;
      } else if (action.drugId === 'meropenem' && !report.astReady) {
        tone = 'warn';
        msg = `Ordered reserve carbapenem (${drug.shortName} ${action.doseMg} mg q${action.intervalH}h) — high microbiome collateral risk.`;
      } else if (isTargetedDeescalation) {
        tone = 'ok';
        msg = `De-escalated to targeted IV ${drug.shortName} ${action.doseMg} mg q${action.intervalH}h.`;
      } else if (isPoSwitch) {
        tone = 'ok';
        msg = `Converted to oral ${drug.shortName} ${action.doseMg} mg PO q${action.intervalH}h.`;
      }

      return syncStages(state, withFeedback(next, tone, msg, true));
    }

    case 'STOP_ANTIBIOTIC': {
      const next: SimulationState = {
        ...state,
        regimen: null,
      };
      return withFeedback(next, 'warn', 'Active antimicrobial therapy discontinued.', true);
    }

    case 'REVIEW_LABS': {
      const report = evaluateLabReport(state.lab, state.simTimeH);
      if (!report.culturesDrawn) {
        return withFeedback(state, 'warn', 'Draw a blood sample before reviewing microbiology reports.');
      }

      const newlyGram = report.gramStainReady && !state.flags.gramStainReviewed;
      const newlyAst = report.astReady && !state.flags.astReviewed;

      const next: SimulationState = {
        ...state,
        labAlert: null,
        lab: {
          ...state.lab,
          gramStainReviewed: state.lab.gramStainReviewed || report.gramStainReady,
          astReviewed: state.lab.astReviewed || report.astReady,
        },
        flags: {
          ...state.flags,
          gramStainReviewed: state.flags.gramStainReviewed || report.gramStainReady,
          astReviewed: state.flags.astReviewed || report.astReady,
        },
      };

      if (newlyAst) {
        return syncStages(
          state,
          withFeedback(
            next,
            'ok',
            'Sensitivity report reviewed: Pan-susceptible E. coli confirmed. Safe to switch to targeted IV Ceftriaxone.',
            true,
          ),
        );
      }
      if (newlyGram) {
        return syncStages(
          state,
          withFeedback(
            next,
            'ok',
            '12h Gram stain reviewed: Gram-negative rods confirmed in blood cultures.',
            true,
          ),
        );
      }
      return syncStages(
        state,
        withFeedback(next, 'info', 'Lab report checked — waiting for the next result.'),
      );
    }

    case 'DISMISS_LAB_ALERT':
      return {
        ...state,
        labAlert: null,
      };

    case 'RUN_PKPD_AUDIT': {
      const audit = runPkPdAudit(state.regimen, state.pk.plasmaMgL, state.physiology.crCl);
      const afterRenalShift = state.simTimeH >= LAB_TIMELINE_H.renalShiftStartH;
      const renalAuditCompleted = state.flags.renalAuditCompleted || afterRenalShift;
      const renalDosingVerified =
        state.flags.renalDosingVerified || (afterRenalShift && audit.renalAdjustedOk);

      const next: SimulationState = {
        ...state,
        lastAudit: audit,
        flags: {
          ...state.flags,
          renalAuditCompleted,
          renalDosingVerified,
        },
      };

      const tone: FeedbackTone =
        audit.toxicityRisk === 'high'
          ? 'danger'
          : audit.renalAdjustedOk
            ? 'ok'
            : 'warn';

      return syncStages(
        state,
        withFeedback(
          next,
          tone,
          `Kidney & Dose Check (${audit.drugName}): Peak ${audit.estimatedPeakMgL.toFixed(1)}, Lowest ${audit.estimatedTroughMgL.toFixed(2)} mg/L — ${audit.recommendation}`,
          afterRenalShift,
        ),
      );
    }

    case 'LOCK_DISCHARGE_PLAN': {
      if (!state.flags.switchedToPo) {
        return withFeedback(
          state,
          'warn',
          'Switch to oral Ciprofloxacin before locking the 7-day finish plan.',
        );
      }
      const next: SimulationState = {
        ...state,
        flags: {
          ...state.flags,
          dischargePlanLocked: true,
        },
      };
      return syncStages(
        state,
        withFeedback(
          next,
          'ok',
          '7-day targeted oral finish plan locked. Case complete!',
          true,
        ),
      );
    }

    case 'END_CASE':
      return {
        ...state,
        labAlert: null,
        caseEnded: true,
        endReason: state.caseEnded ? state.endReason : 'manual_end',
        debriefOpen: true,
        paused: true,
        demoMode: false,
      };

    case 'KEEP_EXPLORING':
      return {
        ...state,
        debriefOpen: false,
        paused: true,
      };
  }
}

/**
 * Pure simulation advancement by dtH simulated hours using fixed physics substeps.
 */
export function stepSimulation(state: SimulationState, totalDtH: number): SimulationState {
  if (!state.started || state.paused || totalDtH <= 0) {
    return state;
  }

  let simTimeH = state.simTimeH;
  let regimen = state.regimen;
  let pk = state.pk;
  let population = state.population;
  let physiology = state.physiology;
  let metrics = state.metrics;
  let lastSampledH = state.lastSampledH;
  let labAlert = state.labAlert;
  let nextLabAlertId = state.nextLabAlertId;
  const history = [...state.history];
  const events = [...state.events];

  const stepSize = SIMULATION_CONFIG.physicsStepH;
  let remaining = Math.min(totalDtH, SIMULATION_CONFIG.totalDurationH - simTimeH);
  if (remaining <= 0) {
    return state.caseEnded
      ? state
      : { ...state, caseEnded: true, debriefOpen: true, paused: true };
  }

  while (remaining > 1e-6) {
    const dt = Math.min(stepSize, remaining);
    const prevTimeH = simTimeH;
    simTimeH += dt;

    // Trigger scheduled repeat dose if interval elapsed
    if (regimen && simTimeH - regimen.lastDoseAtH >= regimen.intervalH - 1e-6) {
      const drug = ANTIBIOTICS[regimen.drugId];
      pk = administerDose(pk, drug, regimen.doseMg);
      regimen = { ...regimen, lastDoseAtH: simTimeH };
    }

    const activeDrug = regimen ? ANTIBIOTICS[regimen.drugId] : null;
    pk = stepPkState(pk, regimen, physiology.crCl, dt);
    population = stepPopulationRk4(population, pk.plasmaMgL, activeDrug, dt);
    physiology = stepPhysiology(physiology, population, activeDrug, pk.plasmaMgL, simTimeH, dt);

    // Track stewardship metrics
    const zone = classifyMswZone(pk.plasmaMgL, activeDrug);
    const treatedInc = regimen ? dt : 0;
    const mswInc = zone === 'msw' ? dt : 0;
    const toxInc = zone === 'toxic' ? dt : 0;
    const inCriticalShock = physiology.map < 50 && physiology.lactate > 5.8;
    const severeShockHours = inCriticalShock ? metrics.severeShockHours + dt : 0;
    const newAlarm = physiology.alarmActive && !metrics.wasAlarmActive;

    metrics = {
      ...metrics,
      treatedHours: metrics.treatedHours + treatedInc,
      mswHours: metrics.mswHours + mswInc,
      toxicityHours: metrics.toxicityHours + toxInc,
      severeShockHours,
      peakResistantCfu: Math.max(metrics.peakResistantCfu, population.resistant),
      minCrCl: Math.min(metrics.minCrCl, physiology.crCl),
      alarmTriggeredCount: metrics.alarmTriggeredCount + (newAlarm ? 1 : 0),
      wasAlarmActive: physiology.alarmActive,
    };

    // Trigger lab-ready pop-ups and event log entries when microbiology milestones cross
    if (state.lab.culturesDrawnAtH !== null) {
      const gramTime = state.lab.culturesDrawnAtH + LAB_TIMELINE_H.gramStainDelayH;
      const speciesTime = state.lab.culturesDrawnAtH + LAB_TIMELINE_H.speciesIdDelayH;
      const astTime = state.lab.culturesDrawnAtH + LAB_TIMELINE_H.astPanelDelayH;
      if (prevTimeH < gramTime && simTimeH >= gramTime) {
        events.push({
          atSimH: simTimeH,
          tone: 'info',
          text: 'Lab Ready: Preliminary Gram stain shows Gram-negative rods.',
        });
        labAlert = {
          id: nextLabAlertId++,
          milestone: 'gram',
          title: 'Lab Result Ready: 12h Gram Stain',
          summary: 'Positive blood culture (2/2 bottles): Gram-negative rods identified. Confirm you are using an active Gram-negative antibiotic.',
          atSimH: simTimeH,
        };
      }
      if (prevTimeH < speciesTime && simTimeH >= speciesTime) {
        events.push({
          atSimH: simTimeH,
          tone: 'info',
          text: 'Lab Ready: Rapid species ID confirmed Escherichia coli (ESBL-negative).',
        });
        labAlert = {
          id: nextLabAlertId++,
          milestone: 'species',
          title: 'Lab Result Ready: Bacteria Identified',
          summary: 'Rapid MALDI-TOF ID confirmed Escherichia coli (ESBL-negative). Full antibiotic sensitivity report arrives in ~12 hours.',
          atSimH: simTimeH,
        };
      }
      if (prevTimeH < astTime && simTimeH >= astTime) {
        events.push({
          atSimH: simTimeH,
          tone: 'ok',
          text: 'Lab Ready: Full Antibiotic Sensitivity Report (AST/MIC) ready.',
        });
        labAlert = {
          id: nextLabAlertId++,
          milestone: 'ast',
          title: 'Lab Result Ready: Sensitivity Report (AST/MIC)',
          summary: 'E. coli is susceptible to targeted IV Ceftriaxone and oral Ciprofloxacin. Review the lab report and narrow your antibiotic to protect gut flora!',
          atSimH: simTimeH,
        };
      }
    }
    if (prevTimeH < LAB_TIMELINE_H.renalShiftStartH && simTimeH >= LAB_TIMELINE_H.renalShiftStartH) {
      events.push({
        atSimH: simTimeH,
        tone: 'warn',
        text: 'Kidney Alert: Sepsis-related kidney dip detected — run a Kidney & Dose Safety Check.',
      });
    }

    if (simTimeH - lastSampledH >= SIMULATION_CONFIG.historySampleIntervalH - 1e-6) {
      history.push(makeHistoryPoint(simTimeH, regimen, pk, population, physiology));
      if (history.length > SIMULATION_CONFIG.maxHistoryPoints) {
        history.shift();
      }
      lastSampledH = simTimeH;
    }

    remaining -= dt;

    if (severeShockHours >= 24 && !state.caseEnded) {
      break;
    }
  }

  const reachedTimeLimit = simTimeH >= SIMULATION_CONFIG.totalDurationH - 1e-4;
  const criticalShockEnd = metrics.severeShockHours >= 24;
  const newlyEnded = !state.caseEnded && (reachedTimeLimit || criticalShockEnd);
  const nextEndReason: CaseEndReason = state.caseEnded
    ? state.endReason
    : criticalShockEnd
      ? 'septic_shock'
      : reachedTimeLimit
        ? 'time_limit'
        : 'none';

  const next: SimulationState = {
    ...state,
    simTimeH,
    lastSampledH,
    regimen,
    pk,
    population,
    physiology,
    labAlert: newlyEnded ? null : labAlert,
    nextLabAlertId,
    metrics,
    history,
    events: events.slice(-28),
    caseEnded: state.caseEnded || newlyEnded,
    endReason: nextEndReason,
    debriefOpen: state.debriefOpen || newlyEnded,
    paused: state.paused || newlyEnded,
  };

  return syncStages(state, next);
}

/**
 * Tiny in-memory store with subscribe/emit for the browser UI.
 */
export class SimStore {
  private state: SimulationState = createInitialState();
  private readonly listeners = new Set<(state: SimulationState) => void>();

  getState(): SimulationState {
    return this.state;
  }

  dispatch(action: SimAction): void {
    this.state = applyAction(this.state, action);
    this.emit();
  }

  step(dtH: number): void {
    const next = stepSimulation(this.state, dtH);
    if (next !== this.state) {
      this.state = next;
      this.emit();
    }
  }

  subscribe(listener: (state: SimulationState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}
