import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  BookOpen, CalendarDays, ListTodo, StickyNote, CloudSun, Archive, Bell, Search, PanelsTopLeft, Files,
  Check,
  Eye,
  EyeOff,
  FolderPlus,
  LayoutGrid,
  Mail,
  Plus,
  Power,
  RefreshCw,
  Settings,
  SlidersHorizontal,
} from 'lucide-react';
import { AuraBrandIcon } from './AuraBrandIcon';
import { ScrollArea } from './ScrollArea';
import { SharedPill } from '../motion/primitives';
import { EASINGS, SPRINGS } from '../motion/tokens';
import { DynamicIconPalette, generateMd3Scheme } from '../utils/md3Theme';

export interface TrayMenuOpenPayload {
  id: number;
  anchorX: number;
  anchorY: number;
  monitorWidth: number;
  monitorHeight: number;
  workArea: { x: number; y: number; width: number; height: number };
  expandMode: 'hyperos' | 'bubble';
  material: string;
  desktopIconsHidden: boolean;
  pinToDesktop: boolean;
  wallpaperSeed: string;
  isDark: boolean;
  iconPalette: DynamicIconPalette;
}

interface TrayMenuProps {
  data: TrayMenuOpenPayload;
  onClose: () => void;
  onCommand: (
    command: string,
    payload?: unknown
  ) => Promise<Record<string, unknown> | void>;
}

const MENU_WIDTH = 268;
const VIEWPORT_MARGIN = 10;

