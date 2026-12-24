use serde::Serialize;
use sha1::{Digest, Sha1};
use std::{
    collections::{HashMap, VecDeque},
    sync::Mutex,
    time::{Duration, Instant},
};
use winole::{
    core::{w, BSTR, PCWSTR},
    Devices::Radios::{Radio, RadioKind, RadioState},
    Media::Control::{
        GlobalSystemMediaTransportControlsSessionManager as MediaManager,
        GlobalSystemMediaTransportControlsSessionMediaProperties as MediaProps,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    },
    Storage::Streams::DataReader,
    Win32::{
        Devices::Display::{
            DestroyPhysicalMonitors, GetMonitorBrightness,
            GetNumberOfPhysicalMonitorsFromHMONITOR, GetPhysicalMonitorsFromHMONITOR,
            SetMonitorBrightness, PHYSICAL_MONITOR,
        },
        Foundation::{ERROR_SUCCESS, LPARAM, POINT, RPC_E_CHANGED_MODE, WPARAM},
        Graphics::Gdi::{MonitorFromPoint, MONITOR_DEFAULTTOPRIMARY},
        Media::Audio::{
            eCapture, eConsole, eRender, EDataFlow, Endpoints::IAudioEndpointVolume,
            IMMDeviceEnumerator, MMDeviceEnumerator,
        },
        Storage::FileSystem::GetDiskFreeSpaceExW,
        System::{
            Com::{
                CoCreateInstance, CoSetProxyBlanket, CLSCTX_ALL, CLSCTX_INPROC_SERVER, EOAC_NONE,
                RPC_C_AUTHN_LEVEL_CALL, RPC_C_IMP_LEVEL_IMPERSONATE,
            },
            Performance::*,
            Power::{GetSystemPowerStatus, SetSuspendState, SYSTEM_POWER_STATUS},
            Registry::{
                RegCloseKey, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY,
                HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE, REG_DWORD,
            },
            Rpc::{RPC_C_AUTHN_WINNT, RPC_C_AUTHZ_NONE},
            Shutdown::LockWorkStation,
            SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX},
            Variant::{VariantClear, VARIANT, VT_BSTR, VT_I4, VT_UI1, VT_UI4},
            WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
            Wmi::{
                IWbemClassObject, IWbemLocator, WbemLocator, WBEM_FLAG_FORWARD_ONLY,
                WBEM_FLAG_RETURN_IMMEDIATELY, WBEM_GENERIC_FLAG_TYPE, WBEM_INFINITE,
            },
        },
        UI::{
            Input::KeyboardAndMouse::{
                SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS,
                KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_LWIN, VK_V,
            },
            Shell::{SHEmptyRecycleBinW, SHQueryRecycleBinW, ShellExecuteW, SHQUERYRBINFO},
            WindowsAndMessaging::{
                SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, SW_SHOWNORMAL,
                WM_SETTINGCHANGE,
            },
        },
    },
};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    title: String,
    artist: String,
    cover: Option<String>,
    playing: bool,
    previous: bool,
    next: bool,
    toggle: bool,
    position_ms: i64,
    duration_ms: i64,
    position_updated_at_ms: i64,
    can_seek: bool,
}

const WINRT_EPOCH_DIFF_100NS: i64 = 116_444_736_000_000_000;

fn unix_ms_now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn winrt_datetime_to_unix_ms(universal_time_100ns: i64) -> i64 {
    if universal_time_100ns <= WINRT_EPOCH_DIFF_100NS {
        return unix_ms_now();
    }
    (universal_time_100ns - WINRT_EPOCH_DIFF_100NS) / 10_000
}

const MAX_COVER_BYTES: usize = 8 * 1024 * 1024;
const COVER_CHUNK_BYTES: usize = 65536;
const MAX_CACHED_COVERS: usize = 4;
const COVER_RETRY_AFTER: Duration = Duration::from_secs(3);
const COVER_REFRESH_INTERVAL: Duration = Duration::from_secs(15);

#[derive(Default)]
struct CoverState {
    last_key: String,
    last_hash: Option<String>,
    last_fetched: Option<Instant>,
    retry_after_first: bool,
    entries: VecDeque<(String, &'static str, Vec<u8>)>,
}

static COVER_CACHE: Mutex<Option<CoverState>> = Mutex::new(None);

fn detect_image_mime(bytes: &[u8], content_type: &str) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Some("image/png");
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some("image/jpeg");
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some("image/gif");
    }
    if bytes.starts_with(&[0x42, 0x4D]) {
        return Some("image/bmp");
    }
    if bytes.starts_with(&[0x00, 0x00, 0x01, 0x00]) {
        return Some("image/x-icon");
    }
    if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        let brand = &bytes[8..12];
        if brand == b"avif" || brand == b"avis" {
            return Some("image/avif");
        }
    }

    let ct = content_type.trim().to_ascii_lowercase();
    let mime = ct.split(';').next().unwrap_or("").trim();
    match mime {
        "image/png" => Some("image/png"),
        "image/jpeg" | "image/jpg" => Some("image/jpeg"),
        "image/webp" => Some("image/webp"),
        "image/gif" => Some("image/gif"),
        "image/bmp" => Some("image/bmp"),
        "image/avif" => Some("image/avif"),
        "image/svg+xml" => Some("image/svg+xml"),
        _ => None,
    }
}

fn read_thumbnail(props: &MediaProps) -> Option<(&'static str, Vec<u8>)> {
    let thumb = props.Thumbnail().ok()?;
    let stream = thumb.OpenReadAsync().ok()?.join().ok()?;
    let reported_ct = stream
        .ContentType()
        .ok()
        .map(|s| s.to_string())
        .unwrap_or_default();
    let size_hint = stream.Size().ok().unwrap_or(0);
    if size_hint > MAX_COVER_BYTES as u64 {
        let _ = stream.Close();
        return None;
    }

    let input = match stream.GetInputStreamAt(0) {
        Ok(i) => i,
        Err(_) => {
            let _ = stream.Close();
            return None;
        }
    };
    let reader = match DataReader::CreateDataReader(&input) {
        Ok(r) => r,
        Err(_) => {
            let _ = stream.Close();
            return None;
        }
    };

    let mut data = Vec::with_capacity((size_hint as usize).min(256 * 1024));
    while data.len() < MAX_COVER_BYTES {
        let remaining = (MAX_COVER_BYTES - data.len()).min(COVER_CHUNK_BYTES) as u32;
        let Ok(op) = reader.LoadAsync(remaining) else {
            break;
        };
        let Ok(loaded) = op.join() else {
            break;
        };
        if loaded == 0 {
            break;
        }
        let mut chunk = vec![0u8; loaded as usize];
        if reader.ReadBytes(&mut chunk).is_err() {
            break;
        }
        data.extend_from_slice(&chunk);
    }

    let _ = reader.Close();
    let _ = stream.Close();

    if data.len() < 16 {
        return None;
    }
    let mime = detect_image_mime(&data, &reported_ct)?;
    Some((mime, data))
}

