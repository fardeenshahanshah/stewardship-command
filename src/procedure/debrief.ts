import { BACTERIA_CONFIG, SCORING_CONFIG } from '../config/clinical';

export type DebriefStatus = 'ok' | 'warn' | 'bad';
export type DebriefGrade = 'Excellent' | 'Good' | 'Acceptable' | 'Needs work' | 'Incomplete';

export interface DebriefItem {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly status: DebriefStatus;
  readonly points: number;
  readonly maxPoints: number;
  readonly teachingPoint: string;
}

export interface CaseSummary {
  readonly simTimeH: number;
  readonly stagesCompleted: number;
  readonly culturesDrawn: boolean;
  readonly culturesBeforeAbx: boolean;
  readonly firstActiveEmpiricAtH: number | null;
  readonly usedCarbapenemEmpiric: boolean;
  readonly usedInactiveVancomycin: boolean;
  readonly gramStainReviewed: boolean;
  readonly astReviewed: boolean;
  readonly deescalatedAtH: number | null;
  readonly renalAuditCompleted: boolean;
  readonly renalDosingVerified: boolean;
  readonly switchedToPo: boolean;
  readonly dischargePlanLocked: boolean;
  readonly finalTotalCfu: number;
  readonly finalResistantFraction: number;
  readonly peakResistantCfu: number;
  readonly mswExposureFraction: number;
  readonly toxicityHours: number;
  readonly finalCrCl: number;
  readonly minCrCl: number;
  readonly finalMicrobiome: number;
  readonly alarmTriggeredCount: number;
}

export interface DebriefResult {
  readonly score: number;
  readonly grade: DebriefGrade;
  readonly headline: string;
  readonly items: readonly DebriefItem[];
}

/**
 * Pure clinical debrief scoring engine: buildDebrief(summary) -> score, grade, headline, items.
 */
