import type { ComponentChildren } from 'preact';

/** 8.4.0: the standard edition has no agent mark next to the logo (agent-mark.tsx is J/A only, see scripts/edition.mjs). */
export function BrandGroup({ children }: { children: ComponentChildren }) {
  return <>{children}</>;
}
