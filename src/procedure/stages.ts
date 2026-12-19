import { ANTIBIOTICS, LAB_TIMELINE_H } from '../config/clinical';
import { evaluateLabReport, type LabState } from '../model/labs';
import { isStableForOralSwitch, type PhysiologyState } from '../model/physiology';
import { runPkPdAudit, type ActiveRegimen, type PkState } from '../model/pkpd';
import { type PopulationState } from '../model/population';

export type StageId = 1 | 2 | 3 | 4 | 5 | 6;

export interface SubTask {
  readonly id: string;
  readonly label: string;
  readonly done: boolean;
}

export interface StageStatus {
  readonly id: StageId;
  readonly title: string;
  readonly shortTitle: string;
  readonly goal: string;
  readonly whyNote: string;
  readonly completed: boolean;
  readonly completedAtH: number | null;
  readonly subTasks: readonly SubTask[];
}

export interface StageFlags {
  readonly culturesDrawn: boolean;
  readonly empiricStarted: boolean;
  readonly gramStainReviewed: boolean;
  readonly astReviewed: boolean;
  readonly deescalatedToTargetedIv: boolean;
  readonly renalAuditCompleted: boolean;
  readonly renalDosingVerified: boolean;
  readonly switchedToPo: boolean;
  readonly dischargePlanLocked: boolean;
}

export type ToolId =
  | 'cultures'
  | 'order_abx'
  | 'labs'
  | 'pkpd_audit'
  | 'oral_switch'
  | 'speed'
  | 'toggle_view';

export interface ToolAvailability {
  readonly id: ToolId;
  readonly key: string;
  readonly label: string;
  readonly unlocked: boolean;
  readonly lockReason: string | null;
  readonly badge: string | null;
}

export interface StageEvaluationInput {
  readonly simTimeH: number;
  readonly lab: LabState;
  readonly regimen: ActiveRegimen | null;
  readonly pk: PkState;
  readonly population: PopulationState;
  readonly physiology: PhysiologyState;
  readonly flags: StageFlags;
  readonly completedTimes: Readonly<Partial<Record<StageId, number>>>;
}

export interface StageEvaluationResult {
  readonly stages: readonly StageStatus[];
  readonly currentStageId: StageId;
  readonly completedCount: number;
  readonly progressPercent: number;
  readonly completedTimes: Readonly<Partial<Record<StageId, number>>>;
  readonly mentorHint: string;
  readonly allCompleted: boolean;
}

export function createInitialStageFlags(): StageFlags {
  return {
    culturesDrawn: false,
    empiricStarted: false,
    gramStainReviewed: false,
    astReviewed: false,
    deescalatedToTargetedIv: false,
    renalAuditCompleted: false,
    renalDosingVerified: false,
    switchedToPo: false,
    dischargePlanLocked: false,
  };
}

/**
 * Pure evaluation of all 6 clinical stewardship stages, latching completion times,
 * progress percentage, and plain-English coach guidance (no outdated shortcut keys).
 */
