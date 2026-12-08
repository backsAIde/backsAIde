import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, tick } from './dom.js';

installDom();

/**
 * 8.6.0: in the Android app the phone's screen lock stands in for the authenticator code when Claude starts on the
 * person's computer (ext/terminal.ts `startInApp`). A fake native side answers the finger operations; `post` stands for
 * the start request of the cockpit.
 */

type Info = { supported: boolean; local: boolean; available: boolean; enrolled: boolean; ready: boolean };
const state = {
  info: { supported: true, local: true, available: true, enrolled: true, ready: true } as Info,
  proof: { status: 200, challenge: 'v1.rechner.x', signature: 'c2ln' } as Record<string, unknown>,
  enrol: { status: 200 } as Record<string, unknown>,
  ops: [] as string[],
};

const bridge = {
  onmessage: null as ((ev: { data: unknown }) => void) | null,
  postMessage(text: string): void {
    const m = JSON.parse(text) as Record<string, unknown> & { id: number; op: string };
    state.ops.push(m.op === 'fingerEnrol' ? `fingerEnrol:${String(m.code)}` : m.op);
    const r = m.op === 'fingerInfo' ? state.info : m.op === 'fingerProof' ? state.proof : m.op === 'fingerEnrol' ? state.enrol : {};
    setTimeout(() => this.onmessage?.({ data: JSON.stringify({ ...r, id: m.id }) }), 0);
  },
};
(globalThis as unknown as { window: { bsaBridge?: unknown } }).window.bsaBridge = bridge;

const reset = (info: Partial<Info>): { sent: Record<string, unknown>[]; post: (x: Record<string, unknown>) => Promise<{ id: string }> } => {
  state.info = { supported: true, local: true, available: true, enrolled: true, ready: true, ...info };
  state.proof = { status: 200, challenge: 'v1.rechner.x', signature: 'c2ln' };
  state.enrol = { status: 200 };
  state.ops = [];
  const sent: Record<string, unknown>[] = [];
  return { sent, post: (x) => { sent.push(x); return Promise.resolve({ id: 's1' }); } };
};

/** Waits for the code dialog, types a code, (un)ticks the offer, submits. Answers whether the offer was shown. */
async function answerDialog(code: string, enrol?: boolean): Promise<boolean> {
  for (let i = 0; i < 50 && !document.querySelector('#finger-code'); i++) await tick(5);
  const input = document.querySelector<HTMLInputElement>('#finger-code');
  assert.ok(input, 'code dialog shown');
  input.value = code;
  const box = document.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (box && enrol !== undefined) box.checked = enrol;
  document.querySelector('form')?.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }) as unknown as Event);
  return box !== null;
}

test('set up: the finger signs, no code dialog, the start carries the signed challenge', async () => {
  const { startInApp } = await import('../src/ext/terminal.js');
  const { sent, post } = reset({});
  assert.deepEqual(await startInApp(post), { id: 's1' });
  assert.deepEqual(sent, [{ finger: { challenge: 'v1.rechner.x', signature: 'c2ln' } }]);
  assert.equal(document.querySelector('#finger-code'), null);
});

test('finger cancelled: the code dialog follows (no offer, the key exists) and the code starts', async () => {
  const { startInApp } = await import('../src/ext/terminal.js');
  const { sent, post } = reset({});
  state.proof = { status: 401, error: 'cancelled' };
  const run = startInApp(post);
  assert.equal(await answerDialog('123456'), false);
  assert.deepEqual(await run, { id: 's1' });
  assert.deepEqual(sent, [{ code: '123456' }]);
});

test('not set up: the dialog offers the finger; the one code sets it up and the finger starts', async () => {
  const { startInApp } = await import('../src/ext/terminal.js');
  const { sent, post } = reset({ local: false, enrolled: false, ready: false });
  const run = startInApp(post);
  assert.equal(await answerDialog('654321'), true);
  assert.deepEqual(await run, { id: 's1' });
  assert.ok(state.ops.includes('fingerEnrol:654321'));
  assert.deepEqual(sent, [{ finger: { challenge: 'v1.rechner.x', signature: 'c2ln' } }], 'the spent code is not sent again');
});

test('offer declined: only the code; a refused code at the set-up is the same error as for a start', async () => {
  const { startInApp } = await import('../src/ext/terminal.js');
  const { ApiError } = await import('../src/api.js');
  let r = reset({ local: false, enrolled: false, ready: false });
  let run = startInApp(r.post);
  await answerDialog('111111', false);
  assert.deepEqual(await run, { id: 's1' });
  assert.deepEqual(r.sent, [{ code: '111111' }]);
  assert.ok(!state.ops.some((o) => o.startsWith('fingerEnrol')));
  r = reset({ local: false, enrolled: false, ready: false });
  state.enrol = { status: 403, error: 'code_invalid' };
  run = startInApp(r.post);
  await answerDialog('222222', true);
  await assert.rejects(run, (e: unknown) => e instanceof ApiError && e.code === 'code_invalid');
  assert.deepEqual(r.sent, []);
});

test('a phone or server without it (old server, Android 10): plain code dialog, no offer', async () => {
  const { startInApp } = await import('../src/ext/terminal.js');
  const { sent, post } = reset({ supported: true, local: false, available: false, enrolled: false, ready: false });
  const run = startInApp(post);
  assert.equal(await answerDialog('333333'), false);
  assert.deepEqual(await run, { id: 's1' });
  assert.deepEqual(sent, [{ code: '333333' }]);
});

test('finger cancelled: the phone is asked only once what it can do', async () => {
  const { startInApp } = await import('../src/ext/terminal.js');
  const { post } = reset({});
  state.proof = { status: 401, error: 'cancelled' };
  const run = startInApp(post);
  await answerDialog('123456');
  await run;
  assert.equal(state.ops.filter((o) => o === 'fingerInfo').length, 1);
});

test('a key the screen lock can no longer unlock (410): the code dialog offers to set it up again', async () => {
  const { startInApp } = await import('../src/ext/terminal.js');
  const { sent, post } = reset({});
  state.proof = { status: 410, error: 'invalidated' };
  const run = startInApp(post);
  assert.equal(await answerDialog('444444', false), true);
  assert.deepEqual(await run, { id: 's1' });
  assert.deepEqual(sent, [{ code: '444444' }]);
});

test('set up with the code, then the finger is cancelled: a new code is asked and starts the session', async () => {
  const { startInApp } = await import('../src/ext/terminal.js');
  const { sent, post } = reset({ local: false, enrolled: false, ready: false });
  state.proof = { status: 401, error: 'cancelled' };
  const run = startInApp(post);
  assert.equal(await answerDialog('555555', true), true);
  for (let i = 0; i < 50 && !document.querySelector('#prompt-input'); i++) await tick(5);
  const input = document.querySelector<HTMLInputElement>('#prompt-input');
  assert.ok(input, 'second code dialog shown');
  input.value = ' 666666 ';
  document.querySelector('form')?.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }) as unknown as Event);
  assert.deepEqual(await run, { id: 's1' });
  assert.deepEqual(sent, [{ code: '666666' }]);
});
