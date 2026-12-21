import { useEffect, useState } from 'react';
import {
  fetchWeatherSnapshot,
  getCachedWeatherSnapshot,
  subscribeWeatherStore,
  WeatherSnapshot,
} from './weather';

export function useWeatherData(opts: {
  city?: string;
  latitude?: number;
  longitude?: number;
  refreshNonce?: number;
  /** When true, only reads shared cache without triggering a network request (ideal for preview cards). */
  passive?: boolean;
}): { weather: WeatherSnapshot | null; loading: boolean } {
  const { city, latitude, longitude, refreshNonce = 0, passive = false } = opts;

  const [weather, setWeather] = useState<WeatherSnapshot | null>(() =>
    getCachedWeatherSnapshot({ city, latitude, longitude })
  );
  const [loading, setLoading] = useState<boolean>(() => !weather && !passive);

  useEffect(() => {
    const syncCached = () => {
      const cached = getCachedWeatherSnapshot({ city, latitude, longitude });
      if (cached) {
        setWeather(cached);
        setLoading(false);
      }
    };
    syncCached();
    return subscribeWeatherStore(syncCached);
  }, [city, latitude, longitude]);

  useEffect(() => {
    if (passive) return;
    let active = true;
    let retryTimer: number | null = null;
    let retryDelayMs = 4000;

    const clearRetry = () => {
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const load = (force = false) => {
      clearRetry();
      if (!getCachedWeatherSnapshot({ city, latitude, longitude })) {
        setLoading(true);
      }
      fetchWeatherSnapshot({ city, latitude, longitude, force })
        .then((snap) => {
          if (active) {
            retryDelayMs = 4000;
            setWeather(snap);
            setLoading(false);
          }
        })
        .catch(() => {
          if (!active) return;
          setLoading(false);
          // Retry quickly with capped backoff when startup network/proxy is not ready yet
          const delay = retryDelayMs;
          retryDelayMs = Math.min(60_000, retryDelayMs * 2);
          retryTimer = window.setTimeout(() => {
            if (!active) return;
            const cached = getCachedWeatherSnapshot({ city, latitude, longitude });
            if (cached) {
              setWeather(cached);
              return;
            }
            load(true);
          }, delay);
        });
    };

    const handleOnline = () => {
      if (!active) return;
      if (!getCachedWeatherSnapshot({ city, latitude, longitude })) {
        retryDelayMs = 4000;
        load(true);
      }
    };

    load(refreshNonce > 0);
    const interval = window.setInterval(() => load(true), 15 * 60 * 1000);
    window.addEventListener('online', handleOnline);
    return () => {
      active = false;
      clearRetry();
      window.clearInterval(interval);
      window.removeEventListener('online', handleOnline);
    };
  }, [city, latitude, longitude, refreshNonce, passive]);

  return { weather, loading };
}
