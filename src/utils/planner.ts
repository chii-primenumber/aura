import { addDays, formatDateKey, parseDateKey } from './lunar';

export type Priority = 'none' | 'low' | 'medium' | 'high';
export type RecurrenceFreq = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'workdays';
export type WeekStartsOn = 'monday' | 'sunday';

export interface WeekdayHeader {
  label: string;
  /** ISO weekday: 1 (Mon) .. 7 (Sun) */
  isoDay: number;
  isWeekend: boolean;
}

const MONDAY_HEADERS: WeekdayHeader[] = [
  { label: '一', isoDay: 1, isWeekend: false },
  { label: '二', isoDay: 2, isWeekend: false },
  { label: '三', isoDay: 3, isWeekend: false },
  { label: '四', isoDay: 4, isWeekend: false },
  { label: '五', isoDay: 5, isWeekend: false },
  { label: '六', isoDay: 6, isWeekend: true },
  { label: '日', isoDay: 7, isWeekend: true },
];

const SUNDAY_HEADERS: WeekdayHeader[] = [
  { label: '日', isoDay: 7, isWeekend: true },
  { label: '一', isoDay: 1, isWeekend: false },
  { label: '二', isoDay: 2, isWeekend: false },
  { label: '三', isoDay: 3, isWeekend: false },
  { label: '四', isoDay: 4, isWeekend: false },
  { label: '五', isoDay: 5, isWeekend: false },
  { label: '六', isoDay: 6, isWeekend: true },
];

export function getWeekdayHeaders(weekStartsOn: WeekStartsOn = 'monday'): WeekdayHeader[] {
  return weekStartsOn === 'sunday' ? SUNDAY_HEADERS : MONDAY_HEADERS;
}

/** 0-based column index (0..6) of a JS Date's `getDay()` (0=Sun..6=Sat) for the given week start. */
export function getWeekStartOffset(jsDay: number, weekStartsOn: WeekStartsOn = 'monday'): number {
  return weekStartsOn === 'sunday' ? jsDay : (jsDay + 6) % 7;
}

export interface RecurrenceRule {
  freq: RecurrenceFreq;
  interval: number;
  /** 1 = Mon .. 7 = Sun (used when freq === 'weekly') */
  byWeekday?: number[];
  endMode?: 'never' | 'until' | 'count';
  untilDate?: string;
  count?: number;
  /** Excluded occurrence dates (YYYY-MM-DD) */
  exceptions?: string[];
}

export interface PlannerCategory {
  id: string;
  name: string;
  color: string;
  builtin?: boolean;
}

export interface Subtask {
  id: string;
  text: string;
  done: boolean;
}

