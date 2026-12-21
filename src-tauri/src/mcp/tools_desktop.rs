use super::registry::{
    default_summary, AccessLevel, ResourceDef, SensitiveCheck, ToolAnnotations, ToolContext,
    ToolDef, ToolRegistry,
};
use crate::{
    build_items_from_paths, compute_wallpaper_info, get_metrics, mutate_app_state,
    scan_desktop_entries, AppStateData, DesktopWidget, FolderWidget,
};
use serde_json::{json, Value};
use uuid::Uuid;

fn norm_key(s: &str) -> String {
    s.replace('/', "\\").trim().to_lowercase()
}

fn grid_metrics(icon_size: i32, show_title: bool) -> (f64, f64, f64, f64) {
    let small = (icon_size as f64 * 1.44).round();
    let gap = (icon_size as f64 * 0.22).round().max(10.0);
    let step_x = small + gap;
    let step_y = small + gap + if show_title { 26.0 } else { 0.0 };
    (16.0, 16.0, step_x, step_y)
}

fn rect_overlap(a: (f64, f64, f64, f64), b: (f64, f64, f64, f64)) -> bool {
    a.0 < b.0 + b.2 && a.0 + a.2 > b.0 && a.1 < b.1 + b.3 && a.1 + a.3 > b.1
}

/// Finds a non-overlapping grid slot matching `src/utils/layout.ts` geometry.
pub fn find_free_slot(
    state: &AppStateData,
    monitor: Option<&str>,
    cols: i32,
    rows: i32,
    work_w: f64,
    work_h: f64,
) -> (f64, f64) {
    let (ox, oy, sx, sy) = grid_metrics(state.settings.icon_size, state.settings.show_folder_title);
    let w_px = (cols.max(1) as f64) * sx - 10.0;
    let h_px = (rows.max(1) as f64) * sy - 10.0;

    let mut occupied: Vec<(f64, f64, f64, f64)> = Vec::new();
    for f in &state.folders {
        if f.monitor.as_deref() != monitor {
            continue;
        }
        occupied.push((f.x, f.y, (f.cols.max(1) as f64) * sx - 10.0, (f.rows.max(1) as f64) * sy - 10.0));
    }
    for w in &state.widgets {
        if w.monitor.as_deref() != monitor {
            continue;
        }
        occupied.push((w.x, w.y, (w.cols.max(1) as f64) * sx - 10.0, (w.rows.max(1) as f64) * sy - 10.0));
    }
    for ic in &state.icons {
        if ic.monitor.as_deref() != monitor {
            continue;
        }
        occupied.push((ic.x, ic.y, sx - 10.0, sy - 10.0));
    }

    let max_col = ((work_w - ox - w_px) / sx).floor().max(0.0) as i32;
    let max_row = ((work_h - oy - h_px) / sy).floor().max(0.0) as i32;
    for r in 0..=max_row {
        for c in 0..=max_col {
            let cand = (ox + c as f64 * sx, oy + r as f64 * sy, w_px, h_px);
            if !occupied.iter().any(|o| rect_overlap(cand, *o)) {
                return (cand.0, cand.1);
            }
        }
    }
    (ox, oy)
}

fn folder_summary(f: &FolderWidget) -> Value {
    let items: Vec<Value> = f
        .items
        .iter()
        .map(|i| {
            json!({
                "id": i.id,
                "name": i.name,
                "targetPath": i.target_path,
                "kind": i.kind,
                "pinned": i.pinned,
                "launchCount": i.launch_count,
            })
        })
        .collect();
    json!({
        "id": f.id,
        "title": f.title,
        "monitor": f.monitor,
        "x": f.x,
        "y": f.y,
        "cols": f.cols,
        "rows": f.rows,
        "showItemLabels": f.show_item_labels,
        "sortMode": f.sort_mode,
        "itemCount": f.items.len(),
        "items": items,
    })
}

fn widget_summary(w: &DesktopWidget) -> Value {
    json!({
        "id": w.id,
        "kind": w.kind,
        "monitor": w.monitor,
        "x": w.x,
        "y": w.y,
        "cols": w.cols,
        "rows": w.rows,
        "config": w.config,
    })
}

