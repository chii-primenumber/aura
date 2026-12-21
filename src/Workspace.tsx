import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import App from './App';
import type { AppState, Rect, AppSettings } from './types';
import { blank, displayAt, pack, preferred, toLocal, toPhysical, transfer, unpack,
  type DisplayArea, type Layout, type Point, type WorkspaceState } from './utils/displays';
import { OVERLAY_ACTION_EVENT, OVERLAY_READY_EVENT, OVERLAY_SYNC_EVENT,
  type OverlaySnapshot, type OverlayFrame, type OverlayAction } from './bridge/overlaySync';
import { DisplayPower } from './utils/displayPower';
import { ScreenContext } from './utils/screenContext';

const native = isTauri() || '__TAURI_INTERNALS__' in window;
const empty = blank();
async function readDisplays(): Promise<DisplayArea[]> {
  if (native) return invoke('desktop_displays');
  return [{ id: 'preview', primary: true, left: 0, top: 0, scale: devicePixelRatio,
    wallpaper: await window.aura.getWallpaper() }];
}

type Ghost = Rect & { copy: boolean; display: string };
export class Workspace {
  areas: DisplayArea[] = [];
  covered = new Set<string>();
  powerListeners = new Map<string, (covered: boolean) => void>();
  updateCoverage(ids: string[]) {
    this.covered = new Set(ids);
    this.powerListeners.forEach((apply, id) => apply(this.covered.has(id)));
  }
  state!: WorkspaceState;
  saved?: WorkspaceState;
  writing?: Promise<void>;
  timer = 0;
  owner = '';
  snapshots = new Map<string, OverlayFrame>();
  private requestId = Date.now();
  private activeKey = '';
  private retry = 0;
  private reload = 0;
  private timeout = 0;

  cancelHandoff() {
    clearTimeout(this.retry);
    clearTimeout(this.reload);
    clearTimeout(this.timeout);
  }

  syncOverlay = () => {
    const frame = this.snapshots.get(this.owner);
    if (frame) void emit(OVERLAY_SYNC_EVENT, frame).catch(console.error);
  };

  receive = (action: OverlayAction) => {
    if (action.type === 'overlay-painted' || action.type === 'overlay-failed') {
      if (!this.activeKey || action.requestId !== this.requestId) return;
      this.cancelHandoff();
    }
    this.actions.get(this.owner)?.(action);
  };
  actions = new Map<string, (action: OverlayAction) => void>();
  trays = new Map<string, (action: string, payload?: unknown) => void>();
  rects = new Map<string, Rect[]>();
  drags = new Set<string>();
  render = () => {};
  error = (_message: string) => {};
  ghost = (_ghost: Ghost | null) => {};

  get home() { return preferred(this.areas, this.state.settings.monitor).id; }
  get names() { return this.areas.map(d => d.id); }

