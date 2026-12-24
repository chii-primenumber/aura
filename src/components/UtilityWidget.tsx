import { NotificationWidget, registerMailbox } from './NotificationCenter';
import { Files as SmartFiles, Search as SearchIcon, PanelsTopLeft } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import type { MotionValue } from 'motion/react';
import {
  Activity,
  ArrowLeftRight,
  Battery,
  BatteryCharging,
  Bell,
  BellOff,
  Bluetooth,
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleCheck,
  CalendarDays,
  List,
  ClipboardList,
  Cpu,
  Disc3,
  Flag,
  Gpu,
  HardDrive,
  ListChecks,
  Lock,
  Mail,
  MemoryStick,
  Mic,
  MicOff,
  Moon,
  Music2,
  Paperclip,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Scissors,
  Send,
  Settings,
  SkipBack,
  SkipForward,
  StickyNote,
  Sun,
  SunMoon,
  Thermometer,
  Trash2,
  Volume1,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { AppSettings, DesktopWidget, UtilityConfig, WallpaperInfo } from '../types';
import { computeWidgetMetrics } from '../utils/layout';
import { useSharedClock } from '../utils/useSharedClock';
import { formatDateKey, getLunarInfo, parseDateKey } from '../utils/lunar';
import {
  PRIORITY_META,
  createSamplePlannerData,
  getCalendarEntriesForRange,
  getUnifiedTodoEntries,
  getWeekdayHeaders,
  getWeekStartOffset,
  togglePlannerEntryDone,
} from '../utils/planner';
import { mutatePlanner, usePlannerData } from '../widgets/plannerStore';
import { getWidgetStyleId } from '../widgets/registry';
import { ControlGrid } from './ControlGrid';
import { controlCards, type ControlTileId } from '../widgets/controlTiles';
import { formatMailTime } from '../widgets/mailPresets';
import {
  UNIFIED_ACCOUNT_ID,
  exampleMailInbox,
  syncMailInbox,
  useMailAccounts,
  useMailInbox,
  type MailAccountPublic,
  type MailInboxSnapshot,
} from '../widgets/mailStore';
import { ScrollArea } from './ScrollArea';
import type { MailModalMode } from './MailModal';
import {
  control,
  controls,
  exampleControlCenter,
  exampleMetrics,
  exampleTrack,
  metrics,
  music,
  runControlAction,
  setControlLevel,
  seekTrack,
  useInterpolatedPosition,
  type ControlCenterState,
  type Metrics,
  type Track,
} from '../widgets/live';
import { WidgetFrame, type WidgetFrameProps } from './WidgetFrame';
import { WallpaperGlass } from './WallpaperGlass';
import { getExpressiveRadius, getExpressiveSurfaceTone } from '../utils/expressiveShape';
import './utility.css';

type Card = {
  hideGlass?: boolean;
  widget: DesktopWidget;
  settings: AppSettings;
  wallpaper: WallpaperInfo;
  sample?: boolean;
  dragX?: MotionValue<number>;
  dragY?: MotionValue<number>;
  onChange?: (patch: Partial<UtilityConfig>) => void;
  onEdit?: () => void;
  onMailOpen?: (mode: MailModalMode, uid?: number, accountId?: string) => void;
  onCalendarOpen?: (date?: string, view?: 'month' | 'week' | 'agenda') => void;
};
const WEEKDAY_BY_JS_DAY = [...'日一二三四五六'];
const SAMPLE_PLANNER = createSamplePlannerData();

function Calendar({
  style,
  cols,
  rows = 3,
  list,
  onSwitch,
  weekStartsOn = 'monday',
  sample,
  onOpen,
}: {
  style: string;
  cols: number;
  rows?: number;
  list: boolean;
  onSwitch: () => void;
  weekStartsOn?: AppSettings['weekStartsOn'];
  sample?: boolean;
  onOpen?: (date?: string, view?: 'month' | 'week' | 'agenda') => void;
}) {
  const now = useSharedClock(false);
  const livePlanner = usePlannerData();
  const planner = sample ? SAMPLE_PLANNER : livePlanner;
  const [offset, setOffset] = useState(0);
  const week = style === 'week';
  const today = now.getDate(),
    month = now.getMonth(),
    year = now.getFullYear();
  const todayKey = formatDateKey(now);
  const todayLunar = getLunarInfo(now);
  const headers = getWeekdayHeaders(weekStartsOn);
  const todayWeekdayChar = WEEKDAY_BY_JS_DAY[now.getDay()];

  const switchLabel = list ? '返回原日历' : '查看日程和待办截止日期';
  const switchButton = (
    <button type="button" className="u-cal-switch" aria-label={switchLabel} data-aura-tip={switchLabel}
      aria-pressed={list} onPointerDown={e => e.stopPropagation()}
      onClick={e => { e.stopPropagation(); onSwitch(); }}>
      {list ? <CalendarDays size={15} /> : <List size={16} />}
    </button>
  );
  const upcoming = React.useMemo(() => {
    if (!list) return null;
    const end = new Date(year, month, today + 30);
    const entries = getCalendarEntriesForRange(planner, todayKey, formatDateKey(end));
    const dates = Array.from(new Set([todayKey, ...Object.keys(entries)])).sort();
    return { entries, dates };
  }, [list, planner, todayKey, year, month, today]);
  if (upcoming) {
    const { entries, dates } = upcoming;
    const openDay = (e: React.MouseEvent, key: string) => {
      e.stopPropagation();
      if (!sample) onOpen?.(key, 'month');
    };
    return (
      <div className="u-cal-list">
        <div className="u-heading">
          <span>{month + 1}月</span>
          {switchButton}
        </div>
        <ScrollArea key={todayKey} className="min-w-0 flex-1" contentClassName="u-cal-groups" trackInset={2}>
          {dates.map(key => {
            const date = parseDateKey(key);
            const isToday = key === todayKey;
            return (
              <div className="u-cal-group" key={key}>
                <button className="u-cal-stamp" aria-current={isToday ? 'date' : undefined}
                  aria-label={key} onClick={e => openDay(e, key)}>
                  <small>{isToday ? '今天' : '周' + WEEKDAY_BY_JS_DAY[date.getDay()]}</small>
                  <b>{date.getMonth() !== month ? (date.getMonth() + 1) + '/' : ''}{date.getDate()}</b>
                </button>
                <div className="u-cal-lines">
                  {!entries[key] && <button className="u-cal-empty" onClick={e => openDay(e, key)}>暂无安排</button>}
                  {entries[key]?.map(item => {
                    const task = item.source === 'task';
                    const time = item.allDay ? '' : item.startTime ?? '';
                    const meta = task ? (time ? time + ' 截止' : '截止') : time;
                    return (
                      <button key={item.key} className="u-cal-line" data-done={item.done}
                        style={{ '--entry': item.color } as React.CSSProperties}
                        data-aura-tip={[item.title, meta, item.location].filter(Boolean).join(' · ')}
                        onClick={e => openDay(e, key)}>
                        {task && (item.done ? <CircleCheck size={12}/> : <Circle size={12}/>)}
                        <span>{item.title}</span>
                        {meta && <small>{meta}</small>}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </ScrollArea>
      </div>
    );
  }

  const agendaColumns = Math.max(1, Math.floor((cols * 92 - 100) / 208));
  const agendaRows = Math.max(1, 2 + (rows - 2) * 3);
  if (style === 'agenda' || (style === 'date' && cols >= 4 && rows >= 2)) {
    const weekdayIndex = getWeekStartOffset(now.getDay(), weekStartsOn);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const monthPct = Math.round((today / daysInMonth) * 100);
    const jan1 = new Date(year, 0, 1);
    const weekOfYear = Math.ceil((((now.getTime() - jan1.getTime()) / 86400000) + jan1.getDay() + 1) / 7);
    const weekStart = new Date(year, month, today - weekdayIndex);
    const weekEndKey = formatDateKey(new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 6));
    const entryMap = getCalendarEntriesForRange(planner, formatDateKey(weekStart), weekEndKey);
    const todayItems = entryMap[todayKey] ?? [];
    return (
      <div className="u-cal-agenda">
        <div className="u-cal-badge">
          {cols === 2 && switchButton}
          <span className="u-cal-badge-mon">{month + 1}月</span>
          <b data-shared={'date-'+todayKey} data-priority="2">{today}</b>
          <span className="u-cal-badge-wk">周{todayWeekdayChar}</span>
          <small className="u-cal-badge-lunar">{todayLunar.dayCn}</small>
        </div>
        <div className="u-cal-agenda-side">
          <div className="u-cal-agenda-top">
            <strong>{year}年{month + 1}月</strong>
            {cols >= 4 && <span className="u-cal-week-pill">第{weekOfYear}周</span>}
            {cols !== 2 && switchButton}
          </div>
          <div className="u-cal-mini-week">
            {Array.from({ length: 7 }, (_, i) => {
              const d = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + i);
              const dKey = formatDateKey(d);
              const isToday = dKey === todayKey;
              const hasItems = (entryMap[dKey]?.length ?? 0) > 0;
              return (
                <button
                  key={i}
                  type="button"
                  className="u-cal-mini-day"
                  data-today={isToday}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!sample) onOpen?.(dKey, 'month');
                  }}
                >
                  <span>{headers[i].label}</span>
                  <b data-shared={'date-'+dKey}>{d.getDate()}</b>
                  {hasItems && <i className="u-cal-mini-dot" />}
                </button>
              );
            })}
          </div>
          {todayItems.length > 0 ? (
            <div className="u-cal-today-list" style={{gridTemplateColumns:'repeat('+agendaColumns+',minmax(0,1fr))'}}>
              {todayItems.slice(0, agendaRows * agendaColumns).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className="u-cal-today-item"
                  data-done={item.done}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!sample) {
                      void mutatePlanner((cur) =>
                        togglePlannerEntryDone(cur, item.source, item.id, item.occurrenceDate),
                      );
                    }
                  }}
                >
                  <i style={{ background: item.color }} />
                  <span>{item.title}</span>
                  {item.startTime && <small>{item.startTime}</small>}
                </button>
              ))}
            </div>
          ) : (
            <div className="u-cal-progress">
              <div className="u-cal-progress-bar">
                <i style={{ width: `${monthPct}%` }} />
              </div>
              <span>{today}/{daysInMonth}</span>
            </div>
          )}
        </div>
      </div>
    );
  }
  if (style === 'date') {
    const todayMap = getCalendarEntriesForRange(planner, todayKey, todayKey);
    const todayCount = (todayMap[todayKey] ?? []).filter((x) => !x.done).length;
    return (
      <div className="u-date">
        {switchButton}
        <b data-shared={'date-'+todayKey} data-priority="2">{today}</b>
        <div>
          <span data-shared="month">
            {year} 年 {month + 1} 月
          </span>
          <strong>星期{todayWeekdayChar}</strong>
          <small className="u-date-lunar">
            {todayLunar.monthCn}{todayLunar.dayCn}
            {todayLunar.solarTerm ? ` · ${todayLunar.solarTerm}` : todayLunar.lunarFestival ? ` · ${todayLunar.lunarFestival}` : ''}
          </small>
          {todayCount > 0 && <em className="u-date-count">{todayCount} 项待办/日程</em>}
        </div>
      </div>
    );
  }
  const start = new Date(year, month + (week ? 0 : offset), week ? today + offset * 7 : 1);
  const leading = getWeekStartOffset(start.getDay(), weekStartsOn);
  const cells = week
    ? 7
    : 7 * Math.ceil((leading + new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate()) / 7);
  const firstCell = new Date(start.getFullYear(), start.getMonth(), start.getDate() - leading);
  const lastCell = new Date(start.getFullYear(), start.getMonth(), start.getDate() + cells - 1 - leading);
  const entryMap = getCalendarEntriesForRange(planner, formatDateKey(firstCell), formatDateKey(lastCell));
  const labelsPerDay = cols < 6 ? 0 : week ? Math.max(0, (rows - 2) * 3) :
    Math.max(0, Math.floor(((rows * 92 - 80) / (cells / 7) - 35) / 17));
  const weekFocusItems = week && rows >= 2 && !labelsPerDay
    ? Object.entries(entryMap).sort(([a], [b]) => a.localeCompare(b)).flatMap(([date, entries]) =>
      entries.map(item => ({item, date}))) : [];

  return (
    <div className="u-calendar">
      <div className="u-heading">
        <span>
          <span data-shared="month" data-priority="3">{start.getFullYear()} 年 {start.getMonth() + 1} 月</span>
          <small className="u-cal-head-lunar">{todayLunar.monthCn}</small>
        </span>
        <div className="u-nav" onPointerDown={(e) => e.stopPropagation()}>
          {switchButton}
          <button aria-label={week ? '上一周' : '上个月'} onClick={(e) => { e.stopPropagation(); setOffset((n) => n - 1); }}>
            <ChevronLeft size={15} />
          </button>
          <button aria-label="回到今天" onClick={(e) => { e.stopPropagation(); setOffset(0); }}>
            今
          </button>
          <button aria-label={week ? '下一周' : '下个月'} onClick={(e) => { e.stopPropagation(); setOffset((n) => n + 1); }}>
            <ChevronRight size={15} />
          </button>
        </div>
      </div>
      <div className="u-days">
        {headers.map((d) => (
          <span key={d.isoDay}>{d.label}</span>
        ))}
      </div>
      <div className="u-days u-dates" style={{ gridTemplateRows: 'repeat(' + cells / 7 + ',1fr)' }}>
        {Array.from({ length: cells }, (_, i) => {
          const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i - leading);
          const dateKey = formatDateKey(date);
          const lunar = getLunarInfo(date);
          const dayItems = entryMap[dateKey] ?? [];
          const active = dateKey === todayKey;
          return (
            <button
              key={i}
              type="button"
              aria-current={active ? 'date' : undefined}
              className={'u-day-cell' + (!week && date.getMonth() !== start.getMonth() ? ' outside' : '')}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                if (!sample) onOpen?.(dateKey, week ? 'week' : 'month');
              }}
            >
              <span className="u-day-num" data-shared={'date-'+dateKey} data-priority={active ? 2 : 0}>{date.getDate()}</span>
              {lunar.holiday && (
                <em className="u-day-holiday" data-kind={lunar.holiday.kind}>
                  {lunar.holiday.kind === 'rest' ? '休' : '班'}
                </em>
              )}
              {(week || rows >= 3) && (
                <small className="u-day-lunar" data-highlight={lunar.isHighlight}>
                  {lunar.displayLabel}
                </small>
              )}
              {labelsPerDay > 0 && dayItems.slice(0, labelsPerDay).map(item =>
                <em className="u-day-entry" key={item.key} style={{borderColor:item.color}}>
                  {item.startTime && item.startTime+' '}{item.title}
                </em>)}
              {dayItems.length > labelsPerDay && (
                <span className="u-day-dots">
                  {dayItems.slice(0, 3).map((it) => (
                    <i key={it.key} style={{ background: it.color, opacity: it.done ? 0.38 : 1 }} />
                  ))}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {week && rows >= 2 && weekFocusItems.length > 0 && (
        <div className="u-cal-today-list u-cal-week-items" style={{gridTemplateColumns:'repeat('+agendaColumns+',minmax(0,1fr))'}}>
          {weekFocusItems.slice(0, agendaRows * agendaColumns).map(({item,date}) => (
            <button
              key={date+item.key}
              type="button"
              className="u-cal-today-item"
              data-done={item.done}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                if (!sample) {
                  void mutatePlanner((cur) =>
                    togglePlannerEntryDone(cur, item.source, item.id, item.occurrenceDate),
                  );
                }
              }}
            >
              <i style={{ background: item.color }} />
              <span>{date.slice(5)} · {item.title}</span>
              {item.startTime && <small>{item.startTime}</small>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function PlayPauseMorphIcon({ playing, size = 16 }: { playing: boolean; size?: number }) {
  return (
    <span className="u-play-morph" data-playing={playing} aria-hidden>
      <Play size={size} className="u-icon-play" />
      <Pause size={size} className="u-icon-pause" />
    </span>
  );
}

function MusicProgress({ track, sample }: { track: Track | null; sample?: boolean }) {
  const posMs = useInterpolatedPosition(track, !sample && !!track?.playing);
  const duration = track?.durationMs ?? 0;
  if (duration <= 0) return null;
  const pct = Math.min(100, Math.max(0, (posMs / duration) * 100));
  const seekable = !sample && !!track?.canSeek;
  const time = (ms: number) => Math.floor(ms/60000) + ':' + String(Math.floor(ms/1000)%60).padStart(2,'0');
  return <>
    <div
      className="u-pill-prog"
      data-seekable={seekable}
      onPointerDown={(e) => {
        if (seekable) e.stopPropagation();
      }}
      onClick={(e) => {
        if (!seekable) return;
        e.stopPropagation();
        const rect = e.currentTarget.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
        void seekTrack(Math.round(ratio * duration));
      }}
    >
      <i style={{ transform: `translateX(${pct - 100}%)` }} />
    </div>
    <div className="u-song-time"><time>{time(posMs)}</time><time>{time(duration)}</time></div>
  </>;
}

function Player({
  track,
  style,
  sample,
}: {
  track: Track | null;
  style?: string;
  sample?: boolean;
}) {
  const pendingRef = useRef(false);
  const [navBusy, setNavBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [brokenCover, setBrokenCover] = useState<string | null>(null);
  const [optimisticPlaying, setOptimisticPlaying] = useState<boolean | null>(null);
  const [pulseCount, setPulseCount] = useState(0);
  const timerRef = useRef<number>(0);

  const actualPlaying = !!track?.playing;
  useEffect(() => {
    setOptimisticPlaying(null);
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = 0;
    }
  }, [actualPlaying, track?.title]);

  useEffect(() => () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
  }, []);

  const isPlaying = optimisticPlaying ?? actualPlaying;
  const cover = track?.cover && track.cover !== brokenCover ? track.cover : null;

  async function run(action: Parameters<typeof control>[0]) {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setFailed(false);
    if (action === 'toggle') {
      const next = !isPlaying;
      setOptimisticPlaying(next);
      setPulseCount((n) => n + 1);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setOptimisticPlaying(null);
        timerRef.current = 0;
      }, 1400);
    } else {
      setNavBusy(true);
    }
    try {
      await control(action);
    } catch {
      setOptimisticPlaying(null);
      setFailed(true);
    } finally {
      pendingRef.current = false;
      setNavBusy(false);
    }
  }

  if (style === 'pill') {
    return (
      <div className="u-player-pill">
        <div data-shared="cover" className="u-pill-art" data-playing={isPlaying} data-has-cover={!!cover}>
          {cover ? (
            <img src={cover} alt="" draggable={false} onError={() => setBrokenCover(cover)} />
          ) : track ? (
            <Disc3 />
          ) : (
            <Music2 />
          )}
        </div>
        <div className="u-pill-meta">
          <div className="u-song">
            <strong data-shared="song">{track ? track.title || '正在播放的媒体' : '暂无媒体'}</strong>
            <span>
              {failed
                ? '播放器未响应'
                : track?.artist || (track ? (isPlaying ? '播放中' : '已暂停') : '')}
            </span>
            <MusicProgress track={track} sample={sample} />
          </div>
          <div className="u-eq-wave" data-playing={isPlaying} aria-hidden>
            <i />
            <i />
            <i />
            <i />
            <i />
          </div>
        </div>
        <div className="u-controls u-pill-controls" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            aria-label="上一首"
            disabled={navBusy || !track?.previous}
            onClick={(e) => {
              e.stopPropagation();
              void run('previous');
            }}
          >
            <SkipBack />
          </button>
          <button
            type="button"
            className="u-play-btn"
            data-playing={isPlaying}
            aria-label={isPlaying ? '暂停' : '播放'}
            disabled={!track?.toggle}
            onClick={(e) => {
              e.stopPropagation();
              void run('toggle');
            }}
          >
            {pulseCount > 0 && <span key={pulseCount} className="u-play-ripple" aria-hidden />}
            <PlayPauseMorphIcon playing={isPlaying} size={17} />
          </button>
          <button
            type="button"
            aria-label="下一首"
            disabled={navBusy || !track?.next}
            onClick={(e) => {
              e.stopPropagation();
              void run('next');
            }}
          >
            <SkipForward />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="u-player">
      <div data-shared="cover" className="u-cover" data-playing={isPlaying} data-has-cover={!!cover}>
        {cover ? (
          <img src={cover} alt="" draggable={false} onError={() => setBrokenCover(cover)} />
        ) : track ? (
          <Disc3 />
        ) : (
          <Music2 />
        )}
      </div>
      <div className="u-song">
        <strong data-shared="song">{track ? track.title || '正在播放的媒体' : '暂无媒体'}</strong>
        <span>
          {failed
            ? '播放器未响应'
            : track?.artist || (track ? (isPlaying ? '播放中' : '已暂停') : '')}
        </span>
        <MusicProgress track={track} sample={sample} />
      </div>
      <div className="u-controls" onPointerDown={(e) => e.stopPropagation()}>
        <button
          type="button"
          aria-label="上一首"
          disabled={navBusy || !track?.previous}
          onClick={(e) => {
            e.stopPropagation();
            void run('previous');
          }}
        >
          <SkipBack />
        </button>
        <button
          type="button"
          className="u-play-btn"
          data-playing={isPlaying}
          aria-label={isPlaying ? '暂停' : '播放'}
          disabled={!track?.toggle}
          onClick={(e) => {
            e.stopPropagation();
            void run('toggle');
          }}
        >
          {pulseCount > 0 && <span key={pulseCount} className="u-play-ripple" aria-hidden />}
          <PlayPauseMorphIcon playing={isPlaying} size={16} />
        </button>
        <button
          type="button"
          aria-label="下一首"
          disabled={navBusy || !track?.next}
          onClick={(e) => {
            e.stopPropagation();
            void run('next');
          }}
        >
          <SkipForward />
        </button>
      </div>
    </div>
  );
}
function LivePlayer({ style }: { style?: string }) {
  return <Player track={music.useValue()} style={style} />;
}

const fields = [
  ['cpu', 'CPU', Cpu],
  ['gpu', 'GPU', Gpu],
  ['ram', 'RAM', MemoryStick],
  ['disk', 'C:', HardDrive],
] as const;
const RING_R = 25;
const RING_C = 2 * Math.PI * RING_R;
const percent = (v: number | null | undefined) => (v == null ? '—' : Math.round(v) + '%');
const temp = (v: number | null | undefined) => (v == null ? '—' : Math.round(v) + '°C');
const samples = Array.from({ length: 22 }, (_, i) => ({
  ...exampleMetrics,
  cpu: 28 + Math.sin(i * 1.25) * 14,
  gpu: 45 + Math.sin(i * 0.8) * 16,
  gpuTemp: 51 + i * 0.29 + Math.sin(i * 0.75) * 2,
  cpuTemp: 59 + i * 0.23 + Math.sin(i * 0.9) * 3,
}));
function Thermals({ history }: { history: Metrics[] }) {
  const latest = history.at(-1);
  const keys: (keyof Metrics)[] =
    latest?.cpuTemp != null ? ['cpuTemp', 'gpuTemp'] : ['zoneTemp', 'gpuTemp'];
  return (
    <div className="u-temps">
      {keys.map((key) => {
        const points = history.flatMap((m, i) =>
          m[key] == null ? [] : [{ x: (100 * i) / Math.max(history.length - 1, 1), t: m[key] }],
        );
        const high = Math.max(...points.map((p) => p.t));
        const name = key === 'zoneTemp' ? '系统热区' : key === 'gpuTemp' ? 'GPU' : 'CPU';
        return (
          <div key={key}>
            <div>
              <strong>
                {name} {temp(latest?.[key])}
              </strong>
              <span>峰值 {temp(points.length ? high : null)}</span>
            </div>
            <svg viewBox="0 0 100 25" preserveAspectRatio="none" aria-hidden>
              <polyline
                points={points.map((p) => p.x + ',' + (2 + Math.min(22, (high - p.t) * 1.3))).join(' ')}
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        );
      })}
    </div>
  );
}
function Monitor({ history, widget }: { history: Metrics[]; widget: DesktopWidget }) {
  const m = history.at(-1);
  const style = getWidgetStyleId(widget);
  const short = widget.rows === 1;
  const compact = widget.cols < 3,
    large = !short && !compact && (widget.rows >= 3 || widget.cols >= 6);
  const detailed = (widget.rows >= 4 && widget.cols >= 3) || (widget.rows >= 3 && widget.cols >= 7);
  const graph = style === 'graph' || (style === 'meters' && widget.cols >= 6 && widget.rows >= 2);
  const showThermal = !compact && !short;
  const capacity = (n: number | null | undefined, p: number | null | undefined) =>
    n && p != null ? ((n * p) / 100).toFixed(1) + ' / ' + Math.round(n) + ' GB' : '';
  const peakLabel = (key: 'cpu' | 'gpu') => {
    let peak: number | null = null;
    for (const point of history) {
      const value = point[key];
      if (value != null && (peak == null || value > peak)) peak = value;
    }
    return '峰值 ' + percent(peak);
  };
  const detailText = (key: (typeof fields)[number][0], value: number | null | undefined) =>
    key === 'cpu'
      ? detailed
        ? peakLabel(key)
        : 'CPU ' + temp(m?.cpuTemp)
      : key === 'gpu'
        ? detailed
          ? peakLabel(key)
          : 'GPU ' + temp(m?.gpuTemp)
        : capacity(key === 'ram' ? m?.ramTotal : m?.diskTotal, value);

  const thermalBar = showThermal && (
    <div className="u-thermal">
      {!detailed && <Thermometer size={14} />}
      {detailed && <span>最近 {history.length * 2} 秒</span>}
      {!large && m?.cpuTemp != null && <span>CPU {temp(m.cpuTemp)}</span>}
      {!large && <span>GPU {temp(m?.gpuTemp)}</span>}
      {m?.zoneTemp != null && (!detailed || m.cpuTemp != null) && (large || m.cpuTemp == null) && (
        <span>系统热区 {temp(m.zoneTemp)}</span>
      )}
      {(large || widget.cols >= 4) && m?.vram != null && (
        <span>
          显存 {m.vram.toFixed(1)} / {m.vramTotal?.toFixed(0)} GB
        </span>
      )}
    </div>
  );

  if (style === 'bento') {
    const cpu = Math.round(m?.cpu ?? 0);
    const gpu = Math.round(m?.gpu ?? 0);
    const ram = Math.round(m?.ram ?? 0);
    const disk = Math.round(m?.disk ?? 0);
    return (
      <div className="u-bento-mon">
        <div className="u-bento-bars">
          <div className="u-bento-col" data-tone="primary">
            <div className="u-bento-col-head">
              <span><Cpu size={13} /> CPU</span>
              <b>{percent(m?.cpu)}</b>
            </div>
            <div className="u-bento-pillar">
              <i style={{ height: `${Math.min(100, Math.max(4, cpu))}%` }} />
            </div>
            <small>{temp(m?.cpuTemp ?? m?.zoneTemp)}</small>
          </div>
          <div className="u-bento-col" data-tone="tertiary">
            <div className="u-bento-col-head">
              <span><Gpu size={13} /> GPU</span>
              <b>{percent(m?.gpu)}</b>
            </div>
            <div className="u-bento-pillar">
              <i style={{ height: `${Math.min(100, Math.max(4, gpu))}%` }} />
            </div>
            <small>{temp(m?.gpuTemp)}</small>
          </div>
        </div>
        <div className="u-bento-stack">
          {detailed && <Thermals history={history}/>}
          <div className="u-bento-pill">
            <div className="u-bento-pill-row">
              <span><MemoryStick size={13} /> RAM</span>
              <b>{percent(m?.ram)}</b>
            </div>
            <div className="u-track"><i style={{ width: `${ram}%` }} /></div>
            {m?.ramTotal != null && <small>{capacity(m.ramTotal, m.ram)}</small>}
          </div>
          <div className="u-bento-pill">
            <div className="u-bento-pill-row">
              <span><HardDrive size={13} /> C:</span>
              <b>{percent(m?.disk)}</b>
            </div>
            <div className="u-track"><i style={{ width: `${disk}%` }} /></div>
            {m?.diskTotal != null && <small>{capacity(m.diskTotal, m.disk)}</small>}
          </div>
          {large && m?.vram != null && (
            <div className="u-bento-pill u-bento-pill-inline">
              <span><Thermometer size={13} /> 显存</span>
              <b>{m.vram.toFixed(1)}/{m.vramTotal?.toFixed(0)}G</b>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (style === 'rings') {
    return (
      <div className="u-monitor">
        <div className="u-rings-grid">
          {fields.map(([key, label, Icon]) => {
            const value = m?.[key];
            const pct = value == null ? 0 : Math.round(Math.min(100, Math.max(0, value)));
            return (
              <div key={key} className="u-ring-tile">
                <div className="u-gauge">
                  <svg viewBox="0 0 64 64" aria-hidden>
                    <circle className="u-gauge-track" cx="32" cy="32" r={RING_R} />
                    <circle
                      className="u-gauge-fill"
                      cx="32"
                      cy="32"
                      r={RING_R}
                      strokeDasharray={RING_C}
                      strokeDashoffset={RING_C * (1 - pct / 100)}
                    />
                  </svg>
                  <b>{value == null ? '—' : pct}</b>
                </div>
                <div className="u-ring-meta">
                  <span>
                    <Icon size={12} />
                    <em>{label}</em>
                  </span>
                  {large && <small>{detailText(key, value)}</small>}
                </div>
              </div>
            );
          })}
        </div>
        {detailed && <Thermals history={history} />}
        {thermalBar}
      </div>
    );
  }

  if (style === 'icons') {
    return (
      <div className="u-monitor">
        <div className="u-icon-grid">
          {fields.map(([key, label, Icon]) => {
            const value = m?.[key];
            const pct = value == null ? 0 : Math.round(Math.min(100, Math.max(0, value)));
            return (
              <div key={key} className="u-icon-tile">
                <div className="u-icon-head">
                  <span className="u-res-badge" aria-hidden>
                    <Icon size={short ? 13 : 15} />
                  </span>
                  <div className="u-icon-copy">
                    <span className="u-icon-label">{label}</span>
                    <b>{percent(value)}</b>
                  </div>
                </div>
                <div className="u-res-bar">
                  <i style={{ width: pct + '%' }} />
                </div>
                {large && <small>{detailText(key, value)}</small>}
              </div>
            );
          })}
        </div>
        {detailed && <Thermals history={history} />}
        {thermalBar}
      </div>
    );
  }

  return (
    <div className="u-monitor">
      <div className="u-meters">
        {fields.map(([key, label]) => {
          const value = m?.[key];
          const points = !graph ? [] : history.flatMap((v, i) =>
            v[key] == null
              ? []
              : [(i * 100) / Math.max(1, history.length - 1) + ',' + (32 - v[key] * 0.3)],
          );
          return (
            <div key={key} className="u-meter">
              <div>
                <span>{label}</span>
                <b>{percent(value)}</b>
              </div>
              {graph ? (
                <svg viewBox="0 0 100 34" preserveAspectRatio="none" aria-hidden>
                  <polyline
                    points={
                      points.length === 1
                        ? '0,' + points[0].split(',')[1] + ' 100,' + points[0].split(',')[1]
                        : points.join(' ')
                    }
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
              ) : (
                <div className="u-track">
                  <i style={{ width: value == null ? 0 : Math.round(value) + '%' }} />
                </div>
              )}
              {large && <small>{detailText(key, value)}</small>}
            </div>
          );
        })}
      </div>
      {detailed && <Thermals history={history} />}
      {thermalBar}
    </div>
  );
}
function LiveMonitor({ widget }: { widget: DesktopWidget }) {
  return <Monitor widget={widget} history={metrics.useValue()} />;
}

function ControlSlider({
  label,
  value,
  muted,
  orientation,
  icon,
  onChange,
  onIconClick,
  disabled,
}: {
  label: string;
  value: number | null;
  muted?: boolean;
  orientation: 'horizontal' | 'vertical';
  icon: React.ReactNode;
  onChange: (next: number) => Promise<void>;
  onIconClick?: () => void;
  disabled?: boolean;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null);
  const lastEmitRef = useRef(0);
  const busy = useRef(false);
  const pending = useRef<number | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [draft, setDraft] = useState<number | null>(null);
  const display = draft ?? (muted ? 0 : (value ?? 0));
  const isDisabled = disabled || value == null;

  // Keep only the latest pending hardware write. A slow monitor must never
  // apply an earlier brightness after the release value.
  const send = async (next: number) => {
    pending.current = next;
    if (busy.current) return;
    busy.current = true;
    setWaiting(true);
    try {
      while (pending.current != null) {
        const target = pending.current;
        pending.current = null;
        try { await onChange(target); }
        catch (error) { console.warn('Control update failed', error); }
      }
    } finally {
      busy.current = false;
      setWaiting(false);
      if (pointer.current == null) void controls.refresh();
    }
  };
  useEffect(() => {
    if (draft == null || pointer.current != null || waiting) return;
    if (draft === value) {
      setDraft(null);
      return;
    }
    // Hardware may round to a supported step or reject the request.
    const timer = window.setTimeout(() => setDraft(null), 800);
    return () => window.clearTimeout(timer);
  }, [draft, value, waiting]);

  const valueFromPointer = (e: React.PointerEvent) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const ratio =
      orientation === 'vertical'
        ? 1 - (e.clientY - rect.top) / Math.max(1, rect.height)
        : (e.clientX - rect.left) / Math.max(1, rect.width);
    return Math.round(Math.min(100, Math.max(0, ratio * 100)));
  };

  const onPointerDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.button !== 0 || isDisabled) return;
    if (pointer.current != null || (e.target as Element).closest('button')) return;
    try {
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    } catch {}
    pointer.current = e.pointerId;
    const next = valueFromPointer(e);
    if (next != null) {
      setDraft(next);
      lastEmitRef.current = performance.now();
      void send(next);
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (pointer.current !== e.pointerId) return;
    e.stopPropagation();
    const next = valueFromPointer(e);
    if (next == null) return;
    setDraft(next);
    const now = performance.now();
    if (now - lastEmitRef.current >= 32) {
      lastEmitRef.current = now;
      void send(next);
    }
  };

  const finish = (e: React.PointerEvent) => {
    if (pointer.current !== e.pointerId) return;
    e.stopPropagation();
    pointer.current = null;
    const next = e.type === 'pointerup' ? valueFromPointer(e) : draft;
    setDraft(next);
    if (next != null) void send(next);
  };

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={isDisabled ? -1 : 0}
      aria-label={label}
      aria-orientation={orientation}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={display}
      aria-disabled={isDisabled || undefined}
      className="u-cc-slider"
      data-orientation={orientation}
      data-disabled={isDisabled}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onKeyDown={(e) => {
        if (isDisabled) return;
        const step = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 5 : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -5 : 0;
        if (step) {
          e.preventDefault();
          const next = Math.min(100, Math.max(0, display + step));
          setDraft(next);
          void send(next);
        }
      }}
    >
      <div
        className="u-cc-slider-fill"
        style={{transform: (orientation === 'vertical' ? 'scaleY(' : 'scaleX(') + display / 100 + ')'}}
      />
      <div className="u-cc-slider-fg" data-filled={display >= 18} data-full={display >= 85}>
        {onIconClick ? (
          <button
            type="button"
            className="u-cc-slider-icon"
            aria-label={muted ? '取消静音' : '静音'}
            disabled={isDisabled}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onIconClick();
            }}
          >
            {icon}
          </button>
        ) : (
          <span className="u-cc-slider-icon" aria-hidden>
            {icon}
          </span>
        )}
        <span className="u-cc-slider-val">{value == null ? '—' : `${display}%`}</span>
      </div>
    </div>
  );
}

function formatRecycleSize(bytes: number): string {
  if (bytes <= 0) return '空';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function ControlMediaStrip({ track, sample }: { track: Track | null; sample?: boolean }) {
  const pendingRef = useRef(false);
  const [navBusy, setNavBusy] = useState(false);
  const [brokenCover, setBrokenCover] = useState<string | null>(null);
  const [optimisticPlaying, setOptimisticPlaying] = useState<boolean | null>(null);
  const actualPlaying = !!track?.playing;
  useEffect(() => {
    setOptimisticPlaying(null);
  }, [actualPlaying, track?.title]);
  const isPlaying = optimisticPlaying ?? actualPlaying;
  const cover = track?.cover && track.cover !== brokenCover ? track.cover : null;
  const run = async (action: Parameters<typeof control>[0]) => {
    if (sample || pendingRef.current) return;
    pendingRef.current = true;
    if (action === 'toggle') {
      setOptimisticPlaying(!isPlaying);
    } else {
      setNavBusy(true);
    }
    try {
      await control(action);
    } catch {
      setOptimisticPlaying(null);
    } finally {
      pendingRef.current = false;
      setNavBusy(false);
    }
  };
  return (
    <div className="u-cc-media" onPointerDown={(e) => e.stopPropagation()}>
      <div className="u-cc-media-cover">
        {cover ? (
          <img src={cover} alt="" draggable={false} onError={() => setBrokenCover(cover)} />
        ) : track ? (
          <Disc3 size={16} />
        ) : (
          <Music2 size={16} />
        )}
      </div>
      <div className="u-cc-media-copy">
        <strong>{track ? track.title || '正在播放' : '暂无媒体'}</strong>
        <span>{track?.artist || (track ? (isPlaying ? '播放中' : '已暂停') : '')}</span>
      </div>
      <div className="u-cc-media-btns">
        <button
          type="button"
          aria-label="上一首"
          disabled={navBusy || !track?.previous}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            void run('previous');
          }}
        >
          <SkipBack size={14} />
        </button>
        <button
          type="button"
          aria-label={isPlaying ? '暂停' : '播放'}
          className="u-cc-media-play u-play-btn"
          data-playing={isPlaying}
          disabled={!track?.toggle}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            void run('toggle');
          }}
        >
          <PlayPauseMorphIcon playing={isPlaying} size={13} />
        </button>
        <button
          type="button"
          aria-label="下一首"
          disabled={navBusy || !track?.next}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            void run('next');
          }}
        >
          <SkipForward size={14} />
        </button>
      </div>
    </div>
  );
}