fn resolve_cover(track_key: String, props: &MediaProps) -> Option<String> {
    let now = Instant::now();
    let (should_fetch, cached_hash) = {
        let mut guard = COVER_CACHE.lock().ok()?;
        let state = guard.get_or_insert_with(CoverState::default);
        if state.last_key != track_key {
            (true, None)
        } else {
            let elapsed = state
                .last_fetched
                .map(|t| now.saturating_duration_since(t))
                .unwrap_or(COVER_REFRESH_INTERVAL);
            if state.retry_after_first && elapsed >= COVER_RETRY_AFTER {
                state.retry_after_first = false;
                (true, state.last_hash.clone())
            } else if elapsed >= COVER_REFRESH_INTERVAL {
                (true, state.last_hash.clone())
            } else {
                (false, state.last_hash.clone())
            }
        }
    };

    if !should_fetch {
        return cached_hash.map(|h| format!("http://aura-media.localhost/cover/{h}"));
    }

    let fetched = read_thumbnail(props);
    let mut guard = COVER_CACHE.lock().ok()?;
    let state = guard.get_or_insert_with(CoverState::default);
    let is_new_track = state.last_key != track_key;
    state.last_key = track_key;
    state.last_fetched = Some(now);
    if is_new_track {
        state.retry_after_first = true;
    }

    match fetched {
        Some((mime, bytes)) => {
            let hash = hex::encode(Sha1::digest(&bytes));
            if !state.entries.iter().any(|(h, _, _)| h == &hash) {
                state.entries.push_back((hash.clone(), mime, bytes));
                while state.entries.len() > MAX_CACHED_COVERS {
                    state.entries.pop_front();
                }
            }
            state.last_hash = Some(hash.clone());
            Some(format!("http://aura-media.localhost/cover/{hash}"))
        }
        None => {
            state.last_hash = None;
            None
        }
    }
}

fn clear_active_cover_track() {
    if let Ok(mut guard) = COVER_CACHE.lock() {
        if let Some(state) = guard.as_mut() {
            state.last_key.clear();
            state.last_hash = None;
            state.last_fetched = None;
            state.retry_after_first = false;
        }
    }
}

pub fn media_cover(hash: &str) -> Option<(&'static str, Vec<u8>)> {
    let guard = COVER_CACHE.lock().ok()?;
    let state = guard.as_ref()?;
    state
        .entries
        .iter()
        .find(|(h, _, _)| h == hash)
        .map(|(_, mime, bytes)| (*mime, bytes.clone()))
}

#[path = "media_worker.rs"]
mod media_worker;

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { RoUninitialize() }
    }
}

// Release the manager before leaving the MTA (field declaration order).
struct MediaClient {
    manager: MediaManager,
    _apartment: Apartment,
}

impl MediaClient {
    fn connect() -> Result<Self, String> {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map_err(|e| e.to_string())?;
        let apartment = Apartment;
        let manager = MediaManager::RequestAsync()
            .and_then(|op| op.join())
            .map_err(|e| e.to_string())?;
        Ok(Self { manager, _apartment: apartment })
    }

    fn execute(&self, action: &str, position_ms: Option<i64>) -> winole::core::Result<Option<Track>> {
        let session = match self.manager.GetCurrentSession() {
            Ok(session) => session,
            // windows-core maps a successful null interface to Error::empty().
            Err(e) if e.code().0 == 0 => {
                if action == "read" {
                    clear_active_cover_track();
                }
                return Ok(None);
            }
            Err(e) => return Err(e),
        };
        let info = session.GetPlaybackInfo()?;
        let controls = info.Controls()?;
        let playing = info.PlaybackStatus()? == Status::Playing;
        if action != "read" {
            let result = match action {
                "previous" => session.TrySkipPreviousAsync()?,
                "next" => session.TrySkipNextAsync()?,
                "play" => session.TryPlayAsync()?,
                "pause" => session.TryPauseAsync()?,
                "seek" => session.TryChangePlaybackPositionAsync(position_ms.unwrap_or(0).max(0).saturating_mul(10_000))?,
                "toggle" if controls.IsPlayPauseToggleEnabled()? => {
                    session.TryTogglePlayPauseAsync()?
                }
                "toggle" if playing => session.TryPauseAsync()?,
                "toggle" => session.TryPlayAsync()?,
                _ => {
                    return Err(winole::core::Error::from_hresult(
                        winole::Win32::Foundation::E_INVALIDARG,
                    ))
                }
            }
            .join()?;
            if !result {
                return Err(winole::core::Error::from_hresult(
                    winole::Win32::Foundation::E_FAIL,
                ));
            }
            return Ok(None);
        }
        let props = session.TryGetMediaPropertiesAsync()?.join()?;
        let title = props.Title()?.to_string();
        let artist = props.Artist()?.to_string();
        let album = props.AlbumTitle().map(|s| s.to_string()).unwrap_or_default();
        let app_id = session
            .SourceAppUserModelId()
            .map(|s| s.to_string())
            .unwrap_or_default();
        let track_key = format!("{app_id}\0{title}\0{artist}\0{album}");
        let cover = resolve_cover(track_key, &props);
        let (position_ms, duration_ms, position_updated_at_ms) = session
            .GetTimelineProperties()
            .ok()
            .map(|tl| {
                let start_ms = tl.StartTime().map(|d| d.Duration / 10_000).unwrap_or(0);
                let end_ms = tl.EndTime().map(|d| d.Duration / 10_000).unwrap_or(0);
                let pos_ms = tl.Position().map(|d| d.Duration / 10_000).unwrap_or(0);
                let updated_ms = tl
                    .LastUpdatedTime()
                    .map(|dt| winrt_datetime_to_unix_ms(dt.UniversalTime))
                    .unwrap_or_else(|_| unix_ms_now());
                let dur = (end_ms - start_ms).max(0);
                let pos = (pos_ms - start_ms).max(0).min(if dur > 0 { dur } else { i64::MAX });
                (pos, dur, updated_ms)
            })
            .unwrap_or((0, 0, unix_ms_now()));
        let can_seek = controls.IsPlaybackPositionEnabled().unwrap_or(false) && duration_ms > 0;
        Ok(Some(Track {
            title,
            artist,
            cover,
            playing,
            previous: controls.IsPreviousEnabled()?,
            next: controls.IsNextEnabled()?,
            toggle: controls.IsPlayPauseToggleEnabled()?
                || if playing {
                    controls.IsPauseEnabled()?
                } else {
                    controls.IsPlayEnabled()?
                },
            position_ms,
            duration_ms,
            position_updated_at_ms,
            can_seek,
        }))
    }
}

