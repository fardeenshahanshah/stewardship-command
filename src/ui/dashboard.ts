import {
  ANTIBIOTICS,
  ANTIBIOTIC_LIST,
  LAB_TIMELINE_H,
  PATIENT_VIGNETTE,
  PHYSIOLOGY_CONFIG,
  SIMULATION_CONFIG,
  type AntibioticId,
} from '../config/clinical';
import { evaluateLabReport } from '../model/labs';
import { isStableForOralSwitch } from '../model/physiology';
import {
  classifyMswZone,
  computeEffectiveHalfLife,
  estimateSteadyStatePeakTrough,
  runPkPdAudit,
} from '../model/pkpd';
import {
  getClearancePercent,
  getLogClearancePerDay,
  getResistantFraction,
  getTotalBurden,
} from '../model/population';
import {
  getDebriefResult,
  getStageEvaluation,
  type SimAction,
  type SimulationState,
} from '../state/store';
import { ColonyVisualizerCanvas } from '../viz/colonyCanvas';
import { PkPdChartCanvas } from '../viz/pkpdChart';
import { PopulationChartCanvas } from '../viz/populationChart';

type ActionTabMode = 'auto' | 'drugs' | 'labs' | 'kidneys';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatClock(simTimeH: number): string {
  const day = Math.floor(simTimeH / 24) + 1;
  const hourInDay = Math.floor(simTimeH % 24);
  return `Day ${day}  ·  ${String(hourInDay).padStart(2, '0')}:00`;
}

function plainDrugRole(id: AntibioticId): string {
  switch (id) {
    case 'pip_tazo':
      return 'Broad IV · Good starter choice';
    case 'meropenem':
      return 'Ultra-broad IV · High gut impact';
    case 'vancomycin':
      return 'Wrong spectrum for E. coli · Hard on kidneys';
    case 'ceftriaxone':
      return 'Targeted IV · Gentle on kidneys & gut';
    case 'ciprofloxacin':
      return 'Oral pill · Step-down once stable';
  }
}

export class ClinicalDashboardUI {
  private readonly root: HTMLElement;
  private readonly onUserAction: (action: SimAction) => void;
  private readonly onUnlockAudio: () => void;

  private pkpdViz!: PkPdChartCanvas;
  private popViz!: PopulationChartCanvas;
  private colonyViz!: ColonyVisualizerCanvas;

  // Lightweight local UI state
  private actionTab: ActionTabMode = 'auto';
  private selectedDrugId: AntibioticId = 'pip_tazo';
  private selectedDoseMg: number = ANTIBIOTICS.pip_tazo.defaultDoseMg;
  private selectedIntervalH: number = ANTIBIOTICS.pip_tazo.defaultIntervalH;
  private whyOpen = false;
  private lastActionKey = '';
  private lastDebriefOpen = false;
  private lastLabViewKey = '';
  private lastAutoStagePreset = 0;

  // Cached DOM references
  private startScreenEl!: HTMLElement;
  private consoleShellEl!: HTMLElement;
  private clockEl!: HTMLElement;
  private demoPillEl!: HTMLElement;
  private tabSimBtn!: HTMLButtonElement;
  private tabLabBtn!: HTMLButtonElement;
  private pauseBtn!: HTMLButtonElement;
  private speedBtn!: HTMLButtonElement;
  private soundBtn!: HTMLButtonElement;
  private endBtn!: HTMLButtonElement;
  private alertBannerEl!: HTMLElement;
  private alertTextEl!: HTMLElement;
  private viewSimEl!: HTMLElement;
  private viewLabEl!: HTMLElement;
  private pillarsGridEl!: HTMLElement;
  private drugHeaderPillEl!: HTMLElement;
  private burdenHeaderPillEl!: HTMLElement;
  private labTableBoxEl!: HTMLElement;
  private stepDotsEl!: HTMLElement;
  private coachBoxEl!: HTMLElement;
  private actionTabsEl!: HTMLElement;
  private actionAreaEl!: HTMLElement;
  private toastBarEl!: HTMLElement;
  private pauseModalEl!: HTMLElement;
  private debriefModalEl!: HTMLElement;

  constructor(
    root: HTMLElement,
    onUserAction: (action: SimAction) => void,
    onUnlockAudio: () => void,
  ) {
    this.root = root;
    this.onUserAction = onUserAction;
    this.onUnlockAudio = onUnlockAudio;
    this.mountShell();
  }