fn resolve_folder_idx(folders: &[FolderWidget], query: &str) -> Result<usize, String> {
    if let Some(idx) = folders.iter().position(|f| f.id == query) {
        return Ok(idx);
    }
    let key = norm_key(query);
    let matches: Vec<usize> = folders
        .iter()
        .enumerate()
        .filter(|(_, f)| norm_key(&f.title) == key)
        .map(|(i, _)| i)
        .collect();
    match matches.len() {
        1 => Ok(matches[0]),
        0 => Err(format!("未找到文件夹：{query}")),
        _ => Err(format!("存在重名文件夹，请改用 ID：{query}")),
    }
}

fn widget_catalog_data() -> Value {
    json!([
        { "kind": "weather-clock", "name": "天气时钟", "defaultStyle": "bento-hero",
          "styles": ["bento-hero", "pixel-scallop", "kinetic-pill", "sunburst-dial", "stacked-editorial", "atmospheric-ribbon"],
          "defaultCols": 4, "defaultRows": 2 },
        { "kind": "file-cabinet", "name": "文件柜", "defaultStyle": "list",
          "styles": ["list", "card", "compact"], "defaultCols": 3, "defaultRows": 3 },
        { "kind": "calendar", "name": "日历", "defaultStyle": "month",
          "styles": ["month", "week", "date", "agenda"], "defaultCols": 3, "defaultRows": 3 },
        { "kind": "music", "name": "音乐", "defaultStyle": "record",
          "styles": ["record", "bar", "pill"], "defaultCols": 3, "defaultRows": 2 },
        { "kind": "resources", "name": "系统监控", "defaultStyle": "meters",
          "styles": ["meters", "icons", "rings", "graph", "bento"], "defaultCols": 3, "defaultRows": 2 },
        { "kind": "controls", "name": "控制中心", "defaultStyle": "panel",
          "styles": ["panel", "pills", "dock"], "defaultCols": 4, "defaultRows": 2 },
        { "kind": "mail", "name": "邮箱", "defaultStyle": "inbox",
          "styles": ["inbox", "compact", "badge", "cards"], "defaultCols": 4, "defaultRows": 3 },
        { "kind": "memo", "name": "备忘录", "defaultStyle": "paper",
          "styles": ["paper", "plain"], "defaultCols": 3, "defaultRows": 3 },
        { "kind": "todo", "name": "待办", "defaultStyle": "check",
          "styles": ["check", "progress", "cards"], "defaultCols": 3, "defaultRows": 3 }
    ])
}

fn default_widget_size(kind: &str) -> Result<(i32, i32, &'static str), String> {
    match kind {
        "weather-clock" => Ok((4, 2, "bento-hero")),
        "file-cabinet" => Ok((3, 3, "list")),
        "calendar" => Ok((3, 3, "month")),
        "music" => Ok((3, 2, "record")),
        "resources" => Ok((3, 2, "meters")),
        "controls" => Ok((4, 2, "panel")),
        "mail" => Ok((4, 3, "inbox")),
        "memo" => Ok((3, 3, "paper")),
        "todo" => Ok((3, 3, "check")),
        _ => Err(format!("未知小组件类型：{kind}")),
    }
}

fn layout_get(ctx: &ToolContext, _args: Value) -> Result<Value, String> {
    let (app, rt) = ctx.require_app_rt()?;
    let monitors: Vec<String> = app
        .available_monitors()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|m| m.name().cloned())
        .collect();
    let state = rt.app_state.lock().map_err(|_| "状态锁失败")?;
    let folders: Vec<Value> = state.folders.iter().map(folder_summary).collect();
    let widgets: Vec<Value> = state.widgets.iter().map(widget_summary).collect();
    let icons: Vec<Value> = state
        .icons
        .iter()
        .map(|ic| {
            json!({
                "id": ic.id,
                "name": ic.item.name,
                "targetPath": ic.item.target_path,
                "kind": ic.item.kind,
                "monitor": ic.monitor,
                "x": ic.x,
                "y": ic.y,
            })
        })
        .collect();
    Ok(json!({
        "monitors": monitors,
        "desktopIconsVisible": crate::win32::get_desktop_icons_visible(),
        "folders": folders,
        "widgets": widgets,
        "icons": icons,
    }))
}

fn desktop_entries_list(ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let (_app, rt) = ctx.require_app_rt()?;
    let cache = rt.icon_cache_dir();
    let desktop = rt.desktop.lock().map_err(|_| "锁失败")?.clone();
    let query = args
        .get("query")
        .and_then(Value::as_str)
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty());
    let kind_filter = args
        .get("kind")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let entries: Vec<Value> = scan_desktop_entries(&cache, &desktop)
        .into_iter()
        .filter(|e| kind_filter.is_none_or(|k| e.kind == k))
        .filter(|e| {
            query
                .as_ref()
                .is_none_or(|q| e.name.to_lowercase().contains(q) || e.target_path.to_lowercase().contains(q))
        })
        .map(|e| json!({ "name": e.name, "targetPath": e.target_path, "kind": e.kind }))
        .collect();
    Ok(json!({ "entries": entries, "count": entries.len() }))
}

