use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use winole::Win32::System::SystemInformation::GetLocalTime;

const PLANNER_FILE: &str = "planner.json";

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct RecurrenceRule {
    #[serde(default)]
    freq: String,
    #[serde(default = "default_interval")]
    interval: i64,
    #[serde(default)]
    by_weekday: Vec<u8>,
    #[serde(default)]
    end_mode: Option<String>,
    #[serde(default)]
    until_date: Option<String>,
    #[serde(default)]
    count: Option<usize>,
    #[serde(default)]
    exceptions: Vec<String>,
}

fn default_interval() -> i64 {
    1
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct ReminderTask {
    #[serde(default)]
    id: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    done: bool,
    #[serde(default)]
    due_date: Option<String>,
    #[serde(default)]
    due_time: Option<String>,
    #[serde(default)]
    all_day: Option<bool>,
    #[serde(default)]
    recurrence: Option<RecurrenceRule>,
    #[serde(default)]
    completed_dates: Vec<String>,
    #[serde(default)]
    reminder_enabled: bool,
    #[serde(default)]
    reminder_minutes_before: Option<i64>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct ReminderEvent {
    #[serde(default)]
    id: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    location: Option<String>,
    #[serde(default)]
    done: bool,
    #[serde(default)]
    start_date: String,
    #[serde(default)]
    start_time: Option<String>,
    #[serde(default)]
    all_day: bool,
    #[serde(default)]
    recurrence: Option<RecurrenceRule>,
    #[serde(default)]
    completed_dates: Vec<String>,
    #[serde(default)]
    reminder_enabled: bool,
    #[serde(default)]
    reminder_minutes_before: Option<i64>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct ReminderSnapshot {
    #[serde(default)]
    tasks: Vec<ReminderTask>,
    #[serde(default)]
    events: Vec<ReminderEvent>,
}

struct PlannerService {
    app: AppHandle,
    data_dir: PathBuf,
    snapshot: ReminderSnapshot,
    fired: HashSet<String>,
}

static PLANNER_SERVICE: OnceLock<Arc<(Mutex<PlannerService>, Condvar)>> = OnceLock::new();

fn default_planner_json() -> Value {
    serde_json::json!({
        "version": 1,
        "categories": [
            { "id": "inbox", "name": "收集箱", "color": "#64748b", "builtin": true },
            { "id": "work", "name": "工作", "color": "#2563eb", "builtin": true },
            { "id": "personal", "name": "个人", "color": "#9333ea", "builtin": true },
            { "id": "study", "name": "学习", "color": "#0891b2", "builtin": true },
            { "id": "life", "name": "生活", "color": "#16a34a", "builtin": true }
        ],
        "tasks": [],
        "events": [],
        "migratedLegacy": false
    })
}

fn read_planner_file(data_dir: &Path) -> Value {
    let path = data_dir.join(PLANNER_FILE);
    for candidate in [path.clone(), path.with_extension("bak")] {
        if let Ok(bytes) = fs::read(&candidate) {
            if let Ok(val) = serde_json::from_slice::<Value>(&bytes) {
                if val.is_object() {
                    return val;
                }
            }
        }
    }
    default_planner_json()
}

fn parse_snapshot(val: &Value) -> ReminderSnapshot {
    serde_json::from_value(val.clone()).unwrap_or_default()
}

pub fn init(app: AppHandle, data_dir: PathBuf) {
    let initial = read_planner_file(&data_dir);
    crate::google::set_links(initial.get("_google").is_some());
    let snapshot = parse_snapshot(&initial);
    let svc = Arc::new((
        Mutex::new(PlannerService {
            app,
            data_dir,
            snapshot,
            fired: HashSet::new(),
        }),
        Condvar::new(),
    ));
    if PLANNER_SERVICE.set(Arc::clone(&svc)).is_ok() {
        std::thread::spawn(move || reminder_loop(svc));
    }
}

pub fn set_data_dir(new_dir: PathBuf) {
    let Some(svc) = PLANNER_SERVICE.get() else {
        return;
    };
    let (app, data) = {
        let Ok(mut guard) = svc.0.lock() else {
            return;
        };
        guard.data_dir = new_dir.clone();
        let raw=read_planner_file(&new_dir);
        crate::google::set_links(raw.get("_google").is_some());
        let data = public_data(raw);
        guard.snapshot = parse_snapshot(&data);
        guard.fired.clear();
        (guard.app.clone(), data)
    };
    svc.1.notify_all();
    let _ = app.emit("aura://planner-updated", data);
}

pub fn flush_current() {
    // Planner writes are persisted synchronously on every save command.
}

pub(crate) fn load_planner_value() -> Result<Value, String> {
    let svc = PLANNER_SERVICE.get().ok_or("规划服务未初始化")?;
    let dir = svc.0.lock().map_err(|_| "锁失败")?.data_dir.clone();
    Ok(public_data(read_planner_file(&dir)))
}

#[allow(dead_code)]
pub(crate) fn load_planner_from_dir(data_dir: &Path) -> Value {
    read_planner_file(data_dir)
}

fn public_data(mut data:Value)->Value {
    if let Some(obj)=data.as_object_mut(){obj.remove("_google");}
    data
}

pub(crate) fn mutate_planner<F,R>(f:F)->Result<R,String>
where F: FnOnce(&mut Value)->Result<R,String>{
    let result=transaction(false, f)?;
    crate::google::changed();
    Ok(result)
}

pub(crate) fn transaction<F, R>(cloud:bool, f: F) -> Result<R, String>
where
    F: FnOnce(&mut Value) -> Result<R, String>,
{
    let svc = PLANNER_SERVICE.get().ok_or("规划服务未初始化")?;
    let (app, data, out) = {
        let mut guard = svc.0.lock().map_err(|_| "锁失败")?;
        let mut data = if cloud && guard.data_dir.join(PLANNER_FILE).exists(){
            let bytes=fs::read(guard.data_dir.join(PLANNER_FILE)).map_err(|e|e.to_string())?;
            serde_json::from_slice::<Value>(&bytes).ok().filter(|v|v["tasks"].is_array() && v["events"].is_array()).ok_or("规划文件无效，已暂停同步")?
        }else{read_planner_file(&guard.data_dir)};
        if cloud && !guard.data_dir.join(PLANNER_FILE).exists() && guard.data_dir.join("planner.bak").exists() {
            return Err("规划文件缺失，请先恢复备份".into());
        }
        let before = (cloud || data.get("_google").is_some()).then(|| data.clone());
        let out = f(&mut data)?;
        if let Some(old)=before.as_ref().filter(|_| !cloud){crate::google::mark_deletions(old,&mut data)?;}
        if let Some(mut old)=before.filter(|_| cloud) {
            if old==data {return Ok(out);}
            old.as_object_mut().unwrap().remove("_google");
            let same = ["events","tasks","categories"].iter().all(|&k|old[k]==data[k]);
            if same {
                crate::storage::write_json_with_backup(&guard.data_dir.join(PLANNER_FILE), &data)?;
                return Ok(out)
            }
            data["cloudRevision"]=Value::from(old["cloudRevision"].as_u64().unwrap_or(0)+1);
        }
        if !data.is_object() {
            return Err("无效的日程/待办数据".into());
        }
        let snapshot = parse_snapshot(&data);
        crate::storage::write_json_with_backup(&guard.data_dir.join(PLANNER_FILE), &data)?;
        guard.snapshot = snapshot;
        (guard.app.clone(), data, out)
    };
    svc.1.notify_all();
    let _ = app.emit("aura://planner-updated", public_data(data));
    Ok(out)
}

pub(crate) fn local_today_str() -> String {
    let (today, _) = local_now_minute();
    today.fmt()
}

pub(crate) fn expand_date_range(start_date: &str, end_date: &str) -> Result<Vec<String>, String> {
    let start = Ymd::parse(start_date).ok_or_else(|| format!("无效开始日期：{start_date}"))?;
    let end = Ymd::parse(end_date).ok_or_else(|| format!("无效结束日期：{end_date}"))?;
    if end < start {
        return Err("结束日期不能早于开始日期".into());
    }
    let span = end.to_days() - start.to_days();
    if span > 365 {
        return Err("查询日期跨度不能超过 366 天".into());
    }
    let s = start.to_days();
    Ok((0..=span).map(|i| Ymd::from_days(s + i).fmt()).collect())
}

pub(crate) fn occurs_on_date_str(
    start_date: &str,
    recurrence: Option<&Value>,
    target_date: &str,
) -> bool {
    let Some(start) = Ymd::parse(start_date) else {
        return false;
    };
    let Some(target) = Ymd::parse(target_date) else {
        return false;
    };
    let parsed_rule: Option<RecurrenceRule> =
        recurrence.and_then(|v| serde_json::from_value(v.clone()).ok());
    occurs_on(start, parsed_rule.as_ref(), target)
}

#[tauri::command]
pub fn planner_load() -> Result<Value, String> {
    load_planner_value()
}

#[tauri::command]
pub fn planner_save(mut data: Value) -> Result<(), String> {
    if !data["events"].is_array() || !data["tasks"].is_array() {
        return Err("无效的日程/待办数据".into());
    }
    let svc = PLANNER_SERVICE.get().ok_or("规划服务未初始化")?;
    let (app, public) = {
        let mut guard=svc.0.lock().map_err(|_| "锁失败")?;
        let path=guard.data_dir.join(PLANNER_FILE);
        data.as_object_mut().unwrap().remove("_google");
        if crate::google::has_links() {
            let old=read_planner_file(&guard.data_dir);
            if old["cloudRevision"].as_u64().unwrap_or(0)!=data["cloudRevision"].as_u64().unwrap_or(0) {
                crate::storage::write_json_with_backup(&guard.data_dir.join("planner-conflict.json"), &data)?;
                return Err("云端刚刚更新，本次编辑已另存到 planner-conflict.json，请重新编辑".into());
            }
            if let Some(meta)=old.get("_google") {
                data["_google"]=meta.clone();
                crate::google::mark_deletions(&old,&mut data)?;
            }
        }
        crate::storage::write_json_with_backup(&path,&data)?;
        guard.snapshot=parse_snapshot(&data);
        (guard.app.clone(),public_data(data))
    };
    svc.1.notify_all();
    let _ = app.emit("aura://planner-updated", public);
    crate::google::changed();
    Ok(())
}

#[tauri::command]
pub fn planner_test_reminder(title: String, body: String) -> Result<(), String> {
    crate::notify::send_toast(
        "Aura 提醒",
        &title,
        &body,
        "ms-winsoundevent:Notification.Reminder",
    )
}

// ---------------- Local Time & Recurrence Helpers ----------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Ymd {
    y: i32,
    m: i32,
    d: i32,
}

impl Ymd {
    fn parse(s: &str) -> Option<Self> {
        let mut parts = s.split('-');
        let y = parts.next()?.parse().ok()?;
        let m = parts.next()?.parse().ok()?;
        let d = parts.next()?.parse().ok()?;
        if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
            return None;
        }
        Some(Self { y, m, d })
    }

    fn fmt(self) -> String {
        format!("{:04}-{:02}-{:02}", self.y, self.m, self.d)
    }

    /// Days since Unix epoch (1970-01-01) using Howard Hinnant's civil algorithm.
    fn to_days(self) -> i64 {
        let y = self.y as i64 - if self.m <= 2 { 1 } else { 0 };
        let era = if y >= 0 { y } else { y - 399 } / 400;
        let yoe = y - era * 400;
        let m = self.m as i64;
        let d = self.d as i64;
        let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        era * 146097 + doe - 719468
    }

    fn from_days(z: i64) -> Self {
        let z = z + 719468;
        let era = if z >= 0 { z } else { z - 146096 } / 146097;
        let doe = z - era * 146097;
        let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
        let y = yoe + era * 400;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let d = doy - (153 * mp + 2) / 5 + 1;
        let m = mp + if mp < 10 { 3 } else { -9 };
        let y = y + if m <= 2 { 1 } else { 0 };
        Self {
            y: y as i32,
            m: m as i32,
            d: d as i32,
        }
    }

    /// 1 = Mon .. 7 = Sun
    fn iso_weekday(self) -> u8 {
        let days = self.to_days();
        ((days + 3).rem_euclid(7) + 1) as u8
    }
}

fn is_leap_year(y: i32) -> bool {
    (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
}

fn days_in_month(y: i32, m: i32) -> i32 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if is_leap_year(y) {
                29
            } else {
                28
            }
        }
        _ => 30,
    }
}

