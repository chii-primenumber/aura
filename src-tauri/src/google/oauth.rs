use super::{
    http::{encode, Client},
    Config, Result,
};
use crate::storage::{dpapi_protect, dpapi_unprotect};
use base64::prelude::{Engine as _, BASE64_URL_SAFE_NO_PAD};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
use uuid::Uuid;

const SCOPE: &str = "openid email profile https://www.googleapis.com/auth/calendar.events.owned https://www.googleapis.com/auth/tasks";
pub static CANCEL: AtomicBool = AtomicBool::new(false);

include!(concat!(env!("OUT_DIR"), "/google_builtin.rs"));

pub struct MailGrant {
    pub email: String,
    pub name: String,
    pub refresh_token: String,
}
pub fn import(bytes: &[u8]) -> Result<Config> {
    let v: Value = serde_json::from_slice(bytes).map_err(|_| "无法读取 OAuth JSON")?;
    let v = &v["installed"];
    let id = v["client_id"]
        .as_str()
        .filter(|s| s.ends_with(".apps.googleusercontent.com"))
        .ok_or("请使用 Google 桌面应用客户端 JSON")?;
    let secret = v["client_secret"].as_str().ok_or("缺少桌面客户端密钥")?;
    Ok(Config {
        client: id.into(),
        secret: dpapi_protect(secret, "Aura Google Client")?,
        ..Default::default()
    })
}
fn token_with_secret(
    client_id: &str,
    client_secret: &str,
    http: &Client,
    params: &[(&str, &str)],
) -> Result<Value> {
    let mut fields = vec![("client_id", client_id), ("client_secret", client_secret)];
    fields.extend_from_slice(params);
    http.request(
        "oauth2.googleapis.com",
        "POST",
        "/token",
        "Content-Type: application/x-www-form-urlencoded\r\n",
        &encode(&fields),
    )?
    .value()
}
fn token(c: &Config, http: &Client, params: &[(&str, &str)]) -> Result<Value> {
    let (client_id, client_secret) = c.effective_client()?;
    token_with_secret(&client_id, &client_secret, http, params)
}
pub fn refresh(c: &Config, http: &Client) -> Result<String> {
    let refresh = dpapi_unprotect(&c.refresh)?;
    let v = token(
        c,
        http,
        &[("grant_type", "refresh_token"), ("refresh_token", &refresh)],
    )?;
    Ok(v["access_token"]
        .as_str()
        .ok_or("请重新登录 Google")?
        .to_owned())
}
pub fn refresh_access_token(
    client_id: &str,
    client_secret: &str,
    refresh_token: &str,
) -> Result<(String, u64)> {
    let http = Client::new()?;
    let v = token_with_secret(
        client_id,
        client_secret,
        &http,
        &[
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh_token),
        ],
    )?;
    let access = v["access_token"]
        .as_str()
        .ok_or("Google 授权已失效，请在邮箱设置中重新授权")?
        .to_owned();
    let expires_in = v["expires_in"].as_u64().unwrap_or(3300).clamp(300, 7200);
    Ok((access, expires_in))
}
fn callback(line: &str, state: &str) -> Option<Result<String>> {
    let target = line.strip_prefix("GET /?")?.split_whitespace().next()?;
    let fields: std::collections::HashMap<_, _> =
        url::form_urlencoded::parse(target.as_bytes()).collect();
    if fields.get("state")? != state {
        return None;
    }
    Some(
        fields
            .get("code")
            .map(|s| s.to_string())
            .ok_or_else(|| "未获得 Google 授权".into()),
    )
}
fn receive_with_cancel(
    listener: TcpListener,
    state: &str,
    cancel: &AtomicBool,
) -> Result<String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(180) {
        if cancel.load(Ordering::Acquire) {
            return Err("已取消登录".into());
        }
        let (mut socket, _) = match listener.accept() {
            Ok(pair) => pair,
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(120));
                continue;
            }
            Err(e) => return Err(e.to_string()),
        };
        let _ = socket.set_nonblocking(false);
        let _ = socket.set_read_timeout(Some(Duration::from_secs(2)));
        let mut line = String::new();
        if BufReader::new((&socket).take(16384))
            .read_line(&mut line)
            .is_err()
        {
            continue;
        }
        let Some(code) = callback(&line, state) else {
            let _ = socket.write_all(b"HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
            continue;
        };
        let _=socket.write_all("HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n请返回 Aura 查看登录结果。可以关闭此页面。".as_bytes());
        return code;
    }
    Err("登录超时，请重试".into())
}
fn receive(listener: TcpListener, state: &str) -> Result<String> {
    receive_with_cancel(listener, state, &CANCEL)
}
pub fn login(c: &mut Config) -> Result<Option<MailGrant>> {
    let (client_id, _secret) = c.effective_client()?;
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let redirect = format!(
        "http://{}/",
        listener.local_addr().map_err(|e| e.to_string())?
    );
    let verifier = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let challenge = BASE64_URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let state = Uuid::new_v4().to_string();
    let query = encode(&[
        ("client_id", &client_id),
        ("redirect_uri", &redirect),
        ("response_type", "code"),
        ("access_type", "offline"),
        ("prompt", "consent select_account"),
        ("scope", SCOPE),
        ("state", &state),
        ("code_challenge", &challenge),
        ("code_challenge_method", "S256"),
    ]);
    crate::win32::open_path(&format!(
        "https://accounts.google.com/o/oauth2/v2/auth?{query}"
    ))?;
    let code = receive(listener, &state)?;
    let http = Client::new()?;
    let v = token(
        c,
        &http,
        &[
            ("code", &code),
            ("code_verifier", &verifier),
            ("redirect_uri", &redirect),
            ("grant_type", "authorization_code"),
        ],
    )?;
    let access = v["access_token"].as_str().ok_or("Google 未返回访问令牌")?;
    let refresh = v["refresh_token"]
        .as_str()
        .ok_or("未获得离线授权，请重新登录")?;
    let scopes = v["scope"].as_str().unwrap_or_default();
    let profile = http
        .request(
            "openidconnect.googleapis.com",
            "GET",
            "/v1/userinfo",
            &format!("Authorization: Bearer {access}\r\n"),
            "",
        )?
        .value()?;
    let owner = profile["sub"].as_str().ok_or("无法识别 Google 账号")?;
    if !c.owner.is_empty() && c.owner != owner {
        return Err("请选择原账号，或先断开当前账号".into());
    }
    c.owner = owner.into();
    c.email = profile["email"]
        .as_str()
        .ok_or("未获得邮箱地址权限")?
        .into();
    c.name = profile["name"]
        .as_str()
        .map(str::trim)
        .unwrap_or("")
        .into();
    c.can_events = scopes
        .split_whitespace()
        .any(|s| s.ends_with("/calendar.events.owned"));
    c.can_tasks = scopes.split_whitespace().any(|s| s.ends_with("/tasks"));
    c.can_mail = scopes
        .split_whitespace()
        .any(|s| s.trim_end_matches('/') == "https://mail.google.com");
    if !c.can_events && !c.can_tasks {
        return Err("请至少授权日历或待办中的一项".into());
    }
    c.events &= c.can_events;
    c.tasks &= c.can_tasks;
    c.refresh = dpapi_protect(refresh, "Aura Google OAuth")?;
    Ok(c.can_mail.then(|| MailGrant {
        email: c.email.clone(),
        name: c.name.clone(),
        refresh_token: refresh.to_string(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn callback_matches_state_and_loopback_path() {
        assert!(callback("GET /?state=bad&code=abc HTTP/1.1", "ok").is_none());
        assert!(
            callback("GET /?state=ok&error=access_denied HTTP/1.1", "ok")
                .unwrap()
                .is_err()
        );
        assert_eq!(
            callback("GET /?state=ok&code=abc%2F123 HTTP/1.1", "ok")
                .unwrap()
                .unwrap(),
            "abc/123"
        );
    }
    #[test]
    fn client_import_requires_desktop_and_protects_secret() {
        assert!(import(br#"{"web":{}}"#).is_err());
        let c=import(br#"{"installed":{"client_id":"example.apps.googleusercontent.com","client_secret":"testsecret"}}"#).unwrap();
        assert_ne!(c.secret, "testsecret");
        assert_eq!(dpapi_unprotect(&c.secret).unwrap(), "testsecret");
    }
}

#[cfg(test)]
#[test]
fn local_listener_releases_port_after_code() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let client = std::thread::spawn(move || {
        let mut socket = std::net::TcpStream::connect(address).unwrap();
        socket
            .write_all(b"GET /?code=test%2Fok&state=expected HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
            .unwrap();
        let mut response = [0; 32];
        let n = socket.read(&mut response).unwrap();
        assert!(response[..n].starts_with(b"HTTP/1.1 200"));
    });
    assert_eq!(receive(listener, "expected").unwrap(), "test/ok");
    client.join().unwrap();
    assert!(std::net::TcpStream::connect_timeout(&address, Duration::from_millis(120)).is_err());
}
