# Aura 自定义外观材质与小组件开发规范

本文档定义 Aura 的本地热加载扩展格式，供用户或 AI Agent（Codex、Claude Code、Antigravity 等）直接编写外观材质与桌面小组件，无需重新编译 Aura。

---

## 1. 目录结构与命名规则

Aura 自动在当前数据目录（默认 `%APPDATA%\Aura`）下扫描扩展：

```text
<data_dir>/
  extensions/
    SPEC.md                    # 本文档（由 Aura 启动或打开规范时自动同步）
    materials/
      <id>/
        material.json          # 必填：材质清单
        style.css              # 可选：自定义 CSS（禁止 @import）
    widgets/
      <id>/
        widget.json            # 必填：小组件清单
        index.html             # 必填：入口 HTML（或 entry 字段指定的文件）
        *.js / *.css / assets  # 可选：本地静态资源
```

**ID 命名规则**（目录名须与清单 `id` 一致）：
- 仅允许小写英文字母、数字与连字符 `-`，且必须以字母或数字开头
- 长度 `2..=48`，正则：`^[a-z0-9][a-z0-9-]{1,47}$`
- 示例：`neon-aurora`、`frosted-amber`、`focus-timer`、`stock-ticker`

---

## 2. 自定义外观材质规范 (`material.json`)

材质启用后，在 `state.json` 中以 `custom:<id>` 存储；Aura 会自动将配置编译为作用于 `[data-material="custom:<id>"]` 的 CSS 并注入 `main` 与 `overlay` 两个窗口。

### 2.1 清单 Schema

仅 `id` 与 `name` 必填，其余字段均有默认值：

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `schemaVersion` | `number` | `1` | 规范版本号 |
| `id` | `string` | 必填 | 材质唯一 ID |
| `name` | `string` | 必填 | 界面显示名称（建议 2~6 字） |
| `author` | `string` | `""` | 作者 |
| `version` | `string` | `"1.0.0"` | 版本号 |
| `usesWallpaper` | `boolean` | `true` | 是否在底层渲染壁纸采样层 |
| `refraction` | `boolean` | `false` | 是否启用 SVG 边缘折射（液态玻璃特性） |
| `blurFactor` | `number` | `1.0` | 相对用户模糊滑块的系数（`0`..`2`） |
| `opacityFactor` | `number` | `1.0` | 相对用户不透明度滑块的系数（`0`..`2`） |
| `saturate` | `number` | `1.25` | 壁纸饱和度（`0.5`..`2.5`） |
| `glint` | `boolean` | `false` | 是否启用鼠标悬停镜面高光 |
| `inkMode` | `"auto" \| "light" \| "dark"` | `"auto"` | 文字前景色倾向 |
| `cornerRadiusCss` | `string \| null` | `null` | 可选圆角模板，`{{r}}` 会被替换为当前圆角像素值（如 `"{{r}}px 10px"`） |
| `light` | `ToneConfig` | `{}` | 浅色外观样式覆盖 |
| `dark` | `ToneConfig` | `{}` | 深色外观样式覆盖 |
| `cssFile` | `string \| null` | `null` | 可选同目录 CSS 文件名（如 `"style.css"`） |

`ToneConfig` 对象字段（均为可选字符串/数字）：
- `background`: `glass-finish` 层的 `background`（支持渐变与 `color-mix()`）
- `boxShadow`: `glass-finish` 层的 `box-shadow`（**必须使用 `inset`**）
- `overlayBackground`: `glass-finish::before` 层的 `background`
- `overlayOpacity`: `glass-finish::before` 层的 `opacity`（例如 `"calc(0.2 + var(--veil) * 0.7)"`）

### 2.2 可用 CSS 变量

