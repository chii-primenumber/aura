//! WinHTTP uses the Windows trust store and proxy settings. No persistent client at startup.
use super::Result;
use serde_json::{json, Value};
use std::{
    ffi::c_void,
    ptr::{null, null_mut},
};
use windows_sys::Win32::Networking::WinHttp::*;

struct Handle(*mut c_void);
impl Drop for Handle {
    fn drop(&mut self) {
        unsafe {
            WinHttpCloseHandle(self.0);
        }
    }
}
fn network_error() -> String {
    format!(
        "Google 网络连接失败（{}）",
        std::io::Error::last_os_error().raw_os_error().unwrap_or(0)
    )
}
fn handle(p: *mut c_void) -> Result<Handle> {
    if p.is_null() {
        Err(network_error())
    } else {
        Ok(Handle(p))
    }
}
fn check(ok: i32) -> Result<()> {
    if ok == 0 {
        Err(network_error())
    } else {
        Ok(())
    }
}
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}

pub struct Response(pub u32, pub Value);
impl Response {
    pub fn value(self) -> Result<Value> {
        match self.0 {
            200..=299 => Ok(self.1),
            400 if self.1["error"] == "invalid_grant" => {
                Err("Google 授权已过期，请重新登录".into())
            }
            401 => Err("Google 登录失效，请重新登录".into()),
            403 => Err("Google 拒绝访问，请检查 API、授权范围或日历权限".into()),
            409 | 412 => Err("云端内容有变化，将在下次同步时合并".into()),
            429 => Err("Google 请求过于频繁，请稍后重试".into()),
            code => Err(format!("Google 请求失败（HTTP {code}）")),
        }
    }
}
pub struct Client(Handle);
impl Client {
    pub fn new() -> Result<Self> {
        unsafe {
            let h = handle(WinHttpOpen(
                wide("Aura/1.0").as_ptr(),
                WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                null(),
                null(),
                0,
            ))?;
            check(WinHttpSetTimeouts(h.0, 8000, 10000, 15000, 20000))?;
            Ok(Self(h))
        }
    }
    pub fn request(
        &self,
        host: &str,
        method: &str,
        path: &str,
        headers: &str,
        body: &str,
    ) -> Result<Response> {
        // Hosts and methods are constants supplied by this module's callers.
        unsafe {
            let conn = handle(WinHttpConnect(self.0 .0, wide(host).as_ptr(), 443, 0))?;
            let req = handle(WinHttpOpenRequest(
                conn.0,
                wide(method).as_ptr(),
                wide(path).as_ptr(),
                null(),
                null(),
                null(),
                WINHTTP_FLAG_SECURE,
            ))?;
            let policy = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
            check(WinHttpSetOption(
                req.0,
                WINHTTP_OPTION_REDIRECT_POLICY,
                (&policy as *const u32).cast(),
                4,
            ))?;
            let n = body.len() as u32;
            check(WinHttpSendRequest(
                req.0,
                wide(headers).as_ptr(),
                u32::MAX,
                if n == 0 { null() } else { body.as_ptr().cast() },
                n,
                n,
                0,
            ))?;
            check(WinHttpReceiveResponse(req.0, null_mut()))?;
            let mut status = 0u32;
            check(WinHttpQueryHeaders(
                req.0,
                WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                null(),
                (&mut status as *mut u32).cast(),
                &mut 4,
                null_mut(),
            ))?;
            let mut data = Vec::new();
            let mut buf = [0u8; 16384];
            loop {
                let mut count = 0;
                check(WinHttpReadData(
                    req.0,
                    buf.as_mut_ptr().cast(),
                    buf.len() as u32,
                    &mut count,
                ))?;
                if count == 0 {
                    break;
                }
                data.extend_from_slice(&buf[..count as usize]);
                if data.len() > 32 * 1024 * 1024 {
                    return Err("Google 响应过大".into());
                }
            }
            let value = if data.is_empty() {
                json!({})
            } else {
                serde_json::from_slice(&data)
                    .map_err(|_| format!("Google 响应无效（HTTP {status}）"))?
            };
            Ok(Response(status, value))
        }
    }
}
pub fn encode(fields: &[(&str, &str)]) -> String {
    url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs(fields.iter().copied())
        .finish()
}

#[cfg(test)]
#[test]
#[ignore = "Live, anonymous public Google discovery document only"]
fn check_public_google_connection() {
    let v = Client::new()
        .unwrap()
        .request(
            "accounts.google.com",
            "GET",
            "/.well-known/openid-configuration",
            "",
            "",
        )
        .unwrap()
        .value()
        .unwrap();
    assert_eq!(v["token_endpoint"], "https://oauth2.googleapis.com/token");
}
