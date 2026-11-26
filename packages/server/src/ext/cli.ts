import { isPin, pinnedRequest } from '../pinfetch.js';

/**
 * `ext <extension> <command> [--vault <name or id>] [--input <JSON>]` (6.9): runs a command line command an extension
 * declares (`contributes.cli`) against a running server, with the rights of the key in BACKSAIDE_TOKEN (BACKSAIDE_URL,
 * BACKSAIDE_PIN as for `search`). Prints the result as JSON. `ext` alone lists the extensions running in the vault.
 */
export async function extCommand(args: string[], env: NodeJS.ProcessEnv, out: (line: string) => void = (l) => console.log(l)): Promise<number> {
  const url = (env.BACKSAIDE_URL ?? '').replace(/\/$/, '');
  const token = env.BACKSAIDE_TOKEN;
  const pin = (env.BACKSAIDE_PIN ?? '').trim();
  const pos: string[] = [];
  let vaultRef: string | undefined;
  let input = 'null';
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (a === '--vault') vaultRef = args[++i];
    else if (a === '--input') input = args[++i] ?? 'null';
    else pos.push(a);
  }
  if (!url || !token) {
    console.error('Usage: ext [<extension> <command>] [--vault <name>] [--input <JSON>]\nEnv: BACKSAIDE_URL, BACKSAIDE_TOKEN (BACKSAIDE_PIN for a home network server).');
    return 2;
  }
  if (pin && !isPin(pin)) {
    console.error('BACKSAIDE_PIN is not a fingerprint (43 characters, as the server shows it).');
    return 2;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(input) as unknown;
  } catch {
    console.error('--input must be JSON.');
    return 2;
  }
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; text: string }> =>
    pin
      ? pinnedRequest(`${url}${path}`, pin, method, headers, body === undefined ? undefined : JSON.stringify(body))
      : fetch(`${url}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }).then(async (x) => ({ status: x.status, text: await x.text() }));
  const vr = await call('GET', '/v3/vaults');
  if (vr.status !== 200) {
    console.error(`Server refused the vault list (HTTP ${vr.status}).`);
    return 1;
  }
  const vaults = (JSON.parse(vr.text) as { vaults: { id: string; name: string; kind: string }[] }).vaults;
  const want = vaultRef?.toLowerCase();
  const vault = want ? vaults.find((v) => v.id === want || v.name.toLowerCase() === want) : (vaults.find((v) => v.kind === 'personal') ?? vaults[0]);
  if (!vault) {
    console.error('No such vault for this key.');
    return 1;
  }
  if (pos.length === 0) {
    const r = await call('GET', `/v3/vaults/${vault.id}/ext/contributions`);
    if (r.status !== 200) {
      console.error(`Refused (HTTP ${r.status}).`);
      return 1;
    }
    for (const e of (JSON.parse(r.text) as { extensions: { manifest: { id: string; contributes: { cli: { name: string; description: string }[] } } }[] }).extensions) {
      for (const c of e.manifest.contributes.cli) out(`${e.manifest.id} ${c.name}  ${c.description.replace(/[\u0000-\u001f\u007f-\u009f]/g, '')}`);
    }
    return 0;
  }
  const [ext = '', cmd = ''] = pos;
  if (!/^[a-z][a-z0-9-]{1,39}$/.test(ext) || !/^[a-z][a-z0-9-]{0,39}$/.test(cmd)) {
    console.error('Extension and command are lower-case names.');
    return 2;
  }
  const r = await call('POST', `/v3/vaults/${vault.id}/ext/${ext}/cli/${cmd}`, { input: parsed });
  if (r.status !== 200) {
    console.error(`Refused (HTTP ${r.status}).`);
    return 1;
  }
  out(JSON.stringify((JSON.parse(r.text) as { result: unknown }).result, null, 2).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, ''));
  return 0;
}
