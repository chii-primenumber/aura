import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { animate, motion, useMotionValue } from 'motion/react';
import { ArrowDownWideNarrow, Plus, Sparkles } from 'lucide-react';
import {
  AppSettings,
  DesktopIcon,
  DesktopWidget,
  ExpandOriginGeometry,
  FolderItem,
  FolderWidget,
  Rect,
  WallpaperInfo,
} from '../types';
import {
  clampFolderPosition,
  computeBubbleRect,
  computeDesktopIconMetrics,
  computeFolderMetrics,
  DropHit,
  findDropTarget,
  getDesktopGrid,
  getDesktopIconHitRect,
  getFolderHitRect,
  getWidgetHitRect,
} from '../utils/layout';
import { getCabinetConfig } from '../utils/cabinet';
import { folderCorners, WallpaperGlass } from './WallpaperGlass';
import { flightOcclusion } from '../utils/iconFlight';
import { AppIcon } from './AppIcon';
import { BlurSwap } from '../motion/primitives';
import { animateBubble, bubbleGeometry, reverseOpening } from '../motion/bubble';
import { DURATIONS, EASINGS, SPRINGS, panelTiming } from '../motion/tokens';

interface ExpandedFolderOverlayProps {
  folder: FolderWidget;
  allFolders?: FolderWidget[];
  allWidgets?: DesktopWidget[];
  allIcons?: DesktopIcon[];
  originGeometry?: ExpandOriginGeometry | null;
  settings: AppSettings;
  wallpaper: WallpaperInfo;
  crossWindow?: boolean;
  onClose: () => void;
  onLaunchItem: (folderId: string, item: FolderItem) => void;
  onRename: (folderId: string, newTitle: string) => void;
  onReorderItems: (folderId: string, fromIndex: number, toIndex: number) => void;
  onToggleSortMode?: (folderId: string) => void;
  onPreviewOutside?: (folderId: string, itemId: string | null) => void;
  onDropOutside?: (
    sourceFolderId: string,
    item: FolderItem,
    target: DropHit | null,
    dropX: number,
    dropY: number
  ) => void;
  onOpenPicker: (folderId: string) => void;
  isFileDragOver: boolean;
  onItemContextMenu: (e: React.MouseEvent, folder: FolderWidget, item: FolderItem) => void;
  onToggleExpandMode: () => void;
}

