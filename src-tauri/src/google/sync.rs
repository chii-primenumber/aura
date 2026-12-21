use super::{
    fields::{self, text},
    http::{encode, Client, Response},
    oauth, Config, Result,
};
#[cfg(not(test))]
use crate::planner;
#[cfg(test)]
mod planner {
    use super::*;
    thread_local! {static DATA: std::cell::RefCell<Value>=std::cell::RefCell::new(json!({"events":[],"tasks":[]}));}
    pub fn transaction<T>(_: bool, f: impl FnOnce(&mut Value) -> Result<T>) -> Result<T> {
        DATA.with(|cell| {
            let mut copy = cell.borrow().clone();
            let result = f(&mut copy)?;
            cell.replace(copy);
            Ok(result)
        })
    }
}
use chrono::{Duration, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

#[derive(Default)]
pub struct Session {
    access: String,
    expires: i64,
}

#[derive(Serialize, Deserialize, Default, Clone)]
struct Book {
    owner: String,
    cursor: String,
    full: i64,
    // Keyed by local id, independent of display, category or title.
    links: HashMap<String, Link>,
    excluded: HashSet<String>,
    pending: HashMap<String, Value>,
    #[serde(default)]
    post_ids: HashMap<String, String>,
    #[serde(default)]
    pending_since: HashMap<String, i64>,
    #[serde(default)]
    deleted: HashSet<String>,
}
#[derive(Serialize, Deserialize, Clone)]
struct Link {
    remote: String,
    etag: String,
    base: Value,
}
fn key(task: bool) -> &'static str {
    if task {
        "tasks"
    } else {
        "events"
    }
}
fn book(data: &Value, task: bool) -> Result<Book> {
    let raw = &data["_google"][key(task)];
    if raw.is_null() {
        return Ok(Book::default());
    }
    serde_json::from_value(raw.clone()).map_err(|_| "同步记录损坏，已停止同步".into())
}
fn store(data: &mut Value, task: bool, b: &Book) {
    data["_google"][key(task)] = json!(b);
    super::set_links(true);
}
// A missing row alone is never a request to delete a cloud item.
pub(crate) fn mark_deletions(before: &Value, after: &mut Value) -> Result<()> {
    for task in [true, false] {
        let k = key(task);
        if before["_google"][k].is_null() {
            continue;
        }
        let mut b = book(after, task)?;
        let live: HashSet<_> = after[k]
            .as_array()
            .ok_or("本地数据格式错误")?
            .iter()
            .map(|v| text(v, "id"))
            .collect();
        b.deleted.retain(|id| !live.contains(id.as_str()));
        for row in before[k].as_array().ok_or("本地数据格式错误")? {
            let id = text(row, "id");
            if !live.contains(id) && (b.links.contains_key(id) || b.pending.contains_key(id)) {
                b.deleted.insert(id.into());
            }
        }
        store(after, task, &b);
    }
    Ok(())
}
pub fn enable(c: &Config, upload: bool) -> Result<()> {
    planner::transaction(true, |data| {
        for task in [false, true] {
            if !(if task { c.tasks } else { c.events }) {
                continue;
            }
            let mut b = book(data, task)?;
            if !b.owner.is_empty() && b.owner != c.owner {
                return Err(
                    "当前数据目录已绑定其他 Google 账号，请使用原账号或独立数据目录".into(),
                );
            }
            if b.owner.is_empty() {
                b.owner = c.owner.clone();
                if !upload {
                    for row in data[key(task)].as_array().ok_or("本地数据格式异常")? {
                        b.excluded.insert(text(row, "id").into());
                    }
                }
            }
            store(data, task, &b);
        }
        Ok(())
    })
}

