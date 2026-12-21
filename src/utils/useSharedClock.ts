import { useEffect, useState, useSyncExternalStore } from 'react';
import { useScreen } from './screenContext';

type Listener = (now: Date) => void;

const secondListeners = new Set<Listener>();
const minuteListeners = new Set<Listener>();

let secondTimer = 0;
let minuteTimer = 0;

function tickSeconds() {
  const now = new Date();
  for (const cb of secondListeners) cb(now);
  if (secondListeners.size > 0) {
    secondTimer = window.setTimeout(tickSeconds, Math.max(80, 1000 - now.getMilliseconds() + 14));
  } else {
    secondTimer = 0;
  }
}

function tickMinutes() {
  const now = new Date();
  for (const cb of minuteListeners) cb(now);
  if (minuteListeners.size > 0) {
    const delay = (60 - now.getSeconds()) * 1000 - now.getMilliseconds() + 40;
    minuteTimer = window.setTimeout(tickMinutes, Math.max(250, delay));
  } else {
    minuteTimer = 0;
  }
}

const alwaysVisible = () => false;
const noSub = () => () => {};

/**
 * Shared boundary-aligned clock hook so multiple clock widgets & previews
 * reuse a single timer instead of spawning N independent timers, and pause
 * ticking while the hosting card/display is covered by another window.
 */
export function useSharedClock(showSeconds = false): Date {
  const { power } = useScreen();
  const covered = useSyncExternalStore(
    power?.onVisibility ?? noSub,
    power?.isCovered ?? alwaysVisible,
  );
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    if (covered) return;
    const set = showSeconds ? secondListeners : minuteListeners;
    set.add(setNow);
    setNow(new Date());

    if (showSeconds && !secondTimer) {
      const d = new Date();
      secondTimer = window.setTimeout(tickSeconds, Math.max(80, 1000 - d.getMilliseconds() + 14));
    } else if (!showSeconds && !minuteTimer) {
      const d = new Date();
      const delay = (60 - d.getSeconds()) * 1000 - d.getMilliseconds() + 40;
      minuteTimer = window.setTimeout(tickMinutes, Math.max(250, delay));
    }

    return () => {
      set.delete(setNow);
      if (showSeconds && secondListeners.size === 0 && secondTimer) {
        window.clearTimeout(secondTimer);
        secondTimer = 0;
      }
      if (!showSeconds && minuteListeners.size === 0 && minuteTimer) {
        window.clearTimeout(minuteTimer);
        minuteTimer = 0;
      }
    };
  }, [showSeconds, covered]);

  return now;
}
