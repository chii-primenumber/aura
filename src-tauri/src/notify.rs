use std::sync::OnceLock;
use winole::{
    core::{w, HSTRING, PCWSTR},
    Data::Xml::Dom::XmlDocument,
    UI::Notifications::{ToastNotification, ToastNotificationManager},
    Win32::{
        Foundation::{ERROR_SUCCESS, RPC_E_CHANGED_MODE},
        System::{
            Registry::{
                RegCloseKey, RegCreateKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
                KEY_SET_VALUE, REG_OPTION_NON_VOLATILE, REG_SZ,
            },
            WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
        },
    },
};

pub const AUMID: &str = "com.aurafolders.desktop";

pub fn xml_escape(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c if c < ' ' && c != '\n' && c != '\r' && c != '\t' => {}
            c => out.push(c),
        }
    }
    out
}

fn ensure_aumid_registered() {
    static REGISTERED: OnceLock<()> = OnceLock::new();
    REGISTERED.get_or_init(|| unsafe {
        let mut hkey = HKEY::default();
        let subkey = w!(r"Software\Classes\AppUserModelId\com.aurafolders.desktop");
        if RegCreateKeyExW(
            HKEY_CURRENT_USER,
            subkey,
            None,
            PCWSTR::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_SET_VALUE,
            None,
            &mut hkey,
            None,
        ) == ERROR_SUCCESS
        {
            let name: Vec<u16> = "Aura\0".encode_utf16().collect();
            let bytes = std::slice::from_raw_parts(name.as_ptr() as *const u8, name.len() * 2);
            let _ = RegSetValueExW(hkey, w!("DisplayName"), None, REG_SZ, Some(bytes));
            let _ = RegCloseKey(hkey);
        }
    });
}

pub fn build_toast_xml(header: &str, title: &str, body: &str, sound_event: &str) -> String {
    let h = xml_escape(header.trim());
    let t = xml_escape(title.trim());
    let b = xml_escape(body.trim());
    let sound = xml_escape(sound_event.trim());
    let content = if b.is_empty() {
        format!(r#"<text>{h}</text><text>{t}</text>"#)
    } else {
        format!(r#"<text>{h}</text><text>{t}</text><text>{b}</text>"#)
    };
    format!(
        r#"<toast><visual><binding template="ToastGeneric">{content}</binding></visual><audio src="{sound}"/></toast>"#
    )
}

pub fn send_toast(header: &str, title: &str, body: &str, sound_event: &str) -> Result<(), String> {
    struct Apartment(bool);
    impl Drop for Apartment {
        fn drop(&mut self) {
            if self.0 {
                unsafe { RoUninitialize() };
            }
        }
    }
    ensure_aumid_registered();
    let _apt = match unsafe { RoInitialize(RO_INIT_MULTITHREADED) } {
        Ok(()) => Apartment(true),
        Err(e) if e.code() == RPC_E_CHANGED_MODE => Apartment(false),
        Err(e) => return Err(e.to_string()),
    };

    let xml = build_toast_xml(header, title, body, sound_event);
    let doc = XmlDocument::new().map_err(|e| e.to_string())?;
    doc.LoadXml(&HSTRING::from(xml))
        .map_err(|e| e.to_string())?;
    let toast = ToastNotification::CreateToastNotification(&doc).map_err(|e| e.to_string())?;
    let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(AUMID))
        .map_err(|e| e.to_string())?;
    notifier.Show(&toast).map_err(|e| e.to_string())
}
