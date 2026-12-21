use imap::Client;
use lettre::{
    message::{header, Mailbox, SinglePart},
    transport::smtp::{
        authentication::{Credentials, Mechanism},
        client::{Tls, TlsParameters},
        extension::ClientId,
    },
    Address, Message, SmtpTransport, Transport,
};
use mail_parser::{Message as ParsedMessage, MessageParser, MimeHeaders};
use native_tls::{TlsConnector, TlsStream};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    io::{self, Read, Write},
    net::{Shutdown, SocketAddr, TcpListener, TcpStream, ToSocketAddrs},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc, Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};
use winole::{
    core::{w, HSTRING, PCWSTR},
    Win32::{
        Foundation::{ERROR_SUCCESS, HLOCAL, LocalFree},
        Security::Cryptography::{
            CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
        System::Registry::{
            RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
            REG_DWORD, REG_SZ, REG_VALUE_TYPE,
        },
    },
};

const MAIL_ACCOUNTS_FILE: &str = "mail_accounts.json";
const UNIFIED_ACCOUNT_ID: &str = "all";
const ACCOUNT_COLORS: [&str; 6] = [
    "#2563eb", "#16a34a", "#d97706", "#9333ea", "#e11d48", "#0891b2",
];
const MAX_INBOX_MESSAGES: usize = 30;
const MAX_UNIFIED_MESSAGES: usize = 40;
const CONNECT_ATTEMPT_TIMEOUT: Duration = Duration::from_secs(5);
const HAPPY_EYEBALLS_STAGGER: Duration = Duration::from_millis(250);
const OP_TIMEOUT: Duration = Duration::from_secs(15);
const SMTP_TIMEOUT: Duration = Duration::from_secs(20);
const IDLE_TIMEOUT: Duration = Duration::from_secs(240);
const POLL_FALLBACK: Duration = Duration::from_secs(30);

type ImapSession = imap::Session<ImapStream<TlsStream<TcpStream>>>;

fn now_ts() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn default_mailbox() -> String {
    "INBOX".to_string()
}

fn default_true() -> bool {
    true
}

const AUTH_MODE_PASSWORD: &str = "password";
const AUTH_MODE_GOOGLE_OAUTH: &str = "google_oauth";

#[derive(Clone, Debug)]
enum MailAuth {
    Password(String),
    Xoauth2(String),
}

struct XOAuth2Auth {
    user: String,
    access_token: String,
}

impl imap::Authenticator for XOAuth2Auth {
    type Response = String;

    fn process(&self, challenge: &[u8]) -> Self::Response {
        if challenge.is_empty() {
            format!(
                "user={}\x01auth=Bearer {}\x01\x01",
                self.user, self.access_token
            )
        } else {
            // Acknowledge server error challenge with empty response so IMAP returns tagged NO cleanly.
            String::new()
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct StoredAccount {
    email: String,
    #[serde(default)]
    display_name: String,
    #[serde(default)]
    sender_name: String,
    #[serde(default)]
    username: String,
    #[serde(default)]
    password_dpapi_hex: String,
    #[serde(default)]
    auth_mode: String,
    #[serde(default)]
    oauth_refresh_dpapi_hex: String,
    imap_host: String,
    imap_port: u16,
    imap_security: String,
    smtp_host: String,
    smtp_port: u16,
    smtp_security: String,
    #[serde(default = "default_mailbox")]
    mailbox: String,
    #[serde(default = "default_true")]
    notify: bool,
    #[serde(default)]
    color: String,
}

impl StoredAccount {
    /// Determines whether this account authenticates with Gmail OAuth (XOAUTH2).
    /// IMAP password mode has priority by default whenever a password is stored.
    fn uses_google_oauth(&self) -> bool {
        if self.auth_mode.eq_ignore_ascii_case(AUTH_MODE_GOOGLE_OAUTH) {
            !self.oauth_refresh_dpapi_hex.is_empty()
        } else {
            self.password_dpapi_hex.is_empty() && !self.oauth_refresh_dpapi_hex.is_empty()
        }
    }

    fn normalized_auth_mode(&self) -> &'static str {
        if self.uses_google_oauth() {
            AUTH_MODE_GOOGLE_OAUTH
        } else {
            AUTH_MODE_PASSWORD
        }
    }

    fn login_user(&self) -> &str {
        if self.username.trim().is_empty() {
            self.email.trim()
        } else {
            self.username.trim()
        }
    }

    fn short_label(&self) -> String {
        if !self.display_name.trim().is_empty() {
            self.display_name.trim().to_string()
        } else {
            self.email
                .split('@')
                .next()
                .unwrap_or(&self.email)
                .to_string()
        }
    }

    fn to_public(&self, id: &str, unread: u32, realtime: bool) -> MailAccountPublic {
        MailAccountPublic {
            id: id.to_string(),
            configured: true,
            email: self.email.clone(),
            display_name: self.display_name.clone(),
            sender_name: self.sender_name.clone(),
            username: self.username.clone(),
            has_password: !self.password_dpapi_hex.is_empty(),
            auth_mode: self.normalized_auth_mode().to_string(),
            has_oauth: !self.oauth_refresh_dpapi_hex.is_empty(),
            imap_host: self.imap_host.clone(),
            imap_port: self.imap_port,
            imap_security: self.imap_security.clone(),
            smtp_host: self.smtp_host.clone(),
            smtp_port: self.smtp_port,
            smtp_security: self.smtp_security.clone(),
            mailbox: self.mailbox.clone(),
            notify: self.notify,
            color: if self.color.is_empty() {
                ACCOUNT_COLORS[0].to_string()
            } else {
                self.color.clone()
            },
            unread,
            realtime,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct MailAccountPublic {
    pub id: String,
    pub configured: bool,
    pub email: String,
    pub display_name: String,
    pub sender_name: String,
    pub username: String,
    pub has_password: bool,
    pub auth_mode: String,
    pub has_oauth: bool,
    pub imap_host: String,
    pub imap_port: u16,
    pub imap_security: String,
    pub smtp_host: String,
    pub smtp_port: u16,
    pub smtp_security: String,
    pub mailbox: String,
    pub notify: bool,
    pub color: String,
    pub unread: u32,
    pub realtime: bool,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SaveMailAccountInput {
    pub email: String,
    #[serde(default)]
    pub display_name: String,
    #[serde(default)]
    pub sender_name: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub auth_mode: String,
    pub imap_host: String,
    pub imap_port: u16,
    #[serde(default = "default_tls")]
    pub imap_security: String,
    pub smtp_host: String,
    pub smtp_port: u16,
    #[serde(default = "default_tls")]
    pub smtp_security: String,
    #[serde(default = "default_mailbox")]
    pub mailbox: String,
    #[serde(default = "default_true")]
    pub notify: bool,
}

fn default_tls() -> String {
    "tls".to_string()
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct MailSummary {
    pub uid: u32,
    pub account_id: String,
    pub account_label: String,
    pub account_color: String,
    #[serde(default)]
    pub mailbox: String,
    pub from_name: String,
    pub from_email: String,
    pub subject: String,
    pub snippet: String,
    pub date_ts: i64,
    pub seen: bool,
    #[serde(default)]
    pub flagged: bool,
    pub has_attachments: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MailFolder {
    pub name: String,
    pub display_name: String,
    pub role: String,
    pub selectable: bool,
    pub unread: Option<u32>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MailFolderSnapshot {
    pub account_id: String,
    pub mailbox: String,
    pub unread: u32,
    pub messages: Vec<MailSummary>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MailAttachmentMeta {
    pub name: String,
    pub size: usize,
    pub content_type: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MailDetail {
    pub uid: u32,
    pub account_id: String,
    #[serde(default)]
    pub mailbox: String,
    pub from_name: String,
    pub from_email: String,
    pub to: String,
    pub subject: String,
    pub date_ts: i64,
    pub seen: bool,
    #[serde(default)]
    pub flagged: bool,
    pub message_id: String,
    pub text_body: String,
    pub html_body: Option<String>,
    pub attachments: Vec<MailAttachmentMeta>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct MailInboxSnapshot {
    pub account_id: String,
    pub configured: bool,
    pub email: String,
    pub unread: u32,
    pub messages: Vec<MailSummary>,
    pub last_sync_ts: i64,
    pub realtime: bool,
    pub error: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MailTestResult {
    pub imap_ok: bool,
    pub smtp_ok: bool,
    pub message: String,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SendMailInput {
    pub to: String,
    pub subject: String,
    pub body: String,
    #[serde(default)]
    pub in_reply_to: Option<String>,
}

// ---------------- Windows DPAPI Password Protection ----------------

fn dpapi_protect(plain: &str) -> Result<String, String> {
    let bytes = plain.as_bytes();
    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptProtectData(
            &in_blob,
            winole::core::w!("AuraMail"),
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .map_err(|e| format!("密码加密失败: {e}"))?;
        let slice = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
        let encoded = hex::encode(slice);
        let _ = LocalFree(Some(HLOCAL(out_blob.pbData as _)));
        Ok(encoded)
    }
}

fn dpapi_unprotect(cipher_hex: &str) -> Result<String, String> {
    let cipher = hex::decode(cipher_hex).map_err(|e| format!("密码数据损坏: {e}"))?;
    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: cipher.len() as u32,
        pbData: cipher.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptUnprotectData(
            &in_blob,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .map_err(|e| format!("密码解密失败: {e}"))?;
        let slice = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
        let plain = String::from_utf8(slice.to_vec()).map_err(|e| format!("密码编码错误: {e}"))?;
        let _ = LocalFree(Some(HLOCAL(out_blob.pbData as _)));
        Ok(plain)
    }
}

// ---------------- Windows 11 Native Toast Notifications ----------------

fn send_windows_toast(sender: &str, subject: &str, snippet: &str) -> Result<(), String> {
    crate::notify::send_toast(sender, subject, snippet, "ms-winsoundevent:Notification.Mail")
}

// ---------------- MIME Parsing Helpers ----------------

fn strip_html_tags(html: &str) -> String {
    let mut out = String::with_capacity(html.len().min(4096));
    let mut in_tag = false;
    let mut in_skip = false;
    let lower = html.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let chars: Vec<(usize, char)> = html.char_indices().collect();
    let mut i = 0;
    while i < chars.len() {
        let (idx, ch) = chars[i];
        if ch == '<' {
            if bytes[idx..].starts_with(b"<script") || bytes[idx..].starts_with(b"<style") {
                in_skip = true;
            } else if bytes[idx..].starts_with(b"</script")
                || bytes[idx..].starts_with(b"</style")
            {
                in_skip = false;
            } else if bytes[idx..].starts_with(b"<br")
                || bytes[idx..].starts_with(b"</p")
                || bytes[idx..].starts_with(b"</div")
            {
                out.push('\n');
            }
            in_tag = true;
        } else if ch == '>' {
            in_tag = false;
        } else if !in_tag && !in_skip {
            out.push(ch);
        }
        i += 1;
    }
    out.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
}

fn compact_snippet(text: &str) -> String {
    let collapsed = text
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let mut chars = collapsed.chars();
    let short: String = chars.by_ref().take(120).collect();
    if chars.next().is_some() {
        format!("{short}…")
    } else {
        short
    }
}

fn extract_sender(msg: &ParsedMessage<'_>) -> (String, String) {
    if let Some(addr) = msg.from().and_then(|f| f.first()) {
        let email = addr.address().unwrap_or("").trim().to_string();
        let name = addr
            .name()
            .filter(|n| !n.trim().is_empty())
            .map(|n| n.trim().to_string())
            .unwrap_or_else(|| email.clone());
        (name, email)
    } else {
        ("未知发件人".to_string(), String::new())
    }
}

fn extract_to(msg: &ParsedMessage<'_>) -> String {
    msg.to()
        .map(|list| {
            list.iter()
                .filter_map(|a| {
                    let email = a.address().unwrap_or("").trim();
                    if email.is_empty() {
                        return None;
                    }
                    match a.name().filter(|n| !n.trim().is_empty()) {
                        Some(name) => Some(format!("{name} <{email}>")),
                        None => Some(email.to_string()),
                    }
                })
                .collect::<Vec<_>>()
                .join(", ")
        })
        .unwrap_or_default()
}

fn parse_summary(uid: u32, seen: bool, raw_header: &[u8], raw_text: &[u8]) -> MailSummary {
    let mut combined = Vec::with_capacity(raw_header.len() + raw_text.len() + 4);
    combined.extend_from_slice(raw_header);
    if !raw_text.is_empty() {
        if !combined.ends_with(b"\r\n\r\n") && !combined.ends_with(b"\n\n") {
            combined.extend_from_slice(b"\r\n");
        }
        combined.extend_from_slice(raw_text);
    }

    let parser = MessageParser::default();
    if let Some(msg) = parser.parse(&combined) {
        let (from_name, from_email) = extract_sender(&msg);
        let subject = msg
            .subject()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("(无主题)")
            .trim()
            .to_string();
        let date_ts = msg.date().map(|d| d.to_timestamp()).unwrap_or(0);
        let content_type = msg
            .content_type()
            .map(|c| c.ctype().to_ascii_lowercase())
            .unwrap_or_default();
        let has_attachments = msg.attachment_count() > 0 || content_type == "multipart/mixed";
        let raw_body = msg
            .body_text(0)
            .map(|s| s.into_owned())
            .or_else(|| msg.body_html(0).map(|h| strip_html_tags(&h)))
            .unwrap_or_else(|| {
                let fallback = String::from_utf8_lossy(raw_text);
                if fallback.contains('<') && fallback.contains('>') {
                    strip_html_tags(&fallback)
                } else {
                    fallback.into_owned()
                }
            });
        MailSummary {
            uid,
            account_id: String::new(),
            account_label: String::new(),
            account_color: String::new(),
            mailbox: String::new(),
            from_name,
            from_email,
            subject,
            snippet: compact_snippet(&raw_body),
            date_ts,
            seen,
            flagged: false,
            has_attachments,
        }
    } else {
        MailSummary {
            uid,
            account_id: String::new(),
            account_label: String::new(),
            account_color: String::new(),
            mailbox: String::new(),
            from_name: "未知发件人".to_string(),
            from_email: String::new(),
            subject: "(无法解析主题)".to_string(),
            snippet: String::new(),
            date_ts: 0,
            seen,
            flagged: false,
            has_attachments: false,
        }
    }
}

fn parse_detail(uid: u32, seen: bool, raw_full: &[u8]) -> MailDetail {
    let parser = MessageParser::default();
    if let Some(msg) = parser.parse(raw_full) {
        let (from_name, from_email) = extract_sender(&msg);
        let html_body = msg
            .body_html(0)
            .map(|s| s.into_owned())
            .or_else(|| msg.html_bodies().next().and_then(|p| p.text_contents().map(str::to_string)));
        let text_body = msg
            .body_text(0)
            .map(|s| s.into_owned())
            .or_else(|| msg.text_bodies().next().and_then(|p| p.text_contents().map(str::to_string)))
            .or_else(|| html_body.as_deref().map(strip_html_tags))
            .unwrap_or_default();
        let attachments = msg
            .attachments()
            .map(|att| MailAttachmentMeta {
                name: att
                    .attachment_name()
                    .unwrap_or("附件")
                    .to_string(),
                size: att.contents().len(),
                content_type: att
                    .content_type()
                    .map(|c| match c.subtype() {
                        Some(sub) => format!("{}/{sub}", c.ctype()),
                        None => c.ctype().to_string(),
                    })
                    .unwrap_or_else(|| "application/octet-stream".to_string()),
            })
            .collect();
        MailDetail {
            uid,
            account_id: String::new(),
            mailbox: String::new(),
            from_name,
            from_email,
            to: extract_to(&msg),
            subject: msg
                .subject()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("(无主题)")
                .trim()
                .to_string(),
            date_ts: msg.date().map(|d| d.to_timestamp()).unwrap_or(0),
            seen,
            flagged: false,
            message_id: msg.message_id().unwrap_or("").to_string(),
            text_body,
            html_body,
            attachments,
        }
    } else {
        MailDetail {
            uid,
            account_id: String::new(),
            mailbox: String::new(),
            from_name: "未知发件人".to_string(),
            from_email: String::new(),
            to: String::new(),
            subject: "(无法解析邮件)".to_string(),
            date_ts: 0,
            seen,
            flagged: false,
            message_id: String::new(),
            text_body: String::from_utf8_lossy(raw_full).into_owned(),
            html_body: None,
            attachments: Vec::new(),
        }
    }
}

// ---------------- IMAP Client ----------------

/// Wraps an IMAP transport so that:
/// 1. Untagged `* ID ...` lines returned by RFC 2971 `ID` (which `imap-proto 0.10.2`
///    fails to parse, leaving the tagged completion line unread and causing a tag-mismatch
///    panic on the next command) are stripped safely before `imap` reads them.
/// 2. `idle::Handle::timed_wait` restores `Some(OP_TIMEOUT)` instead of clearing the
///    socket read timeout to `None`.
#[derive(Debug)]
struct ImapStream<T> {
    inner: T,
    filter_id_response: Arc<AtomicBool>,
    pending: Vec<u8>,
}

impl<T> ImapStream<T> {
    fn new(inner: T, filter_id_response: Arc<AtomicBool>) -> Self {
        Self {
            inner,
            filter_id_response,
            pending: Vec::new(),
        }
    }
}

fn is_untagged_id_line(line: &[u8]) -> bool {
    line.len() >= 4
        && line[..4].eq_ignore_ascii_case(b"* ID")
        && (line.len() == 4 || matches!(line[4], b' ' | b'\t' | b'\r' | b'\n'))
}

fn read_single_line<R: Read>(reader: &mut R, max_len: usize) -> io::Result<Vec<u8>> {
    let mut line = Vec::new();
    let mut byte = [0u8; 1];
    while line.len() < max_len {
        match reader.read(&mut byte) {
            Ok(0) => break,
            Ok(_) => {
                line.push(byte[0]);
                if byte[0] == b'\n' {
                    break;
                }
            }
            Err(ref e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        }
    }
    Ok(line)
}

impl<T: Read> Read for ImapStream<T> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if !self.pending.is_empty() {
            let n = buf.len().min(self.pending.len());
            buf[..n].copy_from_slice(&self.pending[..n]);
            self.pending.drain(..n);
            return Ok(n);
        }
        if !self.filter_id_response.load(Ordering::SeqCst) {
            return self.inner.read(buf);
        }

        const MAX_LINE_BYTES: usize = 64 * 1024;
        loop {
            let line = read_single_line(&mut self.inner, MAX_LINE_BYTES)?;
            if line.is_empty() {
                self.filter_id_response.store(false, Ordering::SeqCst);
                return Ok(0);
            }
            if is_untagged_id_line(&line) {
                continue;
            }
            if !line.starts_with(b"* ") {
                self.filter_id_response.store(false, Ordering::SeqCst);
            }
            let n = buf.len().min(line.len());
            buf[..n].copy_from_slice(&line[..n]);
            if n < line.len() {
                self.pending.extend_from_slice(&line[n..]);
            }
            return Ok(n);
        }
    }
}

impl<T: Write> Write for ImapStream<T> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.inner.write(buf)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.inner.flush()
    }
}

impl imap::extensions::idle::SetReadTimeout for ImapStream<TlsStream<TcpStream>> {
    fn set_read_timeout(&mut self, timeout: Option<Duration>) -> imap::Result<()> {
        self.inner
            .get_ref()
            .set_read_timeout(timeout.or(Some(OP_TIMEOUT)))
            .map_err(imap::Error::Io)
    }
}

fn needs_imap_id(host: &str) -> bool {
    let h = host.trim().to_ascii_lowercase();
    matches!(h.as_str(), "163.com" | "126.com" | "yeah.net")
        || h.ends_with(".163.com")
        || h.ends_with(".126.com")
        || h.ends_with(".yeah.net")
        || h.ends_with(".188.com")
        || h.ends_with(".netease.com")
}

fn send_imap_id<T: Read + Write>(
    session: &mut imap::Session<ImapStream<T>>,
    filter_id: &Arc<AtomicBool>,
) {
    filter_id.store(true, Ordering::SeqCst);
    let _ = session.run_command_and_read_response(concat!(
        r#"ID ("name" "Aura" "version" ""#,
        env!("CARGO_PKG_VERSION"),
        r#"" "vendor" "Aura")"#
    ));
    filter_id.store(false, Ordering::SeqCst);
}

fn read_line_unbuffered(stream: &mut TcpStream) -> Result<Vec<u8>, String> {
    read_single_line(stream, 64 * 1024).map_err(|e| format!("读取 IMAP 响应失败: {e}"))
}

fn upgrade_starttls(
    mut stream: TcpStream,
    host: &str,
    tls: &TlsConnector,
) -> Result<TlsStream<TcpStream>, String> {
    let greeting = read_line_unbuffered(&mut stream)?;
    if greeting.is_empty() {
        return Err("读取 IMAP 欢迎消息失败: 连接已关闭".to_string());
    }
    stream
        .write_all(b"a0 STARTTLS\r\n")
        .and_then(|_| stream.flush())
        .map_err(|e| format!("发送 STARTTLS 失败: {e}"))?;

    loop {
        let line = read_line_unbuffered(&mut stream)?;
        if line.is_empty() {
            return Err("IMAP STARTTLS 握手失败: 服务器断开连接".to_string());
        }
        if line.len() >= 3 && line[..3].eq_ignore_ascii_case(b"a0 ") {
            if line.len() >= 5 && line[3..5].eq_ignore_ascii_case(b"OK") {
                break;
            }
            let msg = String::from_utf8_lossy(&line).trim().to_string();
            return Err(format!("IMAP STARTTLS 被拒绝: {msg}"));
        }
    }

    tls.connect(host, stream)
        .map_err(|e| format!("IMAP STARTTLS 握手失败: {e}"))
}

fn build_tls_connector() -> Result<TlsConnector, String> {
    TlsConnector::builder()
        .build()
        .map_err(|e| format!("TLS 初始化失败: {e}"))
}

// ---------------- Smart TCP & Windows System Proxy Transport ----------------

/// Deduplicates resolved addresses and interleaves IPv4 and IPv6 starting with IPv4
/// (Happy Eyeballs order preferring IPv4 so unreachable/blackholed IPv6 networks do
/// not stall connections, while still supporting IPv6-only networks quickly).
fn order_socket_addrs(addrs: Vec<SocketAddr>) -> Vec<SocketAddr> {
    let mut v4 = Vec::new();
    let mut v6 = Vec::new();
    for addr in addrs {
        if addr.is_ipv4() {
            if !v4.contains(&addr) {
                v4.push(addr);
            }
        } else if !v6.contains(&addr) {
            v6.push(addr);
        }
    }
    let mut out = Vec::with_capacity(v4.len() + v6.len());
    let max_len = v4.len().max(v6.len());
    for i in 0..max_len {
        if let Some(&a) = v4.get(i) {
            out.push(a);
        }
        if let Some(&a) = v6.get(i) {
            out.push(a);
        }
    }
    out
}

fn resolve_ordered_addrs(host: &str, port: u16) -> Result<Vec<SocketAddr>, String> {
    let resolved: Vec<SocketAddr> = (host, port)
        .to_socket_addrs()
        .map_err(|e| format!("解析服务器地址失败 ({host}:{port}): {e}"))?
        .collect();
    let ordered = order_socket_addrs(resolved);
    if ordered.is_empty() {
        return Err(format!("无法解析服务器地址 ({host}:{port})"));
    }
    Ok(ordered)
}

/// Connects directly using staggered parallel attempts (Happy Eyeballs) across resolved
/// IPv4/IPv6 candidates so a single unreachable IP (especially unrouted IPv6) never blocks
/// connection setup for the full timeout.
fn connect_tcp_direct(
    host: &str,
    port: u16,
    attempt_timeout: Duration,
) -> Result<TcpStream, String> {
    let candidates: Vec<SocketAddr> = resolve_ordered_addrs(host, port)?
        .into_iter()
        .take(6)
        .collect();
    if candidates.len() == 1 {
        return TcpStream::connect_timeout(&candidates[0], attempt_timeout)
            .map_err(|e| e.to_string());
    }

    let (tx, rx) = mpsc::channel::<Result<TcpStream, io::Error>>();
    let mut next_idx = 0usize;
    let mut in_flight = 0usize;
    let mut last_err: Option<io::Error> = None;

    loop {
        if next_idx < candidates.len() {
            let addr = candidates[next_idx];
            next_idx += 1;
            in_flight += 1;
            let tx_clone = tx.clone();
            std::thread::spawn(move || {
                let res = TcpStream::connect_timeout(&addr, attempt_timeout);
                let _ = tx_clone.send(res);
            });
        }

        if in_flight == 0 {
            break;
        }

        let recv_res = if next_idx < candidates.len() {
            rx.recv_timeout(HAPPY_EYEBALLS_STAGGER)
        } else {
            rx.recv()
                .map_err(|_| mpsc::RecvTimeoutError::Disconnected)
        };

        match recv_res {
            Ok(Ok(stream)) => return Ok(stream),
            Ok(Err(e)) => {
                in_flight -= 1;
                last_err = Some(e);
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }

    Err(last_err
        .map(|e| e.to_string())
        .unwrap_or_else(|| "connection timed out".to_string()))
}

fn wildcard_match_ascii_ci(pattern: &str, text: &str) -> bool {
    let p: Vec<u8> = pattern.bytes().map(|b| b.to_ascii_lowercase()).collect();
    let t: Vec<u8> = text.bytes().map(|b| b.to_ascii_lowercase()).collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let mut star_idx: Option<usize> = None;
    let mut match_idx = 0usize;
    while ti < t.len() {
        if pi < p.len() && (p[pi] == b'?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == b'*' {
            star_idx = Some(pi);
            match_idx = ti;
            pi += 1;
        } else if let Some(si) = star_idx {
            pi = si + 1;
            match_idx += 1;
            ti = match_idx;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == b'*' {
        pi += 1;
    }
    pi == p.len()
}

fn host_matches_proxy_override(host: &str, overrides: &str) -> bool {
    let h = host.trim();
    if h.is_empty() {
        return false;
    }
    for raw_rule in overrides.split([';', ',']) {
        let rule = raw_rule.trim();
        if rule.is_empty() {
            continue;
        }
        if rule.eq_ignore_ascii_case("<local>") {
            if !h.contains('.') {
                return true;
            }
            continue;
        }
        if wildcard_match_ascii_ci(rule, h) {
            return true;
        }
    }
    false
}

fn parse_proxy_host_port(raw: &str) -> Option<(String, u16)> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    let lower = s.to_ascii_lowercase();
    if lower.starts_with("socks") {
        return None;
    }
    let without_scheme = if let Some(rest) = s.strip_prefix("http://").or_else(|| s.strip_prefix("HTTP://")) {
        rest
    } else if let Some(rest) = s.strip_prefix("https://").or_else(|| s.strip_prefix("HTTPS://")) {
        rest
    } else if s.contains("://") {
        return None;
    } else {
        s
    };
    let authority = without_scheme
        .split('/')
        .next()
        .unwrap_or("")
        .trim();
    // Strip optional userinfo if present (not used for auth, avoid misparsing port)
    let host_port = authority
        .rsplit_once('@')
        .map(|(_, hp)| hp)
        .unwrap_or(authority);
    if host_port.starts_with('[') {
        let (h, p_str) = host_port.strip_prefix('[')?.split_once("]:")?;
        let port = p_str.parse::<u16>().ok()?;
        if h.is_empty() || port == 0 {
            return None;
        }
        return Some((h.to_string(), port));
    }
    let (h, p_str) = host_port.rsplit_once(':')?;
    let port = p_str.parse::<u16>().ok()?;
    if h.is_empty() || port == 0 {
        return None;
    }
    Some((h.to_string(), port))
}

fn parse_http_proxy_server(raw: &str) -> Option<(String, u16)> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.contains('=') {
        let mut https_entry: Option<&str> = None;
        let mut http_entry: Option<&str> = None;
        for part in trimmed.split(';') {
            let p = part.trim();
            if let Some((scheme, val)) = p.split_once('=') {
                let s = scheme.trim();
                if s.eq_ignore_ascii_case("https") {
                    https_entry = Some(val.trim());
                } else if s.eq_ignore_ascii_case("http") {
                    http_entry = Some(val.trim());
                }
            }
        }
        if let Some(v) = https_entry.and_then(parse_proxy_host_port) {
            return Some(v);
        }
        if let Some(v) = http_entry.and_then(parse_proxy_host_port) {
            return Some(v);
        }
        return None;
    }
    parse_proxy_host_port(trimmed)
}

unsafe fn reg_query_dword(hkey: HKEY, name: PCWSTR) -> Option<u32> {
    let mut ty = REG_VALUE_TYPE::default();
    let mut val = 0u32;
    let mut len = std::mem::size_of::<u32>() as u32;
    let status = RegQueryValueExW(
        hkey,
        name,
        None,
        Some(&mut ty),
        Some(&mut val as *mut u32 as *mut u8),
        Some(&mut len),
    );
    if status == ERROR_SUCCESS && ty == REG_DWORD && len == 4 {
        Some(val)
    } else {
        None
    }
}

unsafe fn reg_query_string(hkey: HKEY, name: PCWSTR) -> Option<String> {
    let mut ty = REG_VALUE_TYPE::default();
    let mut len = 0u32;
    let status = RegQueryValueExW(hkey, name, None, Some(&mut ty), None, Some(&mut len));
    if status != ERROR_SUCCESS || ty != REG_SZ || len < 2 {
        return None;
    }
    let mut buf = vec![0u16; (len as usize).div_ceil(2)];
    let status = RegQueryValueExW(
        hkey,
        name,
        None,
        Some(&mut ty),
        Some(buf.as_mut_ptr() as *mut u8),
        Some(&mut len),
    );
    if status != ERROR_SUCCESS {
        return None;
    }
    let chars = (len as usize) / 2;
    let slice = &buf[..chars.min(buf.len())];
    let end = slice.iter().position(|&c| c == 0).unwrap_or(slice.len());
    Some(String::from_utf16_lossy(&slice[..end]))
}

fn read_windows_http_proxy(target_host: &str) -> Option<(String, u16)> {
    unsafe {
        let mut hkey = HKEY::default();
        let subkey = w!(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings");
        if RegOpenKeyExW(HKEY_CURRENT_USER, subkey, None, KEY_READ, &mut hkey) != ERROR_SUCCESS {
            return None;
        }
        let enabled = reg_query_dword(hkey, w!("ProxyEnable")).unwrap_or(0);
        let server = if enabled != 0 {
            reg_query_string(hkey, w!("ProxyServer"))
        } else {
            None
        };
        let overrides = if enabled != 0 {
            reg_query_string(hkey, w!("ProxyOverride"))
        } else {
            None
        };
        let _ = RegCloseKey(hkey);

        if enabled == 0 {
            return None;
        }
        if let Some(ov) = overrides {
            if host_matches_proxy_override(target_host, &ov) {
                return None;
            }
        }
        server.and_then(|s| parse_http_proxy_server(&s))
    }
}

fn resolve_system_http_proxy(target_host: &str) -> Option<(String, u16)> {
    if let Some(proxy) = read_windows_http_proxy(target_host) {
        return Some(proxy);
    }
    if let Ok(no_proxy) = std::env::var("NO_PROXY").or_else(|_| std::env::var("no_proxy")) {
        if host_matches_proxy_override(target_host, &no_proxy) {
            return None;
        }
    }
    for key in ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"] {
        if let Ok(val) = std::env::var(key) {
            if let Some(proxy) = parse_http_proxy_server(&val) {
                return Some(proxy);
            }
        }
    }
    None
}

fn connect_via_http_proxy(
    proxy_host: &str,
    proxy_port: u16,
    target_host: &str,
    target_port: u16,
    timeout: Duration,
) -> Result<TcpStream, String> {
    let mut stream = connect_tcp_direct(proxy_host, proxy_port, CONNECT_ATTEMPT_TIMEOUT)
        .map_err(|e| format!("连接系统代理 ({proxy_host}:{proxy_port}) 失败: {e}"))?;
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));

    let authority = if target_host.contains(':') {
        format!("[{target_host}]:{target_port}")
    } else {
        format!("{target_host}:{target_port}")
    };
    let req = format!(
        "CONNECT {authority} HTTP/1.1\r\nHost: {authority}\r\nProxy-Connection: Keep-Alive\r\n\r\n"
    );
    stream
        .write_all(req.as_bytes())
        .and_then(|_| stream.flush())
        .map_err(|e| format!("发送代理 CONNECT 请求失败: {e}"))?;

    let status_line = read_single_line(&mut stream, 8192)
        .map_err(|e| format!("读取代理响应失败: {e}"))?;
    if status_line.is_empty() {
        return Err("代理服务器提前关闭连接".to_string());
    }
    let status_text = String::from_utf8_lossy(&status_line).trim().to_string();
    let code_ok = status_text
        .split_whitespace()
        .nth(1)
        .map(|code| code == "200")
        .unwrap_or(false);
    if !code_ok {
        return Err(format!("代理隧道建立失败: {status_text}"));
    }

    for _ in 0..64 {
        let line = read_single_line(&mut stream, 8192)
            .map_err(|e| format!("读取代理响应头失败: {e}"))?;
        if line.is_empty() || line == b"\r\n" || line == b"\n" {
            return Ok(stream);
        }
    }
    Err("代理响应头过长".to_string())
}

fn open_imap_client(
    acc: &StoredAccount,
    stream: TcpStream,
    tls: &TlsConnector,
    filter_id: &Arc<AtomicBool>,
) -> Result<Client<ImapStream<TlsStream<TcpStream>>>, String> {
    let host = acc.imap_host.trim();
    let _ = stream.set_read_timeout(Some(OP_TIMEOUT));
    let _ = stream.set_write_timeout(Some(OP_TIMEOUT));

    if acc.imap_security.eq_ignore_ascii_case("starttls") {
        let tls_stream = upgrade_starttls(stream, host, tls)?;
        Ok(imap::Client::new(ImapStream::new(
            tls_stream,
            filter_id.clone(),
        )))
    } else {
        let tls_stream = tls
            .connect(host, stream)
            .map_err(|e| format!("IMAP TLS 握手失败: {e}"))?;
        let mut tls_client = imap::Client::new(ImapStream::new(tls_stream, filter_id.clone()));
        tls_client
            .read_greeting()
            .map_err(|e| format!("读取 IMAP 欢迎消息失败: {e}"))?;
        Ok(tls_client)
    }
}

fn connect_imap(acc: &StoredAccount, auth: &MailAuth) -> Result<ImapSession, String> {
    let host = acc.imap_host.trim();
    if host.is_empty() || acc.imap_port == 0 {
        return Err("IMAP 服务器或端口无效".to_string());
    }
    let tls = build_tls_connector()?;
    let filter_id = Arc::new(AtomicBool::new(false));

    let direct_res = connect_tcp_direct(host, acc.imap_port, CONNECT_ATTEMPT_TIMEOUT)
        .map_err(|e| format!("连接 IMAP 服务器失败: {e}"))
        .and_then(|stream| open_imap_client(acc, stream, &tls, &filter_id));

    let client = match direct_res {
        Ok(c) => c,
        Err(direct_err) => {
            if let Some((proxy_host, proxy_port)) = resolve_system_http_proxy(host) {
                match connect_via_http_proxy(&proxy_host, proxy_port, host, acc.imap_port, OP_TIMEOUT)
                    .and_then(|stream| open_imap_client(acc, stream, &tls, &filter_id))
                {
                    Ok(c) => c,
                    Err(proxy_err) => {
                        return Err(format!("{direct_err}（代理回退失败: {proxy_err}）"));
                    }
                }
            } else {
                return Err(direct_err);
            }
        }
    };

    let mut session = match auth {
        MailAuth::Password(password) => client
            .login(acc.login_user(), password)
            .map_err(|(e, _)| format!("IMAP 登录失败: {e}"))?,
        MailAuth::Xoauth2(access_token) => {
            let authenticator = XOAuth2Auth {
                user: acc.login_user().to_string(),
                access_token: access_token.clone(),
            };
            client
                .authenticate("XOAUTH2", &authenticator)
                .map_err(|(e, _)| format!("IMAP OAuth 登录失败: {e}"))?
        }
    };

    // Send RFC 2971 ID only on NetEase hosts that require it before SELECT INBOX
    if needs_imap_id(host) {
        send_imap_id(&mut session, &filter_id);
    }

    Ok(session)
}

fn connect_imap_for_account(account_id: Option<&str>, acc: &StoredAccount) -> Result<ImapSession, String> {
    let auth = resolve_mail_auth(account_id, acc, false)?;
    match connect_imap(acc, &auth) {
        Ok(sess) => Ok(sess),
        Err(err) if matches!(auth, MailAuth::Xoauth2(_)) && err.contains("IMAP OAuth 登录失败") => {
            let refreshed = resolve_mail_auth(account_id, acc, true)?;
            connect_imap(acc, &refreshed)
        }
        Err(err) => Err(err),
    }
}

fn imap_mbase64_val(b: u8) -> Option<u8> {
    match b {
        b'A'..=b'Z' => Some(b - b'A'),
        b'a'..=b'z' => Some(b - b'a' + 26),
        b'0'..=b'9' => Some(b - b'0' + 52),
        b'+' => Some(62),
        b',' => Some(63),
        _ => None,
    }
}

/// Decodes IMAP modified UTF-7 mailbox names (RFC 3501 §5.1.3).
fn decode_imap_utf7(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'&' {
            if i + 1 < bytes.len() && bytes[i + 1] == b'-' {
                out.push('&');
                i += 2;
                continue;
            }
            let start = i + 1;
            let mut end = start;
            while end < bytes.len() && bytes[end] != b'-' {
                end += 1;
            }
            if end < bytes.len() && end > start {
                let mut acc = 0u32;
                let mut bits = 0u32;
                let mut decoded_bytes = Vec::new();
                let mut valid = true;
                for &b in &bytes[start..end] {
                    if let Some(v) = imap_mbase64_val(b) {
                        acc = (acc << 6) | (v as u32);
                        bits += 6;
                        if bits >= 8 {
                            bits -= 8;
                            decoded_bytes.push(((acc >> bits) & 0xff) as u8);
                        }
                    } else {
                        valid = false;
                        break;
                    }
                }
                if valid && decoded_bytes.len() >= 2 {
                    let utf16: Vec<u16> = decoded_bytes
                        .chunks_exact(2)
                        .map(|c| u16::from_be_bytes([c[0], c[1]]))
                        .collect();
                    out.push_str(&String::from_utf16_lossy(&utf16));
                    i = end + 1;
                    continue;
                }
            }
            out.push('&');
            i += 1;
        } else {
            let ch = input[i..].chars().next().unwrap_or('?');
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

fn classify_mailbox(
    raw_name: &str,
    decoded_name: &str,
    attrs: &[imap::types::NameAttribute<'_>],
) -> (&'static str, String, u8) {
    for attr in attrs {
        if let imap::types::NameAttribute::Custom(s) = attr {
            let low = s.to_ascii_lowercase();
            if low == "\\sent" {
                return ("sent", "已发送".to_string(), 1);
            }
            if low == "\\drafts" {
                return ("drafts", "草稿箱".to_string(), 2);
            }
            if low == "\\junk" {
                return ("junk", "垃圾邮件".to_string(), 3);
            }
            if low == "\\trash" {
                return ("trash", "已删除".to_string(), 4);
            }
            if low == "\\archive" {
                return ("archive", "归档".to_string(), 5);
            }
            if low == "\\all" {
                return ("archive", "全部邮件".to_string(), 5);
            }
        }
    }

    let raw_low = raw_name.trim().to_ascii_lowercase();
    let dec_low = decoded_name.trim().to_lowercase();
    if raw_low == "inbox" || dec_low == "收件箱" {
        return ("inbox", "收件箱".to_string(), 0);
    }
    if matches!(
        raw_low.as_str(),
        "sent" | "sent messages" | "sent items" | "[gmail]/sent mail"
    ) || dec_low == "已发送"
        || dec_low == "已发送邮件"
    {
        return ("sent", "已发送".to_string(), 1);
    }
    if matches!(raw_low.as_str(), "drafts" | "[gmail]/drafts")
        || dec_low == "草稿箱"
        || dec_low == "草稿"
    {
        return ("drafts", "草稿箱".to_string(), 2);
    }
    if matches!(
        raw_low.as_str(),
        "junk" | "spam" | "junk e-mail" | "junk email" | "[gmail]/spam"
    ) || dec_low == "垃圾邮件"
    {
        return ("junk", "垃圾邮件".to_string(), 3);
    }
    if matches!(
        raw_low.as_str(),
        "trash" | "deleted messages" | "deleted items" | "deleted" | "[gmail]/trash"
    ) || dec_low == "已删除"
        || dec_low == "已删除邮件"
        || dec_low == "垃圾箱"
    {
        return ("trash", "已删除".to_string(), 4);
    }
    if raw_low == "archive" || raw_low == "[gmail]/all mail" || dec_low == "归档" {
        return ("archive", "归档".to_string(), 5);
    }
    if raw_low == "[gmail]/starred" {
        return ("custom", "已加星标".to_string(), 6);
    }
    if raw_low == "[gmail]/important" {
        return ("custom", "重要邮件".to_string(), 6);
    }

    let mut clean = decoded_name.trim().to_string();
    for prefix in [
        "Other Folders/",
        "other folders/",
        "其他文件夹/",
        "[Gmail]/",
        "[gmail]/",
    ] {
        if let Some(rest) = clean.strip_prefix(prefix) {
            if !rest.is_empty() {
                clean = rest.to_string();
                break;
            }
        }
    }
    ("custom", clean, 6)
}

fn list_folders_with_session(
    session: &mut ImapSession,
    inbox_unread: Option<u32>,
) -> Result<Vec<MailFolder>, String> {
    let names = session
        .list(None, Some("*"))
        .map_err(|e| format!("获取邮箱分区失败: {e}"))?;
    let mut seen = std::collections::HashSet::new();
    let mut items: Vec<(u8, MailFolder)> = Vec::new();
    let mut has_inbox = false;

    for n in names.iter() {
        let is_noselect = n
            .attributes()
            .iter()
            .any(|a| matches!(a, imap::types::NameAttribute::NoSelect));
        if is_noselect {
            continue;
        }
        let raw = n.name().to_string();
        if raw.trim().is_empty() || !seen.insert(raw.clone()) {
            continue;
        }
        let decoded = decode_imap_utf7(&raw);
        let (role, display_name, rank) = classify_mailbox(&raw, &decoded, n.attributes());
        if role == "inbox" {
            has_inbox = true;
        }
        items.push((
            rank,
            MailFolder {
                name: raw,
                display_name,
                role: role.to_string(),
                selectable: true,
                unread: if role == "inbox" { inbox_unread } else { None },
            },
        ));
    }

    if !has_inbox {
        items.push((
            0,
            MailFolder {
                name: "INBOX".to_string(),
                display_name: "收件箱".to_string(),
                role: "inbox".to_string(),
                selectable: true,
                unread: inbox_unread,
            },
        ));
    }

    items.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.display_name.cmp(&b.1.display_name)));
    Ok(items.into_iter().map(|(_, f)| f).collect())
}

fn fetch_inbox_with_session(
    session: &mut ImapSession,
    mailbox: &str,
) -> Result<(u32, Vec<MailSummary>), String> {
    let mb = if mailbox.trim().is_empty() {
        "INBOX"
    } else {
        mailbox.trim()
    };
    let box_info = session
        .select(mb)
        .map_err(|e| format!("打开分区失败: {e}"))?;

    let unread = session
        .uid_search("UNSEEN")
        .map(|s| s.len() as u32)
        .unwrap_or(0);

    let exists = box_info.exists;
    if exists == 0 {
        return Ok((unread, Vec::new()));
    }

    let start = exists.saturating_sub((MAX_INBOX_MESSAGES as u32).saturating_sub(1)).max(1);
    let seq_range = format!("{start}:{exists}");
    let fetches = session
        .fetch(
            seq_range,
            "(UID FLAGS BODY.PEEK[HEADER] BODY.PEEK[TEXT]<0.4096>)",
        )
        .map_err(|e| format!("拉取邮件列表失败: {e}"))?;

    let mut messages = Vec::with_capacity(fetches.len());
    for fetch in fetches.iter() {
        let Some(uid) = fetch.uid else {
            continue;
        };
        let seen = fetch
            .flags()
            .iter()
            .any(|f| matches!(f, imap::types::Flag::Seen));
        let flagged = fetch
            .flags()
            .iter()
            .any(|f| matches!(f, imap::types::Flag::Flagged));
        let header_bytes = fetch.header().unwrap_or(&[]);
        let text_bytes = fetch.text().unwrap_or(&[]);
        let mut summary = parse_summary(uid, seen, header_bytes, text_bytes);
        summary.flagged = flagged;
        summary.mailbox = mb.to_string();
        messages.push(summary);
    }
    messages.sort_by(|a, b| b.uid.cmp(&a.uid));
    Ok((unread, messages))
}

fn fetch_detail_with_session(
    session: &mut ImapSession,
    mailbox: &str,
    uid: u32,
) -> Result<MailDetail, String> {
    let mb = if mailbox.trim().is_empty() {
        "INBOX"
    } else {
        mailbox.trim()
    };
    session
        .select(mb)
        .map_err(|e| format!("打开分区失败: {e}"))?;
    let fetches = session
        .uid_fetch(uid.to_string(), "(UID FLAGS BODY.PEEK[])")
        .map_err(|e| format!("读取邮件失败: {e}"))?;
    let Some(fetch) = fetches.iter().next() else {
        return Err("邮件不存在或已被删除".to_string());
    };
    let flagged = fetch
        .flags()
        .iter()
        .any(|f| matches!(f, imap::types::Flag::Flagged));
    let raw = fetch.body().unwrap_or(&[]);
    let mut detail = parse_detail(uid, true, raw);
    detail.flagged = flagged;
    detail.mailbox = mb.to_string();
    let _ = session.uid_store(uid.to_string(), "+FLAGS.SILENT (\\Seen)");
    Ok(detail)
}

fn mark_seen_with_session(
    session: &mut ImapSession,
    mailbox: &str,
    uid: u32,
    seen: bool,
) -> Result<(), String> {
    let mb = if mailbox.trim().is_empty() {
        "INBOX"
    } else {
        mailbox.trim()
    };
    session
        .select(mb)
        .map_err(|e| format!("打开分区失败: {e}"))?;
    let flag_cmd = if seen {
        "+FLAGS.SILENT (\\Seen)"
    } else {
        "-FLAGS.SILENT (\\Seen)"
    };
    session
        .uid_store(uid.to_string(), flag_cmd)
        .map_err(|e| format!("更新已读状态失败: {e}"))?;
    Ok(())
}

// ---------------- SMTP Client ----------------

/// Ephemeral loopback TCP bridge so `lettre::SmtpTransport` can connect over a Windows
/// system HTTP CONNECT tunnel while still verifying the real SMTP host's TLS certificate.
struct LocalProxyBridge {
    port: u16,
    stop: Arc<AtomicBool>,
}

impl LocalProxyBridge {
    fn start(
        first_upstream: TcpStream,
        proxy_host: String,
        proxy_port: u16,
        target_host: String,
        target_port: u16,
    ) -> Result<Self, String> {
        let listener = TcpListener::bind(("127.0.0.1", 0))
            .map_err(|e| format!("创建本地代理桥接失败: {e}"))?;
        let port = listener
            .local_addr()
            .map_err(|e| format!("获取本地桥接端口失败: {e}"))?
            .port();
        let stop = Arc::new(AtomicBool::new(false));
        let stop_flag = stop.clone();

        std::thread::spawn(move || {
            let mut preopened = Some(first_upstream);
            while !stop_flag.load(Ordering::SeqCst) {
                let Ok((local, _)) = listener.accept() else {
                    break;
                };
                if stop_flag.load(Ordering::SeqCst) {
                    break;
                }
                let upstream = match preopened.take() {
                    Some(s) => s,
                    None => match connect_via_http_proxy(
                        &proxy_host,
                        proxy_port,
                        &target_host,
                        target_port,
                        SMTP_TIMEOUT,
                    ) {
                        Ok(s) => s,
                        Err(_) => continue,
                    },
                };
                let _ = local.set_read_timeout(Some(SMTP_TIMEOUT));
                let _ = local.set_write_timeout(Some(SMTP_TIMEOUT));
                let _ = upstream.set_read_timeout(Some(SMTP_TIMEOUT));
                let _ = upstream.set_write_timeout(Some(SMTP_TIMEOUT));

                let Ok(mut local_r) = local.try_clone() else {
                    continue;
                };
                let Ok(mut remote_w) = upstream.try_clone() else {
                    continue;
                };
                let mut local_w = local;
                let mut remote_r = upstream;

                std::thread::spawn(move || {
                    let _ = io::copy(&mut local_r, &mut remote_w);
                    let _ = remote_w.shutdown(Shutdown::Write);
                });
                std::thread::spawn(move || {
                    let _ = io::copy(&mut remote_r, &mut local_w);
                    let _ = local_w.shutdown(Shutdown::Write);
                });
            }
        });

        Ok(Self { port, stop })
    }

    fn port(&self) -> u16 {
        self.port
    }
}

impl Drop for LocalProxyBridge {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        let addr = SocketAddr::from(([127, 0, 0, 1], self.port));
        let _ = TcpStream::connect_timeout(&addr, Duration::from_millis(200));
    }
}

fn build_smtp_transport_for_endpoint(
    tls_domain: &str,
    connect_host: &str,
    port: u16,
    security: &str,
    creds: Credentials,
    use_xoauth2: bool,
) -> Result<SmtpTransport, String> {
    let tls_params = TlsParameters::new(tls_domain.to_string())
        .map_err(|e| format!("SMTP TLS 配置失败: {e}"))?;
    let tls = if security.eq_ignore_ascii_case("starttls") {
        Tls::Required(tls_params)
    } else {
        Tls::Wrapper(tls_params)
    };
    let mut builder = SmtpTransport::builder_dangerous(connect_host)
        .port(port)
        .tls(tls)
        .hello_name(ClientId::Domain("localhost".to_string()))
        .credentials(creds)
        .timeout(Some(SMTP_TIMEOUT));
    if use_xoauth2 {
        builder = builder.authentication(vec![Mechanism::Xoauth2]);
    }
    Ok(builder.build())
}

fn is_smtp_network_error(err: &lettre::transport::smtp::Error) -> bool {
    !err.is_permanent() && !err.is_transient() && !err.is_client()
}

fn with_smtp_transport<T, F>(
    acc: &StoredAccount,
    auth: &MailAuth,
    op_label: &str,
    mut f: F,
) -> Result<T, String>
where
    F: FnMut(&SmtpTransport) -> Result<T, lettre::transport::smtp::Error>,
{
    let host = acc.smtp_host.trim();
    if host.is_empty() || acc.smtp_port == 0 {
        return Err("SMTP 服务器或端口无效".to_string());
    }
    let (secret, use_xoauth2) = match auth {
        MailAuth::Password(p) => (p.as_str(), false),
        MailAuth::Xoauth2(t) => (t.as_str(), true),
    };
    let creds = Credentials::new(acc.login_user().to_string(), secret.to_string());

    let direct_err = match connect_tcp_direct(host, acc.smtp_port, CONNECT_ATTEMPT_TIMEOUT) {
        Ok(probe) => {
            let connect_host = probe
                .peer_addr()
                .map(|a| a.ip().to_string())
                .unwrap_or_else(|_| host.to_string());
            drop(probe);
            let transport = build_smtp_transport_for_endpoint(
                host,
                &connect_host,
                acc.smtp_port,
                &acc.smtp_security,
                creds.clone(),
                use_xoauth2,
            )?;
            match f(&transport) {
                Ok(val) => return Ok(val),
                Err(e) if !is_smtp_network_error(&e) => {
                    return Err(format!("{op_label}: {e}"));
                }
                Err(e) => format!("{op_label}: {e}"),
            }
        }
        Err(e) => format!("连接 SMTP 服务器失败: {e}"),
    };

    if let Some((proxy_host, proxy_port)) = resolve_system_http_proxy(host) {
        let proxy_stream =
            connect_via_http_proxy(&proxy_host, proxy_port, host, acc.smtp_port, SMTP_TIMEOUT)
                .map_err(|proxy_err| format!("{direct_err}（代理回退失败: {proxy_err}）"))?;
        let bridge = LocalProxyBridge::start(
            proxy_stream,
            proxy_host,
            proxy_port,
            host.to_string(),
            acc.smtp_port,
        )?;
        let transport = build_smtp_transport_for_endpoint(
            host,
            "127.0.0.1",
            bridge.port(),
            &acc.smtp_security,
            creds,
            use_xoauth2,
        )?;
        return f(&transport).map_err(|e| format!("{op_label}: {e}"));
    }

    Err(direct_err)
}

fn with_smtp_for_account<T, F>(
    account_id: Option<&str>,
    acc: &StoredAccount,
    op_label: &str,
    mut f: F,
) -> Result<T, String>
where
    F: FnMut(&SmtpTransport) -> Result<T, lettre::transport::smtp::Error>,
{
    let auth = resolve_mail_auth(account_id, acc, false)?;
    match with_smtp_transport(acc, &auth, op_label, &mut f) {
        Ok(val) => Ok(val),
        Err(_err) if matches!(auth, MailAuth::Xoauth2(_)) => {
            let refreshed = resolve_mail_auth(account_id, acc, true)?;
            with_smtp_transport(acc, &refreshed, op_label, &mut f)
        }
        Err(err) => Err(err),
    }
}

fn parse_mailbox_str(raw: &str) -> Result<Mailbox, String> {
    let trimmed = raw.trim();
    if let (Some(lt), Some(gt)) = (trimmed.rfind('<'), trimmed.rfind('>')) {
        if gt > lt {
            let addr_str = trimmed[lt + 1..gt].trim();
            let name_raw = trimmed[..lt].trim().trim_matches('"').trim();
            let addr: Address = addr_str
                .parse()
                .map_err(|e| format!("邮箱地址无效 ({addr_str}): {e}"))?;
            let name = (!name_raw.is_empty()).then(|| name_raw.to_string());
            return Ok(Mailbox::new(name, addr));
        }
    }
    let addr: Address = trimmed
        .parse()
        .map_err(|e| format!("邮箱地址无效 ({trimmed}): {e}"))?;
    Ok(Mailbox::new(None, addr))
}

fn ascii_message_id_domain(email: &str) -> &str {
    if let Some((_, domain)) = email.trim().rsplit_once('@') {
        if !domain.is_empty() && domain.is_ascii() && !domain.contains(' ') {
            return domain;
        }
    }
    "aura.local"
}

fn ensure_angle_brackets(id: &str) -> String {
    let t = id.trim();
    if t.starts_with('<') && t.ends_with('>') {
        t.to_string()
    } else {
        format!("<{}>", t.trim_matches(|c| c == '<' || c == '>'))
    }
}

fn build_outgoing_message(acc: &StoredAccount, input: &SendMailInput) -> Result<Message, String> {
    let from_addr: Address = acc
        .email
        .trim()
        .parse()
        .map_err(|e| format!("发件人地址无效: {e}"))?;
    let from_name = (!acc.sender_name.trim().is_empty()).then(|| acc.sender_name.trim().to_string());
    let from_mb = Mailbox::new(from_name, from_addr);

    let msg_id = format!(
        "<{}@{}>",
        uuid::Uuid::new_v4(),
        ascii_message_id_domain(&acc.email)
    );

    let mut builder = Message::builder()
        .message_id(Some(msg_id))
        .from(from_mb)
        .subject(input.subject.trim());

    let mut recipient_count = 0usize;
    for raw_to in input.to.split([',', ';']) {
        let addr = raw_to.trim();
        if addr.is_empty() {
            continue;
        }
        let mb = parse_mailbox_str(addr)
            .map_err(|e| format!("收件人地址无效 ({addr}): {e}"))?;
        builder = builder.to(mb);
        recipient_count += 1;
    }
    if recipient_count == 0 {
        return Err("请填写至少一个收件人".to_string());
    }
    if let Some(reply_id) = input.in_reply_to.as_deref().filter(|s| !s.trim().is_empty()) {
        let wrapped = ensure_angle_brackets(reply_id);
        builder = builder
            .header(header::InReplyTo::from(wrapped.clone()))
            .header(header::References::from(wrapped));
    }

    builder
        .singlepart(SinglePart::plain(input.body.clone()))
        .map_err(|e| format!("构建邮件失败: {e}"))
}

fn smtp_send(account_id: Option<&str>, acc: &StoredAccount, input: &SendMailInput) -> Result<(), String> {
    let email = build_outgoing_message(acc, input)?;
    with_smtp_for_account(account_id, acc, "SMTP 发送失败", |t| t.send(&email))?;
    Ok(())
}

// ---------------- Manager & Real-Time IDLE Watcher ----------------

struct MailState {
    data_dir: PathBuf,
    app: AppHandle,
    accounts: HashMap<String, StoredAccount>,
    snapshots: HashMap<String, MailInboxSnapshot>,
    folders: HashMap<String, Vec<MailFolder>>,
    generations: HashMap<String, Arc<AtomicU64>>,
    oauth_tokens: HashMap<String, (String, Instant)>,
}

impl MailState {
    fn accounts_path(&self) -> PathBuf {
        self.data_dir.join(MAIL_ACCOUNTS_FILE)
    }

    fn save_accounts(&self) -> Result<(), String> {
        let path = self.accounts_path();
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let json = serde_json::to_string_pretty(&self.accounts).map_err(|e| e.to_string())?;
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, json).map_err(|e| e.to_string())?;
        fs::rename(&tmp, &path).map_err(|e| e.to_string())
    }

    fn next_generation(&mut self, account_id: &str) -> (Arc<AtomicU64>, u64) {
        let counter = self
            .generations
            .entry(account_id.to_string())
            .or_insert_with(|| Arc::new(AtomicU64::new(0)))
            .clone();
        let next = counter.fetch_add(1, Ordering::SeqCst) + 1;
        (counter, next)
    }
}

static MAIL_STATE: OnceLock<Mutex<MailState>> = OnceLock::new();

fn load_accounts_from_disk(data_dir: &Path) -> HashMap<String, StoredAccount> {
    let path = data_dir.join(MAIL_ACCOUNTS_FILE);
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn init(app: AppHandle, data_dir: PathBuf) {
    let accounts = load_accounts_from_disk(&data_dir);
    let ids: Vec<String> = accounts.keys().cloned().collect();
    let mut snapshots = HashMap::new();
    for (id, acc) in &accounts {
        snapshots.insert(
            id.clone(),
            MailInboxSnapshot {
                account_id: id.clone(),
                configured: true,
                email: acc.email.clone(),
                ..Default::default()
            },
        );
    }
    let _ = MAIL_STATE.set(Mutex::new(MailState {
        data_dir,
        app,
        accounts,
        snapshots,
        folders: HashMap::new(),
        generations: HashMap::new(),
        oauth_tokens: HashMap::new(),
    }));
    for id in ids {
        spawn_watcher(id);
    }
}

pub fn set_data_dir(new_dir: PathBuf) {
    let Some(lock) = MAIL_STATE.get() else {
        return;
    };
    let (app, unified, ids) = {
        let Ok(mut state) = lock.lock() else {
            return;
        };
        if crate::storage::paths_equal(&state.data_dir, &new_dir) {
            return;
        }
        state.data_dir = new_dir.clone();
        // Bump generations to stop watchers from the previous directory.
        for counter in state.generations.values() {
            counter.fetch_add(1, Ordering::SeqCst);
        }
        let accounts = load_accounts_from_disk(&new_dir);
        let ids: Vec<String> = accounts.keys().cloned().collect();
        let mut snapshots = HashMap::new();
        for (id, acc) in &accounts {
            snapshots.insert(
                id.clone(),
                MailInboxSnapshot {
                    account_id: id.clone(),
                    configured: true,
                    email: acc.email.clone(),
                    ..Default::default()
                },
            );
        }
        state.accounts = accounts;
        state.snapshots = snapshots;
        state.folders.clear();
        state.oauth_tokens.clear();
        let u = build_unified_snapshot_from(&state.accounts, &state.snapshots);
        (state.app.clone(), u, ids)
    };
    let _ = app.emit("mail-accounts-changed", ());
    let _ = app.emit("mail-updated", unified);
    for id in ids {
        spawn_watcher(id);
    }
}

fn attach_account_meta(account_id: &str, acc: &StoredAccount, messages: &mut [MailSummary]) {
    let label = acc.short_label();
    let color = if acc.color.is_empty() {
        ACCOUNT_COLORS[0].to_string()
    } else {
        acc.color.clone()
    };
    for m in messages {
        m.account_id = account_id.to_string();
        m.account_label = label.clone();
        m.account_color = color.clone();
    }
}

fn build_unified_snapshot_from(
    accounts: &HashMap<String, StoredAccount>,
    snapshots: &HashMap<String, MailInboxSnapshot>,
) -> MailInboxSnapshot {
    if accounts.is_empty() {
        return MailInboxSnapshot {
            account_id: UNIFIED_ACCOUNT_ID.to_string(),
            configured: false,
            email: "全部收件箱".to_string(),
            ..Default::default()
        };
    }
    let mut unread = 0u32;
    let mut realtime = false;
    let mut last_sync_ts = 0i64;
    let mut messages = Vec::new();
    let mut first_error = None;

    for (id, acc) in accounts {
        if let Some(snap) = snapshots.get(id) {
            unread = unread.saturating_add(snap.unread);
            realtime |= snap.realtime;
            last_sync_ts = last_sync_ts.max(snap.last_sync_ts);
            if first_error.is_none() && snap.error.is_some() {
                first_error = snap.error.clone();
            }
            let label = acc.short_label();
            let color = if acc.color.is_empty() {
                ACCOUNT_COLORS[0].to_string()
            } else {
                acc.color.clone()
            };
            for m in &snap.messages {
                let mut cloned = m.clone();
                if cloned.account_id.is_empty() {
                    cloned.account_id = id.clone();
                }
                if cloned.account_label.is_empty() {
                    cloned.account_label = label.clone();
                }
                if cloned.account_color.is_empty() {
                    cloned.account_color = color.clone();
                }
                messages.push(cloned);
            }
        }
    }

    messages.sort_by(|a, b| b.date_ts.cmp(&a.date_ts).then_with(|| b.uid.cmp(&a.uid)));
    messages.truncate(MAX_UNIFIED_MESSAGES);

    let email = if accounts.len() == 1 {
        accounts.values().next().map(|a| a.email.clone()).unwrap_or_default()
    } else {
        format!("全部收件箱 ({})", accounts.len())
    };

    MailInboxSnapshot {
        account_id: UNIFIED_ACCOUNT_ID.to_string(),
        configured: true,
        email,
        unread,
        messages,
        last_sync_ts,
        realtime,
        error: if realtime { None } else { first_error },
    }
}

fn emit_snapshot(mut snap: MailInboxSnapshot) {
    let (app, unified) = {
        let Some(lock) = MAIL_STATE.get() else {
            return;
        };
        let Ok(mut state) = lock.lock() else {
            return;
        };
        if snap.account_id == UNIFIED_ACCOUNT_ID {
            (state.app.clone(), None)
        } else {
            if let Some(acc) = state.accounts.get(&snap.account_id) {
                attach_account_meta(&snap.account_id, acc, &mut snap.messages);
            }
            state.snapshots.insert(snap.account_id.clone(), snap.clone());
            let u = build_unified_snapshot_from(&state.accounts, &state.snapshots);
            (state.app.clone(), Some(u))
        }
    };
    let _ = app.emit("mail-updated", snap);
    if let Some(u) = unified {
        let _ = app.emit("mail-updated", u);
    }
}

fn emit_accounts_changed() {
    let Some(lock) = MAIL_STATE.get() else {
        return;
    };
    let app = lock.lock().ok().map(|s| s.app.clone());
    if let Some(app) = app {
        let _ = app.emit("mail-accounts-changed", ());
    }
}

fn is_active_generation(counter: &AtomicU64, gen: u64) -> bool {
    counter.load(Ordering::SeqCst) == gen
}

fn update_realtime_flag(account_id: &str, realtime: bool, error: Option<String>) {
    let snap = {
        let Some(lock) = MAIL_STATE.get() else {
            return;
        };
        let Ok(mut state) = lock.lock() else {
            return;
        };
        let configured = state.accounts.contains_key(account_id);
        let email = state
            .accounts
            .get(account_id)
            .map(|a| a.email.clone())
            .unwrap_or_default();
        let entry = state
            .snapshots
            .entry(account_id.to_string())
            .or_insert_with(|| MailInboxSnapshot {
                account_id: account_id.to_string(),
                configured,
                email,
                ..Default::default()
            });
        if entry.realtime == realtime && entry.error == error {
            return;
        }
        entry.realtime = realtime;
        entry.error = error;
        entry.clone()
    };
    emit_snapshot(snap);
}

fn notify_new_messages(new_msgs: &[MailSummary]) {
    if new_msgs.is_empty() {
        return;
    }
    if new_msgs.len() > 2 {
        crate::inbox::push("mail",&format!("收到 {} 封新邮件",new_msgs.len()),&new_msgs[0].subject);
        let latest = &new_msgs[0];
        let _ = send_windows_toast(
            &format!("收到 {} 封新邮件", new_msgs.len()),
            &latest.from_name,
            &latest.subject,
        );
    } else {
        for msg in new_msgs.iter().rev() {
            crate::inbox::push("mail",&msg.subject,&msg.from_name);
            let _ = send_windows_toast(&msg.from_name, &msg.subject, &msg.snippet);
        }
    }
}

fn spawn_watcher(account_id: String) {
    let (acc, counter, gen) = {
        let Some(lock) = MAIL_STATE.get() else {
            return;
        };
        let Ok(mut state) = lock.lock() else {
            return;
        };
        let Some(acc) = state.accounts.get(&account_id).cloned() else {
            return;
        };
        let (counter, gen) = state.next_generation(&account_id);
        (acc, counter, gen)
    };

    std::thread::spawn(move || {
        let mut last_seen_uid: Option<u32> = None;
        let mut backoff = Duration::from_secs(5);

        while is_active_generation(&counter, gen) {
            let mut session = match connect_imap_for_account(Some(&account_id), &acc) {
                Ok(s) => {
                    backoff = Duration::from_secs(5);
                    s
                }
                Err(err) => {
                    update_realtime_flag(&account_id, false, Some(err));
                    sleep_cancellable(&counter, gen, backoff);
                    backoff = (backoff * 2).min(Duration::from_secs(60));
                    continue;
                }
            };

            let supports_idle = session
                .capabilities()
                .map(|c| c.has_str("IDLE"))
                .unwrap_or(false);

            match fetch_inbox_with_session(&mut session, &acc.mailbox) {
                Ok((unread, mut messages)) => {
                    attach_account_meta(&account_id, &acc, &mut messages);
                    let max_uid = messages.iter().map(|m| m.uid).max().unwrap_or(0);
                    if let Some(prev) = last_seen_uid {
                        let new_unseen: Vec<MailSummary> = messages
                            .iter()
                            .filter(|m| m.uid > prev && !m.seen)
                            .cloned()
                            .collect();
                        if !new_unseen.is_empty() && acc.notify {
                            notify_new_messages(&new_unseen);
                        }
                    }
                    last_seen_uid = Some(last_seen_uid.unwrap_or(0).max(max_uid));
                    emit_snapshot(MailInboxSnapshot {
                        account_id: account_id.clone(),
                        configured: true,
                        email: acc.email.clone(),
                        unread,
                        messages,
                        last_sync_ts: now_ts(),
                        realtime: supports_idle,
                        error: None,
                    });
                }
                Err(err) => {
                    update_realtime_flag(&account_id, false, Some(err));
                    let _ = session.logout();
                    sleep_cancellable(&counter, gen, backoff);
                    backoff = (backoff * 2).min(Duration::from_secs(60));
                    continue;
                }
            }

            if !supports_idle {
                let _ = session.logout();
                sleep_cancellable(&counter, gen, POLL_FALLBACK);
                continue;
            }

            // RFC 2177 IDLE loop
            while is_active_generation(&counter, gen) {
                let idle_res = match session.idle() {
                    Ok(mut handle) => {
                        handle.set_keepalive(IDLE_TIMEOUT);
                        handle.wait_with_timeout(IDLE_TIMEOUT).map(|_| ())
                    }
                    Err(e) => Err(e),
                };

                if !is_active_generation(&counter, gen) {
                    let _ = session.logout();
                    return;
                }
                if idle_res.is_err() {
                    update_realtime_flag(&account_id, false, Some("实时连接已断开，正在重连".into()));
                    break;
                }

                match fetch_inbox_with_session(&mut session, &acc.mailbox) {
                    Ok((unread, mut messages)) => {
                        attach_account_meta(&account_id, &acc, &mut messages);
                        let max_uid = messages.iter().map(|m| m.uid).max().unwrap_or(0);
                        if let Some(prev) = last_seen_uid {
                            let new_unseen: Vec<MailSummary> = messages
                                .iter()
                                .filter(|m| m.uid > prev && !m.seen)
                                .cloned()
                                .collect();
                            if !new_unseen.is_empty() && acc.notify {
                                notify_new_messages(&new_unseen);
                            }
                        }
                        last_seen_uid = Some(last_seen_uid.unwrap_or(0).max(max_uid));
                        emit_snapshot(MailInboxSnapshot {
                            account_id: account_id.clone(),
                            configured: true,
                            email: acc.email.clone(),
                            unread,
                            messages,
                            last_sync_ts: now_ts(),
                            realtime: true,
                            error: None,
                        });
                    }
                    Err(err) => {
                        update_realtime_flag(&account_id, false, Some(err));
                        break;
                    }
                }
            }
            let _ = session.logout();
            if is_active_generation(&counter, gen) {
                sleep_cancellable(&counter, gen, Duration::from_secs(5));
            }
        }
    });
}

fn sleep_cancellable(counter: &AtomicU64, gen: u64, total: Duration) {
    let step = Duration::from_millis(250);
    let mut elapsed = Duration::ZERO;
    while elapsed < total && is_active_generation(counter, gen) {
        std::thread::sleep(step.min(total - elapsed));
        elapsed += step;
    }
}

fn get_account(account_id: &str) -> Result<StoredAccount, String> {
    let lock = MAIL_STATE.get().ok_or("邮箱服务未初始化")?;
    let state = lock.lock().map_err(|_| "邮箱状态锁定失败")?;
    state
        .accounts
        .get(account_id)
        .cloned()
        .ok_or_else(|| "尚未配置邮箱账号".to_string())
}

fn current_mail_data_dir() -> Result<PathBuf, String> {
    let lock = MAIL_STATE.get().ok_or("邮箱服务未初始化")?;
    let state = lock.lock().map_err(|_| "邮箱状态锁定失败")?;
    Ok(state.data_dir.clone())
}

fn resolve_mail_auth(
    account_id: Option<&str>,
    acc: &StoredAccount,
    force_refresh: bool,
) -> Result<MailAuth, String> {
    if !acc.uses_google_oauth() {
        if acc.password_dpapi_hex.is_empty() {
            return Err("尚未配置邮箱授权码或密码".to_string());
        }
        let password = dpapi_unprotect(&acc.password_dpapi_hex)?;
        return Ok(MailAuth::Password(password));
    }

    if !force_refresh {
        if let (Some(id), Some(lock)) = (account_id, MAIL_STATE.get()) {
            if let Ok(state) = lock.lock() {
                if let Some((tok, expires_at)) = state.oauth_tokens.get(id) {
                    if *expires_at > Instant::now() + Duration::from_secs(120) {
                        return Ok(MailAuth::Xoauth2(tok.clone()));
                    }
                }
            }
        }
    }

    let refresh_plain = dpapi_unprotect(&acc.oauth_refresh_dpapi_hex)
        .map_err(|_| "无法解密 Google 邮箱授权，请重新授权".to_string())?;
    let data_dir = current_mail_data_dir()?;
    let (access_token, expires_in) = crate::google::refresh_mail_token(&data_dir, &refresh_plain)?;
    if let (Some(id), Some(lock)) = (account_id, MAIL_STATE.get()) {
        if let Ok(mut state) = lock.lock() {
            state.oauth_tokens.insert(
                id.to_string(),
                (
                    access_token.clone(),
                    Instant::now() + Duration::from_secs(expires_in),
                ),
            );
        }
    }
    Ok(MailAuth::Xoauth2(access_token))
}

fn pick_next_color(accounts: &HashMap<String, StoredAccount>) -> String {
    for c in ACCOUNT_COLORS {
        if !accounts.values().any(|a| a.color == c) {
            return c.to_string();
        }
    }
    ACCOUNT_COLORS[accounts.len() % ACCOUNT_COLORS.len()].to_string()
}

fn build_stored_account(
    account_id: Option<&str>,
    input: &SaveMailAccountInput,
) -> Result<StoredAccount, String> {
    let email = input.email.trim().to_string();
    if email.is_empty() || !email.contains('@') {
        return Err("请输入有效的邮箱地址".to_string());
    }
    let existing = account_id.and_then(|id| {
        if id.is_empty() || id == UNIFIED_ACCOUNT_ID {
            return None;
        }
        MAIL_STATE
            .get()
            .and_then(|l| l.lock().ok())
            .and_then(|s| s.accounts.get(id).cloned())
    });

    let oauth_refresh_dpapi_hex = existing
        .as_ref()
        .map(|a| a.oauth_refresh_dpapi_hex.clone())
        .unwrap_or_default();

    let password_dpapi_hex = if !input.password.is_empty() {
        dpapi_protect(&input.password)?
    } else if let Some(prev) = &existing {
        prev.password_dpapi_hex.clone()
    } else {
        String::new()
    };

    let requested_mode = input.auth_mode.trim();
    let auth_mode = if requested_mode.eq_ignore_ascii_case(AUTH_MODE_GOOGLE_OAUTH) {
        if oauth_refresh_dpapi_hex.is_empty() {
            return Err("请先点击「使用 Google 账号授权」完成免密码连接".to_string());
        }
        AUTH_MODE_GOOGLE_OAUTH.to_string()
    } else if requested_mode.eq_ignore_ascii_case(AUTH_MODE_PASSWORD) {
        if password_dpapi_hex.is_empty() {
            return Err("请输入邮箱授权码或密码".to_string());
        }
        AUTH_MODE_PASSWORD.to_string()
    } else if !password_dpapi_hex.is_empty() {
        // Default priority: prefer IMAP password mode whenever a password is present.
        AUTH_MODE_PASSWORD.to_string()
    } else if !oauth_refresh_dpapi_hex.is_empty() {
        AUTH_MODE_GOOGLE_OAUTH.to_string()
    } else {
        return Err("请输入邮箱授权码或密码".to_string());
    };

    let color = existing
        .as_ref()
        .map(|a| a.color.clone())
        .filter(|c| !c.is_empty())
        .unwrap_or_else(|| {
            MAIL_STATE
                .get()
                .and_then(|l| l.lock().ok())
                .map(|s| pick_next_color(&s.accounts))
                .unwrap_or_else(|| ACCOUNT_COLORS[0].to_string())
        });

    let stored = StoredAccount {
        email,
        display_name: input.display_name.trim().to_string(),
        sender_name: input.sender_name.trim().to_string(),
        username: input.username.trim().to_string(),
        password_dpapi_hex,
        auth_mode,
        oauth_refresh_dpapi_hex,
        imap_host: input.imap_host.trim().to_string(),
        imap_port: input.imap_port,
        imap_security: if input.imap_security.eq_ignore_ascii_case("starttls") {
            "starttls".to_string()
        } else {
            "tls".to_string()
        },
        smtp_host: input.smtp_host.trim().to_string(),
        smtp_port: input.smtp_port,
        smtp_security: if input.smtp_security.eq_ignore_ascii_case("starttls") {
            "starttls".to_string()
        } else {
            "tls".to_string()
        },
        mailbox: if input.mailbox.trim().is_empty() {
            "INBOX".to_string()
        } else {
            input.mailbox.trim().to_string()
        },
        notify: input.notify,
        color,
    };
    Ok(stored)
}

// ---------------- Tauri Commands ----------------

#[tauri::command]
pub async fn mail_list_accounts() -> Result<Vec<MailAccountPublic>, String> {
    let lock = MAIL_STATE.get().ok_or("邮箱服务未初始化")?;
    let state = lock.lock().map_err(|_| "邮箱状态锁定失败")?;
    let mut list: Vec<MailAccountPublic> = state
        .accounts
        .iter()
        .map(|(id, acc)| {
            let snap = state.snapshots.get(id);
            acc.to_public(
                id,
                snap.map(|s| s.unread).unwrap_or(0),
                snap.map(|s| s.realtime).unwrap_or(false),
            )
        })
        .collect();
    list.sort_by(|a, b| a.email.cmp(&b.email).then_with(|| a.id.cmp(&b.id)));
    Ok(list)
}

#[tauri::command]
pub async fn mail_get_account(account_id: String) -> Result<MailAccountPublic, String> {
    let lock = MAIL_STATE.get().ok_or("邮箱服务未初始化")?;
    let state = lock.lock().map_err(|_| "邮箱状态锁定失败")?;
    Ok(state
        .accounts
        .get(&account_id)
        .map(|acc| {
            let snap = state.snapshots.get(&account_id);
            acc.to_public(
                &account_id,
                snap.map(|s| s.unread).unwrap_or(0),
                snap.map(|s| s.realtime).unwrap_or(false),
            )
        })
        .unwrap_or_default())
}

#[tauri::command]
pub async fn mail_save_account(
    account_id: Option<String>,
    input: SaveMailAccountInput,
) -> Result<MailAccountPublic, String> {
    let target_id = account_id
        .filter(|s| !s.trim().is_empty() && s != UNIFIED_ACCOUNT_ID)
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let stored = build_stored_account(Some(&target_id), &input)?;
    let public = stored.to_public(&target_id, 0, false);
    let unified = {
        let lock = MAIL_STATE.get().ok_or("邮箱服务未初始化")?;
        let mut state = lock.lock().map_err(|_| "邮箱状态锁定失败")?;
        state.oauth_tokens.remove(&target_id);
        state.accounts.insert(target_id.clone(), stored.clone());
        state.save_accounts()?;
        state.snapshots.insert(
            target_id.clone(),
            MailInboxSnapshot {
                account_id: target_id.clone(),
                configured: true,
                email: stored.email.clone(),
                ..Default::default()
            },
        );
        build_unified_snapshot_from(&state.accounts, &state.snapshots)
    };
    emit_snapshot(unified);
    emit_accounts_changed();
    spawn_watcher(target_id);
    Ok(public)
}

#[tauri::command]
pub async fn mail_delete_account(account_id: String) -> Result<(), String> {
    let (snap, unified) = {
        let lock = MAIL_STATE.get().ok_or("邮箱服务未初始化")?;
        let mut state = lock.lock().map_err(|_| "邮箱状态锁定失败")?;
        state.next_generation(&account_id);
        state.accounts.remove(&account_id);
        state.snapshots.remove(&account_id);
        state.folders.remove(&account_id);
        state.oauth_tokens.remove(&account_id);
        let _ = state.save_accounts();
        (
            MailInboxSnapshot {
                account_id,
                configured: false,
                ..Default::default()
            },
            build_unified_snapshot_from(&state.accounts, &state.snapshots),
        )
    };
    emit_snapshot(snap);
    emit_snapshot(unified);
    emit_accounts_changed();
    Ok(())
}

#[tauri::command]
pub async fn mail_test_account(
    account_id: Option<String>,
    input: SaveMailAccountInput,
) -> Result<MailTestResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let stored = build_stored_account(account_id.as_deref(), &input)?;
        let auth = resolve_mail_auth(account_id.as_deref(), &stored, false)?;
        let (imap_res, smtp_res) = std::thread::scope(|s| {
            let imap_handle = s.spawn(|| {
                connect_imap(&stored, &auth).and_then(|mut sess| {
                    let r = sess
                        .select(&stored.mailbox)
                        .map_err(|e| format!("打开 {} 失败: {e}", stored.mailbox));
                    let _ = sess.logout();
                    r
                })
            });
            let smtp_handle = s.spawn(|| {
                with_smtp_transport(&stored, &auth, "SMTP 连接测试失败", |t| {
                    t.test_connection()
                })
                .and_then(|ok| {
                    if ok {
                        Ok(())
                    } else {
                        Err("SMTP 服务器拒绝连接".to_string())
                    }
                })
            });
            let imap_r = imap_handle
                .join()
                .unwrap_or_else(|_| Err("IMAP 测试线程异常".to_string()));
            let smtp_r = smtp_handle
                .join()
                .unwrap_or_else(|_| Err("SMTP 测试线程异常".to_string()));
            (imap_r, smtp_r)
        });

        let (imap_ok, imap_msg) = match imap_res {
            Ok(_) => (true, "IMAP 正常".to_string()),
            Err(e) => (false, e),
        };
        let (smtp_ok, smtp_msg) = match smtp_res {
            Ok(_) => (true, "SMTP 正常".to_string()),
            Err(e) => (false, e),
        };
        Ok(MailTestResult {
            imap_ok,
            smtp_ok,
            message: format!("{imap_msg} · {smtp_msg}"),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn mail_get_cached_inbox(account_id: String) -> Result<MailInboxSnapshot, String> {
    let lock = MAIL_STATE.get().ok_or("邮箱服务未初始化")?;
    let state = lock.lock().map_err(|_| "邮箱状态锁定失败")?;
    if account_id == UNIFIED_ACCOUNT_ID || account_id.is_empty() {
        return Ok(build_unified_snapshot_from(&state.accounts, &state.snapshots));
    }
    if let Some(snap) = state.snapshots.get(&account_id) {
        return Ok(snap.clone());
    }
    let configured = state.accounts.contains_key(&account_id);
    let email = state
        .accounts
        .get(&account_id)
        .map(|a| a.email.clone())
        .unwrap_or_default();
    Ok(MailInboxSnapshot {
        account_id,
        configured,
        email,
        ..Default::default()
    })
}

fn sync_single_account(account_id: &str) -> Result<MailInboxSnapshot, String> {
    let acc = get_account(account_id)?;
    let prev_realtime = MAIL_STATE
        .get()
        .and_then(|l| l.lock().ok())
        .and_then(|s| s.snapshots.get(account_id).map(|v| v.realtime))
        .unwrap_or(false);
    let mut session = connect_imap_for_account(Some(account_id), &acc)?;
    let (unread, mut messages) = fetch_inbox_with_session(&mut session, &acc.mailbox)?;
    let _ = session.logout();
    attach_account_meta(account_id, &acc, &mut messages);
    let snap = MailInboxSnapshot {
        account_id: account_id.to_string(),
        configured: true,
        email: acc.email,
        unread,
        messages,
        last_sync_ts: now_ts(),
        realtime: prev_realtime,
        error: None,
    };
    emit_snapshot(snap.clone());
    Ok(snap)
}

#[tauri::command]
pub async fn mail_sync_inbox(account_id: String) -> Result<MailInboxSnapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if account_id == UNIFIED_ACCOUNT_ID || account_id.is_empty() {
            let ids: Vec<String> = MAIL_STATE
                .get()
                .ok_or("邮箱服务未初始化")?
                .lock()
                .map_err(|_| "邮箱状态锁定失败")?
                .accounts
                .keys()
                .cloned()
                .collect();
            for id in ids {
                let _ = sync_single_account(&id);
            }
            let lock = MAIL_STATE.get().ok_or("邮箱服务未初始化")?;
            let state = lock.lock().map_err(|_| "邮箱状态锁定失败")?;
            return Ok(build_unified_snapshot_from(&state.accounts, &state.snapshots));
        }
        sync_single_account(&account_id)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn is_inbox_mailbox(acc: &StoredAccount, mailbox: &str) -> bool {
    let mb = mailbox.trim();
    mb.is_empty()
        || mb.eq_ignore_ascii_case(&acc.mailbox)
        || (acc.mailbox.trim().is_empty() && mb.eq_ignore_ascii_case("INBOX"))
}

fn remove_uid_from_inbox_cache(account_id: &str, uid: u32) -> Option<MailInboxSnapshot> {
    let lock = MAIL_STATE.get()?;
    let mut state = lock.lock().ok()?;
    let snap = state.snapshots.get_mut(account_id)?;
    let mut removed_unseen = false;
    snap.messages.retain(|m| {
        if m.uid == uid {
            if !m.seen {
                removed_unseen = true;
            }
            false
        } else {
            true
        }
    });
    if removed_unseen {
        snap.unread = snap.unread.saturating_sub(1);
    }
    Some(snap.clone())
}

fn get_or_build_inbox_snapshot(account_id: &str, email: &str) -> MailInboxSnapshot {
    MAIL_STATE
        .get()
        .and_then(|l| l.lock().ok())
        .and_then(|s| s.snapshots.get(account_id).cloned())
        .unwrap_or_else(|| MailInboxSnapshot {
            account_id: account_id.to_string(),
            configured: true,
            email: email.to_string(),
            ..Default::default()
        })
}

#[tauri::command]
pub async fn mail_list_folders(
    account_id: String,
    force: Option<bool>,
) -> Result<Vec<MailFolder>, String> {
    let use_force = force.unwrap_or(false);
    if !use_force {
        if let Some(lock) = MAIL_STATE.get() {
            if let Ok(state) = lock.lock() {
                if let Some(cached) = state.folders.get(&account_id) {
                    if !cached.is_empty() {
                        let inbox_unread = state.snapshots.get(&account_id).map(|s| s.unread);
                        let mut out = cached.clone();
                        for f in &mut out {
                            if f.role == "inbox" {
                                f.unread = inbox_unread;
                            }
                        }
                        return Ok(out);
                    }
                }
            }
        }
    }

    tauri::async_runtime::spawn_blocking(move || {
        let acc = get_account(&account_id)?;
        let inbox_unread = MAIL_STATE
            .get()
            .and_then(|l| l.lock().ok())
            .and_then(|s| s.snapshots.get(&account_id).map(|v| v.unread));
        let mut session = connect_imap_for_account(Some(&account_id), &acc)?;
        let folders = list_folders_with_session(&mut session, inbox_unread)?;
        let _ = session.logout();
        if let Some(lock) = MAIL_STATE.get() {
            if let Ok(mut state) = lock.lock() {
                state.folders.insert(account_id, folders.clone());
            }
        }
        Ok(folders)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn mail_fetch_folder(
    account_id: String,
    mailbox: String,
) -> Result<MailFolderSnapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let acc = get_account(&account_id)?;
        let target_mb = if mailbox.trim().is_empty() {
            acc.mailbox.clone()
        } else {
            mailbox.trim().to_string()
        };
        let mut session = connect_imap_for_account(Some(&account_id), &acc)?;
        let (unread, mut messages) = fetch_inbox_with_session(&mut session, &target_mb)?;
        let _ = session.logout();
        attach_account_meta(&account_id, &acc, &mut messages);

        if is_inbox_mailbox(&acc, &target_mb) {
            let prev_realtime = MAIL_STATE
                .get()
                .and_then(|l| l.lock().ok())
                .and_then(|s| s.snapshots.get(&account_id).map(|v| v.realtime))
                .unwrap_or(false);
            emit_snapshot(MailInboxSnapshot {
                account_id: account_id.clone(),
                configured: true,
                email: acc.email.clone(),
                unread,
                messages: messages.clone(),
                last_sync_ts: now_ts(),
                realtime: prev_realtime,
                error: None,
            });
        }

        Ok(MailFolderSnapshot {
            account_id,
            mailbox: target_mb,
            unread,
            messages,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn mail_read_message(
    account_id: String,
    uid: u32,
    mailbox: Option<String>,
) -> Result<MailDetail, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let acc = get_account(&account_id)?;
        let target_mb = mailbox
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&acc.mailbox)
            .trim()
            .to_string();
        let mut session = connect_imap_for_account(Some(&account_id), &acc)?;
        let mut detail = fetch_detail_with_session(&mut session, &target_mb, uid)?;
        detail.account_id = account_id.clone();
        let _ = session.logout();

        if is_inbox_mailbox(&acc, &target_mb) {
            if let Some(lock) = MAIL_STATE.get() {
                let updated = lock.lock().ok().and_then(|mut s| {
                    let snap = s.snapshots.get_mut(&account_id)?;
                    let mut changed = false;
                    for m in &mut snap.messages {
                        if m.uid == uid && !m.seen {
                            m.seen = true;
                            snap.unread = snap.unread.saturating_sub(1);
                            changed = true;
                        }
                    }
                    changed.then(|| snap.clone())
                });
                if let Some(snap) = updated {
                    emit_snapshot(snap);
                }
            }
        }
        Ok(detail)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn mail_mark_seen(
    account_id: String,
    uid: u32,
    seen: bool,
    mailbox: Option<String>,
) -> Result<MailInboxSnapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let acc = get_account(&account_id)?;
        let target_mb = mailbox
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&acc.mailbox)
            .trim()
            .to_string();
        let mut session = connect_imap_for_account(Some(&account_id), &acc)?;
        mark_seen_with_session(&mut session, &target_mb, uid, seen)?;
        let _ = session.logout();

        if !is_inbox_mailbox(&acc, &target_mb) {
            return Ok(get_or_build_inbox_snapshot(&account_id, &acc.email));
        }

        let lock = MAIL_STATE.get().ok_or("邮箱服务未初始化")?;
        let snap = {
            let mut state = lock.lock().map_err(|_| "邮箱状态锁定失败")?;
            let entry = state
                .snapshots
                .entry(account_id.clone())
                .or_insert_with(|| MailInboxSnapshot {
                    account_id: account_id.clone(),
                    configured: true,
                    email: acc.email.clone(),
                    ..Default::default()
                });
            for m in &mut entry.messages {
                if m.uid == uid && m.seen != seen {
                    m.seen = seen;
                    if seen {
                        entry.unread = entry.unread.saturating_sub(1);
                    } else {
                        entry.unread = entry.unread.saturating_add(1);
                    }
                }
            }
            entry.clone()
        };
        emit_snapshot(snap.clone());
        Ok(snap)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn mail_toggle_flag(
    account_id: String,
    uid: u32,
    flagged: bool,
    mailbox: Option<String>,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let acc = get_account(&account_id)?;
        let target_mb = mailbox
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&acc.mailbox)
            .trim()
            .to_string();
        let mut session = connect_imap_for_account(Some(&account_id), &acc)?;
        session
            .select(&target_mb)
            .map_err(|e| format!("打开分区失败: {e}"))?;
        let flag_cmd = if flagged {
            "+FLAGS.SILENT (\\Flagged)"
        } else {
            "-FLAGS.SILENT (\\Flagged)"
        };
        session
            .uid_store(uid.to_string(), flag_cmd)
            .map_err(|e| format!("更新星标失败: {e}"))?;
        let _ = session.logout();

        if is_inbox_mailbox(&acc, &target_mb) {
            if let Some(lock) = MAIL_STATE.get() {
                let updated = lock.lock().ok().and_then(|mut s| {
                    let snap = s.snapshots.get_mut(&account_id)?;
                    let mut changed = false;
                    for m in &mut snap.messages {
                        if m.uid == uid && m.flagged != flagged {
                            m.flagged = flagged;
                            changed = true;
                        }
                    }
                    changed.then(|| snap.clone())
                });
                if let Some(snap) = updated {
                    emit_snapshot(snap);
                }
            }
        }
        Ok(flagged)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn resolve_target_mailbox(
    session: &mut ImapSession,
    account_id: &str,
    acc: &StoredAccount,
    target: &str,
) -> Result<String, String> {
    let t = target.trim();
    if t.eq_ignore_ascii_case("inbox") {
        let mb = if acc.mailbox.trim().is_empty() {
            "INBOX"
        } else {
            acc.mailbox.trim()
        };
        return Ok(mb.to_string());
    }
    let is_role = matches!(t, "trash" | "junk" | "archive" | "sent" | "drafts");
    if !is_role {
        return Ok(t.to_string());
    }

    let cached = MAIL_STATE
        .get()
        .and_then(|l| l.lock().ok())
        .and_then(|s| s.folders.get(account_id).cloned());
    let folders = match cached {
        Some(list) if !list.is_empty() => list,
        _ => {
            let list = list_folders_with_session(session, None)?;
            if let Some(lock) = MAIL_STATE.get() {
                if let Ok(mut s) = lock.lock() {
                    s.folders.insert(account_id.to_string(), list.clone());
                }
            }
            list
        }
    };
    if let Some(found) = folders.iter().find(|f| f.role == t) {
        return Ok(found.name.clone());
    }
    let label = match t {
        "trash" => "已删除/垃圾箱",
        "junk" => "垃圾邮件",
        "archive" => "归档",
        _ => t,
    };
    Err(format!("该邮箱未找到对应的「{label}」分区"))
}

#[tauri::command]
pub async fn mail_move_message(
    account_id: String,
    uid: u32,
    from_mailbox: String,
    target: String,
) -> Result<MailInboxSnapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let acc = get_account(&account_id)?;
        let from_mb = if from_mailbox.trim().is_empty() {
            acc.mailbox.clone()
        } else {
            from_mailbox.trim().to_string()
        };
        let mut session = connect_imap_for_account(Some(&account_id), &acc)?;
        let dest_mb = resolve_target_mailbox(&mut session, &account_id, &acc, &target)?;
        if from_mb.eq_ignore_ascii_case(&dest_mb) {
            let _ = session.logout();
            return Ok(get_or_build_inbox_snapshot(&account_id, &acc.email));
        }

        let supports_move = session
            .capabilities()
            .map(|c| c.has_str("MOVE"))
            .unwrap_or(false);
        session
            .select(&from_mb)
            .map_err(|e| format!("打开分区失败: {e}"))?;

        let uid_str = uid.to_string();
        let moved_via_mv = if supports_move {
            session.uid_mv(&uid_str, &dest_mb).is_ok()
        } else {
            false
        };
        if !moved_via_mv {
            session
                .uid_copy(&uid_str, &dest_mb)
                .map_err(|e| format!("移动邮件失败: {e}"))?;
            session
                .uid_store(&uid_str, "+FLAGS.SILENT (\\Deleted)")
                .map_err(|e| format!("标记原邮件删除失败: {e}"))?;
            let _ = session.expunge();
        }

        if is_inbox_mailbox(&acc, &dest_mb) {
            let prev_realtime = MAIL_STATE
                .get()
                .and_then(|l| l.lock().ok())
                .and_then(|s| s.snapshots.get(&account_id).map(|v| v.realtime))
                .unwrap_or(false);
            if let Ok((unread, mut messages)) = fetch_inbox_with_session(&mut session, &dest_mb) {
                attach_account_meta(&account_id, &acc, &mut messages);
                let _ = session.logout();
                let snap = MailInboxSnapshot {
                    account_id: account_id.clone(),
                    configured: true,
                    email: acc.email.clone(),
                    unread,
                    messages,
                    last_sync_ts: now_ts(),
                    realtime: prev_realtime,
                    error: None,
                };
                emit_snapshot(snap.clone());
                return Ok(snap);
            }
        }
        let _ = session.logout();

        if is_inbox_mailbox(&acc, &from_mb) {
            if let Some(snap) = remove_uid_from_inbox_cache(&account_id, uid) {
                emit_snapshot(snap.clone());
                return Ok(snap);
            }
        }
        Ok(get_or_build_inbox_snapshot(&account_id, &acc.email))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn mail_delete_permanent(
    account_id: String,
    uid: u32,
    mailbox: String,
) -> Result<MailInboxSnapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let acc = get_account(&account_id)?;
        let target_mb = if mailbox.trim().is_empty() {
            acc.mailbox.clone()
        } else {
            mailbox.trim().to_string()
        };
        let mut session = connect_imap_for_account(Some(&account_id), &acc)?;
        session
            .select(&target_mb)
            .map_err(|e| format!("打开分区失败: {e}"))?;
        session
            .uid_store(uid.to_string(), "+FLAGS.SILENT (\\Deleted)")
            .map_err(|e| format!("删除邮件失败: {e}"))?;
        session
            .expunge()
            .map_err(|e| format!("清理邮件失败: {e}"))?;
        let _ = session.logout();

        if is_inbox_mailbox(&acc, &target_mb) {
            if let Some(snap) = remove_uid_from_inbox_cache(&account_id, uid) {
                emit_snapshot(snap.clone());
                return Ok(snap);
            }
        }
        Ok(get_or_build_inbox_snapshot(&account_id, &acc.email))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn mail_open_window(
    app: AppHandle,
    mode: String,
    account_id: Option<String>,
    uid: Option<u32>,
) -> Result<(), String> {
    let payload = serde_json::json!({
        "mode": mode,
        "accountId": account_id,
        "uid": uid,
    });
    if let Some(win) = app.get_webview_window("mail") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        let _ = app.emit("mail-window-navigate", payload);
        return Ok(());
    }

    let mut qs = format!("index.html?window=mail&mode={mode}");
    if let Some(id) = account_id.as_deref().filter(|s| !s.is_empty()) {
        qs.push_str(&format!("&accountId={id}"));
    }
    if let Some(u) = uid {
        qs.push_str(&format!("&uid={u}"));
    }

    let win = tauri::WebviewWindowBuilder::new(&app, "mail", tauri::WebviewUrl::App(qs.into()))
        .title("Aura 邮箱")
        .inner_size(1040.0, 680.0)
        .min_inner_size(760.0, 520.0)
        .resizable(true)
        .decorations(false)
        .transparent(false)
        .shadow(true)
        .skip_taskbar(false)
        .center()
        .build()
        .map_err(|e| format!("打开邮箱窗口失败: {e}"))?;
    crate::apply_current_window_icon(&app, &win);
    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        crate::win32::setup_mail_window(hwnd.0 as isize);
    }
    Ok(())
}

#[tauri::command]
pub async fn mail_send_message(account_id: String, input: SendMailInput) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let acc = get_account(&account_id)?;
        smtp_send(Some(&account_id), &acc, &input)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn google_mail_link_state(email: &str) -> &'static str {
    let trimmed = email.trim();
    if trimmed.is_empty() {
        return "";
    }
    let Some(lock) = MAIL_STATE.get() else {
        return "";
    };
    let Ok(state) = lock.lock() else {
        return "";
    };
    let Some(acc) = state
        .accounts
        .values()
        .find(|a| a.email.eq_ignore_ascii_case(trimmed))
    else {
        return "";
    };
    if acc.uses_google_oauth() {
        "oauth"
    } else if !acc.password_dpapi_hex.is_empty() {
        "imap"
    } else {
        ""
    }
}

pub fn link_google_oauth_from_sync(
    email: &str,
    name: &str,
    refresh_token: &str,
) -> Result<String, String> {
    let email = email.trim();
    if email.is_empty() || !email.contains('@') {
        return Err("无效的 Gmail 地址".to_string());
    }
    let encrypted_refresh = dpapi_protect(refresh_token)?;

    let (target_id, message, unified, should_spawn) = {
        let lock = MAIL_STATE.get().ok_or("邮箱服务未初始化")?;
        let mut state = lock.lock().map_err(|_| "邮箱状态锁定失败")?;

        let matched_id = state
            .accounts
            .iter()
            .find(|(_, a)| a.email.eq_ignore_ascii_case(email))
            .map(|(id, _)| id.clone());

        let (id, stored, message, should_spawn) = if let Some(existing_id) = matched_id {
            let mut acc = state.accounts.get(&existing_id).cloned().unwrap();
            acc.oauth_refresh_dpapi_hex = encrypted_refresh;
            if acc.display_name.trim().is_empty() {
                acc.display_name = "Gmail".to_string();
            }
            if acc.sender_name.trim().is_empty() && !name.trim().is_empty() {
                acc.sender_name = name.trim().to_string();
            }
            if acc.imap_host.trim().is_empty() {
                acc.imap_host = "imap.gmail.com".to_string();
                acc.imap_port = 993;
                acc.imap_security = "tls".to_string();
            }
            if acc.smtp_host.trim().is_empty() {
                acc.smtp_host = "smtp.gmail.com".to_string();
                acc.smtp_port = 465;
                acc.smtp_security = "tls".to_string();
            }
            if !acc.password_dpapi_hex.is_empty() {
                acc.auth_mode = AUTH_MODE_PASSWORD.to_string();
                (
                    existing_id,
                    acc,
                    "已同步关联 Gmail（保留 IMAP 密码优先）".to_string(),
                    false,
                )
            } else {
                acc.auth_mode = AUTH_MODE_GOOGLE_OAUTH.to_string();
                (
                    existing_id,
                    acc,
                    "Gmail 已免密码直连".to_string(),
                    true,
                )
            }
        } else {
            let new_id = uuid::Uuid::new_v4().to_string();
            let color = pick_next_color(&state.accounts);
            let acc = StoredAccount {
                email: email.to_string(),
                display_name: "Gmail".to_string(),
                sender_name: name.trim().to_string(),
                username: String::new(),
                password_dpapi_hex: String::new(),
                auth_mode: AUTH_MODE_GOOGLE_OAUTH.to_string(),
                oauth_refresh_dpapi_hex: encrypted_refresh,
                imap_host: "imap.gmail.com".to_string(),
                imap_port: 993,
                imap_security: "tls".to_string(),
                smtp_host: "smtp.gmail.com".to_string(),
                smtp_port: 465,
                smtp_security: "tls".to_string(),
                mailbox: "INBOX".to_string(),
                notify: true,
                color,
            };
            (new_id, acc, "Gmail 已免密码直连".to_string(), true)
        };

        state.oauth_tokens.remove(&id);
        state.accounts.insert(id.clone(), stored.clone());
        state.save_accounts()?;
        state
            .snapshots
            .entry(id.clone())
            .or_insert_with(|| MailInboxSnapshot {
                account_id: id.clone(),
                configured: true,
                email: stored.email.clone(),
                ..Default::default()
            });
        let unified = build_unified_snapshot_from(&state.accounts, &state.snapshots);
        (id, message, unified, should_spawn)
    };

    emit_snapshot(unified);
    emit_accounts_changed();
    if should_spawn {
        spawn_watcher(target_id);
    }
    Ok(message)
}

pub fn unlink_google_oauth(email: &str) {
    let trimmed = email.trim();
    if trimmed.is_empty() {
        return;
    }
    let Some(lock) = MAIL_STATE.get() else {
        return;
    };
    let (removed_snap, unified) = {
        let Ok(mut state) = lock.lock() else {
            return;
        };
        let Some(id) = state
            .accounts
            .iter()
            .find(|(_, a)| a.email.eq_ignore_ascii_case(trimmed))
            .map(|(id, _)| id.clone())
        else {
            return;
        };
        state.oauth_tokens.remove(&id);
        let has_password = state
            .accounts
            .get(&id)
            .map(|a| !a.password_dpapi_hex.is_empty())
            .unwrap_or(false);
        let removed_snap = if has_password {
            if let Some(acc) = state.accounts.get_mut(&id) {
                acc.oauth_refresh_dpapi_hex.clear();
                acc.auth_mode = AUTH_MODE_PASSWORD.to_string();
            }
            let _ = state.save_accounts();
            None
        } else {
            state.next_generation(&id);
            state.accounts.remove(&id);
            state.snapshots.remove(&id);
            state.folders.remove(&id);
            let _ = state.save_accounts();
            Some(MailInboxSnapshot {
                account_id: id,
                configured: false,
                ..Default::default()
            })
        };
        let unified = build_unified_snapshot_from(&state.accounts, &state.snapshots);
        (removed_snap, unified)
    };
    if let Some(snap) = removed_snap {
        emit_snapshot(snap);
    }
    emit_snapshot(unified);
    emit_accounts_changed();
}

#[tauri::command]
pub async fn mail_test_notification() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        send_windows_toast("Aura 邮箱", "实时通知已就绪", "收到新邮件时会立即在此提醒")
    })
    .await
    .map_err(|e| e.to_string())?
}

fn validate_external_mail_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("链接为空".to_string());
    }
    if trimmed.chars().any(|c| matches!(c, '\r' | '\n' | '\0')) {
        return Err("链接包含非法控制字符".to_string());
    }
    let low = trimmed.to_ascii_lowercase();
    if !(low.starts_with("https://") || low.starts_with("http://") || low.starts_with("mailto:")) {
        return Err("仅支持打开 http/https/mailto 链接".to_string());
    }
    Ok(trimmed.to_string())
}

#[tauri::command]
pub fn mail_open_external_url(url: String) -> Result<(), String> {
    let safe = validate_external_mail_url(&url)?;
    #[cfg(windows)]
    unsafe {
        use winole::Win32::UI::{
            Shell::ShellExecuteW,
            WindowsAndMessaging::SW_SHOWNORMAL,
        };
        let wide = HSTRING::from(safe);
        let res = ShellExecuteW(
            None,
            w!("open"),
            PCWSTR(wide.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        );
        if (res.0 as isize) <= 32 {
            return Err(format!("无法调用默认浏览器打开链接 (code {})", res.0 as isize));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dpapi_round_trip() {
        let secret = "aura-smtp-auth-码-1234";
        let encrypted = dpapi_protect(secret).expect("dpapi protect should succeed");
        assert!(!encrypted.is_empty());
        assert!(!encrypted.contains(secret));
        let decrypted = dpapi_unprotect(&encrypted).expect("dpapi unprotect should succeed");
        assert_eq!(decrypted, secret);
    }

    #[test]
    fn parse_chinese_mime_message() {
        let raw = concat!(
            "From: =?UTF-8?B?5byg5LiJ?= <alice@example.com>\r\n",
            "To: bob@example.com\r\n",
            "Subject: =?UTF-8?B?5ZGo5oql5rGH5oql?=\r\n",
            "Message-ID: <msg-1@example.com>\r\n",
            "Date: Sat, 19 Dec 2026 12:00:00 +0800\r\n",
            "MIME-Version: 1.0\r\n",
            "Content-Type: multipart/mixed; boundary=\"bnd\"\r\n",
            "\r\n",
            "--bnd\r\n",
            "Content-Type: multipart/alternative; boundary=\"alt\"\r\n",
            "\r\n",
            "--alt\r\n",
            "Content-Type: text/plain; charset=UTF-8\r\n",
            "\r\n",
            "你好，这是本周项目进度。\r\n",
            "--alt\r\n",
            "Content-Type: text/html; charset=UTF-8\r\n",
            "\r\n",
            "<p>你好，<b>HTML</b> 正文</p>\r\n",
            "--alt--\r\n",
            "--bnd\r\n",
            "Content-Type: application/pdf; name=\"report.pdf\"\r\n",
            "Content-Disposition: attachment; filename=\"report.pdf\"\r\n",
            "Content-Transfer-Encoding: base64\r\n",
            "\r\n",
            "JVBERi0xLjQK\r\n",
            "--bnd--\r\n"
        );
        let detail = parse_detail(42, false, raw.as_bytes());
        assert_eq!(detail.uid, 42);
        assert_eq!(detail.from_name, "张三");
        assert_eq!(detail.from_email, "alice@example.com");
        assert_eq!(detail.subject, "周报汇报");
        assert!(detail.text_body.contains("本周项目进度"));
        assert!(detail.html_body.as_deref().unwrap_or("").contains("<b>HTML</b>"));
        assert_eq!(detail.attachments.len(), 1);
        assert_eq!(detail.attachments[0].name, "report.pdf");
    }

    #[test]
    fn toast_xml_escapes_special_chars() {
        let xml = crate::notify::build_toast_xml("A <B> & \"C\"", "Hi 'there'", "x < y & z > 1", "ms-winsoundevent:Notification.Mail");
        assert!(xml.contains("A &lt;B&gt; &amp; &quot;C&quot;"));
        assert!(xml.contains("Hi &apos;there&apos;"));
        assert!(xml.contains("x &lt; y &amp; z &gt; 1"));
    }

    #[test]
    fn unified_inbox_merges_and_sorts_accounts() {
        let mut accounts = HashMap::new();
        accounts.insert(
            "a1".into(),
            StoredAccount {
                email: "one@qq.com".into(),
                display_name: "QQ".into(),
                sender_name: String::new(),
                username: String::new(),
                password_dpapi_hex: String::new(),
                auth_mode: String::new(),
                oauth_refresh_dpapi_hex: String::new(),
                imap_host: String::new(),
                imap_port: 993,
                imap_security: "tls".into(),
                smtp_host: String::new(),
                smtp_port: 465,
                smtp_security: "tls".into(),
                mailbox: "INBOX".into(),
                notify: true,
                color: "#2563eb".into(),
            },
        );
        accounts.insert(
            "a2".into(),
            StoredAccount {
                email: "two@163.com".into(),
                display_name: "Work".into(),
                sender_name: String::new(),
                username: String::new(),
                password_dpapi_hex: String::new(),
                auth_mode: String::new(),
                oauth_refresh_dpapi_hex: String::new(),
                imap_host: String::new(),
                imap_port: 993,
                imap_security: "tls".into(),
                smtp_host: String::new(),
                smtp_port: 465,
                smtp_security: "tls".into(),
                mailbox: "INBOX".into(),
                notify: true,
                color: "#16a34a".into(),
            },
        );
        let mut snapshots = HashMap::new();
        snapshots.insert(
            "a1".into(),
            MailInboxSnapshot {
                account_id: "a1".into(),
                configured: true,
                email: "one@qq.com".into(),
                unread: 1,
                realtime: true,
                messages: vec![MailSummary {
                    uid: 10,
                    subject: "older".into(),
                    date_ts: 100,
                    seen: false,
                    ..Default::default()
                }],
                ..Default::default()
            },
        );
        snapshots.insert(
            "a2".into(),
            MailInboxSnapshot {
                account_id: "a2".into(),
                configured: true,
                email: "two@163.com".into(),
                unread: 2,
                realtime: false,
                messages: vec![MailSummary {
                    uid: 5,
                    subject: "newer".into(),
                    date_ts: 200,
                    seen: false,
                    ..Default::default()
                }],
                ..Default::default()
            },
        );
        let u = build_unified_snapshot_from(&accounts, &snapshots);
        assert_eq!(u.account_id, "all");
        assert_eq!(u.unread, 3);
        assert!(u.realtime);
        assert_eq!(u.messages.len(), 2);
        assert_eq!(u.messages[0].subject, "newer");
        assert_eq!(u.messages[0].account_label, "Work");
        assert_eq!(u.messages[1].account_label, "QQ");
        assert_eq!(u.messages[1].account_color, "#2563eb");
    }

    #[derive(Debug)]
    struct MockImapTransport {
        pending_read: std::collections::VecDeque<u8>,
        responses: std::collections::VecDeque<Vec<u8>>,
        written: Vec<u8>,
    }

    impl Read for MockImapTransport {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            let n = buf.len().min(self.pending_read.len());
            for (dst, src) in buf[..n].iter_mut().zip(self.pending_read.drain(..n)) {
                *dst = src;
            }
            Ok(n)
        }
    }

    impl Write for MockImapTransport {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            self.written.extend_from_slice(buf);
            if buf.contains(&b'\n') {
                if let Some(resp) = self.responses.pop_front() {
                    self.pending_read.extend(resp);
                }
            }
            Ok(buf.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn needs_imap_id_matches_netease_only() {
        assert!(needs_imap_id("imap.163.com"));
        assert!(needs_imap_id("imap.126.com"));
        assert!(needs_imap_id("imap.yeah.net"));
        assert!(needs_imap_id("IMAP.163.COM"));
        assert!(!needs_imap_id("imap.qq.com"));
        assert!(!needs_imap_id("imap.gmail.com"));
        assert!(!needs_imap_id("outlook.office365.com"));
        assert!(!needs_imap_id("imap.mail.me.com"));
    }

    #[test]
    fn imap_stream_filters_untagged_id_without_desync() {
        let cases = [
            "* ID (\"name\" \"Coremail Imap\")\r\n",
            "* ID NIL\r\n",
        ];
        for id_line in cases {
            let transport = MockImapTransport {
                pending_read: b"* OK Ready\r\n".iter().copied().collect(),
                responses: std::collections::VecDeque::from([
                    b"a1 OK LOGIN completed\r\n".to_vec(),
                    format!("{id_line}a2 OK ID completed\r\n").into_bytes(),
                    b"* 3 EXISTS\r\na3 OK [READ-WRITE] SELECT completed\r\n".to_vec(),
                ]),
                written: Vec::new(),
            };
            let filter_id = Arc::new(AtomicBool::new(false));
            let mut client = imap::Client::new(ImapStream::new(transport, filter_id.clone()));
            client.read_greeting().unwrap();
            let mut session = client.login("u", "p").unwrap();
            send_imap_id(&mut session, &filter_id);
            let box_info = session.select("INBOX").unwrap();
            assert_eq!(box_info.exists, 3);
            assert!(!filter_id.load(Ordering::SeqCst));
        }
    }

    #[test]
    fn decode_imap_utf7_handles_chinese_and_escapes() {
        assert_eq!(decode_imap_utf7("&XfJT0ZAB-"), "已发送");
        assert_eq!(decode_imap_utf7("&g0l6P3ux-"), "草稿箱");
        assert_eq!(decode_imap_utf7("&V4NXPpCuTvY-"), "垃圾邮件");
        assert_eq!(decode_imap_utf7("&XfJSIJZk-"), "已删除");
        assert_eq!(decode_imap_utf7("A&-B"), "A&B");
        assert_eq!(decode_imap_utf7("INBOX"), "INBOX");
    }

    #[test]
    fn classify_mailbox_maps_qq_and_netease_roles() {
        assert_eq!(classify_mailbox("INBOX", "INBOX", &[]), ("inbox", "收件箱".into(), 0));
        assert_eq!(
            classify_mailbox("Sent Messages", "Sent Messages", &[]),
            ("sent", "已发送".into(), 1)
        );
        assert_eq!(classify_mailbox("Drafts", "Drafts", &[]), ("drafts", "草稿箱".into(), 2));
        assert_eq!(classify_mailbox("Junk", "Junk", &[]), ("junk", "垃圾邮件".into(), 3));
        assert_eq!(
            classify_mailbox("Deleted Messages", "Deleted Messages", &[]),
            ("trash", "已删除".into(), 4)
        );
        assert_eq!(
            classify_mailbox("Other Folders/&i6KWBZCuTvY-", "Other Folders/订阅邮件", &[]),
            ("custom", "订阅邮件".into(), 6)
        );
        assert_eq!(
            classify_mailbox("&XfJT0ZAB-", "已发送", &[]),
            ("sent", "已发送".into(), 1)
        );
        assert_eq!(
            classify_mailbox("&XfJSIJZk-", "已删除", &[]),
            ("trash", "已删除".into(), 4)
        );
    }

    #[test]
    fn validate_external_mail_url_only_allows_safe_schemes() {
        assert_eq!(
            validate_external_mail_url("https://accounts.google.com/a?x=1&y=2").unwrap(),
            "https://accounts.google.com/a?x=1&y=2"
        );
        assert!(validate_external_mail_url("http://example.com").is_ok());
        assert!(validate_external_mail_url("mailto:test@example.com").is_ok());
        assert!(validate_external_mail_url("file:///C:/Windows/win.ini").is_err());
        assert!(validate_external_mail_url("javascript:alert(1)").is_err());
        assert!(validate_external_mail_url("").is_err());
        assert!(validate_external_mail_url("https://example.com\r\nbad").is_err());
    }

    #[test]
    fn build_outgoing_message_supports_chinese_sender_and_ascii_message_id() {
        let mut acc = StoredAccount {
            email: "chiiking@foxmail.com".into(),
            display_name: "QQ邮箱".into(),
            sender_name: "陈锦安".into(),
            username: String::new(),
            password_dpapi_hex: String::new(),
            auth_mode: String::new(),
            oauth_refresh_dpapi_hex: String::new(),
            imap_host: "imap.qq.com".into(),
            imap_port: 993,
            imap_security: "tls".into(),
            smtp_host: "smtp.qq.com".into(),
            smtp_port: 465,
            smtp_security: "tls".into(),
            mailbox: "INBOX".into(),
            notify: true,
            color: "#2563eb".into(),
        };
        let input = SendMailInput {
            to: "张三 <alice@example.com>".into(),
            subject: "测试中文主题".into(),
            body: "你好，这是测试正文。".into(),
            in_reply_to: Some("reply-1@example.com".into()),
        };
        let msg = build_outgoing_message(&acc, &input).expect("Chinese sender/recipient should work");
        let raw = String::from_utf8(msg.formatted()).expect("valid utf8 MIME");
        assert!(raw.contains("@foxmail.com>"));
        assert!(raw.contains("From: =?utf-8?"));
        assert!(raw.contains("<chiiking@foxmail.com>"));
        assert!(raw.contains("In-Reply-To: <reply-1@example.com>"));

        acc.sender_name = String::new();
        let msg2 = build_outgoing_message(&acc, &input).expect("empty sender_name should work");
        let raw2 = String::from_utf8(msg2.formatted()).expect("valid utf8 MIME");
        assert!(raw2.contains("From: chiiking@foxmail.com"));
        assert!(!raw2.contains("QQ邮箱"));
    }

    #[test]
    fn order_socket_addrs_prefers_ipv4_interleaved_and_deduplicates() {
        let v6a: SocketAddr = "[240e:97c:2f:1071::57]:993".parse().unwrap();
        let v6b: SocketAddr = "[240e:97c:2f:3::3]:993".parse().unwrap();
        let v4a: SocketAddr = "183.47.102.176:993".parse().unwrap();
        let v4b: SocketAddr = "121.14.22.61:993".parse().unwrap();
        let ordered = order_socket_addrs(vec![v6a, v6b, v4a, v4b, v4a, v6a]);
        assert_eq!(ordered, vec![v4a, v6a, v4b, v6b]);

        let v6_only = order_socket_addrs(vec![v6a, v6b]);
        assert_eq!(v6_only, vec![v6a, v6b]);
    }

    #[test]
    fn parse_http_proxy_server_handles_windows_formats() {
        assert_eq!(
            parse_http_proxy_server("127.0.0.1:7892"),
            Some(("127.0.0.1".into(), 7892))
        );
        assert_eq!(
            parse_http_proxy_server("http://127.0.0.1:7892/"),
            Some(("127.0.0.1".into(), 7892))
        );
        assert_eq!(
            parse_http_proxy_server("http=127.0.0.1:7890;https=127.0.0.1:7892;socks=127.0.0.1:7891"),
            Some(("127.0.0.1".into(), 7892))
        );
        assert_eq!(
            parse_http_proxy_server("http=127.0.0.1:7890;socks=127.0.0.1:7891"),
            Some(("127.0.0.1".into(), 7890))
        );
        assert_eq!(parse_http_proxy_server("socks5://127.0.0.1:1080"), None);
        assert_eq!(parse_http_proxy_server(""), None);
    }

    #[test]
    fn host_matches_proxy_override_supports_wildcards_and_local() {
        let ov = "localhost;*.local;127.*;*bilibili.com;<local>";
        assert!(host_matches_proxy_override("localhost", ov));
        assert!(host_matches_proxy_override("foo.local", ov));
        assert!(host_matches_proxy_override("127.0.0.1", ov));
        assert!(host_matches_proxy_override("api.bilibili.com", ov));
        assert!(host_matches_proxy_override("intranet", ov));
        assert!(!host_matches_proxy_override("imap.gmail.com", ov));
        assert!(!host_matches_proxy_override("imap.qq.com", ov));
    }

    #[test]
    fn connect_via_http_proxy_tunnels_without_overreading_payload() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut sock, _) = listener.accept().unwrap();
            let mut buf = [0u8; 256];
            let n = sock.read(&mut buf).unwrap();
            let req = String::from_utf8_lossy(&buf[..n]);
            assert!(req.starts_with("CONNECT imap.gmail.com:993 HTTP/1.1\r\n"));
            // Send proxy 200 headers immediately followed by server greeting in one write
            sock.write_all(
                b"HTTP/1.1 200 Connection established\r\nProxy-Agent: test\r\n\r\n* OK Gimap ready\r\n",
            )
            .unwrap();
        });

        let mut stream =
            connect_via_http_proxy("127.0.0.1", port, "imap.gmail.com", 993, Duration::from_secs(3))
                .unwrap();
        let greeting = read_single_line(&mut stream, 256).unwrap();
        assert_eq!(greeting, b"* OK Gimap ready\r\n");
        server.join().unwrap();
    }

    #[test]
    fn local_proxy_bridge_relays_bidirectionally_and_stops_cleanly() {
        let remote_listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let remote_port = remote_listener.local_addr().unwrap().port();
        let remote_thread = std::thread::spawn(move || {
            let (mut s, _) = remote_listener.accept().unwrap();
            s.write_all(b"220 ready\r\n").unwrap();
            let mut buf = [0u8; 16];
            let n = s.read(&mut buf).unwrap();
            assert_eq!(&buf[..n], b"QUIT\r\n");
            s.write_all(b"221 bye\r\n").unwrap();
        });

        let upstream = TcpStream::connect(("127.0.0.1", remote_port)).unwrap();
        let bridge = LocalProxyBridge::start(
            upstream,
            "127.0.0.1".into(),
            remote_port,
            "smtp.example.com".into(),
            465,
        )
        .unwrap();

        let mut client = TcpStream::connect(("127.0.0.1", bridge.port())).unwrap();
        assert_eq!(read_single_line(&mut client, 64).unwrap(), b"220 ready\r\n");
        client.write_all(b"QUIT\r\n").unwrap();
        assert_eq!(read_single_line(&mut client, 64).unwrap(), b"221 bye\r\n");
        drop(client);
        drop(bridge);
        remote_thread.join().unwrap();
    }

    #[test]
    fn xoauth2_authenticator_sends_sasl_token_and_acks_error_challenge() {
        use imap::Authenticator;
        let auth = XOAuth2Auth {
            user: "alice@gmail.com".into(),
            access_token: "ya29.test-token".into(),
        };
        assert_eq!(
            auth.process(b""),
            "user=alice@gmail.com\x01auth=Bearer ya29.test-token\x01\x01"
        );
        assert_eq!(auth.process(br#"{"status":"400"}"#), "");

        let transport = MockImapTransport {
            pending_read: b"* OK Gimap ready\r\n".iter().copied().collect(),
            responses: std::collections::VecDeque::from([
                b"+ \r\n".to_vec(),
                b"a1 OK alice@gmail.com authenticated (Success)\r\n".to_vec(),
            ]),
            written: Vec::new(),
        };
        let filter_id = Arc::new(AtomicBool::new(false));
        let mut client = imap::Client::new(ImapStream::new(transport, filter_id));
        client.read_greeting().unwrap();
        let _session = client.authenticate("XOAUTH2", &auth).unwrap();
    }

    #[test]
    fn stored_account_prefers_imap_password_by_default_and_supports_oauth_switch() {
        let mut acc = StoredAccount {
            email: "alice@gmail.com".into(),
            display_name: "Gmail".into(),
            sender_name: String::new(),
            username: String::new(),
            password_dpapi_hex: "enc-pass".into(),
            auth_mode: String::new(),
            oauth_refresh_dpapi_hex: "enc-refresh".into(),
            imap_host: "imap.gmail.com".into(),
            imap_port: 993,
            imap_security: "tls".into(),
            smtp_host: "smtp.gmail.com".into(),
            smtp_port: 465,
            smtp_security: "tls".into(),
            mailbox: "INBOX".into(),
            notify: true,
            color: "#2563eb".into(),
        };
        assert!(!acc.uses_google_oauth());
        assert_eq!(acc.normalized_auth_mode(), AUTH_MODE_PASSWORD);

        acc.auth_mode = AUTH_MODE_PASSWORD.into();
        assert!(!acc.uses_google_oauth());

        acc.auth_mode = AUTH_MODE_GOOGLE_OAUTH.into();
        assert!(acc.uses_google_oauth());
        assert_eq!(acc.normalized_auth_mode(), AUTH_MODE_GOOGLE_OAUTH);

        acc.oauth_refresh_dpapi_hex.clear();
        assert!(!acc.uses_google_oauth());

        acc.password_dpapi_hex.clear();
        acc.oauth_refresh_dpapi_hex = "enc-refresh".into();
        acc.auth_mode.clear();
        assert!(acc.uses_google_oauth());
    }
}
