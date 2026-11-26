import { bsa, type ActiveNote } from '../_types/frame.js';
import { countText, statusText } from './logic.js';

const b = bsa();
let chars = true;
let last: ActiveNote = { path: null };

const show = (): void => void b.ui.status(last.path && typeof last.text === 'string' ? statusText(countText(last.text), chars) : '').catch(() => undefined);

void b.ready.then(async (init) => {
  if (init.role !== 'background') return;
  const s = (await b.settings().catch(() => ({}))) as { zeichen?: unknown };
  chars = s.zeichen !== false;
  b.on('active', (p) => {
    last = p as ActiveNote;
    show();
  });
  last = ((await b.editor.active().catch(() => null)) as ActiveNote | null) ?? { path: null };
  show();
});
