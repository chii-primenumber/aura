import { useRef, useState } from 'react';
import {
  Bell, Files, Search, PanelsTopLeft, Activity, ArrowLeft, ArrowRight, Battery, BellOff, Bluetooth, ClipboardList, Lock, Mic,
  Moon, Music2, Plus, Scissors, Settings, Sun, SunMoon, Trash2, Volume2, VolumeX, Wifi,
} from 'lucide-react';
import { CARD_OPTIONS, isSlider, moveControlTile, newCard, type CardId, type ControlCard } from '../widgets/controlTiles';
import { ControlGrid } from './ControlGrid';
import { ScrollArea } from './ScrollArea';

const icons = {
  inbox: Bell, files: Files, search: Search, layouts: PanelsTopLeft, dnd: BellOff, wifi: Wifi, bluetooth: Bluetooth, mic: Mic, theme: SunMoon, mute: VolumeX, recycle: Trash2,
  taskmgr: Activity, clipboard: ClipboardList, screenshot: Scissors, lock: Lock, sleep: Moon,
  settings: Settings, brightness: Sun, volume: Volume2, media: Music2, battery: Battery,
};
const label = (id: CardId) => CARD_OPTIONS.find(t => t.id === id)!.label;

export function ControlLayoutEditor({cards, onChange, cols, rows, style}: {
  cards: ControlCard[];
  onChange: (next: ControlCard[]) => void;
  cols: number;
  rows: number;
  style: string;
}) {
  const [selected, select] = useState(cards[0].id);
  const [target, setTarget] = useState<CardId | null>(null);
  const start = useRef<{x: number; y: number; pointer: number} | null>(null);
  const card = cards.find(c => c.id === selected) ?? cards[0];
  const index = cards.indexOf(card);
  const available = CARD_OPTIONS.filter(t => !cards.some(c => c.id === t.id));
  const sameGroup = (id: CardId) => style !== 'pills' || isSlider(id) === isSlider(card.id);
  const group = cards.filter(c => sameGroup(c.id));
  const position = group.indexOf(card);
  const move = (delta: -1 | 1) => {
    const next = moveControlTile(group, position, delta);
    let i = 0;
    onChange(cards.map(c => sameGroup(c.id) ? next[i++] : c));
  };
  const clear = () => { start.current = null; setTarget(null); };
  const limit = Math.min(CARD_OPTIONS.length, cols * rows * 2);

  return <ScrollArea className="min-h-0 cc-editor-scroll" contentClassName="cc-editor" trackInset={5}>
    <div className="cc-preview" style={{aspectRatio: cols + ' / ' + rows}}>
      <ControlGrid cards={cards} cols={cols} rows={rows} style={style}>
        {({id}) => {
          const Icon = icons[id];
          return <button type="button" className="cc-example" aria-label={label(id)}
            aria-pressed={id === card.id} data-target={target === id}
            onClick={() => select(id)}
            onPointerDown={e => {
              if (e.button !== 0) return;
              select(id);
              start.current = {x:e.clientX, y:e.clientY, pointer:e.pointerId};
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={e => {
              const s = start.current;
              if (!s || s.pointer !== e.pointerId) return;
              if (Math.hypot(s.x-e.clientX,s.y-e.clientY) < 5) {
                setTarget(null);
                return;
              }
              const over = document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('.cc-preview [data-card]')?.dataset.card as CardId | undefined;
              setTarget(over && over !== id && sameGroup(over) ? over : null);
            }}
            onPointerUp={() => {
              if (target) {
                const next = cards.slice();
                next.splice(index,1);
                next.splice(cards.findIndex(c => c.id === target),0,card);
                onChange(next);
              }
              clear();
            }}
            onLostPointerCapture={clear} onPointerCancel={clear}>
            <Icon size={17}/><span>{label(id)}</span>
          </button>;
        }}
      </ControlGrid>
    </div>
    <div className="cc-selection">
      <strong>{label(card.id)}</strong>
      <button className="md3-icon-btn" aria-label="前移" disabled={position === 0} onClick={() => move(-1)}><ArrowLeft size={16}/></button>
      <button className="md3-icon-btn" aria-label="后移" disabled={position === group.length-1} onClick={() => move(1)}><ArrowRight size={16}/></button>
      <button className="md3-icon-btn" aria-label="移除磁贴" disabled={cards.length === 1} onClick={() => {
        onChange(cards.filter(c => c !== card));
        select((cards[index+1] ?? cards[index-1]).id);
      }}><Trash2 size={16}/></button>
    </div>
    <div className="cc-sizes" role="group" aria-label="磁贴大小">
      {([1,2,4] as const).map((size,i) => <button key={size} aria-pressed={size === card.size}
        onClick={() => onChange(cards.map(c => c === card ? {...c, size} : c))}>
        {['小','中','大'][i]}
      </button>)}
    </div>
    {available.length > 0 && <>
      <div className="flex items-center justify-between text-sm font-medium">
        添加磁贴<span className="md3-muted tabular-nums">{cards.length} / {limit}</span>
      </div>
      <div className="cc-options">{available.map(({id,label}) => {
        const Icon = icons[id];
        return <button key={id} disabled={cards.length >= limit} onClick={() => {
          onChange([...cards, newCard(id)]);
          select(id);
        }}><Icon size={15}/>{label}<Plus size={14}/></button>;
      })}</div>
    </>}
  </ScrollArea>;
}