struct Api<'a> {
    #[cfg(test)]
    simulated: Option<&'a dyn Fn(&str, &str, &str, Option<&Value>) -> Result<Response>>,
    client: Client,
    access: &'a str,
    task: bool,
}
impl Api<'_> {
    fn call(&self, method: &str, path: &str, etag: &str, body: Option<&Value>) -> Result<Response> {
        #[cfg(test)]
        if let Some(call) = self.simulated {
            return call(method, path, etag, body);
        }
        let (host, root) = if self.task {
            ("tasks.googleapis.com", "/tasks/v1/lists/@default/tasks")
        } else {
            (
                "www.googleapis.com",
                "/calendar/v3/calendars/primary/events",
            )
        };
        let mut headers = format!(
            "Authorization: Bearer {}\r\nContent-Type: application/json; charset=utf-8\r\n",
            self.access
        );
        if !etag.is_empty() {
            if etag.contains(['\r', '\n']) {
                return Err("无效的版本号".into());
            }
            headers.push_str(&format!("If-Match: {etag}\r\n"));
        }
        self.client.request(
            host,
            method,
            &format!("{root}{path}"),
            &headers,
            &body.map(Value::to_string).unwrap_or_default(),
        )
    }
    fn fetch(&self, b: &Book) -> Result<(Vec<Value>, String, i64)> {
        let now = Utc::now();
        let mut full = b.cursor.is_empty() || now.timestamp() - b.full > 14 * 86400;
        let stamp = |t: chrono::DateTime<Utc>| t.to_rfc3339_opts(SecondsFormat::Secs, true);
        let from = stamp(now - Duration::days(90));
        let to = stamp(now + Duration::days(365));
        'refresh: loop {
            let mut output = Vec::new();
            let mut page = String::new();
            loop {
                let mut params = if self.task {
                    vec![
                        ("maxResults", "100"),
                        ("showDeleted", "true"),
                        ("showHidden", "true"),
                        ("showCompleted", "true"),
                    ]
                } else {
                    vec![
                        ("maxResults", "500"),
                        ("singleEvents", "true"),
                        ("showDeleted", "true"),
                        ("eventTypes", "default"),
                    ]
                };
                if !full {
                    params.push((
                        if self.task { "updatedMin" } else { "syncToken" },
                        b.cursor.as_str(),
                    ));
                } else if !self.task {
                    params.extend([("timeMin", from.as_str()), ("timeMax", to.as_str())]);
                }
                if !page.is_empty() {
                    params.push(("pageToken", &page));
                }
                let resp = self.call("GET", &format!("?{}", encode(&params)), "", None)?;
                if resp.0 == 410 && !full {
                    full = true;
                    continue 'refresh;
                }
                let mut data = resp.value()?;
                if let Some(items) = data["items"].as_array_mut() {
                    output.append(items);
                }
                page = text(&data, "nextPageToken").into();
                if page.is_empty() {
                    let token = if self.task {
                        stamp(now - Duration::minutes(2))
                    } else {
                        data["nextSyncToken"]
                            .as_str()
                            .ok_or("日历响应缺少同步标记")?
                            .into()
                    };
                    return Ok((output, token, if full { now.timestamp() } else { b.full }));
                }
            }
        }
    }
}
fn remote_path(id: &str) -> Result<String> {
    if id.is_empty()
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-=".contains(&b))
    {
        return Err("无效的 Google 条目编号".into());
    }
    Ok(format!("/{id}"))
}
fn removed(v: &Value) -> bool {
    v["deleted"] == true || v["status"] == "cancelled"
}
fn supported(task: bool, v: &Value) -> bool {
    if task {
        v["assignmentInfo"].is_null() && v["parent"].is_null()
    } else {
        v["attendees"].as_array().is_none_or(|a| a.is_empty())
            && v["locked"] != true
            && (v["eventType"].is_null() || v["eventType"] == "default")
            && v["organizer"]["self"] != false
    }
}
fn recurring(row: &Value) -> bool {
    !matches!(text(&row["recurrence"], "freq"), "" | "none")
}

