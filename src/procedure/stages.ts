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
 * progress percentage, and calm contextual mentor hints.
 */
export function evaluateStages(input: StageEvaluationInput): StageEvaluationResult {
  const { simTimeH, lab, regimen, pk, population, physiology, flags } = input;
  const report = evaluateLabReport(lab, simTimeH);
  const activeDrug = regimen ? ANTIBIOTICS[regimen.drugId] : null;
  const audit = runPkPdAudit(regimen, pk.plasmaMgL, physiology.crCl);
  const stableForPo = isStableForOralSwitch(physiology, population);

  const stage1Tasks: SubTask[] = [
    { id: 's1_cultures', label: 'Draw 2 sets of blood cultures', done: flags.culturesDrawn },
  ];
  const stage2Tasks: SubTask[] = [
    {
      id: 's2_empiric',
      label: 'Start active IV Gram-negative empiric therapy',
      done: flags.empiricStarted,
    },
  ];
  const stage3Tasks: SubTask[] = [
    {
      id: 's3_wait_gram',
      label: 'Await 12h preliminary Gram stain',
      done: report.gramStainReady || flags.gramStainReviewed,
    },
    {
      id: 's3_review_gram',
      label: 'Review Gram stain in Lab / AST Viewer',
      done: flags.gramStainReviewed,
    },
  ];
  const stage4Tasks: SubTask[] = [
    {
      id: 's4_review_ast',
      label: 'Review 34h quantitative AST / MIC report',
      done: flags.astReviewed,
    },
    {
      id: 's4_deescalate',
      label: 'De-escalate to targeted IV Ceftriaxone',
      done: flags.deescalatedToTargetedIv,
    },
  ];
  const stage5Tasks: SubTask[] = [
    {
      id: 's5_renal_shift',
      label: 'Monitor sepsis-associated AKI dip (≥52h)',
      done: simTimeH >= LAB_TIMELINE_H.renalShiftStartH || flags.renalAuditCompleted,
    },
    {
      id: 's5_audit',
      label: 'Run PK/PD & Renal Audit with safe regimen',
      done: flags.renalAuditCompleted && flags.renalDosingVerified,
    },
  ];
  const stage6Tasks: SubTask[] = [
    {
      id: 's6_stable',
      label: 'Reach clinical stability (afebrile, MAP ≥ 68, lactate ≤ 2.0)',
      done: stableForPo || flags.switchedToPo,
    },
    {
      id: 's6_po',
      label: 'Step down to renally adjusted PO Ciprofloxacin',
      done: flags.switchedToPo,
    },
    {
      id: 's6_lock',
      label: 'Lock 7-day stewardship discharge plan',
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
      title: '1. Cultures & Sepsis Triage',
      shortTitle: 'Blood Cultures',
      goal: 'Obtain 2 sets of peripheral blood cultures before initiating antimicrobials.',
      whyNote:
        'Drawing blood cultures prior to the first antibiotic dose preserves diagnostic sensitivity so you can safely de-escalate 36–48 hours later.',
      subTasks: stage1Tasks,
    },
    {
      id: 2,
      title: '2. Empiric Broad-Spectrum Therapy',
      shortTitle: 'Empiric IV Abx',
      goal: 'Start timely IV Gram-negative coverage (e.g., Pip-Tazo 4500 mg q6h) to halt sepsis.',
      whyNote:
        'In septic hypotension, delaying active therapy raises mortality. Piperacillin-tazobactam covers likely Gram-negative uropathogens while sparing reserve carbapenems.',
      subTasks: stage2Tasks,
    },
    {
      id: 3,
      title: '3. Gram Stain & Rapid ID Review',
      shortTitle: 'Gram Stain Review',
      goal: 'Inspect the 12h Gram stain once positive and confirm active Gram-negative coverage.',
      whyNote:
        'Early Gram-stain review catches spectrum mismatches immediately (such as unnecessary Gram-positive Vancomycin) before nephrotoxicity accumulates.',
      subTasks: stage3Tasks,
    },
    {
      id: 4,
      title: '4. AST-Guided De-escalation',
      shortTitle: 'Targeted De-escalation',
      goal: 'Review the 34h AST/MIC panel and narrow from broad-spectrum IV to Ceftriaxone.',
      whyNote:
        'Once ESBL-negative pan-susceptible E. coli is confirmed, narrowing to Ceftriaxone preserves gut microbiome diversity, lowers C. difficile risk, and reduces collateral resistance pressure.',
      subTasks: stage4Tasks,
    },
    {
      id: 5,
      title: '5. Renal Shift & PK/PD Audit',
      shortTitle: 'Renal PK/PD Audit',
      goal: 'Assess CrCl drop around hour 52 using the PK/PD Audit tool and keep troughs above MPC without toxicity.',
      whyNote:
        'Sepsis-associated acute kidney injury alters drug clearance. Auditing steady-state peaks/troughs prevents both toxicity and sub-MPC mutant selection.',
      subTasks: stage5Tasks,
    },
    {
      id: 6,
      title: '6. IV-to-PO Step-Down & Duration Lock',
      shortTitle: 'IV → PO & Lock',
      goal: 'Once clinically stable, transition to renally adjusted oral Ciprofloxacin and lock a 7-day duration.',
      whyNote:
        'Early IV-to-PO conversion in stabilized patients reduces catheter-related complications and ICU length of stay while maintaining high tissue exposure.',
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

  // Calm, situation-specific mentor hint
  let mentorHint = 'All 6 stewardship stages complete. Open the Scorecard to review your clinical score.';
  if (!allCompleted) {
    if (activeDrug && !activeDrug.activeAgainstPathogen) {
      mentorHint =
        `${activeDrug.shortName} does not cover Gram-negative E. coli and stresses the kidneys. Open Order Abx (2) and switch to an active Gram-negative agent.`;
    } else if (audit.mswZone === 'msw' && activeDrug) {
      mentorHint =
        `Plasma concentration is inside the Mutant Selection Window (MIC–MPC). Check PK/PD Audit (4) or strengthen dosing to prevent resistant mutant amplification.`;
    } else if (audit.toxicityRisk === 'high' && activeDrug) {
      mentorHint =
        `Predicted ${activeDrug.shortName} exposure exceeds the safety margin at CrCl ${Math.round(physiology.crCl)} mL/min. Adjust dose or switch to Ceftriaxone.`;
    } else {
      switch (currentStageId) {
        case 1:
          mentorHint =
            'Press 1 (Blood Cultures) first to sample 2 sets of peripheral cultures before ordering antibiotics.';
          break;
        case 2:
          mentorHint =
            'Press 2 (Order Abx) and start empiric IV Piperacillin-Tazobactam 4500 mg q6h to rapidly suppress bacterial burden.';
          break;
        case 3:
          mentorHint = report.gramStainReady
            ? 'Preliminary Gram stain is ready! Press 3 (Lab / AST Viewer) to inspect the result.'
            : `Cultures are incubating (${Math.ceil(report.gramStainEtaH)}h until Gram stain). Use speed 2×/4× (6) while monitoring ICU vitals.`;
          break;
        case 4:
          mentorHint = report.astReady
            ? flags.astReviewed
              ? 'AST confirms pan-susceptible E. coli. Press 2 (Order Abx) and de-escalate to targeted IV Ceftriaxone 1000 mg q24h.'
              : 'Full AST/MIC panel is ready! Press 3 (Lab / AST Viewer) or Tab (Microbiology View) to review susceptibilities.'
            : `Awaiting quantitative AST/MIC report (~${Math.ceil(report.astEtaH)}h remaining). Watch susceptible bacteria clear while persisters lag behind.`;
          break;
        case 5:
          mentorHint =
            simTimeH >= LAB_TIMELINE_H.renalShiftStartH
              ? 'Sepsis-associated AKI has lowered CrCl. Press 4 (PK/PD Audit) to verify trough > MPC and renal dosing safety.'
              : `Continue targeted therapy until the Day 3 renal check (hour ${LAB_TIMELINE_H.renalShiftStartH}; ~${Math.ceil(LAB_TIMELINE_H.renalShiftStartH - simTimeH)}h away).`;
          break;
        case 6:
          if (!flags.switchedToPo) {
            mentorHint = stableForPo
              ? 'Patient meets clinical stability criteria! Press 5 (IV → PO Step-Down) to transition to renally adjusted oral Ciprofloxacin.'
              : 'Waiting for fever (<37.6 °C), MAP (≥68), lactate (≤2.0), and bacterial burden (<5×10³) to stabilize before oral step-down.';
          } else {
            mentorHint =
              'Oral step-down active. Open IV → PO Step-Down (5) and click "Lock 7-Day Discharge Plan" to finish the case.';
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
 * Pure computation of toolbar 1–7 availability, badges, and lock explanations.
 */
export function evaluateToolAvailability(
  simTimeH: number,
  lab: LabState,
  regimen: ActiveRegimen | null,
  population: PopulationState,
  physiology: PhysiologyState,
  flags: StageFlags,
  speedLabel: string,
  activeView: 'icu' | 'micro',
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
      lockReason: flags.culturesDrawn ? null : 'Draw blood cultures (1) first to generate microbiology lab tracking.',
      badge: labBadge,
    },
    {
      id: 'pkpd_audit',
      key: '4',
      label: 'PK/PD Audit',
      unlocked: auditUnlocked,
      lockReason: auditUnlocked ? null : 'Start an antimicrobial regimen (2) before running a PK/PD & renal trough audit.',
      badge: simTimeH >= LAB_TIMELINE_H.renalShiftStartH && !flags.renalAuditCompleted ? 'DUE' : null,
    },
    {
      id: 'oral_switch',
      key: '5',
      label: 'IV → PO Switch',
      unlocked: poUnlocked,
      lockReason: poUnlocked
        ? null
        : 'Review AST susceptibilities (Stage 4) or reach clinical stability before oral step-down.',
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
      label: activeView === 'icu' ? 'Microbiology View' : 'ICU Console View',
      unlocked: true,
      lockReason: null,
      badge: 'Tab',
    },
  ];
}
