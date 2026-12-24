import React, { useCallback, useEffect, useRef, useState } from 'react';

interface ScrollAreaProps {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  viewportClassName?: string;
  viewportStyle?: React.CSSProperties;
  contentClassName?: string;
  contentStyle?: React.CSSProperties;
  /** Vertical inset from top and bottom edges for the floating scrollbar track (px). */
  trackInset?: number;
  /** Idle delay before the scrollbar smoothly fades out (ms). */
  hideDelayMs?: number;
}

const MIN_THUMB_HEIGHT = 30;
const THUMB_GRAB_PADDING = 6;

export const ScrollArea: React.FC<ScrollAreaProps> = ({
  children,
  className = '',
  style,
  viewportClassName = '',
  viewportStyle,
  contentClassName = '',
  contentStyle,
  trackInset = 6,
  hideDelayMs = 950,
}) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);

  const [scrollable, setScrollable] = useState(false);
  const [visible, setVisible] = useState(false);
  const [hoverTrack, setHoverTrack] = useState(false);
  const [dragging, setDragging] = useState(false);

  const hoverTrackRef = useRef(false);
  const draggingRef = useRef(false);
  const hideTimerRef = useRef<number>(0);
  const cleanupDragRef = useRef<(() => void) | null>(null);
  const thumbMetricsRef = useRef<{ top: number; height: number; maxThumbY: number; maxScroll: number }>({
    top: 0,
    height: 0,
    maxThumbY: 0,
    maxScroll: 0,
  });

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = 0;
    }
  }, []);

  const scheduleHide = useCallback(
    (delay = hideDelayMs) => {
      clearHideTimer();
      hideTimerRef.current = window.setTimeout(() => {
        hideTimerRef.current = 0;
        if (!hoverTrackRef.current && !draggingRef.current) {
          setVisible(false);
        }
      }, delay);
    },
    [clearHideTimer, hideDelayMs]
  );

  const reveal = useCallback(
    (autoHide = true, delay = hideDelayMs) => {
      const vp = viewportRef.current;
      if (!vp || vp.scrollHeight - vp.clientHeight <= 1) return;
      setVisible(true);
      if (autoHide) {
        scheduleHide(delay);
      } else {
        clearHideTimer();
      }
    },
    [clearHideTimer, hideDelayMs, scheduleHide]
  );

  const syncThumb = useCallback(() => {
    const vp = viewportRef.current;
    const track = trackRef.current;
    const thumb = thumbRef.current;
    if (!vp || !track || !thumb) return;

    const maxScroll = vp.scrollHeight - vp.clientHeight;
    const canScroll = maxScroll > 1;
    setScrollable((prev) => (prev === canScroll ? prev : canScroll));

    if (!canScroll) {
      thumbMetricsRef.current = { top: 0, height: 0, maxThumbY: 0, maxScroll: 0 };
      thumb.style.height = '0px';
      thumb.style.transform = 'translate3d(0, 0, 0)';
      if (!draggingRef.current) {
        clearHideTimer();
        setVisible(false);
      }
      return;
    }

    const trackH = track.clientHeight;
    if (trackH <= 0) return;

    const thumbH = Math.max(
      MIN_THUMB_HEIGHT,
      Math.min(trackH, Math.round((vp.clientHeight / vp.scrollHeight) * trackH))
    );
    const maxThumbY = Math.max(0, trackH - thumbH);
    const ratio = Math.min(1, Math.max(0, vp.scrollTop / maxScroll));
    const thumbY = ratio * maxThumbY;

    thumbMetricsRef.current = { top: thumbY, height: thumbH, maxThumbY, maxScroll };
    thumb.style.height = `${thumbH}px`;
    thumb.style.transform = `translate3d(0, ${thumbY.toFixed(2)}px, 0)`;
  }, [clearHideTimer]);

  useEffect(() => {
    const vp = viewportRef.current;
    const content = contentRef.current;
    const track = trackRef.current;
    if (!vp || !content || !track) return;

    syncThumb();
    const raf = requestAnimationFrame(syncThumb);

    const ro = new ResizeObserver(syncThumb);
    ro.observe(vp);
    ro.observe(content);
    ro.observe(track);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      clearHideTimer();
      cleanupDragRef.current?.();
      cleanupDragRef.current = null;
    };
  }, [syncThumb, clearHideTimer]);

  const handleScroll = useCallback(() => {
    syncThumb();
    reveal(true);
  }, [syncThumb, reveal]);

  const handleRootEnter = useCallback(() => {
    syncThumb();
    reveal(true, 1150);
  }, [syncThumb, reveal]);

  const handleRootLeave = useCallback(() => {
    if (!draggingRef.current) {
      hoverTrackRef.current = false;
      setHoverTrack(false);
      scheduleHide(260);
    }
  }, [scheduleHide]);

  const handleTrackEnter = useCallback(() => {
    hoverTrackRef.current = true;
    setHoverTrack(true);
    syncThumb();
    reveal(false);
  }, [syncThumb, reveal]);

  const handleTrackLeave = useCallback(() => {
    hoverTrackRef.current = false;
    setHoverTrack(false);
    if (!draggingRef.current) {
      scheduleHide(550);
    }
  }, [scheduleHide]);

  const handleTrackPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const vp = viewportRef.current;
      const track = trackRef.current;
      if (!vp || !track) return;

      syncThumb();
      const { top: thumbTop, height: thumbH, maxThumbY, maxScroll } = thumbMetricsRef.current;
      if (maxScroll <= 1 || maxThumbY <= 0) return;

      e.preventDefault();
      e.stopPropagation();

      // End any stale drag session defensively.
      cleanupDragRef.current?.();

      const trackRect = track.getBoundingClientRect();
      const scale = trackRect.height / track.clientHeight || 1;
      const localY = (e.clientY - trackRect.top) / scale;
      const hitThumb =
        localY >= thumbTop - THUMB_GRAB_PADDING &&
        localY <= thumbTop + thumbH + THUMB_GRAB_PADDING;

      let startScrollTop = vp.scrollTop;
      if (!hitThumb) {
        // Jump thumb center to pointer position and immediately allow continuous scrubbing.
        const targetThumbY = Math.min(maxThumbY, Math.max(0, localY - thumbH / 2));
        startScrollTop = (targetThumbY / maxThumbY) * maxScroll;
        vp.scrollTop = startScrollTop;
        syncThumb();
      }

      const startY = e.clientY;
      const pointerId = e.pointerId;
      try {
        track.setPointerCapture(pointerId);
      } catch {}

      draggingRef.current = true;
      setDragging(true);
      reveal(false);

      const suppressNextClick = (ev: MouseEvent) => {
        ev.stopPropagation();
        ev.preventDefault();
      };

      const finish = () => {
        if (!draggingRef.current) return;
        cleanup();
        draggingRef.current = false;
        setDragging(false);
        // Prevent releasing outside the dialog from triggering the modal scrim onClick.
        window.addEventListener('click', suppressNextClick, { capture: true, once: true });
        window.setTimeout(() => {
          window.removeEventListener('click', suppressNextClick, { capture: true });
        }, 120);
        if (!hoverTrackRef.current) {
          scheduleHide(750);
        }
      };

      const onMove = (ev: PointerEvent | MouseEvent) => {
        if (!draggingRef.current) return;
        if ('buttons' in ev && (ev.buttons & 1) === 0) {
          finish();
          return;
        }
        ev.preventDefault();
        const dy = ev.clientY - startY;
        const nextTop = startScrollTop + (dy / scale / maxThumbY) * maxScroll;
        vp.scrollTop = Math.min(maxScroll, Math.max(0, nextTop));
        syncThumb();
      };

      const cleanup = () => {
        try {
          if (track.hasPointerCapture(pointerId)) {
            track.releasePointerCapture(pointerId);
          }
        } catch {}
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('mouseup', finish);
        window.removeEventListener('pointercancel', finish);
        window.removeEventListener('blur', finish);
        if (cleanupDragRef.current === cleanup) {
          cleanupDragRef.current = null;
        }
      };

      cleanupDragRef.current = cleanup;
      window.addEventListener('pointermove', onMove, { passive: false });
      window.addEventListener('mousemove', onMove, { passive: false });
      window.addEventListener('pointerup', finish);
      window.addEventListener('mouseup', finish);
      window.addEventListener('pointercancel', finish);
      window.addEventListener('blur', finish);
    },
    [reveal, scheduleHide, syncThumb]
  );

  return (
    <div
      className={`aura-scroll-root ${className}`}
      style={style}
      data-scrollable={scrollable ? 'true' : undefined}
      data-visible={scrollable && visible ? 'true' : undefined}
      data-hover-track={hoverTrack ? 'true' : undefined}
      data-dragging={dragging ? 'true' : undefined}
      onPointerEnter={handleRootEnter}
      onPointerLeave={handleRootLeave}
    >
      <div
        ref={viewportRef}
        className={`aura-scroll-viewport ${viewportClassName}`}
        style={viewportStyle}
        onScroll={handleScroll}
      >
        <div ref={contentRef} className={contentClassName} style={contentStyle}>
          {children}
        </div>
      </div>

      <div
        ref={trackRef}
        aria-hidden="true"
        className="aura-scroll-track"
        style={{ top: trackInset, bottom: trackInset }}
        onPointerEnter={handleTrackEnter}
        onPointerLeave={handleTrackLeave}
        onPointerDown={handleTrackPointerDown}
      >
        <div ref={thumbRef} className="aura-scroll-thumb" />
      </div>
    </div>
  );
};

