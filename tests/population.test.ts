import { describe, expect, it } from 'vitest';
import { ANTIBIOTICS, BACTERIA_CONFIG } from '../src/config/clinical';
import {
  createInitialPopulation,
  getClearancePercent,
  getLogClearancePerDay,
  getResistantFraction,
  getTotalBurden,
  stepPopulationRk4,
} from '../src/model/population';

describe('Synthetic Bacterial Population ODE (RK4)', () => {
  it('grows untreated bacterial burden smoothly toward carrying capacity', () => {
    let pop = createInitialPopulation();
    const initialTotal = getTotalBurden(pop);

    for (let i = 0; i < 400; i++) {
      pop = stepPopulationRk4(pop, 0, null, 0.05);
    }

    const afterTotal = getTotalBurden(pop);
    expect(afterTotal).toBeGreaterThan(initialTotal * 10);
    expect(afterTotal).toBeLessThanOrEqual(BACTERIA_CONFIG.carryingCapacity);
    expect(Number.isFinite(afterTotal)).toBe(true);
  });

  it('rapidly clears susceptible cells while persisters produce a slower biphasic tail at supra-MPC', () => {
    let pop = createInitialPopulation();
    const drug = ANTIBIOTICS.ceftriaxone; // MIC 0.25, MPC 2.0
    const conc = 25.0; // Well above MPC

    // Advance 12h
    for (let i = 0; i < 240; i++) {
      pop = stepPopulationRk4(pop, conc, drug, 0.05);
    }
    expect(pop.susceptible).toBeLessThan(BACTERIA_CONFIG.initialSusceptible * 0.01);
    // Persisters decline slower than susceptible cells
    const sDropRatio = pop.susceptible / BACTERIA_CONFIG.initialSusceptible;
    const pDropRatio = pop.persister / BACTERIA_CONFIG.initialPersister;
    expect(pDropRatio).toBeGreaterThan(sDropRatio);

    // Advance another 80h -> complete eradication
    for (let i = 0; i < 1600; i++) {
      pop = stepPopulationRk4(pop, conc, drug, 0.05);
    }
    expect(getTotalBurden(pop)).toBeLessThan(BACTERIA_CONFIG.clinicalClearanceCfu);
    expect(pop.resistant).toBe(0);
  });

  it('amplifies resistant mutants when plasma concentration sits inside the Mutant Selection Window (MIC < C < MPC)', () => {
    let pop = createInitialPopulation();
    const drug = ANTIBIOTICS.meropenem; // MIC 0.25, MPC 2.0
    const mswConc = 0.85; // Squarely inside MSW

    // Hold inside MSW for 60 hours
    for (let i = 0; i < 1200; i++) {
      pop = stepPopulationRk4(pop, mswConc, drug, 0.05);
    }

    expect(pop.resistant).toBeGreaterThan(1e5);
    expect(getResistantFraction(pop)).toBeGreaterThan(0.5);
  });

  it('shows zero killing activity for Gram-positive Vancomycin against Gram-negative E. coli', () => {
    let pop = createInitialPopulation();
    const vanc = ANTIBIOTICS.vancomycin;

    for (let i = 0; i < 200; i++) {
      pop = stepPopulationRk4(pop, 25, vanc, 0.05);
    }
    expect(getTotalBurden(pop)).toBeGreaterThan(BACTERIA_CONFIG.initialSusceptible);
  });

  it('computes infection clearance percentage and instantaneous log clearance rate per day', () => {
    const initial = createInitialPopulation();
    expect(getClearancePercent(initial)).toBeCloseTo(0, 1);
    expect(getClearancePercent({ susceptible: 0, persister: 0, resistant: 0 })).toBe(100);

    // Without drugs, infection grows (negative clearance rate)
    expect(getLogClearancePerDay(initial, 0, null)).toBeLessThan(0);
    // With high Ceftriaxone exposure, infection clears rapidly (positive clearance rate)
    expect(getLogClearancePerDay(initial, 30, ANTIBIOTICS.ceftriaxone)).toBeGreaterThan(2);
  });
});