function LiveControlMediaStrip() {
  return <ControlMediaStrip track={music.useValue()} />;
}

interface TileDesc {
  id: ControlTileId;
  label: string;
  shortLabel?: string;
  stateText?: string;
  active: boolean;
  confirm?: boolean;
  stateful: boolean;
  disabled: boolean;
  icon: (size: number) => React.ReactNode;
  onClick: () => void;
}

function ControlCenter({
  state,
  widget,
  sample,
}: {
  state: ControlCenterState;
  widget: DesktopWidget;
  sample?: boolean;
}) {
  const style = getWidgetStyleId(widget);
  const { cols, rows } = widget;
  const cfg = widget.config as UtilityConfig | undefined;
  const cards = React.useMemo(() => {
    const layout = controlCards(style, cols, rows, cfg);
    return state.battery == null && !cfg?.controlLayout ? layout.filter(c => c.id !== 'battery') : layout;
  }, [style, cols, rows, cfg, state.battery == null]);
  const [confirmRecycle, setConfirmRecycle] = useState(false);

  useEffect(() => {
    if (!confirmRecycle) return;
    const timer = window.setTimeout(() => setConfirmRecycle(false), 3000);
    return () => window.clearTimeout(timer);
  }, [confirmRecycle]);

  useEffect(() => {
    if (state.recycleItems === 0 && confirmRecycle) setConfirmRecycle(false);
  }, [state.recycleItems, confirmRecycle]);

  const volIcon = (size = 16) =>
    state.muted || state.volume === 0 ? (
      <VolumeX size={size} />
    ) : (state.volume ?? 0) < 45 ? (
      <Volume1 size={size} />
    ) : (
      <Volume2 size={size} />
    );
  const fire = (action: Parameters<typeof runControlAction>[0], value?: number) => {
    if (sample) return;
    void runControlAction(action, value);
  };

  const handleRecycleClick = () => {
    if (state.recycleItems === 0) {
      setConfirmRecycle(false);
      fire('open_recycle_bin');
      return;
    }
    if (!confirmRecycle) {
      setConfirmRecycle(true);
      return;
    }
    setConfirmRecycle(false);
    fire('empty_recycle_bin');
  };

  const tileMap: Record<ControlTileId, TileDesc> = {
    dnd: {
      id: 'dnd',
      label: '请勿打扰',
      shortLabel: '勿扰',
      stateText: state.doNotDisturb == null ? '通知设置' : state.doNotDisturb ? '已开启' : '已关闭',
      active: !!state.doNotDisturb,
      stateful: state.doNotDisturb != null,
      disabled: false,
      icon: sz => <BellOff size={sz}/>,
      onClick: () => fire('toggle_dnd'),
    },
    wifi: {
      id: 'wifi',
      label: 'Wi-Fi',
      stateText: state.wifi == null ? '不可用' : state.wifi ? '已开启' : '已关闭',
      active: !!state.wifi,
      stateful: true,
      disabled: state.wifi == null,
      icon: (sz) => (state.wifi === false ? <WifiOff size={sz} /> : <Wifi size={sz} />),
      onClick: () => fire('toggle_wifi'),
    },
    bluetooth: {
      id: 'bluetooth',
      label: '蓝牙',
      stateText: state.bluetooth == null ? '不可用' : state.bluetooth ? '已开启' : '已关闭',
      active: !!state.bluetooth,
      stateful: true,
      disabled: state.bluetooth == null,
      icon: (sz) => <Bluetooth size={sz} />,
      onClick: () => fire('toggle_bluetooth'),
    },
    mic: {
      id: 'mic',
      label: '麦克风',
      shortLabel: '麦',
      stateText: state.micMuted == null ? '不可用' : state.micMuted ? '已闭麦' : '开启中',
      active: state.micMuted === false,
      stateful: true,
      disabled: state.micMuted == null,
      icon: (sz) => (state.micMuted ? <MicOff size={sz} /> : <Mic size={sz} />),
      onClick: () => fire('toggle_mic'),
    },
    theme: {
      id: 'theme',
      label: '主题',
      stateText: state.darkTheme == null ? '不可用' : state.darkTheme ? '深色' : '浅色',
      active: !!state.darkTheme,
      stateful: true,
      disabled: state.darkTheme == null,
      icon: (sz) => <SunMoon size={sz} />,
      onClick: () => fire('toggle_theme'),
    },
    mute: {
      id: 'mute',
      label: state.muted ? '取消静音' : '静音',
      shortLabel: '静音',
      stateText: state.volume == null ? '不可用' : state.muted ? '已静音' : `${state.volume}%`,
      active: state.muted,
      stateful: true,
      disabled: state.volume == null,
      icon: (sz) => volIcon(sz),
      onClick: () => fire('toggle_mute'),
    },
    recycle: {
      id: 'recycle',
      label: confirmRecycle ? '确认清空' : '回收站',
      shortLabel: confirmRecycle ? '确认' : '回收站',
      stateText:
        state.recycleItems === 0
          ? '已清空'
          : `${state.recycleItems} 项 · ${formatRecycleSize(state.recycleBytes)}`,
      active: false,
      confirm: confirmRecycle,
      stateful: true,
      disabled: false,
      icon: (sz) => <Trash2 size={sz} />,
      onClick: handleRecycleClick,
    },
    files: {
      id: 'files', label: '智能文件管理', active: false, stateful: false, disabled: false,
      icon: sz => <SmartFiles size={sz}/>,
      onClick: () => window.dispatchEvent(new CustomEvent('aura-tool', {detail: {id: widget.id, tool: 'files'}})),
    },
    search: {
      id: 'search', label: '全局搜索', active: false, stateful: false, disabled: false,
      icon: sz => <SearchIcon size={sz}/>,
      onClick: () => window.dispatchEvent(new CustomEvent('aura-tool', {detail: {id: widget.id, tool: 'search'}})),
    },
    layouts: {
      id: 'layouts', label: '切换布局', active: false, stateful: false, disabled: false,
      icon: sz => <PanelsTopLeft size={sz}/>,
      onClick: () => window.dispatchEvent(new CustomEvent('aura-tool', {detail: {id: widget.id, tool: 'layouts'}})),
    },
    clipboard: {
      id: 'clipboard',
      label: '剪贴板',
      active: false,
      stateful: false,
      disabled: false,
      icon: (sz) => <ClipboardList size={sz} />,
      onClick: () => fire('clipboard'),
    },
    taskmgr: {
      id: 'taskmgr',
      label: '任务管理',
      shortLabel: '任务',
      active: false,
      stateful: false,
      disabled: false,
      icon: (sz) => <Activity size={sz} />,
      onClick: () => fire('task_manager'),
    },
    screenshot: {
      id: 'screenshot',
      label: '截图',
      active: false,
      stateful: false,
      disabled: false,
      icon: (sz) => <Scissors size={sz} />,
      onClick: () => fire('screenshot'),
    },
    lock: {
      id: 'lock',
      label: '锁屏',
      active: false,
      stateful: false,
      disabled: false,
      icon: (sz) => <Lock size={sz} />,
      onClick: () => fire('lock'),
    },
    sleep: {
      id: 'sleep',
      label: '休眠',
      active: false,
      stateful: false,
      disabled: false,
      icon: (sz) => <Moon size={sz} />,
      onClick: () => fire('sleep'),
    },
    settings: {
      id: 'settings',
      label: '设置',
      active: false,
      stateful: false,
      disabled: false,
      icon: (sz) => <Settings size={sz} />,
      onClick: () => fire('settings'),
    },
  };

  const adjust = (action: 'set_brightness' | 'set_volume', value: number) =>
    sample ? Promise.resolve() : setControlLevel(action, value);

  return (
    <ControlGrid cards={cards} cols={cols} rows={rows} style={style}>
      {({id}, vertical) => {
        const orientation = vertical ? 'vertical' : 'horizontal';
        if (id === 'brightness') return <ControlSlider label="亮度" value={state.brightness}
          orientation={orientation} icon={<Sun size={16}/>} onChange={v => adjust('set_brightness', v)}/>;
        if (id === 'volume') return <ControlSlider label="音量" value={state.volume} muted={state.muted}
          orientation={orientation} icon={volIcon()} onIconClick={() => fire('toggle_mute')}
          onChange={v => adjust('set_volume', v)}/>;
        if (id === 'media') return sample ? <ControlMediaStrip track={exampleTrack} sample/> : <LiveControlMediaStrip/>;
        if (id === 'battery') return <span className="u-cc-battery" aria-label="电量">
          {state.charging ? <BatteryCharging size={16}/> : <Battery size={16}/>}
          <span>{state.battery == null ? '—' : state.battery + '%'}</span>
        </span>;
        const t = tileMap[id];
        return <button type="button" className="u-cc-tile" data-active={t.active}
          data-confirm={t.confirm || undefined} aria-label={t.label}
          aria-pressed={t.stateful && id !== 'recycle' ? t.active : undefined}
          data-aura-tip={t.stateText ? t.label + ' · ' + t.stateText : t.label}
          disabled={t.disabled} onPointerDown={e => e.stopPropagation()}
          onClick={e => {e.stopPropagation(); t.onClick();}}>
          <span className="u-cc-badge">{t.icon(16)}</span>
          <span className="u-cc-copy">
            <strong>{t.label}</strong>
            {t.stateText && <small>{t.stateText}</small>}
          </span>
          <span className="cc-short">{t.shortLabel ?? t.label}</span>
        </button>;
      }}
    </ControlGrid>
  );
}