export interface PlannerTask {
  id: string;
  title: string;
  notes?: string;
  done: boolean;
  completedAt?: number;
  categoryId: string;
  priority: Priority;
  dueDate?: string; // YYYY-MM-DD
  dueTime?: string; // HH:mm
  endTime?: string; // HH:mm
  allDay?: boolean;
  recurrence?: RecurrenceRule;
  completedDates?: string[]; // for recurring task per-day completion
  reminderEnabled?: boolean;
  reminderMinutesBefore?: number | null;
  subtasks: Subtask[];
  showOnCalendar: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PlannerEvent {
  id: string;
  title: string;
  notes?: string;
  location?: string;
  categoryId: string;
  startDate: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  startTime?: string; // HH:mm
  endTime?: string; // HH:mm
  allDay: boolean;
  recurrence?: RecurrenceRule;
  reminderEnabled?: boolean;
  reminderMinutesBefore?: number | null;
  syncToTodo: boolean;
  priority?: Priority;
  subtasks?: Subtask[];
  done?: boolean;
  completedDates?: string[];
  createdAt: number;
  updatedAt: number;
}

export interface PlannerData {
  cloudRevision?: number;
  version: number;
  categories: PlannerCategory[];
  tasks: PlannerTask[];
  events: PlannerEvent[];
  migratedLegacy?: boolean;
}

export interface CalendarEntry {
  key: string;
  source: 'event' | 'task';
  id: string;
  occurrenceDate: string;
  title: string;
  categoryId: string;
  color: string;
  allDay: boolean;
  startTime?: string;
  endTime?: string;
  location?: string;
  priority: Priority;
  done: boolean;
  isRecurring: boolean;
  reminderEnabled: boolean;
  subtasksDone: number;
  subtasksTotal: number;
  syncFlag: boolean;
  notes?: string;
}

export type TodoScope = 'all' | 'today' | 'upcoming' | 'overdue' | 'high' | 'completed';
export type TodoSort = 'default' | 'priority' | 'dueDate' | 'createdAt';

export interface TodoEntry {
  key: string;
  source: 'task' | 'event';
  id: string;
  title: string;
  notes?: string;
  done: boolean;
  categoryId: string;
  color: string;
  priority: Priority;
  dueDate?: string;
  dueTime?: string;
  endTime?: string;
  allDay: boolean;
  location?: string;
  isRecurring: boolean;
  recurrence?: RecurrenceRule;
  reminderEnabled: boolean;
  reminderMinutesBefore?: number | null;
  subtasks: Subtask[];
  showOnCalendar: boolean;
  createdAt: number;
  updatedAt: number;
}

export const DEFAULT_CATEGORIES: PlannerCategory[] = [
  { id: 'inbox', name: '收集箱', color: '#64748b', builtin: true },
  { id: 'work', name: '工作', color: '#2563eb', builtin: true },
  { id: 'personal', name: '个人', color: '#9333ea', builtin: true },
  { id: 'study', name: '学习', color: '#0891b2', builtin: true },
  { id: 'life', name: '生活', color: '#16a34a', builtin: true },
];

export const CATEGORY_COLOR_PRESETS = [
  '#2563eb', '#0891b2', '#16a34a', '#d97706', '#e11d48', '#9333ea', '#64748b', '#0d9488',
];

export const PRIORITY_META: Record<Priority, { label: string; color: string; rank: number }> = {
  high: { label: '高', color: '#e11d48', rank: 3 },
  medium: { label: '中', color: '#d97706', rank: 2 },
  low: { label: '低', color: '#2563eb', rank: 1 },
  none: { label: '无', color: 'transparent', rank: 0 },
};

export const RECURRENCE_LABELS: Record<RecurrenceFreq, string> = {
  none: '不重复',
  daily: '每天',
  weekly: '每周',
  monthly: '每月',
  yearly: '每年',
  workdays: '工作日',
};

export const REMINDER_OPTIONS: Array<{ value: number | null; label: string }> = [
  { value: null, label: '不提醒' },
  { value: 0, label: '准时' },
  { value: 5, label: '提前 5 分钟' },
  { value: 15, label: '提前 15 分钟' },
  { value: 30, label: '提前 30 分钟' },
  { value: 60, label: '提前 1 小时' },
  { value: 1440, label: '提前 1 天' },
];

export function makeId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export function createDefaultPlannerData(): PlannerData {
  return {
    version: 1,
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    tasks: [],
    events: [],
    migratedLegacy: false,
  };
}

export function normalizePlannerData(raw?: Partial<PlannerData> | null): PlannerData {
  const categories =
    Array.isArray(raw?.categories) && raw.categories.length > 0
      ? raw.categories.map((c) => ({
          id: String(c.id || makeId()),
          name: String(c.name || '未命名'),
          color: String(c.color || '#64748b'),
          builtin: !!c.builtin,
        }))
      : DEFAULT_CATEGORIES.map((c) => ({ ...c }));
  if (!categories.some((c) => c.id === 'inbox')) {
    categories.unshift({ ...DEFAULT_CATEGORIES[0] });
  }
  const tasks = Array.isArray(raw?.tasks)
    ? raw.tasks.map((t) => ({
        ...t,
        id: String(t.id || makeId()),
        title: String(t.title ?? ''),
        done: !!t.done,
        categoryId: t.categoryId || 'inbox',
        priority: t.priority ?? 'none',
        subtasks: Array.isArray(t.subtasks) ? t.subtasks : [],
        showOnCalendar: t.showOnCalendar !== false,
        createdAt: Number(t.createdAt || Date.now()),
        updatedAt: Number(t.updatedAt || Date.now()),
      }))
    : [];
  const events = Array.isArray(raw?.events)
    ? raw.events.map((e) => ({
        ...e,
        id: String(e.id || makeId()),
        title: String(e.title ?? ''),
        categoryId: e.categoryId || 'work',
        startDate: String(e.startDate || formatDateKey(new Date())),
        allDay: e.allDay !== false,
        syncToTodo: !!e.syncToTodo,
        priority: e.priority ?? 'none',
        subtasks: Array.isArray(e.subtasks) ? e.subtasks : [],
        done: !!e.done,
        createdAt: Number(e.createdAt || Date.now()),
        updatedAt: Number(e.updatedAt || Date.now()),
      }))
    : [];
  return {
    version: 1,
    categories,
    tasks,
    events,
    migratedLegacy: !!raw?.migratedLegacy,
    ...(raw?.cloudRevision ? { cloudRevision: raw.cloudRevision } : {}),
  };
}

export function createSamplePlannerData(todayStr = formatDateKey(new Date())): PlannerData {
  const now = Date.now();
  return {
    version: 1,
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    events: [
      {
        id: 'ev-sample-1',
        title: '产品周会',
        categoryId: 'work',
        startDate: todayStr,
        startTime: '10:00',
        endTime: '11:00',
        allDay: false,
        location: '3F 会议室',
        recurrence: { freq: 'weekly', interval: 1, byWeekday: [isoWeekday(todayStr)] },
        reminderEnabled: true,
        reminderMinutesBefore: 15,
        syncToTodo: true,
        priority: 'high',
        subtasks: [
          { id: 'st-ev-1', text: '整理本周进度', done: true },
          { id: 'st-ev-2', text: '确认下周排期', done: false },
        ],
        done: false,
        createdAt: now - 3600_000,
        updatedAt: now - 3600_000,
      },
      {
        id: 'ev-sample-2',
        title: '健身训练',
        categoryId: 'life',
        startDate: todayStr,
        startTime: '19:30',
        endTime: '20:30',
        allDay: false,
        recurrence: { freq: 'workdays', interval: 1 },
        reminderEnabled: true,
        reminderMinutesBefore: 30,
        syncToTodo: false,
        priority: 'low',
        done: false,
        createdAt: now - 7200_000,
        updatedAt: now - 7200_000,
      },
      {
        id: 'ev-sample-3',
        title: '朋友聚餐',
        categoryId: 'personal',
        startDate: addDays(todayStr, 2),
        startTime: '18:30',
        endTime: '21:00',
        allDay: false,
        location: '西湖边',
        syncToTodo: true,
        priority: 'medium',
        done: false,
        createdAt: now - 1800_000,
        updatedAt: now - 1800_000,
      },
    ],
    tasks: [
      {
        id: 'tk-sample-1',
        title: '完成季度设计评审',
        categoryId: 'work',
        priority: 'high',
        dueDate: todayStr,
        dueTime: '16:00',
        reminderEnabled: true,
        reminderMinutesBefore: 30,
        done: false,
        showOnCalendar: true,
        subtasks: [
          { id: 'st-1', text: '导出高保真稿', done: true },
          { id: 'st-2', text: '核对交互细节', done: false },
          { id: 'st-3', text: '发送评审链接', done: false },
        ],
        createdAt: now - 5400_000,
        updatedAt: now - 5400_000,
      },
      {
        id: 'tk-sample-2',
        title: '预约羽毛球场',
        categoryId: 'life',
        priority: 'medium',
        dueDate: addDays(todayStr, 1),
        done: false,
        showOnCalendar: true,
        subtasks: [],
        createdAt: now - 4000_000,
        updatedAt: now - 4000_000,
      },
      {
        id: 'tk-sample-3',
        title: '整理照片与备份',
        categoryId: 'personal',
        priority: 'low',
        dueDate: todayStr,
        done: true,
        completedAt: now - 600_000,
        showOnCalendar: true,
        subtasks: [],
        createdAt: now - 9000_000,
        updatedAt: now - 600_000,
      },
      {
        id: 'tk-sample-4',
        title: '阅读《设计心理学》第 4 章',
        categoryId: 'study',
        priority: 'low',
        dueDate: addDays(todayStr, 3),
        recurrence: { freq: 'daily', interval: 1 },
        done: false,
        showOnCalendar: true,
        subtasks: [],
        createdAt: now - 2000_000,
        updatedAt: now - 2000_000,
      },
    ],
    migratedLegacy: true,
  };
}

/** 1 = Mon .. 7 = Sun */
export function isoWeekday(dateStr: string): number {
  const dow = parseDateKey(dateStr).getDay();
  return dow === 0 ? 7 : dow;
}

function clampDayOfMonth(year: number, month0: number, targetDay: number): Date {
  const maxDay = new Date(year, month0 + 1, 0).getDate();
  return new Date(year, month0, Math.min(targetDay, maxDay));
}

export function formatRecurrenceSummary(rule?: RecurrenceRule): string {
  if (!rule || rule.freq === 'none') return '';
  const interval = Math.max(1, Math.floor(rule.interval || 1));
  if (rule.freq === 'workdays') return '工作日';
  if (rule.freq === 'daily') return interval === 1 ? '每天' : `每 ${interval} 天`;
  if (rule.freq === 'weekly') {
    const base = interval === 1 ? '每周' : `每 ${interval} 周`;
    if (rule.byWeekday?.length) {
      const names = ['', '一', '二', '三', '四', '五', '六', '日'];
      const sorted = [...new Set(rule.byWeekday)].sort((a, b) => a - b);
      return `${base}${sorted.map((d) => '周' + names[d]).join('、')}`;
    }
    return base;
  }
  if (rule.freq === 'monthly') return interval === 1 ? '每月' : `每 ${interval} 月`;
  if (rule.freq === 'yearly') return interval === 1 ? '每年' : `每 ${interval} 年`;
  return '';
}

export function expandRecurrenceOccurrences(
  startDate: string,
  rule: RecurrenceRule | undefined,
  rangeStart: string,
  rangeEnd: string,
): string[] {
  if (!startDate || rangeStart > rangeEnd) return [];
  const excluded = new Set(rule?.exceptions ?? []);
  if (!rule || rule.freq === 'none') {
    if (startDate >= rangeStart && startDate <= rangeEnd && !excluded.has(startDate)) {
      return [startDate];
    }
    return [];
  }

  const interval = Math.max(1, Math.floor(rule.interval || 1));
  const maxCount = rule.endMode === 'count' && rule.count && rule.count > 0 ? Math.floor(rule.count) : Infinity;
  const hardEnd =
    rule.endMode === 'until' && rule.untilDate && rule.untilDate < rangeEnd
      ? rule.untilDate
      : rangeEnd;
  if (startDate > hardEnd) return [];

  const startObj = parseDateKey(startDate);
  const startDay = startObj.getDate();
  const startMonth = startObj.getMonth();
  const startYear = startObj.getFullYear();
  const out: string[] = [];
  let produced = 0;
  const MAX_STEPS = 2000;

  if (rule.freq === 'daily') {
    let cur = startDate;
    for (let step = 0; step < MAX_STEPS && cur <= hardEnd && produced < maxCount; step++) {
      produced++;
      if (cur >= rangeStart && !excluded.has(cur)) out.push(cur);
      cur = addDays(cur, interval);
    }
    return out;
  }

  if (rule.freq === 'workdays') {
    let cur = startDate;
    for (let step = 0; step < MAX_STEPS && cur <= hardEnd && produced < maxCount; step++) {
      const wd = isoWeekday(cur);
      if (wd >= 1 && wd <= 5) {
        produced++;
        if (cur >= rangeStart && !excluded.has(cur)) out.push(cur);
      }
      cur = addDays(cur, 1);
    }
    return out;
  }

  if (rule.freq === 'weekly') {
    const weekdays =
      rule.byWeekday && rule.byWeekday.length > 0
        ? [...new Set(rule.byWeekday)].filter((w) => w >= 1 && w <= 7).sort((a, b) => a - b)
        : [isoWeekday(startDate)];
    const startMon = addDays(startDate, -(isoWeekday(startDate) - 1));
    for (let weekIdx = 0; weekIdx < MAX_STEPS && produced < maxCount; weekIdx++) {
      const weekMon = addDays(startMon, weekIdx * interval * 7);
      if (weekMon > hardEnd) break;
      for (const wd of weekdays) {
        const occ = addDays(weekMon, wd - 1);
        if (occ < startDate) continue;
        if (occ > hardEnd || produced >= maxCount) return out;
        produced++;
        if (occ >= rangeStart && !excluded.has(occ)) out.push(occ);
      }
    }
    return out;
  }

  if (rule.freq === 'monthly') {
    for (let step = 0; step < MAX_STEPS && produced < maxCount; step++) {
      const totalMonth = startMonth + step * interval;
      const y = startYear + Math.floor(totalMonth / 12);
      const m0 = ((totalMonth % 12) + 12) % 12;
      const occ = formatDateKey(clampDayOfMonth(y, m0, startDay));
      if (occ > hardEnd) break;
      produced++;
      if (occ >= rangeStart && !excluded.has(occ)) out.push(occ);
    }
    return out;
  }

  if (rule.freq === 'yearly') {
    for (let step = 0; step < 200 && produced < maxCount; step++) {
      const occ = formatDateKey(clampDayOfMonth(startYear + step * interval, startMonth, startDay));
      if (occ > hardEnd) break;
      produced++;
      if (occ >= rangeStart && !excluded.has(occ)) out.push(occ);
    }
    return out;
  }

  return out;
}

export function getCategoryColor(data: PlannerData, categoryId: string): string {
  return data.categories.find((c) => c.id === categoryId)?.color ?? '#64748b';
}

export function getCalendarEntriesForRange(
  data: PlannerData,
  rangeStart: string,
  rangeEnd: string,
): Record<string, CalendarEntry[]> {
  const map: Record<string, CalendarEntry[]> = {};
  const push = (dateKey: string, entry: CalendarEntry) => {
    if (dateKey < rangeStart || dateKey > rangeEnd) return;
    (map[dateKey] ??= []).push(entry);
  };

  for (const ev of data.events) {
    const color = getCategoryColor(data, ev.categoryId);
    const isRecurring = !!ev.recurrence && ev.recurrence.freq !== 'none';
    const doneDates = new Set(ev.completedDates ?? []);
    const sub = ev.subtasks ?? [];
    if (!isRecurring && ev.endDate && ev.endDate > ev.startDate) {
      let cur = ev.startDate < rangeStart ? rangeStart : ev.startDate;
      const last = ev.endDate > rangeEnd ? rangeEnd : ev.endDate;
      for (let i = 0; i < 366 && cur <= last; i++) {
        push(cur, {
          key: `event:${ev.id}:${cur}`,
          source: 'event',
          id: ev.id,
          occurrenceDate: cur,
          title: ev.title,
          categoryId: ev.categoryId,
          color,
          allDay: ev.allDay,
          startTime: ev.startTime,
          endTime: ev.endTime,
          location: ev.location,
          priority: ev.priority ?? 'none',
          done: !!ev.done,
          isRecurring: false,
          reminderEnabled: !!ev.reminderEnabled,
          subtasksDone: sub.filter((s) => s.done).length,
          subtasksTotal: sub.length,
          syncFlag: ev.syncToTodo,
          notes: ev.notes,
        });
        cur = addDays(cur, 1);
      }
    } else {
      const occs = expandRecurrenceOccurrences(ev.startDate, ev.recurrence, rangeStart, rangeEnd);
      for (const occ of occs) {
        push(occ, {
          key: `event:${ev.id}:${occ}`,
          source: 'event',
          id: ev.id,
          occurrenceDate: occ,
          title: ev.title,
          categoryId: ev.categoryId,
          color,
          allDay: ev.allDay,
          startTime: ev.startTime,
          endTime: ev.endTime,
          location: ev.location,
          priority: ev.priority ?? 'none',
          done: isRecurring ? doneDates.has(occ) : !!ev.done,
          isRecurring,
          reminderEnabled: !!ev.reminderEnabled,
          subtasksDone: sub.filter((s) => s.done).length,
          subtasksTotal: sub.length,
          syncFlag: ev.syncToTodo,
          notes: ev.notes,
        });
      }
    }
  }

  for (const tk of data.tasks) {
    if (!tk.dueDate || tk.showOnCalendar === false) continue;
    const color = getCategoryColor(data, tk.categoryId);
    const isRecurring = !!tk.recurrence && tk.recurrence.freq !== 'none';
    const doneDates = new Set(tk.completedDates ?? []);
    const occs = expandRecurrenceOccurrences(tk.dueDate, tk.recurrence, rangeStart, rangeEnd);
    for (const occ of occs) {
      push(occ, {
        key: `task:${tk.id}:${occ}`,
        source: 'task',
        id: tk.id,
        occurrenceDate: occ,
        title: tk.title,
        categoryId: tk.categoryId,
        color,
        allDay: tk.allDay ?? !tk.dueTime,
        startTime: tk.dueTime,
        endTime: tk.endTime,
        priority: tk.priority,
        done: isRecurring ? doneDates.has(occ) : tk.done,
        isRecurring,
        reminderEnabled: !!tk.reminderEnabled,
        subtasksDone: tk.subtasks.filter((s) => s.done).length,
        subtasksTotal: tk.subtasks.length,
        syncFlag: true,
        notes: tk.notes,
      });
    }
  }

  for (const key of Object.keys(map)) {
    map[key].sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      if (a.startTime && b.startTime && a.startTime !== b.startTime) {
        return a.startTime.localeCompare(b.startTime);
      }
      return PRIORITY_META[b.priority].rank - PRIORITY_META[a.priority].rank;
    });
  }
  return map;
}

