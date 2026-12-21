import React, { useEffect, useMemo, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { motion } from 'motion/react';
import { X, Search, PanelsTopLeft, Trash2, Save, Bell, Files } from 'lucide-react';
import type { AppState, DesktopTool, DesktopCommand } from '../types';
import { SPRINGS } from '../motion/tokens';
import { ScrollArea } from './ScrollArea';

type Snapshot = { id: string; name: string; time: number; data: AppState };
export type Props = { displayId:string; command:(action:DesktopCommand)=>void; state: AppState; mode: DesktopTool; onClose: () => void; onRestore: (data: AppState) => void };
let preview: Snapshot[] = [];
async function library(save?: Snapshot, remove?: string) {
  if (isTauri()) return invoke<Snapshot[]>('layout_library', { save: save ?? null, remove: remove ?? null });
  preview = preview.filter(s => s.id !== remove && s.id !== save?.id);
  if (save) preview.unshift(save);
  return [...preview];
}

function Layouts({state, onRestore}: Props) {
  const [list, setList] = useState<Snapshot[]>([]);
  const [name, setName] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    library().then(setList).catch(e => setError(String(e))).finally(() => setBusy(false));
  }, []);
  async function change(save?: Snapshot, remove?: string, restore?: Snapshot) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      setList(await library(save, remove));
      setName('');
      setConfirm('');
      if (restore) onRestore(restore.data);
    } catch (e) { setError('布局保存失败 · ' + String(e)); }
    finally { setBusy(false); }
  }
  const snapshot = (id: string, title: string) => ({ id, name: title, time: Date.now(), data: state });
  const duplicate = name.trim() === '上次切换前' || list.some(s => s.name === name.trim());
  return <>
    <form className="flex gap-3 px-6 pb-4" onSubmit={e => {
      e.preventDefault();
      if (!duplicate && name.trim()) void change(snapshot(crypto.randomUUID(), name.trim()));
    }}>
      <label className="md3-search-bar min-w-0 flex-1"><input autoFocus maxLength={40} placeholder="布局名称"
        value={name} onChange={e => setName(e.target.value)} /></label>
      <button disabled={!name.trim() || duplicate || busy} className="md3-btn md3-btn-filled disabled:opacity-45">
        <Save size={16}/>保存当前布局</button>
    </form>
    {(duplicate || error) && <div role="alert" className="px-6 pb-3 text-sm text-[var(--md-sys-color-error)]">{error || '已有同名布局'}</div>}
    <ScrollArea className="min-h-0" contentClassName="px-5 pb-4">
      {!list.length && <div className="py-9 text-center text-sm md3-muted">{busy ? '读取中…' : '尚未保存布局'}</div>}
      {list.map(s => <div key={s.id} className="mb-2 flex items-center gap-1 rounded-[20px] bg-[var(--md-sys-color-surface-container-high)] px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">{s.name}</div>
          <div className="mt-1 text-xs md3-muted">{new Date(s.time).toLocaleString()} · {s.data.folders.length} 文件夹 · {s.data.widgets?.length ?? 0} 组件 · {s.data.icons?.length ?? 0} 图标</div>
        </div>
        {confirm.endsWith(':'+s.id) ? <>
          <button className="md3-btn md3-btn-text" onClick={() => setConfirm('')}>取消</button>
          <button className="md3-btn md3-btn-tonal" disabled={busy} onClick={() => confirm.startsWith('delete')
            ? change(undefined,s.id) : change(snapshot(s.id,s.name))}>{confirm.startsWith('delete') ? '确认删除' : '确认覆盖'}</button>
        </> : <>
          {s.id !== 'previous' && <button className="md3-icon-btn" aria-label="用当前布局覆盖" data-aura-tip="用当前布局覆盖"
            onClick={() => setConfirm('save:'+s.id)}><Save size={16}/></button>}
          <button className="md3-icon-btn" aria-label="删除布局" onClick={() => setConfirm('delete:'+s.id)}><Trash2 size={16}/></button>
          <button className="md3-btn md3-btn-tonal" disabled={busy}
            onClick={() => change(snapshot('previous','上次切换前'),undefined,s)}>切换</button>
        </>}
      </div>)}
    </ScrollArea>
  </>;
}

const Finder = React.lazy(()=>import('./Finder'));
const NotificationCenter = React.lazy(()=>import('./NotificationCenter'));

export default function DesktopTools(props: Props) {
  const search = props.mode === 'search';
  const [title,Icon] = ({
    search:['全局搜索',Search], files:['智能文件管理',Files], inbox:['通知中心',Bell], layouts:['切换布局',PanelsTopLeft]
  } as const)[props.mode];
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.isComposing) props.onClose(); };
    window.addEventListener('keydown',key);
    return () => window.removeEventListener('keydown',key);
  },[props.onClose]);
  return <motion.div initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:0.16}}
    className="md3-scrim fixed inset-0 z-[85] flex items-center justify-center" data-overlay="DesktopTools" onClick={props.onClose}>
    <motion.div initial={{opacity:0,scale:0.95,y:12}} animate={{opacity:1,scale:1,y:0}}
      exit={{opacity:0,scale:0.97,y:4,transition:{duration:0.14}}} transition={SPRINGS.smooth}
      onClick={e=>e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}
      style={props.mode!=="layouts" ? {height:"min(580px, 78vh)"} : undefined}
      className="md3-dialog flex max-h-[78vh] w-[620px] max-w-[92vw] flex-col overflow-hidden">
      <header className="flex shrink-0 items-center gap-3 px-6 pb-4 pt-5">
        <span className="md3-icon-badge"><Icon size={20}/></span>
        <h2 className="flex-1 text-lg font-semibold">{title}</h2>
        {search && <kbd className="text-xs md3-muted">Ctrl + Alt + Space</kbd>}
        <button className="md3-icon-btn" aria-label="关闭" onClick={props.onClose}><X size={18}/></button>
      </header>
      <React.Suspense fallback={<div className="m-auto text-sm md3-muted">加载中…</div>}>
        {props.mode==='layouts'?<Layouts {...props}/>:props.mode==='inbox'?<NotificationCenter/>:<Finder {...props}/>}
      </React.Suspense>
    </motion.div>
  </motion.div>;
}
