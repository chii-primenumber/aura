use super::registry::{
    default_summary, AccessLevel, SensitiveCheck, ToolAnnotations, ToolContext, ToolDef,
    ToolRegistry,
};
use crate::mail::{self, SendMailInput};
use serde_json::{json, Value};

fn req_str(args: &Value, key: &str) -> Result<String, String> {
    args.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .ok_or_else(|| format!("缺少必填参数：{key}"))
}

fn req_u32(args: &Value, key: &str) -> Result<u32, String> {
    args.get(key)
        .and_then(Value::as_u64)
        .and_then(|v| u32::try_from(v).ok())
        .ok_or_else(|| format!("缺少有效整数参数：{key}"))
}

fn mail_list_accounts(_ctx: &ToolContext, _args: Value) -> Result<Value, String> {
    let list = tauri::async_runtime::block_on(mail::mail_list_accounts())?;
    serde_json::to_value(list).map_err(|e| e.to_string())
}

fn mail_list_messages(_ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let account_id = args
        .get("accountId")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("all")
        .trim()
        .to_string();
    let mailbox = args
        .get("mailbox")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let sync = args.get("sync").and_then(Value::as_bool).unwrap_or(false);
    let unread_only = args.get("unreadOnly").and_then(Value::as_bool).unwrap_or(false);
    let limit = args
        .get("limit")
        .and_then(Value::as_u64)
        .map(|v| v.clamp(1, 100) as usize)
        .unwrap_or(30);

    if let Some(mb) = mailbox {
        if account_id != "all" && !mb.eq_ignore_ascii_case("INBOX") {
            let mut snap = tauri::async_runtime::block_on(mail::mail_fetch_folder(account_id, mb))?;
            if unread_only {
                snap.messages.retain(|m| !m.seen);
            }
            snap.messages.truncate(limit);
            return serde_json::to_value(snap).map_err(|e| e.to_string());
        }
    }

    let mut snap = if sync {
        tauri::async_runtime::block_on(mail::mail_sync_inbox(account_id))?
    } else {
        tauri::async_runtime::block_on(mail::mail_get_cached_inbox(account_id))?
    };
    if unread_only {
        snap.messages.retain(|m| !m.seen);
    }
    snap.messages.truncate(limit);
    serde_json::to_value(snap).map_err(|e| e.to_string())
}

fn mail_list_folders(_ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let account_id = req_str(&args, "accountId")?;
    let force = args.get("force").and_then(Value::as_bool);
    let folders = tauri::async_runtime::block_on(mail::mail_list_folders(account_id, force))?;
    serde_json::to_value(folders).map_err(|e| e.to_string())
}

fn mail_read_message(_ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let account_id = req_str(&args, "accountId")?;
    let uid = req_u32(&args, "uid")?;
    let mailbox = args
        .get("mailbox")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let include_html = args.get("includeHtml").and_then(Value::as_bool).unwrap_or(false);
    let mut detail =
        tauri::async_runtime::block_on(mail::mail_read_message(account_id, uid, mailbox))?;
    if !include_html {
        detail.html_body = None;
    }
    serde_json::to_value(detail).map_err(|e| e.to_string())
}

fn mail_mark_seen(_ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let account_id = req_str(&args, "accountId")?;
    let uid = req_u32(&args, "uid")?;
    let seen = args
        .get("seen")
        .and_then(Value::as_bool)
        .ok_or("缺少必填参数：seen")?;
    let mailbox = args
        .get("mailbox")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let snap =
        tauri::async_runtime::block_on(mail::mail_mark_seen(account_id, uid, seen, mailbox))?;
    Ok(json!({ "accountId": snap.account_id, "unread": snap.unread }))
}

fn mail_toggle_flag(_ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let account_id = req_str(&args, "accountId")?;
    let uid = req_u32(&args, "uid")?;
    let flagged = args
        .get("flagged")
        .and_then(Value::as_bool)
        .ok_or("缺少必填参数：flagged")?;
    let mailbox = args
        .get("mailbox")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let result =
        tauri::async_runtime::block_on(mail::mail_toggle_flag(account_id, uid, flagged, mailbox))?;
    Ok(json!({ "flagged": result }))
}

