import { moveCard, parseBoard } from '@backsaide/core';
import { useState } from 'preact/hooks';
import { t } from '../i18n.js';

/**
 * A Markdown Kanban board of the Kanban plugin (6.7): lanes from `## headings`, cards from the list items below them.
 * Moving a card (drag or the menu of the card) changes only the card's lines; the note saves as with any other edit
 * (live, when the note is open as a live document).
 */
export function BoardView({ text, canWrite, onChange }: { text: string; canWrite: boolean; onChange(next: string): void }) {
  const lanes = parseBoard(text);
  const [over, setOver] = useState<number | null>(null);
  if (!lanes) return null;
  const move = (from: { lane: number; index: number }, to: { lane: number; index: number }): void => {
    const next = moveCard(text, from, to);
    if (next !== null && next !== text) onChange(next);
  };
  return (
    <div class="base-kanban board" role="list" aria-label={t('Kanban-Board')}>
      {lanes.map((lane, li) => (
        <section key={`${li}:${lane.title}`} class={`base-kanban-col${over === li ? ' over' : ''}`} data-lane={lane.title} role="listitem"
          onDragOver={(e) => { if (canWrite) { e.preventDefault(); setOver(li); } }}
          onDragLeave={() => setOver(null)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(null);
            const [l, i] = (e.dataTransfer?.getData('text/x-bsa-card') ?? '').split(':').map(Number);
            if (Number.isInteger(l) && Number.isInteger(i)) move({ lane: l as number, index: i as number }, { lane: li, index: lane.cards.length });
          }}>
          <h4>{lane.title} <span class="muted">{lane.cards.length}</span></h4>
          {lane.cards.map((c, ci) => (
            <div key={`${c.line}`} class={`base-card base-kanban-card${c.done ? ' done' : ''}`} data-card={c.text.split('\n')[0]} draggable={canWrite} onDragStart={(e) => e.dataTransfer?.setData('text/x-bsa-card', `${li}:${ci}`)}>
              <div class="base-card-title">{c.text}</div>
              {canWrite && lanes.length > 1 && (
                <select class="base-move" aria-label={t('In Spalte verschieben')} value={String(li)} onChange={(e) => {
                  const to = Number((e.target as HTMLSelectElement).value);
                  if (to !== li) move({ lane: li, index: ci }, { lane: to, index: lanes[to]?.cards.length ?? 0 });
                }}>
                  {lanes.map((o, oi) => <option key={oi} value={String(oi)}>{o.title}</option>)}
                </select>
              )}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