export function evaluateStages(input: StageEvaluationInput): StageEvaluationResult {
  const { simTimeH, lab, regimen, pk, population, physiology, flags } = input;
  const report = evaluateLabReport(lab, simTimeH);
  const activeDrug = regimen ? ANTIBIOTICS[regimen.drugId] : null;
  const audit = runPkPdAudit(regimen, pk.plasmaMgL, physiology.crCl);
  const stableForPo = isStableForOralSwitch(physiology, population);

  const stage1Tasks: SubTask[] = [
    { id: 's1_cultures', label: 'Take a blood sample before starting antibiotics', done: flags.culturesDrawn },
  ];
  const stage2Tasks: SubTask[] = [
    {
      id: 's2_empiric',
      label: 'Start an effective IV antibiotic right away',
      done: flags.empiricStarted,
    },
  ];
  const stage3Tasks: SubTask[] = [
    {
      id: 's3_wait_gram',
      label: 'Wait for the 12-hour preliminary lab clue (Gram stain)',
      done: report.gramStainReady || flags.gramStainReviewed,
    },
    {
      id: 's3_review_gram',
      label: 'Confirm the 12-hour Gram stain result',
      done: flags.gramStainReviewed,
    },
  ];
  const stage4Tasks: SubTask[] = [
    {
      id: 's4_review_ast',
      label: 'Review the 34-hour sensitivity report',
      done: flags.astReviewed,
    },
    {
      id: 's4_deescalate',
      label: 'Switch to targeted IV Ceftriaxone to protect gut flora',
      done: flags.deescalatedToTargetedIv,
    },
  ];
  const stage5Tasks: SubTask[] = [
    {
      id: 's5_renal_shift',
      label: 'Watch for the Day 3 kidney dip (Hour 52+)',
      done: simTimeH >= LAB_TIMELINE_H.renalShiftStartH || flags.renalAuditCompleted,
    },
    {
      id: 's5_audit',
      label: 'Run a Kidney & Dose Safety Check',
      done: flags.renalAuditCompleted && flags.renalDosingVerified,
    },
  ];
  const stage6Tasks: SubTask[] = [
    {
      id: 's6_stable',
      label: 'Wait for fever, blood pressure, and bacteria to stabilize',
      done: stableForPo || flags.switchedToPo,
    },
    {
      id: 's6_po',
      label: 'Switch from IV to oral Ciprofloxacin pills',
      done: flags.switchedToPo,
    },
    {
      id: 's6_lock',
      label: 'Lock the 7-day finish plan to complete the case',
      done: flags.dischargePlanLocked,
    },
  ];

  const defs: Array<{
    id: StageId;
    title: string;
    shortTitle: string;
    goal: string;
    whyNote: string;
    subTasks: SubTask[];
  }> = [
    {
      id: 1,
      title: 'Step 1: Take Blood Samples First',
      shortTitle: 'Blood Sample',
      goal: 'Draw blood cultures before giving the first antibiotic so the lab can identify the exact bacteria.',
      whyNote:
        'If antibiotics enter the bloodstream before blood is drawn, they can hide the bacteria from lab tests—making it much harder to safely switch to a gentler targeted antibiotic later.',
      subTasks: stage1Tasks,
    },
    {
      id: 2,
      title: 'Step 2: Start Broad IV Treatment',
      shortTitle: 'Start IV Drug',
      goal: 'Start an effective IV antibiotic (such as Piperacillin-Tazobactam 4500 mg every 6h) to quickly stop sepsis.',
      whyNote:
        'In a severe infection with low blood pressure, waiting for lab results can let the patient slip into septic shock. Starting a broad IV drug stabilizes the patient while sparing ultra-broad reserve drugs like Meropenem.',
      subTasks: stage2Tasks,
    },
    {
      id: 3,
      title: 'Step 3: Check the 12-Hour Lab Clue',
      shortTitle: '12h Lab Clue',
      goal: 'Wait for the 12-hour preliminary Gram stain and confirm your antibiotic matches the bacteria.',
      whyNote:
        'The early Gram stain quickly confirms whether the infection is Gram-negative (like E. coli) or Gram-positive—helping catch wrong antibiotics (like Vancomycin) before they harm the kidneys.',
      subTasks: stage3Tasks,
    },
    {
      id: 4,
      title: 'Step 4: Narrow to a Targeted Drug',
      shortTitle: 'Targeted Drug',
      goal: 'Review the 34-hour sensitivity report, then switch from broad IV therapy to targeted IV Ceftriaxone.',
      whyNote:
        'Once the lab confirms E. coli is easy to treat, switching from a wide-net drug to targeted Ceftriaxone clears the remaining bacteria while protecting healthy gut flora and lowering C. diff risk.',
      subTasks: stage4Tasks,
    },
    {
      id: 5,
      title: 'Step 5: Day 3 Kidney & Dose Check',
      shortTitle: 'Kidney Check',
      goal: 'Around Hour 52, kidney filtration dips temporarily—run a Kidney & Dose Safety Check to confirm your dose is safe.',
      whyNote:
        'Severe infections often cause temporary kidney stress. Checking how fast your drug clears prevents both toxic build-up and weak troughs that could breed superbugs.',
      subTasks: stage5Tasks,
    },
    {
      id: 6,
      title: 'Step 6: Oral Pill & Finish Case',
      shortTitle: 'Oral Pill & End',
      goal: 'Once fever and blood pressure stabilize, switch to oral Ciprofloxacin and lock a 7-day plan to finish the simulation.',
      whyNote:
        'Switching stabilized patients from IV drips to effective oral pills with a clear end date reduces IV line risks, shortens hospital stays, and finishes the case cleanly.',
      subTasks: stage6Tasks,
    },
  ];

  const nextCompletedTimes: Partial<Record<StageId, number>> = { ...input.completedTimes };
  let completedCount = 0;

  const stages: StageStatus[] = defs.map((def) => {
    const completed = def.subTasks.every((t) => t.done);
    if (completed) {
      completedCount += 1;
      if (nextCompletedTimes[def.id] === undefined) {
        nextCompletedTimes[def.id] = simTimeH;
      }
    }
    return {
      ...def,
      completed,
      completedAtH: nextCompletedTimes[def.id] ?? null,
    };
  });

  const currentStageId: StageId = stages.find((s) => !s.completed)?.id ?? 6;
  const allCompleted = completedCount === 6;
  const totalSubTasks = stages.reduce((acc, s) => acc + s.subTasks.length, 0);
  const doneSubTasks = stages.reduce(
    (acc, s) => acc + s.subTasks.filter((t) => t.done).length,
    0,
  );
  const progressPercent = Math.round((doneSubTasks / Math.max(1, totalSubTasks)) * 100);

  let mentorHint = 'All 6 steps complete! Open the Final Report Card below to review your score.';
  if (!allCompleted) {
    if (activeDrug && !activeDrug.activeAgainstPathogen) {
      mentorHint =
        `${activeDrug.shortName} does not work against E. coli and stresses the kidneys. Click the "Drugs" tab below and switch to an active Gram-negative antibiotic.`;
    } else if (audit.mswZone === 'msw' && activeDrug) {
      mentorHint =
        `Blood drug level is inside the amber Superbug Danger Zone. Open the "Drugs" tab below to use a stronger dose or shorter schedule.`;
    } else if (audit.toxicityRisk === 'high' && activeDrug) {
      mentorHint =
        `${activeDrug.shortName} levels are approaching the red safety limit at kidney function ${Math.round(physiology.crCl)} mL/min. Lower the dose or switch to Ceftriaxone.`;
    } else {
      switch (currentStageId) {
        case 1:
          mentorHint =
            'Click "Draw Blood Sample (Cultures)" below first so the microbiology lab can identify the bacteria.';
          break;
        case 2:
          mentorHint =
            'Select Piperacillin-Tazobactam (4500 mg every 6h) below and click "Give Pip-Tazo" to start stabilizing the patient.';
          break;
        case 3:
          mentorHint = report.gramStainReady
            ? 'Your 12-hour lab clue is ready! Click "Confirm 12h Gram Stain Result" below (or click the lab pop-up).'
            : `Lab sample is growing (~${Math.ceil(report.gramStainEtaH)}h until the 12-hour result). You can click Speed in the top bar to fast-forward.`;
          break;
        case 4:
          mentorHint = report.astReady
            ? flags.astReviewed
              ? 'Lab sensitivity confirmed! Select Ceftriaxone (1000 mg every 24h) below and click "Give Ceftriaxone" to protect gut flora.'
              : 'The 34-hour full sensitivity report is ready! Click "Confirm Lab Report & Narrow Drug" below to move straight to drug selection.'
            : `Waiting for the 34-hour sensitivity report (~${Math.ceil(report.astEtaH)}h left). Watch normal bacteria drop while hiding bacteria clear more slowly.`;
          break;
        case 5:
          mentorHint =
            simTimeH >= LAB_TIMELINE_H.renalShiftStartH
              ? 'Day 3 kidney filtration dipped slightly. Click "Confirm Kidney & Dose Safety Check" below to verify your regimen is safe.'
              : `Keep running targeted therapy until the Day 3 kidney check at Hour ${LAB_TIMELINE_H.renalShiftStartH} (~${Math.ceil(LAB_TIMELINE_H.renalShiftStartH - simTimeH)}h away).`;
          break;
        case 6:
          if (!flags.switchedToPo) {
            mentorHint = stableForPo
              ? 'The patient is stable! Click "Switch to Oral Pill" below to transition to Ciprofloxacin.'
              : 'Waiting for fever (<37.6 °C), blood pressure (≥68), lactate (≤2.0), and bacteria count to stabilize before switching to oral pills.';
          } else {
            mentorHint =
              'Oral pills are active! Click "Lock 7-Day Plan & Finish Case" below to complete the simulation and open your Report Card.';
          }
          break;
      }
    }
  }

  return {
    stages,
    currentStageId,
    completedCount,
    progressPercent,
    completedTimes: nextCompletedTimes,
    mentorHint,
    allCompleted,
  };
}

