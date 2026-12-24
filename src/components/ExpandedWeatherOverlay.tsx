import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  CloudRain,
  Compass,
  Droplets,
  Eye,
  Gauge,
  LayoutGrid,
  MapPin,
  RefreshCw,
  Sparkles,
  Sun,
  Sunrise,
  Sunset,
  Thermometer,
  Wind,
  X,
} from 'lucide-react';
import {
  AppSettings,
  DesktopWidget,
  WallpaperInfo,
  WeatherClockConfig,
  WeatherExpandOrigin,
} from '../types';
import { computeWidgetMetrics } from '../utils/layout';
import {
  extractTimeHHMM,
  formatTemp,
  formatWindDirection,
  getBeaufortLabel,
  getHumidityComfort,
  getSolarProgress,
  getUvLevel,
  WeatherSnapshot,
} from '../utils/weather';
import { useSharedClock } from '../utils/useSharedClock';
import { useWeatherData } from '../utils/useWeatherData';
import { resolveWeatherClockStyleId } from '../widgets/registry';
import {
  getWeatherAtmospherePalette,
  WeatherAtmosphereLayer,
  WeatherIcon,
} from './WeatherArtwork';
import { WallpaperGlass } from './WallpaperGlass';
import { getStyleMorphRadius, WeatherClockFace } from './WeatherClockWidget';
import { HorizontalScrollArea, ScrollArea } from './ScrollArea';
import { useAuraTooltip } from './TooltipProvider';
import { getExpressiveRadius, getExpressiveSurfaceTone } from '../utils/expressiveShape';
import { animateBubble, bubbleGeometry, reverseOpening, useBubbleFace } from '../motion/bubble';
import { DURATIONS, EASINGS, SPRINGS } from '../motion/tokens';

interface ExpandedWeatherOverlayProps {
  widget: DesktopWidget;
  origin?: WeatherExpandOrigin | null;
  initialSnapshot?: WeatherSnapshot | null;
  settings: AppSettings;
  wallpaper: WallpaperInfo;
  refreshNonce: number;
  crossWindow?: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onOpenCityPicker: (widgetId: string) => void;
  onOpenStyleGallery: (widgetId: string) => void;
  onUpdateConfig: (widgetId: string, patch: Partial<WeatherClockConfig>) => void;
  onToggleExpandMode: () => void;
}

