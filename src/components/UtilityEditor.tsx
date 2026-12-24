import React, { useEffect, useRef, useState } from 'react';
import { ScrollArea } from './ScrollArea';
import { motion } from 'motion/react';
import { Circle, CircleCheck, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import type { DesktopWidget, UtilityConfig, Task } from '../types';
import { getWidgetDefinition, getWidgetStyleId } from '../widgets/registry';
import { controlCards } from '../widgets/controlTiles';
import { ControlLayoutEditor } from './ControlLayoutEditor';


export function UtilityEditor({
  widget,
  dark = false,
  onSave,
  onClose,
}: {
  widget: DesktopWidget;
  dark?: boolean;
  onSave: (patch: Partial<UtilityConfig>) => void;
  onClose: () => void;
}) {
  const config = widget.config as UtilityConfig;
  const memo = widget.kind === 'memo';
  const isControls = widget.kind === 'controls';
  const [text, setText] = useState(config?.text ?? '');
  const [tasks, setTasks] = useState<Task[]>(config?.tasks ?? []);
  const style = getWidgetStyleId(widget);
  const [cards, setCards] = useState(() => controlCards(style, widget.cols, widget.rows, config));
  const [draft, setDraft] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (isControls) return;
    const timer = window.setTimeout(() => (memo ? area.current : input.current)?.focus(), 90);
    return () => clearTimeout(timer);
  }, [memo, isControls]);
  const update = (id: string, patch: Partial<Task>) =>
    setTasks((list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  const withDraft = () =>
    draft.trim() ? [...tasks, { id: crypto.randomUUID(), text: draft.trim(), done: false }] : tasks;
  const save = () => {
    onSave(
      isControls
        ? { controlLayout: cards }
        : memo
          ? { text }
          : { tasks: withDraft().filter((t) => t.text.trim()) },
    );
    onClose();
  };
  const todo = widget.kind === 'todo';
  const panel = (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={getWidgetDefinition(widget.kind).name}
        className={todo ? 'utility-editor todo-editor flex h-full flex-col gap-4 p-6'
          : 'utility-editor md3-dialog flex max-h-[84vh] w-[min(460px,94vw)] flex-col gap-4 p-6'}
        onKeyDown={(e) => {
          if (!e.nativeEvent.isComposing && e.key === 'Enter' && e.ctrlKey) {
            e.preventDefault();
            save();
          }
        }}
      >
        {todo ? <header className="flex items-center gap-3">
          <h2 className="text-xl font-semibold">待办</h2>
          <span className="text-sm tabular-nums opacity-75">{tasks.filter(t => t.done).length} / {tasks.length}</span>
          <button className="md3-icon-btn ml-auto" aria-label="关闭待办" onClick={onClose}><X size={18}/></button>
        </header> : <h2 className="text-xl font-semibold">{getWidgetDefinition(widget.kind).name}</h2>}
        {isControls ? (
          <ControlLayoutEditor cards={cards} onChange={setCards} cols={widget.cols} rows={widget.rows} style={style}/>
        ) : memo ? (
          <ScrollArea className="aura-text-editor h-60" contentClassName="min-h-full flex flex-col">
            <textarea
            ref={area}
            aria-label="备忘录正文"
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="resize-none leading-6"
            placeholder="写点什么…"
          />
          </ScrollArea>
        ) : (
          <>
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setTasks(withDraft());
                setDraft('');
                input.current?.focus();
              }}
            >
              <input
                ref={input}
                aria-label="新待办"
                placeholder="添加待办…"
                className="flex-1"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
              <button className="md3-btn md3-btn-filled" aria-label="添加任务">
                <Plus size={17} />
              </button>
            </form>
            <ScrollArea
              className={`min-h-0 flex-1 -mr-4 ${dark ? 'aura-scroll-glass-light-ink' : 'aura-scroll-glass-dark-ink'}`}
              contentClassName="flex flex-col gap-2 py-1 pr-4"
              trackInset={6}
            >
              {tasks.map((t) => (
                <div key={t.id} className="todo-row flex items-center gap-2">
                  <button
                    role="checkbox"
                    aria-label={t.text}
                    aria-checked={t.done}
                    onClick={() => update(t.id, { done: !t.done })}
                  >
                    {t.done ? <CircleCheck size={19} /> : <Circle size={19} />}
                  </button>
                  <input
                    className={'flex-1 ' + (t.done ? 'line-through opacity-65' : '')}
                    aria-label="任务内容"
                    value={t.text}
                    onChange={(e) => update(t.id, { text: e.target.value })}
                  />
                  <button
                    aria-label="删除任务"
                    className="md3-icon-btn"
                    onClick={() => setTasks(tasks.filter((item) => item.id !== t.id))}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
            </ScrollArea>
          </>
        )}
        <div className="flex items-center justify-end gap-2">
          {isControls && (
            <button
              type="button"
              className="md3-btn md3-btn-text mr-auto inline-flex items-center gap-1.5"
              onClick={() => setCards(controlCards(style, widget.cols, widget.rows))}
            >
              <RotateCcw size={15} />
              <span>恢复默认</span>
            </button>
          )}
          <button className="md3-btn md3-btn-text" onClick={onClose}>
            取消
          </button>
          <button className="md3-btn md3-btn-filled" onClick={save}>
            保存
          </button>
        </div>
      </div>
  );
  if (todo) return panel;
  return (
    <motion.div
      data-overlay="UtilityEditor"
      className="md3-scrim fixed inset-0 z-[86] grid place-items-center"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.14 }}
    >
      {panel}
    </motion.div>
  );
}
