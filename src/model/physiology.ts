import {
  LAB_TIMELINE_H,
  PHYSIOLOGY_CONFIG,
  type AntibioticConfig,
} from '../config/clinical';
import { getResistantFraction, getTotalBurden, toLog10Cfu, type PopulationState } from './population';

export interface PhysiologyState {
  readonly hr: number;
  readonly map: number;
  readonly tempC: number;
  readonly spo2: number;
  readonly lactate: number;
  readonly wbc: number;
  readonly crp: number;
  readonly crCl: number;
  /** Gut microbiome diversity index (0-100; low values signal C. difficile risk). */
  readonly microbiomeIndex: number;
  /** 0..1 composite septic severity score. */
  readonly sepsisSeverity: number;
  readonly alarmActive: boolean;
  readonly alarmReason: string | null;
}

export function createInitialPhysiology(): PhysiologyState {
  return {
    hr: 118,
    map: 61,
    tempC: 39.2,
    spo2: 94,
    lactate: 3.6,
    wbc: 18.4,
    crp: 186,
    crCl: PHYSIOLOGY_CONFIG.baselineCrCl,
    microbiomeIndex: PHYSIOLOGY_CONFIG.baselineMicrobiome,
    sepsisSeverity: 0.62,
    alarmActive: false,
    alarmReason: null,
  };
}

/**
 * Pure step function updating patient ICU vitals, biomarkers, renal clearance,
 * and gut microbiome diversity from bacterial burden and drug exposure.
 */
export function stepPhysiology(
  phys: PhysiologyState,
  pop: PopulationState,
  drug: AntibioticConfig | null,
  concMgL: number,
  simTimeH: number,
  dtH: number,
): PhysiologyState {
  if (dtH <= 0) return phys;

  const totalBurden = getTotalBurden(pop);
  const logBurden = toLog10Cfu(totalBurden);
  const resistantFraction = getResistantFraction(pop);

  // Map log10(CFU) from [2..8.5] into 0..1 bacterial inflammatory load
  const targetSeverity = Math.max(0, Math.min(1, (logBurden - 2.0) / 6.3));
  const tauSeverity = targetSeverity > phys.sepsisSeverity ? 5.0 : 12.0;
  const alphaSev = 1 - Math.exp(-dtH / tauSeverity);
  const sepsisSeverity = phys.sepsisSeverity + (targetSeverity - phys.sepsisSeverity) * alphaSev;

  // Target vitals driven by sepsis severity
  const targetHr = PHYSIOLOGY_CONFIG.baselineHr + sepsisSeverity * 64;
  const targetMap = PHYSIOLOGY_CONFIG.baselineMap - sepsisSeverity * 36;
  const targetTempC = PHYSIOLOGY_CONFIG.baselineTempC + sepsisSeverity * 3.3;
  const targetSpo2 = PHYSIOLOGY_CONFIG.baselineSpo2 - sepsisSeverity * 9.5;
  const targetLactate = PHYSIOLOGY_CONFIG.baselineLactate + Math.pow(sepsisSeverity, 1.3) * 5.8;
  const targetWbc = PHYSIOLOGY_CONFIG.baselineWbc + sepsisSeverity * 17.5;
  const targetCrp = PHYSIOLOGY_CONFIG.baselineCrp + sepsisSeverity * 245;

  const lerp = (curr: number, target: number, tau: number): number => {
    const a = 1 - Math.exp(-dtH / tau);
    return curr + (target - curr) * a;
  };

  const hr = lerp(phys.hr, targetHr, 4.0);
  const map = lerp(phys.map, targetMap, 4.5);
  const tempC = lerp(phys.tempC, targetTempC, 7.0);
  const spo2 = Math.max(82, Math.min(100, lerp(phys.spo2, targetSpo2, 5.0)));
  const lactate = lerp(phys.lactate, targetLactate, 6.0);
  const wbc = lerp(phys.wbc, targetWbc, 14.0);
  const crp = lerp(phys.crp, targetCrp, 18.0);

  // Renal clearance (CrCl): scheduled mild sepsis-AKI dip around Stage 5 + nephrotoxin penalty
  let baseTargetCrCl: number = PHYSIOLOGY_CONFIG.baselineCrCl;
  if (simTimeH >= LAB_TIMELINE_H.renalShiftStartH && simTimeH < LAB_TIMELINE_H.renalRecoveryStartH) {
    baseTargetCrCl = LAB_TIMELINE_H.renalShiftTargetCrCl;
  } else if (simTimeH >= LAB_TIMELINE_H.renalRecoveryStartH) {
    baseTargetCrCl = Math.max(46, PHYSIOLOGY_CONFIG.baselineCrCl - sepsisSeverity * 24);
  }
  // Severe sepsis suppresses renal perfusion directly
  const sepsisRenalDrag = sepsisSeverity > 0.65 ? (sepsisSeverity - 0.65) * 45 : 0;

  let nephroDrainPerH = 0;
  if (drug && concMgL > 0.05) {
    const overTox = concMgL > drug.toxicityMgL ? 1.8 : 0;
    nephroDrainPerH = drug.nephroWeight * (0.45 + overTox);
  }

  let crCl = lerp(phys.crCl, Math.max(18, baseTargetCrCl - sepsisRenalDrag), 7.5);
  crCl = Math.max(14, Math.min(95, crCl - nephroDrainPerH * dtH));

  // Gut microbiome diversity: decays proportionally to antibiotic spectrum width, slowly recovers on narrow/off drug
  let microbiomeIndex = phys.microbiomeIndex;
  if (drug && concMgL > 0.05) {
    microbiomeIndex -= drug.microbiomeDecayPerH * dtH;
    // Narrow targeted agents allow partial commensal stabilization above 70
    if (drug.spectrum === 'targeted' && microbiomeIndex < 74) {
      microbiomeIndex += 0.14 * dtH;
    }
  } else {
    microbiomeIndex += 0.25 * dtH;
  }
  microbiomeIndex = Math.max(12, Math.min(98, microbiomeIndex));

  // Clinical alarm evaluation
  let alarmReason: string | null = null;
  if (map < PHYSIOLOGY_CONFIG.alarmMapLow || lactate > PHYSIOLOGY_CONFIG.alarmLactateHigh) {
    alarmReason = 'Septic hemodynamic instability (MAP < 60 or Lactate > 4.0)';
  } else if (resistantFraction >= PHYSIOLOGY_CONFIG.alarmResistantFraction && totalBurden > 1e4) {
    alarmReason = 'Resistant mutant subpopulation takeover detected';
  } else if (crCl < PHYSIOLOGY_CONFIG.alarmCrClLow) {
    alarmReason = 'Acute kidney injury alert (CrCl < 32 mL/min)';
  } else if (microbiomeIndex < PHYSIOLOGY_CONFIG.alarmMicrobiomeLow) {
    alarmReason = 'Severe microbiome disruption (high C. difficile risk)';
  }

  return {
    hr,
    map,
    tempC,
    spo2,
    lactate,
    wbc,
    crp,
    crCl,
    microbiomeIndex,
    sepsisSeverity,
    alarmActive: alarmReason !== null,
    alarmReason,
  };
}