function buildHourlyCurvePath(
  temps: number[],
  colWidth: number,
  height: number,
  padY = 10
): { line: string; area: string; points: Array<{ x: number; y: number }> } {
  if (!temps.length) return { line: '', area: '', points: [] };
  const minT = Math.min(...temps);
  const maxT = Math.max(...temps);
  const span = Math.max(2, maxT - minT);
  const usableH = Math.max(10, height - padY * 2);

  const points = temps.map((t, i) => ({
    x: i * colWidth + colWidth / 2,
    y: padY + (1 - (t - minT) / span) * usableH,
  }));

  let line = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const cx = (prev.x + curr.x) / 2;
    line += ` C ${cx.toFixed(1)} ${prev.y.toFixed(1)}, ${cx.toFixed(1)} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
  }

  const last = points[points.length - 1];
  const area = `${line} L ${last.x.toFixed(1)} ${height} L ${points[0].x.toFixed(1)} ${height} Z`;
  return { line, area, points };
}

function HeaderSeconds() {
  const seconds = String(useSharedClock(true).getSeconds()).padStart(2, '0');
  return <span data-clock-seconds={seconds}>:{seconds}</span>;
}

export const ExpandedWeatherOverlay: React.FC<ExpandedWeatherOverlayProps> = ({
  widget,
  origin = null,
  initialSnapshot = null,
  settings,
  wallpaper,
  refreshNonce,
  crossWindow = false,
  onClose,
  onRefresh,
  onOpenCityPicker,
  onOpenStyleGallery,
  onUpdateConfig,
  onToggleExpandMode,
}) => {
  const { showTooltip, hideTooltip } = useAuraTooltip();
  const tooltip = (text: string) => ({
    'aria-label': text,
    onPointerEnter: (e: React.PointerEvent<HTMLElement>) => {
      if (!e.buttons && !closingRef.current) showTooltip(e.currentTarget, text);
    },
    onPointerLeave: hideTooltip,
  });

  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const cfg = (widget.config as WeatherClockConfig | undefined) ?? {};
  const styleId = resolveWeatherClockStyleId(cfg.style);
  const unit = cfg.unit ?? 'C';
  const use24Hour = cfg.use24Hour ?? true;
  const isHyperOS = settings.expandMode === 'hyperos';
  const isDark =
    settings.glassTheme === 'dark' ||
    (settings.glassTheme === 'auto' && wallpaper.isDark);
  const expressive = settings.material === 'google';
  const useLightUi = (!isHyperOS || expressive) && !isDark;
  const now = useSharedClock();

  const { weather: liveWeather, loading } = useWeatherData({
    city: cfg.city,
    latitude: cfg.latitude,
    longitude: cfg.longitude,
    refreshNonce,
  });
  const weather = liveWeather ?? initialSnapshot;

  const [isClosing, setIsClosing] = useState(false);
  const [refreshSpin, setRefreshSpin] = useState(false);

  const shellRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const proxyRef = useRef<HTMLDivElement>(null);
  const animsRef = useRef<Animation[]>([]);
  const dissolveAnimRef = useRef<Animation | null>(null);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<number>(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const isHyperOSRef = useRef(isHyperOS);
  isHyperOSRef.current = isHyperOS;

  useEffect(
    () => () => {
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
      animsRef.current.forEach((a) => a.cancel());
      animsRef.current = [];
      dissolveAnimRef.current?.cancel();
    },
    []
  );

  const effectiveOrigin = useMemo<WeatherExpandOrigin>(() => {
    if (origin) return origin;
    const m = computeWidgetMetrics(widget, settings);
    return {
      widgetId: widget.id,
      cardRect: { x: widget.x, y: widget.y, width: m.width, height: m.height },
      cardRadius: getStyleMorphRadius(styleId, m.width, m.height, settings.cardRadius),
      styleId,
    };
  }, [origin, widget, settings, styleId]);

  const { mounted, release, restore } = useBubbleFace();

  // Local anchored bubble rect (tight 16px margin keeps edge widgets closely anchored)
  const bubbleRect = useMemo(() => {
    const margin = 16;
    const width = Math.max(
      340,
      Math.min(740, Math.round(wallpaper.workAreaWidth - margin * 2))
    );
    const height = Math.max(
      420,
      Math.min(650, Math.round(wallpaper.workAreaHeight - margin * 2))
    );
    const cx = effectiveOrigin.cardRect.x + effectiveOrigin.cardRect.width / 2;
    const cy = effectiveOrigin.cardRect.y + effectiveOrigin.cardRect.height / 2;
    const x = Math.max(
      margin,
      Math.min(wallpaper.workAreaWidth - width - margin, Math.round(cx - width / 2))
    );
    const y = Math.max(
      margin,
      Math.min(wallpaper.workAreaHeight - height - margin, Math.round(cy - height / 2))
    );
    return { x, y, width, height };
  }, [effectiveOrigin.cardRect, wallpaper.workAreaWidth, wallpaper.workAreaHeight]);

  const bubbleRadius = Math.min(34, settings.cardRadius + 6);

  const morphGeometry = bubbleGeometry(bubbleRect, effectiveOrigin.cardRect,
    expressive && (styleId === 'bento-hero' || styleId === 'atmospheric-ribbon')
      ? getExpressiveRadius(settings.material, 'weather-clock', styleId, settings.cardRadius, {
          cols: widget.cols, rows: widget.rows, width: effectiveOrigin.cardRect.width, height: effectiveOrigin.cardRect.height,
        })
      : Math.round(effectiveOrigin.cardRadius) + 'px', bubbleRadius + 'px');

  const hyperOriginPull = useMemo(() => {
    const screenCx = wallpaper.workAreaWidth / 2;
    const screenCy = wallpaper.workAreaHeight / 2;
    const ox = effectiveOrigin.cardRect.x + effectiveOrigin.cardRect.width / 2;
    const oy = effectiveOrigin.cardRect.y + effectiveOrigin.cardRect.height / 2;
    const clamp = (v: number, lim: number) => Math.max(-lim, Math.min(lim, v));
    return {
      x: Math.round(clamp((ox - screenCx) * 0.28, 120)),
      y: Math.round(clamp((oy - screenCy) * 0.28, 90)),
    };
  }, [effectiveOrigin.cardRect, wallpaper.workAreaWidth, wallpaper.workAreaHeight]);

  const morphRef = useRef(morphGeometry);
  morphRef.current = morphGeometry;

  const playTransition = useCallback((closing: boolean): Animation[] => {
    const shell = shellRef.current;
    if (!shell || isHyperOSRef.current) return [];
    if (closing) restore();
    if (closing && reverseOpening(animsRef.current)) return animsRef.current;
    animsRef.current.forEach(a => a.cancel());
    const group = animateBubble(shell, morphRef.current, closing, proxyRef.current, contentRef.current);
    animsRef.current = group;
    if (!closing) release(group);
    return group;
  }, [release, restore]);

  useLayoutEffect(() => {
    if (!isHyperOS) playTransition(false);
    return () => {
      animsRef.current.forEach(a => a.cancel());
      animsRef.current = [];
    };
  }, [playTransition, isHyperOS]);

  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    hideTooltip();
    closingRef.current = true;
    setIsClosing(true);

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (isHyperOSRef.current) {
      closeTimerRef.current = window.setTimeout(
        () => {
          closeTimerRef.current = 0;
          onCloseRef.current();
        },
        reduced ? 1 : 200
      );
      return;
    }

    const animations = playTransition(true);
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(closeTimerRef.current);

      // Hold the proxy-painted collapsed glass shell for 40ms so DWM presents main's
      // revealed widget first, then dissolve 1 -> 0 over 50ms for zero-blink landing.
      const shell = shellRef.current;
      if (crossWindow && shell && !reduced) {
        dissolveAnimRef.current?.cancel();
        dissolveAnimRef.current = shell.animate(
          [{ opacity: 1 }, { opacity: 0 }],
          {
            delay: 40,
            duration: 50,
            easing: 'ease-out',
            fill: 'forwards',
          }
        );
      }
      onCloseRef.current();
    };
    closeTimerRef.current = window.setTimeout(finish, 480);
    if (animations.length > 0) {
      void Promise.allSettled(animations.map((a) => a.finished)).then(finish);
    } else {
      finish();
    }
  }, [crossWindow, playTransition, hideTooltip]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[data-overlay]')) {
        e.preventDefault();
        requestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [requestClose]);

  const handleManualRefresh = () => {
    setRefreshSpin(true);
    onRefresh();
    window.setTimeout(() => setRefreshSpin(false), 700);
  };

  const glyph = weather?.glyph ?? 'partly-day';
  const isDay = weather?.isDay ?? (now.getHours() >= 6 && now.getHours() < 19);
  const palette = getWeatherAtmospherePalette(glyph, isDay);

  const ui = useMemo(
    () =>
      useLightUi
        ? {
            textPrimary: '#0f172a',
            textSecondary: 'rgba(15, 23, 42, 0.72)',
            textMuted: 'rgba(15, 23, 42, 0.54)',
            headerShadow: '0 1px 8px rgba(255, 255, 255, 0.58)',
            pillBg: 'rgba(15, 23, 42, 0.08)',
            pillHoverBg: 'rgba(15, 23, 42, 0.14)',
            pillBorder: 'inset 0 0 0 0.5px rgba(15, 23, 42, 0.08)',
            cardBg: 'rgba(255, 255, 255, 0.48)',
            cardBorder: '1px solid rgba(255, 255, 255, 0.66)',
            cardShadow:
              'inset 0 1px 0 rgba(255, 255, 255, 0.82), 0 2px 10px rgba(15, 23, 42, 0.05)',
            subTileBg: 'rgba(15, 23, 42, 0.055)',
            activeSlotBg: 'rgba(15, 23, 42, 0.085)',
            trackBg: 'rgba(15, 23, 42, 0.12)',
            dividerColor: 'rgba(15, 23, 42, 0.09)',
            curveColor: 'var(--md-sys-color-primary)',
            precipText: '#0284c7',
            precipBar: '#0ea5e9',
            humidityBar: '#06b6d4',
            solarLine: 'rgba(15, 23, 42, 0.24)',
            solarArcDay: '#f59e0b',
            solarArcNight: '#6366f1',
            solarOrbDay: '#f59e0b',
            solarOrbNight: '#6366f1',
            solarOrbHaloDay: 'rgba(245, 158, 11, 0.28)',
            solarOrbHaloNight: 'rgba(99, 102, 241, 0.26)',
            sunriseIcon: '#d97706',
            sunsetIcon: '#ea580c',
            compassRing: 'rgba(15, 23, 42, 0.14)',
            compassBg: 'rgba(255, 255, 255, 0.42)',
            aqiDotBorder: '#ffffff',
            curveDotFill: '#ffffff',
            scrollClass: 'aura-scroll-glass-dark-ink',
          }
        : {
            textPrimary: '#ffffff',
            textSecondary: 'rgba(255, 255, 255, 0.82)',
            textMuted: 'rgba(255, 255, 255, 0.62)',
            headerShadow: '0 1px 2px rgba(8, 14, 28, 0.30)',
            pillBg: 'rgba(255, 255, 255, 0.15)',
            pillHoverBg: 'rgba(255, 255, 255, 0.24)',
            pillBorder: 'inset 0 0 0 0.5px rgba(255, 255, 255, 0.22)',
            cardBg: 'rgba(10, 18, 34, 0.34)',
            cardBorder: '1px solid rgba(255, 255, 255, 0.18)',
            cardShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.14)',
            subTileBg: 'rgba(255, 255, 255, 0.11)',
            activeSlotBg: 'rgba(255, 255, 255, 0.14)',
            trackBg: 'rgba(255, 255, 255, 0.18)',
            dividerColor: 'rgba(255, 255, 255, 0.10)',
            curveColor: palette.accentColor,
            precipText: '#7dd3fc',
            precipBar: '#7dd3fc',
            humidityBar: '#67e8f9',
            solarLine: 'rgba(255, 255, 255, 0.32)',
            solarArcDay: '#fcd34d',
            solarArcNight: '#a5b4fc',
            solarOrbDay: '#fef08a',
            solarOrbNight: '#e0e7ff',
            solarOrbHaloDay: 'rgba(253, 224, 71, 0.34)',
            solarOrbHaloNight: 'rgba(165, 180, 252, 0.32)',
            sunriseIcon: '#fcd34d',
            sunsetIcon: '#fdba74',
            compassRing: 'rgba(255, 255, 255, 0.24)',
            compassBg: 'rgba(255, 255, 255, 0.10)',
            aqiDotBorder: '#0f172a',
            curveDotFill: '#ffffff',
            scrollClass: 'aura-scroll-glass-light-ink',
          },
    [useLightUi, palette.accentColor]
  );

  const rawHours = now.getHours();
  const dispHours = use24Hour ? rawHours : rawHours % 12 || 12;
  const timeStr = `${String(dispHours).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}${
    !use24Hour ? (rawHours >= 12 ? ' PM' : ' AM') : ''
  }`;

  const updatedLabel = useMemo(() => {
    if (!weather?.updatedAt) return '';
    const d = new Date(weather.updatedAt);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} 更新`;
  }, [weather?.updatedAt]);

  const hourlySlots = weather?.hourly24?.length ? weather.hourly24 : weather?.hourly ?? [];
  const hourlyColW = isHyperOS ? 60 : 54;
  const hourlySvgW = Math.max(hourlyColW, hourlySlots.length * hourlyColW);
  const hourlySvgH = isHyperOS ? 50 : 40;
  const hourlyCurve = useMemo(
    () =>
      buildHourlyCurvePath(
        hourlySlots.map((p) => formatTemp(p.tempC, unit)),
        hourlyColW,
        hourlySvgH,
        10
      ),
    [hourlySlots, unit, hourlyColW, hourlySvgH]
  );

  const dailyList = weather?.daily ?? [];
  const weekBounds = useMemo(() => {
    if (!dailyList.length) return { min: 0, max: 30 };
    return {
      min: Math.min(...dailyList.map((d) => d.lowC)),
      max: Math.max(...dailyList.map((d) => d.highC)),
    };
  }, [dailyList]);

  const solar = getSolarProgress(now, weather?.sunrise, weather?.sunset);
  const srText = extractTimeHHMM(weather?.sunrise);
  const ssText = extractTimeHHMM(weather?.sunset);
  const precipProb = weather?.precipProb ?? dailyList[0]?.precipProbMax ?? 0;

  const sArcW = 148;
  const sArcH = 42;
  const st = solar.progress;
  const sp0x = 10;
  const sp0y = sArcH - 8;
  const sp1x = sArcW / 2;
  const sp1y = -13;
  const sp2x = sArcW - 10;
  const sp2y = sArcH - 8;
  const sOrbX = (1 - st) * (1 - st) * sp0x + 2 * (1 - st) * st * sp1x + st * st * sp2x;
  const sOrbY = (1 - st) * (1 - st) * sp0y + 2 * (1 - st) * st * sp1y + st * st * sp2y;

  const aqiPct = weather?.aqi ? Math.min(100, Math.max(2, (weather.aqi.usAqi / 300) * 100)) : 0;

  const cardStyle: React.CSSProperties = expressive ? {
    background: 'var(--md-sys-color-surface)',
    borderRadius: '24px 12px',
  } : {
    background: ui.cardBg,
    border: ui.cardBorder,
    boxShadow: ui.cardShadow,
    borderRadius: 20,
  };

  const toolbarStyle = expressive ? undefined : {
    background: isHyperOS || isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.08)',
    color: ui.textPrimary,
  };
  const pillBtnStyle: React.CSSProperties = expressive ? {
    background: 'var(--md-sys-color-tertiary-container)',
    color: 'var(--md-sys-color-on-tertiary-container)',
  } : {
    background: ui.pillBg,
    boxShadow: ui.pillBorder,
    color: ui.textPrimary,
  };

  const renderPanelBody = () => (
    <div
      ref={contentRef}
      className="relative z-10 flex h-full w-full flex-col"
      style={{
        color: ui.textPrimary,
      }}
    >
      {/* Top Utility Bar */}
      <header
        className={`flex shrink-0 items-center justify-between gap-3 ${
          isHyperOS ? 'px-4 pb-3 pt-1' : 'px-5 pb-1.5 pt-4'
        }`}
        style={{ textShadow: expressive ? 'none' : ui.headerShadow }}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => onOpenCityPicker(widget.id)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[14px] font-semibold backdrop-blur-md transition-opacity hover:opacity-85"
            style={pillBtnStyle}
          >
            <MapPin size={14} className="shrink-0" />
            <span data-shared="city" className="max-w-[180px] truncate">
              {weather?.city || cfg.city || '当前位置'}
            </span>
          </button>

          <span
            className="text-[13px] font-medium tabular-nums"
            style={{ color: ui.textSecondary }}
          >
            <span data-shared="hour">{timeStr.slice(0,2)}</span>:<span data-shared="minute">{timeStr.slice(3,5)}</span>
            {cfg.showSeconds && <HeaderSeconds />}{timeStr.slice(5)}
          </span>
          {updatedLabel && (
            <span
              className="hidden text-[11.5px] tabular-nums sm:inline"
              style={{ color: ui.textMuted }}
            >
              · {updatedLabel}
            </span>
          )}
        </div>

        <div className={expressive ? 'expressive-actions' : 'flex items-center gap-1.5 opacity-80 transition-opacity hover:opacity-100'}>
          <motion.button
            type="button"
            whileHover={{ scale: 1.06 }}
            whileTap={{ scale: 0.92 }}
            transition={SPRINGS.snappy}
            onClick={() => onUpdateConfig(widget.id, { unit: unit === 'C' ? 'F' : 'C' })}
            {...tooltip(unit === 'C' ? '切换为华氏度 (°F)' : '切换为摄氏度 (°C)')}
            className="inline-flex h-8 cursor-pointer items-center justify-center rounded-full px-2.5 text-[12px] font-semibold backdrop-blur-md"
            style={toolbarStyle}
          >
            °{unit}
          </motion.button>

          <motion.button
            type="button"
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.92 }}
            transition={SPRINGS.snappy}
            onClick={onToggleExpandMode}
            {...tooltip(isHyperOS ? '切换为圆角玻璃气泡风格' : '切换为全屏高斯模糊风格')}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full backdrop-blur-md"
            style={toolbarStyle}
          >
            <Sparkles size={14} />
          </motion.button>

          <motion.button
            type="button"
            whileHover={{ scale: 1.06 }}
            whileTap={{ scale: 0.92 }}
            transition={SPRINGS.snappy}
            onClick={() => onOpenStyleGallery(widget.id)}
            {...tooltip('切换小组件样式')}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[12px] font-medium backdrop-blur-md"
            style={toolbarStyle}
          >
            <LayoutGrid size={13} />
            <span>样式</span>
          </motion.button>

          <motion.button
            type="button"
            whileHover={{ scale: 1.06 }}
            whileTap={{ scale: 0.92 }}
            transition={SPRINGS.snappy}
            onClick={handleManualRefresh}
            {...tooltip('刷新天气')}
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full backdrop-blur-md"
            style={toolbarStyle}
          >
            <RefreshCw size={14} className={refreshSpin || loading ? 'animate-spin' : ''} />
          </motion.button>

          <motion.button
            type="button"
            whileHover={{ scale: 1.06 }}
            whileTap={{ scale: 0.92 }}
            transition={SPRINGS.snappy}
            onClick={requestClose}
            {...tooltip('关闭')}
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full backdrop-blur-md"
            style={toolbarStyle}
          >
            <X size={16} />
          </motion.button>
        </div>
      </header>

      {/* Main Scrollable Content */}
      <ScrollArea
        className={`flex-auto min-h-0 ${ui.scrollClass}`}
        contentClassName={`${isHyperOS ? 'px-4 pb-6 pt-1' : 'px-5 pb-5 pt-1'} flex flex-col ${
          isHyperOS ? 'gap-4' : 'gap-2.5'
        }`}
        trackInset={8}
      >
        {/* Hero Weather Summary */}
        <section
          className={`flex flex-wrap items-center justify-between gap-4 px-1 ${
            isHyperOS ? 'py-2' : 'py-0.5'
          }`}
          style={{ textShadow: expressive ? 'none' : ui.headerShadow }}
        >
          <div className="flex items-center gap-4">
            <span data-shared="temperature"
              className={`font-light leading-none tracking-tight tabular-nums ${
                isHyperOS ? 'text-[72px]' : 'text-[52px]'
              }`}
            >
              {weather ? `${formatTemp(weather.tempC, unit)}°` : '--'}
            </span>
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <span
                  className={`font-semibold leading-tight ${
                    isHyperOS ? 'text-[23px]' : 'text-[19px]'
                  }`}
                >
                  {weather?.condition ?? (loading ? '加载中' : '暂无数据')}
                </span>
                {weather?.aqi && (
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                    style={pillBtnStyle}
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ background: weather.aqi.color }}
                    />
                    空气{weather.aqi.category} {weather.aqi.usAqi}
                  </span>
                )}
              </div>
              <div
                className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12.5px] font-medium tabular-nums"
                style={{ color: ui.textSecondary }}
              >
                {weather && (
                  <>
                    <span>
                      最高 {formatTemp(weather.highC, unit)}° · 最低{' '}
                      {formatTemp(weather.lowC, unit)}°
                    </span>
                    <span>体感 {formatTemp(weather.apparentC, unit)}°</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div
              className="flex flex-col items-end gap-0.5 text-[12px] font-medium"
              style={{ color: ui.textSecondary }}
            >
              <span className="inline-flex items-center gap-1.5">
                <CloudRain size={13} />
                降水概率 {precipProb}%
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Droplets size={13} />
                湿度 {weather?.humidity != null ? `${weather.humidity}%` : '—'}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Wind size={13} />
                {formatWindDirection(weather?.windDirectionDeg)} {weather?.windKmh ?? '--'} km/h
              </span>
            </div>
            <WeatherIcon glyph={glyph} size={isHyperOS ? 76 : 58} darkInk={useLightUi} />
          </div>
        </section>

        {/* 24-Hour Hourly Forecast with Smooth SVG Curve */}
        {hourlySlots.length > 0 && (
          <section style={cardStyle} className="overflow-hidden px-3.5 py-2.5">
            <div
              className="mb-1.5 flex items-center justify-between text-[12px] font-semibold"
              style={{ color: ui.textSecondary }}
            >
              <span>逐小时预报</span>
              <span className="tabular-nums" style={{ color: ui.textMuted }}>
                未来 {hourlySlots.length} 小时
              </span>
            </div>

            <HorizontalScrollArea
              className={ui.scrollClass}
              contentClassName="pb-3.5"
              trackInset={4}
            >
              <div style={{ width: hourlySvgW }}>
                <svg
                  width={hourlySvgW}
                  height={hourlySvgH}
                  viewBox={`0 0 ${hourlySvgW} ${hourlySvgH}`}
                  className="block overflow-visible"
                >
                  <defs>
                    <linearGradient id={`hr-fill-${uid}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={ui.curveColor} stopOpacity="0.28" />
                      <stop offset="100%" stopColor={ui.curveColor} stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <path d={hourlyCurve.area} fill={`url(#hr-fill-${uid})`} />
                  <path
                    d={hourlyCurve.line}
                    fill="none"
                    stroke={ui.curveColor}
                    strokeWidth="2.3"
                    strokeLinecap="round"
                  />
                  {hourlyCurve.points.map((pt, idx) => (
                    <circle
                      key={idx}
                      cx={pt.x}
                      cy={pt.y}
                      r={idx === 0 ? 4 : 2.6}
                      fill={ui.curveDotFill}
                      stroke={ui.curveColor}
                      strokeWidth="1.6"
                    />
                  ))}
                </svg>

                <div className="mt-1 flex">
                  {hourlySlots.map((slot, idx) => {
                    const prob = slot.precipProb ?? 0;
                    return (
                      <div
                        key={`${slot.hour}-${idx}`}
                        className={`flex shrink-0 flex-col items-center gap-0.5 rounded-[12px] py-1 text-center transition-colors duration-150 ${
                          idx === 0
                            ? ''
                            : useLightUi
                            ? 'hover:bg-slate-900/[0.05]'
                            : 'hover:bg-white/[0.09]'
                        }`}
                        style={{
                          width: hourlyColW,
                          background: idx === 0 ? ui.activeSlotBg : 'transparent',
                        }}
                      >
                        <span className="text-[12.5px] font-semibold tabular-nums">
                          {formatTemp(slot.tempC, unit)}°
                        </span>
                        <WeatherIcon glyph={slot.glyph} size={20} darkInk={useLightUi} />
                        <span
                          className="h-[13px] text-[10px] font-semibold tabular-nums"
                          style={{ color: ui.precipText }}
                        >
                          {prob >= 15 && <span className="inline-flex items-center gap-0.5">
                            <CloudRain size={11} />{prob}%
                          </span>}
                        </span>
                        <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold tabular-nums"
                          style={{ color: ui.textSecondary }}>
                          <Droplets size={11} /><span className="sr-only">湿度</span>
                          {slot.humidity != null ? `${slot.humidity}%` : '—'}
                        </span>
                        <span
                          className="text-[10.5px] font-medium tabular-nums"
                          style={{ color: ui.textSecondary }}
                        >
                          {slot.hour === '现在' ? '现在' : `${slot.hour.slice(0, 2)}时`}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </HorizontalScrollArea>
          </section>
        )}

        {/* Two-Column Google Bento Body: 7-Day Forecast + Detailed Telemetry Grid */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          {/* 7-Day Forecast */}
          <section style={cardStyle} className="px-3.5 py-2.5 md:col-span-5">
            <div
              className="mb-2 flex items-center justify-between text-[12px] font-semibold"
              style={{ color: ui.textSecondary }}
            >
              <span>七日预报</span>
              {dailyList.length > 0 && (
                <span className="tabular-nums" style={{ color: ui.textMuted }}>
                  {formatTemp(weekBounds.min, unit)}° ~ {formatTemp(weekBounds.max, unit)}°
                </span>
              )}
            </div>

            {dailyList.length === 0 ? (
              <div
                className="py-8 text-center text-[12.5px]"
                style={{ color: ui.textMuted }}
              >
                {loading ? '正在获取七日预报…' : '暂无七日预报数据'}
              </div>
            ) : (
              <div className="flex flex-col">
                {dailyList.map((day, idx) => {
                  const totalSpan = Math.max(1, weekBounds.max - weekBounds.min);
                  const leftPct = ((day.lowC - weekBounds.min) / totalSpan) * 100;
                  const widthPct = Math.max(
                    10,
                    ((day.highC - day.lowC) / totalSpan) * 100
                  );
                  const nowDotPct =
                    idx === 0 && weather
                      ? Math.max(
                          leftPct,
                          Math.min(
                            leftPct + widthPct,
                            ((weather.tempC - weekBounds.min) / totalSpan) * 100
                          )
                        )
                      : null;

                  return (
                    <div
                      key={day.date}
                      className="grid grid-cols-[40px_28px_28px_26px_1fr_26px] items-center gap-1 py-1.5 text-[12px]"
                      style={{
                        borderTop: idx > 0 ? `1px solid ${ui.dividerColor}` : undefined,
                      }}
                    >
                      <span className="font-semibold">{day.weekday}</span>
                      <span className="flex justify-center">
                        <WeatherIcon glyph={day.glyph} size={20} darkInk={useLightUi} />
                      </span>
                      <span
                        className="text-center text-[10px] font-semibold tabular-nums"
                        style={{ color: ui.precipText }}
                      >
                        {day.precipProbMax >= 15 ? `${day.precipProbMax}%` : ''}
                      </span>
                      <span
                        className="text-right font-medium tabular-nums"
                        style={{ color: ui.textSecondary }}
                      >
                        {formatTemp(day.lowC, unit)}°
                      </span>
                      <div
                        className="relative mx-1 h-[5px] rounded-full"
                        style={{ background: ui.trackBg }}
                      >
                        <div
                          className="absolute top-0 h-full rounded-full"
                          style={{
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                            background:
                              'linear-gradient(90deg, #3b82f6 0%, #f59e0b 65%, #f97316 100%)',
                          }}
                        />
                        {nowDotPct !== null && (
                          <span
                            className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow"
                            style={{
                              left: `${nowDotPct}%`,
                              boxShadow: useLightUi
                                ? '0 0 0 1.5px rgba(15, 23, 42, 0.28), 0 1px 2px rgba(0,0,0,0.2)'
                                : '0 1px 2px rgba(0,0,0,0.35)',
                            }}
                          />
                        )}
                      </div>
                      <span className="text-right font-semibold tabular-nums">
                        {formatTemp(day.highC, unit)}°
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 2×3 Bento Metrics Grid */}
          <div className="grid grid-cols-2 gap-2.5 md:col-span-7">
            {/* 1. Air Quality */}
            <section style={cardStyle} className="flex flex-col justify-between p-2.5">
              <div
                className="flex items-center gap-1.5 text-[11.5px] font-semibold"
                style={{ color: ui.textSecondary }}
              >
                <Gauge size={13} />
                <span>空气质量</span>
              </div>
              {weather?.aqi ? (
                <>
                  <div className="my-1 flex items-baseline gap-2">
                    <span className="text-[24px] font-semibold leading-none tabular-nums">
                      {weather.aqi.usAqi}
                    </span>
                    <span
                      className="rounded-full px-2 py-0.5 text-[10.5px] font-semibold text-slate-950"
                      style={{ background: weather.aqi.color }}
                    >
                      {weather.aqi.category}
                    </span>
                  </div>
                  <div>
                    <div className="relative h-1.5 w-full rounded-full bg-gradient-to-r from-emerald-400 via-amber-400 via-orange-400 to-rose-500">
                      <span
                        className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white"
                        style={{
                          left: `${aqiPct}%`,
                          border: `2px solid ${ui.aqiDotBorder}`,
                          boxShadow: '0 1px 3px rgba(0,0,0,0.28)',
                        }}
                      />
                    </div>
                    <div
                      className="mt-1 flex items-center justify-between text-[10.5px] tabular-nums"
                      style={{ color: ui.textSecondary }}
                    >
                      <span>PM2.5 {weather.aqi.pm25 ?? '--'}</span>
                      <span>PM10 {weather.aqi.pm10 ?? '--'}</span>
                    </div>
                  </div>
                </>
              ) : (
                <div className="my-auto py-3 text-[12px]" style={{ color: ui.textMuted }}>
                  当前地区暂无数据
                </div>
              )}
            </section>

            {/* 2. Sunrise & Sunset */}
            <section style={cardStyle} className="flex flex-col justify-between p-2.5">
              <div
                className="flex items-center justify-between text-[11.5px] font-semibold"
                style={{ color: ui.textSecondary }}
              >
                <span className="inline-flex items-center gap-1.5">
                  <Sunrise size={13} />
                  <span>日出日落</span>
                </span>
                <span className="text-[10.5px] font-normal" style={{ color: ui.textMuted }}>
                  日照 {solar.daylightText}
                </span>
              </div>
              <div className="my-0.5 flex justify-center">
                <svg
                  width={sArcW}
                  height={sArcH}
                  viewBox={`0 0 ${sArcW} ${sArcH}`}
                  className="overflow-visible"
                >
                  <line
                    x1={sp0x - 4}
                    y1={sp0y}
                    x2={sp2x + 4}
                    y2={sp2y}
                    stroke={ui.solarLine}
                    strokeWidth="1"
                    strokeDasharray="3 3"
                  />
                  <path
                    d={`M ${sp0x} ${sp0y} Q ${sp1x} ${sp1y} ${sp2x} ${sp2y}`}
                    fill="none"
                    stroke={solar.isDaytime ? ui.solarArcDay : ui.solarArcNight}
                    strokeWidth="2.2"
                    strokeLinecap="round"
                  />
                  <circle
                    cx={sOrbX}
                    cy={sOrbY}
                    r="7"
                    fill={solar.isDaytime ? ui.solarOrbHaloDay : ui.solarOrbHaloNight}
                  />
                  <circle
                    cx={sOrbX}
                    cy={sOrbY}
                    r="3.8"
                    fill={solar.isDaytime ? ui.solarOrbDay : ui.solarOrbNight}
                  />
                </svg>
              </div>
              <div
                className="flex items-center justify-between text-[11px] font-medium tabular-nums"
                style={{ color: ui.textSecondary }}
              >
                <span className="inline-flex items-center gap-1">
                  <Sunrise size={11} style={{ color: ui.sunriseIcon }} />
                  {srText}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Sunset size={11} style={{ color: ui.sunsetIcon }} />
                  {ssText}
                </span>
              </div>
            </section>

            {/* 3. Precipitation */}
            <section style={cardStyle} className="flex flex-col justify-between p-2.5">
              <div
                className="flex items-center gap-1.5 text-[11.5px] font-semibold"
                style={{ color: ui.textSecondary }}
              >
                <CloudRain size={13} />
                <span>降水概率</span>
              </div>
              <div className="my-1 flex items-baseline gap-1.5">
                <span className="text-[24px] font-semibold leading-none tabular-nums">
                  {precipProb}%
                </span>
                {typeof weather?.precipitationMm === 'number' && weather.precipitationMm > 0 && (
                  <span
                    className="text-[11px] font-medium tabular-nums"
                    style={{ color: ui.precipText }}
                  >
                    {weather.precipitationMm} mm
                  </span>
                )}
              </div>
              <div
                className="h-1.5 w-full overflow-hidden rounded-full"
                style={{ background: ui.trackBg }}
              >
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${Math.min(100, Math.max(4, precipProb))}%`,
                    background: ui.precipBar,
                  }}
                />
              </div>
            </section>

            {/* 4. Humidity */}
            <section style={cardStyle} className="flex flex-col justify-between p-2.5">
              <div
                className="flex items-center justify-between text-[11.5px] font-semibold"
                style={{ color: ui.textSecondary }}
              >
                <span className="inline-flex items-center gap-1.5">
                  <Droplets size={13} />
                  <span>相对湿度</span>
                </span>
                {weather?.humidity != null && (
                  <span className="text-[11px] font-medium">
                    {getHumidityComfort(weather.humidity)}
                  </span>
                )}
              </div>
              <div className="my-1 text-[24px] font-semibold leading-none tabular-nums">
                {weather?.humidity != null ? `${weather.humidity}%` : '--'}
              </div>
              <div
                className="h-1.5 w-full overflow-hidden rounded-full"
                style={{ background: ui.trackBg }}
              >
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${weather?.humidity ?? 0}%`,
                    background: ui.humidityBar,
                  }}
                />
              </div>
            </section>

            {/* 5. Wind Speed & Direction Compass */}
            <section style={cardStyle} className="flex items-center justify-between p-2.5">
              <div className="flex h-full flex-col justify-between">
                <div
                  className="flex items-center gap-1.5 text-[11.5px] font-semibold"
                  style={{ color: ui.textSecondary }}
                >
                  <Wind size={13} />
                  <span>风速风向</span>
                </div>
                <div className="my-1 flex items-baseline gap-1">
                  <span className="text-[22px] font-semibold leading-none tabular-nums">
                    {weather?.windKmh ?? '--'}
                  </span>
                  <span className="text-[10.5px]" style={{ color: ui.textSecondary }}>
                    km/h
                  </span>
                </div>
                <div className="text-[10.5px]" style={{ color: ui.textSecondary }}>
                  {formatWindDirection(weather?.windDirectionDeg)} ·{' '}
                  {weather ? getBeaufortLabel(weather.windKmh) : '--'}
                </div>
              </div>
              <div
                className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
                style={{
                  border: `1px solid ${ui.compassRing}`,
                  background: ui.compassBg,
                }}
              >
                <span
                  className="absolute top-0.5 text-[8px] font-bold"
                  style={{ color: ui.textMuted }}
                >
                  N
                </span>
                <Compass
                  size={20}
                  className="transition-transform duration-300"
                  style={{
                    color: ui.textPrimary,
                    transform: `rotate(${((weather?.windDirectionDeg ?? 0) + 180) % 360}deg)`,
                  }}
                />
              </div>
            </section>

            {/* 6. Feels Like, UV, Pressure & Visibility */}
            <section style={cardStyle} className="flex flex-col justify-between p-2.5">
              <div
                className="flex items-center gap-1.5 text-[11.5px] font-semibold"
                style={{ color: ui.textSecondary }}
              >
                <Thermometer size={13} />
                <span>环境指标</span>
              </div>
              <div className="mt-1 grid grid-cols-3 gap-1.5 text-center">
                <div
                  className="rounded-[12px] px-1 py-1.5"
                  style={{ background: ui.subTileBg }}
                >
                  <div
                    className="flex items-center justify-center gap-0.5 text-[10px]"
                    style={{ color: ui.textSecondary }}
                  >
                    <Sun size={10} />
                    UV
                  </div>
                  <div className="mt-0.5 text-[12.5px] font-semibold tabular-nums">
                    {typeof weather?.uvIndex === 'number' ? weather.uvIndex : '--'}
                  </div>
                  <div className="text-[9.5px]" style={{ color: ui.textMuted }}>
                    {getUvLevel(weather?.uvIndex)}
                  </div>
                </div>
                <div
                  className="rounded-[12px] px-1 py-1.5"
                  style={{ background: ui.subTileBg }}
                >
                  <div className="text-[10px]" style={{ color: ui.textSecondary }}>
                    气压
                  </div>
                  <div className="mt-0.5 text-[12.5px] font-semibold tabular-nums">
                    {weather?.pressureHpa ?? '--'}
                  </div>
                  <div className="text-[9.5px]" style={{ color: ui.textMuted }}>
                    hPa
                  </div>
                </div>
                <div
                  className="rounded-[12px] px-1 py-1.5"
                  style={{ background: ui.subTileBg }}
                >
                  <div
                    className="flex items-center justify-center gap-0.5 text-[10px]"
                    style={{ color: ui.textSecondary }}
                  >
                    <Eye size={10} />
                    能见
                  </div>
                  <div className="mt-0.5 text-[12.5px] font-semibold tabular-nums">
                    {typeof weather?.visibilityKm === 'number' ? weather.visibilityKm : '--'}
                  </div>
                  <div className="text-[9.5px]" style={{ color: ui.textMuted }}>
                    km
                  </div>
                </div>
              </div>
            </section>
          </div>
        </div>
      </ScrollArea>
    </div>
  );

  /* ==================== MODE 1: HYPEROS FULL-SCREEN BLUR + ATMOSPHERE ==================== */
  if (isHyperOS) {
    return (
      <motion.div
        className="fixed inset-0 z-[58] flex items-center justify-center"
        onClick={requestClose}
        onContextMenu={(e) => {
          e.preventDefault();
          requestClose();
          void window.aura?.dismissToDesktopRightClick?.();
        }}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={
          crossWindow
            ? { opacity: 1, transition: { duration: 0.01 } }
            : { opacity: 0, transition: { duration: 0.16 } }
        }
        transition={{ duration: DURATIONS.backdropIn, ease: EASINGS.optical }}
      >
        {/* Full-screen blurred wallpaper + translucent dynamic weather sky */}
        <motion.div
          aria-hidden
          data-full-material={settings.material}
          className="pointer-events-none fixed inset-0 overflow-hidden"
          initial={{ opacity: 0, scale: 1.04 }}
          animate={{ opacity: isClosing ? 0 : 1, scale: 1 }}
          transition={{
            duration: isClosing ? 0.16 : DURATIONS.backdropIn,
            ease: EASINGS.optical,
          }}
        >
          {!expressive && settings.material !== 'ceramic' && wallpaper.url && (
            <div
              style={{
                position: 'absolute',
                left: -wallpaper.workAreaX,
                top: -wallpaper.workAreaY,
                width: wallpaper.screenWidth,
                height: wallpaper.screenHeight,
                backgroundImage: `url("${wallpaper.url}")`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
                filter: `blur(${Math.max(
                  settings.material === 'clear' ? 0 : 9,
                  Math.round(
                    settings.blurAmount *
                      (settings.material === 'clear'
                        ? 0.25
                        : settings.material === 'liquid'
                        ? 0.6
                        : 1.45)
                  )
                )}px) saturate(1.32) brightness(0.86)`,
                transform: 'scale(1.06)',
              }}
            />
          )}
          {expressive ? <div className="absolute inset-0 bg-[var(--md-sys-color-primary-container)]" /> : <WeatherAtmosphereLayer
            glyph={glyph}
            isDay={isDay}
            backdropOpacity={wallpaper.url && settings.material !== 'ceramic' ? 0.48 : 0.92}
            showInnerRim={false}
          />}
        </motion.div>

        {/* Borderless Floating Weather Stage (glides to/from source widget center) */}
        <motion.div
          ref={shellRef}
          role="dialog"
          aria-modal="true"
          aria-label="详细天气"
          data-expand-mode="hyperos"
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          initial={{
            opacity: 0,
            scale: 0.9,
            x: hyperOriginPull.x,
            y: hyperOriginPull.y,
          }}
          animate={{
            opacity: isClosing ? 0 : 1,
            scale: isClosing ? 0.9 : 1,
            x: isClosing ? hyperOriginPull.x : 0,
            y: isClosing ? hyperOriginPull.y : 0,
          }}
          transition={{ duration: isClosing ? 0.16 : 0.285, ease: EASINGS.optical }}
          className="relative z-10 flex h-[min(86vh,760px)] w-[min(92vw,920px)] flex-col text-white"
        >
          {renderPanelBody()}
        </motion.div>
      </motion.div>
    );
  }

  /* ==================== MODE 2: LOCAL LIQUID GLASS FLOATING BUBBLE (1:1 WITH FOLDER BUBBLE) ==================== */
  return (
    <motion.div
      className="fixed inset-0 z-[58]"
      onClick={requestClose}
      onContextMenu={(e) => {
        e.preventDefault();
        requestClose();
        void window.aura?.dismissToDesktopRightClick?.();
      }}
      initial={{ opacity: crossWindow ? 1 : 0 }}
      animate={{ opacity: 1 }}
      exit={
        crossWindow
          ? { opacity: 1, transition: { duration: 0.01 } }
          : { opacity: 0, transition: { duration: 0.1 } }
      }
      transition={{ duration: 0.14, ease: EASINGS.optical }}
    >
      <div data-bubble-shadow aria-hidden className="pointer-events-none fixed"
        style={{
          left: bubbleRect.x,
          top: bubbleRect.y,
          width: bubbleRect.width,
          height: bubbleRect.height,
          borderRadius: bubbleRadius,
          boxShadow: '0 22px 56px rgba(0, 0, 0, 0.28), 0 4px 16px rgba(0, 0, 0, 0.14)',
        }}
      />

      {/* Morphing Real-Glass Floating Bubble anchored to the widget */}
      <div
        ref={shellRef}
        role="dialog"
        aria-modal="true"
        aria-label="详细天气"
        data-expand-mode="bubble"
        data-bubble-shell
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        className="fixed isolate overflow-hidden"
        style={{
          left: bubbleRect.x,
          top: bubbleRect.y,
          width: bubbleRect.width,
          height: bubbleRect.height,
          borderRadius: bubbleRadius,
          color: ui.textPrimary,
        }}
      >
        <WallpaperGlass widget
          x={bubbleRect.x}
          y={bubbleRect.y}
          wallpaper={wallpaper}
          settings={settings}
          radius={bubbleRadius}
          expressiveTone={getExpressiveSurfaceTone('weather-clock', styleId)}
          explicitWidth={bubbleRect.width}
          explicitHeight={bubbleRect.height}
        />

        {/* Airy weather atmosphere glow & live particles floating inside the crystal-clear glass */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 z-[1] transition-opacity duration-150"
          style={{ opacity: isClosing ? 0 : 1 }}
        >
          <WeatherAtmosphereLayer
            glyph={glyph}
            isDay={isDay}
            backdropOpacity={0}
            glowOpacity={expressive ? 0 : useLightUi ? 0.32 : 0.48}
            lightSurface={useLightUi}
            showInnerRim={false}
          />
        </div>

        {/* Only mount the small face while travelling. */}
        <div
          ref={proxyRef}
          aria-hidden
          className="pointer-events-none absolute z-[8]"
          style={{
            left: morphGeometry.x,
            top: morphGeometry.y,
            width: effectiveOrigin.cardRect.width,
            height: effectiveOrigin.cardRect.height,
            opacity: 0,
          }}
        >
          {mounted && <WeatherClockFace
            styleId={styleId}
            width={effectiveOrigin.cardRect.width}
            height={effectiveOrigin.cardRect.height}
            cols={widget.cols}
            rows={widget.rows}
            config={cfg}
            settings={settings}
            wallpaper={wallpaper}
            weather={weather}
            loading={loading}
            now={now}
            hideGlass
            interactive={false}
          />}
        </div>

        {/* Layer B: Detailed weather content */}
        {renderPanelBody()}
      </div>
    </motion.div>
  );
};