interface HorizontalScrollAreaProps {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  viewportClassName?: string;
  viewportStyle?: React.CSSProperties;
  contentClassName?: string;
  contentStyle?: React.CSSProperties;
  /** Horizontal inset from left and right edges for the floating scrollbar track (px). */
  trackInset?: number;
  /** Idle delay before the scrollbar smoothly fades out (ms). */
  hideDelayMs?: number;
  /** Multiplier converting vertical mouse wheel delta into horizontal scroll delta. */
  wheelMultiplier?: number;
}

const MIN_THUMB_WIDTH = 34;

export const HorizontalScrollArea: React.FC<HorizontalScrollAreaProps> = ({
  children,
  className = '',
  style,
  viewportClassName = '',
  viewportStyle,
  contentClassName = '',
  contentStyle,
  trackInset = 6,
  hideDelayMs = 900,
  wheelMultiplier = 1.15,
}) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);

  const [scrollable, setScrollable] = useState(false);
  const [visible, setVisible] = useState(false);
  const [hoverTrack, setHoverTrack] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [panning, setPanning] = useState(false);

  const hoverTrackRef = useRef(false);
  const draggingRef = useRef(false);
  const panningRef = useRef(false);
  const hideTimerRef = useRef<number>(0);
  const cleanupDragRef = useRef<(() => void) | null>(null);
  const glideRafRef = useRef<number>(0);
  const glideTargetRef = useRef(0);
  const glidePosRef = useRef(0);
  const glideLastTsRef = useRef(0);
  const thumbMetricsRef = useRef<{ left: number; width: number; maxThumbX: number; maxScroll: number }>({
    left: 0,
    width: 0,
    maxThumbX: 0,
    maxScroll: 0,
  });

  const stopGlide = useCallback(() => {
    if (glideRafRef.current) {
      cancelAnimationFrame(glideRafRef.current);
      glideRafRef.current = 0;
    }
    glideLastTsRef.current = 0;
  }, []);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = 0;
    }
  }, []);

  const scheduleHide = useCallback(
    (delay = hideDelayMs) => {
      clearHideTimer();
      hideTimerRef.current = window.setTimeout(() => {
        hideTimerRef.current = 0;
        if (!hoverTrackRef.current && !draggingRef.current && !panningRef.current) {
          setVisible(false);
        }
      }, delay);
    },
    [clearHideTimer, hideDelayMs]
  );

  const reveal = useCallback(
    (autoHide = true, delay = hideDelayMs) => {
      const vp = viewportRef.current;
      if (!vp || vp.scrollWidth - vp.clientWidth <= 1) return;
      setVisible(true);
      if (autoHide) {
        scheduleHide(delay);
      } else {
        clearHideTimer();
      }
    },
    [clearHideTimer, hideDelayMs, scheduleHide]
  );

  const syncThumb = useCallback(() => {
    const root = rootRef.current;
    const vp = viewportRef.current;
    const track = trackRef.current;
    const thumb = thumbRef.current;
    if (!root || !vp || !track || !thumb) return;

    const maxScroll = vp.scrollWidth - vp.clientWidth;
    const canScroll = maxScroll > 1;
    setScrollable((prev) => (prev === canScroll ? prev : canScroll));

    if (!canScroll) {
      root.removeAttribute('data-fade-left');
      root.removeAttribute('data-fade-right');
      thumbMetricsRef.current = { left: 0, width: 0, maxThumbX: 0, maxScroll: 0 };
      thumb.style.width = '0px';
      thumb.style.transform = 'translate3d(0, 0, 0)';
      if (!draggingRef.current && !panningRef.current) {
        clearHideTimer();
        setVisible(false);
      }
      return;
    }

    if (vp.scrollLeft > 4) root.setAttribute('data-fade-left', 'true');
    else root.removeAttribute('data-fade-left');
    if (vp.scrollLeft < maxScroll - 4) root.setAttribute('data-fade-right', 'true');
    else root.removeAttribute('data-fade-right');

    const trackW = track.clientWidth;
    if (trackW <= 0) return;

    const thumbW = Math.max(
      MIN_THUMB_WIDTH,
      Math.min(trackW, Math.round((vp.clientWidth / vp.scrollWidth) * trackW))
    );
    const maxThumbX = Math.max(0, trackW - thumbW);
    const ratio = Math.min(1, Math.max(0, vp.scrollLeft / maxScroll));
    const thumbX = ratio * maxThumbX;

    thumbMetricsRef.current = { left: thumbX, width: thumbW, maxThumbX, maxScroll };
    thumb.style.width = `${thumbW}px`;
    thumb.style.transform = `translate3d(${thumbX.toFixed(2)}px, 0, 0)`;
  }, [clearHideTimer]);

  useEffect(() => {
    const vp = viewportRef.current;
    const content = contentRef.current;
    const track = trackRef.current;
    if (!vp || !content || !track) return;

    syncThumb();
    const raf = requestAnimationFrame(syncThumb);

    const ro = new ResizeObserver(syncThumb);
    ro.observe(vp);
    ro.observe(content);
    ro.observe(track);

    const onWheel = (e: WheelEvent) => {
      const maxScroll = vp.scrollWidth - vp.clientWidth;
      if (maxScroll <= 1) return;

      const dominant = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const unit = e.deltaMode === 1 ? 36 : e.deltaMode === 2 ? vp.clientWidth * 0.85 : 1;
      const delta = dominant * unit * wheelMultiplier;
      if (Math.abs(delta) < 0.5) return;

      const cur = glideRafRef.current ? glideTargetRef.current : vp.scrollLeft;
      const atStart = delta < 0 && vp.scrollLeft <= 0.5 && cur <= 0.5;
      const atEnd = delta > 0 && vp.scrollLeft >= maxScroll - 0.5 && cur >= maxScroll - 0.5;
      if (atStart || atEnd) return;

      e.preventDefault();
      e.stopPropagation();

      const nextTarget = Math.min(maxScroll, Math.max(0, cur + delta));
      reveal(true);

      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        stopGlide();
        glidePosRef.current = nextTarget;
        glideTargetRef.current = nextTarget;
        vp.scrollLeft = nextTarget;
        syncThumb();
        return;
      }

      if (!glideRafRef.current) {
        glidePosRef.current = vp.scrollLeft;
      }
      glideTargetRef.current = nextTarget;

      if (!glideRafRef.current) {
        const step = (ts: number) => {
          const prevTs = glideLastTsRef.current || ts;
          const dt = Math.min(0.05, Math.max(0.001, (ts - prevTs) / 1000));
          glideLastTsRef.current = ts;

          const latestMax = vp.scrollWidth - vp.clientWidth;
          const target = Math.min(latestMax, Math.max(0, glideTargetRef.current));
          glideTargetRef.current = target;

          const diff = target - glidePosRef.current;
          if (Math.abs(diff) < 0.35) {
            glidePosRef.current = target;
            vp.scrollLeft = target;
            syncThumb();
            glideRafRef.current = 0;
            glideLastTsRef.current = 0;
            return;
          }

          glidePosRef.current += diff * (1 - Math.exp(-15 * dt));
          vp.scrollLeft = glidePosRef.current;
          syncThumb();
          glideRafRef.current = requestAnimationFrame(step);
        };
        glideRafRef.current = requestAnimationFrame(step);
      }
    };

    vp.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      vp.removeEventListener('wheel', onWheel);
      stopGlide();
      clearHideTimer();
      cleanupDragRef.current?.();
      cleanupDragRef.current = null;
    };
  }, [syncThumb, clearHideTimer, reveal, stopGlide, wheelMultiplier]);

  const handleScroll = useCallback(() => {
    syncThumb();
    reveal(true);
  }, [syncThumb, reveal]);

  const handleRootEnter = useCallback(() => {
    syncThumb();
    reveal(true, 1100);
  }, [syncThumb, reveal]);

  const handleRootLeave = useCallback(() => {
    if (!draggingRef.current && !panningRef.current) {
      hoverTrackRef.current = false;
      setHoverTrack(false);
      scheduleHide(260);
    }
  }, [scheduleHide]);

  const handleTrackEnter = useCallback(() => {
    hoverTrackRef.current = true;
    setHoverTrack(true);
    syncThumb();
    reveal(false);
  }, [syncThumb, reveal]);

  const handleTrackLeave = useCallback(() => {
    hoverTrackRef.current = false;
    setHoverTrack(false);
    if (!draggingRef.current) {
      scheduleHide(550);
    }
  }, [scheduleHide]);

  const handleViewportPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || e.pointerType !== 'mouse') return;
      const vp = viewportRef.current;
      if (!vp || vp.scrollWidth - vp.clientWidth <= 1) return;

      stopGlide();
      cleanupDragRef.current?.();

      const startX = e.clientX;
      const startScrollLeft = vp.scrollLeft;
      const panScale = vp.getBoundingClientRect().width / vp.offsetWidth || 1;
      const pointerId = e.pointerId;
      let moved = false;

      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        if ((ev.buttons & 1) === 0) {
          finish();
          return;
        }
        const dx = ev.clientX - startX;
        if (!moved && Math.abs(dx) > 4) {
          moved = true;
          panningRef.current = true;
          setPanning(true);
          try {
            vp.setPointerCapture(pointerId);
          } catch {}
          reveal(false);
        }
        if (moved) {
          ev.preventDefault();
          const maxScroll = vp.scrollWidth - vp.clientWidth;
          vp.scrollLeft = Math.min(maxScroll, Math.max(0, startScrollLeft - dx / panScale));
          glidePosRef.current = vp.scrollLeft;
          glideTargetRef.current = vp.scrollLeft;
          syncThumb();
        }
      };

      const finish = () => {
        cleanup();
        if (moved) {
          panningRef.current = false;
          setPanning(false);
          if (!hoverTrackRef.current) scheduleHide(750);
        }
      };

      const cleanup = () => {
        try {
          if (vp.hasPointerCapture(pointerId)) vp.releasePointerCapture(pointerId);
        } catch {}
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        window.removeEventListener('blur', finish);
        if (cleanupDragRef.current === cleanup) cleanupDragRef.current = null;
      };

      cleanupDragRef.current = cleanup;
      window.addEventListener('pointermove', onMove, { passive: false });
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
      window.addEventListener('blur', finish);
    },
    [reveal, scheduleHide, stopGlide, syncThumb]
  );

  const handleTrackPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const vp = viewportRef.current;
      const track = trackRef.current;
      if (!vp || !track) return;

      stopGlide();
      syncThumb();
      const { left: thumbLeft, width: thumbW, maxThumbX, maxScroll } = thumbMetricsRef.current;
      if (maxScroll <= 1 || maxThumbX <= 0) return;

      e.preventDefault();
      e.stopPropagation();

      cleanupDragRef.current?.();

      const trackRect = track.getBoundingClientRect();
      const scale = trackRect.width / track.clientWidth || 1;
      const localX = (e.clientX - trackRect.left) / scale;
      const hitThumb =
        localX >= thumbLeft - THUMB_GRAB_PADDING &&
        localX <= thumbLeft + thumbW + THUMB_GRAB_PADDING;

      let startScrollLeft = vp.scrollLeft;
      if (!hitThumb) {
        const targetThumbX = Math.min(maxThumbX, Math.max(0, localX - thumbW / 2));
        startScrollLeft = (targetThumbX / maxThumbX) * maxScroll;
        vp.scrollLeft = startScrollLeft;
        glidePosRef.current = startScrollLeft;
        glideTargetRef.current = startScrollLeft;
        syncThumb();
      }

      const startX = e.clientX;
      const pointerId = e.pointerId;
      try {
        track.setPointerCapture(pointerId);
      } catch {}

      draggingRef.current = true;
      setDragging(true);
      reveal(false);

      const suppressNextClick = (ev: MouseEvent) => {
        ev.stopPropagation();
        ev.preventDefault();
      };

      const finish = () => {
        if (!draggingRef.current) return;
        cleanup();
        draggingRef.current = false;
        setDragging(false);
        window.addEventListener('click', suppressNextClick, { capture: true, once: true });
        window.setTimeout(() => {
          window.removeEventListener('click', suppressNextClick, { capture: true });
        }, 120);
        if (!hoverTrackRef.current) scheduleHide(750);
      };

      const onMove = (ev: PointerEvent | MouseEvent) => {
        if (!draggingRef.current) return;
        if ('buttons' in ev && (ev.buttons & 1) === 0) {
          finish();
          return;
        }
        ev.preventDefault();
        const dx = ev.clientX - startX;
        const nextLeft = startScrollLeft + (dx / scale / maxThumbX) * maxScroll;
        vp.scrollLeft = Math.min(maxScroll, Math.max(0, nextLeft));
        glidePosRef.current = vp.scrollLeft;
        glideTargetRef.current = vp.scrollLeft;
        syncThumb();
      };

      const cleanup = () => {
        try {
          if (track.hasPointerCapture(pointerId)) track.releasePointerCapture(pointerId);
        } catch {}
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('mouseup', finish);
        window.removeEventListener('pointercancel', finish);
        window.removeEventListener('blur', finish);
        if (cleanupDragRef.current === cleanup) cleanupDragRef.current = null;
      };

      cleanupDragRef.current = cleanup;
      window.addEventListener('pointermove', onMove, { passive: false });
      window.addEventListener('mousemove', onMove, { passive: false });
      window.addEventListener('pointerup', finish);
      window.addEventListener('mouseup', finish);
      window.addEventListener('pointercancel', finish);
      window.addEventListener('blur', finish);
    },
    [reveal, scheduleHide, stopGlide, syncThumb]
  );

  return (
    <div
      ref={rootRef}
      className={`aura-hscroll-root ${className}`}
      style={style}
      data-scrollable={scrollable ? 'true' : undefined}
      data-visible={scrollable && visible ? 'true' : undefined}
      data-hover-track={hoverTrack ? 'true' : undefined}
      data-dragging={dragging ? 'true' : undefined}
      data-panning={panning ? 'true' : undefined}
      onPointerEnter={handleRootEnter}
      onPointerLeave={handleRootLeave}
    >
      <div
        ref={viewportRef}
        className={`aura-hscroll-viewport ${viewportClassName}`}
        style={viewportStyle}
        onScroll={handleScroll}
        onPointerDown={handleViewportPointerDown}
      >
        <div ref={contentRef} className={contentClassName} style={contentStyle}>
          {children}
        </div>
      </div>

      <div
        ref={trackRef}
        aria-hidden="true"
        className="aura-hscroll-track"
        style={{ left: trackInset, right: trackInset }}
        onPointerEnter={handleTrackEnter}
        onPointerLeave={handleTrackLeave}
        onPointerDown={handleTrackPointerDown}
      >
        <div ref={thumbRef} className="aura-hscroll-thumb" />
      </div>
    </div>
  );
};
