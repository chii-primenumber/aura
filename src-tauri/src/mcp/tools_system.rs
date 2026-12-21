use super::registry::{
    default_summary, AccessLevel, ResourceDef, SensitiveCheck, ToolAnnotations, ToolContext,
    ToolDef, ToolRegistry,
};
use crate::widgets;
use serde_json::{json, Value};

fn music_status(_ctx: &ToolContext, _args: Value) -> Result<Value, String> {
    match widgets::media_exec("read", None)? {
        Some(track) => {
            let mut val = serde_json::to_value(track).map_err(|e| e.to_string())?;
            if let Some(obj) = val.as_object_mut() {
                obj.insert("active".into(), json!(true));
                obj.remove("cover");
            }
            Ok(val)
        }
        None => Ok(json!({ "active": false })),
    }
}

fn music_control(ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let action = args
        .get("action")
        .and_then(Value::as_str)
        .ok_or("缺少必填参数：action")?;
    if !matches!(action, "play" | "pause" | "toggle" | "next" | "previous" | "seek") {
        return Err(format!("不支持的音乐操作：{action}"));
    }
    let position_ms = args.get("positionMs").and_then(Value::as_i64);
    if action == "seek" && position_ms.is_none() {
        return Err("seek 操作需要 positionMs 参数".into());
    }
    widgets::media_exec(action, position_ms)?;
    ctx.emit_live_refresh("music");
    std::thread::sleep(std::time::Duration::from_millis(120));
    music_status(ctx, json!({}))
}

fn system_status(ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let include_metrics = args
        .get("includeMetrics")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let include_controls = args
        .get("includeControls")
        .and_then(Value::as_bool)
        .unwrap_or(true);

    let mut out = json!({
        "aura": {
            "version": env!("CARGO_PKG_VERSION"),
        }
    });
    if let (Some(app), Some(rt)) = (&ctx.app, &ctx.rt) {
        let monitors = app.available_monitors().map(|m| m.len()).unwrap_or(0);
        if let Ok(state) = rt.app_state.lock() {
            out["aura"]["monitors"] = json!(monitors);
            out["aura"]["folders"] = json!(state.folders.len());
            out["aura"]["widgets"] = json!(state.widgets.len());
            out["aura"]["icons"] = json!(state.icons.len());
        }
    }
    if include_metrics {
        let metrics = widgets::sample_metrics()?;
        out["metrics"] = serde_json::to_value(metrics).map_err(|e| e.to_string())?;
    }
    if include_controls {
        let controls = widgets::read_control_center_state();
        out["controls"] = serde_json::to_value(controls).map_err(|e| e.to_string())?;
    }
    Ok(out)
}

fn system_control(ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let action = args
        .get("action")
        .and_then(Value::as_str)
        .ok_or("缺少必填参数：action")?;
    let allowed = [
        "set_volume",
        "toggle_mute",
        "toggle_mic",
        "set_brightness",
        "toggle_wifi",
        "toggle_bluetooth",
        "toggle_theme",
        "empty_recycle_bin",
        "lock",
        "sleep",
    ];
    if !allowed.contains(&action) {
        return Err(format!("不支持的系统控制操作：{action}"));
    }
    let value = args
        .get("value")
        .and_then(Value::as_u64)
        .map(|v| v.min(100) as u8);
    if matches!(action, "set_volume" | "set_brightness") && value.is_none() {
        return Err(format!("{action} 操作需要 0..100 的 value 参数"));
    }
    let next = widgets::exec_control_center(action, value);
    ctx.emit_live_refresh("controls");
    serde_json::to_value(next).map_err(|e| e.to_string())
}

fn sensitive_system_action(args: &Value) -> Option<String> {
    match args.get("action").and_then(Value::as_str)? {
        "empty_recycle_bin" => Some("清空 Windows 回收站（不可恢复）".into()),
        "lock" => Some("锁定 Windows 屏幕".into()),
        "sleep" => Some("使电脑进入睡眠状态".into()),
        _ => None,
    }
}

pub fn register(reg: &mut ToolRegistry) {
    reg.register_tool(ToolDef {
        name: "aura_music_status",
        title: "读取音乐状态",
        description: "查询 Windows 当前全局媒体会话的曲目、歌手、播放状态与进度。",
        scope: "music",
        access: AccessLevel::Read,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::read_only(),
        input_schema: || json!({ "type": "object", "properties": {} }),
        summary: default_summary,
        handler: music_status,
    });

    reg.register_tool(ToolDef {
        name: "aura_music_control",
        title: "控制音乐播放",
        description: "执行播放、暂停、切换、上一首、下一首或跳转进度，并实时刷新 Aura 音乐小组件。",
        scope: "music",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::write(),
        input_schema: || json!({
            "type": "object",
            "required": ["action"],
            "properties": {
                "action": { "type": "string", "enum": ["play", "pause", "toggle", "next", "previous", "seek"] },
                "positionMs": { "type": "integer", "minimum": 0, "description": "seek 目标毫秒数" }
            }
        }),
        summary: default_summary,
        handler: music_control,
    });

    reg.register_tool(ToolDef {
        name: "aura_system_status",
        title: "查询系统状态",
        description: "获取 CPU、GPU、内存、磁盘、温度、电量、音量、亮度、无线开关及回收站状态。",
        scope: "system",
        access: AccessLevel::Read,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::read_only(),
        input_schema: || json!({
            "type": "object",
            "properties": {
                "includeMetrics": { "type": "boolean", "description": "默认 true" },
                "includeControls": { "type": "boolean", "description": "默认 true" }
            }
        }),
        summary: default_summary,
        handler: system_status,
    });

    reg.register_tool(ToolDef {
        name: "aura_system_control",
        title: "系统快捷控制",
        description: "调整音量、静音、麦克风、亮度、Wi-Fi、蓝牙、深浅模式；清空回收站、锁屏、睡眠需用户确认。",
        scope: "system",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Dynamic(sensitive_system_action),
        annotations: ToolAnnotations::write(),
        input_schema: || json!({
            "type": "object",
            "required": ["action"],
            "properties": {
                "action": {
                    "type": "string",
                    "enum": ["set_volume", "toggle_mute", "toggle_mic", "set_brightness", "toggle_wifi", "toggle_bluetooth", "toggle_theme", "empty_recycle_bin", "lock", "sleep"]
                },
                "value": { "type": "integer", "minimum": 0, "maximum": 100, "description": "用于 set_volume / set_brightness" }
            }
        }),
        summary: default_summary,
        handler: system_control,
    });

    reg.register_resource(ResourceDef {
        uri: "aura://status",
        name: "系统与 Aura 状态",
        description: "实时硬件指标、控制中心状态与 Aura 运行概览。",
        mime_type: "application/json",
        scope: "system",
        handler: |ctx| system_status(ctx, json!({})),
    });
}
