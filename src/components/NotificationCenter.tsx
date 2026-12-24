import { useState, useSyncExternalStore } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Bell, Check, MailOpen, Power, X } from 'lucide-react';
import { ScrollArea } from './ScrollArea';
import type { MailSummary } from '../widgets/mailStore';
import { excludeWidgetMail, type WindowsToast } from '../widgets/notificationFilter';

const examples: WindowsToast[] = [
  { id: '1', app: '文件管理器', title: '下载完成', detail: '演示文档.pdf', time: Date.now() },
  { id: '2', app: '会议', title: '会议即将开始', detail: '产品讨论', time: Date.now() - 600000 },
];
type Mode = 'off' | 'events' | 'refresh';
const native = isTauri();
const listeners = new Set<() => void>();
const mailboxes = new Map<string, MailSummary[]>();
const read = new Set<string>();
const hidden = new Set<string>();
let rows: WindowsToast[] = [];
let state = { mode: 'off' as Mode, busy: false, error: '', visible: rows };
const stop: (() => void)[] = [];
let timer = 0;
let revision = 0;
let reading = false;
let pending = false;

let mailUpdateQueued = false;
function refreshMailFilter() {
  if (!rows.length || mailUpdateQueued) return;
  mailUpdateQueued = true;
  queueMicrotask(() => {
    mailUpdateQueued = false;
    if (rows.length) publish();
  });
}

function publish(patch: Partial<typeof state> = {}) {
  const visible = (rows.length ? excludeWidgetMail(rows, Array.from(mailboxes.values()).flat()) : rows).filter(r => !hidden.has(r.id));
  state = { ...state, ...patch, visible };
  listeners.forEach(notify => notify());
}

export function registerMailbox(id: string, messages: MailSummary[]) {
  mailboxes.set(id, messages);
  refreshMailFilter();
  return () => {
    mailboxes.delete(id);
    refreshMailFilter();
  };
}

function replaceRows(next: WindowsToast[]) {
  rows = next;
  const valid = new Set(rows.map(row => row.id));
  for (const ids of [read, hidden]) for (const id of ids) if (!valid.has(id)) ids.delete(id);
}

const live = (action: 'enable' | 'disable') =>
  native ? invoke<Mode>('live_notifications', { action }) : Promise.resolve<Mode>(action === 'disable' ? 'off' : 'events');
const snapshot = (requestAccess: boolean) =>
  native ? invoke<WindowsToast[]>('read_windows_notifications', {requestAccess}) : Promise.resolve(examples);

function schedule() {
  if (!listeners.size || timer || state.mode === 'off') return;
  if (reading) { pending = true; return; }
  timer = window.setTimeout(async () => {
    timer = 0;
    const current = revision;
    reading = true;
    try {
      const next = await snapshot(false);
      if (current === revision) { replaceRows(next); publish(); }
    } catch (error) {
      if (current === revision) await disable(String(error));
    } finally {
      reading = false;
      if (pending) { pending = false; schedule(); }
    }
  }, 160);
}

async function disable(error = '') {
  ++revision;
  clearTimeout(timer);
  timer = 0;
  pending = false;
  stop.splice(0).forEach(fn => fn());
  replaceRows([]);
  publish({busy: true, mode: 'off', error});
  try { await live('disable'); }
  catch (reason) { publish({error: String(reason)}); }
  finally { publish({busy: false}); }
}

async function enable() {
  if (state.busy) return;
  const current = ++revision;
  publish({busy: true, error: ''});
  try {
    const initial = await snapshot(true);
    if (current !== revision) return;
    if (native) {
      for (const [name, handler] of [
        ['aura://toast-change', schedule],
        ['aura://toast-stopped', () => void disable('Windows 通知访问已停止')],
      ] as const) {
        const off = await listen(name, handler);
        if (current !== revision) { off(); return; }
        stop.push(off);
      }
    }
    const mode = await live('enable');
    if (current !== revision) { await live('disable'); return; }
    replaceRows(initial);
    publish({mode, busy: false});
    if (native) schedule();
  } catch (error) {
    if (current === revision) await disable(String(error));
  }
}

// All displays share the main WebView. Subscribe once and release quiet mode
// when the last real widget leaves, including when switching desktop layouts.
function subscribe(notify: () => void) {
  listeners.add(notify);
  if (!native && listeners.size === 1) void enable();
  return () => {
    listeners.delete(notify);
    queueMicrotask(() => {
      if (!listeners.size && (state.busy || state.mode !== 'off')) void disable();
    });
  };
}
const preview = {mode: 'events' as Mode, busy: false, error: '', visible: examples};
const noop = () => () => {};

export function NotificationWidget({ compact, unreadOnly, sample }: {
  compact: boolean; unreadOnly: boolean; sample?: boolean;
}) {
  const { mode, busy, error, visible } = useSyncExternalStore(sample ? noop : subscribe, () => sample ? preview : state);
  const [expanded, setExpanded] = useState('');
  const active = mode !== 'off';
  const unread = visible.filter(row => !read.has(row.id));
  const toggle = () => { if (!sample && !busy) void (active ? disable() : enable()); };
  const label = active ? '停止接管 Windows 通知' : '接管 Windows 通知并开启勿扰';
  const entries = unreadOnly ? unread : visible;
  return (
    <div className="u-notices">
      <div className="u-heading">
        <span><Bell size={15}/>{compact ? '通知' : 'Windows 通知'}
          {!!unread.length && <em className="u-mail-count">{unread.length}</em>}
        </span>
        <button role="switch" aria-checked={active} aria-label={label} disabled={busy}
          data-aura-tip={label} onClick={toggle}><Power size={15}/></button>
      </div>
      {!active ? (
        <button className="u-notices-empty" disabled={busy} onClick={toggle}>
          {busy ? '正在连接…' : error || '接管 Windows 通知并开启勿扰'}
        </button>
      ) : !entries.length ? (
        <span className="u-notices-empty">{unreadOnly ? '暂无未读' : '暂无 Windows 通知'}</span>
      ) : (
        <ScrollArea className="min-h-0 flex-1" contentClassName="u-notices-list" trackInset={1}>
          {entries.map(row => {
            const seen = read.has(row.id);
            const open = row.id === expanded;
            return (
              <div key={row.id} className="u-notice" data-read={seen}>
                <button className="u-notice-copy" aria-expanded={open} onClick={() => setExpanded(open ? '' : row.id)}>
                  <strong>{row.title}</strong>
                  <span>{row.app} · {new Date(row.time).toLocaleTimeString('zh-CN', {hour:'2-digit',minute:'2-digit'})}</span>
                  {open && row.detail && <span>{row.detail}</span>}
                </button>
                <button aria-label={seen ? '标为未读' : '标为已读'} data-aura-tip={seen ? '标为未读' : '标为已读'}
                  onClick={() => { if (seen) read.delete(row.id); else read.add(row.id); publish(); }}>
                  {seen ? <MailOpen size={14}/> : <Check size={15}/>}
                </button>
                <button aria-label="从小部件隐藏" data-aura-tip="从小部件隐藏"
                  onClick={() => { hidden.add(row.id); publish(); }}><X size={14}/></button>
              </div>
            );
          })}
        </ScrollArea>
      )}
    </div>
  );
}
