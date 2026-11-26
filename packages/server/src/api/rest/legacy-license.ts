import { LICENSE_ID, SOURCE_URL } from '@backsaide/core';
import type { Service } from '../../service.js';

/**
 * Answers of the former licence routes (7.0). backsAIde is free software under the AGPL-3.0 since 7.0: no trial, no
 * seats, no licence codes. Apps and pages of 6.x still ask `GET /v2/license` (or `/v3/license`) at every start and
 * read `server.state`, `server.ackStart`, `server.ackExpiry`, `server.seats`, `device.state` and, on the licence
 * page, `devices[].status.state`. They get the shape they know with the one state that blocks nothing ("licensed",
 * no seat limit, both notices acknowledged), plus a plain note they may show. Nothing here is a secret: the routes
 * stay behind the sign-in as before.
 */

export const OPEN_SOURCE_NOTE = 'backsAIde ist seit Version 7.0 freie Software unter der GNU AGPL-3.0: keine Lizenz, keine Testzeit, keine Geräteplätze. Alles ist frei nutzbar.';

export function legacyServerState(): Record<string, unknown> {
  return { state: 'licensed', ackStart: true, ackExpiry: true, seats: null, seatsUsed: 0, openSource: true, license: LICENSE_ID, source: SOURCE_URL, message: OPEN_SOURCE_NOTE };
}

export const LEGACY_DEVICE_STATE = { state: 'licensed' } as const;

/** The answer of `GET /v2/license` and `GET /v3/license`: members see their own devices only, as before. */
export function legacyLicense(service: Service, userId: string): Record<string, unknown> {
  const admin = service.users.isAdmin(userId);
  const own = new Set(service.users.devicesOf(userId).map((d) => d.keyId));
  const devices = service.devices
    .devices()
    .filter((d) => admin || (d.owner !== null && own.has(d.owner)))
    .map((d) => ({ ...d, seat: false, status: LEGACY_DEVICE_STATE }));
  return { serverId: service.devices.serverId, device: LEGACY_DEVICE_STATE, server: legacyServerState(), devices };
}
