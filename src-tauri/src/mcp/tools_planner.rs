use super::registry::{
    default_summary, AccessLevel, ResourceDef, SensitiveCheck, ToolAnnotations, ToolContext,
    ToolDef, ToolRegistry,
};
use crate::planner;
use serde_json::{json, Value};
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn ensure_array<'a>(obj: &'a mut Value, key: &str) -> &'a mut Vec<Value> {
    if !obj.get(key).is_some_and(Value::is_array) {
        obj[key] = json!([]);
    }
    obj[key].as_array_mut().unwrap()
}

fn req_str(args: &Value, key: &str) -> Result<String, String> {
    args.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .ok_or_else(|| format!("缺少必填参数：{key}"))
}

fn valid_priority(p: &str) -> Result<&'static str, String> {
    match p {
        "none" => Ok("none"),
        "low" => Ok("low"),
        "medium" => Ok("medium"),
        "high" => Ok("high"),
        _ => Err(format!("无效优先级：{p}（可选 none/low/medium/high）")),
    }
}

fn calendar_list(_ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let today = planner::local_today_str();
    let start_date = args
        .get("startDate")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&today)
        .trim()
        .to_string();
    let end_date = args
        .get("endDate")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&start_date)
        .trim()
        .to_string();
    let category_filter = args
        .get("categoryId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let include_tasks = args
        .get("includeTasks")
        .and_then(Value::as_bool)
        .unwrap_or(true);

    let dates = planner::expand_date_range(&start_date, &end_date)?;
    let data = planner::load_planner_value()?;
    let categories = data.get("categories").cloned().unwrap_or_else(|| json!([]));
    let empty_vec = Vec::new();
    let events = data.get("events").and_then(Value::as_array).unwrap_or(&empty_vec);
    let tasks = data.get("tasks").and_then(Value::as_array).unwrap_or(&empty_vec);

    let mut occurrences = Vec::new();
    let mut matched_events = Vec::new();

    for ev in events {
        if let Some(cat) = category_filter {
            if ev.get("categoryId").and_then(Value::as_str) != Some(cat) {
                continue;
            }
        }
        let ev_start = ev.get("startDate").and_then(Value::as_str).unwrap_or("");
        let rec = ev.get("recurrence").filter(|v| !v.is_null());
        let completed_dates = ev.get("completedDates").and_then(Value::as_array);
        let mut hit = false;
        for d in &dates {
            if planner::occurs_on_date_str(ev_start, rec, d) {
                hit = true;
                let is_rec = rec
                    .and_then(|r| r.get("freq"))
                    .and_then(Value::as_str)
                    .is_some_and(|f| !f.is_empty() && f != "none");
                let done = if is_rec {
                    completed_dates.is_some_and(|arr| arr.iter().any(|x| x.as_str() == Some(d)))
                } else {
                    ev.get("done").and_then(Value::as_bool).unwrap_or(false)
                };
                occurrences.push(json!({
                    "source": "event",
                    "id": ev.get("id"),
                    "occurrenceDate": d,
                    "title": ev.get("title"),
                    "categoryId": ev.get("categoryId"),
                    "allDay": ev.get("allDay").and_then(Value::as_bool).unwrap_or(true),
                    "startTime": ev.get("startTime"),
                    "endTime": ev.get("endTime"),
                    "location": ev.get("location"),
                    "notes": ev.get("notes"),
                    "priority": ev.get("priority").unwrap_or(&json!("none")),
                    "done": done,
                    "reminderEnabled": ev.get("reminderEnabled").and_then(Value::as_bool).unwrap_or(false),
                    "syncToTodo": ev.get("syncToTodo").and_then(Value::as_bool).unwrap_or(false),
                }));
            }
        }
        if hit {
            matched_events.push(ev.clone());
        }
    }

    if include_tasks {
        for t in tasks {
            if t.get("showOnCalendar").and_then(Value::as_bool) == Some(false) {
                continue;
            }
            if let Some(cat) = category_filter {
                if t.get("categoryId").and_then(Value::as_str) != Some(cat) {
                    continue;
                }
            }
            let Some(due) = t.get("dueDate").and_then(Value::as_str).filter(|s| !s.is_empty()) else {
                continue;
            };
            let rec = t.get("recurrence").filter(|v| !v.is_null());
            let completed_dates = t.get("completedDates").and_then(Value::as_array);
            for d in &dates {
                if planner::occurs_on_date_str(due, rec, d) {
                    let is_rec = rec
                        .and_then(|r| r.get("freq"))
                        .and_then(Value::as_str)
                        .is_some_and(|f| !f.is_empty() && f != "none");
                    let done = if is_rec {
                        completed_dates.is_some_and(|arr| arr.iter().any(|x| x.as_str() == Some(d)))
                    } else {
                        t.get("done").and_then(Value::as_bool).unwrap_or(false)
                    };
                    occurrences.push(json!({
                        "source": "task",
                        "id": t.get("id"),
                        "occurrenceDate": d,
                        "title": t.get("title"),
                        "categoryId": t.get("categoryId"),
                        "allDay": t.get("allDay").and_then(Value::as_bool).unwrap_or(t.get("dueTime").is_none()),
                        "startTime": t.get("dueTime"),
                        "endTime": t.get("endTime"),
                        "notes": t.get("notes"),
                        "priority": t.get("priority").unwrap_or(&json!("none")),
                        "done": done,
                        "reminderEnabled": t.get("reminderEnabled").and_then(Value::as_bool).unwrap_or(false),
                    }));
                }
            }
        }
    }

    occurrences.sort_by(|a, b| {
        let da = a.get("occurrenceDate").and_then(Value::as_str).unwrap_or("");
        let db = b.get("occurrenceDate").and_then(Value::as_str).unwrap_or("");
        let ta = a.get("startTime").and_then(Value::as_str).unwrap_or("00:00");
        let tb = b.get("startTime").and_then(Value::as_str).unwrap_or("00:00");
        (da, ta).cmp(&(db, tb))
    });

    Ok(json!({
        "today": today,
        "range": { "startDate": start_date, "endDate": end_date },
        "categories": categories,
        "occurrences": occurrences,
        "rawEvents": matched_events,
    }))
}

