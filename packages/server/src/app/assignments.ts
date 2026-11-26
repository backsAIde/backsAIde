import { assigneeKey, parseTask, taskAssignees } from '@backsaide/core';
import type { Principal, VaultService } from './vaults.js';

/**
 * 7.5 "Aufgaben zuweisen": tasks assigned to people by name in the task line (`@Paula`, `@[Paula Muster]`, see
 * core/assign.ts). Everything here is computed only from notes the caller may read (the same `reader` filter as every
 * index query), so a note closed to the caller adds nothing: no path, no text and no count. A written name counts for
 * a person when it equals the display name of a member of that vault (case and `_`/space do not matter); a name that
 * matches no member stays as written (it is in a note the caller reads anyway). Never for Claude connections (the
 * names of members are not for the model, review 6.1, IR-8); Claude reads the plain task lines through its own tool.
 */

export const MAX_ASSIGNED = 1000;

export interface AssignedTask {
  vaultId: string;
  vaultName: string;
  path: string;
  line: number;
  status: string;
  done: boolean;
  /** The line after the checkbox, as written (the toggle checks it). */
  text: string;
  description: string;
  due: string | null;
  /** Names as written in the line. */
  assignees: string[];
}

export interface PersonTasks {
  /** The member, or null for a name that matches no member of the vault. */
  userId: string | null;
  name: string;
  open: number;
  done: number;
  /** Open tasks (at most `MAX_ASSIGNED` over all people), earliest due date first. */
  tasks: AssignedTask[];
}

/** Open before done, then by due date (none last), then by vault, path and line. */
function order(a: AssignedTask, b: AssignedTask): number {
  if (a.done !== b.done) return a.done ? 1 : -1;
  if (a.due !== b.due) return a.due === null ? 1 : b.due === null ? -1 : a.due.localeCompare(b.due);
  return a.vaultName.localeCompare(b.vaultName) || a.path.localeCompare(b.path) || a.line - b.line;
}

/** The assigned tasks of one vault the caller may read (index tasks, rights-filtered). */
function assignedIn(vaults: VaultService, p: Principal, vaultId: string, status: 'open' | 'all'): AssignedTask[] {
  const rec = vaults.vault(vaultId);
  if (!rec || !vaults.sees(p, vaultId)) return [];
  const out: AssignedTask[] = [];
  for (const t of vaults.index(vaultId).tasks(vaults.reader(p, vaultId), status)) {
    const assignees = taskAssignees(t.text);
    if (assignees.length === 0) continue;
    const item = parseTask(t.path, t);
    out.push({ vaultId, vaultName: rec.name, path: t.path, line: t.line, status: t.status, done: t.done, text: t.text, description: item.description, due: item.due, assignees });
  }
  return out;
}

/** "Meine Aufgaben": tasks naming the person, over every vault they see, open first. */
export function myTasks(vaults: VaultService, p: Principal, displayName: string, status: 'open' | 'all'): { tasks: AssignedTask[]; total: number } {
  const me = assigneeKey(displayName);
  if (!me) return { tasks: [], total: 0 };
  const all: AssignedTask[] = [];
  for (const v of vaults.vaultsFor(p)) {
    for (const t of assignedIn(vaults, p, v.id, status)) if (t.assignees.some((n) => assigneeKey(n) === me)) all.push(t);
  }
  all.sort(order);
  return { tasks: all.slice(0, MAX_ASSIGNED), total: all.length };
}

/** Open and done tasks per person in one vault, from the notes the caller may read; every member is listed. */
export function taskOverview(vaults: VaultService, p: Principal, vaultId: string): PersonTasks[] {
  const members = vaults.members(vaultId);
  const people = new Map<string, PersonTasks>();
  for (const m of members) people.set(`u:${m.userId}`, { userId: m.userId, name: m.name, open: 0, done: 0, tasks: [] });
  const byName = new Map<string, string[]>();
  for (const m of members) {
    const k = assigneeKey(m.name);
    byName.set(k, [...(byName.get(k) ?? []), `u:${m.userId}`]);
  }
  const tasks = assignedIn(vaults, p, vaultId, 'all').sort(order);
  let listed = 0;
  for (const t of tasks) {
    for (const name of t.assignees) {
      const k = assigneeKey(name);
      // Two members with the same display name both get the task (the line cannot tell them apart).
      const keys = byName.get(k) ?? [`n:${k}`];
      for (const key of keys) {
        let person = people.get(key);
        if (!person) {
          person = { userId: null, name, open: 0, done: 0, tasks: [] };
          people.set(key, person);
        }
        if (t.done) person.done++;
        else {
          person.open++;
          if (listed < MAX_ASSIGNED) {
            person.tasks.push(t);
            listed++;
          }
        }
      }
    }
  }
  return [...people.values()].sort((a, b) => (a.userId === null) !== (b.userId === null) ? (a.userId === null ? 1 : -1) : b.open - a.open || a.name.localeCompare(b.name));
}
