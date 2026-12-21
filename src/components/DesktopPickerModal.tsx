import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Check, FilePlus2, FolderOpen, Search, Sparkles, X } from 'lucide-react';
import { DesktopEntry, FolderItem } from '../types';
import { SpringNumber } from '../motion/primitives';
import { SPRINGS } from '../motion/tokens';
import { ScrollArea } from './ScrollArea';

export interface PickerTarget {
  kind: 'folder' | 'cabinet' | 'desktop-icons';
  id: string;
  title: string;
  items: FolderItem[];
}

interface DesktopPickerModalProps {
  target: PickerTarget;
  onAddPaths: (target: PickerTarget, paths: string[]) => void;
  onPickLocalFiles: (target: PickerTarget) => void;
  onPickLocalFolders?: (target: PickerTarget) => void;
  onClose: () => void;
}

export const DesktopPickerModal: React.FC<DesktopPickerModalProps> = ({
  target,
  onAddPaths,
  onPickLocalFiles,
  onPickLocalFolders,
  onClose,
}) => {
  const [entries, setEntries] = useState<DesktopEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const existingSet = useMemo(
    () => new Set(target.items.map((i) => i.targetPath.toLowerCase())),
    [target.items]
  );

  useEffect(() => {
    window.aura
      ?.listDesktopEntries()
      .then((list) => setEntries(list))
      .catch(() => setEntries([]))
      .finally(() => setLoading(false));

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => e.name.toLowerCase().includes(q));
  }, [entries, query]);

  const toggle = (p: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  };

  const handleConfirm = () => {
    if (selected.size > 0) {
      onAddPaths(target, Array.from(selected));
    }
    onClose();
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      onClick={onClose}
      data-overlay="DesktopPickerModal"
      className="md3-scrim fixed inset-0 z-[85] flex items-center justify-center"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 4, transition: { duration: 0.14 } }}
        transition={SPRINGS.smooth}
        onClick={(e) => e.stopPropagation()}
        className="md3-dialog flex max-h-[82vh] w-[560px] max-w-[92vw] flex-col overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label={target.kind === 'desktop-icons' ? '添加独立图标' : `添加到 ${target.title}`}
      >
        {/* MD3 Header */}
        <div className="flex items-center justify-between px-6 pb-3 pt-5">
          <div className="flex items-center gap-3 min-w-0">
            <span className="md3-icon-badge" aria-hidden>
              <Sparkles size={17} />
            </span>
            <h3 className="truncate text-[18px] font-medium tracking-tight">
              {target.kind === 'desktop-icons' ? '添加独立图标' : `添加到「${target.title}」`}
            </h3>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="md3-icon-btn"
          >
            <X size={18} />
          </button>
        </div>

        {/* MD3 Pill Search Bar + Tonal Local File/Folder Pickers */}
        <div className="flex items-center gap-2 px-5 pt-2">
          <div className="md3-search-bar flex-1">
            <Search size={16} className="shrink-0 md3-muted" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索桌面应用或文件..."
            />
          </div>
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            transition={SPRINGS.snappy}
            onClick={() => {
              onClose();
              onPickLocalFiles(target);
            }}
            className="md3-btn md3-btn-tonal shrink-0 px-3.5"
            style={{ minHeight: 44 }}
          >
            <FilePlus2 size={15} />
            <span>浏览文件</span>
          </motion.button>
          {onPickLocalFolders && (
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              transition={SPRINGS.snappy}
              onClick={() => {
                onClose();
                onPickLocalFolders(target);
              }}
              className="md3-btn md3-btn-tonal shrink-0 px-3.5"
              style={{ minHeight: 44 }}
            >
              <FolderOpen size={15} />
              <span>选择文件夹</span>
            </motion.button>
          )}
        </div>

        {/* Desktop Icons Grid */}
        <ScrollArea className="flex-auto min-h-0" contentClassName="px-5 py-4" trackInset={8}>
          {loading ? (
            <div className="grid grid-cols-4 gap-3">
              {Array.from({ length: 8 }).map((_, i) => (
                <div
                  key={i}
                  className="h-24 animate-pulse rounded-[18px]"
                  style={{ background: 'var(--md-sys-color-surface-container-low)' }}
                />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-12 text-center text-sm md3-muted">
              没有找到匹配的桌面项目
            </div>
          ) : (
            <div className="grid grid-cols-4 gap-2.5">
              {filtered.map((entry) => {
                const already = existingSet.has(entry.targetPath.toLowerCase());
                const isSelected = selected.has(entry.targetPath);
                return (
                  <motion.button
                    key={entry.targetPath}
                    type="button"
                    whileHover={already ? undefined : { scale: 1.02 }}
                    whileTap={already ? undefined : { scale: 0.96 }}
                    transition={SPRINGS.snappy}
                    disabled={already}
                    onClick={() => toggle(entry.targetPath)}
                    data-selected={isSelected}
                    data-already={already}
                    className="md3-picker-tile"
                  >
                    {entry.iconUrl ? (
                      <img
                        src={entry.iconUrl}
                        alt={entry.name}
                        className="h-11 w-11 object-contain drop-shadow-sm"
                      />
                    ) : (
                      <div
                        className="h-11 w-11 rounded-xl"
                        style={{ background: 'var(--md-sys-color-surface-container-highest)' }}
                      />
                    )}
                    <span className="mt-2 w-full truncate text-[11.5px] font-medium">
                      {entry.name}
                    </span>

                    {(isSelected || already) && (
                      <span
                        className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full"
                        style={{
                          background: already
                            ? 'var(--md-sys-color-surface-container-highest)'
                            : 'var(--md-sys-color-primary)',
                          color: already
                            ? 'var(--md-sys-color-on-surface-variant)'
                            : 'var(--md-sys-color-on-primary)',
                        }}
                      >
                        <Check size={12} strokeWidth={2.75} />
                      </span>
                    )}
                  </motion.button>
                );
              })}
            </div>
          )}
        </ScrollArea>

        {/* MD3 Footer */}
        <div
          className="flex items-center justify-between px-6 py-4"
          style={{
            borderTop:
              '1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 55%, transparent)',
          }}
        >
          <span className="text-[12.5px] md3-muted">
            已选择{' '}
            <strong
              className="font-semibold"
              style={{ color: 'var(--md-sys-color-primary)' }}
            >
              <SpringNumber value={selected.size} />
            </strong>{' '}
            项
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="md3-btn md3-btn-text"
            >
              取消
            </button>
            <motion.button
              type="button"
              whileTap={selected.size > 0 ? { scale: 0.96 } : undefined}
              transition={SPRINGS.snappy}
              disabled={selected.size === 0}
              onClick={handleConfirm}
              className="md3-btn md3-btn-filled"
            >
              {target.kind === 'cabinet' ? '引用到文件柜' : '添加到文件夹'}
            </motion.button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};
