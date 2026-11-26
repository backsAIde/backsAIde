import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync, unzipSync } from 'fflate';
import { createHttpServer } from '../src/http.js';
import { mcpHandler } from '../src/mcp.js';
import { Service } from '../src/service.js';
import { downloadHandler } from '../src/download.js';
import { SkillStore } from '../src/skills/store.js';
import { parseFrontMatter, checkFrontMatter, cleanSkillPath } from '../src/skills/skillmd.js';
import { ROUTER_SKILL_MD } from '../src/skills/router.js';

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));
const enc = (s: string) => new TextEncoder().encode(s);
const md = (name: string, desc: string, extra = '') => enc(`---\nname: ${name}\ndescription: ${desc}\n${extra}---\n\n# ${name}\nDo the thing.\n`);

async function boot() {
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-s-')) });
  const first = await service.initialize('Test');
  assert.ok(first);
  const mcp = mcpHandler(service);
  const dl = downloadHandler(null);
  const srv = createHttpServer(service, async (req, res, s, url) => (await mcp(req, res, s, url)) || dl(req, res, s, url));
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const login = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: first.token }) });
  assert.equal(login.status, 200);
  const cookie = `bsa_session=${/bsa_session=([^;]+)/.exec(login.headers.get('set-cookie') ?? '')![1]}`;
  const web = (method: string, path: string, body?: BodyInit, type = 'application/json', extra: Record<string, string> = {}) => fetch(base + path, { method, headers: { cookie, 'content-type': type, origin: base, ...extra }, ...(body === undefined ? {} : { body }) });
  const app = (method: string, path: string, body?: BodyInit) => fetch(base + path, { method, headers: { authorization: `Bearer ${first.token}` }, ...(body === undefined ? {} : { body }) });
  let n = 0;
  const rpc = async (method: string, params?: unknown) => {
    const r = await fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${first.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) });
    return (await r.json()) as any;
  };
  const tool = async (name: string, args: Record<string, unknown>) => {
    const r = await rpc('tools/call', { name, arguments: args });
    return { error: r.result.isError === true, text: r.result.content[0].text as string };
  };
  return { service, base, web, app, rpc, tool };
}

test('front matter: plain, quoted and block values; name rules', () => {
  const a = parseFrontMatter('---\nname: my-skill\ndescription: "Does: things"\nlicense: MIT\n---\nbody');
  assert.deepEqual(a.fm, { name: 'my-skill', description: 'Does: things', license: 'MIT' });
  const b = parseFrontMatter('---\nname: x\ndescription: >\n  first line\n  second line\nmetadata:\n  version: 1\n---\n');
  assert.equal(b.fm.description, 'first line second line');
  assert.throws(() => checkFrontMatter({ name: 'Bad Name', description: 'd' }, 'x'));
  assert.throws(() => checkFrontMatter({ name: 'ok', description: '' }, 'ok'));
  assert.equal(checkFrontMatter({ description: 'd' }, 'from-folder').name, 'from-folder');
  assert.equal(cleanSkillPath('../etc/passwd'), null);
  assert.equal(cleanSkillPath('/abs'), null);
  assert.equal(cleanSkillPath('a\\b.md'), 'a/b.md');
  assert.equal(cleanSkillPath('scripts/run.sh'), 'scripts/run.sh');
});

test('store: encrypted on disk, names hidden, trash, restore, purge, survives reopening', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-st-'));
  const key = randomBytes(32);
  const s = await SkillStore.open(dir, key);
  const m = await s.put({ name: 'geheim-skill', description: 'Streng geheime Anleitung', license: 'MIT', source: 'test', files: [{ path: 'SKILL.md', data: md('geheim-skill', 'Streng geheime Anleitung') }, { path: 'scripts/x.py', data: enc('print(1)') }] });
  assert.equal(m.hasScripts, true);
  for (const f of await readdir(dir)) {
    assert.ok(!f.includes('geheim'));
    assert.ok(!(await readFile(join(dir, f))).includes(Buffer.from('geheime')));
  }
  const again = await SkillStore.open(dir, key);
  assert.equal(again.meta('geheim-skill')?.description, 'Streng geheime Anleitung');
  assert.equal((await again.file('geheim-skill', 'scripts/x.py'))?.toString(), 'print(1)');
  await assert.rejects(SkillStore.open(dir, randomBytes(32)));
  await again.trash('geheim-skill');
  assert.equal(again.usable('geheim-skill'), null);
  assert.equal(again.list(true).length, 1);
  await again.restore('geheim-skill');
  assert.ok(again.usable('geheim-skill'));
  await again.purge('geheim-skill');
  assert.equal((await readdir(dir)).length, 0);
});

