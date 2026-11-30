
/**
 * 8.4.0: the standard edition has no agent mark (agent-brand.ts is J/A only, see scripts/edition.mjs). The method
 * `ui.brand` is refused there like an unknown value, and nothing is stored in the browser.
 */

/** 8.4.2: self-contained, see surfaces.standard.ts of the cockpit. */
export type AgentBrand = 'agentic-os' | 'jarvis';

export const BRAND_EXTENSION = 'agenten-cockpit';

export const parseAgentBrand: (v: unknown) => AgentBrand | null | undefined = () => undefined;

export const setAgentBrand: (b: AgentBrand | null) => void = () => undefined;
