import { useEffect, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type {
  CustomMaterialEntry,
  CustomWidgetEntry,
  ExtensionSpecInfo,
  ExtensionsSnapshot,
} from '../types';
import specMarkdown from '../../CUSTOM-EXTENSIONS.md?raw';

const STYLE_TAG_ID = 'aura-custom-materials-style';
const EMPTY_SNAPSHOT: ExtensionsSnapshot = {
  revision: 0,
  materialsDir: '',
  widgetsDir: '',
  specPath: '',
  materials: [],
  widgets: [],
  errors: [],
};

function hasTauriRuntime(): boolean {
  return isTauri() || (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window);
}

const PREVIEW_SAMPLE_MATERIAL: CustomMaterialEntry = {
  id: 'neon-aurora',
  fullId: 'custom:neon-aurora',
  dirPath: 'C:\\Users\\Demo\\AppData\\Roaming\\Aura\\extensions\\materials\\neon-aurora',
  manifest: {
    schemaVersion: 1,
    id: 'neon-aurora',
    name: '霓虹极光',
    author: 'Aura',
    version: '1.0.0',
    usesWallpaper: true,
    refraction: false,
    blurFactor: 0.85,
    opacityFactor: 1.0,
    saturate: 1.35,
    glint: true,
    inkMode: 'auto',
    light: {
      background: 'linear-gradient(145deg, rgba(255, 255, 255, 0.34), rgba(226, 240, 255, 0.18))',
      boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.78), inset 0 0 0 1px rgba(255, 255, 255, 0.45)',
    },
    dark: {
      background: 'linear-gradient(145deg, rgba(16, 24, 48, 0.42), rgba(10, 14, 30, 0.30))',
      boxShadow: 'inset 0 1px 0 rgba(180, 232, 255, 0.34), inset 0 0 0 1px rgba(130, 210, 255, 0.22)',
    },
    cssFile: 'style.css',
  },
  cssContent: `[data-material="custom:neon-aurora"] .glass-finish::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  opacity: calc(0.22 + var(--veil) * 0.65);
  background-image:
    radial-gradient(ellipse 70% 52% at 6% 4%, rgba(72, 232, 255, 0.46), transparent 72%),
    radial-gradient(ellipse 68% 54% at 96% 96%, rgba(255, 108, 198, 0.42), transparent 72%);
  pointer-events: none;
}
[data-material="custom:neon-aurora"] .glass-finish::after {
  content: "";
  position: absolute;
  inset: 0;
  padding: 1.25px;
  border-radius: inherit;
  background: linear-gradient(135deg, rgba(120, 240, 255, 0.72), rgba(255, 255, 255, 0.12) 48%, rgba(255, 128, 212, 0.66));
  -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  mask-composite: exclude;
  opacity: calc(0.45 + var(--veil) * 0.55);
  pointer-events: none;
}`,
};

