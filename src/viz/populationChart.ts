import { BACTERIA_CONFIG, SIMULATION_CONFIG } from '../config/clinical';
import { toLog10Cfu } from '../model/population';
import type { SimulationState } from '../state/store';

/**
 * Light-mode high-DPI Bacterial Population chart (log10 CFU/mL):
 * Normal bacteria (S), Hiding persisters (P), and Superbugs / Resistant mutants (R).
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

    const pad = { top: 20, right: 86, bottom: 32, left: 54 };
    const plotW = Math.max(40, width - pad.left - pad.right);
    const plotH = Math.max(40, height - pad.top - pad.bottom);

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = '#fafcff';
    ctx.fillRect(pad.left, pad.top, plotW, plotH);

    const history = state.history;
    const maxTimeH = Math.max(
      48,
      Math.min(SIMULATION_CONFIG.totalDurationH, Math.ceil((state.simTimeH + 12) / 24) * 24),
    );
    const maxLog = 9;

    const xOf = (tH: number): number => pad.left + (tH / maxTimeH) * plotW;
    const yOf = (logVal: number): number =>
      pad.top + plotH * (1 - Math.max(0, Math.min(1, logVal / maxLog)));

    // Horizontal log10 grid lines
    ctx.font = '500 11px "IBM Plex Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let lg = 0; lg <= maxLog; lg += 2) {
      const y = yOf(lg);
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();
      ctx.fillStyle = '#64748b';
      ctx.fillText(lg === 0 ? '0' : `10^${lg}`, pad.left - 10, y);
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

    // Clinical zones: Sepsis Shock (10^8) and Cleared Target (10^2)
    const yDanger = yOf(Math.log10(BACTERIA_CONFIG.septicDangerCfu));
    const yClear = yOf(Math.log10(BACTERIA_CONFIG.clinicalClearanceCfu));

    ctx.fillStyle = 'rgba(220, 38, 38, 0.08)';
    ctx.fillRect(pad.left, pad.top, plotW, Math.max(0, yDanger - pad.top));

    ctx.fillStyle = 'rgba(22, 163, 74, 0.07)';
    ctx.fillRect(pad.left, yClear, plotW, Math.max(0, pad.top + plotH - yClear));

    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(pad.left, yDanger);
    ctx.lineTo(pad.left + plotW, yDanger);
    ctx.stroke();

    ctx.strokeStyle = '#16a34a';
    ctx.beginPath();
    ctx.moveTo(pad.left, yClear);
    ctx.lineTo(pad.left + plotW, yClear);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.font = '600 10.5px "Inter", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#b91c1c';
    ctx.fillText('Shock Zone', pad.left + plotW + 8, yDanger);
    ctx.fillStyle = '#15803d';
    ctx.fillText('Cleared', pad.left + plotW + 8, yClear);

    // Three bacterial curves
    const series: Array<{
      color: string;
      width: number;
      getter: (pt: (typeof history)[number]) => number;
    }> = [
      { color: '#16a34a', width: 2.5, getter: (pt) => toLog10Cfu(pt.susceptible) },
      { color: '#d97706', width: 2.1, getter: (pt) => toLog10Cfu(pt.persister) },
      { color: '#dc2626', width: 2.6, getter: (pt) => toLog10Cfu(pt.resistant) },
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
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(xOf(last.tH), yOf(s.getter(last)), 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(xOf(last.tH), yOf(s.getter(last)), 3.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Frame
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
    ctx.fillText('Bacteria (CFU/mL)', 0, 0);
    ctx.restore();

    // Hover readout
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

      const fmt = (v: number): string =>
        v < 1 ? '0' : v < 1000 ? v.toFixed(0) : v.toExponential(1);
      ctx.font = '500 11px "IBM Plex Mono", monospace';
      const label = `Hr ${nearest.tH.toFixed(1)} · Normal: ${fmt(nearest.susceptible)} · Hiding: ${fmt(nearest.persister)} · Superbugs: ${fmt(nearest.resistant)}`;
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
