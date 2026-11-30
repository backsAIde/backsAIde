/**
 * 8.4.0: the checks for the face widget of the frame runtime (J/A faces, `<div data-face="neural">`). Used
 * twice: by the frame runtime on what the extension's worker sends (`bsa.ui.face`), and again by the shim inside the
 * face's own document on what arrives from its parent. Only plain values leave here, always in a fresh object.
 */

export const FACE_NAMES = ['board', 'neural', 'radial', 'rain'] as const;
export type FaceName = (typeof FACE_NAMES)[number];

export const FACE_STATES = ['idle', 'listening', 'thinking', 'speaking'] as const;
export type FaceStateName = (typeof FACE_STATES)[number];

/** The checked state as it travels to the face document. */
export interface FaceMsg {
  state: FaceStateName;
  level: number;
  samples: number[];
  alert: string;
  label: string;
}

export const MAX_SAMPLES = 64;
const SAMPLE_LIMIT = 32768;
const MAX_ALERT = 80;
const MAX_LABEL = 20;

export function isFaceName(v: unknown): v is FaceName {
  return typeof v === 'string' && (FACE_NAMES as readonly string[]).includes(v);
}

/** A widget id (`data-id`) or face name in `bsa.ui.face(id, …)`. */
export function isFaceId(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(v);
}

/**
 * The state an extension asks for, or null when it is not one. Unknown keys are dropped; `level` is clamped to 0..1,
 * `samples` (at most 64 numbers, int16 scale) to ±32768, `alert` is a short line of plain text (true counts as an
 * alert without text), `label` (the face's name, e.g. "ASSISTANT") at most 20 letters, digits, spaces and dots.
 */
export function faceState(raw: unknown): FaceMsg | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const state = r.state;
  if (typeof state !== 'string' || !(FACE_STATES as readonly string[]).includes(state)) return null;
  const level = typeof r.level === 'number' && Number.isFinite(r.level) ? Math.max(0, Math.min(1, r.level)) : 0;
  let samples: number[] = [];
  if (Array.isArray(r.samples)) {
    if (r.samples.length > MAX_SAMPLES) return null;
    samples = r.samples.map((x) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(-SAMPLE_LIMIT, Math.min(SAMPLE_LIMIT, x)) : 0));
  } else if (r.samples !== undefined) return null;
  let alert = '';
  if (r.alert === true) alert = '!';
  else if (typeof r.alert === 'string') alert = r.alert.replace(/[\u0000-\u001f\u007f<>]/g, ' ').trim().slice(0, MAX_ALERT);
  else if (r.alert !== undefined && r.alert !== false && r.alert !== null) return null;
  let label = '';
  if (typeof r.label === 'string') {
    if (!/^[A-Za-z0-9 .]{0,20}$/.test(r.label)) return null;
    label = r.label.trim().slice(0, MAX_LABEL);
  } else if (r.label !== undefined) return null;
  return { state: state as FaceStateName, level, samples, alert, label };
}
