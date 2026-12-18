import React, { useEffect } from 'react';
import { motion } from 'motion/react';
import {
  ExternalLink,
  FolderOpen,
  FolderPlus,
  LayoutGrid,
  Maximize2,
  Minus,
  Pencil,
  Plus,
  Settings,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AppSettings, FolderItem, FolderWidget } from '../types';
import { SPRINGS } from '../motion/tokens';

export type ContextMenuState =
  | { type: 'folder'; x: number; y: number; folder: FolderWidget }
  | { type: 'item'; x: number; y: number; folder: FolderWidget; item: FolderItem }
  | null;

interface ContextMenuProps {
  menu: NonNullable<ContextMenuState>;
  settings: AppSettings;
  workAreaWidth: number;
  workAreaHeight: number;
  onClose: () => void;
  onExpandFolder: (folderId: string) => void;
  onResizeFolder: (folderId: string, cols: number, rows: number) => void;
  onOpenPicker: (folderId: string) => void;
  onPickFiles: (folderId: string) => void;
  onRenameFolder: (folderId: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onCreateFolder: (cols: number, rows: number) => void;
  onToggleExpandMode: () => void;
  onOpenSettings: () => void;
  onLaunchItem: (item: FolderItem) => void;
  onOpenItemLocation: (item: FolderItem) => void;
  onRemoveItem: (folderId: string, itemId: string) => void;
}

const SIZE_PRESETS: Array<{ label: string; cols: number; rows: number }> = [
  { label: '1×1 小', cols: 1, rows: 1 },
  { label: '2×2 大', cols: 2, rows: 2 },
  { label: '2×3', cols: 3, rows: 2 },
  { label: '3×2', cols: 2, rows: 3 },
  { label: '3×3', cols: 3, rows: 3 },
  { label: '1×4 条', cols: 4, rows: 1 },
];

export const ContextMenu: React.FC<ContextMenuProps> = ({
  menu,
  settings,
  workAreaWidth,
  workAreaHeight,
  onClose,
  onExpandFolder,
  onResizeFolder,
  onOpenPicker,
  onPickFiles,
  onRenameFolder,
  onDeleteFolder,
  onCreateFolder,
  onToggleExpandMode,
  onOpenSettings,
  onLaunchItem,
  onOpenItemLocation,
  onRemoveItem,
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const menuW = menu.type === 'folder' ? 248 : 196;
  const menuH = menu.type === 'folder' ? 420 : 138;
  const left = Math.max(12, Math.min(workAreaWidth - menuW - 12, menu.x));
  const top = Math.max(12, Math.min(workAreaHeight - menuH - 12, menu.y));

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
      className={`flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-2 text-left text-[13px] font-medium transition-colors ${
        danger
          ? 'text-rose-400 hover:bg-rose-500/20'
          : 'text-white/92 hover:bg-white/14'
      }`}
    >
      <span className="flex items-center gap-2.5">
        <span className="opacity-80">{icon}</span>
        <span>{label}</span>
      </span>
      {hint && <span className="text-[11px] text-white/45">{hint}</span>}
    </button>
  );

  return (
    <div
      className="fixed inset-0 z-[70]"
      onClick={onClose}
      onContextMenu={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.92, filter: 'blur(4px)', y: -4 }}
        animate={{ opacity: 1, scale: 1, filter: 'blur(0px)', y: 0 }}
        exit={{ opacity: 0, scale: 0.94, filter: 'blur(3px)' }}
        transition={SPRINGS.snappy}
        onClick={(e) => e.stopPropagation()}
        className="absolute overflow-hidden rounded-2xl p-1.5 text-white"
        style={{
          left,
          top,
          width: menuW,
          background: 'rgba(24, 28, 38, 0.86)',
          backdropFilter: 'blur(24px) saturate(1.4)',
          boxShadow:
            '0 20px 52px rgba(0, 0, 0, 0.44), inset 0 1px 0 rgba(255, 255, 255, 0.22), inset 0 0 0 1px rgba(255, 255, 255, 0.1)',
        }}
      >
        {menu.type === 'item' ? (
          <div className="flex flex-col gap-0.5">
            <MenuRow
              icon={<ExternalLink size={14} />}
              label="打开"
              onClick={() => onLaunchItem(menu.item)}
            />
            <MenuRow
              icon={<FolderOpen size={14} />}
              label="打开文件所在位置"
              onClick={() => onOpenItemLocation(menu.item)}
            />
            <div className="my-1 h-px bg-white/10" />
            <MenuRow
              icon={<Trash2 size={14} />}
              label="从文件夹移出"
              danger
              onClick={() => onRemoveItem(menu.folder.id, menu.item.id)}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-0.5">
            <MenuRow
              icon={<Maximize2 size={14} />}
              label="展开文件夹"
              onClick={() => onExpandFolder(menu.folder.id)}
            />

            {/* Inline Custom Size Picker */}
            <div className="my-1 rounded-xl bg-white/7 p-2">
              <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-white/65">
                <span className="flex items-center gap-1.5">
                  <LayoutGrid size={12} />
                  <span>文件夹尺寸</span>
                </span>
                <span className="tabular-nums text-white/90">
                  {menu.folder.cols} 列 × {menu.folder.rows} 行
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1">
                {SIZE_PRESETS.map((p) => {
                  const active =
                    menu.folder.cols === p.cols && menu.folder.rows === p.rows;
                  return (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => onResizeFolder(menu.folder.id, p.cols, p.rows)}
                      className={`cursor-pointer rounded-lg py-1 text-[11px] font-medium transition-all ${
                        active
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'bg-white/8 text-white/85 hover:bg-white/18'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>

              {/* Fine-grained custom col/row steppers (1..6) */}
              <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-white/80">
                <div className="flex flex-1 items-center justify-between rounded-lg bg-white/8 px-2 py-1">
                  <span className="text-white/55">列</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onResizeFolder(
                          menu.folder.id,
                          Math.max(1, menu.folder.cols - 1),
                          menu.folder.rows
                        )
                      }
                      className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-md bg-white/10 hover:bg-white/25"
                    >
                      <Minus size={11} />
                    </button>
                    <span className="w-3 text-center tabular-nums">
                      {menu.folder.cols}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onResizeFolder(
                          menu.folder.id,
                          Math.min(6, menu.folder.cols + 1),
                          menu.folder.rows
                        )
                      }
                      className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-md bg-white/10 hover:bg-white/25"
                    >
                      <Plus size={11} />
                    </button>
                  </div>
                </div>

                <div className="flex flex-1 items-center justify-between rounded-lg bg-white/8 px-2 py-1">
                  <span className="text-white/55">行</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onResizeFolder(
                          menu.folder.id,
                          menu.folder.cols,
                          Math.max(1, menu.folder.rows - 1)
                        )
                      }
                      className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-md bg-white/10 hover:bg-white/25"
                    >
                      <Minus size={11} />
                    </button>
                    <span className="w-3 text-center tabular-nums">
                      {menu.folder.rows}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onResizeFolder(
                          menu.folder.id,
                          menu.folder.cols,
                          Math.min(6, menu.folder.rows + 1)
                        )
                      }
                      className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-md bg-white/10 hover:bg-white/25"
                    >
                      <Plus size={11} />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <MenuRow
              icon={<Plus size={14} />}
              label="从桌面导入图标..."
              onClick={() => onOpenPicker(menu.folder.id)}
            />
            <MenuRow
              icon={<FolderOpen size={14} />}
              label="选择本地文件/程序..."
              onClick={() => onPickFiles(menu.folder.id)}
            />
            <MenuRow
              icon={<Pencil size={14} />}
              label="重命名文件夹"
              onClick={() => onRenameFolder(menu.folder.id)}
            />

            <div className="my-1 h-px bg-white/10" />

            <MenuRow
              icon={<Sparkles size={14} />}
              label="切换展开风格"
              hint={settings.expandMode === 'hyperos' ? '全屏模糊' : '玻璃气泡'}
              onClick={onToggleExpandMode}
            />
            <MenuRow
              icon={<FolderPlus size={14} />}
              label="新建大文件夹 (2×2)"
              onClick={() => onCreateFolder(2, 2)}
            />
            <MenuRow
              icon={<FolderPlus size={14} />}
              label="新建小文件夹 (1×1)"
              onClick={() => onCreateFolder(1, 1)}
            />
            <MenuRow
              icon={<Settings size={14} />}
              label="外观与动效设置..."
              onClick={onOpenSettings}
            />

            <div className="my-1 h-px bg-white/10" />

            <MenuRow
              icon={<Trash2 size={14} />}
              label="删除此文件夹"
              danger
              onClick={() => onDeleteFolder(menu.folder.id)}
            />
          </div>
        )}
      </motion.div>
    </div>
  );
};
