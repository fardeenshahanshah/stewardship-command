import {
  ANTIBIOTICS,
  ANTIBIOTIC_LIST,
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
import { getTotalBurden } from '../model/population';
import { evaluateToolAvailability, type StageId, type ToolId } from '../procedure/stages';
import {
  getDebriefResult,
  getStageEvaluation,
  type SimAction,
  type SimulationState,
} from '../state/store';
import { ColonyVisualizerCanvas } from '../viz/colonyCanvas';
import { EcgMonitorCanvas } from '../viz/ecgCanvas';
import { PkPdChartCanvas } from '../viz/pkpdChart';
import { PopulationChartCanvas } from '../viz/populationChart';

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
  return `Day ${day} · ${String(hourInDay).padStart(2, '0')}:00 (${simTimeH.toFixed(1)}h)`;
}

export class ClinicalDashboardUI {
  private readonly root: HTMLElement;
  private readonly onUserAction: (action: SimAction) => void;
  private readonly onUnlockAudio: () => void;

  private ecgViz!: EcgMonitorCanvas;
  private pkpdViz!: PkPdChartCanvas;
  private popViz!: PopulationChartCanvas;
  private colonyViz!: ColonyVisualizerCanvas;

  // Local UI state for the drug ordering form & mentor expandable note
  private selectedDrugId: AntibioticId = 'pip_tazo';
  private selectedDoseMg: number = ANTIBIOTICS.pip_tazo.defaultDoseMg;
  private selectedIntervalH: number = ANTIBIOTICS.pip_tazo.defaultIntervalH;
  private whyOpen = false;
  private lastFlashedStageId: StageId | null = null;
  private lastDrawerKey = '';
  private lastDebriefOpen = false;
  private lastMicroAstKey = '';

  // Cached DOM references
  private startScreenEl!: HTMLElement;
  private consoleShellEl!: HTMLElement;
  private hudClockEl!: HTMLElement;
  private hudDemoBadgeEl!: HTMLElement;
  private hudViewBtn!: HTMLButtonElement;
  private hudSpeedBtn!: HTMLButtonElement;
  private hudPauseBtn!: HTMLButtonElement;
  private hudMentorBtn!: HTMLButtonElement;
  private hudSoundBtn!: HTMLButtonElement;
  private alarmStripEl!: HTMLElement;
  private alarmTextEl!: HTMLElement;
  private vitalsContainerEl!: HTMLElement;
  private workspaceGridEl!: HTMLElement;
  private stageListEl!: HTMLElement;
  private regimenCardEl!: HTMLElement;
  private eventLogEl!: HTMLElement;
  private icuViewEl!: HTMLElement;
  private microViewEl!: HTMLElement;
  private microAstBoxEl!: HTMLElement;
  private pkpdBadgeEl!: HTMLElement;
  private popBadgeEl!: HTMLElement;
  private rightColEl!: HTMLElement;
  private mentorPanelEl!: HTMLElement;
  private drawerPanelEl!: HTMLElement;
  private feedbackBarEl!: HTMLElement;
  private toolbarEl!: HTMLElement;
  private pauseModalEl!: HTMLElement;
  private helpModalEl!: HTMLElement;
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
          <div class="start-header">
            <div>
              <div class="start-kicker">MICU-04 · Antimicrobial Stewardship &amp; PK/PD Sandbox</div>
              <h1 id="app-title" class="start-title">Stewardship Command</h1>
              <p class="start-subtitle">ICU Sepsis De-escalation &amp; Synthetic Bacterial Population Dynamics Simulator</p>
            </div>
          </div>

          <div class="disclaimer-banner" role="note">
            <strong>Educational Simulation Only:</strong> ${escapeHtml(PATIENT_VIGNETTE.disclaimer)}
          </div>

          <div class="start-grid">
            <div class="start-box">
              <h2>Case Vignette · ${escapeHtml(PATIENT_VIGNETTE.bedLabel)}</h2>
              <p style="margin:0;color:var(--text-primary);font-size:13px;">${escapeHtml(PATIENT_VIGNETTE.summary)}</p>
              <div class="vignette-stats">
                <div class="vignette-stat"><span class="lbl">TEMP</span><span class="val vital-amber">39.2 °C</span></div>
                <div class="vignette-stat"><span class="lbl">MAP</span><span class="val vital-red">61 mmHg</span></div>
                <div class="vignette-stat"><span class="lbl">LACTATE</span><span class="val vital-amber">3.6 mmol/L</span></div>
                <div class="vignette-stat"><span class="lbl">HR</span><span class="val vital-amber">118 bpm</span></div>
                <div class="vignette-stat"><span class="lbl">CrCl</span><span class="val vital-cyan">68 mL/min</span></div>
                <div class="vignette-stat"><span class="lbl">LOAD</span><span class="val vital-red">2.0×10⁶</span></div>
              </div>
            </div>

            <div class="start-box">
              <h2>You Will (6 Clinical Stages)</h2>
              <ol class="will-list">
                <li>Draw blood cultures prior to antimicrobial administration</li>
                <li>Initiate timely carbapenem-sparing empiric IV coverage</li>
                <li>Interpret the 12h Gram stain &amp; rapid ID results</li>
                <li>De-escalate on the 34h AST/MIC report to protect gut flora</li>
                <li>Audit PK/PD &amp; renal troughs during transient sepsis AKI</li>
                <li>Convert to renally adjusted oral therapy &amp; lock duration</li>
              </ol>
            </div>
          </div>

          <div class="start-controls-hint">
            Controls: <strong>1–7</strong> clinical toolbar · <strong>Tab</strong> ICU / Microbiology view · <strong>Space</strong> pause/play · <strong>M</strong> mentor · <strong>N</strong> sound · <strong>H</strong> keys · <strong>Esc</strong> pause menu
          </div>

          <div class="start-actions">
            <button id="btn-enter-console" class="btn-primary" type="button">Enter ICU Console</button>
            <button id="btn-watch-demo" class="btn-secondary" type="button">Watch a Demo First (Autopilot)</button>
          </div>
        </section>
      </main>