fn merge(task: bool, rows: &mut Vec<Value>, b: &mut Book, incoming: Vec<Value>) -> Result<usize> {
    let mut ids: HashMap<String, usize> = rows
        .iter()
        .enumerate()
        .map(|(i, r)| (text(r, "id").into(), i))
        .collect();
    let mut reverse: HashMap<String, String> = b
        .links
        .iter()
        .map(|(k, l)| (l.remote.clone(), k.clone()))
        .collect();
    let mut conflicts = 0;
    for v in incoming {
        let remote = text(&v, "id").to_owned();
        if remote.is_empty() {
            continue;
        }
        let linked = reverse.get(&remote).cloned();
        let mut local = linked.clone();
        if removed(&v) {
            if let Some(id) = linked {
                b.deleted.remove(&id);
                if let Some(l) = b.links.remove(&id) {
                    if let Some(i) = ids.remove(&id) {
                        if fields::project(task, &rows[i]) == l.base {
                            rows[i] = Value::Null;
                        } else {
                            b.excluded.insert(id);
                            conflicts += 1;
                        }
                    }
                }
                reverse.remove(&remote);
            }
            continue;
        }
        if !supported(task, &v) {
            if let Some(id) = linked {
                b.links.remove(&id);
                b.excluded.insert(id);
            }
            continue;
        }
        let fields = fields::decode(task, &v)?;
        if local.is_none() {
            // A create may have succeeded before timeout/crash. Only match an outstanding create.
            local = b
                .pending
                .iter()
                .find(|(id, p)| {
                    if task {
                        **p == fields
                    } else {
                        b.post_ids.get(*id) == Some(&remote)
                    }
                })
                .map(|(id, _)| id.clone());
            if let Some(id) = &local {
                b.pending.remove(id);
                // Keep edits made while waiting for the POST response.
                b.links.insert(
                    id.clone(),
                    Link {
                        remote: remote.clone(),
                        etag: text(&v, "etag").into(),
                        base: fields,
                    },
                );
                reverse.insert(remote, id.clone());
                continue;
            }
        }
        let etag = text(&v, "etag").to_owned();
        let i = local.as_ref().and_then(|id| ids.get(id)).copied();
        if let Some(id) = &local {
            if let Some(link) = b.links.get_mut(id) {
                if link.base == fields {
                    link.etag = etag;
                    continue;
                }
                if let Some(index) = i {
                    let old = &rows[index];
                    let current = fields::project(task, old);
                    if current != link.base && current != fields {
                        let mut copy = old.clone();
                        let copy_id = uuid::Uuid::new_v4().to_string();
                        copy["id"] = json!(copy_id);
                        copy["title"] = json!(format!("{}（本地冲突副本）", text(old, "title")));
                        b.excluded.insert(copy_id);
                        rows.push(copy);
                        conflicts += 1;
                    }
                } else {
                    conflicts += 1;
                }
            }
        }
        let index = match i {
            Some(i) => i,
            None => {
                rows.push(Value::Null);
                rows.len() - 1
            }
        };
        fields::apply(task, &mut rows[index], &fields);
        let id = text(&rows[index], "id").to_string();
        if let Some(old) = local {
            if old != id {
                b.links.remove(&old);
            }
        }
        ids.insert(id.clone(), index);
        reverse.insert(remote.clone(), id.clone());
        b.links.insert(
            id,
            Link {
                remote,
                etag,
                base: fields,
            },
        );
    }
    rows.retain(|r| !r.is_null());
    Ok(conflicts)
}

impl Session {
    pub fn run(&mut self, c: &Config) -> Result<String> {
        if !c.active() {
            return Err("同步已暂停".into());
        }
        if self.expires <= Utc::now().timestamp() {
            self.access = oauth::refresh(c, &Client::new()?)?;
            self.expires = Utc::now().timestamp() + 3000;
        }
        let mut warnings = Vec::new();
        let mut errors = Vec::new();
        for task in [false, true] {
            if !(if task { c.tasks } else { c.events }) {
                continue;
            }
            let api = Api {
                #[cfg(test)]
                simulated: None,
                client: Client::new()?,
                access: &self.access,
                task,
            };
            if let Err(e) = sync_one(&api, &c.owner, &mut warnings) {
                if e.contains("登录") {
                    self.expires = 0;
                }
                errors.push(format!("{} · {e}", if task { "待办" } else { "日历" }));
            }
        }
        if !errors.is_empty() {
            errors.extend(warnings);
            return Err(errors.join("；"));
        }
        Ok(warnings.join("；"))
    }
}

