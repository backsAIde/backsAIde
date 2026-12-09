import type { ComponentChildren } from 'preact';

/**
 * 7.2: the logo (round 11, "f3"). The dark version on its own dark tile in both themes (the owner's choice), served as
 * files of this server (CSP img-src 'self'). A click always leads to the start page.
 */

/**
 * The logo for the welcome, sign-in, setup and about pages. 9.0.0 (design audit P2.11, counter-check 19, app audit
 * P3.3): the app symbol on its dark tile (9.1.0, owner's wish: the fine head of the website logo, no tile), the word mark and "your private Second Brain" as real text, the same size on
 * every page. The text stays readable at any size (in the 84 KB picture it was tiny), and the small symbol is there at
 * once; until it has loaded, its tile shows in the brand colour. `small` is kept for callers; both look the same now.
 */
export function LogoCard({ onHome }: { onHome(): void; small?: boolean }) {
  return (
    <button type="button" class="logo-card" aria-label="backsAIde, zur Startseite" onClick={onHome}>
      <img class="logo-icon" src="./logo-kopf.svg" alt="" width={81} height={90} decoding="async" />
      <span class="logo-word" aria-hidden="true">backs<b>AI</b>de</span>
      <span class="logo-sub" aria-hidden="true">your private Second Brain</span>
    </button>
  );
}

/** The product name in running text with "AI" in the accent colour. Plain inline spans, so screen readers read one word. */
export function Name() {
  return <span class="brand-name">backs<span class="ai">AI</span>de</span>;
}

/** An already translated text with every "backsAIde" shown as <Name />, so translation keys stay as they are. */
export function branded(text: string): ComponentChildren {
  const parts = text.split('backsAIde');
  return parts.length === 1 ? text : parts.flatMap((p, i) => (i === 0 ? [p] : [<Name key={i} />, p]));
}

/** The small mark (7.4.5: back at the top; 7.4.2 had it in the footer): the simplified icon on its tile and the word mark as text. */
export function BrandMark({ onHome }: { onHome(): void }) {
  return (
    <button type="button" class="brand" aria-label="backsAIde, zur Startseite" onClick={onHome}>
      {/* 9.1.0 (owner's wish 08.12.): the word mark of the website, as large as the top bar allows; the letters are light
          on the dark theme and dark on the light one (the stylesheet shows one of the two). */}
      <img class="brand-wort brand-wort--dunkel" src="./logo-wort.svg" alt="" width={243} height={40} />
      <img class="brand-wort brand-wort--hell" src="./logo-wort-hell.svg" alt="" width={243} height={40} />
    </button>
  );
}
