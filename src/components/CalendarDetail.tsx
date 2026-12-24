import { AuraSelect } from './AuraSelect';
import React, { useMemo, useRef, useState } from 'react';
import {
  Bell,
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleCheck,
  Clock,
  Link2,
  MapPin,
  Plus,
  Repeat,
  Trash2,
  X,
} from 'lucide-react';
import { ScrollArea } from './ScrollArea';
import { PlannerDatePicker } from './PlannerDatePicker';
import { PlannerTimePicker } from './PlannerTimePicker';
import { addDays, formatDateKey, getLunarInfo, parseDateKey } from '../utils/lunar';
import {
  PRIORITY_META,
  RECURRENCE_LABELS,
  REMINDER_OPTIONS,
  deleteEvent,
  deleteTask,
  formatRecurrenceSummary,
  getCalendarEntriesForRange,
  getWeekdayHeaders,
  getWeekStartOffset,
  makeId,
  skipRecurrenceDate,
  togglePlannerEntryDone,
  upsertEvent,
  upsertTask,
  type CalendarEntry,
  type PlannerEvent,
  type PlannerTask,
  type Priority,
  type RecurrenceFreq,
  type RecurrenceRule,
  type Subtask,
} from '../utils/planner';
import { mutatePlanner, usePlannerData } from '../widgets/plannerStore';
import type { MaterialId, WeekStartsOn } from '../types';
import './planner.css';

export type CalendarViewMode = 'month' | 'week' | 'agenda';

interface Props {
  initialDate?: string;
  initialView?: CalendarViewMode;
  dark: boolean;
  material?: MaterialId;
  weekStartsOn?: WeekStartsOn;
  onClose: () => void;
}

const WEEKDAY_BY_JS_DAY = ['日', '一', '二', '三', '四', '五', '六'];
const HOURS = Array.from({ length: 16 }, (_, i) => i + 7); // 07:00 .. 22:00

type EditorState =
  | {
      kind: 'event';
      isNew: boolean;
      id: string;
      occurrenceDate: string;
      title: string;
      notes: string;
      location: string;
      categoryId: string;
      startDate: string;
      endDate: string;
      allDay: boolean;
      startTime: string;
      endTime: string;
      recurrence: RecurrenceRule;
      reminderMinutesBefore: number | null;
      syncToTodo: boolean;
      priority: Priority;
      subtasks: Subtask[];
      done: boolean;
    }
  | {
      kind: 'task';
      isNew: boolean;
      id: string;
      occurrenceDate: string;
      title: string;
      notes: string;
      categoryId: string;
      dueDate: string;
      allDay: boolean;
      dueTime: string;
      endTime: string;
      recurrence: RecurrenceRule;
      reminderMinutesBefore: number | null;
      showOnCalendar: boolean;
      priority: Priority;
      subtasks: Subtask[];
      done: boolean;
    };

function emptyRule(): RecurrenceRule {
  return { freq: 'none', interval: 1, byWeekday: [], endMode: 'never' };
}

function monthRange(anchor: Date, weekStartsOn: WeekStartsOn): { gridStart: string; gridEnd: string; dates: string[] } {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const leading = getWeekStartOffset(first.getDay(), weekStartsOn);
  const start = new Date(first.getFullYear(), first.getMonth(), 1 - leading);
  const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
  const total = Math.ceil((leading + last.getDate()) / 7) * 7;
  const dates = Array.from({ length: total }, (_, i) =>
    formatDateKey(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)),
  );
  return { gridStart: dates[0], gridEnd: dates[dates.length - 1], dates };
}

