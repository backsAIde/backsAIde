import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkUrl, childEnv, isPtyNoise } from '../src/rechner/agent.js';

test('7.4.2 childEnv drops our own variables and the session markers of a parent Claude Code', () => {
  const env = childEnv({
    PATH: 'C:\\x', CLAUDE_CONFIG_DIR: 'C:\\c', CLAUDE_CODE_GIT_BASH_PATH: 'C:\\bash.exe', CLAUDE_CODE_USE_BEDROCK: '1',
    CLAUDECODE: '1', CLAUDE_PID: '42', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_CODE_CHILD_NOTES_DIR: 'x', CLAUDE_CODE_ENTRYPOINT: 'cli',
    CLAUDE_CODE_MESSAGING_TOKEN: 'secret', CLAUDE_CODE_MESSAGING_SOCKET: 's', CLAUDE_CODE_SESSION_ID: 'id', CLAUDE_CODE_SESSION_ATTENDED: '1',
    CLAUDE_CODE_SSE_PORT: '1', CLAUDE_CODE_EXECPATH: 'C:\\claude.exe', CLAUDE_PLUGIN_DATA: 'C:\\p', CLAUDE_EFFORT: 'high', BSA_DATA: 'd', BACKSAIDE_TOKEN: 't', EMPTY: undefined,
  }, 'win32');
  assert.deepEqual(Object.keys(env).sort(), ['CLAUDE_CODE_DISABLE_MOUSE', 'CLAUDE_CODE_GIT_BASH_PATH', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CONFIG_DIR', 'PATH']);
  // 7.4.4: Claude Code leaves the mouse to the terminal, so marking and Ctrl+C copy.
  assert.equal(env.CLAUDE_CODE_DISABLE_MOUSE, '1');
  assert.equal(childEnv({}, 'linux').TERM, 'xterm-256color');
});

// Review 7.4 (finding 1): a pairing address must not hide another host behind "@" or carry a path.
test('7.4 checkUrl takes only a plain server address', () => {
  assert.equal(checkUrl('https://backsaide.example.de'), 'https://backsaide.example.de');
  assert.equal(checkUrl('https://backsaide.example.de/'), 'https://backsaide.example.de');
  assert.equal(checkUrl('https://192.168.1.5:8443'), 'https://192.168.1.5:8443');
  assert.equal(checkUrl('http://localhost:8787'), 'http://localhost:8787');
  for (const bad of [
    'https://backsaide.example.de@evil.example',
    'https://user:pw@backsaide.example.de',
    'https://backsaide.example.de/x',
    'https://backsaide.example.de/?a=1',
    'https://backsaide.example.de/#x',
    'http://backsaide.example.de',
  ]) assert.throws(() => checkUrl(bad), bad);
});

test('7.4.1 isPtyNoise: only finished-pty errors from node-pty, nothing else', () => {
  assert.equal(isPtyNoise(new Error('Cannot resize a pty that has already exited')), true);
  assert.equal(isPtyNoise(Object.assign(new Error('write EAGAIN'), { code: 'EAGAIN' })), false);
  assert.equal(isPtyNoise(new Error('response was empty')), false);
  assert.equal(isPtyNoise(new TypeError('x is undefined')), false);
  assert.equal(isPtyNoise(null), false);
});
