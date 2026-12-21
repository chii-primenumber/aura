import { useSyncExternalStore } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { DesktopWidget, UtilityConfig } from '../types';
import {
  createDefaultPlannerData,
  createSamplePlannerData,
  migrateLegacyTasks,
  normalizePlannerData,
  type PlannerData,
} from '../utils/planner';

const hasTauri = () => isTauri() || (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window);

let state: PlannerData = hasTauri() ? createDefaultPlannerData() : createSamplePlannerData();
let loaded = false;
let loading: Promise<PlannerData> | undefined;
let revision = 0;
let subscribedEvents = false;
let migratedWidgetsOnce = false;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((cb) => cb());
}

function ensureEvents() {
  if (subscribedEvents || !hasTauri()) return;
  subscribedEvents = true;
  void listen<PlannerData>('aura://planner-updated', (evt) => {
    revision++;
    state = normalizePlannerData(evt.payload);
    loaded = true;
    notify();
  });
  void listen('aura://data-dir-changed', () => {
    loaded = false;
    migratedWidgetsOnce = false;
    void loadPlannerData(true);
  });
}

export async function loadPlannerData(force = false): Promise<PlannerData> {
  ensureEvents();
  if (!hasTauri()) {
    loaded = true;
    return state;
  }
  // Every display and the legacy importer must wait for the same disk read.
  if (!force && loading) return loading;
  if (!force && loaded) return state;
  const request = ++revision;
  const pending = invoke<PlannerData>('planner_load').then(raw => {
    if (revision === request) {
      state = normalizePlannerData(raw);
      loaded = true;
      notify();
    }
    return state;
  }).catch(err => {
    console.error('planner_load failed:', err);
    return state;
  }).finally(() => { if (loading === pending) loading = undefined; });
  loading = pending;
  return pending;
}

export async function savePlannerData(next: PlannerData): Promise<void> {
  revision++;
  const normalized = normalizePlannerData(next);
  state = normalized;
  loaded = true;
  notify();
  if (!hasTauri()) return;
  try {
    await invoke('planner_save', { data: normalized });
  } catch (err) {
    console.error('planner_save failed:', err);
    if (String(err).includes('planner-conflict.json')) {
      await loadPlannerData(true);
      window.dispatchEvent(new CustomEvent('aura-planner-conflict', { detail: String(err) }));
    }
  }
}

export async function mutatePlanner(fn: (current: PlannerData) => PlannerData): Promise<void> {
  if (!loaded) await loadPlannerData();
  if (!loaded) return;
  const next = fn(state);
  if (next === state) return;
  await savePlannerData(next);
}

export function getPlannerSnapshot(): PlannerData {
  return state;
}

export function usePlannerData(): PlannerData {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      ensureEvents();
      if (!loaded) void loadPlannerData();
      return () => {
        listeners.delete(cb);
      };
    },
    () => state,
  );
}

/** One-time import of legacy widget.config.tasks into the unified planner.json store. */
export async function migrateLegacyTodoWidgets(widgets: DesktopWidget[]): Promise<void> {
  if (migratedWidgetsOnce || !hasTauri()) return;
  const data = await loadPlannerData();
  if (!loaded || migratedWidgetsOnce || data !== state) return;
  if (data.migratedLegacy) {
    migratedWidgetsOnce = true;
    return;
  }
  const legacyTasks = widgets
    .filter((w) => w.kind === 'todo')
    .flatMap((w) => ((w.config as UtilityConfig | undefined)?.tasks ?? []));
  migratedWidgetsOnce = true;
  const next = migrateLegacyTasks(data, legacyTasks);
  if (next.tasks.length !== data.tasks.length || !data.migratedLegacy) {
    await savePlannerData(next);
  }
}
