import { describe, expect, it } from 'vitest';
import { ANTIBIOTICS } from '../src/config/clinical';
import {
  createInitialPhysiology,
  isStableForOralSwitch,
  sampleSyntheticEcg,
  stepPhysiology,
} from '../src/model/physiology';

describe('ICU Physiology & Synthetic ECG Model', () => {
  it('triggers hemodynamic alarm during uncontrolled septic bacterial load', () => {
    let phys = createInitialPhysiology();
    const septicPop = { susceptible: 2e8, persister: 1e5, resistant: 1e6 };

    for (let i = 0; i < 240; i++) {
      phys = stepPhysiology(phys, septicPop, null, 0, i * 0.1, 0.1);
    }

    expect(phys.map).toBeLessThan(60);
    expect(phys.lactate).toBeGreaterThan(4.0);
    expect(phys.alarmActive).toBe(true);
    expect(phys.alarmReason).toContain('instability');
  });

  it('recovers vitals and satisfies oral switch criteria once burden clears', () => {
    let phys = createInitialPhysiology();
    const clearedPop = { susceptible: 80, persister: 20, resistant: 0 };

    for (let i = 0; i < 400; i++) {
      phys = stepPhysiology(phys, clearedPop, ANTIBIOTICS.ceftriaxone, 18, i * 0.1, 0.1);
    }

    expect(phys.tempC).toBeLessThanOrEqual(37.6);
    expect(phys.map).toBeGreaterThanOrEqual(68);
    expect(phys.lactate).toBeLessThanOrEqual(2.0);
    expect(isStableForOralSwitch(phys, clearedPop)).toBe(true);
  });

  it('depletes gut microbiome much faster on reserve Meropenem than targeted Ceftriaxone', () => {
    let physMero = createInitialPhysiology();
    let physCeft = createInitialPhysiology();
    const lowPop = { susceptible: 1000, persister: 100, resistant: 0 };

    for (let i = 0; i < 480; i++) {
      physMero = stepPhysiology(physMero, lowPop, ANTIBIOTICS.meropenem, 15, i * 0.1, 0.1);
      physCeft = stepPhysiology(physCeft, lowPop, ANTIBIOTICS.ceftriaxone, 25, i * 0.1, 0.1);
    }

    expect(physMero.microbiomeIndex).toBeLessThan(55);
    expect(physCeft.microbiomeIndex).toBeGreaterThan(70);
    expect(physCeft.microbiomeIndex).toBeGreaterThan(physMero.microbiomeIndex + 20);
  });

  it('produces a realistic synthetic Lead II ECG R-wave peak near phase 0.31', () => {
    const baseline = sampleSyntheticEcg(0.05, 0.2);
    const rPeak = sampleSyntheticEcg(0.31, 0.2);
    const sDip = sampleSyntheticEcg(0.338, 0.2);
    const tWave = sampleSyntheticEcg(0.52, 0.2);

    expect(Math.abs(baseline)).toBeLessThan(0.05);
    expect(rPeak).toBeGreaterThan(0.85);
    expect(sDip).toBeLessThan(-0.1);
    expect(tWave).toBeGreaterThan(0.15);
  });
});
