import { AuraSelect } from './AuraSelect';
import React, { useMemo, useRef, useState } from 'react';
import {
  Bell,
  Calendar as CalendarIcon,
  ChevronRight,
  Circle,
  CircleCheck,
  Flag,
  FolderPlus,
  Link2,
  Pencil,
  Plus,
  Repeat,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { ScrollArea } from './ScrollArea';
import { PlannerDatePicker } from './PlannerDatePicker';
import { PlannerTimePicker } from './PlannerTimePicker';
import { formatDateKey } from '../utils/lunar';
import {
  CATEGORY_COLOR_PRESETS,
  PRIORITY_META,
  RECURRENCE_LABELS,
  REMINDER_OPTIONS,
  deleteCategory,
  deleteEvent,
  deleteTask,
  formatRecurrenceSummary,
  getUnifiedTodoEntries,
  makeId,
  togglePlannerEntryDone,
  upsertCategory,
  upsertEvent,
  upsertTask,
  type PlannerEvent,
  type PlannerTask,
  type Priority,
  type RecurrenceFreq,
  type Subtask,
  type TodoEntry,
  type TodoScope,
  type TodoSort,
} from '../utils/planner';
import { mutatePlanner, usePlannerData } from '../widgets/plannerStore';
import type { MaterialId, WeekStartsOn } from '../types';
import './planner.css';

interface Props {
  dark: boolean;
  material?: MaterialId;
  weekStartsOn?: WeekStartsOn;
  onClose: () => void;
}

const SCOPES: Array<{ id: TodoScope; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'today', label: '今天' },
  { id: 'upcoming', label: '即将到期' },
  { id: 'overdue', label: '已逾期' },
  { id: 'high', label: '高优先级' },
  { id: 'completed', label: '已完成' },
];

