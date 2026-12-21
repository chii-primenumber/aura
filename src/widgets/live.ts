import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useScreen } from '../utils/screenContext';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export type Metrics = Record<
  | 'cpu'
  | 'gpu'
  | 'ram'
  | 'disk'
  | 'ramTotal'
  | 'diskTotal'
  | 'vram'
  | 'vramTotal'
  | 'gpuTemp'
  | 'cpuTemp'
  | 'zoneTemp',
  number | null
>;
export type Track = {
  title: string;
  artist: string;
  cover?: string | null;
  playing: boolean;
  previous: boolean;
  next: boolean;
  toggle: boolean;
  positionMs?: number;
  durationMs?: number;
  positionUpdatedAtMs?: number;
  canSeek?: boolean;
};
const sampleCoverDay =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#60a5fa"/><stop offset="0.55" stop-color="#c084fc"/><stop offset="1" stop-color="#fb923c"/></linearGradient></defs><rect width="240" height="240" fill="url(#g)"/><circle cx="164" cy="76" r="34" fill="#fef08a" opacity="0.92"/><path d="M0 176 Q64 134 128 168 T240 156 V240 H0 Z" fill="#1e293b" opacity="0.45"/><path d="M0 198 Q78 166 150 194 T240 184 V240 H0 Z" fill="#0f172a" opacity="0.65"/></svg>',
  );
const sampleCoverNight =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0f172a"/><stop offset="0.6" stop-color="#312e81"/><stop offset="1" stop-color="#7c3aed"/></linearGradient></defs><rect width="240" height="240" fill="url(#g)"/><circle cx="78" cy="74" r="28" fill="#e0e7ff"/><circle cx="90" cy="68" r="24" fill="#162040"/><circle cx="176" cy="54" r="3" fill="#fff" opacity="0.9"/><circle cx="196" cy="96" r="2" fill="#fff" opacity="0.7"/><circle cx="148" cy="86" r="2" fill="#fff" opacity="0.6"/><path d="M0 184 Q70 152 140 178 T240 164 V240 H0 Z" fill="#090d1f"/></svg>',
  );
export const exampleTrack: Track = {
  title: '晴空漫步',
  artist: '午后电台',
  cover: sampleCoverDay,
  playing: true,
  previous: true,
  next: true,
  toggle: true,
  positionMs: 68000,
  durationMs: 228000,
  positionUpdatedAtMs: Date.now(),
  canSeek: true,
};
export const exampleMetrics: Metrics = {
  cpu: 26,
  gpu: 48,
  ram: 57,
  disk: 72,
  ramTotal: 32,
  diskTotal: 512,
  vram: 2.8,
  vramTotal: 6,
  gpuTemp: 56,
  cpuTemp: 63,
  zoneTemp: 46,
};

// One request at a time per data source, independent of the number of cards.
// Automatically pauses background polling when every subscribed card is occluded.
function channel<T>(initial: T, read: (previous: T) => Promise<T>, interval: number) {
  let value = initial,
    timer = 0,
    running = false;
  const listeners = new Map<() => void, () => boolean>();
  const snapshot = () => value;
  const hasVisibleListener = () => {
    for (const isVisible of listeners.values()) {
      if (isVisible()) return true;
    }
    return false;
  };
  async function refresh() {
    clearTimeout(timer);
    timer = 0;
    if (!listeners.size || running) return;
    if (!hasVisibleListener()) return;
    running = true;
    const previous = value;
    try {
      value = await read(value);
    } catch {
      value = initial;
    } finally {
      running = false;
      if (!Object.is(previous, value)) listeners.forEach((_, cb) => cb());
      if (listeners.size && hasVisibleListener()) {
        timer = window.setTimeout(refresh, interval);
      } else if (!listeners.size) {
        value = initial;
      }
    }
  }
  function onVisibilityChange() {
    if (hasVisibleListener()) {
      if (!running && !timer) void refresh();
    } else if (timer) {
      clearTimeout(timer);
      timer = 0;
    }
  }
  function subscribe(cb: () => void, isVisible: () => boolean = () => true) {
    listeners.set(cb, isVisible);
    if (isVisible() && !running && !timer) void refresh();
    return () => {
      listeners.delete(cb);
      if (!listeners.size) {
        clearTimeout(timer);
        timer = 0;
        value = initial;
      } else if (!hasVisibleListener() && timer) {
        clearTimeout(timer);
        timer = 0;
      }
    };
  }
  function useValue() {
    const { power } = useScreen();
    const connect = useCallback((notify: () => void) => {
      const isVisible = () => !(power?.isCovered() ?? false);
      const stopChannel = power
        ? power.subscribe((cb) => subscribe(cb, isVisible), notify)
        : subscribe(notify, isVisible);
      const stopVis = power?.onVisibility(onVisibilityChange);
      return () => {
        stopVis?.();
        stopChannel();
      };
    }, [power]);
    return useSyncExternalStore(connect, snapshot);
  }
  return { refresh, useValue };
}

