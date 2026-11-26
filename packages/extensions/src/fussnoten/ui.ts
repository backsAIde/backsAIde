import { bsa, type ActiveNote } from '../_types/frame.js';
import { footnotesHtml, revealLine } from './view.js';

/**
 * Page part of "Fußnoten" (a sidebar view). Runs in a Worker (review 6.9c): it describes the list as HTML for the
 * frame runtime and jumps to a footnote when the runtime reports a click on it.
 */

const b = bsa();

void b.ready.then(async (init) => {
  if (init.role !== 'view') return;
  b.ui.onEvent((e) => {
    const line = revealLine(e.id);
    if (e.kind === 'click' && e.action === 'reveal' && line !== null) void b.editor.reveal(line);
  });
  b.on('active', (p) => b.ui.render(footnotesHtml(p as ActiveNote)));
  b.ui.render(footnotesHtml(((await b.editor.active().catch(() => null)) as ActiveNote | null) ?? { path: null }));
});
