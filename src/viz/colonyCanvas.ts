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
 * Bright-field laboratory microscope visualizer (Lab & Microscope tab).
 * Displays live ODE counts of Normal (S), Hiding Persisters (P), and Superbugs (R).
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
    const fieldRadius = Math.min(width, height) * 0.4;

    // Clean bright-field clinical slide background
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, width, height);

    const radial = ctx.createRadialGradient(cx, cy, fieldRadius * 0.1, cx, cy, fieldRadius * 1.05);
    radial.addColorStop(0, '#ffffff');
    radial.addColorStop(0.8, '#f1f5f9');
    radial.addColorStop(1, '#e2e8f0');
    ctx.fillStyle = radial;
    ctx.beginPath();
    ctx.arc(cx, cy, fieldRadius, 0, Math.PI * 2);
    ctx.fill();

    // Subtle glass rim and reticle rings
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, fieldRadius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(100, 116, 139, 0.16)';
    ctx.lineWidth = 1;
    for (const frac of [0.35, 0.7]) {
      ctx.beginPath();
      ctx.arc(cx, cy, fieldRadius * frac, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, fieldRadius - 1, 0, Math.PI * 2);
    ctx.clip();

    const drug = state.regimen ? ANTIBIOTICS[state.regimen.drugId] : null;
    const zone = classifyMswZone(state.pk.plasmaMgL, drug);

    if (zone === 'msw') {
      ctx.fillStyle = 'rgba(245, 158, 11, 0.1)';
      ctx.fillRect(cx - fieldRadius, cy - fieldRadius, fieldRadius * 2, fieldRadius * 2);
    }

    // Antibiotic molecule specks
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
      ctx.fillStyle = zone === 'toxic' ? 'rgba(220, 38, 38, 0.45)' : 'rgba(2, 132, 199, 0.35)';
      ctx.beginPath();
      ctx.arc(px, py, 2, 0, Math.PI * 2);
      ctx.fill();
    }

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
        ctx.arc(0, 0, length * 0.9, 0, Math.PI * 2);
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
    for (let i = 0; i < countS && idx < this.pool.length; i++, idx++) {
      drawRod(this.pool[idx]!, '#16a34a', 9, 2.2, 1.0);
    }
    for (let i = 0; i < countP && idx < this.pool.length; i++, idx++) {
      const pulse = 0.72 + 0.28 * Math.sin(this.animTime * 2.2 + this.pool[idx]!.phase);
      drawRod(this.pool[idx]!, `rgba(217, 119, 6, ${pulse.toFixed(2)})`, 4.8, 2.5, 0.18);
    }
    for (let i = 0; i < countR && idx < this.pool.length; i++, idx++) {
      drawRod(
        this.pool[idx]!,
        '#dc2626',
        10.5,
        2.5,
        1.15,
        zone === 'msw' ? 'rgba(220, 38, 38, 0.18)' : undefined,
      );
    }

    ctx.restore();

    const total = getTotalBurden(state.population);
    const rPct = Math.round(getResistantFraction(state.population) * 100);
    ctx.fillStyle = '#475569';
    ctx.font = '600 10.5px "IBM Plex Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText('BRIGHT-FIELD SLIDE', 14, 20);
    ctx.fillText(
      `Total: ${total < 1 ? '0' : total.toExponential(1)} CFU/mL  ·  Superbugs: ${rPct}%`,
      14,
      height - 14,
    );

    ctx.textAlign = 'right';
    ctx.fillStyle =
      zone === 'msw'
        ? '#b45309'
        : zone === 'above_mpc'
          ? '#15803d'
          : zone === 'toxic'
            ? '#b91c1c'
            : '#64748b';
    const zoneLabel =
      zone === 'msw'
        ? 'SUPERBUG DANGER ZONE'
        : zone === 'above_mpc'
          ? 'SAFE KILLING ZONE'
          : zone === 'toxic'
            ? 'ABOVE SAFETY LIMIT'
            : zone === 'below_mic'
              ? 'TOO LOW'
              : 'NO ANTIBIOTIC';
    ctx.fillText(zoneLabel, width - 14, 20);

    ctx.restore();
  }
}