fn folder_create(ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let (app, rt) = ctx.require_app_rt()?;
    let title = args
        .get("title")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("缺少必填参数：title")?
        .to_string();
    let cols = args.get("cols").and_then(Value::as_i64).unwrap_or(2).clamp(1, 12) as i32;
    let rows = args.get("rows").and_then(Value::as_i64).unwrap_or(2).clamp(1, 12) as i32;
    let monitor = args
        .get("monitor")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let (_, _, _, _, work_w, work_h, _, _, _, _, _) = get_metrics(app, monitor.as_deref());

    mutate_app_state(app, rt, |state| {
        if state.folders.iter().any(|f| norm_key(&f.title) == norm_key(&title)) {
            return Err(format!("已存在同名文件夹：{title}"));
        }
        let (fx, fy) = find_free_slot(state, monitor.as_deref(), cols, rows, work_w, work_h);
        let x = args.get("x").and_then(Value::as_f64).unwrap_or(fx);
        let y = args.get("y").and_then(Value::as_f64).unwrap_or(fy);
        let folder = FolderWidget {
            monitor,
            id: Uuid::new_v4().to_string(),
            title,
            x,
            y,
            cols,
            rows,
            items: Vec::new(),
            show_item_labels: args.get("showItemLabels").and_then(Value::as_bool).unwrap_or(false),
            sort_mode: args
                .get("sortMode")
                .and_then(Value::as_str)
                .filter(|s| matches!(*s, "manual" | "smart"))
                .map(str::to_string),
        };
        let out = folder_summary(&folder);
        state.folders.push(folder);
        Ok(json!({ "folder": out }))
    })
}

fn folder_update(ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let (app, rt) = ctx.require_app_rt()?;
    let target = args
        .get("folder")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("缺少必填参数：folder")?
        .to_string();

    mutate_app_state(app, rt, |state| {
        let idx = resolve_folder_idx(&state.folders, &target)?;
        if let Some(new_title) = args.get("title").and_then(Value::as_str).map(str::trim) {
            if new_title.is_empty() {
                return Err("文件夹标题不能为空".into());
            }
            if state
                .folders
                .iter()
                .enumerate()
                .any(|(i, f)| i != idx && norm_key(&f.title) == norm_key(new_title))
            {
                return Err(format!("已存在同名文件夹：{new_title}"));
            }
            state.folders[idx].title = new_title.to_string();
        }
        let f = &mut state.folders[idx];
        if let Some(x) = args.get("x").and_then(Value::as_f64) {
            f.x = x;
        }
        if let Some(y) = args.get("y").and_then(Value::as_f64) {
            f.y = y;
        }
        if let Some(c) = args.get("cols").and_then(Value::as_i64) {
            f.cols = c.clamp(1, 12) as i32;
        }
        if let Some(r) = args.get("rows").and_then(Value::as_i64) {
            f.rows = r.clamp(1, 12) as i32;
        }
        if let Some(m) = args.get("monitor") {
            f.monitor = m.as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
        }
        if let Some(show) = args.get("showItemLabels").and_then(Value::as_bool) {
            f.show_item_labels = show;
        }
        if let Some(mode) = args.get("sortMode").and_then(Value::as_str) {
            if matches!(mode, "manual" | "smart") {
                f.sort_mode = Some(mode.to_string());
            }
        }
        Ok(json!({ "folder": folder_summary(f) }))
    })
}

