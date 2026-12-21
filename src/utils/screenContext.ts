import { createContext, useContext, type PointerEvent } from 'react';
import type { DisplayPower } from './displayPower';
import type { Point } from './displays';

type ClientPoint = { clientX: number; clientY: number };
export type CardMove = Point & { kind: 'folder' | 'widget'; id: string };
export const MovePreviewContext = createContext<((move: CardMove | null) => void)>(() => {});
export const ScreenContext = createContext({
  power: undefined as DisplayPower | undefined,
  ratio: 1,
  point: (e: ClientPoint) => ({ x: e.clientX, y: e.clientY }),
  cross: (_e: PointerEvent, _item: Point & { id: string }, _start: ClientPoint,
          _size: { width: number; height: number }, _finish: boolean): boolean => false,
});
export const useScreen = () => useContext(ScreenContext);
