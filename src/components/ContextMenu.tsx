import { AuraSelect } from './AuraSelect';
import { DESKTOP, SORT_LABELS } from '../utils/cabinet';
import { Search, PanelsTopLeft, Files as SmartFiles } from 'lucide-react';
import { WidgetDetail } from './WidgetDetail';
import { UtilityEditor } from './UtilityEditor';
import { ResizeFrame } from './ResizeFrame';
import type { GridBox } from '../utils/resize';
import React, { useEffect } from 'react';
import { motion } from 'motion/react';
import {

  ArrowDownWideNarrow,
  ArrowUpRight,
  Clock,
  Copy,
  MoveDiagonal2,
  CloudSun,
  ExternalLink,
  FolderOpen,
  FolderPlus,
  Layers,
  LayoutGrid,
  MapPin,
  Maximize2,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Mail,
  Send,
  Tag,
  Thermometer,
  Trash2,
  X,
} from 'lucide-react';
import {
  AppSettings, WallpaperInfo,
  CabinetLayout,
  CustomWidgetConfig,
  DesktopIcon,
  DesktopWidget,
  FileCabinetConfig,
  FolderItem,
  FolderSortMode,
  FolderWidget,
  WeatherClockConfig, UtilityConfig,
} from '../types';
import { extensionsOpenDir, extensionsReload, useCustomExtensions } from '../bridge/extensions';
import { getCabinetConfig } from '../utils/cabinet';
import {
  getWeatherClockStyle, getWidgetDefinition, getWidgetStyleId,
} from '../widgets/registry';
import { WidgetGalleryTarget } from './WidgetGalleryModal';
import type { MailModalMode } from './MailModal';
import {
  UNIFIED_ACCOUNT_ID,
  openMailWindow,
  syncMailInbox,
  useMailAccounts,
} from '../widgets/mailStore';
import { SPRINGS } from '../motion/tokens';
import { ScrollArea } from './ScrollArea';

export type ContextMenuState =
  | { type: 'folder'; x: number; y: number; folder: FolderWidget }
  | { type: 'item'; x: number; y: number; folder: FolderWidget; item: FolderItem }
  | { type: 'desktop-icon'; x: number; y: number; icon: DesktopIcon }
  | {
      type: 'widget';
      editor?: boolean;
      mailMode?: MailModalMode;
      mailUid?: number;
      mailAccountId?: string;
      calendarDate?: string;
      calendarView?: 'month' | 'week' | 'agenda';
      x: number;
      y: number;
      widget: DesktopWidget;
    }
  | { type: 'cabinet'; x: number; y: number; widget: DesktopWidget }
  | { type: 'cabinet-item'; x: number; y: number; widget: DesktopWidget; item: FolderItem }
  | null;