- `--veil`：`0..1`，随用户「玻璃不透明度」滑块动态变化
- Material Design 3 动态壁纸色板令牌（随当前显示器壁纸自动提取）：
  - `--md-sys-color-primary`, `--md-sys-color-on-primary`, `--md-sys-color-primary-container`, `--md-sys-color-on-primary-container`
  - `--md-sys-color-secondary`, `--md-sys-color-secondary-container`
  - `--md-sys-color-tertiary`, `--md-sys-color-tertiary-container`
  - `--md-sys-color-surface`, `--md-sys-color-surface-container-low`, `--md-sys-color-surface-container`, `--md-sys-color-surface-container-high`, `--md-sys-color-surface-container-highest`
  - `--md-sys-color-on-surface`, `--md-sys-color-on-surface-variant`, `--md-sys-color-outline`, `--md-sys-color-outline-variant`

### 2.3 Win32 桌面渲染强制约束

1. **禁止外阴影**：桌面卡片外层被 Win32 `SetWindowRgn` 裁切，外阴影会被硬切边；所有高光、描边与立体感必须使用 `inset` `box-shadow` 或 `::before`/`::after` 内层伪元素。
2. **作用域限制**：`style.css` 中选择器必须限定在 `[data-material="custom:<id>"]`、`[data-material="custom:<id>"] .glass-finish`、`[data-full-material="custom:<id>"]` 下，禁止污染全局样式。
3. **禁止 `@import`**：加载器会自动剔除 `@import` 语句。
4. **双色调适配**：同时考虑 `light` 与 `dark` 两种外观，以及用户将不透明度调至 `0%`、模糊调至 `0px` 的极限情况。

### 2.4 最小示例

`materials/frosted-amber/material.json`：

```json
{
  "schemaVersion": 1,
  "id": "frosted-amber",
  "name": "琥珀磨砂",
  "author": "You",
  "version": "1.0.0",
  "usesWallpaper": true,
  "refraction": false,
  "blurFactor": 0.9,
  "opacityFactor": 1.0,
  "saturate": 1.28,
  "glint": true,
  "inkMode": "auto",
  "light": {
    "background": "linear-gradient(145deg, rgba(255, 244, 224, 0.36), rgba(255, 214, 170, 0.22))",
    "boxShadow": "inset 0 1px 0 rgba(255,255,255,0.72), inset 0 0 0 1px rgba(255,220,175,0.55)"
  },
  "dark": {
    "background": "linear-gradient(145deg, rgba(64, 42, 24, 0.42), rgba(28, 20, 14, 0.34))",
    "boxShadow": "inset 0 1px 0 rgba(255,220,170,0.28), inset 0 0 0 1px rgba(255,190,120,0.24)"
  },
  "cssFile": "style.css"
}
```

可选 `materials/frosted-amber/style.css`：

```css
[data-material="custom:frosted-amber"] .glass-finish::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  opacity: calc(0.18 + var(--veil) * 0.5);
  background: radial-gradient(ellipse 70% 45% at 15% 0%, rgba(255, 232, 185, 0.55), transparent 72%);
  pointer-events: none;
}
```

---

## 3. 自定义小组件规范 (`widget.json`)

自定义小组件以独立沙箱 `<iframe>` 承载，通过 `http://aura-media.localhost/ext/widgets/<id>/<entry>` 加载。Aura 会自动向 HTML 注入 `window.AuraWidget` SDK 与动态主题 CSS 变量。

### 3.1 清单 Schema

仅 `id`、`name`、`entry` 必填，其余字段自动补齐默认值：

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `schemaVersion` | `number` | `1` | 规范版本号 |
| `id` | `string` | 必填 | 小组件唯一 ID |
| `name` | `string` | 必填 | 显示名称 |
| `author` | `string` | `""` | 作者 |
| `version` | `string` | `"1.0.0"` | 版本号 |
| `entry` | `string` | 必填 | 相对目录的入口 HTML 路径（如 `"index.html"`） |
| `transparent` | `boolean` | `true` | `true` 时复用 Aura 共享壁纸玻璃背景 |
| `defaultCols` | `number` | `2` | 默认列数（`1..6`） |
| `defaultRows` | `number` | `2` | 默认行数（`1..6`） |
| `minCols` / `minRows` | `number` | `1` / `1` | 允许缩放的最小网格数 |
| `maxCols` / `maxRows` | `number` | `6` / `6` | 允许缩放的最大网格数 |
| `styles` | `StylePreset[]` | 自动生成 | 可选样式预设列表（支持右键切换样式） |
| `configSchema` | `ConfigField[]` | `[]` | 可选用户配置表单（自动出现在右键菜单「小组件设置…」中） |
| `defaultConfig` | `object` | `{}` | 默认配置对象，持久化至 `state.json` |

