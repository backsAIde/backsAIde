import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ManifestError, PermissionSet, cleanHost, cleanScope, compareVersions, methodSpec, parseManifest, parsePermission, permissionString, scopeCovers } from '../src/index.js';

const base = {
  id: 'probe',
  name: 'Probe',
  version: '1.0.0',
  author: 'backsAIde',
  minAppVersion: '6.9.0',
  entries: { ui: 'view.js', server: 'server.js' },
  permissions: ['notes:read:Projekte', 'ui:command'],
  contributes: { commands: [{ id: 'go', title: 'Los' }] },
};

test('permission grammar: exactly the documented strings', () => {
  const ok: [string, string][] = [
    ['notes:read:/', 'notes:read:/'],
    ['notes:read:Projekte/Unter', 'notes:read:Projekte/Unter'],
    ['notes:write:Agenten', 'notes:write:Agenten'],
    ['index:read', 'index:read'],
    ['net:api.example.org', 'net:api.example.org'],
    ['secret:openrouter_key@openrouter.ai', 'secret:openrouter_key@openrouter.ai'],
    ['process:run:claude', 'process:run:claude'],
    ['process:terminal', 'process:terminal'],
    ['agent:config', 'agent:config'],
    ['schedule', 'schedule'],
  ];
  for (const [raw, canon] of ok) assert.equal(permissionString(parsePermission(raw)), canon, raw);
  const bad = [
    'notes:read:', 'notes:read:../x', 'notes:read:/abs', 'notes:read:a//b', 'notes:read:a/', 'notes:read:a\\b', 'notes:read:a/./b', 'notes:read: a',
    'net:127.0.0.1', 'net:localhost', 'net:*.example.org', 'net:Example.org', 'net:example.org:8443', 'net:example', 'net:printer.local', 'net:x.internal', 'net:0x7f.1',
    'secret:', 'secret:A', 'secret:a b', 'secret:openrouter_key', 'secret:k@', 'secret:k@localhost', 'process:run:', 'process:run:/usr/bin/claude', 'process:run:../x', 'process:*', 'fs:read', 'notes:delete:/', '', 'constructor', '__proto__',
  ];
  for (const raw of bad) assert.throws(() => parsePermission(raw), Error, raw);
  assert.throws(() => parsePermission(42));
});

test('folder scopes match whole path segments only, after NFC', () => {
  assert.equal(scopeCovers('Projekte', 'Projekte/a.md'), true);
  assert.equal(scopeCovers('Projekte', 'Projekte-Privat/a.md'), false);
  assert.equal(scopeCovers('Projekte', 'Projekte'), true);
  assert.equal(scopeCovers('Projekte', 'projekte/a.md'), false);
  assert.equal(scopeCovers('', 'x/y.md'), true);
  // "Ä" composed vs decomposed
  assert.equal(scopeCovers(cleanScope('Ärger') ?? 'x', 'Ärger/a.md'), true);
  assert.equal(cleanScope('/'), '');
  assert.equal(cleanHost('api.example.org'), 'api.example.org');
});

test('permission set: write implies read of the same scope; nothing else leaks', () => {
  const s = PermissionSet.parse(['notes:write:Agenten', 'notes:read:Projekte', 'net:api.example.org', 'secret:k@api.example.org', 'process:run:claude']);
  assert.equal(s.canRead('Agenten/x.md'), true);
  assert.equal(s.canWrite('Agenten/x.md'), true);
  assert.equal(s.canWrite('Projekte/x.md'), false);
  assert.equal(s.canRead('Privat/x.md'), false);
  assert.equal(s.net('api.example.org'), true);
  assert.equal(s.net('evil.example.org'), false);
  assert.equal(s.secret('k', 'api.example.org'), true);
  assert.equal(s.secret('k', 'evil.example.org'), false);
  assert.equal(s.secret('other', 'api.example.org'), false);
  assert.equal(s.run('claude'), true);
  assert.equal(s.run('bash'), false);
  assert.deepEqual(s.highPrivilege(), ['process:run:claude']);
});

test('manifest: canonical form, contributions need their rights', () => {
  const m = parseManifest(base, '6.9.0');
  assert.equal(m.id, 'probe');
  assert.deepEqual(m.permissions, ['notes:read:Projekte', 'ui:command']);
  assert.deepEqual(m.contributes.commands, [{ id: 'go', title: 'Los', menu: [], editor: false }]);
  const without = (patch: Record<string, unknown>): void => {
    assert.throws(() => parseManifest({ ...base, ...patch }), ManifestError, JSON.stringify(patch));
  };
  without({ permissions: ['notes:read:Projekte'] }); // command without ui:command
  without({ contributes: { views: [{ id: 'v', title: 'V' }] } });
  without({ contributes: { codeBlocks: ['x'] } });
  without({ contributes: { decorations: true } });
  without({ contributes: { completions: { triggers: ['@'] } } });
  without({ contributes: { schedules: [{ id: 's', title: 'S' }] } });
  without({ contributes: { events: ['index.changed'] } });
  without({ permissions: ['ui:command', 'schedule'], contributes: { schedules: [{ id: 's', title: 'S', run: { program: 'claude', args: ['-p'] } }] } });
  without({ permissions: ['ui:command'], contributes: { events: ['note.created'] } });
  without({ extra: true });
  without({ id: 'Bad' });
  without({ id: 'x' });
  without({ version: '1.0' });
  without({ entries: { ui: '../x.js' } });
  without({ entries: { ui: 'x.html' } });
  without({ entries: { style: 'x.js' } });
  without({ entries: {} });
  without({ name: '<b>x</b>' });
  without({ permissions: ['notes:read:Projekte', 'notes:read:Projekte', 'ui:command'] });
  without({ contributes: { commands: [{ id: 'go', title: 'a' }, { id: 'go', title: 'b' }] } });
  assert.throws(() => parseManifest(base, '6.8.0'), /newer/);
});

test('manifest: scheduled run arguments are fixed, parameters fill whole arguments only', () => {
  const sched = (run: unknown) => ({ ...base, permissions: [...base.permissions, 'schedule', 'process:run:claude'], contributes: { ...base.contributes, schedules: [{ id: 's', title: 'S', run }] } });
  const m = parseManifest(sched({ program: 'claude', args: ['-p', '{prompt}'], params: { prompt: { maxLength: 2000 } } }));
  assert.deepEqual(m.contributes.schedules[0]?.run?.args, ['-p', '{prompt}']);
  assert.throws(() => parseManifest(sched({ program: 'claude', args: ['--x={prompt}'], params: { prompt: { maxLength: 10 } } })), ManifestError);
  assert.throws(() => parseManifest(sched({ program: 'claude', args: ['{nope}'], params: {} })), ManifestError);
  assert.throws(() => parseManifest(sched({ program: 'bash', args: [] })), ManifestError);
});

test('rpc table: unknown and prototype names do not exist', () => {
  assert.equal(methodSpec('notes.read')?.side, 'server');
  for (const n of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'process.spawn', 'fs.read', '', 42]) assert.equal(methodSpec(n), null, String(n));
  assert.equal(compareVersions('6.10.0', '6.9.0') > 0, true);
});

test('review 6.9: unknown contribution fields are refused like unknown manifest fields', () => {
  assert.throws(() => parseManifest({ ...base, contributes: { commands: [{ id: 'go', title: 'Los' }], ribbon: true } }), ManifestError);
});
