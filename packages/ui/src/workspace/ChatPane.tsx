import { noteName } from '@backsaide/core';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError } from '../api.js';
import { t } from '../i18n.js';
import { chatParts, type ChatModel, type ChatMsg } from './chat.js';
import { shortTime } from './Vorgaenge.js';
import type { Workspace } from './state.js';

/**
 * 7.5: the chat of a shared vault in the right sidebar: who is in the vault now and which note they have open, the
 * messages (sender and time on each, notices of the server set apart), a field to write. Everything is rendered as
 * text; only `[[Note]]` of a note the person may read becomes a button that opens it. Web addresses stay text.
 */

const DAY_CHOICES = [1, 7, 14, 30, 90, 180, 365];

export function useChat(chat: ChatModel | null): number {
  const [n, set] = useState(0);
  useEffect(() => (chat ? chat.subscribe(() => set((x) => x + 1)) : undefined), [chat]);
  return n;
}

function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 429) return t('Zu viele Nachrichten in kurzer Zeit. Bitte einen Moment warten.');
    if (e.status === 413) return t('Die Nachricht ist zu lang.');
    if (e.status === 400) return t('Die Nachricht ist leer.');
    if (e.status === 404) return t('Diesen Chat gibt es für dich nicht mehr.');
    if (e.status === 403) return t('Das darfst du hier nicht.');
    if (e.status === 503 && e.code === 'chat_unavailable') return t('Der Chat ist nicht verfügbar: Seine Datei stammt von einer neueren Version von backsAIde. Näheres steht im Server-Protokoll.');
  }
  return t('Das hat nicht geklappt. Bitte später noch einmal versuchen.');
}

function Message({ m, ws, onDelete, mayModerate }: { m: ChatMsg; ws: Workspace; onDelete(id: string): void; mayModerate: boolean }) {
  const time = <time dateTime={m.at} title={new Date(m.at).toLocaleString()}>{shortTime(m.at)}</time>;
  if (m.sys) {
    return (
      <li class="chat-sys" data-seq={m.seq}>
        <span class="chat-sys-text">{m.sys.kind === 'removed' ? t('{name} hat eine Nachricht entfernt.', { name: m.name }) : t('{name} hat die Löschfrist auf {n} Tage gestellt.', { name: m.name, n: m.sys.days })}</span> {time}
      </li>
    );
  }
  const parts = chatParts(m.text, (target) => ws.view.resolve(target, ''));
  return (
    <li class={`chat-msg ${m.mine ? 'mine' : ''}`} data-seq={m.seq}>
      <div class="chat-head">
        <strong class="chat-name">{m.mine ? t('Du') : m.name}</strong> {time}
        {m.mine && <button class="icon small ghost chat-del" aria-label={t('Eigene Nachricht löschen')} title={t('Eigene Nachricht löschen')} onClick={() => onDelete(m.id)}>×</button>}
        {!m.mine && mayModerate && <button class="icon small ghost chat-del" aria-label={t('Nachricht entfernen (Moderation)')} title={t('Nachricht entfernen (Moderation)')} onClick={() => onDelete(m.id)}>×</button>}
      </div>
      <div class="chat-text">
        {parts.map((p, i) => (p.kind === 'text' ? <span key={i}>{p.text}</span> : <button key={i} class="link" data-preview={p.path} title={p.path} onClick={(e) => ws.open(p.path, e.ctrlKey || e.metaKey)}>{p.text}</button>))}
      </div>
    </li>
  );
}

