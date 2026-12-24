import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { UtilityFace } from './UtilityWidget';
import { FileCabinetFace } from './FileCabinetWidget';
import { CustomWidgetFace } from './CustomWidget';
import { CustomExtensionsModal, CustomExtensionsTab } from './CustomExtensionsModal';
import { materials, resolveMaterialMeta } from './WallpaperGlass';
import { Bell, BookOpen, CalendarDays, Music2, Activity, SlidersHorizontal, Mail, StickyNote, ListChecks, Archive, Check, CloudSun, FolderOpen, Grid2x2, LayoutGrid, List, Puzzle, Sparkles, Upload, X } from 'lucide-react';
import {
  AppSettings,
  CabinetLayout,
  CustomWidgetConfig,
  CustomWidgetEntry,
  DesktopWidget,
  WallpaperInfo,
  WeatherClockConfig,
  WeatherClockStyleId,
  WidgetKind,
} from '../types';
import {
  extensionsCreateSample,
  extensionsImportWidget,
  extensionsOpenDir,
  useCustomExtensions,
} from '../bridge/extensions';
import { computeWidgetMetrics } from '../utils/layout';
import { getCachedWeatherSnapshot, WeatherSnapshot } from '../utils/weather';
import { useSharedClock } from '../utils/useSharedClock';
import {
  FILE_CABINET_STYLES,
  getWidgetDefinition,
  getWidgetStyleId,
  resolveStyleGridSize,
  WEATHER_CLOCK_STYLES,
} from '../widgets/registry';
import { WeatherClockFace } from './WeatherClockWidget';
import { ScrollArea } from './ScrollArea';
import { SharedPill } from '../motion/primitives';
import { EASINGS, SPRINGS } from '../motion/tokens';

export type WidgetGalleryTarget =
  | { mode: 'create'; kind: WidgetKind }
  | { mode: 'switch'; widgetId: string };

interface WidgetGalleryModalProps {
  target: WidgetGalleryTarget;
  widget?: DesktopWidget | null;
  settings: AppSettings;
  wallpaper: WallpaperInfo;
  cachedWeather?: WeatherSnapshot | null;
  onCreateWidget: (kind: WidgetKind, styleId: string, cols: number, rows: number) => void;
  onCreateCustomWidget?: (widgetId: string, styleId: string, cols: number, rows: number) => void;
  onSwitchWidgetStyle: (widgetId: string, styleId: string, cols: number, rows: number) => void;
  onApplyMaterial?: (material: AppSettings['material']) => void;
  onClose: () => void;
}

const FALLBACK_PREVIEW_WEATHER: WeatherSnapshot = {
  city: '北京',
  tempC: 22,
  apparentC: 21,
  highC: 25,
  lowC: 14,
  humidity: 48,
  windKmh: 11,
  windDirectionDeg: 135,
  precipProb: 10,
  sunrise: '2026-06-01T05:18',
  sunset: '2026-06-01T19:34',
  condition: '晴',
  glyph: 'clear-day',
  isDay: true,
  hourly: [
    { hour: '14:00', tempC: 23, glyph: 'clear-day', precipProb: 5 },
    { hour: '16:00', tempC: 24, glyph: 'partly-day', precipProb: 10 },
    { hour: '18:00', tempC: 21, glyph: 'partly-day', precipProb: 15 },
    { hour: '20:00', tempC: 18, glyph: 'clear-night', precipProb: 5 },
  ],
  hourly24: [
    { hour: '现在', tempC: 22, glyph: 'clear-day', precipProb: 5 },
    { hour: '15:00', tempC: 24, glyph: 'clear-day', precipProb: 5 },
    { hour: '16:00', tempC: 25, glyph: 'partly-day', precipProb: 10 },
    { hour: '17:00', tempC: 23, glyph: 'partly-day', precipProb: 10 },
    { hour: '18:00', tempC: 21, glyph: 'partly-day', precipProb: 15 },
    { hour: '19:00', tempC: 19, glyph: 'clear-night', precipProb: 10 },
  ],
  daily: [
    { date: '2026-06-01', weekday: '今天', highC: 25, lowC: 14, glyph: 'clear-day', condition: '晴', precipProbMax: 10 },
    { date: '2026-06-02', weekday: '周二', highC: 26, lowC: 15, glyph: 'partly-day', condition: '多云', precipProbMax: 20 },
    { date: '2026-06-03', weekday: '周三', highC: 21, lowC: 13, glyph: 'rain', condition: '小雨', precipProbMax: 70 },
    { date: '2026-06-04', weekday: '周四', highC: 24, lowC: 14, glyph: 'clear-day', condition: '晴', precipProbMax: 5 },
  ],
  aqi: { usAqi: 38, pm25: 9.2, pm10: 18, category: '优', color: '#34d399' },
  updatedAt: Date.now(),
};

