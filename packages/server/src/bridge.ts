import { createInterface } from 'node:readline';
import { isPin, pinnedRequest } from './pinfetch.js';

/** `mcp`: stdio bridge for Claude Desktop and Claude Code to the MCP address of a server (see cli.ts). */
export async function bridge(env: NodeJS.ProcessEnv): Promise<void> {
  const url = env.BACKSAIDE_URL;
  const token = env.BACKSAIDE_TOKEN;
  if (!url || !token) {
    console.error('Set BACKSAIDE_URL and BACKSAIDE_TOKEN.');
    process.exitCode = 2;
    return;
  }
  const pin = (env.BACKSAIDE_PIN ?? '').trim();
  if (pin && !isPin(pin)) {
    console.error('BACKSAIDE_PIN is not a fingerprint (43 characters, as the server shows it).');
    process.exitCode = 2;
    return;
  }
  const rl = createInterface({ input: process.stdin });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let id: unknown = null;
    try {
      id = (JSON.parse(line) as { id?: unknown }).id ?? null;
      const target = `${url.replace(/\/$/, '')}/mcp`;
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const r = pin ? await pinnedRequest(target, pin, 'POST', headers, line) : await fetch(target, { method: 'POST', headers, body: line }).then(async (x) => ({ status: x.status, text: await x.text() }));
      if (r.status === 202) continue;
      process.stdout.write(`${r.text}\n`);
    } catch (e) {
      // fetch reports the TLS reason one level deeper ("fetch failed", cause: self-signed certificate).
      const cause = e instanceof Error ? (e.cause as { message?: string; code?: string } | undefined) : undefined;
      const text = `${e instanceof Error ? e.message : ''} ${cause?.message ?? ''} ${cause?.code ?? ''}`;
      const message = /fingerprint/.test(text)
        ? 'backsAIde server fingerprint does not match BACKSAIDE_PIN: not your server, nothing was sent'
        : /self.signed|certificate/i.test(text) && !pin
          ? 'backsAIde server has no public certificate (home network): set BACKSAIDE_PIN to its fingerprint'
          : 'backsAIde server not reachable';
      process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message } })}\n`);
    }
  }
}
