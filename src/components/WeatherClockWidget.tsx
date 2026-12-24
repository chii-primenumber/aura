import { WidgetFrame } from './WidgetFrame';
import React, { useId, useMemo } from 'react';
import { MotionValue } from 'motion/react';
import { Droplets, MapPin, Sunrise, Sunset, Wind } from 'lucide-react';
import {
  AppSettings,
  DesktopWidget,
  WallpaperInfo,
  WeatherClockConfig,
  WeatherClockStyleId,
  WeatherExpandOrigin,
} from '../types';
import { computeWidgetMetrics } from '../utils/layout';
import {
  extractTimeHHMM,
  formatTemp,
  getSolarProgress,
  forecastLayout,
  WeatherSnapshot,
} from '../utils/weather';
import { useSharedClock } from '../utils/useSharedClock';
import { useWeatherData } from '../utils/useWeatherData';
import { resolveWeatherClockStyleId } from '../widgets/registry';
import { getExpressiveRadius, getExpressiveSurfaceTone } from '../utils/expressiveShape';
import { WallpaperGlass, widgetTile } from './WallpaperGlass';
import {
  buildDomePath,
  buildScallopPath,
  getWeatherAtmospherePalette,
  WeatherIcon,
} from './WeatherArtwork';
import { SpringNumber } from '../motion/primitives';

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export interface WeatherClockFaceProps {
  styleId: WeatherClockStyleId;
  width: number;
  height: number;
  cols: number;
  rows: number;
  config: WeatherClockConfig;
  settings: AppSettings;
  wallpaper?: WallpaperInfo;
  weather: WeatherSnapshot | null;
  loading?: boolean;
  now: Date;
  dragX?: MotionValue<number>;
  dragY?: MotionValue<number>;
  sample?: boolean;
  hideGlass?: boolean;
  interactive?: boolean;
  onCityClick?: (e: React.MouseEvent) => void;
}

export function getStyleMorphRadius(
  styleId: WeatherClockStyleId,
  width: number,
  height: number,
  cardRadius: number
): number {
  switch (styleId) {
    case 'kinetic-pill':
      return Math.round(Math.min(width, height) / 2);
    case 'pixel-scallop':
      return Math.round(Math.min(width, height) * 0.42);
    case 'sunburst-dial':
      return Math.abs(width - height) <= 18
        ? Math.round(Math.min(width, height) / 2)
        : Math.min(44, Math.round(height * 0.34));
    case 'stacked-editorial':
      return 30;
    default:
      return Math.min(height / 2, cardRadius);
  }
}

