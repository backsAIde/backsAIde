import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { STATUSLINE_JS, statusCommand, statusSettings } from '../src/ext/term/statusline.js';

/**
 * 7.7.0: the cockpit's own status line (a small Node script) turns Claude Code's status JSON into one German line with
 * the model, the context and the subscription limits. The page reads that line back (extensions/test/verbrauch-7.7).
 */

const run = (input: string): string => spawnSync(process.execPath, ['-e', STATUSLINE_JS], { input, encoding: 'utf8' }).stdout;

test('the status line script prints model, context and both limits; without limits it says so', () => {
  const reset = Math.floor(new Date('2026-12-02T12:06:00').getTime() / 1000);
  const out = run(JSON.stringify({ model: { display_name: 'Opus 5.5' }, context_window: { used_percentage: 37.4 }, rate_limits: { five_hour: { used_percentage: 23.2, resets_at: reset }, seven_day: { used_percentage: 41 } } }));
  assert.match(out, /^Opus 5\.5 · Kontext 37 % · Abo: 5 Std\. 23 % bis .+ · Woche 41 %\n$/);
  assert.equal(run('{}'), 'Claude · Abo: noch keine Angabe\n');
  assert.equal(run('kaputt'), 'Claude · Abo: noch keine Angabe\n');
  // Odd values are bounded, a model name cannot carry control characters.
  assert.match(run(JSON.stringify({ model: { display_name: 'X\u001b[31m<b>' }, rate_limits: { five_hour: { used_percentage: 250 } } })), /^X31mb · Abo: 5 Std\. 100 %\n$/);
});

test('the script fits in a single-quoted shell command and passes the Linux helper untouched (review 7.7.0, H3)', () => {
  for (const c of ["'", '$', '`', '\n']) assert.ok(!STATUSLINE_JS.includes(c), JSON.stringify(c));
  assert.ok(statusCommand('/opt/nodejs/bin/node').startsWith("'/opt/nodejs/bin/node' -e '"));
  assert.throws(() => statusCommand("/opt/o'brien/node"));
  assert.ok(statusSettings(statusCommand('/opt/nodejs/bin/node')).length < 8000, 'the helper takes arguments up to 8000 characters');
  assert.deepEqual(JSON.parse(statusSettings('x')), { statusLine: { type: 'command', command: 'x', padding: 0 } });
});