fn folder_manage_items(ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let (app, rt) = ctx.require_app_rt()?;
    let target = args
        .get("folder")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("缺少必填参数：folder")?
        .to_string();
    let action = args
        .get("action")
        .and_then(Value::as_str)
        .ok_or("缺少必填参数：action")?;

    match action {
        "add" => {
            let targets: Vec<String> = args
                .get("targets")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
                .unwrap_or_default();
            if targets.is_empty() {
                return Err("add 操作需要非空 targets 数组".into());
            }
            let cache = rt.icon_cache_dir();
            let desktop = rt.desktop.lock().map_err(|_| "锁失败")?.clone();
            let entries = if targets.iter().any(|t| !t.contains(['\\', '/'])) {
                scan_desktop_entries(&cache, &desktop)
            } else {
                Vec::new()
            };
            let mut resolved_paths = Vec::new();
            for t in &targets {
                if t.contains(['\\', '/']) {
                    resolved_paths.push(t.clone());
                } else {
                    let key = norm_key(t);
                    let hits: Vec<_> = entries
                        .iter()
                        .filter(|e| norm_key(&e.name) == key)
                        .collect();
                    match hits.len() {
                        1 => resolved_paths.push(hits[0].target_path.clone()),
                        0 => return Err(format!("桌面未找到项目：{t}")),
                        _ => return Err(format!("桌面存在重名项目，请使用完整路径：{t}")),
                    }
                }
            }
            let incoming = build_items_from_paths(&cache, &resolved_paths);
            if incoming.len() != resolved_paths.len() {
                return Err("部分路径不存在或无法读取，未添加任何项目".into());
            }
            mutate_app_state(app, rt, |state| {
                let idx = resolve_folder_idx(&state.folders, &target)?;
                let f = &mut state.folders[idx];
                let mut seen: std::collections::HashSet<String> =
                    f.items.iter().map(|i| norm_key(&i.target_path)).collect();
                let mut added = 0usize;
                for item in incoming {
                    if seen.insert(norm_key(&item.target_path)) {
                        f.items.push(item);
                        added += 1;
                    }
                }
                Ok(json!({
                    "added": added,
                    "skipped": resolved_paths.len().saturating_sub(added),
                    "folder": folder_summary(f),
                }))
            })
        }
        "remove" | "reorder" | "toggle_pin" => {
            let item_query = args
                .get("item")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or("缺少必填参数：item")?
                .to_string();
            let position = args.get("position").and_then(Value::as_u64).map(|v| v as usize);
            mutate_app_state(app, rt, |state| {
                let idx = resolve_folder_idx(&state.folders, &target)?;
                let f = &mut state.folders[idx];
                let pos = f
                    .items
                    .iter()
                    .position(|i| {
                        i.id == item_query
                            || norm_key(&i.name) == norm_key(&item_query)
                            || norm_key(&i.target_path) == norm_key(&item_query)
                    })
                    .ok_or_else(|| format!("文件夹内未找到项目：{item_query}"))?;
                match action {
                    "remove" => {
                        let removed = f.items.remove(pos);
                        Ok(json!({ "removed": removed.name, "folder": folder_summary(f) }))
                    }
                    "toggle_pin" => {
                        f.items[pos].pinned = !f.items[pos].pinned;
                        Ok(json!({ "pinned": f.items[pos].pinned, "folder": folder_summary(f) }))
                    }
                    "reorder" => {
                        let dest = position.ok_or("reorder 操作需要 position（从 1 开始）")?;
                        if dest < 1 || dest > f.items.len() {
                            return Err("position 超出范围".into());
                        }
                        let item = f.items.remove(pos);
                        f.items.insert(dest - 1, item);
                        Ok(json!({ "folder": folder_summary(f) }))
                    }
                    _ => unreachable!(),
                }
            })
        }
        _ => Err(format!("不支持的 action：{action}（可选 add/remove/reorder/toggle_pin）")),
    }
}

fn folder_delete(ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let (app, rt) = ctx.require_app_rt()?;
    let target = args
        .get("folder")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("缺少必填参数：folder")?
        .to_string();
    mutate_app_state(app, rt, |state| {
        let idx = resolve_folder_idx(&state.folders, &target)?;
        let removed = state.folders.remove(idx);
        Ok(json!({ "deleted": folder_summary(&removed) }))
    })
}

fn widgets_list(ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let (_app, rt) = ctx.require_app_rt()?;
    let kind_filter = args.get("kind").and_then(Value::as_str).filter(|s| !s.is_empty());
    let monitor_filter = args.get("monitor").and_then(Value::as_str).filter(|s| !s.is_empty());
    let state = rt.app_state.lock().map_err(|_| "状态锁失败")?;
    let list: Vec<Value> = state
        .widgets
        .iter()
        .filter(|w| kind_filter.is_none_or(|k| w.kind == k))
        .filter(|w| monitor_filter.is_none_or(|m| w.monitor.as_deref() == Some(m)))
        .map(widget_summary)
        .collect();
    Ok(json!({ "widgets": list, "count": list.len() }))
}