  private mountShell(): void {
    this.root.innerHTML = `
      <main id="start-screen" class="start-screen">
        <section class="start-card" aria-labelledby="app-title">
          <div class="start-kicker">Interactive Antibiotic Stewardship Sandbox</div>
          <h1 id="app-title" class="start-title">Stewardship Command</h1>
          <p class="start-subtitle">
            Watch how antibiotic choices play out over 5 hospital days—balancing fast infection clearance, preventing drug-resistant superbugs, and protecting kidney and gut health.
          </p>

          <div class="disclaimer-banner" role="note">
            <strong>Educational Simulation Only:</strong> ${escapeHtml(PATIENT_VIGNETTE.disclaimer)}
          </div>

          <div class="pillars-preview">
            <div class="preview-box">
              <h2>1. Clear the Infection</h2>
              <p>Track how fast bacteria drop and keep the patient out of septic shock as fever and blood pressure stabilize.</p>
            </div>
            <div class="preview-box">
              <h2>2. Prevent Superbugs</h2>
              <p>Keep antibiotic levels above the amber Danger Zone so tough resistant mutants cannot take over.</p>
            </div>
            <div class="preview-box">
              <h2>3. Protect Kidneys &amp; Gut</h2>
              <p>Switch to a targeted antibiotic once lab results arrive to spare kidney function and healthy gut bacteria.</p>
            </div>
          </div>

          <div class="start-patient-strip">
            <strong>Your Patient:</strong> A 64-year-old woman admitted with a severe urinary tract infection (fever 39.2 °C, low blood pressure, and high bacteria load). Follow 6 guided steps—or watch the autopilot demo run the full case in 20 seconds.
          </div>

          <div class="start-actions">
            <button id="btn-enter-console" class="btn-primary" type="button">Start Simulation</button>
            <button id="btn-watch-demo" class="btn-secondary" type="button">Watch Guided Demo (Autopilot)</button>
          </div>
        </section>
      </main>

      <div id="console-shell" class="console-shell hidden">
        <header class="top-bar">
          <div class="top-group">
            <span class="brand-title">Stewardship Command</span>
            <span id="hud-clock" class="clock-pill mono">Day 1 · 00:00</span>
            <span id="hud-demo-badge" class="demo-pill hidden">AUTOPILOT DEMO</span>
          </div>

          <div class="top-group">
            <div class="view-tabs" role="tablist" aria-label="Simulator View">
              <button id="tab-sim" class="tab-btn active" type="button" role="tab" aria-selected="true">Simulation</button>
              <button id="tab-lab" class="tab-btn" type="button" role="tab" aria-selected="false">Lab &amp; Microscope</button>
            </div>
          </div>

          <div class="top-group">
            <button id="hud-pause-btn" class="top-btn" type="button">Pause</button>
            <button id="hud-speed-btn" class="top-btn mono" type="button">2×</button>
            <button id="hud-sound-btn" class="top-btn" type="button">Sound: Off</button>
            <button id="hud-restart-btn" class="top-btn" type="button">Restart</button>
            <button id="hud-end-btn" class="top-btn btn-danger-outline" type="button">End Case</button>
          </div>
        </header>

        <div id="alarm-strip" class="alert-banner hidden" role="alert">
          <span id="alarm-text">Clinical alert</span>
          <span style="font-size:13px;">Check the three health panels below</span>
        </div>

        <main class="main-layout">
          <section class="left-stage" aria-label="Health Indicators and Live Charts">
            <div id="pillars-grid" class="pillars-grid"></div>

            <div id="view-sim" style="display:flex;flex-direction:column;gap:14px;">
              <article class="chart-card">
                <div class="chart-header">
                  <div>
                    <h2 class="chart-title">Antibiotic Level in Blood</h2>
                    <p class="chart-subtitle">Stay above the amber Superbug Danger Zone without crossing the red Safety Limit.</p>
                  </div>
                  <div class="chart-legend">
                    <span class="legend-item"><span class="legend-dot" style="background:#0284c7;"></span>Drug Level</span>
                    <span class="legend-item"><span class="legend-dot" style="background:#d97706;"></span>Danger Zone</span>
                    <span id="drug-header-pill" class="status-badge badge-info">No Drug Yet</span>
                  </div>
                </div>
                <div class="chart-wrap">
                  <canvas id="canvas-pkpd"></canvas>
                </div>
              </article>

              <article class="chart-card">
                <div class="chart-header">
                  <div>
                    <h2 class="chart-title">Bacterial Population Over Time</h2>
                    <p class="chart-subtitle">Goal: drive all three groups below the green Cleared line while keeping red Superbugs near zero.</p>
                  </div>
                  <div class="chart-legend">
                    <span class="legend-item"><span class="legend-dot" style="background:#16a34a;"></span>Normal</span>
                    <span class="legend-item"><span class="legend-dot" style="background:#d97706;"></span>Hiding</span>
                    <span class="legend-item"><span class="legend-dot" style="background:#dc2626;"></span>Superbugs</span>
                    <span id="burden-header-pill" class="status-badge badge-warn">2.0×10⁶</span>
                  </div>
                </div>
                <div class="chart-wrap">
                  <canvas id="canvas-pop"></canvas>
                </div>
              </article>
            </div>

            <div id="view-lab" class="lab-grid hidden">
              <article class="chart-card">
                <div class="chart-header">
                  <div>
                    <h2 class="chart-title">Live Bacteria Microscope</h2>
                    <p class="chart-subtitle">Visual snapshot of normal (green), hiding (amber), and superbug (red) bacteria.</p>
                  </div>
                </div>
                <div class="colony-wrap">
                  <canvas id="canvas-colony"></canvas>
                </div>
              </article>

              <article class="chart-card">
                <div class="chart-header">
                  <div>
                    <h2 class="chart-title">Lab Sensitivity Report (AST / MIC)</h2>
                    <p class="chart-subtitle">Shows which antibiotics can kill this specific infection once blood cultures grow.</p>
                  </div>
                </div>
                <div id="lab-table-box"></div>
              </article>
            </div>
          </section>

          <aside class="guide-panel" aria-label="Step-by-Step Guide and Actions">
            <div id="step-dots" class="step-dots"></div>
            <div id="coach-box" class="coach-box"></div>

            <div class="panel-divider"></div>

            <div id="action-tabs" class="action-tabs"></div>
            <div id="action-area" class="action-area"></div>

            <div id="toast-bar" class="toast-bar info">
              Start by drawing a blood sample so the lab can identify the bacteria.
            </div>
          </aside>
        </main>
      </div>

      <div id="pause-modal" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-label="Simulation Paused">
        <div class="modal-card" style="max-width:440px;">
          <h2 style="margin:0 0 10px;font-size:22px;">Simulation Paused</h2>
          <p style="margin:0 0 22px;color:var(--ink-secondary);">
            Take your time inspecting the charts or adjusting your antibiotic plan.
          </p>
          <div class="start-actions">
            <button id="btn-resume-pause" class="btn-primary" type="button">Resume</button>
            <button id="btn-restart-pause" class="btn-secondary" type="button">Restart Case</button>
          </div>
        </div>
      </div>

      <div id="debrief-modal" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-label="Simulation Scorecard">
        <div id="debrief-card" class="modal-card"></div>
      </div>
    `;

    this.startScreenEl = this.q('#start-screen');
    this.consoleShellEl = this.q('#console-shell');
    this.clockEl = this.q('#hud-clock');
    this.demoPillEl = this.q('#hud-demo-badge');
    this.tabSimBtn = this.q<HTMLButtonElement>('#tab-sim');
    this.tabLabBtn = this.q<HTMLButtonElement>('#tab-lab');
    this.pauseBtn = this.q<HTMLButtonElement>('#hud-pause-btn');
    this.speedBtn = this.q<HTMLButtonElement>('#hud-speed-btn');
    this.soundBtn = this.q<HTMLButtonElement>('#hud-sound-btn');
    this.endBtn = this.q<HTMLButtonElement>('#hud-end-btn');
    this.alertBannerEl = this.q('#alarm-strip');
    this.alertTextEl = this.q('#alarm-text');
    this.viewSimEl = this.q('#view-sim');
    this.viewLabEl = this.q('#view-lab');
    this.pillarsGridEl = this.q('#pillars-grid');
    this.drugHeaderPillEl = this.q('#drug-header-pill');
    this.burdenHeaderPillEl = this.q('#burden-header-pill');
    this.labTableBoxEl = this.q('#lab-table-box');
    this.stepDotsEl = this.q('#step-dots');
    this.coachBoxEl = this.q('#coach-box');
    this.actionTabsEl = this.q('#action-tabs');
    this.actionAreaEl = this.q('#action-area');
    this.toastBarEl = this.q('#toast-bar');
    this.pauseModalEl = this.q('#pause-modal');
    this.debriefModalEl = this.q('#debrief-modal');

    this.pkpdViz = new PkPdChartCanvas(this.q<HTMLCanvasElement>('#canvas-pkpd'));
    this.popViz = new PopulationChartCanvas(this.q<HTMLCanvasElement>('#canvas-pop'));
    this.colonyViz = new ColonyVisualizerCanvas(this.q<HTMLCanvasElement>('#canvas-colony'));

    this.bindStaticEvents();
  }

