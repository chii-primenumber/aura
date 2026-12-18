import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  Eye,
  EyeOff,
  FolderPlus,
  Layers,
  MousePointerClick,
  RefreshCw,
  Sliders,
  Sparkles,
  X,
} from 'lucide-react';
import { AppSettings, ExpandMode, GlassTheme } from '../types';
import { SharedPill, SpringNumber } from '../motion/primitives';
import { SPRINGS } from '../motion/tokens';

interface SettingsModalProps {
  settings: AppSettings;
  onChange: (patch: Partial<AppSettings>) => void;
  onCreateFolder: (cols: number, rows: number) => void;
  onRefreshWallpaper: () => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onChange,
  onCreateFolder,
  onRefreshWallpaper,
  onClose,
}) => {
  const [desktopIconsVisible, setDesktopIconsVisible] = useState(true);
  const [contextMenuEnabled, setContextMenuEnabled] = useState(false);
  const [busyFlag, setBusyFlag] = useState<string | null>(null);

  useEffect(() => {
    window.aura?.getDesktopIconsVisible().then(setDesktopIconsVisible).catch(() => {});
    window.aura?.getContextMenuRegistered().then(setContextMenuEnabled).catch(() => {});

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const toggleDesktopIcons = async () => {
    setBusyFlag('icons');
    try {
      const next = !desktopIconsVisible;
      const ok = await window.aura.setDesktopIconsVisible(next);
      if (ok) setDesktopIconsVisible(next);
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
    } finally {
      setBusyFlag(null);
    }
  };

  const ToggleSwitch = ({
    checked,
    onToggle,
    disabled = false,
  }: {
    checked: boolean;
    onToggle: () => void;
    disabled?: boolean;
  }) => (
    <button
      type="button"
      disabled={disabled}
      onClick={onToggle}
      className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full p-0.5 transition-colors ${
        checked ? 'bg-blue-500' : 'bg-white/20'
      } ${disabled ? 'opacity-50' : ''}`}
    >
      <motion.span
        layout
        transition={SPRINGS.snappy}
        className="block h-5 w-5 rounded-full bg-white shadow-md"
        style={{ marginLeft: checked ? 'auto' : 0 }}
      />
    </button>
  );

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/25 backdrop-blur-[2px]"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 12, filter: 'blur(6px)' }}
        animate={{ opacity: 1, scale: 1, y: 0, filter: 'blur(0px)' }}
        exit={{ opacity: 0, scale: 0.95, y: 8, filter: 'blur(4px)' }}
        transition={SPRINGS.smooth}
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[86vh] w-[460px] max-w-[92vw] flex-col overflow-hidden rounded-[28px] text-white"
        style={{
          background: 'rgba(22, 26, 36, 0.88)',
          backdropFilter: 'blur(32px) saturate(1.45)',
          boxShadow:
            '0 28px 80px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.22), inset 0 0 0 1px rgba(255, 255, 255, 0.1)',
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-blue-400 to-violet-500 shadow-md">
              <Sliders size={15} className="text-white" />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold tracking-tight">AuraFolders 设置</h2>
              <p className="text-[11px] text-white/55">实时生效 · 保留原生 Win11 右键菜单</p>
            </div>
          </div>
          <motion.button
            type="button"
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.9 }}
            transition={SPRINGS.snappy}
            onClick={onClose}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white/75 hover:bg-white/20 hover:text-white"
          >
            <X size={15} />
          </motion.button>
        </div>

        {/* Body */}
        <div className="aura-scroll flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* Quick Create Row */}
          <div className="grid grid-cols-2 gap-2.5">
            <motion.button
              type="button"
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.97 }}
              transition={SPRINGS.snappy}
              onClick={() => {
                onCreateFolder(2, 2);
                onClose();
              }}
              className="flex cursor-pointer items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-blue-500/85 to-indigo-500/85 px-3 py-2.5 text-[13px] font-medium shadow-md hover:brightness-110"
            >
              <FolderPlus size={15} />
              <span>新建大文件夹 (2×2)</span>
            </motion.button>
            <motion.button
              type="button"
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.97 }}
              transition={SPRINGS.snappy}
              onClick={() => {
                onCreateFolder(1, 1);
                onClose();
              }}
              className="flex cursor-pointer items-center justify-center gap-2 rounded-2xl bg-white/12 px-3 py-2.5 text-[13px] font-medium hover:bg-white/20"
            >
              <FolderPlus size={15} />
              <span>新建小文件夹 (1×1)</span>
            </motion.button>
          </div>

          {/* Expand Mode Segmented Control */}
          <div>
            <label className="mb-2 flex items-center gap-1.5 text-[12px] font-medium text-white/70">
              <Sparkles size={13} />
              <span>文件夹展开动效风格</span>
            </label>
            <div className="grid grid-cols-2 gap-1 rounded-2xl bg-white/8 p-1">
              {(
                [
                  { id: 'hyperos', label: '全屏高斯模糊 (仿澎湃OS)' },
                  { id: 'bubble', label: '圆角毛玻璃气泡浮窗' },
                ] as Array<{ id: ExpandMode; label: string }>
              ).map((opt) => {
                const active = settings.expandMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChange({ expandMode: opt.id })}
                    className={`relative cursor-pointer rounded-xl px-3 py-2 text-[12px] font-medium transition-colors ${
                      active ? 'text-slate-900' : 'text-white/75 hover:text-white'
                    }`}
                  >
                    {active && (
                      <SharedPill
                        layoutId="settings-expand-mode"
                        className="rounded-xl bg-white shadow-sm"
                      />
                    )}
                    <span className="relative z-10">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Glass Theme */}
          <div>
            <label className="mb-2 flex items-center gap-1.5 text-[12px] font-medium text-white/70">
              <Layers size={13} />
              <span>毛玻璃色调</span>
            </label>
            <div className="grid grid-cols-3 gap-1 rounded-2xl bg-white/8 p-1">
              {(
                [
                  { id: 'light', label: '浅色磨砂' },
                  { id: 'dark', label: '深色磨砂' },
                  { id: 'auto', label: '自动柔和' },
                ] as Array<{ id: GlassTheme; label: string }>
              ).map((opt) => {
                const active = settings.glassTheme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChange({ glassTheme: opt.id })}
                    className={`relative cursor-pointer rounded-xl px-2 py-1.5 text-[12px] font-medium transition-colors ${
                      active ? 'text-slate-900' : 'text-white/75 hover:text-white'
                    }`}
                  >
                    {active && (
                      <SharedPill
                        layoutId="settings-glass-theme"
                        className="rounded-xl bg-white shadow-sm"
                      />
                    )}
                    <span className="relative z-10">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Live Sliders with SpringNumber */}
          <div className="space-y-3.5 rounded-2xl bg-white/6 p-4">
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[12px]">
                <span className="text-white/75">卡片圆角</span>
                <span className="font-medium text-white">
                  <SpringNumber value={settings.cardRadius} /> px
                </span>
              </div>
              <input
                type="range"
                min={14}
                max={36}
                step={1}
                value={settings.cardRadius}
                onChange={(e) => onChange({ cardRadius: Number(e.target.value) })}
                className="aura-slider w-full"
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between text-[12px]">
                <span className="text-white/75">毛玻璃模糊度</span>
                <span className="font-medium text-white">
                  <SpringNumber value={settings.blurAmount} /> px
                </span>
              </div>
              <input
                type="range"
                min={8}
                max={44}
                step={1}
                value={settings.blurAmount}
                onChange={(e) => onChange({ blurAmount: Number(e.target.value) })}
                className="aura-slider w-full"
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between text-[12px]">
                <span className="text-white/75">玻璃蒙层浓度</span>
                <span className="font-medium text-white">
                  <SpringNumber value={Math.round(settings.glassOpacity * 100)} /> %
                </span>
              </div>
              <input
                type="range"
                min={10}
                max={72}
                step={1}
                value={Math.round(settings.glassOpacity * 100)}
                onChange={(e) =>
                  onChange({ glassOpacity: Number(e.target.value) / 100 })
                }
                className="aura-slider w-full"
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between text-[12px]">
                <span className="text-white/75">图标基准尺寸</span>
                <span className="font-medium text-white">
                  <SpringNumber value={settings.iconSize} /> px
                </span>
              </div>
              <input
                type="range"
                min={46}
                max={72}
                step={2}
                value={settings.iconSize}
                onChange={(e) => onChange({ iconSize: Number(e.target.value) })}
                className="aura-slider w-full"
              />
            </div>
          </div>

          {/* Native Desktop Integration Toggles */}
          <div className="space-y-3 rounded-2xl bg-white/6 p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-1.5 text-[13px] font-medium">
                  {desktopIconsVisible ? <Eye size={14} /> : <EyeOff size={14} />}
                  <span>纯净手机桌面（隐藏系统原生图标）</span>
                </div>
                <p className="mt-0.5 text-[11px] text-white/50">
                  不破坏 Win11 原生右键菜单，退出本程序自动恢复显示
                </p>
              </div>
              <ToggleSwitch
                checked={!desktopIconsVisible}
                disabled={busyFlag === 'icons'}
                onToggle={toggleDesktopIcons}
              />
            </div>

            <div className="h-px bg-white/8" />

            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-1.5 text-[13px] font-medium">
                  <MousePointerClick size={14} />
                  <span>将「新建文件夹」加入桌面右键菜单</span>
                </div>
                <p className="mt-0.5 text-[11px] text-white/50">
                  零侵入写入当前用户菜单，完整保留 Win11 原生样式
                </p>
              </div>
              <ToggleSwitch
                checked={contextMenuEnabled}
                disabled={busyFlag === 'menu'}
                onToggle={toggleContextMenu}
              />
            </div>

            <div className="h-px bg-white/8" />

            <div className="flex items-center justify-between gap-3">
              <span className="text-[13px] font-medium">显示文件夹下方名称</span>
              <ToggleSwitch
                checked={settings.showFolderTitle}
                onToggle={() =>
                  onChange({ showFolderTitle: !settings.showFolderTitle })
                }
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-[13px] font-medium">拖动自动对齐网格</span>
              <ToggleSwitch
                checked={settings.snapToGrid}
                onToggle={() => onChange({ snapToGrid: !settings.snapToGrid })}
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-[13px] font-medium">开机自动启动</span>
              <ToggleSwitch
                checked={settings.launchAtLogin}
                onToggle={() =>
                  onChange({ launchAtLogin: !settings.launchAtLogin })
                }
              />
            </div>
          </div>

          <button
            type="button"
            onClick={onRefreshWallpaper}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-white/10 py-2.5 text-[13px] font-medium text-white/90 transition-colors hover:bg-white/18"
          >
            <RefreshCw size={14} />
            <span>换了壁纸？手动刷新毛玻璃折射</span>
          </button>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-white/10 px-6 py-3 text-[11px] text-white/45">
          <span>快捷键 Alt+Shift+N 快速新建大文件夹</span>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-white px-3.5 py-1.5 text-[12px] font-semibold text-slate-900 hover:bg-white/90"
          >
            <Check size={13} />
            <span>完成</span>
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
};
