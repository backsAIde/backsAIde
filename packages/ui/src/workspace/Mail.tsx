import type { MailAccountView, MailPending, MailProvider, MailSecurity } from '@backsaide/core';
import { useEffect, useState } from 'preact/hooks';
import { api, ApiError } from '../api.js';
import { useConfirm, type Say } from '../common.js';
import { locale, t } from '../i18n.js';
import { branded } from '../app/brand.js';
import { inApp } from '../native.js';
import { shortTime } from './Vorgaenge.js';

/**
 * 8.1.0: the module E-Mail in its own tab: the person's mailboxes, folders, the list, reading, writing. Everything goes
 * through the server (`/v3/me/mail`, only in the signed-in browser); the page keeps nothing of it in browser storage and
 * never sees a password after it was typed. A mail's HTML is shown in a sandboxed srcdoc frame (no scripts, no pictures
 * from the internet); "Bilder laden" opens it as its own sandboxed page in a new tab. Sending needs a confirmation.
 */

interface Folder { path: string; name: string; special: string }
interface Item { uid: number; from: string; subject: string; date: string; seen: boolean; flagged: boolean; size: number }
interface Addr { name: string; address: string }
interface Message {
  uid: number;
  folder: string;
  from: Addr[];
  to: Addr[];
  cc: Addr[];
  replyTo: Addr[];
  subject: string;
  date: string;
  text: string;
  hasHtml: boolean;
  remoteImages: boolean;
  messageId: string;
  references: string[];
  attachments: { n: number; filename: string; contentType: string; size: number }[];
}
interface Draft { to: string; cc: string; bcc: string; subject: string; text: string; inReplyTo?: string; references?: string[] }

/** The server's German message, translated where known ("Posteingang (IMAP): …" in two parts). */
const serverText = (s: string): string => {
  const m = /^(Posteingang \(IMAP\)|Postausgang \(SMTP\)): (.*)$/s.exec(s);
  return m ? `${t(m[1]!)}: ${t(m[2]!)}` : t(s);
};
const failText = (e: unknown): string => (e instanceof ApiError && typeof e.body.message === 'string' ? serverText(e.body.message) : t('Das hat nicht geklappt.'));
const addrText = (l: Addr[]): string => l.map((a) => (a.name ? `${a.name} <${a.address}>` : a.address)).join(', ');
const splitAddrs = (s: string): string[] => s.split(/[,;\s]+/).map((x) => x.replace(/^.*<|>$/g, '').trim()).filter(Boolean);
const enc = encodeURIComponent;

