import { EDITION, VERSION } from './version.generated.js';

/**
 * 8.4.0: two editions with the same version number: "backsAIde 8.4.0" (standard) and "backsAIde 8.4.0 J/A" (with the
 * J/A surfaces of the Agenten-Cockpit). The technical version stays x.y.z (updates compare only
 * that); the edition is a build constant (scripts/edition.mjs).
 */
export type Edition = 'standard' | 'ja';

export { EDITION };

export const isEdition = (v: unknown): v is Edition => v === 'standard' || v === 'ja';

/** A version as people see it ("8.4.0 J/A" for the J/A edition). */
export const versionLabel = (version: string, edition: Edition): string => (edition === 'ja' ? `${version} J/A` : version);

/** The version of this program as people see it. */
export const VERSION_LABEL = versionLabel(VERSION, EDITION);
