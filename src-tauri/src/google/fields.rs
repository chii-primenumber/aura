use super::Result;
use chrono::{DateTime, Duration, Local, NaiveDate, NaiveDateTime, TimeZone, Utc};
use serde_json::{json, Value};

fn date(v: &Value) -> Result<NaiveDate> {
    NaiveDate::parse_from_str(v.as_str().unwrap_or(""), "%Y-%m-%d").map_err(|_| "日期无效".into())
}
fn local_time(day: NaiveDate, clock: &str) -> Result<DateTime<Local>> {
    let time = NaiveDateTime::parse_from_str(&format!("{day} {clock}"), "%Y-%m-%d %H:%M")
        .map_err(|_| "日程时间无效")?;
    Local
        .from_local_datetime(&time)
        .single()
        .ok_or_else(|| "日程处于夏令时切换区间".into())
}
fn remote_time(v: &Value) -> Result<DateTime<Local>> {
    DateTime::parse_from_rfc3339(v.as_str().unwrap_or(""))
        .map(|t| t.with_timezone(&Local))
        .map_err(|_| "Google 日程时间无效".into())
}
pub fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or("")
}

// Only compare fields representable on both sides. Local reminders, categories,
// subtasks and exact Tasks times are never overwritten by a remote projection.
pub fn project(task: bool, v: &Value) -> Value {
    let mut out = json!({"title":text(v,"title"),"notes":text(v,"notes")});
    if task {
        out["done"] = json!(v["done"] == true);
        out["dueDate"] = v["dueDate"].clone();
    } else {
        out["location"] = json!(text(v, "location"));
        out["allDay"] = json!(v["allDay"] == true);
        out["startDate"] = v["startDate"].clone();
        out["endDate"] = if v["endDate"] == v["startDate"] {
            Value::Null
        } else {
            v["endDate"].clone()
        };
        if v["allDay"] != true {
            out["startTime"] = v["startTime"].clone();
            out["endTime"] = v["endTime"].clone();
        }
    }
    out
}
pub fn decode(task: bool, v: &Value) -> Result<Value> {
    if task {
        let due = text(v, "due").get(..10);
        return Ok(
            json!({"title":text(v,"title"),"notes":text(v,"notes"),"done":v["status"]=="completed","dueDate":due}),
        );
    }
    let mut out = json!({"title":text(v,"summary"),"notes":text(v,"description"),"location":text(v,"location")});
    let a = &v["start"];
    let b = &v["end"];
    let (from, to) = if a["date"].is_string() {
        out["allDay"] = json!(true);
        (
            date(&a["date"])?,
            date(&b["date"])?.pred_opt().ok_or("结束日期无效")?,
        )
    } else {
        out["allDay"] = json!(false);
        let start = remote_time(&a["dateTime"])?;
        let end = remote_time(&b["dateTime"])?;
        out["startTime"] = json!(start.format("%H:%M").to_string());
        out["endTime"] = json!(end.format("%H:%M").to_string());
        (start.date_naive(), end.date_naive())
    };
    out["startDate"] = json!(from.to_string());
    out["endDate"] = if from == to {
        Value::Null
    } else {
        json!(to.to_string())
    };
    Ok(out)
}
pub fn apply(task: bool, row: &mut Value, fields: &Value) {
    let now = Utc::now().timestamp_millis();
    if !row["id"].is_string() {
        *row = json!({"id":uuid::Uuid::new_v4().to_string(),"categoryId":"inbox","priority":"none",
            "createdAt":now,"subtasks":[],"done":false,"reminderEnabled":false});
        if task {
            row["showOnCalendar"] = json!(true)
        } else {
            row["syncToTodo"] = json!(false)
        }
    }
    let map = row.as_object_mut().unwrap();
    for (k, v) in fields.as_object().unwrap() {
        if v.is_null() {
            map.remove(k);
        } else {
            map.insert(k.clone(), v.clone());
        }
    }
    if task {
        if fields["done"] != true {
            map.remove("completedAt");
        } else {
            map.entry("completedAt").or_insert(json!(now));
        }
    } else if fields["allDay"] == true {
        map.remove("startTime");
        map.remove("endTime");
    }
    map.insert("updatedAt".into(), json!(now));
}
pub fn encode(task: bool, v: &Value, base: Option<&Value>) -> Result<Value> {
    let changed = |k: &str| base.is_none_or(|b| b[k] != v[k]);
    let mut out = json!({});
    if changed("title") {
        out[if task { "title" } else { "summary" }] = v["title"].clone();
    }
    if changed("notes") {
        out[if task { "notes" } else { "description" }] = v["notes"].clone();
    }
    if task {
        if changed("done") {
            out["status"] = json!(if v["done"] == true {
                "completed"
            } else {
                "needsAction"
            });
            if v["done"] != true && base.is_some() {
                out["completed"] = Value::Null;
            }
        }
        if changed("dueDate") {
            out["due"] = if v["dueDate"].is_null() {
                Value::Null
            } else {
                json!(format!("{}T00:00:00Z", date(&v["dueDate"])?))
            };
        }
    } else {
        if changed("location") {
            out["location"] = v["location"].clone();
        }
        if ["allDay", "startDate", "endDate", "startTime", "endTime"]
            .into_iter()
            .any(changed)
        {
            let day = date(&v["startDate"])?;
            let last = if v["endDate"].is_null() {
                day
            } else {
                date(&v["endDate"])?
            };
            if v["allDay"] == true {
                out["start"] = json!({"date":day.to_string()});
                out["end"] = json!({"date":last.succ_opt().ok_or("结束日期无效")?.to_string()});
            } else {
                let start = local_time(day, v["startTime"].as_str().unwrap_or("09:00"))?;
                let end = match v["endTime"].as_str() {
                    Some(t) => local_time(last, t)?,
                    None => start + Duration::hours(1),
                };
                if end <= start {
                    return Err("日程结束时间须晚于开始时间".into());
                }
                out["start"] = json!({"dateTime":start.to_rfc3339()});
                out["end"] = json!({"dateTime":end.to_rfc3339()});
            }
        }
    }
    Ok(out)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn calendar_day_end_is_exclusive_and_timed_roundtrips() {
        for a in [
            json!({"title":"全天","startDate":"2026-12-31","allDay":true}),
            json!({"title":"跨日","startDate":"2026-12-31","startTime":"23:30","endDate":"2027-01-01","endTime":"00:30"}),
        ] {
            let p = project(false, &a);
            let body = encode(false, &p, None).unwrap();
            if a["allDay"] == true {
                assert_eq!(body["end"]["date"], "2027-01-01");
            }
            assert_eq!(decode(false, &body).unwrap(), p);
        }
    }
    #[test]
    fn preserves_task_local_fields_and_clears_due_date() {
        let mut a = json!({"id":"a","dueDate":"2026-12-21","dueTime":"14:00","priority":"high","subtasks":[1]});
        let old = project(true, &a);
        let p = decode(true, &json!({"title":"新","status":"completed"})).unwrap();
        apply(true, &mut a, &p);
        assert_eq!(a["dueTime"], "14:00");
        assert_eq!(a["priority"], "high");
        assert_eq!(a["done"], true);
        assert!(a.get("dueDate").is_none());
        let patch = encode(true, &p, Some(&old)).unwrap();
        assert_eq!(patch.get("due"), Some(&Value::Null));
    }
}
