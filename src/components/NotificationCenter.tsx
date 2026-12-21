import { useEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Bell, CalendarDays, Check, CheckCheck, CircleCheck, Mail, MailOpen, Monitor, RefreshCw, Trash2 } from 'lucide-react';
import { ScrollArea } from './ScrollArea';

const kinds = {
  task: ['待办', CircleCheck],
  event: ['日程', CalendarDays],
  mail: ['邮件', Mail],
  widget: ['小组件', Bell],
  windows: ['Windows', Monitor],
} as const;
type Entry = {
  app?: string;
  id: string;
  kind: keyof typeof kinds;
  title: string;
  detail: string;
  time: number;
  read: boolean;
};
let demo: Entry[] = isTauri()
  ? []
  : [
      {
        id: '1',
        kind: 'event',
        title: '产品讨论',
        detail: '14:30 · 会议室 A',
        read: false,
        time: Date.now(),
      },
      {
        id: '2',
        kind: 'task',
        title: '提交课程报告',
        detail: '今天 18:00',
        read: false,
        time: Date.now() - 7200000,
      },
      {
        id: '3',
        kind: 'mail',
        title: '项目进度更新',
        detail: '项目组',
        read: true,
        time: Date.now() - 86400000,
      },
    ];
async function change(op: string, id: string) {
  if (isTauri()) return invoke<Entry[]>('notifications', { op, id });
  if (op === 'remove') demo = demo.filter((v) => v.id !== id);
  if (op === 'clear') demo = demo.filter((v) => !v.read);
  if (op === 'read' || op === 'unread')
    demo = demo.map((v) => (!id || v.id === id ? { ...v, read: op === 'read' } : v));
  return demo;
}
export default function NotificationCenter() {
  const [local, setItems] = useState<Entry[]>([]);
  const [system, setSystem] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(false);
  const [live,setLive]=useState<'off'|'events'|'refresh'>('off');
  const [switching,setSwitching]=useState(false);
  const reading=useRef(false);
  async function liveAction(action:'status'|'enable'|'disable'){
    return isTauri()?invoke<'off'|'events'|'refresh'>('live_notifications',{action}):action==='enable'?'events' as const:'off' as const;
  }
  async function toggleLive(){
    setSwitching(true);
    try{
      if(live==='off'){
        if(await refreshWindows())setLive(await liveAction('enable'));
      }else{
        setLive(await liveAction('disable'));
        setSystem([]);setLoaded(false);setSystemError('');
      }
    }catch(e){setSystemError(String(e));}
    finally{setSwitching(false);}
  }
  useEffect(()=>{void liveAction('status').then(setLive).catch(e=>setSystemError(String(e)));},[]);
  useEffect(()=>{
    if(live==='off'||!isTauri())return;
    let timer=0,disposed=false;
    const schedule=(delay=130)=>{
      if(disposed||timer)return;
      timer=window.setTimeout(()=>{
        timer=0;
        if(reading.current){schedule(200);return;}
        void refreshWindows().then(ok=>{
          if(!ok&&!disposed)void liveAction('disable').then(setLive).catch(()=>{});

        });
      },delay);
    };
    const stop=listen('aura://toast-change',()=>schedule());
    const ended=listen('aura://toast-stopped',()=>{setLive('off');setSystem([]);setSystemError('通知权限已变更或服务不可用');});
    schedule();
    return ()=>{disposed=true;clearTimeout(timer);void stop.then(fn=>fn());void ended.then(fn=>fn());};
  },[live]);
  const [loaded, setLoaded] = useState(false);
  const [systemError, setSystemError] = useState('');
  const dismissed = useRef(new Set<string>());
  const items = system.length ? [...local, ...system].sort((a,b) => b.time-a.time) : local;
  async function refreshWindows() {
    if (reading.current) return false;
    reading.current=true;
    setBusy(true);
    setSystemError('');
    try {
      const rows = isTauri() ? await invoke<Omit<Entry,'kind'|'read'>[]>('read_windows_notifications')
        : [{id:'win-demo',app:'示例应用',title:'下载完成',detail:'演示文档.pdf',time:Date.now()}];
      setSystem(old => {
        const read = new Set(old.filter(v=>v.read).map(v=>v.id));
        return rows.filter(v=>!dismissed.current.has(v.id)).map(v=>({...v,kind:'windows',read:read.has(v.id)}));
      });
      setLoaded(true);
      return true;
    } catch (e) {
      setSystem([]);
      setSystemError(String(e));
      return false;
    } finally {
      reading.current=false;
      setBusy(false);
    }
  }
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('全部');
  const [expanded, setExpanded] = useState('');
  const [ready, setReady] = useState(false);
  const queue = useRef(Promise.resolve());
  function update(op = 'list', id = '') {
    const windowsOnly = filter === 'Windows' || id.startsWith('win-');
    if (op !== 'list' && (windowsOnly || (!id && (filter === '全部' || filter === '未读')))) {
      if (op === 'clear' || op === 'remove') {
        const remove = (v:Entry) => op === 'clear' ? v.read : v.id === id;
        system.filter(remove).forEach(v=>dismissed.current.add(v.id));
        setSystem(old=>old.filter(v=>!remove(v)));
      } else {
        setSystem(old=>old.map(v=>!id||v.id===id?{...v,read:op==='read'}:v));
      }
      if (windowsOnly) return;
    }
    queue.current = queue.current.then(async () => {
      try {
        setItems(await change(op, id));
        setError('');
        setReady(true);
      } catch {
        setError('无法读取或更新通知');
      }
    });
  }
  useEffect(() => {
    update();
    if (!isTauri()) return;
    const stops = ['aura://inbox-changed', 'aura://data-dir-changed'].map((e) => listen(e, () => update()));
    return () => {
      stops.forEach((stop) => void stop.then((fn) => fn()));
    };
  }, []);
  const unread = items.filter((i) => !i.read).length;
  const target = filter === 'Windows' ? system : filter === '全部' || filter === '未读' ? items : local;
  const visible = items.filter(
    (v) => filter === '全部' || (filter === '未读' ? !v.read : kinds[v.kind][0] === filter),
  );
  return (
    <>
      <div className="flex shrink-0 flex-wrap gap-1.5 px-6 pb-3">
        {['全部', '未读', 'Windows', '日程', '待办', '邮件', '小组件'].map((f) => (
          <button
            className={
              'md3-chip cursor-pointer px-3 py-1.5 text-xs ' + (filter === f ? 'md3-chip-active' : '')
            }
            key={f}
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
          >
            {f}
            {f === '未读' ? ' ' + unread : ''}
          </button>
        ))}
      </div>
      {filter==='Windows' && <section className="md3-card mx-5 mb-2 shrink-0">
        <button className="pref-row pref-toggle" role="switch" aria-checked={live!=='off'} disabled={switching||busy} onClick={()=>void toggleLive()}>
          <span className="pref-label">实时接收并开启 Windows 勿扰</span>
          <span className="md3-switch"><span className="md3-switch-thumb">{live!=='off'&&<Check size={13} strokeWidth={3}/>}</span></span>
        </button>
      </section>}
      {filter==='Windows' && <div className="mx-6 mb-3 flex shrink-0 items-center justify-between gap-2">
        <span role="status" className="text-xs md3-muted">{systemError || (live==='events'?'实时接收中 · 退出 Aura 后恢复勿扰设置':live==='refresh'?'兼容模式 · 约每秒检查一次':loaded ? '仅本次显示，操作不影响系统通知' : '读取其他应用的当前通知，关闭面板后不保留')}</span>
        <button className="md3-btn md3-btn-tonal shrink-0 text-xs" disabled={busy} onClick={()=>void refreshWindows()}>
          <RefreshCw className={busy?'animate-spin':''} size={14}/>{busy?'读取中…':loaded?'刷新':'读取 Windows 通知'}
        </button>
      </div>}
      {error && (
        <p role="alert" className="px-6 text-sm text-[var(--md-sys-color-error)]">
          {error}
        </p>
      )}
      <ScrollArea className="min-h-0 flex-1" contentClassName="pl-5 pr-6">
        {visible.map((v) => {
          const [label, Icon] = kinds[v.kind];
          return (
            <div
              key={v.id}
              className="mb-2 flex items-center gap-1 rounded-[18px] pr-2"
              style={{
                background: v.read
                  ? 'var(--md-sys-color-surface-container)'
                  : 'var(--md-sys-color-secondary-container)',
                color: v.read
                  ? 'var(--md-sys-color-on-surface)'
                  : 'var(--md-sys-color-on-secondary-container)',
              }}
            >
              <button
                className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 p-3 text-left"
                onClick={() => {
                  setExpanded(expanded === v.id ? '' : v.id);
                  if (!v.read) update('read', v.id);
                }}
              >
                <span className="md3-icon-badge shrink-0">
                  <Icon size={18} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-[11px] opacity-80">
                    <span className="min-w-0 flex-1 truncate">{v.app || label}</span>
                    {!v.read && <span className="size-1.5 rounded-full bg-current" />}
                    <time className="ml-auto shrink-0 tabular-nums">
                      {new Date(v.time).toLocaleString('zh-CN', {
                        month: 'numeric',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                  </span>
                  <strong className={'block text-sm ' + (expanded === v.id ? 'break-all' : 'truncate')}>
                    {v.title}
                  </strong>
                  {v.detail && (
                    <span
                      className={
                        'block text-xs opacity-80 ' +
                        (expanded === v.id ? 'whitespace-pre-wrap break-all' : 'truncate')
                      }
                    >
                      {v.detail}
                    </span>
                  )}
                </span>
              </button>
              <button
                className="md3-icon-btn"
                aria-label={v.read ? '标为未读' : '标为已读'}
                data-aura-tip={v.read ? '标为未读' : '标为已读'}
                onClick={() => update(v.read ? 'unread' : 'read', v.id)}
              >
                {v.read ? <Mail size={15} /> : <MailOpen size={15} />}
              </button>
              <button
                className="md3-icon-btn"
                aria-label="移除通知"
                data-aura-tip="移除通知"
                onClick={() => update('remove', v.id)}
              >
                <Trash2 size={15} />
              </button>
            </div>
          );
        })}
        {ready && !visible.length && (filter!=='Windows'||(loaded&&!systemError&&!busy)) && (
          <div className="flex flex-col items-center gap-3 py-16 text-sm md3-muted">
            <Bell size={28} />
            暂无{filter === '全部' ? '' : filter}通知
          </div>
        )}
      </ScrollArea>
      <footer className="pref-footer">
        <button
          className="md3-btn md3-btn-text disabled:opacity-40"
          disabled={!target.some(v=>v.read)}
          onClick={() => update('clear')}
        >
          清除已读
        </button>
        <button
          className="md3-btn md3-btn-tonal disabled:opacity-40"
          disabled={!target.some(v=>!v.read)}
          onClick={() => update('read')}
        >
          <CheckCheck size={16} />
          全部已读
        </button>
      </footer>
    </>
  );
}
