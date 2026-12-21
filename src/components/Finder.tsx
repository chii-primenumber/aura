import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import {
  Archive,
  CalendarDays,
  Check,
  CheckSquare,
  ChevronLeft,
  File,
  FileImage,
  FileText,
  Folder,
  FolderOpen,
  Layers,
  Music,
  Notebook,
  RefreshCw,
  Search,
  Square,
  Zap,
} from 'lucide-react';
import { ScrollArea, HorizontalScrollArea } from './ScrollArea';
import { DESKTOP, getCabinetConfig, pathKey } from '../utils/cabinet';
import {
  category,
  flagDuplicates,
  matchesGroup,
  indexHit,
  type Hit,
  type Transliterator,
} from '../utils/finder';
import type { PlannerData } from '../utils/planner';
import type { FolderItem, UtilityConfig } from '../types';
import type { Props } from './DesktopTools';

const actions: Hit[] = [
  {name:'使用引导',source:'快捷操作',action:'open-guide'},
  { name: '智能文件管理', source: '快捷操作', action: 'open-files' },
  { name: '通知中心', source: '快捷操作', action: 'open-inbox' },
  { name: '切换布局', source: '快捷操作', action: 'open-layouts' },
  { name: '添加小组件', source: '快捷操作', action: 'open-widget-gallery' },
  { name: '打开设置', source: '快捷操作', action: 'open-settings' },
];
const sources = [
  ['桌面', DESKTOP],
  ['下载', 'aura:downloads'],
  ['文档目录', 'aura:documents'],
] as const;
const types = [
  '全部',
  '未收纳',
  '近 7 天',
  '大文件',
  '疑似重复',
  '文档',
  '图片',
  '影音',
  '压缩包',
  '文件夹',
  '安装包',
  '应用',
  '其他',
];
const searchTypes = ['全部', '应用', '文件', '文件夹', '待办', '日程', '备忘录', '操作'];
const icons: Record<string, typeof File> = {
  图片: FileImage,
  文件夹: Folder,
  应用: Layers,
  操作: Zap,
  待办: CheckSquare,
  日程: CalendarDays,
  文档: FileText,
  备忘录: Notebook,
  压缩包: Archive,
  影音: Music,
};
let appCache: { until: number; rows: Hit[] } | undefined;
async function startMenu() {
  if (appCache && appCache.until > Date.now()) return appCache.rows;
  const rows = (await invoke<[string, string][]>('start_menu_entries')).map(([name, path]) => ({
    name,
    path,
    source: '开始菜单',
    app: true,
  }));
  appCache = { rows, until: Date.now() + 120000 };
  return rows;
}
const formatSize = (n: number) =>
  n < 1024
    ? n + ' B'
    : n < 1048576
      ? Math.ceil(n / 1024) + ' KB'
      : n < 1073741824
        ? (n / 1048576).toFixed(1) + ' MB'
        : (n / 1073741824).toFixed(1) + ' GB';
