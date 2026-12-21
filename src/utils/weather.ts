/**
 * Shared live weather, air-quality & geocoding service powered by Open-Meteo
 * (zero API key, CORS-friendly) with IP auto-location fallback, in-flight request
 * deduplication, in-memory + localStorage caching, and reactive subscriptions.
 */

export type WeatherGlyph =
  | 'clear-day'
  | 'clear-night'
  | 'partly-day'
  | 'partly-night'
  | 'cloudy'
  | 'fog'
  | 'drizzle'
  | 'rain'
  | 'snow'
  | 'thunder';

export interface HourlyPoint {
  hour: string;
  isoTime?: string;
  humidity?: number;
  tempC: number;
  glyph: WeatherGlyph;
  precipProb?: number;
  uvIndex?: number;
  windKmh?: number;
}

export interface DailyPoint {
  date: string;
  weekday: string;
  highC: number;
  lowC: number;
  glyph: WeatherGlyph;
  condition: string;
  precipProbMax: number;
  sunrise?: string;
  sunset?: string;
  uvIndexMax?: number;
  windMaxKmh?: number;
}

export interface AirQualityData {
  usAqi: number;
  europeanAqi?: number;
  pm25?: number;
  pm10?: number;
  category: string;
  color: string;
}

export interface WeatherSnapshot {
  city: string;
  latitude?: number;
  longitude?: number;
  tempC: number;
  apparentC: number;
  highC: number;
  lowC: number;
  humidity?: number;
  windKmh: number;
  windDirectionDeg?: number;
  precipProb?: number;
  precipitationMm?: number;
  pressureHpa?: number;
  visibilityKm?: number;
  uvIndex?: number;
  cloudCover?: number;
  sunrise?: string;
  sunset?: string;
  condition: string;
  glyph: WeatherGlyph;
  isDay: boolean;
  /** Compact next-4 slots (2h stride) for compact widgets */
  hourly: HourlyPoint[];
  /** Full 24-hour sequential forecast for detailed panel & curve widgets */
  hourly24?: HourlyPoint[];
  /** Full 7-day daily forecast */
  daily?: DailyPoint[];
  /** Real-time air quality when supported by Open-Meteo AQI endpoint */
  aqi?: AirQualityData;
  updatedAt: number;
}

/** Space available inside the weather panel, in CSS pixels. */
export function forecastLayout(weather: WeatherSnapshot, width: number, height: number) {
  const sequence = weather.hourly24?.length ? weather.hourly24 : weather.hourly;
  const hours = sequence.slice(0, Math.min(24, Math.max(2, Math.floor((width - 12) / 43))));
  const columns = Math.max(1, Math.floor((width + 6) / 108));
  const dayRows = Math.max(0, Math.floor((height - 86) / 38));
  const days = weather.daily?.slice(1, 1 + Math.min(6, columns * dayRows)) ?? [];
  const lines = Math.ceil(days.length / columns);
  const dailyColumns = Math.ceil(days.length / Math.max(1, lines));
  const detail = days.length > 0 && height - lines * 38 >= 135 + lines * 19;
  const chartHeight = height - lines * (detail ? 57 : 38);
  return { hours, days, dailyColumns, detail, chartHeight };
}

export interface CityCandidate {
  name: string;
  admin1?: string;
  country?: string;
  latitude: number;
  longitude: number;
  population?: number;
}

export interface WeatherQueryOpts {
  city?: string;
  latitude?: number;
  longitude?: number;
  force?: boolean;
}

