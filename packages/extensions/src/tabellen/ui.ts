import { bsa, type CommandContext } from '../_types/frame.js';
import { tableOp, type TableOp } from './logic.js';
import { compactTableHtml } from './view.js';

/** Page part of "Tabellen bearbeiten": every command works on the table under the cursor and hands back one change. */

const b = bsa();
const OPS: TableOp[] = ['formatieren', 'zeile-unten', 'spalte-rechts', 'zeile-loeschen', 'spalte-loeschen', 'sortieren-auf', 'sortieren-ab'];

for (const op of OPS) {
  b.register.command(op, (ctx: CommandContext) => {
    if (typeof ctx.text !== 'string' || !ctx.selection) return null;
    const change = tableOp(ctx.text, ctx.selection.from, op);
    if (!change) return { notice: 'Der Cursor steht in keiner Tabelle (oder die Tabelle hat dafür zu wenig Zeilen oder Spalten).' };
    return { changes: [change] };
  });
}

/** View type "Kompakte Tabelle" for Ansichten: the rows as a dense table with the note name first (drawn by the runtime). */
void b.ready.then((init) => {
  if (init.role !== 'view' || init.view !== 'base:kompakt') return;
  b.on('baseView', (p) => b.ui.render(compactTableHtml(p as { columns: { label: string }[]; rows: { path: string; cells: string[] }[] })));
});
