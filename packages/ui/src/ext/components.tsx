import type { BaseResult } from '@backsaide/core';
import { useEffect, useRef, useState } from 'preact/hooks';
import { runBase, type BaseBody } from '../bases/client.js';
import type { ExtHost } from './host.js';
import { t } from '../i18n.js';

/** Pieces of the page that show extensions (6.9): status bar texts, sidebar panels, a view in a tab. */

export function useHost(host: ExtHost | null): number {
  const [n, setN] = useState(0);
  useEffect(() => (host ? host.subscribe(() => setN((x) => x + 1)) : undefined), [host]);
  return n;
}

export function ExtStatus({ host }: { host: ExtHost | null }) {
  useHost(host);
  if (!host) return null;
  return (
    <>
      {host.statuses().map((s) => (
        <span key={s.id} class="ext-status" data-ext={s.id}>{s.text}</span>
      ))}
    </>
  );
}

/** A visible frame of an extension view, kept in one place while it is shown. */
export function ExtViewFrame({ host, extId, view, title }: { host: ExtHost; extId: string; view: string; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current) return;
    const f = host.frame(extId, 'view', view, undefined, box.current);
    return () => {
      if (f) host.dropFrame(f);
    };
  }, [host, extId, view]);
  return <div class="ext-view" ref={box} aria-label={title} data-ext={extId} data-view={view} />;
}

/**
 * A view type of an extension inside an Ansicht (6.9). The rows come from the server computed for the extension (the
 * person's rights AND its folders, review 6.9c R69C-5), not from the person's own view.
 */
export function ExtBaseView({ host, type, vault, body }: { host: ExtHost | null; type: string; vault: string; body: BaseBody }) {
  const box = useRef<HTMLDivElement>(null);
  const [, extId = '', viewId = ''] = type.split(':');
  const [scoped, setScoped] = useState<BaseResult | null>(null);
  const bodyKey = JSON.stringify(body);
  useEffect(() => {
    let live = true;
    setScoped(null);
    if (host?.has(extId)) void runBase(vault, { ...body, ext: extId }).then((r) => live && setScoped(r)).catch(() => live && setScoped(null));
    return () => {
      live = false;
    };
  }, [host, vault, extId, bodyKey]);
  const data = host && scoped ? host.baseViewData(extId, viewId, scoped.columns, scoped.rows, extId) : host?.has(extId) ? undefined : null;
  const key = JSON.stringify(data);
  useEffect(() => {
    if (!box.current || !host || data === null || data === undefined) return;
    const f = host.frame(extId, 'view', `base:${viewId}`, undefined, box.current, data);
    return () => {
      if (f) host.dropFrame(f);
    };
  }, [host, key]);
  if (data === null) return <p class="muted">{t('Diese Ansichtsart kommt von einer Erweiterung, die hier nicht läuft.')}</p>;
  return <div class="ext-view ext-base" ref={box} data-ext={extId} data-view={viewId} />;
}

export function ExtSidebar({ host }: { host: ExtHost | null }) {
  useHost(host);
  if (!host) return null;
  const views = host.views('sidebar');
  if (views.length === 0) return null;
  return (
    <div class="ext-sidebar">
      {views.map((v) => (
        <details key={`${v.extId}:${v.id}`} open class="ext-panel">
          <summary>{v.title}</summary>
          <ExtViewFrame host={host} extId={v.extId} view={v.id} title={v.title} />
        </details>
      ))}
    </div>
  );
}
