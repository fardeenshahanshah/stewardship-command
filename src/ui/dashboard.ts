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
  type CaseEndReason,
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
  const day = Math.min(5, Math.floor(simTimeH / 24) + 1);
  const hourInDay = Math.floor(simTimeH % 24);
  return `Day ${day} of 5  ·  ${String(hourInDay).padStart(2, '0')}:00`;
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

function describeEndReason(reason: CaseEndReason): { cls: string; text: string } {
  switch (reason) {
    case 'completed_all_steps':
      return {
        cls: 'ok',
        text: 'Case Complete: You finished all 6 stewardship steps and locked the 7-day oral finish plan.',
      };
    case 'septic_shock':
      return {
        cls: 'danger',
        text: 'Case Ended Early — Critical Septic Shock: Blood pressure stayed critically low and lactate stayed dangerously high for 24+ hours.',
      };
    case 'time_limit':
      return {
        cls: 'warn',
        text: 'Case Ended — 5-Day Hospital Horizon Reached (120 hours simulated).',
      };
    case 'manual_end':
      return {
        cls: 'warn',
        text: 'Case Ended Manually: Review your performance so far or restart to play through all 6 steps.',
      };
    case 'none':
      return {
        cls: '',
        text: 'Simulation Summary',
      };
  }
}