const WEEKDAY_SHORT = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function mapWmoWeather(code: number, isDay: boolean): { condition: string; glyph: WeatherGlyph } {
  if (code === 0) return { condition: '晴', glyph: isDay ? 'clear-day' : 'clear-night' };
  if (code === 1) return { condition: '大部晴朗', glyph: isDay ? 'clear-day' : 'clear-night' };
  if (code === 2) return { condition: '多云', glyph: isDay ? 'partly-day' : 'partly-night' };
  if (code === 3) return { condition: '阴', glyph: 'cloudy' };
  if (code === 45 || code === 48) return { condition: '雾', glyph: 'fog' };
  if (code >= 51 && code <= 57) return { condition: '毛毛雨', glyph: 'drizzle' };
  if (code >= 61 && code <= 67) return { condition: code >= 65 ? '大雨' : '小雨', glyph: 'rain' };
  if (code >= 71 && code <= 77) return { condition: '降雪', glyph: 'snow' };
  if (code >= 80 && code <= 82) return { condition: '阵雨', glyph: 'rain' };
  if (code === 85 || code === 86) return { condition: '阵雪', glyph: 'snow' };
  if (code >= 95) return { condition: '雷阵雨', glyph: 'thunder' };
  return { condition: '多云', glyph: isDay ? 'partly-day' : 'partly-night' };
}

export function formatTemp(tempC: number, unit: 'C' | 'F' = 'C'): number {
  return unit === 'F' ? Math.round((tempC * 9) / 5 + 32) : Math.round(tempC);
}

export function formatWindDirection(deg?: number): string {
  if (typeof deg !== 'number' || !Number.isFinite(deg)) return '微风';
  const dirs = ['北风', '东北风', '东风', '东南风', '南风', '西南风', '西风', '西北风'];
  const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return dirs[idx] ?? '北风';
}

export function getBeaufortLabel(windKmh: number): string {
  if (windKmh < 1) return '0级 无风';
  if (windKmh < 6) return '1级 软风';
  if (windKmh < 12) return '2级 轻风';
  if (windKmh < 20) return '3级 微风';
  if (windKmh < 29) return '4级 和风';
  if (windKmh < 39) return '5级 清风';
  if (windKmh < 50) return '6级 强风';
  if (windKmh < 62) return '7级 疾风';
  return '8级+ 大风';
}

export function getAqiMeta(usAqi: number): { category: string; color: string } {
  if (usAqi <= 50) return { category: '优', color: '#34d399' };
  if (usAqi <= 100) return { category: '良', color: '#fbbf24' };
  if (usAqi <= 150) return { category: '轻度', color: '#fb923c' };
  if (usAqi <= 200) return { category: '中度', color: '#f87171' };
  if (usAqi <= 300) return { category: '重度', color: '#c084fc' };
  return { category: '严重', color: '#e11d48' };
}

export function getUvLevel(uv?: number): string {
  if (typeof uv !== 'number' || !Number.isFinite(uv)) return '—';
  if (uv < 3) return '弱';
  if (uv < 6) return '中等';
  if (uv < 8) return '强';
  if (uv < 11) return '很强';
  return '极强';
}

function readHumidity(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
    ? Math.round(value) : undefined;
}

export function getHumidityComfort(humidity: number): string {
  if (humidity < 30) return '偏干';
  if (humidity <= 65) return '舒适';
  if (humidity <= 80) return '偏湿';
  return '潮湿';
}

export function extractTimeHHMM(iso?: string): string {
  if (!iso) return '--:--';
  const match = iso.match(/T(\d{2}:\d{2})/);
  return match ? match[1] : iso.slice(11, 16) || '--:--';
}