export const metrics = channel<Metrics[]>(
  [],
  async (history) => {
    const point = isTauri() ? await invoke<Metrics>('system_metrics') : exampleMetrics;
    if (!point || typeof point !== 'object') return [];
    return [...history.slice(-29), point];
  },
  2000,
);

let previewTrack: Track = { ...exampleTrack, positionUpdatedAtMs: Date.now() };
export const music = channel<Track | null>(
  null,
  async (previous) => {
    const next = isTauri()
      ? await invoke<Track | null>('media_session', { action: 'read' })
      : {
          ...previewTrack,
          positionMs: previewTrack.playing && previewTrack.durationMs
            ? Math.min(
                previewTrack.durationMs,
                (previewTrack.positionMs ?? 0) + Math.max(0, Date.now() - (previewTrack.positionUpdatedAtMs ?? Date.now())),
              )
            : previewTrack.positionMs,
          positionUpdatedAtMs: Date.now(),
        };
    if (!isTauri() && next) previewTrack = next;
    if (!previous || !next) return next;
    return (Object.keys(next) as (keyof Track)[]).every(key => next[key] === previous[key])
      && next.cover === previous.cover ? previous : next;
  },
  2200,
);

export async function control(action: 'previous' | 'toggle' | 'next') {
  if (isTauri()) await invoke('media_session', { action });
  else
    previewTrack =
      action === 'toggle'
        ? { ...previewTrack, playing: !previewTrack.playing, positionUpdatedAtMs: Date.now() }
        : {
            ...previewTrack,
            title: previewTrack.title === exampleTrack.title ? '夜色' : exampleTrack.title,
            cover: previewTrack.title === exampleTrack.title ? sampleCoverNight : sampleCoverDay,
            positionMs: 12000,
            positionUpdatedAtMs: Date.now(),
          };
  await new Promise((resolve) => setTimeout(resolve, 220));
  await music.refresh();
}

export async function seekTrack(positionMs: number) {
  if (isTauri()) {
    await invoke('media_session', { action: 'seek', positionMs: Math.max(0, Math.round(positionMs)) });
  } else {
    previewTrack = {
      ...previewTrack,
      positionMs: Math.max(0, Math.min(previewTrack.durationMs ?? 0, Math.round(positionMs))),
      positionUpdatedAtMs: Date.now(),
    };
  }
  await new Promise((resolve) => setTimeout(resolve, 120));
  await music.refresh();
}

const alwaysVisible = () => false;
const noSubscription = () => () => {};

export function useInterpolatedPosition(track: Track | null, active = true): number {
  const { power } = useScreen();
  const covered = useSyncExternalStore(power?.onVisibility ?? noSubscription, power?.isCovered ?? alwaysVisible);
  const compute = () => {
    if (!track) return 0;
    const base = track.positionMs ?? 0;
    const dur = track.durationMs ?? 0;
    if (!track.playing || dur <= 0) return base;
    const elapsed = Math.max(0, Date.now() - (track.positionUpdatedAtMs ?? Date.now()));
    return Math.min(dur, base + elapsed);
  };
  const [pos, setPos] = useState(compute);
  useEffect(() => {
    if (covered) return;
    setPos(compute());
    if (!active || !track?.playing || !(track.durationMs && track.durationMs > 0)) return;
    const timer = window.setInterval(() => setPos(compute()), 1000);
    return () => window.clearInterval(timer);
  }, [covered, active, track?.playing, track?.positionMs, track?.positionUpdatedAtMs, track?.durationMs, track?.title]);
  return pos;
}

