import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { WebSocket } from 'ws';
import { ChatStream } from '../src/ext/term/chat.js';
import { launchMode, terminalCommand } from '../src/ext/term/launch.js';
import { openPipe } from '../src/ext/term/pty.js';
import { emptyState } from '../src/ext/store.js';
import { loadConfig, pairRechner, RechnerAgent, type AgentConfig, type AgentSecrets } from '../src/rechner/agent.js';
import { agentKnowsChat, CLAUDE_CHAT_ARGS, chatInput, chatLine, parseFromAgent, parseToAgent, sessionRules } from '../src/rechner/protocol.js';
import { extBoot, type ExtBooted, type TestExtension, type Who } from './support/ext-boot.js';

/**
 * 8.4.0: Claude Code as a chat session of the Agenten-Cockpit (`chat: true`): print mode with stream-json both ways,
 * the same sandbox, folder and notes as a terminal. The page gets whole JSON lines only (also after a re-attach, without
 * partial tokens, with the open question about a tool), its input passes a strict line check (no permission mode
 * change, no lasting permission rules), and an older Rechner-Agent or Linux helper is asked to update instead.
 */

const COCKPIT: TestExtension = {
  manifest: {
    id: 'cockpit-test',
    name: 'Cockpit-Test',
    version: '1.0.0',
    author: 'Test',
    minAppVersion: '6.0.0',
    entries: { ui: 'ui.js' },
    permissions: ['process:terminal', 'process:run:claude', 'process:run:fake', 'agent:config', 'ui:view'],
    contributes: { views: [{ id: 'cockpit', title: 'Cockpit' }] },
  },
};

const SESSION = '0b3c5d7e-1111-4222-8333-444455556666';

/**
 * The "Claude Code" of these tests: speaks stream-json like `claude -p --input-format stream-json --output-format
 * stream-json`. Its first line (system/init, with its arguments) comes in two pieces; it writes a warning on stderr,
 * echoes every input line it got (`fake_echo`), asks about a tool for "tool", streams partial tokens (one cut in half)
 * and a complete answer for everything else, and has a few special words for the limits.
 */
const FAKE_CLAUDE = `
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const init = JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-1', args: process.argv.slice(2), cwd: process.cwd() }) + '\\n';
process.stdout.write(init.slice(0, 10));
setTimeout(() => { process.stdout.write(init.slice(10)); process.stderr.write('Warnung: nur ein Test\\n'); }, 50);
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); take(line); }
});
process.stdin.on('end', () => process.exit(0));
function take(line) {
  let m;
  try { m = JSON.parse(line); } catch { out({ type: 'fake_bad' }); return; }
  out({ type: 'fake_echo', raw: m });
  if (m.type !== 'user') return;
  if (process.argv.includes('--replay-user-messages')) out(m);
  const c = m.message.content;
  const text = typeof c === 'string' ? c : c.map((b) => b.text || '').join('');
  if (text === 'tool') return out({ type: 'control_request', request_id: 'req-1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' } } });
  if (text === 'big') { process.stdout.write('x'.repeat(9 * 1024 * 1024)); process.stdout.write('\\n'); return out({ type: 'after_big' }); }
  if (text === 'many') { for (let n = 0; n < 30; n++) out({ type: 'assistant', n, pad: 'y'.repeat(100 * 1024) }); return out({ type: 'result', subtype: 'success' }); }
  if (text === 'plain') return void process.stdout.write('kein json\\n');
  out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hal' } } });
  const half = JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'lo' } } }) + '\\n';
  process.stdout.write(half.slice(0, 7));
  setTimeout(() => {
    process.stdout.write(half.slice(7));
    out({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Hallo' }] } });
    out({ type: 'result', subtype: 'success', result: 'Hallo' });
  }, 30);
}
`;

let fakeFile = '';

