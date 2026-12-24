import { PanelLeftClose, PanelLeftOpen, HardDrive, Monitor, Cloud, Cable, Settings2, BookOpen } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import React, { useEffect, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { AnimatePresence, motion } from 'motion/react';
import { AppWindow, Archive, Check, FolderOpen, LayoutGrid, FolderPlus, Palette, Plus, Puzzle, RefreshCw, RotateCcw, X } from 'lucide-react';
import { folderCorners, materials, resolveMaterialMeta, WallpaperGlass } from './WallpaperGlass';
import { ScrollArea } from './ScrollArea';
import { AppSettings, CustomWidgetEntry, DataDirInfo, DataDirInspection, WidgetKind } from '../types';
import { deriveDynamicIconPalette, Md3PalettePreview } from '../utils/md3Theme';
import { AuraBrandIcon } from './AuraBrandIcon';
import { AutoHeight, SharedPill, SpringNumber } from '../motion/primitives';
import { EASINGS, SPRINGS } from '../motion/tokens';
import type { CustomExtensionsTab } from './CustomExtensionsModal';
import { useCustomExtensions } from '../bridge/extensions';

const GoogleSyncSection = React.lazy(() => import("./GoogleSyncSection"));
const LazyMcpSettingsSection = React.lazy(() =>
  import('./McpSettingsSection').then((m) => ({ default: m.McpSettingsSection }))
);
const LazyCustomExtensionsModal = React.lazy(() =>
  import('./CustomExtensionsModal').then((m) => ({ default: m.CustomExtensionsModal }))
);

const pages = [
  ['appearance','外观与材质',Palette], ['desktop','桌面与布局',Monitor],
  ['create','添加与扩展',LayoutGrid], ['accounts','账号与同步',Cloud],
  ['storage','数据存储',HardDrive], ['agent','智能体',Cable], ['system','系统集成',Settings2],
] as const;
type Page = typeof pages[number][0];
const glide = { type:'spring', stiffness:410, damping:40, mass:0.9 } as const;

interface SettingsModalProps {
  onGuide: () => void;
  settings: AppSettings;
  palette: Md3PalettePreview;
  onChange: (patch: Partial<AppSettings>) => void;
  onCreateFolder: (cols: number, rows: number) => void;
  onAddDesktopIcons: () => void;
  onCreateFileCabinet: () => void;
  onCreateWeatherWidget: () => void;
  onCreateCustomWidget?: (widgetId: string, styleId: string, cols: number, rows: number) => void;
  onOpenWidgetGallery: (kind: WidgetKind) => void;
  onRefreshWallpaper: () => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  palette,
  onChange,
  onCreateFolder,
  onAddDesktopIcons,
  onCreateFileCabinet,
  onOpenWidgetGallery,
  onCreateCustomWidget,
  onRefreshWallpaper,
  onClose, onGuide,
}) => {
  const [page, setPage] = useState<Page>('appearance');
  const [compact, setCompact] = useState(()=>localStorage.getItem('aura-compact-nav')==='1');
  const reduced = useReducedMotion();
  const spring = reduced ? {duration:0} : glide;
  const { materials: customMaterials } = useCustomExtensions();
  const [extModalTab, setExtModalTab] = useState<CustomExtensionsTab | null>(null);

  const [desktopIconsVisible, setDesktopIconsVisible] = useState(true);
  const [contextMenuEnabled, setContextMenuEnabled] = useState(false);
  const [desktopShortcutEnabled, setDesktopShortcutEnabled] = useState(false);
  const [monitors, setMonitors] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busyFlag, setBusyFlag] = useState<string | null>(null);
  const [dataDirInfo, setDataDirInfo] = useState<DataDirInfo | null>(null);
  const [pendingDir, setPendingDir] = useState<DataDirInspection | null>(null);
  const [storageNote, setStorageNote] = useState('');

  useEffect(() => {
    if (page==='desktop' && isTauri()) void invoke<string[]>('list_monitors').then(setMonitors).catch(() => setError('读取显示器失败'));
    if (page==='system') {
      window.aura?.getDesktopIconsVisible().then(setDesktopIconsVisible).catch(() => {});
      window.aura?.getContextMenuRegistered().then(setContextMenuEnabled).catch(() => {});
      window.aura?.getDesktopShortcutExists?.().then(setDesktopShortcutEnabled).catch(() => {});
    }
    if (page==='storage') window.aura?.getDataDirInfo?.().then(setDataDirInfo).catch(() => {});
  },[page]);
  useEffect(()=>{
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLOptionElement) return;
      if (e.key === 'Escape' && !extModalTab) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, extModalTab]);

  const applyNewDataDir = async (path: string, migrate: boolean) => {
    setBusyFlag('datadir');
    setError('');
    setStorageNote('');
    try {
      const next = await window.aura.setDataDir?.(path, migrate);
      if (next) setDataDirInfo(next);
      setPendingDir(null);
      setStorageNote(migrate ? '已迁移并切换数据目录' : '已切换数据目录');
    } catch (e) {
      setError(`切换目录失败：${String(e)}`);
    } finally {
      setBusyFlag(null);
    }
  };

  const handlePickDataDir = async () => {
    setBusyFlag('datadir');
    setError('');
    setStorageNote('');
    try {
      const picked = await window.aura.pickDataDir?.();
      if (!picked) return;
      const inspection = await window.aura.inspectDataDir?.(picked);
      if (!inspection) return;
      if (!inspection.writable) {
        setError('所选目录不可写，请选择其他位置');
        return;
      }
      if (inspection.hasExistingData) {
        setPendingDir(inspection);
      } else {
        await applyNewDataDir(picked, true);
      }
    } catch (e) {
      setError(`选择目录失败：${String(e)}`);
    } finally {
      setBusyFlag(null);
    }
  };

  const handleResetDataDir = async () => {
    setBusyFlag('datadir');
    setError('');
    setStorageNote('');
    try {
      const next = await window.aura.resetDataDir?.(true);
      if (next) setDataDirInfo(next);
      setPendingDir(null);
      setStorageNote('已恢复默认目录');
    } catch (e) {
      setError(`恢复默认目录失败：${String(e)}`);
    } finally {
      setBusyFlag(null);
    }
  };

  const toggleDesktopIcons = async () => {
    setBusyFlag('icons');
    try {
      const next = !desktopIconsVisible;
      const ok = await window.aura.setDesktopIconsVisible(next);
      if (ok) setDesktopIconsVisible(next);
      else throw new Error();
      setError('');
    } catch {
      setError('无法更新桌面设置');
    } finally {
      setBusyFlag(null);
    }
  };

  const toggleDesktopShortcut = async () => {
    setBusyFlag('shortcut');
    try {
      const next = !desktopShortcutEnabled;
      const res = await window.aura.setDesktopShortcut?.(next);
      if (typeof res === 'boolean') setDesktopShortcutEnabled(res);
      setError('');
    } catch {
      setError('无法更新桌面快捷方式');
    } finally {
      setBusyFlag(null);
    }
  };

  const toggleContextMenu = async () => {
    setBusyFlag('menu');
    try {
      const next = !contextMenuEnabled;
      const res = await window.aura.setContextMenuRegistered(next);
      setContextMenuEnabled(res);
      setError('');
    } catch {
      setError('无法更新桌面设置');
    } finally {
      setBusyFlag(null);
    }
  };

  const sliders = [
    ['refraction', '折射强度', 0, 100, 1],
    ['cardRadius', '卡片圆角', 14, 36, 1],
    ['blurAmount', '模糊程度', 0, 44, 1],
    ['glassOpacity', '玻璃不透明度', 0, 80, 1],
    ['iconSize', '图标大小', 46, 72, 2],
  ] as const;

  const renderSwitch = (label: string, checked: boolean, action: () => void, busy = false) => (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={busy}
      className="pref-row pref-toggle"
      onClick={action}
    >
      <span className="pref-label">{label}</span>
      <span className="md3-switch" aria-hidden>
        <span className="md3-switch-thumb">
          {checked && <Check size={13} strokeWidth={3} />}
        </span>
      </span>
    </button>
  );

  const isToneDark =
    settings.glassTheme === 'dark' ||
    (settings.glassTheme === 'auto' &&
      typeof document !== 'undefined' &&
      document.documentElement.dataset.mdTone === 'dark');
  const brandIconPalette = deriveDynamicIconPalette(palette.seed, isToneDark);

  return (
    <motion.div
      data-overlay="SettingsModal"
      className="md3-scrim fixed inset-0 z-[80] grid place-items-center"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      onClick={onClose}
    >
      <motion.div
        className="md3-dialog preferences"
        role="dialog"
        aria-modal="true"
        aria-label="Aura 设置"
        onClick={(e) => e.stopPropagation()}
        initial={{ opacity: 0, scale: 0.95, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 4, transition: { duration: 0.14, ease: EASINGS.exit } }}
        transition={spring}
      >
        <header className="pref-header">
          <div className="pref-title-group">
            <AuraBrandIcon palette={brandIconPalette} size={34} className="shrink-0" />
            <h2 className="text-[18px] font-medium leading-tight tracking-tight">Aura 设置</h2>
          </div>
          <div className="flex items-center gap-2">
            <div
              className="md3-palette-chip"
              data-aura-tip={`已从当前壁纸自动提取主色 ${palette.seed}`}
            >
              <Palette size={12} />
              <span className="md3-swatch" style={{ background: palette.primary }} />
              <span className="md3-swatch" style={{ background: palette.secondary }} />
              <span className="md3-swatch" style={{ background: palette.tertiary }} />
            </div>
            <button
              type="button"
              aria-label="关闭"
              className="md3-icon-btn"
              onClick={onClose}
            >
              <X size={18} />
            </button>
          </div>
        </header>

        <div className="flex min-h-0 flex-1">
          <motion.nav layout transition={spring} className="pref-rail" aria-label="设置分页" data-compact={compact}>
            <button type="button" className="pref-nav" aria-label={compact?'展开侧边栏':'收起侧边栏'}
              onClick={()=>{localStorage.setItem('aura-compact-nav',compact?'0':'1');setCompact(!compact);}}>
              <motion.div layout="position" transition={spring}>{compact?<PanelLeftOpen size={18}/>:<PanelLeftClose size={18}/>}</motion.div>
              <motion.span initial={false} animate={{opacity:compact?0:1}} transition={{duration:0.14}}>收起侧边栏</motion.span>
            </button>
            <ScrollArea className="min-h-0 flex-1" contentClassName="flex flex-col gap-1 pr-3">
              {pages.map(([id,label,Icon])=>
                <button type="button" key={id} aria-label={label} aria-current={page===id?'page':undefined}
                  className="pref-nav" data-aura-tip={compact?label:undefined}
                  onClick={()=>{setPage(id);setError('');}}>
                  {page===id && <motion.i layoutId="pref-rail-pill" transition={spring} className="absolute inset-0 -z-10 rounded-full bg-[var(--md-sys-color-secondary-container)]"/>}
                  <motion.div layout="position" transition={spring}><Icon size={18}/></motion.div>
                  <motion.span initial={false} animate={{opacity:compact?0:1,x:compact?-5:0}} transition={spring}>{label}</motion.span>
                </button>)}
            </ScrollArea>
            <button type="button" className="pref-nav" aria-label="使用引导" data-aura-tip={compact?'使用引导':undefined} onClick={onGuide}>
              <BookOpen size={18}/><motion.span initial={false} animate={{opacity:compact?0:1}} transition={{duration:0.14}}>使用引导</motion.span>
            </button>
          </motion.nav>
          <motion.div layout transition={spring} className="relative min-h-0 min-w-0 flex-1">
          <AnimatePresence initial={false} mode="popLayout">
          <motion.div key={page} className="absolute inset-0 flex flex-col" initial={{opacity:0,x:reduced?0:10}}
            animate={{opacity:1,x:0}} exit={{opacity:0,x:reduced?0:-6,pointerEvents:'none'}}
            transition={{...spring,opacity:{duration:0.13}}}>
          <ScrollArea className="flex-auto min-h-0" contentClassName="pref-body" trackInset={8}>
            {page==='create' && <>
          <div className="pref-section-label">添加与扩展</div>
          <div className="grid grid-cols-2 gap-2">
            {[2, 1].map((n) => (
              <motion.button
                key={n}
                type="button"
                whileTap={{ scale: 0.97 }}
                transition={SPRINGS.snappy}
                className="md3-btn md3-btn-tonal w-full justify-center px-2.5 py-2.5 text-[12.5px]"
                onClick={() => {
                  onCreateFolder(n, n);
                  onClose();
                }}
              >
                <FolderPlus size={15} />
                <span>{n === 2 ? '大文件夹' : '小文件夹'}</span>
              </motion.button>
            ))}
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              transition={SPRINGS.snappy}
              className="md3-btn md3-btn-tonal w-full justify-center px-2.5 py-2.5 text-[12.5px]"
              onClick={() => {
                onCreateFileCabinet();
                onClose();
              }}
            >
              <Archive size={15} />
              <span>文件柜</span>
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              transition={SPRINGS.snappy}
              className="md3-btn md3-btn-tonal w-full justify-center px-2.5 py-2.5 text-[12.5px]"
              onClick={() => {
                onClose();
                onAddDesktopIcons();
              }}
            >
              <AppWindow size={15} />
              <span>添加独立图标</span>
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              transition={SPRINGS.snappy}
              className="md3-btn md3-btn-tonal w-full justify-center px-2.5 py-2.5 text-[12.5px]"
              onClick={() => {
                onClose();
                onOpenWidgetGallery('weather-clock');
              }}
            >
              <LayoutGrid size={15} />
              <span>小组件库</span>
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              transition={SPRINGS.snappy}
              className="md3-btn md3-btn-outlined w-full justify-center px-2.5 py-2.5 text-[12.5px]"
              onClick={() => setExtModalTab('widgets')}
            >
              <Puzzle size={15} />
              <span>自定义小组件</span>
            </motion.button>
          </div>

            </>}
            {page==='appearance' && <>
          <div className="pref-group">
            <div className="flex items-center justify-between pr-0.5">
              <div className="pref-section-label">外观与材质</div>
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                transition={SPRINGS.snappy}
                className="md3-chip inline-flex cursor-pointer items-center gap-1 px-2.5 py-1 text-[11.5px] font-medium"
                onClick={() => setExtModalTab('materials')}
              >
                <Plus size={12} />
                <span>自定义材质</span>
              </motion.button>
            </div>
            <section className="md3-card">
              <div className="material-picker" role="group" aria-label="文件夹材质">
                {[
                  ...materials.map(([id, name]) => ({ id: id as AppSettings['material'], name, cornerCss: id === 'google' ? folderCorners(id, 18) : undefined })),
                  ...customMaterials.map((m) => ({
                    id: m.fullId as AppSettings['material'],
                    name: m.manifest.name,
                    cornerCss: m.manifest.cornerRadiusCss ? folderCorners(m.fullId, 16, customMaterials) : undefined,
                  })),
                ].map(({ id, name, cornerCss }) => {
                  const active = (settings.material ?? 'liquid') === id;
                  return (
                    <motion.button
                      type="button"
                      key={id}
                      aria-pressed={active}
                      whileTap={{ scale: 0.96 }}
                      transition={SPRINGS.snappy}
                      onClick={() => onChange({ material: id })}
                    >
                      {active && (
                        <SharedPill layoutId="pref-material-ring" className="material-active-ring" />
                      )}
                      <span className="material-sample relative z-10" data-swatch={id}>
                        <WallpaperGlass
                          sample
                          x={0}
                          y={0}
                          settings={{ ...settings, material: id }}
                          radius={11}
                          borderRadiusCss={cornerCss}
                        />
                      </span>
                      <span className="relative z-10 font-medium">{name}</span>
                    </motion.button>
                  );
                })}
              </div>

              <div className="pref-row">
                <span className="pref-label">展开方式</span>
                <div className="md3-segmented">
                  {(['hyperos', 'bubble'] as const).map((id) => {
                    const active = settings.expandMode === id;
                    const isToneDark =
    settings.glassTheme === 'dark' ||
    (settings.glassTheme === 'auto' &&
      typeof document !== 'undefined' &&
      document.documentElement.dataset.mdTone === 'dark');
  const brandIconPalette = deriveDynamicIconPalette(palette.seed, isToneDark);

  return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onChange({ expandMode: id })}
                      >
                        {active && (
                          <SharedPill layoutId="pref-expand-pill" className="md3-segment-pill" />
                        )}
                        <span className="relative z-10 inline-flex items-center gap-1">
                          {active && <Check size={12} strokeWidth={2.75} />}
                          {id === 'hyperos' ? '全屏' : '浮窗'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pref-row">
                <span className="pref-label">外观色调</span>
                <div className="md3-segmented">
                  {(['light', 'dark', 'auto'] as const).map((id) => {
                    const active = settings.glassTheme === id;
                    const isToneDark =
    settings.glassTheme === 'dark' ||
    (settings.glassTheme === 'auto' &&
      typeof document !== 'undefined' &&
      document.documentElement.dataset.mdTone === 'dark');
  const brandIconPalette = deriveDynamicIconPalette(palette.seed, isToneDark);

  return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onChange({ glassTheme: id })}
                      >
                        {active && (
                          <SharedPill layoutId="pref-theme-pill" className="md3-segment-pill" />
                        )}
                        <span className="relative z-10 inline-flex items-center gap-1">
                          {active && <Check size={12} strokeWidth={2.75} />}
                          {{ light: '浅色', dark: '深色', auto: '跟随系统' }[id]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <AutoHeight className="pref-sliders">
                <AnimatePresence initial={false}>
                  {(() => {
                    const matMeta = resolveMaterialMeta(settings.material, customMaterials);
                    return sliders.map(([key, label, min, max, step]) => {
                      if (key === 'refraction' && !matMeta.refraction) {
                        return null;
                      }
                      if (key === 'blurAmount' && matMeta.blurFactor <= 0) {
                        return null;
                      }
                      if (
                        key === 'glassOpacity' &&
                        (settings.material === 'ceramic' || settings.material === 'google')
                      ) {
                        return null;
                      }
                      const percent = key === 'glassOpacity';
                      const value = percent ? Math.round(settings[key] * 100) : (settings[key] ?? 35);
                      const pct = ((value - min) / (max - min)) * 100;
                      const offLabel = key === 'refraction' && value === 0;
                      return (
                      <motion.label
                        className="pref-row pref-slider"
                        key={key}
                        initial={{ opacity: 0, filter: 'blur(3px)' }}
                        animate={{ opacity: 1, filter: 'blur(0px)' }}
                        exit={{ opacity: 0, filter: 'blur(3px)' }}
                        transition={{ duration: 0.16, ease: EASINGS.optical }}
                      >
                        <span className="pref-label">{label}</span>
                        <input
                          type="range"
                          className="md3-slider"
                          aria-label={label}
                          min={min}
                          max={max}
                          step={step}
                          value={value}
                          style={{ '--pct': `${pct}%` } as React.CSSProperties}
                          onChange={(e) =>
                            onChange({ [key]: e.target.valueAsNumber / (percent ? 100 : 1) })
                          }
                        />
                        <span className="md3-value-chip">
                          {offLabel ? (
                            '关闭'
                          ) : (
                            <>
                              <SpringNumber value={value} />
                              {percent || key === 'refraction' ? '%' : 'px'}
                            </>
                          )}
                        </span>
                      </motion.label>
                      );
                    });
                  })()}
                </AnimatePresence>
              </AutoHeight>
            </section>
          </div>

            </>}
            {page==='desktop' && <>
          <div className="pref-group">
            <div className="pref-section-label">桌面与布局</div>
            <section className="md3-card">
              <div className="pref-row flex-wrap">
                <span className="pref-label">默认新建显示器</span>
                <div className="flex flex-wrap gap-1">{['',...monitors].map((id,i)=>
                  <button key={id} type="button" data-aura-tip={id||undefined} aria-pressed={(settings.monitor??'')===id}
                    className={'md3-chip cursor-pointer px-3 py-1 text-xs '+((settings.monitor??'')===id?'md3-chip-active':'')}
                    onClick={()=>onChange({monitor:id||null})}>{i?'显示器 '+i:'跟随主显示器'}</button>)}</div>
              </div>
              {renderSwitch('固定在桌面底层', settings.pinToDesktop, () =>
                onChange({ pinToDesktop: !settings.pinToDesktop })
              )}
              {renderSwitch('显示文件夹名称', settings.showFolderTitle, () =>
                onChange({ showFolderTitle: !settings.showFolderTitle })
              )}
              {renderSwitch('展开后显示图标名称', settings.showExpandedLabels, () =>
                onChange({ showExpandedLabels: !settings.showExpandedLabels })
              )}
              {renderSwitch('拖动时对齐网格', settings.snapToGrid, () =>
                onChange({ snapToGrid: !settings.snapToGrid })
              )}
              <div className="pref-row">
                <span className="pref-label">每周起始日</span>
                <div className="md3-segmented">
                  {(['monday', 'sunday'] as const).map((id) => {
                    const active = (settings.weekStartsOn ?? 'monday') === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onChange({ weekStartsOn: id })}
                      >
                        {active && (
                          <SharedPill layoutId="pref-weekstart-pill" className="md3-segment-pill" />
                        )}
                        <span className="relative z-10 inline-flex items-center gap-1">
                          {active && <Check size={12} strokeWidth={2.75} />}
                          {id === 'monday' ? '周一' : '周日'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
          </div>

            </>}
            {page==='accounts' && <>
          <div className="pref-group">
            <div className="pref-section-label">账号与同步</div>
            <section className="md3-card">
              <React.Suspense fallback={null}>
                <GoogleSyncSection renderSwitch={renderSwitch}/>
              </React.Suspense>
            </section>
          </div>
            </>}
            {page==='storage' && <>
          <div className="pref-group">
            <div className="pref-section-label">数据存储</div>
            <section className="md3-card flex flex-col gap-2.5 p-3">
              <div className="flex items-center gap-2">
                <FolderOpen size={15} className="shrink-0 opacity-70" />
                <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium" data-aura-tip={dataDirInfo?.currentDir ?? ''}>
                  {dataDirInfo?.currentDir ?? '读取中…'}
                </span>
                {dataDirInfo?.isCustom && (
                  <span className="rounded-full bg-[var(--md-sys-color-primary-container)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--md-sys-color-on-primary-container)]">
                    自定义
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busyFlag === 'datadir'}
                  className="md3-btn md3-btn-tonal px-3 py-1.5 text-[12px]"
                  onClick={() => void handlePickDataDir()}
                >
                  更改目录…
                </button>
                <button
                  type="button"
                  className="md3-btn md3-btn-outlined px-3 py-1.5 text-[12px]"
                  onClick={() => void window.aura.openDataDir?.()}
                >
                  打开目录
                </button>
                {dataDirInfo?.isCustom && (
                  <button
                    type="button"
                    disabled={busyFlag === 'datadir'}
                    className="md3-btn md3-btn-text inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px]"
                    onClick={() => void handleResetDataDir()}
                  >
                    <RotateCcw size={13} />
                    <span>恢复默认</span>
                  </button>
                )}
              </div>
              {pendingDir && (
                <div className="flex flex-col gap-2 rounded-xl bg-[var(--md-sys-color-surface-container-highest)] p-2.5 text-[12px]">
                  <span className="font-medium">
                    目标目录已存在数据（{pendingDir.existingFiles.join(', ')}）
                  </span>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="md3-btn md3-btn-filled px-3 py-1 text-[11.5px]"
                      onClick={() => void applyNewDataDir(pendingDir.path, true)}
                    >
                      迁移并覆盖
                    </button>
                    <button
                      type="button"
                      className="md3-btn md3-btn-tonal px-3 py-1 text-[11.5px]"
                      onClick={() => void applyNewDataDir(pendingDir.path, false)}
                    >
                      直接使用已有数据
                    </button>
                    <button
                      type="button"
                      className="md3-btn md3-btn-text px-2 py-1 text-[11.5px]"
                      onClick={() => setPendingDir(null)}
                    >
                      取消
                    </button>
                  </div>
                </div>
              )}
              {storageNote && (
                <div className="text-[11.5px] font-medium text-[var(--md-sys-color-primary)]">
                  {storageNote}
                </div>
              )}
            </section>
          </div>

            </>}
            {page==='agent' && <>
          <React.Suspense fallback={null}>
            <LazyMcpSettingsSection />
          </React.Suspense>

            </>}
            {page==='system' && <>
          <div className="pref-group">
            <div className="pref-section-label">系统集成</div>
            <section className="md3-card">
              {renderSwitch(
                '隐藏系统桌面图标',
                !desktopIconsVisible,
                toggleDesktopIcons,
                busyFlag === 'icons'
              )}
              {renderSwitch(
                '桌面快捷方式',
                desktopShortcutEnabled,
                toggleDesktopShortcut,
                busyFlag === 'shortcut'
              )}
              {renderSwitch(
                '添加到 Windows 右键菜单',
                contextMenuEnabled,
                toggleContextMenu,
                busyFlag === 'menu'
              )}
              {renderSwitch('开机自动启动', settings.launchAtLogin, () =>
                onChange({ launchAtLogin: !settings.launchAtLogin })
              )}
            </section>
          </div>

            </>}
          {error && (
            <div role="alert" className="md3-error-banner">
              {error}
            </div>
          )}
          </ScrollArea>
          </motion.div>
          </AnimatePresence>
          </motion.div>
        </div>

        <footer className="pref-footer">
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            transition={SPRINGS.snappy}
            className="md3-btn md3-btn-outlined"
            onClick={onRefreshWallpaper}
          >
            <RefreshCw size={14} />
            <span>刷新壁纸与配色</span>
          </motion.button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            transition={SPRINGS.snappy}
            className="md3-btn md3-btn-filled px-6"
            onClick={onClose}
          >
            完成
          </motion.button>
        </footer>
      </motion.div>

      <React.Suspense fallback={null}>
        <AnimatePresence>
          {extModalTab && (
            <LazyCustomExtensionsModal
              initialTab={extModalTab}
              settings={settings}
              onApplyMaterial={(material) => onChange({ material })}
              onAddCustomWidget={(entry: CustomWidgetEntry) => {
                const st = entry.manifest.styles?.[0];
                const cols = st?.defaultCols ?? entry.manifest.defaultCols;
                const rows = st?.defaultRows ?? entry.manifest.defaultRows;
                onCreateCustomWidget?.(entry.id, st?.id ?? 'default', cols, rows);
                onClose();
              }}
              onClose={() => setExtModalTab(null)}
            />
          )}
        </AnimatePresence>
      </React.Suspense>
    </motion.div>
  );
};
