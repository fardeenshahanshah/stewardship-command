import { describe, expect, it } from 'vitest';
import { ANTIBIOTICS } from '../src/config/clinical';
import {
  administerDose,
  classifyMswZone,
  computeEffectiveHalfLife,
  computeEliminationRate,
  computeHillKillRate,
  createInitialPkState,
  estimateSteadyStatePeakTrough,
  runPkPdAudit,
  stepPkState,
  type ActiveRegimen,
} from '../src/model/pkpd';

describe('PK/PD Pure Model', () => {
  it('scales elimination rate and half-life with renal clearance (CrCl)', () => {
    const mero = ANTIBIOTICS.meropenem;
    const ceft = ANTIBIOTICS.ceftriaxone;

    const keNormalMero = computeEliminationRate(mero, 90);
    const keAkiMero = computeEliminationRate(mero, 30);
    expect(keAkiMero).toBeLessThan(keNormalMero * 0.6);

    const tHalfNormalCeft = computeEffectiveHalfLife(ceft, 90);
    const tHalfAkiCeft = computeEffectiveHalfLife(ceft, 30);
    // Ceftriaxone has dual elimination (low renalFraction), so t1/2 rises modestly
    expect(tHalfAkiCeft).toBeGreaterThan(tHalfNormalCeft);
    expect(tHalfAkiCeft / tHalfNormalCeft).toBeLessThan(1.4);
  });

  it('models IV infusion peak followed by exponential elimination', () => {
    const drug = ANTIBIOTICS.pip_tazo;
    const regimen: ActiveRegimen = {
      drugId: 'pip_tazo',
      doseMg: 4500,
      intervalH: 6,
      startedAtH: 0,
      lastDoseAtH: 0,
    };

    let pk = administerDose(createInitialPkState(), drug, 4500);
    // Step through 0.5h infusion
    for (let i = 0; i < 10; i++) {
      pk = stepPkState(pk, regimen, 68, 0.05);
    }
    const peak = pk.plasmaMgL;
    expect(peak).toBeGreaterThan(150);
    expect(peak).toBeLessThan(drug.toxicityMgL);

    // Step through 5.5h decay to trough
    for (let i = 0; i < 110; i++) {
      pk = stepPkState(pk, regimen, 68, 0.05);
    }
    const trough = pk.plasmaMgL;
    expect(trough).toBeLessThan(peak);
    expect(trough).toBeGreaterThan(drug.mpcMgL);
  });

  it('models oral absorption rise and decay for PO Ciprofloxacin', () => {
    const cipro = ANTIBIOTICS.ciprofloxacin;
    const regimen: ActiveRegimen = {
      drugId: 'ciprofloxacin',
      doseMg: 250,
      intervalH: 12,
      startedAtH: 0,
      lastDoseAtH: 0,
    };
    let pk = administerDose(createInitialPkState(), cipro, 250);
    expect(pk.plasmaMgL).toBe(0);
    expect(pk.gutAmountMg).toBeGreaterThan(0);

    // Advance 1.5h to near Tmax
    for (let i = 0; i < 30; i++) {
      pk = stepPkState(pk, regimen, 45, 0.05);
    }
    const nearPeak = pk.plasmaMgL;
    expect(nearPeak).toBeGreaterThan(1.0);
    expect(nearPeak).toBeLessThan(cipro.toxicityMgL);

    // Advance another 10h
    for (let i = 0; i < 200; i++) {
      pk = stepPkState(pk, regimen, 45, 0.05);
    }
    expect(pk.plasmaMgL).toBeLessThan(nearPeak);
  });

  it('computes monotonic Hill/Emax kill rate with EC50 at MIC', () => {
    const emax = 1.0;
    const mic = 2.0;
    expect(computeHillKillRate(0, mic, emax)).toBe(0);
    expect(computeHillKillRate(mic, mic, emax)).toBeCloseTo(0.5, 5);
    expect(computeHillKillRate(mic * 8, mic, emax)).toBeGreaterThan(0.95);
    expect(computeHillKillRate(mic * 0.5, mic, emax)).toBeLessThan(0.5);
  });

  it('classifies MIC, Mutant Selection Window (MSW), supra-MPC, and toxicity zones', () => {
    const mero = ANTIBIOTICS.meropenem; // MIC 0.25, MPC 2.0, TOX 75
    expect(classifyMswZone(0, mero)).toBe('no_drug');
    expect(classifyMswZone(0.1, mero)).toBe('below_mic');
    expect(classifyMswZone(0.8, mero)).toBe('msw');
    expect(classifyMswZone(12.0, mero)).toBe('above_mpc');
    expect(classifyMswZone(80.0, mero)).toBe('toxic');
    // Inactive Vancomycin never enters MSW for Gram-negative E. coli
    expect(classifyMswZone(18.0, ANTIBIOTICS.vancomycin)).toBe('below_mic');
  });

  it('audits renal dosing safety accurately for active vs inactive or excessive regimens', () => {
    const safeCeft: ActiveRegimen = {
      drugId: 'ceftriaxone',
      doseMg: 1000,
      intervalH: 24,
      startedAtH: 36,
      lastDoseAtH: 36,
    };
    const safeAudit = runPkPdAudit(safeCeft, 35, 38);
    expect(safeAudit.renalAdjustedOk).toBe(true);
    expect(safeAudit.toxicityRisk).toBe('low');

    const vancRegimen: ActiveRegimen = {
      drugId: 'vancomycin',
      doseMg: 1500,
      intervalH: 12,
      startedAtH: 1,
      lastDoseAtH: 1,
    };
    const vancAudit = runPkPdAudit(vancRegimen, 28, 35);
    expect(vancAudit.renalAdjustedOk).toBe(false);
    expect(vancAudit.toxicityRisk).toBe('high');

    const { peakMgL, troughMgL } = estimateSteadyStatePeakTrough(ANTIBIOTICS.pip_tazo, 4500, 6, 68);
    expect(peakMgL).toBeGreaterThan(troughMgL);
    expect(troughMgL).toBeGreaterThan(ANTIBIOTICS.pip_tazo.mpcMgL);
  });
});