type MediaReply = media_worker::Reply<Option<Track>>;

fn request_media(action: &str, position_ms: Option<i64>) -> Result<MediaReply, String> {
    use std::sync::OnceLock;
    static WORKER: OnceLock<Result<media_worker::Worker<Option<Track>>, String>> = OnceLock::new();
    let worker = WORKER.get_or_init(|| {
        media_worker::Worker::start(MediaClient::connect, |client, action, position| {
            client.execute(action, position).map_err(|e| e.to_string())
        })
    });
    worker.as_ref().map_err(Clone::clone)?.submit(action, position_ms)
}

pub(crate) fn media_exec(action: &str, position_ms: Option<i64>) -> Result<Option<Track>, String> {
    request_media(action, position_ms)?.wait()
}

#[tauri::command]
pub async fn media_session(action: String, position_ms: Option<i64>) -> Result<Option<Track>, String> {
    // Reject excess work before allocating a Tauri blocking task.
    let reply = request_media(&action, position_ms)?;
    tauri::async_runtime::spawn_blocking(move || reply.wait())
        .await
        .map_err(|e| e.to_string())?
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Metrics {
    cpu: Option<f64>,
    gpu: Option<f64>,
    ram: Option<f64>,
    disk: Option<f64>,
    ram_total: Option<f64>,
    disk_total: Option<f64>,
    vram: Option<f64>,
    vram_total: Option<f64>,
    gpu_temp: Option<f64>,
    zone_temp: Option<f64>,
    cpu_temp: Option<f64>,
}

const GIB: f64 = 1073741824.0;

// Load the optional NVIDIA driver library only from the Windows system directory.
struct Nvidia(libloading::Library);
impl Nvidia {
    fn open() -> Option<Self> {
        let mut buf = [0u16; 1024];
        let len = unsafe {
            winole::Win32::System::SystemInformation::GetSystemDirectoryW(Some(&mut buf))
        } as usize;
        if len == 0 || len >= buf.len() {
            return None;
        }
        let path = std::path::PathBuf::from(String::from_utf16(&buf[..len]).ok()?).join("nvml.dll");
        unsafe {
            let lib = libloading::Library::new(path).ok()?;
            let init = lib
                .get::<unsafe extern "C" fn() -> i32>(b"nvmlInit_v2")
                .ok()?;
            (init() == 0).then(|| Self(lib))
        }
    }
    fn sample(&self, out: &mut Metrics) -> Option<()> {
        type Device = *mut std::ffi::c_void;
        #[repr(C)]
        #[derive(Default)]
        struct Memory {
            total: u64,
            free: u64,
            used: u64,
        }
        #[repr(C)]
        #[derive(Default)]
        struct Usage {
            gpu: u32,
            memory: u32,
        }
        unsafe {
            let get = self
                .0
                .get::<unsafe extern "C" fn(u32, *mut Device) -> i32>(
                    b"nvmlDeviceGetHandleByIndex_v2",
                )
                .ok()?;
            let mut device = std::ptr::null_mut();
            if get(0, &mut device) != 0 || device.is_null() {
                return None;
            }
            if let Ok(read) = self
                .0
                .get::<unsafe extern "C" fn(Device, u32, *mut u32) -> i32>(
                    b"nvmlDeviceGetTemperature",
                )
            {
                let mut value = 0;
                if read(device, 0, &mut value) == 0 && value <= 130 {
                    out.gpu_temp = Some(value as f64);
                }
            }
            if let Ok(read) = self
                .0
                .get::<unsafe extern "C" fn(Device, *mut Usage) -> i32>(
                    b"nvmlDeviceGetUtilizationRates",
                )
            {
                let mut value = Usage::default();
                if read(device, &mut value) == 0 && value.gpu <= 100 {
                    out.gpu = Some(value.gpu as f64);
                }
            }
            if let Ok(read) = self
                .0
                .get::<unsafe extern "C" fn(Device, *mut Memory) -> i32>(b"nvmlDeviceGetMemoryInfo")
            {
                let mut value = Memory::default();
                if read(device, &mut value) == 0 && value.total > 0 {
                    out.vram = Some(value.used as f64 / GIB);
                    out.vram_total = Some(value.total as f64 / GIB);
                }
            }
        }
        Some(())
    }
}
impl Drop for Nvidia {
    fn drop(&mut self) {
        unsafe {
            if let Ok(end) = self.0.get::<unsafe extern "C" fn() -> i32>(b"nvmlShutdown") {
                end();
            }
        }
    }
}

struct Counters {
    query: PDH_HQUERY,
    cpu: PDH_HCOUNTER,
    gpu: PDH_HCOUNTER,
    zone: PDH_HCOUNTER,
}
impl Counters {
    fn open() -> Option<Self> {
        unsafe {
            let mut query = PDH_HQUERY::default();
            if PdhOpenQueryW(PCWSTR::null(), 0, &mut query) != 0 {
                return None;
            }
            let add = |path: PCWSTR| {
                let mut counter = PDH_HCOUNTER::default();
                if PdhAddEnglishCounterW(query, path, 0, &mut counter) == 0 {
                    counter
                } else {
                    PDH_HCOUNTER::default()
                }
            };
            Some(Self {
                query,
                cpu: add(w!(r"\Processor(_Total)\% Processor Time")),
                gpu: PDH_HCOUNTER::default(),
                zone: add(w!(
                    r"\Thermal Zone Information(*)\High Precision Temperature"
                )),
            })
        }
    }
    fn values(&self, counter: PDH_HCOUNTER) -> Vec<(String, f64)> {
        if counter.0.is_null() {
            return vec![];
        }
        let (mut bytes, mut count) = (0, 0);
        unsafe {
            if PdhGetFormattedCounterArrayW(counter, PDH_FMT_DOUBLE, &mut bytes, &mut count, None)
                != PDH_MORE_DATA
                || bytes > 16 * 1024 * 1024
            {
                return vec![];
            }
            let n = (bytes as usize).div_ceil(std::mem::size_of::<PDH_FMT_COUNTERVALUE_ITEM_W>());
            let mut data = vec![PDH_FMT_COUNTERVALUE_ITEM_W::default(); n];
            if n == 0
                || PdhGetFormattedCounterArrayW(
                    counter,
                    PDH_FMT_DOUBLE,
                    &mut bytes,
                    &mut count,
                    Some(data.as_mut_ptr()),
                ) != 0
            {
                return vec![];
            }
            data.iter()
                .take(count as usize)
                .filter_map(|v| {
                    let val = v.FmtValue;
                    if val.CStatus > 1 || v.szName.is_null() {
                        return None;
                    }
                    let x = val.Anonymous.doubleValue;
                    x.is_finite()
                        .then(|| (v.szName.to_string().unwrap_or_default(), x))
                })
                .collect()
        }
    }
    fn sample(&mut self, out: &mut Metrics) {
        // PDH collects every registered counter even when its value isn't read.
        // Keep the expensive per-process wildcard only while NVML is unavailable.
        unsafe {
            if out.gpu.is_none() && self.gpu.0.is_null() {
                let mut handle = PDH_HCOUNTER::default();
                if PdhAddEnglishCounterW(self.query, w!(r"\GPU Engine(*)\Utilization Percentage"), 0, &mut handle) == 0 {
                    self.gpu = handle;
                }
            } else if out.gpu.is_some() && !self.gpu.0.is_null() && PdhRemoveCounter(self.gpu) == 0 {
                self.gpu = PDH_HCOUNTER::default();
            }
        }
        if unsafe { PdhCollectQueryData(self.query) } != 0 {
            return;
        }
        out.cpu = self.values(self.cpu).first().map(|v| v.1.clamp(0., 100.));
        if out.gpu.is_none() {
            let mut engines = HashMap::new();
            for (name, usage) in self.values(self.gpu) {
                if let Some((_, engine)) = name.split_once("_luid_") {
                    *engines.entry(engine.to_owned()).or_insert(0.) += usage;
                }
            }
            out.gpu = engines
                .into_values()
                .reduce(f64::max)
                .map(|v| v.clamp(0., 100.));
        }
        out.zone_temp = self
            .values(self.zone)
            .iter()
            .map(|v| v.1 / 10. - 273.15)
            .filter(|t| (0.0..=130.0).contains(t))
            .reduce(f64::max);
    }
}
impl Drop for Counters {
    fn drop(&mut self) {
        unsafe {
            PdhCloseQuery(self.query);
        }
    }
}

fn capacities(out: &mut Metrics) {
    unsafe {
        let mut mem = MEMORYSTATUSEX {
            dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
            ..Default::default()
        };
        if GlobalMemoryStatusEx(&mut mem).is_ok() && mem.ullTotalPhys > 0 {
            out.ram_total = Some(mem.ullTotalPhys as f64 / GIB);
            out.ram = Some(100. * (1. - mem.ullAvailPhys as f64 / mem.ullTotalPhys as f64));
        }
        let drive = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".to_string());
        let path = winole::core::HSTRING::from(format!("{drive}\\"));
        let (mut total, mut free) = (0, 0);
        if GetDiskFreeSpaceExW(&path, None, Some(&mut total), Some(&mut free)).is_ok() && total > 0
        {
            out.disk = Some(100. * (1. - free as f64 / total as f64));
            out.disk_total = Some(total as f64 / GIB);
        }
    }
}

// Optional read-only CPU sources. Never substitute an ACPI thermal zone for a CPU die.
fn cpu_sensor() -> Option<f64> {
    use std::os::windows::process::CommandExt;
    let script = r#"
$ErrorActionPreference='SilentlyContinue'
foreach ($ns in 'root\LibreHardwareMonitor','root\OpenHardwareMonitor') {
  $sensor = Get-CimInstance -Namespace $ns -ClassName Sensor -Filter "SensorType='Temperature'" |
    Where-Object { $_.Identifier -match '/(intelcpu|amdcpu|cpu)/' -and $_.Name -match 'Package|Tctl|Tdie|Core Max' } |
    Sort-Object Value -Descending | Select-Object -First 1
  if ($null -ne $sensor.Value) { [math]::Round($sensor.Value); exit }
}
$acer = Get-CimInstance -Namespace root\wmi -ClassName AcerGamingFunction | Select-Object -First 1
if ($acer) {
  $v=(Invoke-CimMethod -InputObject $acer -MethodName GetGamingSysInfo -Arguments @{gmInput=[uint32]257}).gmOutput
  if ($null -ne $v -and ($v -band 255) -eq 0) { ($v -shr 8) -band 65535 }
}"#;
    let exe = std::path::PathBuf::from(std::env::var_os("SystemRoot")?)
        .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let result = std::process::Command::new(exe)
        .creation_flags(0x08000000)
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .output()
        .ok()?;
    String::from_utf8(result.stdout)
        .ok()?
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|v| (1.0..=130.0).contains(v))
}