test('store refuses programs, unsafe paths, missing SKILL.md and too many files', async () => {
  const s = await SkillStore.open(await mkdtemp(join(tmpdir(), 'bsa-st-')), randomBytes(32));
  const base = { name: 'a', description: 'd', license: '', source: 't' };
  await assert.rejects(s.put({ ...base, files: [{ path: 'SKILL.md', data: md('a', 'd') }, { path: 'tool.exe', data: new Uint8Array([0x4d, 0x5a, 0, 0]) }] }), /ausführbares Programm/);
  await assert.rejects(s.put({ ...base, files: [{ path: 'SKILL.md', data: md('a', 'd') }, { path: 'bin/x', data: new Uint8Array([0x7f, 0x45, 0x4c, 0x46]) }] }), /ausführbares Programm/);
  await assert.rejects(s.put({ ...base, files: [{ path: 'SKILL.md', data: md('a', 'd') }, { path: '../x.md', data: enc('x') }] }), /Unzulässiger/);
  await assert.rejects(s.put({ ...base, files: [{ path: 'README.md', data: enc('x') }] }), /SKILL.md fehlt/);
  await assert.rejects(s.put({ ...base, files: Array.from({ length: 513 }, (_, i) => ({ path: i === 0 ? 'SKILL.md' : `f${i}.md`, data: enc('x') })) }));
});

test('import: many skills from one ZIP, junk skipped, bad ones reported, existing ones only replaced when ticked', async () => {
  const { web, service } = await boot();
  const zip = zipSync({
    'skills/alpha/SKILL.md': md('alpha', 'Alpha skill', 'license: ISC\n'),
    'skills/alpha/references/guide.md': enc('guide'),
    'skills/beta/SKILL.md': md('beta', 'Beta skill'),
    'skills/beta/scripts/run.sh': enc('#!/bin/sh\necho hi'),
    'skills/Bad Name/SKILL.md': md('Bad Name', 'x'),
    'skills/.DS_Store': enc('junk'),
    '__MACOSX/skills/alpha/._SKILL.md': enc('junk'),
    'skills/loose.txt': enc('not in a skill'),
  });
  const dry = await (await web('POST', '/v2/skills/import?name=skills.zip&dry=1', zip, 'application/zip')).json();
  assert.equal(dry.ok, true);
  assert.deepEqual(dry.candidates.map((c: any) => c.name).sort(), ['Bad Name', 'alpha', 'beta']);
  assert.ok(dry.candidates.find((c: any) => c.name === 'Bad Name').error);
  assert.equal(dry.candidates.find((c: any) => c.name === 'beta').hasScripts, true);
  assert.equal(service.skills.list().length, 0, 'dry run writes nothing');
  const real = await (await web('POST', '/v2/skills/import?name=skills.zip', zip, 'application/zip')).json();
  assert.deepEqual(real.imported.sort(), ['alpha', 'beta']);
  assert.equal(service.skills.meta('alpha')?.license, 'ISC');
  assert.equal(service.skills.meta('alpha')?.files.length, 2);
  // Same ZIP again: unchanged, nothing replaced.
  const again = await (await web('POST', '/v2/skills/import?name=skills.zip', zip, 'application/zip')).json();
  assert.equal(again.imported.length, 0);
  // Changed alpha: skipped unless ticked.
  const zip2 = zipSync({ 'alpha/SKILL.md': md('alpha', 'Alpha neu') });
  assert.equal((await (await web('POST', '/v2/skills/import?name=a.zip', zip2, 'application/zip')).json()).imported.length, 0);
  assert.deepEqual((await (await web('POST', '/v2/skills/import?name=a.zip&replace=alpha', zip2, 'application/zip')).json()).imported, ['alpha']);
  assert.equal(service.skills.meta('alpha')?.description, 'Alpha neu');
  // A single SKILL.md.
  assert.deepEqual((await (await web('POST', '/v2/skills/import?name=SKILL.md', md('gamma', 'Gamma'), 'text/markdown')).json()).imported, ['gamma']);
});

