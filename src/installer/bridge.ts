import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';

export type InstallerLaunchMode = 'install' | 'upgrade' | 'uninstall';

export interface ExistingInstallInfo {
  dir: string;
  version: string | null;
}

export interface ExistingPreferences {
  createDesktopShortcut: boolean;
  createStartMenuShortcut: boolean;
  launchAtLogin: boolean;
  registerContextMenu: boolean;
}

export interface InstallerEnv {
  version: string;
  mode: InstallerLaunchMode;
  defaultDir: string;
  existingInstall: ExistingInstallInfo | null;
  existingPreferences: ExistingPreferences | null;
  appDataDir: string;
  payloadBytes: number;
  payloadFiles: string[];
  systemDark: boolean;
  wallpaperUrl: string | null;
  auraRunning: boolean;
}

export interface DirInspectResult {
  valid: boolean;
  normalized: string;
  freeBytes: number | null;
  writable: boolean;
  hasExistingFiles: boolean;
  error: string | null;
}

export interface InstallOptions {
  targetDir: string;
  createDesktopShortcut: boolean;
  createStartMenuShortcut: boolean;
  launchAtLogin: boolean;
  registerContextMenu: boolean;
}

export interface InstallResult {
  targetDir: string;
  exePath: string;
  msixRegistered: boolean;
  warnings: string[];
}

export interface UninstallOptions {
  targetDir: string;
  removeUserData: boolean;
}

export interface UninstallResult {
  removedDir: string;
  removedUserData: boolean;
  warnings: string[];
}

