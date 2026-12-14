import { EDITION, INTERN, VERSION } from './version.generated.js';

/**
 * 8.4.0: two editions with the same version number: "backsAIde 8.4.0" (standard) and "backsAIde 8.4.0 J/A" (with the
 * J/A surfaces of the Agenten-Cockpit). The technical version stays x.y.z (updates compare only
 * that); the edition is a build constant (scripts/edition.mjs).
 */
export type Edition = 'standard' | 'ja';

export { EDITION };

export const isEdition = (v: unknown): v is Edition => v === 'standard' || v === 'ja';

/** A version as people see it ("8.4.0 J/A" for the J/A edition; 9.1.7: "9.1.7 I J/A" for an internal build). */
export const versionLabel = (version: string, edition: Edition, intern = false): string => `${version}${intern ? ' I' : ''}${edition === 'ja' ? ' J/A' : ''}`;

/** The version of this program as people see it. */
export const VERSION_LABEL = versionLabel(VERSION, EDITION, INTERN);
