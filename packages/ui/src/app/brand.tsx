import type { ComponentChildren } from 'preact';

/**
 * 7.2: the logo (round 11, "f3"). The dark version on its own dark tile in both themes (the owner's choice), served as
 * files of this server (CSP img-src 'self'). A click always leads to the start page.
 */

/** The full logo (bust, word mark, "your private Second Brain"; 7.6.0: "private" added) as a card, for the welcome, sign-in, setup and about pages. */
export function LogoCard({ onHome, small = false }: { onHome(): void; small?: boolean }) {
  return (
    <button type="button" class={`logo-card${small ? ' small' : ''}`} aria-label="backsAIde, zur Startseite" onClick={onHome}>
      <img src="./logo.svg" alt="" width={1000} height={820} decoding="async" />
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
      <img class="brand-icon" src="./icon.svg" alt="" width={28} height={28} />
      <span class="brand-word" aria-hidden="true">backs<b>AI</b>de</span>
    </button>
  );
}