fn calendar_create_event(_ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let title = req_str(&args, "title")?;
    let start_date = req_str(&args, "startDate")?;
    // Validate date format via expand_date_range
    let _ = planner::expand_date_range(&start_date, &start_date)?;
    let priority = match args.get("priority").and_then(Value::as_str) {
        Some(p) => valid_priority(p)?,
        None => "none",
    };
    let start_time = args.get("startTime").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty());
    let all_day = args
        .get("allDay")
        .and_then(Value::as_bool)
        .unwrap_or(start_time.is_none());
    let ts = now_ms();
    let id = Uuid::new_v4().to_string();

    let mut ev = json!({
        "id": id,
        "title": title,
        "categoryId": args.get("categoryId").and_then(Value::as_str).unwrap_or("work"),
        "startDate": start_date,
        "allDay": all_day,
        "syncToTodo": args.get("syncToTodo").and_then(Value::as_bool).unwrap_or(false),
        "priority": priority,
        "subtasks": args.get("subtasks").cloned().unwrap_or_else(|| json!([])),
        "done": false,
        "completedDates": [],
        "reminderEnabled": args.get("reminderEnabled").and_then(Value::as_bool).unwrap_or(false),
        "createdAt": ts,
        "updatedAt": ts,
    });
    for opt_key in ["endDate", "startTime", "endTime", "location", "notes", "recurrence", "reminderMinutesBefore"] {
        if let Some(val) = args.get(opt_key) {
            if !val.is_null() {
                ev[opt_key] = val.clone();
            }
        }
    }

    planner::mutate_planner(|data| {
        ensure_array(data, "events").push(ev.clone());
        Ok(json!({ "event": ev }))
    })
}

