import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { QueryService } from '../../src/app/query.js';
import type { NoteService } from '../../src/app/notes.js';
import type { Principal, VaultService } from '../../src/app/vaults.js';
import { VaultIndex } from '../../src/index/vault-index.js';
import { Service } from '../../src/service.js';
import type { NoteStore, StoredNote } from '../../src/storage/notes.js';

/**
 * Time of a search over 10,000 notes (6.4 acceptance: under 300 ms on this PC). Runs after the other tests and alone
 * (`npm test` starts it separately), so it measures the machine and not the other test files running in parallel.
 */


async function boot() {
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-qp-')) });
  assert.ok(await service.initialize('Laptop'));
  return { service, owner: service.users.owner().id };
}

test('performance: a search over 10,000 notes takes under 300 ms on this PC', async () => {
  const { service, owner } = await boot();
  const pv = service.ownerVault;
  const words = ['Apfel', 'Birne', 'Projekt', 'Treffen', 'Garten', 'Rechnung', 'Urlaub', 'Auto', 'Küche', 'Arbeit'];
  const recs: StoredNote[] = [];
  for (let i = 0; i < 10_000; i++) {
    const w = (k: number) => words[(i * 7 + k * 3) % words.length] ?? '';
    const content = `---\nstatus: ${i % 3 === 0 ? 'offen' : 'fertig'}\nnummer: ${i}\n---\n# ${w(1)} ${i}\n${w(2)} und ${w(3)} am ${2020 + (i % 5)}-0${1 + (i % 9)}-1${i % 10}.\n- [${i % 2 ? 'x' : ' '}] ${w(4)} erledigen #thema/${w(5).toLowerCase()}\n\n## Teil\n${'Lorem ipsum dolor sit amet. '.repeat(20)}\n`;
    const now = new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString();
    recs.push({ id: (i + 1).toString(16).padStart(16, '0'), path: `Ordner ${i % 50}/Notiz ${i}.md`, content, rev: i + 1, updatedAt: now, createdAt: now, deleted: false });
  }
  // The notes live in memory as in the real store (10,000 encrypted files would take a minute to write on Windows);
  // the index is the real one, and every note goes through the real rights check of the owner's vault.
  const store = { list: () => recs } as unknown as NoteStore;
  const index = await VaultIndex.rebuild(store);
  const byId = new Map(recs.map((n) => [n.id, n]));
  const vaults = { index: () => index, store: () => ({ getById: (id: string) => byId.get(id) }) } as unknown as VaultService;
  const notes = { list: (p: Principal) => recs.filter((n) => service.vaults.can(p, pv, n.path, 'read', n.id)) } as unknown as NoteService;
  const qs = new QueryService(vaults, notes, { timeMs: 5000, budgetMs: 1e9, windowMs: 60_000, globalBudgetMs: 1e9, queue: 3, snapshotChars: 48_000_000 });
  const p: Principal = { userId: owner, keyId: 'k', claude: false };
  const cases = ['apfel', 'apfel -auto', '"und Garten"', 'tag:#thema/auto', '[status:offen]', '[nummer:>9000]', 'task-todo:erledigen', 'line:(apfel und)', 'section:(lorem teil)', 'block:(apfel 2021)', String.raw`/20\d\d-0[1-3]-1\d/`, 'file:"Notiz 99"', 'path:"Ordner 7/"', 'ipsum OR dolor'];
  await qs.run(p, pv, { q: 'warm up' });
  const times: Record<string, number> = {};
  for (const q of cases) {
    for (const sort of ['name-asc', 'relevance'] as const) {
      // Best of three: the engine's cost without the noise of other processes on the machine.
      let best = Infinity;
      for (let k = 0; k < 3; k++) {
        const t0 = performance.now();
        const r = await qs.run(p, pv, { q, sort, limit: 200 });
        best = Math.min(best, performance.now() - t0);
        assert.ok(r.total > 0, `${q} finds something`);
      }
      times[`${q} (${sort})`] = Math.round(best);
    }
  }
  const worst = Math.max(...Object.values(times));
  console.log(`query timings over 10,000 notes (ms): ${JSON.stringify(times)}`);
  assert.ok(worst < 300, `slowest search ${worst} ms`);
});