const byName = new Intl.Collator('zh-CN', { numeric: true });
const asHit = (item: FolderItem, source: string): Hit => ({
  name: item.name,
  source,
  path: item.targetPath,
  folder: item.kind === 'folder',
  app: item.kind === 'app',
  size: item.size,
  modified: item.modified,
});
async function inventory(path: string) {
  if (isTauri()) return invoke<FolderItem[]>('browse_files', { path });
  return (await window.aura.listDirectory(path, ''))?.items ?? [];
}
export default function Finder({ state, mode, onClose, displayId, command }: Props) {
  const files = mode === 'files';
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('全部');
  const [source, setSource] = useState('所有位置');
  const [sort, setSort] = useState('最新');
  const [index, setIndex] = useState(0);
  const [navigating, setNavigating] = useState(false);
  const [limit, setLimit] = useState(60);
  const [detail, setDetail] = useState<Hit>();
  const [extra, setExtra] = useState<Hit[]>([]);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState('');
  const [romanize, setRomanize] = useState<Transliterator>();
  const phonetics = useRef(new Map<string, string>());
  const workerRef = useRef<Worker | undefined>(undefined);
  useEffect(
    () => () => {
      workerRef.current?.terminate();
      workerRef.current = undefined;
    },
    [],
  );
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [collect, setCollect] = useState(false);
  const [title, setTitle] = useState('');
  const current = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [base] = useState(() => {
    const rows: Hit[] = [];
    const dirs = new Map<string, string>(sources.map(([label, path]) => [path, label]));
    const cabinets: { id: string; name: string }[] = [];
    state.icons?.forEach((i) => rows.push(asHit(i.item, '独立图标')));
    state.folders.forEach((f) => f.items.forEach((i) => rows.push(asHit(i, f.title))));
    state.widgets?.forEach((w) => {
      if (w.kind === 'file-cabinet') {
        const cfg = getCabinetConfig(w);
        if (cfg.mappedPath) {
          if (!dirs.has(cfg.mappedPath)) dirs.set(cfg.mappedPath, cfg.title);
        } else {
          rows.push(...cfg.items.map((i) => asHit(i, cfg.title)));
          if (w.monitor === displayId || !w.monitor) cabinets.push({ id: w.id, name: cfg.title });
        }
      }
      if (!files && w.kind === 'memo') {
        const text = (w.config as UtilityConfig)?.text?.trim();
        if (text) rows.push({ name: text.split('\n')[0], source: '备忘录', body: text });
      }
    });
    return { rows, dirs, cabinets };
  });
  useEffect(() => {
    let live = true;
    const errors: string[] = [];
    const append = (rows: Hit[]) => {
      if (live) setExtra((old) => old.concat(rows));
    };
    const dirs = [...base.dirs];
    const metadata = async () => {
      if (!files || !isTauri()) return;
      const items = base.rows.filter((h) => h.path && /^[a-z]:[\\/]/i.test(h.path));
      if (!items.length) return;
      try {
        const rows = await invoke<[string, number, number][]>('cabinet_metadata', {
          paths: items.map((h) => h.path),
        });
        const meta = new Map(
          rows.map(([path, date, size]) => [path, { modified: date - 11644473600000, size }]),
        );
        append(items.map((h) => ({ ...h, ...meta.get(h.path!) })));
      } catch {
        errors.push('收纳文件属性');
      }
    };
    const worker = async () => {
      while (live && dirs.length) {
        const [path, label] = dirs.shift()!;
        try {
          append((await inventory(path)).map((i) => asHit(i, label)));
        } catch {
          errors.push(label);
        }
      }
    };
    const planner = async () => {
      if (files || !isTauri()) return;
      try {
        const p = await invoke<PlannerData>('planner_load');
        append([
          ...p.tasks.map((t) => ({
            name: t.title,
            source: '待办',
            body: [
              t.done ? '已完成' : '未完成',
              t.dueDate,
              t.dueTime,
              t.notes,
              ...(t.subtasks ?? []).map((s) => s.text),
            ]
              .filter(Boolean)
              .join('\n'),
          })),
          ...p.events.map((t) => ({
            name: t.title,
            source: '日程',
            body: [t.startDate, t.startTime, t.location, t.notes].filter(Boolean).join('\n'),
          })),
        ]);
      } catch {
        errors.push('日程与待办');
      }
    };
    setExtra([]);
    setLoading(true);
    setError('');
    void Promise.all([
      worker(),
      worker(),
      planner(),
      metadata(),
      !files && isTauri()
        ? startMenu()
            .then(append)
            .catch(() => errors.push('开始菜单'))
        : null,
    ]).then(() => {
      if (live) {
        setLoading(false);
        if (errors.length) setError('无法读取 · ' + errors.join('、'));
      }
    });
    return () => {
      live = false;
    };
  }, [base, files, reload]);
  const latin = /[a-z]/i.test(query);
  const indexed = useMemo(() => {
    const seen = new Map<string, Hit>();
    const rows: Hit[] = [];
    const collected = new Set(base.rows.map((h) => h.path && pathKey(h.path)));
    for (const h of [...base.rows, ...extra, ...(files ? [] : actions)]) {
      if (!h.path) {
        rows.push(h);
        continue;
      }
      const k = pathKey(h.path);
      if (source !== '所有位置' && (source === 'Aura 收纳' ? !collected.has(k) : h.source !== source))
        continue;
      const existing = seen.get(k);
      if (existing) {
        if (h.modified) Object.assign(existing, { modified: h.modified, size: h.size });
        continue;
      }
      const clone = { ...h, collected: collected.has(k) };
      seen.set(k, clone);
      rows.push(clone);
    }
    if (files) flagDuplicates(rows);
    return rows.map(indexHit);
  }, [base, extra, source, files]);
  useEffect(() => {
    if (!latin) return;
    const cache = phonetics.current;
    const names: string[] = [];
    for (const { hit } of indexed) {
      const name = hit.name.toLowerCase();
      if (cache.has(name) || !/\p{Script=Han}/u.test(name)) continue;
      cache.set(name, '');
      names.push(name);
    }
    if (!names.length) return;
    if (!workerRef.current) {
      const worker = new Worker(new URL('../utils/phonetic.worker.ts', import.meta.url), { type: 'module' });
      workerRef.current = worker;
      worker.onmessage = (e: MessageEvent<[string, string][]>) => {
        for (const [name, value] of e.data) cache.set(name, value);
        setRomanize(() => (text: string) => cache.get(text) ?? '');
      };
      worker.onerror = () => setError('拼音索引加载失败');
    }
    workerRef.current.postMessage(names);
  }, [indexed, latin]);
  const hits = useMemo(() => {
    const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const now = Date.now();
    const scored = [];
    for (const r of indexed) {
      if (!matchesGroup(r.hit, group, now)) continue;
      const score = words.length ? r.score(words, romanize) : 0;
      if (score >= 0) scored.push({ hit: r.hit, score });
    }
    if (files || words.length)
      scored.sort(
        (a, b) =>
          b.score - a.score ||
          (files
            ? sort === '名称'
              ? byName.compare(a.hit.name, b.hit.name)
              : sort === '大小'
                ? (b.hit.size ?? 0) - (a.hit.size ?? 0)
                : (b.hit.modified ?? 0) - (a.hit.modified ?? 0)
            : 0),
      );
    return scored.map((r) => r.hit);
  }, [indexed, query, romanize, group, sort, files]);
  function reset() {
    setNavigating(false);
    setIndex(0);
    setLimit(60);
    setDetail(undefined);
  }
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest' });
  }, [index, query, source, group, sort]);
  async function open(h: Hit) {
    if (h.action) {
      command({ action: h.action });
      return;
    }
    if (!h.path) {
      setDetail(h);
      return;
    }
    try {
      if ((await window.aura.launchItem(h.path)).ok) {
        onClose();
        return;
      }
    } catch {}
    setError('无法打开「' + h.name + '」');
  }
  function reveal(h: Hit) {
    if (h.path)
      void window.aura
        .openItemLocation(h.path)
        .then(onClose)
        .catch(() => setError('无法打开文件位置'));
  }
  function toggle(path: string) {
    setChosen((old) => {
      const next = new Set(old);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }
  const chip = (label: string, active: boolean, onClick: () => void) => (
    <button
      key={label}
      aria-pressed={active}
      onClick={onClick}
      className={
        'md3-chip shrink-0 cursor-pointer whitespace-nowrap px-3 py-1 text-xs ' +
        (active ? 'md3-chip-active' : '')
      }
    >
      {label}
    </button>
  );
  const send = (cabinet?: string) =>
    command({ action: 'collect', cabinet, title: title.trim(), paths: [...chosen] });
  if (collect)
    return (
      <>
        <div className="mx-6 mb-4 flex items-center gap-2">
          <button className="md3-icon-btn" aria-label="返回" onClick={() => setCollect(false)}>
            <ChevronLeft size={18} />
          </button>
          <label className="md3-search-bar min-w-0 flex-1">
            <input
              autoFocus
              maxLength={40}
              placeholder="新文件柜名称"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <button
            className="md3-btn md3-btn-filled disabled:opacity-40"
            disabled={!title.trim()}
            onClick={() => send()}
          >
            新建并收纳
          </button>
        </div>
        <ScrollArea className="min-h-0 flex-1" contentClassName="pl-5 pr-6">
          {base.cabinets.map((c) => (
            <button key={c.id} className="md3-menu-item" onClick={() => send(c.id)}>
              <Archive size={17} />
              <span className="flex-1 truncate text-left">{c.name}</span>收纳 {chosen.size} 项
            </button>
          ))}
        </ScrollArea>
      </>
    );
  return (
    <>
      <div className="mx-6 mb-3 flex shrink-0 items-center gap-2">
        <label className="md3-search-bar min-w-0 flex-1">
          <Search size={17} />
          <input
            autoFocus
            ref={input}
            placeholder={files ? '筛选文件名、类型或路径' : '搜索应用、文件、日程、待办或操作'}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              reset();
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter' && hits[index]) {
                if (e.ctrlKey) reveal(hits[index]);
                else void open(hits[index]);
              }
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setDetail(undefined);
                const next = Math.max(0, Math.min(hits.length - 1, index + (e.key === 'ArrowDown' ? 1 : -1)));
                if (next >= limit) setLimit(limit + 60);
                setNavigating(true);
                setIndex(next);
              }
            }}
          />
        </label>
        {files && (
          <button
            className="md3-icon-btn"
            aria-label="刷新文件"
            disabled={loading}
            onClick={() => {
              setReload((r) => r + 1);
              reset();
            }}
          >
            <RefreshCw size={17} className={loading ? 'animate-spin' : ''} />
          </button>
        )}
      </div>
      {files && (
        <HorizontalScrollArea className="mx-6 shrink-0" contentClassName="flex gap-1.5 pb-2">
          {Array.from(new Set(['所有位置', 'Aura 收纳', ...base.dirs.values()])).map((s) =>
            chip(s, s === source, () => {
              setSource(s);
              reset();
            }),
          )}
        </HorizontalScrollArea>
      )}
      <HorizontalScrollArea className="mx-6 shrink-0" contentClassName="flex gap-1.5 pb-3">
        {(files ? types : searchTypes).map((g) =>
          chip(g, g === group, () => {
            setGroup(g);
            reset();
            input.current?.focus();
          }),
        )}
      </HorizontalScrollArea>
      {error && (
        <p role="alert" className="px-6 py-1 text-xs text-[var(--md-sys-color-error)]">
          {error}
        </p>
      )}
      <ScrollArea className="min-h-0 flex-1" contentClassName="pl-5 pr-6 pb-2">
        {detail ? (
          <div className="px-2">
            <button
              className="md3-btn md3-btn-text"
              onClick={() => {
                setDetail(undefined);
                input.current?.focus();
              }}
            >
              返回结果
            </button>
            <h3 className="break-all font-semibold">{detail.name}</h3>
            <p className="mt-2 whitespace-pre-wrap break-all text-sm md3-muted">{detail.body}</p>
          </div>
        ) : (
          hits.slice(0, limit).map((h, i) => {
            const Icon = icons[category(h)] ?? File;
            const checked = !!h.path && chosen.has(h.path);
            return (
              <div
                key={h.path ?? 'note' + i}
                className="flex items-center gap-1 rounded-[15px] pr-1"
                style={
                  (files ? checked || (navigating && i === index) : i === index)
                    ? {
                        background: 'var(--md-sys-color-secondary-container)',
                        color: 'var(--md-sys-color-on-secondary-container)',
                      }
                    : undefined
                }
              >
                {files && h.path && (
                  <button
                    className="md3-icon-btn shrink-0"
                    aria-label={'选择 ' + h.name}
                    aria-pressed={checked}
                    onClick={() => toggle(h.path!)}
                  >
                    {checked ? <Check size={17} /> : <Square size={16} />}
                  </button>
                )}
                <button
                  ref={i === index ? current : null}
                  className="md3-menu-item min-w-0 flex-1 text-left"
                  onClick={() => void open(h)}
                >
                  <Icon size={17} className="shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{h.name}</span>
                    <span className="block truncate text-xs opacity-70">
                      {h.source}
                      {h.path && ' · ' + h.path}
                    </span>
                  </span>
                  {files && (
                    <span className="text-right text-[11px] tabular-nums opacity-75">
                      {h.modified && new Date(h.modified).toLocaleDateString()}
                      <br />
                      {!h.folder && h.size != null && formatSize(h.size)}
                    </span>
                  )}
                </button>
                {h.path && (
                  <button
                    className="md3-icon-btn shrink-0"
                    aria-label="打开文件位置"
                    data-aura-tip="打开文件位置 · Ctrl + Enter"
                    onClick={() => reveal(h)}
                  >
                    <FolderOpen size={16} />
                  </button>
                )}
              </div>
            );
          })
        )}
        {!detail && hits.length > limit && (
          <button className="md3-btn md3-btn-text" onClick={() => setLimit(limit + 60)}>
            更多结果（{hits.length - limit}）
          </button>
        )}
        {!hits.length && (
          <div className="py-8 text-center text-sm md3-muted">{loading ? '搜索中…' : '没有匹配的结果'}</div>
        )}
      </ScrollArea>
      {files && (
        <footer className="pref-footer flex-wrap gap-1">
          {chosen.size ? (
            <button className="md3-btn md3-btn-text" onClick={() => setChosen(new Set())}>
              取消选择
            </button>
          ) : (
            <span className="text-xs md3-muted">{hits.length} 项</span>
          )}
          <div className="flex gap-1">
            {['最新', '大小', '名称'].map((s) =>
              chip(s, s === sort, () => {
                setSort(s);
                reset();
              }),
            )}
          </div>
          <button
            className="md3-btn md3-btn-tonal disabled:opacity-40"
            disabled={!chosen.size}
            onClick={() => {
              setTitle(group === '全部' ? '文件收纳' : group);
              setCollect(true);
            }}
          >
            <Archive size={15} />
            收纳{chosen.size ? ' ' + chosen.size + ' 项' : ''}
          </button>
        </footer>
      )}
    </>
  );
}
