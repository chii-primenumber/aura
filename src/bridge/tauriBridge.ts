import { WIDGET_REGISTRY } from '../widgets/registry';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  AppState,
  AuraBridge,
  DesktopEntry,
  FolderItem,
  Rect,
  WallpaperInfo,
} from '../types';

export interface NativeFileDropEvent {
  phase: 'over' | 'leave' | 'drop';
  paths: string[];
  x: number;
  y: number;
}

function installBrowserPreviewBridge(): void {
  const previewBg =
    'radial-gradient(circle at 78% 18%, #fde68a 0%, rgba(251, 191, 36, 0.24) 16%, transparent 40%), ' +
    'radial-gradient(ellipse 85% 65% at 15% 95%, #1d4ed8 0%, transparent 65%), ' +
    'radial-gradient(ellipse 75% 60% at 88% 92%, #7c3aed 0%, transparent 68%), ' +
    'linear-gradient(150deg, #0f172a 0%, #1e293b 48%, #312e81 100%)';
  if (typeof document !== 'undefined') {
    document.body.style.background = previewBg;
  }

  let memState: AppState = {
    folders: [
      {
        id: 'f-preview',
        title: '常用工具',
        x: 24,
        y: 460,
        cols: 2,
        rows: 2,
        items: Array.from({ length: 18 }, (_, i) => ({
          id: `pv-item-${i}`,
          name: `应用 ${i + 1}`,
          kind: 'app' as const,
          targetPath: `C:\\Windows\\notepad.exe?i=${i}`,
          iconUrl: '',
        })),
      },
    ],
    icons: [],
    widgets: [
      {
        id: 'c-preview',
        kind: 'file-cabinet',
        x: 220,
        y: 460,
        cols: 3,
        rows: 3,
        config: {
          title: '工作文档',
          layout: 'list',
          items: Array.from({ length: 5 }, (_, i) => ({
            id: `cab-item-${i}`,
            name: `文档 ${i + 1}.pdf`,
            kind: 'file' as const,
            targetPath: `C:\\Users\\Demo\\Documents\\doc-${i + 1}.pdf`,
            iconUrl: '',
          })),
        },
      },
      {
        id: 'w-bento',
        kind: 'weather-clock',
        x: 24,
        y: 24,
        cols: 4,
        rows: 2,
        config: { style: 'bento-hero', city: '杭州', latitude: 30.2741, longitude: 120.1551, use24Hour: true, unit: 'C' },
      },
      {
        id: 'w-scallop',
        kind: 'weather-clock',
        x: 420,
        y: 24,
        cols: 2,
        rows: 2,
        config: { style: 'pixel-scallop', city: '杭州', latitude: 30.2741, longitude: 120.1551, use24Hour: true, unit: 'C' },
      },
      {
        id: 'w-pill',
        kind: 'weather-clock',
        x: 620,
        y: 24,
        cols: 4,
        rows: 1,
        config: { style: 'kinetic-pill', city: '杭州', latitude: 30.2741, longitude: 120.1551, use24Hour: true, unit: 'C' },
      },
      {
        id: 'w-dial',
        kind: 'weather-clock',
        x: 620,
        y: 146,
        cols: 2,
        rows: 2,
        config: { style: 'sunburst-dial', city: '杭州', latitude: 30.2741, longitude: 120.1551, use24Hour: true, unit: 'C' },
      },
      {
        id: 'w-editorial',
        kind: 'weather-clock',
        x: 820,
        y: 146,
        cols: 2,
        rows: 2,
        config: { style: 'stacked-editorial', city: '杭州', latitude: 30.2741, longitude: 120.1551, use24Hour: true, unit: 'C' },
      },
      {
        id: 'w-ribbon',
        kind: 'weather-clock',
        x: 24,
        y: 256,
        cols: 4,
        rows: 2,
        config: { style: 'atmospheric-ribbon', city: '杭州', latitude: 30.2741, longitude: 120.1551, use24Hour: true, unit: 'C' },
      },
    ],
    settings: {
      expandMode:
        typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).get('mode') === 'bubble'
          ? 'bubble'
          : 'hyperos',
      glassTheme: 'dark',
      material: 'liquid',
      refraction: 35,
      cardRadius: 24,
      glassOpacity: 0.34,
      blurAmount: 24,
      iconSize: 56,
      showFolderTitle: true,
      showExpandedLabels: true,
      snapToGrid: true,
      launchAtLogin: false,
      pinToDesktop: true,
      weekStartsOn: 'monday',
      onboardingCompleted: true,
    },
  };

  const params = new URLSearchParams(window.location.search);
  const requestedMat = params.get('material');
  if (
    requestedMat === 'liquid' ||
    requestedMat === 'clear' ||
    requestedMat === 'frost' ||
    requestedMat === 'google' ||
    requestedMat === 'aurora' ||
    requestedMat === 'ceramic'
  ) {
    memState.settings.material = requestedMat;
  }
  if (params.has('light')) memState.settings.glassTheme = 'light';
  else if (params.has('dark')) memState.settings.glassTheme = 'dark';
  if (params.get('weekStart') === 'sunday') memState.settings.weekStartsOn = 'sunday';
  if (params.get('preview') === 'onboarding') {
    memState.settings.onboardingCompleted = false;
    memState.widgets = [];
    memState.folders = [
      {
        id: 'f-onb-large',
        title: '常用应用',
        x: 960,
        y: 160,
        cols: 2,
        rows: 2,
        items: Array.from({ length: 6 }, (_, i) => ({
          id: `onb-item-${i}`,
          name: `应用 ${i + 1}`,
          kind: 'app' as const,
          targetPath: `C:\\Windows\\notepad.exe?onb=${i}`,
          iconUrl: '',
        })),
      },
      {
        id: 'f-onb-small',
        title: '快捷收纳',
        x: 960,
        y: 390,
        cols: 1,
        rows: 1,
        items: Array.from({ length: 4 }, (_, i) => ({
          id: `onb-s-${i}`,
          name: `工具 ${i + 1}`,
          kind: 'app' as const,
          targetPath: `C:\\Windows\\notepad.exe?onbs=${i}`,
          iconUrl: '',
        })),
      },
    ];
  }
  if (params.get('preview') === 'utilities') {
    memState.folders = [];
    memState.widgets = [];
    memState.settings.showFolderTitle = false;
    memState.settings.iconSize = Number(params.get('icon')) || 56;
    memState.settings.material = requestedMat === 'google' ? 'google' : memState.settings.material;
    memState.settings.glassTheme = params.has('light') ? 'light' : 'dark';
    const pitch = Math.round(memState.settings.iconSize * 1.44) + Math.max(10, Math.round(memState.settings.iconSize * .22));
    let col = 0, row = 0, tallest = 0;
    const kindFilter = params.get('kind');
    const previewKinds = (['calendar','music','resources','controls','notifications','mail','memo','todo'] as const)
      .filter((k) => !kindFilter || k === kindFilter);
    for (const kind of previewKinds) {
      const def = WIDGET_REGISTRY[kind];
      for (const style of def.styles) {
        const sizes = params.has('all') ? style.supportedSizes : [{cols:style.defaultCols,rows:style.defaultRows}];
        for (const {cols, rows} of sizes) {
          if ((col+cols)*pitch+32 > window.innerWidth) {row+=tallest;col=0;tallest=0;}
          const id = style.id+'-'+cols+'-'+rows;
          memState.widgets.push({kind,id,x:16+col*pitch,y:16+row*pitch,cols,rows,
            config:{...def.createDefaultConfig(style.id),
              ...(kind==='memo'?{text:'周六下午\n带上相机和野餐垫'}:{}),
              ...(kind==='todo'?{tasks:['整理照片','预约球场','取快递'].map((text,i)=>({id:id+i,text,done:!i}))}:{})}});
          col+=cols; tallest=Math.max(tallest,rows);
        }
      }
    }
  }

  const getWp = (): WallpaperInfo => ({
    url: null,
    screenWidth: window.innerWidth,
    screenHeight: window.innerHeight,
    workAreaX: 0,
    workAreaY: 0,
    workAreaWidth: window.innerWidth,
    workAreaHeight: window.innerHeight,
    isDark: true,
  });

  if(params.get('preview')==='showcase'){
    memState.settings.showFolderTitle=false;
    memState.folders=[];
    memState.widgets=[];
    const examples=[
      ['calendar','month',3,3,0,0],['todo','check',3,3,3,0],['music','record',3,2,6,0],
      ['memo','paper',3,3,0,3],['resources','graph',3,3,3,3],['controls','panel',3,4,6,2],
    ] as const;
    for(const [kind,style,cols,rows,x,y] of examples){
      memState.widgets.push({kind,id:kind,x:40+x*100,y:32+y*100,cols,rows,
        config:{...WIDGET_REGISTRY[kind].createDefaultConfig(style),...(kind==='memo'?{text:'周末计划\n\n带上相机和野餐垫\n去湖边看落日\n\n记得给薄荷浇水'}:{})}});
    }
  }
  let previewDataDir = 'C:\\Users\\Demo\\AppData\\Roaming\\Aura';
  const defaultPreviewDir = previewDataDir;
  let previewDesktopShortcut = false;
  let previewDesktopIconsVisible = true;
  let previewContextMenu = false;

  window.aura = {
    getState: async () => memState,
    saveState: async (next) => {
      memState = next;
    },
    getWallpaper: async () => getWp(),
    refreshWallpaper: async () => getWp(),
    listDesktopEntries: async () => [],
    importPaths: async paths => paths.map(targetPath=>({id:crypto.randomUUID(),targetPath,
      name:targetPath.split('\\').at(-1)!,kind:'file',iconUrl:''})),
    pickFiles: async () => [],
    pickMapping: async () => 'C:\\Demo',
    listDirectory: async (path, previous) => previous === path ? null : ({
      revision: path,
      items: (path === 'aura:desktop' ? ['桌面笔记.txt','临时文件.pdf','项目'] :
        path==='aura:downloads'?['课程资料.zip','报告草稿.docx','旅行照片.jpg','旅行照片 (1).jpg']:
        path==='aura:documents'?['会议记录.md']:path === 'C:\\Demo' ? ['项目', '说明.txt'] : ['笔记.txt']).map(name => ({
        name, id: path + name, targetPath: path + '\\' + name, iconUrl: '',
        modified:Date.now()-86400000, size:name.endsWith('.zip')?150000000:15000,
        kind: name === '项目' ? 'folder' : 'file',
      })),
    }),
    pickFolders: async () => [],
    launchItem: async () => ({ ok: true }),
    openItemLocation: async () => {},
    updateHitRects: () => {},
    setDragActive: () => {},
    setInlineEditActive: () => {},
    setModalActive: () => {},
    dismissToDesktopRightClick: async () => {},
    getDesktopIconsVisible: async () => previewDesktopIconsVisible,
    setDesktopIconsVisible: async (v) => {
      previewDesktopIconsVisible = v;
      return true;
    },
    getContextMenuRegistered: async () => previewContextMenu,
    setContextMenuRegistered: async (v) => {
      previewContextMenu = v;
      return v;
    },
    syncDynamicAppIcon: async () => {},
    getDesktopShortcutExists: async () => previewDesktopShortcut,
    setDesktopShortcut: async (v) => {
      previewDesktopShortcut = v;
      return v;
    },
    onTrayAction: cb => {
      const listener = (e: Event) => cb((e as CustomEvent<string>).detail);
      window.addEventListener('aura-preview-action',listener);
      return () => window.removeEventListener('aura-preview-action',listener);
    },
    onWallpaperChanged: () => () => {},
    getDataDirInfo: async () => ({
      currentDir: previewDataDir,
      defaultDir: defaultPreviewDir,
      isCustom: previewDataDir !== defaultPreviewDir,
    }),
    pickDataDir: async () => 'D:\\AuraData',
    inspectDataDir: async (path) => ({
      path,
      writable: true,
      hasExistingData: false,
      existingFiles: [],
    }),
    setDataDir: async (path) => {
      previewDataDir = path;
      return {
        currentDir: previewDataDir,
        defaultDir: defaultPreviewDir,
        isCustom: previewDataDir !== defaultPreviewDir,
      };
    },
    resetDataDir: async () => {
      previewDataDir = defaultPreviewDir;
      return {
        currentDir: previewDataDir,
        defaultDir: defaultPreviewDir,
        isCustom: false,
      };
    },
    openDataDir: async () => {},
    quitApp: () => {},
  };
}