function LiveControlCenter({ widget }: { widget: DesktopWidget }) {
  return <ControlCenter widget={widget} state={controls.useValue()} />;
}

function MailCard({
  inbox,
  accounts,
  selectedAccountId,
  widget,
  sample,
  dark,
  expressive = false,
  onOpen,
  onSelectAccount,
}: {
  inbox: MailInboxSnapshot;
  accounts: MailAccountPublic[];
  selectedAccountId: string;
  widget: DesktopWidget;
  sample?: boolean;
  dark: boolean;
  expressive?: boolean;
  onOpen?: (mode: MailModalMode, uid?: number, accountId?: string) => void;
  onSelectAccount?: (accountId: string) => void;
}) {
  const style = getWidgetStyleId(widget);
  const { rows } = widget;
  const [syncing, setSyncing] = useState(false);

  const isUnified = selectedAccountId === UNIFIED_ACCOUNT_ID;
  const selectedAccount = !isUnified
    ? accounts.find((a) => a.id === selectedAccountId)
    : undefined;
  const showSourceBadge = isUnified && accounts.length >= 2;

  const handleRefresh = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (sample || syncing) return;
    setSyncing(true);
    try {
      await syncMailInbox(selectedAccountId);
    } finally {
      setSyncing(false);
    }
  };

  const handleCycleAccount = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (sample || accounts.length === 0 || !onSelectAccount) return;
    const order = [UNIFIED_ACCOUNT_ID, ...accounts.map((a) => a.id)];
    const idx = order.indexOf(selectedAccountId);
    const next = order[(idx + 1) % order.length];
    onSelectAccount(next);
  };

  const openAccountId = isUnified ? accounts[0]?.id : selectedAccountId;

  if (!inbox.configured && accounts.length === 0 && !sample) {
    return (
      <div className="u-mail u-mail-empty">
        <Mail size={rows === 1 ? 18 : 24} />
        {rows >= 2 && <strong>邮箱收件箱</strong>}
        <button
          type="button"
          className="u-mail-cta"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onOpen?.('setup');
          }}
        >
          配置邮箱
        </button>
      </div>
    );
  }

  if (style === 'badge' && rows < 3 && (rows === 1 || widget.cols < 5)) {
    const latest = inbox.messages.find((m) => !m.seen) ?? inbox.messages[0];
    return (
      <div
        className="u-mail u-mail-badge"
        role="button"
        tabIndex={0}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          if (sample) return;
          if (latest) onOpen?.('read', latest.uid, latest.accountId || openAccountId);
          else onOpen?.('setup', undefined, openAccountId);
        }}
      >
        <div className="u-mail-badge-top">
          <span className="u-mail-badge-icon">
            <Mail size={rows === 1 ? 15 : 18} />
            {inbox.realtime && <i className="u-mail-dot" aria-label="实时监听中" />}
          </span>
          <b>{inbox.unread}</b>
          <span className="u-mail-badge-lbl">
            {isUnified && accounts.length >= 2
              ? '未读'
              : selectedAccount?.displayName || selectedAccount?.email.split('@')[0] || '未读'}
          </span>
          <button
            type="button"
            aria-label="邮箱配置"
            className="u-mail-mini-btn"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onOpen?.('setup', undefined, openAccountId);
            }}
          >
            <Settings size={13} />
          </button>
        </div>
        {latest && (
          <div className="u-mail-badge-preview">
            <strong data-shared={`mail-${latest.accountId}-${latest.uid}`}>{latest.subject}</strong>
            <span>
              {showSourceBadge && latest.accountLabel
                ? `${latest.accountLabel} · ${latest.fromName}`
                : latest.fromName}
            </span>
          </div>
        )}
      </div>
    );
  }

  const showSnippet = (rows >= 3 && style !== 'compact') || (widget.cols >= 6 && rows >= 2);
  const isCards = style === 'cards';
  const avatarTone = (name: string) => {
    let hash = 0;
    for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
    return Math.abs(hash) % 3;
  };
  const headerLabel = isUnified
    ? accounts.length >= 2
      ? '全部收件箱'
      : accounts[0]?.displayName || accounts[0]?.email.split('@')[0] || '邮箱'
    : selectedAccount?.displayName ||
      selectedAccount?.email.split('@')[0] ||
      inbox.email.split('@')[0] ||
      '邮箱';

  return (
    <div className="u-mail">
      <div className="u-heading u-mail-head">
        <button
          type="button"
          className="u-mail-title u-mail-switcher"
          data-aura-tip="打开邮箱收件箱"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            if (!sample) onOpen?.('inbox', undefined, selectedAccountId);
          }}
        >
          {selectedAccount ? (
            <i
              className="u-mail-acc-dot"
              style={{ background: selectedAccount.color || '#2563eb' }}
              aria-hidden
            />
          ) : (
            <Mail size={15} />
          )}
          <span className="truncate">{headerLabel}</span>
          {inbox.realtime && <i className="u-mail-dot" data-aura-tip="实时推送已连接" />}
          {inbox.unread > 0 && <em className="u-mail-count">{inbox.unread}</em>}
        </button>
        <div className="u-mail-tools" onPointerDown={(e) => e.stopPropagation()}>
          {accounts.length >= 2 && (
            <button
              type="button"
              aria-label="切换收件箱"
              data-aura-tip="切换共用 / 独立收件箱"
              onClick={handleCycleAccount}
            >
              <ArrowLeftRight size={13} />
            </button>
          )}
          <button
            type="button"
            aria-label="写邮件"
            data-aura-tip="写邮件"
            onClick={(e) => {
              e.stopPropagation();
              if (!sample) onOpen?.('compose', undefined, openAccountId);
            }}
          >
            <Send size={13} />
          </button>
          <button
            type="button"
            aria-label="同步收件箱"
            data-aura-tip="同步"
            onClick={handleRefresh}
          >
            <RefreshCw size={13} className={syncing ? 'animate-spin' : ''} />
          </button>
          <button
            type="button"
            aria-label="邮箱配置"
            data-aura-tip="账号与设置"
            onClick={(e) => {
              e.stopPropagation();
              if (!sample) onOpen?.('setup', undefined, openAccountId);
            }}
          >
            <Settings size={13} />
          </button>
        </div>
      </div>

      {inbox.error && (
        <div className="u-mail-error" role="status">
          {inbox.error}
        </div>
      )}

      <div className="u-mail-list-wrap" onPointerDown={(e) => e.stopPropagation()}>
        <ScrollArea
          className={`u-mail-list ${expressive ? '' : dark ? 'aura-scroll-glass-light-ink' : 'aura-scroll-glass-dark-ink'}`}
          contentClassName="u-mail-list-inner"
          trackInset={4}
        >
          {inbox.messages.length === 0 ? (
            <div className="u-mail-none">{inbox.lastSyncTs ? '暂无邮件' : '正在同步…'}</div>
          ) : (
            inbox.messages.map((msg) => (
              <button
                key={`${msg.accountId}:${msg.uid}`}
                type="button"
                className="u-mail-row"
                data-unread={!msg.seen}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!sample) onOpen?.('read', msg.uid, msg.accountId || openAccountId);
                }}
              >
                <span className="u-mail-unread-dot" aria-hidden />
                {isCards && (
                  <span className="u-mail-avatar" data-tone={avatarTone(msg.fromName || '?')} aria-hidden>
                    {(msg.fromName || '?').trim().slice(0, 1).toUpperCase()}
                  </span>
                )}
                <div className="u-mail-row-body">
                  <div className="u-mail-row-top">
                    <strong className="u-mail-sender">
                      {showSourceBadge && msg.accountColor && (
                        <i
                          className="u-mail-acc-dot"
                          style={{ background: msg.accountColor }}
                          data-aura-tip={msg.accountLabel}
                          aria-hidden
                        />
                      )}
                      <span className="truncate">{msg.fromName}</span>
                    </strong>
                    <span className="u-mail-row-meta">
                      {msg.hasAttachments && <Paperclip size={10} />}
                      <time>{formatMailTime(msg.dateTs)}</time>
                    </span>
                  </div>
                  <div className="u-mail-subject" data-shared={`mail-${msg.accountId}-${msg.uid}`}>{msg.subject}</div>
                  {showSnippet && msg.snippet && (
                    <div className="u-mail-snippet">{msg.snippet}</div>
                  )}
                </div>
              </button>
            ))
          )}
        </ScrollArea>
      </div>
    </div>
  );
}

