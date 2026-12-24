import {
  CabinetLayout,
  CustomWidgetConfig,
  CustomWidgetEntry,
  DesktopWidget,
  FileCabinetConfig,
  WeatherClockConfig,
  WeatherClockStyleId,
  WidgetKind,
  UtilityKind,
  UtilityConfig,
} from '../types';

export interface WidgetSizeOption {
  cols: number;
  rows: number;
  label: string;
}

export interface WidgetStylePreset {
  id: string;
  name: string;
  shapeLabel: string;
  densityLabel: string;
  defaultCols: number;
  defaultRows: number;
  supportedSizes: WidgetSizeOption[];
}

export interface WidgetTypeDefinition {
  kind: WidgetKind;
  name: string;
  defaultStyleId: string;
  supportsDetailPanel: boolean;
  styles: WidgetStylePreset[];
  createDefaultConfig: (styleId?: string, count?: number) => WeatherClockConfig | FileCabinetConfig | UtilityConfig | CustomWidgetConfig;
}

export const WEATHER_CLOCK_STYLES: ReadonlyArray<
  WidgetStylePreset & { id: WeatherClockStyleId }
> = [
  {
    id: 'bento-hero',
    name: '经典双栏',
    shapeLabel: '圆角卡片',
    densityLabel: '均衡',
    defaultCols: 4,
    defaultRows: 2,
    supportedSizes: [
      { cols: 2, rows: 1, label: '2×1 紧凑' },
      { cols: 2, rows: 2, label: '2×2 方形' },
      { cols: 4, rows: 1, label: '4×1 横条' },
      { cols: 4, rows: 2, label: '4×2 完整' },
    ],
  },
  {
    id: 'pixel-scallop',
    name: '花瓣表盘',
    shapeLabel: '花瓣异形',
    densityLabel: '精炼',
    defaultCols: 2,
    defaultRows: 2,
    supportedSizes: [
      { cols: 2, rows: 2, label: '2×2 表盘' },
      { cols: 3, rows: 3, label: '3×3 舒展' },
    ],
  },
  {
    id: 'kinetic-pill',
    name: '胶囊双岛',
    shapeLabel: '跑道胶囊',
    densityLabel: '轻盈',
    defaultCols: 4,
    defaultRows: 1,
    supportedSizes: [
      { cols: 2, rows: 1, label: '2×1 短胶囊' },
      { cols: 3, rows: 1, label: '3×1 中胶囊' },
      { cols: 4, rows: 1, label: '4×1 长胶囊' },
    ],
  },
  {
    id: 'sunburst-dial',
    name: '晨昏日晷',
    shapeLabel: '日轨圆拱',
    densityLabel: '天象',
    defaultCols: 2,
    defaultRows: 2,
    supportedSizes: [
      { cols: 2, rows: 2, label: '2×2 圆形' },
      { cols: 3, rows: 2, label: '3×2 拱穹' },
    ],
  },
  {
    id: 'stacked-editorial',
    name: '叠字海报',
    shapeLabel: '非对称叶形',
    densityLabel: '视觉',
    defaultCols: 2,
    defaultRows: 2,
    supportedSizes: [
      { cols: 2, rows: 2, label: '2×2 叠字' },
      { cols: 2, rows: 3, label: '2×3 竖版' },
      { cols: 3, rows: 2, label: '3×2 宽版' },
    ],
  },
  {
    id: 'atmospheric-ribbon',
    name: '气象看板',
    shapeLabel: '天色曲线',
    densityLabel: '丰富',
    defaultCols: 4,
    defaultRows: 2,
    supportedSizes: [
      { cols: 3, rows: 2, label: '3×2 紧凑' },
      { cols: 4, rows: 2, label: '4×2 标准' },
      { cols: 4, rows: 3, label: '4×3 全览' },
    ],
  },
];

export const FILE_CABINET_STYLES: ReadonlyArray<WidgetStylePreset & { id: CabinetLayout }> = [
  {
    id: 'list',
    name: '列表式',
    shapeLabel: '清单卡片',
    densityLabel: '高密度',
    defaultCols: 3,
    defaultRows: 3,
    supportedSizes: [
      { cols: 2, rows: 2, label: '2×2 精巧' },
      { cols: 3, rows: 2, label: '3×2 横版' },
      { cols: 3, rows: 3, label: '3×3 标准' },
      { cols: 4, rows: 3, label: '4×3 宽大' },
      { cols: 3, rows: 4, label: '3×4 高柜' },
      { cols: 4, rows: 4, label: '4×4 工作台' },
    ],
  },
  {
    id: 'card',
    name: '卡片式',
    shapeLabel: '双栏卡片',
    densityLabel: '均衡',
    defaultCols: 3,
    defaultRows: 3,
    supportedSizes: [
      { cols: 2, rows: 2, label: '2×2 精巧' },
      { cols: 3, rows: 2, label: '3×2 横版' },
      { cols: 3, rows: 3, label: '3×3 标准' },
      { cols: 4, rows: 3, label: '4×3 宽大' },
      { cols: 3, rows: 4, label: '3×4 高柜' },
      { cols: 4, rows: 4, label: '4×4 工作台' },
    ],
  },
  {
    id: 'compact',
    name: '紧凑网格',
    shapeLabel: '图标阵列',
    densityLabel: '精简',
    defaultCols: 3,
    defaultRows: 3,
    supportedSizes: [
      { cols: 2, rows: 2, label: '2×2 精巧' },
      { cols: 3, rows: 2, label: '3×2 横版' },
      { cols: 3, rows: 3, label: '3×3 标准' },
      { cols: 4, rows: 3, label: '4×3 宽大' },
      { cols: 3, rows: 4, label: '3×4 高柜' },
      { cols: 4, rows: 4, label: '4×4 工作台' },
    ],
  },
];