test('only the browser may change skills; apps and Claude only read', async () => {
  const { web, app, rpc, service } = await boot();
  const zip = zipSync({ 'alpha/SKILL.md': md('alpha', 'Alpha skill') });
  assert.equal((await app('POST', '/v2/skills/import?name=a.zip', zip)).status, 403);
  assert.equal((await web('POST', '/v2/skills/import?name=a.zip', zip, 'application/zip')).status, 200);
  assert.equal((await app('GET', '/v2/skills')).status, 200);
  assert.equal((await app('DELETE', '/v2/skills/alpha')).status, 403);
  assert.equal((await app('POST', '/v2/skills/alpha/enabled', JSON.stringify({ enabled: false }))).status, 403);
  const tools = (await rpc('tools/list')).result.tools.map((t: any) => t.name);
  assert.ok(tools.includes('skills_catalog') && tools.includes('skill_get') && tools.includes('skill_file'));
  assert.ok(!tools.some((t: string) => /skill/.test(t) && /write|add|import|delete|put/.test(t)), 'no writing skill tool for Claude');
  assert.ok(service.skills.usable('alpha'));
});

test('Claude: catalogue, load, files, scripts marked; switched-off and deleted skills are invisible', async () => {
  const { web, tool, rpc } = await boot();
  const zip = zipSync({ 'alpha/SKILL.md': md('alpha', 'Alpha skill'), 'alpha/references/guide.md': enc('Guide text'), 'beta/SKILL.md': md('beta', 'Beta skill'), 'beta/scripts/run.sh': enc('#!/bin/sh\necho hi') });
  await web('POST', '/v2/skills/import?name=a.zip', zip, 'application/zip');
  const cat = await tool('skills_catalog', {});
  assert.match(cat.text, /alpha: Alpha skill/);
  assert.match(cat.text, /beta: Beta skill \[contains scripts\]/);
  const got = await tool('skill_get', { name: 'alpha' });
  assert.match(got.text, /Do the thing/);
  assert.match(got.text, /references\/guide\.md/);
  assert.equal((await tool('skill_file', { name: 'alpha', path: 'references/guide.md' })).text, 'Guide text');
  assert.match((await tool('skill_file', { name: 'beta', path: 'scripts/run.sh' })).text, /do not run without asking/);
  assert.equal((await tool('skill_file', { name: 'alpha', path: '../../etc/passwd' })).error, true);
  // Standard (SEP-2640).
  const init = await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.ok(init.result.capabilities.extensions['io.modelcontextprotocol/skills']);
  assert.ok(init.result.capabilities.resources);
  const list = await rpc('skills/list', {});
  assert.deepEqual(list.result.skills.map((s: any) => s.frontmatter.name), ['alpha', 'beta']);
  assert.match(list.result.skills[0].resources[0].digest, /^sha256:[0-9a-f]{64}$/);
  assert.equal((await rpc('skills/get', { uri: 'skill://alpha/SKILL.md' })).result.skill.uri, 'skill://alpha/SKILL.md');
  assert.equal((await rpc('skills/get', { uri: 'skill://nope/SKILL.md' })).error.code, -32602);
  assert.equal((await rpc('resources/read', { uri: 'skill://alpha/references/guide.md' })).result.contents[0].text, 'Guide text');
  // Switched off, then deleted: gone for Claude.
  await web('POST', '/v2/skills/alpha/enabled', JSON.stringify({ enabled: false }));
  assert.doesNotMatch((await tool('skills_catalog', {})).text, /alpha/);
  assert.equal((await tool('skill_get', { name: 'alpha' })).error, true);
  await web('DELETE', '/v2/skills/beta');
  assert.equal((await rpc('skills/list', {})).result.skills.length, 0);
});

test('router skill: valid format, downloadable as ZIP without sign-in', async () => {
  const { fm } = parseFrontMatter(ROUTER_SKILL_MD);
  const c = checkFrontMatter(fm, 'backsaide-skills');
  assert.equal(c.name, 'backsaide-skills');
  assert.ok(c.description.length <= 1024);
  const { base } = await boot();
  const r = await fetch(`${base}/download/backsaide-skills.zip`);
  assert.equal(r.status, 200);
  const files = unzipSync(new Uint8Array(await r.arrayBuffer()));
  assert.deepEqual(Object.keys(files).sort(), ['backsaide-skills/LICENSE.txt', 'backsaide-skills/SKILL.md']);
  assert.match(c.license, /^MIT/);
  assert.match(Buffer.from(files['backsaide-skills/LICENSE.txt'] ?? []).toString('utf8'), /^MIT License/);
});