function LiveMailCard({
  widget,
  dark,
  expressive = false,
  onOpen,
  onSelectAccount,
}: {
  widget: DesktopWidget;
  dark: boolean;
  expressive?: boolean;
  onOpen?: (mode: MailModalMode, uid?: number, accountId?: string) => void;
  onSelectAccount?: (accountId: string) => void;
}) {
  const selectedAccountId = (widget.config as UtilityConfig)?.mailAccountId || UNIFIED_ACCOUNT_ID;
  const inbox = useMailInbox(selectedAccountId);
  const badge = getWidgetStyleId(widget) === 'badge' && widget.rows < 3 && (widget.rows === 1 || widget.cols < 5);
  useEffect(() => {
    const latest = inbox.messages.find(message => !message.seen) ?? inbox.messages[0];
    return registerMailbox(widget.id, badge && latest ? [latest] : inbox.messages);
  }, [widget.id, badge, inbox.messages]);
  const accounts = useMailAccounts();
  return (
    <MailCard
      inbox={inbox}
      accounts={accounts}
      selectedAccountId={selectedAccountId}
      widget={widget}
      dark={dark}
      expressive={expressive}
      onOpen={onOpen}
      onSelectAccount={onSelectAccount}
    />
  );
}

let activeInlineEditId: string | null = null;

