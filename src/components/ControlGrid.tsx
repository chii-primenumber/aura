import type { ReactNode } from 'react';
import { cardRows, isSlider, type ControlCard } from '../widgets/controlTiles';

export function ControlGrid({cards, cols, rows, style, children}: {
  cards: ControlCard[];
  cols: number;
  rows: number;
  style: string;
  children: (card: ControlCard, vertical: boolean) => ReactNode;
}) {
  const rails = style === 'pills' ? cards.filter(c => isSlider(c.id)) : [];
  const body = rails.length ? cards.filter(c => !isSlider(c.id)) : cards;
  const groups = cardRows(body, Math.max(1, cols - (rails.length ? 1 : 0)), rows);
  const railWidth = rails.reduce((sum, c) => sum + ({1: 30, 2: 42, 4: 56})[c.size], 0);
  const cell = (card: ControlCard, vertical: boolean) => (
    <div className="cc-cell" key={card.id} data-card={card.id}
      style={{flex: card.size + ' 1 22px'}}>
      {children(card, vertical)}
    </div>
  );
  return <div className="cc-grid" data-dense={groups.length >= rows * 2}>
    {body.length > 0 && <div className="cc-body">
      {groups.map(row => (
        <div key={row[0].id} className="cc-row"
          style={{flex: (1 + Math.max(...row.map(c => Math.sqrt(c.size))) * 0.45) + ' 1 0%'}}>
          {row.map(c => cell(c, false))}
        </div>
      ))}
    </div>}
    {rails.length > 0 && <div className="cc-row cc-rails"
      style={{width: body.length ? Math.min(54, railWidth / cols) + '%' : '100%'}}>
      {rails.map(c => cell(c, true))}
    </div>}
  </div>;
}