function preset(
  id: string,
  name: string,
  shapeLabel: string,
  ...sizes: [number, number][]
): WidgetStylePreset {
  const [defaultCols, defaultRows] = sizes[0];
  return {
    id,
    name,
    shapeLabel,
    densityLabel: '',
    defaultCols,
    defaultRows,
    supportedSizes: sizes.map(([cols, rows]) => ({ cols, rows, label: `${cols}×${rows}` })),
  };
}

function utility(kind: UtilityKind, name: string, ...styles: WidgetStylePreset[]): WidgetTypeDefinition {
  const defaultStyleId = styles[0].id;
  return {kind, name, defaultStyleId, styles, supportsDetailPanel: kind === 'todo' || kind === 'controls' || kind === 'mail' || kind === 'calendar',
    createDefaultConfig: (id) => ({style: styles.find(s => s.id === id)?.id ?? defaultStyleId,
      ...(kind === 'memo' ? {text: ''} : kind === 'todo' ? {tasks: []} : {})})};
}

export const WIDGET_REGISTRY: Record<WidgetKind, WidgetTypeDefinition> = {
  calendar: utility('calendar', '日历',
    preset('month', '月历', '完整月视图', [3, 3], [3, 2], [4, 3], [4, 4]),
    preset('week', '一周', '周条带', [3, 2], [4, 2], [4, 1]),
    preset('date', '日签', '极简大字', [2, 2], [2, 1], [3, 2]),
    preset('agenda', '日程双栏', '徽章进度', [3, 2], [4, 2], [2, 2])),
  music: utility('music', '音乐',
    preset('record', '黑胶唱片', '旋转黑胶', [3, 2], [2, 2], [4, 2]),
    preset('bar', '播放条', '紧凑横条', [4, 1], [3, 1], [3, 2], [4, 2]),
    preset('pill', '流光胶囊', '声纹媒体卡', [4, 2], [3, 2], [4, 1])),
  resources: utility('resources', '系统监控',
    preset('meters', '仪表盘', '进度条网格', [3, 2], [2, 1], [3, 1], [4, 1], [2, 2], [2, 3], [3, 3], [4, 2], [4, 3], [4, 4]),
    preset('icons', '图标', '徽章卡片', [3, 2], [2, 1], [3, 1], [4, 1], [2, 2], [2, 3], [3, 3], [4, 2], [4, 3]),
    preset('rings', '圈环', '环形仪表', [3, 2], [2, 1], [3, 1], [4, 1], [2, 2], [2, 3], [3, 3], [4, 2], [4, 3], [4, 4]),
    preset('graph', '性能曲线', '实时波形', [4, 3], [2, 2], [3, 2], [3, 3], [4, 2], [4, 4]),
    preset('bento', '拼图看板', '非对称拼图', [4, 2], [3, 2], [4, 3])),
  controls: utility('controls', '控制中心',
    preset('panel', '控制面板', '全能面板', [4, 2], [3, 2], [3, 3], [4, 3], [4, 4]),
    preset('pills', '竖条滑块', '竖向胶囊', [2, 2], [3, 2], [4, 2], [2, 3]),
    preset('dock', '快捷条', '单行工具条', [4, 1], [3, 1], [2, 1])),
  notifications: utility('notifications', '通知中心',
    preset('recent', '最近通知', '通知列表', [4, 2], [2, 2], [4, 4]),
    preset('unread', '仅未读', '未读通知', [2, 2], [4, 2], [4, 4])),
  mail: utility('mail', '邮箱',
    preset('inbox', '收件箱', '完整列表', [4, 3], [3, 3], [3, 2], [4, 2], [4, 4]),
    preset('compact', '精简列表', '紧凑列表', [3, 2], [2, 2], [4, 2], [3, 3]),
    preset('badge', '未读徽章', '计数卡片', [2, 2], [2, 1], [3, 1]),
    preset('cards', '速览卡片', '头像卡片', [3, 3], [4, 3], [4, 2])),
  memo: utility('memo', '备忘录',
    preset('paper', '横线纸', '信纸排版', [3, 3], [2, 2], [3, 2], [4, 3], [4, 4]),
    preset('plain', '便签', '纯净便签', [2, 2], [3, 2], [3, 3], [4, 3])),
  todo: utility('todo', '待办',
    preset('check', '清单', '极简清单', [3, 3], [2, 2], [3, 2], [4, 3], [4, 4]),
    preset('progress', '进度环', '圆环统计', [3, 2], [2, 2], [3, 3], [4, 3]),
    preset('cards', '胶囊看板', '进度胶囊', [3, 2], [3, 3], [4, 2], [4, 3])),
  'weather-clock': {
    kind: 'weather-clock',
    name: '天气时钟',
    defaultStyleId: 'bento-hero',
    supportsDetailPanel: true,
    styles: [...WEATHER_CLOCK_STYLES],
    createDefaultConfig: (styleId) => ({
      style: resolveWeatherClockStyleId(styleId),
      use24Hour: true,
      showSeconds: false,
      unit: 'C',
    }),
  },
  'file-cabinet': {
    kind: 'file-cabinet',
    name: '文件柜',
    defaultStyleId: 'list',
    supportsDetailPanel: false,
    styles: [...FILE_CABINET_STYLES],
    createDefaultConfig: (styleId, count = 0) => ({
      title: count === 0 ? '文件柜' : `文件柜 ${count + 1}`,
      layout: (FILE_CABINET_STYLES.some((s) => s.id === styleId)
        ? styleId
        : 'list') as CabinetLayout,
      items: [],
    }),
  },
  custom: {
    kind: 'custom',
    name: '自定义',
    defaultStyleId: 'default',
    supportsDetailPanel: false,
    styles: [preset('default', '默认', '自定义', [2, 2], [2, 1], [3, 2], [4, 2], [3, 3], [4, 3])],
    createDefaultConfig: (styleId) => ({
      widgetId: '',
      style: styleId || 'default',
      settings: {},
    }),
  },
};