function acquireInlineEdit(id: string): Promise<void> {
  activeInlineEditId = id;
  return Promise.resolve(window.aura?.setInlineEditActive?.(true)).catch(() => {});
}

function releaseInlineEdit(id: string): void {
  if (activeInlineEditId !== id) return;
  activeInlineEditId = null;
  void Promise.resolve(window.aura?.setInlineEditActive?.(false)).catch(() => {});
}

function MemoCard({
  widget,
  scrollTone,
  sample,
  onChange,
}: {
  widget: DesktopWidget;
  scrollTone: string;
  sample?: boolean;
  onChange?: (patch: Partial<UtilityConfig>) => void;
}) {
  const config = widget.config as UtilityConfig;
  const savedText = config?.text ?? '';
  const [draft, setDraft] = useState(savedText);
  const [editing, setEditing] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef(draft);
  const savedTextRef = useRef(savedText);
  const editingRef = useRef(false);
  const composingRef = useRef(false);
  const saveTimerRef = useRef<number>(0);
  const onChangeRef = useRef(onChange);

  savedTextRef.current = savedText;
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!editingRef.current && savedText !== draftRef.current) {
      draftRef.current = savedText;
      setDraft(savedText);
    }
  }, [savedText]);

  const commitNow = React.useCallback(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = 0;
    }
    if (draftRef.current !== savedTextRef.current) {
      savedTextRef.current = draftRef.current;
      onChangeRef.current?.({ text: draftRef.current });
    }
  }, []);

  const scheduleSave = React.useCallback(() => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = 0;
      commitNow();
    }, 220);
  }, [commitNow]);

  const keepBottomVisible = React.useCallback((el: HTMLTextAreaElement) => {
    if (el.selectionStart !== el.value.length || el.selectionEnd !== el.value.length) return;
    requestAnimationFrame(() => {
      const vp = wrapRef.current?.querySelector<HTMLElement>('.aura-scroll-viewport');
      if (!vp) return;
      const gap = vp.scrollHeight - vp.clientHeight - vp.scrollTop;
      if (gap > 0 && gap < 80) {
        vp.scrollTop = vp.scrollHeight - vp.clientHeight;
      }
    });
  }, []);

  const activateEditor = React.useCallback(
    (moveCaretToEnd: boolean) => {
      if (sample) return;
      editingRef.current = true;
      setEditing(true);
      const el = textareaRef.current;
      if (el && moveCaretToEnd) {
        const end = el.value.length;
        el.focus({ preventScroll: true });
        el.setSelectionRange(end, end);
        keepBottomVisible(el);
      }
      void acquireInlineEdit(widget.id).then(() => {
        if (!editingRef.current) return;
        const target = textareaRef.current;
        if (!target) return;
        if (document.activeElement !== target) {
          target.focus({ preventScroll: true });
        }
        if (moveCaretToEnd) {
          const end = target.value.length;
          target.setSelectionRange(end, end);
          keepBottomVisible(target);
        }
      });
    },
    [sample, widget.id, keepBottomVisible],
  );

  const finishEditing = React.useCallback(() => {
    commitNow();
    if (editingRef.current) {
      editingRef.current = false;
      setEditing(false);
    }
    if (document.activeElement === textareaRef.current) {
      textareaRef.current?.blur();
    }
    releaseInlineEdit(widget.id);
  }, [commitNow, widget.id]);

  useEffect(() => {
    if (!editing) return;
    const handleWindowBlur = () => {
      if (!editingRef.current) return;
      commitNow();
      editingRef.current = false;
      setEditing(false);
      textareaRef.current?.blur();
      releaseInlineEdit(widget.id);
    };
    window.addEventListener('blur', handleWindowBlur);
    return () => window.removeEventListener('blur', handleWindowBlur);
  }, [editing, commitNow, widget.id]);

  useEffect(() => {
    return () => {
      commitNow();
      if (editingRef.current) {
        editingRef.current = false;
        releaseInlineEdit(widget.id);
      }
    };
  }, [commitNow, widget.id]);

  const mirrorText = draft.endsWith('\n') ? `${draft}\u200b` : draft || ' ';

  return (
    <div className="u-memo" data-editing={editing ? 'true' : undefined}>
      <div className="u-heading">
        <span>
          <StickyNote size={16} />
          备忘录
        </span>
        <button
          type="button"
          className={editing ? 'u-memo-done-btn' : undefined}
          aria-label={editing ? '完成编辑' : '编辑备忘录'}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => {
            if (editing) e.preventDefault();
          }}
          onClick={(e) => {
            e.stopPropagation();
            if (editing) finishEditing();
            else activateEditor(true);
          }}
        >
          {editing ? <Check size={14} /> : <Pencil size={14} />}
        </button>
      </div>
      <div ref={wrapRef} className="u-text-wrap" onPointerDown={(e) => e.stopPropagation()}>
        {sample ? (
          <ScrollArea className={`u-text ${scrollTone}`} contentClassName="u-text-inner" trackInset={4}>
            {'周六下午\n带上相机和野餐垫'}
          </ScrollArea>
        ) : (
          <ScrollArea
            className={`u-text ${scrollTone}`}
            contentClassName="u-text-inner u-text-inner-editable"
            trackInset={4}
          >
            <div className="u-memo-mirror" aria-hidden="true">
              {mirrorText}
            </div>
            <textarea
              ref={textareaRef}
              className="u-memo-textarea"
              aria-label="备忘录正文"
              placeholder="写点什么…"
              spellCheck={false}
              value={draft}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                activateEditor(false);
              }}
              onFocus={() => {
                if (!editingRef.current) {
                  editingRef.current = true;
                  setEditing(true);
                  void acquireInlineEdit(widget.id);
                }
              }}
              onBlur={() => {
                commitNow();
                if (editingRef.current) {
                  editingRef.current = false;
                  setEditing(false);
                }
                releaseInlineEdit(widget.id);
              }}
              onCompositionStart={() => {
                composingRef.current = true;
              }}
              onCompositionEnd={(e) => {
                composingRef.current = false;
                const next = e.currentTarget.value;
                draftRef.current = next;
                setDraft(next);
                scheduleSave();
                keepBottomVisible(e.currentTarget);
              }}
              onChange={(e) => {
                const next = e.target.value;
                draftRef.current = next;
                setDraft(next);
                if (!composingRef.current) {
                  scheduleSave();
                }
                keepBottomVisible(e.target);
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.nativeEvent.isComposing || composingRef.current) return;
                if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
                  e.preventDefault();
                  finishEditing();
                }
              }}
            />
          </ScrollArea>
        )}
      </div>
    </div>
  );
}

