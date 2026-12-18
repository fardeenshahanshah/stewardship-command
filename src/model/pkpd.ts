import {
  ANTIBIOTICS,
  BACTERIA_CONFIG,
  SIMULATION_CONFIG,
  type AntibioticConfig,
  type AntibioticId,
} from '../config/clinical';

export interface ActiveRegimen {
  readonly drugId: AntibioticId;
  readonly doseMg: number;
  readonly intervalH: number;
  /** Sim hour when this regimen was started/modified. */
  readonly startedAtH: number;
  /** Sim hour of the most recent scheduled dose start. */
  readonly lastDoseAtH: number;
}

export interface PkState {
  /** Plasma drug concentration of the currently active drug (mg/L). */
  readonly plasmaMgL: number;
  /** Unabsorbed gut compartment drug amount (mg) for PO drugs. */
  readonly gutAmountMg: number;
  /** Remaining infusion duration for an ongoing IV dose (h). */
  readonly infusionRemainingH: number;
  /** Current IV infusion rate (mg/h). */
  readonly infusionRateMgPerH: number;
}

export type MswZone = 'below_mic' | 'msw' | 'above_mpc' | 'toxic' | 'no_drug';

export interface PkPdAuditResult {
  readonly drugName: string;
  readonly currentConcMgL: number;
  readonly estimatedPeakMgL: number;
  readonly estimatedTroughMgL: number;
  readonly halfLifeH: number;
  readonly mswZone: MswZone;
  readonly renalAdjustedOk: boolean;
  readonly toxicityRisk: 'low' | 'moderate' | 'high';
  readonly recommendation: string;
}

export function createInitialPkState(): PkState {
  return {
    plasmaMgL: 0,
    gutAmountMg: 0,
    infusionRemainingH: 0,
    infusionRateMgPerH: 0,
  };
}

/**
 * Computes elimination rate constant k_e (1/h) scaled by patient creatinine clearance.
 */
export function computeEliminationRate(drug: AntibioticConfig, crCl: number): number {
  const safeCrCl = Math.max(10, Math.min(140, crCl));
  const baseKe = Math.LN2 / drug.baseHalfLifeH;
  const renalScale =
    (1 - drug.renalFraction) +
    drug.renalFraction * (safeCrCl / SIMULATION_CONFIG.referenceCrCl);
  return baseKe * Math.max(0.15, renalScale);
}

/**
 * Computes effective drug half-life (h) at current creatinine clearance.
 */
export function computeEffectiveHalfLife(drug: AntibioticConfig, crCl: number): number {
  return Math.LN2 / computeEliminationRate(drug, crCl);
}

/**
 * Administers a single scheduled dose into the PK compartment.
 */
export function administerDose(pk: PkState, drug: AntibioticConfig, doseMg: number): PkState {
  if (drug.route === 'PO') {
    return {
      ...pk,
      gutAmountMg: pk.gutAmountMg + doseMg * drug.bioavailability,
    };
  }
  const duration = Math.max(0.1, drug.infusionDurationH);
  return {
    ...pk,
    infusionRemainingH: duration,
    infusionRateMgPerH: doseMg / duration,
  };
}

/**
 * Advances 1-compartment PK state by dtH hours (pure function).
 */