export function getUnifiedTodoEntries(
  data: PlannerData,
  options: {
    scope?: TodoScope;
    categoryId?: string | null;
    query?: string;
    sort?: TodoSort;
    todayStr?: string;
  } = {},
): TodoEntry[] {
  const todayStr = options.todayStr ?? formatDateKey(new Date());
  const nextWeekStr = addDays(todayStr, 7);
  const scope = options.scope ?? 'all';
  const query = (options.query ?? '').trim().toLowerCase();

  const items: TodoEntry[] = [];

  for (const tk of data.tasks) {
    items.push({
      key: `task:${tk.id}`,
      source: 'task',
      id: tk.id,
      title: tk.title,
      notes: tk.notes,
      done: tk.done,
      categoryId: tk.categoryId,
      color: getCategoryColor(data, tk.categoryId),
      priority: tk.priority,
      dueDate: tk.dueDate,
      dueTime: tk.dueTime,
      endTime: tk.endTime,
      allDay: tk.allDay ?? !tk.dueTime,
      isRecurring: !!tk.recurrence && tk.recurrence.freq !== 'none',
      recurrence: tk.recurrence,
      reminderEnabled: !!tk.reminderEnabled,
      reminderMinutesBefore: tk.reminderMinutesBefore,
      subtasks: tk.subtasks,
      showOnCalendar: tk.showOnCalendar !== false,
      createdAt: tk.createdAt,
      updatedAt: tk.updatedAt,
    });
  }

  for (const ev of data.events) {
    if (!ev.syncToTodo) continue;
    items.push({
      key: `event:${ev.id}`,
      source: 'event',
      id: ev.id,
      title: ev.title,
      notes: ev.notes,
      done: !!ev.done,
      categoryId: ev.categoryId,
      color: getCategoryColor(data, ev.categoryId),
      priority: ev.priority ?? 'none',
      dueDate: ev.startDate,
      dueTime: ev.allDay ? undefined : ev.startTime,
      endTime: ev.allDay ? undefined : ev.endTime,
      allDay: ev.allDay,
      location: ev.location,
      isRecurring: !!ev.recurrence && ev.recurrence.freq !== 'none',
      recurrence: ev.recurrence,
      reminderEnabled: !!ev.reminderEnabled,
      reminderMinutesBefore: ev.reminderMinutesBefore,
      subtasks: ev.subtasks ?? [],
      showOnCalendar: true,
      createdAt: ev.createdAt,
      updatedAt: ev.updatedAt,
    });
  }

  const filtered = items.filter((item) => {
    if (options.categoryId && options.categoryId !== 'all' && item.categoryId !== options.categoryId) {
      return false;
    }
    if (query) {
      const hay = `${item.title} ${item.notes ?? ''} ${item.location ?? ''}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    switch (scope) {
      case 'today':
        return !item.done && item.dueDate === todayStr;
      case 'upcoming':
        return !item.done && !!item.dueDate && item.dueDate > todayStr && item.dueDate <= nextWeekStr;
      case 'overdue':
        return !item.done && !!item.dueDate && item.dueDate < todayStr;
      case 'high':
        return !item.done && item.priority === 'high';
      case 'completed':
        return item.done;
      case 'all':
      default:
        return true;
    }
  });

  const sortMode = options.sort ?? 'default';
  filtered.sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (sortMode === 'priority') {
      const diff = PRIORITY_META[b.priority].rank - PRIORITY_META[a.priority].rank;
      if (diff !== 0) return diff;
    } else if (sortMode === 'dueDate') {
      const ad = a.dueDate ?? '9999-12-31';
      const bd = b.dueDate ?? '9999-12-31';
      if (ad !== bd) return ad.localeCompare(bd);
    } else if (sortMode === 'createdAt') {
      return b.createdAt - a.createdAt;
    } else {
      const pDiff = PRIORITY_META[b.priority].rank - PRIORITY_META[a.priority].rank;
      if (pDiff !== 0) return pDiff;
      const ad = a.dueDate ?? '9999-12-31';
      const bd = b.dueDate ?? '9999-12-31';
      if (ad !== bd) return ad.localeCompare(bd);
    }
    return b.updatedAt - a.updatedAt;
  });

  return filtered;
}

export function togglePlannerEntryDone(
  data: PlannerData,
  source: 'task' | 'event',
  id: string,
  occurrenceDate?: string,
): PlannerData {
  const now = Date.now();
  if (source === 'task') {
    return {
      ...data,
      tasks: data.tasks.map((t) => {
        if (t.id !== id) return t;
        const isRec = !!t.recurrence && t.recurrence.freq !== 'none';
        if (isRec && occurrenceDate) {
          const set = new Set(t.completedDates ?? []);
          if (set.has(occurrenceDate)) set.delete(occurrenceDate);
          else set.add(occurrenceDate);
          return { ...t, completedDates: [...set], updatedAt: now };
        }
        const nextDone = !t.done;
        return { ...t, done: nextDone, completedAt: nextDone ? now : undefined, updatedAt: now };
      }),
    };
  }
  return {
    ...data,
    events: data.events.map((e) => {
      if (e.id !== id) return e;
      const isRec = !!e.recurrence && e.recurrence.freq !== 'none';
      if (isRec && occurrenceDate) {
        const set = new Set(e.completedDates ?? []);
        if (set.has(occurrenceDate)) set.delete(occurrenceDate);
        else set.add(occurrenceDate);
        return { ...e, completedDates: [...set], updatedAt: now };
      }
      return { ...e, done: !e.done, updatedAt: now };
    }),
  };
}

export function upsertTask(data: PlannerData, task: PlannerTask): PlannerData {
  const exists = data.tasks.some((t) => t.id === task.id);
  const next = { ...task, updatedAt: Date.now() };
  return {
    ...data,
    tasks: exists
      ? data.tasks.map((t) => (t.id === task.id ? next : t))
      : [next, ...data.tasks],
  };
}

export function deleteTask(data: PlannerData, id: string): PlannerData {
  return { ...data, tasks: data.tasks.filter((t) => t.id !== id) };
}

export function upsertEvent(data: PlannerData, event: PlannerEvent): PlannerData {
  const exists = data.events.some((e) => e.id === event.id);
  const next = { ...event, updatedAt: Date.now() };
  return {
    ...data,
    events: exists
      ? data.events.map((e) => (e.id === event.id ? next : e))
      : [next, ...data.events],
  };
}

export function deleteEvent(data: PlannerData, id: string): PlannerData {
  return { ...data, events: data.events.filter((e) => e.id !== id) };
}

export function skipRecurrenceDate(
  data: PlannerData,
  source: 'task' | 'event',
  id: string,
  dateStr: string,
): PlannerData {
  const now = Date.now();
  const patchRule = (rule?: RecurrenceRule): RecurrenceRule | undefined => {
    if (!rule) return rule;
    const set = new Set(rule.exceptions ?? []);
    set.add(dateStr);
    return { ...rule, exceptions: [...set] };
  };
  if (source === 'task') {
    return {
      ...data,
      tasks: data.tasks.map((t) =>
        t.id === id ? { ...t, recurrence: patchRule(t.recurrence), updatedAt: now } : t,
      ),
    };
  }
  return {
    ...data,
    events: data.events.map((e) =>
      e.id === id ? { ...e, recurrence: patchRule(e.recurrence), updatedAt: now } : e,
    ),
  };
}

export function upsertCategory(data: PlannerData, category: PlannerCategory): PlannerData {
  const exists = data.categories.some((c) => c.id === category.id);
  return {
    ...data,
    categories: exists
      ? data.categories.map((c) => (c.id === category.id ? category : c))
      : [...data.categories, category],
  };
}

export function deleteCategory(data: PlannerData, id: string): PlannerData {
  if (id === 'inbox') return data;
  return {
    ...data,
    categories: data.categories.filter((c) => c.id !== id),
    tasks: data.tasks.map((t) => (t.categoryId === id ? { ...t, categoryId: 'inbox' } : t)),
    events: data.events.map((e) => (e.categoryId === id ? { ...e, categoryId: 'inbox' } : e)),
  };
}

export function migrateLegacyTasks(
  data: PlannerData,
  legacyTasks: Array<{ id: string; text: string; done: boolean }>,
): PlannerData {
  if (data.migratedLegacy) return data;
  const now = Date.now();
  const existingTitles = new Set(data.tasks.map((t) => t.title.trim()));
  const imported: PlannerTask[] = [];
  for (const lt of legacyTasks) {
    const title = (lt.text ?? '').trim();
    if (!title || existingTitles.has(title)) continue;
    existingTitles.add(title);
    imported.push({
      id: lt.id || makeId(),
      title,
      done: !!lt.done,
      completedAt: lt.done ? now : undefined,
      categoryId: 'inbox',
      priority: 'none',
      subtasks: [],
      showOnCalendar: true,
      createdAt: now,
      updatedAt: now,
    });
  }
  return {
    ...data,
    tasks: [...data.tasks, ...imported],
    migratedLegacy: true,
  };
}
