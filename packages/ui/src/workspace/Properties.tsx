import type { PropertyType } from '@backsaide/core';
import { useEffect, useState } from 'preact/hooks';
import { displayValue, parseInput, readProps, validKey, writeProps, type Prop } from './props.js';
import { t } from '../i18n.js';

/** German labels; translated where shown (a module constant must not call t() at import time). */
const TYPES: { id: PropertyType; label: string }[] = [
  { id: 'text', label: 'Text' },
  { id: 'list', label: 'Liste' },
  { id: 'number', label: 'Zahl' },
  { id: 'checkbox', label: 'Kontrollkästchen' },
  { id: 'date', label: 'Datum' },
  { id: 'datetime', label: 'Datum und Uhrzeit' },
  { id: 'tags', label: 'Tags' },
  { id: 'aliases', label: 'Aliase' },
];

/** The graphical editor of a note's properties (front matter), like Obsidian's. Changes go into the text itself. */
export function Properties({ text, readOnly, onChange, adding, onAdded }: { text: string; readOnly: boolean; onChange(text: string): void; adding?: boolean; onAdded?(): void }) {
  const { ok, props } = readProps(text);
  // 9.0.0 (design check): on a phone the block starts folded, the note's text gets the room; adding opens it.
  const [open, setOpen] = useState(() => typeof matchMedia !== 'function' || !matchMedia('(max-width: 480px)').matches);
  const [newKey, setNewKey] = useState('');
  useEffect(() => { if (adding) setOpen(true); }, [adding]); // stays open after the new property is in
  if (!ok) return <div class="props err" role="note">{t('Die Eigenschaften dieser Notiz lassen sich nicht lesen. Bearbeite sie in der Quelltext-Ansicht.')}</div>;
  // Like Obsidian: no empty block; "Eigenschaft hinzufügen" in the note's menu opens it.
  if (props.length === 0 && (readOnly || !adding)) return null;
  const shown = open || adding === true;
  const set = (next: Prop[]): void => onChange(writeProps(text, next));
  const update = (i: number, patch: Partial<Prop>): void => set(props.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <section class="props" aria-label={t('Eigenschaften')}>
      <button class="props-head link" aria-expanded={shown} onClick={() => setOpen(!shown)}>{shown ? '▾' : '▸'} {t('Eigenschaften')}{props.length ? ` (${props.length})` : ''}</button>
      {shown && (
        <div class="props-body">
          {props.map((p, i) => (
            <div class="prop" key={`${p.key}-${i}`}>
              <span class="prop-key">{p.key}</span>
              {!readOnly && (
                <select aria-label={t('Typ von {k}', { k: p.key })} value={p.type === 'unknown' ? 'text' : p.type} onChange={(e) => update(i, { type: e.currentTarget.value as PropertyType, value: parseInput(e.currentTarget.value as PropertyType, displayValue(p.value)) })}>
                  {TYPES.map((ty) => <option key={ty.id} value={ty.id}>{t(ty.label)}</option>)}
                </select>
              )}
              {p.type === 'checkbox'
                ? <input type="checkbox" aria-label={p.key} checked={p.value === true} disabled={readOnly} onChange={(e) => update(i, { value: e.currentTarget.checked })} />
                : p.type === 'date' || p.type === 'datetime'
                  ? <input type={p.type === 'date' ? 'date' : 'datetime-local'} aria-label={p.key} value={displayValue(p.value)} readOnly={readOnly} onChange={(e) => update(i, { value: parseInput(p.type, e.currentTarget.value) })} />
                  : <input type="text" inputMode={p.type === 'number' ? 'decimal' : 'text'} aria-label={p.key} value={displayValue(p.value)} readOnly={readOnly} onChange={(e) => update(i, { value: parseInput(p.type, e.currentTarget.value) })} />}
              {!readOnly && <button class="icon" aria-label={t('Eigenschaft {k} entfernen', { k: p.key })} title={t('Entfernen')} onClick={() => set(props.filter((_, j) => j !== i))}>×</button>}
            </div>
          ))}
          {!readOnly && (
            <form class="prop add" onSubmit={(e) => {
              e.preventDefault();
              const k = newKey.trim();
              if (!validKey(k) || props.some((p) => p.key === k)) return;
              set([...props, { key: k, value: k === 'tags' || k === 'aliases' ? [] : null, type: k === 'tags' ? 'tags' : k === 'aliases' ? 'aliases' : 'text' }]);
              setNewKey('');
              onAdded?.();
            }}>
              <input aria-label={t('Name der neuen Eigenschaft')} placeholder={t('Neue Eigenschaft')} value={newKey} autoFocus={adding} onInput={(e) => setNewKey(e.currentTarget.value)} />
              <button type="submit" disabled={!validKey(newKey) || props.some((p) => p.key === newKey.trim())}>{t('Hinzufügen')}</button>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