      <div id="console-shell" class="console-shell hidden">
        <header class="top-hud">
          <div class="hud-group">
            <div class="brand-mark">
              <span class="brand-dot" aria-hidden="true"></span>
              <span>Stewardship Command</span>
            </div>
            <span class="hud-pill">Bed <strong>MICU-04</strong></span>
            <span id="hud-clock" class="hud-pill mono">Day 1 · 00:00 (0.0h)</span>
            <span id="hud-demo-badge" class="hud-pill demo-badge hidden">DEMO AUTOPILOT</span>
          </div>
          <div class="hud-group">
            <button id="hud-view-btn" class="hud-btn" type="button" title="Toggle View (Tab)">View: ICU Console</button>
            <button id="hud-speed-btn" class="hud-btn mono" type="button" title="Cycle Simulation Speed (6)">Speed: 2×</button>
            <button id="hud-pause-btn" class="hud-btn" type="button" title="Pause / Resume (Space)">Pause</button>
            <button id="hud-mentor-btn" class="hud-btn active" type="button" title="Toggle Mentor (M)">Mentor</button>
            <button id="hud-sound-btn" class="hud-btn" type="button" title="Toggle Monitor Audio (N)">Sound: Off</button>
            <button id="hud-help-btn" class="hud-btn" type="button" title="Keyboard Shortcuts (H)">Keys</button>
            <button id="hud-end-btn" class="hud-btn btn-danger" type="button">End Case</button>
          </div>
        </header>

        <section class="vitals-strip" aria-label="Bedside ICU Telemetry">
          <div class="ecg-box">
            <canvas id="canvas-ecg"></canvas>
          </div>
          <div id="vitals-tiles" style="display:contents;"></div>
        </section>

        <div id="alarm-strip" class="alarm-strip hidden" role="alert">
          <span id="alarm-text">Clinical alert</span>
          <span>Inspect PK/PD &amp; Vitals</span>
        </div>

        <div id="workspace-grid" class="workspace-grid">
          <aside class="side-col" aria-label="Stewardship Checklist and Active Regimen">
            <section class="panel">
              <div class="panel-header">
                <h2 class="panel-title">Clinical Stages (1–6)</h2>
              </div>
              <div id="stage-list" class="stage-list"></div>
            </section>

            <section class="panel">
              <div class="panel-header">
                <h2 class="panel-title">Active Regimen</h2>
              </div>
              <div id="regimen-card" class="regimen-card"></div>
            </section>

            <section class="panel" style="flex:1;min-height:110px;">
              <div class="panel-header">
                <h2 class="panel-title">Clinical Event Feed</h2>
              </div>
              <div id="event-log" class="event-log"></div>
            </section>
          </aside>

          <section class="center-col" aria-label="Primary Clinical Visualization">
            <div id="view-icu" class="view-panel">
              <div class="chart-card">
                <div class="chart-header">
                  <h2 class="panel-title">PK/PD Plasma Exposure C(t) vs MIC / MPC (Mutant Selection Window)</h2>
                  <div class="chart-legend">
                    <span class="legend-item"><span class="legend-swatch" style="background:#38bdf8;"></span>C(t)</span>
                    <span class="legend-item"><span class="legend-swatch" style="background:#22c55e;"></span>MIC</span>
                    <span class="legend-item"><span class="legend-swatch" style="background:#f59e0b;"></span>MPC / MSW</span>
                    <span class="legend-item"><span class="legend-swatch" style="background:#ef4444;"></span>TOX</span>
                    <span id="pkpd-badge" class="mono" style="color:var(--text-primary);"></span>
                  </div>
                </div>
                <div class="chart-canvas-wrap">
                  <canvas id="canvas-pkpd"></canvas>
                </div>
              </div>

              <div class="chart-card">
                <div class="chart-header">
                  <h2 class="panel-title">Synthetic Bacterial Population Dynamics (log10 CFU/mL)</h2>
                  <div class="chart-legend">
                    <span class="legend-item"><span class="legend-swatch" style="background:#22c55e;"></span>Susceptible (S)</span>
                    <span class="legend-item"><span class="legend-swatch" style="background:#f59e0b;"></span>Persisters (P)</span>
                    <span class="legend-item"><span class="legend-swatch" style="background:#ef4444;"></span>Resistant (R)</span>
                    <span id="pop-badge" class="mono" style="color:var(--text-primary);"></span>
                  </div>
                </div>
                <div class="chart-canvas-wrap">
                  <canvas id="canvas-pop"></canvas>
                </div>
              </div>
            </div>

            <div id="view-micro" class="view-panel hidden">
              <div class="micro-grid">
                <div class="chart-card">
                  <div class="chart-header">
                    <h2 class="panel-title">Live Synthetic Infection Compartment</h2>
                    <div class="chart-legend">
                      <span class="legend-item"><span class="legend-swatch" style="background:#22c55e;"></span>S</span>
                      <span class="legend-item"><span class="legend-swatch" style="background:#f59e0b;"></span>P</span>
                      <span class="legend-item"><span class="legend-swatch" style="background:#ef4444;"></span>R</span>
                      <span class="legend-item"><span class="legend-swatch" style="background:#38bdf8;"></span>Drug</span>
                    </div>
                  </div>
                  <div class="chart-canvas-wrap">
                    <canvas id="canvas-colony"></canvas>
                  </div>
                </div>

                <div class="chart-card" style="overflow-y:auto;">
                  <div class="chart-header">
                    <h2 class="panel-title">Microbiology &amp; Quantitative Antibiogram (AST / MIC)</h2>
                  </div>
                  <div id="micro-ast-box"></div>
                </div>
              </div>
            </div>
          </section>

          <aside id="right-col" class="side-col" aria-label="Mentor and Clinical Order Panel">
            <section id="mentor-panel" class="panel"></section>
            <section id="drawer-panel" class="panel drawer-panel hidden"></section>
          </aside>
        </div>

        <footer class="bottom-dock">
          <div id="feedback-bar" class="feedback-bar info">
            <span>Ready in MICU-04. Draw blood cultures (1) before ordering empiric therapy.</span>
            <span class="mono" style="font-size:11px;color:var(--text-muted);">Educational mock ODE model</span>
          </div>
          <div id="toolbar" class="toolbar" role="toolbar" aria-label="Clinical Actions"></div>
        </footer>
      </div>

      <div id="pause-modal" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-label="Simulation Paused">
        <div class="modal-card" style="max-width:440px;">
          <h2 style="margin:0 0 8px;">Simulation Paused</h2>
          <p style="margin:0 0 18px;color:var(--text-secondary);">Take your time reviewing PK/PD exposure, bacterial subpopulation trends, and lab timelines.</p>
          <div class="start-actions">
            <button id="btn-resume-pause" class="btn-primary" type="button">Resume (Esc)</button>
            <button id="btn-restart-pause" class="btn-secondary" type="button">Restart Case</button>
          </div>
        </div>
      </div>

