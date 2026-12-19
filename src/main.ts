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
    // Any manual clinical interaction while in demo mode hands control back cleanly
    if (
      current.demoMode &&
      action.type !== 'START_CASE' &&
      action.type !== 'RESET_CASE' &&
      action.type !== 'SET_VIEW' &&
      action.type !== 'TOGGLE_VIEW' &&
      action.type !== 'TOGGLE_SOUND'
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

  ui.syncState(store.getState());

  // Simple, unobtrusive keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    const state = store.getState();
    if (!state.started) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

    if (e.key === 'Tab') {
      e.preventDefault();
      handleUserAction({ type: 'TOGGLE_VIEW' });
    } else if (e.key === ' ' || e.key === 'Escape') {
      if (!state.debriefOpen) {
        e.preventDefault();
        handleUserAction({ type: 'SET_PAUSED', paused: !state.paused });
      }
    } else if (e.key === '[') {
      handleUserAction({ type: 'SET_SPEED_INDEX', index: state.speedIndex - 1 });
    } else if (e.key === ']') {
      handleUserAction({ type: 'SET_SPEED_INDEX', index: state.speedIndex + 1 });
    }
  });

  let lastTs = performance.now();
  let lastDemoActionTs = 0;

  const tick = (now: number): void => {
    const realDtSec = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
    lastTs = now;

    const state = store.getState();
    if (state.started && !state.paused && !state.caseEnded) {
      const hPerSec = SIMULATION_CONFIG.speedPresetsHPerSec[state.speedIndex] ?? 1.5;
      store.step(realDtSec * hPerSec);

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

    ui.renderFrame(store.getState(), realDtSec);
    requestAnimationFrame(tick);
  };

  requestAnimationFrame(tick);
}

bootstrap();