fn calendar_update_event(_ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let id = req_str(&args, "id")?;
    let toggle_date = args
        .get("toggleCompletedDate")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    planner::mutate_planner(|data| {
        let events = ensure_array(data, "events");
        let ev = events
            .iter_mut()
            .find(|e| e.get("id").and_then(Value::as_str) == Some(id.as_str()))
            .ok_or_else(|| format!("未找到日程：{id}"))?;

        if let Some(s) = args.get("startDate").and_then(Value::as_str) {
            let _ = planner::expand_date_range(s, s)?;
            ev["startDate"] = json!(s);
        }
        if let Some(p) = args.get("priority").and_then(Value::as_str) {
            ev["priority"] = json!(valid_priority(p)?);
        }
        for key in [
            "title", "notes", "location", "categoryId", "endDate", "startTime", "endTime",
            "allDay", "recurrence", "reminderEnabled", "reminderMinutesBefore", "syncToTodo",
            "subtasks", "done",
        ] {
            if let Some(val) = args.get(key) {
                if val.is_null() {
                    if let Some(obj) = ev.as_object_mut() {
                        obj.remove(key);
                    }
                } else {
                    ev[key] = val.clone();
                }
            }
        }
        if let Some(date_str) = toggle_date {
            let arr = ensure_array(ev, "completedDates");
            if let Some(pos) = arr.iter().position(|v| v.as_str() == Some(date_str.as_str())) {
                arr.remove(pos);
            } else {
                arr.push(json!(date_str));
            }
        }
        ev["updatedAt"] = json!(now_ms());
        Ok(json!({ "event": ev.clone() }))
    })
}

fn calendar_delete_event(_ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let id = req_str(&args, "id")?;
    planner::mutate_planner(|data| {
        let events = ensure_array(data, "events");
        let pos = events
            .iter()
            .position(|e| e.get("id").and_then(Value::as_str) == Some(id.as_str()))
            .ok_or_else(|| format!("未找到日程：{id}"))?;
        let removed = events.remove(pos);
        Ok(json!({ "deleted": removed }))
    })
}

fn todo_list(_ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let today = planner::local_today_str();
    let scope = args.get("scope").and_then(Value::as_str).unwrap_or("all");
    let category_filter = args
        .get("categoryId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let query = args
        .get("query")
        .and_then(Value::as_str)
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty());
    let include_completed = args
        .get("includeCompleted")
        .and_then(Value::as_bool)
        .unwrap_or(true);

    let data = planner::load_planner_value()?;
    let categories = data.get("categories").cloned().unwrap_or_else(|| json!([]));
    let empty_vec = Vec::new();
    let all_tasks = data.get("tasks").and_then(Value::as_array).unwrap_or(&empty_vec);

    let mut total = 0usize;
    let mut completed = 0usize;
    let mut overdue = 0usize;
    let mut due_today = 0usize;
    let mut filtered = Vec::new();

    for t in all_tasks {
        total += 1;
        let done = t.get("done").and_then(Value::as_bool).unwrap_or(false);
        let due = t.get("dueDate").and_then(Value::as_str).filter(|s| !s.is_empty());
        let prio = t.get("priority").and_then(Value::as_str).unwrap_or("none");
        if done {
            completed += 1;
        } else if let Some(d) = due {
            if d < today.as_str() {
                overdue += 1;
            } else if d == today.as_str() {
                due_today += 1;
            }
        }

        if !include_completed && done && scope != "completed" {
            continue;
        }
        if let Some(cat) = category_filter {
            if t.get("categoryId").and_then(Value::as_str) != Some(cat) {
                continue;
            }
        }
        if let Some(q) = &query {
            let title = t.get("title").and_then(Value::as_str).unwrap_or("").to_lowercase();
            let notes = t.get("notes").and_then(Value::as_str).unwrap_or("").to_lowercase();
            if !title.contains(q) && !notes.contains(q) {
                continue;
            }
        }
        let matches_scope = match scope {
            "today" => !done && due == Some(today.as_str()),
            "upcoming" => !done && due.is_some_and(|d| d > today.as_str()),
            "overdue" => !done && due.is_some_and(|d| d < today.as_str()),
            "high" => !done && prio == "high",
            "completed" => done,
            _ => true,
        };
        if matches_scope {
            filtered.push(t.clone());
        }
    }

    Ok(json!({
        "today": today,
        "scope": scope,
        "categories": categories,
        "counts": {
            "total": total,
            "active": total.saturating_sub(completed),
            "completed": completed,
            "dueToday": due_today,
            "overdue": overdue,
        },
        "tasks": filtered,
    }))
}