async function until(f: () => boolean | Promise<boolean>, what: string, tries = 200): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (await f()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timeout: ${what}`);
}

type Line = Record<string, unknown>;

/** Every payload the page got must be whole JSON lines. */
function linesOf(payloads: string[]): Line[] {
  const out: Line[] = [];
  for (const p of payloads) {
    assert.ok(p.endsWith('\n'), `a payload ends with a line end: ${JSON.stringify(p.slice(-40))}`);
    for (const l of p.slice(0, -1).split('\n')) out.push(JSON.parse(l) as Line);
  }
  return out;
}

const user = (text: string): string => `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } })}\n`;

before(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-chat-'));
  fakeFile = join(dir, 'fake-claude.cjs');
  await writeFile(fakeFile, FAKE_CLAUDE);
});

describe('input check and protocol', () => {
  const none = (): null => null;
  test('a person\'s message passes rebuilt (text and image blocks); odd fields and other kinds of blocks do not', () => {
    const r = chatLine(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Hallo', extra: 1 }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0K' } }] }, evil: true }), none);
    assert.ok(r.ok);
    assert.deepEqual(JSON.parse(r.line), { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Hallo' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0K' } }] }, parent_tool_use_id: null, session_id: '' });
    assert.equal(chatLine(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x' }] } }), none).ok, false);
    assert.equal(chatLine(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'image', source: { type: 'url', url: 'http://x' } }] } }), none).ok, false);
    assert.equal(chatLine(JSON.stringify({ type: 'user', message: { role: 'assistant', content: 'x' } }), none).ok, false);
  });

  test('only answers to open questions pass, without lasting permission rules; no bypass or initialize as a control request', () => {
    const open = (id: string) => (id === 'req-1' ? { input: { command: 'ls' } } : null);
    const allow = chatLine(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'req-1', response: { behavior: 'allow', updatedPermissions: [{ type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'userSettings' }] } } }), open);
    assert.ok(allow.ok);
    assert.equal(allow.answers, 'req-1');
    assert.deepEqual(JSON.parse(allow.line), { type: 'control_response', response: { subtype: 'success', request_id: 'req-1', response: { behavior: 'allow', updatedInput: { command: 'ls' } } } });
    const deny = chatLine(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'req-1', response: { behavior: 'deny', message: 'Nein', interrupt: true } } }), open);
    assert.ok(deny.ok);
    assert.deepEqual(JSON.parse(deny.line).response.response, { behavior: 'deny', message: 'Nein', interrupt: true });
    const why = (o: unknown): string | undefined => {
      const r = chatLine(typeof o === 'string' ? o : JSON.stringify(o), open);
      return r.ok ? undefined : r.why;
    };
    assert.equal(why({ type: 'control_response', response: { subtype: 'success', request_id: 'req-9', response: { behavior: 'allow', updatedInput: {} } } }), 'unknown_request');
    assert.equal(why({ type: 'control_request', request_id: 'r', request: { subtype: 'set_permission_mode', mode: 'bypassPermissions' } }), 'control_not_allowed');
    assert.equal(why({ type: 'control_request', request_id: 'r', request: { subtype: 'initialize', hooks: {} } }), 'control_not_allowed');
    assert.equal(why({ type: 'keep_alive' }), 'type_not_allowed');
    assert.equal(why('kein json'), 'not_json');
    assert.equal(why(JSON.stringify({ type: 'user', message: { role: 'user', content: 'x'.repeat(70 * 1024) } })), 'too_large');
    const stop = chatLine(JSON.stringify({ type: 'control_request', request_id: 'stop-1', request: { subtype: 'interrupt', extra: 1 } }), open);
    assert.ok(stop.ok);
    assert.deepEqual(JSON.parse(stop.line), { type: 'control_request', request_id: 'stop-1', request: { subtype: 'interrupt' } });
    // Several lines at once: each one on its own.
    const many = chatInput(`${user('a')}\n{kaputt\r\n${user('b')}`, open);
    assert.equal(many.lines.length, 2);
    assert.deepEqual(many.refused, ['not_json']);
  });

  test('9.1.3: "für diese Sitzung erlauben" passes only allow rules Claude offered, only for the session', () => {
    const offered = sessionRules([
      { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'git status:*' }], behavior: 'allow', destination: 'localSettings' },
      { type: 'addRules', rules: [{ toolName: 'Bash' }, { toolName: 'Bash', ruleContent: '*' }, { toolName: 'Read' }], behavior: 'allow', destination: 'localSettings' },
      { type: 'addRules', rules: [{ toolName: 'Write' }], behavior: 'deny', destination: 'session' },
      { type: 'setMode', mode: 'bypassPermissions', destination: 'session' },
      { type: 'addDirectories', directories: ['C:/'], destination: 'session' },
    ]);
    // Never a whole command tool, never deny rules, modes or directories.
    assert.deepEqual(offered, [{ toolName: 'Bash', ruleContent: 'git status:*' }, { toolName: 'Read' }]);
    const open = (id: string) => (id === 'req-1' ? { input: { command: 'git status' }, rules: offered } : null);
    const send = (perms: unknown, o: (id: string) => ReturnType<typeof open> | { input: unknown; rules: 'any' } = open) => {
      const r = chatLine(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'req-1', response: { behavior: 'allow', updatedPermissions: perms } } }), o);
      assert.ok(r.ok);
      return JSON.parse(r.line).response.response as Record<string, unknown>;
    };
    const rule = (rules: unknown, destination = 'session') => [{ type: 'addRules', rules, behavior: 'allow', destination }];
    assert.deepEqual(send(rule([{ toolName: 'Bash', ruleContent: 'git status:*' }])).updatedPermissions, rule([{ toolName: 'Bash', ruleContent: 'git status:*' }]));
    // A rule Claude did not offer, a lasting destination or a wider rule: the answer allows this one use only.
    assert.equal(send(rule([{ toolName: 'Bash', ruleContent: 'rm:*' }])).updatedPermissions, undefined);
    assert.equal(send(rule([{ toolName: 'Bash', ruleContent: 'git status:*' }], 'userSettings')).updatedPermissions, undefined);
    assert.equal(send(rule([{ toolName: 'Bash', ruleContent: 'git status:*' }, { toolName: 'Write' }])).updatedPermissions, undefined);
    assert.equal(send(rule([{ toolName: 'Bash' }])).updatedPermissions, undefined);
    assert.equal(send([{ type: 'setMode', mode: 'bypassPermissions', destination: 'session' }]).updatedPermissions, undefined);
    // No rules known (a question from before 9.1.3): once only.
    assert.equal(send(rule([{ toolName: 'Read' }]), () => ({ input: {} }) as never).updatedPermissions, undefined);
    // The Rechner-Agent cannot know the offer: it checks the form only, the same limits apply.
    const agent = () => ({ input: {}, rules: 'any' as const });
    assert.deepEqual(send(rule([{ toolName: 'Read' }]), agent).updatedPermissions, rule([{ toolName: 'Read' }]));
    assert.equal(send(rule([{ toolName: 'PowerShell', ruleContent: ' * ' }]), agent).updatedPermissions, undefined);
    assert.equal(send(rule([{ toolName: 'Bash', ruleContent: 'git status:*' }], 'projectSettings'), agent).updatedPermissions, undefined);
    // Security review 9.1.3: Monitor runs commands too; names without case; no shell or interpreter start; no
    // invisible format characters in what the person reads.
    const rlo = String.fromCharCode(0x202e);
    for (const bad of [{ toolName: 'Monitor' }, { toolName: 'bash' }, { toolName: 'POWERSHELL', ruleContent: '' }, { toolName: 'Bash', ruleContent: 'powershell:*' }, { toolName: 'PowerShell', ruleContent: 'pwsh -c:*' }, { toolName: 'Bash', ruleContent: 'python3:*' }, { toolName: 'Bash', ruleContent: 'sudo rm:*' }, { toolName: 'Bash', ruleContent: `git status${rlo}:*` }]) {
      assert.equal(send(rule([bad]), agent).updatedPermissions, undefined, JSON.stringify(bad));
    }
    assert.deepEqual(send(rule([{ toolName: 'Monitor', ruleContent: 'npm run dev:*' }]), agent).updatedPermissions, rule([{ toolName: 'Monitor', ruleContent: 'npm run dev:*' }]));
    assert.deepEqual(send(rule([{ toolName: 'Bash', ruleContent: 'shellcheck:*' }]), agent).updatedPermissions, rule([{ toolName: 'Bash', ruleContent: 'shellcheck:*' }]));
  });

  test('model, permission mode and effort: only within the limits, rebuilt from the allowed fields', () => {
    const open = () => null;
    const sent = (request: unknown): unknown => {
      const r = chatLine(JSON.stringify({ type: 'control_request', request_id: 'bsa-x-1', request }), open);
      return r.ok ? JSON.parse(r.line).request : r.why;
    };
    assert.deepEqual(sent({ subtype: 'set_model', model: 'opus', extra: 1 }), { subtype: 'set_model', model: 'opus' });
    assert.deepEqual(sent({ subtype: 'set_model', model: 'claude-sonnet-4-5-20250929' }), { subtype: 'set_model', model: 'claude-sonnet-4-5-20250929' });
    assert.deepEqual(sent({ subtype: 'set_model', model: 'claude-opus-4-8[1m]' }), { subtype: 'set_model', model: 'claude-opus-4-8[1m]' });
    assert.deepEqual(sent({ subtype: 'set_model', model: null }), { subtype: 'set_model', model: 'default' });
    assert.deepEqual(sent({ subtype: 'set_model' }), { subtype: 'set_model', model: 'default' });
    for (const bad of ['gpt-5', 'opus --dangerously-skip-permissions', 'claude-opus-5-5;x', '', 7, 'x'.repeat(80)]) assert.equal(sent({ subtype: 'set_model', model: bad }), 'control_not_allowed', String(bad));
    for (const mode of ['default', 'acceptEdits', 'plan']) assert.deepEqual(sent({ subtype: 'set_permission_mode', mode, answers_bypass_switch_back: true }), { subtype: 'set_permission_mode', mode });
    for (const mode of ['bypassPermissions', 'auto', 'dontAsk', 'Plan', null]) assert.equal(sent({ subtype: 'set_permission_mode', mode }), 'control_not_allowed', String(mode));
    for (const e of ['low', 'medium', 'high', 'xhigh', 'max', null]) assert.deepEqual(sent({ subtype: 'apply_flag_settings', settings: { effortLevel: e } }), { subtype: 'apply_flag_settings', settings: { effortLevel: e } });
    assert.equal(sent({ subtype: 'apply_flag_settings', settings: { effortLevel: 'ultra' } }), 'control_not_allowed');
    assert.equal(sent({ subtype: 'apply_flag_settings', settings: { effortLevel: 'high', permissions: { allow: ['Bash'] } } }), 'control_not_allowed');
    assert.equal(sent({ subtype: 'apply_flag_settings', settings: { permissions: { allow: ['Bash'] } } }), 'control_not_allowed');
    assert.equal(sent({ subtype: 'apply_flag_settings', settings: { hooks: {} } }), 'control_not_allowed');
    assert.equal(sent({ subtype: 'set_max_thinking_tokens', max_thinking_tokens: 1 }), 'control_not_allowed');
    assert.equal(sent({ subtype: 'update_settings', settings: {} }), 'control_not_allowed');
  });

  test('the agent takes chat and resume only well-formed; old agents are asked to update; error output comes apart', () => {
    const id = 'a'.repeat(32);
    const open = { t: 'open', id, cols: 80, rows: 24, token: 'abc.def_ghi-jklmnopqrstu', agent: null, project: null };
    assert.deepEqual(parseToAgent(JSON.stringify({ ...open, chat: true, resume: SESSION })), { ...open, remote: null, mcp: [], chat: true, resume: SESSION });
    assert.equal((parseToAgent(JSON.stringify(open)) as { chat?: boolean }).chat, undefined);
    assert.equal(parseToAgent(JSON.stringify({ ...open, chat: 'ja' })), null);
    assert.equal(parseToAgent(JSON.stringify({ ...open, chat: true, resume: '../x' })), null);
    assert.equal(parseToAgent(JSON.stringify({ ...open, resume: SESSION })), null, 'resume only with chat');
    assert.deepEqual(parseFromAgent(JSON.stringify({ t: 'err', id, d: 'Warnung' })), { t: 'err', id, d: 'Warnung' });
    assert.ok(agentKnowsChat('8.4.0') && agentKnowsChat('8.10.1') && agentKnowsChat('9.0.0'));
    assert.ok(!agentKnowsChat('8.3.1') && !agentKnowsChat('7.9.9') && !agentKnowsChat('kaputt'));
    assert.deepEqual(CLAUDE_CHAT_ARGS.slice(0, 11), ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-prompt-tool', 'stdio', '--permission-mode', 'default']);
    assert.ok(CLAUDE_CHAT_ARGS.includes('--strict-mcp-config') && CLAUDE_CHAT_ARGS.join(' ').includes('--setting-sources user'));
    assert.ok(CLAUDE_CHAT_ARGS.includes('--replay-user-messages'));
    // The person's hooks can tell a chat session (BACKSAIDE_COCKPIT=chat through Claude's flag settings).
    const at = CLAUDE_CHAT_ARGS.indexOf('--settings');
    assert.deepEqual(JSON.parse(CLAUDE_CHAT_ARGS[at + 1] ?? ''), { env: { BACKSAIDE_COCKPIT: 'chat' } });
    // An echoed user line is output: as input (a page sending it back) it is checked like any other message.
    assert.equal(chatLine(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'image', source: { type: 'backsaide_omitted' } }] } }), none).ok, false);
    assert.ok(!CLAUDE_CHAT_ARGS.some((a) => /bypass|dangerously/i.test(a)));
  });
});

describe('the line buffer', () => {
  test('whole lines only; partial tokens live but not in the replay; init and open questions stay', () => {
    const c = new ChatStream();
    assert.equal(c.push('{"type":"system","subtype":"in'), '');
    assert.equal(c.push('it","session_id":"s"}\n{"type":"stream_event","x":1}\n{"type":"assi'), '{"type":"system","subtype":"init","session_id":"s"}\n{"type":"stream_event","x":1}\n');
    assert.equal(c.push('stant"}\n'), '{"type":"assistant"}\n');
    assert.equal(c.push('kein json\n'), '{"type":"backsaide_text","text":"kein json"}\n');
    c.push('{"type":"control_request","request_id":"q1","request":{"subtype":"can_use_tool","input":{"a":1}}}\n');
    assert.deepEqual(c.open.get('q1'), { input: { a: 1 }, rules: [] });
    const replay = c.replay();
    assert.ok(!replay.includes('stream_event'));
    assert.ok(replay.startsWith('{"type":"system","subtype":"init"'));
    assert.ok(replay.includes('"q1"'));
    c.answered('q1');
    assert.ok(!c.replay().includes('"q1"'), 'an answered question leaves the replay');
    // stderr comes as its own lines, never inside a JSON line that is still coming.
    c.push('{"type":"halb');
    assert.equal(c.pushErr('Fehler'), '{"type":"backsaide_stderr","text":"Fehler"}\n');
    assert.equal(c.push('"}\n'), '{"type":"halb"}\n');
    // HTTP rounds read the lines after a position (partial tokens too).
    const at = c.seq;
    c.push('{"type":"stream_event","y":2}\n');
    assert.equal(c.since(at), '{"type":"stream_event","y":2}\n');
    c.push('{"type":"result"}\n');
    assert.equal(c.since(c.seq), '');
    assert.ok(!c.replay().includes('stream_event'), 'the turn is over: its partial tokens are gone');
  });

  test('echoed user lines: out whole, kept without image data (also inside tool results); positions stay right', () => {
    const c = new ChatStream();
    const img = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'B'.repeat(50_000) } };
    const line = JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Sieh mal' }, img, { type: 'tool_result', tool_use_id: 't', content: [img] }] } });
    assert.equal(c.push(`${line}\n`), `${line}\n`);
    assert.equal(c.seq, line.length + 1);
    const kept = JSON.parse(c.replay()) as { message: { content: unknown[] } };
    const ph = { type: 'image', source: { type: 'backsaide_omitted' } };
    assert.deepEqual(kept.message.content, [{ type: 'text', text: 'Sieh mal' }, ph, { type: 'tool_result', tool_use_id: 't', content: [ph] }]);
    assert.ok(c.replay().length < 500);
    assert.equal(c.since(c.seq), '');
  });

  test('bounded: 2 MiB kept lines (init stays), a line beyond 8 MiB is replaced, stderr is capped', () => {
    const c = new ChatStream();
    c.push('{"type":"system","subtype":"init"}\n');
    for (let i = 0; i < 40; i++) c.push(`${JSON.stringify({ type: 'assistant', n: i, pad: 'p'.repeat(100 * 1024) })}\n`);
    const r = c.replay();
    assert.ok(r.length <= 2.2 * 1024 * 1024, `replay ${r.length}`);
    assert.ok(r.startsWith('{"type":"system","subtype":"init"}\n'));
    assert.ok(r.includes('"n":39'));
    assert.ok(!r.includes('"n":0,'));
    const big = c.push('x'.repeat(5 * 1024 * 1024)) + c.push('x'.repeat(5 * 1024 * 1024)) + c.push('x\n{"type":"danach"}\n');
    assert.equal(big, '{"type":"backsaide_error","error":"line_too_long"}\n{"type":"danach"}\n');
    let err = '';
    for (let i = 0; i < 30; i++) err += c.pushErr('e'.repeat(4096));
    assert.equal(err.split('\n').length - 1, 16, '64 KiB in pieces of 4 KiB');
    assert.equal(c.pushErr('mehr'), '');
  });
});

describe('Linux: the helper call of a chat session', () => {
  test('without a project "run" (pipes, ~/arbeit), with one "run-in"; never a terminal', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bsa-chat-lx-'));
    const mode = { kind: 'linux' as const, helper: '/usr/local/libexec/backsaide-term', socket: join(dir, 'launcher.sock') };
    const args = [...CLAUDE_CHAT_ARGS, '--mcp-config', '/home/x/.claude/backsaide-mcp.json'];
    const plain = await terminalCommand(mode, emptyState().admin, '0123456789abcdef', 'claude', { dataDir: dir, platform: 'linux' }, args, null, true);
    assert.deepEqual(plain.launcher?.args, ['run', 'bsu-0123456789ab', 'claude', ...args]);
    const proj = await terminalCommand(mode, emptyState().admin, '0123456789abcdef', 'claude', { dataDir: dir, platform: 'linux' }, args, 'projekt', true);
    assert.deepEqual(proj.launcher?.args, ['run-in', 'bsu-0123456789ab', 'projekt', 'claude', ...args]);
    await assert.rejects(terminalCommand(mode, emptyState().admin, '0123456789abcdef', null, { dataDir: dir, platform: 'linux' }, [], null, true));
    assert.equal(launchMode(emptyState().admin, { dataDir: dir, platform: 'win32' }).kind, 'off');
  });
});

describe('server: chat sessions', () => {
  let b: ExtBooted;
  let web: Who;
  let vault: string;
  const path = (): string => `/v3/vaults/${vault}/ext/cockpit-test/terminal`;

  const attach = async (who: Who, id: string) => {
    const ws = new WebSocket(`${b.base.replace('http', 'ws')}/v3/ext/terminal`, { headers: { cookie: who.cookie ?? '', origin: b.base } });
    const got: string[] = [];
    ws.on('message', (d) => {
      const m = JSON.parse(String(d)) as { t: string; d?: string };
      if (m.t === 'out' && m.d) got.push(m.d);
    });
    const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)));
    await new Promise<void>((r) => ws.on('open', () => r()));
    ws.send(JSON.stringify({ session: id }));
    return { ws, got, lines: () => linesOf(got), closed, send: (d: string) => ws.send(JSON.stringify({ t: 'in', d })) };
  };

  const audit = async (): Promise<{ what: string; detail: string }[]> => (await b.call(web, 'GET', '/v3/admin/extensions/audit')).body.entries as { what: string; detail: string }[];

  before(async () => {
    b = await extBoot([COCKPIT], { term: { backend: 'pipe', sweepMs: 100, programArgs: [fakeFile] } });
    vault = b.vaultOf(b.owner.userId);
    web = await b.browser(b.owner);
    assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/cockpit-test/approval', { users: [b.owner.userId] })).status, 200);
    assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/settings', { unisolated: true, maxPerUser: 6, programs: { claude: process.execPath, fake: process.execPath } })).status, 200);
    assert.equal((await b.enable(web, vault, 'cockpit-test')).status, 200);
  });

  after(async () => {
    await b.close();
  });

  test('only Claude, not in the Claude app; resume only as a chat with a session id', async () => {
    assert.equal((await b.call(web, 'POST', path(), { program: 'fake', chat: true })).status, 400);
    assert.equal((await b.call(web, 'POST', path(), { chat: true })).status, 400);
    assert.equal((await b.call(web, 'POST', path(), { program: 'claude', chat: true, app: true, title: 'x' })).status, 400);
    assert.equal((await b.call(web, 'POST', path(), { program: 'claude', chat: 'ja' })).status, 400);
    assert.equal((await b.call(web, 'POST', path(), { program: 'claude', resume: SESSION })).status, 400);
    assert.equal((await b.call(web, 'POST', path(), { program: 'claude', chat: true, resume: '--dangerously-skip-permissions' })).status, 400);
  });

  test('fixed arguments; whole lines out; stderr apart; the input check; replay after a reload', async () => {
    const open = await b.call(web, 'POST', path(), { program: 'claude', chat: true, title: 'Chat', resume: SESSION });
    assert.equal(open.status, 201, JSON.stringify(open.body));
    const id = open.body.id as string;
    const one = await attach(web, id);
    await until(() => one.lines().some((l) => l.subtype === 'init'), 'init line');
    const init = one.lines().find((l) => l.subtype === 'init') as { args: string[] };
    assert.deepEqual(init.args.slice(0, CLAUDE_CHAT_ARGS.length), [...CLAUDE_CHAT_ARGS]);
    assert.ok(!init.args.slice(CLAUDE_CHAT_ARGS.length).includes('--settings') && !init.args.includes('--remote-control'));
    assert.deepEqual(init.args.slice(-2), ['--resume', SESSION]);
    await until(() => one.lines().some((l) => l.type === 'backsaide_stderr'), 'stderr line');
    assert.match(String(one.lines().find((l) => l.type === 'backsaide_stderr')?.text), /Warnung/);
    const sessions = (await b.call(web, 'GET', path())).body.sessions as { id: string; chat: boolean }[];
    assert.equal(sessions.find((s) => s.id === id)?.chat, true);

    // A message and a streamed answer (one partial token came in two pieces: the page still gets whole lines).
    one.send(user('Hallo'));
    await until(() => one.lines().some((l) => l.type === 'result'), 'answer');
    assert.equal(one.lines().filter((l) => l.type === 'stream_event').length, 2);
    // A question about a tool; refused input never reaches Claude, the answer goes without lasting rules.
    one.send(user('tool'));
    await until(() => one.lines().some((l) => l.type === 'control_request'), 'question');
    const before = one.lines().filter((l) => l.type === 'fake_echo').length;
    one.send(`${JSON.stringify({ type: 'control_request', request_id: 'x', request: { subtype: 'set_permission_mode', mode: 'bypassPermissions' } })}\n`);
    one.send(`${JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'req-9', response: { behavior: 'allow', updatedInput: {} } } })}\n`);
    one.send('kein json\n');
    await until(async () => (await audit()).filter((e) => e.what === 'terminal.chat_refused').length >= 3, 'refusals logged');
    const refused = (await audit()).filter((e) => e.what === 'terminal.chat_refused').map((e) => e.detail);
    assert.ok(refused.includes('control_not_allowed') && refused.includes('unknown_request') && refused.includes('not_json'), refused.join(','));
    assert.ok(!JSON.stringify(await audit()).includes('bypassPermissions'), 'never the content in the log');

    // Reload: the replay starts at a line, has the init line and the open question, no partial tokens.
    one.ws.close();
    await one.closed;
    const two = await attach(web, id);
    await until(() => two.got.length > 0, 'replay');
    assert.ok(two.got[0]?.startsWith('{"type":"system","subtype":"init"'), String(two.got[0]).slice(0, 60));
    const replay = two.lines();
    assert.ok(replay.some((l) => l.type === 'control_request' && l.request_id === 'req-1'), 'the open question again');
    assert.ok(!replay.some((l) => l.type === 'stream_event'), 'no partial tokens');
    assert.equal(replay.filter((l) => l.type === 'fake_echo').length, before, 'refused lines never reached Claude');

    two.send(`${JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'req-1', response: { behavior: 'allow', updatedPermissions: [{ type: 'setMode', mode: 'bypassPermissions', destination: 'session' }] } } })}\n`);
    await until(() => two.lines().some((l) => l.type === 'fake_echo' && (l.raw as Line).type === 'control_response'), 'answer reached Claude');
    const answer = two.lines().find((l) => l.type === 'fake_echo' && (l.raw as Line).type === 'control_response')?.raw;
    assert.deepEqual(answer, { type: 'control_response', response: { subtype: 'success', request_id: 'req-1', response: { behavior: 'allow', updatedInput: { command: 'ls' } } } });
    // Answered once: a second answer to the same question is refused, and it leaves the replay.
    two.send(`${JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'req-1', response: { behavior: 'deny' } } })}\n`);
    two.ws.close();
    await two.closed;
    const three = await attach(web, id);
    await until(() => three.got.length > 0, 'replay 2');
    assert.ok(!three.lines().some((l) => l.type === 'control_request'), 'answered: no longer in the replay');
    // --replay-user-messages: the person's messages come back as user lines and stay in the replay; images go out
    // whole but are kept without their data.
    assert.ok(three.lines().some((l) => l.type === 'user' && JSON.stringify(l).includes('"text":"Hallo"')), 'own message in the replay');
    const data = 'A'.repeat(40 * 1024);
    three.send(`${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Bild' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data } }] } })}\n`);
    await until(() => three.lines().some((l) => l.type === 'user' && JSON.stringify(l).includes(data)), 'image message live, whole');
    three.ws.close();
    await three.closed;
    const four = await attach(web, id);
    await until(() => four.lines().some((l) => l.type === 'result'), 'replay 3');
    const kept = four.lines().find((l) => l.type === 'user' && JSON.stringify(l).includes('"text":"Bild"'));
    assert.deepEqual((kept?.message as { content: unknown[] }).content, [{ type: 'text', text: 'Bild' }, { type: 'image', source: { type: 'backsaide_omitted' } }]);
    assert.ok(!four.lines().some((l) => l.type === 'user' && JSON.stringify(l).includes(data)), 'no image data in the kept user lines');
    four.ws.close();
    await four.closed;
    const five = await attach(web, id);
    await until(() => five.got.length > 0, 'replay 4');
    // Non-JSON output and a line beyond 8 MiB stay JSON for the page.
    five.send(user('plain'));
    five.send(user('big'));
    await until(() => five.lines().some((l) => l.type === 'after_big'), 'after the big line', 400);
    assert.ok(five.lines().some((l) => l.type === 'backsaide_text' && l.text === 'kein json'));
    assert.ok(five.lines().some((l) => l.type === 'backsaide_error' && l.error === 'line_too_long'));
    assert.equal((await b.call(web, 'DELETE', `/v3/ext/terminal/${id}`)).status, 200);
    await five.closed;
  });

  test('HTTP rounds (app): whole lines after a position, the replay bounded and starting with init', async () => {
    const open = await b.call(web, 'POST', path(), { program: 'claude', chat: true });
    assert.equal(open.status, 201, JSON.stringify(open.body));
    const id = open.body.id as string;
    const io = async (body: Record<string, unknown>) => (await b.call(web, 'POST', `/v3/ext/terminal/${id}/io`, body)).body as { out: string; seq: number };
    let seq = 0;
    const seen: string[] = [];
    await until(async () => {
      const r = await io({ since: seq });
      if (r.out) seen.push(r.out);
      seq = r.seq;
      return seen.join('').includes('"init"');
    }, 'init over HTTP');
    await io({ since: seq, input: user('many') });
    await until(async () => {
      const r = await io({ since: seq });
      if (r.out) seen.push(r.out);
      seq = r.seq;
      return seen.join('').includes('"result"');
    }, 'many lines');
    linesOf(seen);
    const fresh = await io({ since: 0 });
    assert.ok(fresh.out.startsWith('{"type":"system","subtype":"init"'));
    assert.ok(fresh.out.length <= 2.2 * 1024 * 1024, `bounded replay: ${fresh.out.length}`);
    assert.ok(fresh.out.includes('"n":29'));
    linesOf([fresh.out]);
    assert.equal((await io({ since: seq })).out, '');
    assert.equal((await b.call(web, 'DELETE', `/v3/ext/terminal/${id}`)).status, 200);
  });
});