export type ControlCenterState = {
  volume: number | null;
  muted: boolean;
  micMuted: boolean | null;
  brightness: number | null;
  wifi: boolean | null;
  bluetooth: boolean | null;
  darkTheme: boolean | null;
  doNotDisturb: boolean | null;
  recycleItems: number;
  recycleBytes: number;
  battery: number | null;
  charging: boolean;
};

export type ControlAction =
  | 'set_volume'
  | 'toggle_mute'
  | 'toggle_mic'
  | 'set_brightness'
  | 'toggle_wifi'
  | 'toggle_bluetooth'
  | 'toggle_theme'
  | 'toggle_dnd'
  | 'empty_recycle_bin'
  | 'open_recycle_bin'
  | 'task_manager'
  | 'clipboard'
  | 'screenshot'
  | 'lock'
  | 'sleep'
  | 'settings';

export const exampleControlCenter: ControlCenterState = {
  volume: 64,
  muted: false,
  micMuted: false,
  brightness: 78,
  wifi: true,
  bluetooth: true,
  darkTheme: true,
  doNotDisturb: false,
  recycleItems: 6,
  recycleBytes: 18_400_000,
  battery: 86,
  charging: true,
};

let previewControls: ControlCenterState = { ...exampleControlCenter };
export const controls = channel<ControlCenterState>(
  previewControls,
  async (previous) => {
    const next = isTauri() ? await invoke<ControlCenterState>('control_center') : previewControls;
    if (
      previous &&
      next &&
      (Object.keys(next) as (keyof ControlCenterState)[]).every((k) => next[k] === previous[k])
    ) {
      return previous;
    }
    return next;
  },
  2500,
);

export function setControlLevel(action: 'set_brightness' | 'set_volume', value: number) {
  return isTauri() ? invoke<void>('set_control_level', {action, value}) : runControlAction(action, value);
}

export async function runControlAction(action: ControlAction, value?: number) {
  if (isTauri()) {
    await invoke<ControlCenterState>('control_center_action', {
      action,
      value: value == null ? null : Math.round(Math.min(100, Math.max(0, value))),
    });
  } else {
    if (action === 'set_volume' && value != null) {
      const v = Math.round(Math.min(100, Math.max(0, value)));
      previewControls = { ...previewControls, volume: v, muted: v > 0 ? false : previewControls.muted };
    } else if (action === 'toggle_mute') {
      previewControls = { ...previewControls, muted: !previewControls.muted };
    } else if (action === 'toggle_mic') {
      previewControls = { ...previewControls, micMuted: !previewControls.micMuted };
    } else if (action === 'set_brightness' && value != null) {
      previewControls = {
        ...previewControls,
        brightness: Math.round(Math.min(100, Math.max(0, value))),
      };
    } else if (action === 'toggle_wifi') {
      previewControls = { ...previewControls, wifi: !previewControls.wifi };
    } else if (action === 'toggle_bluetooth') {
      previewControls = { ...previewControls, bluetooth: !previewControls.bluetooth };
    } else if (action === 'toggle_dnd') {
      previewControls = { ...previewControls, doNotDisturb: !previewControls.doNotDisturb };
    } else if (action === 'toggle_theme') {
      previewControls = { ...previewControls, darkTheme: !previewControls.darkTheme };
    } else if (action === 'empty_recycle_bin') {
      previewControls = { ...previewControls, recycleItems: 0, recycleBytes: 0 };
    }
  }
  await controls.refresh();
}

let liveRefreshBound = false;
function ensureLiveRefreshListener() {
  if (liveRefreshBound || !isTauri() || typeof window === 'undefined') return;
  liveRefreshBound = true;
  void listen<string>('aura://live-refresh', (evt) => {
    if (evt.payload === 'music') void music.refresh();
    else if (evt.payload === 'controls') void controls.refresh();
  });
}
ensureLiveRefreshListener();