export function buildDebrief(summary: CaseSummary): DebriefResult {
  const items: DebriefItem[] = [];

  // 1. Blood cultures before antibiotics (10 pts)
  if (summary.culturesDrawn && summary.culturesBeforeAbx) {
    items.push({
      id: 'cultures',
      label: 'Blood Cultures Before Antibiotics',
      value: 'Drawn prior to 1st dose',
      status: 'ok',
      points: 10,
      maxPoints: 10,
      teachingPoint:
        'Pre-antibiotic blood cultures maximize pathogen recovery so therapy can be narrowed safely once susceptibilities return.',
    });
  } else if (summary.culturesDrawn) {
    items.push({
      id: 'cultures',
      label: 'Blood Cultures Before Antibiotics',
      value: 'Drawn after antibiotics',
      status: 'warn',
      points: 4,
      maxPoints: 10,
      teachingPoint:
        'Drawing cultures after antibiotics lowers yield and risks locking the patient onto unnecessary broad-spectrum coverage.',
    });
  } else {
    items.push({
      id: 'cultures',
      label: 'Blood Cultures Before Antibiotics',
      value: 'Not drawn',
      status: 'bad',
      points: 0,
      maxPoints: 10,
      teachingPoint:
        'Without blood cultures you fly blind—missing opportunities to confirm pathogen identity and de-escalate.',
    });
  }

  // 2. Timely empiric Gram-negative coverage (10 pts)
  if (
    summary.firstActiveEmpiricAtH !== null &&
    summary.firstActiveEmpiricAtH <= SCORING_CONFIG.timelyEmpiricMaxH &&
    !summary.usedCarbapenemEmpiric &&
    !summary.usedInactiveVancomycin
  ) {
    items.push({
      id: 'empiric',
      label: 'Empiric Antimicrobial Selection',
      value: `Active IV at ${summary.firstActiveEmpiricAtH.toFixed(1)}h (carbapenem-sparing)`,
      status: 'ok',
      points: 10,
      maxPoints: 10,
      teachingPoint:
        'Prompt carbapenem-sparing Gram-negative therapy controls septic shock rapidly while reserving carbapenems for ESBL/MDR risk.',
    });
  } else if (
    summary.firstActiveEmpiricAtH !== null &&
    summary.firstActiveEmpiricAtH <= 14 &&
    !summary.usedInactiveVancomycin
  ) {
    items.push({
      id: 'empiric',
      label: 'Empiric Antimicrobial Selection',
      value: summary.usedCarbapenemEmpiric
        ? `Carbapenem empiric at ${summary.firstActiveEmpiricAtH.toFixed(1)}h`
        : `Delayed active IV (${summary.firstActiveEmpiricAtH.toFixed(1)}h)`,
      status: 'warn',
      points: 6,
      maxPoints: 10,
      teachingPoint: summary.usedCarbapenemEmpiric
        ? 'Reserve carbapenems increase ecological disruption when an antipseudomonal β-lactam already provides reliable coverage.'
        : 'In septic hypotension, delaying active Gram-negative coverage beyond the first few hours worsens organ hypoperfusion.',
    });
  } else {
    items.push({
      id: 'empiric',
      label: 'Empiric Antimicrobial Selection',
      value: summary.usedInactiveVancomycin
        ? 'Inactive Gram-positive agent ordered'
        : 'Missing / severely delayed active therapy',
      status: 'bad',
      points: 0,
      maxPoints: 10,
      teachingPoint:
        'Vancomycin has zero activity against Gram-negative E. coli and adds nephrotoxicity. Empiric sepsis therapy must match the suspected source.',
    });
  }

  // 3. Diagnostic review (Gram stain + AST) (8 pts)
  if (summary.gramStainReviewed && summary.astReviewed) {
    items.push({
      id: 'diagnostics',
      label: 'Microbiology Diagnostic Follow-Up',
      value: 'Gram stain + AST reviewed',
      status: 'ok',
      points: 8,
      maxPoints: 8,
      teachingPoint:
        'Actively tracking Gram stains and quantitative MICs closes the loop between microbiology and bedside stewardship.',
    });
  } else if (summary.gramStainReviewed || summary.astReviewed) {
    items.push({
      id: 'diagnostics',
      label: 'Microbiology Diagnostic Follow-Up',
      value: summary.astReviewed ? 'AST only' : 'Gram stain only',
      status: 'warn',
      points: 4,
      maxPoints: 8,
      teachingPoint:
        'Review both preliminary Gram stains (12h) and full AST/MIC reports (34h) to catch mismatches early and narrow coverage.',
    });
  } else {
    items.push({
      id: 'diagnostics',
      label: 'Microbiology Diagnostic Follow-Up',
      value: 'Lab reports unreviewed',
      status: 'bad',
      points: 0,
      maxPoints: 8,
      teachingPoint:
        'Unreviewed microbiology data leads to prolonged broad-spectrum exposure and preventable antimicrobial resistance.',
    });
  }

  // 4. Targeted de-escalation (14 pts)
  if (summary.deescalatedAtH !== null && summary.deescalatedAtH <= SCORING_CONFIG.deescalationTargetH) {
    items.push({
      id: 'deescalation',
      label: 'Targeted De-escalation',
      value: `Narrowed to Ceftriaxone at ${summary.deescalatedAtH.toFixed(1)}h`,
      status: 'ok',
      points: 14,
      maxPoints: 14,
      teachingPoint:
        'De-escalating promptly after ESBL-negative AST protects commensal flora and reduces selective pressure for MDR organisms.',
    });
  } else if (summary.deescalatedAtH !== null) {
    items.push({
      id: 'deescalation',
      label: 'Targeted De-escalation',
      value: `Late de-escalation (${summary.deescalatedAtH.toFixed(1)}h)`,
      status: 'warn',
      points: 8,
      maxPoints: 14,
      teachingPoint:
        'De-escalation succeeded, though narrowing closer to the 36–48h AST turnaround minimizes broad-spectrum antibiotic days.',
    });
  } else {
    items.push({
      id: 'deescalation',
      label: 'Targeted De-escalation',
      value: 'Never de-escalated',
      status: 'bad',
      points: 0,
      maxPoints: 14,
      teachingPoint:
        'Continuing broad-spectrum or reserve agents despite a pan-susceptible isolate drives C. difficile risk and resistance.',
    });
  }

  // 5. Final bacterial burden eradication (14 pts)
  if (summary.finalTotalCfu <= BACTERIA_CONFIG.clinicalClearanceCfu) {
    items.push({
      id: 'burden',
      label: 'Final Bacterial Burden',
      value: summary.finalTotalCfu < 1 ? 'Eradicated (<1 CFU/mL)' : `${summary.finalTotalCfu.toFixed(0)} CFU/mL`,
      status: 'ok',
      points: 14,
      maxPoints: 14,
      teachingPoint:
        'Sustained supra-MPC drug exposure cleared both active susceptible cells and resuscitating persisters below clinical relapse levels.',
    });
  } else if (summary.finalTotalCfu <= 1e4) {
    items.push({
      id: 'burden',
      label: 'Final Bacterial Burden',
      value: `${summary.finalTotalCfu.toExponential(1)} CFU/mL`,
      status: 'warn',
      points: 7,
      maxPoints: 14,
      teachingPoint:
        'Bacterial load declined substantially, but residual persisters/active cells remain and require adequate completion duration.',
    });
  } else {
    items.push({
      id: 'burden',
      label: 'Final Bacterial Burden',
      value: `${summary.finalTotalCfu.toExponential(1)} CFU/mL (Uncontrolled)`,
      status: 'bad',
      points: 0,
      maxPoints: 14,
      teachingPoint:
        'Uncontrolled bacteremia drives ongoing septic shock and multi-organ dysfunction.',
    });
  }

  // 6. Resistant mutant suppression (12 pts)
  const resPct = Math.round(summary.finalResistantFraction * 100);
  if (
    summary.finalResistantFraction <= SCORING_CONFIG.maxResistantFractionOk &&
    summary.peakResistantCfu < 1e4
  ) {
    items.push({
      id: 'resistance',
      label: 'Resistant Mutant Suppression',
      value: `${resPct}% R-fraction (Peak ${summary.peakResistantCfu.toFixed(0)} CFU/mL)`,
      status: 'ok',
      points: 12,
      maxPoints: 12,
      teachingPoint:
        'Keeping plasma concentrations above MPC prevented amplification of resistant subpopulations.',
    });
  } else if (summary.finalResistantFraction <= SCORING_CONFIG.maxResistantFractionWarn) {
    items.push({
      id: 'resistance',
      label: 'Resistant Mutant Suppression',
      value: `${resPct}% R-fraction (Peak ${summary.peakResistantCfu.toExponential(1)})`,
      status: 'warn',
      points: 6,
      maxPoints: 12,
      teachingPoint:
        'Transient sub-MPC troughs allowed measurable mutant expansion before recovery.',
    });
  } else {
    items.push({
      id: 'resistance',
      label: 'Resistant Mutant Suppression',
      value: `${resPct}% R-fraction (Mutant takeover)`,
      status: 'bad',
      points: 0,
      maxPoints: 12,
      teachingPoint:
        'Sub-MPC concentrations selectively killed susceptible competitors while letting resistant mutants dominate the compartment.',
    });
  }

  // 7. Mutant Selection Window (MSW) exposure (8 pts)
  const mswPct = Math.round(summary.mswExposureFraction * 100);
  if (summary.mswExposureFraction <= SCORING_CONFIG.lowMswFractionOk) {
    items.push({
      id: 'msw',
      label: 'Time Inside Mutant Selection Window',
      value: `${mswPct}% of treated hours`,
      status: 'ok',
      points: 8,
      maxPoints: 8,
      teachingPoint:
        'Minimizing time between MIC and MPC closes the evolutionary window where single-step resistant mutants outcompete wild-type cells.',
    });
  } else if (summary.mswExposureFraction <= SCORING_CONFIG.lowMswFractionWarn) {
    items.push({
      id: 'msw',
      label: 'Time Inside Mutant Selection Window',
      value: `${mswPct}% of treated hours`,
      status: 'warn',
      points: 4,
      maxPoints: 8,
      teachingPoint:
        'Moderate trough dips into the MIC–MPC band elevate resistance risk; tighter dosing intervals reduce MSW time.',
    });
  } else {
    items.push({
      id: 'msw',
      label: 'Time Inside Mutant Selection Window',
      value: `${mswPct}% of treated hours (High risk)`,
      status: 'bad',
      points: 0,
      maxPoints: 8,
      teachingPoint:
        'Parking plasma concentrations inside the MSW acts as an evolutionary amplifier for resistant mutants.',
    });
  }

  // 8. Renal PK/PD audit & kidney safety (8 pts)
  if (
    summary.renalAuditCompleted &&
    summary.renalDosingVerified &&
    summary.finalCrCl >= SCORING_CONFIG.crClRecoveryOk
  ) {
    items.push({
      id: 'renal',
      label: 'Renal PK/PD Audit & Kidney Recovery',
      value: `Audited · Final CrCl ${Math.round(summary.finalCrCl)} mL/min`,
      status: 'ok',
      points: 8,
      maxPoints: 8,
      teachingPoint:
        'Auditing PK/PD during sepsis-associated AKI and using renally safe dosing preserved kidney recovery without toxicity.',
    });
  } else if (summary.finalCrCl >= SCORING_CONFIG.crClRecoveryWarn) {
    items.push({
      id: 'renal',
      label: 'Renal PK/PD Audit & Kidney Recovery',
      value: `${summary.renalAuditCompleted ? 'Audited' : 'No audit'} · Final CrCl ${Math.round(summary.finalCrCl)} mL/min`,
      status: 'warn',
      points: 4,
      maxPoints: 8,
      teachingPoint:
        'Always verify trough exposure and renal adjustment when CrCl drops below 50 mL/min.',
    });
  } else {
    items.push({
      id: 'renal',
      label: 'Renal PK/PD Audit & Kidney Recovery',
      value: `Severe AKI · Final CrCl ${Math.round(summary.finalCrCl)} mL/min`,
      status: 'bad',
      points: 0,
      maxPoints: 8,
      teachingPoint:
        'Nephrotoxic accumulation or uncontrolled septic shock severely impaired renal function.',
    });
  }

  // 9. Drug toxicity margin (4 pts)
  if (summary.toxicityHours <= SCORING_CONFIG.toxicityHoursOk) {
    items.push({
      id: 'toxicity',
      label: 'Drug Toxicity Margin',
      value: `${summary.toxicityHours.toFixed(1)}h above ceiling`,
      status: 'ok',
      points: 4,
      maxPoints: 4,
      teachingPoint:
        'Dosing remained cleanly below the drug toxicity ceiling across changing renal clearance.',
    });
  } else if (summary.toxicityHours <= SCORING_CONFIG.toxicityHoursWarn) {
    items.push({
      id: 'toxicity',
      label: 'Drug Toxicity Margin',
      value: `${summary.toxicityHours.toFixed(1)}h above ceiling`,
      status: 'warn',
      points: 2,
      maxPoints: 4,
      teachingPoint:
        'Brief supra-therapeutic peaks occurred; review renal dose adjustments sooner.',
    });
  } else {
    items.push({
      id: 'toxicity',
      label: 'Drug Toxicity Margin',
      value: `${summary.toxicityHours.toFixed(1)}h toxic exposure`,
      status: 'bad',
      points: 0,
      maxPoints: 4,
      teachingPoint:
        'Prolonged supra-therapeutic concentrations elevate neurotoxicity and nephrotoxicity risk.',
    });
  }

  // 10. Microbiome preservation / C. diff risk (6 pts)
  if (summary.finalMicrobiome >= SCORING_CONFIG.microbiomeOk) {
    items.push({
      id: 'microbiome',
      label: 'Gut Microbiome Preservation',
      value: `${Math.round(summary.finalMicrobiome)}% diversity (Low C. diff risk)`,
      status: 'ok',
      points: 6,
      maxPoints: 6,
      teachingPoint:
        'Timely narrowing spared anaerobic commensals, keeping Clostridioides difficile risk low.',
    });
  } else if (summary.finalMicrobiome >= SCORING_CONFIG.microbiomeWarn) {
    items.push({
      id: 'microbiome',
      label: 'Gut Microbiome Preservation',
      value: `${Math.round(summary.finalMicrobiome)}% diversity (Moderate risk)`,
      status: 'warn',
      points: 3,
      maxPoints: 6,
      teachingPoint:
        'Extended broad-spectrum therapy eroded commensal diversity; earlier de-escalation limits collateral damage.',
    });
  } else {
    items.push({
      id: 'microbiome',
      label: 'Gut Microbiome Preservation',
      value: `${Math.round(summary.finalMicrobiome)}% diversity (High C. diff risk)`,
      status: 'bad',
      points: 0,
      maxPoints: 6,
      teachingPoint:
        'Severe ecological disruption from prolonged broad-spectrum/carbapenem use strongly predisposes to C. difficile colitis.',
    });
  }

  // 11. Oral step-down & discharge plan (6 pts)
  if (summary.switchedToPo && summary.dischargePlanLocked) {
    items.push({
      id: 'po_switch',
      label: 'IV-to-PO Step-Down & Duration Lock',
      value: 'PO step-down + 7-day plan locked',
      status: 'ok',
      points: 6,
      maxPoints: 6,
      teachingPoint:
        'Converting stabilized patients to bioavailable oral therapy with an explicit stop date shortens ICU stays and prevents indefinite antibiotics.',
    });
  } else if (summary.switchedToPo) {
    items.push({
      id: 'po_switch',
      label: 'IV-to-PO Step-Down & Duration Lock',
      value: 'PO active (duration unlocked)',
      status: 'warn',
      points: 3,
      maxPoints: 6,
      teachingPoint:
        'Always document an explicit treatment duration (e.g., 7 days for uncomplicated Gram-negative bacteremia) to prevent therapy drift.',
    });
  } else {
    items.push({
      id: 'po_switch',
      label: 'IV-to-PO Step-Down & Duration Lock',
      value: 'Not transitioned to PO',
      status: 'bad',
      points: 0,
      maxPoints: 6,
      teachingPoint:
        'Once afebrile and hemodynamically stable with a susceptible oral option, IV-to-PO conversion avoids unnecessary line days.',
    });
  }

  const score = Math.max(
    0,
    Math.min(100, items.reduce((sum, item) => sum + item.points, 0)),
  );

  let grade: DebriefGrade;
  let headline: string;
  if (summary.simTimeH < 12 && summary.stagesCompleted < 2) {
    grade = 'Incomplete';
    headline = 'Case ended early before clinical stabilization and stewardship review.';
  } else if (score >= 85) {
    grade = 'Excellent';
    headline = 'Textbook antimicrobial stewardship: rapid sepsis control, clean de-escalation, and zero mutant takeover.';
  } else if (score >= 70) {
    grade = 'Good';
    headline = 'Effective infection control with minor stewardship or PK/PD optimization opportunities.';
  } else if (score >= 55) {
    grade = 'Acceptable';
    headline = 'Patient stabilized, but prolonged broad-spectrum or MSW exposure left avoidable risk.';
  } else {
    grade = 'Needs work';
    headline = 'Suboptimal stewardship led to resistance amplification, collateral toxicity, or persistent septic risk.';
  }

  return { score, grade, headline, items };
}