export function installTauriBridge(): void {
  if (
    !isTauri() &&
    typeof window !== 'undefined' &&
    !('__TAURI_INTERNALS__' in window) &&
    new URLSearchParams(window.location.search).has('preview')
  ) {
    installBrowserPreviewBridge();
    return;
  }
  const bridge: AuraBridge = {
    getState: () => invoke<AppState>('get_state'),
    saveState: (state: AppState) => invoke<void>('save_state', { state }),
    getWallpaper: () => invoke<WallpaperInfo>('get_wallpaper'),
    refreshWallpaper: () => invoke<WallpaperInfo>('refresh_wallpaper'),
    listDesktopEntries: () => invoke<DesktopEntry[]>('list_desktop_entries'),
    importPaths: (paths: string[]) => invoke<FolderItem[]>('import_paths', { paths }),
    pickFiles: () => invoke<FolderItem[]>('pick_files'),
    pickMapping: () => invoke('pick_mapping'),
    listDirectory: (path, previous) => invoke('list_directory', { path, previous }),
    pickFolders: () => invoke<FolderItem[]>('pick_folders'),
    launchItem: (targetPath: string) =>
      invoke<{ ok: boolean; error?: string }>('launch_item', { targetPath }),
    openItemLocation: (targetPath: string) =>
      invoke<void>('open_item_location', { targetPath }),
    updateHitRects: (rects: Rect[]) => {
      invoke('update_hit_rects', { rects }).catch(() => {});
    },
    setDragActive: (active: boolean) => {
      invoke('set_drag_active', { active }).catch(() => {});
    },
    setInlineEditActive: (active: boolean) =>
      invoke<void>('set_inline_edit_active', { active }).catch(() => {}),
    setModalActive: (active: boolean, monitor?: string) => {
      invoke('set_modal_active', { active, monitor }).catch(() => {});
    },
    dismissToDesktopRightClick: () => invoke<void>('dismiss_to_desktop_right_click').catch(() => {}),
    getDesktopIconsVisible: () => invoke<boolean>('get_desktop_icons_visible'),
    setDesktopIconsVisible: (visible: boolean) =>
      invoke<boolean>('set_desktop_icons_visible', { visible }),
    getContextMenuRegistered: () => invoke<boolean>('get_context_menu_registered'),
    setContextMenuRegistered: (enabled: boolean) =>
      invoke<boolean>('set_context_menu_registered', { enabled }),
    syncDynamicAppIcon: (palette) =>
      invoke<void>('sync_dynamic_app_icon', { palette }).catch(() => {}),
    getDesktopShortcutExists: () => invoke<boolean>('get_desktop_shortcut_exists'),
    setDesktopShortcut: (enabled: boolean) =>
      invoke<boolean>('set_desktop_shortcut', { enabled }),
    onTrayAction: (cb) => {
      let unlisten: (() => void) | null = null;
      let disposed = false;
      listen<{ action: string; payload?: unknown }>('aura://tray-action', (evt) => {
        cb(evt.payload.action, evt.payload.payload);
      }).then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });
      return () => {
        disposed = true;
        unlisten?.();
      };
    },
    onWallpaperChanged: (cb) => {
      let unlisten: (() => void) | null = null;
      let disposed = false;
      listen<WallpaperInfo>('aura://wallpaper-changed', (evt) => {
        cb(evt.payload);
      }).then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });
      return () => {
        disposed = true;
        unlisten?.();
      };
    },
    getDataDirInfo: () => invoke('get_data_dir_info'),
    pickDataDir: () => invoke('pick_data_dir'),
    inspectDataDir: (path) => invoke('inspect_data_dir', { path }),
    setDataDir: (path, migrate) => invoke('set_data_dir', { path, migrate }),
    resetDataDir: (migrate) => invoke('reset_data_dir', { migrate }),
    openDataDir: () => invoke('open_data_dir'),
    quitApp: () => {
      invoke('quit_app').catch(() => {});
    },
  };

  window.aura = bridge;
}

export function onNativeFileDrop(cb: (evt: NativeFileDropEvent) => void): () => void {
  if (!isTauri() && !(typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window)) {
    return () => {};
  }
  let unlisten: (() => void) | null = null;
  let disposed = false;
  listen<NativeFileDropEvent>('aura://file-drop', (evt) => {
    cb(evt.payload);
  }).then((fn) => {
    if (disposed) fn();
    else unlisten = fn;
  });
  return () => {
    disposed = true;
    unlisten?.();
  };
}
