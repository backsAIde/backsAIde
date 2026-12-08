import type { ComponentChildren, VNode } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { ApiError, nativeBridge } from './api.js';
import { fmtDate, t } from './i18n.js';
import { keyFileName, keyFileText, saveTextFile, type KeyKind } from './keyfile.js';
import { useMovable } from './movable.js';

/** Small building blocks shared by the pages. */

export type Say = (text: string) => void;

/** Saves a secret that is shown once as a text file. Only in the browser; the text is not stored anywhere. */
export function SaveFileButton({ kind, label, secret }: { kind: KeyKind; label: string; secret: string }) {
  if (nativeBridge()) return null;
  return (
    <>
      <button type="button" onClick={() => saveTextFile(keyFileName(kind), keyFileText(kind, label, secret))}>{t('Als Datei speichern')}</button>
      <p class="tiny muted">{t('Die Datei gehört sofort auf einen USB-Stick oder in den Passwort-Manager, danach aus dem Download-Ordner löschen. Nicht in eine Cloud legen.')}</p>
    </>
  );
}

/** Short text with the long explanation folded away. */
export function Hint({ children, more }: { children: ComponentChildren; more?: ComponentChildren }) {
  return (
    <>
      <p class="muted">{children}</p>
      {more && <details class="more"><summary>{t('Mehr erfahren')}</summary><p>{more}</p></details>}
    </>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: { id: T; label: string }[]; value: T; onChange(t: T): void; label?: string }) {
  const move = (e: KeyboardEvent): void => {
    // 9.0.0: up and down too, for the list at the side of settings and administration on wide screens.
    const fwd = e.key === 'ArrowRight' || e.key === 'ArrowDown';
    if (!fwd && e.key !== 'ArrowLeft' && e.key !== 'ArrowUp') return;
    const i = tabs.findIndex((t) => t.id === value);
    const next = tabs[(i + (fwd ? 1 : tabs.length - 1)) % tabs.length];
    if (next) {
      e.preventDefault();
      onChange(next.id);
      (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-tab="${next.id}"]`)?.focus();
    }
  };
  // 9.0.0 (design audit P1.8): below 480 px a full-width choice list takes the place of the tab row (CSS shows one of
  // the two); hidden tabs on a phone were not found. Same values, same onChange.
  return (
    <>
      <div class="tabs tabs-c" role="tablist" aria-label={label} onKeyDown={move}>
        {tabs.map((t) => <button key={t.id} data-tab={t.id} role="tab" aria-selected={value === t.id} tabIndex={value === t.id ? 0 : -1} class={`tab ${value === t.id ? 'on' : ''}`} onClick={() => onChange(t.id)}>{t.label}</button>)}
      </div>
      <select class="tabs-select" aria-label={label ?? t('Bereich wählen')} value={value} onChange={(e) => {
        const id = e.currentTarget.value;
        const hit = tabs.find((x) => x.id === id);
        if (hit) onChange(hit.id);
      }}>
        {tabs.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
      </select>
    </>
  );
}

/** 9.0.0 (design audit P3.6): one loading line everywhere: muted, in the middle of its area, announced politely. */
export function Loading({ text }: { text?: string }) {
  return <p class="loading" role="status">{text ?? t('Lade …')}</p>;
}

const FOCUSABLE = 'button:not([disabled]), input:not([type=hidden]):not([hidden]):not([disabled]), select, textarea, summary, a[href], [tabindex]:not([tabindex="-1"])';

/** The title bar strip of a dialog: drag it to move the dialog, double-click it to put the dialog back. Mouse only. */
export function DialogGrip() {
  return <div class="dialog-grip" data-grip aria-hidden="true" title={t('Zum Verschieben ziehen. Doppelklick: zurück in die Mitte.')} />;
}

/**
 * A modal dialog: focus moves in, Tab stays inside, Escape and a click outside close it, and the focus goes back to
 * where it was. On wide screens it can be moved by its title bar and resized at the lower right corner; `kind` names
 * the kind of dialog whose place is kept for the session (default: the label).
 */
export function Dialog({ label, onClose, children, wide, top, kind }: { label: string; onClose(): void; children: ComponentChildren; wide?: boolean; top?: boolean; kind?: string }) {
  const box = useRef<HTMLDivElement>(null);
  useMovable(box, kind ?? label);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = box.current;
    (el?.querySelector<HTMLElement>('[data-autofocus]') ?? el?.querySelector<HTMLElement>(FOCUSABLE))?.focus();
    const keys = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !el) return;
      const f = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null || x === document.activeElement);
      const first = f[0];
      const last = f[f.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', keys, true);
    // 9.1.0: the Android back key closes the dialog, not the page underneath (handlers set later take over, as the
    // work area does with its own dialogs).
    const inner = window.__bsaBack;
    const back = (): boolean => {
      onClose();
      return true;
    };
    window.__bsaBack = back;
    return () => {
      window.removeEventListener('keydown', keys, true);
      if (window.__bsaBack === back) window.__bsaBack = inner;
      before?.focus?.();
    };
  }, []);
  // 7.4.4: closes only when the press and the release are both on the backdrop; a text selection in a field that ends
  // outside the dialog used to close it and lose the typed text.
  const downOnBackdrop = useRef(false);
  return (
    <div class={`overlay${top ? ' top' : ''}`} onMouseDown={(e) => { downOnBackdrop.current = e.target === e.currentTarget; }} onMouseUp={(e) => { if (downOnBackdrop.current && e.target === e.currentTarget) onClose(); downOnBackdrop.current = false; }}>
      <div class={`card dialog${wide ? ' wide' : ''}`} ref={box} role="dialog" aria-modal="true" aria-label={label}>
        <DialogGrip />
        {children}
      </div>
    </div>
  );
}

/** Asks for a line of text in a dialog of our own (window.prompt is blocked in the Android WebView and not accessible). */
export function Prompt({ label, initial, hint, okText, onOk, onClose }: { label: string; initial: string; hint?: string; okText?: string; onOk(v: string): void; onClose(): void }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.focus();
    const dot = initial.lastIndexOf('.md');
    el.setSelectionRange(initial.lastIndexOf('/') + 1, dot > 0 ? dot : initial.length);
  }, []);
  return (
    <Dialog label={label} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); onOk(input.current?.value ?? ''); }}>
        <label for="prompt-input"><strong>{label}</strong></label>
        <input id="prompt-input" ref={input} type="text" defaultValue={initial} autocomplete="off" />
        {hint && <p class="tiny muted">{hint}</p>}
        <div class="row"><button class="primary" type="submit">{okText ?? t('OK')}</button><button type="button" onClick={onClose}>{t('Abbrechen')}</button></div>
      </form>
    </Dialog>
  );
}

export function Confirm({ text, okText, danger, onOk, onClose }: { text: string; okText: string; danger?: boolean; onOk(): void; onClose(): void }) {
  return (
    <Dialog label={t('Bestätigen')} onClose={onClose}>
      <p>{text}</p>
      {/* 7.4.2 (UI review): for a dangerous action the focus starts on "Abbrechen", so a quick Enter does no harm. */}
      <div class="row"><button type="button" class={danger ? 'danger' : 'primary'} data-autofocus={danger ? undefined : true} onClick={() => { onOk(); onClose(); }}>{okText}</button><button type="button" data-autofocus={danger ? true : undefined} onClick={onClose}>{t('Abbrechen')}</button></div>
    </Dialog>
  );
}

export interface AskConfirm { text: string; okText: string; danger?: boolean }

/**
 * Replaces window.confirm with our own (movable) Confirm dialog: `ask` resolves to true for OK and false for
 * Abbrechen, Escape or a click outside. Render the returned element once in the component (not inside a form).
 */
export function useConfirm(): [(o: AskConfirm) => Promise<boolean>, VNode | null] {
  const [cur, setCur] = useState<(AskConfirm & { done(ok: boolean): void }) | null>(null);
  const ask = useCallback((o: AskConfirm) => new Promise<boolean>((resolve) => setCur({ ...o, done: resolve })), []);
  const el = cur ? <Confirm text={cur.text} okText={cur.okText} {...(cur.danger ? { danger: true } : {})} onOk={() => cur.done(true)} onClose={() => { cur.done(false); setCur(null); }} /> : null;
  return [ask, el];
}

export interface AskPrompt { label: string; initial: string; hint?: string; okText?: string }

/** Replaces window.prompt with our own Prompt dialog: resolves to the text, or null when cancelled. */
export function usePrompt(): [(o: AskPrompt) => Promise<string | null>, VNode | null] {
  const [cur, setCur] = useState<(AskPrompt & { done(v: string | null): void }) | null>(null);
  const ask = useCallback((o: AskPrompt) => new Promise<string | null>((resolve) => setCur({ ...o, done: resolve })), []);
  const el = cur ? <Prompt label={cur.label} initial={cur.initial} {...(cur.hint === undefined ? {} : { hint: cur.hint })} {...(cur.okText === undefined ? {} : { okText: cur.okText })} onOk={(v) => { cur.done(v); setCur(null); }} onClose={() => { cur.done(null); setCur(null); }} /> : null;
  return [ask, el];
}

/**
 * 8.2.1: a step that gives lasting access past the second factor (a Claude key, a pairing code) needs a fresh code of the
 * authenticator app while the factor is on. `run` is tried without a code; when the server asks for one, the person
 * types it and it is tried once more. Null: the person cancelled.
 */
export async function withFreshCode<T>(ask: (o: AskPrompt) => Promise<string | null>, run: (code?: string) => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (x) {
    if (!(x instanceof ApiError) || x.code !== 'code_required') throw x;
  }
  const code = await ask({ label: t('Code aus der Authenticator-App'), initial: '', hint: t('Zur Sicherheit braucht dieser Schritt einen frischen Code aus deiner Authenticator-App (kein Notfall-Code).'), okText: t('Bestätigen') });
  return code === null ? null : run(code.trim());
}

/** The text for a refused fresh code, or null when the error is about something else. */
export function freshCodeError(x: unknown): string | null {
  if (!(x instanceof ApiError)) return null;
  if (x.code === 'code_invalid') return t('Der Code stimmt nicht.');
  if (x.code === 'too_many_attempts') return t('Zu viele falsche Codes. Bitte später noch einmal probieren.');
  return null;
}

/** 7.4.4: in the person's language. */
export const when = (iso: string): string => fmtDate(iso, { dateStyle: 'medium', timeStyle: 'short' });

/**
 * 7.4.4: copies text to the clipboard. The clipboard API exists only in a secure context (https or localhost); a server
 * opened over plain http in the home network has none, and the copy buttons did nothing there. Then a hidden text field
 * and the browser's copy command do it (works inside the click that called this). Resolves to false if both fail.
 */
export async function copyText(text: string): Promise<boolean> {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to the copy command
    }
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;';
  const before = document.activeElement as HTMLElement | null;
  document.body.append(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  area.remove();
  before?.focus?.();
  return ok;
}