export const ExpandedFolderOverlay: React.FC<ExpandedFolderOverlayProps> = ({
  folder,
  allFolders = [],
  allWidgets = [],
  allIcons = [],
  originGeometry = null,
  settings,
  wallpaper,
  crossWindow = false,
  onClose,
  onLaunchItem,
  onRename,
  onReorderItems,
  onToggleSortMode,
  onPreviewOutside,
  onDropOutside,
  onOpenPicker,
  isFileDragOver,
  onItemContextMenu,
  onToggleExpandMode,
}) => {
  const [page, setPage] = useState(0);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(folder.title);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ id: string; index: number } | null>(null);
  const previewRef = useRef(onPreviewOutside);
  previewRef.current = onPreviewOutside;
  const [dragOutside, setDragOutside] = useState(false);
  const [outsideTarget, setOutsideTarget] = useState<DropHit | null>(null);
  const [outsideSnapPos, setOutsideSnapPos] = useState<{ x: number; y: number } | null>(null);
  const [isClosing, setIsClosing] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(!crossWindow);

  const reorder = useRef<{
    id: string;
    item: FolderItem;
    pointerId: number;
    startX: number;
    startY: number;
    grabOffsetX: number;
    grabOffsetY: number;
    moved: boolean;
    outside: boolean;
    target: DropHit | null;
    snapPos: { x: number; y: number } | null;
    shellBounds: Rect | null;
    slots: Array<{ cx: number; cy: number; hw: number; hh: number; globalIdx: number }>;
    lastTo: number;
  } | null>(null);

  const dragFloatX = useMotionValue(0);
  const dragFloatY = useMotionValue(0);
  const trackX = useMotionValue(0);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [viewportW, setViewportW] = useState(0);
  const trackAnimRef = useRef<ReturnType<typeof animate> | null>(null);
  const wheelAccRef = useRef(0);
  const wheelResetTimerRef = useRef<number>(0);
  const wheelLockUntilRef = useRef(0);
  const wheelLastDirRef = useRef(0);
  const mountedPageRef = useRef(false);
  const shellRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number>(0);
  const chromeTimerRef = useRef<number>(0);
  const suppressLaunch = useRef(false);
  const closingRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(
    () => () => {
      if (closeTimerRef.current) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = 0;
      }
      if (chromeTimerRef.current) {
        window.clearTimeout(chromeTimerRef.current);
        chromeTimerRef.current = 0;
      }
      if (wheelResetTimerRef.current) {
        window.clearTimeout(wheelResetTimerRef.current);
        wheelResetTimerRef.current = 0;
      }
      trackAnimRef.current?.stop();
    },
    []
  );

  const expressive = settings.material === 'google';
  const isHyperOS = settings.expandMode === 'hyperos';
  const isDark =
    settings.glassTheme === 'dark' ||
    (settings.glassTheme === 'auto' && wallpaper.isDark);
  const isSmartSort = folder.sortMode === 'smart';

  const folderRef = useRef(folder);
  folderRef.current = folder;
  const allFoldersRef = useRef(allFolders);
  allFoldersRef.current = allFolders;
  const allWidgetsRef = useRef(allWidgets);
  allWidgetsRef.current = allWidgets;
  const allIconsRef = useRef(allIcons);
  allIconsRef.current = allIcons;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const wallpaperRef = useRef(wallpaper);
  wallpaperRef.current = wallpaper;
  const originRef = useRef(originGeometry);
  originRef.current = originGeometry;
  const onReorderRef = useRef(onReorderItems);
  onReorderRef.current = onReorderItems;
  const onDropOutsideRef = useRef(onDropOutside);
  onDropOutsideRef.current = onDropOutside;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Deterministic fallback origin geometry in case none was supplied
  const effectiveOrigin = useMemo<ExpandOriginGeometry>(() => {
    if (originGeometry) return originGeometry;
    const m = computeFolderMetrics(folder, settings);
    return {
      cardRect: { x: folder.x, y: folder.y, width: m.width, height: m.height },
      cardRadius: m.isSmall ? Math.min(22, Math.round(m.width * 0.27)) : settings.cardRadius,
      iconRects: {},
    };
  }, [originGeometry, folder, settings]);

  const bubbleRadius = settings.cardRadius;
  const corners = folderCorners(settings.material, bubbleRadius);

  // Batch measurements before writes and run glass and artwork on one WAAPI timeline.
  const transitionRef = useRef<Animation[]>([]);
  const playFolderTransition = useCallback((closing: boolean) => {
    const shell = shellRef.current;
    if (!shell) return [];
    const origin = originRef.current ?? effectiveOrigin;
    const previous = transitionRef.current;
    // A quick second click should reverse the current frame, not jump to fully open.
    if (closing && reverseOpening(previous)) return previous;
    previous.forEach(a => a.cancel());
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timing = panelTiming(closing, reduced, !isHyperOS);
    const { duration } = timing;
    const geometry = bubbleGeometry(shell.getBoundingClientRect(), origin.cardRect,
      folderCorners(settings.material, origin.cardRadius), corners);
    const { tx, ty } = geometry;
    const glyphs = Array.from(gridRef.current?.querySelectorAll<HTMLElement>('[data-flip-glyph-id]') ?? []);
    const targets = glyphs.map(el => {
      const src = origin.iconRects[el.dataset.flipGlyphId!];
      const dst = el.getBoundingClientRect();
      if (!src) return { el, transform: 'scale(.68)', flight: null };
      const dx = src.x + src.width / 2 - dst.left - dst.width / 2 - (isHyperOS ? 0 : tx);
      const dy = src.y + src.height / 2 - dst.top - dst.height / 2 - (isHyperOS ? 0 : ty);
      return { el, transform: `translate3d(${dx}px,${dy}px,0) scale(${src.width / Math.max(1, dst.width)})`, flight: { open: dst, closed: src } };
    });
    const group: Animation[] = isHyperOS ? [] : animateBubble(shell, geometry, closing);
    if (!isHyperOS && !reduced && viewportRef.current) {
      // The moving shell clips the icons. The smaller page viewport must not
      // cut off their travel to a desktop slot outside the expanded grid.
      const viewport = viewportRef.current;
      group.push(viewport.animate([{overflow:'visible'}, {overflow:'visible'}], timing));
      for (const page of viewport.querySelectorAll(':scope > div > [aria-hidden="true"]')) {
        group.push(page.animate([{visibility:'hidden'}, {visibility:'hidden'}], timing));
      }
    }
    const fades = flightOcclusion(targets.flatMap(t => t.flight ? [t.flight] : []));
    for (const { el, transform, flight } of targets) {
      const hidden = !flight;
      const fade = flight && fades.get(flight);
      const open = { transform: 'none', opacity: 1 };
      const collapsed = { transform, opacity: hidden ? 0 : 1 };
      // Overflow has no visible destination. Fade it in place before paths cross.
      const frames: Keyframe[] = [open];
      if (fade) {
        // Sparse opacity keyframes leave the transform on the shell timeline.
        frames.push(
          { offset: Math.max(0, fade.start - .2), opacity: 1 },
          { offset: fade.start, opacity: 0 },
          { offset: fade.end, opacity: 0 },
          { offset: Math.min(1, fade.end + .2), opacity: 1 }
        );
      }
      frames.push(collapsed);
      if (!closing) {
        frames.reverse();
        for (const frame of frames) if (frame.offset != null) frame.offset = 1 - frame.offset;
      }
      group.push(el.animate(frames, hidden ? {
        ...timing, duration: duration * .32, delay: closing ? 0 : duration * .62,
        fill: closing ? 'forwards' : 'backwards',
      } : timing));
    }
    transitionRef.current = group;
    if (!closing) void Promise.allSettled(group.map(a => a.finished)).then(() => {
      if (!closingRef.current && transitionRef.current === group) transitionRef.current = [];
    });
    return group;
  }, [effectiveOrigin, isHyperOS, settings.material, corners]);

  const hasPlayedEnterRef = useRef(false);
  useLayoutEffect(() => {
    if (!crossWindow) return;
    if (hasPlayedEnterRef.current) {
      if (!closingRef.current && !chromeTimerRef.current) setChromeVisible(true);
      return;
    }
    hasPlayedEnterRef.current = true;

    playFolderTransition(false);
    // Fade in header & icon labels smoothly once the card has opened past collapsed footprint
    chromeTimerRef.current = window.setTimeout(() => {
      chromeTimerRef.current = 0;
      if (!closingRef.current) setChromeVisible(true);
    }, 95);
  }, [crossWindow, playFolderTransition]);

  const requestClose = useCallback(() => {
    if (closingRef.current || reorder.current?.moved || dragOutside) return;
    if (!crossWindow) return onCloseRef.current();
    closingRef.current = true;
    window.clearTimeout(chromeTimerRef.current);
    setChromeVisible(false);
    setIsClosing(true);
    const animations = playFolderTransition(true);
    let finished = false;
    const finish = () => {
      if (finished || !shellRef.current) return;
      finished = true;
      window.clearTimeout(closeTimerRef.current);
      onCloseRef.current();
    };
    // Only a suspended compositor should need this fallback.
    closeTimerRef.current = window.setTimeout(finish, 650);
    void Promise.allSettled(animations.map(a => a.finished)).then(finish);
  }, [crossWindow, playFolderTransition, dragOutside]);

  // Pointer drag handler: in-folder reorder + drag-outside cross-folder / desktop extract / icon merge
  useEffect(() => {
    let reopenTimer = 0;
    let settleTimer = 0;
    const cancelReopen = () => {
      window.clearTimeout(reopenTimer);
      reopenTimer = 0;
    };
    const onMove = (e: PointerEvent) => {
      const start = reorder.current;
      if (!start || e.pointerId !== start.pointerId) return;
      if (!(e.buttons & 1)) {
        onEnd(new Event('pointercancel'));
        return;
      }
      if (!start.moved && Math.hypot(e.clientX - start.startX, e.clientY - start.startY) < 6) {
        return;
      }
      if (!start.moved) {
        start.moved = true;
        window.clearTimeout(settleTimer);
        try { shellRef.current?.setPointerCapture(e.pointerId); } catch { /* pointer already released */ }
        suppressLaunch.current = true;
        const nodes = gridRef.current?.querySelectorAll<HTMLElement>('[data-slot-idx]') ?? [];
        start.slots = Array.from(nodes).map((node) => {
          const r = node.getBoundingClientRect();
          return {
            cx: r.left + r.width / 2,
            cy: r.top + r.height / 2,
            hw: r.width * 0.58,
            hh: r.height * 0.58,
            globalIdx: Number(node.dataset.slotIdx ?? 0),
          };
        });
        const shellRect = shellRef.current?.getBoundingClientRect();
        if (shellRect && shellRect.width > 0) {
          start.shellBounds = {
            x: shellRect.left,
            y: shellRect.top,
            width: shellRect.width,
            height: shellRect.height,
          };
        }
        setDraggingId(start.id);
        dragFloatX.stop();
        dragFloatY.stop();
      }

      const cx = e.clientX - start.grabOffsetX;
      const cy = e.clientY - start.grabOffsetY;
      dragFloatX.set(cx);
      dragFloatY.set(cy);

      // Check whether dragged outside the expanded panel bounds to move across folders / extract to desktop
      const bounds = start.shellBounds;
      const canDropOutside = !!onDropOutsideRef.current && !!bounds;
      if (canDropOutside && bounds) {
        const marginOut = 22;
        const isOut = start.outside ||
          e.clientX < bounds.x - marginOut ||
          e.clientX > bounds.x + bounds.width + marginOut ||
          e.clientY < bounds.y - marginOut ||
          e.clientY > bounds.y + bounds.height + marginOut;

        if (isOut !== start.outside) {
          start.outside = isOut;
          setDragOutside(isOut);
          setPreview(null);
          previewRef.current?.(folderRef.current.id, start.id);
        }

        if (isOut) {
          const st = settingsRef.current;
          const wp = wallpaperRef.current;
          const hit = findDropTarget(
            allFoldersRef.current,
            allWidgetsRef.current,
            st,
            e.clientX,
            e.clientY,
            allIconsRef.current
          );
          // Once detached, the old panel bounds are no longer a drop zone.
          // Only deliberate dwelling on the source card reopens it.
          if (hit?.kind === 'folder' && hit.id === folderRef.current.id) {
            if (!reopenTimer) reopenTimer = window.setTimeout(() => {
              reopenTimer = 0;
              if (reorder.current !== start) return;
              start.outside = false;
              start.target = null;
              start.lastTo = folderRef.current.items.findIndex(i => i.id === start.id);
              setDragOutside(false);
              setOutsideTarget(null);
              previewRef.current?.(folderRef.current.id, null);
            }, 430);
          } else cancelReopen();
          start.target = hit ?? null;
          setOutsideTarget(hit ?? null);

          if (!hit) {
            const im = computeDesktopIconMetrics(st);
            const g = getDesktopGrid(st);
            const pos = clampFolderPosition(
              e.clientX - im.width / 2,
              e.clientY - im.iconBoxSize / 2,
              im.width,
              im.height,
              wp.workAreaWidth,
              wp.workAreaHeight,
              st.snapToGrid,
              g
            );
            start.snapPos = pos;
            setOutsideSnapPos(pos);
          } else {
            start.snapPos = null;
            setOutsideSnapPos(null);
          }
          return;
        }
      }

      // Inside folder panel: smooth live reorder
      let bestIdx = -1;
      let bestDist = Infinity;
      for (const slot of start.slots) {
        const dx = Math.abs(cx - slot.cx);
        const dy = Math.abs(cy - slot.cy);
        if (dx <= slot.hw && dy <= slot.hh) {
          const dist = dx * dx + dy * dy;
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = slot.globalIdx;
          }
        }
      }
      if (bestIdx >= 0 && bestIdx !== start.lastTo) {
        start.lastTo = bestIdx;
        setPreview({ id: start.id, index: bestIdx });
      }
    };

    const onEnd = (e: Event) => {
      const start = reorder.current;
      if (!start) return;
      if (e instanceof PointerEvent && e.pointerId !== start.pointerId) return;
      cancelReopen();
      const wasMoved = start.moved;
      const wasOutside = start.outside;
      const item = start.item;
      const target = wasOutside && e.type === 'pointerup'
        ? findDropTarget(allFoldersRef.current, allWidgetsRef.current, settingsRef.current,
            (e as PointerEvent).clientX, (e as PointerEvent).clientY, allIconsRef.current) ?? null
        : start.target;
      const snapPos = start.snapPos;
      reorder.current = null;
      const dropped = wasMoved && e.type === 'pointerup';
      if (dropped && !wasOutside) {
        const cur = folderRef.current;
        const from = cur.items.findIndex(i => i.id === start.id);
        if (from >= 0 && from !== start.lastTo && start.lastTo < cur.items.length) {
          onReorderRef.current(cur.id, from, start.lastTo);
        }
        const slot = start.slots.find(slot => slot.globalIdx === start.lastTo);
        if (slot) {
          animate(dragFloatX, slot.cx, { duration: .12 });
          animate(dragFloatY, slot.cy - 10, { duration: .12 });
        }
        // Retain the local order until the main window acknowledges the drop.
        settleTimer = window.setTimeout(() => {
          setDraggingId(null);
          setPreview(null);
        }, 135);
      } else {
        setDraggingId(null);
        setPreview(null);
      }
      if (!dropped || !wasOutside) setDragOutside(false);
      if (wasOutside && !dropped) previewRef.current?.(folderRef.current.id, null);
      setOutsideTarget(null);
      setOutsideSnapPos(null);

      if (wasMoved && wasOutside && e.type === 'pointerup' && onDropOutsideRef.current) {
        const pe = e as PointerEvent;
        const st = settingsRef.current;
        const wp = wallpaperRef.current;
        const im = computeDesktopIconMetrics(st);
        const g = getDesktopGrid(st);
        const fallbackPos =
          snapPos ??
          clampFolderPosition(
            pe.clientX - im.width / 2,
            pe.clientY - im.iconBoxSize / 2,
            im.width,
            im.height,
            wp.workAreaWidth,
            wp.workAreaHeight,
            st.snapToGrid,
            g
          );
        onDropOutsideRef.current(
          folderRef.current.id,
          item,
          target,
          fallbackPos.x,
          fallbackPos.y
        );
      }

      if (wasMoved) {
        window.setTimeout(() => {
          suppressLaunch.current = false;
        }, 120);
      }
    };

    const cancelDrag = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !reorder.current?.moved) return;
      e.stopImmediatePropagation();
      onEnd(new Event('pointercancel'));
    };
    window.addEventListener('keydown', cancelDrag, true);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    window.addEventListener('blur', onEnd);
    return () => {
      cancelReopen();
      window.clearTimeout(settleTimer);
      window.removeEventListener('keydown', cancelDrag, true);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      window.removeEventListener('blur', onEnd);
    };
  }, [dragFloatX, dragFloatY]);

  useEffect(() => {
    setTitleDraft(folder.title);
  }, [folder.title]);

  useEffect(() => {
    if (editingTitle) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editingTitle]);

  const bubbleRect = useMemo(
    () => computeBubbleRect(folder, settings, wallpaper),
    [folder, settings, wallpaper]
  );

  const gridCols = isHyperOS
    ? folder.items.length <= 9
      ? 3
      : 4
    : bubbleRect.gridCols;
  const perPage = isHyperOS ? gridCols * 4 : bubbleRect.perPage;

  const orderedItems = useMemo(() => {
    if (!preview) return folder.items;
    const from = folder.items.findIndex(i => i.id === preview.id);
    if (from < 0 || from === preview.index) return folder.items;
    const items = [...folder.items];
    items.splice(preview.index, 0, ...items.splice(from, 1));
    return items;
  }, [folder.items, preview]);
  const pages = useMemo(() => {
    const out: FolderItem[][] = [];
    for (let i = 0; i < orderedItems.length; i += perPage) {
      out.push(orderedItems.slice(i, i + perPage));
    }
    return out;
  }, [orderedItems, perPage]);
  const totalPages = Math.max(1, pages.length);
  const safePage = Math.min(page, totalPages - 1);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[data-overlay]')) return;
      if (e.key === 'Escape') {
        if (editingTitle) {
          setEditingTitle(false);
          setTitleDraft(folder.title);
        } else {
          requestClose();
        }
      } else if (!editingTitle && totalPages > 1 && !draggingId && !isClosing) {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          setPage((p) => Math.min(totalPages - 1, p + 1));
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setPage((p) => Math.max(0, p - 1));
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingTitle, folder.title, requestClose, totalPages, draggingId, isClosing]);

  useLayoutEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const measure = () => {
      const nextW = Math.round(vp.clientWidth);
      if (nextW > 0) setViewportW((prev) => (prev === nextW ? prev : nextW));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(vp);
    return () => ro.disconnect();
  }, [folder.items.length === 0]);

  useLayoutEffect(() => {
    if (viewportW <= 0) return;
    const target = -safePage * viewportW;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!mountedPageRef.current || reduced) {
      mountedPageRef.current = true;
      trackAnimRef.current?.stop();
      trackX.jump(target);
      return;
    }
    trackAnimRef.current?.stop();
    trackAnimRef.current = animate(trackX, target, {
      type: 'spring',
      stiffness: 340,
      damping: 32,
      mass: 0.8,
    });
  }, [safePage, viewportW, trackX]);

  const prevViewportWRef = useRef(0);
  useLayoutEffect(() => {
    if (viewportW > 0 && prevViewportWRef.current > 0 && prevViewportWRef.current !== viewportW) {
      trackAnimRef.current?.stop();
      trackX.jump(-safePage * viewportW);
    }
    prevViewportWRef.current = viewportW;
  }, [viewportW, safePage, trackX]);

  const expandedIconSize = isHyperOS
    ? Math.round(settings.iconSize * 1.18)
    : Math.round(settings.iconSize * 1.04);

  const commitTitle = () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== folder.title) {
      onRename(folder.id, trimmed);
    } else {
      setTitleDraft(folder.title);
    }
  };

  const triggerEdgeBounce = useCallback(
    (dir: number) => {
      if (viewportW <= 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const restX = -safePage * viewportW;
      const offset = dir < 0 ? 22 : -22;
      trackAnimRef.current?.stop();
      trackAnimRef.current = animate(trackX, restX + offset, {
        duration: 0.085,
        ease: EASINGS.optical,
        onComplete: () => {
          trackAnimRef.current = animate(trackX, restX, SPRINGS.bouncy);
        },
      });
    },
    [viewportW, safePage, trackX]
  );

  const handleWheel = (e: React.WheelEvent) => {
    if (totalPages <= 1 || draggingId || isClosing) return;
    const raw = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    const unit = e.deltaMode === 1 ? 36 : e.deltaMode === 2 ? 240 : 1;
    const delta = raw * unit;
    if (Math.abs(delta) < 1) return;

    const dir = Math.sign(delta);
    const now = performance.now();
    if (dir !== wheelLastDirRef.current) {
      wheelAccRef.current = 0;
      wheelLockUntilRef.current = 0;
      wheelLastDirRef.current = dir;
    }

    if (wheelResetTimerRef.current) window.clearTimeout(wheelResetTimerRef.current);
    wheelResetTimerRef.current = window.setTimeout(() => {
      wheelResetTimerRef.current = 0;
      wheelAccRef.current = 0;
    }, 140);

    if (now < wheelLockUntilRef.current) return;
    wheelAccRef.current += delta;

    if (Math.abs(wheelAccRef.current) >= 38) {
      wheelAccRef.current = 0;
      wheelLockUntilRef.current = now + 160;
      const next = Math.max(0, Math.min(totalPages - 1, safePage + dir));
      if (next === safePage) {
        triggerEdgeBounce(dir);
      } else {
        setPage(next);
      }
    }
  };

  const titleColor = expressive ? 'var(--md-sys-color-on-primary-container)'
    : isHyperOS || isDark ? '#ffffff' : '#0f172a';
  const labelColor = titleColor;

  const renderOutsideTargetFeedback = () => {
    if (!dragOutside) return null;

    if (outsideTarget?.kind === 'folder') {
      const targetFolder = allFolders.find((f) => f.id === outsideTarget.id);
      if (!targetFolder) return null;
      const m = computeFolderMetrics(targetFolder, settings);
      const r = getFolderHitRect(targetFolder, settings);
      const rad = m.isSmall ? Math.min(22, Math.round(m.width * 0.27)) : settings.cardRadius;
      return (
        <motion.div
          key={`drop-folder-${targetFolder.id}`}
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1.03 }}
          transition={SPRINGS.snappy}
          className="pointer-events-none fixed z-[88] flex items-center justify-center"
          style={{
            left: r.x,
            top: r.y,
            width: m.width,
            height: m.height,
            borderRadius: rad,
            background: 'color-mix(in srgb, var(--md-sys-color-primary) 22%, transparent)',
            boxShadow: 'inset 0 0 0 2.5px var(--md-sys-color-primary)',
          }}
        >
          <span
            className="rounded-full px-3 py-1 text-[11px] font-semibold shadow-md"
            style={{
              background: 'var(--md-sys-color-primary-container)',
              color: 'var(--md-sys-color-on-primary-container)',
            }}
          >
            {targetFolder.id === folder.id ? '放回原文件夹' : `移入「${targetFolder.title}」`}
          </span>
        </motion.div>
      );
    }

    if (outsideTarget?.kind === 'cabinet') {
      const targetWidget = allWidgets.find((w) => w.id === outsideTarget.id);
      if (!targetWidget) return null;
      const r = getWidgetHitRect(targetWidget, settings);
      const cfg = getCabinetConfig(targetWidget);
      return (
        <motion.div
          key={`drop-cab-${targetWidget.id}`}
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1.02 }}
          transition={SPRINGS.snappy}
          className="pointer-events-none fixed z-[88] flex items-center justify-center"
          style={{
            left: r.x,
            top: r.y,
            width: r.width,
            height: r.height,
            borderRadius: settings.cardRadius,
            background: 'color-mix(in srgb, var(--md-sys-color-primary) 20%, transparent)',
            boxShadow: 'inset 0 0 0 2.5px var(--md-sys-color-primary)',
          }}
        >
          <span
            className="rounded-full px-3 py-1 text-[11px] font-semibold shadow-md"
            style={{
              background: 'var(--md-sys-color-primary-container)',
              color: 'var(--md-sys-color-on-primary-container)',
            }}
          >
            收入「{cfg.title}」
          </span>
        </motion.div>
      );
    }

    if (outsideTarget?.kind === 'icon') {
      const targetIcon = allIcons.find((ic) => ic.id === outsideTarget.id);
      if (!targetIcon) return null;
      const r = getDesktopIconHitRect(targetIcon, settings);
      const im = computeDesktopIconMetrics(settings);
      const rad = Math.min(22, Math.round(im.width * 0.27));
      return (
        <motion.div
          key={`drop-icon-${targetIcon.id}`}
          initial={{ opacity: 0, scale: 0.92 }}
          animate={{ opacity: 1, scale: 1.08 }}
          transition={SPRINGS.snappy}
          className="pointer-events-none fixed z-[88] flex items-center justify-center"
          style={{
            left: r.x,
            top: r.y,
            width: im.iconBoxSize,
            height: im.iconBoxSize,
            borderRadius: rad,
            background: 'color-mix(in srgb, var(--md-sys-color-primary) 24%, rgba(255,255,255,0.18))',
            boxShadow: 'inset 0 0 0 2.5px var(--md-sys-color-primary)',
          }}
        >
          <span
            className="absolute -top-6 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold shadow-md"
            style={{
              background: 'var(--md-sys-color-primary-container)',
              color: 'var(--md-sys-color-on-primary-container)',
            }}
          >
            合并建夹
          </span>
        </motion.div>
      );
    }

    if (outsideSnapPos) {
      const im = computeDesktopIconMetrics(settings);
      const rad = Math.min(22, Math.round(im.width * 0.27));
      return (
        <motion.div
          key="drop-desktop-slot"
          initial={{ opacity: 0, scale: 0.94 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.14 }}
          className="pointer-events-none fixed z-[88] flex items-center justify-center"
          style={{
            left: outsideSnapPos.x,
            top: outsideSnapPos.y,
            width: im.iconBoxSize,
            height: im.iconBoxSize,
            borderRadius: rad,
            border: '1.5px dashed color-mix(in srgb, var(--md-sys-color-primary) 78%, white)',
            background: 'color-mix(in srgb, var(--md-sys-color-primary) 14%, transparent)',
          }}
        >
          <span
            className="absolute -bottom-6 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold shadow-sm"
            style={{
              background: 'var(--md-sys-color-primary-container)',
              color: 'var(--md-sys-color-on-primary-container)',
            }}
          >
            放到桌面
          </span>
        </motion.div>
      );
    }

    return null;
  };

  const renderGridContent = () => (
    <div
      className={`relative z-10 flex h-full w-full flex-col ${
        !chromeVisible
          ? '[&_[data-icon-label]]:opacity-0 [&_[data-icon-label]]:transition-opacity [&_[data-icon-label]]:duration-75'
          : '[&_[data-icon-label]]:opacity-100 [&_[data-icon-label]]:transition-opacity [&_[data-icon-label]]:duration-150'
      }`}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onWheel={handleWheel}
      data-folder-material={settings.material}
      data-drop-grid={folder.id}
    >
      {/* Clean Mobile Header */}
      <div
        className={`flex items-center justify-between ${
          isHyperOS ? 'mb-7 px-2' : 'mb-3 px-1'
        }`}
        style={{
          opacity: chromeVisible ? 1 : 0,
          transition: chromeVisible ? 'opacity 160ms ease-out' : 'opacity 50ms ease-in',
        }}
      >
        <div className="min-w-0 flex-1">
          {editingTitle ? (
            <input
              ref={inputRef}
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitTitle();
              }}
              className="w-full max-w-[260px] rounded-xl bg-white/20 px-3 py-1 font-medium outline-none ring-1 ring-white/40 backdrop-blur-md"
              style={{
                color: titleColor,
                fontSize: isHyperOS ? 28 : 18,
              }}
            />
          ) : (
            <button
              type="button"
              onClick={() => setEditingTitle(true)}
              aria-label={'点击重命名'}
              className="group inline-flex max-w-full cursor-text items-center gap-2 rounded-xl px-1.5 py-0.5 text-left transition-colors hover:bg-white/10"
            >
              <BlurSwap swapKey={folder.title}>
                <span
                  className="truncate font-medium tracking-tight"
                  style={{
                    color: titleColor,
                    fontSize: isHyperOS ? 30 : 18,
                    fontWeight: expressive ? 700 : undefined,
                    textShadow: expressive ? 'none' : isHyperOS
                      ? '0 2px 12px rgba(0, 0, 0, 0.28)'
                      : isDark
                      ? '0 1px 4px rgba(0, 0, 0, 0.36)'
                      : 'none',
                  }}
                >
                  {folder.title}
                </span>
              </BlurSwap>
            </button>
          )}
        </div>

        {/* Subtle tactile glass icon pills: Smart sort, Switch style, Add apps */}
        <div className={expressive ? 'expressive-actions' : "flex items-center gap-1.5 opacity-75 transition-opacity hover:opacity-100"}>
          {onToggleSortMode && (
            <motion.button
              type="button"
              whileHover={{ scale: 1.06 }}
              whileTap={{ scale: 0.92 }}
              transition={SPRINGS.snappy}
              aria-pressed={isSmartSort}
              onClick={() => onToggleSortMode(folder.id)}
              aria-label={isSmartSort ? '智能排序（点击切换为手动排序）' : '手动排序（点击开启智能排序）'}
              className="flex h-8 cursor-pointer items-center justify-center gap-1 rounded-full px-2.5 text-[11px] font-medium backdrop-blur-md"
              style={expressive ? undefined : {
                background: isSmartSort
                  ? 'var(--md-sys-color-primary-container)'
                  : isHyperOS || isDark
                  ? 'rgba(255,255,255,0.16)'
                  : 'rgba(15,23,42,0.08)',
                color: isSmartSort
                  ? 'var(--md-sys-color-on-primary-container)'
                  : titleColor,
              }}
            >
              <ArrowDownWideNarrow size={13} />
              <span>{isSmartSort ? '智能' : '手动'}</span>
            </motion.button>
          )}
          <motion.button
            type="button"
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.92 }}
            transition={SPRINGS.snappy}
            onClick={onToggleExpandMode}
            aria-label={isHyperOS ? '切换为圆角玻璃气泡风格' : '切换为全屏高斯模糊风格'}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full backdrop-blur-md"
            style={expressive ? undefined : {
              background: isHyperOS || isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.08)',
              color: titleColor,
            }}
          >
            <Sparkles size={14} />
          </motion.button>
          <motion.button
            type="button"
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.92 }}
            transition={SPRINGS.snappy}
            onClick={() => onOpenPicker(folder.id)}
            aria-label={'从桌面添加应用/文件'}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full backdrop-blur-md"
            style={expressive ? undefined : {
              background: isHyperOS || isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.08)',
              color: titleColor,
            }}
          >
            <Plus size={16} />
          </motion.button>
        </div>
      </div>

      {/* Icon Grid with Shared-Element FLIP Flight */}
      {folder.items.length === 0 ? (
        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={SPRINGS.smooth}
          onClick={() => onOpenPicker(folder.id)}
          className="flex min-h-[160px] flex-1 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-white/30 bg-white/8 px-6 py-8 text-center"
        >
          <Plus size={28} style={{ color: titleColor, opacity: 0.7 }} />
          <p className="text-sm font-medium" style={{ color: titleColor, opacity: 0.85 }}>
            添加应用
          </p>
        </motion.div>
      ) : (
        <div
          ref={viewportRef}
          className="w-full overflow-hidden"
          style={{ padding: '4px 0' }}
        >
          <motion.div
            className="flex items-start"
            style={{ x: trackX, willChange: 'transform' }}
          >
            {pages.map((itemsOnPage, pageIdx) => {
              const isActive = pageIdx === safePage;
              return (
                <div
                  key={pageIdx}
                  className="shrink-0"
                  style={{ width: viewportW > 0 ? viewportW : '100%' }}
                  aria-hidden={!isActive}
                >
                  <motion.div
                    ref={(el) => {
                      if (isActive) gridRef.current = el;
                    }}
                    animate={{
                      opacity: isActive ? 1 : 0.28,
                      scale: isActive ? 1 : 0.94,
                    }}
                    transition={{ duration: 0.22, ease: EASINGS.optical }}
                    className="grid place-items-center"
                    style={{
                      gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`,
                      columnGap: isHyperOS ? 28 : 14,
                      rowGap: isHyperOS ? 26 : 14,
                      pointerEvents: isActive ? 'auto' : 'none',
                    }}
                  >
                    {itemsOnPage.map((item, localIdx) => {
                      const isDragged = draggingId === item.id;
                      const slotIdx = pageIdx * perPage + localIdx;
                      return (
                        <motion.div
                          key={item.id}
                          layout={isActive ? 'position' : undefined}
                          transition={SPRINGS.snappy}
                          data-item-id={item.id}
                          data-slot-idx={isActive ? slotIdx : undefined}
                          onPointerDown={
                            isActive
                              ? (e) => {
                                  if (e.button !== 0 || isClosing || draggingId || reorder.current) return;
                                  suppressLaunch.current = false;
                                  const rect = e.currentTarget.getBoundingClientRect();
                                  reorder.current = {
                                    id: item.id,
                                    item,
                                    pointerId: e.pointerId,
                                    startX: e.clientX,
                                    startY: e.clientY,
                                    grabOffsetX: e.clientX - (rect.left + rect.width / 2),
                                    grabOffsetY: e.clientY - (rect.top + rect.height / 2 - 10),
                                    moved: false,
                                    outside: false,
                                    target: null,
                                    snapPos: null,
                                    shellBounds: null,
                                    slots: [],
                                    lastTo: slotIdx,
                                  };
                                }
                              : undefined
                          }
                          className="flex w-full items-center justify-center"
                          style={{ opacity: isDragged ? 0 : 1, touchAction: 'none' }}
                        >
                          <div className="flex w-full items-center justify-center">
                            <AppIcon
                              item={item}
                              size={expandedIconSize}
                              layoutId={
                                !isActive || crossWindow || draggingId
                                  ? undefined
                                  : `icon-${folder.id}-${item.id}`
                              }
                              enableLayout={isActive && !crossWindow && !isClosing}
                              showLabel={settings.showExpandedLabels}
                              labelOpacity={chromeVisible ? 1 : 0}
                              showPinBadge
                              dataFolderIconId={isActive ? item.id : undefined}
                              labelColor={labelColor}
                              interactive={isActive && !draggingId && !isClosing}
                              onClick={() => {
                                if (suppressLaunch.current || isClosing) return;
                                onLaunchItem(folder.id, item);
                                requestClose();
                              }}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                onItemContextMenu(e, folder, item);
                              }}
                            />
                          </div>
                        </motion.div>
                      );
                    })}
                  </motion.div>
                </div>
              );
            })}
          </motion.div>
        </div>
      )}

      {/* Mobile Pagination Dots */}
      {totalPages > 1 && (
        <div
          className="mt-6 flex items-center justify-center gap-2"
          style={{
            opacity: chromeVisible ? 1 : 0,
            transition: chromeVisible ? 'opacity 160ms ease-out' : 'opacity 50ms ease-in',
          }}
        >
          {Array.from({ length: totalPages }).map((_, idx) => {
            const active = idx === safePage;
            return (
              <motion.button
                key={idx}
                type="button"
                aria-label={`第 ${idx + 1} 页`}
                onClick={() => setPage(idx)}
                animate={{
                  width: active ? 20 : 7,
                  opacity: active ? 0.96 : 0.42,
                }}
                whileHover={{ opacity: active ? 1 : 0.72 }}
                transition={SPRINGS.snappy}
                className="h-[7px] cursor-pointer rounded-full bg-white"
                style={expressive ? { background: 'var(--md-sys-color-primary)' } : undefined}
              />
            );
          })}
        </div>
      )}

      {/* File Drop Glow */}
      {isFileDragOver && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="pointer-events-none absolute -inset-3 z-20 flex items-center justify-center rounded-3xl border-2 backdrop-blur-xs"
          style={{
            borderColor: 'var(--md-sys-color-primary)',
            background: 'color-mix(in srgb, var(--md-sys-color-primary) 16%, transparent)',
          }}
        >
          <span
            className="rounded-full px-4 py-1.5 text-xs font-semibold shadow-lg"
            style={{
              background: 'var(--md-sys-color-primary-container)',
              color: 'var(--md-sys-color-on-primary-container)',
            }}
          >
            松开添加到「{folder.title}」
          </span>
        </motion.div>
      )}
    </div>
  );

  const renderFloatingDraggedIcon = () => {
    if (!draggingId) return null;
    const activeItem = folder.items.find((i) => i.id === draggingId);
    if (!activeItem) return null;
    return (
      <motion.div
        aria-hidden
        className="pointer-events-none fixed left-0 top-0 z-[95]"
        initial={{ scale: 1 }}
        animate={{ scale: dragOutside ? 1.04 : 1.06 }}
        transition={SPRINGS.snappy}
        style={{
          x: dragFloatX,
          y: dragFloatY,
          translateX: '-50%',
          translateY: '-50%',
          filter: 'drop-shadow(0 14px 24px rgba(0, 0, 0, 0.28))',
          willChange: 'transform',
        }}
      >
        <AppIcon
          item={activeItem}
          size={dragOutside ? Math.max(44, settings.iconSize) : expandedIconSize}
          showLabel={false}
          labelColor={labelColor}
          interactive={false}
        />
      </motion.div>
    );
  };

  /* ==================== MODE 1: HYPEROS FULL-SCREEN GAUSSIAN BLUR ==================== */
  if (isHyperOS) {
    return (
      <motion.div
        className="fixed inset-0 z-50 flex items-center justify-center"
        onClick={() => {
          if (!suppressLaunch.current && !isClosing) requestClose();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          if (!isClosing) {
            requestClose();
            void window.aura?.dismissToDesktopRightClick?.();
          }
        }}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={crossWindow ? { opacity: 1, transition: { duration: 0.01 } } : { opacity: 0, transition: { duration: 0.16 } }}
        transition={{ duration: DURATIONS.backdropIn, ease: EASINGS.optical }}
      >
        {/* Full-screen wallpaper smoothly blurring */}
        <motion.div
          aria-hidden
          data-full-material={settings.material}
          className="pointer-events-none fixed inset-0 overflow-hidden"
          initial={{ opacity: 0, scale: 1.04 }}
          animate={{ opacity: isClosing || dragOutside ? 0 : 1, scale: 1 }}
          transition={{ duration: isClosing || dragOutside ? 0.16 : DURATIONS.backdropIn, ease: EASINGS.optical }}
        >
          {!expressive && settings.material !== 'ceramic' && wallpaper.url && (
            <div
              style={{
                position: 'absolute',
                left: -wallpaper.workAreaX,
                top: -wallpaper.workAreaY,
                width: wallpaper.screenWidth,
                height: wallpaper.screenHeight,
                backgroundImage: `url("${wallpaper.url}")`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
                filter: `blur(${Math.max(
                  settings.material === 'clear' ? 0 : 9,
                  Math.round(
                    settings.blurAmount *
                      (settings.material === 'clear'
                        ? 0.25
                        : settings.material === 'liquid'
                        ? 0.6
                        : 1.45)
                  )
                )}px) saturate(1.32) brightness(0.86)`,
                transform: 'scale(1.06)',
              }}
            />
          )}
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background:
                expressive ? 'var(--md-sys-color-primary-container)' : settings.material === 'ceramic'
                  ? 'linear-gradient(135deg, #536584, #202b44)'
                  : isDark
                  ? 'rgba(10, 14, 22, 0.36)'
                  : 'rgba(18, 22, 32, 0.24)',
            }}
          />
        </motion.div>

        {/* Borderless Floating Grid */}
        <motion.div
          ref={shellRef}
          animate={{
            opacity: dragOutside ? 0 : 1,
            scale: dragOutside ? 0.94 : 1,
          }}
          transition={{ duration: 0.16, ease: EASINGS.optical }}
          className="relative z-10 px-6 py-4"
          style={{
            width: gridCols === 3 ? 390 : 500,
            maxWidth: '90vw',
            pointerEvents: dragOutside ? 'none' : undefined,
          }}
        >
          {renderGridContent()}
        </motion.div>

        {renderOutsideTargetFeedback()}
        {renderFloatingDraggedIcon()}
      </motion.div>
    );
  }

  /* ==================== MODE 2: LOCAL FROSTED GLASS BUBBLE ==================== */
  return (
      <motion.div
        className="fixed inset-0 z-50"
        onClick={() => {
          if (!suppressLaunch.current && !isClosing) requestClose();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          if (!isClosing) {
            requestClose();
            void window.aura?.dismissToDesktopRightClick?.();
          }
        }}
        initial={{ opacity: crossWindow ? 1 : 0 }}
        animate={{ opacity: 1 }}
        exit={crossWindow ? { opacity: 1, transition: { duration: 0.01 } } : { opacity: 0, transition: { duration: 0.14 } }}
        transition={{ duration: 0.14, ease: EASINGS.optical }}
      >
      {/* Soft elevation shadow layer behind the morphing glass bubble (fades cleanly so desktop landing has zero shadow jump) */}
      <motion.div data-bubble-shadow
        aria-hidden
        className="pointer-events-none absolute"
        initial={{ opacity: 0 }}
        animate={{ opacity: dragOutside ? 0 : 1 }}
        transition={{ duration: .08 }}
        style={{
          left: bubbleRect.x,
          top: bubbleRect.y,
          width: bubbleRect.width,
          height: bubbleRect.height,
          borderRadius: corners,
          boxShadow: expressive ? 'none' : '0 8px 28px rgba(0, 0, 0, 0.15)',
        }}
      />
      <motion.div
        ref={shellRef}
        layoutId={crossWindow ? undefined : `shell-${folder.id}-${folder.cols}x${folder.rows}`}
        animate={{
          opacity: dragOutside ? 0 : 1,
        }}
        transition={{ duration: 0.15 }}
        className="absolute isolate overflow-hidden"
        data-bubble-shell
        style={{
          left: bubbleRect.x,
          top: bubbleRect.y,
          width: bubbleRect.width,
          minHeight: bubbleRect.height,
          borderRadius: corners,
          padding: '18px 22px 20px',
          pointerEvents: dragOutside ? 'none' : undefined,
        }}
      >
        <WallpaperGlass
          x={bubbleRect.x}
          y={bubbleRect.y}
          wallpaper={wallpaper}
          settings={settings}
          radius={bubbleRadius}
          borderRadiusCss={expressive ? corners : undefined}
          explicitWidth={bubbleRect.width}
          explicitHeight={bubbleRect.height}
        />
        {renderGridContent()}
      </motion.div>
      {renderOutsideTargetFeedback()}
      {renderFloatingDraggedIcon()}
    </motion.div>
  );
};
