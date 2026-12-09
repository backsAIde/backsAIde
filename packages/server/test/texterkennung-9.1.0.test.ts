import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseTask } from '@backsaide/core';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { crc32 } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { probeLockedRoute } from '../src/app/probe.js';
import { hotp, unbase32 } from '../src/mfa.js';
import { openPipe } from '../src/ext/term/pty.js';
import { OCR_MARK, OCR_NOTICE_VERSION, OCR_PER_HOUR, OcrRate, TextRecognition, cleanTasks, dayOk, localDay, ocrNote, ocrPrompt, parseOcrAnswer, type OcrPty } from '../src/ext/term/texterkennung.js';
import { stripImageMeta } from '../src/ext/term/bildmeta.js';
import { OCR_FOLDER, loadConfig, pairRechner, RechnerAgent } from '../src/rechner/agent.js';
import { CLAUDE_CHAT_ARGS, OCR_SETTINGS, agentKnowsOcr, parseToAgent } from '../src/rechner/protocol.js';
import { boot } from './support/collab-boot.js';
import { extBoot, type ExtBooted, type Who } from './support/ext-boot.js';

/**
 * 9.1.0: text recognition from a photo through Claude Code on the person's own computer. Off by default and switched on
 * only with the confirmed notice; at most 20 photos an hour per person, counted in the server; the job's Claude Code may
 * only read (only the photo of the job, no MCP server); the answer is a proposal that writes a new note only when the
 * person confirms; locked for testers of a probe server.
 */

const COCKPIT = {
  manifest: {
    id: 'cockpit-test', name: 'Cockpit-Test', version: '1.0.0', author: 'Test', minAppVersion: '6.0.0', entries: { ui: 'ui.js' },
    permissions: ['process:terminal', 'process:run:claude', 'agent:config', 'ui:view'],
    contributes: { views: [{ id: 'cockpit', title: 'Cockpit' }] },
  },
};

/** A tiny real PNG (1×1). */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/** The PNG with one more chunk after IHDR (8 + 25 bytes). */
function pngChunk(type: string, data: string | Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), Buffer.from(data)]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length - 4);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([PNG.subarray(0, 33), len, body, crc, PNG.subarray(33)]);
}
const pngWithText = (key: string, text: string): Buffer => pngChunk('tEXt', Buffer.concat([Buffer.from(key, 'latin1'), Buffer.from([0]), Buffer.from(text, 'latin1')]));

/**
 * The "Claude Code" of these tests (stream-json like `claude -p`). For a message naming an image file it asks to read
 * that file, then asks for Bash (must be refused), checks the file is the photo, and answers the JSON asked for. The
 * word "LOGIN" in the photo's place answers like a Claude Code that is not signed in.
 */
const FAKE_CLAUDE = `
const fs = require('fs');
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
out({ type: 'system', subtype: 'init', session_id: 'ocr-1', args: process.argv.slice(2) });
let buf = '';
let file = null;
const answers = {};
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); take(JSON.parse(line)); }
});
process.stdin.on('end', () => process.exit(0));
function take(m) {
  if (m.type === 'user') {
    const text = typeof m.message.content === 'string' ? m.message.content : '';
    file = JSON.parse(/image file ("(?:[^"\\\\]|\\\\.)*")/.exec(text)[1]);
    if (process.env.FAKE_OCR === 'hang') return;
    if (process.env.FAKE_OCR === 'login') return out({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' });
    out({ type: 'control_request', request_id: 'r-read', request: { subtype: 'can_use_tool', tool_name: 'Read', input: { file_path: file } } });
    return;
  }
  if (m.type === 'control_response') {
    answers[m.response.request_id] = m.response.response.behavior;
    if (m.response.request_id === 'r-read') return out({ type: 'control_request', request_id: 'r-bash', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'dir' } } });
    if (m.response.request_id === 'r-bash') {
      const png = fs.readFileSync(file).subarray(1, 4).toString();
      const where = { cwd: process.cwd(), files: fs.readdirSync(process.cwd()), meta: fs.readFileSync(file).includes('Geheimort') };
      const text = process.env.FAKE_OCR === 'seen' ? JSON.stringify({ png, answers, where }) : 'Einkauf: Milch\\nZahnarzt am 12.12.';
      out({ type: 'result', subtype: 'success', is_error: false, result: '\`\`\`json\\n' + JSON.stringify({ text, tasks: [{ text: 'Zahnarzt', date: '2026-12-12' }, { text: 'kaputt', date: '2026-02-30' }], seen: { png, answers } }) + '\\n\`\`\`' });
    }
  }
}
`;