function Paper({ widget, settings, onEdit, onChange, sample, dark }: Card & { dark: boolean }) {
  const config = widget.config as UtilityConfig;
  const livePlanner = usePlannerData();
  const planner = sample ? SAMPLE_PLANNER : livePlanner;
  const scrollTone =
    settings.material === 'google' ? '' : dark ? 'aura-scroll-glass-light-ink' : 'aura-scroll-glass-dark-ink';
  if (widget.kind === 'memo') {
    return <MemoCard widget={widget} scrollTone={scrollTone} sample={sample} onChange={onChange} />;
  }
  const todayStr = formatDateKey(new Date());
  const unified = getUnifiedTodoEntries(planner, {
    scope: 'all',
    categoryId: config?.todoFilter || 'all',
    sort: 'default',
    todayStr,
  });
  const done = unified.filter((t) => t.done).length;
  const pct = unified.length ? Math.round((done / unified.length) * 100) : 0;
  const isCards = config?.style === 'cards';
  return (
    <div className="u-todo">
      <div className="u-heading">
        <span>
          <ListChecks size={17} />
          <span data-shared="todo">待办</span>
        </span>
        <span className={isCards ? 'u-todo-badge-wrap' : undefined}>
          {isCards ? <em className="u-todo-pill-count">{unified.length - done} 待办</em> : `${done}/${unified.length}`}
          <button aria-label="编辑待办" onClick={onEdit}>
            <Plus size={17} />
          </button>
        </span>
      </div>
      {isCards && (
        <div className="u-todo-bar-wrap">
          <div className="u-todo-bar">
            <i style={{ width: `${pct}%` }} />
          </div>
          <span>{pct}%</span>
        </div>
      )}
      <div className="u-task-body">
        {config?.style === 'progress' && (
          <div
            className="u-ring"
            style={{ '--progress': (done / (unified.length || 1)) * 360 + 'deg' } as React.CSSProperties}
          >
            <b>{unified.length - done}</b>
            <small>未完成</small>
          </div>
        )}
        <div className="u-items-wrap" onPointerDown={(e) => e.stopPropagation()}>
          <ScrollArea className={`u-items ${scrollTone}`} contentClassName="u-items-inner" trackInset={4}>
            {!unified.length && <span className="opacity-60">添加待办…</span>}
            {unified.map((t) => {
              const overdue = !t.done && !!t.dueDate && t.dueDate < todayStr;
              const subDone = t.subtasks.filter((s) => s.done).length;
              return (
                <button
                  key={t.key}
                  role="checkbox"
                  aria-checked={t.done}
                  className="u-todo-item-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!sample) {
                      void mutatePlanner((cur) => togglePlannerEntryDone(cur, t.source, t.id));
                    }
                  }}
                >
                  {t.done ? <CircleCheck size={16} /> : <Circle size={16} />}
                  <span className="u-todo-item-copy">
                    <span className="u-todo-item-title">
                      <i className="u-cat-dot" style={{ background: t.color }} />
                      <em data-shared={'entry-'+t.key}>{t.title}</em>
                      {t.priority !== 'none' && (
                        <Flag
                          size={10}
                          style={{ color: PRIORITY_META[t.priority].color }}
                          fill={t.priority === 'high' ? PRIORITY_META.high.color : 'none'}
                        />
                      )}
                    </span>
                    {(t.dueDate || t.subtasks.length > 0 || t.reminderEnabled || t.source === 'event') && (
                      <small className="u-todo-item-meta" data-overdue={overdue}>
                        {t.source === 'event' && <span>日程</span>}
                        {t.dueDate && <span>{t.dueDate.slice(5)}</span>}
                        {t.reminderEnabled && <Bell size={9} />}
                        {t.subtasks.length > 0 && (
                          <span>
                            {subDone}/{t.subtasks.length}
                          </span>
                        )}
                      </small>
                    )}
                  </span>
                </button>
              );
            })}
          </ScrollArea>
        </div>
      </div>
    </div>
  );
}