export function stepPkState(
  pk: PkState,
  regimen: ActiveRegimen | null,
  crCl: number,
  dtH: number,
): PkState {
  if (!regimen || dtH <= 0) {
    // Passive washout if no active drug
    const washout = pk.plasmaMgL * Math.exp(-0.35 * dtH);
    return {
      plasmaMgL: washout < 0.001 ? 0 : washout,
      gutAmountMg: 0,
      infusionRemainingH: 0,
      infusionRateMgPerH: 0,
    };
  }

  const drug = ANTIBIOTICS[regimen.drugId];
  const ke = computeEliminationRate(drug, crCl);

  let plasma = pk.plasmaMgL;
  let gut = pk.gutAmountMg;
  let infRem = pk.infusionRemainingH;
  const infRate = pk.infusionRateMgPerH;

  if (drug.route === 'IV') {
    const activeInfDt = Math.min(dtH, Math.max(0, infRem));
    const postInfDt = dtH - activeInfDt;

    if (activeInfDt > 0) {
      const steadyConc = infRate / (ke * drug.vdL);
      const decay = Math.exp(-ke * activeInfDt);
      plasma = plasma * decay + steadyConc * (1 - decay);
      infRem = Math.max(0, infRem - activeInfDt);
    }

    if (postInfDt > 0) {
      plasma = plasma * Math.exp(-ke * postInfDt);
    }
  } else {
    // Oral 1-compartment absorption + elimination (2-step midpoint for accuracy)
    const ka = drug.kaPerH;
    const halfDt = dtH * 0.5;

    const dGut1 = -ka * gut;
    const dPlasma1 = (ka * gut) / drug.vdL - ke * plasma;

    const gutMid = Math.max(0, gut + dGut1 * halfDt);
    const plasmaMid = Math.max(0, plasma + dPlasma1 * halfDt);

    const dGut2 = -ka * gutMid;
    const dPlasma2 = (ka * gutMid) / drug.vdL - ke * plasmaMid;

    gut = Math.max(0, gut + dGut2 * dtH);
    plasma = Math.max(0, plasma + dPlasma2 * dtH);
  }

  return {
    plasmaMgL: plasma < 1e-4 ? 0 : plasma,
    gutAmountMg: gut < 1e-4 ? 0 : gut,
    infusionRemainingH: infRem < 1e-4 ? 0 : infRem,
    infusionRateMgPerH: infRem < 1e-4 ? 0 : infRate,
  };
}

/**
 * Hill / Emax pharmacodynamic kill rate (1/h) for a given plasma concentration
 * and effective MIC (mg/L).
 */
export function computeHillKillRate(
  concMgL: number,
  effectiveMicMgL: number,
  emaxPerH: number,
  hillSlope: number = BACTERIA_CONFIG.hillSlope,
): number {
  if (concMgL <= 0 || effectiveMicMgL <= 0 || emaxPerH <= 0) {
    return 0;
  }
  const ratio = concMgL / effectiveMicMgL;
  const powered = Math.pow(ratio, hillSlope);
  return (emaxPerH * powered) / (powered + 1);
}

/**
 * Classifies current concentration against the drug's MIC, MPC (Mutant Selection Window),
 * and toxicity threshold.
 */
export function classifyMswZone(concMgL: number, drug: AntibioticConfig | null): MswZone {
  if (!drug || concMgL <= 0.01) {
    return 'no_drug';
  }
  if (concMgL >= drug.toxicityMgL) {
    return 'toxic';
  }
  if (!drug.activeAgainstPathogen) {
    return 'below_mic';
  }
  if (concMgL < drug.micMgL) {
    return 'below_mic';
  }
  if (concMgL <= drug.mpcMgL) {
    return 'msw';
  }
  return 'above_mpc';
}

/**
 * Estimates steady-state peak & trough concentrations (mg/L) for a regimen at a given CrCl.
 */
export function estimateSteadyStatePeakTrough(
  drug: AntibioticConfig,
  doseMg: number,
  intervalH: number,
  crCl: number,
): { peakMgL: number; troughMgL: number } {
  const ke = computeEliminationRate(drug, crCl);
  const accum = 1 / Math.max(0.05, 1 - Math.exp(-ke * intervalH));

  if (drug.route === 'IV') {
    const tInf = Math.max(0.1, drug.infusionDurationH);
    const rate = doseMg / tInf;
    const singlePeak = (rate / (ke * drug.vdL)) * (1 - Math.exp(-ke * tInf));
    const peakMgL = singlePeak * accum;
    const troughMgL = peakMgL * Math.exp(-ke * Math.max(0, intervalH - tInf));
    return { peakMgL, troughMgL };
  }

  // Oral steady-state peak and trough
  const ka = drug.kaPerH;
  const fDose = doseMg * drug.bioavailability;
  const tMax = Math.max(0.25, Math.min(intervalH * 0.6, Math.log(ka / ke) / Math.max(0.05, ka - ke)));
  const scale = (fDose * ka) / (drug.vdL * Math.max(0.05, ka - ke));
  const peakSingle = Math.max(0, scale * (Math.exp(-ke * tMax) - Math.exp(-ka * tMax)));
  const peakMgL = peakSingle * accum;
  const troughMgL = peakMgL * Math.exp(-ke * Math.max(0, intervalH - tMax));
  return { peakMgL, troughMgL };
}