// A single sampling thread owns the PDH handles. Release them and the GPU
// library after the last resource card disappears.
type Reply = std::sync::mpsc::Sender<Metrics>;
fn sample() -> Result<Metrics, String> {
    use std::sync::mpsc::channel;
    static WORKER: Mutex<Option<std::sync::mpsc::Sender<Reply>>> = Mutex::new(None);
    let (tx, rx) = channel();
    let mut worker = WORKER.lock().map_err(|_| "采样失败")?;
    if !worker.as_ref().is_some_and(|s| s.send(tx.clone()).is_ok()) {
        let (send, requests) = channel::<Reply>();
        send.send(tx).unwrap();
        *worker = Some(send);
        std::thread::spawn(move || {
            let nv = Nvidia::open();
            let mut counters = Counters::open();
            let mut probe = None::<std::thread::JoinHandle<Option<f64>>>;
            let mut cpu_temp = None;
            let mut refresh = Instant::now();
            while let Ok(reply) = requests.recv_timeout(Duration::from_secs(12)) {
                let mut out = Metrics::default();
                if probe.as_ref().is_some_and(|p| p.is_finished()) {
                    cpu_temp = probe.take().and_then(|p| p.join().ok()).flatten();
                    refresh = Instant::now()
                        + Duration::from_secs(if cpu_temp.is_some() { 10 } else { 120 });
                }
                if probe.is_none() && Instant::now() >= refresh {
                    probe = Some(std::thread::spawn(cpu_sensor));
                }
                out.cpu_temp = cpu_temp;
                capacities(&mut out);
                if let Some(n) = &nv {
                    n.sample(&mut out);
                }
                if let Some(c) = &mut counters {
                    c.sample(&mut out);
                }
                let _ = reply.send(out);
            }
        });
    }
    drop(worker);
    rx.recv_timeout(Duration::from_secs(5))
        .map_err(|_| "系统采样超时".into())
}