      <div id="help-modal" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-label="Keyboard Shortcuts">
        <div class="modal-card" style="max-width:520px;">
          <div class="panel-header">
            <h2 style="margin:0;">Keyboard Shortcuts &amp; Model Guide</h2>
            <button id="btn-close-help" class="hud-btn" type="button">Close (H)</button>
          </div>
          <div class="audit-kv" style="margin-top:10px;">
            <div class="audit-cell"><span class="k">1</span><span class="v">Draw Blood Cultures</span></div>
            <div class="audit-cell"><span class="k">2</span><span class="v">Order / Switch Abx</span></div>
            <div class="audit-cell"><span class="k">3</span><span class="v">Lab / AST Viewer</span></div>
            <div class="audit-cell"><span class="k">4</span><span class="v">PK/PD &amp; Renal Audit</span></div>
            <div class="audit-cell"><span class="k">5</span><span class="v">IV → PO Step-Down</span></div>
            <div class="audit-cell"><span class="k">6 / [ ]</span><span class="v">Cycle Sim Speed</span></div>
            <div class="audit-cell"><span class="k">7 / Tab</span><span class="v">ICU ↔ Micro View</span></div>
            <div class="audit-cell"><span class="k">Space / Esc</span><span class="v">Pause / Overlay</span></div>
            <div class="audit-cell"><span class="k">M / N</span><span class="v">Mentor / Audio</span></div>
            <div class="audit-cell"><span class="k">Hover Chart</span><span class="v">Exact Time Readout</span></div>
          </div>
          <p style="font-size:12px;color:var(--text-secondary);margin:8px 0 0;">
            <strong>Tip:</strong> Keep plasma concentration above <strong>MPC</strong> to prevent amplification inside the amber Mutant Selection Window (MIC–MPC), and de-escalate once AST confirms pan-susceptible <em>E. coli</em>.
          </p>
        </div>
      </div>