  change(state: WorkspaceState) {
    this.state = state;
    this.render();
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.flush().catch(e => this.error('保存失败 · ' + e)), 100);
  }

  applyExternalState(raw: AppState) {
    clearTimeout(this.timer);
    this.state = unpack(raw, this.areas);
    this.saved = this.state;
    this.render();
  }

  flush = async () => {
    while (this.saved !== this.state) {
      if (!this.writing) {
        const snapshot = this.state;
        this.writing = window.aura.saveState(pack(snapshot)).then(() => { this.saved = snapshot; })
          .finally(() => { this.writing = undefined; });
      }
      await this.writing;
    }
  };

  update<K extends keyof Layout>(id: string, key: K, next: React.SetStateAction<Layout[K]>) {
    const layout = this.state.layouts[id] ?? empty;
    const value = typeof next === 'function' ? next(layout[key]) : next;
    if (value !== layout[key]) this.change({ ...this.state, layouts: {
      ...this.state.layouts, [id]: { ...layout, [key]: value },
    } });
  }
  settings = (patch: Partial<AppSettings>) => {
    this.change({ ...this.state, settings: { ...this.state.settings, ...patch } });
  };

  setRects(area: DisplayArea, list: Rect[]) {
    this.rects.set(area.id, list.map(r => ({ ...toPhysical(area, r), animationId: r.animationId })));
    window.aura.updateHitRects([...this.rects.values()].flat());
  }
  drag(id: string, active: boolean) {
    const wasDragging = this.drags.size > 0;
    if (active) this.drags.add(id);
    else this.drags.delete(id);
    if (wasDragging === (this.drags.size > 0)) return;
    this.powerListeners.forEach((apply, key) => apply(this.covered.has(key)));
    window.aura.setDragActive(this.drags.size > 0);
  }

  publish(id: string, snapshot: OverlaySnapshot, open: boolean) {
    if (!native) return;
    // Send the closing frame once for the exit animation. A subsequent
    // opening always publishes the complete, current display state.
    if (!open && !this.activeKey) return;
    if (this.owner !== id) {
      if (!open) return;
      this.actions.get(this.owner)?.({ type: 'close-all' });
      this.owner = id;
    }
    // Changes to wallpaper, weather data or layout must not restart the deadline.
    const key = open ? JSON.stringify([id, snapshot.expandedFolderId, snapshot.expandedWeatherId,
      snapshot.settings.expandMode, snapshot.contextMenu?.type, snapshot.settingsOpen, snapshot.tool,
      snapshot.contextMenu?.type === 'widget' && snapshot.contextMenu.editor ? snapshot.contextMenu.widget.id : null,
      snapshot.widgetGalleryTarget?.mode, snapshot.pickerTarget?.id, snapshot.cityPickerWidgetId,
      snapshot.renamingTarget?.id, snapshot.onboardingOpen]) : '';
    if (key !== this.activeKey) {
      this.cancelHandoff();
      this.activeKey = key;
      const requestId = ++this.requestId;
      if (open) {
        this.retry = window.setTimeout(this.syncOverlay, 450);
        this.reload = window.setTimeout(() => {
          // Reload a stalled hidden WebView only. Its ready event replays the current frame.
          void invoke('recover_overlay', { force: false }).catch(console.error);
        }, 1200);
        this.timeout = window.setTimeout(() => {
          this.receive({ type: 'overlay-failed', requestId });
          void invoke('recover_overlay', { force: true }).catch(console.error);
        }, 4000);
      }
    }
    this.snapshots.set(id, { ...snapshot, requestId: this.requestId });
    this.syncOverlay();
    if (!open) this.snapshots.delete(id);
  }

  tray = (action: string, payload?: unknown) => {
    const isPoint =
      payload !== null &&
      typeof payload === 'object' &&
      typeof (payload as Record<string, unknown>).x === 'number' &&
      typeof (payload as Record<string, unknown>).y === 'number';
    const p = isPoint ? (payload as Point) : undefined;
    const screen = p && displayAt(this.areas, p.x, p.y);
    const id = screen?.id ?? this.home;
    const forwarded = isPoint ? (screen && p ? toLocal(screen, p.x, p.y) : undefined) : payload;
    this.trays.get(id)?.(action, forwarded);
  };

  send(source: string, destination: string, id: string, copy: boolean, pos?: Point) {
    const dest = this.areas.find(d => d.id === destination);
    const result = dest && transfer(this.state, source, dest, id, pos, copy);
    if (result) this.change(result);
    return !!result;
  }

  refresh = async () => {
    const areas = await readDisplays();
    const ids = new Set(areas.map(d => d.id));
    for (const id of this.rects.keys()) if (!ids.has(id)) this.rects.delete(id);
    if (this.owner && !ids.has(this.owner)) {
      const snap = this.snapshots.get(this.owner);
      if (snap) void emit(OVERLAY_SYNC_EVENT, { ...snap, requestId: ++this.requestId, expandedFolderId: null, contextMenu: null,
        settingsOpen: false, onboardingOpen: false, pickerTarget: null, renamingTarget: null, expandedWeatherId: null,
        widgetGalleryTarget: null, cityPickerWidgetId: null });
      this.cancelHandoff();
      this.activeKey = '';
      this.owner = '';
    }
    this.areas = areas;
    this.render();
  };
}

