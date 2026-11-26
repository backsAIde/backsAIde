import type { BaseResult, DqlResult, PropertyValue, TasksResult } from '@backsaide/core';
import { ApiError, api } from '../api.js';
import { t } from '../i18n.js';

/** REST calls of the views of 6.7. Everything is computed on the server with the reader's rights. */

export interface BaseBody {
  path?: string;
  source?: string;
  view?: string | number;
  this?: string;
  search?: string;
  sort?: { property: string; direction: 'ASC' | 'DESC' }[];
  maxRows?: number;
  /** The rows for a view type of this extension (computed with its folders too, review 6.9c R69C-5). */
  ext?: string;
}

export const runBase = (vault: string, body: BaseBody): Promise<BaseResult> => api<BaseResult>('POST', `/v3/vaults/${vault}/base`, body);

export const runDql = (vault: string, q: string, self: string): Promise<DqlResult> => api<DqlResult>('POST', `/v3/vaults/${vault}/dql`, { q, ...(self ? { this: self } : {}) });

export const runTasks = (vault: string, q: string | null): Promise<TasksResult> => api<TasksResult>('POST', `/v3/vaults/${vault}/tasks/query`, q === null ? {} : { q });

export const setProperty = (vault: string, note: string, name: string, value: PropertyValue | undefined): Promise<unknown> =>
  api('POST', `/v3/vaults/${vault}/notes/${note}/property`, value === undefined ? { name, remove: true } : { name, value });

export const toggleTask = (vault: string, note: string, line: number, text: string, done: boolean): Promise<unknown> =>
  api('POST', `/v3/vaults/${vault}/notes/${note}/task`, { line, text, done });

/** A failure as a short sentence for the person. */
export function problem(e: unknown): string {
  if (e instanceof ApiError) {
    const msg = typeof e.body.message === 'string' ? e.body.message : '';
    switch (e.code) {
      case 'bad_base': return t('Fehler in der Abfrage: {m}', { m: msg });
      case 'bad_request': return msg ? t('Nicht möglich: {m}', { m: msg }) : t('Nicht möglich.');
      case 'base_timeout': return t('Die Abfrage dauerte zu lange. Bitte die Filter enger fassen.');
      case 'base_too_large': return t('Die Abfrage braucht zu viel Speicher. Bitte die Filter enger fassen.');
      case 'base_budget': return t('Zu viele aufwendige Abfragen. Bitte kurz warten.');
      case 'not_found': return t('Nicht gefunden.');
      case 'conflict': return t('Die Notiz wurde inzwischen geändert. Bitte noch einmal versuchen.');
      case 'forbidden': return t('Dafür fehlt das Recht.');
      default: return t('Der Server ist nicht erreichbar.');
    }
  }
  return t('Der Server ist nicht erreichbar.');
}

/** 7.5 "Aufgaben zuweisen": one task assigned by `@Name` (server: app/assignments.ts). */
export interface AssignedTask {
  vaultId: string;
  vaultName: string;
  path: string;
  line: number;
  status: string;
  done: boolean;
  text: string;
  description: string;
  due: string | null;
  assignees: string[];
}

export interface PersonTasks {
  userId: string | null;
  name: string;
  open: number;
  done: number;
  tasks: AssignedTask[];
}

export const myTasks = (all: boolean): Promise<{ tasks: AssignedTask[]; total: number }> => api('GET', `/v3/tasks/mine${all ? '?status=all' : ''}`);

export const taskOverview = (vault: string): Promise<{ people: PersonTasks[] }> => api('GET', `/v3/vaults/${vault}/tasks/overview`);

/** Display names of a vault's members for `@` completion, fetched once a minute at most (empty until the first answer). */
const people = new Map<string, { at: number; names: string[] }>();
export function vaultPeople(vault: string): string[] {
  const hit = people.get(vault);
  if (!hit || Date.now() - hit.at > 60_000) {
    people.set(vault, { at: Date.now(), names: hit?.names ?? [] });
    void api<{ members: { name: string }[] }>('GET', `/v3/vaults/${vault}/members`).then((r) => {
      people.set(vault, { at: Date.now(), names: r.members.map((m) => m.name).sort((a, b) => a.localeCompare(b, 'de')) });
    }, () => undefined);
  }
  return hit?.names ?? [];
}
