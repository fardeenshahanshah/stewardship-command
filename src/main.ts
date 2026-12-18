import './ui/styles.css';
import { MonitorAudio } from './audio/monitorAudio';
import { SIMULATION_CONFIG } from './config/clinical';
import { getNextDemoInstruction } from './procedure/demo';
import { SimStore, type SimAction } from './state/store';
import { ClinicalDashboardUI } from './ui/dashboard';

function bootstrap(): void {
  const root = document.getElementById('app');
  if (!root) {
    throw new Error('Root #app container not found.');
  }

  const store = new SimStore();
  const audio = new MonitorAudio();

  const handleUserAction = (action: SimAction): void => {
    const current = store.getState();
    // Any manual clinical interaction while in demo mode hands control back to the learner
    if (
      current.demoMode &&
      action.type !== 'START_CASE' &&
      action.type !== 'RESET_CASE' &&
      action.type !== 'TOGGLE_VIEW' &&
      action.type !== 'TOGGLE_MENTOR' &&
      action.type !== 'TOGGLE_SOUND' &&
      action.type !== 'SET_HELP_OPEN'
    ) {
      store.dispatch({ type: 'CANCEL_DEMO' });
    }
    store.dispatch(action);
  };

  const ui = new ClinicalDashboardUI(root, handleUserAction, () => audio.unlock());

  store.subscribe((state) => {
    ui.syncState(state);
    if (state.physiology.alarmActive && !state.paused && state.started) {
      audio.playAlarmTone(state.soundEnabled);
    }
  });

  // Initial sync
  ui.syncState(store.getState());

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    const state = store.getState();
    if (!state.started) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

    const key = e.key.toLowerCase();
    if (key === '1') {
      ui.triggerTool('cultures');
    } else if (key === '2') {
      ui.triggerTool('order_abx');
    } else if (key === '3') {
      ui.triggerTool('labs');
    } else if (key === '4') {
      ui.triggerTool('pkpd_audit');
    } else if (key === '5') {
      ui.triggerTool('oral_switch');
    } else if (key === '6') {
      ui.triggerTool('speed');
    } else if (key === '7' || e.key === 'Tab') {
      e.preventDefault();
      ui.triggerTool('toggle_view');
    } else if (e.key === ' ') {
      e.preventDefault();
      handleUserAction({ type: 'SET_PAUSED', paused: !state.paused });
    } else if (e.key === 'Escape') {
      if (state.helpOpen) {
        handleUserAction({ type: 'SET_HELP_OPEN', open: false });
      } else if (!state.debriefOpen) {
        handleUserAction({ type: 'SET_PAUSED', paused: !state.paused });
      }
    } else if (key === 'm') {
      handleUserAction({ type: 'TOGGLE_MENTOR' });
    } else if (key === 'n') {
      audio.unlock();
      handleUserAction({ type: 'TOGGLE_SOUND' });
    } else if (key === 'h') {
      handleUserAction({ type: 'SET_HELP_OPEN', open: !state.helpOpen });
    } else if (key === '[') {
      handleUserAction({ type: 'SET_SPEED_INDEX', index: state.speedIndex - 1 });
    } else if (key === ']') {
      handleUserAction({ type: 'SET_SPEED_INDEX', index: state.speedIndex + 1 });
    }
  });

  // Animation & simulation loop
  let lastTs = performance.now();
  let lastDemoActionTs = 0;

  const tick = (now: number): void => {
    const realDtSec = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
    lastTs = now;

    const state = store.getState();
    if (state.started && !state.paused && !state.caseEnded) {
      const hPerSec = SIMULATION_CONFIG.speedPresetsHPerSec[state.speedIndex] ?? 1.5;
      store.step(realDtSec * hPerSec);

      // Scripted autopilot demo drives the exact same SimAction pipeline
      const updated = store.getState();
      if (updated.demoMode && !updated.caseEnded) {
        const instruction = getNextDemoInstruction(updated);
        if (updated.demoNarration !== instruction.narration) {
          store.dispatch({ type: 'SET_DEMO_NARRATION', text: instruction.narration });
        }
        if (instruction.action && now - lastDemoActionTs > 450) {
          lastDemoActionTs = now;
          store.dispatch(instruction.action);
        }
      }
    }

    const finalState = store.getState();
    const rPeakFired = ui.renderFrame(finalState, realDtSec);
    if (rPeakFired && finalState.started && !finalState.paused) {
      audio.playQrsBeep(finalState.physiology.spo2, finalState.soundEnabled);
    }

    requestAnimationFrame(tick);
  };

  requestAnimationFrame(tick);
}

bootstrap();
