import { ANTIBIOTICS } from '../config/clinical';
import { classifyMswZone } from '../model/pkpd';
import { getResistantFraction, getTotalBurden, toLog10Cfu } from '../model/population';
import type { SimulationState } from '../state/store';

interface MicrobeParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  vAngle: number;
  phase: number;
}

/**
 * Animated synthetic dark-field microscopy compartment visualizer (Microbiology View).
 * Reflects live ODE counts of Susceptible (S), Dormant Persisters (P), Resistant Mutants (R),
 * and local plasma antibiotic density.
 */
export class ColonyVisualizerCanvas {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly pool: MicrobeParticle[] = [];
  private readonly drugPool: MicrobeParticle[] = [];
  private animTime = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize 2D context for colony canvas.');
    }
    this.ctx = ctx;

    // Deterministic pseudo-random particle pool for smooth frame-to-frame motion
    let seed = 4219;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    for (let i = 0; i < 180; i++) {
      const r = Math.sqrt(rand()) * 0.44;
      const a = rand() * Math.PI * 2;
      this.pool.push({
        x: 0.5 + Math.cos(a) * r,
        y: 0.5 + Math.sin(a) * r,
        vx: (rand() - 0.5) * 0.04,
        vy: (rand() - 0.5) * 0.04,
        angle: rand() * Math.PI * 2,
        vAngle: (rand() - 0.5) * 0.8,
        phase: rand() * Math.PI * 2,
      });
    }

    for (let i = 0; i < 70; i++) {
      this.drugPool.push({
        x: rand(),
        y: rand(),
        vx: (rand() - 0.5) * 0.09,
        vy: (rand() - 0.5) * 0.09,
        angle: 0,
        vAngle: 0,
        phase: rand() * Math.PI * 2,
      });
    }
  }

  render(state: SimulationState, realDtSec: number): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(rect.width * dpr);
    const h = Math.floor(rect.height * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    const dt = state.paused ? 0 : Math.min(0.05, Math.max(0, realDtSec));
    this.animTime += dt;

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(dpr, dpr);
    const width = rect.width;
    const height = rect.height;
    const cx = width * 0.5;
    const cy = height * 0.5;
    const fieldRadius = Math.min(width, height) * 0.43;

    // Dark-field microscope chamber background
    ctx.fillStyle = '#060c13';
    ctx.fillRect(0, 0, width, height);

    const radial = ctx.createRadialGradient(cx, cy, fieldRadius * 0.08, cx, cy, fieldRadius * 1.05);
    radial.addColorStop(0, '#0e1b29');
    radial.addColorStop(0.75, '#08111b');
    radial.addColorStop(1, '#04080d');
    ctx.fillStyle = radial;
    ctx.beginPath();
    ctx.arc(cx, cy, fieldRadius, 0, Math.PI * 2);
    ctx.fill();

    // Microscope reticle rings & crosshairs
    ctx.strokeStyle = 'rgba(139, 155, 180, 0.14)';
    ctx.lineWidth = 1;
    for (const frac of [0.35, 0.7, 1.0]) {
      ctx.beginPath();
      ctx.arc(cx, cy, fieldRadius * frac, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - fieldRadius, cy);
    ctx.lineTo(cx + fieldRadius, cy);
    ctx.moveTo(cx, cy - fieldRadius);
    ctx.lineTo(cx, cy + fieldRadius);
    ctx.stroke();

    // Clip to circular optical field
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, fieldRadius - 1, 0, Math.PI * 2);
    ctx.clip();

    const drug = state.regimen ? ANTIBIOTICS[state.regimen.drugId] : null;
    const zone = classifyMswZone(state.pk.plasmaMgL, drug);

    // Subtle MSW warning tint inside optical field when concentration is in MIC-MPC danger band
    if (zone === 'msw') {
      ctx.fillStyle = 'rgba(245, 158, 11, 0.06)';
      ctx.fillRect(cx - fieldRadius, cy - fieldRadius, fieldRadius * 2, fieldRadius * 2);
    }

    // Antibiotic molecule diffusion specks proportional to C(t)/MPC
    const drugNorm = drug
      ? Math.min(1, state.pk.plasmaMgL / Math.max(0.5, drug.mpcMgL * 2))
      : 0;
    const activeDrugParticles = Math.round(drugNorm * this.drugPool.length);
    for (let i = 0; i < activeDrugParticles; i++) {
      const p = this.drugPool[i]!;
      p.x = (p.x + p.vx * dt + 1) % 1;
      p.y = (p.y + p.vy * dt + 1) % 1;
      const px = cx - fieldRadius + p.x * fieldRadius * 2;
      const py = cy - fieldRadius + p.y * fieldRadius * 2;
      ctx.fillStyle = zone === 'toxic' ? 'rgba(239, 68, 68, 0.45)' : 'rgba(56, 189, 248, 0.35)';
      ctx.beginPath();
      ctx.arc(px, py, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Allocate visual rods proportionally to log10 counts of S, P, R
    const countFromLog = (cfu: number, maxN: number): number => {
      if (cfu < 1) return 0;
      return Math.min(maxN, Math.max(1, Math.round((toLog10Cfu(cfu) / 8.5) * maxN)));
    };
    const countS = countFromLog(state.population.susceptible, 78);
    const countP = countFromLog(state.population.persister, 42);
    const countR = countFromLog(state.population.resistant, 60);

    const drawRod = (
      p: MicrobeParticle,
      color: string,
      length: number,
      radius: number,
      speedScale: number,
      haloColor?: string,
    ): void => {
      p.x += p.vx * dt * speedScale;
      p.y += p.vy * dt * speedScale;
      p.angle += p.vAngle * dt * speedScale;

      // Soft circular containment inside optical field
      const dx = p.x - 0.5;
      const dy = p.y - 0.5;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.45) {
        p.vx -= dx * 0.08;
        p.vy -= dy * 0.08;
      }

      const px = cx + (p.x - 0.5) * fieldRadius * 2;
      const py = cy + (p.y - 0.5) * fieldRadius * 2;

      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(p.angle);

      if (haloColor) {
        ctx.fillStyle = haloColor;
        ctx.beginPath();
        ctx.arc(0, 0, length * 0.85, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.strokeStyle = color;
      ctx.lineWidth = radius * 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-length * 0.5, 0);
      ctx.lineTo(length * 0.5, 0);
      ctx.stroke();

      ctx.restore();
    };

    let idx = 0;
    // Susceptible (S) — vibrant emerald E. coli rods
    for (let i = 0; i < countS && idx < this.pool.length; i++, idx++) {
      drawRod(this.pool[idx]!, '#22c55e', 9, 2.1, 1.0);
    }
    // Persisters (P) — dormant compact amber cells with gentle pulse
    for (let i = 0; i < countP && idx < this.pool.length; i++, idx++) {
      const pulse = 0.75 + 0.25 * Math.sin(this.animTime * 2.2 + this.pool[idx]!.phase);
      drawRod(
        this.pool[idx]!,
        `rgba(245, 158, 11, ${pulse.toFixed(2)})`,
        4.5,
        2.4,
        0.18,
      );
    }
    // Resistant mutants (R) — bold crimson rods with replication halo inside MSW
    for (let i = 0; i < countR && idx < this.pool.length; i++, idx++) {
      drawRod(
        this.pool[idx]!,
        '#ef4444',
        10.5,
        2.4,
        1.15,
        zone === 'msw' ? 'rgba(239, 68, 68, 0.22)' : undefined,
      );
    }

    ctx.restore(); // unclip optical field

    // Corner microscopy telemetry overlay
    const total = getTotalBurden(state.population);
    const rPct = Math.round(getResistantFraction(state.population) * 100);
    ctx.fillStyle = '#8b9bb4';
    ctx.font = width < 380 ? '500 9px "IBM Plex Mono", monospace' : '500 10px "IBM Plex Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText('1000× DARK-FIELD', 10, 17);
    ctx.fillText(
      `TOTAL: ${total < 1 ? '0' : total.toExponential(2)} CFU/mL · R: ${rPct}%`,
      10,
      height - 11,
    );

    ctx.textAlign = 'right';
    ctx.fillStyle =
      zone === 'msw'
        ? '#f59e0b'
        : zone === 'above_mpc'
          ? '#22c55e'
          : zone === 'toxic'
            ? '#ef4444'
            : '#8b9bb4';
    const zoneLabel =
      zone === 'msw'
        ? 'MSW SELECTION'
        : zone === 'above_mpc'
          ? 'SUPRA-MPC'
          : zone === 'toxic'
            ? 'TOXIC CEILING'
            : zone === 'below_mic'
              ? 'SUB-MIC'
              : 'NO DRUG';
    ctx.fillText(zoneLabel, width - 10, 17);

    ctx.restore();
  }
}