fn mail_move_message(_ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let account_id = req_str(&args, "accountId")?;
    let uid = req_u32(&args, "uid")?;
    let from_mailbox = args
        .get("fromMailbox")
        .and_then(Value::as_str)
        .unwrap_or("INBOX")
        .trim()
        .to_string();
    let target = req_str(&args, "target")?;
    let snap = tauri::async_runtime::block_on(mail::mail_move_message(
        account_id,
        uid,
        from_mailbox,
        target,
    ))?;
    Ok(json!({ "accountId": snap.account_id, "unread": snap.unread }))
}

fn mail_send(_ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let account_id = req_str(&args, "accountId")?;
    let input = SendMailInput {
        to: req_str(&args, "to")?,
        subject: req_str(&args, "subject")?,
        body: args
            .get("body")
            .and_then(Value::as_str)
            .ok_or("缺少必填参数：body")?
            .to_string(),
        in_reply_to: args
            .get("inReplyTo")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
    };
    tauri::async_runtime::block_on(mail::mail_send_message(account_id, input))?;
    Ok(json!({ "sent": true }))
}

fn mail_delete_permanent(_ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let account_id = req_str(&args, "accountId")?;
    let uid = req_u32(&args, "uid")?;
    let mailbox = args
        .get("mailbox")
        .and_then(Value::as_str)
        .unwrap_or("INBOX")
        .trim()
        .to_string();
    let snap =
        tauri::async_runtime::block_on(mail::mail_delete_permanent(account_id, uid, mailbox))?;
    Ok(json!({ "deleted": true, "accountId": snap.account_id, "unread": snap.unread }))
}

fn is_sensitive_move(args: &Value) -> Option<String> {
    let target = args.get("target").and_then(Value::as_str)?.to_ascii_lowercase();
    if matches!(target.as_str(), "trash" | "junk")
        || target.contains("delete")
        || target.contains("trash")
        || target.contains("junk")
    {
        Some("将邮件移至回收站或垃圾邮件".to_string())
    } else {
        None
    }
}

fn send_mail_summary(args: &Value) -> String {
    let to = args.get("to").and_then(Value::as_str).unwrap_or("");
    let subj = args.get("subject").and_then(Value::as_str).unwrap_or("");
    let preview: String = args
        .get("body")
        .and_then(Value::as_str)
        .unwrap_or("")
        .chars()
        .take(80)
        .collect();
    format!("收件人：{to}\n主题：{subj}\n正文预览：{preview}")
}