export const TrayMenu: React.FC<TrayMenuProps> = ({ data, onClose, onCommand }) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const [menuH, setMenuH] = useState(0);

  const [expandMode, setExpandMode] = useState<'hyperos' | 'bubble'>(data.expandMode);
  const [desktopIconsHidden, setDesktopIconsHidden] = useState(data.desktopIconsHidden);

  useEffect(() => {
    setExpandMode(data.expandMode);
    setDesktopIconsHidden(data.desktopIconsHidden);
  }, [data.id, data.expandMode, data.desktopIconsHidden]);

  const palettePreview = useMemo(
    () => generateMd3Scheme(data.wallpaperSeed, data.isDark).preview,
    [data.wallpaperSeed, data.isDark]
  );

  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const measure = () => setMenuH(el.offsetHeight);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing) {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const root = panelRef.current;
      if (!root) return;
      const items = Array.from(
        root.querySelectorAll<HTMLButtonElement>('[data-tray-item]:not(:disabled)')
      );
      if (items.length === 0) return;
      e.preventDefault();
      const idx = items.indexOf(document.activeElement as HTMLButtonElement);
      const next =
        e.key === 'ArrowDown'
          ? (idx + 1) % items.length
          : idx <= 0
            ? items.length - 1
            : idx - 1;
      items[next]?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const wa = data.workArea;
  const estH = menuH > 0 ? menuH : 460;
  const onRightHalf = data.anchorX >= wa.x + wa.width * 0.5;
  const rawLeft = onRightHalf ? data.anchorX - MENU_WIDTH + 24 : data.anchorX - 16;
  const left = Math.max(
    wa.x + VIEWPORT_MARGIN,
    Math.min(wa.x + wa.width - MENU_WIDTH - VIEWPORT_MARGIN, rawLeft)
  );

  const spaceAbove = data.anchorY - (wa.y + VIEWPORT_MARGIN);
  const opensUp = spaceAbove >= estH * 0.65 || data.anchorY > wa.y + wa.height * 0.5;
  const rawTop = opensUp ? data.anchorY - estH - 12 : data.anchorY + 12;
  const top = Math.max(
    wa.y + VIEWPORT_MARGIN,
    Math.min(wa.y + wa.height - estH - VIEWPORT_MARGIN, rawTop)
  );

  const originX =
    data.anchorX >= left + MENU_WIDTH * 0.55
      ? 'right'
      : data.anchorX <= left + MENU_WIDTH * 0.45
        ? 'left'
        : 'center';
  const originY = opensUp ? 'bottom' : 'top';
  const transformOrigin = `${originY} ${originX}`;

  const fireAndClose = (command: string, payload?: unknown) => {
    void onCommand(command, payload);
    onClose();
  };

  const handleSetExpandMode = (mode: 'hyperos' | 'bubble') => {
    if (expandMode === mode) return;
    setExpandMode(mode);
    void onCommand('set-expand-mode', mode);
  };

  const handleToggleDesktopIcons = () => {
    const next = !desktopIconsHidden;
    setDesktopIconsHidden(next);
    void onCommand('toggle-desktop-icons').then((res) => {
      if (res && typeof res.desktopIconsHidden === 'boolean') {
        setDesktopIconsHidden(res.desktopIconsHidden);
      }
    });
  };

  return (
    <motion.div
      data-overlay="TrayMenu"
      className="fixed inset-0 z-[95]"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.12 } }}
      transition={{ duration: 0.1 }}
      onPointerDown={onClose}
      onContextMenu={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <motion.div
        ref={panelRef}
        role="menu"
        aria-label="Aura 系统托盘菜单"
        className="md3-menu md3-tray-menu absolute flex flex-col overflow-hidden"
        style={{
          left,
          top,
          width: MENU_WIDTH,
          maxHeight: Math.max(120, wa.height - VIEWPORT_MARGIN * 2),
          transformOrigin,
        }}
        initial={{ opacity: 0, scale: 0.92, y: opensUp ? 10 : -10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{
          opacity: 0,
          scale: 0.95,
          y: opensUp ? 6 : -6,
          transition: { duration: 0.13, ease: EASINGS.exit },
        }}
        transition={SPRINGS.menu}
        onPointerDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <div className="flex items-center justify-between px-3 pt-2.5 pb-2">
          <div className="flex items-center gap-2">
            <AuraBrandIcon palette={data.iconPalette} size={24} className="shrink-0" />
            <span className="text-[13.5px] font-semibold tracking-tight">Aura</span>
          </div>
          <div className="md3-palette-chip" title={palettePreview.seed}>
            <span className="md3-swatch" style={{ background: palettePreview.primary }} />
            <span className="md3-swatch" style={{ background: palettePreview.secondary }} />
            <span className="md3-swatch" style={{ background: palettePreview.tertiary }} />
          </div>
        </div>

        <ScrollArea
          className="min-h-0 flex-1"
          contentClassName="flex flex-col gap-0.5 px-1.5 pb-1.5"
          trackInset={6}
        >
          <div className="grid grid-cols-2 gap-1.5 px-0.5 pb-1">
            <button
              type="button"
              role="menuitem"
              data-tray-item
              className="md3-tray-tile"
              onClick={() => fireAndClose('new-large')}
            >
              <FolderPlus size={14} className="shrink-0" />
              <span>大文件夹</span>
              <span className="md3-tray-tile-meta">2×2</span>
            </button>
            <button
              type="button"
              role="menuitem"
              data-tray-item
              className="md3-tray-tile"
              onClick={() => fireAndClose('new-small')}
            >
              <FolderPlus size={14} className="shrink-0" />
              <span>小文件夹</span>
              <span className="md3-tray-tile-meta">1×1</span>
            </button>
          </div>

          <button
            type="button"
            role="menuitem"
            data-tray-item
            className="md3-menu-item"
            onClick={() => fireAndClose('new-desktop-icon')}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="md3-menu-icon md3-muted"><Plus size={15} /></span>
              <span className="truncate">添加独立图标…</span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            data-tray-item
            className="md3-menu-item"
            onClick={() => fireAndClose('new-file-cabinet')}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="md3-menu-icon md3-muted"><Archive size={15} /></span>
              <span className="truncate">新建文件柜</span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            data-tray-item
            className="md3-menu-item"
            onClick={() => fireAndClose('open-widget-gallery')}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="md3-menu-icon md3-muted"><LayoutGrid size={15} /></span>
              <span className="truncate">添加小组件…</span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            data-tray-item
            className="md3-menu-item"
            onClick={() => fireAndClose('new-control-center')}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="md3-menu-icon md3-muted"><SlidersHorizontal size={15} /></span>
              <span className="truncate">新建控制中心</span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            data-tray-item
            className="md3-menu-item"
            onClick={() => fireAndClose('new-mail')}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="md3-menu-icon md3-muted"><Mail size={15} /></span>
              <span className="truncate">新建邮箱收件箱</span>
            </span>
          </button>

          <div className="my-1 h-px md3-divider" />

          <div className="px-0.5 py-0.5">
            <div className="md3-tray-segment" role="group" aria-label="展开风格">
              {([
                { id: 'hyperos', label: '全屏模糊' },
                { id: 'bubble', label: '毛玻璃气泡' },
              ] as const).map((opt) => {
                const active = expandMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    data-tray-item
                    className={`md3-tray-segment-btn ${active ? 'is-active' : ''}`}
                    onClick={() => handleSetExpandMode(opt.id)}
                  >
                    {active && (
                      <SharedPill
                        layoutId="tray-expand-pill"
                        className="md3-tray-segment-pill"
                      />
                    )}
                    <span className="relative z-10">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={desktopIconsHidden}
            data-tray-item
            className="md3-menu-item"
            onClick={handleToggleDesktopIcons}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="md3-menu-icon md3-muted">
                {desktopIconsHidden ? <EyeOff size={15} /> : <Eye size={15} />}
              </span>
              <span className="truncate">隐藏系统桌面图标</span>
            </span>
            <span className="md3-switch-sm" aria-hidden>
              <span className="md3-switch-sm-thumb">
                {desktopIconsHidden && <Check size={10} strokeWidth={3.2} />}
              </span>
            </span>
          </button>

          <div className="my-1 h-px md3-divider" />

          <button
            type="button"
            role="menuitem"
            data-tray-item
            className="md3-menu-item"
            onClick={() => fireAndClose('refresh-wp')}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="md3-menu-icon md3-muted"><RefreshCw size={15} /></span>
              <span className="truncate">刷新壁纸与配色</span>
            </span>
          </button>
          {([['open-search','全局搜索',Search],['open-inbox','通知中心',Bell],['open-files','智能文件管理',Files],['open-layouts','切换布局…',PanelsTopLeft],
              ['new-desktop-files','添加桌面文件',Files],['new-weather-clock','新建天气时钟',CloudSun],
              ['new-calendar','新建日历',CalendarDays],['new-todo','新建待办',ListTodo],['new-memo','新建备忘录',StickyNote],['open-guide','使用引导',BookOpen]] as const).map(([id,label,Icon]) =>
            <button key={id} role="menuitem" data-tray-item className="md3-menu-item" onClick={() => fireAndClose(id)}>
              <span className="flex items-center gap-2.5"><span className="md3-menu-icon md3-muted"><Icon size={15}/></span>{label}</span>
            </button>)}
          <div className="my-1 h-px md3-divider" />

          <button
            type="button"
            role="menuitem"
            data-tray-item
            className="md3-menu-item md3-menu-item-danger"
            onClick={() => fireAndClose('quit')}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="md3-menu-icon"><Power size={15} /></span>
              <span className="truncate">退出 Aura</span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            data-tray-item
            className="md3-menu-item"
            onClick={() => fireAndClose('open-settings')}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="md3-menu-icon md3-muted"><Settings size={15} /></span>
              <span className="truncate">设置…</span>
            </span>
          </button>

        </ScrollArea>
      </motion.div>
    </motion.div>
  );
};