function parseMinutesOfDay(iso?: string): number | null {
  const hhmm = extractTimeHHMM(iso);
  const m = hhmm.match(/^(\d{2}):(\d{2})$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/**
 * Returns solar progress [0..1] across daylight (or night progress when isDay=false),
 * along with daylight duration formatted cleanly.
 */
export function getSolarProgress(
  now: Date,
  sunrise?: string,
  sunset?: string
): { progress: number; isDaytime: boolean; daylightText: string } {
  const sr = parseMinutesOfDay(sunrise) ?? 6 * 60 + 30;
  const ss = parseMinutesOfDay(sunset) ?? 18 * 60 + 30;
  const cur = now.getHours() * 60 + now.getMinutes();
  const daylightMins = Math.max(60, ss - sr);
  const dh = Math.floor(daylightMins / 60);
  const dm = daylightMins % 60;
  const daylightText = `${dh}小时${dm > 0 ? `${dm}分` : ''}`;

  if (cur >= sr && cur <= ss) {
    return {
      progress: Math.max(0, Math.min(1, (cur - sr) / daylightMins)),
      isDaytime: true,
      daylightText,
    };
  }
  const nightMins = Math.max(60, 24 * 60 - daylightMins);
  const elapsedNight = cur > ss ? cur - ss : cur + (24 * 60 - ss);
  return {
    progress: Math.max(0, Math.min(1, elapsedNight / nightMins)),
    isDaytime: false,
    daylightText,
  };
}

export function formatWeekdayLabel(isoDate: string, idx: number): string {
  if (idx === 0) return '今天';
  const parts = isoDate.split('-').map(Number);
  if (parts.length === 3 && parts.every(Number.isFinite)) {
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    return WEEKDAY_SHORT[d.getDay()] ?? isoDate.slice(5);
  }
  return isoDate.slice(5);
}

const CACHE_TTL_MS = 15 * 60 * 1000;
const STORAGE_KEY = 'aura:weather-cache:v3';

const weatherCache = new Map<string, WeatherSnapshot>();
const inflightRequests = new Map<string, Promise<WeatherSnapshot>>();
const listeners = new Set<() => void>();
let autoLocCache: { city: string; latitude: number; longitude: number } | null = null;
let autoLocInflight: Promise<{ city: string; latitude: number; longitude: number }> | null = null;
let storageHydrated = false;
let storageListenerBound = false;

function mergeStoragePayload(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as Record<string, WeatherSnapshot>;
    if (!parsed || typeof parsed !== 'object') return false;
    const now = Date.now();
    let changed = false;
    for (const [k, snap] of Object.entries(parsed)) {
      if (snap && typeof snap.tempC === 'number' && now - (snap.updatedAt ?? 0) < CACHE_TTL_MS * 4) {
        const existing = weatherCache.get(k);
        if (!existing || (snap.updatedAt ?? 0) > (existing.updatedAt ?? 0)) {
          weatherCache.set(k, snap);
          changed = true;
        }
      }
    }
    return changed;
  } catch {
    return false;
  }
}

function bindStorageListenerOnce() {
  if (storageListenerBound || typeof window === 'undefined') return;
  storageListenerBound = true;
  window.addEventListener('storage', (e: StorageEvent) => {
    if (e.key !== null && e.key !== STORAGE_KEY) return;
    const raw = e.newValue ?? (() => {
      try {
        return localStorage.getItem(STORAGE_KEY);
      } catch {
        return null;
      }
    })();
    if (mergeStoragePayload(raw)) {
      notifyWeatherListeners();
    }
  });
}

function hydrateStorageOnce() {
  bindStorageListenerOnce();
  if (storageHydrated) return;
  storageHydrated = true;
  try {
    if (typeof localStorage === 'undefined') return;
    mergeStoragePayload(localStorage.getItem(STORAGE_KEY));
  } catch {}
}

function persistStorage() {
  try {
    if (typeof localStorage === 'undefined') return;
    const obj: Record<string, WeatherSnapshot> = {};
    let count = 0;
    for (const [k, v] of weatherCache.entries()) {
      obj[k] = v;
      if (++count >= 12) break;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(obj));
  } catch {}
}

function notifyWeatherListeners() {
  for (const cb of listeners) {
    try {
      cb();
    } catch {}
  }
}

export function getWeatherCacheKey(opts: { latitude?: number; longitude?: number; city?: string }): string {
  if (typeof opts.latitude === 'number' && typeof opts.longitude === 'number') {
    return `${opts.latitude.toFixed(2)},${opts.longitude.toFixed(2)}`;
  }
  const city = opts.city?.trim();
  if (city) return `city:${city.toLowerCase()}`;
  if (autoLocCache) {
    return `${autoLocCache.latitude.toFixed(2)},${autoLocCache.longitude.toFixed(2)}`;
  }
  return 'auto';
}

export function getCachedWeatherSnapshot(opts: {
  city?: string;
  latitude?: number;
  longitude?: number;
}): WeatherSnapshot | null {
  hydrateStorageOnce();
  const key = getWeatherCacheKey(opts);
  const direct = weatherCache.get(key);
  if (direct) return opts.city ? { ...direct, city: opts.city } : direct;
  if (key === 'auto') {
    const first = weatherCache.values().next().value;
    if (first) return first;
  }
  return null;
}

export function getAllCachedWeatherSnapshots(): Record<string, WeatherSnapshot> {
  hydrateStorageOnce();
  const out: Record<string, WeatherSnapshot> = {};
  for (const [k, v] of weatherCache.entries()) {
    out[k] = v;
  }
  return out;
}

export function seedWeatherCache(map?: Record<string, WeatherSnapshot> | null) {
  if (!map) return;
  let changed = false;
  for (const [k, snap] of Object.entries(map)) {
    const existing = weatherCache.get(k);
    if (!existing || snap.updatedAt > existing.updatedAt) {
      weatherCache.set(k, snap);
      changed = true;
    }
  }
  if (changed) notifyWeatherListeners();
}

export function subscribeWeatherStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function detectAutoLocation(): Promise<{ city: string; latitude: number; longitude: number }> {
  if (autoLocCache) return autoLocCache;
  if (autoLocInflight) return autoLocInflight;

  autoLocInflight = (async () => {
    try {
      const res = await fetch('https://ipwho.is/', { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const data = await res.json();
        if (data?.success && typeof data.latitude === 'number' && typeof data.longitude === 'number') {
          autoLocCache = {
            city: data.city || data.region || '当前位置',
            latitude: data.latitude,
            longitude: data.longitude,
          };
          return autoLocCache;
        }
      }
    } catch {}

    try {
      const res = await fetch('https://get.geojs.io/v1/ip/geo.json', {
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const data = await res.json();
        const lat = Number(data?.latitude);
        const lon = Number(data?.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          autoLocCache = {
            city: data.city || data.region || '当前位置',
            latitude: lat,
            longitude: lon,
          };
          return autoLocCache;
        }
      }
    } catch {}

    // Graceful fallback to Beijing if offline/blocked
    return { city: '北京', latitude: 39.9042, longitude: 116.4074 };
  })().finally(() => {
    autoLocInflight = null;
  });

  return autoLocInflight;
}

const VALID_ADMIN_TYPES = new Set([
  'country',
  'state',
  'province',
  'region',
  'city',
  'municipality',
  'prefecture',
  'county',
  'district',
  'city_district',
  'borough',
  'suburb',
  'town',
  'village',
  'quarter',
  'administrative',
]);

interface RankedCandidate extends CityCandidate {
  score: number;
}

/**
 * Search cities, districts, and counties (精确到区/县) by combining OpenStreetMap Nominatim,
 * Photon, and Open-Meteo Geocoding, filtering out non-place POIs and deduplicating results.
 */
export async function searchCities(query: string): Promise<CityCandidate[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const omQueries = [trimmed];
  if (/[\u4e00-\u9fa5]$/.test(trimmed) && !/[市区县镇]$/.test(trimmed) && trimmed.length <= 4) {
    omQueries.push(`${trimmed}市`);
  }

  const [nomResults, photonResults, ...omLists] = await Promise.all([
    (async () => {
      try {
        const url =
          `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(trimmed)}` +
          `&format=jsonv2&addressdetails=1&limit=10&accept-language=zh-CN`;
        const res = await fetch(url, { signal: AbortSignal.timeout(5500) });
        if (!res.ok) return [];
        const json = await res.json();
        return Array.isArray(json) ? json : [];
      } catch {
        return [];
      }
    })(),
    (async () => {
      try {
        const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(trimmed)}&limit=8`;
        const res = await fetch(url, { signal: AbortSignal.timeout(5500) });
        if (!res.ok) return [];
        const json = await res.json();
        return Array.isArray(json?.features) ? json.features : [];
      } catch {
        return [];
      }
    })(),
    ...omQueries.map(async (q) => {
      try {
        const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
          q
        )}&count=8&language=zh&format=json`;
        const res = await fetch(url, { signal: AbortSignal.timeout(5500) });
        if (!res.ok) return [];
        const json = await res.json();
        return Array.isArray(json?.results) ? json.results : [];
      } catch {
        return [];
      }
    }),
  ]);

  const candidates: RankedCandidate[] = [];

  for (const item of nomResults) {
    const lat = Number(item.lat);
    const lon = Number(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const addrType = String(item.addresstype ?? item.type ?? '');
    const cls = String(item.category ?? item.class ?? '');
    if (cls !== 'boundary' && cls !== 'place' && !VALID_ADMIN_TYPES.has(addrType)) continue;
    if (!VALID_ADMIN_TYPES.has(addrType) && cls !== 'boundary') continue;

    const name = String(item.name ?? '').trim();
    if (!name) continue;
    const addr = item.address ?? {};
    const parentParts: string[] = [];
    for (const field of [addr.city, addr.region, addr.municipality, addr.county, addr.state]) {
      const val = typeof field === 'string' ? field.trim() : '';
      if (val && val !== name && !parentParts.includes(val)) {
        parentParts.push(val);
      }
    }
    const admin1 = parentParts.slice(0, 2).join(' · ') || undefined;
    const country = typeof addr.country === 'string' ? addr.country.trim() : undefined;
    const importance = Number(item.importance ?? 0.2);
    const exactMatch =
      name === trimmed ||
      name === `${trimmed}区` ||
      name === `${trimmed}县` ||
      name === `${trimmed}市`;
    const isDistrictOrCounty =
      addrType === 'district' || addrType === 'county' || addrType === 'city_district';
    const score =
      importance * 100 +
      (exactMatch ? 45 : 0) +
      (isDistrictOrCounty ? 18 : 0) +
      (cls === 'boundary' ? 14 : 0);

    candidates.push({ name, admin1, country, latitude: lat, longitude: lon, score });
  }

  for (const feat of photonResults) {
    const coords = feat?.geometry?.coordinates;
    const props = feat?.properties;
    if (!Array.isArray(coords) || coords.length < 2 || !props) continue;
    const lon = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const pType = String(props.type ?? props.osm_value ?? '');
    const osmKey = String(props.osm_key ?? '');
    if (osmKey !== 'boundary' && osmKey !== 'place' && !VALID_ADMIN_TYPES.has(pType)) continue;
    if (!VALID_ADMIN_TYPES.has(pType) && osmKey !== 'boundary') continue;

    const name = String(props.name ?? '').trim();
    if (!name) continue;
    const parentParts: string[] = [];
    for (const field of [props.city, props.county, props.state]) {
      const val = typeof field === 'string' ? field.trim() : '';
      if (val && val !== name && !parentParts.includes(val)) {
        parentParts.push(val);
      }
    }
    const admin1 = parentParts.slice(0, 2).join(' · ') || undefined;
    const country = typeof props.country === 'string' ? props.country.trim() : undefined;
    const exactMatch =
      name === trimmed ||
      name === `${trimmed}区` ||
      name === `${trimmed}县` ||
      name === `${trimmed}市`;
    const isDistrictOrCounty = pType === 'district' || pType === 'county' || pType === 'city';
    const score =
      36 +
      (exactMatch ? 42 : 0) +
      (isDistrictOrCounty ? 14 : 0) +
      (osmKey === 'boundary' ? 10 : 0);

    candidates.push({ name, admin1, country, latitude: lat, longitude: lon, score });
  }

  for (const list of omLists) {
    for (const item of list) {
      const lat = Number(item.latitude);
      const lon = Number(item.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const name = String(item.name ?? trimmed).trim();
      const pop = typeof item.population === 'number' ? item.population : 0;
      const exactMatch = name === trimmed || name === `${trimmed}市`;
      const score = Math.log10(Math.max(10, pop)) * 14 + (exactMatch ? 40 : 0);
      candidates.push({
        name,
        admin1: item.admin1 ? String(item.admin1) : undefined,
        country: item.country ? String(item.country) : undefined,
        latitude: lat,
        longitude: lon,
        population: pop,
        score,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  const deduped: CityCandidate[] = [];
  for (const c of candidates) {
    const duplicate = deduped.some(
      (existing) =>
        (existing.name === c.name &&
          Math.abs(existing.latitude - c.latitude) < 0.25 &&
          Math.abs(existing.longitude - c.longitude) < 0.25) ||
        (Math.abs(existing.latitude - c.latitude) < 0.03 &&
          Math.abs(existing.longitude - c.longitude) < 0.03)
    );
    if (duplicate) continue;
    deduped.push({
      name: c.name,
      admin1: c.admin1,
      country: c.country,
      latitude: c.latitude,
      longitude: c.longitude,
      population: c.population,
    });
    if (deduped.length >= 8) break;
  }

  return deduped;
}

async function fetchAirQuality(lat: number, lon: number): Promise<AirQualityData | undefined> {
  try {
    const url =
      `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}` +
      `&current=us_aqi,european_aqi,pm2_5,pm10`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5500) });
    if (!res.ok) return undefined;
    const data = await res.json();
    const cur = data?.current;
    const usAqi = Number(cur?.us_aqi);
    if (!Number.isFinite(usAqi)) return undefined;
    const rounded = Math.round(usAqi);
    const meta = getAqiMeta(rounded);
    const pm25 = Number(cur?.pm2_5);
    const pm10 = Number(cur?.pm10);
    const europeanAqi = Number(cur?.european_aqi);
    return {
      usAqi: rounded,
      europeanAqi: Number.isFinite(europeanAqi) ? Math.round(europeanAqi) : undefined,
      pm25: Number.isFinite(pm25) ? Math.round(pm25 * 10) / 10 : undefined,
      pm10: Number.isFinite(pm10) ? Math.round(pm10 * 10) / 10 : undefined,
      category: meta.category,
      color: meta.color,
    };
  } catch {
    return undefined;
  }
}

export async function fetchWeatherSnapshot(opts: WeatherQueryOpts): Promise<WeatherSnapshot> {
  hydrateStorageOnce();
  let city = opts.city?.trim() || '';
  let lat = opts.latitude;
  let lon = opts.longitude;

  if (typeof lat !== 'number' || typeof lon !== 'number') {
    if (city) {
      const hits = await searchCities(city);
      if (hits.length > 0) {
        city = hits[0].name;
        lat = hits[0].latitude;
        lon = hits[0].longitude;
      }
    }
    if (typeof lat !== 'number' || typeof lon !== 'number') {
      const auto = await detectAutoLocation();
      city = city || auto.city;
      lat = auto.latitude;
      lon = auto.longitude;
    }
  }

  const cacheKey = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const hit = weatherCache.get(cacheKey);
  if (
    !opts.force &&
    hit &&
    Date.now() - hit.updatedAt < CACHE_TTL_MS &&
    Array.isArray(hit.daily) &&
    hit.daily.length >= 5
  ) {
    return { ...hit, city: city || hit.city };
  }

  const existingInflight = inflightRequests.get(cacheKey);
  if (existingInflight && !opts.force) {
    const shared = await existingInflight;
    return { ...shared, city: city || shared.city };
  }

  const task = (async (): Promise<WeatherSnapshot> => {
    const forecastUrl =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,cloud_cover,surface_pressure,wind_speed_10m,wind_direction_10m,is_day` +
      `&hourly=temperature_2m,relative_humidity_2m,precipitation_probability,weather_code,visibility,uv_index,wind_speed_10m,is_day` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_probability_max,wind_speed_10m_max` +
      `&timezone=auto&forecast_days=7`;

    const [forecastRes, aqi] = await Promise.all([
      fetch(forecastUrl, { signal: AbortSignal.timeout(7500) }),
      fetchAirQuality(lat!, lon!),
    ]);

    if (!forecastRes.ok) throw new Error(`HTTP ${forecastRes.status}`);
    const data = await forecastRes.json();

    const cur = data.current ?? {};
    const isDay = cur.is_day !== 0;
    const code = Number(cur.weather_code ?? 0);
    const { condition, glyph } = mapWmoWeather(code, isDay);

    const times: string[] = Array.isArray(data.hourly?.time) ? data.hourly.time : [];
    const temps: number[] = Array.isArray(data.hourly?.temperature_2m) ? data.hourly.temperature_2m : [];
    const probs: number[] = Array.isArray(data.hourly?.precipitation_probability)
      ? data.hourly.precipitation_probability
      : [];
    const codes: number[] = Array.isArray(data.hourly?.weather_code) ? data.hourly.weather_code : [];
    const isDays: number[] = Array.isArray(data.hourly?.is_day) ? data.hourly.is_day : [];
    const uvs: number[] = Array.isArray(data.hourly?.uv_index) ? data.hourly.uv_index : [];
    const visArr: number[] = Array.isArray(data.hourly?.visibility) ? data.hourly.visibility : [];
    const windArr: number[] = Array.isArray(data.hourly?.wind_speed_10m) ? data.hourly.wind_speed_10m : [];

    const curTimeStr = String(cur.time ?? '');
    const curHourPrefix = curTimeStr.slice(0, 13);
    let currentIdx = times.findIndex((t) => t.slice(0, 13) === curHourPrefix);
    if (currentIdx < 0) {
      currentIdx = Math.max(0, times.findIndex((t) => t >= curTimeStr));
    }
    const humidityAt = (i: number) => readHumidity(data.hourly?.relative_humidity_2m?.[i]);
    const humidity = readHumidity(cur.relative_humidity_2m) ??
      (times[currentIdx]?.slice(0, 13) === curHourPrefix ? humidityAt(currentIdx) : undefined);
    let nextIdx = times.findIndex((t) => t > curTimeStr);
    if (nextIdx < 0) nextIdx = currentIdx;

    // Next 4 compact slots (2-hour stride for small widgets)
    const hourly: HourlyPoint[] = [];
    for (let i = nextIdx; i < times.length && hourly.length < 4; i += 2) {
      const tStr = times[i] ?? '';
      const hh = tStr.slice(11, 13) || '--';
      const mapped = mapWmoWeather(Number(codes[i] ?? 0), (isDays[i] ?? 1) !== 0);
      hourly.push({
        hour: `${hh}:00`,
        isoTime: tStr,
        humidity: humidityAt(i),
        tempC: Number(temps[i] ?? cur.temperature_2m ?? 20),
        glyph: mapped.glyph,
        precipProb: Number.isFinite(Number(probs[i])) ? Math.round(Number(probs[i])) : undefined,
        uvIndex: Number.isFinite(Number(uvs[i])) ? Number(uvs[i]) : undefined,
        windKmh: Number.isFinite(Number(windArr[i])) ? Math.round(Number(windArr[i])) : undefined,
      });
    }

    // Full 24-hour sequential forecast starting from current hour
    const hourly24: HourlyPoint[] = [];
    for (let i = currentIdx; i < times.length && hourly24.length < 24; i++) {
      const tStr = times[i] ?? '';
      const hh = tStr.slice(11, 13) || '--';
      const mapped = mapWmoWeather(Number(codes[i] ?? 0), (isDays[i] ?? 1) !== 0);
      hourly24.push({
        humidity: i === currentIdx ? humidity : humidityAt(i),
        hour: i === currentIdx ? '现在' : `${hh}:00`,
        isoTime: tStr,
        tempC: i === currentIdx ? Number(cur.temperature_2m ?? temps[i] ?? 20) : Number(temps[i] ?? 20),
        glyph: i === currentIdx ? glyph : mapped.glyph,
        precipProb: Number.isFinite(Number(probs[i])) ? Math.round(Number(probs[i])) : 0,
        uvIndex: Number.isFinite(Number(uvs[i])) ? Math.round(Number(uvs[i]) * 10) / 10 : undefined,
        windKmh: Number.isFinite(Number(windArr[i])) ? Math.round(Number(windArr[i])) : undefined,
      });
    }

    // Full 7-day forecast
    const dailyTimes: string[] = Array.isArray(data.daily?.time) ? data.daily.time : [];
    const dailyCodes: number[] = Array.isArray(data.daily?.weather_code) ? data.daily.weather_code : [];
    const dailyMax: number[] = Array.isArray(data.daily?.temperature_2m_max)
      ? data.daily.temperature_2m_max
      : [];
    const dailyMin: number[] = Array.isArray(data.daily?.temperature_2m_min)
      ? data.daily.temperature_2m_min
      : [];
    const dailyProb: number[] = Array.isArray(data.daily?.precipitation_probability_max)
      ? data.daily.precipitation_probability_max
      : [];
    const dailySunrise: string[] = Array.isArray(data.daily?.sunrise) ? data.daily.sunrise : [];
    const dailySunset: string[] = Array.isArray(data.daily?.sunset) ? data.daily.sunset : [];
    const dailyUv: number[] = Array.isArray(data.daily?.uv_index_max) ? data.daily.uv_index_max : [];
    const dailyWind: number[] = Array.isArray(data.daily?.wind_speed_10m_max)
      ? data.daily.wind_speed_10m_max
      : [];

    const daily: DailyPoint[] = dailyTimes.slice(0, 7).map((isoDate, idx) => {
      const mapped = mapWmoWeather(Number(dailyCodes[idx] ?? 0), true);
      return {
        date: isoDate,
        weekday: formatWeekdayLabel(isoDate, idx),
        highC: Number(dailyMax[idx] ?? cur.temperature_2m ?? 24),
        lowC: Number(dailyMin[idx] ?? cur.temperature_2m ?? 14),
        glyph: mapped.glyph,
        condition: mapped.condition,
        precipProbMax: Number.isFinite(Number(dailyProb[idx])) ? Math.round(Number(dailyProb[idx])) : 0,
        sunrise: dailySunrise[idx],
        sunset: dailySunset[idx],
        uvIndexMax: Number.isFinite(Number(dailyUv[idx]))
          ? Math.round(Number(dailyUv[idx]) * 10) / 10
          : undefined,
        windMaxKmh: Number.isFinite(Number(dailyWind[idx])) ? Math.round(Number(dailyWind[idx])) : undefined,
      };
    });

    const curVisM = Number(visArr[currentIdx]);
    const curUv = Number(uvs[currentIdx]);
    const curPrecipProb = Number(probs[currentIdx]);
    const curPressure = Number(cur.surface_pressure);
    const curWindDir = Number(cur.wind_direction_10m);
    const curPrecipMm = Number(cur.precipitation);
    const curCloud = Number(cur.cloud_cover);

    const snap: WeatherSnapshot = {
      city: city || '当前位置',
      latitude: lat,
      longitude: lon,
      tempC: Number(cur.temperature_2m ?? 20),
      apparentC: Number(cur.apparent_temperature ?? cur.temperature_2m ?? 20),
      highC: Number(dailyMax[0] ?? cur.temperature_2m ?? 24),
      lowC: Number(dailyMin[0] ?? cur.temperature_2m ?? 14),
      humidity,
      windKmh: Math.round(Number(cur.wind_speed_10m ?? 6)),
      windDirectionDeg: Number.isFinite(curWindDir) ? Math.round(curWindDir) : undefined,
      precipProb: Number.isFinite(curPrecipProb)
        ? Math.round(curPrecipProb)
        : daily[0]?.precipProbMax,
      precipitationMm: Number.isFinite(curPrecipMm) ? Math.round(curPrecipMm * 10) / 10 : undefined,
      pressureHpa: Number.isFinite(curPressure) ? Math.round(curPressure) : undefined,
      visibilityKm: Number.isFinite(curVisM) ? Math.round((curVisM / 1000) * 10) / 10 : undefined,
      uvIndex: Number.isFinite(curUv) ? Math.round(curUv * 10) / 10 : daily[0]?.uvIndexMax,
      cloudCover: Number.isFinite(curCloud) ? Math.round(curCloud) : undefined,
      sunrise: dailySunrise[0],
      sunset: dailySunset[0],
      condition,
      glyph,
      isDay,
      hourly,
      hourly24,
      daily,
      aqi,
      updatedAt: Date.now(),
    };

    weatherCache.set(cacheKey, snap);
    if (opts.city?.trim()) {
      weatherCache.set(`city:${opts.city.trim().toLowerCase()}`, snap);
    }
    persistStorage();
    notifyWeatherListeners();
    return snap;
  })().finally(() => {
    inflightRequests.delete(cacheKey);
  });

  inflightRequests.set(cacheKey, task);
  const res = await task;
  return { ...res, city: city || res.city };
}
