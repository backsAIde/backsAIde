/** What the Android back key does in the work area, first match wins. */
export type BackStep = 'close-dialog' | 'close-drawer' | 'history' | 'show-list' | 'exit';

export interface BackState {
  dialog: boolean;
  narrow: boolean;
  leftOpen: boolean;
  rightOpen: boolean;
  /** The left drawer shows the file list. */
  listShown: boolean;
  canBack: boolean;
}

/**
 * On a phone the file list is the start: back from the first open note shows the list (8.2.4, it closed the app), back
 * from the list closes the app; 8.2.5: also with no note open (the empty area showed nothing to go back to). A wide window has no list to return to; there only dialogs and the history count.
 */
export function backStep(s: BackState): BackStep {
  if (s.dialog) return 'close-dialog';
  if (s.narrow && s.leftOpen && s.listShown && !s.canBack) return 'exit';
  if (s.narrow && (s.leftOpen || s.rightOpen)) return 'close-drawer';
  if (s.canBack) return 'history';
  return s.narrow ? 'show-list' : 'exit';
}
