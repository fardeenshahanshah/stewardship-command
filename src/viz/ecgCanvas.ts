import { sampleSyntheticEcg } from '../model/physiology';

/**
 * High-DPI sweeping synthetic Lead II ECG waveform monitor.
 */
export class EcgMonitorCanvas {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly samples: number[];
  private readonly bufferSize = 240;
  private writeIndex = 0;
  private beatPhase = 0;
  private sampleAccum = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize 2D context for ECG canvas.');
    }
    this.ctx = ctx;
    this.samples = new Array<number>(this.bufferSize).fill(0);
  }

  /**
   * Advances waveform by realDtSec seconds. Returns true if an R-wave peak just fired.
   */
  update(realDtSec: number, hrBpm: number, sepsisSeverity: number, paused: boolean): boolean {
    if (paused) {
      this.render(sepsisSeverity);
      return false;
    }

    const clampedDt = Math.min(0.1, Math.max(0, realDtSec));
    const beatsPerSec = Math.max(40, Math.min(180, hrBpm)) / 60;
    const prevPhase = this.beatPhase;
    this.beatPhase = (this.beatPhase + clampedDt * beatsPerSec) % 1;

    // Trigger QRS beep right as phase crosses R-wave peak (0.31)
    const rPeakFired = prevPhase < 0.31 && this.beatPhase >= 0.31;

    const sampleRateHz = 60;
    this.sampleAccum += clampedDt * sampleRateHz;
    while (this.sampleAccum >= 1) {
      this.sampleAccum -= 1;
      const val = sampleSyntheticEcg(this.beatPhase, sepsisSeverity);
      this.samples[this.writeIndex] = val;
      this.writeIndex = (this.writeIndex + 1) % this.bufferSize;
    }

    this.render(sepsisSeverity);
    return rPeakFired;
  }

  private render(sepsisSeverity: number): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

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

    ctx.fillStyle = '#070d14';
    ctx.fillRect(0, 0, width, height);

    // Subtle baseline calibration line
    const midY = height * 0.62;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(width, midY);
    ctx.stroke();

    const color = sepsisSeverity > 0.72 ? '#f59e0b' : '#22c55e';
    const gap = 10;
    const stepX = width / this.bufferSize;
    const ampY = height * 0.44;

    ctx.lineWidth = 1.75;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // Draw sweeping segments leaving a classic monitor erase gap ahead of writeIndex
    for (let pass = 0; pass < 2; pass++) {
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < this.bufferSize; i++) {
        const distAhead = (i - this.writeIndex + this.bufferSize) % this.bufferSize;
        const inGap = distAhead < gap;
        const isFresh = distAhead > this.bufferSize - 42;
        if (inGap || (pass === 0 && isFresh) || (pass === 1 && !isFresh)) {
          started = false;
          continue;
        }
        const x = i * stepX;
        const y = midY - (this.samples[i] ?? 0) * ampY;
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.strokeStyle = pass === 0 ? 'rgba(34, 197, 94, 0.55)' : color;
      if (sepsisSeverity > 0.72 && pass === 0) {
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
      }
      ctx.stroke();
    }

    // Leading bright dot
    const headIdx = (this.writeIndex - 1 + this.bufferSize) % this.bufferSize;
    const headX = headIdx * stepX;
    const headY = midY - (this.samples[headIdx] ?? 0) * ampY;
    ctx.fillStyle = '#e6edf3';
    ctx.beginPath();
    ctx.arc(headX, headY, 2.2, 0, Math.PI * 2);
    ctx.fill();

    // Lead II label
    ctx.fillStyle = 'rgba(139, 155, 180, 0.75)';
    ctx.font = '500 10px "IBM Plex Mono", monospace';
    ctx.fillText('II · 25 mm/s', 8, 13);

    ctx.restore();
  }
}
