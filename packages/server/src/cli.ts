import { PROBE_BACKUP_KEEP, PROBE_MAX_FILE, PROBE_MAX_TOTAL } from './app/probe.js';
import { createInterface } from 'node:readline';
import { capBackupKeep, cleanLeftovers } from './backup.js';
import { readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { watchFile } from 'node:fs';
import { join } from 'node:path';
import { VERSION } from './version.generated.js';
import { EDITION, VERSION_LABEL } from './edition.js';
import { applyUpdate, checkForUpdate, confirmUpdate, RELEASE_REPO, updateEdition } from './update/update.js';
import { UPDATE_PUBLIC_KEY } from './update/updatekey.js';
import { createUpdateControl } from './update/control.js';
import { AutoUpdate } from './update/auto.js';
import type { Server } from 'node:http';
import { createHttpServer, setPublicOrigin, setSelfTls } from './http.js';
import { ensureSelfTls, lanAddresses, pinForPeople } from './selftls.js';
import { proxyCertFiles, proxyProbe } from './tlspins.js';
import { isPin, pinnedRequest } from './pinfetch.js';
import { extCommand } from './ext/cli.js';
import type { Server as HttpsServer } from 'node:https';
import { downloadHandler } from './download.js';
import { legalHandler } from './legal.js';
import { mcpHandler } from './mcp.js';
import { proxyTrustWarning } from './netinfo.js';
import { publicOrigin } from './zustand/probes.js';
import { loadTls, watchTls } from './tls.js';
import { acmeFiles, challengeServer, keepFresh, LETS_ENCRYPT } from './acme.js';
import { Service } from './service.js';
import { loadSqlite, nodeTooOldMessage } from './storage/sqlite.js';
import { uiHandler } from './ui.js';
import { DEFAULT_AGENT_PORT, startAgentListener } from './ext/agentgate.js';

/** 8.3.0: after this long from SIGTERM every connection is cut, even if the service is still writing. */
const STOP_CUT_MS = 15_000;
/** 8.3.0: the process ends at the latest after this long (exit code 1), before systemd kills it after 90 s. */
const STOP_LIMIT_MS = 60_000;

/**
 * Command line entry.
 *   serve   (default) start the server. Env: BSA_DATA, BSA_PORT (8484), BSA_HOST (0.0.0.0), BSA_TLS_CERT + BSA_TLS_KEY (HTTPS only, reloaded on renewal), BSA_ACME_DOMAIN (own Let's Encrypt certificate instead, answered on BSA_ACME_HTTP_PORT, default 80; BSA_ACME_EMAIL, BSA_ACME_DIRECTORY), BSA_FILES_MAX_MB (limit of all attachments together, default 4096), BSA_BACKUP_DIR (folder for the automatic daily backup, newest 14 kept unless the owner chose another number; without it the owner may choose one in the Verwaltung), BSA_BACKUP_DIR2 (7.5.0: second place, e.g. a USB stick or network share, each checked backup is copied there), BSA_PROBE=1 (9.1.0: probe server, invitations only, see app/probe.ts)
 *           BSA_UPDATE_CHECK=off (no version query, no update function), BSA_PROGRAM_FILE (path of the program file to replace), BSA_RESTART_AFTER_UPDATE=1 (the service manager restarts the server).
 *           BSA_SETUP_CODE_FILE: on the first start also write the one-time setup code to this file (mode 600) so the installer can show it; removed once the code was used.
 *           BSA_PRESET_TOKEN_FILE: file with an access key the installer made (43 characters, base64url). Used as the first key on the first start, then overwritten and removed. A wrong format stops the server.
 *           BSA_SELF_TLS=1: home network without a domain, own certificate; apps trust the fingerprint of its key. BSA_SELF_TLS_NAMES adds addresses (e.g. the NAS IP).
 *   emergency-code  for an owner who lost every key and the reserve key: makes a one-time emergency code (valid 24 hours) in BSA_DATA.
 *           Entered under "Schlüssel verloren?" it makes a reserve key of the owner that works after 48 hours, unless the owner cancels it.
 *   search  Obsidian search syntax against a running server: search <query> [--vault name] [--sort order] [--limit n] [--case] [--json]
 *   mcp     stdio bridge for Claude Desktop / Claude Code. Env: BACKSAIDE_URL, BACKSAIDE_TOKEN, BACKSAIDE_PIN (fingerprint of a home network server)
 *   rechner (7.3) the Rechner-Agent on a person's own computer: rechner koppeln <url> <code> [--pin p] [--name n] [--ordner dir] [--max n] | start | status | trennen
 *   import-vault  convert and import notes of another program (Obsidian, Logseq, Joplin, TextBundle, Markdown): import-vault <folder or .zip> [--dry-run] [--dates] [--report file]
 *   import  copy notes from an earlier backsAIde server: import <oldUrl> <newUrl>, tokens in BSA_OLD_TOKEN and BACKSAIDE_TOKEN
 *   migrate move a 5.x data folder to the 6.0 layout (server stopped): migrate --check (dry run, changes nothing) | migrate | migrate --rollback
 *           | migrate --purge-archive [--yes] (deletes data/v5-archiv after the move; no way back to 5.x afterwards).
 *           Env: BSA_DATA, BSA_MIGRATE_KEY_FILE (file with an access key of the owner; not needed for --rollback).
 */

export async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<void> {
  const cmd = argv[0] ?? 'serve';
  if (cmd === 'serve') return serve(env);
  if (cmd === 'mcp') return bridge(env);
  if (cmd === 'import') return importNotes(argv[1], argv[2], env);
  if (cmd === 'pair') return pairCode(env);
  if (cmd === 'emergency-code') return emergencyCode(env);
  if (cmd === 'search') {
    process.exitCode = await searchCommand(argv.slice(1), env);
    return;
  }
  if (cmd === 'ext') {
    process.exitCode = await extCommand(argv.slice(1), env);
    return;
  }
  if (cmd === 'update') return updateCommand(argv.slice(1), env);
  if (cmd === 'export-cockpit') {
    // 8.3.0: only for the admin command backsaide-systemteile, on a checked copy of this program.
    const { exportCockpit } = await import('./update/cockpit-files.js');
    process.exitCode = await exportCockpit(argv.slice(1));
    return;
  }
  if (cmd === 'rechner') {
    // 7.3: the Rechner-Agent on the person's own computer (Claude Code of the cockpit runs there).
    const { rechnerCommand, isPtyNoise } = await import('./rechner/agent.js');
    // 7.4.1: see isPtyNoise; everything else still ends the agent with a message.
    process.on('uncaughtException', (e) => {
      if (isPtyNoise(e)) return;
      console.error(e);
      process.exit(1);
    });
    process.exitCode = await rechnerCommand(argv.slice(1), env);
    return;
  }
  if (cmd === 'migrate') {
    process.exitCode = await migrateCommand(argv.slice(1), env);
    return;
  }
  if (cmd === 'import-vault') {
    const { importVault } = await import('./importvault.js');
    process.exitCode = await importVault(argv.slice(1), env);
    return;
  }
  console.error(`Unknown command: ${cmd}\nUse: serve | mcp | rechner koppeln|start|status|trennen | search <query> | pair | emergency-code | migrate [--check|--rollback] | import <oldUrl> <newUrl> | import-vault <folder or zip>`);
  process.exitCode = 2;
}

/**
 * `update --check` asks the release place whether a newer version exists; `update --apply` downloads it, checks the signature,
 * swaps the program file and leaves the restart to the service manager (the wrapper goes back to the old file if the new one does not start).
 * Nothing is ever installed without the owner starting this command (or pressing the button).
 */
async function updateCommand(args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  const programFile = env.BSA_PROGRAM_FILE ?? process.argv[1] ?? '';
  const stateDir = join(env.BSA_DATA ?? './data', 'meta');
  try {
    // 8.4.0: updates stay in the installed edition unless the admin chose the other one (BSA_UPDATE_EDITION).
    const target = updateEdition(env, EDITION);
    const av = await checkForUpdate(VERSION, undefined, RELEASE_REPO, { installed: EDITION, target });
    if (!av) {
      console.log(`Version ${VERSION_LABEL} ist aktuell.`);
      return;
    }
    console.log(`${av.sameVersion ? 'Wechsel auf die Fassung' : 'Neue Version'} ${av.version}${target === 'ja' ? ' J/A' : ''} ist verfügbar (installiert: ${VERSION_LABEL}).`);
    if (!args.includes('--apply')) {
      console.log('Zum Einspielen: update --apply');
      return;
    }
    const v = await applyUpdate(av, { current: VERSION, publicKeyPem: UPDATE_PUBLIC_KEY, programFile, stateDir });
    console.log(`Version ${v} wurde installiert (Signatur geprüft, alte Datei als .prev behalten). Der Dienst muss neu starten.`);
  } catch (e) {
    console.error(`Update abgebrochen: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  }
}

/**
 * `migrate --check` shows what the move to 6.0 would do and changes nothing; `migrate` does it (with a checked backup and
 * the 5.x files in data/v5-archiv); `migrate --rollback` puts the 5.x files back. The key comes from a file, never from
 * the command line (it would stay in the shell history).
 */
export async function migrateCommand(args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const dataDir = env.BSA_DATA ?? './data';
  const { detectLayout, planMigration, rollbackMigration, runMigration, archiveInfo, purgeArchive, ARCHIVE_KEEP_DAYS } = await import('./app/migrate.js');
  if (args.includes('--purge-archive')) {
    const info = await archiveInfo(dataDir);
    if (!info.exists) {
      console.log('Es gibt kein 5.x-Archiv (mehr).');
      return 0;
    }
    if (!args.includes('--yes')) {
      console.log(`Das 5.x-Archiv (data/v5-archiv, ${Math.round(info.bytes / 1048576)} MB, seit ${info.days ?? '?'} Tagen) enthält den Stand vor dem Umstieg, auch inzwischen endgültig gelöschte Notizen. Empfohlen: nach ${ARCHIVE_KEEP_DAYS} Tagen löschen. Danach ist kein Rückweg zu 5.x mehr möglich. Zum Löschen: migrate --purge-archive --yes`);
      return 0;
    }
    try {
      await purgeArchive(dataDir);
      console.log('Das 5.x-Archiv ist gelöscht. Sicherungsdateien von vor 6.0 an anderen Orten (USB-Stick, PC) bitte ebenso löschen.');
      return 0;
    } catch (e) {
      console.error(`Löschen nicht möglich: ${e instanceof Error ? e.message : String(e)}`);
      return 1;
    }
  }
  if (args.includes('--rollback')) {
    try {
      const r = await rollbackMigration(dataDir, (m) => console.log(m));
      console.log(`Zurückgestellt: ${r.restored.join(', ')}`);
      return 0;
    } catch (e) {
      console.error(`Zurückstellen nicht möglich: ${e instanceof Error ? e.message : String(e)}`);
      return 1;
    }
  }
  const layout = await detectLayout(dataDir);
  if (layout !== 'v5') {
    console.log(layout === 'v6' ? 'Der Datenordner hat schon das Format 6.0.' : 'Im Datenordner liegt kein 5.x-Stand.');
    return 0;
  }
  const keyFile = env.BSA_MIGRATE_KEY_FILE;
  if (!keyFile) {
    console.error('BSA_MIGRATE_KEY_FILE fehlt (Datei mit einem Zugangsschlüssel des Besitzers).');
    return 2;
  }
  const { Keystore } = await import('./crypto/keystore.js');
  const ks = await Keystore.load(join(dataDir, 'keys.json'));
  const unlocked = await ks.unlock((await readFile(keyFile, 'utf8')).trim(), !args.includes('--check'));
  if (!unlocked) {
    console.error('Der Schlüssel öffnet diesen Datenordner nicht.');
    return 1;
  }
  if (args.includes('--check')) {
    const p = await planMigration(dataDir, unlocked.dataKey, ks);
    console.log(JSON.stringify(p, null, 2));
    return p.problems.length ? 1 : 0;
  }
  try {
    await runMigration(dataDir, unlocked.dataKey, ks, { log: (m) => console.log(m) });
    return 0;
  } catch (e) {
    console.error(`Umstieg abgebrochen, der 5.x-Stand ist unverändert: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

/** Writes the one-time setup code to a file with mode 600 for the installer (replaced on every start that makes a new code). */
export async function writeSetupCode(file: string, code: string): Promise<void> {
  await destroyFile(file);
  await writeFile(file, `${code}\n`, { flag: 'wx', mode: 0o600 });
}

/** Reads the access key the installer left for the first start; undefined when there is no such file. */
export async function readPresetToken(file: string): Promise<string | undefined> {
  try {
    return (await readFile(file, 'utf8')).trim();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}

/** Overwrites a small secret file with zeros, then removes it (flash storage can still keep traces; see the data protection text). */
export async function destroyFile(file: string): Promise<void> {
  try {
    const size = (await stat(file)).size;
    await writeFile(file, Buffer.alloc(Math.max(size, 64)));
    await unlink(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
}

async function serve(env: NodeJS.ProcessEnv): Promise<void> {
  // 7.5.0: the server keeps data in SQLite (node:sqlite, Node.js 22.13 or newer). On an older Node it says so and ends
  // (exit code 1: after an update the start wrapper goes back to the previous program after three failed starts).
  if (!loadSqlite()) {
    console.error(nodeTooOldMessage());
    process.exitCode = 1;
    return;
  }
  const dataDir = env.BSA_DATA ?? './data';
  // 8.2 (security review 8.2, D5): proxy trust without the shared secret.
  const proxyWarning = proxyTrustWarning(env);
  if (proxyWarning) console.warn(proxyWarning);
  const port = Number(env.BSA_PORT ?? '8484');
  const host = env.BSA_HOST ?? '0.0.0.0';
  const filesMb = Number(env.BSA_FILES_MAX_MB);
  // 9.1.0: probe server (invitations only, reset after idle time, small uploads). See docs/ANLEITUNG.md, "Probe-Server".
  const probe = env.BSA_PROBE === '1';
  if (probe) {
    console.log('PROBE SERVER: testers join by invitation only; their content is reset after 12 minutes without input.');
    capBackupKeep(PROBE_BACKUP_KEEP);
  }
  const service = new Service({
    dataDir,
    ...(probe ? { probe: true, files: { maxFileBytes: PROBE_MAX_FILE, maxTotalBytes: Number.isFinite(filesMb) && filesMb > 0 ? filesMb * 1024 * 1024 : PROBE_MAX_TOTAL } } : Number.isFinite(filesMb) && filesMb > 0 ? { files: { maxTotalBytes: filesMb * 1024 * 1024 } } : {}),
    ...(env.BSA_BACKUP_DIR ? { backupDir: env.BSA_BACKUP_DIR } : {}),
    ...(env.BSA_BACKUP_DIR2 ? { backupDir2: env.BSA_BACKUP_DIR2 } : {}),
  });
  await cleanLeftovers(dataDir);
  const presetFile = env.BSA_PRESET_TOKEN_FILE;
  const preset = presetFile ? await readPresetToken(presetFile) : undefined;
  // With a key from the installer (Raspberry Pi card) that key is used. Otherwise the server waits for its setup code:
  // the access key is made only when the owner types the code in the browser, and goes to that browser, never to this disk.
  const first = preset ? await service.initialize('Erstes Gerät', preset) : null;
  const setup = preset ? null : await service.initializeForSetup();
  // The installer's key file has done its job (or is a leftover of an earlier start): overwrite and remove it.
  if (presetFile) await destroyFile(presetFile);
  if (first) console.log('FIRST START. The access key made by the installer is in use.');
  if (setup) {
    // 7.4.5 (installer test): with a code file the code goes only there (mode 600). The service's output ends up in the
    // system journal, which more people may read (on Debian/Ubuntu the group adm). Without a file (Docker, by hand) the
    // output is the only way to it.
    if (env.BSA_SETUP_CODE_FILE) {
      const file = env.BSA_SETUP_CODE_FILE;
      await writeSetupCode(file, setup.setupCode);
      void service.setUp.then(() => destroyFile(file)).catch(() => undefined);
      console.log(`\nFIRST START. The setup code is in ${file} (readable by the service user and root only).`);
    } else {
      console.log(`\nFIRST START. Setup code: ${setup.setupCode}`);
    }
    console.log('Open the address of this server in the browser and enter the code. The access key is then made and handed to that browser once.\n');
  }
  const mcp = mcpHandler(service);
  // 9.2.0: help videos an admin uploaded take the place of the built-in ones.
  // 9.2.0: with the module off the uploaded videos are not served either (the built-in ones stay, they show only sample data).
  const ui = uiHandler((p) => (service.users.serverModules().hilfe === false ? Promise.resolve(null) : service.hilfe.file(p)));
  const download = downloadHandler(undefined, undefined, () => service.operator.publicData());
  const legal = legalHandler(() => service.operator.publicData());
  let tlsFiles = env.BSA_TLS_CERT || env.BSA_TLS_KEY ? { cert: env.BSA_TLS_CERT ?? '', key: env.BSA_TLS_KEY ?? '' } : null;
  if (tlsFiles && (!tlsFiles.cert || !tlsFiles.key)) throw new Error('BSA_TLS_CERT and BSA_TLS_KEY must both be set');
  if (!tlsFiles && env.BSA_ACME_DOMAIN) tlsFiles = await ownCertificate(env, dataDir, host, port);
  if (!tlsFiles && env.BSA_SELF_TLS === '1') {
    // Home network without a domain: own certificate, apps trust it by the fingerprint of the key.
    const self = await ensureSelfTls(dataDir, env.BSA_SELF_TLS_NAMES ?? '');
    tlsFiles = { cert: self.cert, key: self.key };
    setSelfTls({ ...self, lan: lanAddresses(env.BSA_SELF_TLS_NAMES ?? "") });
    console.log(`Home network mode: own certificate, fingerprint ${pinForPeople(self.pin)} …`);
    // Once a day: a new address of this computer or the coming end makes a new certificate (same key), picked up by watchTls.
    setInterval(() => void ensureSelfTls(dataDir, env.BSA_SELF_TLS_NAMES ?? '').then((t) => setSelfTls({ ...t, lan: lanAddresses(env.BSA_SELF_TLS_NAMES ?? "") })).catch((e: unknown) => console.error(`own certificate not renewed: ${e instanceof Error ? e.message : String(e)}`)), 24 * 3600 * 1000).unref();
  }
  // 8.5.0: the TLS keys this server answers with (own certificate, home network certificate, or a proxy's public
  // certificate from BSA_TLS_CERT_PUBLIC); the Server-Ausweis signs only for these.
  service.tlsPins.configure([...(tlsFiles ? [tlsFiles.cert] : []), ...proxyCertFiles(env)], [], tlsFiles ? null : proxyProbe(env));
  // 8.3.1: BSA_AUTO_UPDATE_TEST=1 only for watching the automatic update on a test server: 5 minutes waiting time
  // instead of 48 hours, any hour, a round every minute, the answer of GitHub kept two minutes. Never for normal servers.
  const autoTest = env.BSA_AUTO_UPDATE_TEST === '1';
  if (autoTest) console.warn('Automatic update in TEST mode (BSA_AUTO_UPDATE_TEST=1): 5 minutes waiting time, any hour. Not for normal operation.');
  const updater = createUpdateControl({
    current: VERSION,
    // 8.4.0: the edition of this program; BSA_UPDATE_EDITION=standard|ja switches the edition updates come in.
    edition: EDITION,
    updateEdition: updateEdition(env, EDITION),
    publicKeyPem: UPDATE_PUBLIC_KEY,
    programFile: env.BSA_PROGRAM_FILE ?? process.argv[1] ?? '',
    stateDir: join(dataDir, 'meta'),
    enabled: env.BSA_UPDATE_CHECK !== 'off',
    restartsItself: env.BSA_RESTART_AFTER_UPDATE === '1',
    // GitHub allows 60 unauthenticated queries an hour: every two minutes stays well below.
    ...(autoTest ? { cacheMs: 120_000 } : {}),
    restart: () => {
      if (env.BSA_RESTART_AFTER_UPDATE === '1') process.exit(0);
    },
    // 8.3.0: a failed update is an alert to the outside monitor (when the owner set one up).
    onFailure: (signature) => void service.zustand.lebenszeichen.alarm('update', signature ? 'backsAIde: Update abgelehnt, Signatur oder Prüfsumme stimmt nicht' : 'backsAIde: Update fehlgeschlagen').catch(() => undefined),
  });
  // 8.3.0: the automatic update (owner's switch with consent, off by default; see update/auto.ts).
  updater.auto = new AutoUpdate({ control: updater, file: join(dataDir, 'meta', 'auto-update.json'), busy: () => service.ext.terminal.serverSessions() > 0, backup: () => service.zustand.backupBeforeUpdate(), log: (m) => console.log(m), ...(autoTest ? { waitMs: 5 * 60_000, hours: [0, 24] as [number, number], roundMs: 60_000 } : {}) });
  updater.auto.start();
  const server: Server = createHttpServer(service, async (req, res, session, url) => (await mcp(req, res, session, url)) || (await download(req, res, session, url)) || (await legal(req, res, session, url)) || ui(req, res, session, url), tlsFiles ? loadTls(tlsFiles) : undefined, updater);
  // 8.6.0: the public address for pairing links and QR codes: once the server listens (a certificate name counts only
  // after the domain self-test reached this process) and after a certificate renewal. Until a name is confirmed, it
  // is tried again every 10 minutes (the domain may come up later); a confirmed name is checked again every 6 hours and
  // dropped when the self-test fails (domain moved or expired). A proxy's certificate from BSA_TLS_CERT_PUBLIC is
  // watched for changes. Only the newest check counts (two checks may overlap). Never taken from a request.
  const publicCert = tlsFiles?.cert ?? proxyCertFiles(env)[0] ?? null;
  let publicKnown = false;
  let publicSeq = 0;
  const refreshPublic = (): void => {
    const mine = ++publicSeq;
    const apply = (o: string | null): void => {
      if (mine !== publicSeq) return;
      publicKnown = o !== null;
      setPublicOrigin(o);
    };
    void publicOrigin(env, publicCert, tlsFiles ? port : null).then(apply, () => apply(null));
  };
  if (!tlsFiles && publicCert) watchFile(publicCert, { interval: 60_000 }, (cur, prev) => {
    if (cur.mtimeMs !== prev.mtimeMs || cur.size !== prev.size) refreshPublic();
  }).unref();
  if (tlsFiles) watchTls(server as HttpsServer, tlsFiles, (m) => console.error(m), undefined, refreshPublic);
  // 7.5.0: daily backup by the server itself (written only between two writes, checked after writing, copied to the
  // second place), the self-monitoring every 10 minutes and the status address (zustand/center.ts).
  await service.zustand.start({ certFile: tlsFiles?.cert ?? null, log: (m) => console.log(m) });
  if (service.zustand.primaryDir) console.log(`Daily backup to ${service.zustand.primaryDir}${service.zustand.secondDir ? `, copied to ${service.zustand.secondDir}` : ''}.`);
  await new Promise<void>((resolve) => server.listen(port, host, resolve));
  refreshPublic();
  let publicTicks = 0;
  setInterval(() => {
    publicTicks = (publicTicks + 1) % 36;
    if (!publicKnown || publicTicks === 0) refreshPublic();
  }, 600 * 1000).unref();
  // 7.1 (Agenten-Cockpit): loopback gateway through which Claude Code in a person's terminal reaches that person's
  // notes. Opened at boot (holds the port also while locked); BSA_AGENT_PORT=off switches it off.
  const agentPort = (env.BSA_AGENT_PORT ?? '').trim();
  if (agentPort !== 'off' && agentPort !== '0') {
    const p = agentPort === '' ? DEFAULT_AGENT_PORT : Number(agentPort);
    if (!Number.isInteger(p) || p < 1 || p > 65535 || p === port) throw new Error('BSA_AGENT_PORT must be a free port number or "off"');
    await startAgentListener(service, p, (req, res) => server.emit('request', req, res)).then(
      () => console.log(`Agent gateway on 127.0.0.1:${p}.`),
      (e: unknown) => console.error(`Agent gateway on 127.0.0.1:${p} not possible (${e instanceof Error ? e.message : String(e)}); Claude in the cockpit gets no notes.`),
    );
  }
  console.log(`backsAIde listening on ${host}:${port} (${tlsFiles ? "HTTPS" : "HTTP, not encrypted"}), data in ${dataDir}`);
  if (!first && !setup) console.log('The server stays locked until a client connects with a valid token.');
  // A started update counts as good after one healthy minute; otherwise the start wrapper goes back to the old program.
  setTimeout(() => void confirmUpdate(join(dataDir, 'meta')).catch(() => undefined), 60_000).unref();
  // 8.3.0: open live streams (/v2/events, heartbeat every 25 s) never end by themselves, so server.close() alone waited
  // until systemd killed the process. Now: no new connections, idle ones go at once; the service writes everything;
  // then every connection is cut and the process ends. Busy connections are cut after 15 s at the latest; the process
  // waits for the service to finish writing, but ends after 60 s with exit code 1 (counted as an unclean stop). A
  // second signal does not start a second shutdown.
  let stopping = false;
  const stop = (): void => {
    if (stopping) return;
    stopping = true;
    setTimeout(() => server.closeAllConnections(), STOP_CUT_MS).unref();
    setTimeout(() => process.exit(1), STOP_LIMIT_MS).unref();
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeIdleConnections();
    void service.close().finally(async () => {
      server.closeAllConnections();
      await closed;
      process.exit(0);
    });
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

async function bridge(env: NodeJS.ProcessEnv): Promise<void> {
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

async function importNotes(oldUrl: string | undefined, newUrl: string | undefined, env: NodeJS.ProcessEnv): Promise<void> {
  const oldToken = env.BSA_OLD_TOKEN;
  const newToken = env.BACKSAIDE_TOKEN;
  if (!oldUrl || !newUrl || !oldToken || !newToken) {
    console.error('Usage: import <oldUrl> <newUrl> with BSA_OLD_TOKEN and BACKSAIDE_TOKEN set.');
    process.exitCode = 2;
    return;
  }
  const device = 'e'.repeat(32);
  const oh = { authorization: `Bearer ${oldToken}`, 'x-device': device, 'x-device-label': 'Import' };
  // No device id for the new server: the import counts as the key's own device instead of binding the key to a made-up one.
  const nh = { authorization: `Bearer ${newToken}`, 'content-type': 'application/json' };
  const target = newUrl.replace(/\/$/, '');
  // The notes go into the key's personal vault over REST v3 (v2 only reads since 6.4).
  const vr = await fetch(`${target}/v3/vaults`, { headers: nh });
  if (!vr.ok) throw new Error(`New server refused the vault list (HTTP ${vr.status})`);
  const own = ((await vr.json()) as { vaults: { id: string; kind: string }[] }).vaults.find((v) => v.kind === 'personal');
  if (!own) throw new Error('New server shows no personal vault for this key');
  const list = await fetch(`${oldUrl.replace(/\/$/, '')}/api/list`, { headers: oh });
  if (!list.ok) throw new Error(`Old server refused the list (HTTP ${list.status})`);
  const files = ((await list.json()) as { files: { path: string }[] }).files.filter((f) => f.path.endsWith('.md'));
  let ok = 0;
  let skipped = 0;
  for (const f of files) {
    const r = await fetch(`${oldUrl.replace(/\/$/, '')}/api/file?path=${encodeURIComponent(f.path)}`, { headers: oh });
    if (!r.ok) throw new Error(`Cannot read ${f.path} (HTTP ${r.status})`);
    // A new note only (base null, no merge): an existing one answers 409 and is skipped, never replaced.
    const put = await fetch(`${target}/v3/vaults/${own.id}/notes`, {
      method: 'PUT',
      headers: nh,
      body: JSON.stringify({ path: f.path, content: await r.text(), baseRev: null, merge: false }),
    });
    if (put.ok) ok++;
    else if (put.status === 409) skipped++;
    else throw new Error(`Cannot write ${f.path} (HTTP ${put.status})`);
  }
  console.log(`Imported ${ok} notes, ${skipped} already present, ${files.length} found.`);
}

/**
 * 9.1.12: run as root (in Docker `docker exec` without `-u`), `pair` and `emergency-code` left a file only root could
 * read; the server, running as its own user, then refused every code ("not accepted", seen on a Docker install). The
 * command now gives up root before it writes and works as the owner of the data folder. Security review 9.1.12: a
 * chown afterwards would follow a symlink an attacker running as the service user put in its place; writing as root
 * already did (temp file, chmod).
 */
type Ids = Pick<NodeJS.Process, 'getuid' | 'setuid' | 'setgid' | 'setgroups'>;
export async function dropToDataOwner(dir: string, proc: Ids = process): Promise<void> {
  if (proc.getuid?.() !== 0) return;
  const s = await stat(dir);
  if (s.uid === 0) return;
  proc.setgroups?.([]);
  proc.setgid?.(s.gid);
  proc.setuid?.(s.uid);
}

/**
 * Emergency way in on the Pi: prints a pairing code for a new device. Works while the server is running and unlocked.
 * Like every pairing code of the owner it gets the new device past the second factor (9.1.12, checked on purpose): it
 * is the way back after losing every key, mostly with the phone and its authenticator app, and only somebody who runs
 * commands on the server as its user gets one.
 */
async function pairCode(env: NodeJS.ProcessEnv): Promise<void> {
  const { Pairings, PAIRING_TTL_MS, PROBE_PAIRING_TTL_MS } = await import('./pairing.js');
  let made: { code: string; expiresAt: number };
  // 9.1.19: on a probe server the code holds 30 minutes, as in the running server.
  const ttl = env.BSA_PROBE === '1' ? PROBE_PAIRING_TTL_MS : PAIRING_TTL_MS;
  try {
    await dropToDataOwner(env.BSA_DATA ?? './data');
    made = await new Pairings(env.BSA_DATA ?? './data', Date.now, ttl).create();
  } catch (e) {
    console.error(e instanceof Error && e.message.includes('too many') ? `Already 5 pairing codes open. Wait up to ${ttl / 60_000} minutes.` : `Cannot create a pairing code (check BSA_DATA and the user): ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
    return;
  }
  const { code, expiresAt } = made;
  console.log(`Pairing code: ${code}  (valid until ${new Date(expiresAt).toLocaleTimeString()}, one use)`);
  console.log('Enter it in the app or browser under "Mit Koppelcode". It works only while the server is running and open.');
}

/**
 * `emergency-code`: the way back in for an owner who lost every key and the reserve key (7.0). Only somebody who can run
 * commands on the server (as the user of the service) gets a code; the code is printed here and stored only as a hash.
 */
async function emergencyCode(env: NodeJS.ProcessEnv): Promise<void> {
  const { EmergencyCodes } = await import('./emergency.js');
  let made: { code: string; expiresAt: number };
  try {
    await dropToDataOwner(env.BSA_DATA ?? './data');
    made = await new EmergencyCodes(env.BSA_DATA ?? './data').create();
  } catch (e) {
    console.error(e instanceof Error && e.message.includes('too many') ? 'Es sind schon 3 Notfallcodes offen. Sie verfallen nach 24 Stunden.' : `Notfallcode nicht möglich (BSA_DATA und Benutzer prüfen): ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Notfallcode: ${made.code}  (gültig bis ${new Date(made.expiresAt).toLocaleString('de-DE')}, einmalig)`);
  console.log('Im Browser auf der Anmeldeseite unter „Schlüssel verloren?“ eingeben. Er wirkt nur, solange der Server läuft und offen ist.');
  console.log('Der neue Reserveschlüssel gilt erst nach 48 Stunden; bis dahin sieht der Besitzer einen Hinweis und kann ihn abbrechen.');
}

/**
 * Windows and Mac servers without acme.sh: the server gets its Let's Encrypt certificate itself. Port 80 answers the
 * challenge and sends everything else to HTTPS. Without any certificate yet it waits and tries again, first after 10 minutes, then less often
 * (a crash loop would run into the limits of Let's Encrypt), waiting longer after each failure; afterwards it renews by itself.
 */
async function ownCertificate(env: NodeJS.ProcessEnv, dataDir: string, host: string, port: number): Promise<{ cert: string; key: string }> {
  const domain = (env.BSA_ACME_DOMAIN ?? '').trim().toLowerCase();
  if (!/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) throw new Error('BSA_ACME_DOMAIN is not a valid domain name');
  const dir = join(dataDir, 'tls');
  const ch = challengeServer(domain, port);
  const httpPort = Number(env.BSA_ACME_HTTP_PORT ?? '80');
  await new Promise<void>((resolve, reject) => {
    ch.server.once('error', reject);
    ch.server.listen(httpPort, host, () => resolve());
  });
  const opts = {
    domain,
    dir,
    directoryUrl: env.BSA_ACME_DIRECTORY || LETS_ENCRYPT,
    ...(env.BSA_ACME_EMAIL ? { email: env.BSA_ACME_EMAIL } : {}),
    publish: ch.publish,
    unpublish: ch.unpublish,
    log: (m: string) => console.log(m),
  };
  // Let's Encrypt allows only a few failed checks per hour: wait longer after each failure (10 minutes up to 6 hours).
  const waits = [10, 30, 60, 120, 240, 360];
  for (let attempt = 0; ; attempt++) {
    const fresh = keepFresh(opts);
    try {
      await fresh.first;
      break;
    } catch (e) {
      fresh.stop();
      const min = waits[Math.min(attempt, waits.length - 1)]!;
      console.error(`certificate for ${domain} not obtained: ${e instanceof Error ? e.message : String(e)}. Next try in ${min} minutes (port 80 must reach this computer, the domain must point here).`);
      await new Promise((r) => setTimeout(r, min * 60_000));
    }
  }
  return acmeFiles(dir);
}

/**
 * `search <query> [--vault <name or id>] [--sort <order>] [--limit <n>] [--case] [--json]` (6.4): Obsidian search syntax
 * against a running server, with the rights of the key in BACKSAIDE_TOKEN (BACKSAIDE_URL, BACKSAIDE_PIN as for `mcp`).
 */
/** Text of notes printed to a terminal: no control characters (ESC, BEL, OSC, C1), so a note cannot steer it (review 6.4c, F4). */
export const safeText = (t: string): string => t.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '');

export async function searchCommand(args: string[], env: NodeJS.ProcessEnv, out: (line: string) => void = (l) => console.log(l)): Promise<number> {
  const url = (env.BACKSAIDE_URL ?? '').replace(/\/$/, '');
  const token = env.BACKSAIDE_TOKEN;
  const pin = (env.BACKSAIDE_PIN ?? '').trim();
  const words: string[] = [];
  const opt: { vault?: string; sort?: string; limit?: string; json?: boolean; case?: boolean } = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (a === '--vault' || a === '--sort' || a === '--limit') opt[a.slice(2) as 'vault' | 'sort' | 'limit'] = args[++i] ?? '';
    else if (a === '--json') opt.json = true;
    else if (a === '--case') opt.case = true;
    else words.push(a);
  }
  const q = words.join(' ').trim();
  if (!url || !token || !q) {
    console.error('Usage: search <query> [--vault <name>] [--sort name-asc|name-desc|mtime-desc|mtime-asc|ctime-desc|ctime-asc|relevance] [--limit n] [--case] [--json]\nEnv: BACKSAIDE_URL, BACKSAIDE_TOKEN (BACKSAIDE_PIN for a home network server).');
    return 2;
  }
  if (pin && !isPin(pin)) {
    console.error('BACKSAIDE_PIN is not a fingerprint (43 characters, as the server shows it).');
    return 2;
  }
  const headers = { authorization: `Bearer ${token}` };
  const get = async (path: string): Promise<{ status: number; text: string }> =>
    pin ? pinnedRequest(`${url}${path}`, pin, 'GET', headers) : fetch(`${url}${path}`, { headers }).then(async (x) => ({ status: x.status, text: await x.text() }));
  const vr = await get('/v3/vaults');
  if (vr.status !== 200) {
    console.error(`Server refused the vault list (HTTP ${vr.status}${vr.text.includes('totp_required') ? ', this key needs a code from the authenticator app first' : ''}).`);
    return 1;
  }
  const vaults = (JSON.parse(vr.text) as { vaults: { id: string; name: string; kind: string }[] }).vaults;
  const want = opt.vault?.toLowerCase();
  const vault = want ? vaults.find((v) => v.id === want || v.name.toLowerCase() === want) : (vaults.find((v) => v.kind === 'personal') ?? vaults[0]);
  if (!vault) {
    console.error(want ? `No vault "${opt.vault ?? ''}" for this key. Vaults: ${vaults.map((v) => v.name).join(', ') || 'none'}` : 'This key sees no vault.');
    return 1;
  }
  const params = new URLSearchParams({ q, sort: opt.sort ?? 'name-asc', limit: opt.limit ?? '50', ...(opt.case ? { case: '1' } : {}) });
  const r = await get(`/v3/vaults/${vault.id}/query?${params.toString()}`);
  if (r.status !== 200) {
    const err = (() => {
      try {
        return JSON.parse(r.text) as { error?: string; reason?: string };
      } catch {
        return {};
      }
    })();
    console.error(err.error === 'query_timeout' ? 'The search took too long (simplify the regular expression).' : err.error === 'bad_query' ? `Invalid search (${err.reason ?? ''}).` : `Search failed (HTTP ${r.status}).`);
    return 1;
  }
  if (opt.json) {
    out(r.text);
    return 0;
  }
  const res = JSON.parse(r.text) as { total: number; hits: { path: string; snippets: { line: number; text: string }[] }[] };
  out(`${res.total} ${res.total === 1 ? 'note' : 'notes'} in "${safeText(vault.name)}"${res.total > res.hits.length ? ` (showing ${res.hits.length})` : ''}`);
  for (const h of res.hits) {
    out(safeText(h.path));
    for (const s of h.snippets) out(`  ${s.line + 1}: ${safeText(s.text.replace(/\s+/g, ' ').trim())}`);
  }
  return 0;
}