      <div id="debrief-modal" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-label="Clinical Stewardship Debrief">
        <div id="debrief-card" class="modal-card"></div>
      </div>
    `;

    this.startScreenEl = this.q('#start-screen');
    this.consoleShellEl = this.q('#console-shell');
    this.hudClockEl = this.q('#hud-clock');
    this.hudDemoBadgeEl = this.q('#hud-demo-badge');
    this.hudViewBtn = this.q<HTMLButtonElement>('#hud-view-btn');
    this.hudSpeedBtn = this.q<HTMLButtonElement>('#hud-speed-btn');
    this.hudPauseBtn = this.q<HTMLButtonElement>('#hud-pause-btn');
    this.hudMentorBtn = this.q<HTMLButtonElement>('#hud-mentor-btn');
    this.hudSoundBtn = this.q<HTMLButtonElement>('#hud-sound-btn');
    this.alarmStripEl = this.q('#alarm-strip');
    this.alarmTextEl = this.q('#alarm-text');
    this.vitalsContainerEl = this.q('#vitals-tiles');
    this.workspaceGridEl = this.q('#workspace-grid');
    this.stageListEl = this.q('#stage-list');
    this.regimenCardEl = this.q('#regimen-card');
    this.eventLogEl = this.q('#event-log');
    this.icuViewEl = this.q('#view-icu');
    this.microViewEl = this.q('#view-micro');
    this.microAstBoxEl = this.q('#micro-ast-box');
    this.pkpdBadgeEl = this.q('#pkpd-badge');
    this.popBadgeEl = this.q('#pop-badge');
    this.rightColEl = this.q('#right-col');
    this.mentorPanelEl = this.q('#mentor-panel');
    this.drawerPanelEl = this.q('#drawer-panel');
    this.feedbackBarEl = this.q('#feedback-bar');
    this.toolbarEl = this.q('#toolbar');
    this.pauseModalEl = this.q('#pause-modal');
    this.helpModalEl = this.q('#help-modal');
    this.debriefModalEl = this.q('#debrief-modal');

    this.ecgViz = new EcgMonitorCanvas(this.q<HTMLCanvasElement>('#canvas-ecg'));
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
      this.onUserAction({ type: 'START_CASE', demoMode: false });
    });

    this.q('#btn-watch-demo').addEventListener('click', () => {
      this.onUnlockAudio();
      this.onUserAction({ type: 'START_CASE', demoMode: true });
    });

    this.hudViewBtn.addEventListener('click', () => this.onUserAction({ type: 'TOGGLE_VIEW' }));
    this.hudSpeedBtn.addEventListener('click', () => this.onUserAction({ type: 'CYCLE_SPEED' }));
    this.hudPauseBtn.addEventListener('click', () => {
      const isPaused = this.hudPauseBtn.dataset.paused === 'true';
      this.onUserAction({ type: 'SET_PAUSED', paused: !isPaused });
    });
    this.hudMentorBtn.addEventListener('click', () => this.onUserAction({ type: 'TOGGLE_MENTOR' }));
    this.hudSoundBtn.addEventListener('click', () => {
      this.onUnlockAudio();
      this.onUserAction({ type: 'TOGGLE_SOUND' });
    });
    this.q('#hud-help-btn').addEventListener('click', () =>
      this.onUserAction({ type: 'SET_HELP_OPEN', open: true }),
    );
    this.q('#hud-end-btn').addEventListener('click', () =>
      this.onUserAction({ type: 'END_CASE' }),
    );

    this.q('#btn-resume-pause').addEventListener('click', () =>
      this.onUserAction({ type: 'SET_PAUSED', paused: false }),
    );
    this.q('#btn-restart-pause').addEventListener('click', () =>
      this.onUserAction({ type: 'RESET_CASE', demoMode: false, autoStart: true }),
    );
    this.q('#btn-close-help').addEventListener('click', () =>
      this.onUserAction({ type: 'SET_HELP_OPEN', open: false }),
    );
  }

  /**
   * Per-frame high-FPS canvas update (ECG sweep, PK/PD chart, population chart, colony visualizer).
   * Returns true if an ECG R-wave peak fired on this frame.
   */
  renderFrame(state: SimulationState, realDtSec: number): boolean {
    if (!state.started) return false;
    const rPeak = this.ecgViz.update(
      realDtSec,
      state.physiology.hr,
      state.physiology.sepsisSeverity,
      state.paused,
    );
    if (state.activeView === 'icu') {
      this.pkpdViz.render(state);
      this.popViz.render(state);
    } else {
      this.colonyViz.render(state, realDtSec);
    }
    return rPeak;
  }

  /**
   * Synchronizes DOM panels with current SimulationState.
   */
  syncState(state: SimulationState): void {
    this.startScreenEl.classList.toggle('hidden', state.started);
    this.consoleShellEl.classList.toggle('hidden', !state.started);
    if (!state.started) return;

    const stageEval = getStageEvaluation(state);
    const speedLabel = SIMULATION_CONFIG.speedLabels[state.speedIndex] ?? '2×';

    // Top HUD
    this.hudClockEl.textContent = formatClock(state.simTimeH);
    this.hudDemoBadgeEl.classList.toggle('hidden', !state.demoMode);
    this.hudViewBtn.textContent =
      state.activeView === 'icu' ? 'View: ICU Console' : 'View: Microbiology';
    this.hudSpeedBtn.textContent = `Speed: ${speedLabel}`;
    this.hudPauseBtn.textContent = state.paused ? 'Resume' : 'Pause';
    this.hudPauseBtn.dataset.paused = String(state.paused);
    this.hudPauseBtn.classList.toggle('active', state.paused);
    this.hudMentorBtn.classList.toggle('active', state.mentorOpen);
    this.hudSoundBtn.textContent = state.soundEnabled ? 'Sound: On' : 'Sound: Off';
    this.hudSoundBtn.classList.toggle('active', state.soundEnabled);
    const endBtn = this.q<HTMLButtonElement>('#hud-end-btn');
    endBtn.textContent = state.caseEnded ? 'View Debrief' : 'End Case';
    endBtn.classList.toggle('btn-danger', !state.caseEnded);
    endBtn.classList.toggle('active', state.caseEnded);

    // Alarm Strip
    this.alarmStripEl.classList.toggle('hidden', !state.physiology.alarmActive);
    if (state.physiology.alarmReason) {
      this.alarmTextEl.textContent = `ALARM · ${state.physiology.alarmReason}`;
    }

    // Bedside Vitals Tiles
    this.renderVitals(state);

    // Dual view switching
    this.icuViewEl.classList.toggle('hidden', state.activeView !== 'icu');
    this.microViewEl.classList.toggle('hidden', state.activeView !== 'micro');

    // Live chart badges
    const activeDrug = state.regimen ? ANTIBIOTICS[state.regimen.drugId] : null;
    const zone = classifyMswZone(state.pk.plasmaMgL, activeDrug);
    this.pkpdBadgeEl.textContent = activeDrug
      ? `${activeDrug.shortName}: ${state.pk.plasmaMgL.toFixed(2)} mg/L (${zone.replace('_', ' ').toUpperCase()})`
      : 'No Active Drug';
    const totalBurden = getTotalBurden(state.population);
    this.popBadgeEl.textContent =
      totalBurden < 1 ? 'Total: Eradicated' : `Total: ${totalBurden.toExponential(2)} CFU/mL`;

    // Left Column
    this.renderStages(state, stageEval);
    this.renderRegimenCard(state);
    this.renderEvents(state);

    // Microbiology Antibiogram Box (when in micro view)
    if (state.activeView === 'micro') {
      const report = evaluateLabReport(state.lab, state.simTimeH);
      const microKey = `${report.culturesDrawn}-${report.gramStainReady}-${report.speciesIdReady}-${report.astReady}-${Math.floor(state.simTimeH)}`;
      if (microKey !== this.lastMicroAstKey) {
        this.lastMicroAstKey = microKey;
        this.renderMicroAstBox(state);
      }
    }

    // Right Column visibility (show if mentor open OR a drawer is open)
    const showRightCol = state.mentorOpen || state.activeDrawer !== 'none';
    this.workspaceGridEl.classList.toggle('mentor-collapsed', !showRightCol);
    this.rightColEl.classList.toggle('hidden', !showRightCol);
    this.mentorPanelEl.classList.toggle('hidden', !state.mentorOpen);
    this.renderMentor(state, stageEval);
    this.renderDrawer(state);

    // Feedback bar
    if (state.feedback) {
      this.feedbackBarEl.className = `feedback-bar ${state.feedback.tone}`;
      this.feedbackBarEl.innerHTML = `
        <span>${escapeHtml(state.feedback.text)}</span>
        <span class="mono" style="font-size:11px;opacity:0.8;">t = ${state.feedback.atSimH.toFixed(1)}h</span>
      `;
    }

    // Bottom 1-7 Toolbar
    this.renderToolbar(state, speedLabel);

    // Overlays
    const showPauseOverlay = state.paused && !state.debriefOpen && !state.helpOpen && !state.caseEnded;
    this.pauseModalEl.classList.toggle('hidden', !showPauseOverlay);
    this.helpModalEl.classList.toggle('hidden', !state.helpOpen);
    this.debriefModalEl.classList.toggle('hidden', !state.debriefOpen);

    if (state.debriefOpen && !this.lastDebriefOpen) {
      this.renderDebrief(state);
    }
    this.lastDebriefOpen = state.debriefOpen;
  }

  private renderVitals(state: SimulationState): void {
    const p = state.physiology;
    const tile = (
      label: string,
      unit: string,
      value: string,
      colorClass: string,
      severity: '' | 'warn' | 'danger' = '',
    ): string => `
      <div class="vital-tile ${severity}">
        <div class="vital-label"><span>${label}</span><span>${unit}</span></div>
        <div class="vital-value ${colorClass}">${value}</div>
      </div>
    `;

    this.vitalsContainerEl.innerHTML = [
      tile('HR', 'bpm', String(Math.round(p.hr)), p.hr > 110 ? 'vital-amber' : 'vital-green', p.hr > 125 ? 'warn' : ''),
      tile(
        'MAP',
        'mmHg',
        String(Math.round(p.map)),
        p.map < 60 ? 'vital-red' : p.map < 68 ? 'vital-amber' : 'vital-green',
        p.map < 60 ? 'danger' : p.map < 68 ? 'warn' : '',
      ),
      tile(
        'TEMP',
        '°C',
        p.tempC.toFixed(1),
        p.tempC >= 38.5 ? 'vital-amber' : 'vital-cyan',
        p.tempC >= 39.2 ? 'warn' : '',
      ),
      tile('SpO2', '%', String(Math.round(p.spo2)), p.spo2 < 92 ? 'vital-amber' : 'vital-cyan'),
      tile(
        'LACTATE',
        'mmol',
        p.lactate.toFixed(1),
        p.lactate >= 4.0 ? 'vital-red' : p.lactate >= 2.0 ? 'vital-amber' : 'vital-green',
        p.lactate >= 4.0 ? 'danger' : p.lactate >= 2.5 ? 'warn' : '',
      ),
      tile('WBC', '×10⁹', p.wbc.toFixed(1), p.wbc > 12 ? 'vital-amber' : 'vital-cyan'),
      tile(
        'CrCl',
        'mL/m',
        String(Math.round(p.crCl)),
        p.crCl < 32 ? 'vital-red' : p.crCl < 50 ? 'vital-amber' : 'vital-cyan',
        p.crCl < 32 ? 'danger' : p.crCl < 48 ? 'warn' : '',
      ),
      tile(
        'FLORA',
        'idx',
        `${Math.round(p.microbiomeIndex)}%`,
        p.microbiomeIndex < 40 ? 'vital-red' : p.microbiomeIndex < 68 ? 'vital-amber' : 'vital-green',
        p.microbiomeIndex < 40 ? 'danger' : p.microbiomeIndex < 60 ? 'warn' : '',
      ),
    ].join('');
  }

  private renderStages(
    state: SimulationState,
    stageEval: ReturnType<typeof getStageEvaluation>,
  ): void {
    const shouldFlashId =
      state.lastStageCompletedId !== null && state.lastStageCompletedId !== this.lastFlashedStageId
        ? state.lastStageCompletedId
        : null;
    if (shouldFlashId !== null) {
      this.lastFlashedStageId = shouldFlashId;
    }

    this.stageListEl.innerHTML = stageEval.stages
      .map((s) => {
        const isCurrent = !stageEval.allCompleted && s.id === stageEval.currentStageId;
        const cls = [
          'stage-item',
          s.completed ? 'done' : '',
          isCurrent ? 'current' : '',
          s.id === shouldFlashId ? 'flash' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const mark = s.completed ? '✓' : isCurrent ? '▸' : String(s.id);
        const timeStr = s.completedAtH !== null ? `${s.completedAtH.toFixed(0)}h` : '';
        return `
          <div class="${cls}">
            <span><strong>${mark}</strong> ${escapeHtml(s.shortTitle)}</span>
            <span class="stage-time">${timeStr}</span>
          </div>
        `;
      })
      .join('');
  }

  private renderRegimenCard(state: SimulationState): void {
    if (!state.regimen) {
      this.regimenCardEl.innerHTML = `
        <div class="regimen-name" style="color:var(--text-muted);">No Active Antimicrobial</div>
        <div class="regimen-meta">Press 2 (Order / Switch Abx) to prescribe</div>
      `;
      return;
    }
    const drug = ANTIBIOTICS[state.regimen.drugId];
    const tHalf = computeEffectiveHalfLife(drug, state.physiology.crCl);
    this.regimenCardEl.innerHTML = `
      <div class="regimen-name">${escapeHtml(drug.name)}</div>
      <div class="regimen-meta">${state.regimen.doseMg} mg ${drug.route} q${state.regimen.intervalH}h · t½ ${tHalf.toFixed(1)}h</div>
      <div class="regimen-meta">MIC ${drug.micMgL} · MPC ${drug.mpcMgL} · C(t) ${state.pk.plasmaMgL.toFixed(2)} mg/L</div>
    `;
  }

  private renderEvents(state: SimulationState): void {
    const latest = [...state.events].reverse().slice(0, 10);
    this.eventLogEl.innerHTML = latest
      .map(
        (ev) => `
        <div class="event-row ${ev.tone}">
          <span class="event-time">${ev.atSimH.toFixed(0)}h</span>
          <span>${escapeHtml(ev.text)}</span>
        </div>
      `,
      )
      .join('');
  }

  private renderMentor(
    state: SimulationState,
    stageEval: ReturnType<typeof getStageEvaluation>,
  ): void {
    const activeStage =
      stageEval.stages.find((s) => s.id === stageEval.currentStageId) ?? stageEval.stages[5]!;

    this.mentorPanelEl.innerHTML = `
      <div class="panel-header">
        <h2 class="panel-title">Clinical Mentor</h2>
        <span class="mono" style="font-size:11px;color:var(--signal-cyan);">${stageEval.progressPercent}%</span>
      </div>
      <div class="mentor-progress">
        <div class="mentor-progress-fill" style="width:${stageEval.progressPercent}%;"></div>
      </div>
      ${
        state.demoMode && state.demoNarration
          ? `<div class="mentor-demo-note"><strong>DEMO:</strong> ${escapeHtml(state.demoNarration)}</div>`
          : ''
      }
      <div class="mentor-step-title">${escapeHtml(activeStage.title)}</div>
      <p class="mentor-goal">${escapeHtml(activeStage.goal)}</p>
      <div class="subtask-list">
        ${activeStage.subTasks
          .map(
            (t) => `
          <div class="subtask-row ${t.done ? 'done' : ''}">
            <span>${t.done ? '☑' : '☐'}</span>
            <span>${escapeHtml(t.label)}</span>
          </div>
        `,
          )
          .join('')}
      </div>
      <div class="mentor-hint">${escapeHtml(stageEval.mentorHint)}</div>
      <button id="btn-why-step" class="why-toggle" type="button">
        ${this.whyOpen ? 'Hide "Why this step?"' : 'Why this step?'}
      </button>
      ${this.whyOpen ? `<div class="why-note">${escapeHtml(activeStage.whyNote)}</div>` : ''}
    `;

    this.mentorPanelEl.querySelector('#btn-why-step')?.addEventListener('click', () => {
      this.whyOpen = !this.whyOpen;
      this.renderMentor(state, stageEval);
    });
  }

  private renderDrawer(state: SimulationState): void {
    if (state.activeDrawer === 'none') {
      this.drawerPanelEl.classList.add('hidden');
      this.lastDrawerKey = 'none';
      return;
    }

    const report = evaluateLabReport(state.lab, state.simTimeH);
    const stable = isStableForOralSwitch(state.physiology, state.population);
    const drawerKey = [
      state.activeDrawer,
      this.selectedDrugId,
      this.selectedDoseMg,
      this.selectedIntervalH,
      Math.round(state.physiology.crCl),
      report.gramStainReady,
      report.speciesIdReady,
      report.astReady,
      state.flags.gramStainReviewed,
      state.flags.astReviewed,
      state.flags.renalAuditCompleted,
      state.flags.switchedToPo,
      state.flags.dischargePlanLocked,
      stable,
      state.regimen?.drugId ?? 'none',
      state.regimen?.doseMg ?? 0,
      state.regimen?.intervalH ?? 0,
    ].join('|');

    this.drawerPanelEl.classList.remove('hidden');
    if (drawerKey === this.lastDrawerKey) return;
    this.lastDrawerKey = drawerKey;

    if (state.activeDrawer === 'order_abx') {
      this.renderOrderDrawer(state);
    } else if (state.activeDrawer === 'labs') {
      this.renderLabsDrawer(state);
    } else if (state.activeDrawer === 'pkpd_audit') {
      this.renderAuditDrawer(state);
    } else if (state.activeDrawer === 'oral_switch') {
      this.renderOralSwitchDrawer(state);
    }
  }

  private renderOrderDrawer(state: SimulationState): void {
    const drug = ANTIBIOTICS[this.selectedDrugId];
    const pred = estimateSteadyStatePeakTrough(
      drug,
      this.selectedDoseMg,
      this.selectedIntervalH,
      state.physiology.crCl,
    );
    const troughOk = drug.activeAgainstPathogen && pred.troughMgL >= drug.mpcMgL;
    const toxWarn = pred.peakMgL >= drug.toxicityMgL;

    this.drawerPanelEl.innerHTML = `
      <div class="panel-header">
        <h2 class="panel-title">Order / Switch Antimicrobial</h2>
        <button id="btn-close-drawer" class="hud-btn" type="button">×</button>
      </div>
      <div class="drug-choice-list">
        ${ANTIBIOTIC_LIST.map(
          (d) => `
          <button
            type="button"
            class="drug-choice ${d.id === this.selectedDrugId ? 'selected' : ''}"
            data-drug-id="${d.id}"
          >
            <div>
              <div style="font-weight:600;font-size:12.5px;">${escapeHtml(d.name)}</div>
              <div style="font-size:11px;color:var(--text-muted);">${escapeHtml(d.classLabel)}</div>
            </div>
            <span class="mono" style="font-size:11px;color:var(--signal-cyan);">${d.route}</span>
          </button>
        `,
        ).join('')}
      </div>

