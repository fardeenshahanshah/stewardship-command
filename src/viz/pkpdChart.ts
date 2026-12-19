import { ANTIBIOTICS, SIMULATION_CONFIG } from '../config/clinical';
import { classifyMswZone } from '../model/pkpd';
import type { SimulationState } from '../state/store';

/**
 * Light-mode high-DPI Pharmacokinetic chart:
 * Antibiotic concentration in blood vs Minimum Effective (MIC), Safe Target (MPC),
 * Superbug Danger Zone (MSW), and Safety Ceiling (Toxicity).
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

    const pad = { top: 20, right: 88, bottom: 32, left: 76 };
    const plotW = Math.max(40, width - pad.left - pad.right);
    const plotH = Math.max(40, height - pad.top - pad.bottom);

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = '#fafcff';
    ctx.fillRect(pad.left, pad.top, plotW, plotH);

    const drug = state.regimen ? ANTIBIOTICS[state.regimen.drugId] : null;
    const history = state.history;
    const maxTimeH = Math.max(
      48,
      Math.min(SIMULATION_CONFIG.totalDurationH, Math.ceil((state.simTimeH + 12) / 24) * 24),
    );

    const minLog = Math.log10(0.05);
    const peakHist = history.reduce((m, pt) => Math.max(m, pt.concMgL, pt.mpcMgL), 10);
    const refTop = drug
      ? Math.max(drug.toxicityMgL * 1.35, peakHist * 1.25, 20)
      : Math.max(peakHist * 1.3, 100);
    const maxLog = Math.log10(Math.max(10, refTop));

    const xOf = (tH: number): number => pad.left + (tH / maxTimeH) * plotW;
    const yOf = (valMgL: number): number => {
      const clamped = Math.max(0.05, valMgL);
      const logV = Math.log10(clamped);
      const ratio = (logV - minLog) / Math.max(0.5, maxLog - minLog);
      return pad.top + plotH * (1 - Math.max(0, Math.min(1, ratio)));
    };

    // Soft horizontal log ticks
    const yTicks = [0.1, 1, 10, 100, 300].filter((v) => Math.log10(v) <= maxLog + 0.05);
    ctx.font = '500 11px "IBM Plex Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const tick of yTicks) {
      const y = yOf(tick);
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.fillText(tick < 1 ? tick.toFixed(1) : String(tick), pad.left - 10, y);
    }

    // Vertical day ticks
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let hTick = 0; hTick <= maxTimeH; hTick += 24) {
      const x = xOf(hTick);
      ctx.strokeStyle = '#eef2f7';
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + plotH);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.fillText(hTick === 0 ? 'Start' : `Day ${hTick / 24}`, x, pad.top + plotH + 10);
    }

    // Active Drug Thresholds: Superbug Danger Zone (MIC..MPC) & Safety Limit
    if (drug) {
      if (drug.activeAgainstPathogen) {
        const yMic = yOf(drug.micMgL);
        const yMpc = yOf(drug.mpcMgL);

        // Warm amber shaded Superbug Danger Band
        ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
        ctx.fillRect(pad.left, yMpc, plotW, Math.max(2, yMic - yMpc));

        // MPC (Safe Target)
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = '#d97706';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(pad.left, yMpc);
        ctx.lineTo(pad.left + plotW, yMpc);
        ctx.stroke();

        // MIC (Minimum Effective)
        ctx.strokeStyle = '#16a34a';
        ctx.beginPath();
        ctx.moveTo(pad.left, yMic);
        ctx.lineTo(pad.left + plotW, yMic);
        ctx.stroke();

        ctx.setLineDash([]);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = '600 10.5px "IBM Plex Mono", monospace';
        ctx.fillStyle = '#b45309';
        ctx.fillText(`Safe ${drug.mpcMgL}`, pad.left + plotW + 8, yMpc);
        ctx.fillStyle = '#15803d';
        ctx.fillText(`Min ${drug.micMgL}`, pad.left + plotW + 8, yMic);

        if (yMic - yMpc >= 16) {
          ctx.fillStyle = '#b45309';
          ctx.font = '600 10px "Inter", sans-serif';
          ctx.fillText('SUPERBUG DANGER ZONE (MSW)', pad.left + 12, (yMpc + yMic) * 0.5);
        }
      }

      // Safety Ceiling
      const yTox = yOf(drug.toxicityMgL);
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(pad.left, yTox);
      ctx.lineTo(pad.left + plotW, yTox);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '600 10.5px "IBM Plex Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#b91c1c';
      ctx.fillText(`Limit ${drug.toxicityMgL}`, pad.left + plotW + 8, yTox);
    }

    // Plasma drug concentration curve
    if (history.length > 0) {
      ctx.beginPath();
      history.forEach((pt, idx) => {
        const x = xOf(pt.tH);
        const y = yOf(pt.concMgL);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = 2.4;
      ctx.lineJoin = 'round';
      ctx.stroke();

      const last = history[history.length - 1]!;
      const first = history[0]!;
      ctx.lineTo(xOf(last.tH), pad.top + plotH);
      ctx.lineTo(xOf(first.tH), pad.top + plotH);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
      grad.addColorStop(0, 'rgba(2, 132, 199, 0.18)');
      grad.addColorStop(1, 'rgba(2, 132, 199, 0.01)');
      ctx.fillStyle = grad;
      ctx.fill();

      const liveX = xOf(last.tH);
      const liveY = yOf(last.concMgL);
      const zone = classifyMswZone(state.pk.plasmaMgL, drug);
      const dotColor =
        zone === 'toxic'
          ? '#dc2626'
          : zone === 'msw'
            ? '#d97706'
            : zone === 'above_mpc'
              ? '#16a34a'
              : '#0284c7';
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(liveX, liveY, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = dotColor;
      ctx.beginPath();
      ctx.arc(liveX, liveY, 3.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Plot border
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.strokeRect(pad.left, pad.top, plotW, plotH);

    // Y-axis title
    ctx.save();
    ctx.translate(15, pad.top + plotH * 0.5);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#475569';
    ctx.font = '500 11px "Inter", sans-serif';
    ctx.fillText('Drug Level (mg/L)', 0, 0);
    ctx.restore();

    // Hover crosshair readout
    if (
      this.hoverX !== null &&
      this.hoverX >= pad.left &&
      this.hoverX <= pad.left + plotW &&
      history.length > 1
    ) {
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
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, pad.top);
      ctx.lineTo(hx, pad.top + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = '500 11px "IBM Plex Mono", monospace';
      const label = `Hour ${nearest.tH.toFixed(1)}  ·  ${nearest.concMgL.toFixed(2)} mg/L`;
      const tw = ctx.measureText(label).width + 18;
      const boxX = Math.min(pad.left + plotW - tw - 6, Math.max(pad.left + 6, hx - tw / 2));
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.roundRect(boxX, pad.top + 6, tw, 24, 6);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, boxX + 9, pad.top + 18);
    }

    ctx.restore();
  }
}