fn normalize_subtasks(val: Option<&Value>) -> Value {
    let Some(arr) = val.and_then(Value::as_array) else {
        return json!([]);
    };
    let items: Vec<Value> = arr
        .iter()
        .filter_map(|item| {
            if let Some(text) = item.as_str() {
                let t = text.trim();
                return (!t.is_empty()).then(|| json!({
                    "id": Uuid::new_v4().to_string(),
                    "text": t,
                    "done": false,
                }));
            }
            let text = item.get("text").and_then(Value::as_str)?.trim();
            if text.is_empty() {
                return None;
            }
            let id = item
                .get("id")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| Uuid::new_v4().to_string());
            let done = item.get("done").and_then(Value::as_bool).unwrap_or(false);
            Some(json!({ "id": id, "text": text, "done": done }))
        })
        .collect();
    Value::Array(items)
}

fn todo_create(_ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let title = req_str(&args, "title")?;
    let priority = match args.get("priority").and_then(Value::as_str) {
        Some(p) => valid_priority(p)?,
        None => "none",
    };
    if let Some(d) = args.get("dueDate").and_then(Value::as_str).filter(|s| !s.is_empty()) {
        let _ = planner::expand_date_range(d, d)?;
    }
    let ts = now_ms();
    let id = Uuid::new_v4().to_string();
    let mut task = json!({
        "id": id,
        "title": title,
        "done": false,
        "categoryId": args.get("categoryId").and_then(Value::as_str).unwrap_or("inbox"),
        "priority": priority,
        "subtasks": normalize_subtasks(args.get("subtasks")),
        "showOnCalendar": args.get("showOnCalendar").and_then(Value::as_bool).unwrap_or(true),
        "completedDates": [],
        "reminderEnabled": args.get("reminderEnabled").and_then(Value::as_bool).unwrap_or(false),
        "createdAt": ts,
        "updatedAt": ts,
    });
    for key in ["notes", "dueDate", "dueTime", "endTime", "allDay", "recurrence", "reminderMinutesBefore"] {
        if let Some(val) = args.get(key) {
            if !val.is_null() {
                task[key] = val.clone();
            }
        }
    }

    planner::mutate_planner(|data| {
        ensure_array(data, "tasks").push(task.clone());
        Ok(json!({ "task": task }))
    })
}

fn todo_update(_ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let id = req_str(&args, "id")?;
    planner::mutate_planner(|data| {
        let tasks = ensure_array(data, "tasks");
        let task = tasks
            .iter_mut()
            .find(|t| t.get("id").and_then(Value::as_str) == Some(id.as_str()))
            .ok_or_else(|| format!("未找到待办：{id}"))?;

        if let Some(p) = args.get("priority").and_then(Value::as_str) {
            task["priority"] = json!(valid_priority(p)?);
        }
        if let Some(d) = args.get("dueDate").and_then(Value::as_str).filter(|s| !s.is_empty()) {
            let _ = planner::expand_date_range(d, d)?;
        }
        if let Some(sub) = args.get("subtasks") {
            task["subtasks"] = normalize_subtasks(Some(sub));
        }
        if let Some(done) = args.get("done").and_then(Value::as_bool) {
            task["done"] = json!(done);
            if done {
                task["completedAt"] = json!(now_ms());
            } else if let Some(obj) = task.as_object_mut() {
                obj.remove("completedAt");
            }
        }
        if let Some(cdate) = args.get("completedDate").and_then(Value::as_str).filter(|s| !s.is_empty()) {
            let arr = ensure_array(task, "completedDates");
            if let Some(pos) = arr.iter().position(|v| v.as_str() == Some(cdate)) {
                arr.remove(pos);
            } else {
                arr.push(json!(cdate));
            }
        }
        for key in [
            "title", "notes", "categoryId", "dueDate", "dueTime", "endTime", "allDay",
            "recurrence", "reminderEnabled", "reminderMinutesBefore", "showOnCalendar",
        ] {
            if let Some(val) = args.get(key) {
                if val.is_null() {
                    if let Some(obj) = task.as_object_mut() {
                        obj.remove(key);
                    }
                } else {
                    task[key] = val.clone();
                }
            }
        }
        task["updatedAt"] = json!(now_ms());
        Ok(json!({ "task": task.clone() }))
    })
}

fn todo_delete(_ctx: &ToolContext, args: Value) -> Result<Value, String> {
    let id = req_str(&args, "id")?;
    planner::mutate_planner(|data| {
        let tasks = ensure_array(data, "tasks");
        let pos = tasks
            .iter()
            .position(|t| t.get("id").and_then(Value::as_str) == Some(id.as_str()))
            .ok_or_else(|| format!("未找到待办：{id}"))?;
        let removed = tasks.remove(pos);
        Ok(json!({ "deleted": removed }))
    })
}