fn sync_one(api: &Api, owner: &str, warnings: &mut Vec<String>) -> Result<()> {
    let task = api.task;
    let k = key(task);
    let initial = planner::transaction(true, |d| book(d, task))?;
    if initial.owner != owner {
        return Err("请重新启用此账号的同步".into());
    }
    // Reconcile uncertain requests before retrying. Calendar accepts a stable
    // caller-generated ID. Tasks requires a complete list after a lost response.
    let mut fetch_state = initial.clone();
    if task && !initial.pending.is_empty() {
        fetch_state.cursor.clear();
    }
    let (mut changes, cursor, full) = api.fetch(&fetch_state)?;
    let mut retry = Vec::new();
    for id in initial.pending.keys() {
        if task {
            if Utc::now().timestamp() - initial.pending_since.get(id).copied().unwrap_or_default()
                > 120
            {
                retry.push(id.clone());
            }
        } else if let Some(remote) = initial.post_ids.get(id) {
            if changes.iter().any(|v| text(v, "id") == remote) {
                continue;
            }
            let check = api.call("GET", &remote_path(remote)?, "", None)?;
            if check.0 == 404 {
                retry.push(id.clone());
            } else {
                changes.push(check.value()?);
            }
        }
    }
    // After a cursor reset, verify missing linked IDs individually. A limited date
    // window, paging or a temporary empty response must never be treated as a deletion.
    if full != initial.full && !initial.links.is_empty() {
        let seen: HashSet<_> = changes.iter().map(|v| text(v, "id").to_owned()).collect();
        for link in initial.links.values().filter(|l| !seen.contains(&l.remote)) {
            let resp = api.call("GET", &remote_path(&link.remote)?, "", None)?;
            if matches!(resp.0, 404 | 410) {
                // Missing access alone is not reliable evidence of deletion.
                continue;
            } else {
                changes.push(resp.value()?);
            }
        }
    }
    let (rows, b, conflicts) = planner::transaction(true, |data| {
        let mut b = book(data, task)?;
        if b.owner != owner {
            return Err("同步账号已变化".into());
        }
        let rows = data[k].as_array_mut().ok_or("规划数据格式错误")?;
        let conflicts = merge(task, rows, &mut b, changes)?;
        for id in retry {
            b.pending.remove(&id);
            b.pending_since.remove(&id);
        }
        b.post_ids
            .retain(|id, _| !b.links.contains_key(id) && rows.iter().any(|r| text(r, "id") == id));
        b.pending_since.retain(|id, _| b.pending.contains_key(id));
        b.cursor = cursor;
        b.full = full;
        let rows = rows.clone();
        store(data, task, &b);
        Ok((rows, b, conflicts))
    })?;
    if conflicts > 0 {
        warnings.push(format!("{conflicts} 条冲突，已保留本地内容"));
    }
    let mut present = HashSet::new();
    let mut skipped = 0;
    let mut failed = Vec::new();
    for row in &rows {
        let id = text(row, "id");
        if id.is_empty() {
            return Err("本地条目缺少编号".into());
        }
        present.insert(id);
        if b.excluded.contains(id) {
            continue;
        }
        if recurring(row) {
            skipped += 1;
            continue;
        }
        if b.pending.contains_key(id) {
            failed.push("有新增条目等待云端确认，已暂停重复上传".to_string());
            continue;
        }
        let projection = fields::project(task, row);
        let link = b.links.get(id);
        if link.is_some_and(|l| l.base == projection) {
            continue;
        }
        let mut body = match fields::encode(task, &projection, link.map(|l| &l.base)) {
            Ok(body) => body,
            Err(e) => {
                failed.push(e);
                continue;
            }
        };
        let (method, path, etag) = match link {
            Some(l) => ("PATCH", remote_path(&l.remote)?, l.etag.as_str()),
            None => {
                if !task {
                    body["id"] = json!(b
                        .post_ids
                        .get(id)
                        .cloned()
                        .unwrap_or_else(|| uuid::Uuid::new_v4().simple().to_string()));
                }
                ("POST", String::new(), "")
            }
        };
        // Persist an intent before POST. Tasks has no client-assigned IDs.
        if link.is_none() {
            planner::transaction(true, |d| {
                let mut current = book(d, task)?;
                current.pending.insert(id.into(), projection.clone());
                current
                    .pending_since
                    .insert(id.into(), Utc::now().timestamp());
                if !task {
                    current.post_ids.insert(id.into(), text(&body, "id").into());
                }
                store(d, task, &current);
                Ok(())
            })?;
        }
        let resp = api.call(method, &path, etag, Some(&body))?;
        if (400..500).contains(&resp.0) && resp.0 != 409 && link.is_none() {
            planner::transaction(true, |d| {
                let mut current = book(d, task)?;
                current.pending.remove(id);
                store(d, task, &current);
                Ok(())
            })?;
        }
        if resp.0 == 400 {
            failed.push("有条目格式不被 Google 接受".into());
            continue;
        }
        let saved = resp.value()?;
        let remote = saved["id"]
            .as_str()
            .ok_or("Google 未返回条目编号")?
            .to_string();
        let etag = text(&saved, "etag").into();
        let base = fields::decode(task, &saved)?;
        planner::transaction(true, |d| {
            let mut current = book(d, task)?;
            current.pending.remove(id);
            current.pending_since.remove(id);
            current.post_ids.remove(id);
            if base != projection {
                if let Some(r) = d[k]
                    .as_array_mut()
                    .unwrap()
                    .iter_mut()
                    .find(|r| text(r, "id") == id)
                {
                    if fields::project(task, r) == projection {
                        fields::apply(task, r, &base);
                    }
                }
            }
            current.links.insert(id.into(), Link { remote, etag, base });
            store(d, task, &current);
            Ok(())
        })?;
    }
    for (id, link) in &b.links {
        if !b.deleted.contains(id) || present.contains(id.as_str()) || link.etag.is_empty() {
            continue;
        }
        let confirmed = planner::transaction(true, |d| {
            Ok(d[k]
                .as_array()
                .is_some_and(|items| !items.iter().any(|r| text(r, "id") == id))
                && book(d, task)?
                    .links
                    .get(id)
                    .is_some_and(|l| l.remote == link.remote))
        })?;
        if !confirmed {
            continue;
        }
        let path = remote_path(&link.remote)?;
        // Verify current version, especially before removing a Google task.
        let check = api.call("GET", &path, "", None)?;
        if !matches!(check.0, 404 | 410) {
            let v = check.value()?;
            if !removed(&v) {
                if !supported(task, &v) || text(&v, "etag") != link.etag {
                    return Err("删除前发现云端变化，已暂停此项".into());
                }
                let resp = api.call("DELETE", &path, &link.etag, None)?;
                if !matches!(resp.0, 404 | 410) {
                    resp.value()?;
                }
            }
        }
        planner::transaction(true, |d| {
            let mut current = book(d, task)?;
            current.deleted.remove(id);
            current.links.remove(id);
            store(d, task, &current);
            Ok(())
        })?;
    }
    if skipped > 0 {
        warnings.push(format!("{skipped} 条本地重复规则未上传"));
    }
    if let Some(err) = failed.first() {
        return Err(err.clone());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn item(title: &str) -> Value {
        json!({"id":"g1","title":title,"status":"needsAction","etag":"v1"})
    }
    #[test]
    fn incremental_merge_deduplicates_and_keeps_local_conflict() {
        let mut b = Book::default();
        let mut rows = vec![];
        merge(true, &mut rows, &mut b, vec![item("first"), item("first")]).unwrap();
        assert_eq!(rows.len(), 1);
        rows[0]["title"] = json!("local");
        merge(true, &mut rows, &mut b, vec![item("first")]).unwrap();
        assert_eq!(rows[0]["title"], "local");
        assert_eq!(
            merge(true, &mut rows, &mut b, vec![item("remote")]).unwrap(),
            1
        );
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["title"], "remote");
        assert!(b.excluded.contains(text(&rows[1], "id")));
        merge(
            true,
            &mut rows,
            &mut b,
            vec![json!({"id":"g1","deleted":true})],
        )
        .unwrap();
        assert_eq!(rows.len(), 1);
        assert!(b.links.is_empty());
    }
    #[test]
    fn pending_upload_reconciles_after_lost_response() {
        let mut b = Book::default();
        let mut rows = vec![json!({"id":"mine","title":"first"})];
        b.pending
            .insert("mine".into(), fields::project(true, &rows[0]));
        merge(true, &mut rows, &mut b, vec![item("first")]).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(b.links["mine"].remote, "g1");
        assert!(b.pending.is_empty());
    }
    #[test]
    fn deleted_remote_does_not_erase_an_offline_edit() {
        let mut b = Book::default();
        let mut rows = vec![];
        merge(true, &mut rows, &mut b, vec![item("old")]).unwrap();
        rows[0]["title"] = json!("edited");
        merge(
            true,
            &mut rows,
            &mut b,
            vec![json!({"id":"g1","deleted":true})],
        )
        .unwrap();
        assert_eq!(rows.len(), 1);
        assert!(b.excluded.contains(text(&rows[0], "id")));
    }

    #[test]
    fn full_bidirectional_cycles_and_offline_retry() {
        for task in [true, false] {
            let k = key(task);
            let c = Config {
                owner: "owner".into(),
                events: !task,
                tasks: task,
                ..Default::default()
            };
            planner::transaction(true, |d| {
                *d = json!({"tasks":[],"events":[]});
                d[k] = json!([{"id":"private","title":"private"}]);
                Ok(())
            })
            .unwrap();
            enable(&c, false).unwrap();
            let local =
                json!({"id":"local","title":"local","startDate":"2026-12-01","allDay":true});
            planner::transaction(true, |d| {
                d[k].as_array_mut().unwrap().push(local);
                Ok(())
            })
            .unwrap();
            let cloud = std::cell::RefCell::new(Value::Null);
            let offline = std::cell::Cell::new(true);
            let calls = std::cell::RefCell::new(Vec::new());
            let mock =
                |method: &str, path: &str, etag: &str, body: Option<&Value>| -> Result<Response> {
                    if offline.get() {
                        return Err("offline".into());
                    }
                    let mut item = cloud.borrow_mut();
                    if path.starts_with('?') {
                        assert_eq!(method, "GET");
                        let items: Vec<_> = if item.is_null() {
                            vec![]
                        } else {
                            vec![item.clone()]
                        };
                        return Ok(Response(200, json!({"nextSyncToken":"next","items":items})));
                    }
                    if method != "GET" {
                        calls.borrow_mut().push(method.to_string());
                    }
                    match method {
                        "POST" => {
                            assert!(item.is_null());
                            *item = body.unwrap().clone();
                            item["id"] = json!("cloud");
                            item["etag"] = json!("v1");
                        }
                        "PATCH" => {
                            assert_eq!(etag, "v1");
                            item.as_object_mut()
                                .unwrap()
                                .extend(body.unwrap().as_object().unwrap().clone());
                            item["etag"] = json!("v2");
                        }
                        "DELETE" => {
                            assert_eq!(etag, "v3");
                            *item = Value::Null;
                            return Ok(Response(204, json!({})));
                        }
                        "GET" => (),
                        _ => panic!(),
                    }
                    Ok(Response(200, item.clone()))
                };
            let api = Api {
                client: Client::new().unwrap(),
                task,
                access: "",
                simulated: Some(&mock),
            };
            let run = || sync_one(&api, "owner", &mut Vec::new());
            assert!(run().is_err());
            offline.set(false);
            run().unwrap();
            run().unwrap();
            assert_eq!(calls.borrow().as_slice(), ["POST"]);
            planner::transaction(true, |d| {
                d[k][1]["title"] = json!("edited");
                Ok(())
            })
            .unwrap();
            run().unwrap();
            let title = if task { "title" } else { "summary" };
            assert_eq!(cloud.borrow()[title], "edited");
            cloud.borrow_mut()[title] = json!("mobile");
            cloud.borrow_mut()["etag"] = json!("v3");
            run().unwrap();
            planner::transaction(true, |d| {
                assert_eq!(d[k][1]["title"], "mobile");
                let old = d.clone();
                d[k].as_array_mut().unwrap().remove(1);
                mark_deletions(&old, d)
            })
            .unwrap();
            run().unwrap();
            assert_eq!(calls.borrow().as_slice(), ["POST", "PATCH", "DELETE"]);
            assert!(cloud.borrow().is_null());
        }
    }
    #[test]
    fn expired_calendar_cursor_and_pagination() {
        let n = std::cell::Cell::new(0);
        let mock = |_: &str, path: &str, _: &str, _: Option<&Value>| {
            let current = n.get();
            n.set(current + 1);
            match current {
                0 => {
                    assert!(path.contains("syncToken=expired"));
                    Ok(Response(410, json!({})))
                }
                1 => {
                    assert!(path.contains("timeMin="));
                    Ok(Response(200, json!({"items":[1],"nextPageToken":"more"})))
                }
                _ => {
                    assert!(path.contains("pageToken=more"));
                    Ok(Response(200, json!({"items":[2],"nextSyncToken":"new"})))
                }
            }
        };
        let api = Api {
            client: Client::new().unwrap(),
            task: false,
            access: "",
            simulated: Some(&mock),
        };
        let (items, token, _) = api
            .fetch(&Book {
                cursor: "expired".into(),
                full: Utc::now().timestamp(),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(items, vec![json!(1), json!(2)]);
        assert_eq!(token, "new");
    }
}
