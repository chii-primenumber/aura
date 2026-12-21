import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  AppWindow,
  ArrowRight,
  Check,
  CheckCircle2,
  FolderCheck,
  FolderOpen,
  HardDrive,
  LayoutGrid,
  Loader2,
  Minus,
  Monitor,
  Moon,
  MousePointerClick,
  Palette,
  Play,
  Power,
  RotateCw,
  Sparkles,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import {
  applyMd3Scheme,
  DEFAULT_MD3_SEED,
  deriveDynamicIconPalette,
  extractWallpaperSeed,
  type Md3PalettePreview,
} from '../utils/md3Theme';
import { AuraBrandIcon } from '../components/AuraBrandIcon';
import { BlurSwap, SharedPill, SpringNumber } from '../motion/primitives';
import { EASINGS, SPRINGS } from '../motion/tokens';
import {
  closeWindow,
  getCurrentWallpaper,
  getInstallerEnv,
  inspectInstallDir,
  isTauriRuntime,
  launchAura,
  minimizeWindow,
  onInstallerProgress,
  onWindowMoved,
  openFolder,
  pickInstallDir,
  startInstall,
  startUninstall,
  startWindowDragging,
  type DirInspectResult,
  type InstallerEnv,
  type InstallResult,
  type ProgressEventPayload,
  type UninstallResult,
} from './bridge';

type FlowKind = 'install' | 'uninstall';
type InstallStep = 'welcome' | 'options' | 'installing' | 'done';
type UninstallStep = 'confirm' | 'removing' | 'done';

const INSTALL_STAGES = [
  { id: 'prepare', label: '检查运行状态' },
  { id: 'extract', label: '解压程序文件' },
  { id: 'integrate', label: '注册系统集成' },
  { id: 'finish', label: '完成配置' },
] as const;

const UNINSTALL_STAGES = [
  { id: 'stop', label: '停止运行进程' },
  { id: 'unregister', label: '移除系统集成' },
  { id: 'cleanup', label: '清理程序文件' },
] as const;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

interface SwitchRowProps {
  icon: React.ReactNode;
  label: string;
  meta?: string;
  checked: boolean;
  danger?: boolean;
  disabled?: boolean;
  onToggle: () => void;
}

