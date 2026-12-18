/**
 * Central clinical, pharmacokinetic, pharmacodynamic, bacterial ODE,
 * and scoring constants for Stewardship Command.
 *
 * Units:
 * - Time: hours (h)
 * - Concentration: mg/L
 * - Dose: mg
 * - Volume of distribution: L
 * - Bacterial load: CFU/mL
 * - Renal clearance (CrCl): mL/min
 * - Temperature: °C
 * - Blood pressure (MAP): mmHg
 * - Heart rate: bpm
 * - Lactate: mmol/L
 * - WBC: x10^9/L
 */

export type AntibioticId =
  | 'pip_tazo'
  | 'meropenem'
  | 'vancomycin'
  | 'ceftriaxone'
  | 'ciprofloxacin';

export type Route = 'IV' | 'PO';
export type SpectrumClass = 'ultra_broad' | 'broad' | 'gram_positive' | 'targeted';
export type AstInterpretation = 'S' | 'I' | 'R';

export interface AntibioticConfig {
  readonly id: AntibioticId;
  readonly name: string;
  readonly shortName: string;
  readonly classLabel: string;
  readonly route: Route;
  readonly spectrum: SpectrumClass;
  /** 0-100 ecological collateral burden score (higher = broader / higher C. diff risk). */
  readonly spectrumScore: number;
  readonly activeAgainstPathogen: boolean;
  readonly astResult: AstInterpretation;
  readonly micMgL: number;
  readonly mpcMgL: number;
  readonly toxicityMgL: number;
  readonly vdL: number;
  readonly baseHalfLifeH: number;
  readonly renalFraction: number;
  readonly infusionDurationH: number;
  readonly bioavailability: number;
  readonly kaPerH: number;
  readonly nephroWeight: number;
  readonly microbiomeDecayPerH: number;
  readonly doseOptionsMg: readonly number[];
  readonly intervalOptionsH: readonly number[];
  readonly defaultDoseMg: number;
  readonly defaultIntervalH: number;
  readonly teachingSummary: string;
}

export const PATIENT_VIGNETTE = {
  age: 64,
  weightKg: 78,
  sex: 'F',
  bedLabel: 'MICU-04',
  diagnosis: 'Suspected Gram-Negative Urosepsis',
  pathogenName: 'Escherichia coli',
  pathogenProfile: 'Pan-susceptible (ESBL-negative, AmpC-negative)',
  summary:
    '64-year-old female (78 kg) admitted to MICU with fever 39.2 °C, hypotension (MAP 61 mmHg), tachycardia (118 bpm), lactate 3.6 mmol/L, flank pain, and pyuria. Baseline CrCl 68 mL/min.',
  disclaimer:
    'Educational simulation only. Uses simplified mock mathematical models for learning antibiotic stewardship concepts—not clinical training, prescribing guidance, or medical advice.',
} as const;

export const SIMULATION_CONFIG = {
  /** Total clinical horizon in simulated hours (5 days = 120 h). */
  totalDurationH: 120,
  /** Fixed physics integration substep (h) for RK4 stability. */
  physicsStepH: 0.05,
  /** Speed presets in simulated hours per real second. */
  speedPresetsHPerSec: [0.5, 1.5, 3.5] as readonly number[],
  /** Speed preset labels. */
  speedLabels: ['1×', '2×', '4×'] as readonly string[],
  /** Reference creatinine clearance for PK scaling (mL/min). */
  referenceCrCl: 90,
  /** History sampling interval in sim hours. */
  historySampleIntervalH: 0.5,
  /** Maximum retained history points. */
  maxHistoryPoints: 300,
} as const;

export const LAB_TIMELINE_H = {
  /** Delay from culture draw to preliminary Gram stain result (h). */
  gramStainDelayH: 12,
  /** Delay from culture draw to rapid species identification (h). */
  speciesIdDelayH: 22,
  /** Delay from culture draw to quantitative AST/MIC panel (h). */
  astPanelDelayH: 34,
  /** Simulated hour when sepsis-associated AKI dip begins. */
  renalShiftStartH: 52,
  /** Target mild sepsis-associated AKI CrCl dip (mL/min). */
  renalShiftTargetCrCl: 38,
  /** Simulated hour when renal function begins recovering if no nephrotoxins. */
  renalRecoveryStartH: 66,
} as const;