fn occurs_on(start: Ymd, rule: Option<&RecurrenceRule>, target: Ymd) -> bool {
    if target < start {
        return false;
    }
    let Some(rule) = rule else {
        return target == start;
    };
    if rule.freq.is_empty() || rule.freq == "none" {
        return target == start;
    }
    let target_str = target.fmt();
    if rule.exceptions.iter().any(|e| e == &target_str) {
        return false;
    }
    if rule.end_mode.as_deref() == Some("until") {
        if let Some(until) = rule.until_date.as_deref().and_then(Ymd::parse) {
            if target > until {
                return false;
            }
        }
    }
    let interval = rule.interval.max(1);
    let diff = target.to_days() - start.to_days();
    match rule.freq.as_str() {
        "daily" => diff % interval == 0,
        "workdays" => (1..=5).contains(&target.iso_weekday()),
        "weekly" => {
            let start_mon = start.to_days() - (start.iso_weekday() as i64 - 1);
            let target_mon = target.to_days() - (target.iso_weekday() as i64 - 1);
            let weeks = (target_mon - start_mon) / 7;
            if weeks % interval != 0 {
                return false;
            }
            if rule.by_weekday.is_empty() {
                target.iso_weekday() == start.iso_weekday()
            } else {
                rule.by_weekday.contains(&target.iso_weekday())
            }
        }
        "monthly" => {
            let months = (target.y - start.y) * 12 + (target.m - start.m);
            if months < 0 || (months as i64) % interval != 0 {
                return false;
            }
            let expected_day = start.d.min(days_in_month(target.y, target.m));
            target.d == expected_day
        }
        "yearly" => {
            let years = target.y - start.y;
            if years < 0 || (years as i64) % interval != 0 || target.m != start.m {
                return false;
            }
            let expected_day = start.d.min(days_in_month(target.y, target.m));
            target.d == expected_day
        }
        _ => target == start,
    }
}