pub(crate) fn sample_metrics() -> Result<Metrics, String> {
    sample()
}

#[tauri::command]
pub async fn system_metrics() -> Result<Metrics, String> {
    tauri::async_runtime::spawn_blocking(sample)
        .await
        .map_err(|e| e.to_string())?
}

#[derive(Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ControlCenterState {
    volume: Option<u8>,
    muted: bool,
    mic_muted: Option<bool>,
    brightness: Option<u8>,
    wifi: Option<bool>,
    bluetooth: Option<bool>,
    dark_theme: Option<bool>,
    do_not_disturb: Option<bool>,
    recycle_items: u64,
    recycle_bytes: u64,
    battery: Option<u8>,
    charging: bool,
}

struct ComApartment(bool);
impl ComApartment {
    fn init() -> Result<Self, String> {
        let hr = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };
        match hr {
            Ok(()) => Ok(Self(true)),
            Err(e) if e.code() == RPC_E_CHANGED_MODE => Ok(Self(false)),
            Err(e) => Err(e.to_string()),
        }
    }
}
impl Drop for ComApartment {
    fn drop(&mut self) {
        if self.0 {
            unsafe { RoUninitialize() };
        }
    }
}

fn default_audio_endpoint(flow: EDataFlow) -> Option<IAudioEndpointVolume> {
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
        let device = enumerator.GetDefaultAudioEndpoint(flow, eConsole).ok()?;
        device.Activate(CLSCTX_ALL, None).ok()
    }
}

fn audio_read() -> (Option<u8>, bool) {
    let Some(ep) = default_audio_endpoint(eRender) else {
        return (None, false);
    };
    unsafe {
        let level = ep
            .GetMasterVolumeLevelScalar()
            .ok()
            .map(|v| (v * 100.0).round().clamp(0.0, 100.0) as u8);
        let muted = ep.GetMute().map(|b| b.as_bool()).unwrap_or(false);
        (level, muted)
    }
}

fn audio_set_volume(value: u8) {
    let Some(ep) = default_audio_endpoint(eRender) else {
        return;
    };
    let clamped = value.min(100);
    unsafe {
        let _ = ep.SetMasterVolumeLevelScalar(clamped as f32 / 100.0, std::ptr::null());
        if clamped > 0 && ep.GetMute().map(|b| b.as_bool()).unwrap_or(false) {
            let _ = ep.SetMute(false, std::ptr::null());
        }
    }
}

fn audio_toggle_mute() {
    let Some(ep) = default_audio_endpoint(eRender) else {
        return;
    };
    unsafe {
        let muted = ep.GetMute().map(|b| b.as_bool()).unwrap_or(false);
        let _ = ep.SetMute(!muted, std::ptr::null());
    }
}

fn mic_read() -> Option<bool> {
    let ep = default_audio_endpoint(eCapture)?;
    unsafe { ep.GetMute().ok().map(|b| b.as_bool()) }
}

fn mic_toggle() {
    let Some(ep) = default_audio_endpoint(eCapture) else {
        return;
    };
    unsafe {
        let muted = ep.GetMute().map(|b| b.as_bool()).unwrap_or(false);
        let _ = ep.SetMute(!muted, std::ptr::null());
    }
}

fn wmi_connect_root_wmi() -> Option<winole::Win32::System::Wmi::IWbemServices> {
    unsafe {
        let locator: IWbemLocator =
            CoCreateInstance(&WbemLocator, None, CLSCTX_INPROC_SERVER).ok()?;
        let ns = BSTR::from(r"ROOT\WMI");
        let empty = BSTR::new();
        let services = locator
            .ConnectServer(&ns, &empty, &empty, &empty, 0, &empty, None)
            .ok()?;
        let _ = CoSetProxyBlanket(
            &services,
            RPC_C_AUTHN_WINNT,
            RPC_C_AUTHZ_NONE,
            PCWSTR::null(),
            RPC_C_AUTHN_LEVEL_CALL,
            RPC_C_IMP_LEVEL_IMPERSONATE,
            None,
            EOAC_NONE,
        );
        Some(services)
    }
}

fn variant_to_u8(var: &mut VARIANT) -> Option<u8> {
    unsafe {
        let vt = var.Anonymous.Anonymous.vt;
        let out = if vt == VT_UI1 {
            Some(var.Anonymous.Anonymous.Anonymous.bVal.min(100))
        } else if vt == VT_I4 {
            let v = var.Anonymous.Anonymous.Anonymous.lVal;
            (0..=100).contains(&v).then_some(v as u8)
        } else if vt == VT_UI4 {
            let v = var.Anonymous.Anonymous.Anonymous.ulVal;
            (v <= 100).then_some(v as u8)
        } else {
            None
        };
        let _ = VariantClear(var);
        out
    }
}

fn variant_to_bstr(var: &mut VARIANT) -> Option<BSTR> {
    unsafe {
        let out = if var.Anonymous.Anonymous.vt == VT_BSTR {
            Some((*var.Anonymous.Anonymous.Anonymous.bstrVal).clone())
        } else {
            None
        };
        let _ = VariantClear(var);
        out
    }
}

fn make_variant_u8(val: u8) -> VARIANT {
    let mut var = VARIANT::default();
    unsafe {
        let inner = &mut *var.Anonymous.Anonymous;
        inner.vt = VT_UI1;
        inner.Anonymous.bVal = val;
    }
    var
}

fn make_variant_i4(val: i32) -> VARIANT {
    let mut var = VARIANT::default();
    unsafe {
        let inner = &mut *var.Anonymous.Anonymous;
        inner.vt = VT_I4;
        inner.Anonymous.lVal = val;
    }
    var
}