test('folders: from the ZIP structure and the chosen target, moving, renaming; only the browser may change them', async () => {
  const { service, web, app } = await boot();
  const zip = zipSync({
    'skills/allgemein/SKILL.md': md('allgemein', 'General helper.'),
    'skills/Recht/dsgvo-check/SKILL.md': md('dsgvo-check', 'GDPR check.'),
    'skills/Recht/Marken/marken-check/SKILL.md': md('marken-check', 'Trademark check.'),
  });
  // The common top folder "skills" is left out; below it the folders are taken over, after the chosen target.
  const into = (f: string) => ({ 'x-skill-folder': encodeURIComponent(f) });
  const dry = (await (await web('POST', '/v2/skills/import?name=s.zip&dry=1', zip, 'application/zip', into('Arbeit'))).json()) as any;
  assert.deepEqual(dry.candidates.map((c: any) => [c.name, c.target]), [['allgemein', 'Arbeit'], ['dsgvo-check', 'Arbeit/Recht'], ['marken-check', 'Arbeit/Recht/Marken']]);
  assert.equal((await web('POST', '/v2/skills/import?name=s.zip', zip, 'application/zip', into('Arbeit'))).status, 200);
  assert.equal(service.skills.meta('marken-check')?.folder, 'Arbeit/Recht/Marken');
  assert.equal((await web('POST', '/v2/skills/import?name=s.zip', zip, 'application/zip', into('../x'))).status, 400);
  assert.equal((await web('POST', '/v2/skills/import?name=s.zip', zip, 'application/zip', { 'x-skill-folder': '%E0%A4%A' })).status, 400);
  // A ZIP with one skill in a subfolder: only the common top folder goes, "Recht" stays.
  const one = (await (await web('POST', '/v2/skills/import?name=one.zip&dry=1', zipSync({ 'skills/Recht/einzel/SKILL.md': md('einzel', 'One.') }), 'application/zip')).json()) as any;
  assert.equal(one.candidates[0].target, 'Recht');

  // One skill moved; a bad name is refused; an app key may not move.
  assert.equal((await web('POST', '/v2/skills/allgemein/folder', JSON.stringify({ folder: ' Privat / Börse ' }))).status, 200);
  assert.equal(service.skills.meta('allgemein')?.folder, 'Privat/Börse');
  for (const bad of ['a/b/c/d/e/f', '.versteckt', 'x'.repeat(41), 'a\\b', 'ende.']) {
    assert.equal((await web('POST', '/v2/skills/allgemein/folder', JSON.stringify({ folder: bad }))).status, 400, bad);
  }
  assert.equal((await app('POST', '/v2/skills/allgemein/folder', JSON.stringify({ folder: '' }))).status, 403);

  // A whole folder renamed with everything below it; not into itself.
  const mv = (await (await web('POST', '/v2/skills/folder-move', JSON.stringify({ from: 'Arbeit/Recht', to: 'Recht' }))).json()) as { moved: number };
  assert.equal(mv.moved, 2);
  assert.equal(service.skills.meta('dsgvo-check')?.folder, 'Recht');
  assert.equal(service.skills.meta('marken-check')?.folder, 'Recht/Marken');
  assert.equal((await web('POST', '/v2/skills/folder-move', JSON.stringify({ from: 'Recht', to: 'Recht/Neu' }))).status, 400);
  assert.equal((await app('POST', '/v2/skills/folder-move', JSON.stringify({ from: 'Recht', to: 'X' }))).status, 403);

  // A new import of an existing skill keeps the owner's folder.
  const zip2 = zipSync({ 'neu/dsgvo-check/SKILL.md': md('dsgvo-check', 'GDPR check, new.') });
  await web('POST', '/v2/skills/import?name=s2.zip&replace=dsgvo-check', zip2, 'application/zip');
  assert.equal(service.skills.meta('dsgvo-check')?.description, 'GDPR check, new.');
  assert.equal(service.skills.meta('dsgvo-check')?.folder, 'Recht');
});

test('folders never hide a skill from Claude: the catalogue lists every switched-on skill with its folder', async () => {
  const { web, tool, rpc } = await boot();
  const zip = zipSync({ 'a/SKILL.md': md('oben', 'Top level.'), 'Recht/b/SKILL.md': md('tief', 'Deep in a folder.') });
  await web('POST', '/v2/skills/import?name=s.zip', zip, 'application/zip', { 'x-skill-folder': encodeURIComponent('Ganz/Tief') });
  const cat = await tool('skills_catalog', {});
  assert.match(cat.text, /^2 skills/);
  assert.match(cat.text, /- oben \[folder "Ganz\/Tief"\]: Top level\./);
  assert.match(cat.text, /- tief \[folder "Ganz\/Tief\/Recht"\]: Deep in a folder\./);
  // Searching by folder finds the skills in it.
  assert.match((await tool('skills_catalog', { query: 'recht' })).text, /^1 skills/);
  assert.equal((await tool('skill_get', { name: 'tief' })).error, false);
  assert.equal(((await rpc('skills/list')).result.skills as unknown[]).length, 2);
  assert.match(ROUTER_SKILL_MD, /never hide a skill/);
});