interface ContextMenuProps {
  menu: NonNullable<ContextMenuState>;
  settings: AppSettings;
  wallpaper: WallpaperInfo;
  onOpenMail: (id: string, mode: Exclude<MailModalMode, 'read'>, accountId?: string) => void;
  onOpenCalendar?: (id: string, date?: string, view?: 'month' | 'week' | 'agenda') => void;
  onEditTodo: (id: string) => void;
  workAreaWidth: number;
  workAreaHeight: number;
  onClose: () => void;
  onPreview: (id: string, rect: import('../utils/resize').PreviewRect | null) => void;
  onResizeAt: (id: string, box: GridBox) => void;
  displayId?: string;
  displayNames?: string[];
  onCopyScreen?: (id: string, destination: string) => void;
  onExpandFolder: (folderId: string) => void;
  onResizeFolder: (folderId: string, cols: number, rows: number) => void;
  onToggleFolderItemLabels: (folderId: string) => void;
  onSetFolderSortMode: (folderId: string, mode: FolderSortMode) => void;
  onToggleItemPin: (folderId: string, itemId: string) => void;
  onExtractItemToDesktop: (folderId: string, item: FolderItem) => void;
  onOpenPicker: (folderId: string) => void;
  onOpenDesktopIconPicker: () => void;
  onPickFiles: (folderId: string) => void;
  onRenameFolder: (folderId: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onCreateFolder: (cols: number, rows: number) => void;
  onCreateFileCabinet: () => void;
  onCreateWeatherWidget: () => void;
  onOpenWeatherDetail: (widgetId: string) => void;
  onOpenWidgetGallery: (target: WidgetGalleryTarget) => void;
  onSwitchWidgetStyle: (widgetId: string, styleId: string, cols: number, rows: number) => void;
  onResizeWidget: (widgetId: string, cols: number, rows: number) => void;
  onSaveUtility: (id: string, patch: Partial<UtilityConfig>) => void;
  onSaveCustomConfig?: (widgetId: string, settings: Record<string, unknown>) => void;
  onUpdateWidgetConfig: (widgetId: string, patch: Partial<WeatherClockConfig>) => void;
  onUpdateCabinetConfig: (widgetId: string, patch: Partial<FileCabinetConfig>) => void;
  onMapCabinet: (id: string) => void;
  onOpenCabinetPicker: (widgetId: string) => void;
  onPickCabinetFiles: (widgetId: string) => void;
  onPickCabinetFolders: (widgetId: string) => void;
  onTool: (tool: import('../types').DesktopTool) => void;
  onRenameCabinet: (widgetId: string) => void;
  onRemoveCabinetItem: (widgetId: string, itemId: string) => void;
  onOpenCityPicker: (widgetId: string) => void;
  onRefreshWeather: () => void;
  onDeleteWidget: (widgetId: string) => void;
  onToggleExpandMode: () => void;
  onOpenSettings: () => void;
  onLaunchItem: (item: FolderItem, folderId?: string) => void;
  onLaunchDesktopIcon: (iconId: string, item: FolderItem) => void;
  onRenameDesktopIcon: (iconId: string) => void;
  onFolderizeDesktopIcon: (iconId: string) => void;
  onRemoveDesktopIcon: (iconId: string) => void;
  onOpenItemLocation: (item: FolderItem) => void;
  onRemoveItem: (folderId: string, itemId: string) => void;
}

const CABINET_LAYOUT_PRESETS: Array<{ id: CabinetLayout; label: string }> = [
  { id: 'list', label: '列表式' },
  { id: 'card', label: '卡片式' },
  { id: 'compact', label: '紧凑网格' },
];

export const ContextMenu: React.FC<ContextMenuProps> = ({
  menu,
  settings, wallpaper, onEditTodo, onOpenMail, onOpenCalendar,
  workAreaWidth,
  workAreaHeight,
  onClose, onPreview, onResizeAt, displayId, displayNames, onCopyScreen,
  onExpandFolder,
  onToggleFolderItemLabels,
  onSetFolderSortMode,
  onToggleItemPin,
  onExtractItemToDesktop,
  onOpenPicker,
  onOpenDesktopIconPicker,
  onRenameFolder,
  onDeleteFolder,
  onCreateFolder,
  onOpenWeatherDetail,
  onOpenWidgetGallery,
  onSaveUtility,
  onSaveCustomConfig,
  onUpdateWidgetConfig,
  onUpdateCabinetConfig,
  onMapCabinet,
  onOpenCabinetPicker,
  onTool,
  onRenameCabinet,
  onRemoveCabinetItem,
  onOpenCityPicker,
  onRefreshWeather,
  onDeleteWidget,
  onOpenSettings,
  onLaunchItem,
  onLaunchDesktopIcon,
  onRenameDesktopIcon,
  onFolderizeDesktopIcon,
  onRemoveDesktopIcon,
  onOpenItemLocation,
  onRemoveItem,
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLOptionElement) return;
      if (e.key === 'Escape' && !e.isComposing) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const menuW = 228;
  const [resizing, setResizing] = React.useState(false);
  const [editing, setEditing] = React.useState(false);

  const mailAccounts = useMailAccounts();
  const { widgets: customWidgets } = useCustomExtensions();
  const customCfg =
    menu.type === 'widget' && menu.widget.kind === 'custom'
      ? ((menu.widget.config as CustomWidgetConfig | undefined) ?? { widgetId: '', style: 'default' })
      : null;
  const customEntry = customCfg
    ? customWidgets.find((w) => w.id === customCfg.widgetId) ?? null
    : null;
  const [customDraft, setCustomDraft] = React.useState<Record<string, unknown>>({});
  React.useEffect(() => {
    if (customEntry && customCfg) {
      setCustomDraft({ ...(customEntry.manifest.defaultConfig || {}), ...(customCfg.settings || {}) });
    }
  }, [menu.type, customEntry?.id, customCfg?.widgetId]);
  const card = 'folder' in menu ? menu.folder : 'widget' in menu ? menu.widget : null;
  const objectId = card?.id ?? ('icon' in menu ? menu.icon.id : '');
  const panel = React.useRef<HTMLDivElement>(null);
  const [menuH, measure] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const resize = () => measure(el.offsetHeight);
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();
    return () => observer.disconnect();
  }, [resizing]);
  const left = Math.max(12, Math.min(workAreaWidth - menuW - 12, menu.x));
  const top = Math.max(12, Math.min(workAreaHeight - menuH - 12, menu.y));
  const flippedX = menu.x + menuW > workAreaWidth - 12;
  const flippedY = menuH > 0 && menu.y + menuH > workAreaHeight - 12;
  const origin = `${flippedY ? 'bottom' : 'top'} ${flippedX ? 'right' : 'left'}`;

  const MenuRow = ({
    icon,
    label,
    danger = false,
    hint,
    onClick,
  }: {
    icon: React.ReactNode;
    label: string;
    danger?: boolean;
    hint?: string;
    onClick: () => void;
  }) => (
    <button
      type="button"
      onClick={() => {
        onClick();
        onClose();
      }}
      className={`md3-menu-item ${danger ? 'md3-menu-item-danger' : ''}`}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <span className={`md3-menu-icon ${danger ? '' : 'md3-muted'}`}>{icon}</span>
        <span className="truncate">{label}</span>
      </span>
      {hint && <span className="md3-menu-hint">{hint}</span>}
    </button>
  );

  if (
    menu.type === 'widget' &&
    menu.editor &&
    (menu.widget.kind === 'todo' ||
      menu.widget.kind === 'mail' ||
      menu.widget.kind === 'calendar')
  )
    return (
      <WidgetDetail
        key={menu.widget.id}
        widget={menu.widget}
        settings={settings}
        wallpaper={wallpaper}
        mail={
          menu.widget.kind === 'mail'
            ? { mode: menu.mailMode ?? 'inbox', accountId: menu.mailAccountId ?? null, uid: menu.mailUid }
            : undefined
        }
        calendarDate={menu.calendarDate}
        calendarView={menu.calendarView}
        onClose={onClose}
        onSave={(patch) => onSaveUtility(menu.widget.id, patch)}
      />
    );

  if (menu.type === 'widget' && menu.widget.kind === 'custom' && editing && customEntry) {
    const schema = customEntry.manifest.configSchema ?? [];
    return (
      <motion.div
        data-overlay="ContextMenu"
        className="md3-scrim fixed inset-0 z-[75] grid place-items-center"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
      >
        <motion.form
          onClick={(e) => e.stopPropagation()}
          onSubmit={(e) => {
            e.preventDefault();
            const invalid = e.currentTarget.querySelector<HTMLInputElement>('input[aria-invalid="true"]');
            if (invalid) { invalid.focus(); return; }
            onSaveCustomConfig?.(menu.widget.id, customDraft);
            onClose();
          }}
          initial={{ opacity: 0, scale: 0.95, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.97, y: 4 }}
          transition={SPRINGS.snappy}
          className="md3-dialog flex max-h-[86vh] w-[360px] max-w-[92vw] flex-col gap-4 p-5"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-[17px] font-medium tracking-tight">{customEntry.manifest.name}</h3>
            <button type="button" aria-label="关闭" className="md3-icon-btn" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
          <ScrollArea className="min-h-0" contentClassName="flex flex-col gap-3 pr-3">
            {schema.map((field) => {
              const rawVal = customDraft[field.key] ?? field.default;
              if (field.type === 'boolean') {
                const checked = !!rawVal;
                return (
                  <button
                    key={field.key}
                    type="button"
                    role="switch"
                    aria-checked={checked}
                    className="pref-row pref-toggle rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-3 py-2"
                    onClick={() => setCustomDraft((prev) => ({ ...prev, [field.key]: !checked }))}
                  >
                    <span className="text-[13px] font-medium">{field.label}</span>
                    <span className="md3-switch scale-[0.86]" aria-hidden>
                      <span className="md3-switch-thumb" />
                    </span>
                  </button>
                );
              }
              if (field.type === 'select') {
                return (
                  <label key={field.key} className="flex flex-col gap-1">
                    <span className="text-[12px] font-medium md3-muted">{field.label}</span>
                    <AuraSelect aria-label={field.label}
                      className="md3-select w-full"
                      value={String(rawVal ?? '')}
                      onValueChange={(nextValue) => setCustomDraft((prev) => ({ ...prev, [field.key]: nextValue }))}
                    >
                      {(field.options ?? []).map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </AuraSelect>
                  </label>
                );
              }
              if (field.type === 'number') {
                return (
                  <label key={field.key} className="flex flex-col gap-1">
                    <span className="text-[12px] font-medium md3-muted">{field.label}</span>
                    <input
                      type="number"
                      className="md3-input w-full"
                      min={field.min ?? undefined}
                      max={field.max ?? undefined}
                      value={rawVal === undefined || rawVal === null ? '' : String(rawVal)}
                      onChange={(e) => setCustomDraft((prev) => ({ ...prev, [field.key]: e.target.valueAsNumber }))}
                    />
                  </label>
                );
              }
              if (field.type === 'color') {
                return (
                  <fieldset key={field.key} className="flex min-w-0 flex-col gap-2 rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3">
                    <label className="flex items-center gap-2">
                      <span className="flex-1 text-[13px] font-medium">{field.label}</span>
                      <span className="size-6 rounded-full border border-current/20" style={{backgroundColor: String(rawVal ?? '#3b82f6')}} />
                      <input className="md3-input w-28" maxLength={7} placeholder="#3b82f6"
                        aria-invalid={!/^#[a-f0-9]{6}$/i.test(String(rawVal ?? '#3b82f6'))}
                        value={String(rawVal ?? '#3b82f6')} onChange={e => {
                          const color = e.target.value;
                          setCustomDraft(prev => ({ ...prev, [field.key]: color }));
                        }} />
                    </label>
                    <div className="flex flex-wrap justify-between gap-1">
                      {['#dc4958','#eb8528','#e2b839','#329960','#128e98','#3b82f6','#8855cc','#222222','#ffffff'].map(color =>
                        <button key={color} type="button" aria-label={color} data-aura-tip={color}
                          className="size-6 cursor-pointer rounded-full border border-current/20 hover:scale-110"
                          style={{backgroundColor: color}}
                          onClick={() => setCustomDraft(prev => ({ ...prev, [field.key]: color }))} />)}
                    </div>
                    {!/^#[a-f0-9]{6}$/i.test(String(rawVal ?? '#3b82f6')) &&
                      <span role="alert" className="text-xs text-[var(--md-sys-color-error)]">请输入六位色值，例如 #3b82f6</span>}
                  </fieldset>
                );
              }
              return (
                <label key={field.key} className="flex flex-col gap-1">
                  <span className="text-[12px] font-medium md3-muted">{field.label}</span>
                  <input
                    type="text"
                    className="md3-input w-full"
                    value={String(rawVal ?? '')}
                    onChange={(e) => setCustomDraft((prev) => ({ ...prev, [field.key]: e.target.value }))}
                  />
                </label>
              );
            })}
          </ScrollArea>
          <div className="flex shrink-0 justify-end gap-2 pt-1">
            <button type="button" className="md3-btn md3-btn-text" onClick={onClose}>取消</button>
            <button type="submit" className="md3-btn md3-btn-filled">保存</button>
          </div>
        </motion.form>
      </motion.div>
    );
  }

  if (menu.type === 'widget' && menu.widget.kind !== 'custom' && (menu.editor || editing)) return (
    <UtilityEditor key={menu.widget.id} widget={menu.widget} onClose={onClose}
      onSave={patch => onSaveUtility(menu.widget.id, patch)} />
  );

  if (resizing && card) return <ResizeFrame onPreview={onPreview} card={card} settings={settings}
    bounds={customEntry ? { minCols: customEntry.manifest.minCols, minRows: customEntry.manifest.minRows, maxCols: customEntry.manifest.maxCols, maxRows: customEntry.manifest.maxRows } : undefined}
    width={workAreaWidth} height={workAreaHeight} onClose={onClose}
    onApply={box => { onResizeAt(card.id, box); onClose(); }} />;

  return (
    <motion.div
      data-overlay="ContextMenu"
      className="fixed inset-0 z-[70]"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.12 } }}
      transition={{ duration: 0.1 }}
      onClick={onClose}
      onContextMenu={(e) => {
        e.preventDefault();
        onClose();
        void window.aura?.dismissToDesktopRightClick?.();
      }}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: flippedY ? 6 : -6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: flippedY ? 3 : -3 }}
        transition={SPRINGS.menu}
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        ref={panel}
        className="md3-menu absolute flex flex-col overflow-hidden"
        style={{
          left,
          top,
          width: menuW,
          maxHeight: Math.max(80, workAreaHeight - 24),
          transformOrigin: origin,
        }}
      >
        <ScrollArea className="flex-auto min-h-0" contentClassName="p-1.5" trackInset={6}>
        {card && (
          <button type="button" className="md3-menu-item" onClick={() => setResizing(true)}>
            <span className="flex items-center gap-2.5">
              <span className="md3-menu-icon md3-muted"><MoveDiagonal2 size={15}/></span>
              <span>调整尺寸</span>
            </span>
            <span className="md3-menu-hint">{card.cols} × {card.rows}</span>
          </button>
        )}
        {onCopyScreen && displayNames?.map((name, i) => name === displayId ? null : (
          <MenuRow key={name} icon={<Copy size={15}/>} label={`复制到显示器 ${i + 1}`}
            hint="Ctrl + 拖动" onClick={() => onCopyScreen(objectId, name)} />
        ))}
        {menu.type === 'cabinet-item' ? (
          <div className="flex flex-col gap-0.5">
            <MenuRow
              icon={<ExternalLink size={15} />}
              label={getCabinetConfig(menu.widget).mappedPath && menu.item.kind === 'folder' ? '在资源管理器中打开' : '打开'}
              onClick={() => onLaunchItem(menu.item)}
            />
            <MenuRow
              icon={<FolderOpen size={15} />}
              label="打开文件所在位置"
              onClick={() => onOpenItemLocation(menu.item)}
            />
            {!getCabinetConfig(menu.widget).mappedPath && <>
                <div className="my-1 h-px md3-divider" />
                <MenuRow
                  icon={<Trash2 size={15} />}
                  label="从文件柜移出"
                  hint="保留原文件"
                  danger
                  onClick={() => onRemoveCabinetItem(menu.widget.id, menu.item.id)}
                />
            </>}
          </div>
        ) : menu.type === 'cabinet' ? (
          (() => {
            const cab = getCabinetConfig(menu.widget);
            const sort = cab.mappedPath && (!cab.sort || cab.sort === 'manual') ? 'kind' : cab.sort ?? 'manual';
            const curLayoutIdx = CABINET_LAYOUT_PRESETS.findIndex((o) => o.id === cab.layout);
            const nextLayout =
              CABINET_LAYOUT_PRESETS[(curLayoutIdx + 1) % CABINET_LAYOUT_PRESETS.length];
            const curLayoutLabel =
              CABINET_LAYOUT_PRESETS[curLayoutIdx]?.label ?? '列表式';
            return (
              <div className="flex flex-col gap-0.5">
                <MenuRow
                  icon={<Sparkles size={15} />}
                  label="切换样式…"
                  hint={curLayoutLabel}
                  onClick={() =>
                    onOpenWidgetGallery({ mode: 'switch', widgetId: menu.widget.id })
                  }
                />
                <MenuRow
                  icon={<Layers size={15} />}
                  label="快速切换布局"
                  hint={nextLayout.label}
                  onClick={() =>
                    onUpdateCabinetConfig(menu.widget.id, { layout: nextLayout.id })
                  }
                />
                {cab.mappedPath !== DESKTOP && <><MenuRow
                  icon={<FolderOpen size={15} />}
                  label={cab.mappedPath ? '更换映射文件夹…' : '映射文件夹…'}
                  onClick={() => onMapCabinet(menu.widget.id)}
                />
                {cab.mappedPath ? (
                  <MenuRow
                    icon={<X size={15} />}
                    label="解除映射"
                    onClick={() => onUpdateCabinetConfig(menu.widget.id, { mappedPath: '' })}
                  />
                ) : (
                  <MenuRow
                    icon={<Plus size={15} />}
                    label="添加文件/文件夹…"
                    onClick={() => onOpenCabinetPicker(menu.widget.id)}
                  />
                )}</>}
                <MenuRow
                  icon={<Pencil size={15} />}
                  label="重命名"
                  onClick={() => onRenameCabinet(menu.widget.id)}
                />
                <div className="mx-2 my-1 flex flex-wrap gap-1.5" role="group" aria-label="排序方式">
                  {(Object.keys(SORT_LABELS) as Array<keyof typeof SORT_LABELS>).map(key =>
                    key === 'manual' && cab.mappedPath ? null :
                    <button key={key} type="button" aria-pressed={sort === key}
                      className={'md3-chip cursor-pointer px-2 py-1 text-xs ' + (sort === key ? 'md3-chip-active' : '')}
                      onClick={() => {
                        onUpdateCabinetConfig(menu.widget.id, { sort: key, descending: key !== 'manual' &&
                          (sort === key ? !cab.descending : key === 'modified' || key === 'size') });
                        onClose();
                      }}>{SORT_LABELS[key]}{sort === key && key !== 'manual' && (cab.descending ? ' ↓' : ' ↑')}</button>)}
                </div>
                <div className="my-1 h-px md3-divider" />

                <MenuRow
                  icon={<FolderPlus size={15} />}
                  label="新建文件夹"
                  onClick={() => onCreateFolder(2, 2)}
                />
                <MenuRow
                  icon={<LayoutGrid size={15} />}
                  label="添加小组件…"
                  onClick={() => onOpenWidgetGallery({ mode: 'create', kind: 'weather-clock' })}
                />

                <div className="my-1 h-px md3-divider" />

                <MenuRow
                  icon={<Trash2 size={15} />}
                  label="移除文件柜"
                  hint="保留原文件"
                  danger
                  onClick={() => onDeleteWidget(menu.widget.id)}
                />
              </div>
            );
          })()
        ) : menu.type === 'widget' ? (
          (() => {
            if (menu.widget.kind === 'custom') {
              const w = menu.widget;
              const styleName = customEntry?.manifest.styles?.find((s) => s.id === customCfg?.style)?.name;
              const hasSchema = !!(customEntry?.manifest.configSchema && customEntry.manifest.configSchema.length > 0);
              return (
                <div className="flex flex-col gap-0.5">
                  {hasSchema && (
                    <button type="button" className="md3-menu-item" onClick={() => setEditing(true)}>
                      <span className="flex items-center gap-2.5">
                        <span className="md3-menu-icon md3-muted"><SlidersHorizontal size={15} /></span>
                        <span>小组件设置…</span>
                      </span>
                    </button>
                  )}
                  {customEntry && customEntry.manifest.styles.length > 1 && (
                    <MenuRow
                      icon={<Sparkles size={15} />}
                      label="切换样式…"
                      hint={styleName}
                      onClick={() => onOpenWidgetGallery({ mode: 'switch', widgetId: w.id })}
                    />
                  )}
                  <MenuRow
                    icon={<RefreshCw size={15} />}
                    label="重载小组件"
                    onClick={() => void extensionsReload()}
                  />
                  {customCfg?.widgetId && (
                    <MenuRow
                      icon={<FolderOpen size={15} />}
                      label="打开源码目录"
                      onClick={() => void extensionsOpenDir('widget', customCfg.widgetId)}
                    />
                  )}
                  <div className="my-1 h-px md3-divider" />
                  <MenuRow
                    icon={<LayoutGrid size={15} />}
                    label="添加小组件…"
                    onClick={() => onOpenWidgetGallery({ mode: 'create', kind: 'custom' })}
                  />
                  <div className="my-1 h-px md3-divider" />
                  <MenuRow
                    icon={<Trash2 size={15} />}
                    label="删除小组件"
                    danger
                    onClick={() => onDeleteWidget(w.id)}
                  />
                </div>
              );
            }
            if (menu.widget.kind !== 'weather-clock') {
              const w = menu.widget;
              const def = getWidgetDefinition(w.kind);
              const cfg = w.config as UtilityConfig;
              const style = def.styles.find(s=>s.id===getWidgetStyleId(w));
              const hasContent = !!(cfg?.tasks?.length || cfg?.text);
              return <div className="flex flex-col gap-0.5">
                {w.kind === 'calendar' && (
                  <button type="button" className="md3-menu-item" onClick={() => onOpenCalendar?.(w.id)}>
                    <span className="flex items-center gap-2.5"><Maximize2 size={15}/>打开日历与日程</span>
                  </button>
                )}
                {w.kind === 'todo' && (
                  <button type="button" className="md3-menu-item" onClick={() => onEditTodo(w.id)}>
                    <span className="flex items-center gap-2.5"><Pencil size={15}/>编辑待办</span>
                  </button>
                )}
                {w.kind === 'controls' && (
                  <button type="button" className="md3-menu-item" onClick={() => setEditing(true)}>
                    <span className="flex items-center gap-2.5"><SlidersHorizontal size={15}/>自定义磁贴…</span>
                  </button>
                )}
                {w.kind === 'mail' && (() => {
                  const selectedAcc = cfg?.mailAccountId || UNIFIED_ACCOUNT_ID;
                  const openMode = (mode: 'compose' | 'setup') => {
                    const target = selectedAcc === UNIFIED_ACCOUNT_ID ? mailAccounts[0]?.id : selectedAcc;
                    onOpenMail(w.id, mode, target);
                  };
                  return (
                    <>
                      <MenuRow
                        icon={<Mail size={15}/>}
                        label="全部收件箱（共用）"
                        hint={selectedAcc === UNIFIED_ACCOUNT_ID ? '✓' : undefined}
                        onClick={() => onSaveUtility(w.id, { mailAccountId: UNIFIED_ACCOUNT_ID })}
                      />
                      {mailAccounts.map((acc) => (
                        <MenuRow
                          key={acc.id}
                          icon={
                            <span
                              className="inline-block h-2.5 w-2.5 rounded-full"
                              style={{ background: acc.color }}
                            />
                          }
                          label={acc.displayName || acc.email}
                          hint={selectedAcc === acc.id ? '✓' : undefined}
                          onClick={() => onSaveUtility(w.id, { mailAccountId: acc.id })}
                        />
                      ))}
                      <div className="my-1 h-px md3-divider"/>
                      <button type="button" className="md3-menu-item" onClick={() => {
                        void openMailWindow({mode:'inbox', accountId:selectedAcc}).then(ok => {
                          if (ok) onClose(); else onOpenMail(w.id, 'inbox', selectedAcc);
                        });
                      }}>
                        <span className="flex items-center gap-2.5"><ExternalLink size={15}/>在独立窗口打开</span>
                      </button>
                      <button type="button" className="md3-menu-item" onClick={() => openMode('compose')}>
                        <span className="flex items-center gap-2.5"><Send size={15}/>写邮件…</span>
                      </button>
                      <button type="button" className="md3-menu-item" onClick={() => openMode('setup')}>
                        <span className="flex items-center gap-2.5"><Mail size={15}/>管理邮箱…</span>
                      </button>
                      <MenuRow icon={<RefreshCw size={15}/>} label="立即同步" onClick={() => void syncMailInbox(selectedAcc)}/>
                      <div className="my-1 h-px md3-divider"/>
                    </>
                  );
                })()}
                <MenuRow icon={<Sparkles size={15}/>} label="切换样式…" hint={style?.name}
                  onClick={()=>onOpenWidgetGallery({mode:'switch',widgetId:w.id})}/>
                <MenuRow icon={<LayoutGrid size={15}/>} label="添加小组件…"
                  onClick={()=>onOpenWidgetGallery({mode:'create',kind:w.kind})}/>
                <div className="my-1 h-px md3-divider"/>
                {hasContent && !confirmDelete
                  ? <button className="md3-menu-item md3-menu-item-danger" onClick={()=>setConfirmDelete(true)}>
                      <span className="flex items-center gap-2.5"><Trash2 size={15}/>删除小组件</span>
                    </button>
                  : <MenuRow icon={<Trash2 size={15}/>} label={hasContent?'确认删除及其内容':'删除小组件'} danger onClick={()=>onDeleteWidget(w.id)}/>}
              </div>;
            }
            const wcfg = (menu.widget.config as WeatherClockConfig | undefined) ?? {};
            const activeStyle = getWeatherClockStyle(wcfg.style);
            return (
              <div className="flex flex-col gap-0.5">
                <MenuRow
                  icon={<CloudSun size={15} />}
                  label="查看详细天气"
                  onClick={() => onOpenWeatherDetail(menu.widget.id)}
                />
                <MenuRow
                  icon={<Sparkles size={15} />}
                  label="切换样式…"
                  hint={activeStyle.name}
                  onClick={() =>
                    onOpenWidgetGallery({ mode: 'switch', widgetId: menu.widget.id })
                  }
                />
                <MenuRow
                  icon={<MapPin size={15} />}
                  label="切换城市…"
                  hint={wcfg.city || '自动'}
                  onClick={() => onOpenCityPicker(menu.widget.id)}
                />
                <MenuRow
                  icon={<RefreshCw size={15} />}
                  label="刷新天气"
                  onClick={onRefreshWeather}
                />

                <div className="my-1 h-px md3-divider" />

                <MenuRow
                  icon={<Clock size={15} />}
                  label="时间制式"
                  hint={(wcfg.use24Hour ?? true) ? '24 小时' : '12 小时'}
                  onClick={() =>
                    onUpdateWidgetConfig(menu.widget.id, {
                      use24Hour: !(wcfg.use24Hour ?? true),
                    })
                  }
                />
                <MenuRow
                  icon={<Clock size={15} />}
                  label="显示秒数"
                  hint={wcfg.showSeconds ? '开' : '关'}
                  onClick={() =>
                    onUpdateWidgetConfig(menu.widget.id, {
                      showSeconds: !(wcfg.showSeconds ?? false),
                    })
                  }
                />
                <MenuRow
                  icon={<Thermometer size={15} />}
                  label="温度单位"
                  hint={`°${wcfg.unit ?? 'C'}`}
                  onClick={() =>
                    onUpdateWidgetConfig(menu.widget.id, {
                      unit: (wcfg.unit ?? 'C') === 'C' ? 'F' : 'C',
                    })
                  }
                />

                <div className="my-1 h-px md3-divider" />

                <MenuRow
                  icon={<FolderPlus size={15} />}
                  label="新建文件夹"
                  onClick={() => onCreateFolder(2, 2)}
                />

                <div className="my-1 h-px md3-divider" />

                <MenuRow
                  icon={<Trash2 size={15} />}
                  label="删除小组件"
                  danger
                  onClick={() => onDeleteWidget(menu.widget.id)}
                />
              </div>
            );
          })()
        ) : menu.type === 'desktop-icon' ? (
          <div className="flex flex-col gap-0.5">
            <MenuRow
              icon={<ExternalLink size={15} />}
              label="打开"
              onClick={() => onLaunchDesktopIcon(menu.icon.id, menu.icon.item)}
            />
            <MenuRow
              icon={<FolderOpen size={15} />}
              label="打开文件所在位置"
              onClick={() => onOpenItemLocation(menu.icon.item)}
            />
            <MenuRow
              icon={<Pencil size={15} />}
              label="重命名"
              onClick={() => onRenameDesktopIcon(menu.icon.id)}
            />
            <MenuRow
              icon={<FolderPlus size={15} />}
              label="收纳为文件夹"
              onClick={() => onFolderizeDesktopIcon(menu.icon.id)}
            />
            <div className="my-1 h-px md3-divider" />
            <MenuRow
              icon={<Plus size={15} />}
              label="添加独立图标…"
              onClick={onOpenDesktopIconPicker}
            />
            <div className="my-1 h-px md3-divider" />
            <MenuRow
              icon={<Trash2 size={15} />}
              label="移出桌面"
              hint="保留原文件"
              danger
              onClick={() => onRemoveDesktopIcon(menu.icon.id)}
            />
          </div>
        ) : menu.type === 'item' ? (
          <div className="flex flex-col gap-0.5">
            <MenuRow
              icon={<ExternalLink size={15} />}
              label="打开"
              onClick={() => onLaunchItem(menu.item, menu.folder.id)}
            />
            <MenuRow
              icon={<FolderOpen size={15} />}
              label="打开文件所在位置"
              onClick={() => onOpenItemLocation(menu.item)}
            />
            <MenuRow
              icon={menu.item.pinned ? <PinOff size={15} /> : <Pin size={15} />}
              label={menu.item.pinned ? '取消固定位置' : '固定位置'}
              onClick={() => onToggleItemPin(menu.folder.id, menu.item.id)}
            />
            <MenuRow
              icon={<ArrowUpRight size={15} />}
              label="移出到桌面"
              onClick={() => onExtractItemToDesktop(menu.folder.id, menu.item)}
            />
            <div className="my-1 h-px md3-divider" />
            <MenuRow
              icon={<Trash2 size={15} />}
              label="从文件夹移出"
              hint="保留原文件"
              danger
              onClick={() => onRemoveItem(menu.folder.id, menu.item.id)}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-0.5">
            <MenuRow
              icon={<Maximize2 size={15} />}
              label="展开文件夹"
              onClick={() => onExpandFolder(menu.folder.id)}
            />
            <MenuRow
              icon={<Plus size={15} />}
              label="添加应用/文件…"
              onClick={() => onOpenPicker(menu.folder.id)}
            />
            <MenuRow
              icon={<Pencil size={15} />}
              label="重命名"
              onClick={() => onRenameFolder(menu.folder.id)}
            />
            <MenuRow
              icon={<ArrowDownWideNarrow size={15} />}
              label="排序方式"
              hint={(menu.folder.sortMode ?? 'manual') === 'smart' ? '智能' : '手动'}
              onClick={() =>
                onSetFolderSortMode(
                  menu.folder.id,
                  (menu.folder.sortMode ?? 'manual') === 'smart' ? 'manual' : 'smart'
                )
              }
            />
            {!(menu.folder.cols === 1 && menu.folder.rows === 1) && (
              <MenuRow
                icon={<Tag size={15} />}
                label="显示图标名称"
                hint={menu.folder.showItemLabels ? '开' : '关'}
                onClick={() => onToggleFolderItemLabels(menu.folder.id)}
              />
            )}

            <div className="my-1 h-px md3-divider" />

            <MenuRow
              icon={<FolderPlus size={15} />}
              label="新建文件夹"
              onClick={() => onCreateFolder(2, 2)}
            />
            <MenuRow
              icon={<LayoutGrid size={15} />}
              label="添加小组件…"
              onClick={() => onOpenWidgetGallery({ mode: 'create', kind: 'weather-clock' })}
            />

            <div className="my-1 h-px md3-divider" />

            <MenuRow
              icon={<Trash2 size={15} />}
              label="删除文件夹"
              danger
              onClick={() => onDeleteFolder(menu.folder.id)}
            />
          </div>
        )}
        {menu.type !== 'item' && menu.type !== 'cabinet-item' && <>
          <div className="my-1 h-px md3-divider" />
          <MenuRow icon={<Search size={15}/>} label="全局搜索" onClick={() => onTool('search')} />
          <MenuRow icon={<SmartFiles size={15}/>} label="智能文件管理" onClick={() => onTool('files')} />
          <MenuRow icon={<PanelsTopLeft size={15}/>} label="切换布局…" onClick={() => onTool('layouts')} />
          <MenuRow icon={<Settings size={15}/>} label="设置…" onClick={onOpenSettings}/>
        </>}
        </ScrollArea>
      </motion.div>
    </motion.div>
  );
};