`StylePreset` 字段：`{ id, name, shapeLabel?, defaultCols?, defaultRows?, supportedSizes?: [{ cols, rows, label? }] }`

`ConfigField` 字段：`{ key, label, type: "text"|"number"|"boolean"|"select"|"color", default?, min?, max?, options?: [{ value, label }] }`

### 3.2 桌面统一网格尺寸

Aura 桌面卡片按以下公式计算像素尺寸：

```js
small = Math.round(iconSize * 1.44)
gap   = Math.max(10, Math.round(iconSize * 0.22))
width  = cols * small + (cols - 1) * gap
height = rows * small + (rows - 1) * gap
```

默认 `iconSize = 56` 时常用尺寸参考：`1×1` ≈ `81×81`、`2×1` ≈ `174×81`、`2×2` ≈ `174×174`、`3×2` ≈ `267×174`、`4×2` ≈ `360×174`、`3×3` ≈ `267×267`。

### 3.3 自动注入的 `window.AuraWidget` SDK

Aura 会在加载 HTML 时自动注入 `aura-widget-sdk.js`，提供以下 API：

```ts
interface AuraWidgetContext {
  instanceId: string;           // 桌面实例唯一 ID
  widgetId: string;             // 清单 id
  style: string;                // 当前样式 id
  cols: number;
  rows: number;
  width: number;                // 当前像素宽
  height: number;               // 当前像素高
  tone: 'light' | 'dark';       // 当前外观明暗
  material: string;             // 当前材质 ID（如 liquid / google / custom:xxx）
  themeTokens: Record<string, string>; // --md-sys-color-* 映射表
  config: Record<string, unknown>;     // 实例持久化配置
  visible: boolean;             // 是否可见（被全屏窗口遮挡时为 false）
  sample: boolean;              // 是否处于小组件库缩略预览模式
}

window.AuraWidget.getContext(): AuraWidgetContext | null;
window.AuraWidget.onContextChange(cb: (ctx: AuraWidgetContext) => void): () => void;
window.AuraWidget.setConfig(patch: Record<string, unknown>): void;  // 合并更新（≤64KB）
window.AuraWidget.saveConfig(next: Record<string, unknown>): void;  // 整体替换（≤64KB）
window.AuraWidget.openExternal(url: string): void;                  // 仅允许 http/https
window.AuraWidget.requestContextMenu(clientX?: number, clientY?: number): void;
window.AuraWidget.notify(message: string): void;                    // 弹出 Aura 通知条
```

同时自动注入 `:root` CSS 变量：
- 全部 `--md-sys-color-*` 动态壁纸配色令牌
- `--aura-tone`、`--aura-material`、`--aura-ink`、`--aura-muted`、`--aura-surface-tint`
- `--aura-radius`、`--aura-cols`、`--aura-rows`、`--aura-width`、`--aura-height`

### 3.4 交互与性能规范

1. **透明背景**：当 `transparent: true` 时，`html, body` 请设为 `background: transparent; margin: 0; overflow: hidden;`，以便共享 Aura 玻璃材质。
2. **拖动与点击**：SDK 默认在非交互区域转发左键拖动到 Aura 桌面框架。若页面内有自定义拖拽控件（滑块、画布等），为其添加 `data-aura-no-drag` 属性。
3. **右键菜单**：SDK 默认将右键转发为 Aura 原生小组件菜单。若 `<input>` / `<textarea>` 需要原生复制粘贴菜单，添加 `data-aura-context-menu="native"`。
4. **遮挡省电**：监听 `ctx.visible === false` 时暂停定时器或动画循环，恢复可见时继续运行。
5. **预览模式**：当 `ctx.sample === true` 时应立即渲染干净的示例数据，避免发起阻塞式网络请求。
6. **无外阴影与轻量排版**：不要在根节点添加外阴影；不要堆砌冗余说明文字，保持信息密度克制清晰。