fn read_today_resource(ctx: &ToolContext) -> Result<Value, String> {
    let today = planner::local_today_str();
    calendar_list(ctx, json!({ "startDate": today, "endDate": today, "includeTasks": true }))
}

fn delete_summary(args: &Value) -> String {
    format!("ID: {}", args.get("id").and_then(Value::as_str).unwrap_or(""))
}

pub fn register(reg: &mut ToolRegistry) {
    reg.register_tool(ToolDef {
        name: "aura_calendar_list",
        title: "查询日历日程",
        description: "按日期范围查询 Aura 日历中的日程与展示在日历上的待办，自动展开重复规则（最多 366 天）。",
        scope: "calendar",
        access: AccessLevel::Read,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::read_only(),
        input_schema: || json!({
            "type": "object",
            "properties": {
                "startDate": { "type": "string", "description": "起始日期 YYYY-MM-DD，默认今天" },
                "endDate": { "type": "string", "description": "结束日期 YYYY-MM-DD，默认同 startDate" },
                "categoryId": { "type": "string", "description": "按分类 ID 过滤（如 inbox/work/personal/study/life）" },
                "includeTasks": { "type": "boolean", "description": "是否包含勾选显示在日历上的待办，默认 true" }
            }
        }),
        summary: default_summary,
        handler: calendar_list,
    });

    reg.register_tool(ToolDef {
        name: "aura_calendar_create_event",
        title: "创建日历日程",
        description: "在 Aura 日历中新建日程并实时同步到桌面小组件与系统提醒队列。",
        scope: "calendar",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::write(),
        input_schema: || json!({
            "type": "object",
            "required": ["title", "startDate"],
            "properties": {
                "title": { "type": "string", "description": "日程标题" },
                "startDate": { "type": "string", "description": "开始日期 YYYY-MM-DD" },
                "endDate": { "type": "string", "description": "结束日期 YYYY-MM-DD" },
                "startTime": { "type": "string", "description": "开始时间 HH:mm" },
                "endTime": { "type": "string", "description": "结束时间 HH:mm" },
                "allDay": { "type": "boolean", "description": "是否全天日程" },
                "location": { "type": "string" },
                "notes": { "type": "string" },
                "categoryId": { "type": "string", "description": "默认 work" },
                "priority": { "type": "string", "enum": ["none", "low", "medium", "high"] },
                "recurrence": { "type": "object", "description": "重复规则 {freq, interval, byWeekday, endMode, untilDate}" },
                "reminderEnabled": { "type": "boolean" },
                "reminderMinutesBefore": { "type": "integer", "description": "提前提醒分钟数" },
                "syncToTodo": { "type": "boolean", "description": "是否同步显示到待办列表" }
            }
        }),
        summary: default_summary,
        handler: calendar_create_event,
    });

    reg.register_tool(ToolDef {
        name: "aura_calendar_update_event",
        title: "修改日历日程",
        description: "按 ID 修改 Aura 日历日程字段，或切换某个重复日期的完成状态。",
        scope: "calendar",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::write_idempotent(),
        input_schema: || json!({
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": { "type": "string" },
                "title": { "type": "string" },
                "startDate": { "type": "string" },
                "endDate": { "type": ["string", "null"] },
                "startTime": { "type": ["string", "null"] },
                "endTime": { "type": ["string", "null"] },
                "allDay": { "type": "boolean" },
                "location": { "type": ["string", "null"] },
                "notes": { "type": ["string", "null"] },
                "categoryId": { "type": "string" },
                "priority": { "type": "string", "enum": ["none", "low", "medium", "high"] },
                "recurrence": { "type": ["object", "null"] },
                "reminderEnabled": { "type": "boolean" },
                "reminderMinutesBefore": { "type": ["integer", "null"] },
                "syncToTodo": { "type": "boolean" },
                "done": { "type": "boolean" },
                "toggleCompletedDate": { "type": "string", "description": "切换某重复日期(YYYY-MM-DD)完成状态" }
            }
        }),
        summary: default_summary,
        handler: calendar_update_event,
    });

    reg.register_tool(ToolDef {
        name: "aura_calendar_delete_event",
        title: "删除日历日程",
        description: "按 ID 永久删除一条 Aura 日历日程（敏感操作，需用户确认）。",
        scope: "calendar",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Always("删除日历日程"),
        annotations: ToolAnnotations::destructive(),
        input_schema: || json!({
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": { "type": "string", "description": "日程 ID" }
            }
        }),
        summary: delete_summary,
        handler: calendar_delete_event,
    });

    reg.register_tool(ToolDef {
        name: "aura_todo_list",
        title: "查询待办列表",
        description: "查询 Aura 待办事项，支持按范围、分类、关键字及完成状态筛选，并返回统计计数。",
        scope: "todo",
        access: AccessLevel::Read,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::read_only(),
        input_schema: || json!({
            "type": "object",
            "properties": {
                "scope": { "type": "string", "enum": ["all", "today", "upcoming", "overdue", "high", "completed"] },
                "categoryId": { "type": "string" },
                "query": { "type": "string", "description": "按标题或备注模糊搜索" },
                "includeCompleted": { "type": "boolean", "description": "默认 true" }
            }
        }),
        summary: default_summary,
        handler: todo_list,
    });

    reg.register_tool(ToolDef {
        name: "aura_todo_create",
        title: "创建待办事项",
        description: "在 Aura 待办清单中新建任务，自动同步至桌面待办/日历小组件及提醒服务。",
        scope: "todo",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::write(),
        input_schema: || json!({
            "type": "object",
            "required": ["title"],
            "properties": {
                "title": { "type": "string" },
                "notes": { "type": "string" },
                "categoryId": { "type": "string", "description": "默认 inbox" },
                "priority": { "type": "string", "enum": ["none", "low", "medium", "high"] },
                "dueDate": { "type": "string", "description": "截止日期 YYYY-MM-DD" },
                "dueTime": { "type": "string", "description": "截止时间 HH:mm" },
                "endTime": { "type": "string" },
                "allDay": { "type": "boolean" },
                "recurrence": { "type": "object" },
                "reminderEnabled": { "type": "boolean" },
                "reminderMinutesBefore": { "type": "integer" },
                "subtasks": { "type": "array", "description": "字符串数组或 {id?, text, done?} 数组" },
                "showOnCalendar": { "type": "boolean", "description": "默认 true" }
            }
        }),
        summary: default_summary,
        handler: todo_create,
    });

    reg.register_tool(ToolDef {
        name: "aura_todo_update",
        title: "更新待办事项",
        description: "按 ID 修改 Aura 待办任务状态、内容、优先级、截止时间或子任务。",
        scope: "todo",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Never,
        annotations: ToolAnnotations::write_idempotent(),
        input_schema: || json!({
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": { "type": "string" },
                "title": { "type": "string" },
                "notes": { "type": ["string", "null"] },
                "done": { "type": "boolean" },
                "completedDate": { "type": "string", "description": "切换重复待办某日(YYYY-MM-DD)完成状态" },
                "categoryId": { "type": "string" },
                "priority": { "type": "string", "enum": ["none", "low", "medium", "high"] },
                "dueDate": { "type": ["string", "null"] },
                "dueTime": { "type": ["string", "null"] },
                "endTime": { "type": ["string", "null"] },
                "allDay": { "type": "boolean" },
                "recurrence": { "type": ["object", "null"] },
                "reminderEnabled": { "type": "boolean" },
                "reminderMinutesBefore": { "type": ["integer", "null"] },
                "subtasks": { "type": "array" },
                "showOnCalendar": { "type": "boolean" }
            }
        }),
        summary: default_summary,
        handler: todo_update,
    });

    reg.register_tool(ToolDef {
        name: "aura_todo_delete",
        title: "删除待办事项",
        description: "按 ID 永久删除一条 Aura 待办事项（敏感操作，需用户确认）。",
        scope: "todo",
        access: AccessLevel::Write,
        sensitive: SensitiveCheck::Always("删除待办事项"),
        annotations: ToolAnnotations::destructive(),
        input_schema: || json!({
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": { "type": "string" }
            }
        }),
        summary: delete_summary,
        handler: todo_delete,
    });

    reg.register_resource(ResourceDef {
        uri: "aura://planner/today",
        name: "今日日程与待办",
        description: "当天的日历日程与显示在日历上的待办快照。",
        mime_type: "application/json",
        scope: "calendar",
        handler: read_today_resource,
    });
}