fn widget_create(ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let (app, rt) = ctx.require_app_rt()?;
    let kind = args
        .get("kind")
        .and_then(Value::as_str)
        .map(str::trim)
        .ok_or("缺少必填参数：kind")?
        .to_string();
    let (def_c, def_r, def_style) = default_widget_size(&kind)?;
    let cols = args.get("cols").and_then(Value::as_i64).unwrap_or(def_c as i64).clamp(1, 12) as i32;
    let rows = args.get("rows").and_then(Value::as_i64).unwrap_or(def_r as i64).clamp(1, 12) as i32;
    let style = args
        .get("style")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(def_style);
    let monitor = args
        .get("monitor")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let mut cfg = match kind.as_str() {
        "file-cabinet" => json!({ "title": "文件柜", "layout": style, "items": [] }),
        "weather-clock" => json!({ "style": style, "use24Hour": true, "showSeconds": false, "unit": "C" }),
        "memo" => json!({ "style": style, "text": "" }),
        _ => json!({ "style": style }),
    };
    if let Some(extra) = args.get("config").and_then(Value::as_object) {
        if let Some(base) = cfg.as_object_mut() {
            for (k, v) in extra {
                base.insert(k.clone(), v.clone());
            }
        }
    }

    let (_, _, _, _, work_w, work_h, _, _, _, _, _) = get_metrics(app, monitor.as_deref());
    mutate_app_state(app, rt, |state| {
        let (fx, fy) = find_free_slot(state, monitor.as_deref(), cols, rows, work_w, work_h);
        let x = args.get("x").and_then(Value::as_f64).unwrap_or(fx);
        let y = args.get("y").and_then(Value::as_f64).unwrap_or(fy);
        let w = DesktopWidget {
            monitor,
            id: Uuid::new_v4().to_string(),
            kind,
            x,
            y,
            cols,
            rows,
            config: Some(cfg),
        };
        let out = widget_summary(&w);
        state.widgets.push(w);
        Ok(json!({ "widget": out }))
    })
}