fn wmi_brightness_read() -> Option<u8> {
    let services = wmi_connect_root_wmi()?;
    unsafe {
        let class_name = BSTR::from("WmiMonitorBrightness");
        let enumerator = services
            .CreateInstanceEnum(
                &class_name,
                WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY,
                None,
            )
            .ok()?;
        let mut objs: [Option<IWbemClassObject>; 1] = [None];
        let mut returned = 0u32;
        let _ = enumerator.Next(WBEM_INFINITE, &mut objs, &mut returned);
        if returned == 0 {
            return None;
        }
        let obj = objs[0].take()?;
        let mut var = VARIANT::default();
        obj.Get(w!("CurrentBrightness"), 0, &mut var, None, None).ok()?;
        variant_to_u8(&mut var)
    }
}

fn wmi_brightness_set(level: u8) -> bool {
    let Some(services) = wmi_connect_root_wmi() else {
        return false;
    };
    let clamped = level.min(100);
    unsafe {
        let class_name = BSTR::from("WmiMonitorBrightnessMethods");
        let mut class_obj = None;
        if services
            .GetObject(&class_name, WBEM_GENERIC_FLAG_TYPE(0), None, Some(&mut class_obj), None)
            .is_err()
        {
            return false;
        }
        let Some(class_obj) = class_obj else {
            return false;
        };
        let mut in_sig = None;
        if class_obj
            .GetMethod(w!("WmiSetBrightness"), 0, &mut in_sig, std::ptr::null_mut())
            .is_err()
        {
            return false;
        }
        let Some(in_sig) = in_sig else {
            return false;
        };
        let Ok(in_params) = in_sig.SpawnInstance(0) else {
            return false;
        };
        let mut v_brightness = make_variant_u8(clamped);
        let mut v_timeout = make_variant_i4(0);
        let ok_b = in_params.Put(w!("Brightness"), 0, &v_brightness, 0).is_ok();
        let ok_t = in_params.Put(w!("Timeout"), 0, &v_timeout, 0).is_ok();
        let _ = VariantClear(&mut v_brightness);
        let _ = VariantClear(&mut v_timeout);
        if !ok_b || !ok_t {
            return false;
        }

        let Ok(enumerator) = services.CreateInstanceEnum(
            &class_name,
            WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY,
            None,
        ) else {
            return false;
        };
        let method_name = BSTR::from("WmiSetBrightness");
        let mut applied = false;
        loop {
            let mut objs: [Option<IWbemClassObject>; 1] = [None];
            let mut returned = 0u32;
            let _ = enumerator.Next(WBEM_INFINITE, &mut objs, &mut returned);
            if returned == 0 {
                break;
            }
            let Some(obj) = objs[0].take() else {
                break;
            };
            let mut path_var = VARIANT::default();
            if obj.Get(w!("__RELPATH"), 0, &mut path_var, None, None).is_ok() {
                if let Some(relpath) = variant_to_bstr(&mut path_var) {
                    if services
                        .ExecMethod(
                            &relpath,
                            &method_name,
                            WBEM_GENERIC_FLAG_TYPE(0),
                            None,
                            &in_params,
                            None,
                            None,
                        )
                        .is_ok()
                    {
                        applied = true;
                    }
                }
            }
        }
        applied
    }
}

fn ddc_brightness_read() -> Option<u8> {
    unsafe {
        let hmon = MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY);
        let mut count = 0u32;
        GetNumberOfPhysicalMonitorsFromHMONITOR(hmon, &mut count).ok()?;
        if count == 0 {
            return None;
        }
        let mut monitors = vec![PHYSICAL_MONITOR::default(); count as usize];
        GetPhysicalMonitorsFromHMONITOR(hmon, &mut monitors).ok()?;
        let (mut min_b, mut cur_b, mut max_b) = (0u32, 0u32, 0u32);
        let ok = GetMonitorBrightness(monitors[0].hPhysicalMonitor, &mut min_b, &mut cur_b, &mut max_b) != 0;
        let _ = DestroyPhysicalMonitors(&monitors);
        if ok && max_b > min_b {
            let pct = ((cur_b.saturating_sub(min_b)) as f64 / (max_b - min_b) as f64 * 100.0)
                .round()
                .clamp(0.0, 100.0) as u8;
            Some(pct)
        } else {
            None
        }
    }
}

fn ddc_brightness_set(level: u8) {
    let clamped = level.min(100);
    unsafe {
        let hmon = MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY);
        let mut count = 0u32;
        if GetNumberOfPhysicalMonitorsFromHMONITOR(hmon, &mut count).is_err() || count == 0 {
            return;
        }
        let mut monitors = vec![PHYSICAL_MONITOR::default(); count as usize];
        if GetPhysicalMonitorsFromHMONITOR(hmon, &mut monitors).is_err() {
            return;
        }
        for mon in &monitors {
            let (mut min_b, mut cur_b, mut max_b) = (0u32, 0u32, 0u32);
            if GetMonitorBrightness(mon.hPhysicalMonitor, &mut min_b, &mut cur_b, &mut max_b) != 0
                && max_b >= min_b
            {
                let target = min_b
                    + ((max_b - min_b) as f64 * clamped as f64 / 100.0).round() as u32;
                let _ = SetMonitorBrightness(mon.hPhysicalMonitor, target);
            }
        }
        let _ = DestroyPhysicalMonitors(&monitors);
    }
}

fn brightness_read() -> Option<u8> {
    wmi_brightness_read().or_else(ddc_brightness_read)
}

fn brightness_set(level: u8) {
    if !wmi_brightness_set(level) {
        ddc_brightness_set(level);
    }
}

fn radios_read() -> (Option<bool>, Option<bool>) {
    let Ok(op) = Radio::GetRadiosAsync() else {
        return (None, None);
    };
    let Ok(list) = op.join() else {
        return (None, None);
    };
    let count = list.Size().unwrap_or(0);
    let mut wifi = None;
    let mut bt = None;
    for i in 0..count {
        let Ok(radio) = list.GetAt(i) else {
            continue;
        };
        let Ok(kind) = radio.Kind() else {
            continue;
        };
        let on = radio.State().map(|s| s == RadioState::On).unwrap_or(false);
        if kind == RadioKind::WiFi {
            wifi = Some(wifi.unwrap_or(false) || on);
        } else if kind == RadioKind::Bluetooth {
            bt = Some(bt.unwrap_or(false) || on);
        }
    }
    (wifi, bt)
}