export function resolveCustomWidgetStyles(entry: CustomWidgetEntry): WidgetStylePreset[] {
  const m = entry.manifest;
  if (!m.styles || m.styles.length === 0) {
    return [
      {
        id: 'default',
        name: m.name,
        shapeLabel: '自定义',
        densityLabel: '',
        defaultCols: m.defaultCols,
        defaultRows: m.defaultRows,
        supportedSizes: [{ cols: m.defaultCols, rows: m.defaultRows, label: `${m.defaultCols}×${m.defaultRows}` }],
      },
    ];
  }
  return m.styles.map((s) => ({
    id: s.id,
    name: s.name,
    shapeLabel: s.shapeLabel || '自定义',
    densityLabel: '',
    defaultCols: s.defaultCols,
    defaultRows: s.defaultRows,
    supportedSizes: (s.supportedSizes && s.supportedSizes.length > 0
      ? s.supportedSizes
      : [{ cols: s.defaultCols, rows: s.defaultRows }]
    ).map((sz) => ({
      cols: sz.cols,
      rows: sz.rows,
      label: sz.label || `${sz.cols}×${sz.rows}`,
    })),
  }));
}

export function getWidgetDefinition(kind: WidgetKind): WidgetTypeDefinition {
  return WIDGET_REGISTRY[kind];
}

export function resolveWeatherClockStyleId(raw?: string): WeatherClockStyleId {
  if (raw && WEATHER_CLOCK_STYLES.some((s) => s.id === raw)) {
    return raw as WeatherClockStyleId;
  }
  return 'bento-hero';
}

export function getWeatherClockStyle(styleId?: string): WidgetStylePreset & { id: WeatherClockStyleId } {
  const resolved = resolveWeatherClockStyleId(styleId);
  return WEATHER_CLOCK_STYLES.find((s) => s.id === resolved) ?? WEATHER_CLOCK_STYLES[0];
}

export function getWidgetStyleId(widget: DesktopWidget): string {
  if (widget.kind === 'file-cabinet') {
    const cfg = widget.config as FileCabinetConfig | undefined;
    return cfg?.layout && FILE_CABINET_STYLES.some((s) => s.id === cfg.layout) ? cfg.layout : 'list';
  }
  if (widget.kind === 'custom') {
    const cfg = widget.config as CustomWidgetConfig | undefined;
    return cfg?.style || 'default';
  }
  if (widget.kind !== 'weather-clock') {
    const def = getWidgetDefinition(widget.kind);
    return def.styles.find(s => s.id === (widget.config as UtilityConfig)?.style)?.id ?? def.defaultStyleId;
  }
  const cfg = widget.config as WeatherClockConfig | undefined;
  return resolveWeatherClockStyleId(cfg?.style);
}

/**
 * Resolve the target grid size when switching a widget's style.
 * Keeps current dimensions if the new style supports them; otherwise picks the style's default size.
 */
export function resolveStyleGridSize(
  kind: WidgetKind,
  styleId: string,
  currentCols: number,
  currentRows: number,
  preferDefault = false
): { cols: number; rows: number } {
  const def = getWidgetDefinition(kind);
  const style = def.styles.find((s) => s.id === styleId) ?? def.styles[0];
  if (!style) return { cols: currentCols, rows: currentRows };
  if (!preferDefault) {
    const matches = style.supportedSizes.some(
      (sz) => sz.cols === currentCols && sz.rows === currentRows
    );
    if (matches) return { cols: currentCols, rows: currentRows };
  }
  return { cols: style.defaultCols, rows: style.defaultRows };
}
