import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Check, FolderOpen, Search, X } from 'lucide-react';
import { DesktopEntry, FolderWidget } from '../types';
import { SPRINGS } from '../motion/tokens';

interface DesktopPickerModalProps {
  folder: FolderWidget;
  onAddPaths: (folderId: string, paths: string[]) => void;
  onPickLocalFiles: (folderId: string) => void;
  onClose: () => void;
}

export const DesktopPickerModal: React.FC<DesktopPickerModalProps> = ({
  folder,
  onAddPaths,
  onPickLocalFiles,
  onClose,
}) => {
  const [entries, setEntries] = useState<DesktopEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const existingSet = useMemo(
    () => new Set(folder.items.map((i) => i.targetPath.toLowerCase())),
    [folder.items]
  );

  useEffect(() => {
    window.aura
      ?.listDesktopEntries()
      .then((list) => setEntries(list))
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
      onAddPaths(folder.id, Array.from(selected));
    }
    onClose();
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
      className="fixed inset-0 z-[85] flex items-center justify-center bg-black/30 backdrop-blur-[3px]"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 12, filter: 'blur(6px)' }}
        animate={{ opacity: 1, scale: 1, y: 0, filter: 'blur(0px)' }}
        exit={{ opacity: 0, scale: 0.95, y: 8, filter: 'blur(4px)' }}
        transition={SPRINGS.smooth}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[82vh] w-[540px] max-w-[92vw] flex-col overflow-hidden rounded-[28px] text-white"
        style={{
          background: 'rgba(22, 26, 36, 0.9)',
          backdropFilter: 'blur(32px) saturate(1.4)',
          boxShadow:
            '0 28px 80px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.2), inset 0 0 0 1px rgba(255, 255, 255, 0.1)',
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div>
            <h3 className="text-[15px] font-semibold">
              添加到「{folder.title}」
            </h3>
            <p className="text-[11px] text-white/55">
              勾选你桌面上的应用或文件（原文件留在原处不动）
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white/75 hover:bg-white/20"
          >
            <X size={15} />
          </button>
        </div>

        {/* Search + Local File Picker */}
        <div className="flex items-center gap-2 px-5 pt-4">
          <div className="relative flex-1">
            <Search
              size={14}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/45"
            />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索桌面应用或文件..."
              className="w-full rounded-xl bg-white/10 py-2 pl-9 pr-3 text-[13px] text-white placeholder-white/40 outline-none focus:ring-1 focus:ring-white/35"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              onClose();
              onPickLocalFiles(folder.id);
            }}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-white/12 px-3 py-2 text-[12px] font-medium hover:bg-white/20"
          >
            <FolderOpen size={14} />
            <span>浏览其他文件</span>
          </button>
        </div>

        {/* Desktop Icons Grid */}
        <div className="aura-scroll flex-1 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="grid grid-cols-4 gap-3">
              {Array.from({ length: 8 }).map((_, i) => (
                <div
                  key={i}
                  className="h-24 animate-pulse rounded-2xl bg-white/8"
                />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-12 text-center text-sm text-white/50">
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
                    whileHover={{ scale: 1.03 }}
                    whileTap={{ scale: 0.95 }}
                    transition={SPRINGS.snappy}
                    disabled={already}
                    onClick={() => toggle(entry.targetPath)}
                    className={`relative flex cursor-pointer flex-col items-center rounded-2xl p-2.5 text-center transition-colors ${
                      already
                        ? 'cursor-default bg-white/5 opacity-45'
                        : isSelected
                        ? 'bg-blue-500/30 ring-1.5 ring-blue-400'
                        : 'bg-white/6 hover:bg-white/14'
                    }`}
                  >
                    {entry.iconUrl ? (
                      <img
                        src={entry.iconUrl}
                        alt={entry.name}
                        className="h-11 w-11 object-contain drop-shadow"
                      />
                    ) : (
                      <div className="h-11 w-11 rounded-xl bg-white/15" />
                    )}
                    <span className="mt-1.5 w-full truncate text-[11px] font-medium text-white/90">
                      {entry.name}
                    </span>

                    {(isSelected || already) && (
                      <span
                        className={`absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full ${
                          already ? 'bg-white/25' : 'bg-blue-500'
                        }`}
                      >
                        <Check size={11} className="text-white" />
                      </span>
                    )}
                  </motion.button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-white/10 px-6 py-3.5">
          <span className="text-[12px] text-white/60">
            已选择 <strong className="text-white">{selected.size}</strong> 项
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded-xl bg-white/10 px-3.5 py-1.5 text-[12px] font-medium hover:bg-white/18"
            >
              取消
            </button>
            <button
              type="button"
              disabled={selected.size === 0}
              onClick={handleConfirm}
              className="cursor-pointer rounded-xl bg-blue-500 px-4 py-1.5 text-[12px] font-semibold text-white transition-opacity hover:bg-blue-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              添加到文件夹
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};