export const BACTERIA_CONFIG = {
  /** Initial bacterial subpopulations (CFU/mL). */
  initialSusceptible: 2.0e6,
  initialPersister: 5.0e3,
  initialResistant: 1.5e1,
  /** Logistic carrying capacity (CFU/mL). */
  carryingCapacity: 1.0e9,
  /** Intrinsic growth rate of susceptible cells (1/h). */
  growthRateS: 0.42,
  /** Intrinsic growth rate of resistant mutants (1/h, carries fitness cost). */
  growthRateR: 0.34,
  /** Max pharmacodynamic kill rate (1/h). */
  emaxS: 0.96,
  emaxR: 0.88,
  /** Relative drug susceptibility of dormant persisters (fraction of S kill). */
  persisterKillScale: 0.16,
  /** Hill coefficient (steepness of concentration-kill curve). */
  hillSlope: 2.2,
  /** Phenotypic switching rates (1/h). */
  switchSToPBase: 0.0025,
  switchSToPStressBonus: 0.004,
  switchPToS: 0.045,
  /** Mutation rate baseline vs inside Mutant Selection Window (1/h). */
  mutationRateBase: 1.0e-7,
  mutationRateInMsw: 2.2e-4,
  /** Saturable host neutrophil clearance. */
  immuneClearanceRate: 0.14,
  immuneHalfSatCfu: 2.5e5,
  /** Numerical extinction cutoff (CFU/mL). */
  extinctionThresholdCfu: 0.5,
  /** Clinical clearance target (CFU/mL). */
  clinicalClearanceCfu: 1.0e2,
  /** Septic shock bacterial danger threshold (CFU/mL). */
  septicDangerCfu: 1.0e8,
} as const;

export const PHYSIOLOGY_CONFIG = {
  baselineHr: 78,
  baselineMap: 82,
  baselineTempC: 36.9,
  baselineSpo2: 98,
  baselineLactate: 1.1,
  baselineWbc: 7.4,
  baselineCrp: 12,
  baselineCrCl: 68,
  baselineMicrobiome: 94,
  /** Alarm thresholds. */
  alarmMapLow: 60,
  alarmLactateHigh: 4.0,
  alarmCrClLow: 32,
  alarmMicrobiomeLow: 40,
  alarmResistantFraction: 0.25,
  /** Clinical stability criteria for IV-to-PO step-down. */
  poSwitchMaxTempC: 37.6,
  poSwitchMinMap: 68,
  poSwitchMaxLactate: 2.0,
  poSwitchMaxBurdenCfu: 5.0e3,
} as const;