// One deadline for the whole desktop, independent of display and widget count.
// Pointer movement only advances a timestamp. There is no recurring idle poll.
export function watchDesktopActivity(ws: Workspace) {
  const quietMs = 15000;
  let deadline = performance.now() + quietMs;
  let idle = false;
  const setIdle = (next: boolean) => {
    if (idle === next) return;
    idle = next;
    void invoke('set_desktop_idle', { idle }).catch(console.error);
  };
  const check = () => {
    const remaining = deadline - performance.now();
    if (remaining > 0 || ws.drags.size) {
      timer = window.setTimeout(check, remaining > 0 ? remaining : quietMs);
    } else {
      setIdle(true);
    }
  };
  let timer = window.setTimeout(check, quietMs);
  const wake = () => {
    deadline = performance.now() + quietMs;
    if (!idle) return;
    setIdle(false);
    timer = window.setTimeout(check, quietMs);
  };
  const events = ['pointerover', 'pointermove', 'pointerdown', 'wheel', 'keydown', 'resize'];
  for (const name of events) window.addEventListener(name, wake, { capture: true, passive: true });
  return () => {
    clearTimeout(timer);
    for (const name of events) window.removeEventListener(name, wake, true);
    setIdle(false);
  };
}

export function DesktopWorkspace() {
  const [ws] = useState(() => new Workspace());
  const [, rerender] = React.useReducer(n => n + 1, 0);
  const [error, setError] = useState('');
  const [dpr, setDpr] = useState(devicePixelRatio);
  ws.render = rerender;
  ws.error = setError;
  useEffect(() => {
    let disposed = false;
    const unlisten: Array<() => void> = [];
    const register = (p: Promise<() => void>) => void p.then(fn => disposed ? fn() : unlisten.push(fn));
    const resize = () => setDpr(devicePixelRatio);
    window.addEventListener('resize', resize);
    const boot = async () => {
      // Register before desktop_displays triggers the initial native scan.
      if (native) {
        const stop = await listen<string[]>('aura://covered-displays', e => ws.updateCoverage(e.payload));
        if (disposed) { stop(); return; }
        unlisten.push(stop);
      }
      const [state, displays] = await Promise.all([window.aura.getState(), readDisplays()]);
      if (disposed) return;
      ws.areas = displays;
      ws.state = unpack(state, displays);
      ws.saved = ws.state;
      if (native) {
        const stopAction = await listen<OverlayAction>(OVERLAY_ACTION_EVENT, e => ws.receive(e.payload));
        if (disposed) { stopAction(); return; }
        unlisten.push(stopAction, watchDesktopActivity(ws));
        register(listen(OVERLAY_READY_EVENT, ws.syncOverlay));
        register(listen('aura://quit', () => {
          ws.flush().then(() => window.aura.quitApp()).catch(e => setError('保存失败，已取消退出 · ' + e));
        }));
      }
      unlisten.push(window.aura.onWallpaperChanged(() => void ws.refresh().catch(e => setError(String(e)))));
      unlisten.push(window.aura.onTrayAction(ws.tray));
      if (native) {
        register(listen<AppState>('aura://state-updated', (e) => {
          if (!disposed) ws.applyExternalState(e.payload);
        }));
        register(listen('aura://data-dir-changed', async () => {
          const [nextState, nextDisplays] = await Promise.all([window.aura.getState(), readDisplays()]);
          if (disposed) return;
          ws.areas = nextDisplays;
          ws.state = unpack(nextState, nextDisplays);
          ws.saved = ws.state;
          ws.render();
        }));
      }
      ws.render();
    };
    void boot().catch(e => { if (!disposed) setError(String(e)); });
    return () => {
      disposed = true;
      unlisten.forEach(fn => fn());
      ws.cancelHandoff();
      window.removeEventListener('resize', resize);
    };
  }, [ws]);

  useEffect(() => {
    if (!error) return;
    if (!ws.state && native) void invoke('update_hit_rects', { rects: [{x: 0, y: 0, width: 440, height: 90}] });
  }, [ws, error]);

  return <>
    {ws.areas.map(area => <Pane key={area.id} ws={ws} area={area} dpr={dpr} />)}
    <GhostLayer ws={ws} dpr={dpr} />
    {error && <button className="md3-snackbar fixed left-4 top-4 z-[150]" onClick={() => {
      if (!ws.state) location.reload();
      else { setError(''); void ws.flush().catch(e => setError(String(e))); }
    }}>{error} · 重试</button>}
  </>;
}