export function TodoDetail({ dark, material, weekStartsOn = 'monday', onClose }: Props) {
  const data = usePlannerData();
  const todayStr = useMemo(() => formatDateKey(new Date()), []);
  const [scope, setScope] = useState<TodoScope>('all');
  const [categoryId, setCategoryId] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<TodoSort>('default');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});

  // Quick-add state
  const [draft, setDraft] = useState('');
  const [draftCat, setDraftCat] = useState<string>('inbox');
  const [draftPriority, setDraftPriority] = useState<Priority>('none');
  const [draftDate, setDraftDate] = useState<string>('');
  const [draftReminder, setDraftReminder] = useState<number | null>(null);

  // Category manager state
  const [addingCat, setAddingCat] = useState(false);
  const [catName, setCatName] = useState('');
  const [catColor, setCatColor] = useState(CATEGORY_COLOR_PRESETS[0]);
  const [subtaskDraft, setSubtaskDraft] = useState('');
  const quickInputRef = useRef<HTMLInputElement>(null);
  const subtaskInputRef = useRef<HTMLInputElement>(null);

  const entries = useMemo(
    () => getUnifiedTodoEntries(data, { scope, categoryId, query, sort, todayStr }),
    [data, scope, categoryId, query, sort, todayStr],
  );

  const scopeCounts = useMemo(() => {
    const out: Record<TodoScope, number> = {
      all: 0,
      today: 0,
      upcoming: 0,
      overdue: 0,
      high: 0,
      completed: 0,
    };
    for (const s of SCOPES) {
      out[s.id] = getUnifiedTodoEntries(data, { scope: s.id, todayStr }).length;
    }
    return out;
  }, [data, todayStr]);

  const selectedEntry: TodoEntry | null = useMemo(
    () => entries.find((e) => e.key === selectedKey) ?? null,
    [entries, selectedKey],
  );

  const handleQuickAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const title = draft.trim();
    if (!title) {
      quickInputRef.current?.focus();
      return;
    }
    const now = Date.now();
    const targetCat = categoryId !== 'all' ? categoryId : draftCat;
    const next: PlannerTask = {
      id: makeId(),
      title,
      done: false,
      categoryId: targetCat,
      priority: draftPriority,
      dueDate: draftDate || (scope === 'today' ? todayStr : undefined),
      allDay: true,
      reminderEnabled: draftReminder !== null,
      reminderMinutesBefore: draftReminder,
      subtasks: [],
      showOnCalendar: true,
      createdAt: now,
      updatedAt: now,
    };
    void mutatePlanner((cur) => upsertTask(cur, next));
    setDraft('');
    setSelectedKey(`task:${next.id}`);
  };

  const patchSelected = (patch: Partial<TodoEntry>) => {
    if (!selectedEntry) return;
    const now = Date.now();
    if (selectedEntry.source === 'task') {
      const existing = data.tasks.find((t) => t.id === selectedEntry.id);
      if (!existing) return;
      const next: PlannerTask = {
        ...existing,
        title: patch.title ?? existing.title,
        notes: patch.notes !== undefined ? patch.notes : existing.notes,
        done: patch.done ?? existing.done,
        categoryId: patch.categoryId ?? existing.categoryId,
        priority: patch.priority ?? existing.priority,
        dueDate: patch.dueDate !== undefined ? patch.dueDate || undefined : existing.dueDate,
        dueTime: patch.dueTime !== undefined ? patch.dueTime || undefined : existing.dueTime,
        endTime: patch.endTime !== undefined ? patch.endTime || undefined : existing.endTime,
        allDay: patch.allDay ?? existing.allDay,
        recurrence: patch.recurrence !== undefined ? patch.recurrence : existing.recurrence,
        reminderEnabled: patch.reminderEnabled ?? existing.reminderEnabled,
        reminderMinutesBefore:
          patch.reminderMinutesBefore !== undefined
            ? patch.reminderMinutesBefore
            : existing.reminderMinutesBefore,
        subtasks: patch.subtasks ?? existing.subtasks,
        showOnCalendar: patch.showOnCalendar ?? existing.showOnCalendar,
        updatedAt: now,
      };
      void mutatePlanner((cur) => upsertTask(cur, next));
    } else {
      const existing = data.events.find((ev) => ev.id === selectedEntry.id);
      if (!existing) return;
      const next: PlannerEvent = {
        ...existing,
        title: patch.title ?? existing.title,
        notes: patch.notes !== undefined ? patch.notes : existing.notes,
        done: patch.done ?? existing.done,
        categoryId: patch.categoryId ?? existing.categoryId,
        priority: patch.priority ?? existing.priority,
        startDate: patch.dueDate !== undefined ? patch.dueDate || existing.startDate : existing.startDate,
        startTime: patch.dueTime !== undefined ? patch.dueTime || undefined : existing.startTime,
        endTime: patch.endTime !== undefined ? patch.endTime || undefined : existing.endTime,
        allDay: patch.allDay ?? existing.allDay,
        recurrence: patch.recurrence !== undefined ? patch.recurrence : existing.recurrence,
        reminderEnabled: patch.reminderEnabled ?? existing.reminderEnabled,
        reminderMinutesBefore:
          patch.reminderMinutesBefore !== undefined
            ? patch.reminderMinutesBefore
            : existing.reminderMinutesBefore,
        subtasks: patch.subtasks ?? existing.subtasks,
        updatedAt: now,
      };
      void mutatePlanner((cur) => upsertEvent(cur, next));
    }
  };

  const toggleSubtasksExpanded = (key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleEntrySubtask = (entry: TodoEntry, subtaskId: string) => {
    const now = Date.now();
    const nextSubtasks = entry.subtasks.map((s) =>
      s.id === subtaskId ? { ...s, done: !s.done } : s,
    );
    if (entry.source === 'task') {
      const existing = data.tasks.find((t) => t.id === entry.id);
      if (!existing) return;
      void mutatePlanner((cur) =>
        upsertTask(cur, { ...existing, subtasks: nextSubtasks, updatedAt: now }),
      );
    } else {
      const existing = data.events.find((ev) => ev.id === entry.id);
      if (!existing) return;
      void mutatePlanner((cur) =>
        upsertEvent(cur, { ...existing, subtasks: nextSubtasks, updatedAt: now }),
      );
    }
  };

  const addSubtask = () => {
    if (!selectedEntry) return;
    const text = subtaskDraft.trim();
    if (!text) {
      subtaskInputRef.current?.focus();
      return;
    }
    const next: Subtask[] = [
      ...selectedEntry.subtasks,
      { id: makeId(), text, done: false },
    ];
    patchSelected({ subtasks: next });
    setSubtaskDraft('');
    subtaskInputRef.current?.focus();
  };

  const handleCreateCategory = (e: React.FormEvent) => {
    e.preventDefault();
    if (!catName.trim()) return;
    const cat = { id: makeId(), name: catName.trim(), color: catColor };
    void mutatePlanner((cur) => upsertCategory(cur, cat));
    setCatName('');
    setAddingCat(false);
    setCategoryId(cat.id);
  };

  const scrollTone = dark ? 'aura-scroll-glass-light-ink' : 'aura-scroll-glass-dark-ink';

  return (
    <div className="p-detail" data-dark={dark} role="dialog" aria-modal="true" aria-label="待办">
      <header className="p-header">
        <div className="p-header-left">
          <h2 data-shared="todo">待办</h2>
          <span className="p-lunar-tag">
            {entries.filter((e) => !e.done).length} 未完成 · 与日历同步
          </span>
        </div>
        <div className="p-header-right">
          <div className="p-search-box">
            <Search size={14} />
            <input
              placeholder="搜索…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <AuraSelect
            className="md3-select p-input-sm"
            aria-label="排序方式"
            value={sort}
            onValueChange={(nextValue) => setSort(nextValue as TodoSort)}
          >
            <option value="default">智能排序</option>
            <option value="priority">按优先级</option>
            <option value="dueDate">按截止日</option>
            <option value="createdAt">按创建时间</option>
          </AuraSelect>
          <button type="button" className="md3-icon-btn" aria-label="关闭待办" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
      </header>

      <div className="p-todo-body">
        <aside className="p-todo-nav">
          <div className="p-nav-section">
            {SCOPES.map((s) => (
              <button
                key={s.id}
                type="button"
                className="p-nav-item"
                data-active={scope === s.id && categoryId === 'all'}
                onClick={() => {
                  setScope(s.id);
                  setCategoryId('all');
                }}
              >
                <span>{s.label}</span>
                <em>{scopeCounts[s.id]}</em>
              </button>
            ))}
          </div>

          <div className="p-nav-divider" />

          <div className="p-nav-title-row">
            <span>分类</span>
            <button
              type="button"
              className="p-icon-btn"
              aria-label="新建分类"
              onClick={() => setAddingCat((v) => !v)}
            >
              <FolderPlus size={14} />
            </button>
          </div>

          {addingCat && (
            <form className="p-cat-form" onSubmit={handleCreateCategory}>
              <input
                autoFocus
                className="md3-input p-input-sm"
                placeholder="分类名称"
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
              />
              <div className="p-color-row">
                {CATEGORY_COLOR_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    data-active={catColor === c}
                    style={{ background: c }}
                    onClick={() => setCatColor(c)}
                  />
                ))}
              </div>
              <button type="submit" className="md3-btn md3-btn-filled p-action-btn justify-center">
                添加
              </button>
            </form>
          )}

          <ScrollArea className={`flex-1 min-h-0 ${scrollTone}`} contentClassName="p-nav-section" trackInset={3}>
            {data.categories.map((cat) => {
              const count =
                data.tasks.filter((t) => !t.done && t.categoryId === cat.id).length +
                data.events.filter((e) => e.syncToTodo && !e.done && e.categoryId === cat.id).length;
              return (
                <div key={cat.id} className="p-nav-item-wrap">
                  <button
                    type="button"
                    className="p-nav-item"
                    data-active={categoryId === cat.id}
                    onClick={() => {
                      setCategoryId(cat.id);
                      setScope('all');
                    }}
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <i className="p-dot" style={{ background: cat.color }} />
                      <span className="truncate">{cat.name}</span>
                    </span>
                    <em>{count}</em>
                  </button>
                  {!cat.builtin && (
                    <button
                      type="button"
                      className="p-cat-del"
                      aria-label={`删除分类 ${cat.name}`}
                      onClick={() => {
                        void mutatePlanner((cur) => deleteCategory(cur, cat.id));
                        if (categoryId === cat.id) setCategoryId('all');
                      }}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              );
            })}
          </ScrollArea>
        </aside>

        <section className="p-todo-main">
          <form className="p-quick-add" onSubmit={handleQuickAdd}>
            <div className="p-quick-row">
              <input
                ref={quickInputRef}
                className="md3-input flex-1"
                placeholder="添加待办…"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
              <button type="submit" className="md3-btn md3-btn-filled p-action-btn" aria-label="添加待办">
                <Plus size={16} />
              </button>
            </div>
            <div className="p-quick-meta">
              <AuraSelect aria-label="分类"
                className="md3-select p-chip-select"
                value={categoryId !== 'all' ? categoryId : draftCat}
                onValueChange={(nextValue) => setDraftCat(nextValue)}
              >
                {data.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </AuraSelect>
              <AuraSelect aria-label="优先级"
                className="md3-select p-chip-select"
                value={draftPriority}
                onValueChange={(nextValue) => setDraftPriority(nextValue as Priority)}
              >
                <option value="none">无优先级</option>
                <option value="low">低优先级</option>
                <option value="medium">中优先级</option>
                <option value="high">高优先级</option>
              </AuraSelect>
              <PlannerDatePicker
                variant="chip"
                placeholder="日期"
                value={draftDate}
                onChange={setDraftDate}
                dark={dark}
                material={material}
                weekStartsOn={weekStartsOn}
                ariaLabel="截止日期"
              />
              <AuraSelect aria-label="提醒"
                className="md3-select p-chip-select"
                value={draftReminder ?? ''}
                onValueChange={(nextValue) => setDraftReminder(nextValue === '' ? null : Number(nextValue))}
              >
                {REMINDER_OPTIONS.map((opt) => (
                  <option key={String(opt.value)} value={opt.value ?? ''}>
                    {opt.label}
                  </option>
                ))}
              </AuraSelect>
            </div>
          </form>

          <ScrollArea className={`p-todo-list-scroll flex-1 min-h-0 ${scrollTone}`} contentClassName="p-todo-list" trackInset={5}>
            {entries.length === 0 ? (
              <div className="p-empty">当前筛选下暂无待办</div>
            ) : (
              entries.map((item) => {
                const subDone = item.subtasks.filter((s) => s.done).length;
                const hasSubtasks = item.subtasks.length > 0;
                const isExpanded = hasSubtasks && !!expandedKeys[item.key];
                const overdue = !item.done && !!item.dueDate && item.dueDate < todayStr;
                return (
                  <div
                    key={item.key}
                    className="p-entry-card"
                    data-done={item.done}
                    data-selected={selectedKey === item.key}
                    data-expanded={isExpanded}
                  >
                    <div className="p-entry-card-head">
                      <button
                        type="button"
                        className="p-check-btn"
                        aria-label={item.title}
                        onClick={() =>
                          void mutatePlanner((cur) => togglePlannerEntryDone(cur, item.source, item.id))
                        }
                      >
                        {item.done ? <CircleCheck size={18} /> : <Circle size={18} />}
                      </button>
                      <button
                        type="button"
                        className="p-entry-main"
                        data-expandable={hasSubtasks}
                        aria-expanded={hasSubtasks ? isExpanded : undefined}
                        onClick={() => {
                          if (hasSubtasks) {
                            toggleSubtasksExpanded(item.key);
                          }
                        }}
                      >
                        <div className="p-entry-title">
                          <i className="p-dot" style={{ background: item.color }} />
                          <span data-shared={'entry-'+item.key}>{item.title}</span>
                          {item.priority !== 'none' && (
                            <Flag
                              size={12}
                              style={{ color: PRIORITY_META[item.priority].color }}
                              fill={item.priority === 'high' ? PRIORITY_META.high.color : 'none'}
                            />
                          )}
                          {item.source === 'event' && <em className="p-kind-badge">日程</em>}
                        </div>
                        <div className="p-entry-meta">
                          {item.dueDate && (
                            <span data-overdue={overdue}>
                              <CalendarIcon size={11} />
                              {item.dueDate}
                              {item.dueTime ? ` ${item.dueTime}` : ''}
                            </span>
                          )}
                          {item.isRecurring && (
                            <span>
                              <Repeat size={11} />
                              {formatRecurrenceSummary(item.recurrence)}
                            </span>
                          )}
                          {item.reminderEnabled && <Bell size={11} />}
                          {hasSubtasks && (
                            <span className="p-entry-subcount">
                              <ChevronRight size={11} className="p-entry-subcount-chev" data-open={isExpanded} />
                              子任务 {subDone}/{item.subtasks.length}
                            </span>
                          )}
                        </div>
                      </button>
                      <button
                        type="button"
                        className="p-icon-btn p-entry-edit-btn"
                        data-active={selectedKey === item.key}
                        aria-label="编辑条目"
                        data-aura-tip="编辑条目"
                        onClick={() =>
                          setSelectedKey((cur) => (cur === item.key ? null : item.key))
                        }
                      >
                        <Pencil size={13} />
                      </button>
                    </div>
                    {isExpanded && (
                      <div className="p-entry-subtasks">
                        {item.subtasks.map((st) => (
                          <button
                            key={st.id}
                            type="button"
                            className="p-entry-subtask-item"
                            data-done={st.done}
                            onClick={() => toggleEntrySubtask(item, st.id)}
                          >
                            {st.done ? <CircleCheck size={14} /> : <Circle size={14} />}
                            <span>{st.text}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </ScrollArea>
        </section>

        {selectedEntry && (
          <aside className="p-todo-inspector">
            <div className="p-editor-head">
              <em className="p-kind-badge">{selectedEntry.source === 'event' ? '来自日历' : '待办详情'}</em>
              <button
                type="button"
                className="p-icon-btn"
                aria-label="关闭详情"
                onClick={() => setSelectedKey(null)}
              >
                <X size={15} />
              </button>
            </div>
            <ScrollArea className={`p-editor-scroll flex-1 min-h-0 ${scrollTone}`} contentClassName="p-editor-form" trackInset={4}>

              <input
                className="md3-input"
                value={selectedEntry.title}
                onChange={(e) => patchSelected({ title: e.target.value })}
              />

              <div className="p-field-grid">
                <label className="p-field">
                  <span>分类</span>
                  <AuraSelect aria-label="分类"
                    className="md3-select p-input-sm"
                    value={selectedEntry.categoryId}
                    onValueChange={(nextValue) => patchSelected({ categoryId: nextValue })}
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
                    value={selectedEntry.priority}
                    onValueChange={(nextValue) => patchSelected({ priority: nextValue as Priority })}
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
                <div className="p-field">
                  <span>日期</span>
                  <PlannerDatePicker
                    variant="field"
                    placeholder="选择日期"
                    value={selectedEntry.dueDate ?? ''}
                    onChange={(next) => patchSelected({ dueDate: next })}
                    dark={dark}
                    material={material}
                    weekStartsOn={weekStartsOn}
                    ariaLabel="待办日期"
                  />
                </div>
                <div className="p-field">
                  <span>时间</span>
                  <PlannerTimePicker
                    value={selectedEntry.dueTime ?? ''}
                    onChange={(next) =>
                      patchSelected({ dueTime: next, allDay: !next })
                    }
                    dark={dark}
                    material={material}
                    ariaLabel="待办时间"
                  />
                </div>
              </div>

              <div className="p-field-grid">
                <label className="p-field">
                  <span>重复</span>
                  <AuraSelect aria-label="重复"
                    className="md3-select p-input-sm"
                    value={selectedEntry.recurrence?.freq ?? 'none'}
                    onValueChange={(nextValue) => {
                      const freq = nextValue as RecurrenceFreq;
                      patchSelected({
                        recurrence: freq === 'none' ? undefined : { freq, interval: 1 },
                      });
                    }}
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
                    value={selectedEntry.reminderEnabled ? (selectedEntry.reminderMinutesBefore ?? 15) : ''}
                    onValueChange={(nextValue) =>
                      patchSelected({
                        reminderEnabled: nextValue !== '',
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

              {selectedEntry.source === 'task' && (
                <label className="p-toggle-line">
                  <span className="inline-flex items-center gap-1.5">
                    <Link2 size={14} /> 在日历中显示
                  </span>
                  <input
                    type="checkbox"
                    checked={selectedEntry.showOnCalendar}
                    onChange={(e) => patchSelected({ showOnCalendar: e.target.checked })}
                  />
                </label>
              )}

              <div className="p-field">
                <span>子任务</span>
                <div className="p-subtask-list">
                  {selectedEntry.subtasks.map((st) => (
                    <div key={st.id} className="p-subtask-row">
                      <button
                        type="button"
                        onClick={() =>
                          patchSelected({
                            subtasks: selectedEntry.subtasks.map((s) =>
                              s.id === st.id ? { ...s, done: !s.done } : s,
                            ),
                          })
                        }
                      >
                        {st.done ? <CircleCheck size={15} /> : <Circle size={15} />}
                      </button>
                      <input
                        className={`p-subtask-input ${st.done ? 'line-through opacity-60' : ''}`}
                        value={st.text}
                        onChange={(e) =>
                          patchSelected({
                            subtasks: selectedEntry.subtasks.map((s) =>
                              s.id === st.id ? { ...s, text: e.target.value } : s,
                            ),
                          })
                        }
                      />
                      <button
                        type="button"
                        className="p-icon-btn"
                        aria-label="删除子任务"
                        onClick={() =>
                          patchSelected({
                            subtasks: selectedEntry.subtasks.filter((s) => s.id !== st.id),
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
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addSubtask();
                        }
                      }}
                    />
                    <button type="button" className="p-icon-btn" aria-label="新增子任务" onClick={addSubtask}>
                      <Plus size={15} />
                    </button>
                  </div>
                </div>
              </div>

              <label className="p-field">
                <span>备注</span>
                <textarea
                  rows={3}
                  className="md3-input p-input-sm resize-none"
                  placeholder="补充说明…"
                  value={selectedEntry.notes ?? ''}
                  onChange={(e) => patchSelected({ notes: e.target.value })}
                />
              </label>

              <div className="p-editor-actions">
                <button
                  type="button"
                  className="md3-btn md3-btn-text text-xs text-rose-500"
                  onClick={() => {
                    void mutatePlanner((cur) =>
                      selectedEntry.source === 'event'
                        ? deleteEvent(cur, selectedEntry.id)
                        : deleteTask(cur, selectedEntry.id),
                    );
                    setSelectedKey(null);
                  }}
                >
                  <Trash2 size={14} />
                  <span>删除</span>
                </button>
              </div>
            </ScrollArea>
          </aside>
        )}
      </div>
    </div>
  );
}