/**
 * Pure computation of tool availability (kept for stage-gating unit tests and accessibility).
 */
export function evaluateToolAvailability(
  simTimeH: number,
  lab: LabState,
  regimen: ActiveRegimen | null,
  population: PopulationState,
  physiology: PhysiologyState,
  flags: StageFlags,
  speedLabel: string,
  activeView: 'icu' | 'micro' | 'about',
): readonly ToolAvailability[] {
  const report = evaluateLabReport(lab, simTimeH);
  const stableForPo = isStableForOralSwitch(physiology, population);

  let labBadge: string | null = null;
  if (report.astReady && !flags.astReviewed) {
    labBadge = 'AST';
  } else if (report.gramStainReady && !flags.gramStainReviewed) {
    labBadge = 'GRAM';
  }

  const auditUnlocked = regimen !== null;
  const poUnlocked = flags.astReviewed || simTimeH >= 60;

  return [
    {
      id: 'cultures',
      key: '1',
      label: flags.culturesDrawn ? 'Cultures Drawn' : 'Blood Cultures',
      unlocked: !flags.culturesDrawn,
      lockReason: flags.culturesDrawn ? 'Blood cultures already drawn and sent to microbiology.' : null,
      badge: flags.culturesDrawn ? 'OK' : null,
    },
    {
      id: 'order_abx',
      key: '2',
      label: 'Order / Switch Abx',
      unlocked: true,
      lockReason: null,
      badge: regimen ? ANTIBIOTICS[regimen.drugId].shortName : null,
    },
    {
      id: 'labs',
      key: '3',
      label: 'Lab / AST Viewer',
      unlocked: flags.culturesDrawn,
      lockReason: flags.culturesDrawn ? null : 'Draw a blood sample first to start lab tracking.',
      badge: labBadge,
    },
    {
      id: 'pkpd_audit',
      key: '4',
      label: 'PK/PD Audit',
      unlocked: auditUnlocked,
      lockReason: auditUnlocked ? null : 'Start an antibiotic before running a kidney & dose check.',
      badge: simTimeH >= LAB_TIMELINE_H.renalShiftStartH && !flags.renalAuditCompleted ? 'DUE' : null,
    },
    {
      id: 'oral_switch',
      key: '5',
      label: 'IV → PO Switch',
      unlocked: poUnlocked,
      lockReason: poUnlocked
        ? null
        : 'Review lab sensitivities or reach clinical stability before switching to oral pills.',
      badge: stableForPo && !flags.dischargePlanLocked ? 'READY' : null,
    },
    {
      id: 'speed',
      key: '6',
      label: `Sim Speed (${speedLabel})`,
      unlocked: true,
      lockReason: null,
      badge: speedLabel,
    },
    {
      id: 'toggle_view',
      key: '7',
      label: activeView === 'icu' ? 'Lab & Microscope' : 'Simulation',
      unlocked: true,
      lockReason: null,
      badge: 'Tab',
    },
  ];
}
