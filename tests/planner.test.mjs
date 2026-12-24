import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const lunarSrc = readFileSync(new URL('../src/utils/lunar.ts', import.meta.url), 'utf8');
const lunarJs = ts.transpile(lunarSrc, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 });
const lunarUrl = 'data:text/javascript;base64,' + Buffer.from(lunarJs).toString('base64');

const plannerSrc = readFileSync(new URL('../src/utils/planner.ts', import.meta.url), 'utf8').replace(
  "from './lunar'",
  `from '${lunarUrl}'`,
);
const plannerJs = ts.transpile(plannerSrc, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 });
const {
  createDefaultPlannerData,
  expandRecurrenceOccurrences,
  getCalendarEntriesForRange,
  getUnifiedTodoEntries,
  getWeekdayHeaders,
  getWeekStartOffset,
  togglePlannerEntryDone,
  skipRecurrenceDate,
  deleteCategory,
  migrateLegacyTasks,
} = await import('data:text/javascript;base64,' + Buffer.from(plannerJs).toString('base64'));

test('recurrence expands daily, weekly, workdays, monthly clamping, and exceptions', () => {
  assert.deepEqual(
    expandRecurrenceOccurrences('2026-01-01', { freq: 'daily', interval: 2 }, '2026-01-01', '2026-01-06'),
    ['2026-01-01', '2026-01-03', '2026-01-05'],
  );
  assert.deepEqual(
    expandRecurrenceOccurrences('2026-12-18', { freq: 'workdays', interval: 1 }, '2026-12-18', '2026-12-22'),
    ['2026-12-18', '2026-12-21', '2026-12-22'],
  );
  // Monthly on Jan 31 clamps to Feb 28 in non-leap year 2026
  assert.deepEqual(
    expandRecurrenceOccurrences('2026-01-31', { freq: 'monthly', interval: 1 }, '2026-01-01', '2026-03-31'),
    ['2026-01-31', '2026-02-28', '2026-03-31'],
  );
  // Exceptions omit specific occurrence
  assert.deepEqual(
    expandRecurrenceOccurrences(
      '2026-01-01',
      { freq: 'daily', interval: 1, exceptions: ['2026-01-02'] },
      '2026-01-01',
      '2026-01-03',
    ),
    ['2026-01-01', '2026-01-03'],
  );
});

test('bidirectional calendar <-> todo sync reflects updates immediately', () => {
  let data = createDefaultPlannerData();
  data.tasks.push({
    id: 't1',
    title: '写报告',
    done: false,
    categoryId: 'work',
    priority: 'high',
    dueDate: '2026-12-20',
    subtasks: [{ id: 's1', text: '大纲', done: true }],
    showOnCalendar: true,
    createdAt: 1,
    updatedAt: 1,
  });
  data.events.push({
    id: 'e1',
    title: '评审会议',
    categoryId: 'work',
    startDate: '2026-12-20',
    startTime: '14:00',
    allDay: false,
    syncToTodo: true,
    priority: 'medium',
    done: false,
    createdAt: 2,
    updatedAt: 2,
  });

  const cal = getCalendarEntriesForRange(data, '2026-12-20', '2026-12-20')['2026-12-20'];
  assert.equal(cal.length, 2);

  const todos = getUnifiedTodoEntries(data, { scope: 'all', todayStr: '2026-12-20' });
  assert.equal(todos.length, 2);
  assert.equal(todos[0].id, 't1'); // high priority first

  // Toggle event completion from todo side -> reflected on calendar
  data = togglePlannerEntryDone(data, 'event', 'e1');
  const calAfter = getCalendarEntriesForRange(data, '2026-12-20', '2026-12-20')['2026-12-20'];
  assert.equal(calAfter.find((x) => x.id === 'e1').done, true);

  // Skip single occurrence
  data = skipRecurrenceDate(
    { ...data, tasks: [{ ...data.tasks[0], recurrence: { freq: 'daily', interval: 1 } }] },
    'task',
    't1',
    '2026-12-20',
  );
  assert.ok(data.tasks[0].recurrence.exceptions.includes('2026-12-20'));
});

test('category deletion reassigns items to inbox and legacy migration runs once', () => {
  let data = createDefaultPlannerData();
  data.categories.push({ id: 'custom', name: '旅行', color: '#0d9488' });
  data.tasks.push({
    id: 't2',
    title: '订机票',
    done: false,
    categoryId: 'custom',
    priority: 'none',
    subtasks: [],
    showOnCalendar: true,
    createdAt: 1,
    updatedAt: 1,
  });
  data = deleteCategory(data, 'custom');
  assert.equal(data.tasks[0].categoryId, 'inbox');

  data = migrateLegacyTasks(data, [{ id: 'old1', text: '旧任务', done: true }]);
  assert.equal(data.tasks.length, 2);
  assert.equal(data.migratedLegacy, true);
  // Running again is a no-op
  data = migrateLegacyTasks(data, [{ id: 'old2', text: '重复旧任务', done: false }]);
  assert.equal(data.tasks.length, 2);
});

test('weekday headers and week-start offsets support Monday and Sunday starts', () => {
  const mon = getWeekdayHeaders('monday');
  assert.deepEqual(
    mon.map((w) => w.label),
    ['一', '二', '三', '四', '五', '六', '日'],
  );
  assert.deepEqual(
    mon.map((w) => w.isWeekend),
    [false, false, false, false, false, true, true],
  );
  assert.equal(getWeekStartOffset(0, 'monday'), 6);
  assert.equal(getWeekStartOffset(1, 'monday'), 0);

  const sun = getWeekdayHeaders('sunday');
  assert.deepEqual(
    sun.map((w) => w.label),
    ['日', '一', '二', '三', '四', '五', '六'],
  );
  assert.deepEqual(
    sun.map((w) => w.isWeekend),
    [true, false, false, false, false, false, true],
  );
  assert.equal(getWeekStartOffset(0, 'sunday'), 0);
  assert.equal(getWeekStartOffset(1, 'sunday'), 1);
  assert.equal(getWeekStartOffset(6, 'sunday'), 6);
});

test('calendar includes yearly anniversaries and visible task deadlines across the new year', () => {
  const data = createDefaultPlannerData();
  data.events.push({id:'annual', title:'纪念日', startDate:'2020-01-02', allDay:true,
    recurrence:{freq:'yearly',interval:1}, categoryId:'life'});
  const task = {id:'due', title:'提交报告', dueDate:'2027-01-02', dueTime:'18:00',
    priority:'none', done:false, subtasks:[], categoryId:'work'};
  data.tasks.push(task, {...task, id:'hidden', showOnCalendar:false}, {...task,id:'undated',dueDate:undefined});
  const entries = getCalendarEntriesForRange(data, '2026-12-23', '2027-01-22');
  assert.deepEqual(entries['2027-01-02'].map(row => [row.id,row.startTime]), [['annual',undefined],['due','18:00']]);
});