      <div style="font-size:11px;color:var(--text-muted);" class="mono">DOSE (mg)</div>
      <div class="chip-row">
        ${drug.doseOptionsMg
          .map(
            (dose) => `
          <button type="button" class="chip-btn ${dose === this.selectedDoseMg ? 'selected' : ''}" data-dose="${dose}">
            ${dose} mg
          </button>
        `,
          )
          .join('')}
      </div>

      <div style="font-size:11px;color:var(--text-muted);" class="mono">INTERVAL</div>
      <div class="chip-row">
        ${drug.intervalOptionsH
          .map(
            (intH) => `
          <button type="button" class="chip-btn ${intH === this.selectedIntervalH ? 'selected' : ''}" data-interval="${intH}">
            q${intH}h
          </button>
        `,
          )
          .join('')}
      </div>

      <div class="audit-kv">
        <div class="audit-cell">
          <span class="k">EST. PEAK (TOX ${drug.toxicityMgL})</span>
          <span class="v ${toxWarn ? 'vital-red' : 'vital-cyan'}">${pred.peakMgL.toFixed(1)} mg/L</span>
        </div>
        <div class="audit-cell">
          <span class="k">EST. TROUGH (MPC ${drug.mpcMgL})</span>
          <span class="v ${troughOk ? 'vital-green' : 'vital-amber'}">${pred.troughMgL.toFixed(2)} mg/L</span>
        </div>
      </div>