fn radio_toggle(target_kind: RadioKind) {
    let Ok(op) = Radio::GetRadiosAsync() else {
        return;
    };
    let Ok(list) = op.join() else {
        return;
    };
    let count = list.Size().unwrap_or(0);
    let mut matches = Vec::new();
    let mut any_on = false;
    for i in 0..count {
        let Ok(radio) = list.GetAt(i) else {
            continue;
        };
        if radio.Kind().ok() == Some(target_kind) {
            if radio.State().ok() == Some(RadioState::On) {
                any_on = true;
            }
            matches.push(radio);
        }
    }
    let next = if any_on {
        RadioState::Off
    } else {
        RadioState::On
    };
    for radio in matches {
        if let Ok(op) = radio.SetStateAsync(next) {
            let _ = op.join();
        }
    }
}

fn battery_read() -> (Option<u8>, bool) {
    let mut status = SYSTEM_POWER_STATUS::default();
    if unsafe { GetSystemPowerStatus(&mut status) }.is_err() {
        return (None, false);
    }
    if (status.BatteryFlag & 128) != 0 || status.BatteryLifePercent > 100 {
        return (None, false);
    }
    (Some(status.BatteryLifePercent), status.ACLineStatus == 1)
}

fn open_uri_shell(uri: PCWSTR) {
    unsafe {
        let _ = ShellExecuteW(
            None,
            w!("open"),
            uri,
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        );
    }
}

const PERSONALIZE_KEY: PCWSTR = w!(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");

fn theme_read() -> Option<bool> {
    unsafe {
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, PERSONALIZE_KEY, None, KEY_READ, &mut hkey)
            != ERROR_SUCCESS
        {
            return None;
        }
        let mut buf = [0u8; 4];
        let mut len = buf.len() as u32;
        let status = RegQueryValueExW(
            hkey,
            w!("AppsUseLightTheme"),
            None,
            None,
            Some(buf.as_mut_ptr()),
            Some(&mut len),
        );
        let _ = RegCloseKey(hkey);
        if status == ERROR_SUCCESS && len == 4 {
            Some(u32::from_le_bytes(buf) == 0)
        } else {
            None
        }
    }
}

fn theme_toggle() {
    let next_light: u32 = if theme_read().unwrap_or(false) { 1 } else { 0 };
    let data = next_light.to_le_bytes();
    unsafe {
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PERSONALIZE_KEY,
            None,
            KEY_SET_VALUE,
            &mut hkey,
        ) != ERROR_SUCCESS
        {
            return;
        }
        let _ = RegSetValueExW(hkey, w!("AppsUseLightTheme"), None, REG_DWORD, Some(&data));
        let _ = RegSetValueExW(hkey, w!("SystemUsesLightTheme"), None, REG_DWORD, Some(&data));
        let _ = RegCloseKey(hkey);

        let wide: Vec<u16> = "ImmersiveColorSet\0".encode_utf16().collect();
        let _ = SendMessageTimeoutW(
            HWND_BROADCAST,
            WM_SETTINGCHANGE,
            WPARAM(0),
            LPARAM(wide.as_ptr() as isize),
            SMTO_ABORTIFHUNG,
            500,
            None,
        );
    }
}

fn recycle_bin_read() -> (u64, u64) {
    let mut info = SHQUERYRBINFO {
        cbSize: std::mem::size_of::<SHQUERYRBINFO>() as u32,
        ..Default::default()
    };
    if unsafe { SHQueryRecycleBinW(PCWSTR::null(), &mut info) }.is_ok() {
        (info.i64NumItems.max(0) as u64, info.i64Size.max(0) as u64)
    } else {
        (0, 0)
    }
}

fn recycle_bin_empty() {
    const SHERB_NOCONFIRMATION: u32 = 1;
    const SHERB_NOPROGRESSUI: u32 = 2;
    unsafe {
        let _ = SHEmptyRecycleBinW(None, PCWSTR::null(), SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI);
    }
}

fn key_input(vk: VIRTUAL_KEY, flags: KEYBD_EVENT_FLAGS) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: 0,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

fn open_clipboard_history() {
    std::thread::sleep(Duration::from_millis(60));
    let inputs = [
        key_input(VK_LWIN, KEYBD_EVENT_FLAGS(0)),
        key_input(VK_V, KEYBD_EVENT_FLAGS(0)),
        key_input(VK_V, KEYEVENTF_KEYUP),
        key_input(VK_LWIN, KEYEVENTF_KEYUP),
    ];
    unsafe {
        let _ = SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
    }
}

// Windows Quiet Hours COM contract (Rafael Rivera's quiethours.idl).
// Only change the user's manual profile. Leave automatic rules intact.
pub(crate) fn notification_quiet(enable:bool)->Result<bool,String>{
    let _apt=ComApartment::init()?;
    let current=quiet_hours::read().ok_or("无法读取 Windows 勿扰状态")?;
    if current==enable{return Ok(false)}
    quiet_hours::toggle().ok_or("无法切换 Windows 勿扰")?;
    Ok(true)
}
mod quiet_hours {
    use std::ffi::c_void;
    use winole::Win32::System::Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_LOCAL_SERVER};
    use windows_core::{Interface, IUnknown_Vtbl, GUID, HRESULT, PWSTR};

    windows_core::imp::define_interface!(
        QuietHours, QuietHoursVtbl, 0x6bff4732_81ec_4ffb_ae67_b6c1bc29631f
    );

    #[repr(C)]
    pub struct QuietHoursVtbl {
        base: IUnknown_Vtbl,
        selected: unsafe extern "system" fn(*mut c_void, *mut PWSTR) -> HRESULT,
        set_selected: unsafe extern "system" fn(*mut c_void, PWSTR) -> HRESULT,
    }

    const CLASS: GUID = GUID::from_u128(0xf53321fa_34f8_4b7f_b9a3_361877cb94cf);
    const OFF: &str = "Microsoft.QuietHoursProfile.Unrestricted";
    const ON: &str = "Microsoft.QuietHoursProfile.PriorityOnly";

    fn selected(settings: &QuietHours) -> Option<bool> {
        let mut name = PWSTR::null();
        unsafe {
            (settings.vtable().selected)(settings.as_raw(), &mut name).ok().ok()?;
            if name.is_null() {
                return None;
            }
            let profile = name.to_string();
            CoTaskMemFree(Some(name.0.cast()));
            match profile.ok()?.as_str() {
                OFF => Some(false),
                ON | "Microsoft.QuietHoursProfile.AlarmsOnly" => Some(true),
                _ => None,
            }
        }
    }

    pub(super) fn read() -> Option<bool> {
        let settings = unsafe { CoCreateInstance(&CLASS, None, CLSCTX_LOCAL_SERVER).ok()? };
        selected(&settings)
    }

    pub(super) fn toggle() -> Option<()> {
        let settings = unsafe { CoCreateInstance(&CLASS, None, CLSCTX_LOCAL_SERVER).ok()? };
        let profile = if selected(&settings)? { OFF } else { ON };
        let mut wide: Vec<u16> = profile.encode_utf16().chain(Some(0)).collect();
        unsafe {
            (settings.vtable().set_selected)(settings.as_raw(), PWSTR(wide.as_mut_ptr())).ok().ok()
        }
    }
}

