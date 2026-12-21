import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../src/utils/weather.ts', import.meta.url), 'utf8');
const js = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 });
const {
  forecastLayout,
  mapWmoWeather,
  formatTemp,
  formatWindDirection,
  getBeaufortLabel,
  getAqiMeta,
  getUvLevel,
  getHumidityComfort,
  extractTimeHHMM,
  getSolarProgress,
  fetchWeatherSnapshot,
  getCachedWeatherSnapshot,
  seedWeatherCache,
  subscribeWeatherStore,
} = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

test('forecast grows from the compact chart to 24 sequential hours and six future days', () => {
  const hourly24 = Array.from({length:24}, (_,hour) => ({hour}));
  const daily = Array.from({length:7}, (_,date) => ({date}));
  const weather = {hourly24, hourly: hourly24.slice(1,5), daily};
  const compact = forecastLayout(weather, 300, 80);
  const wide = forecastLayout(weather, 1068, 173);
  assert.equal(compact.hours.length, 6);
  assert.equal(compact.days.length, 0);
  assert.deepEqual(wide.hours, hourly24);
  assert.deepEqual(wide.days, daily.slice(1));
  assert.equal(wide.dailyColumns, 6);
  const tall = forecastLayout(weather, 238, 430);
  assert.equal(tall.dailyColumns, 2);
  assert.equal(tall.days.length, 6);
  assert.ok(tall.detail);
  const sparse = forecastLayout({hourly:weather.hourly, hourly24:[], daily:daily.slice(0,3)}, 1100, 220);
  assert.equal(sparse.hours.length, 4);
  assert.equal(sparse.days.length, 2);
  assert.equal(forecastLayout({hourly:[]}, 1100, 220).days.length, 0);
});

test('weather formatters map WMO codes, units, wind, AQI, UV, humidity, and solar arc accurately', () => {
  assert.deepEqual(mapWmoWeather(0, true), { condition: '晴', glyph: 'clear-day' });
  assert.deepEqual(mapWmoWeather(0, false), { condition: '晴', glyph: 'clear-night' });
  assert.deepEqual(mapWmoWeather(95, true), { condition: '雷阵雨', glyph: 'thunder' });

  assert.equal(formatTemp(20.4, 'C'), 20);
  assert.equal(formatTemp(0, 'F'), 32);
  assert.equal(formatTemp(25, 'F'), 77);

  assert.equal(formatWindDirection(0), '北风');
  assert.equal(formatWindDirection(135), '东南风');
  assert.equal(formatWindDirection(270), '西风');
  assert.equal(getBeaufortLabel(15), '3级 微风');

  assert.equal(getAqiMeta(32).category, '优');
  assert.equal(getAqiMeta(125).category, '轻度');
  assert.equal(getUvLevel(7.2), '强');
  assert.equal(getHumidityComfort(52), '舒适');
  assert.equal(extractTimeHHMM('2026-06-01T05:18'), '05:18');

  const noon = new Date(2026, 5, 1, 12, 30);
  const solar = getSolarProgress(noon, '2026-06-01T06:30', '2026-06-01T18:30');
  assert.equal(solar.isDaytime, true);
  assert.ok(Math.abs(solar.progress - 0.5) < 0.01);
  assert.equal(solar.daylightText, '12小时');
});

