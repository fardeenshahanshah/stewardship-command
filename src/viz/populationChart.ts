import { BACTERIA_CONFIG, SIMULATION_CONFIG } from '../config/clinical';
import { toLog10Cfu } from '../model/population';
import type { SimulationState } from '../state/store';

/**
 * High-DPI real-time log10(CFU/mL) chart for synthetic bacterial subpopulations:
 * Susceptible (S), Dormant Persisters (P), and Resistant Mutants (R).
 */
export class PopulationChartCanvas {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private hoverX: number | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize 2D context for population chart.');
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

    const history = state.history;
    const maxTimeH = Math.max(48, Math.min(SIMULATION_CONFIG.totalDurationH, Math.ceil((state.simTimeH + 12) / 24) * 24));
    const maxLog = 9;

    const xOf = (tH: number): number => pad.left + (tH / maxTimeH) * plotW;
    const yOf = (logVal: number): number =>
      pad.top + plotH * (1 - Math.max(0, Math.min(1, logVal / maxLog)));

    // Horizontal log10 grid lines (0..9)
    ctx.font = '400 10px "IBM Plex Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let lg = 0; lg <= maxLog; lg += 2) {
      const y = yOf(lg);
      ctx.strokeStyle = 'rgba(139, 155, 180, 0.1)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();
      ctx.fillStyle = '#6f829c';
      ctx.fillText(lg === 0 ? '0' : `10^${lg}`, pad.left - 7, y);
    }

    // Vertical day ticks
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

    // Clinical thresholds: Septic Danger (10^8) and Clinical Clearance (10^2)
    const yDanger = yOf(Math.log10(BACTERIA_CONFIG.septicDangerCfu));
    const yClear = yOf(Math.log10(BACTERIA_CONFIG.clinicalClearanceCfu));

    ctx.fillStyle = 'rgba(239, 68, 68, 0.08)';
    ctx.fillRect(pad.left, pad.top, plotW, Math.max(0, yDanger - pad.top));

    ctx.fillStyle = 'rgba(34, 197, 94, 0.06)';
    ctx.fillRect(pad.left, yClear, plotW, Math.max(0, pad.top + plotH - yClear));

    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.65)';
    ctx.beginPath();
    ctx.moveTo(pad.left, yDanger);
    ctx.lineTo(pad.left + plotW, yDanger);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(34, 197, 94, 0.65)';
    ctx.beginPath();
    ctx.moveTo(pad.left, yClear);
    ctx.lineTo(pad.left + plotW, yClear);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ef4444';
    ctx.fillText('SHOCK', pad.left + plotW + 5, yDanger);
    ctx.fillStyle = '#22c55e';
    ctx.fillText('CLEAR', pad.left + plotW + 5, yClear);

    // Draw three ODE population curves
    const series: Array<{ color: string; width: number; getter: (pt: (typeof history)[number]) => number }> = [
      { color: '#22c55e', width: 2.1, getter: (pt) => toLog10Cfu(pt.susceptible) },
      { color: '#f59e0b', width: 1.8, getter: (pt) => toLog10Cfu(pt.persister) },
      { color: '#ef4444', width: 2.2, getter: (pt) => toLog10Cfu(pt.resistant) },
    ];

    if (history.length > 0) {
      for (const s of series) {
        ctx.beginPath();
        history.forEach((pt, idx) => {
          const x = xOf(pt.tH);
          const y = yOf(s.getter(pt));
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.width;
        ctx.lineJoin = 'round';
        ctx.stroke();

        const last = history[history.length - 1]!;
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(xOf(last.tH), yOf(s.getter(last)), 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Frame
    ctx.strokeStyle = 'rgba(139, 155, 180, 0.2)';
    ctx.lineWidth = 1;
    ctx.strokeRect(pad.left, pad.top, plotW, plotH);

    // Y-axis title
    ctx.save();
    ctx.translate(13, pad.top + plotH * 0.5);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#8b9bb4';
    ctx.font = '500 10px "IBM Plex Sans", sans-serif';
    ctx.fillText('log10 CFU/mL', 0, 0);
    ctx.restore();

    // Hover readout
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

      const fmt = (v: number): string => (v < 1 ? '0' : v < 1000 ? v.toFixed(0) : v.toExponential(1));
      const label = `t=${nearest.tH.toFixed(1)}h · S:${fmt(nearest.susceptible)} · P:${fmt(nearest.persister)} · R:${fmt(nearest.resistant)}`;
      const tw = ctx.measureText(label).width + 14;
      const boxX = Math.min(pad.left + plotW - tw - 4, Math.max(pad.left + 4, hx - tw / 2));
      ctx.fillStyle = 'rgba(12, 19, 28, 0.95)';
      ctx.strokeStyle = 'rgba(139, 155, 180, 0.45)';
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