fn read_control_center() -> ControlCenterState {
    let _apt = ComApartment::init();
    let (volume, muted) = audio_read();
    let mic_muted = mic_read();
    let brightness = brightness_read();
    let (wifi, bluetooth) = radios_read();
    let dark_theme = theme_read();
    let (recycle_items, recycle_bytes) = recycle_bin_read();
    let (battery, charging) = battery_read();
    ControlCenterState {
        volume,
        muted,
        mic_muted,
        brightness,
        wifi,
        bluetooth,
        dark_theme,
        do_not_disturb: quiet_hours::read(),
        recycle_items,
        recycle_bytes,
        battery,
        charging,
    }
}

fn exec_control_center_action(action: &str, value: Option<u8>) -> ControlCenterState {
    let _apt = ComApartment::init();
    match action {
        "set_volume" => {
            if let Some(v) = value {
                audio_set_volume(v);
            }
        }
        "toggle_mute" => audio_toggle_mute(),
        "toggle_mic" => mic_toggle(),
        "set_brightness" => {
            if let Some(v) = value {
                brightness_set(v);
            }
        }
        "toggle_wifi" => radio_toggle(RadioKind::WiFi),
        "toggle_bluetooth" => radio_toggle(RadioKind::Bluetooth),
        "toggle_theme" => theme_toggle(),
        "toggle_dnd" => {
            if quiet_hours::toggle().is_none() {
                open_uri_shell(w!("ms-settings:notifications"));
            }
        }
        "empty_recycle_bin" => recycle_bin_empty(),
        "open_recycle_bin" => open_uri_shell(w!("shell:RecycleBinFolder")),
        "task_manager" => open_uri_shell(w!("taskmgr.exe")),
        "clipboard" => open_clipboard_history(),
        "screenshot" => open_uri_shell(w!("ms-screenclip:")),
        "settings" => open_uri_shell(w!("ms-settings:")),
        "lock" => {
            let state = read_control_center();
            let _ = unsafe { LockWorkStation() };
            return state;
        }
        "sleep" => {
            let state = read_control_center();
            let _ = unsafe { SetSuspendState(false, false, false) };
            return state;
        }
        _ => {}
    }
    read_control_center()
}

pub(crate) fn read_control_center_state() -> ControlCenterState {
    read_control_center()
}

pub(crate) fn exec_control_center(action: &str, value: Option<u8>) -> ControlCenterState {
    exec_control_center_action(action, value)
}

#[tauri::command]
pub async fn control_center() -> Result<ControlCenterState, String> {
    tauri::async_runtime::spawn_blocking(read_control_center)
        .await
        .map_err(|e| e.to_string())
}

// Pointer tracking must not query radios, battery and recycle bin on every step.
#[tauri::command]
pub async fn set_control_level(action: String, value: u8) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _apt = ComApartment::init()?;
        match action.as_str() {
            "set_brightness" => brightness_set(value.min(100)),
            "set_volume" => audio_set_volume(value.min(100)),
            _ => return Err("Unsupported control level".to_string()),
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn control_center_action(
    action: String,
    value: Option<u8>,
) -> Result<ControlCenterState, String> {
    tauri::async_runtime::spawn_blocking(move || exec_control_center_action(&action, value))
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn live_counters() {
        sample().unwrap();
        std::thread::sleep(Duration::from_millis(600));
        let m = sample().unwrap();
        println!("{m:?}");
        assert!(m.ram.is_some() && m.disk.is_some());
        assert!(m.cpu.is_some_and(|v| (0.0..=100.0).contains(&v)));
    }
    #[test]
    fn detect_image_mime_formats() {
        assert_eq!(
            detect_image_mime(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0], ""),
            Some("image/png")
        );
        assert_eq!(detect_image_mime(&[0xFF, 0xD8, 0xFF, 0xE0], ""), Some("image/jpeg"));
        assert_eq!(
            detect_image_mime(b"RIFF\x24\x00\x00\x00WEBPVP8 ", ""),
            Some("image/webp")
        );
        assert_eq!(detect_image_mime(b"BM\x36\x00\x00\x00", ""), Some("image/bmp"));
        assert_eq!(detect_image_mime(b"GIF89a\x01\x00", ""), Some("image/gif"));
        assert_eq!(
            detect_image_mime(&[0x00, 0x00, 0x01, 0x00, 0x01, 0x00], ""),
            Some("image/x-icon")
        );
        assert_eq!(
            detect_image_mime(b"\x00\x00\x00\x1Cftypavif\x00\x00\x00\x00", ""),
            Some("image/avif")
        );
        assert_eq!(
            detect_image_mime(b"unknown-magic-bytes", "Image/JPEG; charset=utf-8"),
            Some("image/jpeg")
        );
        assert_eq!(detect_image_mime(b"not-an-image", "application/octet-stream"), None);
    }

    #[test]
    fn read_media_without_playback_changes() {
        let session = media_exec("read", None).unwrap();
        if let Some(track) = session {
            println!(
                "Current media session: title={:?} artist={:?} cover={:?}",
                track.title, track.artist, track.cover
            );
            if let Some(url) = track.cover.as_deref() {
                let hash = url
                    .rsplit('/')
                    .next()
                    .expect("cover url must include hash");
                let (mime, bytes) = media_cover(hash).expect("cover must be cached");
                println!("Cached cover: mime={mime} bytes={}", bytes.len());
                assert!(bytes.len() >= 16);
            }
        } else {
            println!("Current media session: None");
        }
    }

    #[test]
    fn read_control_center_state() {
        let state = read_control_center();
        println!("ControlCenter: {state:?}");
        if let Some(v) = state.volume {
            assert!(v <= 100);
        }
        if let Some(b) = state.brightness {
            assert!(b <= 100);
        }
        if let Some(bat) = state.battery {
            assert!(bat <= 100);
        }
    }
}
