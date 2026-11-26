import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';

/**
 * Network for extensions (6.9): only the server makes requests, only to hosts the extension declared (`net:<host>`),
 * only HTTPS on port 443, never to an address of this machine or the home network (the name is resolved here and the
 * connection goes to exactly that address, so a name that changes its address between check and use gets nowhere),
 * no redirects followed (the answer says where it would go), answers capped. Secrets: a header value may contain
 * `{{secret:<name>}}`; the host puts in the value of the acting person's secret only if the extension declared that
 * name for the host of this request (`secret:<name>@<host>`, review 6.9c R69C-3), and takes the value out of
 * everything the answer brings back.
 */

export interface NetRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

export interface NetAnswer {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface NetDeps {
  resolve(host: string): Promise<string[]>;
  send(req: NetRequest, address: string): Promise<NetAnswer>;
}

export class NetError extends Error {}

export const NET_LIMITS = { answerBytes: 1024 * 1024, bodyBytes: 256 * 1024, timeoutMs: 15_000, headers: 30 } as const;

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']);
const BLOCKED_HEADERS = new Set(['host', 'cookie', 'connection', 'transfer-encoding', 'content-length', 'proxy-authorization', 'te', 'upgrade', 'expect', 'keep-alive', 'trailer']);
const SECRET_REF = /\{\{secret:([a-z0-9_-]{1,40})\}\}/g;

/** Addresses no extension may reach: loopback, private, link-local, carrier-grade NAT, multicast, reserved, mapped forms. */
export function blockedAddress(addr: string): boolean {
  const v = isIP(addr);
  if (v === 4) {
    const [a = 0, b = 0] = addr.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (v === 6) return blockedV6(addr);
  return true;
}

/** The 8 groups of an IPv6 address (with an IPv4 tail turned into two groups), or null. */
function groups6(addr: string): number[] | null {
  let a = addr.toLowerCase().replace(/^\[|\]$/g, '').split('%')[0] ?? '';
  const tail = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(a);
  if (tail) {
    const b = tail.slice(1).map(Number);
    if (b.some((x) => x > 255)) return null;
    a = `${a.slice(0, tail.index)}${(((b[0] ?? 0) << 8) | (b[1] ?? 0)).toString(16)}:${(((b[2] ?? 0) << 8) | (b[3] ?? 0)).toString(16)}`;
  }
  const halves = a.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 ? (halves[1] ? halves[1].split(':') : []) : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const all = [...head, ...Array<string>(fill).fill('0'), ...rest];
  if (all.length !== 8 || !all.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return all.map((g) => parseInt(g, 16));
}

/**
 * IPv6 by value, not by spelling (review 6.9, R69-9): unspecified, loopback, IPv4-mapped/compatible/translated forms of
 * blocked IPv4 addresses, NAT64, 6to4 and Teredo (they carry IPv4 addresses), unique local, link-local, site-local,
 * multicast and documentation.
 */
function blockedV6(addr: string): boolean {
  const g = groups6(addr);
  if (!g) return true;
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = g;
  const v4 = (hi: number, lo: number): string => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0) {
    // ::, ::1 and the old IPv4-compatible form are refused; ::ffff:a.b.c.d counts as the IPv4 address.
    return g5 === 0xffff ? blockedAddress(v4(g6, g7)) : true;
  }
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) return true;
  if (g0 === 0x64 && g1 === 0xff9b) return true;
  if (g0 === 0x2002 || (g0 === 0x2001 && g1 === 0)) return true;
  if (g0 === 0x2001 && g1 === 0xdb8) return true;
  if ((g0 & 0xfe00) === 0xfc00 || (g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0 || (g0 & 0xff00) === 0xff00) return true;
  return g0 === 0;
}

export const realNet: NetDeps = {
  async resolve(host) {
    const all = await dnsLookup(host, { all: true, verbatim: true });
    return all.map((a) => a.address);
  },
  send(req, address) {
    return new Promise<NetAnswer>((resolve, reject) => {
      const u = new URL(req.url);
      const r = httpsRequest(
        {
          host: address,
          servername: u.hostname,
          port: 443,
          method: req.method,
          path: `${u.pathname}${u.search}`,
          headers: { ...req.headers, host: u.hostname, ...(req.body !== null ? { 'content-length': String(Buffer.byteLength(req.body)) } : {}) },
          timeout: NET_LIMITS.timeoutMs,
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (c: Buffer) => {
            size += c.length;
            if (size > NET_LIMITS.answerBytes) {
              res.destroy();
              reject(new NetError('answer too large'));
              return;
            }
            chunks.push(c);
          });
          res.on('end', () => {
            const headers: Record<string, string> = {};
            for (const [k, v] of Object.entries(res.headers)) if (typeof v === 'string' && k !== 'set-cookie') headers[k] = v;
            resolve({ status: res.statusCode ?? 0, headers, body: Buffer.concat(chunks).toString('utf8') });
          });
          res.on('error', () => reject(new NetError('network error')));
        },
      );
      r.on('timeout', () => r.destroy(new NetError('timeout')));
      r.on('error', (e) => reject(e instanceof NetError ? e : new NetError('network error')));
      r.end(req.body ?? undefined);
    });
  },
};

export interface FetchRights {
  host(h: string): boolean;
  /** May the secret `name` go into a request to `host`? */
  secret(name: string, host: string): boolean;
}

/**
 * Every spelling an answer could bring a secret back in (review 6.9, R69-5/6; review 6.9c, R69C-3): as is, JSON-escaped,
 * URL-encoded, hex in both cases, and Base64 and Base64url at each of the three byte offsets. For an offset the
 * extension forces with text before the secret, only the characters that come from the secret's bytes alone are taken
 * (the first and last ones also carry neighbouring bytes). Shifted forms shorter than 4 characters are left out, they
 * would cut ordinary text apart.
 */
export function secretForms(s: string): string[] {
  const bytes = Buffer.from(s);
  const out = [s, JSON.stringify(s).slice(1, -1), encodeURIComponent(s), bytes.toString('hex'), bytes.toString('hex').toUpperCase()];
  for (let k = 0; k < 3; k++) {
    const b64 = Buffer.concat([Buffer.alloc(k), bytes]).toString('base64').replace(/=+$/, '');
    // Character i holds bits 6i..6i+5: it comes from the secret alone when its bytes lie in [k, k + n).
    const from = Math.ceil((8 * k) / 6);
    const to = Math.floor((8 * (k + bytes.length)) / 6);
    const core = b64.slice(from, to);
    if (k === 0) out.push(Buffer.from(bytes).toString('base64'), b64);
    if (core.length >= 4 || (k === 0 && core.length > 0)) out.push(core, core.replace(/\+/g, '-').replace(/\//g, '_'));
  }
  return [...new Set(out.filter((f) => f.length > 0))].sort((x, y) => y.length - x.length);
}

/** Checks and carries out one request of an extension. */
export async function gatedFetch(raw: unknown, rights: FetchRights, secretOf: (name: string) => Promise<string | null>, deps: NetDeps = realNet): Promise<NetAnswer> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new NetError('bad request');
  const r = raw as Record<string, unknown>;
  if (typeof r.url !== 'string' || r.url.length > 2000) throw new NetError('bad url');
  let u: URL;
  try {
    u = new URL(r.url);
  } catch {
    throw new NetError('bad url');
  }
  if (u.protocol !== 'https:' || (u.port !== '' && u.port !== '443') || u.username || u.password) throw new NetError('only https on port 443');
  const host = u.hostname.toLowerCase();
  if (isIP(host.replace(/^\[|\]$/g, '')) || !rights.host(host)) throw new NetError('host not declared');
  const method = typeof r.method === 'string' ? r.method.toUpperCase() : 'GET';
  if (!METHODS.has(method)) throw new NetError('bad method');
  const used: string[] = [];
  const headers: Record<string, string> = {};
  const rawHeaders = r.headers ?? {};
  if (typeof rawHeaders !== 'object' || rawHeaders === null || Array.isArray(rawHeaders)) throw new NetError('bad headers');
  const entries = Object.entries(rawHeaders as Record<string, unknown>);
  if (entries.length > NET_LIMITS.headers) throw new NetError('too many headers');
  for (const [k, v] of entries) {
    const name = k.toLowerCase();
    if (!/^[a-z0-9-]{1,60}$/.test(name) || BLOCKED_HEADERS.has(name) || typeof v !== 'string' || v.length > 4000 || /[\r\n\0]/.test(v)) throw new NetError('bad header');
    let value = v;
    for (const m of v.matchAll(SECRET_REF)) {
      const n = m[1] ?? '';
      if (!rights.secret(n, host)) throw new NetError('secret not declared for this host');
      const s = await secretOf(n);
      if (s === null) throw new NetError('secret not set');
      if (/[\r\n\0]/.test(s)) throw new NetError('secret not usable in a header');
      used.push(s);
      value = value.split(m[0]).join(s);
    }
    headers[name] = value;
  }
  if (r.body !== undefined && r.body !== null && typeof r.body !== 'string') throw new NetError('bad body');
  const body = typeof r.body === 'string' ? r.body : null;
  if (body !== null && Buffer.byteLength(body) > NET_LIMITS.bodyBytes) throw new NetError('body too large');
  if (body !== null && /\{\{secret:/.test(body)) throw new NetError('secrets only in headers');
  const addresses = await deps.resolve(host).catch(() => [] as string[]);
  if (addresses.length === 0) throw new NetError('host not found');
  // Every address must be public: a name with one private address is refused as a whole.
  if (addresses.some(blockedAddress)) throw new NetError('address not allowed');
  const answer = await deps.send({ url: u.toString(), method, headers, body }, addresses[0] ?? '');
  const forms = [...new Set(used.flatMap(secretForms))].sort((x, y) => y.length - x.length);
  const scrub = (t: string): string => forms.reduce((acc, f) => acc.split(f).join('[secret]'), t);
  const outHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(answer.headers)) if (k !== 'set-cookie') outHeaders[k] = scrub(v);
  return { status: answer.status, headers: outHeaders, body: scrub(answer.body) };
}
