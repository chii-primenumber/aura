import React, { useEffect, useState } from 'react';
import { isTauri, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { motion } from 'motion/react';
import { CalendarDays, CheckCheck, CircleUserRound, FileKey2, RefreshCw } from 'lucide-react';
import { SPRINGS } from '../motion/tokens';

interface Status {
  configured: boolean;
  builtIn?: boolean;
  email: string;
  canEvents: boolean;
  canTasks: boolean;
  canMail: boolean;
  mailMode: '' | 'imap' | 'oauth';
  events: boolean;
  tasks: boolean;
  last: number;
  paused: boolean;
  busy: boolean;
  message: string;
  error: string;
  newEvents: boolean;
  newTasks: boolean;
}
type Source = 'events' | 'tasks';
type Options = Partial<Pick<Status, Source | 'paused'>> & { upload?: boolean; mail?: boolean };
let demo:Status = {configured:true,builtIn:true,email:'',canEvents:true,canTasks:true,canMail:false,mailMode:'',events:false,tasks:false,last:0,
  paused:false,busy:false,message:'',error:'',newEvents:true,newTasks:true};
async function request(action:string, options:Options = {}) {
  if (isTauri()) return invoke<Status>('google_action',{ action, options });
  if (action === 'import') demo = { ...demo, configured:true };
  if (action === 'login') demo = { ...demo, email:'aura@example.com' };
  if (action === 'update') {
    const nextMailMode = options.mail === undefined ? demo.mailMode : options.mail ? 'oauth' : '';
    demo = { ...demo, ...options, mailMode: nextMailMode, newEvents:demo.newEvents && !options.events, newTasks:demo.newTasks && !options.tasks };
  }
  if (action === 'sync') demo = { ...demo,last:Date.now() };
  if (action === 'disconnect') demo = { ...demo,email:'',events:false,tasks:false,mailMode:'',last:0,paused:false };
  return demo;
}

export default function GoogleSyncSection({renderSwitch}:{
  renderSwitch:(label:string,checked:boolean,action:()=>void,busy?:boolean)=>React.ReactNode
}) {
  const [status,setStatus]=useState<Status>();
  const [error,setError]=useState('');
  const [pending,setPending]=useState('');
  const [confirm,setConfirm]=useState<Source|'disconnect'>();
  const [upload,setUpload]=useState(false);
  useEffect(()=>{
    let live=true;
    const refresh=()=>void request('status').then(s=>{ if(live){setStatus(s);setConfirm(undefined);} }).catch(e=>{if(live)setError(String(e));});
    const stops=isTauri() ? [
      listen<Status>('aura://google-status',e=>{if(live)setStatus(e.payload);}),
      listen('aura://data-dir-changed',refresh),
      listen('mail-accounts-changed',refresh)
    ] : [];
    refresh();
    return ()=>{ live=false; stops.forEach(p=>void p.then(stop=>stop())); };
  },[]);
  const run=async(action:string,options?:Options)=>{
    setPending(action);setError('');
    try {
      const s=await request(action,options);
      if(s)setStatus(s);
      setConfirm(undefined);setUpload(false);
    } catch(e){setError(String(e));}
    finally{setPending('');}
  };
  const busy=!!pending || !!status?.busy;
  const enabled=!!(status?.tasks || status?.events);
  const update=(patch:Options)=>run('update',{events:status?.events,tasks:status?.tasks,paused:status?.paused,...patch});
  const toggle=(source:Source)=>{
    if(!status)return;
    if(!status[source]){setUpload(false);setConfirm(source);}
    else void update({[source]:false});
  };
  const btn='md3-btn md3-btn-tonal px-3 py-1.5 text-xs disabled:opacity-50';
  const primary='md3-btn md3-btn-filled px-3 py-1.5 text-xs disabled:opacity-50';
  return <motion.div initial={{opacity:0,y:-4}} animate={{opacity:1,y:0}} transition={SPRINGS.snappy}>
    {status && !status.email && <div className="flex flex-wrap items-center gap-2 px-4 pb-4">
      {pending==='login' ? <>
        <span className="flex-1 text-xs md3-muted">等待浏览器授权…</span>
        <button className={btn} onClick={()=>void request('cancel')}>取消登录</button>
      </> : <>
        {status.configured && <button className={primary} disabled={busy} onClick={()=>void run('login')}>
          <CircleUserRound size={15}/>使用 Google 登录</button>}
        {!status.builtIn && <button className={btn} disabled={busy} onClick={()=>void run('import')}>
          <FileKey2 size={15}/>{status.configured?'更换客户端':'导入 OAuth 客户端 JSON'}</button>}
      </>}
    </div>}
    {status?.email && <>
      <div className="pref-row">
        <span className="flex min-w-0 items-center gap-2 text-[13px]"><CircleUserRound size={17}/><span className="truncate">{status.email}</span></span>
        <button className="md3-btn md3-btn-text shrink-0 text-xs" disabled={busy} onClick={()=>setConfirm('disconnect')}>断开连接</button>
      </div>
      {confirm==='disconnect' ? <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
        <span className="flex-1 text-xs md3-muted">断开后保留两端数据</span>
        <button className={btn} onClick={()=>setConfirm(undefined)}>取消</button>
        <button className={primary} disabled={busy} onClick={()=>void run('disconnect')}>确认断开</button>
      </div> : <>
        {status.canEvents && renderSwitch('Google 日历 · 主日历',status.events,()=>toggle('events'),busy || !!confirm)}
        {status.canTasks && renderSwitch('Google Tasks · 默认清单',status.tasks,()=>toggle('tasks'),busy || !!confirm)}
        {status.canMail && (status.mailMode === 'imap' ? (
          <div className="pref-row">
            <span className="text-[13px]">Gmail · 邮箱</span>
            <span className="text-xs md3-muted">IMAP 密码优先</span>
          </div>
        ) : (
          renderSwitch('Gmail · 免密码邮箱', status.mailMode === 'oauth', () => void run('update', { mail: status.mailMode !== 'oauth' }), busy || !!confirm)
        ))}
        {confirm && <div className="mx-3 mb-3 rounded-[18px] bg-[var(--md-sys-color-surface-container-highest)] py-2">
          <div className="flex items-center gap-2 px-4 py-2 text-[13px] font-medium">
            {confirm==='events'?<CalendarDays size={16}/>:<CheckCheck size={16}/>}
            {confirm==='events'?'日程':'待办'}的新增、修改与删除将双向同步
          </div>
          {(confirm==='events'?status.newEvents:status.newTasks) &&
            renderSwitch('同时上传已有本地内容',upload,()=>setUpload(!upload),busy)}
          <div className="flex justify-end gap-2 px-3 py-1">
            <button className={btn} disabled={busy} onClick={()=>setConfirm(undefined)}>取消</button>
            <button className={primary} disabled={busy} onClick={()=>void update({[confirm]:true,paused:false,upload})}>开启同步</button>
          </div>
        </div>}
        {enabled && !confirm && <>
          {renderSwitch('暂停同步',status.paused,()=>void update({paused:!status.paused}),busy)}
          <div className="pref-row flex-wrap">
            <span role="status" className="text-xs md3-muted">{status.busy?'正在同步…':status.paused?'同步已暂停':
              status.last?'上次同步 · '+new Date(status.last).toLocaleString():'等待首次同步'}</span>
            {!status.paused && <button disabled={busy} className={btn} onClick={()=>void run('sync')}>
              <RefreshCw size={14} className={status.busy?'animate-spin':''}/>立即同步</button>}
          </div>
        </>}
        {(!status.canEvents || !status.canTasks || status.error) &&
          <button disabled={busy} className="md3-btn md3-btn-text mx-3 mb-2 text-xs" onClick={()=>void run('login')}>重新授权</button>}
        {pending==='login' && <button className={btn} onClick={()=>void request('cancel')}>取消登录</button>}
      </>}
    </>}
    {status?.message && <p className="px-4 pb-3 text-xs md3-muted">{status.message}</p>}
    {(error || status?.error) && <p className="break-words px-4 pb-3 text-xs text-[var(--md-sys-color-error)]" role="alert">{error||status?.error}</p>}
  </motion.div>;
}