      <p style="font-size:11.5px;color:var(--text-secondary);margin:0 0 10px;">
        ${escapeHtml(drug.teachingSummary)}
      </p>

      <div style="display:flex;gap:8px;">
        <button id="btn-apply-regimen" class="btn-primary" style="flex:1;padding:8px 12px;font-size:12.5px;" type="button">
          Administer ${escapeHtml(drug.shortName)}
        </button>
        ${
          state.regimen
            ? '<button id="btn-stop-regimen" class="btn-danger" style="padding:8px 10px;font-size:12px;" type="button">Stop</button>'
            : ''
        }
      </div>
    `;

    this.drawerPanelEl.querySelector('#btn-close-drawer')?.addEventListener('click', () => {
      this.onUserAction({ type: 'SET_DRAWER', drawer: 'none' });
    });

    this.drawerPanelEl.querySelectorAll<HTMLButtonElement>('[data-drug-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.drugId as AntibioticId;
        this.selectedDrugId = id;
        this.selectedDoseMg = ANTIBIOTICS[id].defaultDoseMg;
        this.selectedIntervalH = ANTIBIOTICS[id].defaultIntervalH;
        this.lastDrawerKey = '';
        this.renderDrawer(state);
      });
    });

    this.drawerPanelEl.querySelectorAll<HTMLButtonElement>('[data-dose]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedDoseMg = Number(btn.dataset.dose);
        this.lastDrawerKey = '';
        this.renderDrawer(state);
      });
    });

    this.drawerPanelEl.querySelectorAll<HTMLButtonElement>('[data-interval]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedIntervalH = Number(btn.dataset.interval);
        this.lastDrawerKey = '';
        this.renderDrawer(state);
      });
    });

    this.drawerPanelEl.querySelector('#btn-apply-regimen')?.addEventListener('click', () => {
      this.onUserAction({
        type: 'ORDER_ANTIBIOTIC',
        drugId: this.selectedDrugId,
        doseMg: this.selectedDoseMg,
        intervalH: this.selectedIntervalH,
      });
    });

    this.drawerPanelEl.querySelector('#btn-stop-regimen')?.addEventListener('click', () => {
      this.onUserAction({ type: 'STOP_ANTIBIOTIC' });
    });
  }

  private renderLabsDrawer(state: SimulationState): void {
    const report = evaluateLabReport(state.lab, state.simTimeH);
    this.drawerPanelEl.innerHTML = `
      <div class="panel-header">
        <h2 class="panel-title">Microbiology Lab &amp; AST Report</h2>
        <button id="btn-close-drawer" class="hud-btn" type="button">×</button>
      </div>
      <div class="audit-cell" style="margin-bottom:8px;">
        <span class="k">12h PRELIMINARY GRAM STAIN</span>
        <span class="v" style="font-size:12px;font-weight:500;">${escapeHtml(report.gramStainText)}</span>
      </div>
      <div class="audit-cell" style="margin-bottom:8px;">
        <span class="k">22h RAPID SPECIES ID</span>
        <span class="v" style="font-size:12px;font-weight:500;">${escapeHtml(report.speciesIdText)}</span>
      </div>
      ${
        report.astReady
          ? `
          <table class="ast-table">
            <thead>
              <tr><th>Agent</th><th>MIC</th><th>AST</th></tr>
            </thead>
            <tbody>
              ${report.astRows
                .map(
                  (r) => `
                <tr>
                  <td>${escapeHtml(r.drugName)}</td>
                  <td class="mono">${r.micMgL}</td>
                  <td><span class="ast-badge ast-${r.interpretation}">${r.interpretation}</span></td>
                </tr>
              `,
                )
                .join('')}
            </tbody>
          </table>
        `
          : `<p style="font-size:12px;color:var(--text-muted);margin:6px 0 10px;">Quantitative AST/MIC panel incubating (~${Math.ceil(report.astEtaH)}h left).</p>`
      }
      <div style="display:flex;gap:8px;margin-top:10px;">
        <button id="btn-mark-labs-reviewed" class="btn-primary" style="flex:1;padding:8px 12px;font-size:12.5px;" type="button" ${
          !report.gramStainReady ? 'disabled' : ''
        }>
          ${report.astReady ? 'Log AST / MIC Review' : 'Log Gram Stain Review'}
        </button>
      </div>
    `;

    this.drawerPanelEl.querySelector('#btn-close-drawer')?.addEventListener('click', () => {
      this.onUserAction({ type: 'SET_DRAWER', drawer: 'none' });
    });
    this.drawerPanelEl.querySelector('#btn-mark-labs-reviewed')?.addEventListener('click', () => {
      this.onUserAction({ type: 'REVIEW_LABS' });
    });
  }

  private renderAuditDrawer(state: SimulationState): void {
    const audit = runPkPdAudit(state.regimen, state.pk.plasmaMgL, state.physiology.crCl);
    this.drawerPanelEl.innerHTML = `
      <div class="panel-header">
        <h2 class="panel-title">PK/PD &amp; Renal Trough Audit</h2>
        <button id="btn-close-drawer" class="hud-btn" type="button">×</button>
      </div>
      <div class="audit-kv">
        <div class="audit-cell"><span class="k">CURRENT CrCl</span><span class="v vital-cyan">${Math.round(state.physiology.crCl)} mL/min</span></div>
        <div class="audit-cell"><span class="k">EFFECTIVE t½</span><span class="v">${audit.halfLifeH.toFixed(1)} h</span></div>
        <div class="audit-cell"><span class="k">STEADY PEAK</span><span class="v">${audit.estimatedPeakMgL.toFixed(1)} mg/L</span></div>
        <div class="audit-cell"><span class="k">STEADY TROUGH</span><span class="v">${audit.estimatedTroughMgL.toFixed(2)} mg/L</span></div>
        <div class="audit-cell"><span class="k">MSW ZONE</span><span class="v">${audit.mswZone.replace('_', ' ').toUpperCase()}</span></div>
        <div class="audit-cell"><span class="k">TOXICITY RISK</span><span class="v ${audit.toxicityRisk === 'high' ? 'vital-red' : audit.toxicityRisk === 'moderate' ? 'vital-amber' : 'vital-green'}">${audit.toxicityRisk.toUpperCase()}</span></div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin:0 0 10px;">${escapeHtml(audit.recommendation)}</p>
      <button id="btn-log-pkpd-audit" class="btn-primary" style="width:100%;padding:8px 12px;font-size:12.5px;" type="button">
        Confirm &amp; Log PK/PD Renal Audit
      </button>
    `;

    this.drawerPanelEl.querySelector('#btn-close-drawer')?.addEventListener('click', () => {
      this.onUserAction({ type: 'SET_DRAWER', drawer: 'none' });
    });
    this.drawerPanelEl.querySelector('#btn-log-pkpd-audit')?.addEventListener('click', () => {
      this.onUserAction({ type: 'RUN_PKPD_AUDIT' });
    });
  }

  private renderOralSwitchDrawer(state: SimulationState): void {
    const p = state.physiology;
    const burden = getTotalBurden(state.population);
    const checks = [
      { label: `Temp ≤ ${PHYSIOLOGY_CONFIG.poSwitchMaxTempC} °C (${p.tempC.toFixed(1)} °C)`, ok: p.tempC <= PHYSIOLOGY_CONFIG.poSwitchMaxTempC },
      { label: `MAP ≥ ${PHYSIOLOGY_CONFIG.poSwitchMinMap} mmHg (${Math.round(p.map)})`, ok: p.map >= PHYSIOLOGY_CONFIG.poSwitchMinMap },
      { label: `Lactate ≤ ${PHYSIOLOGY_CONFIG.poSwitchMaxLactate} mmol/L (${p.lactate.toFixed(1)})`, ok: p.lactate <= PHYSIOLOGY_CONFIG.poSwitchMaxLactate },
      { label: `Burden ≤ 5.0×10³ (${burden < 1 ? '0' : burden.toExponential(1)})`, ok: burden <= PHYSIOLOGY_CONFIG.poSwitchMaxBurdenCfu },
    ];
    const allStable = checks.every((c) => c.ok);

    this.drawerPanelEl.innerHTML = `
      <div class="panel-header">
        <h2 class="panel-title">IV → PO Step-Down &amp; Lock</h2>
        <button id="btn-close-drawer" class="hud-btn" type="button">×</button>
      </div>
      <div class="subtask-list">
        ${checks
          .map(
            (c) => `
          <div class="subtask-row ${c.ok ? 'done' : ''}">
            <span>${c.ok ? '☑' : '☐'}</span>
            <span class="mono" style="font-size:11.5px;">${escapeHtml(c.label)}</span>
          </div>
        `,
          )
          .join('')}
      </div>
      <p style="font-size:11.5px;color:var(--text-secondary);margin:0 0 10px;">
        Current CrCl is <strong>${Math.round(p.crCl)} mL/min</strong>. Renally adjusted oral step-down: <strong>Ciprofloxacin 250 mg PO q12h</strong>.
      </p>
      <div style="display:flex;flex-direction:column;gap:8px;">
        <button id="btn-prescribe-cipro-po" class="btn-primary" style="padding:8px 12px;font-size:12.5px;" type="button" ${
          !allStable && !state.flags.switchedToPo ? '' : ''
        }>
          ${state.flags.switchedToPo ? '✓ Ciprofloxacin 250 mg PO Active' : 'Switch to Ciprofloxacin 250 mg PO q12h'}
        </button>
        <button id="btn-lock-discharge" class="btn-secondary" style="padding:8px 12px;font-size:12.5px;" type="button" ${
          !state.flags.switchedToPo ? 'disabled' : ''
        }>
          Lock 7-Day Stewardship Discharge Plan
        </button>
      </div>
    `;

    this.drawerPanelEl.querySelector('#btn-close-drawer')?.addEventListener('click', () => {
      this.onUserAction({ type: 'SET_DRAWER', drawer: 'none' });
    });
    this.drawerPanelEl.querySelector('#btn-prescribe-cipro-po')?.addEventListener('click', () => {
      this.onUserAction({
        type: 'ORDER_ANTIBIOTIC',
        drugId: 'ciprofloxacin',
        doseMg: 250,
        intervalH: 12,
      });
    });
    this.drawerPanelEl.querySelector('#btn-lock-discharge')?.addEventListener('click', () => {
      this.onUserAction({ type: 'LOCK_DISCHARGE_PLAN' });
    });
  }

  private renderMicroAstBox(state: SimulationState): void {
    const report = evaluateLabReport(state.lab, state.simTimeH);
    this.microAstBoxEl.innerHTML = `
      <div class="audit-cell" style="margin-bottom:8px;">
        <span class="k">BLOOD CULTURE GRAM STAIN (12h)</span>
        <span class="v" style="font-size:12.5px;font-weight:500;">${escapeHtml(report.gramStainText)}</span>
      </div>
      <div class="audit-cell" style="margin-bottom:10px;">
        <span class="k">MALDI-TOF SPECIES IDENTIFICATION (22h)</span>
        <span class="v" style="font-size:12.5px;font-weight:500;">${escapeHtml(report.speciesIdText)}</span>
      </div>
      ${
        report.astReady
          ? `
          <table class="ast-table">
            <thead>
              <tr><th>Antimicrobial</th><th>Route</th><th>MIC</th><th>MPC</th><th>AST</th><th>Stewardship Note</th></tr>
            </thead>
            <tbody>
              ${report.astRows
                .map(
                  (r) => `
                <tr>
                  <td><strong>${escapeHtml(r.drugName)}</strong></td>
                  <td class="mono">${r.route}</td>
                  <td class="mono">${r.micMgL}</td>
                  <td class="mono">${r.mpcMgL}</td>
                  <td><span class="ast-badge ast-${r.interpretation}">${r.interpretation}</span></td>
                  <td style="color:var(--text-secondary);font-size:11.5px;">${escapeHtml(r.note)}</td>
                </tr>
              `,
                )
                .join('')}
            </tbody>
          </table>
        `
          : `<p style="font-size:12.5px;color:var(--text-muted);">
              ${
                report.culturesDrawn
                  ? `Quantitative AST / MIC broth microdilution in progress (~${Math.ceil(report.astEtaH)}h remaining).`
                  : 'No blood cultures submitted yet. Press 1 (Blood Cultures) to start incubation.'
              }
            </p>`
      }
    `;
  }

  private renderToolbar(state: SimulationState, speedLabel: string): void {
    const tools = evaluateToolAvailability(
      state.simTimeH,
      state.lab,
      state.regimen,
      state.population,
      state.physiology,
      state.flags,
      speedLabel,
      state.activeView,
    );

    this.toolbarEl.innerHTML = tools
      .map((t) => {
        const isActive =
          (t.id === 'order_abx' && state.activeDrawer === 'order_abx') ||
          (t.id === 'labs' && state.activeDrawer === 'labs') ||
          (t.id === 'pkpd_audit' && state.activeDrawer === 'pkpd_audit') ||
          (t.id === 'oral_switch' && state.activeDrawer === 'oral_switch') ||
          (t.id === 'toggle_view' && state.activeView === 'micro');

        const titleAttr = t.lockReason ?? `${t.label} (Key ${t.key})`;
        return `
          <button
            id="tool-${t.id}"
            type="button"
            class="tool-btn ${isActive ? 'active' : ''}"
            data-tool-id="${t.id}"
            title="${escapeHtml(titleAttr)}"
            ${!t.unlocked ? 'disabled' : ''}
          >
            <div class="tool-btn-top">
              <span class="tool-key">${t.key}</span>
              ${t.badge ? `<span class="tool-badge">${escapeHtml(t.badge)}</span>` : ''}
            </div>
            <span class="tool-label">${escapeHtml(t.label)}</span>
          </button>
        `;
      })
      .join('');

    this.toolbarEl.querySelectorAll<HTMLButtonElement>('[data-tool-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.triggerTool(btn.dataset.toolId as ToolId);
      });
    });
  }

  triggerTool(toolId: ToolId): void {
    switch (toolId) {
      case 'cultures':
        this.onUserAction({ type: 'DRAW_CULTURES' });
        break;
      case 'order_abx':
        this.onUserAction({ type: 'SET_DRAWER', drawer: 'order_abx' });
        break;
      case 'labs':
        this.onUserAction({ type: 'SET_DRAWER', drawer: 'labs' });
        break;
      case 'pkpd_audit':
        this.onUserAction({ type: 'SET_DRAWER', drawer: 'pkpd_audit' });
        break;
      case 'oral_switch':
        this.onUserAction({ type: 'SET_DRAWER', drawer: 'oral_switch' });
        break;
      case 'speed':
        this.onUserAction({ type: 'CYCLE_SPEED' });
        break;
      case 'toggle_view':
        this.onUserAction({ type: 'TOGGLE_VIEW' });
        break;
    }
  }

  private renderDebrief(state: SimulationState): void {
    const debrief = getDebriefResult(state);
    const gradeClass = debrief.grade.startsWith('Needs') ? 'grade-Needs' : `grade-${debrief.grade}`;
    const card = this.q('#debrief-card');

    card.innerHTML = `
      <div class="debrief-head">
        <div>
          <div class="start-kicker">Clinical Stewardship Debrief · ${state.simTimeH.toFixed(1)}h simulated</div>
          <h2 style="margin:2px 0 6px;font-size:22px;">${escapeHtml(debrief.headline)}</h2>
          <span class="grade-tag ${gradeClass}">${escapeHtml(debrief.grade)}</span>
        </div>
        <div class="score-circle">
          <span class="score-num">${debrief.score}</span>
          <span style="color:var(--text-muted);font-size:14px;">/ 100</span>
        </div>
      </div>

