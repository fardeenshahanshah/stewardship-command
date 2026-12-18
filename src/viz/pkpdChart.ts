import { ANTIBIOTICS, SIMULATION_CONFIG } from '../config/clinical';
import { classifyMswZone } from '../model/pkpd';
import type { SimulationState } from '../state/store';

/**
 * High-DPI real-time Pharmacokinetic / Pharmacodynamic chart:
 * Plasma concentration C(t) vs MIC, MPC, Mutant Selection Window (MSW) danger band, and toxicity ceiling.
 */
export class PkPdChartCanvas {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private hoverX: number | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize 2D context for PK/PD chart.');
    }
    this.ctx = ctx;

    this.canvas.addEventListener('mousemove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.hoverX = e.clientX - rect.left;
    });
    this.canvas.addEventListener('mouseleave', () => {
      this.hoverX = null;
    });
  }

  render(state: SimulationState): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(rect.width * dpr);
    const h = Math.floor(rect.height * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(dpr, dpr);
    const width = rect.width;
    const height = rect.height;

    const pad = { top: 22, right: 64, bottom: 26, left: 48 };
    const plotW = Math.max(40, width - pad.left - pad.right);
    const plotH = Math.max(40, height - pad.top - pad.bottom);

    ctx.fillStyle = '#09111a';
    ctx.fillRect(0, 0, width, height);

    const drug = state.regimen ? ANTIBIOTICS[state.regimen.drugId] : null;
    const history = state.history;
    const maxTimeH = Math.max(48, Math.min(SIMULATION_CONFIG.totalDurationH, Math.ceil((state.simTimeH + 12) / 24) * 24));

    // Adaptive log10 Y-axis from 0.05 mg/L to max(toxicity * 1.4, peak * 1.3)
    const minLog = Math.log10(0.05);
    const peakHist = history.reduce((m, pt) => Math.max(m, pt.concMgL, pt.mpcMgL), 10);
    const refTop = drug ? Math.max(drug.toxicityMgL * 1.35, peakHist * 1.25, 20) : Math.max(peakHist * 1.3, 100);
    const maxLog = Math.log10(Math.max(10, refTop));

    const xOf = (tH: number): number => pad.left + (tH / maxTimeH) * plotW;
    const yOf = (valMgL: number): number => {
      const clamped = Math.max(0.05, valMgL);
      const logV = Math.log10(clamped);
      const ratio = (logV - minLog) / Math.max(0.5, maxLog - minLog);
      return pad.top + plotH * (1 - Math.max(0, Math.min(1, ratio)));
    };

    // Subtle horizontal log ticks (0.1, 1, 10, 100, 300)
    const yTicks = [0.1, 1, 10, 100, 300].filter((v) => Math.log10(v) <= maxLog + 0.05);
    ctx.font = '400 10px "IBM Plex Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const tick of yTicks) {
      const y = yOf(tick);
      ctx.strokeStyle = 'rgba(139, 155, 180, 0.1)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();

      ctx.fillStyle = '#6f829c';
      ctx.fillText(tick < 1 ? tick.toFixed(1) : String(tick), pad.left - 7, y);
    }

    // Vertical day ticks (every 24h)
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let hTick = 0; hTick <= maxTimeH; hTick += 24) {
      const x = xOf(hTick);
      ctx.strokeStyle = 'rgba(139, 155, 180, 0.08)';
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + plotH);
      ctx.stroke();

      ctx.fillStyle = '#6f829c';
      ctx.fillText(hTick === 0 ? '0h' : `D${hTick / 24} (${hTick}h)`, x, pad.top + plotH + 7);
    }

    // Active Drug Thresholds: MSW Band (MIC..MPC) & Toxicity Line
    if (drug) {
      if (drug.activeAgainstPathogen) {
        const yMic = yOf(drug.micMgL);
        const yMpc = yOf(drug.mpcMgL);
        // Shaded amber Mutant Selection Window (MSW)
        ctx.fillStyle = 'rgba(245, 158, 11, 0.13)';
        ctx.fillRect(pad.left, yMpc, plotW, Math.max(2, yMic - yMpc));

        // MPC line
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.85)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pad.left, yMpc);
        ctx.lineTo(pad.left + plotW, yMpc);
        ctx.stroke();

        // MIC line
        ctx.strokeStyle = 'rgba(34, 197, 94, 0.7)';
        ctx.beginPath();
        ctx.moveTo(pad.left, yMic);
        ctx.lineTo(pad.left + plotW, yMic);
        ctx.stroke();

        // Right-edge labels
        ctx.setLineDash([]);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#f59e0b';
        ctx.fillText(`MPC ${drug.mpcMgL}`, pad.left + plotW + 5, yMpc);
        ctx.fillStyle = '#22c55e';
        ctx.fillText(`MIC ${drug.micMgL}`, pad.left + plotW + 5, yMic);

        // MSW interior label
        if (yMic - yMpc >= 14) {
          ctx.fillStyle = 'rgba(245, 158, 11, 0.72)';
          ctx.font = '500 9px "IBM Plex Mono", monospace';
          ctx.fillText('MSW DANGER BAND', pad.left + 8, (yMpc + yMic) * 0.5);
          ctx.font = '400 10px "IBM Plex Mono", monospace';
        }
      }

      // Toxicity Ceiling
      const yTox = yOf(drug.toxicityMgL);
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.65)';
      ctx.beginPath();
      ctx.moveTo(pad.left, yTox);
      ctx.lineTo(pad.left + plotW, yTox);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ef4444';
      ctx.fillText(`TOX ${drug.toxicityMgL}`, pad.left + plotW + 5, yTox);
    }

    // Plasma concentration curve C(t)
    if (history.length > 0) {
      ctx.beginPath();
      history.forEach((pt, idx) => {
        const x = xOf(pt.tH);
        const y = yOf(pt.concMgL);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.stroke();

      // Translucent area under curve
      const last = history[history.length - 1]!;
      const first = history[0]!;
      ctx.lineTo(xOf(last.tH), pad.top + plotH);
      ctx.lineTo(xOf(first.tH), pad.top + plotH);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
      grad.addColorStop(0, 'rgba(56, 189, 248, 0.24)');
      grad.addColorStop(1, 'rgba(56, 189, 248, 0.01)');
      ctx.fillStyle = grad;
      ctx.fill();

      // Leading live point
      const liveX = xOf(last.tH);
      const liveY = yOf(last.concMgL);
      const zone = classifyMswZone(state.pk.plasmaMgL, drug);
      const dotColor =
        zone === 'toxic'
          ? '#ef4444'
          : zone === 'msw'
            ? '#f59e0b'
            : zone === 'above_mpc'
              ? '#22c55e'
              : '#38bdf8';
      ctx.fillStyle = dotColor;
      ctx.beginPath();
      ctx.arc(liveX, liveY, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Plot frame
    ctx.strokeStyle = 'rgba(139, 155, 180, 0.2)';
    ctx.lineWidth = 1;
    ctx.strokeRect(pad.left, pad.top, plotW, plotH);

    // Axis title
    ctx.save();
    ctx.translate(13, pad.top + plotH * 0.5);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#8b9bb4';
    ctx.font = '500 10px "IBM Plex Sans", sans-serif';
    ctx.fillText('Plasma C(t) mg/L', 0, 0);
    ctx.restore();

    // Hover crosshair readout
    if (this.hoverX !== null && this.hoverX >= pad.left && this.hoverX <= pad.left + plotW && history.length > 1) {
      const hoverT = ((this.hoverX - pad.left) / plotW) * maxTimeH;
      let nearest = history[0]!;
      let bestDist = Infinity;
      for (const pt of history) {
        const d = Math.abs(pt.tH - hoverT);
        if (d < bestDist) {
          bestDist = d;
          nearest = pt;
        }
      }
      const hx = xOf(nearest.tH);
      ctx.strokeStyle = 'rgba(230, 237, 243, 0.28)';
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(hx, pad.top);
      ctx.lineTo(hx, pad.top + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      const label = `t=${nearest.tH.toFixed(1)}h · C=${nearest.concMgL.toFixed(2)} mg/L`;
      const tw = ctx.measureText(label).width + 14;
      const boxX = Math.min(pad.left + plotW - tw - 4, Math.max(pad.left + 4, hx - tw / 2));
      ctx.fillStyle = 'rgba(12, 19, 28, 0.94)';
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
      ctx.fillRect(boxX, pad.top + 4, tw, 20);
      ctx.strokeRect(boxX, pad.top + 4, tw, 20);
      ctx.fillStyle = '#e6edf3';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, boxX + 7, pad.top + 14);
    }

    ctx.restore();
  }
}
