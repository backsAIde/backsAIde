/**
 * 9.1.19 (owner, 19.12.2026): the look of the probe server's agent ("Agentic OS" in Sebastian's style or "Cockpit").
 * With "Agentic OS" the whole page gets red accents (`data-look="agentic"` on the root, styles.css). Only a display
 * choice, kept in the browser like the agent brand (agent-brand.ts); nothing secret.
 */
export type AgentLook = 'agentic' | 'cockpit';

const KEY = 'bsa-agent-look';

export function parseLook(v: unknown): AgentLook | null {
  return v === 'agentic' || v === 'cockpit' ? v : null;
}

export function storedLook(): AgentLook | null {
  try {
    return parseLook(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

/** Shows the look on the page; `remember` keeps it for the next visit. `null` takes the red accents away. */
export function applyLook(look: AgentLook | null, remember = true, root: HTMLElement = document.documentElement): void {
  if (look === 'agentic') root.dataset.look = 'agentic';
  else delete root.dataset.look;
  if (!remember || look === null) return;
  try {
    localStorage.setItem(KEY, look);
  } catch {
    // Private mode without storage: the look holds for this visit only.
  }
}