export function ChatPane({ chat, ws }: { chat: ChatModel; ws: Workspace }) {
  useChat(chat);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const count = chat.messages.length;

  // On screen: what comes counts as read.
  useEffect(() => {
    chat.setShown(true);
    return () => chat.setShown(false);
  }, [chat]);
  // The newest message in view.
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [count, chat.lastSeq]);

  if (chat.gone) return <p class="muted pad">{t('Diesen Chat gibt es für dich nicht mehr.')}</p>;

  const send = async (): Promise<void> => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError('');
    try {
      await chat.send(text);
      setDraft('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSending(false);
    }
  };
  const remove = (id: string): void => {
    setError('');
    void chat.remove(id).catch((e: unknown) => setError(errorText(e)));
  };
  const chars = [...draft].length;
  const near = chars > chat.maxChars * 0.8;

  return (
    <div class="pane-body chat-pane">
      <section class="chat-people" aria-label={t('Gerade im Tresor')}>
        <h3>{t('Gerade im Tresor')} <span class="n">{chat.people.length}</span></h3>
        {chat.people.length === 0 && <p class="muted tiny">{t('Außer dir ist gerade niemand hier.')}</p>}
        <ul class="plain">
          {chat.people.map((p) => (
            <li key={p.userId} class="chat-person">
              <span class="chat-dot" aria-hidden="true" />
              <strong>{p.name}</strong>{' '}
              <span class="muted tiny">
                {p.notes.length === 0 && !p.elsewhere && t('im Tresor')}
                {p.notes.map((path, i) => (
                  <span key={path}>{i > 0 ? ', ' : ''}<button class="link" data-preview={path} title={path} onClick={(e) => ws.open(path, e.ctrlKey || e.metaKey)}>{noteName(path)}</button></span>
                ))}
                {p.elsewhere && <span>{p.notes.length > 0 ? ', ' : ''}{t('eine Notiz')}</span>}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <h3>{t('Chat')}</h3>
      <p class="muted tiny chat-note">
        {t('Nur Text. Alle Mitglieder des Tresors lesen mit. Nachrichten werden nach {n} Tagen gelöscht.', { n: chat.retentionDays })}
      </p>
      <div class="chat-log" ref={list} role="log" aria-live="polite" aria-label={t('Nachrichten')} tabIndex={0}>
        <ol class="plain chat-list">
          {!chat.loaded && <li class="muted tiny">{t('Lade …')}</li>}
          {chat.loaded && count === 0 && <li class="muted tiny">{t('Noch keine Nachrichten.')}</li>}
          {chat.messages.map((m) => <Message key={m.id} m={m} ws={ws} onDelete={remove} mayModerate={chat.mayModerate} />)}
        </ol>
      </div>
      <form class="chat-form" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <textarea
          class="chat-input"
          aria-label={t('Nachricht')}
          placeholder={t('Nachricht schreiben (Enter sendet, Umschalt+Enter neue Zeile)')}
          rows={2}
          maxLength={chat.maxChars * 2}
          value={draft}
          onInput={(e) => setDraft((e.currentTarget as HTMLTextAreaElement).value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <div class="chat-actions">
          <span class={`tiny ${chars > chat.maxChars ? 'chat-over' : 'muted'}`} aria-live="polite">{near ? t('{n} von {max} Zeichen', { n: chars, max: chat.maxChars }) : ''}</span>
          <button type="submit" class="primary" disabled={sending || draft.trim() === '' || chars > chat.maxChars}>{t('Senden')}</button>
        </div>
        {error && <p class="chat-error tiny" role="alert">{error}</p>}
      </form>
      {chat.maySetRetention && (
        <label class="chat-retention tiny">
          {t('Löschfrist für alle')}{' '}
          <select value={String(chat.retentionDays)} onChange={(e) => {
            const days = Number((e.currentTarget as HTMLSelectElement).value);
            setError('');
            void chat.setRetention(days).catch((x: unknown) => setError(errorText(x)));
          }}>
            {[...new Set([...DAY_CHOICES, chat.retentionDays])].sort((a, b) => a - b).map((d) => <option key={d} value={String(d)}>{d === 1 ? t('1 Tag') : t('{n} Tage', { n: d })}</option>)}
          </select>
        </label>
      )}
    </div>
  );
}
