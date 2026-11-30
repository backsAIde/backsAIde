import { createSocket } from 'node:dgram';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import type { networkInterfaces } from 'node:os';
import { interfaces } from './selftls.js';

/**
 * 8.5.0 (owner, 30.11.2026): a server in standby is woken by the devices that write to it. Wake-on-LAN: a "magic packet"
 * (6 × 0xFF and 16 × the MAC address) as a UDP broadcast. It only reaches the home network: the Rechner-Agent and the app
 * in the home Wi-Fi can wake the server; from outside only the router can (FRITZ!Box: start the computer on access).
 * A Raspberry Pi has no standby, so it says so and nobody tries.
 */

export const MAC = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/;
/** At most this many wake addresses are kept or used. */
export const WAKE_MAX = 8;

/** The valid MAC addresses of a list from outside (lower case, at most WAKE_MAX). */
export function macsOf(x: unknown): string[] {
  return Array.isArray(x) ? x.filter((m): m is string => typeof m === 'string').map((m) => m.toLowerCase()).filter((m) => MAC.test(m)).slice(0, WAKE_MAX) : [];
}

export interface WakeInfo {
  /** MAC addresses of the server's network cards in the home network (IPv4, not internal). */
  macs: string[];
  /** Can this server sleep at all? false for a Raspberry Pi; null when unknown. */
  standby: boolean | null;
}

/**
 * 8.5.0 (security review, finding 11): the networks this computer is in now, as their first three IPv4 parts
 * ("192.168.1"). A device sends wake packets only in a network where the server answered before, never in a hotel's
 * Wi-Fi (there the packets would tell the server's network card to strangers).
 */
export function localNets(nets: ReturnType<typeof networkInterfaces> = interfaces()): string[] {
  const out = new Set<string>();
  for (const list of Object.values(nets)) for (const n of list ?? []) if (!n.internal && n.family === 'IPv4') out.add(n.address.split('.').slice(0, 3).join('.'));
  return [...out].slice(0, 16);
}

/** True when this computer is in one of the networks where the server answered. */
export const inHomeNet = (home: string[], now: string[] = localNets()): boolean => now.some((n) => home.includes(n));

/** The magic packet for one MAC address. */
export function magicPacket(mac: string): Buffer {
  const m = mac.toLowerCase();
  if (!MAC.test(m)) throw new Error('bad MAC address');
  const bytes = Buffer.from(m.split(':').map((h) => parseInt(h, 16)));
  return Buffer.concat([Buffer.alloc(6, 0xff), ...Array.from({ length: 16 }, () => bytes)]);
}

/** Asked once: the hardware does not change while the server runs. */
const IS_PI = ((): boolean => {
  try {
    return existsSync('/proc/device-tree/model') && /raspberry pi/i.test(readFileSync('/proc/device-tree/model', 'utf8'));
  } catch {
    return false;
  }
})();

/** What the server tells its own devices about waking it. */
export function wakeInfo(nets: ReturnType<typeof networkInterfaces> = interfaces(), platform: NodeJS.Platform = process.platform, pi = IS_PI): WakeInfo {
  const macs = new Set<string>();
  for (const list of Object.values(nets)) {
    for (const n of list ?? []) {
      const mac = n.mac.toLowerCase();
      if (!n.internal && n.family === 'IPv4' && MAC.test(mac) && mac !== '00:00:00:00:00:00') macs.add(mac);
    }
  }
  const standby = pi ? false : platform === 'win32' || platform === 'darwin' ? true : null;
  return { macs: [...macs].slice(0, WAKE_MAX), standby };
}

/** Sends the magic packet for each address as a broadcast (port 9). Never throws. */
export function sendWake(macs: string[], target = '255.255.255.255', port = 9): Promise<number> {
  const packets = macs.filter((m) => MAC.test(m.toLowerCase())).map(magicPacket);
  if (!packets.length) return Promise.resolve(0);
  return new Promise((resolve) => {
    const s = createSocket('udp4');
    let sent = 0;
    const done = (): void => {
      try {
        s.close();
      } catch {
        // already closed
      }
      resolve(sent);
    };
    s.on('error', done);
    s.bind(() => {
      try {
        s.setBroadcast(true);
      } catch {
        // not allowed: the unicast target of a test still works
      }
      let left = packets.length;
      for (const p of packets) {
        s.send(p, port, target, (e) => {
          if (!e) sent++;
          if (--left === 0) done();
        });
      }
    });
  });
}

/**
 * Windows: may a magic packet wake this computer? true when a network card has "Wake on Magic Packet" on, false when
 * none has, null when unknown (no Windows, no answer). Changes nothing.
 */
export function probeWakeWindows(platform: NodeJS.Platform = process.platform): Promise<boolean | null> {
  if (platform !== 'win32') return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "(Get-NetAdapterPowerManagement -ErrorAction SilentlyContinue | Where-Object { $_.WakeOnMagicPacket -eq 'Enabled' } | Measure-Object).Count"], { timeout: 20_000, windowsHide: true }, (err, out) => {
      if (err) return resolve(null);
      const n = Number(String(out).trim());
      resolve(Number.isFinite(n) ? n > 0 : null);
    });
  });
}