      <div class="debrief-items">
        ${debrief.items
          .map(
            (item) => `
          <div class="debrief-row ${item.status}">
            <div class="debrief-row-top">
              <span class="debrief-row-title">${escapeHtml(item.label)}</span>
              <span class="debrief-row-val">${escapeHtml(item.value)} · ${item.points}/${item.maxPoints}</span>
            </div>
            <p class="debrief-teaching">${escapeHtml(item.teachingPoint)}</p>
          </div>
        `,
          )
          .join('')}
      </div>

      <div class="start-actions">
        <button id="btn-debrief-explore" class="btn-secondary" type="button">Keep Exploring</button>
        <button id="btn-debrief-new" class="btn-primary" type="button">New Case</button>
        <button id="btn-debrief-demo" class="btn-secondary" type="button">Run Autopilot Demo</button>
      </div>
    `;

    card.querySelector('#btn-debrief-explore')?.addEventListener('click', () => {
      this.onUserAction({ type: 'KEEP_EXPLORING' });
    });
    card.querySelector('#btn-debrief-new')?.addEventListener('click', () => {
      this.onUserAction({ type: 'RESET_CASE', demoMode: false, autoStart: true });
    });
    card.querySelector('#btn-debrief-demo')?.addEventListener('click', () => {
      this.onUserAction({ type: 'RESET_CASE', demoMode: true, autoStart: true });
    });
  }
}
