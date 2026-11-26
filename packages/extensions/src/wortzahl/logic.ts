/**
 * Counting words and characters of a note (own rules): the properties header and %%comments%% do not count, code
 * counts as text; a word is a run of letters or digits (also with inner hyphens or apostrophes), CJK characters
 * count one word each. Characters: all visible characters and spaces of the counted text, without line breaks.
 */
export function countText(text: string): { words: number; chars: number } {
  let body = text.replace(/\r\n/g, '\n');
  if (body.startsWith('---\n')) {
    const end = body.indexOf('\n---', 4);
    if (end >= 0) body = body.slice(body.indexOf('\n', end + 4) + 1 || body.length);
  }
  body = body.replace(/%%[\s\S]*?%%/g, '');
  const cjk = body.match(/[぀-ヿ㐀-䶿一-鿿가-힯]/g)?.length ?? 0;
  const rest = body.replace(/[぀-ヿ㐀-䶿一-鿿가-힯]/g, ' ');
  const words = rest.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
  return { words: words + cjk, chars: body.replace(/\n/g, '').length };
}

export function statusText(c: { words: number; chars: number }, chars: boolean): string {
  const w = `${c.words.toLocaleString('de-DE')} ${c.words === 1 ? 'Wort' : 'Wörter'}`;
  return chars ? `${w}, ${c.chars.toLocaleString('de-DE')} Zeichen` : w;
}