  private q<T extends HTMLElement = HTMLElement>(selector: string): T {
    const el = this.root.querySelector<T>(selector);
    if (!el) throw new Error(`Missing DOM element ${selector}`);
    return el;
  }

  private bindStaticEvents(): void {
    this.q('#btn-enter-console').addEventListener('click', () => {
      this.onUnlockAudio();
      this.actionTab = 'auto';
      this.onUserAction({ type: 'START_CASE', demoMode: false });
    });

    this.q('#btn-watch-demo').addEventListener('click', () => {
      this.onUnlockAudio();
      this.actionTab = 'auto';
      this.onUserAction({ type: 'START_CASE', demoMode: true });
    });

    this.tabSimBtn.addEventListener('click', () =>
      this.onUserAction({ type: 'SET_VIEW', view: 'icu' }),
    );
    this.tabLabBtn.addEventListener('click', () =>
      this.onUserAction({ type: 'SET_VIEW', view: 'micro' }),
    );

    this.pauseBtn.addEventListener('click', () => {
      const isPaused = this.pauseBtn.dataset.paused === 'true';
      this.onUserAction({ type: 'SET_PAUSED', paused: !isPaused });
    });
    this.speedBtn.addEventListener('click', () => this.onUserAction({ type: 'CYCLE_SPEED' }));
    this.soundBtn.addEventListener('click', () => {
      this.onUnlockAudio();
      this.onUserAction({ type: 'TOGGLE_SOUND' });
    });
    this.q('#hud-restart-btn').addEventListener('click', () => {
      this.actionTab = 'auto';
      this.onUserAction({ type: 'RESET_CASE', demoMode: false, autoStart: true });
    });
    this.endBtn.addEventListener('click', () => this.onUserAction({ type: 'END_CASE' }));

    this.q('#btn-resume-pause').addEventListener('click', () =>
      this.onUserAction({ type: 'SET_PAUSED', paused: false }),
    );
    this.q('#btn-restart-pause').addEventListener('click', () => {
      this.actionTab = 'auto';
      this.onUserAction({ type: 'RESET_CASE', demoMode: false, autoStart: true });
    });
  }

  renderFrame(state: SimulationState, realDtSec: number): void {
    if (!state.started) return;
    if (state.activeView === 'icu') {
      this.pkpdViz.render(state);
      this.popViz.render(state);
    } else {
      this.colonyViz.render(state, realDtSec);
    }
  }

  syncState(state: SimulationState): void {
    this.startScreenEl.classList.toggle('hidden', state.started);
    this.consoleShellEl.classList.toggle('hidden', !state.started);
    if (!state.started) return;

    const stageEval = getStageEvaluation(state);
    const speedLabel = SIMULATION_CONFIG.speedLabels[state.speedIndex] ?? '2×';

    // Pre-select the natural next antibiotic when entering Stage 4 (Ceftriaxone)
    if (stageEval.currentStageId === 4 && this.lastAutoStagePreset !== 4) {
      this.lastAutoStagePreset = 4;
      this.selectedDrugId = 'ceftriaxone';
      this.selectedDoseMg = ANTIBIOTICS.ceftriaxone.defaultDoseMg;
      this.selectedIntervalH = ANTIBIOTICS.ceftriaxone.defaultIntervalH;
    } else if (stageEval.currentStageId <= 2 && this.lastAutoStagePreset !== 2) {
      this.lastAutoStagePreset = 2;
      this.selectedDrugId = 'pip_tazo';
      this.selectedDoseMg = ANTIBIOTICS.pip_tazo.defaultDoseMg;
      this.selectedIntervalH = ANTIBIOTICS.pip_tazo.defaultIntervalH;
    }

    // Top bar
    this.clockEl.textContent = formatClock(state.simTimeH);
    this.demoPillEl.classList.toggle('hidden', !state.demoMode);
    this.tabSimBtn.classList.toggle('active', state.activeView === 'icu');
    this.tabSimBtn.setAttribute('aria-selected', String(state.activeView === 'icu'));
    this.tabLabBtn.classList.toggle('active', state.activeView === 'micro');
    this.tabLabBtn.setAttribute('aria-selected', String(state.activeView === 'micro'));

    this.pauseBtn.textContent = state.paused ? 'Play' : 'Pause';
    this.pauseBtn.dataset.paused = String(state.paused);
    this.pauseBtn.classList.toggle('active', state.paused);
    this.speedBtn.textContent = `Speed ${speedLabel}`;
    this.soundBtn.textContent = state.soundEnabled ? 'Sound: On' : 'Sound: Off';
    this.soundBtn.classList.toggle('active', state.soundEnabled);
    this.endBtn.textContent = state.caseEnded ? 'View Scorecard' : 'End Case';
    this.endBtn.classList.toggle('btn-danger-outline', !state.caseEnded);
    this.endBtn.classList.toggle('btn-soft', state.caseEnded);

    // Alert banner
    this.alertBannerEl.classList.toggle('hidden', !state.physiology.alarmActive);
    if (state.physiology.alarmReason) {
      this.alertTextEl.textContent = `Alert: ${state.physiology.alarmReason}`;
    }

    // Views
    this.viewSimEl.classList.toggle('hidden', state.activeView !== 'icu');
    this.viewLabEl.classList.toggle('hidden', state.activeView !== 'micro');

    // Three Core Pillars
    this.renderThreePillars(state);

    // Chart Header Pills
    const activeDrug = state.regimen ? ANTIBIOTICS[state.regimen.drugId] : null;
    this.drugHeaderPillEl.textContent = activeDrug
      ? `${activeDrug.shortName.replace(' PO', '')} ${state.regimen!.doseMg} mg ${activeDrug.route} q${state.regimen!.intervalH}h`
      : 'No Drug Active';

    const totalBurden = getTotalBurden(state.population);
    this.burdenHeaderPillEl.textContent =
      totalBurden < 1 ? 'Eradicated' : `${totalBurden.toExponential(1)} CFU/mL`;
    this.burdenHeaderPillEl.className = `status-badge ${
      totalBurden <= 100 ? 'badge-ok' : totalBurden >= 1e7 ? 'badge-danger' : 'badge-warn'
    }`;

    // Lab & Microscope Table (when visible)
    if (state.activeView === 'micro') {
      const report = evaluateLabReport(state.lab, state.simTimeH);
      const key = `${report.culturesDrawn}-${report.gramStainReady}-${report.speciesIdReady}-${report.astReady}-${Math.floor(state.simTimeH)}`;
      if (key !== this.lastLabViewKey) {
        this.lastLabViewKey = key;
        this.renderLabTable(state);
      }
    }

    // Right Guide Panel
    this.renderStepDots(stageEval);
    this.renderCoach(state, stageEval);
    this.renderActionPanel(state, stageEval);

    if (state.feedback) {
      this.toastBarEl.className = `toast-bar ${state.feedback.tone}`;
      this.toastBarEl.textContent = state.feedback.text;
    }

    // Overlays
    const showPause = state.paused && !state.debriefOpen && !state.caseEnded;
    this.pauseModalEl.classList.toggle('hidden', !showPause);
    this.debriefModalEl.classList.toggle('hidden', !state.debriefOpen);

    if (state.debriefOpen && !this.lastDebriefOpen) {
      this.renderDebrief(state);
    }
    this.lastDebriefOpen = state.debriefOpen;
  }