export function UtilityFace(props: Card) {
  const { widget, settings, wallpaper, sample, dragX, dragY } = props;
  const { kind, cols, rows } = widget;
  const style = getWidgetStyleId(widget);
  const { width, height } = computeWidgetMetrics(widget, settings);
  const radius = Math.min(settings.cardRadius, height / 2);
  const expressive = settings.material === 'google';
  const corners = getExpressiveRadius(settings.material, kind, style, radius, {
    cols,
    rows,
    width,
    height,
  });
  const expressiveTone = getExpressiveSurfaceTone(kind, style);
  const dark = settings.glassTheme === 'dark' || (settings.glassTheme === 'auto' && wallpaper.isDark);
  const scale = Math.min(1, width / (cols * 93 - 12), height / (rows * 93 - 12));
  return (
    <div
      className="u-surface"
      style={{ borderRadius: corners }}
      data-kind={kind}
      data-dark={dark}
      data-style={style}
      data-short={rows === 1}
      data-small={cols === 2}
      data-wide={cols >= 4}
      data-tall={rows >= 3}
      data-roomy={cols >= 6}
      data-long={rows >= 4}
      data-solid={expressive}
    >
      {!props.hideGlass && <WallpaperGlass widget
        settings={settings}
        wallpaper={wallpaper}
        x={0}
        y={0}
        dragX={dragX}
        dragY={dragY}
        radius={radius}
        borderRadiusCss={corners}
        expressiveTone={expressiveTone}
        explicitWidth={width}
        explicitHeight={height}
        sample={sample}
      />}
      <div
        className="u-content"
        style={
          { zoom: scale, '--art-size': Math.min(280, Math.floor(width / scale * .36), Math.floor(height / scale - 36)) + 'px' } as React.CSSProperties
        }
        inert={sample}
      >
        {kind === 'calendar' ? (
          <Calendar
            list={!!(widget.config as UtilityConfig)?.calendarList}
            onSwitch={() => props.onChange?.({ calendarList: !(widget.config as UtilityConfig)?.calendarList })}
            style={style}
            rows={rows}
            cols={cols}
            weekStartsOn={settings.weekStartsOn ?? 'monday'}
            sample={sample}
            onOpen={props.onCalendarOpen}
          />
        ) : kind === 'music' ? (
          sample ? (
            <Player track={exampleTrack} style={style} sample />
          ) : (
            <LivePlayer style={style} />
          )
        ) : kind === 'resources' ? (
          sample ? (
            <Monitor widget={widget} history={samples} />
          ) : (
            <LiveMonitor widget={widget} />
          )
        ) : kind === 'notifications' ? (
          <NotificationWidget compact={cols === 2} unreadOnly={style === 'unread'} sample={sample} />
        ) : kind === 'controls' ? (
          sample ? (
            <ControlCenter widget={widget} state={exampleControlCenter} sample />
          ) : (
            <LiveControlCenter widget={widget} />
          )
        ) : kind === 'mail' ? (
          sample ? (
            <MailCard
              inbox={exampleMailInbox}
              accounts={[]}
              selectedAccountId={UNIFIED_ACCOUNT_ID}
              widget={widget}
              dark={dark}
              expressive={expressive}
              sample
            />
          ) : (
            <LiveMailCard
              widget={widget}
              dark={dark}
              expressive={expressive}
              onOpen={props.onMailOpen}
              onSelectAccount={(id) => props.onChange?.({ mailAccountId: id })}
            />
          )
        ) : (
          <Paper {...props} dark={dark} />
        )}
      </div>
    </div>
  );
}