### 3.5 最小 2 文件示例

`widgets/hello-clock/widget.json`：

```json
{
  "schemaVersion": 1,
  "id": "hello-clock",
  "name": "极简问候",
  "version": "1.0.0",
  "entry": "index.html",
  "transparent": true,
  "defaultCols": 2,
  "defaultRows": 2,
  "minCols": 2,
  "minRows": 1,
  "maxCols": 4,
  "maxRows": 3,
  "configSchema": [
    { "key": "greeting", "label": "问候语", "type": "text", "default": "保持专注" }
  ],
  "defaultConfig": { "greeting": "保持专注" }
}
```

`widgets/hello-clock/index.html`：

```html
<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0; width: 100%; height: 100%; overflow: hidden;
      background: transparent;
      color: var(--aura-ink, #fff);
      font-family: "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif;
    }
    .wrap {
      width: 100%; height: 100%; padding: 16px;
      display: flex; flex-direction: column; justify-content: space-between;
    }
    .time { font-size: 32px; font-weight: 700; font-variant-numeric: tabular-nums; }
    .greet { font-size: 13px; color: var(--aura-muted, rgba(255,255,255,0.72)); }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="time" id="time">12:00</div>
    <div class="greet" id="greet">保持专注</div>
  </div>
  <script>
    const timeEl = document.getElementById('time');
    const greetEl = document.getElementById('greet');
    function tick() {
      const d = new Date();
      timeEl.textContent = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    }
    let timer = null;
    window.AuraWidget.onContextChange((ctx) => {
      greetEl.textContent = (ctx.config && ctx.config.greeting) || '保持专注';
      if (ctx.visible && !timer) { tick(); timer = setInterval(tick, 1000); }
      else if (!ctx.visible && timer) { clearInterval(timer); timer = null; }
    });
    tick();
  </script>
</body>
</html>
```

---

## 4. 热加载流程

1. 将扩展目录直接写入 `<data_dir>\extensions\materials\<id>\` 或 `<data_dir>\extensions\widgets\<id>\`。
2. 打开 **Aura 设置** → 点击 **自定义材质** 或 **自定义小组件** → 点击 **重新扫描**（或右键桌面已放置的自定义小组件点击 **重载小组件**）。
3. 无需重启或重新编译 Aura，改动立即生效。若清单校验失败，面板顶部会显示具体错误路径与原因。

---

## 5. Agent 开发提示词模板

### 开发自定义小组件

```text
请严格按照 Aura 扩展开发规范 `<data_dir>\extensions\SPEC.md`，在 `<data_dir>\extensions\widgets\<id>\` 下创建一个自定义小组件：
- 功能：<描述你的需求>
- 要求：
  1. 输出完整的 `widget.json` 与 `index.html`（无构建步骤、零外部依赖或本地资源）。
  2. 设置 `transparent: true`、`background: transparent`，使用 `--aura-ink`、`--aura-muted` 与 `--md-sys-color-*` 动态配色变量适配浅色与深色模式。
  3. 接入 `window.AuraWidget.onContextChange`、`setConfig` 与 `visible` 遮挡暂停逻辑，并在 `sample === true` 时展示干净的预览数据。
  4. 不要添加外阴影或冗余说明文字；如需自定义拖动控件，添加 `data-aura-no-drag`。
  5. 完成后检查 JSON 字段合法性与资源相对路径。
```

### 开发自定义外观材质

```text
请严格按照 Aura 扩展开发规范 `<data_dir>\extensions\SPEC.md`，在 `<data_dir>\extensions\materials\<id>\` 下创建一个自定义外观材质：
- 风格：<描述材质视觉风格>
- 要求：
  1. 输出完整的 `material.json`（及可选 `style.css`）。
  2. 所有选择器必须限定在 `[data-material="custom:<id>"]` 下，禁止 `@import` 与外阴影（仅使用 `inset` 阴影）。
  3. 同时适配 `light` 与 `dark` 色调，并响应 `--veil`（不透明度因子）与 `--md-sys-color-*` 动态壁纸色板。
  4. 完成后检查 JSON 字段合法性。
```
