use super::registry::{
    default_summary, AccessLevel, ResourceDef, SensitiveCheck, ToolAnnotations, ToolContext,
    ToolDef, ToolRegistry,
};
use super::tools_desktop::find_free_slot;
use crate::{mutate_app_state, DesktopWidget};
use serde_json::{json, Value};
use uuid::Uuid;

fn memo_item_json(w: &DesktopWidget) -> Value {
    let cfg = w.config.as_ref();
    json!({
        "id": w.id,
        "style": cfg.and_then(|c| c.get("style")).and_then(Value::as_str).unwrap_or("paper"),
        "text": cfg.and_then(|c| c.get("text")).and_then(Value::as_str).unwrap_or(""),
        "monitor": w.monitor,
        "x": w.x,
        "y": w.y,
        "cols": w.cols,
        "rows": w.rows,
    })
}

fn memo_list(ctx: &ToolContext, _args: Value) -> Result<Value, String> {
    let (_app, rt) = ctx.require_app_rt()?;
    let state = rt.app_state.lock().map_err(|_| "状态锁失败")?;
    let memos: Vec<Value> = state
        .widgets
        .iter()
        .filter(|w| w.kind == "memo")
        .map(memo_item_json)
        .collect();
    Ok(json!({ "memos": memos, "count": memos.len() }))
}

fn memo_update(ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let (app, rt) = ctx.require_app_rt()?;
    let text = args
        .get("text")
        .and_then(Value::as_str)
        .ok_or("缺少必填参数：text")?
        .to_string();
    let mode = args.get("mode").and_then(Value::as_str).unwrap_or("replace");
    if !matches!(mode, "replace" | "append" | "prepend") {
        return Err(format!("无效模式：{mode}（可选 replace/append/prepend）"));
    }
    let widget_id = args
        .get("widgetId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let create_if_missing = args
        .get("createIfMissing")
        .and_then(Value::as_bool)
        .unwrap_or(widget_id.is_none());
    let style = args
        .get("style")
        .and_then(Value::as_str)
        .filter(|s| matches!(*s, "paper" | "plain"))
        .unwrap_or("paper")
        .to_string();
    let monitor = args
        .get("monitor")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let (_, _, _, _, work_w, work_h, _, _, _, _, _) =
        crate::get_metrics(app, monitor.as_deref());

    mutate_app_state(app, rt, |state| {
        let target_idx = if let Some(ref id) = widget_id {
            state
                .widgets
                .iter()
                .position(|w| w.kind == "memo" && w.id == *id)
        } else {
            state.widgets.iter().position(|w| w.kind == "memo")
        };

        if let Some(idx) = target_idx {
            let w = &mut state.widgets[idx];
            let mut cfg = w.config.clone().unwrap_or_else(|| json!({ "style": "paper", "text": "" }));
            let prev = cfg.get("text").and_then(Value::as_str).unwrap_or("");
            let next_text = match mode {
                "append" if prev.is_empty() => text.clone(),
                "append" => format!("{prev}\n{text}"),
                "prepend" if prev.is_empty() => text.clone(),
                "prepend" => format!("{text}\n{prev}"),
                _ => text.clone(),
            };
            cfg["text"] = json!(next_text);
            w.config = Some(cfg);
            return Ok(json!({ "created": false, "memo": memo_item_json(w) }));
        }

        if !create_if_missing {
            return Err("未找到目标备忘录小组件".into());
        }
        let cols = if style == "plain" { 2 } else { 3 };
        let rows = if style == "plain" { 2 } else { 3 };
        let (x, y) = find_free_slot(state, monitor.as_deref(), cols, rows, work_w, work_h);
        let new_widget = DesktopWidget {
            monitor: monitor.clone(),
            id: Uuid::new_v4().to_string(),
            kind: "memo".into(),
            x,
            y,
            cols,
            rows,
            config: Some(json!({ "style": style, "text": text })),
        };
        let out = memo_item_json(&new_widget);
        state.widgets.push(new_widget);
        Ok(json!({ "created": true, "memo": out }))
    })
}

pub fn register(reg: &mut ToolRegistry) {
    reg.register_tool(ToolDef {
        name: "aura_memo_list",
        title: "读取桌面备忘录",
        description: "列出 Aura 桌面上的全部备忘录小组件及其文本内容。",
        scope: "memo",
        access: AccessLevel::Read,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::read_only(),
        input_schema: || json!({ "type": "object", "properties": {} }),
        summary: default_summary,
        handler: memo_list,
    });

    reg.register_tool(ToolDef {
        name: "aura_memo_update",
        title: "更新桌面备忘录",
        description: "替换、追加或前置写入 Aura 桌面备忘录内容；若无备忘录组件则可自动新建。",
        scope: "memo",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::write_idempotent(),
        input_schema: || json!({
            "type": "object",
            "required": ["text"],
            "properties": {
                "widgetId": { "type": "string", "description": "指定备忘录组件 ID，省略则操作第一个" },
                "text": { "type": "string", "description": "要写入的文本" },
                "mode": { "type": "string", "enum": ["replace", "append", "prepend"], "description": "默认 replace" },
                "createIfMissing": { "type": "boolean", "description": "不存在备忘录时是否自动创建" },
                "style": { "type": "string", "enum": ["paper", "plain"] },
                "monitor": { "type": "string" }
            }
        }),
        summary: default_summary,
        handler: memo_update,
    });

    reg.register_resource(ResourceDef {
        uri: "aura://memos",
        name: "桌面备忘录",
        description: "全部桌面备忘录小组件的文本内容。",
        mime_type: "application/json",
        scope: "memo",
        handler: |ctx| memo_list(ctx, json!({})),
    });
}
