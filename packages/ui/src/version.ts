/** True when version `a` ("2.1.0") is newer than `b`. Unparsable input counts as not newer. */
export function isNewer(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  if ([...pa, ...pb].some((n) => !Number.isInteger(n))) return false;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return false;
}

declare const __APP_VERSION__: string;
/** Version of this page (set by the build; "dev" in tests). */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';

declare const __APP_EDITION__: string;
/** 8.4.0: the edition of this page ("ja": backsAIde J/A; set by the build from BACKSAIDE_EDITION; "standard" in tests). */
export const APP_EDITION: 'standard' | 'ja' = typeof __APP_EDITION__ === 'string' && __APP_EDITION__ === 'ja' ? 'ja' : 'standard';

/** 8.4.0: a version as people see it: "8.4.0 J/A" for the J/A edition, else the plain number. */
export function versionLabel(version: string, edition: unknown): string {
  return edition === 'ja' ? `${version} J/A` : version;
}
