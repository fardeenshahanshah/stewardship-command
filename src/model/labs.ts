import {
  ANTIBIOTIC_LIST,
  LAB_TIMELINE_H,
  PATIENT_VIGNETTE,
  type AntibioticId,
  type AstInterpretation,
} from '../config/clinical';

export interface LabState {
  readonly culturesDrawnAtH: number | null;
  readonly drawnBeforeAntibiotics: boolean;
  readonly gramStainReviewed: boolean;
  readonly astReviewed: boolean;
}

export interface AstRow {
  readonly drugId: AntibioticId;
  readonly drugName: string;
  readonly route: 'IV' | 'PO';
  readonly micMgL: number;
  readonly mpcMgL: number;
  readonly interpretation: AstInterpretation;
  readonly note: string;
}

export interface LabReportView {
  readonly culturesDrawn: boolean;
  readonly gramStainReady: boolean;
  readonly gramStainEtaH: number;
  readonly speciesIdReady: boolean;
  readonly speciesIdEtaH: number;
  readonly astReady: boolean;
  readonly astEtaH: number;
  readonly gramStainText: string;
  readonly speciesIdText: string;
  readonly astRows: readonly AstRow[];
}

export function createInitialLabState(): LabState {
  return {
    culturesDrawnAtH: null,
    drawnBeforeAntibiotics: false,
    gramStainReviewed: false,
    astReviewed: false,
  };
}

/**
 * Pure projection computing which microbiology results have resulted based on
 * when blood cultures were drawn and the current simulation clock.
 */
export function evaluateLabReport(lab: LabState, simTimeH: number): LabReportView {
  if (lab.culturesDrawnAtH === null) {
    return {
      culturesDrawn: false,
      gramStainReady: false,
      gramStainEtaH: LAB_TIMELINE_H.gramStainDelayH,
      speciesIdReady: false,
      speciesIdEtaH: LAB_TIMELINE_H.speciesIdDelayH,
      astReady: false,
      astEtaH: LAB_TIMELINE_H.astPanelDelayH,
      gramStainText: 'Pending — Draw 2 sets of peripheral blood cultures first.',
      speciesIdText: 'Pending — No specimen in microbiology lab.',
      astRows: [],
    };
  }

  const elapsed = Math.max(0, simTimeH - lab.culturesDrawnAtH);
  const gramStainReady = elapsed >= LAB_TIMELINE_H.gramStainDelayH;
  const speciesIdReady = elapsed >= LAB_TIMELINE_H.speciesIdDelayH;
  const astReady = elapsed >= LAB_TIMELINE_H.astPanelDelayH;

  const astRows: AstRow[] = astReady
    ? ANTIBIOTIC_LIST.map((drug) => ({
        drugId: drug.id,
        drugName: drug.name,
        route: drug.route,
        micMgL: drug.micMgL,
        mpcMgL: drug.mpcMgL,
        interpretation: drug.astResult,
        note:
          drug.id === 'ceftriaxone'
            ? 'Preferred targeted IV de-escalation'
            : drug.id === 'ciprofloxacin'
              ? 'Oral step-down option (renal adjust if CrCl < 50)'
              : drug.id === 'meropenem'
                ? 'Reserve agent — spare when ESBL negative'
                : drug.id === 'vancomycin'
                  ? 'Intrinsic resistance (Gram-positive only)'
                  : 'Broad empiric agent — de-escalate once stable',
      }))
    : [];

  return {
    culturesDrawn: true,
    gramStainReady,
    gramStainEtaH: Math.max(0, LAB_TIMELINE_H.gramStainDelayH - elapsed),
    speciesIdReady,
    speciesIdEtaH: Math.max(0, LAB_TIMELINE_H.speciesIdDelayH - elapsed),
    astReady,
    astEtaH: Math.max(0, LAB_TIMELINE_H.astPanelDelayH - elapsed),
    gramStainText: gramStainReady
      ? 'POSITIVE (2/2 bottles): Gram-negative rods seen on smear.'
      : `Incubating in BACTEC... (~${Math.ceil(LAB_TIMELINE_H.gramStainDelayH - elapsed)}h remaining)`,
    speciesIdText: speciesIdReady
      ? `MALDI-TOF Rapid ID: ${PATIENT_VIGNETTE.pathogenName} — ${PATIENT_VIGNETTE.pathogenProfile}.`
      : `Awaiting rapid ID... (~${Math.ceil(LAB_TIMELINE_H.speciesIdDelayH - elapsed)}h remaining)`,
    astRows,
  };
}