fn parse_hm(s: Option<&str>, fallback: (i64, i64)) -> (i64, i64) {
    let Some(raw) = s else {
        return fallback;
    };
    let mut parts = raw.trim().split(':');
    let h = parts
        .next()
        .and_then(|v| v.parse::<i64>().ok())
        .filter(|v| (0..=23).contains(v));
    let m = parts
        .next()
        .and_then(|v| v.parse::<i64>().ok())
        .filter(|v| (0..=59).contains(v));
    match (h, m) {
        (Some(hh), Some(mm)) => (hh, mm),
        _ => fallback,
    }
}

fn local_now_minute() -> (Ymd, i64) {
    let st = unsafe { GetLocalTime() };
    let ymd = Ymd {
        y: st.wYear as i32,
        m: st.wMonth as i32,
        d: st.wDay as i32,
    };
    let minute = ymd.to_days() * 1440 + st.wHour as i64 * 60 + st.wMinute as i64;
    (ymd, minute)
}

fn should_fire(trigger_min: i64, now_min: i64) -> bool {
    trigger_min <= now_min && now_min - trigger_min <= 5
}

struct DueReminder {
    dedupe_key: String,
    source: &'static str,
    id: String,
    title: String,
    detail: String,
}

fn collect_due_reminders(snapshot: &ReminderSnapshot, today: Ymd, now_min: i64) -> Vec<DueReminder> {
    let mut due = Vec::new();
    let days = [
        Ymd::from_days(today.to_days() - 1),
        today,
        Ymd::from_days(today.to_days() + 1),
    ];

    for task in &snapshot.tasks {
        if !task.reminder_enabled {
            continue;
        }
        let Some(before) = task.reminder_minutes_before else {
            continue;
        };
        let Some(start) = task.due_date.as_deref().and_then(Ymd::parse) else {
            continue;
        };
        let is_rec = task
            .recurrence
            .as_ref()
            .is_some_and(|r| !r.freq.is_empty() && r.freq != "none");
        if !is_rec && task.done {
            continue;
        }
        let (hh, mm) = if task.all_day.unwrap_or(task.due_time.is_none()) {
            (9, 0)
        } else {
            parse_hm(task.due_time.as_deref(), (9, 0))
        };
        for day in days {
            if !occurs_on(start, task.recurrence.as_ref(), day) {
                continue;
            }
            let occ_str = day.fmt();
            if is_rec && task.completed_dates.iter().any(|d| d == &occ_str) {
                continue;
            }
            let trigger_min = day.to_days() * 1440 + hh * 60 + mm - before.max(0);
            if should_fire(trigger_min, now_min) {
                let time_label = if task.all_day.unwrap_or(task.due_time.is_none()) {
                    "全天".to_string()
                } else {
                    format!("{hh:02}:{mm:02}")
                };
                due.push(DueReminder {
                    dedupe_key: format!("task:{}:{}:{}", task.id, occ_str, trigger_min),
                    source: "task",
                    id: task.id.clone(),
                    title: task.title.clone(),
                    detail: format!("待办 · {occ_str} {time_label}"),
                });
            }
        }
    }

    for ev in &snapshot.events {
        if !ev.reminder_enabled {
            continue;
        }
        let Some(before) = ev.reminder_minutes_before else {
            continue;
        };
        let Some(start) = Ymd::parse(&ev.start_date) else {
            continue;
        };
        let is_rec = ev
            .recurrence
            .as_ref()
            .is_some_and(|r| !r.freq.is_empty() && r.freq != "none");
        if !is_rec && ev.done {
            continue;
        }
        let (hh, mm) = if ev.all_day {
            (9, 0)
        } else {
            parse_hm(ev.start_time.as_deref(), (9, 0))
        };
        for day in days {
            if !occurs_on(start, ev.recurrence.as_ref(), day) {
                continue;
            }
            let occ_str = day.fmt();
            if is_rec && ev.completed_dates.iter().any(|d| d == &occ_str) {
                continue;
            }
            let trigger_min = day.to_days() * 1440 + hh * 60 + mm - before.max(0);
            if should_fire(trigger_min, now_min) {
                let time_label = if ev.all_day {
                    "全天".to_string()
                } else {
                    format!("{hh:02}:{mm:02}")
                };
                let loc = ev
                    .location
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                    .map(|s| format!(" · {s}"))
                    .unwrap_or_default();
                due.push(DueReminder {
                    dedupe_key: format!("event:{}:{}:{}", ev.id, occ_str, trigger_min),
                    source: "event",
                    id: ev.id.clone(),
                    title: ev.title.clone(),
                    detail: format!("日程 · {occ_str} {time_label}{loc}"),
                });
            }
        }
    }

    due
}