/**
 * Generates an actionable PK/PD & renal safety audit for the active regimen.
 */
export function runPkPdAudit(
  regimen: ActiveRegimen | null,
  currentConcMgL: number,
  crCl: number,
): PkPdAuditResult {
  if (!regimen) {
    return {
      drugName: 'None',
      currentConcMgL: 0,
      estimatedPeakMgL: 0,
      estimatedTroughMgL: 0,
      halfLifeH: 0,
      mswZone: 'no_drug',
      renalAdjustedOk: false,
      toxicityRisk: 'low',
      recommendation: 'No active antimicrobial regimen. Initiate empiric therapy after drawing blood cultures.',
    };
  }

  const drug = ANTIBIOTICS[regimen.drugId];
  const halfLifeH = computeEffectiveHalfLife(drug, crCl);
  const { peakMgL, troughMgL } = estimateSteadyStatePeakTrough(
    drug,
    regimen.doseMg,
    regimen.intervalH,
    crCl,
  );
  const mswZone = classifyMswZone(currentConcMgL, drug);

  let toxicityRisk: 'low' | 'moderate' | 'high' = 'low';
  if (peakMgL >= drug.toxicityMgL || (drug.id === 'vancomycin' && troughMgL >= 20)) {
    toxicityRisk = 'high';
  } else if (peakMgL >= drug.toxicityMgL * 0.8) {
    toxicityRisk = 'moderate';
  }

  const renalAdjustedOk =
    drug.activeAgainstPathogen &&
    toxicityRisk === 'low' &&
    troughMgL >= drug.micMgL &&
    (crCl >= 50 ||
      drug.renalFraction <= 0.4 ||
      (drug.id === 'ciprofloxacin' && regimen.doseMg <= 500 && regimen.intervalH >= 12) ||
      (drug.id === 'pip_tazo' && regimen.doseMg <= 3375) ||
      (drug.id === 'meropenem' && regimen.intervalH >= 12));

  let recommendation = 'Exposure is above MPC with a safe toxicity margin.';
  if (!drug.activeAgainstPathogen) {
    recommendation =
      `${drug.shortName} has intrinsic resistance against Gram-negative E. coli and adds renal toxicity. Switch to an active Gram-negative agent.`;
  } else if (toxicityRisk === 'high') {
    recommendation =
      `Predicted peak (${peakMgL.toFixed(1)} mg/L) approaches/exceeds toxicity ceiling (${drug.toxicityMgL} mg/L) at CrCl ${Math.round(crCl)} mL/min. Reduce dose or extend interval.`;
  } else if (troughMgL < drug.mpcMgL) {
    recommendation =
      `Predicted trough (${troughMgL.toFixed(2)} mg/L) dips below MPC (${drug.mpcMgL} mg/L), risking Mutant Selection Window exposure. Shorten interval or increase dose if renally safe.`;
  } else if (!renalAdjustedOk && crCl < 50) {
    recommendation =
      `CrCl is ${Math.round(crCl)} mL/min. Consider a renally-resilient targeted agent (Ceftriaxone) or adjust dose/interval for reduced clearance.`;
  }

  return {
    drugName: drug.name,
    currentConcMgL,
    estimatedPeakMgL: peakMgL,
    estimatedTroughMgL: troughMgL,
    halfLifeH,
    mswZone,
    renalAdjustedOk,
    toxicityRisk,
    recommendation,
  };
}