describe('Rechner-Agent: chat sessions on the person\'s computer', () => {
  let b: ExtBooted;
  let web: Who;
  let vault: string;
  let dir: string;
  let cfg: AgentConfig;
  let secrets: AgentSecrets;
  let agent: RechnerAgent;
  const spawned: { args: string[] }[] = [];

  before(async () => {
    b = await extBoot([COCKPIT], { term: { backend: 'pipe', sweepMs: 100, rechner: { sweepMs: 100, graceMs: 5000, replyMs: 5000 }, rechnerExtensions: ['cockpit-test'] } });
    vault = b.vaultOf(b.owner.userId);
    web = await b.browser(b.owner);
    assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/cockpit-test/approval', { users: [b.owner.userId] })).status, 200);
    assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/settings', { unisolated: true, programs: { claude: process.execPath } })).status, 200);
    assert.equal((await b.enable(web, vault, 'cockpit-test')).status, 200);
    dir = await mkdtemp(join(tmpdir(), 'bsa-chat-pc-'));
    const code = await b.call(web, 'POST', '/v2/pairings');
    cfg = await pairRechner({ url: b.base, code: code.body.code as string, name: 'Chat-PC', workdir: join(dir, 'arbeit'), dir, max: 2 });
    const loaded = await loadConfig(dir);
    assert.ok(loaded);
    secrets = loaded.secrets;
    agent = new RechnerAgent(cfg, secrets, dir, {
      spawn: () => {
        throw new Error('a chat session never gets a terminal');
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
    void agent.start();
    await until(async () => (await b.call(web, 'GET', '/v3/me/rechner')).body.claudeStarts === 'pc', 'agent connected');
  });

  after(async () => {
    agent?.stop();
    await b.close();
  });

  test('pipes instead of a terminal (no pty_missing), the fixed arguments with the tool block; lines both ways', async () => {
    const open = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude', chat: true, resume: SESSION });
    assert.equal(open.status, 201, JSON.stringify(open.body));
    assert.equal(open.body.backend, 'rechner');
    const id = open.body.id as string;
    const args = spawned.at(-1)?.args ?? [];
    assert.deepEqual(args.slice(0, CLAUDE_CHAT_ARGS.length), [...CLAUDE_CHAT_ARGS]);
    assert.ok(args.includes('--mcp-config'));
    assert.equal(args[args.indexOf('--disallowedTools') + 1], 'Bash,PowerShell,Monitor', 'the tool block of this computer stays');
    assert.ok(!args.slice(CLAUDE_CHAT_ARGS.length).includes('--settings') && !args.includes('--remote-control'));
    assert.deepEqual(args.slice(-2), ['--resume', SESSION]);
    const ws = new WebSocket(`${b.base.replace('http', 'ws')}/v3/ext/terminal`, { headers: { cookie: web.cookie ?? '', origin: b.base } });
    const got: string[] = [];
    ws.on('message', (d) => {
      const m = JSON.parse(String(d)) as { t: string; d?: string };
      if (m.t === 'out' && m.d) got.push(m.d);
    });
    await new Promise<void>((r) => ws.on('open', () => r()));
    ws.send(JSON.stringify({ session: id }));
    await until(() => linesOf(got).some((l) => l.type === 'backsaide_stderr'), 'stderr from the computer, apart');
    ws.send(JSON.stringify({ t: 'in', d: user('Hallo') }));
    await until(() => linesOf(got).some((l) => l.type === 'result'), 'answer from the computer');
    assert.ok(linesOf(got).some((l) => l.subtype === 'init'));
    const closed = new Promise<void>((r) => ws.on('close', () => r()));
    assert.equal((await b.call(web, 'DELETE', `/v3/ext/terminal/${id}`)).status, 200);
    await closed;
    await until(() => agent.running() === 0, 'ended on the computer');
  });

  test('an agent older than 8.4.0 would start a terminal: it is asked to update', async () => {
    const hub = b.service.ext.terminal.rechner as unknown as { conns: Map<string, { info: { version: string } | null }> };
    const conn = [...hub.conns.values()][0];
    assert.ok(conn?.info);
    const was = conn.info.version;
    conn.info.version = '8.3.1';
    try {
      const r = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude', chat: true });
      assert.equal(r.status, 409);
      assert.equal(r.body.error, 'rechner_update');
      // A terminal still starts there.
      const t = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude' });
      assert.equal(t.status, 503, 'the test agent has no terminal (its spawn throws): refused on the computer, not by the version');
    } finally {
      conn.info.version = was;
    }
  });
});