// Keep a failed data provider or malformed card from taking down the whole desktop.
class CardBoundary extends React.Component<React.PropsWithChildren, {failed: boolean}> {
  state = { failed: false };
  static getDerivedStateFromError() { return {failed: true}; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <button className="md3-btn md3-btn-tonal h-full w-full" onClick={()=>this.setState({failed:false})}>
      重新加载小组件
    </button>;
  }
}

export interface UtilityWidgetProps extends WidgetFrameProps {
  onEdit: (widget: DesktopWidget) => void;
  onChange: (widgetId: string, patch: Partial<UtilityConfig>) => void;
  onMailOpen?: (widget: DesktopWidget, mode: MailModalMode, uid?: number, accountId?: string) => void;
  onCalendarOpen?: (widget: DesktopWidget, date?: string, view?: 'month' | 'week' | 'agenda') => void;
}

export const UtilityWidget: React.FC<UtilityWidgetProps> = React.memo((props) => {
  const { widget, settings, onEdit, onChange, onMailOpen, onCalendarOpen } = props;
  const openSurface =
    widget.kind === 'todo'
      ? () => onEdit(widget)
      : widget.kind === 'calendar'
        ? () => onCalendarOpen?.(widget)
        : null;
  const handleFaceEdit = React.useCallback(() => onEdit(widget), [onEdit, widget]);
  const handleFaceChange = React.useCallback(
    (patch: Partial<UtilityConfig>) => onChange(widget.id, patch),
    [onChange, widget.id],
  );
  const handleFaceMailOpen = React.useCallback(
    (mode: MailModalMode, uid?: number, accountId?: string) =>
      onMailOpen?.(widget, mode, uid, accountId),
    [onMailOpen, widget],
  );
  const handleFaceCalendarOpen = React.useCallback(
    (date?: string, view?: 'month' | 'week' | 'agenda') =>
      onCalendarOpen?.(widget, date, view),
    [onCalendarOpen, widget],
  );
  return (
    <WidgetFrame
      {...props}
      styleId={getWidgetStyleId(widget)}
      snapRadius={settings.cardRadius}
      onClick={
        openSurface
          ? (e) => {
              if (!(e.target as Element).closest('button, input')) openSurface();
            }
          : undefined
      }
    >
      {(dragX, dragY) => (
        <CardBoundary>
          <UtilityFace
            widget={widget}
            settings={settings}
            wallpaper={props.wallpaper}
            dragX={dragX}
            dragY={dragY}
            onEdit={handleFaceEdit}
            onChange={handleFaceChange}
            onMailOpen={onMailOpen ? handleFaceMailOpen : undefined}
            onCalendarOpen={onCalendarOpen ? handleFaceCalendarOpen : undefined}
          />
        </CardBoundary>
      )}
    </WidgetFrame>
  );
});