function weekDates(dateStr: string, weekStartsOn: WeekStartsOn): string[] {
  const offset = getWeekStartOffset(parseDateKey(dateStr).getDay(), weekStartsOn);
  const start = addDays(dateStr, -offset);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

function timeToMinutes(t?: string): number {
  if (!t) return 9 * 60;
  const [h, m] = t.split(':').map(Number);
  return (Number.isFinite(h) ? h : 9) * 60 + (Number.isFinite(m) ? m : 0);
}

export function CalendarDetail({
  initialDate,
  initialView = 'month',
  dark,
  material,
  weekStartsOn = 'monday',
  onClose,
}: Props) {
  const data = usePlannerData();
  const todayStr = useMemo(() => formatDateKey(new Date()), []);
  const weekdayHeaders = useMemo(() => getWeekdayHeaders(weekStartsOn), [weekStartsOn]);
  const [view, setView] = useState<CalendarViewMode>(initialView);
  const [selectedDate, setSelectedDate] = useState(initialDate || todayStr);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [subtaskDraft, setSubtaskDraft] = useState('');
  const subtaskInputRef = useRef<HTMLInputElement>(null);

  const anchorDate = useMemo(() => parseDateKey(selectedDate), [selectedDate]);
  const anchorLunar = useMemo(() => getLunarInfo(anchorDate), [anchorDate]);
  const selectedLunar = useMemo(() => getLunarInfo(parseDateKey(selectedDate)), [selectedDate]);

  const mRange = useMemo(() => monthRange(anchorDate, weekStartsOn), [anchorDate, weekStartsOn]);
  const wDates = useMemo(() => weekDates(selectedDate, weekStartsOn), [selectedDate, weekStartsOn]);

  const activeRange = useMemo(() => {
    if (view === 'week') return { start: wDates[0], end: wDates[6] };
    if (view === 'agenda') return { start: addDays(todayStr, -2), end: addDays(todayStr, 45) };
    return { start: mRange.gridStart, end: mRange.gridEnd };
  }, [view, wDates, mRange, todayStr]);

  const rawEntriesMap = useMemo(
    () => getCalendarEntriesForRange(data, activeRange.start, activeRange.end),
    [data, activeRange],
  );

  const entriesMap = useMemo(() => {
    if (categoryFilter === 'all') return rawEntriesMap;
    const filtered: Record<string, CalendarEntry[]> = {};
    for (const [k, list] of Object.entries(rawEntriesMap)) {
      const next = list.filter((item) => item.categoryId === categoryFilter);
      if (next.length) filtered[k] = next;
    }
    return filtered;
  }, [rawEntriesMap, categoryFilter]);

  const selectedEntries = entriesMap[selectedDate] ?? [];

  const shiftPeriod = (dir: -1 | 1) => {
    if (view === 'week') {
      setSelectedDate((d) => addDays(d, dir * 7));
    } else {
      const d = parseDateKey(selectedDate);
      const next = new Date(d.getFullYear(), d.getMonth() + dir, 1);
      setSelectedDate(formatDateKey(next));
    }
  };

  const openNewEvent = (dateStr = selectedDate, startTime = '10:00') => {
    const startMin = timeToMinutes(startTime);
    const endH = Math.min(23, Math.floor((startMin + 60) / 60));
    const endM = (startMin + 60) % 60;
    const endTime = `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`;
    setSubtaskDraft('');
    setEditor({
      kind: 'event',
      isNew: true,
      id: makeId(),
      occurrenceDate: dateStr,
      title: '',
      notes: '',
      location: '',
      categoryId: data.categories[1]?.id ?? data.categories[0]?.id ?? 'work',
      startDate: dateStr,
      endDate: '',
      allDay: false,
      startTime,
      endTime,
      recurrence: emptyRule(),
      reminderMinutesBefore: 15,
      syncToTodo: false,
      priority: 'none',
      subtasks: [],
      done: false,
    });
  };

  const openNewTask = (dateStr = selectedDate) => {
    setSubtaskDraft('');
    setEditor({
      kind: 'task',
      isNew: true,
      id: makeId(),
      occurrenceDate: dateStr,
      title: '',
      notes: '',
      categoryId: data.categories[0]?.id ?? 'inbox',
      dueDate: dateStr,
      allDay: true,
      dueTime: '09:00',
      endTime: '10:00',
      recurrence: emptyRule(),
      reminderMinutesBefore: null,
      showOnCalendar: true,
      priority: 'medium',
      subtasks: [],
      done: false,
    });
  };

  const openEntryEditor = (entry: CalendarEntry) => {
    setSubtaskDraft('');
    if (entry.source === 'event') {
      const ev = data.events.find((e) => e.id === entry.id);
      if (!ev) return;
      setEditor({
        kind: 'event',
        isNew: false,
        id: ev.id,
        occurrenceDate: entry.occurrenceDate,
        title: ev.title,
        notes: ev.notes ?? '',
        location: ev.location ?? '',
        categoryId: ev.categoryId,
        startDate: ev.startDate,
        endDate: ev.endDate ?? '',
        allDay: ev.allDay,
        startTime: ev.startTime ?? '10:00',
        endTime: ev.endTime ?? '11:00',
        recurrence: ev.recurrence ? { ...ev.recurrence } : emptyRule(),
        reminderMinutesBefore: ev.reminderEnabled ? (ev.reminderMinutesBefore ?? 15) : null,
        syncToTodo: ev.syncToTodo,
        priority: ev.priority ?? 'none',
        subtasks: [...(ev.subtasks ?? [])],
        done: !!ev.done,
      });
    } else {
      const tk = data.tasks.find((t) => t.id === entry.id);
      if (!tk) return;
      setEditor({
        kind: 'task',
        isNew: false,
        id: tk.id,
        occurrenceDate: entry.occurrenceDate,
        title: tk.title,
        notes: tk.notes ?? '',
        categoryId: tk.categoryId,
        dueDate: tk.dueDate ?? selectedDate,
        allDay: tk.allDay ?? !tk.dueTime,
        dueTime: tk.dueTime ?? '09:00',
        endTime: tk.endTime ?? '10:00',
        recurrence: tk.recurrence ? { ...tk.recurrence } : emptyRule(),
        reminderMinutesBefore: tk.reminderEnabled ? (tk.reminderMinutesBefore ?? 15) : null,
        showOnCalendar: tk.showOnCalendar !== false,
        priority: tk.priority,
        subtasks: [...tk.subtasks],
        done: tk.done,
      });
    }
  };

  const saveEditor = () => {
    if (!editor || !editor.title.trim()) return;
    const now = Date.now();
    const rec = editor.recurrence.freq === 'none' ? undefined : editor.recurrence;
    if (editor.kind === 'event') {
      const existing = data.events.find((e) => e.id === editor.id);
      const next: PlannerEvent = {
        id: editor.id,
        title: editor.title.trim(),
        notes: editor.notes.trim() || undefined,
        location: editor.location.trim() || undefined,
        categoryId: editor.categoryId,
        startDate: editor.startDate,
        endDate: editor.endDate && editor.endDate >= editor.startDate ? editor.endDate : undefined,
        allDay: editor.allDay,
        startTime: editor.allDay ? undefined : editor.startTime,
        endTime: editor.allDay ? undefined : editor.endTime,
        recurrence: rec,
        reminderEnabled: editor.reminderMinutesBefore !== null,
        reminderMinutesBefore: editor.reminderMinutesBefore,
        syncToTodo: editor.syncToTodo,
        priority: editor.priority,
        subtasks: editor.subtasks,
        done: editor.done,
        completedDates: existing?.completedDates,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      void mutatePlanner((cur) => upsertEvent(cur, next));
    } else {
      const existing = data.tasks.find((t) => t.id === editor.id);
      const next: PlannerTask = {
        id: editor.id,
        title: editor.title.trim(),
        notes: editor.notes.trim() || undefined,
        categoryId: editor.categoryId,
        dueDate: editor.dueDate || undefined,
        allDay: editor.allDay,
        dueTime: editor.allDay ? undefined : editor.dueTime,
        endTime: editor.allDay ? undefined : editor.endTime,
        recurrence: rec,
        reminderEnabled: editor.reminderMinutesBefore !== null,
        reminderMinutesBefore: editor.reminderMinutesBefore,
        showOnCalendar: editor.showOnCalendar,
        priority: editor.priority,
        subtasks: editor.subtasks,
        done: editor.done,
        completedAt: existing?.completedAt,
        completedDates: existing?.completedDates,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      void mutatePlanner((cur) => upsertTask(cur, next));
    }
    setEditor(null);
  };

  const deleteCurrent = (skipSingle = false) => {
    if (!editor || editor.isNew) return;
    if (skipSingle) {
      void mutatePlanner((cur) => skipRecurrenceDate(cur, editor.kind, editor.id, editor.occurrenceDate));
    } else {
      void mutatePlanner((cur) =>
        editor.kind === 'event' ? deleteEvent(cur, editor.id) : deleteTask(cur, editor.id),
      );
    }
    setEditor(null);
  };

  const scrollTone = dark ? 'aura-scroll-glass-light-ink' : 'aura-scroll-glass-dark-ink';
  const nowMinutes = new Date().getHours() * 60 + new Date().getMinutes();
  const agendaDates = Object.keys(entriesMap).sort();

  const toggleWeekday = (wd: number) => {
    if (!editor) return;
    const set = new Set(editor.recurrence.byWeekday ?? []);
    if (set.has(wd)) set.delete(wd);
    else set.add(wd);
    setEditor({
      ...editor,
      recurrence: { ...editor.recurrence, byWeekday: [...set].sort((a, b) => a - b) },
    });
  };

  return (
    <div className="p-detail" data-dark={dark} role="dialog" aria-modal="true" aria-label="日历">
      <header className="p-header">
        <div className="p-header-left">
          <div className="p-nav-group">
            <button type="button" className="p-icon-btn" aria-label="上一周期" onClick={() => shiftPeriod(-1)}>
              <ChevronLeft size={17} />
            </button>
            <button type="button" className="p-pill-btn" onClick={() => setSelectedDate(todayStr)}>
              今天
            </button>
            <button type="button" className="p-icon-btn" aria-label="下一周期" onClick={() => shiftPeriod(1)}>
              <ChevronRight size={17} />
            </button>
          </div>
          <div className="p-title-wrap">
            <h2 data-shared="month">
              {anchorDate.getFullYear()} 年 {anchorDate.getMonth() + 1} 月
            </h2>
            <span className="p-lunar-tag">
              {anchorLunar.yearGanZhi}
              {anchorLunar.zodiac}年 · {anchorLunar.monthCn}
            </span>
          </div>
        </div>

        <div className="p-header-right">
          <div className="p-segmented" role="tablist" aria-label="日历视图">
            {([
              ['month', '月'],
              ['week', '周'],
              ['agenda', '日程'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={view === id}
                data-active={view === id}
                onClick={() => setView(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <button type="button" className="md3-btn md3-btn-tonal p-action-btn" onClick={() => openNewEvent()}>
            <Plus size={14} />
            <span>日程</span>
          </button>
          <button type="button" className="md3-btn md3-btn-filled p-action-btn" onClick={() => openNewTask()}>
            <Plus size={14} />
            <span>待办</span>
          </button>
          <button type="button" className="md3-icon-btn" aria-label="关闭日历" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
      </header>

      <div className="p-filter-row">
        <button
          type="button"
          className="p-cat-chip"
          data-active={categoryFilter === 'all'}
          onClick={() => setCategoryFilter('all')}
        >
          全部
        </button>
        {data.categories.map((cat) => (
          <button
            key={cat.id}
            type="button"
            className="p-cat-chip"
            data-active={categoryFilter === cat.id}
            onClick={() => setCategoryFilter(cat.id)}
          >
            <i style={{ background: cat.color }} />
            <span>{cat.name}</span>
          </button>
        ))}
      </div>

      <div className="p-cal-body">
        <section className="p-cal-main">
          {view === 'month' && (
            <>
              <div className="p-month-head">
                {weekdayHeaders.map((w) => (
                  <span key={w.isoDay} data-weekend={w.isWeekend}>
                    周{w.label}
                  </span>
                ))}
              </div>
              <div
                className="p-month-grid"
                style={{ gridTemplateRows: `repeat(${mRange.dates.length / 7}, minmax(0, 1fr))` }}
              >
                {mRange.dates.map((dateStr) => {
                  const d = parseDateKey(dateStr);
                  const outside = d.getMonth() !== anchorDate.getMonth();
                  const isToday = dateStr === todayStr;
                  const isSelected = dateStr === selectedDate;
                  const lunar = getLunarInfo(d);
                  const items = entriesMap[dateStr] ?? [];
                  return (
                    <button
                      key={dateStr}
                      type="button"
                      className="p-month-cell"
                      data-outside={outside}
                      data-today={isToday}
                      data-selected={isSelected}
                      onClick={() => {
                        setSelectedDate(dateStr);
                        setEditor(null);
                      }}
                    >
                      <div className="p-cell-top">
                        <span data-shared={'date-'+dateStr} className="p-cell-day">{d.getDate()}</span>
                        {lunar.holiday && (
                          <em className="p-holiday-tag" data-kind={lunar.holiday.kind}>
                            {lunar.holiday.kind === 'rest' ? '休' : '班'}
                          </em>
                        )}
                      </div>
                      <span className="p-cell-lunar" data-highlight={lunar.isHighlight}>
                        {lunar.displayLabel}
                      </span>
                      <div className="p-cell-items">
                        {items.slice(0, 3).map((item) => (
                          <span
                            key={item.key}
                            className="p-cell-pill"
                            data-done={item.done}
                            style={{ '--item-color': item.color } as React.CSSProperties}
                          >
                            <i />
                            <b>{item.title}</b>
                          </span>
                        ))}
                        {items.length > 3 && <small>+{items.length - 3}</small>}
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {view === 'week' && (
            <div className="p-week-view">
              <div className="p-week-head">
                <div className="p-week-gutter" />
                {wDates.map((dateStr, idx) => {
                  const d = parseDateKey(dateStr);
                  const lunar = getLunarInfo(d);
                  return (
                    <button
                      key={dateStr}
                      type="button"
                      className="p-week-col-head"
                      data-today={dateStr === todayStr}
                      data-selected={dateStr === selectedDate}
                      onClick={() => {
                        setSelectedDate(dateStr);
                        setEditor(null);
                      }}
                    >
                      <span>周{weekdayHeaders[idx].label}</span>
                      <b data-shared={'date-'+dateStr}>{d.getDate()}</b>
                      <small data-highlight={lunar.isHighlight}>
                        {lunar.holiday ? `${lunar.holiday.kind === 'rest' ? '休' : '班'}·` : ''}
                        {lunar.displayLabel}
                      </small>
                    </button>
                  );
                })}
              </div>

              <div className="p-week-allday">
                <div className="p-week-gutter">全天</div>
                {wDates.map((dateStr) => {
                  const allDayItems = (entriesMap[dateStr] ?? []).filter((e) => e.allDay);
                  return (
                    <div key={dateStr} className="p-week-allday-cell">
                      {allDayItems.map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          className="p-cell-pill"
                          data-done={item.done}
                          style={{ '--item-color': item.color } as React.CSSProperties}
                          onClick={() => {
                            setSelectedDate(dateStr);
                            openEntryEditor(item);
                          }}
                        >
                          <i />
                          <b>{item.title}</b>
                        </button>
                      ))}
                    </div>
                  );
                })}
              </div>

              <ScrollArea className={`p-week-scroll ${scrollTone}`} contentClassName="p-week-grid-wrap" trackInset={4}>
                <div className="p-week-grid">
                  <div className="p-week-hours">
                    {HOURS.map((h) => (
                      <div key={h} className="p-hour-label">
                        {String(h).padStart(2, '0')}:00
                      </div>
                    ))}
                  </div>
                  {wDates.map((dateStr) => {
                    const timed = (entriesMap[dateStr] ?? []).filter((e) => !e.allDay);
                    const isToday = dateStr === todayStr;
                    const nowTop = ((nowMinutes - 7 * 60) / (16 * 60)) * 100;
                    return (
                      <div key={dateStr} className="p-week-col">
                        {HOURS.map((h) => (
                          <button
                            key={h}
                            type="button"
                            className="p-hour-slot"
                            aria-label={`${dateStr} ${h}:00`}
                            onClick={() => {
                              setSelectedDate(dateStr);
                              openNewEvent(dateStr, `${String(h).padStart(2, '0')}:00`);
                            }}
                          />
                        ))}
                        {isToday && nowTop >= 0 && nowTop <= 100 && (
                          <div className="p-now-line" style={{ top: `${nowTop}%` }} />
                        )}
                        {timed.map((item) => {
                          const startM = Math.max(7 * 60, timeToMinutes(item.startTime));
                          const endM = Math.max(
                            startM + 35,
                            item.endTime ? timeToMinutes(item.endTime) : startM + 50,
                          );
                          const top = ((startM - 7 * 60) / (16 * 60)) * 100;
                          const height = Math.min(100 - top, ((endM - startM) / (16 * 60)) * 100);
                          return (
                            <button
                              key={item.key}
                              type="button"
                              className="p-week-block"
                              data-done={item.done}
                              style={
                                {
                                  top: `${top}%`,
                                  height: `${Math.max(4.5, height)}%`,
                                  '--item-color': item.color,
                                } as React.CSSProperties
                              }
                              onClick={() => {
                                setSelectedDate(dateStr);
                                openEntryEditor(item);
                              }}
                            >
                              <span className="p-block-title">{item.title}</span>
                              <small>{item.startTime}</small>
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </ScrollArea>
            </div>
          )}

          {view === 'agenda' && (
            <ScrollArea className={`p-agenda-scroll ${scrollTone}`} contentClassName="p-agenda-list" trackInset={6}>
              {agendaDates.length === 0 ? (
                <div className="p-empty">暂无近期日程或待办</div>
              ) : (
                agendaDates.map((dateStr) => {
                  const d = parseDateKey(dateStr);
                  const lunar = getLunarInfo(d);
                  return (
                    <div key={dateStr} className="p-agenda-group">
                      <div className="p-agenda-date" data-today={dateStr === todayStr}>
                        <strong>
                          {d.getMonth() + 1}月{d.getDate()}日 周{WEEKDAY_BY_JS_DAY[d.getDay()]}
                        </strong>
                        <span>
                          {lunar.monthCn}
                          {lunar.dayCn}
                          {lunar.holiday ? ` · ${lunar.holiday.name}` : lunar.solarTerm ? ` · ${lunar.solarTerm}` : ''}
                        </span>
                      </div>
                      {entriesMap[dateStr].map((item) => (
                        <div key={item.key} className="p-entry-row" data-done={item.done}>
                          <button
                            type="button"
                            className="p-check-btn"
                            aria-label={item.title}
                            onClick={() =>
                              void mutatePlanner((cur) =>
                                togglePlannerEntryDone(cur, item.source, item.id, item.occurrenceDate),
                              )
                            }
                          >
                            {item.done ? <CircleCheck size={17} /> : <Circle size={17} />}
                          </button>
                          <button
                            type="button"
                            className="p-entry-main"
                            onClick={() => {
                              setSelectedDate(dateStr);
                              openEntryEditor(item);
                            }}
                          >
                            <div className="p-entry-title">
                              <i className="p-dot" style={{ background: item.color }} />
                              <span>{item.title}</span>
                              <em className="p-kind-badge">{item.source === 'event' ? '日程' : '待办'}</em>
                              {item.isRecurring && <Repeat size={12} className="opacity-70" />}
                              {item.reminderEnabled && <Bell size={12} className="opacity-70" />}
                            </div>
                            <div className="p-entry-meta">
                              <span>{item.allDay ? '全天' : `${item.startTime ?? ''}${item.endTime ? `-${item.endTime}` : ''}`}</span>
                              {item.location && <span>· {item.location}</span>}
                              {item.subtasksTotal > 0 && (
                                <span>
                                  · 子任务 {item.subtasksDone}/{item.subtasksTotal}
                                </span>
                              )}
                            </div>
                          </button>
                        </div>
                      ))}
                    </div>
                  );
                })
              )}
            </ScrollArea>
          )}
        </section>

        <aside className="p-cal-side">
          {editor ? (
            <>
              <div className="p-editor-head">
                <div className="p-segmented">
                  <button
                    type="button"
                    data-active={editor.kind === 'event'}
                    disabled={!editor.isNew}
                    onClick={() => editor.isNew && openNewEvent(selectedDate)}
                  >
                    日程
                  </button>
                  <button
                    type="button"
                    data-active={editor.kind === 'task'}
                    disabled={!editor.isNew}
                    onClick={() => editor.isNew && openNewTask(selectedDate)}
                  >
                    待办
                  </button>
                </div>
                <button type="button" className="p-icon-btn" aria-label="返回列表" onClick={() => setEditor(null)}>
                  <X size={15} />
                </button>
              </div>
              <ScrollArea className={`p-editor-scroll flex-1 min-h-0 ${scrollTone}`} contentClassName="p-editor-form" trackInset={4}>

              <input
                autoFocus
                className="md3-input"
                placeholder={editor.kind === 'event' ? '日程标题' : '待办标题'}
                value={editor.title}
                onChange={(e) => setEditor({ ...editor, title: e.target.value })}
              />

              <label className="p-toggle-line">
                <span className="inline-flex items-center gap-1.5">
                  <Link2 size={14} />
                  {editor.kind === 'event' ? '同步到待办清单' : '在日历中显示'}
                </span>
                <input
                  type="checkbox"
                  checked={editor.kind === 'event' ? editor.syncToTodo : editor.showOnCalendar}
                  onChange={(e) =>
                    editor.kind === 'event'
                      ? setEditor({ ...editor, syncToTodo: e.target.checked })
                      : setEditor({ ...editor, showOnCalendar: e.target.checked })
                  }
                />
              </label>

              <div className="p-field-grid">
                <div className="p-field">
                  <span>{editor.kind === 'event' ? '开始日期' : '截止日期'}</span>
                  <PlannerDatePicker
                    variant="field"
                    placeholder="选择日期"
                    clearable={editor.kind !== 'event'}
                    value={editor.kind === 'event' ? editor.startDate : editor.dueDate}
                    onChange={(next) =>
                      editor.kind === 'event'
                        ? setEditor({ ...editor, startDate: next })
                        : setEditor({ ...editor, dueDate: next })
                    }
                    dark={dark}
                    material={material}
                    weekStartsOn={weekStartsOn}
                    ariaLabel={editor.kind === 'event' ? '开始日期' : '截止日期'}
                  />
                </div>
                {editor.kind === 'event' && (
                  <div className="p-field">
                    <span>结束日期</span>
                    <PlannerDatePicker
                      variant="field"
                      placeholder="选择日期"
                      clearable={false}
                      value={editor.endDate}
                      onChange={(next) => setEditor({ ...editor, endDate: next })}
                      dark={dark}
                      material={material}
                      weekStartsOn={weekStartsOn}
                      ariaLabel="结束日期"
                    />
                  </div>
                )}
              </div>

              <label className="p-toggle-line">
                <span className="inline-flex items-center gap-1.5">
                  <Clock size={14} />
                  全天
                </span>
                <input
                  type="checkbox"
                  checked={editor.allDay}
                  onChange={(e) => setEditor({ ...editor, allDay: e.target.checked })}
                />
              </label>

              {!editor.allDay && (
                <div className="p-field-grid">
                  <div className="p-field">
                    <span>开始</span>
                    <PlannerTimePicker
                      clearable={false}
                      value={editor.kind === 'event' ? editor.startTime : editor.dueTime}
                      onChange={(next) =>
                        editor.kind === 'event'
                          ? setEditor({ ...editor, startTime: next })
                          : setEditor({ ...editor, dueTime: next })
                      }
                      dark={dark}
                      material={material}
                      ariaLabel="开始时间"
                    />
                  </div>
                  <div className="p-field">
                    <span>结束</span>
                    <PlannerTimePicker
                      clearable={false}
                      value={editor.endTime}
                      onChange={(next) => setEditor({ ...editor, endTime: next })}
                      dark={dark}
                      material={material}
                      ariaLabel="结束时间"
                    />
                  </div>
                </div>
              )}

              <div className="p-field-grid">
                <label className="p-field">
                  <span>分类</span>
                  <AuraSelect aria-label="分类"
                    className="md3-select p-input-sm"
                    value={editor.categoryId}
                    onValueChange={(nextValue) => setEditor({ ...editor, categoryId: nextValue })}
                  >
                    {data.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </AuraSelect>
                </label>
                <label className="p-field">
                  <span>优先级</span>
                  <AuraSelect aria-label="优先级"
                    className="md3-select p-input-sm"
                    value={editor.priority}
                    onValueChange={(nextValue) => setEditor({ ...editor, priority: nextValue as Priority })}
                  >
                    {(['none', 'low', 'medium', 'high'] as const).map((p) => (
                      <option key={p} value={p}>
                        {PRIORITY_META[p].label}
                      </option>
                    ))}
                  </AuraSelect>
                </label>
              </div>

              <div className="p-field-grid">
                <label className="p-field">
                  <span>重复</span>
                  <AuraSelect aria-label="重复"
                    className="md3-select p-input-sm"
                    value={editor.recurrence.freq}
                    onValueChange={(nextValue) =>
                      setEditor({
                        ...editor,
                        recurrence: {
                          ...editor.recurrence,
                          freq: nextValue as RecurrenceFreq,
                          interval: editor.recurrence.interval || 1,
                        },
                      })
                    }
                  >
                    {(Object.keys(RECURRENCE_LABELS) as RecurrenceFreq[]).map((f) => (
                      <option key={f} value={f}>
                        {RECURRENCE_LABELS[f]}
                      </option>
                    ))}
                  </AuraSelect>
                </label>
                <label className="p-field">
                  <span>提醒</span>
                  <AuraSelect aria-label="提醒"
                    className="md3-select p-input-sm"
                    value={editor.reminderMinutesBefore ?? ''}
                    onValueChange={(nextValue) =>
                      setEditor({
                        ...editor,
                        reminderMinutesBefore: nextValue === '' ? null : Number(nextValue),
                      })
                    }
                  >
                    {REMINDER_OPTIONS.map((opt) => (
                      <option key={String(opt.value)} value={opt.value ?? ''}>
                        {opt.label}
                      </option>
                    ))}
                  </AuraSelect>
                </label>
              </div>

              {editor.recurrence.freq === 'weekly' && (
                <div className="p-weekday-pick">
                  {weekdayHeaders.map((w) => {
                    const active = (editor.recurrence.byWeekday ?? []).includes(w.isoDay);
                    return (
                      <button
                        key={w.isoDay}
                        type="button"
                        data-active={active}
                        onClick={() => toggleWeekday(w.isoDay)}
                      >
                        {w.label}
                      </button>
                    );
                  })}
                </div>
              )}

              {editor.recurrence.freq !== 'none' && editor.recurrence.freq !== 'workdays' && (
                <div className="p-field-grid">
                  <label className="p-field">
                    <span>间隔</span>
                    <input
                      type="number"
                      min={1}
                      max={99}
                      className="md3-input p-input-sm"
                      value={editor.recurrence.interval || 1}
                      onChange={(e) =>
                        setEditor({
                          ...editor,
                          recurrence: {
                            ...editor.recurrence,
                            interval: Math.max(1, Number(e.target.value) || 1),
                          },
                        })
                      }
                    />
                  </label>
                  <div className="p-field">
                    <span>结束日期</span>
                    <PlannerDatePicker
                      variant="field"
                      placeholder="永不结束"
                      value={editor.recurrence.untilDate ?? ''}
                      onChange={(next) =>
                        setEditor({
                          ...editor,
                          recurrence: {
                            ...editor.recurrence,
                            endMode: next ? 'until' : 'never',
                            untilDate: next || undefined,
                          },
                        })
                      }
                      dark={dark}
                      material={material}
                      weekStartsOn={weekStartsOn}
                      ariaLabel="重复结束日期"
                    />
                  </div>
                </div>
              )}

              {editor.kind === 'event' && (
                <label className="p-field">
                  <span className="inline-flex items-center gap-1">
                    <MapPin size={12} /> 地点
                  </span>
                  <input
                    className="md3-input p-input-sm"
                    placeholder="添加地点"
                    value={editor.location}
                    onChange={(e) => setEditor({ ...editor, location: e.target.value })}
                  />
                </label>
              )}

              <div className="p-field">
                <span>子任务</span>
                <div className="p-subtask-list">
                  {editor.subtasks.map((st) => (
                    <div key={st.id} className="p-subtask-row">
                      <button
                        type="button"
                        onClick={() =>
                          setEditor({
                            ...editor,
                            subtasks: editor.subtasks.map((s) =>
                              s.id === st.id ? { ...s, done: !s.done } : s,
                            ),
                          })
                        }
                      >
                        {st.done ? <CircleCheck size={15} /> : <Circle size={15} />}
                      </button>
                      <span className={st.done ? 'line-through opacity-60' : ''}>{st.text}</span>
                      <button
                        type="button"
                        className="p-icon-btn"
                        aria-label="移除子任务"
                        onClick={() =>
                          setEditor({
                            ...editor,
                            subtasks: editor.subtasks.filter((s) => s.id !== st.id),
                          })
                        }
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                  <div className="p-subtask-add">
                    <input
                      ref={subtaskInputRef}
                      className="md3-input p-input-sm flex-1"
                      placeholder="添加子任务…"
                      value={subtaskDraft}
                      onChange={(e) => setSubtaskDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && subtaskDraft.trim()) {
                          e.preventDefault();
                          setEditor({
                            ...editor,
                            subtasks: [
                              ...editor.subtasks,
                              { id: makeId(), text: subtaskDraft.trim(), done: false },
                            ],
                          });
                          setSubtaskDraft('');
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="p-icon-btn"
                      aria-label="新增子任务"
                      onClick={() => {
                        if (!subtaskDraft.trim()) {
                          subtaskInputRef.current?.focus();
                          return;
                        }
                        setEditor({
                          ...editor,
                          subtasks: [
                            ...editor.subtasks,
                            { id: makeId(), text: subtaskDraft.trim(), done: false },
                          ],
                        });
                        setSubtaskDraft('');
                        subtaskInputRef.current?.focus();
                      }}
                    >
                      <Plus size={15} />
                    </button>
                  </div>
                </div>
              </div>

              <label className="p-field">
                <span>备注</span>
                <textarea
                  rows={2}
                  className="md3-input p-input-sm resize-none"
                  placeholder="补充说明…"
                  value={editor.notes}
                  onChange={(e) => setEditor({ ...editor, notes: e.target.value })}
                />
              </label>

              <div className="p-editor-actions">
                {!editor.isNew && (
                  <>
                    {editor.recurrence.freq !== 'none' && (
                      <button type="button" className="md3-btn md3-btn-text text-xs" onClick={() => deleteCurrent(true)}>
                        仅删当日
                      </button>
                    )}
                    <button
                      type="button"
                      className="md3-btn md3-btn-text text-xs text-rose-500"
                      onClick={() => deleteCurrent(false)}
                    >
                      <Trash2 size={14} />
                      <span>删除</span>
                    </button>
                  </>
                )}
                <button type="button" className="md3-btn md3-btn-filled ml-auto" onClick={saveEditor}>
                  <Check size={14} />
                  <span>保存</span>
                </button>
              </div>
              </ScrollArea>
            </>
          ) : (
            <>
              <div className="p-side-head">
                <div>
                  <strong>
                    {parseDateKey(selectedDate).getMonth() + 1} 月 {parseDateKey(selectedDate).getDate()} 日
                  </strong>
                  <span>
                    {selectedLunar.monthCn}
                    {selectedLunar.dayCn}
                    {selectedLunar.solarTerm ? ` · ${selectedLunar.solarTerm}` : ''}
                    {selectedLunar.lunarFestival ? ` · ${selectedLunar.lunarFestival}` : ''}
                    {selectedLunar.holiday ? ` · ${selectedLunar.holiday.name}` : ''}
                  </span>
                </div>
                <CalendarIcon size={16} className="opacity-65" />
              </div>

              <ScrollArea className={`flex-1 min-h-0 ${scrollTone}`} contentClassName="p-side-list" trackInset={4}>
                {selectedEntries.length === 0 ? (
                  <div className="p-empty">当天暂无安排</div>
                ) : (
                  selectedEntries.map((item) => {
                    const rawRec =
                      item.source === 'event'
                        ? data.events.find((e) => e.id === item.id)?.recurrence
                        : data.tasks.find((t) => t.id === item.id)?.recurrence;
                    return (
                      <div key={item.key} className="p-entry-row" data-done={item.done}>
                        <button
                          type="button"
                          className="p-check-btn"
                          aria-label={item.title}
                          onClick={() =>
                            void mutatePlanner((cur) =>
                              togglePlannerEntryDone(cur, item.source, item.id, item.occurrenceDate),
                            )
                          }
                        >
                          {item.done ? <CircleCheck size={16} /> : <Circle size={16} />}
                        </button>
                        <button type="button" className="p-entry-main" onClick={() => openEntryEditor(item)}>
                          <div className="p-entry-title">
                            <i className="p-dot" style={{ background: item.color }} />
                            <span>{item.title}</span>
                          </div>
                          <div className="p-entry-meta">
                            <em>{item.source === 'event' ? '日程' : '待办'}</em>
                            <span>{item.allDay ? '全天' : item.startTime}</span>
                            {rawRec && rawRec.freq !== 'none' && <span>· {formatRecurrenceSummary(rawRec)}</span>}
                            {item.subtasksTotal > 0 && (
                              <span>
                                · {item.subtasksDone}/{item.subtasksTotal}
                              </span>
                            )}
                          </div>
                        </button>
                      </div>
                    );
                  })
                )}
              </ScrollArea>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