  /**
   * Renders the 3 core educational pillars requested by the user:
   * 1. Infection Clearance Rate & Sepsis Shock Indicator
   * 2. Superbug Creation & Drug Zone
   * 3. Patient Health (Kidney Vitals & Gut Microbiome)
   */
  private renderThreePillars(state: SimulationState): void {
    const p = state.physiology;
    const drug = state.regimen ? ANTIBIOTICS[state.regimen.drugId] : null;
    const clearedPct = getClearancePercent(state.population);
    const logClearPerDay = getLogClearancePerDay(state.population, state.pk.plasmaMgL, drug);
    const totalBurden = getTotalBurden(state.population);

    // 1. Infection & Sepsis Shock Pillar
    let shockBadgeText = 'Stable';
    let shockBadgeClass = 'badge-ok';
    let infCardClass = 'status-ok';
    let infMeterClass = 'meter-green';

    if (p.map < 60 || p.lactate >= 4.0 || totalBurden >= 1e8) {
      shockBadgeText = 'Sepsis Shock Risk';
      shockBadgeClass = 'badge-danger';
      infCardClass = 'status-danger';
      infMeterClass = 'meter-red';
    } else if (p.tempC > 38.0 || p.map < 68 || p.lactate >= 2.2) {
      shockBadgeText = 'Sepsis Stress';
      shockBadgeClass = 'badge-warn';
      infCardClass = 'status-warn';
      infMeterClass = 'meter-amber';
    } else if (totalBurden <= 100) {
      shockBadgeText = 'Infection Cleared';
      shockBadgeClass = 'badge-ok';
      infCardClass = 'status-ok';
      infMeterClass = 'meter-green';
    }

    let rateLabel = 'Cleared (<100 CFU/mL)';
    if (totalBurden > 100) {
      if (logClearPerDay > 1.5) {
        rateLabel = `Clearing fast (-${logClearPerDay.toFixed(1)} log/day)`;
      } else if (logClearPerDay > 0.15) {
        rateLabel = `Clearing steadily (-${logClearPerDay.toFixed(1)} log/day)`;
      } else if (logClearPerDay < -0.15) {
        rateLabel = `Growing (+${Math.abs(logClearPerDay).toFixed(1)} log/day)`;
      } else {
        rateLabel = 'Holding steady';
      }
    }

    // 2. Superbug Creation Pillar
    const resPct = Math.round(getResistantFraction(state.population) * 100);
    const zone = classifyMswZone(state.pk.plasmaMgL, drug);
    let sbBadgeText = 'Low Risk';
    let sbBadgeClass = 'badge-ok';
    let sbCardClass = 'status-ok';
    let sbMeterClass = 'meter-green';
    let sbExplain = 'Drug level is above target, blocking resistant mutants.';

    if (resPct >= 25 && totalBurden > 1e3) {
      sbBadgeText = 'Superbug Takeover';
      sbBadgeClass = 'badge-danger';
      sbCardClass = 'status-danger';
      sbMeterClass = 'meter-red';
      sbExplain = 'Resistant mutants now dominate because drug stayed too weak.';
    } else if (zone === 'msw') {
      sbBadgeText = 'Danger Zone (MSW)';
      sbBadgeClass = 'badge-warn';
      sbCardClass = 'status-warn';
      sbMeterClass = 'meter-amber';
      sbExplain = 'Drug is between Min and Safe Target — superbugs can multiply here.';
    } else if (zone === 'toxic') {
      sbBadgeText = 'Dose Too High';
      sbBadgeClass = 'badge-danger';
      sbCardClass = 'status-danger';
      sbMeterClass = 'meter-red';
      sbExplain = 'Drug crossed the safety limit — lower dose or stretch interval.';
    } else if (!drug || zone === 'below_mic') {
      sbBadgeText = drug ? 'Ineffective Level' : 'No Drug Yet';
      sbBadgeClass = 'badge-warn';
      sbCardClass = 'status-warn';
      sbMeterClass = 'meter-amber';
      sbExplain = drug
        ? 'Current antibiotic is below effective level for this E. coli infection.'
        : 'Start an active antibiotic after drawing a blood sample.';
    }

    // 3. Patient Health (Kidneys & Gut Microbiome) Pillar
    const crCl = Math.round(p.crCl);
    const flora = Math.round(p.microbiomeIndex);
    const kidneyPct = Math.max(8, Math.min(100, Math.round((crCl / 90) * 100)));

    const kidneyNote = crCl < 35 ? 'Kidney Stress' : crCl < 50 ? 'Mild AKI Dip' : 'Healthy';
    const kidneyMeter = crCl < 35 ? 'meter-red' : crCl < 50 ? 'meter-amber' : 'meter-blue';
    const floraNote = flora < 42 ? 'High C. diff Risk' : flora < 68 ? 'Disrupted' : 'Protected';
    const floraMeter = flora < 42 ? 'meter-red' : flora < 68 ? 'meter-amber' : 'meter-green';

    let healthBadgeText = 'Protected';
    let healthBadgeClass = 'badge-ok';
    let healthCardClass = 'status-ok';
    if (crCl < 35 || flora < 42) {
      healthBadgeText = 'Organ / Gut Alert';
      healthBadgeClass = 'badge-danger';
      healthCardClass = 'status-danger';
    } else if (crCl < 50 || flora < 68) {
      healthBadgeText = 'Watch Closely';
      healthBadgeClass = 'badge-warn';
      healthCardClass = 'status-warn';
    }

    this.pillarsGridEl.innerHTML = `
      <article class="pillar-card ${infCardClass}">
        <div class="pillar-top">
          <span class="pillar-label">1. Infection &amp; Sepsis</span>
          <span class="status-badge ${shockBadgeClass}">${shockBadgeText}</span>
        </div>
        <div class="pillar-metric mono">${clearedPct >= 99.9 ? '100%' : `${clearedPct.toFixed(1)}%`} Cleared</div>
        <div class="meter-track"><div class="meter-fill ${infMeterClass}" style="width:${Math.max(4, Math.round(clearedPct))}%;"></div></div>
        <div class="pillar-subtext">
          <strong>${rateLabel}</strong><br />
          Fever ${p.tempC.toFixed(1)} °C · BP ${Math.round(p.map)} mmHg · Lactate ${p.lactate.toFixed(1)}
        </div>
      </article>

      <article class="pillar-card ${sbCardClass}">
        <div class="pillar-top">
          <span class="pillar-label">2. Superbug Creation</span>
          <span class="status-badge ${sbBadgeClass}">${sbBadgeText}</span>
        </div>
        <div class="pillar-metric mono">${resPct}% Superbugs</div>
        <div class="meter-track"><div class="meter-fill ${sbMeterClass}" style="width:${Math.max(resPct > 0 ? 6 : 2, resPct)}%;"></div></div>
        <div class="pillar-subtext">${sbExplain}</div>
      </article>

      <article class="pillar-card ${healthCardClass}">
        <div class="pillar-top">
          <span class="pillar-label">3. Kidneys &amp; Gut Flora</span>
          <span class="status-badge ${healthBadgeClass}">${healthBadgeText}</span>
        </div>
        <div class="dual-health">
          <div class="health-item">
            <span class="health-title">Kidneys (CrCl)</span>
            <span class="health-val mono">${crCl} <span style="font-size:12px;font-weight:500;color:var(--ink-muted);">mL/m</span></span>
            <div class="meter-track"><div class="meter-fill ${kidneyMeter}" style="width:${kidneyPct}%;"></div></div>
            <span class="health-note">${kidneyNote}</span>
          </div>
          <div class="health-item">
            <span class="health-title">Gut Microbiome</span>
            <span class="health-val mono">${flora}%</span>
            <div class="meter-track"><div class="meter-fill ${floraMeter}" style="width:${flora}%;"></div></div>
            <span class="health-note">${floraNote}</span>
          </div>
        </div>
      </article>
    `;
  }

