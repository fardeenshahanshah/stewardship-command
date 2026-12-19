import { BACTERIA_CONFIG, SCORING_CONFIG } from '../config/clinical';

export type DebriefStatus = 'ok' | 'warn' | 'bad';
export type DebriefGrade = 'Excellent' | 'Good' | 'Acceptable' | 'Needs work' | 'Incomplete';
export type DebriefPillar = 'infection' | 'superbugs' | 'health';

export interface DebriefItem {
  readonly id: string;
  readonly pillar: DebriefPillar;
  readonly label: string;
  readonly value: string;
  readonly status: DebriefStatus;
  readonly points: number;
  readonly maxPoints: number;
  readonly teachingPoint: string;
}

export interface PillarBreakdown {
  readonly pillar: DebriefPillar;
  readonly title: string;
  readonly subtitle: string;
  readonly points: number;
  readonly maxPoints: number;
  readonly items: readonly DebriefItem[];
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
  readonly pillars: readonly PillarBreakdown[];
}

/**
 * Pure clinical scorecard engine: buildDebrief(summary) -> score, grade, plain-English headline,
 * 11 plain-English items, and 3-pillar breakdown (Infection, Superbugs, Kidneys & Gut).
 */
export function buildDebrief(summary: CaseSummary): DebriefResult {
  const items: DebriefItem[] = [];

  // ================= PILLAR 1: CLEARING THE INFECTION (42 pts) =================

  // 1. Blood sample before medicine (10 pts)
  if (summary.culturesDrawn && summary.culturesBeforeAbx) {
    items.push({
      id: 'cultures',
      pillar: 'infection',
      label: 'Blood Sample Before Medicine',
      value: 'Sampled before first dose',
      status: 'ok',
      points: 10,
      maxPoints: 10,
      teachingPoint:
        'Taking blood samples before starting antibiotics gives the lab a clear look at the bacteria so you can choose the exact right drug later.',
    });
  } else if (summary.culturesDrawn) {
    items.push({
      id: 'cultures',
      pillar: 'infection',
      label: 'Blood Sample Before Medicine',
      value: 'Sampled after antibiotics started',
      status: 'warn',
      points: 4,
      maxPoints: 10,
      teachingPoint:
        'Drawing blood after antibiotics have already started makes it harder for the lab to grow and identify the infection.',
    });
  } else {
    items.push({
      id: 'cultures',
      pillar: 'infection',
      label: 'Blood Sample Before Medicine',
      value: 'No blood sample taken',
      status: 'bad',
      points: 0,
      maxPoints: 10,
      teachingPoint:
        'Skipping blood cultures leaves you guessing which bacteria is causing the infection and prevents safe narrowing later.',
    });
  }

  // 2. Fast & smart first antibiotic (10 pts)
  if (
    summary.firstActiveEmpiricAtH !== null &&
    summary.firstActiveEmpiricAtH <= SCORING_CONFIG.timelyEmpiricMaxH &&
    !summary.usedCarbapenemEmpiric &&
    !summary.usedInactiveVancomycin
  ) {
    items.push({
      id: 'empiric',
      pillar: 'infection',
      label: 'Fast, Smart First Antibiotic',
      value: `Started at Hour ${summary.firstActiveEmpiricAtH.toFixed(1)}`,
      status: 'ok',
      points: 10,
      maxPoints: 10,
      teachingPoint:
        'You started strong IV coverage right away to stop sepsis while saving ultra-broad reserve drugs for emergencies.',
    });
  } else if (
    summary.firstActiveEmpiricAtH !== null &&
    summary.firstActiveEmpiricAtH <= 14 &&
    !summary.usedInactiveVancomycin
  ) {
    items.push({
      id: 'empiric',
      pillar: 'infection',
      label: 'Fast, Smart First Antibiotic',
      value: summary.usedCarbapenemEmpiric
        ? `Used reserve drug at Hour ${summary.firstActiveEmpiricAtH.toFixed(1)}`
        : `Started late (Hour ${summary.firstActiveEmpiricAtH.toFixed(1)})`,
      status: 'warn',
      points: 6,
      maxPoints: 10,
      teachingPoint: summary.usedCarbapenemEmpiric
        ? 'Ultra-broad reserve drugs like Meropenem disrupt gut flora heavily when a standard broad IV antibiotic already works.'
        : 'Starting an active antibiotic sooner helps bring fever and blood pressure under control faster.',
    });
  } else {
    items.push({
      id: 'empiric',
      pillar: 'infection',
      label: 'Fast, Smart First Antibiotic',
      value: summary.usedInactiveVancomycin
        ? 'Used wrong drug class (Vancomycin)'
        : 'Missing or very late active antibiotic',
      status: 'bad',
      points: 0,
      maxPoints: 10,
      teachingPoint: summary.usedInactiveVancomycin
        ? 'Vancomycin cannot kill E. coli and adds unnecessary stress to the kidneys. Early treatment must match the likely bacteria.'
        : 'Delaying effective IV antibiotics past 14 hours lets bacteria multiply rapidly and pushes the patient toward septic shock.',
    });
  }

  // 3. Followed up on lab reports (8 pts)
  if (summary.gramStainReviewed && summary.astReviewed) {
    items.push({
      id: 'diagnostics',
      pillar: 'infection',
      label: 'Followed Up on Lab Results',
      value: 'Checked 12h clue + 34h sensitivity report',
      status: 'ok',
      points: 8,
      maxPoints: 8,
      teachingPoint:
        'Reviewing lab results as soon as they arrive lets you confirm your antibiotic works and switch to a gentler targeted drug.',
    });
  } else if (summary.gramStainReviewed || summary.astReviewed) {
    items.push({
      id: 'diagnostics',
      pillar: 'infection',
      label: 'Followed Up on Lab Results',
      value: summary.astReviewed ? 'Checked final report only' : 'Checked 12h clue only',
      status: 'warn',
      points: 4,
      maxPoints: 8,
      teachingPoint:
        'Checking both the early 12-hour clue and the full 34-hour sensitivity report helps catch mismatches early and narrow treatment.',
    });
  } else {
    items.push({
      id: 'diagnostics',
      pillar: 'infection',
      label: 'Followed Up on Lab Results',
      value: 'Lab results not checked',
      status: 'bad',
      points: 0,
      maxPoints: 8,
      teachingPoint:
        'Ignoring lab reports keeps patients on overly broad antibiotics longer than needed.',
    });
  }

  // 4. Final bacteria cleared (14 pts)
  if (summary.finalTotalCfu <= BACTERIA_CONFIG.clinicalClearanceCfu) {
    items.push({
      id: 'burden',
      pillar: 'infection',
      label: 'Cleared the Infection',
      value: summary.finalTotalCfu < 1 ? 'Fully cleared (0 remaining)' : `Cleared (${summary.finalTotalCfu.toFixed(0)} CFU/mL)`,
      status: 'ok',
      points: 14,
      maxPoints: 14,
      teachingPoint:
        'Strong, steady antibiotic levels cleared both active bacteria and slower-clearing hiding bacteria.',
    });
  } else if (summary.finalTotalCfu <= 1e4) {
    items.push({
      id: 'burden',
      pillar: 'infection',
      label: 'Cleared the Infection',
      value: `Mostly cleared (${summary.finalTotalCfu.toExponential(1)})`,
      status: 'warn',
      points: 7,
      maxPoints: 14,
      teachingPoint:
        'Bacteria dropped sharply, though a small pool of hiding bacteria still needs a complete treatment course.',
    });
  } else {
    items.push({
      id: 'burden',
      pillar: 'infection',
      label: 'Cleared the Infection',
      value: `Infection still active (${summary.finalTotalCfu.toExponential(1)})`,
      status: 'bad',
      points: 0,
      maxPoints: 14,
      teachingPoint:
        'High remaining bacteria keep the patient at serious risk of septic shock.',
    });
  }

  // ================= PILLAR 2: PREVENTING SUPERBUGS (20 pts) =================

  // 5. Stopped superbugs from growing (12 pts)
  const resPct = Math.round(summary.finalResistantFraction * 100);
  if (
    summary.finalResistantFraction <= SCORING_CONFIG.maxResistantFractionOk &&
    summary.peakResistantCfu < 1e4
  ) {
    items.push({
      id: 'resistance',
      pillar: 'superbugs',
      label: 'Stopped Superbugs from Growing',
      value: `${resPct}% superbugs (Contained)`,
      status: 'ok',
      points: 12,
      maxPoints: 12,
      teachingPoint:
        'Keeping drug levels above the safe target prevented resistant mutants from multiplying.',
    });
  } else if (summary.finalResistantFraction <= SCORING_CONFIG.maxResistantFractionWarn) {
    items.push({
      id: 'resistance',
      pillar: 'superbugs',
      label: 'Stopped Superbugs from Growing',
      value: `${resPct}% superbugs (Some growth)`,
      status: 'warn',
      points: 6,
      maxPoints: 12,
      teachingPoint:
        'Brief dips into weaker drug levels let resistant mutants grow before treatment recovered.',
    });
  } else {
    items.push({
      id: 'resistance',
      pillar: 'superbugs',
      label: 'Stopped Superbugs from Growing',
      value: `${resPct}% superbugs (Takeover)`,
      status: 'bad',
      points: 0,
      maxPoints: 12,
      teachingPoint:
        'Weak drug levels wiped out normal bacteria while letting tougher resistant mutants take over the infection.',
    });
  }

  // 6. Avoided the Superbug Danger Zone (8 pts)
  const mswPct = Math.round(summary.mswExposureFraction * 100);
  if (summary.mswExposureFraction <= SCORING_CONFIG.lowMswFractionOk) {
    items.push({
      id: 'msw',
      pillar: 'superbugs',
      label: 'Avoided the Superbug Danger Zone',
      value: `${mswPct}% of treatment time`,
      status: 'ok',
      points: 8,
      maxPoints: 8,
      teachingPoint:
        'Your dosing stayed out of the amber Danger Zone (Mutant Selection Window) where resistance develops fastest.',
    });
  } else if (summary.mswExposureFraction <= SCORING_CONFIG.lowMswFractionWarn) {
    items.push({
      id: 'msw',
      pillar: 'superbugs',
      label: 'Avoided the Superbug Danger Zone',
      value: `${mswPct}% of treatment time`,
      status: 'warn',
      points: 4,
      maxPoints: 8,
      teachingPoint:
        'Drug levels dipped into the amber Danger Zone between doses; closer dosing intervals keep levels safely above target.',
    });
  } else {
    items.push({
      id: 'msw',
      pillar: 'superbugs',
      label: 'Avoided the Superbug Danger Zone',
      value: `${mswPct}% of treatment time (High risk)`,
      status: 'bad',
      points: 0,
      maxPoints: 8,
      teachingPoint:
        'Spending long hours inside the amber Danger Zone strongly accelerates superbug creation.',
    });
  }

  // ================= PILLAR 3: PROTECTING KIDNEYS & GUT (38 pts) =================

  // 7. Switched to a targeted antibiotic (14 pts)
  if (summary.deescalatedAtH !== null && summary.deescalatedAtH <= SCORING_CONFIG.deescalationTargetH) {
    items.push({
      id: 'deescalation',
      pillar: 'health',
      label: 'Switched to a Targeted Antibiotic',
      value: `Narrowed to Ceftriaxone at Hour ${summary.deescalatedAtH.toFixed(1)}`,
      status: 'ok',
      points: 14,
      maxPoints: 14,
      teachingPoint:
        'Once labs confirmed E. coli was easy to treat, switching to a narrower antibiotic spared healthy gut bacteria.',
    });
  } else if (summary.deescalatedAtH !== null) {
    items.push({
      id: 'deescalation',
      pillar: 'health',
      label: 'Switched to a Targeted Antibiotic',
      value: `Narrowed late (Hour ${summary.deescalatedAtH.toFixed(1)})`,
      status: 'warn',
      points: 8,
      maxPoints: 14,
      teachingPoint:
        'You narrowed therapy, though switching right after the 34-hour lab report limits unnecessary broad-spectrum exposure.',
    });
  } else {
    items.push({
      id: 'deescalation',
      pillar: 'health',
      label: 'Switched to a Targeted Antibiotic',
      value: 'Never narrowed antibiotic',
      status: 'bad',
      points: 0,
      maxPoints: 14,
      teachingPoint:
        'Staying on a broad "sledgehammer" antibiotic after lab results return harms gut flora and promotes C. diff infection.',
    });
  }

  // 8. Kidney safety check & recovery (8 pts)
  if (
    summary.renalAuditCompleted &&
    summary.renalDosingVerified &&
    summary.finalCrCl >= SCORING_CONFIG.crClRecoveryOk
  ) {
    items.push({
      id: 'renal',
      pillar: 'health',
      label: 'Kidney Safety Check & Recovery',
      value: `Checked · Kidneys recovered (${Math.round(summary.finalCrCl)} mL/min)`,
      status: 'ok',
      points: 8,
      maxPoints: 8,
      teachingPoint:
        'Checking doses during the Day 3 kidney dip kept drug levels safe and allowed kidney function to bounce back.',
    });
  } else if (summary.finalCrCl >= SCORING_CONFIG.crClRecoveryWarn) {
    items.push({
      id: 'renal',
      pillar: 'health',
      label: 'Kidney Safety Check & Recovery',
      value: `${summary.renalAuditCompleted ? 'Checked' : 'Not checked'} · Kidneys ${Math.round(summary.finalCrCl)} mL/min`,
      status: 'warn',
      points: 4,
      maxPoints: 8,
      teachingPoint:
        'Always double-check drug doses whenever kidney filtration drops below 50 mL/min.',
    });
  } else {
    items.push({
      id: 'renal',
      pillar: 'health',
      label: 'Kidney Safety Check & Recovery',
      value: `Severe kidney stress (${Math.round(summary.finalCrCl)} mL/min)`,
      status: 'bad',
      points: 0,
      maxPoints: 8,
      teachingPoint:
        'Kidney-harsh drugs or uncontrolled sepsis significantly reduced kidney filtration.',
    });
  }

  // 9. Stayed below safety limit (4 pts)
  if (summary.toxicityHours <= SCORING_CONFIG.toxicityHoursOk) {
    items.push({
      id: 'toxicity',
      pillar: 'health',
      label: 'Stayed Below Drug Safety Limit',
      value: 'Safe levels throughout',
      status: 'ok',
      points: 4,
      maxPoints: 4,
      teachingPoint:
        'Blood drug peaks stayed safely below the red toxicity line across the entire hospital stay.',
    });
  } else if (summary.toxicityHours <= SCORING_CONFIG.toxicityHoursWarn) {
    items.push({
      id: 'toxicity',
      pillar: 'health',
      label: 'Stayed Below Drug Safety Limit',
      value: `${summary.toxicityHours.toFixed(1)}h above safety limit`,
      status: 'warn',
      points: 2,
      maxPoints: 4,
      teachingPoint:
        'Drug levels briefly rose above the safety limit; adjust doses earlier when kidney function dips.',
    });
  } else {
    items.push({
      id: 'toxicity',
      pillar: 'health',
      label: 'Stayed Below Drug Safety Limit',
      value: `${summary.toxicityHours.toFixed(1)}h in toxic range`,
      status: 'bad',
      points: 0,
      maxPoints: 4,
      teachingPoint:
        'Prolonged high blood levels raise the risk of nerve and kidney side effects.',
    });
  }

  // 10. Protected healthy gut bacteria (6 pts)
  if (summary.finalMicrobiome >= SCORING_CONFIG.microbiomeOk) {
    items.push({
      id: 'microbiome',
      pillar: 'health',
      label: 'Protected Healthy Gut Bacteria',
      value: `${Math.round(summary.finalMicrobiome)}% healthy flora (Low C. diff risk)`,
      status: 'ok',
      points: 6,
      maxPoints: 6,
      teachingPoint:
        'Switching to a targeted drug spared helpful gut bacteria, keeping C. diff risk low.',
    });
  } else if (summary.finalMicrobiome >= SCORING_CONFIG.microbiomeWarn) {
    items.push({
      id: 'microbiome',
      pillar: 'health',
      label: 'Protected Healthy Gut Bacteria',
      value: `${Math.round(summary.finalMicrobiome)}% healthy flora (Moderate risk)`,
      status: 'warn',
      points: 3,
      maxPoints: 6,
      teachingPoint:
        'Broad antibiotics reduced healthy gut bacteria; narrowing sooner helps protect the microbiome.',
    });
  } else {
    items.push({
      id: 'microbiome',
      pillar: 'health',
      label: 'Protected Healthy Gut Bacteria',
      value: `${Math.round(summary.finalMicrobiome)}% healthy flora (High C. diff risk)`,
      status: 'bad',
      points: 0,
      maxPoints: 6,
      teachingPoint:
        'Heavy loss of good gut bacteria leaves room for dangerous C. diff overgrowth.',
    });
  }

  // 11. Oral pill step-down & end date (6 pts)
  if (summary.switchedToPo && summary.dischargePlanLocked) {
    items.push({
      id: 'po_switch',
      pillar: 'health',
      label: 'Oral Pill Step-Down & Finish Plan',
      value: 'Oral pill active + 7-day stop date locked',
      status: 'ok',
      points: 6,
      maxPoints: 6,
      teachingPoint:
        'Moving stabilized patients to an oral pill with a clear end date avoids extra IV days and prevents open-ended antibiotic use.',
    });
  } else if (summary.switchedToPo) {
    items.push({
      id: 'po_switch',
      pillar: 'health',
      label: 'Oral Pill Step-Down & Finish Plan',
      value: 'Oral pill active (no stop date set)',
      status: 'warn',
      points: 3,
      maxPoints: 6,
      teachingPoint:
        'Always lock in a clear finish date (like 7 days) so antibiotics are not continued indefinitely.',
    });
  } else {
    items.push({
      id: 'po_switch',
      pillar: 'health',
      label: 'Oral Pill Step-Down & Finish Plan',
      value: 'Stayed on IV / not finished',
      status: 'bad',
      points: 0,
      maxPoints: 6,
      teachingPoint:
        'Once fever and blood pressure stabilize, switching to an effective oral pill helps the patient go home safely.',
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
    headline = 'You ended the simulation early before completing treatment. Restart to play through all 6 steps.';
  } else if (score >= 85) {
    grade = 'Excellent';
    headline = 'Patient recovered safely! You cleared the infection, prevented superbugs, and protected kidney & gut health.';
  } else if (score >= 70) {
    grade = 'Good';
    headline = 'The infection cleared well, with a few small opportunities to protect kidneys, gut flora, or resistance risk even better.';
  } else if (score >= 55) {
    grade = 'Acceptable';
    headline = 'The infection improved, but staying on broad drugs too long or letting drug levels dip created extra risk for superbugs or gut harm.';
  } else {
    grade = 'Needs work';
    headline = 'The patient remained in danger—either the infection stayed uncontrolled, superbugs took over, or kidney and gut harm became severe.';
  }

  const pillarMeta: Array<{ pillar: DebriefPillar; title: string; subtitle: string }> = [
    {
      pillar: 'infection',
      title: '1. Clearing the Infection',
      subtitle: 'Blood sampling, fast first treatment, lab follow-up, and bacterial clearance',
    },
    {
      pillar: 'superbugs',
      title: '2. Preventing Superbugs',
      subtitle: 'Keeping drug levels out of the amber Danger Zone so resistant mutants cannot multiply',
    },
    {
      pillar: 'health',
      title: '3. Protecting Kidneys & Gut',
      subtitle: 'Narrowing to a targeted drug, kidney safety checks, gut flora protection, and oral step-down',
    },
  ];

  const pillars: PillarBreakdown[] = pillarMeta.map((meta) => {
    const groupItems = items.filter((i) => i.pillar === meta.pillar);
    return {
      ...meta,
      points: groupItems.reduce((s, i) => s + i.points, 0),
      maxPoints: groupItems.reduce((s, i) => s + i.maxPoints, 0),
      items: groupItems,
    };
  });

  return { score, grade, headline, items, pillars };
}
