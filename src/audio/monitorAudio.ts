/**
 * Web Audio API clinical monitor sound synthesizer:
 * - Subtle SpO2-pitched QRS pulse beep
 * - Soft two-tone clinical alarm on hemodynamic/resistance/AKI alerts
 */
export class MonitorAudio {
  private ctx: AudioContext | null = null;
  private lastAlarmMs = 0;

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  playQrsBeep(spo2: number, enabled: boolean): void {
    if (!enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    // Pitch gently drops as SpO2 falls (classic pulse oximetry tone)
    const clampedSpo2 = Math.max(82, Math.min(100, spo2));
    const freq = 520 + (clampedSpo2 - 82) * 18;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.035, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  playAlarmTone(enabled: boolean): void {
    if (!enabled || !this.ctx || this.ctx.state !== 'running') return;
    const nowMs = performance.now();
    if (nowMs - this.lastAlarmMs < 3500) return;
    this.lastAlarmMs = nowMs;

    const now = this.ctx.currentTime;
    const tones = [880, 660];
    tones.forEach((freq, i) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const start = now + i * 0.14;
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.055, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.11);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(start);
      osc.stop(start + 0.12);
    });
  }
}
