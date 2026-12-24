import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  BookOpen,
  Check,
  Copy,
  FilePlus2,
  FolderOpen,
  Palette,
  Plus,
  Puzzle,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { AppSettings, CustomWidgetEntry, ExtensionSpecInfo } from '../types';
import {
  buildAgentPrompt,
  extensionsCreateSample,
  extensionsDelete,
  extensionsGetSpec,
  extensionsImportMaterial,
  extensionsImportWidget,
  extensionsOpenDir,
  extensionsOpenSpec,
  extensionsReload,
  useCustomExtensions,
} from '../bridge/extensions';
import { folderCorners, WallpaperGlass } from './WallpaperGlass';
import { ScrollArea } from './ScrollArea';
import { SharedPill } from '../motion/primitives';
import { EASINGS, SPRINGS } from '../motion/tokens';

export type CustomExtensionsTab = 'materials' | 'widgets' | 'spec';

interface CustomExtensionsModalProps {
  initialTab: CustomExtensionsTab;
  settings: AppSettings;
  onApplyMaterial: (material: AppSettings['material']) => void;
  onAddCustomWidget: (entry: CustomWidgetEntry) => void;
  onClose: () => void;
}

export const CustomExtensionsModal: React.FC<CustomExtensionsModalProps> = ({
  initialTab,
  settings,
  onApplyMaterial,
  onAddCustomWidget,
  onClose,
}) => {
  const snapshot = useCustomExtensions();
  const [tab, setTab] = useState<CustomExtensionsTab>(initialTab);
  const [spec, setSpec] = useState<ExtensionSpecInfo | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    void extensionsGetSpec().then(setSpec).catch(() => {});
  }, [snapshot.revision]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((k) => (k === key ? null : k)), 1600);
    } catch {
      setError('复制失败');
    }
  };

  const runAction = async (flag: string, fn: () => Promise<unknown>) => {
    setBusy(flag);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  };

  const matErrors = snapshot.errors.filter((e) => e.kind === 'material');
  const widErrors = snapshot.errors.filter((e) => e.kind === 'widget');

  const tabs: Array<{ id: CustomExtensionsTab; label: string; icon: React.ReactNode }> = [
    { id: 'materials', label: '外观材质', icon: <Palette size={14} /> },
    { id: 'widgets', label: '小组件', icon: <Puzzle size={14} /> },
    { id: 'spec', label: '开发规范', icon: <BookOpen size={14} /> },
  ];

  return (
    <motion.div
      data-overlay="CustomExtensionsModal"
      className="md3-scrim fixed inset-0 z-[92] grid place-items-center"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.14 }}
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="自定义扩展管理"
        onClick={(e) => e.stopPropagation()}
        initial={{ opacity: 0, scale: 0.95, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 4, transition: { duration: 0.12, ease: EASINGS.exit } }}
        transition={SPRINGS.smooth}
        className="md3-dialog flex h-[min(640px,86vh)] w-[min(680px,92vw)] flex-col overflow-hidden"
      >
        <header className="flex items-center justify-between gap-3 px-5 pb-3 pt-4">
          <div className="flex items-center gap-2.5">
            <span className="md3-icon-badge" style={{ width: 34, height: 34, borderRadius: 12 }} aria-hidden>
              {tab === 'materials' ? <Palette size={16} /> : tab === 'widgets' ? <Puzzle size={16} /> : <BookOpen size={16} />}
            </span>
            <h2 className="text-[17px] font-medium tracking-tight">自定义扩展</h2>
          </div>

          <div className="flex items-center gap-2">
            <div className="md3-segmented" role="tablist" aria-label="扩展类型">
              {tabs.map((t) => {
                const active = tab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTab(t.id)}
                  >
                    {active && <SharedPill layoutId="ext-tab-pill" className="md3-segment-pill" />}
                    <span className="relative z-10 inline-flex items-center gap-1.5">
                      {t.icon}
                      {t.label}
                    </span>
                  </button>
                );
              })}
            </div>
            <button type="button" aria-label="关闭" className="md3-icon-btn" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </header>

        <ScrollArea className="flex-auto min-h-0" contentClassName="flex flex-col gap-3 px-5 pb-4" trackInset={8}>
          {error && (
            <div role="alert" className="md3-error-banner text-[12px]">
              {error}
            </div>
          )}

          {tab === 'materials' && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!!busy}
                  className="md3-btn md3-btn-filled px-3.5 py-1.5 text-[12px]"
                  onClick={() => void runAction('imp-mat', extensionsImportMaterial)}
                >
                  <Upload size={13} />
                  <span>导入材质…</span>
                </button>
                <button
                  type="button"
                  disabled={!!busy}
                  className="md3-btn md3-btn-tonal px-3 py-1.5 text-[12px]"
                  onClick={() => void runAction('sam-mat', () => extensionsCreateSample('material'))}
                >
                  <Sparkles size={13} />
                  <span>创建示例</span>
                </button>
                <button
                  type="button"
                  disabled={!!busy}
                  className="md3-btn md3-btn-outlined px-3 py-1.5 text-[12px]"
                  onClick={() => void runAction('open-mat', () => extensionsOpenDir('material'))}
                >
                  <FolderOpen size={13} />
                  <span>打开目录</span>
                </button>
                <button
                  type="button"
                  disabled={!!busy}
                  className="md3-btn md3-btn-text px-2.5 py-1.5 text-[12px]"
                  onClick={() => void runAction('reload', extensionsReload)}
                >
                  <RefreshCw size={13} className={busy === 'reload' ? 'animate-spin' : ''} />
                  <span>重新扫描</span>
                </button>
              </div>

              {matErrors.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  {matErrors.map((err, i) => (
                    <div key={`${err.path}-${i}`} className="md3-error-banner flex flex-col gap-0.5 text-[11.5px]">
                      <span className="font-semibold">{err.message}</span>
                      <span className="truncate font-mono text-[10.5px] opacity-80">{err.path}</span>
                    </div>
                  ))}
                </div>
              )}

              {snapshot.materials.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 rounded-[20px] bg-[var(--md-sys-color-surface-container-low)] px-6 py-10 text-center">
                  <Palette size={26} className="opacity-45" />
                  <span className="text-[13.5px] font-medium opacity-80">暂无自定义材质</span>
                  <div className="flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      className="md3-btn md3-btn-tonal px-3 py-1.5 text-[12px]"
                      onClick={() => void runAction('sam-mat', () => extensionsCreateSample('material'))}
                    >
                      <FilePlus2 size={13} />
                      <span>生成示例材质</span>
                    </button>
                    <button
                      type="button"
                      className="md3-btn md3-btn-outlined px-3 py-1.5 text-[12px]"
                      onClick={() => setTab('spec')}
                    >
                      <BookOpen size={13} />
                      <span>查看开发规范</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {snapshot.materials.map((mat) => {
                    const active = settings.material === mat.fullId;
                    return (
                      <div
                        key={mat.id}
                        className="flex items-center gap-3 rounded-[18px] bg-[var(--md-sys-color-surface-container-low)] p-2.5"
                      >
                        <div className="material-sample shrink-0" style={{ width: 76, height: 42 }}>
                          <WallpaperGlass
                            sample
                            x={0}
                            y={0}
                            settings={{ ...settings, material: mat.fullId }}
                            radius={11}
                            borderRadiusCss={
                              mat.manifest.cornerRadiusCss
                                ? folderCorners(mat.fullId, 16, snapshot.materials)
                                : undefined
                            }
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-[13.5px] font-semibold">{mat.manifest.name}</span>
                            <span className="rounded-full bg-[var(--md-sys-color-surface-container-highest)] px-2 py-0.5 font-mono text-[10px] opacity-75">
                              v{mat.manifest.version}
                            </span>
                          </div>
                          <div className="truncate font-mono text-[10.5px] opacity-60">{mat.id}</div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            className={`md3-btn px-3 py-1.5 text-[12px] ${active ? 'md3-btn-filled' : 'md3-btn-tonal'}`}
                            onClick={() => onApplyMaterial(mat.fullId)}
                          >
                            {active ? <Check size={13} /> : null}
                            <span>{active ? '已启用' : '启用'}</span>
                          </button>
                          <button
                            type="button"
                            aria-label="打开目录"
                            data-aura-tip="打开目录"
                            className="md3-icon-btn"
                            onClick={() => void extensionsOpenDir('material', mat.id)}
                          >
                            <FolderOpen size={15} />
                          </button>
                          <button
                            type="button"
                            aria-label="删除"
                            data-aura-tip="删除"
                            disabled={!!busy}
                            className="md3-icon-btn text-[var(--md-sys-color-error)]"
                            onClick={() =>
                              void runAction(`del-${mat.id}`, async () => {
                                await extensionsDelete('material', mat.id);
                                if (active) onApplyMaterial('liquid');
                              })
                            }
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {tab === 'widgets' && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!!busy}
                  className="md3-btn md3-btn-filled px-3.5 py-1.5 text-[12px]"
                  onClick={() => void runAction('imp-wid', extensionsImportWidget)}
                >
                  <Upload size={13} />
                  <span>导入小组件…</span>
                </button>
                <button
                  type="button"
                  disabled={!!busy}
                  className="md3-btn md3-btn-tonal px-3 py-1.5 text-[12px]"
                  onClick={() => void runAction('sam-wid', () => extensionsCreateSample('widget'))}
                >
                  <Sparkles size={13} />
                  <span>创建示例</span>
                </button>
                <button
                  type="button"
                  disabled={!!busy}
                  className="md3-btn md3-btn-outlined px-3 py-1.5 text-[12px]"
                  onClick={() => void runAction('open-wid', () => extensionsOpenDir('widget'))}
                >
                  <FolderOpen size={13} />
                  <span>打开目录</span>
                </button>
                <button
                  type="button"
                  disabled={!!busy}
                  className="md3-btn md3-btn-text px-2.5 py-1.5 text-[12px]"
                  onClick={() => void runAction('reload', extensionsReload)}
                >
                  <RefreshCw size={13} className={busy === 'reload' ? 'animate-spin' : ''} />
                  <span>重新扫描</span>
                </button>
              </div>

              {widErrors.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  {widErrors.map((err, i) => (
                    <div key={`${err.path}-${i}`} className="md3-error-banner flex flex-col gap-0.5 text-[11.5px]">
                      <span className="font-semibold">{err.message}</span>
                      <span className="truncate font-mono text-[10.5px] opacity-80">{err.path}</span>
                    </div>
                  ))}
                </div>
              )}

              {snapshot.widgets.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 rounded-[20px] bg-[var(--md-sys-color-surface-container-low)] px-6 py-10 text-center">
                  <Puzzle size={26} className="opacity-45" />
                  <span className="text-[13.5px] font-medium opacity-80">暂无自定义小组件</span>
                  <div className="flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      className="md3-btn md3-btn-tonal px-3 py-1.5 text-[12px]"
                      onClick={() => void runAction('sam-wid', () => extensionsCreateSample('widget'))}
                    >
                      <FilePlus2 size={13} />
                      <span>生成示例小组件</span>
                    </button>
                    <button
                      type="button"
                      className="md3-btn md3-btn-outlined px-3 py-1.5 text-[12px]"
                      onClick={() => setTab('spec')}
                    >
                      <BookOpen size={13} />
                      <span>查看开发规范</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {snapshot.widgets.map((w) => (
                    <div
                      key={w.id}
                      className="flex items-center gap-3 rounded-[18px] bg-[var(--md-sys-color-surface-container-low)] p-3"
                    >
                      <span className="md3-icon-badge shrink-0" style={{ width: 38, height: 38, borderRadius: 13 }} aria-hidden>
                        <Puzzle size={17} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[13.5px] font-semibold">{w.manifest.name}</span>
                          <span className="rounded-full bg-[var(--md-sys-color-surface-container-highest)] px-2 py-0.5 text-[10.5px] font-medium tabular-nums opacity-80">
                            {w.manifest.defaultCols}×{w.manifest.defaultRows}
                          </span>
                          <span className="rounded-full bg-[var(--md-sys-color-surface-container-highest)] px-2 py-0.5 font-mono text-[10px] opacity-75">
                            v{w.manifest.version}
                          </span>
                        </div>
                        <div className="truncate font-mono text-[10.5px] opacity-60">{w.id}</div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          className="md3-btn md3-btn-filled px-3 py-1.5 text-[12px]"
                          onClick={() => {
                            onAddCustomWidget(w);
                            onClose();
                          }}
                        >
                          <Plus size={13} />
                          <span>添加到桌面</span>
                        </button>
                        <button
                          type="button"
                          aria-label="打开目录"
                          data-aura-tip="打开目录"
                          className="md3-icon-btn"
                          onClick={() => void extensionsOpenDir('widget', w.id)}
                        >
                          <FolderOpen size={15} />
                        </button>
                        <button
                          type="button"
                          aria-label="删除"
                          data-aura-tip="删除"
                          disabled={!!busy}
                          className="md3-icon-btn text-[var(--md-sys-color-error)]"
                          onClick={() => void runAction(`del-${w.id}`, () => extensionsDelete('widget', w.id))}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'spec' && (
            <>
              <div className="flex flex-wrap items-center gap-2 rounded-[16px] bg-[var(--md-sys-color-surface-container-low)] p-2.5">
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] opacity-75" data-aura-tip={spec?.specPath ?? snapshot.specPath}>
                  {spec?.specPath || snapshot.specPath || 'SPEC.md'}
                </span>
                <button
                  type="button"
                  className="md3-btn md3-btn-outlined px-2.5 py-1 text-[11.5px]"
                  onClick={() => void extensionsOpenSpec()}
                >
                  <FolderOpen size={12} />
                  <span>打开文件</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!spec}
                  className="md3-btn md3-btn-filled px-3 py-1.5 text-[12px]"
                  onClick={() => spec && void copyText(buildAgentPrompt('widget', spec), 'prompt-widget')}
                >
                  {copiedKey === 'prompt-widget' ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copiedKey === 'prompt-widget' ? '已复制' : '复制小组件 Agent 提示词'}</span>
                </button>
                <button
                  type="button"
                  disabled={!spec}
                  className="md3-btn md3-btn-tonal px-3 py-1.5 text-[12px]"
                  onClick={() => spec && void copyText(buildAgentPrompt('material', spec), 'prompt-mat')}
                >
                  {copiedKey === 'prompt-mat' ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copiedKey === 'prompt-mat' ? '已复制' : '复制材质 Agent 提示词'}</span>
                </button>
                <button
                  type="button"
                  disabled={!spec}
                  className="md3-btn md3-btn-outlined px-3 py-1.5 text-[12px]"
                  onClick={() => spec && void copyText(spec.markdown, 'spec-full')}
                >
                  {copiedKey === 'spec-full' ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copiedKey === 'spec-full' ? '已复制' : '复制完整规范'}</span>
                </button>
              </div>

              <pre className="whitespace-pre-wrap break-words rounded-[18px] bg-[var(--md-sys-color-surface-container-low)] p-4 font-mono text-[11.5px] leading-relaxed select-text">
                {spec?.markdown ?? '加载中…'}
              </pre>
            </>
          )}
        </ScrollArea>

        <footer className="flex items-center justify-between gap-2 border-t border-[color-mix(in_srgb,var(--md-sys-color-outline-variant)_50%,transparent)] px-5 py-3">
          <div className="flex items-center gap-2">
            {tab !== 'spec' && spec && (
              <button
                type="button"
                className="md3-btn md3-btn-tonal px-3 py-1.5 text-[12px]"
                onClick={() =>
                  void copyText(
                    buildAgentPrompt(tab === 'materials' ? 'material' : 'widget', spec),
                    'footer-prompt'
                  )
                }
              >
                {copiedKey === 'footer-prompt' ? <Check size={13} /> : <Copy size={13} />}
                <span>{copiedKey === 'footer-prompt' ? '已复制提示词' : '复制 Agent 提示词'}</span>
              </button>
            )}
            {tab !== 'spec' && (
              <button
                type="button"
                className="md3-btn md3-btn-text px-2.5 py-1.5 text-[12px]"
                onClick={() => setTab('spec')}
              >
                <BookOpen size={13} />
                <span>查看规范</span>
              </button>
            )}
          </div>
          <button type="button" className="md3-btn md3-btn-filled px-5 py-1.5 text-[12.5px]" onClick={onClose}>
            完成
          </button>
        </footer>
      </motion.div>
    </motion.div>
  );
};