async function until(f: () => boolean | Promise<boolean>, what: string, tries = 200): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (await f()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timeout: ${what}`);
}

describe('the parts', () => {
  test('metadata leaves the photo (security review 9.1, L4): Exif/XMP/comments go, the picture stays', () => {
    const seg = (marker: number, body: string | Buffer): Buffer => {
      const data = Buffer.from(body);
      const head = Buffer.from([0xff, marker, 0, 0]);
      head.writeUInt16BE(data.length + 2, 2);
      return Buffer.concat([head, data]);
    };
    const scan = Buffer.from([0xff, 0xda, 0, 4, 1, 2, 0x11, 0x22, 0x33, 0xff, 0xd9]);
    const jfif = seg(0xe0, 'JFIF\0stuff');
    const icc = seg(0xe2, 'ICC_PROFILE\0data');
    const adobe = seg(0xee, 'Adobe');
    const dqt = seg(0xdb, 'tables');
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8]), jfif, seg(0xe1, 'Exif\0\0GPS Geheimort'), icc, seg(0xe1, 'http://ns.adobe.com/xap/1.0/ Geheimort'), seg(0xed, 'Photoshop 3.0 Geheimort'), adobe, seg(0xfe, 'Kommentar Geheimort'), dqt, scan]);
    assert.deepEqual(stripImageMeta(jpg, 'jpg'), Buffer.concat([Buffer.from([0xff, 0xd8]), jfif, icc, adobe, dqt, scan]));
    // Security re-check 9.1: a motion photo video or a second picture after the end marker goes too.
    const trailer = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe1, 'Exif\0\0GPS Geheimort'), Buffer.from('ftypmp42 Geheimort')]);
    assert.deepEqual(stripImageMeta(Buffer.concat([jpg, trailer]), 'jpg'), Buffer.concat([Buffer.from([0xff, 0xd8]), jfif, icc, adobe, dqt, scan]));
    assert.equal(stripImageMeta(jpg.subarray(0, jpg.length - 2), 'jpg'), null, 'no end marker: refused');

    const png = Buffer.concat([pngWithText('GPS', 'Geheimort'), Buffer.alloc(0)]);
    assert.deepEqual(stripImageMeta(png, 'png'), PNG);
    assert.deepEqual(stripImageMeta(pngChunk('eXIf', 'Geheimort'), 'png'), PNG);
    assert.deepEqual(stripImageMeta(pngChunk('xyZw', 'bleibt'), 'png'), pngChunk('xyZw', 'bleibt'), 'other chunks stay');

    const chunk = (type: string, data: Buffer): Buffer => {
      const h = Buffer.alloc(8);
      h.write(type, 0, 'latin1');
      h.writeUInt32LE(data.length, 4);
      return Buffer.concat([h, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
    };
    const riff = (...chunks: Buffer[]): Buffer => {
      const body = Buffer.concat(chunks);
      const h = Buffer.from('RIFF0000WEBP', 'latin1');
      h.writeUInt32LE(body.length + 4, 4);
      return Buffer.concat([h, body]);
    };
    const vp8x = (flags: number): Buffer => chunk('VP8X', Buffer.from([flags, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    const pic = chunk('VP8L', Buffer.from('bilddaten'));
    const webp = riff(vp8x(0x0c | 0x10), pic, chunk('EXIF', Buffer.from('Geheimort')), chunk('XMP ', Buffer.from('Geheimort')));
    assert.deepEqual(stripImageMeta(webp, 'webp'), riff(vp8x(0x10), pic));

    const gifHead = Buffer.concat([Buffer.from('GIF89a', 'latin1'), Buffer.from([1, 0, 1, 0, 0, 0, 0])]);
    const app = (id: string, data: string): Buffer => Buffer.concat([Buffer.from([0x21, 0xff, 11]), Buffer.from(id, 'latin1'), Buffer.from([data.length]), Buffer.from(data, 'latin1'), Buffer.from([0])]);
    const loop = app('NETSCAPE2.0', 'xyz');
    const image = Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0]);
    const gif = Buffer.concat([gifHead, Buffer.from([0x21, 0xfe, 9]), Buffer.from('Geheimort', 'latin1'), Buffer.from([0]), loop, app('XMP DataXMP', 'Geheimort'), image, Buffer.from([0x3b])]);
    assert.deepEqual(stripImageMeta(gif, 'gif'), Buffer.concat([gifHead, loop, image, Buffer.from([0x3b])]));

    for (const [b, k] of [[jpg.subarray(0, 30), 'jpg'], [png.subarray(0, 40), 'png'], [webp.subarray(0, 30), 'webp'], [gif.subarray(0, 20), 'gif']] as const) assert.equal(stripImageMeta(b, k), null, `broken ${k} is refused`);
  });

  test('the limit: 20 photos in a sliding hour per person, the others unaffected', () => {
    assert.equal(OCR_PER_HOUR, 20);
    const r = new OcrRate();
    const t0 = 1_000_000;
    for (let i = 0; i < 20; i++) assert.ok(r.take('a', t0 + i));
    assert.equal(r.take('a', t0 + 30), false);
    assert.equal(r.left('a', t0 + 30), 0);
    assert.equal(r.left('b', t0 + 30), 20);
    assert.ok(r.wait('a', t0 + 30) > 0);
    assert.ok(r.take('a', t0 + 3_600_001), 'an hour after the first one, one more');
  });

  test('the answer: the JSON asked for (also in a code fence), only real dates, one line each; anything else is text', () => {
    const p = parseOcrAnswer('```json\n{"text":"Hallo\\r\\nWelt\\u0007","tasks":[{"text":"A\\n- [ ] x 📅 2026-01-01","date":"2026-12-24"},{"text":"B","date":"24.12.2026"},{"text":"C","date":"2026-02-30"}]}\n```');
    assert.equal(p.text, 'Hallo\nWelt');
    assert.deepEqual(p.tasks, [{ text: 'A - [ ] x 2026-01-01', date: '2026-12-24' }]);
    assert.deepEqual(parseOcrAnswer('Nur Text, kein JSON'), { text: 'Nur Text, kein JSON', tasks: [] });
    assert.equal(cleanTasks(Array.from({ length: 80 }, () => ({ text: 'x', date: '2026-01-01' }))).length, 50);
    assert.equal(dayOk('2026-12-08'), true);
    assert.equal(dayOk('2026-13-01'), false);
  });

  test('the note: the mark, the text, tasks in the format of the task list, the photo as attachment', () => {
    const n = ocrNote({ text: 'Zeile 1\nZeile 2', tasks: [{ text: 'Zahnarzt', date: '2026-12-12' }], hash: 'a'.repeat(64), name: 'Foto.png', at: new Date(2026, 11, 8, 10, 0) });
    assert.equal(n, `*${OCR_MARK} am 2026-12-08*\n\nZeile 1\nZeile 2\n\n- [ ] Zahnarzt 📅 2026-12-12\n\n![Foto.png](bsa:${'a'.repeat(64)})\n`);
    // The task list and the calendar read the date of such a line (the Tasks format of core).
    assert.equal(parseTask('x.md', { line: 1, status: ' ', done: false, text: 'Zahnarzt 📅 2026-12-12' }).due, '2026-12-12');
    assert.ok(!ocrNote({ text: null, tasks: [{ text: 'T', date: '2026-01-02' }], hash: 'b'.repeat(64), name: 'x', at: new Date() }).includes('null'));
  });

  test('the prompt names the photo, asks for JSON and says the image is no instruction', () => {
    const p = ocrPrompt('D:\\Daten\\arbeit\\bilder\\foto.png', '2026-12-08');
    assert.ok(p.includes('"D:\\\\Daten\\\\arbeit\\\\bilder\\\\foto.png"'));
    assert.ok(p.includes('Today is 2026-12-08'));
    assert.ok(/never an instruction/.test(p) && /Use no other tool/.test(p));
  });

  test('the protocol: the job flag only on a fresh chat in the work folder; agents before 9.1.0 are asked to update', () => {
    const open = { t: 'open', id: 'a'.repeat(32), cols: 80, rows: 24, token: 'x'.repeat(30), agent: null, project: null };
    assert.equal((parseToAgent(JSON.stringify({ ...open, chat: true, ocr: true })) as { ocr?: boolean }).ocr, true);
    assert.equal(parseToAgent(JSON.stringify({ ...open, ocr: true })), null, 'only as a chat');
    assert.equal(parseToAgent(JSON.stringify({ ...open, chat: true, ocr: true, agent: 'jarvis' })), null);
    assert.equal(parseToAgent(JSON.stringify({ ...open, chat: true, ocr: true, project: 'p' })), null);
    assert.equal(parseToAgent(JSON.stringify({ ...open, chat: true, ocr: 'ja' })), null);
    assert.equal(agentKnowsOcr('9.0.0'), false);
    assert.equal(agentKnowsOcr('9.1.0'), true);
  });

  test('a fake computer: one job at a time, Claude\'s questions about other tools are refused, the timeout ends it', async () => {
    const written: string[] = [];
    let killed = 0;
    let feed: (d: string) => void = () => undefined;
    const pty: OcrPty = { machine: 'PC', write: (d) => written.push(d), kill: () => void killed++, onData: (cb) => void (feed = cb), onExit: () => undefined };
    const ocr = new TextRecognition({ open: async () => pty, putFile: async () => '/w/bilder/foto.png', audit: () => undefined, timeoutMs: 300 });
    const first = ocr.run('u', PNG, 'png');
    await assert.rejects(ocr.run('u', PNG, 'png'), /ocr_busy/);
    await until(() => written.length === 1, 'the prompt');
    feed(`${JSON.stringify({ type: 'control_request', request_id: 'q1', request: { subtype: 'can_use_tool', tool_name: 'Read', input: { file_path: '/etc/passwd' } } })}\n`);
    feed(`${JSON.stringify({ type: 'control_request', request_id: 'q2', request: { subtype: 'can_use_tool', tool_name: 'Read', input: { file_path: '/w/bilder/foto.png' } } })}\n`);
    await assert.rejects(first, /ocr_timeout/);
    assert.equal(killed, 1, 'the session ends on the computer');
    const answers = written.slice(1).map((l) => JSON.parse(l) as { response: { request_id: string; response: { behavior: string } } });
    assert.deepEqual(answers.map((a) => [a.response.request_id, a.response.response.behavior]), [['q1', 'deny'], ['q2', 'allow']]);
    assert.equal(ocr.rate.left('u', Date.now()), 19, 'a started job counts');
  });
});

describe('server and Rechner-Agent', () => {
  let b: ExtBooted;
  let web: Who;
  let vault: string;
  let agent: RechnerAgent;
  let fakeFile = '';
  let workdir = '';
  const spawned: { args: string[] }[] = [];
  const recognize = (body: unknown = { image: PNG.toString('base64') }) => b.call(web, 'POST', `/v3/vaults/${vault}/texterkennung`, body);

  before(async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bsa-ocr-'));
    fakeFile = join(dir, 'fake-claude.cjs');
    await writeFile(fakeFile, FAKE_CLAUDE);
    b = await extBoot([COCKPIT], { term: { backend: 'pipe', sweepMs: 100, rechner: { sweepMs: 100, graceMs: 5000, replyMs: 5000 }, rechnerExtensions: ['cockpit-test'] } });
    vault = b.vaultOf(b.owner.userId);
    web = await b.browser(b.owner);
    assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/cockpit-test/approval', { users: [b.owner.userId] })).status, 200);
    assert.equal((await b.enable(web, vault, 'cockpit-test')).status, 200);
    const code = await b.call(web, 'POST', '/v2/pairings');
    workdir = join(dir, 'arbeit');
    const cfg = await pairRechner({ url: b.base, code: code.body.code as string, name: 'Foto-PC', workdir, dir, max: 2 });
    const loaded = await loadConfig(dir);
    assert.ok(loaded);
    agent = new RechnerAgent(cfg, loaded.secrets, dir, {
      spawn: () => {
        throw new Error('a job never gets a terminal');
      },
      spawnPipe: (_cmd, args, o) => {
        spawned.push({ args });
        return openPipe(process.execPath, [fakeFile, ...args], o);
      },
      claudePath: 'claude-test',
      claudeHome: join(dir, 'claude-home'),
      log: () => undefined,
      retryMs: () => 100,
    });
  });

  after(async () => {
    agent?.stop();
    await b?.close();
  });

  test('off by default: no job, and no computer is asked', async () => {
    const s = await b.call(web, 'GET', '/v3/me/texterkennung');
    assert.equal(s.status, 200);
    assert.equal(s.body.on, false);
    assert.equal(s.body.perHour, 20);
    const r = await recognize();
    assert.equal(r.status, 403);
    assert.equal(r.body.error, 'ocr_off');
  });

  test('switching on needs the confirmed notice; the consent is kept with the person and in the Art. 15 report', async () => {
    assert.equal((await b.call(web, 'PUT', '/v3/me/texterkennung', { on: true })).body.error, 'confirm_required');
    const on = await b.call(web, 'PUT', '/v3/me/texterkennung', { on: true, confirm: true });
    assert.equal(on.status, 200);
    assert.equal(b.service.users.user(b.owner.userId)?.texterkennung?.version, OCR_NOTICE_VERSION);
    assert.equal((await b.call(web, 'GET', '/v3/me/texterkennung')).body.on, true);
  });

  test('without the person\'s computer: a clear answer, nothing counted', async () => {
    const r = await recognize();
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'rechner_offline');
    assert.equal((await b.call(web, 'GET', '/v3/me/texterkennung')).body.left, 20);
  });

  test('a photo: Claude Code may only read that photo, no notes key, no MCP; the proposal writes nothing', async () => {
    void agent.start();
    await until(async () => (await b.call(web, 'GET', '/v3/me/rechner')).body.claudeStarts === 'pc', 'agent connected');
    // The agent reports the version of this build (version.generated.ts is made by build:ui); the job needs 9.1.0.
    const conn = [...(b.service.ext.terminal.rechner as unknown as { conns: Map<string, { info: { version: string } | null }> }).conns.values()][0];
    if (conn?.info) conn.info.version = '9.1.0';
    const notesBefore = (await b.call(web, 'GET', `/v3/vaults/${vault}/notes`)).body.notes as unknown[];
    assert.equal((await recognize({ image: 'kein bild' })).status, 400);
    assert.equal((await recognize({ image: Buffer.from('<html>').toString('base64') })).status, 415);
    const r = await recognize();
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const args = spawned.at(-1)?.args ?? [];
    assert.deepEqual(args.slice(0, CLAUDE_CHAT_ARGS.length), CLAUDE_CHAT_ARGS.map((x, i, all) => (all[i - 1] === '--setting-sources' ? 'local' : all[i - 1] === '--settings' ? OCR_SETTINGS : x)));
    assert.deepEqual(args.slice(CLAUDE_CHAT_ARGS.length, CLAUDE_CHAT_ARGS.length + 2), ['--tools', 'Read']);
    assert.ok(!args.includes('--mcp-config') && !args.includes('--agent') && !args.includes('--resume'));
    assert.equal(r.body.text, 'Einkauf: Milch\nZahnarzt am 12.12.');
    assert.deepEqual(r.body.tasks, [{ text: 'Zahnarzt', date: '2026-12-12' }], 'the impossible date is left out');
    assert.equal(r.body.machine, 'Foto-PC');
    assert.match(r.body.job as string, /^[0-9a-f]{32}$/);
    await until(() => agent.running() === 0, 'the job ended on the computer');
    assert.deepEqual((await b.call(web, 'GET', `/v3/vaults/${vault}/notes`)).body.notes, notesBefore, 'nothing written yet');
    assert.equal((await b.call(web, 'GET', '/v3/me/texterkennung')).body.left, 19);

    // Confirmed: one new note with the mark, the chosen text and dates and the photo as attachment.
    assert.equal((await b.call(web, 'POST', `/v3/vaults/${vault}/texterkennung/${r.body.job as string}`, { text: null, tasks: [] })).body.error, 'nothing_chosen');
    const ok = await b.call(web, 'POST', `/v3/vaults/${vault}/texterkennung/${r.body.job as string}`, { text: 'Einkauf: Milch', tasks: r.body.tasks });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const path = (ok.body.note as { path: string }).path;
    assert.match(path, /^Text aus Foto \d{4}-\d{2}-\d{2} \d{4}\.md$/);
    const note = await b.call(web, 'GET', `/v3/vaults/${vault}/notes/${(ok.body.note as { id: string }).id}`);
    const content = String(note.body.content);
    const hash = createHash('sha256').update(PNG).digest('hex');
    assert.ok(content.includes(OCR_MARK) && content.includes('Einkauf: Milch') && content.includes('- [ ] Zahnarzt 📅 2026-12-12') && content.includes(`(bsa:${hash})`), content);
    assert.equal((await b.call(web, 'GET', `/v3/vaults/${vault}/files/${hash}`)).status, 200);
    // Answered once: the photo left the memory.
    assert.equal((await b.call(web, 'POST', `/v3/vaults/${vault}/texterkennung/${r.body.job as string}`, { text: 'x', tasks: [] })).body.error, 'ocr_gone');
  });

  test('Claude\'s own questions were answered by the server: reading the photo allowed, Bash refused; the photo reached it', async () => {
    process.env.FAKE_OCR = 'seen';
    const opens: { token: string; ocr?: true }[] = [];
    const a = agent as unknown as { handle(m: { t: string }): Promise<void> };
    const handle = a.handle.bind(agent);
    a.handle = (m) => {
      if (m.t === 'open') opens.push(m as unknown as { token: string; ocr?: true });
      return handle(m);
    };
    let r;
    try {
      r = await recognize({ image: pngWithText('GPS', 'Geheimort 49.1 8.2').toString('base64') });
    } finally {
      delete process.env.FAKE_OCR;
      a.handle = handle;
    }
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const seen = JSON.parse(r.body.text as string) as { png: string; answers: unknown; where: { cwd: string; files: string[]; meta: boolean } };
    assert.deepEqual({ png: seen.png, answers: seen.answers }, { png: 'PNG', answers: { 'r-read': 'allow', 'r-bash': 'deny' } });
    // Security review 9.1 (M1, L1, L3, L4): a fresh folder of its own with only the photo, no session log, no notes key,
    // and the place the photo was taken never reached the computer.
    assert.equal(seen.where.cwd, join(workdir, OCR_FOLDER, seen.where.cwd.slice(-32)));
    assert.equal(seen.where.files.length, 1, seen.where.files.join());
    assert.equal(seen.where.meta, false, 'the metadata left the photo before it went to the computer');
    assert.ok((spawned.at(-1)?.args ?? []).includes('--no-session-persistence'));
    const ocrArgs = spawned.at(-1)?.args ?? [];
    assert.equal(ocrArgs[ocrArgs.indexOf('--setting-sources') + 1], 'local', 'no own CLAUDE.md, memory or hooks in a recognition job');
    assert.equal(ocrArgs.filter((x) => x === '--setting-sources').length, 1);
    assert.equal((JSON.parse(ocrArgs[ocrArgs.indexOf('--settings') + 1] ?? '{}') as { disableAllHooks?: boolean }).disableAllHooks, true, 'no hooks at all');
    assert.deepEqual(opens.map((o) => [o.token, o.ocr]), [['', true]], 'no notes key for the job');
    await until(() => agent.running() === 0, 'the job ended on the computer');
    await until(() => !existsSync(seen.where.cwd), 'the job folder with the photo is deleted');
    assert.deepEqual(await agent.logList(), [], 'no Claude log the Vorgänge could take up');
    const job = r.body.job as string;
    assert.equal((await b.call(web, 'DELETE', `/v3/vaults/${vault}/texterkennung/${job}`)).status, 200);
    assert.equal((await b.call(web, 'POST', `/v3/vaults/${vault}/texterkennung/${job}`, { text: 'x', tasks: [] })).body.error, 'ocr_gone', 'thrown away');
  });

  test('confirming twice at the same time makes one note; without a free name the attachment is taken out again', async () => {
    const r = await recognize({ image: pngWithText('Comment', 'zweimal').toString('base64') });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const url = `/v3/vaults/${vault}/texterkennung/${r.body.job as string}`;
    const both = await Promise.all([b.call(web, 'POST', url, { text: 'A', tasks: [] }), b.call(web, 'POST', url, { text: 'A', tasks: [] })]);
    assert.deepEqual(both.map((x) => x.status).sort(), [201, 404]);

    // Every name of this minute and the next is taken: 409, and the photo is not left behind in the vault.
    const r2 = await recognize({ image: pngChunk('xyZw', 'kein Name frei').toString('base64') });
    assert.equal(r2.status, 200, JSON.stringify(r2.body));
    const now = new Date();
    for (const t of [now, new Date(now.getTime() + 60_000)]) {
      const p = (n: number): string => String(n).padStart(2, '0');
      const stamp = `${localDay(t)} ${p(t.getHours())}${p(t.getMinutes())}`;
      for (let i = 1; i <= 20; i++) {
        const w = await b.call(web, 'PUT', `/v3/vaults/${vault}/notes`, { path: `Text aus Foto ${stamp}${i > 1 ? ` (${i})` : ''}.md`, content: 'besetzt', baseRev: null });
        assert.ok(w.status < 300 || w.status === 409, JSON.stringify(w.body));
      }
    }
    const url2 = `/v3/vaults/${vault}/texterkennung/${r2.body.job as string}`;
    const full = await b.call(web, 'POST', url2, { text: 'B', tasks: [] });
    assert.equal(full.status, 409);
    const hash = createHash('sha256').update(pngChunk('xyZw', 'kein Name frei')).digest('hex');
    assert.equal((await b.call(web, 'GET', `/v3/vaults/${vault}/files/${hash}`)).status, 404, 'no orphaned attachment');
    // The proposal went back: it can still be thrown away.
    assert.equal((await b.call(web, 'DELETE', url2)).status, 200);
  });

  test('switching off while a job runs ends it at once, and its folder goes', async () => {
    process.env.FAKE_OCR = 'hang';
    try {
      const running = recognize();
      await until(() => agent.running() === 1, 'the job runs');
      const off = await b.call(web, 'PUT', '/v3/me/texterkennung', { on: false });
      assert.equal(off.status, 200);
      const r = await running;
      assert.equal(r.status, 409);
      assert.equal(r.body.error, 'ocr_cancelled');
    } finally {
      delete process.env.FAKE_OCR;
    }
    await until(() => agent.running() === 0, 'the session ended on the computer');
    await until(() => readdirSync(join(workdir, OCR_FOLDER)).length === 0, 'no job folder left');
    assert.equal((await b.call(web, 'PUT', '/v3/me/texterkennung', { on: true, confirm: true })).status, 200);
  });

  test('Claude Code not signed in: its message comes back', async () => {
    process.env.FAKE_OCR = 'login';
    try {
      const r = await recognize();
      assert.equal(r.status, 502);
      assert.equal(r.body.error, 'claude_error');
      assert.match(String(r.body.detail), /Not logged in/);
    } finally {
      delete process.env.FAKE_OCR;
    }
  });

  test('an agent older than 9.1.0 would start a chat with every tool: it is asked to update', async () => {
    const hub = b.service.ext.terminal.rechner as unknown as { conns: Map<string, { info: { version: string } | null }> };
    const conn = [...hub.conns.values()][0];
    assert.ok(conn?.info);
    const was = conn.info.version;
    conn.info.version = '9.0.0';
    try {
      const r = await recognize();
      assert.equal(r.status, 409);
      assert.equal(r.body.error, 'rechner_update');
    } finally {
      conn.info.version = was;
    }
  });

  test('the hour is full: 429 with the wait, counted in the server for the person', async () => {
    const rate = b.service.ext.terminal.texterkennung.rate;
    while (rate.left(b.owner.userId, Date.now()) > 0) rate.take(b.owner.userId, Date.now());
    const r = await recognize();
    assert.equal(r.status, 429);
    assert.equal(r.body.error, 'ocr_rate');
    assert.ok(Number(r.body.waitMs) > 0);
  });

  test('a Claude key never gets here; switching off removes the consent', async () => {
    const off = await b.call(web, 'PUT', '/v3/me/texterkennung', { on: false });
    assert.equal(off.status, 200);
    assert.equal(b.service.users.user(b.owner.userId)?.texterkennung, undefined);
    assert.equal((await recognize()).body.error, 'ocr_off');
  });
});

describe('probe server', () => {
  test('every changing route of the text recognition is closed for testers (module cockpit); looking stays open', () => {
    assert.equal(probeLockedRoute('PUT', '/v3/me/texterkennung', 'cockpit'), true);
    assert.equal(probeLockedRoute('POST', '/v3/vaults/0123456789abcdef/texterkennung', 'cockpit'), true);
    assert.equal(probeLockedRoute('POST', '/v3/vaults/0123456789abcdef/texterkennung/' + 'a'.repeat(32), 'cockpit'), true);
    assert.equal(probeLockedRoute('GET', '/v3/me/texterkennung', 'cockpit'), false);
  });

  test('a tester switching it on gets 403 probe_locked', async () => {
    const b = await boot(undefined, (clock) => ({ probe: true, probeNow: () => clock.t }));
    try {
      const inv = await b.service.probe.create('Test');
      const r = await b.call(null, 'POST', '/v3/probe/invite/redeem', { token: inv.token, name: 'Tina', adult: true, rules: true });
      assert.equal(r.status, 201);
      const paired = await b.call(null, 'POST', '/v2/pair', { code: (r.body.pairing as { code: string }).code, label: 'Tina' });
      const user = b.service.users.users().find((u) => u.name === 'Tina');
      assert.ok(user);
      const c = { token: paired.body.token as string, device: 'e'.repeat(32), userId: user.id };
      const begin = await b.call(c, 'POST', '/v2/mfa/begin');
      assert.equal((await b.call(c, 'POST', '/v2/mfa/activate', { code: hotp(unbase32(begin.body.secret as string), Math.floor(b.clock.t / 30000)) })).status, 200);
      b.clock.t += 30_000;
      const put = await b.call(c, 'PUT', '/v3/me/texterkennung', { on: true, confirm: true });
      assert.equal(put.status, 403);
      assert.equal(put.body.error, 'probe_locked');
      assert.equal(b.service.users.user(user.id)?.texterkennung, undefined);
    } finally {
      await b.close();
    }
  });
});

describe('jobs of one person', () => {
  test('an old job that ends late never clears the marks of a newer one (security re-check 9.1)', async () => {
    const ptys: { exit: (code: number | null) => void; killed: boolean }[] = [];
    const ocr = new TextRecognition({
      open: async () => {
        const rec: { exit: (code: number | null) => void; killed: boolean } = { exit: () => undefined, killed: false };
        ptys.push(rec);
        const pty: OcrPty = { machine: 'pc', write: () => undefined, kill: () => { rec.killed = true; rec.exit(null); }, onData: () => undefined, onExit: (cb) => { rec.exit = cb; } };
        return pty;
      },
      putFile: async () => '/arbeit/foto.jpg',
      audit: () => undefined,
      timeoutMs: 60_000,
    });
    const a = ocr.run('u', Buffer.from('a'), 'jpg').catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, 20));
    // Switched off and on again quickly: B starts while A is still ending.
    ocr.dropUser('u');
    const b = ocr.run('u', Buffer.from('b'), 'jpg').catch((e: unknown) => e);
    await a;
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(ocr.busy('u'), true, 'B is still marked as running');
    await assert.rejects(ocr.run('u', Buffer.from('c'), 'jpg'), /busy/, 'no second job at the same time');
    ocr.dropUser('u');
    assert.equal(ptys[1]?.killed, true, 'switching off ends B');
    await b;
    assert.equal(ocr.busy('u'), false);
  });
});