function GhostLayer({ ws, dpr }: { ws: Workspace; dpr: number }) {
  const [ghost, setGhost] = useState<Ghost | null>(null);
  ws.ghost = setGhost;
  if (!ghost) return null;
  const pane = Array.from(document.querySelectorAll<HTMLElement>('[data-display]')).find(el => el.dataset.display === ghost.display);
  const css = pane && getComputedStyle(pane);
  return <div data-transfer-preview className="pointer-events-none fixed z-[120] grid place-items-center rounded-3xl"
    style={{ left: ghost.x / dpr, top: ghost.y / dpr, width: ghost.width / dpr, height: ghost.height / dpr,
      border: '2px dashed ' + css?.getPropertyValue('--md-sys-color-primary'),
      background: css?.getPropertyValue('--md-sys-color-primary-container'),
      color: css?.getPropertyValue('--md-sys-color-on-primary-container'), opacity: .88 }}>
    {ghost.copy ? '复制' : '移动'}
  </div>;
}

function Pane({ ws, area, dpr }: { ws: Workspace; area: DisplayArea; dpr: number }) {
  const root = useRef<HTMLDivElement>(null);
  const [power] = useState(() => new DisplayPower());
  useLayoutEffect(() => {
    const el = root.current!;
    const apply = (covered: boolean) => {
      power.apply(el, covered);
      power.updateCards(ws.covered, ws.drags.size > 0);
    };
    ws.powerListeners.set(area.id, apply);
    apply(ws.covered.has(area.id));
    return () => { ws.powerListeners.delete(area.id); power.dispose(); };
  }, [ws, area.id, power]);
  const screen = React.useMemo(() => ({
    power,
    ratio: area.scale / dpr,
    point: (e: {clientX:number; clientY:number}) => toLocal(area, e.clientX * dpr, e.clientY * dpr),
    cross: (e: React.PointerEvent, item: Point & { id: string }, start: { clientX: number; clientY: number },
            size: {width:number; height:number}, finish: boolean) => {
      const x = e.clientX * dpr, y = e.clientY * dpr;
      const to = displayAt(ws.areas, x, y);
      if (finish || !to || to === area) ws.ghost(null);
      if (!to || to.id === area.id) return false;
      const grab = toLocal(area, start.clientX * dpr, start.clientY * dpr);
      const at = toLocal(to, x, y);
      const pos = { x: at.x - (grab.x - item.x), y: at.y - (grab.y - item.y) };
      if (!finish) ws.ghost({ ...toPhysical(to, { ...pos, ...size }), copy: e.ctrlKey, display: to.id });
      else if (e.type === 'pointerup' && !ws.send(area.id, to.id, item.id, e.ctrlKey, pos)) {
        ws.error('目标显示器空间不足');
      }
      return true;
    },
  }), [area, dpr, ws, power]);
  useLayoutEffect(() => () => { ws.drag(area.id, false); ws.ghost(null); }, [area.id, ws]);
  return <div ref={root} data-display={area.id} className="absolute origin-top-left overflow-hidden"
    style={{ left: area.left / dpr, top: area.top / dpr, width: area.wallpaper.workAreaWidth,
      height: area.wallpaper.workAreaHeight,
      transform: Math.abs(screen.ratio - 1) < 0.001 ? undefined : 'scale(' + screen.ratio + ')' }}>
    <ScreenContext.Provider value={screen}>
      <App area={area} ws={ws} layout={ws.state.layouts[area.id] ?? empty} root={root} />
    </ScreenContext.Provider>
  </div>;
}
