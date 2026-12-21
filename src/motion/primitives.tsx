import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { BLUR_SWAP_VARIANTS, DURATIONS, EASINGS, SPRINGS } from './tokens';

export function BlurSwap({
  swapKey,
  children,
  className,
}: {
  swapKey: string | number;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.span
        key={swapKey}
        className={className}
        style={{ display: 'inline-flex', alignItems: 'center' }}
        variants={BLUR_SWAP_VARIANTS}
        initial="initial"
        animate="animate"
        exit="exit"
        transition={{ duration: DURATIONS.swap, ease: EASINGS.optical }}
      >
        {children}
      </motion.span>
    </AnimatePresence>
  );
}

export function AutoHeight({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const innerRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | 'auto'>('auto');

  useEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setHeight(entry.contentRect.height);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <motion.div
      className={className}
      animate={{ height }}
      transition={SPRINGS.smooth}
      style={{ overflow: 'hidden' }}
    >
      <div ref={innerRef}>{children}</div>
    </motion.div>
  );
}

export function SpringNumber({
  shared,
  value,
  className,
}: {
  shared?: string;
  value: string | number;
  className?: string;
}) {
  const chars = String(value).split('');
  return (
    <span
      data-shared={shared}
      className={className}
      style={{
        display: 'inline-flex',
        fontVariantNumeric: 'tabular-nums',
        WebkitMaskImage:
          'linear-gradient(to bottom, transparent 0%, black 18%, black 82%, transparent 100%)',
        maskImage:
          'linear-gradient(to bottom, transparent 0%, black 18%, black 82%, transparent 100%)',
      }}
    >
      {chars.map((char, idx) => (
        <span
          key={`${idx}-${chars.length}`}
          style={{
            position: 'relative',
            display: 'inline-block',
            overflow: 'hidden',
            height: '1.15em',
            lineHeight: '1.15em',
          }}
        >
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={char}
              style={{ display: 'inline-block' }}
              initial={{ y: '65%', opacity: 0, filter: 'blur(2px)' }}
              animate={{ y: '0%', opacity: 1, filter: 'blur(0px)' }}
              exit={{ y: '-65%', opacity: 0, filter: 'blur(2px)' }}
              transition={SPRINGS.snappy}
            >
              {char}
            </motion.span>
          </AnimatePresence>
        </span>
      ))}
    </span>
  );
}

export function SharedPill({
  layoutId,
  className,
}: {
  layoutId: string;
  className?: string;
}) {
  return (
    <motion.span
      layoutId={layoutId}
      className={className}
      transition={SPRINGS.snappy}
      style={{ position: 'absolute', inset: 0, zIndex: 0 }}
    />
  );
}