fn widget_update(ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let (app, rt) = ctx.require_app_rt()?;
    let id = args
        .get("widgetId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("缺少必填参数：widgetId")?
        .to_string();

    mutate_app_state(app, rt, |state| {
        let w = state
            .widgets
            .iter_mut()
            .find(|w| w.id == id)
            .ok_or_else(|| format!("未找到小组件：{id}"))?;
        if let Some(x) = args.get("x").and_then(Value::as_f64) {
            w.x = x;
        }
        if let Some(y) = args.get("y").and_then(Value::as_f64) {
            w.y = y;
        }
        if let Some(c) = args.get("cols").and_then(Value::as_i64) {
            w.cols = c.clamp(1, 12) as i32;
        }
        if let Some(r) = args.get("rows").and_then(Value::as_i64) {
            w.rows = r.clamp(1, 12) as i32;
        }
        if let Some(m) = args.get("monitor") {
            w.monitor = m.as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
        }
        if let Some(style) = args.get("style").and_then(Value::as_str).filter(|s| !s.is_empty()) {
            let mut cfg = w.config.clone().unwrap_or_else(|| json!({}));
            if w.kind == "file-cabinet" {
                cfg["layout"] = json!(style);
            } else {
                cfg["style"] = json!(style);
            }
            w.config = Some(cfg);
        }
        if let Some(patch) = args.get("configPatch").and_then(Value::as_object) {
            let mut cfg = w.config.clone().unwrap_or_else(|| json!({}));
            if let Some(obj) = cfg.as_object_mut() {
                for (k, v) in patch {
                    if v.is_null() {
                        obj.remove(k);
                    } else {
                        obj.insert(k.clone(), v.clone());
                    }
                }
            }
            w.config = Some(cfg);
        }
        Ok(json!({ "widget": widget_summary(w) }))
    })
}

fn widget_delete(ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let (app, rt) = ctx.require_app_rt()?;
    let id = args
        .get("widgetId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("缺少必填参数：widgetId")?
        .to_string();
    mutate_app_state(app, rt, |state| {
        let pos = state
            .widgets
            .iter()
            .position(|w| w.id == id)
            .ok_or_else(|| format!("未找到小组件：{id}"))?;
        let removed = state.widgets.remove(pos);
        Ok(json!({ "deleted": widget_summary(&removed) }))
    })
}

fn theme_get(ctx: &ToolContext, _args: Value) -> Result<Value, String> {
    let (app, rt) = ctx.require_app_rt()?;
    let settings = rt.app_state.lock().map_err(|_| "状态锁失败")?.settings.clone();
    let wp = compute_wallpaper_info(app, rt);
    Ok(json!({
        "settings": settings,
        "wallpaper": {
            "fit": wp.fit,
            "isDark": wp.is_dark,
            "screenWidth": wp.screen_width,
            "screenHeight": wp.screen_height,
            "workAreaWidth": wp.work_area_width,
            "workAreaHeight": wp.work_area_height,
        }
    }))
}

fn theme_update(ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let (app, rt) = ctx.require_app_rt()?;
    mutate_app_state(app, rt, |state| {
        let s = &mut state.settings;
        if let Some(v) = args.get("expandMode").and_then(Value::as_str) {
            if !matches!(v, "hyperos" | "bubble") {
                return Err("expandMode 仅支持 hyperos 或 bubble".into());
            }
            s.expand_mode = v.to_string();
        }
        if let Some(v) = args.get("glassTheme").and_then(Value::as_str) {
            if !matches!(v, "auto" | "light" | "dark") {
                return Err("glassTheme 仅支持 auto / light / dark".into());
            }
            s.glass_theme = v.to_string();
        }
        if let Some(v) = args.get("material").and_then(Value::as_str) {
            if !matches!(v, "liquid" | "clear" | "frost" | "google" | "aurora" | "ceramic") {
                return Err("material 仅支持 liquid / clear / frost / google / aurora / ceramic".into());
            }
            s.material = v.to_string();
        }
        if let Some(v) = args.get("refraction").and_then(Value::as_u64) {
            s.refraction = v.min(100) as u8;
        }
        if let Some(v) = args.get("cardRadius").and_then(Value::as_i64) {
            s.card_radius = v.clamp(14, 36) as i32;
        }
        if let Some(v) = args.get("glassOpacity").and_then(Value::as_f64) {
            s.glass_opacity = v.clamp(0.0, 0.8);
        }
        if let Some(v) = args.get("blurAmount").and_then(Value::as_i64) {
            s.blur_amount = v.clamp(0, 44) as i32;
        }
        if let Some(v) = args.get("iconSize").and_then(Value::as_i64) {
            s.icon_size = v.clamp(46, 72) as i32;
        }
        if let Some(v) = args.get("showFolderTitle").and_then(Value::as_bool) {
            s.show_folder_title = v;
        }
        if let Some(v) = args.get("showExpandedLabels").and_then(Value::as_bool) {
            s.show_expanded_labels = v;
        }
        if let Some(v) = args.get("snapToGrid").and_then(Value::as_bool) {
            s.snap_to_grid = v;
        }
        if let Some(v) = args.get("pinToDesktop").and_then(Value::as_bool) {
            s.pin_to_desktop = v;
        }
        if let Some(v) = args.get("weekStartsOn").and_then(Value::as_str) {
            if !matches!(v, "monday" | "sunday") {
                return Err("weekStartsOn 仅支持 monday 或 sunday".into());
            }
            s.week_starts_on = v.to_string();
        }
        if let Some(v) = args.get("monitor") {
            s.monitor = v.as_str().map(str::trim).filter(|m| !m.is_empty()).map(str::to_string);
        }
        Ok(json!({ "settings": s.clone() }))
    })
}

pub fn register(reg: &mut ToolRegistry) {
    // Layout scope
    reg.register_tool(ToolDef {
        name: "aura_layout_get",
        title: "读取桌面布局",
        description: "获取显示器列表、桌面系统图标显隐状态以及所有文件夹、小组件和独立图标布局。",
        scope: "layout",
        access: AccessLevel::Read,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::read_only(),
        input_schema: || json!({ "type": "object", "properties": {} }),
        summary: default_summary,
        handler: layout_get,
    });

    reg.register_tool(ToolDef {
        name: "aura_desktop_entries_list",
        title: "读取桌面项目",
        description: "列出本机个人与公共桌面上的应用、文件、快捷方式与文件夹。",
        scope: "layout",
        access: AccessLevel::Read,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::read_only(),
        input_schema: || json!({
            "type": "object",
            "properties": {
                "query": { "type": "string" },
                "kind": { "type": "string", "enum": ["app", "file", "folder", "url"] }
            }
        }),
        summary: default_summary,
        handler: desktop_entries_list,
    });

    reg.register_tool(ToolDef {
        name: "aura_folder_create",
        title: "新建桌面文件夹",
        description: "在 Aura 桌面创建新文件夹卡片并自动寻找空闲网格位置。",
        scope: "layout",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::write(),
        input_schema: || json!({
            "type": "object",
            "required": ["title"],
            "properties": {
                "title": { "type": "string" },
                "cols": { "type": "integer", "minimum": 1, "maximum": 12, "description": "默认 2" },
                "rows": { "type": "integer", "minimum": 1, "maximum": 12, "description": "默认 2" },
                "x": { "type": "number" },
                "y": { "type": "number" },
                "monitor": { "type": "string" },
                "showItemLabels": { "type": "boolean" },
                "sortMode": { "type": "string", "enum": ["manual", "smart"] }
            }
        }),
        summary: default_summary,
        handler: folder_create,
    });

    reg.register_tool(ToolDef {
        name: "aura_folder_update",
        title: "修改桌面文件夹",
        description: "按 ID 或名称修改文件夹标题、位置、尺寸、显示器、标签显示及排序模式。",
        scope: "layout",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::write_idempotent(),
        input_schema: || json!({
            "type": "object",
            "required": ["folder"],
            "properties": {
                "folder": { "type": "string", "description": "文件夹 ID 或精确标题" },
                "title": { "type": "string" },
                "x": { "type": "number" },
                "y": { "type": "number" },
                "cols": { "type": "integer", "minimum": 1, "maximum": 12 },
                "rows": { "type": "integer", "minimum": 1, "maximum": 12 },
                "monitor": { "type": ["string", "null"] },
                "showItemLabels": { "type": "boolean" },
                "sortMode": { "type": "string", "enum": ["manual", "smart"] }
            }
        }),
        summary: default_summary,
        handler: folder_update,
    });

    reg.register_tool(ToolDef {
        name: "aura_folder_manage_items",
        title: "管理文件夹项目",
        description: "向 Aura 文件夹添加、移除、重排或固定项目（仅修改 Aura 关联，不移动或删除磁盘文件）。",
        scope: "layout",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::write(),
        input_schema: || json!({
            "type": "object",
            "required": ["folder", "action"],
            "properties": {
                "folder": { "type": "string" },
                "action": { "type": "string", "enum": ["add", "remove", "reorder", "toggle_pin"] },
                "targets": { "type": "array", "items": { "type": "string" }, "description": "add 时传入桌面名或绝对路径" },
                "item": { "type": "string", "description": "remove/reorder/toggle_pin 时传入项目 ID、名称或路径" },
                "position": { "type": "integer", "minimum": 1, "description": "reorder 目标位置（从 1 开始）" }
            }
        }),
        summary: default_summary,
        handler: folder_manage_items,
    });

    reg.register_tool(ToolDef {
        name: "aura_folder_delete",
        title: "删除桌面文件夹",
        description: "从 Aura 桌面移除指定文件夹卡片（不删除磁盘文件；敏感操作，需用户确认）。",
        scope: "layout",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Always("删除桌面文件夹卡片"),
        annotations: ToolAnnotations::destructive(),
        input_schema: || json!({
            "type": "object",
            "required": ["folder"],
            "properties": { "folder": { "type": "string" } }
        }),
        summary: default_summary,
        handler: folder_delete,
    });

    // Widgets scope
    reg.register_tool(ToolDef {
        name: "aura_widgets_catalog",
        title: "查询小组件目录",
        description: "返回 Aura 支持的全部小组件类型、样式 ID 及默认尺寸。",
        scope: "widgets",
        access: AccessLevel::Read,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::read_only(),
        input_schema: || json!({ "type": "object", "properties": {} }),
        summary: default_summary,
        handler: |_ctx, _args| Ok(json!({ "catalog": widget_catalog_data() })),
    });

    reg.register_tool(ToolDef {
        name: "aura_widgets_list",
        title: "列出桌面小组件",
        description: "列出当前桌面上的小组件实例及其配置，支持按类型或显示器过滤。",
        scope: "widgets",
        access: AccessLevel::Read,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::read_only(),
        input_schema: || json!({
            "type": "object",
            "properties": {
                "kind": { "type": "string" },
                "monitor": { "type": "string" }
            }
        }),
        summary: default_summary,
        handler: widgets_list,
    });

    reg.register_tool(ToolDef {
        name: "aura_widget_create",
        title: "创建桌面小组件",
        description: "在 Aura 桌面创建指定类型和样式的小组件。",
        scope: "widgets",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::write(),
        input_schema: || json!({
            "type": "object",
            "required": ["kind"],
            "properties": {
                "kind": { "type": "string", "enum": ["weather-clock", "file-cabinet", "calendar", "music", "resources", "controls", "mail", "memo", "todo"] },
                "style": { "type": "string" },
                "cols": { "type": "integer", "minimum": 1, "maximum": 12 },
                "rows": { "type": "integer", "minimum": 1, "maximum": 12 },
                "x": { "type": "number" },
                "y": { "type": "number" },
                "monitor": { "type": "string" },
                "config": { "type": "object" }
            }
        }),
        summary: default_summary,
        handler: widget_create,
    });

    reg.register_tool(ToolDef {
        name: "aura_widget_update",
        title: "更新桌面小组件",
        description: "调整小组件位置、尺寸、样式或合并更新其 config 字段。",
        scope: "widgets",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::write_idempotent(),
        input_schema: || json!({
            "type": "object",
            "required": ["widgetId"],
            "properties": {
                "widgetId": { "type": "string" },
                "style": { "type": "string" },
                "cols": { "type": "integer", "minimum": 1, "maximum": 12 },
                "rows": { "type": "integer", "minimum": 1, "maximum": 12 },
                "x": { "type": "number" },
                "y": { "type": "number" },
                "monitor": { "type": ["string", "null"] },
                "configPatch": { "type": "object" }
            }
        }),
        summary: default_summary,
        handler: widget_update,
    });

    reg.register_tool(ToolDef {
        name: "aura_widget_delete",
        title: "删除桌面小组件",
        description: "从 Aura 桌面移除指定小组件（敏感操作，需用户确认）。",
        scope: "widgets",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Always("删除桌面小组件"),
        annotations: ToolAnnotations::destructive(),
        input_schema: || json!({
            "type": "object",
            "required": ["widgetId"],
            "properties": { "widgetId": { "type": "string" } }
        }),
        summary: default_summary,
        handler: widget_delete,
    });

    // Theme scope
    reg.register_tool(ToolDef {
        name: "aura_theme_get",
        title: "读取外观主题",
        description: "读取当前 Aura 材质、色调、圆角、折射、模糊度、图标大小及壁纸信息。",
        scope: "theme",
        access: AccessLevel::Read,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::read_only(),
        input_schema: || json!({ "type": "object", "properties": {} }),
        summary: default_summary,
        handler: theme_get,
    });

    reg.register_tool(ToolDef {
        name: "aura_theme_update",
        title: "更新外观主题",
        description: "实时调整 Aura 材质、主题、圆角、模糊度、透明度、展开模式等视觉设置。",
        scope: "theme",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::write_idempotent(),
        input_schema: || json!({
            "type": "object",
            "properties": {
                "expandMode": { "type": "string", "enum": ["hyperos", "bubble"] },
                "glassTheme": { "type": "string", "enum": ["auto", "light", "dark"] },
                "material": { "type": "string", "enum": ["liquid", "clear", "frost", "google", "aurora", "ceramic"] },
                "refraction": { "type": "integer", "minimum": 0, "maximum": 100 },
                "cardRadius": { "type": "integer", "minimum": 14, "maximum": 36 },
                "glassOpacity": { "type": "number", "minimum": 0, "maximum": 0.8 },
                "blurAmount": { "type": "integer", "minimum": 0, "maximum": 44 },
                "iconSize": { "type": "integer", "minimum": 46, "maximum": 72 },
                "showFolderTitle": { "type": "boolean" },
                "showExpandedLabels": { "type": "boolean" },
                "snapToGrid": { "type": "boolean" },
                "pinToDesktop": { "type": "boolean" },
                "weekStartsOn": { "type": "string", "enum": ["monday", "sunday"] },
                "monitor": { "type": ["string", "null"] }
            }
        }),
        summary: default_summary,
        handler: theme_update,
    });

    reg.register_resource(ResourceDef {
        uri: "aura://layout",
        name: "桌面布局快照",
        description: "所有显示器、文件夹、小组件与独立图标布局。",
        mime_type: "application/json",
        scope: "layout",
        handler: |ctx| layout_get(ctx, json!({})),
    });

    reg.register_resource(ResourceDef {
        uri: "aura://theme",
        name: "外观与主题配置",
        description: "当前玻璃材质、色调、圆角与壁纸摘要。",
        mime_type: "application/json",
        scope: "theme",
        handler: |ctx| theme_get(ctx, json!({})),
    });
}