function buildSparklinePoints(
  temps: number[],
  w: number,
  h: number,
  padX = 14,
  padY = 8
): { path: string; areaPath: string; coords: Array<{ x: number; y: number }> } {
  if (temps.length === 0) return { path: '', areaPath: '', coords: [] };
  const minT = Math.min(...temps);
  const maxT = Math.max(...temps);
  const span = Math.max(2, maxT - minT);
  const usableW = Math.max(10, w - padX * 2);
  const usableH = Math.max(8, h - padY * 2);

  const coords = temps.map((t, i) => {
    const x =
      temps.length === 1 ? w / 2 : padX + (i / (temps.length - 1)) * usableW;
    const y = padY + (1 - (t - minT) / span) * usableH;
    return { x, y };
  });

  let path = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];
    const curr = coords[i];
    const cx = (prev.x + curr.x) / 2;
    path += ` C ${cx.toFixed(1)} ${prev.y.toFixed(1)}, ${cx.toFixed(1)} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
  }

  const last = coords[coords.length - 1];
  const areaPath = `${path} L ${last.x.toFixed(1)} ${h} L ${coords[0].x.toFixed(1)} ${h} Z`;
  return { path, areaPath, coords };
}

/**
 * Pure presentation face shared by live desktop WeatherClockWidget and WidgetGalleryModal previews.
 */
export const WeatherClockFace: React.FC<WeatherClockFaceProps> = props => <WeatherClockCore {...props}/>;

const WeatherClockCore: React.FC<WeatherClockFaceProps & {embedded?: boolean}> = ({
  embedded = false,
  styleId,
  width,
  height,
  cols,
  rows,
  config,
  settings,
  wallpaper,
  weather,
  loading = false,
  now,
  dragX,
  dragY,
  sample = false,
  hideGlass = false,
  interactive = true,
  onCityClick,
}) => {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const use24Hour = config.use24Hour ?? true;
  const showSeconds = config.showSeconds ?? false;
  const unit = config.unit ?? 'C';

  const isDark =
    settings.glassTheme === 'dark' ||
    (settings.glassTheme === 'auto' && (wallpaper?.isDark ?? false));
  const expressive = settings.material === 'google';
  const useDarkInk = expressive ? !isDark : !isDark && settings.material !== 'clear';
  const primaryInk = expressive
    ? 'var(--md-sys-color-on-surface)'
    : useDarkInk
    ? '#101928'
    : '#ffffff';
  const secondaryInk = expressive
    ? 'var(--md-sys-color-on-surface-variant)'
    : useDarkInk
    ? 'rgba(24, 32, 44, 0.76)'
    : 'rgba(255, 255, 255, 0.88)';
  const subtlePillBg = expressive
    ? 'var(--md-sys-color-secondary-container)'
    : useDarkInk
    ? 'rgba(24, 32, 44, 0.08)'
    : !isDark
    ? 'rgba(15, 23, 42, 0.18)'
    : 'rgba(255, 255, 255, 0.14)';
  const subtlePillInk = expressive ? 'var(--md-sys-color-on-secondary-container)' : primaryInk;
  const subtlePillBorder = expressive
    ? 'inset 0 0 0 0.5px color-mix(in srgb, var(--md-sys-color-outline-variant) 48%, transparent)'
    : useDarkInk
    ? 'inset 0 0 0 0.5px rgba(24, 32, 44, 0.09)'
    : 'inset 0 0 0 0.5px rgba(255, 255, 255, 0.22)';
  const expressiveCardTile = expressive
    ? isDark
      ? 'color-mix(in srgb, var(--md-sys-color-surface-container-highest) 74%, var(--md-sys-color-surface))'
      : 'var(--md-sys-color-surface-container-lowest)'
    : settings.material === 'clear'
    ? 'transparent'
    : widgetTile(isDark);
  const textShadow = expressive
    ? 'none'
    : useDarkInk
    ? '0 1px 0 rgba(255, 255, 255, 0.34)'
    : !isDark
    ? '0 1px 2px rgba(10, 16, 30, 0.50), 0 1px 6px rgba(10, 16, 30, 0.24), 0 0 1px rgba(10, 16, 30, 0.28)'
    : '0 1px 2px rgba(0, 0, 0, 0.42), 0 2px 9px rgba(0, 0, 0, 0.24)';
  const microIconClass = expressive || useDarkInk
    ? 'shrink-0'
    : 'shrink-0 drop-shadow-[0_1px_2px_rgba(0,0,0,0.34)]';

  const rawHours = now.getHours();
  const displayHours = use24Hour ? rawHours : rawHours % 12 || 12;
  const hh = String(displayHours).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const seconds = showSeconds ? <ClockSeconds fallback={now} /> : null;
  const ampm = rawHours >= 12 ? 'PM' : 'AM';
  const dateStr = `${now.getMonth() + 1}月${now.getDate()}日 ${WEEKDAYS[now.getDay()]}`;
  const shortDate = `${now.getMonth() + 1}/${now.getDate()} ${WEEKDAYS[now.getDay()]}`;

  const glyph = weather?.glyph ?? 'partly-day';
  const isDay = weather?.isDay ?? (rawHours >= 6 && rawHours < 19);
  const tempVal = weather ? formatTemp(weather.tempC, unit) : null;
  const highVal = weather ? formatTemp(weather.highC, unit) : null;
  const lowVal = weather ? formatTemp(weather.lowC, unit) : null;
  const feelsVal = weather ? formatTemp(weather.apparentC, unit) : null;
  const cityLabel = weather?.city || config.city || (loading ? '定位中' : '未定位');
  const cardRadius = Math.min(height / 2, settings.cardRadius);
  const expressiveCorners = getExpressiveRadius(settings.material, 'weather-clock', styleId, cardRadius, {
    cols,
    rows,
    width,
    height,
  });
  const expressiveTone = getExpressiveSurfaceTone('weather-clock', styleId);
  const atmosphere = getWeatherAtmospherePalette(glyph, isDay);
  const veilAlpha = Math.min(1, Math.max(0.16, settings.glassOpacity / 0.45));

  const renderCityPill = (maxW = 84, compact = false) => {
    const content = (
      <>
        <MapPin size={compact ? 9 : 10} className={microIconClass} />
        <span data-shared="city" className="truncate" style={{ maxWidth: maxW }}>
          {cityLabel}
        </span>
      </>
    );
    if (!interactive || !onCityClick) {
      return (
        <span
          className={`inline-flex items-center gap-0.5 rounded-full font-medium ${
            compact ? 'px-1.5 py-[1px] text-[10px]' : 'px-2 py-0.5 text-[11px]'
          }`}
          style={{ background: subtlePillBg, boxShadow: subtlePillBorder, color: subtlePillInk }}
        >
          {content}
        </span>
      );
    }
    return (
      <button
        type="button"
        data-city-trigger="true"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={onCityClick}
        className={`inline-flex cursor-pointer items-center gap-0.5 rounded-full font-medium opacity-95 transition-opacity hover:opacity-100 ${
          compact ? 'px-1.5 py-[1px] text-[10px]' : 'px-2 py-0.5 text-[11px]'
        }`}
        style={{ background: subtlePillBg, boxShadow: subtlePillBorder, color: subtlePillInk }}
      >
        {content}
      </button>
    );
  };

  const renderForecast = (availableWidth: number, availableHeight: number) => {
    if (!weather || availableHeight < 36) return null;
    const {hours, days, dailyColumns, detail, chartHeight} =
      forecastLayout(weather, availableWidth, availableHeight);
    const svgW = Math.max(100, availableWidth - 16);
    const icons = chartHeight >= 112;
    const rain = chartHeight >= 156 && hours.some(h => h.precipProb != null);
    const svgH = Math.min(230, Math.max(20, chartHeight - 45 - (icons ? 21 : 0) - (rain ? 16 : 0)));
    const spark = buildSparklinePoints(hours.map(h => formatTemp(h.tempC, unit)), svgW, svgH,
      svgW / (2 * Math.max(1, hours.length)), Math.min(10, svgH / 4));
    const tile = { background: expressiveCardTile, boxShadow: subtlePillBorder };
    if (!hours.length && !days.length) return null;
    return <div className="flex min-h-0 w-full flex-1 flex-col justify-center gap-2 tabular-nums" data-forecast>
      {hours.length > 0 && <div className="flex min-h-0 flex-1 flex-col justify-center rounded-[16px] px-2 py-1.5" style={tile}>
        {chartHeight >= 65 && hours.length > 1 && (
              <svg
                width="100%"
                height={svgH}
                viewBox={`0 0 ${svgW} ${svgH}`}
                preserveAspectRatio="none"
                className="block overflow-visible"
              >
                <defs>
                  <linearGradient id={`spark-fill-${uid}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={expressive ? 'var(--md-sys-color-primary)' : atmosphere.accentColor} stopOpacity="0.34" />
                    <stop offset="100%" stopColor={expressive ? 'var(--md-sys-color-primary)' : atmosphere.accentColor} stopOpacity="0.0" />
                  </linearGradient>
                </defs>
                <path d={spark.areaPath} fill={`url(#spark-fill-${uid})`} />
                <path
                  d={spark.path}
                  fill="none"
                  stroke={expressive ? 'var(--md-sys-color-primary)' : atmosphere.accentColor}
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
                {spark.coords.map((pt, i) => (
                  <circle
                    key={i}
                    cx={pt.x}
                    cy={pt.y}
                    r={i === 0 ? 3.6 : 2.4}
                    fill={expressive ? 'var(--md-sys-color-surface-container-lowest)' : '#ffffff'}
                    stroke={expressive ? 'var(--md-sys-color-primary)' : atmosphere.accentColor}
                    strokeWidth="1.6"
                  />
                ))}
              </svg>
        )}
        <div className="grid text-[10.5px] font-medium" style={{gridTemplateColumns:'repeat('+hours.length+',minmax(0,1fr))'}}>
          {hours.map((slot,i) => <div key={slot.isoTime ?? i} data-hour={slot.hour}
            className="flex flex-col items-center gap-0.5 whitespace-nowrap leading-tight">
            {icons && <WeatherIcon glyph={slot.glyph} size={18} darkInk={useDarkInk}/>}
            <b>{formatTemp(slot.tempC,unit)}°</b>
            <span style={{color:secondaryInk}}>{slot.hour === '现在' ? slot.hour : slot.hour.slice(0,2)+'时'}</span>
            {rain && <span className="inline-flex items-center"><Droplets size={10}/>{slot.precipProb == null ? '—' : slot.precipProb+'%'}</span>}
          </div>)}
        </div>
      </div>}
      {days.length > 0 && <div className="grid shrink-0 gap-1.5" style={{gridTemplateColumns:'repeat('+dailyColumns+',minmax(0,1fr))'}}>
        {days.map(d => <div key={d.date} data-day={d.date}
          className="flex flex-col justify-center gap-1 rounded-[12px] px-1.5 py-1.5 text-[11px]" style={tile}>
          <div className="flex items-center justify-between gap-0.5 whitespace-nowrap">
            <span className="font-medium">{d.weekday}</span>
            <WeatherIcon glyph={d.glyph} size={17} darkInk={useDarkInk} className="shrink-0"/>
            <b>{formatTemp(d.lowC, unit)}°/{formatTemp(d.highC, unit)}°</b>
          </div>
          {detail && <div className="flex items-center justify-between gap-1 text-[10px]" style={{color:secondaryInk}}>
            <span className="truncate">{d.condition}</span>
            <span className="inline-flex items-center"><Droplets size={11}/>{d.precipProbMax}%</span>
          </div>}
        </div>)}
      </div>}
    </div>;
  };

  // Keep the selected clock face at a readable aspect ratio and use the
  // remaining area for forecasts, without another wallpaper or data request.
  const side = width >= 540 && width >= height * 1.45;
  const below = !side && height >= 360;
  if (!embedded && styleId !== 'atmospheric-ribbon' && (side || below) && weather &&
    (weather.hourly24?.length || weather.hourly.length)) {
    const dial = styleId === 'pixel-scallop' || styleId === 'sunburst-dial';
    const coreW = side ? Math.min(width * .48, dial ? Math.max(174, height) : 330) : width;
    const outerCorners = styleId === 'kinetic-pill' ? Math.min(28,height/2) + 'px' : expressiveCorners;
    const coreH = side ? height : Math.min(height * .49, dial ? width : 210);
    const inset = height < 105 ? 6 : 12;
    return <div className="relative h-full w-full overflow-hidden" style={{borderRadius:outerCorners}}>
      {!hideGlass && <WallpaperGlass widget x={0} y={0} dragX={dragX} dragY={dragY}
        wallpaper={wallpaper} settings={settings} radius={cardRadius} borderRadiusCss={outerCorners}
        expressiveTone={expressiveTone} explicitWidth={width} explicitHeight={height} sample={sample}/>}
      <div className="relative z-10 flex h-full" style={{flexDirection:side?'row':'column',color:primaryInk,textShadow}}>
        <div className="shrink-0" style={{width:coreW,height:coreH}}>
          <WeatherClockCore embedded styleId={styleId} width={coreW} height={coreH}
            cols={Math.max(2,Math.round(coreW/92))} rows={Math.max(1,Math.round(coreH/92))}
            config={config} settings={settings} wallpaper={wallpaper} weather={weather} now={now}
            loading={loading} sample={sample} hideGlass interactive={interactive} onCityClick={onCityClick}/>
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col" style={{padding:inset}}>
          {renderForecast(width-(side?coreW:0)-inset*2,height-(side?0:coreH)-inset*2)}
        </div>
      </div>
    </div>;
  }

  // ==================== STYLE 2: PIXEL SCALLOP (Material 3 Expressive 12-Lobe Flower Dial) ====================
  if (styleId === 'pixel-scallop') {
    const scallopPath = buildScallopPath(width, height, 12, 0.056, 1.5);
    const clipId = `scallop-clip-${uid}`;
    const isLarge = cols >= 3 && rows >= 3;
    const cx = width / 2;
    const cy = height / 2;
    const tickRadius = Math.min(width, height) * 0.39;

    return (
      <div className="relative h-full w-full overflow-visible">
        {!hideGlass && (
          <>
            <svg width="0" height="0" className="absolute" aria-hidden>
              <defs>
                <clipPath id={clipId} clipPathUnits="userSpaceOnUse">
                  <path d={scallopPath} />
                </clipPath>
              </defs>
            </svg>

            <WallpaperGlass widget
              x={0}
              y={0}
              dragX={dragX}
              dragY={dragY}
              wallpaper={wallpaper}
              settings={settings}
              radius={0}
              customClipPath={`url(#${clipId})`}
              explicitWidth={width}
              explicitHeight={height}
              sample={sample}
            />
          </>
        )}

        {/* Expressive MD3 tonal wash + scalloped inner rim */}
        {(!hideGlass || isLarge) && (
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className="pointer-events-none absolute inset-0 z-[5]"
          aria-hidden
        >
          {!hideGlass && (
            <>
              <path
                d={scallopPath}
                fill="var(--md-sys-color-primary-container)"
                fillOpacity={settings.material === 'clear' ? 0.08 : 0.24 * veilAlpha}
              />
              <path
                d={scallopPath}
                fill="none"
                stroke={useDarkInk ? 'rgba(24,32,44,0.16)' : 'rgba(255,255,255,0.44)'}
                strokeWidth="1.25"
              />
            </>
          )}
          {isLarge &&
            Array.from({ length: 12 }, (_, idx) => {
              const a = (idx / 12) * Math.PI * 2 - Math.PI / 2;
              const x1 = cx + Math.cos(a) * (tickRadius - 5);
              const y1 = cy + Math.sin(a) * (tickRadius - 5);
              const x2 = cx + Math.cos(a) * tickRadius;
              const y2 = cy + Math.sin(a) * tickRadius;
              return (
                <line
                  key={idx}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={useDarkInk ? 'rgba(24,32,44,0.28)' : 'rgba(255,255,255,0.42)'}
                  strokeWidth={idx % 3 === 0 ? 2.2 : 1.3}
                  strokeLinecap="round"
                />
              );
            })}
        </svg>
        )}

        <div
          className="relative z-10 flex h-full w-full select-none flex-col items-center justify-center text-center"
          style={{
            color: primaryInk,
            textShadow,
            padding: isLarge ? '26px 24px' : '16px 14px',
          }}
        >
          <div className="flex items-center gap-1.5">
            <WeatherIcon glyph={glyph} size={isLarge ? 30 : 24} darkInk={useDarkInk} />
            <span
              className={`font-semibold tabular-nums leading-none ${
                isLarge ? 'text-[22px]' : 'text-[17px]'
              }`}
            >
              <span data-shared="temperature">{tempVal !== null ? `${tempVal}°` : '--'}</span>
            </span>
          </div>

          <div
            className={`mt-1 flex items-baseline gap-0.5 font-bold leading-none tracking-tight tabular-nums ${
              isLarge ? 'text-[46px]' : 'text-[31px]'
            }`}
          >
            <SpringNumber shared="hour" value={hh} />
            <span className="opacity-70">:</span>
            <SpringNumber shared="minute" value={mm} />
            {seconds}
          </div>

          <div
            className={`mt-1 font-medium ${isLarge ? 'text-[12px]' : 'text-[10.5px]'}`}
            style={{ color: secondaryInk }}
          >
            {isLarge ? dateStr : shortDate}
          </div>

          {isLarge && highVal !== null && lowVal !== null && (
            <div
              className="mt-2 flex items-center gap-2 rounded-full px-2.5 py-0.5 text-[11px] font-medium tabular-nums"
              style={{ background: subtlePillBg, boxShadow: subtlePillBorder }}
            >
              <span>{weather?.condition ?? ''}</span>
              <span className="opacity-65">·</span>
              <span>
                {lowVal}°/{highVal}°
              </span>
            </div>
          )}

          <div className={isLarge ? 'mt-2' : 'mt-1.5'}>
            {renderCityPill(isLarge ? 104 : 66, !isLarge)}
          </div>
        </div>
      </div>
    );
  }

  // ==================== STYLE 3: KINETIC PILL (Full Stadium Capsule Twin Islands) ====================
  if (styleId === 'kinetic-pill') {
    const pillRadius = Math.round(height / 2);
    const isShort = cols <= 2;

    return (
      <div
        className="relative h-full w-full overflow-hidden"
        style={{ borderRadius: pillRadius }}
      >
        {!hideGlass && (
          <WallpaperGlass widget
            x={0}
            y={0}
            dragX={dragX}
            dragY={dragY}
            wallpaper={wallpaper}
            settings={settings}
            radius={pillRadius}
            explicitWidth={width}
            explicitHeight={height}
            sample={sample}
          />
        )}

        <div
          className="relative z-10 flex h-full w-full select-none items-center justify-between gap-2"
          style={{
            color: primaryInk,
            textShadow,
            padding: isShort ? '6px 12px' : '6px 8px',
          }}
        >
          {isShort ? (
            <>
              <div className="flex flex-col justify-center pl-1">
                <div className="flex items-baseline gap-0.5 text-[24px] font-bold leading-none tracking-tight tabular-nums">
                  <SpringNumber shared="hour" value={hh} />
                  <span className="opacity-70">:</span>
                  <SpringNumber shared="minute" value={mm} />
                  {seconds}
                </div>
                <div className="mt-0.5 text-[10px] font-medium" style={{ color: secondaryInk }}>
                  {shortDate}
                </div>
              </div>
              <div
                className="flex h-[calc(100%-4px)] items-center gap-1 rounded-full px-2.5"
                style={{
                  background:
                    settings.material === 'clear'
                      ? subtlePillBg
                      : atmosphere.tintOverlay,
                  boxShadow: subtlePillBorder,
                }}
              >
                <WeatherIcon
                  glyph={glyph}
                  size={22}
                  darkInk={settings.material === 'clear' ? useDarkInk : false}
                />
                <span
                  className="text-[16px] font-semibold leading-none tabular-nums"
                  style={{ color: settings.material === 'clear' ? primaryInk : '#ffffff' }}
                >
                  <span data-shared="temperature">{tempVal !== null ? `${tempVal}°` : '--'}</span>
                </span>
              </div>
            </>
          ) : (
            <>
              {/* Left Island: Expressive Tonal Clock Capsule */}
              <div
                className="flex h-full flex-1 items-center justify-between gap-3 rounded-full px-4"
                style={{
                  background:
                    settings.material === 'clear'
                      ? 'transparent'
                      : useDarkInk
                      ? 'color-mix(in srgb, var(--md-sys-color-primary-container) 54%, transparent)'
                      : 'color-mix(in srgb, var(--md-sys-color-primary-container) 26%, rgba(12,18,32,0.18))',
                  boxShadow: subtlePillBorder,
                }}
              >
                <div className="flex items-baseline gap-0.5 text-[32px] font-bold leading-none tracking-tight tabular-nums">
                  <SpringNumber shared="hour" value={hh} />
                  <span className="opacity-70">:</span>
                  <SpringNumber shared="minute" value={mm} />
                  {seconds}
                  {!use24Hour && (
                    <span className="ml-1 text-[11px] font-semibold opacity-75">{ampm}</span>
                  )}
                </div>
                <div className="shrink-0 flex-col items-end whitespace-nowrap" style={{display:width >= (showSeconds ? 370 : 322) ? 'flex' : 'none'}}>
                  <span className="text-[11.5px] font-medium" style={{ color: secondaryInk }}>
                    {WEEKDAYS[now.getDay()]}
                  </span>
                  <span
                    className="text-[10.5px] tabular-nums opacity-85"
                    style={{ color: secondaryInk }}
                  >
                    {now.getMonth() + 1}月{now.getDate()}日
                  </span>
                </div>
              </div>

              {/* Right Island: Live Atmospheric Weather Capsule */}
              <div
                className="flex h-full items-center gap-2.5 rounded-full px-3.5"
                style={{
                  background:
                    settings.material === 'clear'
                      ? subtlePillBg
                      : atmosphere.tintOverlay,
                  boxShadow: subtlePillBorder,
                  color: settings.material === 'clear' ? primaryInk : '#ffffff',
                }}
              >
                <WeatherIcon
                  glyph={glyph}
                  size={30}
                  darkInk={settings.material === 'clear' ? useDarkInk : false}
                />
                <div className="flex flex-col items-end justify-center">
                  <div className="flex items-baseline gap-1">
                    <span className="text-[21px] font-bold leading-none tabular-nums">
                      <span data-shared="temperature">{tempVal !== null ? `${tempVal}°` : '--'}</span>
                    </span>
                    <span className="text-[11px] font-medium opacity-90">
                      {weather?.condition ?? ''}
                    </span>
                  </div>
                  <div className="mt-0.5">{renderCityPill(cols >= 4 ? 72 : 52, true)}</div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  // ==================== STYLE 4: SUNBURST DIAL (Circular / Arch Solar Arc Dial) ====================
  if (styleId === 'sunburst-dial') {
    const domePath = buildDomePath(width, height, 1.5);
    const clipId = `dome-clip-${uid}`;
    const isCircle = Math.abs(width - height) <= 18;
    const solar = getSolarProgress(now, weather?.sunrise, weather?.sunset);
    const srText = extractTimeHHMM(weather?.sunrise);
    const ssText = extractTimeHHMM(weather?.sunset);

    // Quadratic bezier solar arc coordinates
    const arcW = isCircle ? width * 0.68 : width * 0.78;
    const arcH = isCircle ? 30 : 40;
    const t = solar.progress;
    const p0x = 12;
    const p0y = arcH - 6;
    const p1x = arcW / 2;
    const p1y = -arcH * 0.45;
    const p2x = arcW - 12;
    const p2y = arcH - 6;
    const orbX = (1 - t) * (1 - t) * p0x + 2 * (1 - t) * t * p1x + t * t * p2x;
    const orbY = (1 - t) * (1 - t) * p0y + 2 * (1 - t) * t * p1y + t * t * p2y;

    return (
      <div className="relative h-full w-full overflow-visible">
        {!hideGlass && (
          <>
            <svg width="0" height="0" className="absolute" aria-hidden>
              <defs>
                <clipPath id={clipId} clipPathUnits="userSpaceOnUse">
                  <path d={domePath} />
                </clipPath>
              </defs>
            </svg>

            <WallpaperGlass widget
              x={0}
              y={0}
              dragX={dragX}
              dragY={dragY}
              wallpaper={wallpaper}
              settings={settings}
              radius={0}
              customClipPath={`url(#${clipId})`}
              explicitWidth={width}
              explicitHeight={height}
              sample={sample}
            />

            {/* Subtle sky halo & dome contour rim */}
            <svg
              width={width}
              height={height}
              viewBox={`0 0 ${width} ${height}`}
              className="pointer-events-none absolute inset-0 z-[5]"
              aria-hidden
            >
              <defs>
                <radialGradient id={`dial-glow-${uid}`} cx="50%" cy="22%" r="72%">
                  <stop
                    offset="0%"
                    stopColor={solar.isDaytime ? '#fde047' : '#818cf8'}
                    stopOpacity={settings.material === 'clear' ? 0.08 : 0.24 * veilAlpha}
                  />
                  <stop offset="100%" stopColor="transparent" stopOpacity="0" />
                </radialGradient>
              </defs>
              <path d={domePath} fill={`url(#dial-glow-${uid})`} />
              <path
                d={domePath}
                fill="none"
                stroke={useDarkInk ? 'rgba(24,32,44,0.16)' : 'rgba(255,255,255,0.42)'}
                strokeWidth="1.25"
              />
            </svg>
          </>
        )}

        <div
          className="relative z-10 flex h-full w-full select-none flex-col items-center justify-between text-center"
          style={{
            color: primaryInk,
            textShadow,
            padding: isCircle ? '16px 14px 14px' : '16px 20px 12px',
          }}
        >
          <div className="flex flex-col items-center">
            <div className="flex items-center gap-1.5">
              <WeatherIcon glyph={glyph} size={isCircle ? 26 : 32} darkInk={useDarkInk} />
              <span
                className={`font-bold leading-none tabular-nums ${
                  isCircle ? 'text-[26px]' : 'text-[32px]'
                }`}
              >
                <span data-shared="temperature">{tempVal !== null ? `${tempVal}°` : '--'}</span>
              </span>
            </div>
            <div
              className="mt-1 flex items-baseline gap-1 text-[16px] font-semibold leading-none tabular-nums"
              style={{ color: secondaryInk }}
            >
              <SpringNumber shared="hour" value={hh} />
              <span className="opacity-70">:</span>
              <SpringNumber shared="minute" value={mm} />
              {seconds}
              {!isCircle && (
                <span className="ml-1 text-[11.5px] font-medium opacity-90">
                  · {weather?.condition ?? ''}
                </span>
              )}
            </div>
          </div>

          {/* Live Solar / Lunar Horizon Arc */}
          <div className="flex flex-col items-center">
            <svg width={arcW} height={arcH} viewBox={`0 0 ${arcW} ${arcH}`} className="overflow-visible">
              <line
                x1={p0x - 4}
                y1={p0y}
                x2={p2x + 4}
                y2={p2y}
                stroke={useDarkInk ? 'rgba(24,32,44,0.22)' : 'rgba(255,255,255,0.34)'}
                strokeWidth="1"
                strokeDasharray="2.5 3"
              />
              <path
                d={`M ${p0x} ${p0y} Q ${p1x} ${p1y} ${p2x} ${p2y}`}
                fill="none"
                stroke={
                  solar.isDaytime
                    ? 'rgba(251, 191, 36, 0.72)'
                    : 'rgba(165, 180, 252, 0.68)'
                }
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <circle
                cx={orbX}
                cy={orbY}
                r="7.5"
                fill={solar.isDaytime ? 'rgba(253, 224, 71, 0.34)' : 'rgba(199, 210, 254, 0.30)'}
              />
              <circle
                cx={orbX}
                cy={orbY}
                r="4"
                fill={solar.isDaytime ? '#FEF08A' : '#E0E7FF'}
              />
            </svg>
            {!isCircle && (
              <div
                className="-mt-1 flex w-full items-center justify-between text-[10px] font-medium tabular-nums"
                style={{ width: arcW, color: secondaryInk }}
              >
                <span className="inline-flex items-center gap-0.5">
                  <Sunrise size={10} />
                  {srText}
                </span>
                <span className="inline-flex items-center gap-0.5">
                  <Sunset size={10} />
                  {ssText}
                </span>
              </div>
            )}
          </div>

          <div>{renderCityPill(isCircle ? 68 : 96, isCircle)}</div>
        </div>
      </div>
    );
  }

  // ==================== STYLE 5: STACKED EDITORIAL (Asymmetric Leaf / Poster Clock) ====================
  if (styleId === 'stacked-editorial') {
    const asymmetricRadius = '40px 16px 40px 16px';
    const isTall = rows >= 3;
    const isWide = cols >= 3;

    return (
      <div
        className="relative h-full w-full overflow-hidden"
        style={{ borderRadius: asymmetricRadius }}
      >
        {!hideGlass && (
          <WallpaperGlass widget
            x={0}
            y={0}
            dragX={dragX}
            dragY={dragY}
            wallpaper={wallpaper}
            settings={settings}
            radius={26}
            borderRadiusCss={asymmetricRadius}
            explicitWidth={width}
            explicitHeight={height}
            sample={sample}
          />
        )}

        {/* Subtle asymmetric MD3 expressive color corner aura */}
        {!hideGlass && settings.material !== 'clear' && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-[4]"
            style={{
              background:
                'radial-gradient(ellipse 72% 60% at 92% 10%, color-mix(in srgb, var(--md-sys-color-tertiary-container) 34%, transparent), transparent 72%)',
              opacity: veilAlpha,
            }}
          />
        )}

        <div
          className="relative z-10 flex h-full w-full select-none flex-col justify-between"
          style={{
            color: primaryInk,
            textShadow,
            padding: isWide ? '14px 18px' : '13px 14px',
          }}
        >
          {isWide ? (
            <div className="flex h-full items-center justify-between gap-3">
              {/* Left: Giant Stacked Editorial Clock */}
              <div className="flex flex-col justify-center leading-[0.86] tracking-[-0.04em]">
                <div className="text-[54px] font-extrabold tabular-nums">
                  <SpringNumber shared="hour" value={hh} />
                </div>
                <div
                  className="pl-3 whitespace-nowrap text-[54px] font-extrabold tabular-nums"
                  style={{
                    color: useDarkInk
                      ? 'var(--md-sys-color-primary)'
                      : 'color-mix(in srgb, var(--md-sys-color-primary) 82%, white)',
                  }}
                >
                  <SpringNumber shared="minute" value={mm} />
                  {seconds}
                </div>
              </div>

              {/* Right: Expressive Weather Column */}
              <div className="flex h-full flex-1 flex-col items-end justify-between py-0.5">
                <div
                  className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1"
                  style={{ background: subtlePillBg, boxShadow: subtlePillBorder }}
                >
                  <WeatherIcon glyph={glyph} size={22} darkInk={useDarkInk} />
                  <span className="text-[19px] font-bold leading-none tabular-nums">
                    <span data-shared="temperature">{tempVal !== null ? `${tempVal}°` : '--'}</span>
                  </span>
                </div>

                <div className="text-right">
                  <div className="text-[13px] font-semibold">{weather?.condition ?? ''}</div>
                  {highVal !== null && lowVal !== null && (
                    <div className="mt-0.5 text-[11px] tabular-nums" style={{ color: secondaryInk }}>
                      {lowVal}° / {highVal}°
                    </div>
                  )}
                </div>

                <div className="flex flex-col items-end gap-1">
                  <span className="text-[11px] font-medium" style={{ color: secondaryInk }}>
                    {dateStr}
                  </span>
                  {renderCityPill(86, true)}
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between">
                <div className="flex flex-col leading-[0.86] tracking-[-0.04em]">
                  <div className="text-[46px] font-extrabold tabular-nums">
                    <SpringNumber shared="hour" value={hh} />
                  </div>
                  <div
                    className="pl-2.5 whitespace-nowrap text-[46px] font-extrabold tabular-nums"
                    style={{
                      color: useDarkInk
                        ? 'var(--md-sys-color-primary)'
                        : 'color-mix(in srgb, var(--md-sys-color-primary) 82%, white)',
                    }}
                  >
                    <SpringNumber shared="minute" value={mm} />
                    {seconds}
                  </div>
                </div>

                {/* Floating expressive badge */}
                <div
                  className="flex flex-col items-center gap-0.5 rounded-[18px] px-2 py-1.5"
                  style={{ background: subtlePillBg, boxShadow: subtlePillBorder }}
                >
                  <WeatherIcon glyph={glyph} size={24} darkInk={useDarkInk} />
                  <span className="text-[15px] font-bold leading-none tabular-nums">
                    <span data-shared="temperature">{tempVal !== null ? `${tempVal}°` : '--'}</span>
                  </span>
                </div>
              </div>

              {!embedded && isTall && weather && weather.hourly.length > 0 && (
                <div className="my-1 flex justify-between gap-1">
                  {(weather.hourly24?.length ? weather.hourly24.slice(1) : weather.hourly).slice(0, Math.max(2,Math.floor((width - 28)/46))).map((pt) => (
                    <div
                      key={pt.hour}
                      className="flex flex-1 flex-col items-center gap-0.5 rounded-[14px] py-1.5 text-[10.5px] tabular-nums"
                      style={{ background: subtlePillBg, boxShadow: subtlePillBorder }}
                    >
                      <span style={{ color: secondaryInk }}>{pt.hour.slice(0, 2)}时</span>
                      <WeatherIcon glyph={pt.glyph} size={16} darkInk={useDarkInk} />
                      <span className="font-semibold">{formatTemp(pt.tempC, unit)}°</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between gap-1">
                <span className="truncate text-[11px] font-medium" style={{ color: secondaryInk }}>
                  {shortDate}
                </span>
                {renderCityPill(68, true)}
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  // ==================== STYLE 6: ATMOSPHERIC RIBBON (Dynamic Sky + Live Temp Curve Dashboard) ====================
  if (styleId === 'atmospheric-ribbon') {
    const narrow = width < 332;
    const compact = height < 168;
    const paddingX = narrow ? 11 : 18;
    const extras = weather ? [
      weather.humidity != null && ['湿度', weather.humidity+'%'],
      ['风速', weather.windKmh+' km/h'],
      weather.precipProb != null && ['降水概率', weather.precipProb+'%'],
      weather.sunrise && ['日出', extractTimeHHMM(weather.sunrise)],
      weather.sunset && ['日落', extractTimeHHMM(weather.sunset)],
      weather.visibilityKm != null && ['能见度', weather.visibilityKm+' km'],
    ].filter((v): v is string[] => Array.isArray(v)).slice(0,Math.max(0,Math.floor((width-(showSeconds ? 420 : 390))/89))) : [];

    return (
      <div
        className="relative h-full w-full overflow-hidden"
        style={{ borderRadius: expressive ? expressiveCorners : cardRadius }}
      >
        {!hideGlass && (
          <WallpaperGlass widget
            x={0}
            y={0}
            dragX={dragX}
            dragY={dragY}
            wallpaper={wallpaper}
            settings={settings}
            radius={cardRadius}
            borderRadiusCss={expressive ? expressiveCorners : undefined}
            expressiveTone={expressiveTone}
            explicitWidth={width}
            explicitHeight={height}
            sample={sample}
          />
        )}

        <div
          className="relative z-10 flex h-full w-full select-none flex-col justify-between"
          style={{
            color: primaryInk,
            textShadow,
            padding: (compact ? '7px ' : '14px ') + paddingX + 'px',
            gap: compact ? 3 : 8,
          }}
        >
          {/* Top Hero Strip */}
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-baseline gap-2">
                <div className="flex items-baseline gap-0.5 font-bold leading-none tracking-tight tabular-nums" style={{fontSize:showSeconds && width < 246 ? 21 : narrow || compact ? 26 : 34}}>
                  <SpringNumber shared="hour" value={hh} />
                  <span className="opacity-70">:</span>
                  <SpringNumber shared="minute" value={mm} />
                  {seconds}
                </div>
                {width >= (showSeconds ? 298 : 244) && renderCityPill(narrow ? 54 : 88, true)}
              </div>
              <div className="mt-1 flex items-center gap-2 text-[11px] font-medium opacity-85">
                <span className="whitespace-nowrap">{narrow ? shortDate : dateStr}</span>
                {weather?.aqi && width >= 264 && (
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-1.5 py-[1px] text-[10px] font-semibold"
                    style={{
                      background: subtlePillBg,
                      boxShadow: 'inset 0 0 0 0.5px rgba(255,255,255,0.22)',
                    }}
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ background: weather.aqi.color }}
                    />
                    AQI {weather.aqi.usAqi}
                  </span>
                )}
              </div>
            </div>

            {extras.length > 0 && <div className="flex items-center gap-6 self-center whitespace-nowrap text-center tabular-nums">
              {extras.map(([label,value]) => <div key={label}>
                <div className="text-[11px]" style={{color:secondaryInk}}>{label}</div>
                <b className="text-[13px]">{value}</b>
              </div>)}
            </div>}
            <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
              <WeatherIcon glyph={glyph} size={narrow ? 24 : 36} darkInk={useDarkInk} />
              <div className="text-right">
                <div className="text-[28px] font-bold leading-none tabular-nums">
                  <span data-shared="temperature">{tempVal !== null ? `${tempVal}°` : '--'}</span>
                </div>
                <div className="mt-0.5 text-[11px] font-medium opacity-90">
                  {weather?.condition ?? ''}
                  {!narrow && feelsVal !== null ? ` · 体感 ${feelsVal}°` : ''}
                </div>
              </div>
            </div>
          </div>

          {renderForecast(width - paddingX * 2, height - (compact ? 68 : narrow ? 85 : 94))}
        </div>
      </div>
    );
  }

  // ==================== STYLE 1: BENTO HERO (Classic Flagship Glass Card) ====================
  const isCompactRow = rows === 1 && cols <= 2;
  const isWideStrip = rows === 1 && cols >= 3;
  const isSquare = rows >= 2 && cols <= 2;

  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{ borderRadius: expressive ? expressiveCorners : cardRadius }}
    >
      {!hideGlass && (
        <WallpaperGlass widget
          x={0}
          y={0}
          dragX={dragX}
          dragY={dragY}
          wallpaper={wallpaper}
          settings={settings}
          radius={cardRadius}
          borderRadiusCss={expressive ? expressiveCorners : undefined}
          expressiveTone={expressiveTone}
          explicitWidth={width}
          explicitHeight={height}
          sample={sample}
        />
      )}

      <div
        className="relative z-10 flex h-full w-full select-none flex-col justify-between"
        style={{
          color: primaryInk,
          textShadow,
          padding: isCompactRow
            ? '10px 14px'
            : isWideStrip
            ? '11px 18px'
            : isSquare
            ? '14px 15px'
            : '16px 20px',
        }}
      >
        {isCompactRow ? (
          <div className="flex h-full items-center justify-between gap-2">
            <div className="flex flex-col justify-center">
              <div className="flex items-baseline gap-0.5 text-[27px] font-semibold leading-none tracking-tight tabular-nums">
                <SpringNumber shared="hour" value={hh} />
                <span className="opacity-80">:</span>
                <SpringNumber shared="minute" value={mm} />
                {seconds}
              </div>
              <div className="mt-1 text-[11px] font-medium" style={{ color: secondaryInk }}>
                {dateStr}
              </div>
            </div>
            <div className="flex flex-col items-end justify-center">
              <div className="flex items-center gap-1">
                <WeatherIcon glyph={glyph} size={24} darkInk={useDarkInk} />
                <span className="text-[18px] font-semibold leading-none tabular-nums">
                  <span data-shared="temperature">{tempVal !== null ? `${tempVal}°` : '--'}</span>
                </span>
              </div>
              <div className="mt-1">{renderCityPill(54, true)}</div>
            </div>
          </div>
        ) : isWideStrip ? (
          <div className="flex h-full items-center justify-between gap-4">
            <div className="flex items-baseline gap-3">
              <div className="flex items-baseline gap-0.5 text-[36px] font-semibold leading-none tracking-tight tabular-nums">
                <SpringNumber shared="hour" value={hh} />
                <span className="opacity-75">:</span>
                <SpringNumber shared="minute" value={mm} />
                {seconds}
                {!use24Hour && (
                  <span className="ml-1 text-[12px] font-semibold opacity-75">{ampm}</span>
                )}
              </div>
              <span className="text-[12.5px] font-medium" style={{ color: secondaryInk }}>
                {dateStr}
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              <WeatherIcon glyph={glyph} size={34} darkInk={useDarkInk} />
              <div className="flex flex-col items-end">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-[24px] font-semibold leading-none tabular-nums">
                    <span data-shared="temperature">{tempVal !== null ? `${tempVal}°` : '--'}</span>
                  </span>
                  <span className="text-[12px] font-medium" style={{ color: secondaryInk }}>
                    {weather?.condition ?? ''}
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-1.5">
                  {renderCityPill(78, true)}
                  {highVal !== null && lowVal !== null && (
                    <span
                      className="text-[11px] font-medium tabular-nums"
                      style={{ color: secondaryInk }}
                    >
                      {lowVal}°/{highVal}°
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : isSquare ? (
          <>
            <div className="flex items-start justify-between">
              <div>
                <div className="flex items-baseline gap-0.5 text-[34px] font-semibold leading-none tracking-tight tabular-nums">
                  <SpringNumber shared="hour" value={hh} />
                  <span className="opacity-75">:</span>
                  <SpringNumber shared="minute" value={mm} />
                  {seconds}
                </div>
                <div className="mt-1.5 text-[11.5px] font-medium" style={{ color: secondaryInk }}>
                  {dateStr}
                  {!use24Hour ? ` · ${ampm}` : ''}
                </div>
              </div>
              <WeatherIcon glyph={glyph} size={34} darkInk={useDarkInk} />
            </div>

            <div className="flex items-end justify-between">
              <div>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-[26px] font-semibold leading-none tabular-nums">
                    <span data-shared="temperature">{tempVal !== null ? `${tempVal}°` : '--'}</span>
                  </span>
                  <span className="text-[12px] font-medium" style={{ color: secondaryInk }}>
                    {weather?.condition ?? ''}
                  </span>
                </div>
                <div className="mt-1.5">{renderCityPill(78, false)}</div>
              </div>

              {highVal !== null && lowVal !== null && (
                <div
                  className="text-right text-[11px] font-medium tabular-nums"
                  style={{ color: secondaryInk }}
                >
                  <div>↑ {highVal}°</div>
                  <div>↓ {lowVal}°</div>
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-baseline gap-0.5 text-[46px] font-semibold leading-none tracking-tight tabular-nums">
                  <SpringNumber shared="hour" value={hh} />
                  <span className="opacity-75">:</span>
                  <SpringNumber shared="minute" value={mm} />
                  {seconds}
                  {!use24Hour && (
                    <span className="ml-1.5 text-[14px] font-semibold opacity-75">{ampm}</span>
                  )}
                </div>
                <div
                  className="mt-2 flex items-center gap-2 text-[12.5px] font-medium"
                  style={{ color: secondaryInk }}
                >
                  <span>{dateStr}</span>
                  {renderCityPill(100, false)}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <WeatherIcon glyph={glyph} size={44} darkInk={useDarkInk} />
                <div className="text-right">
                  <div className="text-[32px] font-semibold leading-none tabular-nums">
                    <span data-shared="temperature">{tempVal !== null ? `${tempVal}°` : '--'}</span>
                  </div>
                  <div className="mt-1 text-[12px] font-medium" style={{ color: secondaryInk }}>
                    {weather?.condition ?? (loading ? '加载中' : '')}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 overflow-hidden">
              <div
                className="flex shrink-0 items-center gap-2 whitespace-nowrap text-[11px] font-medium tabular-nums"
                style={{ color: secondaryInk }}
              >
                {highVal !== null && lowVal !== null && (
                  <span className="whitespace-nowrap">
                    {lowVal}°/{highVal}°
                  </span>
                )}
                {weather && (
                  <>
                    <span className="inline-flex items-center gap-0.5 whitespace-nowrap">
                      <Droplets size={11} className={microIconClass} />
                      {weather.humidity != null ? `${weather.humidity}%` : '—'}
                    </span>
                    <span className="inline-flex items-center gap-0.5 whitespace-nowrap">
                      <Wind size={11} className={microIconClass} />
                      {weather.windKmh}km/h
                    </span>
                  </>
                )}
              </div>

              {!embedded && width >= 263 && weather && weather.hourly.length > 0 && (
                <div className="flex shrink-0 items-center gap-1">
                  {(weather.hourly24?.length ? weather.hourly24.slice(1) : weather.hourly).slice(0, Math.max(0, Math.floor((width - 197) / 66))).map((pt) => (
                    <div
                      key={pt.hour}
                      className="flex items-center gap-0.5 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums"
                      style={{ background: subtlePillBg, boxShadow: subtlePillBorder, color: subtlePillInk }}
                    >
                      <span style={{ color: secondaryInk }}>{pt.hour.slice(0, 2)}时</span>
                      <span>{formatTemp(pt.tempC, unit)}°</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

interface WeatherClockWidgetProps {
  widget: DesktopWidget;
  settings: AppSettings;
  wallpaper: WallpaperInfo;
  refreshNonce: number;
  isExpanded?: boolean;
  onMoveWidget: (widgetId: string, x: number, y: number) => void;
  onDragActiveChange: (active: boolean) => void;
  onContextMenu: (e: React.MouseEvent, widget: DesktopWidget) => void;
  onOpenCityPicker: (widgetId: string) => void;
  onExpandWeather: (widgetId: string, origin: WeatherExpandOrigin) => void;
}

// Keep minute changes and the seconds spring on the same boundary tick.
// Preview and expanded faces still use their caller-provided Date.
const LiveSeconds = React.createContext<string | null>(null);
function ClockSeconds({ fallback }: { fallback: Date }) {
  const value = React.useContext(LiveSeconds) ?? String(fallback.getSeconds()).padStart(2, '0');
  return (
    <span data-clock-seconds={value} className="inline-flex shrink-0 items-baseline font-medium opacity-75"
      style={{ fontSize: 'clamp(11px, 0.48em, 22px)', letterSpacing: 'normal' }}>
      :<SpringNumber value={value} />
    </span>
  );
}
const MinuteFace = React.memo(WeatherClockFace);

const LiveWeatherClockFace: React.FC<Omit<WeatherClockFaceProps, 'now'>> = (props) => {
  const showSeconds = props.config.showSeconds ?? false;
  const now = useSharedClock(showSeconds);
  const minute = Math.floor(now.getTime() / 60000);
  const offset = now.getTimezoneOffset();
  const faceTime = useMemo(() => new Date(minute * 60000), [minute, offset]);
  if (!showSeconds) return <MinuteFace {...props} now={faceTime} />;
  return <LiveSeconds.Provider value={String(now.getSeconds()).padStart(2, '0')}>
    <MinuteFace {...props} now={faceTime} />
  </LiveSeconds.Provider>;
};

export const WeatherClockWidget: React.FC<WeatherClockWidgetProps> = React.memo(({
  widget,
  settings,
  wallpaper,
  refreshNonce,
  isExpanded = false,
  onMoveWidget,
  onDragActiveChange,
  onContextMenu,
  onOpenCityPicker,
  onExpandWeather,
}) => {
  const metrics = computeWidgetMetrics(widget, settings);
  const cfg = (widget.config as WeatherClockConfig | undefined) ?? {};
  const styleId = resolveWeatherClockStyleId(cfg.style);
  const { weather, loading } = useWeatherData({
    city: cfg.city,
    latitude: cfg.latitude,
    longitude: cfg.longitude,
    refreshNonce,
  });

  const handleCityClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onOpenCityPicker(widget.id);
  };

  const handleCardClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement | null)?.closest('[data-city-trigger="true"]')) return;
    const cardRect = { x: widget.x, y: widget.y, width: metrics.width, height: metrics.height };
    onExpandWeather(widget.id, {
      widgetId: widget.id,
      cardRect,
      cardRadius: getStyleMorphRadius(styleId, cardRect.width, cardRect.height, settings.cardRadius),
      styleId,
    });
  };

  const snapRadius = useMemo(
    () => getStyleMorphRadius(styleId, metrics.width, metrics.height, settings.cardRadius),
    [styleId, metrics.width, metrics.height, settings.cardRadius]
  );

  return (
    <WidgetFrame {...{widget,settings,wallpaper,isExpanded,onMoveWidget,onDragActiveChange,onContextMenu,styleId,snapRadius}}
      onClick={handleCardClick}>
      {(dragX, dragY) => (
        <LiveWeatherClockFace
          styleId={styleId}
          width={metrics.width}
          height={metrics.height}
          cols={metrics.cols}
          rows={metrics.rows}
          config={cfg}
          settings={settings}
          wallpaper={wallpaper}
          weather={weather}
          loading={loading}
          dragX={dragX}
          dragY={dragY}
          onCityClick={handleCityClick}
        />
      )}
    </WidgetFrame>
  );
});