export function MailView({ vaultId, say, onNote }: { vaultId: string; say: Say; onNote(path: string): void }) {
  const [accounts, setAccounts] = useState<MailAccountView[] | null>(null);
  const [acc, setAcc] = useState('');
  const [manage, setManage] = useState(false);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [folder, setFolder] = useState('INBOX');
  const [items, setItems] = useState<Item[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState('');
  const [msg, setMsg] = useState<{ m: Message; html: string } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [pending, setPending] = useState<MailPending[]>([]);
  const [showPending, setShowPending] = useState(false);
  const [ask, askEl] = useConfirm();

  const loadAccounts = async (): Promise<void> => {
    const r = await api<{ accounts: MailAccountView[] }>('GET', '/v3/me/mail/accounts');
    setAccounts(r.accounts);
    if (!r.accounts.length) setManage(true);
    else if (!r.accounts.some((a) => a.id === acc)) setAcc(r.accounts[0]!.id);
  };
  // 8.2.0: mails Claude prepared (loaded when the tab opens and on "Neu laden"; no polling).
  const loadPending = async (): Promise<void> => {
    const r = await api<{ pending: MailPending[] }>('GET', '/v3/me/mail/pending').catch(() => ({ pending: [] as MailPending[] }));
    setPending(r.pending);
    if (!r.pending.length) setShowPending(false);
  };
  useEffect(() => {
    if (inApp()) return;
    void loadAccounts().catch((e) => setErr(failText(e)));
    void loadPending();
  }, []);

  useEffect(() => {
    if (!acc) return;
    setFolders([]);
    setFolder('INBOX');
    void api<{ folders: Folder[] }>('GET', `/v3/me/mail/${acc}/folders`).then((r) => setFolders(r.folders)).catch((e) => setErr(failText(e)));
  }, [acc]);

  const loadList = async (): Promise<void> => {
    if (!acc) return;
    setItems(null);
    setErr('');
    try {
      const r = await api<{ items: Item[]; total: number }>('GET', `/v3/me/mail/${acc}/messages?folder=${enc(folder)}&page=${page}${query ? `&q=${enc(query)}` : ''}`);
      setItems(r.items);
      setTotal(r.total);
    } catch (e) {
      setItems([]);
      setErr(failText(e));
    }
  };
  useEffect(() => {
    void loadList();
  }, [acc, folder, page]);

  if (inApp()) return <p class="muted pad">{branded(t('E-Mail gibt es im Browser: backsAIde im Browser öffnen und dort anmelden.'))}</p>;
  if (accounts === null) return <p class="muted pad">{err || t('Lädt …')}</p>;

  const open = async (uid: number): Promise<void> => {
    setBusy(true);
    try {
      const r = await api<{ message: Message; html: string }>('GET', `/v3/me/mail/${acc}/message?folder=${enc(folder)}&uid=${uid}`);
      setMsg({ m: r.message, html: r.html });
      setDraft(null);
      setItems((l) => l?.map((x) => (x.uid === uid ? { ...x, seen: true } : x)) ?? l);
    } catch (e) {
      say(failText(e));
    } finally {
      setBusy(false);
    }
  };

  const reply = (m: Message, all: boolean, forward = false): void => {
    const quote = `\n\n${t('Am')} ${new Date(m.date).toLocaleString(locale())} ${t('schrieb')} ${addrText(m.from)}:\n${m.text.split('\n').map((l) => `> ${l}`).join('\n')}`;
    const me = accounts.find((a) => a.id === acc)?.address.toLowerCase();
    const others = [...m.to, ...m.cc].map((a) => a.address).filter((a) => a.toLowerCase() !== me);
    setDraft(forward
      ? { to: '', cc: '', bcc: '', subject: /^(wg|fwd?):/i.test(m.subject) ? m.subject : `WG: ${m.subject}`, text: `\n\n---------- ${t('Weitergeleitete Nachricht')} ----------\n${t('Von')}: ${addrText(m.from)}\n${t('Datum')}: ${new Date(m.date).toLocaleString(locale())}\n${t('Betreff')}: ${m.subject}\n\n${m.text}` }
      : { to: (m.replyTo.length ? m.replyTo : m.from).map((a) => a.address).join(', '), cc: all ? others.join(', ') : '', bcc: '', subject: /^(re|aw):/i.test(m.subject) ? m.subject : `AW: ${m.subject}`, text: quote, ...(m.messageId ? { inReplyTo: m.messageId, references: [...m.references, m.messageId] } : {}) });
  };

  const body = (d: Draft): Record<string, unknown> => ({ to: splitAddrs(d.to), cc: splitAddrs(d.cc), bcc: splitAddrs(d.bcc), subject: d.subject, text: d.text, ...(d.inReplyTo ? { inReplyTo: d.inReplyTo, references: d.references ?? [] } : {}) });
  const send = async (d: Draft): Promise<void> => {
    const n = splitAddrs(d.to).length + splitAddrs(d.cc).length + splitAddrs(d.bcc).length;
    if (!(await ask({ text: `${t('Diese Mail jetzt senden?')} (${n} ${n === 1 ? t('Empfänger') : t('Empfänger')})`, okText: t('Senden') }))) return;
    setBusy(true);
    try {
      await api('POST', `/v3/me/mail/${acc}/send`, { ...body(d), confirm: true });
      setDraft(null);
      say(t('Gesendet.'));
    } catch (e) {
      say(failText(e));
    } finally {
      setBusy(false);
    }
  };
  const saveDraft = async (d: Draft): Promise<void> => {
    setBusy(true);
    try {
      await api('POST', `/v3/me/mail/${acc}/draft`, body(d));
      setDraft(null);
      say(t('Als Entwurf gespeichert.'));
    } catch (e) {
      say(failText(e));
    } finally {
      setBusy(false);
    }
  };
  const toNote = async (m: Message): Promise<void> => {
    try {
      const r = await api<{ path: string }>('POST', `/v3/me/mail/${acc}/to-note`, { folder: m.folder, uid: m.uid, vault: vaultId });
      say(`${t('Als Notiz abgelegt:')} ${r.path}`);
      onNote(r.path);
    } catch (e) {
      say(failText(e));
    }
  };
  const trash = async (m: Message): Promise<void> => {
    try {
      await api('POST', `/v3/me/mail/${acc}/trash`, { folder: m.folder, uid: m.uid });
      setMsg(null);
      void loadList();
    } catch (e) {
      say(failText(e));
    }
  };
  const sendPending = async (p: MailPending): Promise<void> => {
    const n = p.to.length + p.cc.length + p.bcc.length;
    const from = accounts.find((a) => a.id === p.account)?.address ?? p.account;
    if (!(await ask({ text: `${t('Diese von Claude vorbereitete Mail jetzt senden?')} ${t('Von')}: ${from} · ${n} ${t('Empfänger')}`, okText: t('Senden') }))) return;
    setBusy(true);
    try {
      await api('POST', `/v3/me/mail/pending/${p.id}/send`, { confirm: true });
      say(t('Gesendet.'));
    } catch (e) {
      say(failText(e));
    } finally {
      setBusy(false);
      void loadPending();
    }
  };
  const dropPending = async (p: MailPending): Promise<void> => {
    await api('DELETE', `/v3/me/mail/pending/${p.id}`).catch((e) => say(failText(e)));
    void loadPending();
  };
  const editPending = async (p: MailPending): Promise<void> => {
    // Into the normal editor. It stops waiting right away (review 8.2.0 L6: a second tab cannot send the old text too);
    // the editor can keep it as a draft.
    try {
      await api('DELETE', `/v3/me/mail/pending/${p.id}`);
    } catch (e) {
      say(failText(e));
      return;
    }
    setAcc(p.account);
    setShowPending(false);
    setMsg(null);
    setDraft({ to: p.to.join(', '), cc: p.cc.join(', '), bcc: p.bcc.join(', '), subject: p.subject, text: p.text, ...(p.inReplyTo ? { inReplyTo: p.inReplyTo, references: p.references ?? [] } : {}) });
    void loadPending();
  };

  const unread = async (m: Message): Promise<void> => {
    await api('POST', `/v3/me/mail/${acc}/seen`, { folder: m.folder, uid: m.uid, seen: false }).catch((e) => say(failText(e)));
    setItems((l) => l?.map((x) => (x.uid === m.uid ? { ...x, seen: false } : x)) ?? l);
    setMsg(null);
  };

  if (manage) return <div class="mail pad">{askEl}<MailAccounts accounts={accounts} say={say} onChanged={() => void loadAccounts()} onDone={accounts.length ? () => setManage(false) : null} /></div>;

  return (
    <div class="mail">
      {askEl}
      <aside class="mail-side">
        {accounts.length > 1 && (
          <select aria-label={t('Postfach')} value={acc} onChange={(e) => { setAcc((e.target as HTMLSelectElement).value); setMsg(null); setPage(0); }}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
        )}
        {accounts.length === 1 && <b class="mail-acc">{accounts[0]!.label}</b>}
        <button class="primary" onClick={() => { setDraft({ to: '', cc: '', bcc: '', subject: '', text: '' }); setMsg(null); setShowPending(false); }}>{t('Neue Mail')}</button>
        {pending.length > 0 && <button class={`list-row mail-pending-btn ${showPending ? 'on' : ''}`} onClick={() => { setShowPending(true); setMsg(null); setDraft(null); }}>{t('Von Claude vorbereitet')} ({pending.length})</button>}
        <ul class="mail-folders">
          {folders.map((f) => <li key={f.path}><button class={f.path === folder ? 'list-row on' : 'list-row'} onClick={() => { setFolder(f.path); setPage(0); setMsg(null); }}>{f.name}</button></li>)}
        </ul>
        <button onClick={() => setManage(true)}>{t('Postfächer verwalten')}</button>
      </aside>
      <section class="mail-list">
        <form class="mail-search" onSubmit={(e) => { e.preventDefault(); setPage(0); void loadList(); }}>
          <input type="search" placeholder={t('Suchen (Betreff, Absender, Text)')} value={query} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
          <button type="button" class="icon" title={t('Neu laden')} aria-label={t('Neu laden')} onClick={() => { void loadList(); void loadPending(); }}>↻</button>
        </form>
        {err && <p class="error">{err}</p>}
        {items === null ? <p class="muted">{t('Lädt …')}</p> : items.length === 0 ? <p class="muted">{t('Keine Mails.')}</p> : (
          <ul>
            {items.map((x) => (
              <li key={x.uid}>
                <button class={`list-row mail-item ${x.seen ? '' : 'unseen'} ${msg?.m.uid === x.uid ? 'on' : ''}`} onClick={() => void open(x.uid)}>
                  <span class="mail-from">{x.from || t('(unbekannt)')}</span>
                  <span class="mail-date">{x.date ? shortTime(x.date) : ''}</span>
                  <span class="mail-subj">{x.subject || t('(ohne Betreff)')}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {total > 50 && (
          <div class="mail-pages">
            <button disabled={page === 0} onClick={() => setPage(page - 1)}>‹ {t('Neuere')}</button>
            <span class="muted">{page * 50 + 1}–{Math.min(total, page * 50 + 50)} / {total}</span>
            <button disabled={(page + 1) * 50 >= total} onClick={() => setPage(page + 1)}>{t('Ältere')} ›</button>
          </div>
        )}
      </section>
      <section class="mail-read">
        {draft ? <Compose draft={draft} busy={busy} onChange={setDraft} onSend={(d) => void send(d)} onDraft={(d) => void saveDraft(d)} onCancel={() => setDraft(null)} />
          : showPending && pending.length ? (
            <div class="mail-pending pad">
              <h2>{t('Von Claude vorbereitet')}</h2>
              <p class="muted">{t('Claude hat diese Mails vorbereitet. Sie gehen erst raus, wenn du auf „Senden“ klickst. Prüfe vor allem die Empfänger.')}</p>
              {pending.map((p) => (
                <article key={p.id} class="mail-pending-item">
                  <p><b>{t('Von')}:</b> {accounts.find((a) => a.id === p.account)?.address ?? p.account}</p>
                  <p><b>{t('An:')}</b> {p.to.join(', ')}{p.cc.length ? <> · <b>{t('Kopie')}:</b> {p.cc.join(', ')}</> : null}{p.bcc.length ? <> · <b>{t('Blindkopie')}:</b> {p.bcc.join(', ')}</> : null}</p>
                  <p><b>{t('Betreff')}:</b> {p.subject || t('(ohne Betreff)')}</p>
                  <p class="muted">{new Date(p.createdAt).toLocaleString(locale())}</p>
                  <pre class="mail-text">{p.text}</pre>
                  <div class="mail-actions">
                    <button class="primary" disabled={busy} onClick={() => void sendPending(p)}>{t('Senden')}</button>
                    <button disabled={busy} onClick={() => void editPending(p)}>{t('Bearbeiten')}</button>
                    <button class="danger" disabled={busy} onClick={() => void dropPending(p)}>{t('Verwerfen')}</button>
                  </div>
                </article>
              ))}
            </div>
          ) : msg ? (
            <article>
              <header class="mail-head">
                <h2>{msg.m.subject || t('(ohne Betreff)')}</h2>
                <p><b>{t('Von')}:</b> {addrText(msg.m.from)}</p>
                <p><b>{t('An:')}</b> {addrText(msg.m.to)}{msg.m.cc.length ? <> · <b>{t('Kopie')}:</b> {addrText(msg.m.cc)}</> : null}</p>
                <p class="muted">{msg.m.date ? new Date(msg.m.date).toLocaleString(locale()) : ''}</p>
                <div class="mail-actions">
                  <button onClick={() => reply(msg.m, false)}>{t('Antworten')}</button>
                  <button onClick={() => reply(msg.m, true)}>{t('Allen antworten')}</button>
                  <button onClick={() => reply(msg.m, false, true)}>{t('Weiterleiten')}</button>
                  <button onClick={() => void toNote(msg.m)}>{t('Als Notiz ablegen')}</button>
                  <button onClick={() => void unread(msg.m)}>{t('Als ungelesen')}</button>
                  <button class="danger" onClick={() => void trash(msg.m)}>{t('Papierkorb')}</button>
                </div>
                {msg.m.attachments.length > 0 && (
                  <p class="mail-atts">{t('Anhänge')}: {msg.m.attachments.map((a) => <a key={a.n} href={`/v3/me/mail/${acc}/attachment?folder=${enc(msg.m.folder)}&uid=${msg.m.uid}&n=${a.n}`} download={a.filename}>{a.filename} ({Math.max(1, Math.round(a.size / 1024))} KB)</a>)}</p>
                )}
                {msg.m.remoteImages && <p class="muted">{t('Bilder aus dem Internet sind blockiert (sie verraten dem Absender, dass du die Mail geöffnet hast).')} <a href={`/v3/me/mail/${acc}/html?folder=${enc(msg.m.folder)}&uid=${msg.m.uid}&images=1`} target="_blank" rel="noopener noreferrer">{t('Mit Bildern in neuem Fenster öffnen')}</a></p>}
              </header>
              {msg.html
                ? <iframe class="mail-frame" title={t('Inhalt der Mail')} sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={msg.html} referrerpolicy="no-referrer" />
                : <pre class="mail-text">{msg.m.text}</pre>}
            </article>
          ) : <p class="muted pad">{t('Wähle eine Mail aus.')}</p>}
      </section>
    </div>
  );
}

function Compose({ draft, busy, onChange, onSend, onDraft, onCancel }: { draft: Draft; busy: boolean; onChange(d: Draft): void; onSend(d: Draft): void; onDraft(d: Draft): void; onCancel(): void }) {
  const field = (k: 'to' | 'cc' | 'bcc' | 'subject', label: string) => (
    <label class="mail-field"><span>{label}</span><input value={draft[k]} onInput={(e) => onChange({ ...draft, [k]: (e.target as HTMLInputElement).value })} /></label>
  );
  return (
    <form class="mail-compose" onSubmit={(e) => { e.preventDefault(); onSend(draft); }}>
      {field('to', t('An:').replace(':', ''))}
      {field('cc', t('Kopie'))}
      {field('bcc', t('Blindkopie'))}
      {field('subject', t('Betreff'))}
      <textarea rows={16} aria-label={t('Text')} value={draft.text} onInput={(e) => onChange({ ...draft, text: (e.target as HTMLTextAreaElement).value })} />
      <div class="mail-actions">
        <button class="primary" type="submit" disabled={busy || !draft.to.trim() && !draft.cc.trim() && !draft.bcc.trim()}>{t('Senden')}</button>
        <button type="button" disabled={busy} onClick={() => onDraft(draft)}>{t('Als Entwurf speichern')}</button>
        <button type="button" onClick={onCancel}>{t('Verwerfen')}</button>
      </div>
    </form>
  );
}

interface Form { id: string; label: string; address: string; sender: string; user: string; password: string; imapHost: string; imapPort: string; imapSec: MailSecurity; smtpHost: string; smtpPort: string; smtpSec: MailSecurity }

const emptyForm: Form = { id: '', label: '', address: '', sender: '', user: '', password: '', imapHost: '', imapPort: '993', imapSec: 'tls', smtpHost: '', smtpPort: '465', smtpSec: 'tls' };

/** The person's mailboxes: add (provider settings filled in from the address), change, Claude's switch, remove. */
export function MailAccounts({ accounts, say, onChanged, onDone }: { accounts: MailAccountView[]; say: Say; onChanged(): void; onDone: (() => void) | null }) {
  const [providers, setProviders] = useState<MailProvider[]>([]);
  const [limit, setLimit] = useState(10);
  const [form, setForm] = useState<Form | null>(accounts.length ? null : emptyForm);
  const [busy, setBusy] = useState(false);
  const [ask, askEl] = useConfirm();
  useEffect(() => {
    void api<{ providers: MailProvider[]; limit: number }>('GET', '/v3/me/mail/providers').then((r) => { setProviders(r.providers); setLimit(r.limit); }).catch(() => undefined);
  }, []);
  const provider = form ? providers.find((p) => p.domains.includes(form.address.split('@').pop()?.toLowerCase() ?? '')) : undefined;
  const typedAddress = (address: string): void => {
    if (!form) return;
    const p = providers.find((x) => x.domains.includes(address.split('@').pop()?.toLowerCase() ?? ''));
    setForm({
      ...form,
      address,
      user: form.user === '' || form.user === form.address ? address : form.user,
      label: form.label === '' || form.label === (providers.find((x) => x.domains.includes(form.address.split('@').pop()?.toLowerCase() ?? ''))?.name ?? '') ? (p?.name ?? form.label) : form.label,
      ...(p && !form.id ? { imapHost: p.imap.host, imapPort: String(p.imap.port), imapSec: p.imap.security, smtpHost: p.smtp.host, smtpPort: String(p.smtp.port), smtpSec: p.smtp.security } : {}),
    });
  };
  const save = async (): Promise<void> => {
    if (!form) return;
    const id = form.id || (form.address.split('@')[0] ?? 'mail').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16) + Math.random().toString(36).slice(2, 6);
    setBusy(true);
    try {
      await api('PUT', `/v3/me/mail/accounts/${id}`, { label: form.label, address: form.address, sender: form.sender, user: form.user, password: form.password, imap: { host: form.imapHost.trim(), port: Number(form.imapPort), security: form.imapSec }, smtp: { host: form.smtpHost.trim(), port: Number(form.smtpPort), security: form.smtpSec } });
      setForm(null);
      say(t('Postfach gespeichert; die Anmeldung hat geklappt.'));
      onChanged();
    } catch (e) {
      say(failText(e));
    } finally {
      setBusy(false);
    }
  };
  const claude = async (a: MailAccountView, on: boolean): Promise<void> => {
    if (on && !(await ask({ text: t('Claude darf dann Mails dieses Postfachs lesen, markieren, verschieben, in den Papierkorb legen, als Notiz ablegen und Mails vorbereiten. Senden geht erst nach deinem Klick auf „Senden“. Was Claude liest, geht an Anthropic (USA). Mails können versteckte Anweisungen an eine KI enthalten; Claude bekommt sie als fremden Inhalt markiert. Einschalten?'), okText: t('Einschalten') }))) return;
    await api('PUT', `/v3/me/mail/accounts/${a.id}/claude`, { on }).then(onChanged, (e) => say(failText(e)));
  };
  const claudeSend = async (a: MailAccountView, send: boolean): Promise<void> => {
    if (send && !(await ask({ text: t('Claude sendet dann aus diesem Postfach ohne deine Bestätigung (höchstens 10 Mails je Stunde). Eine gefälschte Mail mit versteckten Anweisungen könnte Claude dazu bringen, Mails in deinem Namen zu verschicken oder weiterzuleiten. Gesendetes lässt sich nicht zurückholen. Wirklich einschalten?'), okText: t('Einschalten'), danger: true }))) return;
    await api('PUT', `/v3/me/mail/accounts/${a.id}/claude`, { send }).then(onChanged, (e) => say(failText(e)));
  };
  const remove = async (a: MailAccountView): Promise<void> => {
    if (!(await ask({ text: `${t('Postfach aus backsAIde entfernen?')} ${a.address} — ${t('Die Mails beim Anbieter bleiben unberührt.')}`, okText: t('Entfernen'), danger: true }))) return;
    await api('DELETE', `/v3/me/mail/accounts/${a.id}`).then(onChanged, (e) => say(failText(e)));
  };
  const set = (k: keyof Form) => (e: Event) => form && setForm({ ...form, [k]: (e.target as HTMLInputElement).value });
  return (
    <div class="mail-accounts">
      {askEl}
      <h2>{t('Postfächer')}</h2>
      <p class="muted">{branded(t('Das Passwort liegt verschlüsselt auf deinem Server und wird nie wieder angezeigt. Die Mails bleiben beim Anbieter; backsAIde liest sie nur, solange du sie ansiehst.'))}</p>
      {accounts.map((a) => (
        <div key={a.id} class="mail-acc-row">
          <div>
            <b>{a.label}</b> <span class="muted">{a.address}</span>
            <label class="mail-claude"><input type="checkbox" checked={a.claudeRead === true} onChange={(e) => void claude(a, (e.target as HTMLInputElement).checked)} /> {t('Claude darf dieses Postfach nutzen')}</label>
            {a.claudeRead === true && <label class="mail-claude"><input type="checkbox" checked={a.claudeSend === true} onChange={(e) => void claudeSend(a, (e.target as HTMLInputElement).checked)} /> {t('Claude darf ohne meine Bestätigung senden')}</label>}
          </div>
          <div>
            <button onClick={() => setForm({ id: a.id, label: a.label, address: a.address, sender: a.sender, user: a.user, password: '', imapHost: a.imap.host, imapPort: String(a.imap.port), imapSec: a.imap.security, smtpHost: a.smtp.host, smtpPort: String(a.smtp.port), smtpSec: a.smtp.security })}>{t('Ändern')}</button>
            <button class="danger" onClick={() => void remove(a)}>{t('Entfernen')}</button>
          </div>
        </div>
      ))}
      {!form && accounts.length < limit && <button class="primary" onClick={() => setForm(emptyForm)}>{t('Postfach hinzufügen')}</button>}
      {form && (
        <form class="mail-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <label class="mail-field"><span>{t('E-Mail-Adresse')}</span><input type="email" required value={form.address} onInput={(e) => typedAddress((e.target as HTMLInputElement).value.trim())} autocomplete="off" /></label>
          {provider && <p class="hint">{t(provider.hint)}</p>}
          <label class="mail-field"><span>{t('Name des Postfachs')}</span><input required value={form.label} onInput={set('label')} /></label>
          <label class="mail-field"><span>{t('Absendername (optional)')}</span><input value={form.sender} onInput={set('sender')} /></label>
          <label class="mail-field"><span>{t('Benutzername')}</span><input required value={form.user} onInput={set('user')} autocomplete="off" /></label>
          <label class="mail-field"><span>{form.id ? t('Passwort (leer lassen: bleibt wie es ist)') : t('Passwort oder App-Passwort')}</span><input type="password" required={!form.id} value={form.password} onInput={set('password')} autocomplete="new-password" /></label>
          <details open={!provider}>
            <summary>{t('Server (bei bekannten Anbietern schon ausgefüllt)')}</summary>
            <div class="mail-servers">
              <label class="mail-field"><span>{t('Posteingang (IMAP)')}</span><input required value={form.imapHost} onInput={set('imapHost')} placeholder="imap.example.de" /></label>
              <label class="mail-field small"><span>{t('Port')}</span><input required inputMode="numeric" value={form.imapPort} onInput={set('imapPort')} /></label>
              <label class="mail-field small"><span>{t('Verschlüsselung')}</span><select value={form.imapSec} onChange={set('imapSec')}><option value="tls">SSL/TLS</option><option value="starttls">STARTTLS</option></select></label>
              <label class="mail-field"><span>{t('Postausgang (SMTP)')}</span><input required value={form.smtpHost} onInput={set('smtpHost')} placeholder="smtp.example.de" /></label>
              <label class="mail-field small"><span>{t('Port')}</span><input required inputMode="numeric" value={form.smtpPort} onInput={set('smtpPort')} /></label>
              <label class="mail-field small"><span>{t('Verschlüsselung')}</span><select value={form.smtpSec} onChange={set('smtpSec')}><option value="tls">SSL/TLS</option><option value="starttls">STARTTLS</option></select></label>
            </div>
          </details>
          <div class="mail-actions">
            <button class="primary" type="submit" disabled={busy}>{busy ? t('Prüfe Anmeldung …') : t('Prüfen und speichern')}</button>
            <button type="button" onClick={() => setForm(null)}>{t('Abbrechen')}</button>
          </div>
        </form>
      )}
      {onDone && <p><button onClick={onDone}>‹ {t('Zurück zur Post')}</button></p>}
    </div>
  );
}