const PREVIEW_SAMPLE_WIDGET_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; user-select: none; }
    html, body {
      margin: 0; width: 100%; height: 100%; overflow: hidden;
      background: transparent;
      color: var(--aura-ink, #f8fafc);
      font-family: "Google Sans Flex", "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif;
    }
    .root {
      width: 100%; height: 100%; padding: 14px;
      display: flex; flex-direction: column; justify-content: space-between;
    }
    .root.is-bar { flex-direction: row; align-items: center; gap: 12px; padding: 10px 14px; }
    .title { font-size: 12.5px; font-weight: 650; color: var(--aura-muted, rgba(255,255,255,0.72)); }
    .center { flex: 1; display: flex; align-items: center; justify-content: center; position: relative; min-height: 0; }
    .ring { width: 88px; height: 88px; transform: rotate(-90deg); }
    .ring-bg { fill: none; stroke: var(--aura-surface-tint, rgba(255,255,255,0.16)); stroke-width: 7; }
    .ring-fg { fill: none; stroke: var(--md-sys-color-primary, #60a5fa); stroke-width: 7; stroke-linecap: round; }
    .time { position: absolute; font-size: 21px; font-weight: 750; font-variant-numeric: tabular-nums; }
    .root.is-bar .ring { display: none; }
    .root.is-bar .time { position: static; font-size: 22px; }
    .actions { display: flex; gap: 6px; }
    button { border: 0; cursor: pointer; border-radius: 999px; height: 28px; padding: 0 12px; font-size: 12px; font-weight: 650; }
    .btn-primary { flex: 1; background: var(--md-sys-color-primary, #3b82f6); color: var(--md-sys-color-on-primary, #fff); }
    .btn-ghost { background: var(--aura-surface-tint, rgba(255,255,255,0.14)); color: var(--aura-ink, #f8fafc); }
  </style>
</head>
<body>
  <div class="root" id="root">
    <div class="title" id="title">深度专注</div>
    <div class="center">
      <svg class="ring" viewBox="0 0 100 100">
        <circle class="ring-bg" cx="50" cy="50" r="42" />
        <circle class="ring-fg" id="ringFg" cx="50" cy="50" r="42" stroke-dasharray="263.89" stroke-dashoffset="74" />
      </svg>
      <div class="time" id="time">18:00</div>
    </div>
    <div class="actions">
      <button type="button" class="btn-primary" id="toggle">开始</button>
      <button type="button" class="btn-ghost" id="reset">重置</button>
    </div>
  </div>
  <script>
    const rootEl = document.getElementById('root');
    const titleEl = document.getElementById('title');
    const timeEl = document.getElementById('time');
    const ringFg = document.getElementById('ringFg');
    const toggleBtn = document.getElementById('toggle');
    const resetBtn = document.getElementById('reset');
    const CIRC = 2 * Math.PI * 42;
    let totalSecs = 25 * 60, remaining = 18 * 60, running = false, timer = null;
    function fmt(s){ return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0'); }
    function render(){
      timeEl.textContent = fmt(remaining);
      ringFg.style.strokeDashoffset = String(CIRC * (1 - remaining / Math.max(1, totalSecs)));
      toggleBtn.textContent = running ? '暂停' : '开始';
    }
    toggleBtn.addEventListener('click', () => {
      running = !running;
      if (running && !timer) timer = setInterval(() => { remaining = Math.max(0, remaining - 1); render(); }, 1000);
      if (!running && timer) { clearInterval(timer); timer = null; }
      render();
    });
    resetBtn.addEventListener('click', () => { running = false; if (timer) { clearInterval(timer); timer = null; } remaining = totalSecs; render(); });
    window.AuraWidget && window.AuraWidget.onContextChange((ctx) => {
      rootEl.classList.toggle('is-bar', ctx.style === 'bar' || ctx.rows === 1);
      if (ctx.config && ctx.config.title) titleEl.textContent = ctx.config.title;
      const mins = Math.max(1, Math.min(120, Number(ctx.config && ctx.config.minutes) || 25));
      totalSecs = Math.round(mins * 60);
      if (ctx.sample) remaining = Math.round(totalSecs * 0.72);
      render();
    });
    render();
  </script>
</body>
</html>`;

const PREVIEW_SAMPLE_WIDGET: CustomWidgetEntry = {
  id: 'focus-timer',
  entryUrl: 'preview://focus-timer/index.html',
  dirPath: 'C:\\Users\\Demo\\AppData\\Roaming\\Aura\\extensions\\widgets\\focus-timer',
  manifest: {
    schemaVersion: 1,
    id: 'focus-timer',
    name: '专注计时',
    author: 'Aura',
    version: '1.0.0',
    entry: 'index.html',
    transparent: true,
    defaultCols: 2,
    defaultRows: 2,
    minCols: 2,
    minRows: 1,
    maxCols: 4,
    maxRows: 3,
    styles: [
      {
        id: 'dial',
        name: '番茄圆环',
        shapeLabel: '计时',
        defaultCols: 2,
        defaultRows: 2,
        supportedSizes: [
          { cols: 2, rows: 2, label: '2×2' },
          { cols: 3, rows: 2, label: '3×2' },
          { cols: 4, rows: 2, label: '4×2' },
        ],
      },
      {
        id: 'bar',
        name: '紧凑横条',
        shapeLabel: '横条',
        defaultCols: 3,
        defaultRows: 1,
        supportedSizes: [
          { cols: 2, rows: 1, label: '2×1' },
          { cols: 3, rows: 1, label: '3×1' },
          { cols: 4, rows: 1, label: '4×1' },
        ],
      },
    ],
    configSchema: [
      { key: 'title', label: '标题', type: 'text', default: '深度专注' },
      { key: 'minutes', label: '时长（分钟）', type: 'number', default: 25, min: 1, max: 120 },
    ],
    defaultConfig: { title: '深度专注', minutes: 25 },
  },
};

const BROWSER_PREVIEW_SDK_INLINE = `<script>(function(){
if(window.AuraWidget&&window.AuraWidget.__installed)return;
var ctx=null,ls=[],d=null,SEL='button,a,input,textarea,select,label,[role="button"],[contenteditable],[data-aura-no-drag]';
function apply(c){if(!c)return;var r=document.documentElement;var t=c.themeTokens||{};
Object.keys(t).forEach(function(k){if(k.indexOf('--')===0)r.style.setProperty(k,t[k]);});
var dk=c.tone==='dark';
r.style.setProperty('--aura-ink',c.material==='google'?(t['--md-sys-color-on-surface']||'#fff'):(dk?'rgba(255,255,255,0.95)':'rgba(18,24,38,0.92)'));
r.style.setProperty('--aura-muted',c.material==='google'?(t['--md-sys-color-on-surface-variant']||'#cbd5e1'):(dk?'rgba(255,255,255,0.68)':'rgba(18,24,38,0.62)'));
r.style.setProperty('--aura-surface-tint',dk?'rgba(255,255,255,0.10)':'rgba(18,24,38,0.08)');}
function post(t,p){try{window.parent.postMessage({type:t,payload:p},'*');}catch(_){}}
window.addEventListener('message',function(e){if(e.source!==window.parent||!e.data)return;if(e.data.type==='aura:context'){ctx=e.data.payload;apply(ctx);ls.forEach(function(f){try{f(ctx);}catch(_){}});}});
document.addEventListener('contextmenu',function(e){if(e.target&&e.target.closest&&e.target.closest('[data-aura-context-menu="native"]'))return;e.preventDefault();post('aura:contextmenu',{clientX:e.clientX,clientY:e.clientY});});
document.addEventListener('pointerdown',function(e){if(e.button!==0||(e.target&&e.target.closest&&e.target.closest(SEL)))return;if(ctx&&ctx.sample)return;d={id:e.pointerId,x:e.screenX,y:e.screenY,m:false};});
document.addEventListener('pointermove',function(e){if(!d||d.id!==e.pointerId)return;var dx=e.screenX-d.x,dy=e.screenY-d.y;if(!d.m&&Math.hypot(dx,dy)>5){d.m=true;post('aura:drag-start',{screenX:d.x,screenY:d.y});}if(d.m)post('aura:drag-move',{dx:dx,dy:dy,screenX:e.screenX,screenY:e.screenY});});
function end(e,c){if(!d||(e&&d.id!==e.pointerId))return;var st=d;d=null;if(st.m)post('aura:drag-end',{dx:(e?e.screenX:st.x)-st.x,dy:(e?e.screenY:st.y)-st.y,cancelled:!!c});}
document.addEventListener('pointerup',function(e){end(e,false);});document.addEventListener('pointercancel',function(e){end(e,true);});
window.AuraWidget={__installed:true,getContext:function(){return ctx;},onContextChange:function(f){ls.push(f);if(ctx)try{f(ctx);}catch(_){}return function(){var i=ls.indexOf(f);if(i>=0)ls.splice(i,1);};},setConfig:function(p){var n=Object.assign({},ctx&&ctx.config,p);if(ctx)ctx.config=n;post('aura:set-config',{config:n,merge:true});},saveConfig:function(n){if(ctx)ctx.config=n;post('aura:save-config',{config:n});},openExternal:function(u){post('aura:open-external',{url:u});},requestContextMenu:function(x,y){post('aura:contextmenu',{clientX:x||12,clientY:y||12});},notify:function(m){post('aura:notify',{message:m});}};
post('aura:ready',{});
})();</script>`;

export function getBrowserPreviewWidgetHtml(widgetId: string): string | null {
  if (widgetId === 'focus-timer') return injectBrowserPreviewSdk(PREVIEW_SAMPLE_WIDGET_HTML);
  return null;
}

export function injectBrowserPreviewSdk(html: string): string {
  if (html.includes('__installed')) return html;
  const idx = html.toLowerCase().indexOf('<head>');
  if (idx >= 0) {
    const pos = idx + '<head>'.length;
    return `${html.slice(0, pos)}${BROWSER_PREVIEW_SDK_INLINE}${html.slice(pos)}`;
  }
  return `${BROWSER_PREVIEW_SDK_INLINE}${html}`;
}

export function stripCssImports(css: string): string {
  return css.replace(/^\s*@import\b[^;]*;?\s*$/gim, '');
}

export function buildCustomMaterialCss(materials: CustomMaterialEntry[]): string {
  const chunks: string[] = [];
  for (const entry of materials) {
    const sel = `[data-material="${entry.fullId}"]`;
    const m = entry.manifest;
    const toneRules = (tone: CustomMaterialEntry['manifest']['light'], isDark: boolean) => {
      const prefix = isDark ? `${sel}[data-tone="dark"]` : sel;
      const baseProps: string[] = [];
      if (tone?.background) baseProps.push(`background: ${tone.background};`);
      if (tone?.boxShadow) baseProps.push(`box-shadow: ${tone.boxShadow};`);
      if (baseProps.length > 0) {
        chunks.push(`${prefix} .glass-finish { ${baseProps.join(' ')} }`);
      }
      const ovProps: string[] = [];
      if (tone?.overlayBackground) {
        ovProps.push('content: ""; position: absolute; inset: 0; border-radius: inherit; pointer-events: none;');
        ovProps.push(`background: ${tone.overlayBackground};`);
      }
      if (tone?.overlayOpacity) ovProps.push(`opacity: ${tone.overlayOpacity};`);
      if (ovProps.length > 0) {
        chunks.push(`${prefix} .glass-finish::before { ${ovProps.join(' ')} }`);
      }
    };
    toneRules(m.light, false);
    toneRules(m.dark, true);
    if (entry.cssContent && entry.cssContent.trim()) {
      chunks.push(stripCssImports(entry.cssContent.trim()));
    }
  }
  return chunks.join('\n\n');
}

export function syncCustomMaterialStyles(materials: CustomMaterialEntry[]): void {
  if (typeof document === 'undefined') return;
  let el = document.getElementById(STYLE_TAG_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = STYLE_TAG_ID;
    document.head.appendChild(el);
  }
  const css = buildCustomMaterialCss(materials);
  if (el.textContent !== css) el.textContent = css;
}

let previewMem: ExtensionsSnapshot = {
  revision: 1,
  materialsDir: 'C:\\Users\\Demo\\AppData\\Roaming\\Aura\\extensions\\materials',
  widgetsDir: 'C:\\Users\\Demo\\AppData\\Roaming\\Aura\\extensions\\widgets',
  specPath: 'C:\\Users\\Demo\\AppData\\Roaming\\Aura\\extensions\\SPEC.md',
  materials: [],
  widgets: [],
  errors: [],
};

let currentSnapshot: ExtensionsSnapshot = EMPTY_SNAPSHOT;
let initialized = false;
let listening = false;
const listeners = new Set<(snap: ExtensionsSnapshot) => void>();

function publishSnapshot(next: ExtensionsSnapshot): ExtensionsSnapshot {
  currentSnapshot = next;
  syncCustomMaterialStyles(next.materials);
  listeners.forEach((cb) => cb(next));
  return next;
}

function ensureInitialized(): void {
  if (initialized) return;
  initialized = true;
  if (!hasTauriRuntime()) {
    publishSnapshot({ ...previewMem });
    return;
  }
  void invoke<ExtensionsSnapshot>('extensions_list')
    .then(publishSnapshot)
    .catch(() => {});
  if (!listening) {
    listening = true;
    void listen<ExtensionsSnapshot>('aura://extensions-updated', (evt) => {
      if (evt.payload) publishSnapshot(evt.payload);
    }).catch(() => {});
    void listen('aura://data-dir-changed', () => {
      void invoke<ExtensionsSnapshot>('extensions_list')
        .then(publishSnapshot)
        .catch(() => {});
    }).catch(() => {});
  }
}

export function getExtensionsSnapshot(): ExtensionsSnapshot {
  return currentSnapshot;
}

export function subscribeExtensions(cb: (snap: ExtensionsSnapshot) => void): () => void {
  ensureInitialized();
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function useCustomExtensions(): ExtensionsSnapshot {
  const [snap, setSnap] = useState<ExtensionsSnapshot>(() => {
    ensureInitialized();
    return currentSnapshot;
  });
  useEffect(() => {
    setSnap(currentSnapshot);
    return subscribeExtensions(setSnap);
  }, []);
  return snap;
}

export async function extensionsReload(): Promise<ExtensionsSnapshot> {
  if (!hasTauriRuntime()) {
    previewMem = { ...previewMem, revision: previewMem.revision + 1 };
    return publishSnapshot({ ...previewMem });
  }
  const snap = await invoke<ExtensionsSnapshot>('extensions_reload');
  return publishSnapshot(snap);
}

export async function extensionsImportMaterial(): Promise<ExtensionsSnapshot | null> {
  if (!hasTauriRuntime()) {
    return extensionsCreateSample('material');
  }
  const snap = await invoke<ExtensionsSnapshot | null>('extensions_import_material');
  return snap ? publishSnapshot(snap) : null;
}

export async function extensionsImportWidget(): Promise<ExtensionsSnapshot | null> {
  if (!hasTauriRuntime()) {
    return extensionsCreateSample('widget');
  }
  const snap = await invoke<ExtensionsSnapshot | null>('extensions_import_widget');
  return snap ? publishSnapshot(snap) : null;
}

export async function extensionsDelete(kind: 'material' | 'widget', id: string): Promise<ExtensionsSnapshot> {
  if (!hasTauriRuntime()) {
    previewMem = {
      ...previewMem,
      revision: previewMem.revision + 1,
      materials: kind === 'material' ? previewMem.materials.filter((m) => m.id !== id) : previewMem.materials,
      widgets: kind === 'widget' ? previewMem.widgets.filter((w) => w.id !== id) : previewMem.widgets,
    };
    return publishSnapshot({ ...previewMem });
  }
  const snap = await invoke<ExtensionsSnapshot>('extensions_delete', { kind, id });
  return publishSnapshot(snap);
}

export async function extensionsCreateSample(kind: 'material' | 'widget'): Promise<ExtensionsSnapshot> {
  if (!hasTauriRuntime()) {
    previewMem = {
      ...previewMem,
      revision: previewMem.revision + 1,
      materials:
        kind === 'material' && !previewMem.materials.some((m) => m.id === PREVIEW_SAMPLE_MATERIAL.id)
          ? [...previewMem.materials, PREVIEW_SAMPLE_MATERIAL]
          : previewMem.materials,
      widgets:
        kind === 'widget' && !previewMem.widgets.some((w) => w.id === PREVIEW_SAMPLE_WIDGET.id)
          ? [...previewMem.widgets, PREVIEW_SAMPLE_WIDGET]
          : previewMem.widgets,
    };
    return publishSnapshot({ ...previewMem });
  }
  const snap = await invoke<ExtensionsSnapshot>('extensions_create_sample', { kind });
  return publishSnapshot(snap);
}

export async function extensionsOpenDir(kind: 'root' | 'material' | 'widget', id?: string): Promise<void> {
  if (!hasTauriRuntime()) return;
  await invoke('extensions_open_dir', { kind, id: id ?? null });
}

export async function extensionsOpenSpec(): Promise<void> {
  if (!hasTauriRuntime()) return;
  await invoke('extensions_open_spec');
}

export async function extensionsGetSpec(): Promise<ExtensionSpecInfo> {
  if (!hasTauriRuntime()) {
    return {
      markdown: specMarkdown,
      specPath: previewMem.specPath,
      materialsDir: previewMem.materialsDir,
      widgetsDir: previewMem.widgetsDir,
    };
  }
  return invoke<ExtensionSpecInfo>('extensions_get_spec');
}

export async function extensionsOpenExternalUrl(url: string): Promise<void> {
  if (!/^https?:\/\//i.test(url.trim())) return;
  if (!hasTauriRuntime()) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  await invoke('extensions_open_external_url', { url });
}

export function buildAgentPrompt(kind: 'widget' | 'material', spec: ExtensionSpecInfo): string {
  if (kind === 'material') {
    return `请严格按照 Aura 扩展开发规范 \`${spec.specPath}\`，在 \`${spec.materialsDir}\\<id>\\\` 下创建一个自定义外观材质：
- 风格：<在这里描述想要的材质视觉风格>
- 要求：
  1. 输出完整的 \`material.json\`（及可选 \`style.css\`）。
  2. 所有 CSS 选择器必须限定在 \`[data-material="custom:<id>"]\` 下，禁止 \`@import\` 与外阴影（仅使用 \`inset\` 阴影）。
  3. 同时适配 \`light\` 与 \`dark\` 色调，响应 \`--veil\`（不透明度因子）与 \`--md-sys-color-*\` 动态壁纸色板。
  4. 完成后检查 JSON 字段合法性。`;
  }
  return `请严格按照 Aura 扩展开发规范 \`${spec.specPath}\`，在 \`${spec.widgetsDir}\\<id>\\\` 下创建一个自定义小组件：
- 功能：<在这里描述想要的小组件功能>
- 要求：
  1. 输出完整的 \`widget.json\` 与 \`index.html\`（零构建步骤、本地资源或无外部依赖）。
  2. 设置 \`transparent: true\`、\`background: transparent\`，使用 \`--aura-ink\`、\`--aura-muted\` 与 \`--md-sys-color-*\` 动态配色变量适配浅色与深色模式。
  3. 接入 \`window.AuraWidget.onContextChange\`、\`setConfig\` 与 \`visible\` 遮挡暂停逻辑，并在 \`sample === true\` 时立即渲染干净的预览数据。
  4. 不要添加外阴影或冗余说明文字；如需自定义拖动控件，请添加 \`data-aura-no-drag\`。
  5. 完成后检查 JSON 字段合法性与资源相对路径。`;
}
