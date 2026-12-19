import { BACTERIA_CONFIG, type AntibioticConfig } from '../config/clinical';
import { classifyMswZone, computeHillKillRate } from './pkpd';

export interface PopulationState {
  /** Susceptible active bacilli (CFU/mL). */
  readonly susceptible: number;
  /** Dormant antibiotic-tolerant persisters (CFU/mL). */
  readonly persister: number;
  /** Resistant mutant subpopulation (CFU/mL). */
  readonly resistant: number;
}

export interface PopulationDerivatives {
  readonly dS: number;
  readonly dP: number;
  readonly dR: number;
}

export function createInitialPopulation(): PopulationState {
  return {
    susceptible: BACTERIA_CONFIG.initialSusceptible,
    persister: BACTERIA_CONFIG.initialPersister,
    resistant: BACTERIA_CONFIG.initialResistant,
  };
}

export function getTotalBurden(pop: PopulationState): number {
  return pop.susceptible + pop.persister + pop.resistant;
}

export function getResistantFraction(pop: PopulationState): number {
  const total = getTotalBurden(pop);
  if (total <= 0) return 0;
  return pop.resistant / total;
}

export function toLog10Cfu(cfu: number): number {
  if (cfu <= 0) return 0;
  return Math.max(0, Math.log10(Math.max(1, cfu)));
}

/**
 * Returns percentage of initial bacterial burden cleared (0 to 100%).
 */
export function getClearancePercent(pop: PopulationState): number {
  const initialTotal =
    BACTERIA_CONFIG.initialSusceptible +
    BACTERIA_CONFIG.initialPersister +
    BACTERIA_CONFIG.initialResistant;
  const current = getTotalBurden(pop);
  if (current <= BACTERIA_CONFIG.extinctionThresholdCfu) return 100;
  const cleared = Math.max(0, 1 - current / initialTotal) * 100;
  return Math.max(0, Math.min(99.9, cleared));
}

/**
 * Estimates instantaneous net log10 clearance rate per day (positive = shrinking infection,
 * negative = growing infection) from current ODE derivatives.
 */
export function getLogClearancePerDay(
  pop: PopulationState,
  concMgL: number,
  drug: AntibioticConfig | null,
): number {
  const total = getTotalBurden(pop);
  if (total <= BACTERIA_CONFIG.extinctionThresholdCfu) return 0;
  const deriv = computePopulationDerivatives(pop, concMgL, drug);
  const netDTotalPerH = deriv.dS + deriv.dP + deriv.dR;
  // d/dt [log10(N)] = (dN/dt) / (N * ln(10)) -> negate so positive = clearance, scale *24 for /day
  const logChangePerDay = (-netDTotalPerH / (total * Math.LN10)) * 24;
  return Math.max(-12, Math.min(12, logChangePerDay));
}

/**
 * Pure ODE derivative calculation for (S, P, R) subpopulations at a given drug concentration.
 */
export function computePopulationDerivatives(
  pop: PopulationState,
  concMgL: number,
  drug: AntibioticConfig | null,
): PopulationDerivatives {
  const S = Math.max(0, pop.susceptible);
  const P = Math.max(0, pop.persister);
  const R = Math.max(0, pop.resistant);
  const total = S + P + R;

  const logistic = Math.max(0, 1 - total / BACTERIA_CONFIG.carryingCapacity);

  // Saturable neutrophil clearance (effective at low burden, overwhelmed at septic shock loads)
  const immuneRate =
    BACTERIA_CONFIG.immuneClearanceRate /
    (1 + total / BACTERIA_CONFIG.immuneHalfSatCfu);

  const activeDrug = drug && drug.activeAgainstPathogen ? drug : null;
  const killS = activeDrug
    ? computeHillKillRate(concMgL, activeDrug.micMgL, BACTERIA_CONFIG.emaxS)
    : 0;
  const killP = killS * BACTERIA_CONFIG.persisterKillScale;
  const killR = activeDrug
    ? computeHillKillRate(concMgL, activeDrug.mpcMgL, BACTERIA_CONFIG.emaxR)
    : 0;

  const zone = classifyMswZone(concMgL, drug);
  const inMsw = zone === 'msw';

  // Antibiotic stress mildly boosts persister entry; absence of drug favors resuscitation
  const stressFactor = activeDrug && concMgL >= activeDrug.micMgL ? 1 : 0;
  const kSP =
    BACTERIA_CONFIG.switchSToPBase +
    stressFactor * BACTERIA_CONFIG.switchSToPStressBonus;
  const kPS = BACTERIA_CONFIG.switchPToS;

  // Mutation flux S -> R amplifies sharply inside the Mutant Selection Window
  const mutRate = inMsw
    ? BACTERIA_CONFIG.mutationRateInMsw
    : BACTERIA_CONFIG.mutationRateBase;

  const growthS = BACTERIA_CONFIG.growthRateS * logistic * S;
  const growthR = BACTERIA_CONFIG.growthRateR * logistic * R;
  const mutFlux = mutRate * S;

  const dS = growthS - (killS + immuneRate + kSP) * S + kPS * P - mutFlux;
  const dP = kSP * S - (kPS + killP + immuneRate * 0.4) * P;
  const dR = growthR + mutFlux - (killR + immuneRate) * R;

  return { dS, dP, dR };
}

/**
 * Advances bacterial subpopulations using 4th-order Runge-Kutta (RK4) for numerical stability.
 */
export function stepPopulationRk4(
  pop: PopulationState,
  concMgL: number,
  drug: AntibioticConfig | null,
  dtH: number,
): PopulationState {
  if (dtH <= 0) return pop;

  const k1 = computePopulationDerivatives(pop, concMgL, drug);

  const p2: PopulationState = {
    susceptible: Math.max(0, pop.susceptible + k1.dS * dtH * 0.5),
    persister: Math.max(0, pop.persister + k1.dP * dtH * 0.5),
    resistant: Math.max(0, pop.resistant + k1.dR * dtH * 0.5),
  };
  const k2 = computePopulationDerivatives(p2, concMgL, drug);

  const p3: PopulationState = {
    susceptible: Math.max(0, pop.susceptible + k2.dS * dtH * 0.5),
    persister: Math.max(0, pop.persister + k2.dP * dtH * 0.5),
    resistant: Math.max(0, pop.resistant + k2.dR * dtH * 0.5),
  };
  const k3 = computePopulationDerivatives(p3, concMgL, drug);

  const p4: PopulationState = {
    susceptible: Math.max(0, pop.susceptible + k3.dS * dtH),
    persister: Math.max(0, pop.persister + k3.dP * dtH),
    resistant: Math.max(0, pop.resistant + k3.dR * dtH),
  };
  const k4 = computePopulationDerivatives(p4, concMgL, drug);

  const rawS = pop.susceptible + (dtH / 6) * (k1.dS + 2 * k2.dS + 2 * k3.dS + k4.dS);
  const rawP = pop.persister + (dtH / 6) * (k1.dP + 2 * k2.dP + 2 * k3.dP + k4.dP);
  const rawR = pop.resistant + (dtH / 6) * (k1.dR + 2 * k2.dR + 2 * k3.dR + k4.dR);

  const clampCfu = (val: number): number => {
    if (!Number.isFinite(val) || val < BACTERIA_CONFIG.extinctionThresholdCfu) {
      return 0;
    }
    return Math.min(BACTERIA_CONFIG.carryingCapacity, val);
  };

  return {
    susceptible: clampCfu(rawS),
    persister: clampCfu(rawP),
    resistant: clampCfu(rawR),
  };
}