export const ANTIBIOTICS: Record<AntibioticId, AntibioticConfig> = {
  pip_tazo: {
    id: 'pip_tazo',
    name: 'Piperacillin-Tazobactam',
    shortName: 'Pip-Tazo',
    classLabel: 'Antipseudomonal β-lactam / β-lactamase inhibitor',
    route: 'IV',
    spectrum: 'broad',
    spectrumScore: 78,
    activeAgainstPathogen: true,
    astResult: 'S',
    micMgL: 2.0,
    mpcMgL: 12.0,
    toxicityMgL: 260,
    vdL: 22,
    baseHalfLifeH: 1.4,
    renalFraction: 0.75,
    infusionDurationH: 0.5,
    bioavailability: 1.0,
    kaPerH: 0,
    nephroWeight: 0.25,
    microbiomeDecayPerH: 0.55,
    doseOptionsMg: [2250, 3375, 4500],
    intervalOptionsH: [6, 8, 12],
    defaultDoseMg: 4500,
    defaultIntervalH: 6,
    teachingSummary:
      'Strong broad-spectrum empiric Gram-negative coverage while sparing carbapenems; de-escalate once AST confirms narrower options.',
  },
  meropenem: {
    id: 'meropenem',
    name: 'Meropenem',
    shortName: 'Meropenem',
    classLabel: 'Broad-spectrum Carbapenem (Reserve)',
    route: 'IV',
    spectrum: 'ultra_broad',
    spectrumScore: 96,
    activeAgainstPathogen: true,
    astResult: 'S',
    micMgL: 0.25,
    mpcMgL: 2.0,
    toxicityMgL: 75,
    vdL: 21,
    baseHalfLifeH: 1.4,
    renalFraction: 0.8,
    infusionDurationH: 0.5,
    bioavailability: 1.0,
    kaPerH: 0,
    nephroWeight: 0.2,
    microbiomeDecayPerH: 0.95,
    doseOptionsMg: [250, 500, 1000],
    intervalOptionsH: [8, 12, 24],
    defaultDoseMg: 1000,
    defaultIntervalH: 8,
    teachingSummary:
      'Reserve carbapenem with highest ecological collateral damage and C. difficile pressure; avoid prolonged use when ESBL is absent.',
  },
  vancomycin: {
    id: 'vancomycin',
    name: 'Vancomycin',
    shortName: 'Vancomycin',
    classLabel: 'Glycopeptide (Gram-positive only)',
    route: 'IV',
    spectrum: 'gram_positive',
    spectrumScore: 55,
    activeAgainstPathogen: false,
    astResult: 'R',
    micMgL: 128,
    mpcMgL: 256,
    toxicityMgL: 35,
    vdL: 45,
    baseHalfLifeH: 6.0,
    renalFraction: 0.9,
    infusionDurationH: 1.0,
    bioavailability: 1.0,
    kaPerH: 0,
    nephroWeight: 1.0,
    microbiomeDecayPerH: 0.45,
    doseOptionsMg: [500, 1000, 1500],
    intervalOptionsH: [12, 24],
    defaultDoseMg: 1000,
    defaultIntervalH: 12,
    teachingSummary:
      'Gram-positive spectrum only (intrinsic Gram-negative resistance) with significant nephrotoxicity risk.',
  },
  ceftriaxone: {
    id: 'ceftriaxone',
    name: 'Ceftriaxone',
    shortName: 'Ceftriaxone',
    classLabel: '3rd-Gen Cephalosporin (Targeted IV)',
    route: 'IV',
    spectrum: 'targeted',
    spectrumScore: 44,
    activeAgainstPathogen: true,
    astResult: 'S',
    micMgL: 0.25,
    mpcMgL: 2.0,
    toxicityMgL: 220,
    vdL: 12,
    baseHalfLifeH: 7.0,
    renalFraction: 0.35,
    infusionDurationH: 0.5,
    bioavailability: 1.0,
    kaPerH: 0,
    nephroWeight: 0.05,
    microbiomeDecayPerH: 0.16,
    doseOptionsMg: [500, 1000, 2000],
    intervalOptionsH: [12, 24],
    defaultDoseMg: 1000,
    defaultIntervalH: 24,
    teachingSummary:
      'Targeted IV therapy for pan-susceptible E. coli; dual biliary/renal elimination makes it resilient during transient sepsis-associated AKI.',
  },
  ciprofloxacin: {
    id: 'ciprofloxacin',
    name: 'Ciprofloxacin (PO)',
    shortName: 'Cipro PO',
    classLabel: 'Fluoroquinolone (Oral Step-Down)',
    route: 'PO',
    spectrum: 'targeted',
    spectrumScore: 34,
    activeAgainstPathogen: true,
    astResult: 'S',
    micMgL: 0.125,
    mpcMgL: 1.0,
    toxicityMgL: 6.5,
    vdL: 110,
    baseHalfLifeH: 4.2,
    renalFraction: 0.75,
    infusionDurationH: 0,
    bioavailability: 0.8,
    kaPerH: 1.4,
    nephroWeight: 0.12,
    microbiomeDecayPerH: 0.18,
    doseOptionsMg: [250, 500, 750],
    intervalOptionsH: [12, 24],
    defaultDoseMg: 250,
    defaultIntervalH: 12,
    teachingSummary:
      'High-bioavailability oral step-down for stabilized patients; renal adjustment (e.g., 250 mg q12h or 500 mg q24h) prevents accumulation when CrCl < 50 mL/min.',
  },
};

export const ANTIBIOTIC_LIST: readonly AntibioticConfig[] = [
  ANTIBIOTICS.pip_tazo,
  ANTIBIOTICS.meropenem,
  ANTIBIOTICS.vancomycin,
  ANTIBIOTICS.ceftriaxone,
  ANTIBIOTICS.ciprofloxacin,
];

export const SCORING_CONFIG = {
  timelyEmpiricMaxH: 6,
  deescalationTargetH: 52,
  lowMswFractionOk: 0.15,
  lowMswFractionWarn: 0.35,
  microbiomeOk: 68,
  microbiomeWarn: 45,
  crClRecoveryOk: 50,
  crClRecoveryWarn: 35,
  maxResistantFractionOk: 0.05,
  maxResistantFractionWarn: 0.25,
  toxicityHoursOk: 2,
  toxicityHoursWarn: 8,
} as const;