pub fn register(reg: &mut ToolRegistry) {
    reg.register_tool(ToolDef {
        name: "aura_mail_list_accounts",
        title: "列出邮箱账户",
        description: "获取 Aura 已配置的邮箱账户列表、未读数和实时连接状态（不含密码）。",
        scope: "mail",
        access: AccessLevel::Read,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::read_only(),
        input_schema: || json!({ "type": "object", "properties": {} }),
        summary: default_summary,
        handler: mail_list_accounts,
    });

    reg.register_tool(ToolDef {
        name: "aura_mail_list_messages",
        title: "获取邮件列表",
        description: "读取聚合或指定账户/分区的邮件摘要列表，可选择仅看未读或先触发同步。",
        scope: "mail",
        access: AccessLevel::Read,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::read_only(),
        input_schema: || json!({
            "type": "object",
            "properties": {
                "accountId": { "type": "string", "description": "账户 ID，默认 \"all\" 聚合收件箱" },
                "mailbox": { "type": "string", "description": "指定 IMAP 分区名（非收件箱时需指定 accountId）" },
                "sync": { "type": "boolean", "description": "是否先强制从 IMAP 同步，默认 false" },
                "unreadOnly": { "type": "boolean", "description": "是否仅返回未读邮件" },
                "limit": { "type": "integer", "minimum": 1, "maximum": 100, "description": "默认 30" }
            }
        }),
        summary: default_summary,
        handler: mail_list_messages,
    });

    reg.register_tool(ToolDef {
        name: "aura_mail_list_folders",
        title: "列出邮箱分区",
        description: "获取指定邮箱账户的 IMAP 分区/文件夹列表。",
        scope: "mail",
        access: AccessLevel::Read,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::read_only(),
        input_schema: || json!({
            "type": "object",
            "required": ["accountId"],
            "properties": {
                "accountId": { "type": "string" },
                "force": { "type": "boolean" }
            }
        }),
        summary: default_summary,
        handler: mail_list_folders,
    });

    reg.register_tool(ToolDef {
        name: "aura_mail_read_message",
        title: "读取邮件正文",
        description: "按账户 ID 与 UID 读取邮件纯文本正文和附件元数据（默认省略 HTML 正文以节省上下文）。",
        scope: "mail",
        access: AccessLevel::Read,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::read_only(),
        input_schema: || json!({
            "type": "object",
            "required": ["accountId", "uid"],
            "properties": {
                "accountId": { "type": "string" },
                "uid": { "type": "integer" },
                "mailbox": { "type": "string" },
                "includeHtml": { "type": "boolean", "description": "默认 false" }
            }
        }),
        summary: default_summary,
        handler: mail_read_message,
    });

    reg.register_tool(ToolDef {
        name: "aura_mail_mark_seen",
        title: "标记邮件已读/未读",
        description: "修改指定邮件的已读状态并实时同步 Aura 收件箱未读计数。",
        scope: "mail",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::write_idempotent(),
        input_schema: || json!({
            "type": "object",
            "required": ["accountId", "uid", "seen"],
            "properties": {
                "accountId": { "type": "string" },
                "uid": { "type": "integer" },
                "seen": { "type": "boolean" },
                "mailbox": { "type": "string" }
            }
        }),
        summary: default_summary,
        handler: mail_mark_seen,
    });

    reg.register_tool(ToolDef {
        name: "aura_mail_toggle_flag",
        title: "设置邮件星标",
        description: "为指定邮件添加或移除星标。",
        scope: "mail",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::write_idempotent(),
        input_schema: || json!({
            "type": "object",
            "required": ["accountId", "uid", "flagged"],
            "properties": {
                "accountId": { "type": "string" },
                "uid": { "type": "integer" },
                "flagged": { "type": "boolean" },
                "mailbox": { "type": "string" }
            }
        }),
        summary: default_summary,
        handler: mail_toggle_flag,
    });

    reg.register_tool(ToolDef {
        name: "aura_mail_move_message",
        title: "移动邮件分区",
        description: "将邮件移动到 archive/inbox/trash/junk 或指定分区（移入回收站或垃圾邮件需用户确认）。",
        scope: "mail",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Dynamic(is_sensitive_move),
        annotations: ToolAnnotations::write(),
        input_schema: || json!({
            "type": "object",
            "required": ["accountId", "uid", "target"],
            "properties": {
                "accountId": { "type": "string" },
                "uid": { "type": "integer" },
                "fromMailbox": { "type": "string", "description": "默认 INBOX" },
                "target": { "type": "string", "description": "archive/inbox/trash/junk 或分区名" }
            }
        }),
        summary: default_summary,
        handler: mail_move_message,
    });

    reg.register_tool(ToolDef {
        name: "aura_mail_send",
        title: "发送邮件",
        description: "通过指定 Aura 邮箱账户发送邮件（敏感操作，需用户确认）。",
        scope: "mail",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Always("发送外部邮件"),
        annotations: ToolAnnotations {
            read_only: false,
            destructive: true,
            idempotent: false,
            open_world: true,
        },
        input_schema: || json!({
            "type": "object",
            "required": ["accountId", "to", "subject", "body"],
            "properties": {
                "accountId": { "type": "string" },
                "to": { "type": "string", "description": "收件人邮箱或 姓名 <email>" },
                "subject": { "type": "string" },
                "body": { "type": "string", "description": "纯文本正文" },
                "inReplyTo": { "type": "string", "description": "回复邮件的 Message-ID" }
            }
        }),
        summary: send_mail_summary,
        handler: mail_send,
    });

    reg.register_tool(ToolDef {
        name: "aura_mail_delete_permanent",
        title: "永久删除邮件",
        description: "永久删除指定邮件且不可恢复（高危操作，需用户确认）。",
        scope: "mail",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Always("永久删除邮件（不可恢复）"),
        annotations: ToolAnnotations::destructive(),
        input_schema: || json!({
            "type": "object",
            "required": ["accountId", "uid"],
            "properties": {
                "accountId": { "type": "string" },
                "uid": { "type": "integer" },
                "mailbox": { "type": "string", "description": "默认 INBOX" }
            }
        }),
        summary: default_summary,
        handler: mail_delete_permanent,
    });
}