  private renderStepDots(stageEval: ReturnType<typeof getStageEvaluation>): void {
    this.stepDotsEl.innerHTML = stageEval.stages
      .map((s) => {
        const isCurrent = !stageEval.allCompleted && s.id === stageEval.currentStageId;
        const cls = ['step-dot', s.completed ? 'done' : '', isCurrent ? 'current' : '']
          .filter(Boolean)
          .join(' ');
        const mark = s.completed ? '✓' : String(s.id);
        const time = s.completedAtH !== null ? `${s.completedAtH.toFixed(0)}h` : `Step ${s.id}`;
        return `
          <div class="${cls}" title="${escapeHtml(s.shortTitle)}">
            <span>${mark}</span>
            <span class="dot-time mono">${time}</span>
          </div>
        `;
      })
      .join('');
  }

  private renderCoach(
    state: SimulationState,
    stageEval: ReturnType<typeof getStageEvaluation>,
  ): void {
    const activeStage =
      stageEval.stages.find((s) => s.id === stageEval.currentStageId) ?? stageEval.stages[5]!;

    this.coachBoxEl.innerHTML = `
      <h2 class="coach-title">${escapeHtml(activeStage.title)}</h2>
      <p class="coach-goal">${escapeHtml(activeStage.goal)}</p>
      ${
        state.demoMode && state.demoNarration
          ? `<div class="demo-callout"><strong>Autopilot:</strong> ${escapeHtml(state.demoNarration)}</div>`
          : `<div class="coach-hint">${escapeHtml(stageEval.mentorHint)}</div>`
      }
      <button id="btn-why-step" class="why-btn" type="button">
        ${this.whyOpen ? 'Hide explanation' : 'Why does this step matter?'}
      </button>
      ${this.whyOpen ? `<div class="why-body">${escapeHtml(activeStage.whyNote)}</div>` : ''}
    `;

    this.coachBoxEl.querySelector('#btn-why-step')?.addEventListener('click', () => {
      this.whyOpen = !this.whyOpen;
      this.renderCoach(state, stageEval);
    });
  }