const galleryIcons: Record<WidgetKind, typeof CloudSun> = {
  'weather-clock': CloudSun, 'file-cabinet': Archive, calendar: CalendarDays,
  music: Music2, resources: Activity, controls: SlidersHorizontal, notifications: Bell, mail: Mail, memo: StickyNote, todo: ListChecks,
  custom: Puzzle,
};

const PREVIEW_BACKDROP =
  'radial-gradient(circle at 76% 24%, rgba(255, 240, 186, 0.72) 0 10%, transparent 24%), ' +
  'radial-gradient(ellipse 84% 66% at 88% 104%, rgba(24, 96, 184, 0.78) 54%, transparent 72%), ' +
  'radial-gradient(ellipse 88% 72% at 12% 106%, rgba(84, 174, 228, 0.72) 60%, transparent 76%), ' +
  'linear-gradient(142deg, #7478dc, #eba2ba 52%, #f4d39c)';

export const WidgetGalleryModal: React.FC<WidgetGalleryModalProps> = ({
  target,
  widget = null,
  settings,
  wallpaper,
  cachedWeather = null,
  onCreateWidget,
  onCreateCustomWidget,
  onSwitchWidgetStyle,
  onApplyMaterial,
  onClose,
}) => {
  const { materials: customMaterials, widgets: customWidgets } = useCustomExtensions();
  const [extModalTab, setExtModalTab] = useState<CustomExtensionsTab | null>(null);
  const [selectedCustomWidgetId, setSelectedCustomWidgetId] = useState<string>(
    () => (widget?.kind === 'custom' ? (widget.config as CustomWidgetConfig | undefined)?.widgetId ?? '' : '')
  );
  const isSwitch = target.mode === 'switch' && !!widget;
  const [activeKind, setActiveKind] = useState<WidgetKind>(
    isSwitch && widget ? widget.kind : target.mode === 'create' ? target.kind : 'weather-clock'
  );
  const [previewMaterial, setPreviewMaterial] = useState<AppSettings['material']>(settings.material);
  const previewSettings = useMemo(
    () => (previewMaterial === settings.material ? settings : { ...settings, material: previewMaterial }),
    [settings, previewMaterial]
  );
  const materialTabs = useMemo(() => {
    const curName = resolveMaterialMeta(settings.material, customMaterials).name;
    if (settings.material === 'google') {
      return [
        { id: 'google' as const, label: 'Material 3' },
        { id: 'liquid' as const, label: '液态玻璃' },
      ];
    }
    return [
      { id: settings.material, label: curName },
      { id: 'google' as const, label: 'Material 3' },
    ];
  }, [settings.material, customMaterials]);

  const initialStyle = useMemo(() => {
    if (isSwitch && widget) return getWidgetStyleId(widget);
    return getWidgetDefinition(activeKind).defaultStyleId;
  }, [isSwitch, widget, activeKind]);

  const [selectedStyleId, setSelectedStyleId] = useState<string>(initialStyle);
  const [selectedSize, setSelectedSize] = useState<{ cols: number; rows: number }>(() => {
    if (isSwitch && widget) return { cols: widget.cols, rows: widget.rows };
    const def = getWidgetDefinition(activeKind);
    const st = def.styles[0];
    return { cols: st.defaultCols, rows: st.defaultRows };
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const now = useSharedClock(false);
  const widgetCfg =
    widget && widget.kind === 'weather-clock'
      ? ((widget.config as WeatherClockConfig | undefined) ?? {})
      : {};

  const previewWeather = useMemo(() => {
    return (
      cachedWeather ??
      getCachedWeatherSnapshot({
        city: widgetCfg.city,
        latitude: widgetCfg.latitude,
        longitude: widgetCfg.longitude,
      }) ??
      FALLBACK_PREVIEW_WEATHER
    );
  }, [cachedWeather, widgetCfg.city, widgetCfg.latitude, widgetCfg.longitude]);

  const customCards = useMemo(() => {
    const list = isSwitch && selectedCustomWidgetId
      ? customWidgets.filter((w) => w.id === selectedCustomWidgetId)
      : customWidgets;
    return list.flatMap((entry) =>
      (entry.manifest.styles?.length
        ? entry.manifest.styles
        : [{
            id: 'default',
            name: entry.manifest.name,
            shapeLabel: '自定义',
            defaultCols: entry.manifest.defaultCols,
            defaultRows: entry.manifest.defaultRows,
            supportedSizes: [{ cols: entry.manifest.defaultCols, rows: entry.manifest.defaultRows }],
          }]
      ).map((style) => ({ entry, style }))
    );
  }, [customWidgets, isSwitch, selectedCustomWidgetId]);

  const activeCustomCard = useMemo(() => {
    if (activeKind !== 'custom') return null;
    return (
      customCards.find(
        (c) =>
          c.entry.id === selectedCustomWidgetId && c.style.id === selectedStyleId
      ) ?? customCards[0] ?? null
    );
  }, [activeKind, customCards, selectedCustomWidgetId, selectedStyleId]);

  useEffect(() => {
    if (activeKind === 'custom' && activeCustomCard) {
      if (selectedCustomWidgetId !== activeCustomCard.entry.id) {
        setSelectedCustomWidgetId(activeCustomCard.entry.id);
      }
      if (selectedStyleId !== activeCustomCard.style.id) {
        setSelectedStyleId(activeCustomCard.style.id);
        setSelectedSize({
          cols: activeCustomCard.style.defaultCols,
          rows: activeCustomCard.style.defaultRows,
        });
      }
    }
  }, [activeKind, activeCustomCard, selectedCustomWidgetId, selectedStyleId]);

  const def = getWidgetDefinition(activeKind);
  const KindIcon = galleryIcons[activeKind];
  const activeStylePreset = useMemo(() => {
    if (activeKind === 'custom' && activeCustomCard) {
      const s = activeCustomCard.style;
      return {
        id: s.id,
        name: s.name,
        shapeLabel: s.shapeLabel || '自定义',
        densityLabel: '',
        defaultCols: s.defaultCols,
        defaultRows: s.defaultRows,
        supportedSizes: (s.supportedSizes?.length
          ? s.supportedSizes
          : [{ cols: s.defaultCols, rows: s.defaultRows }]
        ).map((sz) => ({ cols: sz.cols, rows: sz.rows, label: sz.label || `${sz.cols}×${sz.rows}` })),
      };
    }
    return def.styles.find((s) => s.id === selectedStyleId) ?? def.styles[0];
  }, [activeKind, activeCustomCard, def.styles, selectedStyleId]);

  const handleSelectKind = (kind: WidgetKind) => {
    setActiveKind(kind);
    if (kind === 'custom') {
      const first = customWidgets[0];
      const st = first?.manifest.styles?.[0];
      setSelectedCustomWidgetId(first?.id ?? '');
      setSelectedStyleId(st?.id ?? 'default');
      setSelectedSize({
        cols: st?.defaultCols ?? first?.manifest.defaultCols ?? 2,
        rows: st?.defaultRows ?? first?.manifest.defaultRows ?? 2,
      });
      return;
    }
    const nextDef = getWidgetDefinition(kind);
    const first = nextDef.styles[0];
    setSelectedStyleId(first.id);
    setSelectedSize({ cols: first.defaultCols, rows: first.defaultRows });
  };

  const handleSelectStyle = (styleId: string) => {
    setSelectedStyleId(styleId);
    const nextSize = resolveStyleGridSize(
      activeKind,
      styleId,
      selectedSize.cols,
      selectedSize.rows,
      true
    );
    setSelectedSize(nextSize);
  };

  const [desktopFiles, setDesktopFiles] = React.useState(false);
  const handleConfirm = (styleId = selectedStyleId, size = selectedSize, customWidgetId = selectedCustomWidgetId) => {
    if (isSwitch && widget) {
      onSwitchWidgetStyle(widget.id, styleId, size.cols, size.rows);
    } else if (activeKind === 'custom') {
      const targetId = customWidgetId || activeCustomCard?.entry.id;
      if (!targetId) return;
      onCreateCustomWidget?.(targetId, styleId, size.cols, size.rows);
    } else {
      onCreateWidget(activeKind, activeKind === "file-cabinet" && desktopFiles ? "desktop:" + styleId : styleId, size.cols, size.rows);
    }
    onClose();
  };

  return (
    <motion.div
      data-overlay="WidgetGalleryModal"
      className="md3-scrim fixed inset-0 z-[86] flex items-center justify-center"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      onClick={onClose}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label={isSwitch ? '切换小组件样式' : '小组件样式库'}
        onClick={(e) => e.stopPropagation()}
        initial={{ opacity: 0, scale: 0.95, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 4, transition: { duration: 0.14, ease: EASINGS.exit } }}
        transition={SPRINGS.smooth}
        className="md3-dialog flex max-h-[88vh] w-[min(860px,94vw)] flex-col overflow-hidden"
      >
        {/* Header */}
        <header className="flex items-center justify-between gap-3 px-6 pb-3 pt-5">
          <div className="flex items-center gap-3">
            <span className="md3-icon-badge" aria-hidden>
              <KindIcon size={18} />
            </span>
            <h2 className="text-[19px] font-medium tracking-tight">
              {isSwitch ? `${def.name}样式` : '小组件样式库'}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <div className="md3-segmented" role="group" aria-label="预览材质">
              {materialTabs.map((tab) => {
                const active = previewMaterial === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setPreviewMaterial(tab.id)}
                  >
                    {active && (
                      <SharedPill layoutId="gallery-material-pill" className="md3-segment-pill" />
                    )}
                    <span className="relative z-10 inline-flex items-center gap-1">
                      {tab.id === 'google' && <Sparkles size={11} />}
                      {tab.label}
                    </span>
                  </button>
                );
              })}
            </div>
            {onApplyMaterial && previewMaterial !== settings.material && (
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                transition={SPRINGS.snappy}
                onClick={() => onApplyMaterial(previewMaterial)}
                className="md3-btn md3-btn-tonal min-h-[34px] px-3 text-[12px]"
              >
                应用材质
              </motion.button>
            )}
            <button
              type="button"
              aria-label="关闭"
              className="md3-icon-btn"
              onClick={onClose}
            >
              <X size={18} />
            </button>
          </div>
        </header>

        {!isSwitch && <nav className="mx-6 mb-3 flex flex-wrap gap-1 rounded-[20px] bg-[var(--md-sys-color-surface-container-highest)] p-1">
          {(Object.keys(galleryIcons) as WidgetKind[]).map(kind=>{
            const Icon = galleryIcons[kind];
            return <button key={kind} type="button" aria-pressed={activeKind===kind} onClick={()=>handleSelectKind(kind)}
              className="relative flex h-9 flex-auto cursor-pointer items-center justify-center gap-1.5 rounded-full px-2 text-[13px] font-semibold hover:bg-[var(--md-sys-color-surface)]">
              {activeKind===kind && <SharedPill layoutId="gallery-kind-pill" className="md3-segment-pill"/>}
              <Icon size={15} className="relative"/><span className="relative">{getWidgetDefinition(kind).name}</span>
            </button>
          })}
        </nav>}

        {/* Visual Preview Grid */}
        <ScrollArea className="flex-auto min-h-0" contentClassName="px-6 pb-4 pt-1" trackInset={8}>
          {activeKind === 'custom' ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="md3-btn md3-btn-tonal px-3 py-1.5 text-[12px]"
                  onClick={() => void extensionsImportWidget()}
                >
                  <Upload size={13} />
                  <span>导入小组件…</span>
                </button>
                <button
                  type="button"
                  className="md3-btn md3-btn-outlined px-3 py-1.5 text-[12px]"
                  onClick={() => void extensionsCreateSample('widget')}
                >
                  <Sparkles size={13} />
                  <span>创建示例</span>
                </button>
                <button
                  type="button"
                  className="md3-btn md3-btn-outlined px-3 py-1.5 text-[12px]"
                  onClick={() => void extensionsOpenDir('widget')}
                >
                  <FolderOpen size={13} />
                  <span>打开目录</span>
                </button>
                <button
                  type="button"
                  className="md3-btn md3-btn-text px-2.5 py-1.5 text-[12px]"
                  onClick={() => setExtModalTab('spec')}
                >
                  <BookOpen size={13} />
                  <span>开发规范</span>
                </button>
              </div>

              {customCards.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 rounded-[22px] bg-[var(--md-sys-color-surface-container-low)] px-6 py-14 text-center">
                  <Puzzle size={30} className="opacity-45" />
                  <span className="text-[14px] font-medium opacity-80">暂无自定义小组件</span>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {customCards.map(({ entry, style }) => {
                    const active =
                      activeCustomCard?.entry.id === entry.id &&
                      activeCustomCard?.style.id === style.id;
                    const size = active
                      ? selectedSize
                      : { cols: style.defaultCols, rows: style.defaultRows };
                    const previewMetrics = computeWidgetMetrics(size, previewSettings);
                    const scale = Math.min(236 / previewMetrics.width, 136 / previewMetrics.height, 0.85);
                    const previewWidget: DesktopWidget = {
                      id: `preview-${entry.id}-${style.id}`,
                      kind: 'custom',
                      x: 0,
                      y: 0,
                      cols: size.cols,
                      rows: size.rows,
                      config: {
                        widgetId: entry.id,
                        style: style.id,
                        settings: entry.manifest.defaultConfig || {},
                      },
                    };
                    return (
                      <motion.button
                        key={`${entry.id}-${style.id}`}
                        type="button"
                        whileTap={{ scale: 0.985 }}
                        transition={SPRINGS.snappy}
                        aria-pressed={active}
                        onClick={() => {
                          setSelectedCustomWidgetId(entry.id);
                          setSelectedStyleId(style.id);
                          setSelectedSize({ cols: style.defaultCols, rows: style.defaultRows });
                        }}
                        onDoubleClick={() =>
                          handleConfirm(
                            style.id,
                            { cols: style.defaultCols, rows: style.defaultRows },
                            entry.id
                          )
                        }
                        className="group relative flex cursor-pointer flex-col overflow-hidden rounded-[22px] p-2.5 text-left transition-colors"
                        style={{
                          background: active
                            ? 'var(--md-sys-color-primary-container)'
                            : 'var(--md-sys-color-surface-container-low)',
                          boxShadow: active
                            ? 'inset 0 0 0 2px var(--md-sys-color-primary)'
                            : 'inset 0 0 0 1px color-mix(in srgb, var(--md-sys-color-outline-variant) 55%, transparent)',
                        }}
                      >
                        <div
                          className="relative flex h-[156px] w-full items-center justify-center overflow-hidden rounded-[15px]"
                          style={{
                            backgroundImage: wallpaper.url ? `url("${wallpaper.url}")` : PREVIEW_BACKDROP,
                            backgroundSize: 'cover',
                            backgroundPosition: 'center',
                          }}
                        >
                          <div
                            className="pointer-events-none relative"
                            style={{
                              width: Math.round(previewMetrics.width * scale),
                              height: Math.round(previewMetrics.height * scale),
                            }}
                          >
                            <div
                              style={{
                                width: previewMetrics.width,
                                height: previewMetrics.height,
                                transform: `scale(${scale})`,
                                transformOrigin: 'top left',
                              }}
                            >
                              <CustomWidgetFace
                                widget={previewWidget}
                                entry={entry}
                                width={previewMetrics.width}
                                height={previewMetrics.height}
                                settings={previewSettings}
                                wallpaper={wallpaper}
                                sample
                                interactive={false}
                              />
                            </div>
                          </div>
                          {active && (
                            <span
                              className="absolute right-2.5 top-2.5 inline-flex h-6 w-6 items-center justify-center rounded-full shadow"
                              style={{
                                background: 'var(--md-sys-color-primary)',
                                color: 'var(--md-sys-color-on-primary)',
                              }}
                            >
                              <Check size={14} strokeWidth={3} />
                            </span>
                          )}
                        </div>
                        <div className="mt-2.5 flex items-center justify-between gap-2 px-1">
                          <span
                            className="truncate text-[14px] font-semibold"
                            style={{
                              color: active
                                ? 'var(--md-sys-color-on-primary-container)'
                                : 'var(--md-sys-color-on-surface)',
                            }}
                          >
                            {entry.manifest.styles.length > 1 ? `${entry.manifest.name} · ${style.name}` : entry.manifest.name}
                          </span>
                          <span
                            className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums"
                            style={{
                              background: active
                                ? 'color-mix(in srgb, var(--md-sys-color-primary) 18%, transparent)'
                                : 'var(--md-sys-color-surface-container-highest)',
                              color: active
                                ? 'var(--md-sys-color-on-primary-container)'
                                : 'var(--md-sys-color-on-surface-variant)',
                            }}
                          >
                            {size.cols}×{size.rows}
                          </span>
                        </div>
                      </motion.button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : activeKind === 'weather-clock' ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {WEATHER_CLOCK_STYLES.map((style) => {
                const active = selectedStyleId === style.id;
                const size = active
                  ? selectedSize
                  : { cols: style.defaultCols, rows: style.defaultRows };
                const previewMetrics = computeWidgetMetrics(size, previewSettings);
                // Scale cleanly into a 236 × 124 preview stage so all 6 fit above the fold
                const stageW = 236;
                const stageH = 124;
                const scale = Math.min(
                  stageW / previewMetrics.width,
                  stageH / previewMetrics.height,
                  0.76
                );
                const scaledW = Math.round(previewMetrics.width * scale);
                const scaledH = Math.round(previewMetrics.height * scale);

                return (
                  <motion.button
                    key={style.id}
                    type="button"
                    whileTap={{ scale: 0.985 }}
                    transition={SPRINGS.snappy}
                    onClick={() => handleSelectStyle(style.id)}
                    onDoubleClick={() => {
                      const sz = resolveStyleGridSize(
                        'weather-clock',
                        style.id,
                        selectedSize.cols,
                        selectedSize.rows,
                        true
                      );
                      handleConfirm(style.id, sz);
                    }}
                    aria-pressed={active}
                    className="group relative flex cursor-pointer flex-col overflow-hidden rounded-[20px] p-2.5 text-left transition-colors"
                    style={{
                      background: active
                        ? 'var(--md-sys-color-primary-container)'
                        : 'var(--md-sys-color-surface-container-low)',
                      boxShadow: active
                        ? 'inset 0 0 0 2px var(--md-sys-color-primary)'
                        : 'inset 0 0 0 1px color-mix(in srgb, var(--md-sys-color-outline-variant) 55%, transparent)',
                    }}
                  >
                    {/* Live Miniature Stage */}
                    <div
                      className="relative flex h-[136px] w-full items-center justify-center overflow-hidden rounded-[14px]"
                      style={{
                        backgroundImage: wallpaper.url
                          ? `url("${wallpaper.url}")`
                          : PREVIEW_BACKDROP,
                        backgroundSize: 'cover',
                        backgroundPosition: 'center',
                      }}
                    >
                      <div
                        className="pointer-events-none relative"
                        style={{ width: scaledW, height: scaledH }}
                      >
                        <div
                          style={{
                            width: previewMetrics.width,
                            height: previewMetrics.height,
                            transform: `scale(${scale})`,
                            transformOrigin: 'top left',
                          }}
                        >
                          <WeatherClockFace
                            styleId={style.id as WeatherClockStyleId}
                            width={previewMetrics.width}
                            height={previewMetrics.height}
                            cols={size.cols}
                            rows={size.rows}
                            config={{
                              ...widgetCfg,
                              style: style.id,
                              showSeconds: false,
                            }}
                            settings={previewSettings}
                            wallpaper={wallpaper}
                            weather={previewWeather}
                            now={now}
                            sample
                            interactive={false}
                          />
                        </div>
                      </div>

                      {active && (
                        <span
                          className="absolute right-2.5 top-2.5 inline-flex h-6 w-6 items-center justify-center rounded-full shadow"
                          style={{
                            background: 'var(--md-sys-color-primary)',
                            color: 'var(--md-sys-color-on-primary)',
                          }}
                        >
                          <Check size={14} strokeWidth={3} />
                        </span>
                      )}
                    </div>

                    {/* Concise Meta Bar */}
                    <div className="mt-2.5 flex items-center justify-between gap-2 px-1">
                      <span
                        className="text-[14px] font-semibold"
                        style={{
                          color: active
                            ? 'var(--md-sys-color-on-primary-container)'
                            : 'var(--md-sys-color-on-surface)',
                        }}
                      >
                        {style.name}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span
                          className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                          style={{
                            background: active
                              ? 'color-mix(in srgb, var(--md-sys-color-primary) 18%, transparent)'
                              : 'var(--md-sys-color-surface-container-highest)',
                            color: active
                              ? 'var(--md-sys-color-on-primary-container)'
                              : 'var(--md-sys-color-on-surface-variant)',
                          }}
                        >
                          {style.shapeLabel}
                        </span>
                        <span
                          className="rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums"
                          style={{
                            background: active
                              ? 'color-mix(in srgb, var(--md-sys-color-primary) 18%, transparent)'
                              : 'var(--md-sys-color-surface-container-highest)',
                            color: active
                              ? 'var(--md-sys-color-on-primary-container)'
                              : 'var(--md-sys-color-on-surface-variant)',
                          }}
                        >
                          {size.cols}×{size.rows}
                        </span>
                      </div>
                    </div>
                  </motion.button>
                );
              })}
            </div>
          ) : activeKind !== 'file-cabinet' ? (
            <div className={'grid grid-cols-1 gap-3 sm:grid-cols-2 ' + (def.styles.length >= 3 ? 'lg:grid-cols-3' : '')}>
              {def.styles.map((style) => {
                const active = selectedStyleId === style.id;
                const size = active ? selectedSize : { cols: style.defaultCols, rows: style.defaultRows };
                const { width, height } = computeWidgetMetrics(size, previewSettings);
                const stageW = def.styles.length >= 3 ? 228 : 340;
                const stageH = def.styles.length >= 3 ? 148 : 188;
                const scale = Math.min(0.92, stageW / width, stageH / height);
                const preview: DesktopWidget = {
                  id: style.id,
                  kind: activeKind,
                  x: 0,
                  y: 0,
                  ...size,
                  config: def.createDefaultConfig(style.id),
                };
                return (
                  <motion.button
                    key={style.id}
                    type="button"
                    whileTap={{ scale: 0.985 }}
                    transition={SPRINGS.snappy}
                    aria-pressed={active}
                    onClick={() => {
                      if (!active) handleSelectStyle(style.id);
                    }}
                    onDoubleClick={() => handleConfirm(style.id, size)}
                    className="group relative flex cursor-pointer flex-col overflow-hidden rounded-[22px] p-2.5 text-left transition-colors"
                    style={{
                      background: active
                        ? 'var(--md-sys-color-primary-container)'
                        : 'var(--md-sys-color-surface-container-low)',
                      boxShadow: active
                        ? 'inset 0 0 0 2px var(--md-sys-color-primary)'
                        : 'inset 0 0 0 1px color-mix(in srgb, var(--md-sys-color-outline-variant) 55%, transparent)',
                    }}
                  >
                    <div
                      className={`relative flex w-full items-center justify-center overflow-hidden rounded-[15px] ${
                        def.styles.length >= 3 ? 'h-[164px]' : 'h-[208px]'
                      }`}
                      style={{
                        backgroundImage: wallpaper.url
                          ? `url("${wallpaper.url}")`
                          : PREVIEW_BACKDROP,
                        backgroundPosition: 'center',
                        backgroundSize: 'cover',
                      }}
                    >
                      <div
                        className="pointer-events-none absolute"
                        style={{ width, height, transform: `scale(${scale})` }}
                      >
                        <UtilityFace widget={preview} settings={previewSettings} wallpaper={wallpaper} sample />
                      </div>
                      {active && (
                        <span
                          className="absolute right-2.5 top-2.5 inline-flex h-6 w-6 items-center justify-center rounded-full shadow"
                          style={{
                            background: 'var(--md-sys-color-primary)',
                            color: 'var(--md-sys-color-on-primary)',
                          }}
                        >
                          <Check size={14} strokeWidth={3} />
                        </span>
                      )}
                    </div>
                    <div className="mt-2.5 flex items-center justify-between gap-2 px-1">
                      <span
                        className="text-[14px] font-semibold"
                        style={{
                          color: active
                            ? 'var(--md-sys-color-on-primary-container)'
                            : 'var(--md-sys-color-on-surface)',
                        }}
                      >
                        {style.name}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {style.shapeLabel && style.shapeLabel !== style.name && (
                          <span
                            className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                            style={{
                              background: active
                                ? 'color-mix(in srgb, var(--md-sys-color-primary) 18%, transparent)'
                                : 'var(--md-sys-color-surface-container-highest)',
                              color: active
                                ? 'var(--md-sys-color-on-primary-container)'
                                : 'var(--md-sys-color-on-surface-variant)',
                            }}
                          >
                            {style.shapeLabel}
                          </span>
                        )}
                        <span
                          className="rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums"
                          style={{
                            background: active
                              ? 'color-mix(in srgb, var(--md-sys-color-primary) 18%, transparent)'
                              : 'var(--md-sys-color-surface-container-highest)',
                            color: active
                              ? 'var(--md-sys-color-on-primary-container)'
                              : 'var(--md-sys-color-on-surface-variant)',
                          }}
                        >
                          {size.cols}×{size.rows}
                        </span>
                      </div>
                    </div>
                  </motion.button>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
              {FILE_CABINET_STYLES.map((style) => {
                const active = selectedStyleId === style.id;
                const size = active
                  ? selectedSize
                  : { cols: style.defaultCols, rows: style.defaultRows };
                const { width, height } = computeWidgetMetrics(size, previewSettings);
                const scale = Math.min(0.86, 224 / width, 152 / height);
                const Icon =
                  style.id === 'list' ? List : style.id === 'card' ? LayoutGrid : Grid2x2;
                return (
                  <motion.button
                    key={style.id}
                    type="button"
                    whileTap={{ scale: 0.985 }}
                    transition={SPRINGS.snappy}
                    aria-pressed={active}
                    onClick={() => handleSelectStyle(style.id)}
                    onDoubleClick={() => {
                      const sz = resolveStyleGridSize(
                        'file-cabinet',
                        style.id,
                        selectedSize.cols,
                        selectedSize.rows,
                        true
                      );
                      handleConfirm(style.id, sz);
                    }}
                    className="group relative flex cursor-pointer flex-col overflow-hidden rounded-[22px] p-2.5 text-left transition-colors"
                    style={{
                      background: active
                        ? 'var(--md-sys-color-primary-container)'
                        : 'var(--md-sys-color-surface-container-low)',
                      boxShadow: active
                        ? 'inset 0 0 0 2px var(--md-sys-color-primary)'
                        : 'inset 0 0 0 1px color-mix(in srgb, var(--md-sys-color-outline-variant) 55%, transparent)',
                    }}
                  >
                    <div
                      className="relative flex h-[168px] w-full items-center justify-center overflow-hidden rounded-[15px]"
                      style={{
                        backgroundImage: wallpaper.url
                          ? `url("${wallpaper.url}")`
                          : PREVIEW_BACKDROP,
                        backgroundSize: 'cover',
                        backgroundPosition: 'center',
                      }}
                    >
                      <div
                        className="pointer-events-none absolute"
                        style={{ width, height, transform: `scale(${scale})` }}
                      >
                        <FileCabinetFace
                          layout={style.id as CabinetLayout}
                          cols={size.cols}
                          rows={size.rows}
                          settings={previewSettings}
                          wallpaper={wallpaper}
                          sample
                        />
                      </div>
                      {active && (
                        <span
                          className="absolute right-2.5 top-2.5 inline-flex h-6 w-6 items-center justify-center rounded-full shadow"
                          style={{
                            background: 'var(--md-sys-color-primary)',
                            color: 'var(--md-sys-color-on-primary)',
                          }}
                        >
                          <Check size={14} strokeWidth={3} />
                        </span>
                      )}
                    </div>
                    <div className="mt-2.5 flex items-center justify-between gap-2 px-1">
                      <span
                        className="inline-flex items-center gap-1.5 text-[14px] font-semibold"
                        style={{
                          color: active
                            ? 'var(--md-sys-color-on-primary-container)'
                            : 'var(--md-sys-color-on-surface)',
                        }}
                      >
                        <Icon size={14} />
                        {style.name}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span
                          className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                          style={{
                            background: active
                              ? 'color-mix(in srgb, var(--md-sys-color-primary) 18%, transparent)'
                              : 'var(--md-sys-color-surface-container-highest)',
                            color: active
                              ? 'var(--md-sys-color-on-primary-container)'
                              : 'var(--md-sys-color-on-surface-variant)',
                          }}
                        >
                          {style.shapeLabel}
                        </span>
                        <span
                          className="rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums"
                          style={{
                            background: active
                              ? 'color-mix(in srgb, var(--md-sys-color-primary) 18%, transparent)'
                              : 'var(--md-sys-color-surface-container-highest)',
                            color: active
                              ? 'var(--md-sys-color-on-primary-container)'
                              : 'var(--md-sys-color-on-surface-variant)',
                          }}
                        >
                          {size.cols}×{size.rows}
                        </span>
                      </div>
                    </div>
                  </motion.button>
                );
              })}
            </div>
          )}
        </ScrollArea>

        {/* Footer: Size Chips + Action */}
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[color-mix(in_srgb,var(--md-sys-color-outline-variant)_55%,transparent)] px-6 py-3.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {!isSwitch && activeKind === 'file-cabinet' && [false,true].map(d =>
              <button type="button" key={String(d)} onClick={() => setDesktopFiles(d)}
                className={'md3-chip cursor-pointer px-3 py-1 text-xs ' + (desktopFiles === d ? 'md3-chip-active' : '')}>
                {d ? '桌面文件' : '手动收纳'}
              </button>)}
            <span className="mr-1 text-[12px] font-medium md3-muted">尺寸</span>
            {activeStylePreset.supportedSizes.map((sz) => {
              const active =
                selectedSize.cols === sz.cols && selectedSize.rows === sz.rows;
              return (
                <button
                  key={`${sz.cols}x${sz.rows}`}
                  type="button"
                  onClick={() => setSelectedSize({ cols: sz.cols, rows: sz.rows })}
                  className={`md3-chip cursor-pointer px-3 py-1 text-[12px] font-medium tabular-nums ${
                    active ? 'md3-chip-active' : ''
                  }`}
                >
                  {sz.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="md3-btn md3-btn-text">
              取消
            </button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              transition={SPRINGS.snappy}
              disabled={activeKind === 'custom' && !activeCustomCard}
              onClick={() => handleConfirm()}
              className="md3-btn md3-btn-filled px-6"
            >
              {isSwitch ? '应用样式' : `添加${activeStylePreset.name}`}
            </motion.button>
          </div>
        </footer>
      </motion.div>

      <AnimatePresence>
        {extModalTab && (
          <CustomExtensionsModal
            initialTab={extModalTab}
            settings={settings}
            onApplyMaterial={(material) => onApplyMaterial?.(material)}
            onAddCustomWidget={(entry: CustomWidgetEntry) => {
              const st = entry.manifest.styles?.[0];
              onCreateCustomWidget?.(
                entry.id,
                st?.id ?? 'default',
                st?.defaultCols ?? entry.manifest.defaultCols,
                st?.defaultRows ?? entry.manifest.defaultRows
              );
              onClose();
            }}
            onClose={() => setExtModalTab(null)}
          />
        )}
      </AnimatePresence>
    </motion.div>
  );
};