const SwitchRow: React.FC<SwitchRowProps> = ({
  icon,
  label,
  meta,
  checked,
  danger = false,
  disabled = false,
  onToggle,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    disabled={disabled}
    className={`installer-toggle-row pref-toggle${danger ? ' is-danger' : ''}`}
    onClick={onToggle}
  >
    <span className="installer-toggle-left">
      <span className="installer-row-icon">{icon}</span>
      <span style={{ minWidth: 0 }}>
        <span className="installer-row-title" style={{ display: 'block' }}>
          {label}
        </span>
        {meta ? <span className="installer-row-meta" style={{ display: 'block' }}>{meta}</span> : null}
      </span>
    </span>
    <span className="md3-switch" aria-hidden>
      <span className="md3-switch-thumb">
        {checked ? <Check size={13} strokeWidth={2.75} /> : null}
      </span>
    </span>
  </button>
);

const paneVariants = {
  enter: (dir: number) => ({
    opacity: 0,
    x: dir >= 0 ? 22 : -22,
    filter: 'blur(4px)',
  }),
  center: {
    opacity: 1,
    x: 0,
    filter: 'blur(0px)',
  },
  exit: (dir: number) => ({
    opacity: 0,
    x: dir >= 0 ? -18 : 18,
    filter: 'blur(4px)',
  }),
};

export const InstallerApp: React.FC = () => {
  const [env, setEnv] = useState<InstallerEnv | null>(null);
  const [isDark, setIsDark] = useState(false);
  const [seedHex, setSeedHex] = useState(DEFAULT_MD3_SEED);
  const [palette, setPalette] = useState<Md3PalettePreview>({
    seed: DEFAULT_MD3_SEED,
    primary: '#3b6090',
    secondary: '#555f71',
    tertiary: '#6e5676',
  });

  const [flow, setFlow] = useState<FlowKind>('install');
  const [installStep, setInstallStep] = useState<InstallStep>('welcome');
  const [uninstallStep, setUninstallStep] = useState<UninstallStep>('confirm');
  const [direction, setDirection] = useState(1);

  // Install options
  const [targetDir, setTargetDir] = useState('');
  const [dirInspect, setDirInspect] = useState<DirInspectResult | null>(null);
  const [createDesktopShortcut, setCreateDesktopShortcut] = useState(true);
  const [createStartMenuShortcut, setCreateStartMenuShortcut] = useState(true);
  const [launchAtLogin, setLaunchAtLogin] = useState(true);
  const [registerContextMenu, setRegisterContextMenu] = useState(true);
  const [launchAfterFinish, setLaunchAfterFinish] = useState(true);

  // Uninstall options
  const [removeUserData, setRemoveUserData] = useState(false);

  // Live progress & outcomes
  const [progress, setProgress] = useState<ProgressEventPayload>({
    stageId: 'prepare',
    stageLabel: '准备中',
    percent: 0,
    detail: '',
  });
  const [completedStages, setCompletedStages] = useState<string[]>([]);
  const [installResult, setInstallResult] = useState<InstallResult | null>(null);
  const [uninstallResult, setUninstallResult] = useState<UninstallResult | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const inspectTimerRef = useRef<number | null>(null);
  const lastWallpaperUrlRef = useRef<string | null>(null);

  // Initialize environment, dynamic wallpaper color, and preview query overrides
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const seedOverride = params.get('seed');
    const stepOverride = params.get('step');

    void getInstallerEnv().then(async (loaded) => {
      if (!active) return;
      setEnv(loaded);
      setIsDark(loaded.systemDark);
      const initialDir = loaded.existingInstall?.dir || loaded.defaultDir;
      setTargetDir(initialDir);
      if (loaded.existingPreferences) {
        setCreateDesktopShortcut(loaded.existingPreferences.createDesktopShortcut);
        setCreateStartMenuShortcut(loaded.existingPreferences.createStartMenuShortcut);
        setLaunchAtLogin(loaded.existingPreferences.launchAtLogin);
        setRegisterContextMenu(loaded.existingPreferences.registerContextMenu);
      }

      if (loaded.mode === 'uninstall') {
        setFlow('uninstall');
        setUninstallStep('confirm');
      } else {
        setFlow('install');
        if (!isTauriRuntime() && stepOverride) {
          if (stepOverride === 'options') setInstallStep('options');
          else if (stepOverride === 'installing') {
            setInstallStep('installing');
            setProgress({
              stageId: 'extract',
              stageLabel: '解压程序文件',
              percent: 64,
              detail: 'Aura.exe',
            });
            setCompletedStages(['prepare']);
          } else if (stepOverride === 'done') {
            setInstallStep('done');
            setInstallResult({
              targetDir: initialDir,
              exePath: `${initialDir}\\Aura.exe`,
              msixRegistered: false,
              warnings: [],
            });
          }
        }
      }

      if (seedOverride && /^#?[0-9a-fA-F]{6}$/.test(seedOverride)) {
        setSeedHex(seedOverride.startsWith('#') ? seedOverride : `#${seedOverride}`);
      } else if (loaded.wallpaperUrl) {
        lastWallpaperUrlRef.current = loaded.wallpaperUrl;
        const extracted = await extractWallpaperSeed(loaded.wallpaperUrl);
        if (active) setSeedHex(extracted);
      } else {
        // Default warm Akane-inspired or Material You seed in non-wallpaper preview
        setSeedHex('#E55966');
      }
    });

    return () => {
      active = false;
    };
  }, []);

  // Re-extract Material You palette dynamically when dragged across monitors
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | null = null;
    let timer: number | null = null;

    void onWindowMoved(() => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        try {
          const url = await getCurrentWallpaper();
          if (url && url !== lastWallpaperUrlRef.current) {
            lastWallpaperUrlRef.current = url;
            const nextSeed = await extractWallpaperSeed(url);
            setSeedHex(nextSeed);
          }
        } catch {
          // ignore transient move errors
        }
      }, 140);
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      if (timer) window.clearTimeout(timer);
      unlisten?.();
    };
  }, []);

  // Apply Material Design 3 tokens to document root
  useEffect(() => {
    const next = applyMd3Scheme(document.documentElement, seedHex, isDark);
    setPalette(next);
  }, [seedHex, isDark]);

  const iconPalette = useMemo(
    () => deriveDynamicIconPalette(seedHex, isDark),
    [seedHex, isDark]
  );

  // Live inspect install directory
  useEffect(() => {
    if (!targetDir.trim()) return;
    if (inspectTimerRef.current) window.clearTimeout(inspectTimerRef.current);
    inspectTimerRef.current = window.setTimeout(() => {
      void inspectInstallDir(targetDir).then(setDirInspect).catch(() => {});
    }, 120);
    return () => {
      if (inspectTimerRef.current) window.clearTimeout(inspectTimerRef.current);
    };
  }, [targetDir]);

  // Listen for progress events from backend
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    void onInstallerProgress((payload) => {
      setProgress((prev) => {
        if (prev.stageId && prev.stageId !== payload.stageId) {
          setCompletedStages((done) =>
            done.includes(prev.stageId) ? done : [...done, prev.stageId]
          );
        }
        return payload;
      });
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, []);

  const isWorking =
    busy ||
    (flow === 'install' && installStep === 'installing') ||
    (flow === 'uninstall' && uninstallStep === 'removing');

  const navigateInstall = useCallback((next: InstallStep, dir: number) => {
    setErrorMsg('');
    setDirection(dir);
    setInstallStep(next);
  }, []);

  const handlePickDir = useCallback(async () => {
    const picked = await pickInstallDir(targetDir || env?.defaultDir || '');
    if (picked) {
      setTargetDir(picked);
    }
  }, [targetDir, env]);

  const handleStartInstall = useCallback(async () => {
    if (!env || !targetDir.trim()) return;
    setErrorMsg('');
    setBusy(true);
    setCompletedStages([]);
    setProgress({
      stageId: 'prepare',
      stageLabel: '检查运行状态',
      percent: 6,
      detail: '',
    });
    setDirection(1);
    setInstallStep('installing');

    try {
      const result = await startInstall({
        targetDir: targetDir.trim(),
        createDesktopShortcut,
        createStartMenuShortcut,
        launchAtLogin,
        registerContextMenu,
      });
      setCompletedStages(INSTALL_STAGES.map((s) => s.id));
      setProgress({
        stageId: 'finish',
        stageLabel: '完成配置',
        percent: 100,
        detail: result.targetDir,
      });
      setInstallResult(result);
      setTimeout(() => {
        setDirection(1);
        setInstallStep('done');
        setBusy(false);
      }, 280);
    } catch (err) {
      setBusy(false);
      setErrorMsg(typeof err === 'string' ? err : err instanceof Error ? err.message : '安装失败');
      setDirection(-1);
      setInstallStep('options');
    }
  }, [
    env,
    targetDir,
    createDesktopShortcut,
    createStartMenuShortcut,
    launchAtLogin,
    registerContextMenu,
  ]);

  const handleStartUninstall = useCallback(async () => {
    const dir = env?.existingInstall?.dir || targetDir;
    if (!dir) return;
    setErrorMsg('');
    setBusy(true);
    setCompletedStages([]);
    setProgress({
      stageId: 'stop',
      stageLabel: '停止运行进程',
      percent: 10,
      detail: 'Aura.exe',
    });
    setDirection(1);
    setUninstallStep('removing');

    try {
      const result = await startUninstall({
        targetDir: dir,
        removeUserData,
      });
      setCompletedStages(UNINSTALL_STAGES.map((s) => s.id));
      setProgress({
        stageId: 'cleanup',
        stageLabel: '清理程序文件',
        percent: 100,
        detail: result.removedDir,
      });
      setUninstallResult(result);
      setTimeout(() => {
        setDirection(1);
        setUninstallStep('done');
        setBusy(false);
      }, 280);
    } catch (err) {
      setBusy(false);
      setErrorMsg(typeof err === 'string' ? err : err instanceof Error ? err.message : '卸载失败');
      setDirection(-1);
      setUninstallStep('confirm');
    }
  }, [env, targetDir, removeUserData]);

  const handleFinishInstall = useCallback(async () => {
    if (launchAfterFinish && installResult?.exePath) {
      try {
        await launchAura(installResult.exePath);
      } catch (err) {
        setErrorMsg(typeof err === 'string' ? err : '无法启动 Aura');
        return;
      }
    }
    await closeWindow();
  }, [launchAfterFinish, installResult]);

  const handleTitlebarMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;
    void startWindowDragging();
  }, []);

  const requiredBytes = env?.payloadBytes ?? 13_620_000;
  const hasEnoughSpace =
    dirInspect?.freeBytes == null || dirInspect.freeBytes > requiredBytes * 2;
  const canInstall =
    Boolean(targetDir.trim()) &&
    (dirInspect ? dirInspect.valid && dirInspect.writable && hasEnoughSpace : true) &&
    !busy;

  const isUpgrade = Boolean(env?.existingInstall);

  const activeStepperIndex =
    flow === 'install'
      ? installStep === 'welcome'
        ? 0
        : installStep === 'options' || installStep === 'installing'
          ? 1
          : 2
      : uninstallStep === 'done'
        ? 1
        : 0;

  const stepperItems =
    flow === 'install'
      ? [
          { id: 'welcome', label: '欢迎' },
          { id: 'options', label: installStep === 'installing' ? '正在安装' : '安装选项' },
          { id: 'done', label: '完成' },
        ]
      : [
          { id: 'confirm', label: uninstallStep === 'removing' ? '正在卸载' : '卸载' },
          { id: 'done', label: '完成' },
        ];

  const paneKey = `${flow}-${flow === 'install' ? installStep : uninstallStep}`;

  const content = (
    <div className="installer-shell">
      <div className="installer-ambient-glow" aria-hidden />

      {/* Custom Frameless Titlebar */}
      <header
        className="installer-titlebar"
        data-tauri-drag-region
        onMouseDown={handleTitlebarMouseDown}
      >
        <div className="installer-brand-strip">
          <AuraBrandIcon palette={iconPalette} size={24} />
          <span className="installer-brand-name">Aura</span>
          <span className="installer-version-pill">v{env?.version ?? '1.0.0-a'}</span>
        </div>

        <div className="installer-window-controls">
          <span className="md3-palette-chip" title="Material You 动态取色">
            <span className="md3-swatch" style={{ background: palette.primary }} />
            <span className="md3-swatch" style={{ background: palette.secondary }} />
            <span className="md3-swatch" style={{ background: palette.tertiary }} />
          </span>

          <button
            type="button"
            className="md3-icon-btn installer-win-btn"
            aria-label={isDark ? '切换浅色外观' : '切换深色外观'}
            onClick={() => setIsDark((d) => !d)}
          >
            <BlurSwap swapKey={isDark ? 'sun' : 'moon'}>
              {isDark ? <Sun size={16} /> : <Moon size={16} />}
            </BlurSwap>
          </button>

          <button
            type="button"
            className="md3-icon-btn installer-win-btn"
            aria-label="最小化"
            onClick={() => void minimizeWindow()}
          >
            <Minus size={16} />
          </button>

          <button
            type="button"
            className="md3-icon-btn installer-win-btn installer-win-close"
            aria-label="关闭"
            disabled={isWorking}
            onClick={() => void closeWindow()}
          >
            <X size={16} />
          </button>
        </div>
      </header>

      {/* Material 3 Expressive Pill Stepper */}
      <div className="installer-stepper-wrap">
        <div
          className="installer-stepper"
          style={{ gridTemplateColumns: `repeat(${stepperItems.length}, minmax(0, 1fr))` }}
        >
          {stepperItems.map((item, idx) => {
            const isActive = idx === activeStepperIndex;
            const isDone = idx < activeStepperIndex;
            const clickable =
              !isWorking &&
              flow === 'install' &&
              installStep !== 'done' &&
              idx < 2 &&
              idx !== activeStepperIndex;

            return (
              <button
                key={item.id}
                type="button"
                disabled={!clickable}
                className={`installer-step-btn${isActive ? ' is-active' : ''}${isDone ? ' is-done' : ''}`}
                onClick={() => {
                  if (!clickable) return;
                  navigateInstall(idx === 0 ? 'welcome' : 'options', idx > activeStepperIndex ? 1 : -1);
                }}
              >
                {isActive ? (
                  <SharedPill layoutId="installer-step-pill" className="onboarding-step-pill" />
                ) : null}
                <span className="installer-step-content">
                  {isDone ? <Check size={13} strokeWidth={2.6} /> : null}
                  <span>{item.label}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Animated Main Stage */}
      <main className="installer-main">
        <AnimatePresence mode="popLayout" custom={direction} initial={false}>
          <motion.div
            key={paneKey}
            custom={direction}
            variants={paneVariants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: 0.24, ease: EASINGS.optical }}
            className="installer-pane"
          >
            {/* ==================== INSTALL: WELCOME ==================== */}
            {flow === 'install' && installStep === 'welcome' && (
              <div className="installer-hero">
                <motion.div
                  className="installer-hero-icon-wrap"
                  initial={{ scale: 0.88, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={SPRINGS.bouncy}
                  whileHover={{ scale: 1.04 }}
                >
                  <AuraBrandIcon palette={iconPalette} size={68} />
                </motion.div>

                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                  <h1 className="installer-hero-title">Aura</h1>
                  <span className="installer-status-badge">
                    {isUpgrade ? (
                      <>
                        <RotateCw size={13} />
                        <span>
                          {env?.existingInstall?.version
                            ? env.existingInstall.version === env.version
                              ? `已安装 v${env.existingInstall.version} · 覆盖修复`
                              : `已安装 v${env.existingInstall.version} · 更新至 v${env.version}`
                            : `已安装 · 更新至 v${env?.version ?? '1.0.0-a'}`}
                        </span>
                      </>
                    ) : (
                      <>
                        <Sparkles size={13} />
                        <span>v{env?.version ?? '1.0.0-a'} · Windows 11</span>
                      </>
                    )}
                  </span>
                </div>

                <div className="installer-feature-grid">
                  <div className="installer-feature-tile">
                    <span className="installer-feature-icon">
                      <LayoutGrid size={18} />
                    </span>
                    <span className="installer-feature-label">桌面文件夹</span>
                  </div>
                  <div className="installer-feature-tile">
                    <span className="installer-feature-icon">
                      <Sparkles size={18} />
                    </span>
                    <span className="installer-feature-label">桌面小组件</span>
                  </div>
                  <div className="installer-feature-tile">
                    <span className="installer-feature-icon">
                      <Palette size={18} />
                    </span>
                    <span className="installer-feature-label">动态取色</span>
                  </div>
                </div>

                {env?.existingInstall ? (
                  <div className="installer-existing-pill">
                    <FolderCheck size={16} style={{ flexShrink: 0, color: 'var(--md-sys-color-primary)' }} />
                    <span className="installer-mono-path" title={env.existingInstall.dir}>
                      {env.existingInstall.dir}
                    </span>
                  </div>
                ) : null}
              </div>
            )}

            {/* ==================== INSTALL: OPTIONS ==================== */}
            {flow === 'install' && installStep === 'options' && (
              <>
                <div>
                  <div className="installer-section-label">安装位置</div>
                  <div className="md3-card installer-path-card">
                    <div className="installer-path-row">
                      <input
                        type="text"
                        className="md3-input installer-path-input"
                        value={targetDir}
                        onChange={(e) => setTargetDir(e.target.value)}
                        spellCheck={false}
                      />
                      <button
                        type="button"
                        className="md3-btn md3-btn-tonal"
                        style={{ height: 40, paddingInline: 14, flexShrink: 0 }}
                        onClick={() => void handlePickDir()}
                      >
                        <FolderOpen size={15} />
                        <span>浏览</span>
                      </button>
                    </div>
                    <div className="installer-path-meta">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        <HardDrive size={13} />
                        <span>所需 {formatBytes(requiredBytes)}</span>
                      </span>
                      {dirInspect?.freeBytes != null ? (
                        <span
                          style={{
                            color: hasEnoughSpace ? undefined : 'var(--md-sys-color-error)',
                            fontWeight: hasEnoughSpace ? 500 : 600,
                          }}
                        >
                          可用 {formatBytes(dirInspect.freeBytes)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="installer-section-label">系统集成</div>
                  <div className="md3-card">
                    <SwitchRow
                      icon={<Monitor size={17} />}
                      label="桌面快捷方式"
                      checked={createDesktopShortcut}
                      onToggle={() => setCreateDesktopShortcut((v) => !v)}
                    />
                    <div className="md3-divider installer-divider" />
                    <SwitchRow
                      icon={<AppWindow size={17} />}
                      label="开始菜单快捷方式"
                      checked={createStartMenuShortcut}
                      onToggle={() => setCreateStartMenuShortcut((v) => !v)}
                    />
                    <div className="md3-divider installer-divider" />
                    <SwitchRow
                      icon={<Power size={17} />}
                      label="开机自动启动"
                      checked={launchAtLogin}
                      onToggle={() => setLaunchAtLogin((v) => !v)}
                    />
                    <div className="md3-divider installer-divider" />
                    <SwitchRow
                      icon={<MousePointerClick size={17} />}
                      label="桌面右键菜单"
                      checked={registerContextMenu}
                      onToggle={() => setRegisterContextMenu((v) => !v)}
                    />
                  </div>
                </div>

                {dirInspect?.error || errorMsg ? (
                  <div className="md3-error-banner" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <AlertCircle size={15} style={{ flexShrink: 0 }} />
                    <span>{errorMsg || dirInspect?.error}</span>
                  </div>
                ) : null}
              </>
            )}

            {/* ==================== INSTALL: PROGRESS ==================== */}
            {flow === 'install' && installStep === 'installing' && (
              <div className="installer-progress-stage">
                <div className="installer-progress-hero">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0 }}>
                    <motion.div
                      animate={{ scale: [1, 1.045, 1] }}
                      transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
                    >
                      <AuraBrandIcon palette={iconPalette} size={50} />
                    </motion.div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 16, fontWeight: 650 }}>
                        <BlurSwap swapKey={progress.stageLabel}>{progress.stageLabel}</BlurSwap>
                      </div>
                      <div
                        className="installer-mono-path"
                        style={{ marginTop: 4, color: 'var(--md-sys-color-on-surface-variant)' }}
                      >
                        {progress.detail || targetDir}
                      </div>
                    </div>
                  </div>
                  <div className="installer-progress-percent">
                    <SpringNumber value={Math.min(100, Math.max(0, Math.round(progress.percent)))} />
                    <span style={{ fontSize: 16, fontWeight: 600, marginLeft: 1 }}>%</span>
                  </div>
                </div>

                <div className="installer-progress-track">
                  <motion.div
                    className="installer-progress-fill"
                    initial={{ width: '0%' }}
                    animate={{ width: `${Math.min(100, Math.max(4, progress.percent))}%` }}
                    transition={SPRINGS.smooth}
                  >
                    <div className="installer-progress-sheen" />
                  </motion.div>
                </div>

                <div className="installer-stage-list">
                  {INSTALL_STAGES.map((stage) => {
                    const isDone = completedStages.includes(stage.id);
                    const isActive = !isDone && progress.stageId === stage.id;
                    return (
                      <div
                        key={stage.id}
                        className={`installer-stage-item${isActive ? ' is-active' : ''}${isDone ? ' is-done' : ''}`}
                      >
                        <span style={{ display: 'inline-flex', width: 18, justifyContent: 'center' }}>
                          {isDone ? (
                            <CheckCircle2 size={17} style={{ color: 'var(--md-sys-color-primary)' }} />
                          ) : isActive ? (
                            <Loader2 size={17} className="installer-spin" style={{ color: 'var(--md-sys-color-primary)' }} />
                          ) : (
                            <span className="installer-stage-dot" />
                          )}
                        </span>
                        <span>{stage.label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* ==================== INSTALL: COMPLETE ==================== */}
            {flow === 'install' && installStep === 'done' && (
              <div className="installer-hero" style={{ gap: 18 }}>
                <motion.div
                  className="installer-hero-icon-wrap"
                  initial={{ scale: 0.85, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={SPRINGS.bouncy}
                >
                  <AuraBrandIcon palette={iconPalette} size={68} />
                  <motion.span
                    className="installer-done-badge"
                    initial={{ scale: 0, rotate: -25 }}
                    animate={{ scale: 1, rotate: 0 }}
                    transition={{ ...SPRINGS.bouncy, delay: 0.12 }}
                  >
                    <Check size={18} strokeWidth={3} />
                  </motion.span>
                </motion.div>

                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
                  <h1 className="installer-hero-title" style={{ fontSize: 24 }}>
                    {isUpgrade ? '更新完成' : '安装完成'}
                  </h1>
                  <div className="installer-existing-pill" style={{ width: 'auto', maxWidth: '100%' }}>
                    <FolderCheck size={15} style={{ flexShrink: 0, color: 'var(--md-sys-color-primary)' }} />
                    <span className="installer-mono-path">{installResult?.targetDir || targetDir}</span>
                  </div>
                </div>

                <div className="md3-card" style={{ width: '100%' }}>
                  <SwitchRow
                    icon={<Play size={16} />}
                    label="完成后启动 Aura"
                    checked={launchAfterFinish}
                    onToggle={() => setLaunchAfterFinish((v) => !v)}
                  />
                </div>

                {installResult && installResult.warnings.length > 0 ? (
                  <div className="installer-warning-box">
                    {installResult.warnings[0]}
                  </div>
                ) : null}

                {errorMsg ? (
                  <div className="md3-error-banner" style={{ width: '100%' }}>
                    {errorMsg}
                  </div>
                ) : null}
              </div>
            )}

            {/* ==================== UNINSTALL: CONFIRM ==================== */}
            {flow === 'uninstall' && uninstallStep === 'confirm' && (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '8px 4px 4px' }}>
                  <AuraBrandIcon palette={iconPalette} size={48} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: '-0.02em' }}>
                      卸载 Aura
                    </div>
                    <div className="installer-mono-path" style={{ marginTop: 3, color: 'var(--md-sys-color-on-surface-variant)' }}>
                      {env?.existingInstall?.dir || targetDir}
                    </div>
                  </div>
                </div>

                <div className="md3-card">
                  <SwitchRow
                    icon={<Trash2 size={17} />}
                    label="同时清除个人配置与数据"
                    meta={env?.appDataDir}
                    checked={removeUserData}
                    danger
                    onToggle={() => setRemoveUserData((v) => !v)}
                  />
                </div>

                {errorMsg ? (
                  <div className="md3-error-banner" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <AlertCircle size={15} style={{ flexShrink: 0 }} />
                    <span>{errorMsg}</span>
                  </div>
                ) : null}
              </>
            )}

            {/* ==================== UNINSTALL: PROGRESS ==================== */}
            {flow === 'uninstall' && uninstallStep === 'removing' && (
              <div className="installer-progress-stage">
                <div className="installer-progress-hero">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0 }}>
                    <AuraBrandIcon palette={iconPalette} size={48} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 16, fontWeight: 650 }}>
                        <BlurSwap swapKey={progress.stageLabel}>{progress.stageLabel}</BlurSwap>
                      </div>
                      <div className="installer-mono-path" style={{ marginTop: 4, color: 'var(--md-sys-color-on-surface-variant)' }}>
                        {progress.detail}
                      </div>
                    </div>
                  </div>
                  <div className="installer-progress-percent">
                    <SpringNumber value={Math.min(100, Math.max(0, Math.round(progress.percent)))} />
                    <span style={{ fontSize: 16, fontWeight: 600, marginLeft: 1 }}>%</span>
                  </div>
                </div>

                <div className="installer-progress-track">
                  <motion.div
                    className="installer-progress-fill"
                    initial={{ width: '0%' }}
                    animate={{ width: `${Math.min(100, Math.max(4, progress.percent))}%` }}
                    transition={SPRINGS.smooth}
                  />
                </div>

                <div className="installer-stage-list">
                  {UNINSTALL_STAGES.map((stage) => {
                    const isDone = completedStages.includes(stage.id);
                    const isActive = !isDone && progress.stageId === stage.id;
                    return (
                      <div
                        key={stage.id}
                        className={`installer-stage-item${isActive ? ' is-active' : ''}${isDone ? ' is-done' : ''}`}
                      >
                        <span style={{ display: 'inline-flex', width: 18, justifyContent: 'center' }}>
                          {isDone ? (
                            <CheckCircle2 size={17} style={{ color: 'var(--md-sys-color-primary)' }} />
                          ) : isActive ? (
                            <Loader2 size={17} className="installer-spin" style={{ color: 'var(--md-sys-color-primary)' }} />
                          ) : (
                            <span className="installer-stage-dot" />
                          )}
                        </span>
                        <span>{stage.label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* ==================== UNINSTALL: DONE ==================== */}
            {flow === 'uninstall' && uninstallStep === 'done' && (
              <div className="installer-hero" style={{ gap: 16 }}>
                <motion.div
                  className="installer-hero-icon-wrap"
                  initial={{ scale: 0.88, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={SPRINGS.bouncy}
                >
                  <CheckCircle2 size={44} style={{ color: 'var(--md-sys-color-primary)' }} />
                </motion.div>
                <h1 className="installer-hero-title" style={{ fontSize: 24 }}>
                  已卸载 Aura
                </h1>
                {uninstallResult?.removedDir ? (
                  <div className="installer-existing-pill" style={{ width: 'auto', maxWidth: '100%' }}>
                    <span className="installer-mono-path">{uninstallResult.removedDir}</span>
                  </div>
                ) : null}
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Footer Actions */}
      <footer className="installer-footer">
        {/* Left side */}
        <div>
          {flow === 'install' && installStep === 'welcome' && isUpgrade ? (
            <button
              type="button"
              className="md3-btn md3-btn-danger-text"
              onClick={() => {
                setErrorMsg('');
                setDirection(1);
                setFlow('uninstall');
                setUninstallStep('confirm');
              }}
            >
              <Trash2 size={15} />
              <span>卸载</span>
            </button>
          ) : null}

          {flow === 'install' && installStep === 'options' ? (
            <button
              type="button"
              className="md3-btn md3-btn-text"
              onClick={() => navigateInstall('welcome', -1)}
            >
              返回
            </button>
          ) : null}

          {flow === 'install' && installStep === 'done' ? (
            <button
              type="button"
              className="md3-btn md3-btn-tonal"
              onClick={() => void openFolder(installResult?.targetDir || targetDir)}
            >
              <FolderOpen size={15} />
              <span>打开目录</span>
            </button>
          ) : null}

          {flow === 'uninstall' && uninstallStep === 'confirm' ? (
            <button
              type="button"
              className="md3-btn md3-btn-text"
              onClick={() => {
                if (env?.mode === 'uninstall') {
                  void closeWindow();
                } else {
                  setErrorMsg('');
                  setDirection(-1);
                  setFlow('install');
                  setInstallStep('welcome');
                }
              }}
            >
              {env?.mode === 'uninstall' ? '取消' : '返回'}
            </button>
          ) : null}
        </div>

        {/* Right side */}
        <div className="installer-footer-actions">
          {flow === 'install' && installStep === 'welcome' ? (
            isUpgrade ? (
              <>
                <button
                  type="button"
                  className="md3-btn md3-btn-tonal"
                  onClick={() => navigateInstall('options', 1)}
                >
                  <span>选项</span>
                </button>
                <button
                  type="button"
                  className="md3-btn md3-btn-filled"
                  disabled={!canInstall}
                  onClick={() => void handleStartInstall()}
                >
                  <span>覆盖更新</span>
                  <ArrowRight size={15} />
                </button>
              </>
            ) : (
              <button
                type="button"
                className="md3-btn md3-btn-filled"
                onClick={() => navigateInstall('options', 1)}
              >
                <span>开始安装</span>
                <ArrowRight size={15} />
              </button>
            )
          ) : null}

          {flow === 'install' && installStep === 'options' ? (
            <button
              type="button"
              className="md3-btn md3-btn-filled"
              disabled={!canInstall}
              onClick={() => void handleStartInstall()}
            >
              <span>{isUpgrade ? '立即更新' : '立即安装'}</span>
              <ArrowRight size={15} />
            </button>
          ) : null}

          {flow === 'install' && installStep === 'done' ? (
            <button
              type="button"
              className="md3-btn md3-btn-filled"
              onClick={() => void handleFinishInstall()}
            >
              <span>{launchAfterFinish ? '启动 Aura' : '完成'}</span>
            </button>
          ) : null}

          {flow === 'uninstall' && uninstallStep === 'confirm' ? (
            <button
              type="button"
              className="md3-btn md3-btn-danger"
              disabled={busy}
              onClick={() => void handleStartUninstall()}
            >
              <Trash2 size={15} />
              <span>确认卸载</span>
            </button>
          ) : null}

          {flow === 'uninstall' && uninstallStep === 'done' ? (
            <button
              type="button"
              className="md3-btn md3-btn-filled"
              onClick={() => void closeWindow()}
            >
              完成
            </button>
          ) : null}
        </div>
      </footer>
    </div>
  );

  if (!isTauriRuntime()) {
    return <div className="installer-stage-preview">{content}</div>;
  }

  return content;
};
