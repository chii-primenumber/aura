import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { AppState, FolderWidget, WallpaperInfo } from '../types';
import { fitFolders } from '../utils/layout';

type Request =
  | { op: 'desktop' | 'list' | 'export' }
  | { op: 'create'; name: string; size: [number, number]; at: [number, number] | null }
  | { op: 'add'; folder: string; targets: string[] }
  | { op: 'remove'; folder: string; item: string }
  | { op: 'reorder'; folder: string; item: string; position: number }
  | { op: 'move'; folder: string; at: [number, number] }
  | { op: 'resize'; folder: string; size: [number, number] }
  | { op: 'rename'; folder: string; name: string }
  | { op: 'import'; folders: FolderWidget[]; preview: boolean };

type Context = {
  state: AppState;
  wallpaper: WallpaperInfo;
  busy: boolean;
  commit: (folders: FolderWidget[]) => Promise<void>;
};
const key = (value: string) => value.replaceAll('/', '\\').toLowerCase();

function resolve<T>(list: T[], query: string, match: (v: T) => string[], id?: (v: T) => string): T {
  const exact = id && list.find(v => id(v) === query);
  if (exact) return exact;
  const found = list.filter(v => match(v).some(s => key(s) === key(query)));
  if (found.length > 1) throw new Error('名称重复，请使用 ID 或完整路径：' + query);
  if (!found.length) throw new Error('未找到：' + query);
  return found[0];
}

const summary = (folders: FolderWidget[]) => folders.map(({ items, ...folder }) => ({
  ...folder, items: items.map(({ iconUrl, ...item }) => item),
}));

async function execute(req: Request, current: () => Context) {
  if (req.op === 'desktop') {
    return (await window.aura.listDesktopEntries()).map(({ iconUrl, ...entry }) => entry);
  }
  if (req.op === 'list') return summary(current().state.folders);
  if (req.op === 'export') return { version: 1, folders: current().state.folders };

  if (req.op === 'import') {
    const paths = [...new Set(req.folders.flatMap(f => f.items.map(i => i.targetPath)))];
    // Ignore untrusted icon URLs. Resolve icons locally, preserving missing shortcuts.
    const local = req.preview ? [] : await window.aura.importPaths(paths);
    const icons = new Map(local.map(i => [key(i.targetPath), i.iconUrl]));
    const ctx = current();
    const folders = fitFolders(req.folders.map(f => ({
      ...f, items: f.items.map(i => ({ ...i, iconUrl: icons.get(key(i.targetPath)) ?? '' })),
    })), ctx.state.settings, ctx.wallpaper);
    if (!req.preview) {
      if (ctx.busy) throw new Error('请先结束编辑或关闭弹窗');
      await ctx.commit(folders);
    }
    return { preview: req.preview, count: folders.length, folders: summary(folders) };
  }

  // Resolve the entire batch before changing the UI. Re-read live state after every async lookup.
  const targets = req.op === 'add' ? req.targets : [];
  const entries = targets.some(t => !/[\\/]/.test(t)) ? await window.aura.listDesktopEntries() : [];
  const paths = targets.map(t => /[\\/]/.test(t) ? t :
    resolve(entries, t, e => [e.name, e.targetPath.split(/[\\/]/).pop()!]).targetPath);
  const incoming = paths.length ? await window.aura.importPaths(paths) : [];
  if (incoming.length !== paths.length) throw new Error('无法读取部分路径，未添加任何项目');

  const ctx = current();
  if (ctx.busy) throw new Error('请先结束编辑或关闭弹窗');
  const { folders, settings } = ctx.state;
  const name = 'name' in req ? req.name.trim() : '';
  const original = 'folder' in req ? resolve(folders, req.folder, f => [f.title], f => f.id) : undefined;
  if ('name' in req && (!name || folders.some(f => f !== original && key(f.title) === key(name)))) {
    throw new Error('文件夹名称不能为空或重复');
  }
  let folder: FolderWidget;
  let added = 0;
  if (req.op === 'create') {
    const [x, y] = req.at ?? [16, 16];
    folder = { id: crypto.randomUUID(), title: name, x, y, cols: req.size[0], rows: req.size[1], items: [] };
  } else {
    if (!original) throw new Error('缺少文件夹');
    folder = { ...original, items: original.items.slice() };
    switch (req.op) {
      case 'rename': folder.title = name; break;
      case 'move': [folder.x, folder.y] = req.at; break;
      case 'resize': [folder.cols, folder.rows] = req.size; break;
      case 'add': {
        const seen = new Set(folder.items.map(i => key(i.targetPath)));
        for (const item of incoming) {
          if (seen.has(key(item.targetPath))) continue;
          seen.add(key(item.targetPath));
          folder.items.push(item);
          added++;
        }
        break;
      }
      case 'remove':
      case 'reorder': {
        const item = resolve(folder.items, req.item, i => [i.name, i.targetPath], i => i.id);
        const count = folder.items.length;
        folder.items.splice(folder.items.indexOf(item), 1);
        if (req.op === 'reorder') {
          if (req.position < 1 || req.position > count) throw new Error('序号超出范围');
          folder.items.splice(req.position - 1, 0, item);
        }
        break;
      }
    }
  }
  if (['create', 'move', 'resize'].includes(req.op)) {
    const placed = fitFolders([...folders.filter(f => f !== original), folder], settings, ctx.wallpaper);
    folder = placed[placed.length - 1];
  }
  await ctx.commit(original ? folders.map(f => f === original ? folder : f) : [...folders, folder]);
  return { folder: summary([folder])[0], ...(req.op === 'add' ? { added, skipped: paths.length - added } : {}) };
}

export function connectAgent(current: () => Context) {
  let active = true;
  let queue = Promise.resolve();
  const enqueue = (id: string) => {
    if (!active) return;
    queue = queue.then(async () => {
      let result: unknown = null;
      let error: string | null = null;
      try {
        const req = await invoke<Request>('agent_read', { id });
        result = await execute(req, current);
      } catch (e) { error = e instanceof Error ? e.message : String(e); }
      await invoke('agent_reply', { id, result, error });
    }).catch(e => console.error('Agent reply failed', e));
  };
  const off = listen<string>('aura://agent', e => enqueue(e.payload));
  void off.then(async () => {
    if (active) (await invoke<string[]>('agent_ready')).forEach(enqueue);
  });
  return () => { active = false; void off.then(fn => fn()); };
}
