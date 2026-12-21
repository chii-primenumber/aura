import React, { useLayoutEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { animateBubble, bubbleGeometry, reverseOpening, useBubbleFace } from '../motion/bubble';
import { panelTiming } from '../motion/tokens';
import type { AppSettings, DesktopWidget, UtilityConfig, WallpaperInfo } from '../types';
import { computeWidgetMetrics } from '../utils/layout';
import type { MailRoute } from '../MailWindowApp';
import type { CalendarViewMode } from './CalendarDetail';
import { UtilityFace } from './UtilityWidget';
import { WallpaperGlass } from './WallpaperGlass';
import { getExpressiveRadius, getExpressiveSurfaceTone } from '../utils/expressiveShape';

const LazyMailWindowApp = React.lazy(() =>
  import('../MailWindowApp').then((m) => ({ default: m.MailWindowApp }))
);
const LazyCalendarDetail = React.lazy(() =>
  import('./CalendarDetail').then((m) => ({ default: m.CalendarDetail }))
);
const LazyTodoDetail = React.lazy(() =>
  import('./TodoDetail').then((m) => ({ default: m.TodoDetail }))
);
const LazyUtilityEditor = React.lazy(() =>
  import('./UtilityEditor').then((m) => ({ default: m.UtilityEditor }))
);

interface Props {
  widget: DesktopWidget;
  mail?: MailRoute;
  calendarDate?: string;
  calendarView?: CalendarViewMode;
  settings: AppSettings;
  wallpaper: WallpaperInfo;
  onClose: () => void;
  onSave: (patch: Partial<UtilityConfig>) => void;
}

export function WidgetDetail({
  widget,
  mail,
  calendarDate,
  calendarView,
  settings,
  wallpaper,
  onClose,
  onSave,
}: Props) {
  const [plannerConflict, setPlannerConflict] = React.useState('');
  React.useEffect(() => {
    if (widget.kind !== 'calendar' && widget.kind !== 'todo') return;
    const report = (e: Event) => setPlannerConflict((e as CustomEvent<string>).detail);
    window.addEventListener('aura-planner-conflict', report);
    return () => window.removeEventListener('aura-planner-conflict', report);
  }, [widget.kind]);
  const shell = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const proxy = useRef<HTMLDivElement>(null);
  const close = useRef<() => void>(() => {});
  const closing = useRef(false);
  const finish = useRef(onClose);
  finish.current = onClose;
  const guard = useRef<(() => boolean) | null>(null);
  const { mounted, release, restore } = useBubbleFace();
  const full = settings.expandMode === 'hyperos';
  const { workAreaWidth: vw, workAreaHeight: vh } = wallpaper;
  const { width: w, height: h } = computeWidgetMetrics(widget, settings);
  const baseW = mail
    ? full ? 1216 : 1096
    : widget.kind === 'calendar'
      ? full ? 1020 : 920
      : widget.kind === 'todo'
        ? full ? 920 : 820
        : full ? 580 : 476;
  const baseH = mail
    ? full ? 790 : 688
    : widget.kind === 'calendar'
      ? full ? 700 : 620
      : widget.kind === 'todo'
        ? full ? 640 : 560
        : full ? 550 : 436;
  const width = Math.min(vw - 24, Math.max(baseW, w));
  const height = Math.min(vh - 24, Math.max(baseH, h));
  const left = Math.round((width - w) / 2), top = Math.round((height - h) / 2);
  const x = full ? Math.round((vw - width) / 2) : Math.max(12, Math.min(vw - width - 12, widget.x - left));
  const y = full ? Math.round((vh - height) / 2) : Math.max(12, Math.min(vh - height - 12, widget.y - top));
  const dx = widget.x - x - left, dy = widget.y - y - top;
  const radius = Math.min(settings.cardRadius, height / 2);
  const styleId = (widget.config as UtilityConfig | undefined)?.style;
  const corners = getExpressiveRadius(settings.material, widget.kind, styleId, radius, { cols: widget.cols, rows: widget.rows, width, height });
  const closedCorners = getExpressiveRadius(settings.material, widget.kind, styleId, Math.min(radius, h / 2), { cols: widget.cols, rows: widget.rows, width: w, height: h });
  const dark = settings.glassTheme === 'dark' || (settings.glassTheme === 'auto' && wallpaper.isDark);

  const geometry = bubbleGeometry({x,y,width,height}, {x:widget.x,y:widget.y,width:w,height:h}, closedCorners, corners);
  useLayoutEffect(() => {
    const surface = shell.current!, body = content.current!;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const play = (exit: boolean) => {
      if (!full) return animateBubble(surface, geometry, exit, proxy.current, body);
      const frames = [
        { transform: `translate3d(${dx * .12}px,${dy * .12}px,0) scale(.9)`, opacity: 0 },
        { transform: 'translate3d(0,0,0) scale(1)', opacity: 1 },
      ];
      return [surface.animate(exit ? frames.reverse() : frames, panelTiming(exit, reduced, false))];
    };
    let group = play(false);
    if (!full) release(group);
    let disposed = false;
    let timer = 0;
    const done = () => {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      finish.current();
    };
    close.current = () => {
      if (closing.current || guard.current?.() === false) return;
      closing.current = true;
      body.inert = true;
      if (!full) restore();
      if (!reverseOpening(group)) group = play(true);
      timer = window.setTimeout(done, 420);
      void Promise.allSettled(group.map(a => a.finished)).then(done);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLOptionElement) return;
      if (e.key !== 'Escape' || e.isComposing) return;
      if (document.querySelector('[data-planner-popover]')) return;
      e.stopImmediatePropagation();
      close.current();
    };
    window.addEventListener('keydown', escape, true);
    if (closing.current) done();
    return () => {
      disposed = true;
      clearTimeout(timer);
      group.forEach(a => a.cancel());
      window.removeEventListener('keydown', escape, true);
    };
  }, [dx, dy, full, width, height, w, h, corners, closedCorners, release, restore]);

  return (
    <motion.div data-overlay={mail ? 'MailDetail' : 'UtilityEditor'} className="fixed inset-0 z-[86]"
      exit={{ opacity: 0 }} transition={{ duration: .09 }}
      onClick={() => close.current()} onContextMenu={e => e.preventDefault()}>
      {full && <motion.div aria-hidden className="absolute inset-0 overflow-hidden md3-scrim"
        initial={{opacity:0,scale:1.04}} animate={{opacity:1,scale:1}} transition={{duration:.22}}>
        {wallpaper.url && <div className="absolute" style={{
          left:-wallpaper.workAreaX, top:-wallpaper.workAreaY, width:wallpaper.screenWidth, height:wallpaper.screenHeight,
          backgroundImage:`url("${wallpaper.url}")`, backgroundSize:'cover', backgroundPosition:'center',
          filter:`blur(${settings.blurAmount}px) saturate(1.32) brightness(.78)`, transform:'scale(1.06)',
        }} />}
      </motion.div>}
      {!full && <div data-bubble-shadow aria-hidden className="pointer-events-none absolute"
        style={{left:x,top:y,width,height,borderRadius:corners,boxShadow:settings.material === 'google'
          ? '0 20px 56px rgba(0,0,0,.24),0 6px 18px rgba(0,0,0,.12)'
          : '0 22px 56px #00000035,0 4px 16px #00000018'}} />}
      <div ref={shell} data-bubble-shell={full ? undefined : true} data-todo-detail={mail ? undefined : true} data-mail-detail={mail ? true : undefined} data-expand-mode={settings.expandMode} data-dark={dark} data-material={settings.material}
        onClick={e => e.stopPropagation()} className="absolute isolate overflow-hidden"
        style={{left:x,top:y,width,height,borderRadius:corners,boxShadow:full ? undefined : 'none'}}>
        <WallpaperGlass widget x={x} y={y} wallpaper={wallpaper} settings={settings}
          radius={radius} borderRadiusCss={corners} expressiveTone={getExpressiveSurfaceTone(widget.kind, styleId)} explicitWidth={width} explicitHeight={height}/>
        <div ref={proxy} aria-hidden inert className="pointer-events-none absolute opacity-0"
          style={{left:geometry.x,top:geometry.y,width:w,height:h}}>
          {!full && mounted && <UtilityFace widget={widget} wallpaper={wallpaper} settings={settings} hideGlass />}
        </div>
        <div ref={content} className="absolute inset-0">
          <React.Suspense fallback={null}>
            {mail ? (
              <LazyMailWindowApp embedded={{ route: mail, close: () => close.current(), guard, dark,
                zoom: Math.min(1, width / 1024, height / 620) }} />
            ) : widget.kind === 'calendar' ? (
              <LazyCalendarDetail
                initialDate={calendarDate}
                initialView={calendarView}
                dark={dark}
                material={settings.material}
                weekStartsOn={settings.weekStartsOn ?? 'monday'}
                onClose={() => close.current()}
              />
            ) : widget.kind === 'todo' ? (
              <LazyTodoDetail
                dark={dark}
                material={settings.material}
                weekStartsOn={settings.weekStartsOn ?? 'monday'}
                onClose={() => close.current()}
              />
            ) : (
              <LazyUtilityEditor widget={widget} dark={dark} onClose={() => close.current()}
                onSave={patch => { if (!closing.current) onSave(patch); }}/>
            )}
          </React.Suspense>
          {plannerConflict && <button className="md3-btn md3-btn-tonal absolute inset-x-5 bottom-4 z-50 p-3 text-xs"
            onClick={() => setPlannerConflict('')}>{plannerConflict}</button>}
        </div>
      </div>
    </motion.div>
  );
}
