/** Turns what a person typed into a valid note path. A folder only exists through the notes in it, so "Ordner/" creates "Ordner/Neue Notiz.md". */

const MAX_PATH = 300;
export const DEFAULT_TITLE = 'Neue Notiz';

export function notePathFromInput(raw: string): string | null {
  const text = raw.replace(/\\/g, '/').replace(/[\u0000-\u001f\u007f]/g, '');
  const endsWithSlash = /\/\s*$/.test(text);
  const parts = text
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s !== '' && s !== '.' && s !== '..');
  // "/Pi" (leading slash, one word) is how people write a folder name
  const folderOnly = parts.length === 1 && /^\s*\//.test(text);
  if ((endsWithSlash || folderOnly) && parts.length > 0) parts.push(DEFAULT_TITLE);
  const last = parts.length - 1;
  if (last < 0) return null;
  parts[last] = (parts[last] ?? '').replace(/\.md$/i, '').trim();
  if (parts[last] === '') return null;
  if (/^[a-zA-Z]:/.test(parts[0] ?? '')) parts[0] = (parts[0] ?? '').replace(':', '-');
  const path = `${parts.join('/')}.md`.normalize('NFC');
  return path.length > MAX_PATH ? null : path;
}