export interface ProgressEventPayload {
  stageId: string;
  stageLabel: string;
  percent: number;
  detail: string;
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function getPreviewParams(): URLSearchParams {
  return new URLSearchParams(window.location.search);
}

let previewProgressListeners: Array<(payload: ProgressEventPayload) => void> = [];

function emitPreviewProgress(payload: ProgressEventPayload) {
  for (const fn of previewProgressListeners) fn(payload);
}

export async function getInstallerEnv(): Promise<InstallerEnv> {
  if (isTauriRuntime()) {
    return invoke<InstallerEnv>('get_installer_env');
  }
  const params = getPreviewParams();
  const modeParam = params.get('mode');
  const mode: InstallerLaunchMode =
    modeParam === 'upgrade' || modeParam === 'uninstall' ? modeParam : 'install';
  const toneParam = params.get('tone');
  const systemDark =
    toneParam === 'dark'
      ? true
      : toneParam === 'light'
        ? false
        : window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  const defaultDir = 'C:\\Users\\Carry\\AppData\\Local\\Programs\\Aura';

  return {
    version: '1.0.0-a',
    mode,
    defaultDir,
    existingInstall:
      mode === 'install'
        ? null
        : { dir: defaultDir, version: '1.0.0-beta.1' },
    existingPreferences:
      mode === 'install'
        ? null
        : {
            createDesktopShortcut: true,
            createStartMenuShortcut: true,
            launchAtLogin: true,
            registerContextMenu: true,
          },
    appDataDir: 'C:\\Users\\Carry\\AppData\\Roaming\\Aura',
    payloadBytes: 13_620_000,
    payloadFiles: ['Aura.exe', 'AuraFoldersMenu.dll', 'AuraFoldersMenu.msix'],
    systemDark,
    wallpaperUrl: null,
    auraRunning: mode !== 'install',
  };
}

export async function inspectInstallDir(path: string): Promise<DirInspectResult> {
  if (isTauriRuntime()) {
    return invoke<DirInspectResult>('inspect_install_dir', { path });
  }
  const trimmed = path.trim();
  if (!trimmed || !/^[a-zA-Z]:\\/.test(trimmed)) {
    return {
      valid: false,
      normalized: trimmed,
      freeBytes: null,
      writable: false,
      hasExistingFiles: false,
      error: '请输入有效的本地安装路径',
    };
  }
  return {
    valid: true,
    normalized: trimmed,
    freeBytes: 128 * 1024 * 1024 * 1024,
    writable: true,
    hasExistingFiles: false,
    error: null,
  };
}

export async function pickInstallDir(initialDir: string): Promise<string | null> {
  if (isTauriRuntime()) {
    return invoke<string | null>('pick_install_dir', { initialDir });
  }
  return initialDir;
}

export async function onInstallerProgress(
  handler: (payload: ProgressEventPayload) => void
): Promise<UnlistenFn> {
  if (isTauriRuntime()) {
    return listen<ProgressEventPayload>('installer-progress', (ev) => handler(ev.payload));
  }
  previewProgressListeners.push(handler);
  return () => {
    previewProgressListeners = previewProgressListeners.filter((fn) => fn !== handler);
  };
}

export async function startInstall(options: InstallOptions): Promise<InstallResult> {
  if (isTauriRuntime()) {
    return invoke<InstallResult>('start_install', { options });
  }
  const steps: ProgressEventPayload[] = [
    { stageId: 'prepare', stageLabel: '检查运行状态', percent: 14, detail: '准备目标目录' },
    { stageId: 'extract', stageLabel: '解压程序文件', percent: 46, detail: 'Aura.exe' },
    { stageId: 'extract', stageLabel: '解压程序文件', percent: 74, detail: 'AuraFoldersMenu.dll' },
    { stageId: 'integrate', stageLabel: '注册系统集成', percent: 90, detail: '快捷方式与右键菜单' },
    { stageId: 'finish', stageLabel: '完成配置', percent: 100, detail: '准备就绪' },
  ];
  for (const step of steps) {
    emitPreviewProgress(step);
    await new Promise((r) => setTimeout(r, 340));
  }
  return {
    targetDir: options.targetDir,
    exePath: `${options.targetDir.replace(/[\\/]+$/, '')}\\Aura.exe`,
    msixRegistered: false,
    warnings: [],
  };
}

export async function startUninstall(options: UninstallOptions): Promise<UninstallResult> {
  if (isTauriRuntime()) {
    return invoke<UninstallResult>('start_uninstall', { options });
  }
  const steps: ProgressEventPayload[] = [
    { stageId: 'stop', stageLabel: '停止运行进程', percent: 25, detail: 'Aura.exe' },
    { stageId: 'unregister', stageLabel: '移除系统集成', percent: 65, detail: '快捷方式、自启与右键菜单' },
    { stageId: 'cleanup', stageLabel: '清理程序文件', percent: 100, detail: options.targetDir },
  ];
  for (const step of steps) {
    emitPreviewProgress(step);
    await new Promise((r) => setTimeout(r, 360));
  }
  return {
    removedDir: options.targetDir,
    removedUserData: options.removeUserData,
    warnings: [],
  };
}

export async function launchAura(exePath: string): Promise<void> {
  if (isTauriRuntime()) {
    await invoke('launch_aura', { exePath });
  }
}

export async function openFolder(dir: string): Promise<void> {
  if (isTauriRuntime()) {
    await invoke('open_folder', { dir });
  }
}

export async function minimizeWindow(): Promise<void> {
  if (isTauriRuntime()) {
    await getCurrentWebviewWindow().minimize();
  }
}

export async function closeWindow(): Promise<void> {
  if (isTauriRuntime()) {
    await getCurrentWebviewWindow().close();
  }
}

export async function startWindowDragging(): Promise<void> {
  if (isTauriRuntime()) {
    await getCurrentWebviewWindow().startDragging();
  }
}

export async function getCurrentWallpaper(): Promise<string | null> {
  if (isTauriRuntime()) {
    return invoke<string | null>('get_current_wallpaper');
  }
  return null;
}

export async function onWindowMoved(handler: () => void): Promise<UnlistenFn> {
  if (isTauriRuntime()) {
    return getCurrentWebviewWindow().onMoved(() => handler());
  }
  return () => {};
}