fn reminder_loop(svc: Arc<(Mutex<PlannerService>, Condvar)>) {
    loop {
        let (app, due_list) = {
            let Ok(mut guard) = svc.0.lock() else {
                break;
            };
            let (today, now_min) = local_now_minute();
            let list = collect_due_reminders(&guard.snapshot, today, now_min);
            let mut to_send = Vec::new();
            for item in list {
                if guard.fired.insert(item.dedupe_key.clone()) {
                    to_send.push(item);
                }
            }
            if guard.fired.len() > 2000 {
                guard.fired.clear();
            }
            (guard.app.clone(), to_send)
        };

        for item in due_list {
            crate::inbox::push(item.source, &item.title, &item.detail);
            let _ = crate::notify::send_toast(
                "Aura 提醒",
                &item.title,
                &item.detail,
                "ms-winsoundevent:Notification.Reminder",
            );
            let _ = app.emit(
                "aura://planner-reminder",
                serde_json::json!({
                    "source": item.source,
                    "id": item.id,
                    "title": item.title,
                    "detail": item.detail
                }),
            );
        }

        let guard = match svc.0.lock() {
            Ok(g) => g,
            Err(_) => break,
        };
        let _ = svc.1.wait_timeout(guard, Duration::from_secs(15));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reminder_window_and_recurrence_match() {
        let start = Ymd::parse("2026-12-18").unwrap(); // Friday
        let mon = Ymd::parse("2026-12-21").unwrap();
        let sat = Ymd::parse("2026-12-19").unwrap();
        let workdays = RecurrenceRule {
            freq: "workdays".into(),
            interval: 1,
            ..Default::default()
        };
        assert!(occurs_on(start, Some(&workdays), mon));
        assert!(!occurs_on(start, Some(&workdays), sat));

        let snap = ReminderSnapshot {
            tasks: vec![ReminderTask {
                id: "t1".into(),
                title: "提交周报".into(),
                done: false,
                due_date: Some("2026-12-20".into()),
                due_time: Some("14:00".into()),
                all_day: Some(false),
                reminder_enabled: true,
                reminder_minutes_before: Some(15),
                ..Default::default()
            }],
            events: vec![],
        };
        let today = Ymd::parse("2026-12-20").unwrap();
        let trigger_min = today.to_days() * 1440 + 13 * 60 + 45;
        assert!(collect_due_reminders(&snap, today, trigger_min - 1).is_empty());
        assert_eq!(collect_due_reminders(&snap, today, trigger_min).len(), 1);
        assert_eq!(collect_due_reminders(&snap, today, trigger_min + 5).len(), 1);
        assert!(collect_due_reminders(&snap, today, trigger_min + 6).is_empty());
    }
}
