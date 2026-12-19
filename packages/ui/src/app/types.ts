import { api, nativeBridge } from "../api.js";

/** Imprint data of the person or company that runs this server (set once in the first-run setup). */
export interface Operator {
  kind: 'person' | 'company';
  name: string;
  street: string;
  zip: string;
  city: string;
  country: string;
  email: string;
  phone?: string;
  vatId?: string;
  register?: string;
  representative?: string;
  /** A private server that does not publish its imprint: only "Privater Server" is known publicly. */
  hidden?: boolean;
}

/** Reads the operator: from the server, and on the phone also from its own encrypted store when the server is not reachable. */
export async function loadOperator(): Promise<{ configured: boolean; operator: Operator | null } | null> {
  const nb = nativeBridge();
  try {
    const r = await api<{ configured: boolean; operator: Operator | null }>('GET', '/v2/operator');
    if (nb && r.operator) void nb.setOperator(JSON.stringify(r.operator));
    return r;
  } catch {
    if (!nb) return null;
    try {
      const o = JSON.parse(await nb.operator()) as Operator;
      return o && typeof o.name === 'string' ? { configured: true, operator: o } : null;
    } catch {
      return null;
    }
  }
}

export interface ReserveState {
  confirmed: boolean;
  pending: boolean;
  /** The confirmed reserve key is from before 5.6.2 and should be made anew. */
  renew?: boolean;
  usedAt: string | null;
  emergencyReadyAt: number | null;
  emergencyEnabled: boolean;
}

export interface MfaState {
  enabled: boolean;
  backupLeft: number;
  resetAt: string | null;
  required: boolean;
}

export interface BackupOffer { count: number; bytes: number; days: number }
export interface BackupState { automatic: boolean; lastAuto: string | null; lastAutoError: string | null; lastDownload: string | null; notes: number; keep: number; offerDays: number; offer: BackupOffer | null }

export type KeysTab = 'devices' | 'pair' | 'reserve' | 'mfa' | 'claude';
/** Tabs of the Verwaltung (admin.tsx); 8.6.0: here, so the search can open any of them. */
export type AdminTab = 'overview' | 'users' | 'devices' | 'vaults' | 'archive' | 'applications' | 'backup' | 'health' | 'modules' | 'invites' | 'speicher' | 'hilfe';
export type LegalDoc = 'impressum' | 'datenschutz' | 'bedingungen' | 'lizenzen';