  private renderActionPanel(
    state: SimulationState,
    stageEval: ReturnType<typeof getStageEvaluation>,
  ): void {
    const report = evaluateLabReport(state.lab, state.simTimeH);
    const stable = isStableForOralSwitch(state.physiology, state.population);

    const tabs: Array<{ id: ActionTabMode; label: string }> = [
      { id: 'auto', label: 'Next Step' },
      { id: 'drugs', label: 'Drugs' },
      { id: 'labs', label: 'Labs' },
      { id: 'kidneys', label: 'Kidneys' },
    ];

    this.actionTabsEl.innerHTML = tabs
      .map(
        (t) => `
        <button
          type="button"
          class="action-tab ${this.actionTab === t.id ? 'active' : ''}"
          data-action-tab="${t.id}"
        >${t.label}</button>
      `,
      )
      .join('');

    this.actionTabsEl.querySelectorAll<HTMLButtonElement>('[data-action-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.actionTab = btn.dataset.actionTab as ActionTabMode;
        this.lastActionKey = '';
        this.renderActionPanel(state, stageEval);
      });
    });

    const key = [
      this.actionTab,
      stageEval.currentStageId,
      stageEval.allCompleted,
      this.selectedDrugId,
      this.selectedDoseMg,
      this.selectedIntervalH,
      Math.round(state.physiology.crCl),
      report.culturesDrawn,
      report.gramStainReady,
      report.astReady,
      state.flags.gramStainReviewed,
      state.flags.astReviewed,
      state.flags.deescalatedToTargetedIv,
      state.flags.renalAuditCompleted,
      state.flags.switchedToPo,
      state.flags.dischargePlanLocked,
      stable,
      state.regimen?.drugId ?? 'none',
      state.regimen?.doseMg ?? 0,
      state.regimen?.intervalH ?? 0,
    ].join('|');

    if (key === this.lastActionKey) return;
    this.lastActionKey = key;

    // Resolve which inline control to show
    if (this.actionTab === 'drugs') {
      this.renderDrugPicker(state);
      return;
    }
    if (this.actionTab === 'labs') {
      this.renderLabsAction(state);
      return;
    }
    if (this.actionTab === 'kidneys') {
      this.renderKidneyCheckAction(state);
      return;
    }

    // Smart "Next Step" view showing the exact right controls for the active stage
    if (stageEval.allCompleted) {
      this.actionAreaEl.innerHTML = `
        <button id="btn-open-scorecard" class="btn-primary" type="button" style="width:100%;">
          Open Final Scorecard
        </button>
      `;
      this.actionAreaEl.querySelector('#btn-open-scorecard')?.addEventListener('click', () => {
        this.onUserAction({ type: 'END_CASE' });
      });
      return;
    }

    switch (stageEval.currentStageId) {
      case 1:
        this.actionAreaEl.innerHTML = `
          <button id="btn-draw-cultures" class="btn-primary" type="button" style="width:100%;">
            Draw Blood Sample (Cultures)
          </button>
        `;
        this.actionAreaEl.querySelector('#btn-draw-cultures')?.addEventListener('click', () => {
          this.onUserAction({ type: 'DRAW_CULTURES' });
        });
        break;

      case 2:
        this.renderDrugPicker(state);
        break;

      case 3:
        this.renderLabsAction(state);
        break;

      case 4:
        if (!state.flags.astReviewed) {
          this.renderLabsAction(state);
        } else {
          this.renderDrugPicker(state);
        }
        break;

      case 5:
        this.renderKidneyCheckAction(state);
        break;

      case 6:
        this.renderOralSwitchAction(state);
        break;
    }
  }

  private renderDrugPicker(state: SimulationState): void {
    const drug = ANTIBIOTICS[this.selectedDrugId];
    const pred = estimateSteadyStatePeakTrough(
      drug,
      this.selectedDoseMg,
      this.selectedIntervalH,
      state.physiology.crCl,
    );
    const safeTrough = drug.activeAgainstPathogen && pred.troughMgL >= drug.mpcMgL;
    const highPeak = pred.peakMgL >= drug.toxicityMgL;

    this.actionAreaEl.innerHTML = `
      <div class="drug-list">
        ${ANTIBIOTIC_LIST.map(
          (d) => `
          <button
            type="button"
            class="drug-option ${d.id === this.selectedDrugId ? 'selected' : ''}"
            data-drug-id="${d.id}"
          >
            <div>
              <div class="drug-option-name">${escapeHtml(d.name)}</div>
              <div class="drug-option-desc">${escapeHtml(plainDrugRole(d.id))}</div>
            </div>
            <span class="status-badge badge-info mono">${d.route}</span>
          </button>
        `,
        ).join('')}
      </div>

      <div>
        <div class="chip-group-label">Dose</div>
        <div class="chip-row">
          ${drug.doseOptionsMg
            .map(
              (dose) => `
            <button type="button" class="chip-btn mono ${dose === this.selectedDoseMg ? 'selected' : ''}" data-dose="${dose}">
              ${dose} mg
            </button>
          `,
            )
            .join('')}
        </div>
      </div>

      <div>
        <div class="chip-group-label">Schedule</div>
        <div class="chip-row">
          ${drug.intervalOptionsH
            .map(
              (intH) => `
            <button type="button" class="chip-btn mono ${intH === this.selectedIntervalH ? 'selected' : ''}" data-interval="${intH}">
              Every ${intH}h
            </button>
          `,
            )
            .join('')}
        </div>
      </div>

      <div class="preview-metrics">
        <div class="mini-box">
          <span class="k">Predicted Peak (Limit ${drug.toxicityMgL})</span>
          <span class="v mono" style="color:${highPeak ? 'var(--red-ink)' : 'var(--ink-primary)'};">${pred.peakMgL.toFixed(1)} mg/L</span>
        </div>
        <div class="mini-box">
          <span class="k">Lowest Level (Safe ${drug.mpcMgL})</span>
          <span class="v mono" style="color:${safeTrough ? 'var(--green-ink)' : 'var(--amber-ink)'};">${pred.troughMgL.toFixed(2)} mg/L</span>
        </div>
      </div>

      <div style="display:flex;gap:10px;">
        <button id="btn-apply-regimen" class="btn-primary" type="button" style="flex:1;">
          Give ${escapeHtml(drug.shortName)}
        </button>
        ${
          state.regimen
            ? '<button id="btn-stop-regimen" class="btn-danger-outline" type="button" style="padding:10px 14px;">Stop</button>'
            : ''
        }
      </div>
    `;

    this.actionAreaEl.querySelectorAll<HTMLButtonElement>('[data-drug-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.drugId as AntibioticId;
        this.selectedDrugId = id;
        this.selectedDoseMg = ANTIBIOTICS[id].defaultDoseMg;
        this.selectedIntervalH = ANTIBIOTICS[id].defaultIntervalH;
        this.lastActionKey = '';
        this.renderActionPanel(state, getStageEvaluation(state));
      });
    });

    this.actionAreaEl.querySelectorAll<HTMLButtonElement>('[data-dose]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedDoseMg = Number(btn.dataset.dose);
        this.lastActionKey = '';
        this.renderActionPanel(state, getStageEvaluation(state));
      });
    });

    this.actionAreaEl.querySelectorAll<HTMLButtonElement>('[data-interval]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedIntervalH = Number(btn.dataset.interval);
        this.lastActionKey = '';
        this.renderActionPanel(state, getStageEvaluation(state));
      });
    });

    this.actionAreaEl.querySelector('#btn-apply-regimen')?.addEventListener('click', () => {
      this.onUserAction({
        type: 'ORDER_ANTIBIOTIC',
        drugId: this.selectedDrugId,
        doseMg: this.selectedDoseMg,
        intervalH: this.selectedIntervalH,
      });
    });

    this.actionAreaEl.querySelector('#btn-stop-regimen')?.addEventListener('click', () => {
      this.onUserAction({ type: 'STOP_ANTIBIOTIC' });
    });
  }

  private renderLabsAction(state: SimulationState): void {
    const report = evaluateLabReport(state.lab, state.simTimeH);
    this.actionAreaEl.innerHTML = `
      <div class="mini-box">
        <span class="k">12-Hour Preliminary Clue (Gram Stain)</span>
        <span class="v" style="font-size:13.5px;font-weight:500;">${escapeHtml(report.gramStainText)}</span>
      </div>
      <div class="mini-box">
        <span class="k">22-Hour Bacteria Name (Rapid ID)</span>
        <span class="v" style="font-size:13.5px;font-weight:500;">${escapeHtml(report.speciesIdText)}</span>
      </div>
      ${
        report.astReady
          ? `
          <div class="mini-box" style="background:var(--green-soft);border-color:var(--green-border);">
            <span class="k" style="color:var(--green-ink);">34-Hour Full Sensitivity Report Ready</span>
            <span class="v" style="font-size:13.5px;font-weight:500;color:var(--green-ink);">
              Targeted IV Ceftriaxone and Oral Ciprofloxacin are both effective. Open "Lab &amp; Microscope" above for full MIC details.
            </span>
          </div>
        `
          : `<div class="mini-box">
              <span class="k">34-Hour Full Sensitivity Report</span>
              <span class="v" style="font-size:13.5px;font-weight:500;color:var(--ink-secondary);">
                ${report.culturesDrawn ? `Growing in lab (~${Math.ceil(report.astEtaH)}h remaining)` : 'Draw a blood sample first.'}
              </span>
            </div>`
      }
      <button id="btn-review-labs" class="btn-primary" type="button" style="width:100%;" ${
        !report.gramStainReady ? 'disabled' : ''
      }>
        ${report.astReady ? 'Confirm Lab Report &amp; Narrow Drug' : 'Confirm 12h Gram Stain Result'}
      </button>
    `;

    this.actionAreaEl.querySelector('#btn-review-labs')?.addEventListener('click', () => {
      this.onUserAction({ type: 'REVIEW_LABS' });
    });
  }

  private renderKidneyCheckAction(state: SimulationState): void {
    const audit = runPkPdAudit(state.regimen, state.pk.plasmaMgL, state.physiology.crCl);
    const readyForAudit = state.simTimeH >= LAB_TIMELINE_H.renalShiftStartH;
    const drug = state.regimen ? ANTIBIOTICS[state.regimen.drugId] : null;
    const tHalf = drug ? computeEffectiveHalfLife(drug, state.physiology.crCl) : 0;

    this.actionAreaEl.innerHTML = `
      <div class="preview-metrics">
        <div class="mini-box">
          <span class="k">Kidney Function (CrCl)</span>
          <span class="v mono">${Math.round(state.physiology.crCl)} mL/min</span>
        </div>
        <div class="mini-box">
          <span class="k">Drug Half-Life</span>
          <span class="v mono">${tHalf.toFixed(1)} hours</span>
        </div>
        <div class="mini-box">
          <span class="k">Steady Lowest Level</span>
          <span class="v mono">${audit.estimatedTroughMgL.toFixed(2)} mg/L</span>
        </div>
        <div class="mini-box">
          <span class="k">Toxicity Risk</span>
          <span class="v" style="color:${audit.toxicityRisk === 'high' ? 'var(--red-ink)' : 'var(--green-ink)'};">${audit.toxicityRisk.toUpperCase()}</span>
        </div>
      </div>
      <p style="margin:0;font-size:13.5px;color:var(--ink-secondary);line-height:1.55;">
        ${escapeHtml(audit.recommendation)}
      </p>
      <button id="btn-run-kidney-audit" class="btn-primary" type="button" style="width:100%;" ${
        !state.regimen ? 'disabled' : ''
      }>
        ${readyForAudit ? 'Confirm Kidney &amp; Dose Safety Check' : 'Run Early Dose Safety Check'}
      </button>
    `;

    this.actionAreaEl.querySelector('#btn-run-kidney-audit')?.addEventListener('click', () => {
      this.onUserAction({ type: 'RUN_PKPD_AUDIT' });
    });
  }

  private renderOralSwitchAction(state: SimulationState): void {
    const p = state.physiology;
    const burden = getTotalBurden(state.population);
    const checks = [
      { label: `Fever down (≤ ${PHYSIOLOGY_CONFIG.poSwitchMaxTempC} °C — now ${p.tempC.toFixed(1)} °C)`, ok: p.tempC <= PHYSIOLOGY_CONFIG.poSwitchMaxTempC },
      { label: `Blood pressure stable (≥ ${PHYSIOLOGY_CONFIG.poSwitchMinMap} — now ${Math.round(p.map)})`, ok: p.map >= PHYSIOLOGY_CONFIG.poSwitchMinMap },
      { label: `Lactate normal (≤ ${PHYSIOLOGY_CONFIG.poSwitchMaxLactate} — now ${p.lactate.toFixed(1)})`, ok: p.lactate <= PHYSIOLOGY_CONFIG.poSwitchMaxLactate },
      { label: `Bacteria controlled (now ${burden < 1 ? '0' : burden.toExponential(1)})`, ok: burden <= PHYSIOLOGY_CONFIG.poSwitchMaxBurdenCfu },
    ];

    this.actionAreaEl.innerHTML = `
      <div class="check-list">
        ${checks
          .map(
            (c) => `
          <div class="check-row ${c.ok ? 'ok' : ''}">
            <span>${c.ok ? '☑' : '☐'}</span>
            <span>${escapeHtml(c.label)}</span>
          </div>
        `,
          )
          .join('')}
      </div>
      <button id="btn-switch-po" class="btn-primary" type="button" style="width:100%;">
        ${state.flags.switchedToPo ? '✓ Oral Ciprofloxacin Active' : 'Switch to Oral Pill (Cipro 250 mg q12h)'}
      </button>
      <button id="btn-lock-plan" class="btn-secondary" type="button" style="width:100%;" ${
        !state.flags.switchedToPo ? 'disabled' : ''
      }>
        Lock 7-Day Plan &amp; Finish Case
      </button>
    `;

    this.actionAreaEl.querySelector('#btn-switch-po')?.addEventListener('click', () => {
      this.onUserAction({
        type: 'ORDER_ANTIBIOTIC',
        drugId: 'ciprofloxacin',
        doseMg: 250,
        intervalH: 12,
      });
    });

    this.actionAreaEl.querySelector('#btn-lock-plan')?.addEventListener('click', () => {
      this.onUserAction({ type: 'LOCK_DISCHARGE_PLAN' });
    });
  }

  private renderLabTable(state: SimulationState): void {
    const report = evaluateLabReport(state.lab, state.simTimeH);
    this.labTableBoxEl.innerHTML = `
      <div class="mini-box" style="margin-bottom:10px;">
        <span class="k">12-Hour Gram Stain</span>
        <span class="v" style="font-size:13.5px;font-weight:500;">${escapeHtml(report.gramStainText)}</span>
      </div>
      <div class="mini-box" style="margin-bottom:12px;">
        <span class="k">22-Hour Species Identification</span>
        <span class="v" style="font-size:13.5px;font-weight:500;">${escapeHtml(report.speciesIdText)}</span>
      </div>
      ${
        report.astReady
          ? `
          <table class="ast-table">
            <thead>
              <tr><th>Antibiotic</th><th>Route</th><th>Min / Safe</th><th>Result</th></tr>
            </thead>
            <tbody>
              ${report.astRows
                .map(
                  (r) => `
                <tr>
                  <td><strong>${escapeHtml(r.drugName)}</strong></td>
                  <td class="mono">${r.route}</td>
                  <td class="mono">${r.micMgL} / ${r.mpcMgL}</td>
                  <td><span class="ast-tag ast-${r.interpretation}">${
                    r.interpretation === 'S' ? 'Effective' : r.interpretation === 'R' ? 'Resistant' : 'Partial'
                  }</span></td>
                </tr>
              `,
                )
                .join('')}
            </tbody>
          </table>
        `
          : `<p style="font-size:14px;color:var(--ink-muted);margin:8px 0 0;">
              ${
                report.culturesDrawn
                  ? `Sensitivity testing in progress (~${Math.ceil(report.astEtaH)} hours remaining).`
                  : 'Draw a blood sample in Step 1 to start microbiology lab testing.'
              }
            </p>`
      }
    `;
  }

  private renderDebrief(state: SimulationState): void {
    const debrief = getDebriefResult(state);
    const badgeCls =
      debrief.grade === 'Excellent'
        ? 'badge-ok'
        : debrief.grade === 'Good'
          ? 'badge-info'
          : debrief.grade === 'Acceptable'
            ? 'badge-warn'
            : 'badge-danger';
    const card = this.q('#debrief-card');

    card.innerHTML = `
      <div class="debrief-head">
        <div>
          <div class="start-kicker">Simulation Scorecard · ${state.simTimeH.toFixed(1)} hours simulated</div>
          <h2 style="margin:4px 0 10px;font-size:22px;line-height:1.35;">${escapeHtml(debrief.headline)}</h2>
          <span class="status-badge ${badgeCls}" style="font-size:13px;padding:5px 12px;">${escapeHtml(debrief.grade)}</span>
        </div>
        <div class="score-display mono">
          <span class="score-num">${debrief.score}</span>
          <span style="color:var(--ink-muted);font-size:16px;">/ 100</span>
        </div>
      </div>

      <div class="debrief-list">
        ${debrief.items
          .map(
            (item) => `
          <div class="debrief-item ${item.status}">
            <div class="debrief-item-top">
              <span class="debrief-item-title">${escapeHtml(item.label)}</span>
              <span class="debrief-item-val mono">${escapeHtml(item.value)} · ${item.points}/${item.maxPoints}</span>
            </div>
            <p class="debrief-teaching">${escapeHtml(item.teachingPoint)}</p>
          </div>
        `,
          )
          .join('')}
      </div>

      <div class="start-actions">
        <button id="btn-debrief-explore" class="btn-secondary" type="button">Keep Exploring</button>
        <button id="btn-debrief-new" class="btn-primary" type="button">Start New Case</button>
        <button id="btn-debrief-demo" class="btn-soft" type="button">Watch Autopilot Demo</button>
      </div>
    `;

    card.querySelector('#btn-debrief-explore')?.addEventListener('click', () => {
      this.onUserAction({ type: 'KEEP_EXPLORING' });
    });
    card.querySelector('#btn-debrief-new')?.addEventListener('click', () => {
      this.actionTab = 'auto';
      this.onUserAction({ type: 'RESET_CASE', demoMode: false, autoStart: true });
    });
    card.querySelector('#btn-debrief-demo')?.addEventListener('click', () => {
      this.actionTab = 'auto';
      this.onUserAction({ type: 'RESET_CASE', demoMode: true, autoStart: true });
    });
  }
}