/**
 * Checks whether the patient satisfies standard clinical stability criteria for IV-to-PO step-down.
 */
export function isStableForOralSwitch(
  phys: PhysiologyState,
  pop: PopulationState,
): boolean {
  return (
    phys.tempC <= PHYSIOLOGY_CONFIG.poSwitchMaxTempC &&
    phys.map >= PHYSIOLOGY_CONFIG.poSwitchMinMap &&
    phys.lactate <= PHYSIOLOGY_CONFIG.poSwitchMaxLactate &&
    getTotalBurden(pop) <= PHYSIOLOGY_CONFIG.poSwitchMaxBurdenCfu
  );
}

/**
 * Pure synthetic Lead II ECG waveform generator for a normalized cardiac phase in [0, 1).
 * Produces realistic P-QRS-T morphology with tachycardia compression and mild ST/T strain at high sepsis severity.
 */
export function sampleSyntheticEcg(phase: number, sepsisSeverity: number): number {
  const p = ((phase % 1) + 1) % 1;
  const gauss = (center: number, width: number, amp: number): number => {
    const d = (p - center) / width;
    return amp * Math.exp(-0.5 * d * d);
  };

  const pWave = gauss(0.16, 0.028, 0.13);
  const qWave = gauss(0.285, 0.008, -0.14);
  const rWave = gauss(0.31, 0.011, 1.0);
  const sWave = gauss(0.338, 0.01, -0.26);
  const stShift = sepsisSeverity > 0.6 ? gauss(0.41, 0.04, -0.12 * (sepsisSeverity - 0.5)) : 0;
  const tWave = gauss(0.52, 0.052, 0.28 - sepsisSeverity * 0.08);

  return pWave + qWave + rWave + sWave + stShift + tWave;
}