test('shared weather store deduplicates concurrent fetches and reuses warm cache', async () => {
  const originalFetch = globalThis.fetch;
  let forecastCalls = 0;
  let aqiCalls = 0;
  let listenerNotified = 0;
  const unsub = subscribeWeatherStore(() => {
    listenerNotified += 1;
  });

  const hours = Array.from({ length: 30 }, (_, i) => {
    const day = i < 24 ? '01' : '02';
    const hh = String(i % 24).padStart(2, '0');
    return `2026-06-${day}T${hh}:00`;
  });

  let currentHumidity = 54;
  let hourlyHumidity = 70;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('air-quality-api')) {
      aqiCalls += 1;
      return {
        ok: true,
        json: async () => ({
          current: { us_aqi: 42, european_aqi: 25, pm2_5: 10.4, pm10: 21.2 },
        }),
      };
    }
    assert.ok(new URL(u).searchParams.get('hourly').split(',').includes('relative_humidity_2m'));
    forecastCalls += 1;
    await new Promise((r) => setTimeout(r, 15));
    return {
      ok: true,
      json: async () => ({
        current: {
          time: '2026-06-01T10:00',
          temperature_2m: 23.4,
          relative_humidity_2m: currentHumidity,
          apparent_temperature: 22.8,
          precipitation: 0,
          weather_code: 1,
          cloud_cover: 15,
          surface_pressure: 1013.2,
          wind_speed_10m: 11.4,
          wind_direction_10m: 135,
          is_day: 1,
        },
        hourly: {
          time: hours,
          temperature_2m: hours.map((_, i) => 18 + (i % 10)),
          relative_humidity_2m: hours.map((_, i) => i === 10 ? hourlyHumidity : i === 12 ? null : i === 13 ? 0 : 60 + i),
          precipitation_probability: hours.map(() => 10),
          weather_code: hours.map(() => 1),
          visibility: hours.map(() => 16000),
          uv_index: hours.map(() => 5.5),
          wind_speed_10m: hours.map(() => 11),
          is_day: hours.map((_, i) => (i % 24 >= 6 && i % 24 < 19 ? 1 : 0)),
        },
        daily: {
          time: [
            '2026-06-01',
            '2026-06-02',
            '2026-06-03',
            '2026-06-04',
            '2026-06-05',
            '2026-06-06',
            '2026-06-07',
          ],
          weather_code: [1, 2, 61, 0, 3, 1, 2],
          temperature_2m_max: [26, 27, 22, 25, 24, 26, 28],
          temperature_2m_min: [15, 16, 14, 15, 14, 16, 17],
          sunrise: Array(7).fill('2026-06-01T05:15'),
          sunset: Array(7).fill('2026-06-01T19:35'),
          uv_index_max: [7, 8, 4, 7, 5, 7, 8],
          precipitation_probability_max: [10, 20, 80, 5, 30, 10, 15],
          wind_speed_10m_max: [14, 16, 22, 12, 15, 13, 14],
        },
      }),
    };
  };

  try {
    const query = { city: '杭州', latitude: 30.27, longitude: 120.16 };
    const [a, b, c] = await Promise.all([
      fetchWeatherSnapshot(query),
      fetchWeatherSnapshot(query),
      fetchWeatherSnapshot(query),
    ]);

    assert.equal(forecastCalls, 1, 'concurrent calls must share one forecast fetch');
    assert.equal(aqiCalls, 1, 'concurrent calls must share one AQI fetch');
    assert.equal(a.city, '杭州');
    assert.equal(b.daily.length, 7);
    assert.equal(c.hourly24.length, 20);
    assert.equal(a.aqi?.usAqi, 42);
    assert.equal(a.aqi?.category, '优');
    assert.deepEqual(a.hourly24.slice(0, 4).map(h => h.humidity), [54, 71, undefined, 0]);
    assert.equal(a.hourly[0].humidity, 71);
    assert.equal(a.pressureHpa, 1013);
    assert.equal(a.visibilityKm, 16);
    assert.ok(listenerNotified >= 1);

    // Subsequent call hits warm cache with zero additional HTTP calls
    const cached = await fetchWeatherSnapshot(query);
    assert.equal(forecastCalls, 1);
    assert.equal(cached.tempC, 23.4);

    // Cross-window seedWeatherCache populates cache synchronously
    seedWeatherCache({
      '31.23,121.47': { ...cached, city: '上海', updatedAt: Date.now() + 1000 },
    });
    const seeded = getCachedWeatherSnapshot({ latitude: 31.23, longitude: 121.47 });
    assert.equal(seeded?.city, '上海');

    currentHumidity = null;
    const fallback = await fetchWeatherSnapshot({ ...query, force: true });
    assert.equal(fallback.humidity, 70);
    assert.equal(fallback.hourly24[0].humidity, 70);
    hourlyHumidity = null;
    const missing = await fetchWeatherSnapshot({ ...query, force: true });
    assert.equal(missing.humidity, undefined);
    assert.equal(missing.hourly24[0].humidity, undefined);
  } finally {
    unsub();
    globalThis.fetch = originalFetch;
  }
});