function renderModelReferencesHtml(): string {
  return `
    <div class="about-shell">
      <div class="disclaimer-banner" style="margin:0;">
        <strong>Educational Simulation Only:</strong> ${escapeHtml(PATIENT_VIGNETTE.disclaimer)}
      </div>

      <article class="about-card">
        <h2>Plain-English Glossary (Key Terms Explained)</h2>
        <p>New to hospital antibiotic terms? Here is what every abbreviation in this simulator means in everyday language:</p>
        <div class="glossary-grid">
          <div class="model-box">
            <h3>MIC (Minimum Effective Level)</h3>
            <p><strong>Minimum Inhibitory Concentration.</strong> The lowest blood level of an antibiotic needed to stop <em>normal</em> bacteria from multiplying.</p>
          </div>
          <div class="model-box">
            <h3>MPC (Safe Target Against Superbugs)</h3>
            <p><strong>Mutant Prevention Concentration.</strong> A higher drug level needed to also stop tougher, first-step drug-resistant mutants from surviving.</p>
          </div>
          <div class="model-box">
            <h3>Superbug Danger Zone (MSW)</h3>
            <p><strong>Mutant Selection Window.</strong> The amber zone between MIC and MPC. Here, the drug kills normal bacteria but leaves resistant mutants alive to take over.</p>
          </div>
          <div class="model-box">
            <h3>CFU/mL (Bacteria Count)</h3>
            <p><strong>Colony-Forming Units per milliliter.</strong> How many live bacteria are in a tiny drop of fluid—shown on a power-of-10 scale (10⁶ = 1 million; below 10² = cleared).</p>
          </div>
          <div class="model-box">
            <h3>Hiding Bacteria (Persisters)</h3>
            <p>A small group of bacteria that go temporarily "asleep." Because antibiotics mainly kill dividing cells, persisters clear more slowly and create a second, flatter drop on the chart.</p>
          </div>
          <div class="model-box">
            <h3>CrCl (Kidney Filtration Speed)</h3>
            <p><strong>Creatinine Clearance (mL/min).</strong> Measures how fast the kidneys filter waste and antibiotics out of the blood. Below 50 mL/min, many drugs build up unless doses are adjusted.</p>
          </div>
          <div class="model-box">
            <h3>Gram Stain &amp; Sensitivity Report (AST)</h3>
            <p><strong>Gram Stain (12h)</strong> gives an early clue about the bacteria family. The <strong>Sensitivity Report (34h)</strong> tests which exact antibiotics kill the infection so you can switch to a gentler targeted drug.</p>
          </div>
          <div class="model-box">
            <h3>Gut Microbiome &amp; C. diff Risk</h3>
            <p>Wide-net antibiotics wipe out helpful gut bacteria alongside bad ones. Losing healthy gut flora opens the door for <em>Clostridioides difficile</em> (C. diff), a dangerous gut infection.</p>
          </div>
        </div>
      </article>

      <article class="about-card">
        <h2>How the Simulator Works (4 Simple Steps)</h2>
        <p>Every chart and meter updates live from simple mathematical rules every 3 simulated minutes (0.05 hours)—nothing is pre-recorded:</p>
        <div class="model-grid">
          <div class="model-box">
            <h3>1. How Drug Levels Rise &amp; Fall</h3>
            <p>Each IV dose raises blood drug levels over 30–60 minutes; oral pills absorb smoothly from the stomach. Between doses, drug levels fall faster when kidneys are healthy and slower when kidney filtration (CrCl) dips.</p>
          </div>
          <div class="model-box">
            <h3>2. How Strongly the Drug Kills</h3>
            <p>Above the green <strong>MIC</strong> line, normal bacteria die rapidly. Above the amber <strong>MPC</strong> line, resistant mutants are blocked too. Above the red <strong>Safety Limit</strong>, drug build-up stresses the kidneys.</p>
          </div>
          <div class="model-box">
            <h3>3. How 3 Bacteria Groups Compete</h3>
            <p>Normal bacteria grow fastest, hiding persisters wake up slowly, and resistant mutants grow slightly slower—unless the drug sits in the amber Danger Zone and clears out their normal competitors.</p>
          </div>
          <div class="model-box">
            <h3>4. How Patient Health Reacts</h3>
            <p>High bacteria counts push fever up, drop blood pressure (septic shock risk), and raise lactate. Clearing the infection reverses those vitals, while narrower antibiotics let healthy gut flora recover.</p>
          </div>
        </div>

        <details class="math-details">
          <summary>Optional: View the underlying mathematical equations</summary>
          <div class="formula-list">
            <code class="formula-pill">Kidney-scaled drug clearance:  k_e(CrCl) = (ln 2 / t½) · [(1 - f_r) + f_r · (CrCl / 90)]</code>
            <code class="formula-pill">Hill / Emax kill rate:         Kill(C, m) = E_max · (C / m)^2.2 / [(C / m)^2.2 + 1]</code>
            <code class="formula-pill">Resistant mutant ODE (RK4):    dR/dt = r_R · (1 - N/K) · R + μ(C) · S - (Kill_R + Immune) · R</code>
            <code class="formula-pill">Sepsis severity mapping:       Severity = clamp((log₁₀(S + P + R) - 2.0) / 6.3, 0, 1)</code>
          </div>
        </details>
      </article>

      <article class="about-card">
        <h2>How This Differs from a Real Hospital</h2>
        <ul class="assumption-list">
          <li><strong>Hospitals measure MIC, not MPC:</strong> The Mutant Selection Window (MIC to MPC) is well documented in lab research, but hospital labs only report MIC. Real bedside dosing uses drug-class targets (like time above MIC or daily AUC/MIC) so doses stay effective without causing toxicity.</li>
          <li><strong>There is no live "% Gut Flora" monitor:</strong> Our 0–100% gut flora meter is a teaching aid inspired by research DNA diversity scores. Real clinicians judge gut risk from antibiotic spectrum, duration, and C. diff stool tests.</li>
          <li><strong>Simplified resistance mechanism:</strong> This model simulates single-step mutations inside one patient. In real hospitals, bacteria also share resistance genes on mobile plasmids.</li>
          <li><strong>Educational mock values:</strong> Drug half-lives, toxicity limits, and exact 12h / 22h / 34h lab times are simplified approximations for clear learning.</li>
        </ul>
      </article>

      <article class="about-card">
        <h2>Scientific &amp; Clinical References</h2>
        <ol class="ref-list">
          <li><strong>Zhao X, Drlica K. (2001)</strong> — <em>Clinical Infectious Diseases</em>: Introduces the Mutant Selection Window (MIC–MPC) concept for limiting resistant mutant growth.</li>
          <li><strong>Drusano GL. (2004)</strong> — <em>Nature Reviews Microbiology</em>: Classic overview of how blood drug curves (PK) interact with bacterial killing (PD).</li>
          <li><strong>Balaban NQ et al. (2019)</strong> — <em>Nature Reviews Microbiology</em>: Consensus framework explaining antibiotic-tolerant dormant persister cells.</li>
          <li><strong>Evans L et al. (2021)</strong> — <em>Surviving Sepsis Campaign Guidelines</em>: Evidence-based standards for blood cultures before antibiotics and rapid sepsis treatment.</li>
          <li><strong>Barlam TF et al. (2016)</strong> — <em>IDSA / SHEA Antimicrobial Stewardship Guidelines</em>: Best practices for narrowing broad therapy and switching stabilized patients from IV to oral pills.</li>
        </ol>
      </article>
    </div>
  `;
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
  private startAboutOpen = false;

  // Strict memoization keys so 60fps animation ticks NEVER destroy clickable DOM elements!
  private lastPillarsKey = '';
  private lastStepDotsKey = '';
  private lastCoachKey = '';
  private lastActionTabsKey = '';
  private lastActionKey = '';
  private lastToastKey = '';
  private lastDebriefOpen = false;
  private lastLabViewKey = '';
  private lastLabAlertId: number | null = null;
  private lastAutoStagePreset = 0;

  // Cached DOM references
  private startScreenEl!: HTMLElement;
  private consoleShellEl!: HTMLElement;
  private clockEl!: HTMLElement;
  private demoPillEl!: HTMLElement;
  private tabSimBtn!: HTMLButtonElement;
  private tabLabBtn!: HTMLButtonElement;
  private tabAboutBtn!: HTMLButtonElement;
  private pauseBtn!: HTMLButtonElement;
  private speedBtn!: HTMLButtonElement;
  private soundBtn!: HTMLButtonElement;
  private endBtn!: HTMLButtonElement;
  private alertBannerEl!: HTMLElement;
  private alertTextEl!: HTMLElement;
  private mainLayoutEl!: HTMLElement;
  private guidePanelEl!: HTMLElement;
  private viewSimEl!: HTMLElement;
  private viewLabEl!: HTMLElement;
  private viewAboutEl!: HTMLElement;
  private pillarsGridEl!: HTMLElement;
  private drugHeaderPillEl!: HTMLElement;
  private burdenHeaderPillEl!: HTMLElement;
  private labTableBoxEl!: HTMLElement;
  private stepDotsEl!: HTMLElement;
  private coachBoxEl!: HTMLElement;
  private actionTabsEl!: HTMLElement;
  private actionAreaEl!: HTMLElement;
  private toastBarEl!: HTMLElement;
  private labPopupEl!: HTMLElement;
  private pauseModalEl!: HTMLElement;
  private aboutModalEl!: HTMLElement;
  private debriefModalEl!: HTMLElement;

  // Latest state reference for delegated click handlers
  private latestState: SimulationState | null = null;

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

  private resetRenderCaches(): void {
    this.actionTab = 'auto';
    this.whyOpen = false;
    this.lastPillarsKey = '';
    this.lastStepDotsKey = '';
    this.lastCoachKey = '';
    this.lastActionTabsKey = '';
    this.lastActionKey = '';
    this.lastToastKey = '';
    this.lastLabViewKey = '';
    this.lastLabAlertId = null;
    this.lastAutoStagePreset = 0;
  }

  private mountShell(): void {
    this.root.innerHTML = `
      <main id="start-screen" class="start-screen">
        <section class="start-card" aria-labelledby="app-title">
          <div class="start-kicker">Interactive Educational Health Sandbox</div>
          <h1 id="app-title" class="start-title">Antibiotic Stewardship Simulator</h1>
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
            <strong>How the Case Works:</strong> You care for a 64-year-old woman with a severe urinary tract infection over up to 5 days. The simulation ends—and opens your Report Card—when you complete all 6 steps, reach Day 5, or if prolonged critical septic shock occurs.
          </div>

          <div class="start-actions">
            <button id="btn-enter-console" class="btn-primary" type="button">Start Simulation</button>
            <button id="btn-watch-demo" class="btn-secondary" type="button">Watch Guided Demo (Autopilot)</button>
            <button id="btn-start-about" class="btn-soft" type="button">Model &amp; References</button>
          </div>
        </section>
      </main>

      <div id="console-shell" class="console-shell hidden">
        <header class="top-bar">
          <div class="top-group">
            <span class="brand-title">Antibiotic Stewardship Simulator</span>
            <span id="hud-clock" class="clock-pill mono">Day 1 of 5 · 00:00</span>
            <span id="hud-demo-badge" class="demo-pill hidden">AUTOPILOT DEMO</span>
          </div>

          <div class="top-group">
            <div class="view-tabs" role="tablist" aria-label="Simulator View">
              <button id="tab-sim" class="tab-btn active" type="button" role="tab" aria-selected="true">Simulation</button>
              <button id="tab-lab" class="tab-btn" type="button" role="tab" aria-selected="false">Lab &amp; Microscope</button>
              <button id="tab-about" class="tab-btn" type="button" role="tab" aria-selected="false">Model &amp; References</button>
            </div>
          </div>

          <div class="top-group">
            <button id="hud-pause-btn" class="top-btn" type="button">Pause</button>
            <button id="hud-speed-btn" class="top-btn mono" type="button">Speed 2×</button>
            <button id="hud-sound-btn" class="top-btn" type="button">Sound: Off</button>
            <button id="hud-restart-btn" class="top-btn" type="button">Restart</button>
            <button id="hud-end-btn" class="top-btn btn-danger-outline" type="button">End Case</button>
          </div>
        </header>

        <div id="alarm-strip" class="alert-banner hidden" role="alert">
          <span id="alarm-text">Clinical alert</span>
          <span style="font-size:13px;">Check the three health panels below</span>
        </div>

        <main id="main-layout" class="main-layout">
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
                    <span id="drug-header-pill" class="status-badge badge-info">No Drug Active</span>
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
                  <button id="btn-back-to-sim" class="top-btn" type="button">← Back to Charts</button>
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

            <div id="view-about" class="hidden">
              ${renderModelReferencesHtml()}
            </div>
          </section>

          <aside id="guide-panel" class="guide-panel" aria-label="Step-by-Step Guide and Actions">
            <div id="step-dots" class="step-dots"></div>
            <div id="coach-box" class="coach-box"></div>

            <div class="panel-divider"></div>

            <div id="action-tabs" class="action-tabs"></div>
            <div id="action-area" class="action-area"></div>

            <div id="toast-bar" class="toast-bar info">
              Step 1: Click "Draw Blood Sample (Cultures)" above to begin lab testing.
            </div>
          </aside>
        </main>
      </div>

      <div id="lab-alert-popup" class="lab-popup hidden" role="status" aria-live="polite"></div>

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

      <div id="about-modal" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-label="Model and References">
        <div class="modal-card" style="max-width:860px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:16px;">
            <h2 style="margin:0;font-size:22px;">Model, Glossary &amp; References</h2>
            <button id="btn-close-about-modal" class="top-btn" type="button">Close</button>
          </div>
          ${renderModelReferencesHtml()}
        </div>
      </div>

      <div id="debrief-modal" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-label="Simulation Report Card">
        <div id="debrief-card" class="modal-card"></div>
      </div>
    `;

    this.startScreenEl = this.q('#start-screen');
    this.consoleShellEl = this.q('#console-shell');
    this.clockEl = this.q('#hud-clock');
    this.demoPillEl = this.q('#hud-demo-badge');
    this.tabSimBtn = this.q<HTMLButtonElement>('#tab-sim');
    this.tabLabBtn = this.q<HTMLButtonElement>('#tab-lab');
    this.tabAboutBtn = this.q<HTMLButtonElement>('#tab-about');
    this.pauseBtn = this.q<HTMLButtonElement>('#hud-pause-btn');
    this.speedBtn = this.q<HTMLButtonElement>('#hud-speed-btn');
    this.soundBtn = this.q<HTMLButtonElement>('#hud-sound-btn');
    this.endBtn = this.q<HTMLButtonElement>('#hud-end-btn');
    this.alertBannerEl = this.q('#alarm-strip');
    this.alertTextEl = this.q('#alarm-text');
    this.mainLayoutEl = this.q('#main-layout');
    this.guidePanelEl = this.q('#guide-panel');
    this.viewSimEl = this.q('#view-sim');
    this.viewLabEl = this.q('#view-lab');
    this.viewAboutEl = this.q('#view-about');
    this.pillarsGridEl = this.q('#pillars-grid');
    this.drugHeaderPillEl = this.q('#drug-header-pill');
    this.burdenHeaderPillEl = this.q('#burden-header-pill');
    this.labTableBoxEl = this.q('#lab-table-box');
    this.stepDotsEl = this.q('#step-dots');
    this.coachBoxEl = this.q('#coach-box');
    this.actionTabsEl = this.q('#action-tabs');
    this.actionAreaEl = this.q('#action-area');
    this.toastBarEl = this.q('#toast-bar');
    this.labPopupEl = this.q('#lab-alert-popup');
    this.pauseModalEl = this.q('#pause-modal');
    this.aboutModalEl = this.q('#about-modal');
    this.debriefModalEl = this.q('#debrief-modal');

    this.pkpdViz = new PkPdChartCanvas(this.q<HTMLCanvasElement>('#canvas-pkpd'));
    this.popViz = new PopulationChartCanvas(this.q<HTMLCanvasElement>('#canvas-pop'));
    this.colonyViz = new ColonyVisualizerCanvas(this.q<HTMLCanvasElement>('#canvas-colony'));

    this.bindStaticAndDelegatedEvents();
  }

  private q<T extends HTMLElement = HTMLElement>(selector: string): T {
    const el = this.root.querySelector<T>(selector);
    if (!el) throw new Error(`Missing DOM element ${selector}`);
    return el;
  }

  private bindStaticAndDelegatedEvents(): void {
    this.q('#btn-enter-console').addEventListener('click', () => {
      this.onUnlockAudio();
      this.startAboutOpen = false;
      this.aboutModalEl.classList.add('hidden');
      this.resetRenderCaches();
      this.onUserAction({ type: 'START_CASE', demoMode: false });
    });

    this.q('#btn-watch-demo').addEventListener('click', () => {
      this.onUnlockAudio();
      this.startAboutOpen = false;
      this.aboutModalEl.classList.add('hidden');
      this.resetRenderCaches();
      this.onUserAction({ type: 'START_CASE', demoMode: true });
    });

    this.q('#btn-start-about').addEventListener('click', () => {
      this.startAboutOpen = true;
      this.aboutModalEl.classList.remove('hidden');
    });

    this.q('#btn-close-about-modal').addEventListener('click', () => {
      this.startAboutOpen = false;
      this.aboutModalEl.classList.add('hidden');
    });

    this.tabSimBtn.addEventListener('click', () =>
      this.onUserAction({ type: 'SET_VIEW', view: 'icu' }),
    );
    this.tabLabBtn.addEventListener('click', () =>
      this.onUserAction({ type: 'SET_VIEW', view: 'micro' }),
    );
    this.tabAboutBtn.addEventListener('click', () =>
      this.onUserAction({ type: 'SET_VIEW', view: 'about' }),
    );
    this.q('#btn-back-to-sim').addEventListener('click', () =>
      this.onUserAction({ type: 'SET_VIEW', view: 'icu' }),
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
      this.resetRenderCaches();
      this.onUserAction({ type: 'RESET_CASE', demoMode: false, autoStart: true });
    });
    this.endBtn.addEventListener('click', () => this.onUserAction({ type: 'END_CASE' }));

    this.q('#btn-resume-pause').addEventListener('click', () =>
      this.onUserAction({ type: 'SET_PAUSED', paused: false }),
    );
    this.q('#btn-restart-pause').addEventListener('click', () => {
      this.resetRenderCaches();
      this.onUserAction({ type: 'RESET_CASE', demoMode: false, autoStart: true });
    });

    // Delegated click handler for Coach box ("Why does this step matter?")
    this.coachBoxEl.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement | null)?.closest('#btn-why-step');
      if (!target || !this.latestState) return;
      this.whyOpen = !this.whyOpen;
      this.lastCoachKey = '';
      this.renderCoach(this.latestState, getStageEvaluation(this.latestState));
    });

    // Delegated click handler for Action Tabs (Next Step / Drugs / Labs / Kidneys)
    this.actionTabsEl.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-action-tab]');
      if (!btn || !this.latestState) return;
      this.actionTab = btn.dataset.actionTab as ActionTabMode;
      this.lastActionTabsKey = '';
      this.lastActionKey = '';
      this.renderActionPanel(this.latestState, getStageEvaluation(this.latestState));
    });

    // Delegated click handler for Action Area controls
    this.actionAreaEl.addEventListener('click', (e) => {
      const el = e.target as HTMLElement | null;
      if (!el || !this.latestState) return;
      const state = this.latestState;

      const drugBtn = el.closest<HTMLButtonElement>('[data-drug-id]');
      if (drugBtn) {
        const id = drugBtn.dataset.drugId as AntibioticId;
        this.selectedDrugId = id;
        this.selectedDoseMg = ANTIBIOTICS[id].defaultDoseMg;
        this.selectedIntervalH = ANTIBIOTICS[id].defaultIntervalH;
        this.lastActionKey = '';
        this.renderActionPanel(state, getStageEvaluation(state));
        return;
      }

      const doseBtn = el.closest<HTMLButtonElement>('[data-dose]');
      if (doseBtn) {
        this.selectedDoseMg = Number(doseBtn.dataset.dose);
        this.lastActionKey = '';
        this.renderActionPanel(state, getStageEvaluation(state));
        return;
      }

      const intBtn = el.closest<HTMLButtonElement>('[data-interval]');
      if (intBtn) {
        this.selectedIntervalH = Number(intBtn.dataset.interval);
        this.lastActionKey = '';
        this.renderActionPanel(state, getStageEvaluation(state));
        return;
      }

      if (el.closest('#btn-draw-cultures')) {
        this.onUserAction({ type: 'DRAW_CULTURES' });
        return;
      }

      if (el.closest('#btn-apply-regimen')) {
        this.onUserAction({
          type: 'ORDER_ANTIBIOTIC',
          drugId: this.selectedDrugId,
          doseMg: this.selectedDoseMg,
          intervalH: this.selectedIntervalH,
        });
        // After giving a drug, switch to Charts so the user immediately sees the impact!
        if (state.activeView !== 'icu') {
          this.onUserAction({ type: 'SET_VIEW', view: 'icu' });
        }
        this.actionTab = 'auto';
        this.lastActionTabsKey = '';
        this.lastActionKey = '';
        return;
      }

      if (el.closest('#btn-stop-regimen')) {
        this.onUserAction({ type: 'STOP_ANTIBIOTIC' });
        return;
      }

      if (el.closest('#btn-review-labs')) {
        const report = evaluateLabReport(state.lab, state.simTimeH);
        this.onUserAction({ type: 'REVIEW_LABS' });
        if (report.astReady) {
          // Immediately guide the learner straight to Drugs with Ceftriaxone pre-selected!
          this.selectedDrugId = 'ceftriaxone';
          this.selectedDoseMg = ANTIBIOTICS.ceftriaxone.defaultDoseMg;
          this.selectedIntervalH = ANTIBIOTICS.ceftriaxone.defaultIntervalH;
          this.actionTab = 'drugs';
          this.lastActionTabsKey = '';
          this.lastActionKey = '';
          this.onUserAction({ type: 'SET_VIEW', view: 'icu' });
        }
        return;
      }

      if (el.closest('#btn-goto-drugs-ceft')) {
        this.selectedDrugId = 'ceftriaxone';
        this.selectedDoseMg = ANTIBIOTICS.ceftriaxone.defaultDoseMg;
        this.selectedIntervalH = ANTIBIOTICS.ceftriaxone.defaultIntervalH;
        this.actionTab = 'drugs';
        this.lastActionTabsKey = '';
        this.lastActionKey = '';
        this.onUserAction({ type: 'SET_VIEW', view: 'icu' });
        return;
      }

      if (el.closest('#btn-run-kidney-audit')) {
        this.onUserAction({ type: 'RUN_PKPD_AUDIT' });
        return;
      }

      if (el.closest('#btn-switch-po')) {
        this.onUserAction({
          type: 'ORDER_ANTIBIOTIC',
          drugId: 'ciprofloxacin',
          doseMg: 250,
          intervalH: 12,
        });
        if (state.activeView !== 'icu') {
          this.onUserAction({ type: 'SET_VIEW', view: 'icu' });
        }
        return;
      }

      if (el.closest('#btn-lock-plan')) {
        this.onUserAction({ type: 'LOCK_DISCHARGE_PLAN' });
        return;
      }

      if (el.closest('#btn-open-scorecard')) {
        this.onUserAction({ type: 'END_CASE' });
      }
    });

    // Delegated click handler for floating Lab Alert Pop-up
    this.labPopupEl.addEventListener('click', (e) => {
      const el = e.target as HTMLElement | null;
      if (!el || !this.latestState) return;
      const alert = this.latestState.labAlert;

      if (el.closest('#btn-popup-dismiss') || el.closest('#btn-popup-later')) {
        this.onUserAction({ type: 'DISMISS_LAB_ALERT' });
        return;
      }

      if (el.closest('#btn-popup-review-labs')) {
        this.actionTab = 'labs';
        this.lastActionTabsKey = '';
        this.lastActionKey = '';
        // Always navigate to Lab & Microscope so the user sees the full lab report!
        this.onUserAction({ type: 'SET_VIEW', view: 'micro' });
        if (alert && (alert.milestone === 'gram' || alert.milestone === 'ast')) {
          this.onUserAction({ type: 'REVIEW_LABS' });
        } else {
          this.onUserAction({ type: 'DISMISS_LAB_ALERT' });
        }
      }
    });
  }

  renderFrame(state: SimulationState, realDtSec: number): void {
    if (!state.started) return;
    if (state.activeView === 'icu') {
      this.pkpdViz.render(state);
      this.popViz.render(state);
    } else if (state.activeView === 'micro') {
      this.colonyViz.render(state, realDtSec);
    }
  }

  syncState(state: SimulationState): void {
    this.latestState = state;
    this.startScreenEl.classList.toggle('hidden', state.started);
    this.consoleShellEl.classList.toggle('hidden', !state.started);
    this.aboutModalEl.classList.toggle('hidden', state.started || !this.startAboutOpen);
    if (!state.started) {
      this.labPopupEl.classList.add('hidden');
      return;
    }

    const stageEval = getStageEvaluation(state);
    const speedLabel = SIMULATION_CONFIG.speedLabels[state.speedIndex] ?? '2×';

    if (stageEval.currentStageId === 4 && this.lastAutoStagePreset !== 4) {
      this.lastAutoStagePreset = 4;
      this.selectedDrugId = 'ceftriaxone';
      this.selectedDoseMg = ANTIBIOTICS.ceftriaxone.defaultDoseMg;
      this.selectedIntervalH = ANTIBIOTICS.ceftriaxone.defaultIntervalH;
      this.whyOpen = false;
    } else if (stageEval.currentStageId <= 2 && this.lastAutoStagePreset !== 2) {
      this.lastAutoStagePreset = 2;
      this.selectedDrugId = 'pip_tazo';
      this.selectedDoseMg = ANTIBIOTICS.pip_tazo.defaultDoseMg;
      this.selectedIntervalH = ANTIBIOTICS.pip_tazo.defaultIntervalH;
      this.whyOpen = false;
    }

    // Top bar (lightweight textContent/class toggles only)
    this.clockEl.textContent = formatClock(state.simTimeH);
    this.demoPillEl.classList.toggle('hidden', !state.demoMode);

    this.tabSimBtn.classList.toggle('active', state.activeView === 'icu');
    this.tabSimBtn.setAttribute('aria-selected', String(state.activeView === 'icu'));
    this.tabLabBtn.classList.toggle('active', state.activeView === 'micro');
    this.tabLabBtn.setAttribute('aria-selected', String(state.activeView === 'micro'));
    this.tabAboutBtn.classList.toggle('active', state.activeView === 'about');
    this.tabAboutBtn.setAttribute('aria-selected', String(state.activeView === 'about'));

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
    const isAbout = state.activeView === 'about';
    this.pillarsGridEl.classList.toggle('hidden', isAbout);
    this.guidePanelEl.classList.toggle('hidden', isAbout);
    this.mainLayoutEl.style.gridTemplateColumns = isAbout ? 'minmax(0, 1020px)' : '';
    this.mainLayoutEl.style.justifyContent = isAbout ? 'center' : '';

    this.viewSimEl.classList.toggle('hidden', state.activeView !== 'icu');
    this.viewLabEl.classList.toggle('hidden', state.activeView !== 'micro');
    this.viewAboutEl.classList.toggle('hidden', !isAbout);

    if (!isAbout) {
      this.renderThreePillars(state);
    }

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

    if (state.activeView === 'micro') {
      const report = evaluateLabReport(state.lab, state.simTimeH);
      const key = `${report.culturesDrawn}-${report.gramStainReady}-${report.speciesIdReady}-${report.astReady}-${Math.floor(state.simTimeH)}`;
      if (key !== this.lastLabViewKey) {
        this.lastLabViewKey = key;
        this.renderLabTable(state);
      }
    }

    // Floating Lab Result Ready Pop-up
    this.renderLabAlertPopup(state);

    // Right Guide Panel (all memoized so clicks are NEVER interrupted!)
    if (!isAbout) {
      this.renderStepDots(stageEval);
      this.renderCoach(state, stageEval);
      this.renderActionPanel(state, stageEval);
      this.renderToast(state);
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

  private renderToast(state: SimulationState): void {
    const tone = state.feedback ? state.feedback.tone : 'info';
    const text = state.feedback
      ? state.feedback.text
      : 'Step 1: Click "Draw Blood Sample (Cultures)" above to begin lab testing.';
    const key = `${tone}|${text}`;
    if (key === this.lastToastKey) return;
    this.lastToastKey = key;
    this.toastBarEl.className = `toast-bar ${tone}`;
    this.toastBarEl.textContent = text;
  }

  private renderLabAlertPopup(state: SimulationState): void {
    const alert = state.labAlert;
    if (!alert || state.debriefOpen) {
      this.labPopupEl.classList.add('hidden');
      this.lastLabAlertId = null;
      return;
    }
    if (this.lastLabAlertId === alert.id) {
      this.labPopupEl.classList.remove('hidden');
      return;
    }
    this.lastLabAlertId = alert.id;

    this.labPopupEl.className = `lab-popup ${alert.milestone === 'ast' ? 'ast-ready' : ''}`;
    this.labPopupEl.innerHTML = `
      <div class="lab-popup-head">
        <div>
          <div class="lab-popup-kicker">Microbiology Update · Hour ${alert.atSimH.toFixed(0)}</div>
          <h3 class="lab-popup-title">${escapeHtml(alert.title)}</h3>
        </div>
        <button id="btn-popup-dismiss" class="top-btn" style="padding:3px 9px;font-size:13px;" type="button" aria-label="Dismiss notification">×</button>
      </div>
      <p class="lab-popup-body">${escapeHtml(alert.summary)}</p>
      <div class="lab-popup-actions">
        <button id="btn-popup-review-labs" class="btn-primary" style="padding:8px 14px;font-size:13.5px;" type="button">
          ${alert.milestone === 'ast' ? 'Open Sensitivity Report' : 'Open Lab &amp; Review'}
        </button>
        <button id="btn-popup-later" class="top-btn" type="button">Later</button>
      </div>
    `;
  }

  private renderThreePillars(state: SimulationState): void {
    const p = state.physiology;
    const drug = state.regimen ? ANTIBIOTICS[state.regimen.drugId] : null;
    const clearedPct = getClearancePercent(state.population);
    const logClearPerDay = getLogClearancePerDay(state.population, state.pk.plasmaMgL, drug);
    const totalBurden = getTotalBurden(state.population);
    const resPct = Math.round(getResistantFraction(state.population) * 100);
    const zone = classifyMswZone(state.pk.plasmaMgL, drug);
    const crCl = Math.round(p.crCl);
    const flora = Math.round(p.microbiomeIndex);

    const key = [
      clearedPct.toFixed(1),
      logClearPerDay.toFixed(1),
      p.tempC.toFixed(1),
      Math.round(p.map),
      p.lactate.toFixed(1),
      totalBurden <= 100 ? 'c' : totalBurden >= 1e8 ? 's' : 'm',
      resPct,
      zone,
      drug?.id ?? 'none',
      crCl,
      flora,
    ].join('|');

    if (key === this.lastPillarsKey) return;
    this.lastPillarsKey = key;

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
    const key = stageEval.stages
      .map((s) => `${s.id}:${s.completed}:${s.completedAtH !== null ? s.completedAtH.toFixed(0) : '-'}`)
      .join('|') + `|cur:${stageEval.currentStageId}|all:${stageEval.allCompleted}`;
    if (key === this.lastStepDotsKey) return;
    this.lastStepDotsKey = key;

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
    const key = [
      activeStage.id,
      state.demoMode,
      state.demoNarration ?? '',
      stageEval.mentorHint,
      this.whyOpen,
    ].join('|');
    if (key === this.lastCoachKey) return;
    this.lastCoachKey = key;

    this.coachBoxEl.innerHTML = `
      <h2 class="coach-title">${escapeHtml(activeStage.title)}</h2>
      <p class="coach-goal">${escapeHtml(activeStage.goal)}</p>
      ${
        state.demoMode && state.demoNarration
          ? `<div class="demo-callout"><strong>Autopilot:</strong> ${escapeHtml(state.demoNarration)}</div>`
          : `<div class="coach-hint">${escapeHtml(stageEval.mentorHint)}</div>`
      }
      <button id="btn-why-step" class="why-btn" type="button" aria-expanded="${this.whyOpen}">
        ${this.whyOpen ? 'Hide explanation' : 'Why does this step matter?'}
      </button>
      ${this.whyOpen ? `<div class="why-body">${escapeHtml(activeStage.whyNote)}</div>` : ''}
    `;
  }

  private renderActionPanel(
    state: SimulationState,
    stageEval: ReturnType<typeof getStageEvaluation>,
  ): void {
    const report = evaluateLabReport(state.lab, state.simTimeH);
    const stable = isStableForOralSwitch(state.physiology, state.population);

    // Memoize Action Tabs separately so clicking them NEVER drops events
    const tabsKey = this.actionTab;
    if (tabsKey !== this.lastActionTabsKey) {
      this.lastActionTabsKey = tabsKey;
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
    }

    const effectiveMode: 'drugs' | 'labs' | 'kidneys' | 'oral' | 'cultures' | 'done' =
      this.actionTab === 'drugs'
        ? 'drugs'
        : this.actionTab === 'labs'
          ? 'labs'
          : this.actionTab === 'kidneys'
            ? 'kidneys'
            : stageEval.allCompleted
              ? 'done'
              : stageEval.currentStageId === 1
                ? 'cultures'
                : stageEval.currentStageId === 2
                  ? 'drugs'
                  : stageEval.currentStageId === 3
                    ? 'labs'
                    : stageEval.currentStageId === 4
                      ? state.flags.astReviewed
                        ? 'drugs'
                        : 'labs'
                      : stageEval.currentStageId === 5
                        ? 'kidneys'
                        : 'oral';

    const key = [
      effectiveMode,
      this.selectedDrugId,
      this.selectedDoseMg,
      this.selectedIntervalH,
      effectiveMode === 'drugs'
        ? Math.round(state.physiology.crCl / 5) * 5
        : Math.round(state.physiology.crCl),
      effectiveMode === 'labs' ? Math.ceil(report.gramStainEtaH) : 0,
      effectiveMode === 'labs' ? Math.ceil(report.astEtaH) : 0,
      effectiveMode === 'kidneys'
        ? Math.max(0, Math.ceil(LAB_TIMELINE_H.renalShiftStartH - state.simTimeH))
        : 0,
      report.culturesDrawn,
      report.gramStainReady,
      report.speciesIdReady,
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

    if (effectiveMode === 'done') {
      this.actionAreaEl.innerHTML = `
        <button id="btn-open-scorecard" class="btn-primary" type="button" style="width:100%;">
          Open Final Report Card
        </button>
      `;
      return;
    }

    if (effectiveMode === 'cultures') {
      this.actionAreaEl.innerHTML = `
        <button id="btn-draw-cultures" class="btn-primary" type="button" style="width:100%;">
          Draw Blood Sample (Cultures)
        </button>
      `;
      return;
    }

    if (effectiveMode === 'drugs') {
      this.renderDrugPicker(state);
      return;
    }

    if (effectiveMode === 'labs') {
      this.renderLabsAction(state);
      return;
    }

    if (effectiveMode === 'kidneys') {
      this.renderKidneyCheckAction(state);
      return;
    }

    this.renderOralSwitchAction(state);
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
  }

  private renderLabsAction(state: SimulationState): void {
    const report = evaluateLabReport(state.lab, state.simTimeH);

    let actionBtnHtml = '';
    if (!report.gramStainReady) {
      actionBtnHtml = `
        <button id="btn-review-labs" class="btn-primary" type="button" style="width:100%;" disabled>
          Waiting for 12-Hour Lab Result...
        </button>
      `;
    } else if (report.astReady && !state.flags.astReviewed) {
      actionBtnHtml = `
        <button id="btn-review-labs" class="btn-primary" type="button" style="width:100%;">
          Confirm Lab Report &amp; Narrow Drug →
        </button>
      `;
    } else if (report.astReady && state.flags.astReviewed && !state.flags.deescalatedToTargetedIv) {
      actionBtnHtml = `
        <button id="btn-goto-drugs-ceft" class="btn-primary" type="button" style="width:100%;">
          Go to Drugs → Switch to Ceftriaxone
        </button>
      `;
    } else if (report.astReady && state.flags.deescalatedToTargetedIv) {
      actionBtnHtml = `
        <button class="btn-secondary" type="button" style="width:100%;" disabled>
          ✓ All Lab Reports Confirmed &amp; Targeted Drug Active
        </button>
      `;
    } else if (!state.flags.gramStainReviewed) {
      actionBtnHtml = `
        <button id="btn-review-labs" class="btn-primary" type="button" style="width:100%;">
          Confirm 12h Gram Stain Result
        </button>
      `;
    } else {
      actionBtnHtml = `
        <button class="btn-secondary" type="button" style="width:100%;" disabled>
          ✓ 12h Result Confirmed · Sensitivity Report in ~${Math.ceil(report.astEtaH)}h
        </button>
      `;
    }

    this.actionAreaEl.innerHTML = `
      <div class="mini-box ${report.gramStainReady ? 'lab-box-ready' : ''}">
        <span class="k">${report.gramStainReady ? '✓ Ready · ' : ''}12-Hour Preliminary Clue (Gram Stain)</span>
        <span class="v" style="font-size:13.5px;font-weight:500;">${escapeHtml(report.gramStainText)}</span>
      </div>
      <div class="mini-box ${report.speciesIdReady ? 'lab-box-ready' : ''}">
        <span class="k">${report.speciesIdReady ? '✓ Ready · ' : ''}22-Hour Bacteria Name (Rapid ID)</span>
        <span class="v" style="font-size:13.5px;font-weight:500;">${escapeHtml(report.speciesIdText)}</span>
      </div>
      <div class="mini-box ${report.astReady ? 'lab-box-ready' : ''}">
        <span class="k">${report.astReady ? '✓ Ready · ' : ''}34-Hour Full Sensitivity Report (AST/MIC)</span>
        <span class="v" style="font-size:13.5px;font-weight:500;">
          ${
            report.astReady
              ? 'Targeted IV Ceftriaxone and Oral Ciprofloxacin are both effective. Switch to Ceftriaxone to protect gut flora.'
              : report.culturesDrawn
                ? `Growing in lab (~${Math.ceil(report.astEtaH)}h remaining).`
                : 'Draw a blood sample first.'
          }
        </span>
      </div>
      ${actionBtnHtml}
    `;
  }

  private renderKidneyCheckAction(state: SimulationState): void {
    const audit = runPkPdAudit(state.regimen, state.pk.plasmaMgL, state.physiology.crCl);
    const readyForAudit = state.simTimeH >= LAB_TIMELINE_H.renalShiftStartH;
    const hoursUntilCheck = Math.max(0, Math.ceil(LAB_TIMELINE_H.renalShiftStartH - state.simTimeH));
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
        !state.regimen || !readyForAudit ? 'disabled' : ''
      }>
        ${
          !state.regimen
            ? 'Start an Antibiotic First'
            : !readyForAudit
              ? `Day 3 Kidney Check Ready in ~${hoursUntilCheck}h (Hour 52)`
              : state.flags.renalAuditCompleted && state.flags.renalDosingVerified
                ? '✓ Day 3 Kidney &amp; Dose Safety Verified'
                : 'Confirm Kidney &amp; Dose Safety Check'
        }
      </button>
    `;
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
  }

  private renderLabTable(state: SimulationState): void {
    const report = evaluateLabReport(state.lab, state.simTimeH);
    this.labTableBoxEl.innerHTML = `
      <div class="mini-box ${report.gramStainReady ? 'lab-box-ready' : ''}" style="margin-bottom:10px;">
        <span class="k">${report.gramStainReady ? '✓ Ready · ' : ''}12-Hour Gram Stain</span>
        <span class="v" style="font-size:13.5px;font-weight:500;">${escapeHtml(report.gramStainText)}</span>
      </div>
      <div class="mini-box ${report.speciesIdReady ? 'lab-box-ready' : ''}" style="margin-bottom:12px;">
        <span class="k">${report.speciesIdReady ? '✓ Ready · ' : ''}22-Hour Species Identification</span>
        <span class="v" style="font-size:13.5px;font-weight:500;">${escapeHtml(report.speciesIdText)}</span>
      </div>
      ${
        report.astReady
          ? `
          <div class="mini-box lab-box-ready" style="margin-bottom:12px;">
            <span class="k">✓ Ready · 34-Hour Full Antibiotic Sensitivity Report</span>
            <span class="v" style="font-size:13.5px;font-weight:500;">Pan-susceptible E. coli confirmed. Targeted Ceftriaxone IV and oral Ciprofloxacin are effective.</span>
          </div>
          <table class="ast-table">
            <thead>
              <tr><th>Antibiotic</th><th>Route</th><th>MIC / MPC</th><th>Result</th></tr>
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
    const outcome = describeEndReason(state.endReason);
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
      <div class="outcome-banner ${outcome.cls}">${escapeHtml(outcome.text)}</div>

      <div class="debrief-head">
        <div>
          <div class="start-kicker">Simulation Report Card · ${state.simTimeH.toFixed(1)} hours simulated</div>
          <h2 style="margin:4px 0 10px;font-size:21px;line-height:1.35;">${escapeHtml(debrief.headline)}</h2>
          <span class="status-badge ${badgeCls}" style="font-size:13px;padding:5px 12px;">${escapeHtml(debrief.grade)}</span>
        </div>
        <div class="score-display mono">
          <span class="score-num">${debrief.score}</span>
          <span style="color:var(--ink-muted);font-size:16px;">/ 100</span>
        </div>
      </div>

      <div class="score-pillars-strip">
        ${debrief.pillars
          .map(
            (p) => `
          <div class="score-pillar-chip">
            <span class="k">${escapeHtml(p.title)}</span>
            <span class="v mono">${p.points} / ${p.maxPoints}</span>
          </div>
        `,
          )
          .join('')}
      </div>

      ${debrief.pillars
        .map(
          (p) => `
        <section class="score-section">
          <div class="score-section-head">
            <div>
              <h3 class="score-section-title">${escapeHtml(p.title)}</h3>
              <p class="score-section-sub">${escapeHtml(p.subtitle)}</p>
            </div>
            <span class="status-badge ${
              p.points >= p.maxPoints * 0.85
                ? 'badge-ok'
                : p.points >= p.maxPoints * 0.5
                  ? 'badge-warn'
                  : 'badge-danger'
            } mono">${p.points} / ${p.maxPoints} pts</span>
          </div>
          <div class="debrief-list" style="margin-bottom:0;">
            ${p.items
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
        </section>
      `,
        )
        .join('')}

      <div class="start-actions" style="margin-top:10px;">
        <button id="btn-debrief-explore" class="btn-secondary" type="button">Keep Exploring</button>
        <button id="btn-debrief-new" class="btn-primary" type="button">Start New Case</button>
        <button id="btn-debrief-demo" class="btn-soft" type="button">Watch Autopilot Demo</button>
      </div>
    `;

    card.querySelector('#btn-debrief-explore')?.addEventListener('click', () => {
      this.onUserAction({ type: 'KEEP_EXPLORING' });
    });
    card.querySelector('#btn-debrief-new')?.addEventListener('click', () => {
      this.resetRenderCaches();
      this.onUserAction({ type: 'RESET_CASE', demoMode: false, autoStart: true });
    });
    card.querySelector('#btn-debrief-demo')?.addEventListener('click', () => {
      this.resetRenderCaches();
      this.onUserAction({ type: 'RESET_CASE', demoMode: true, autoStart: true });
    });
  }
}
