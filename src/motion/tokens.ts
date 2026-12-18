/**
 * Silky UI Motion physics & timing tokens tuned for HyperOS / iOS folder physics.
 * 60/120fps GPU-only spring curves, always interruptible.
 */

export const SPRINGS = {
  /** Micro-feedback: icon press, pills, segmented controls, context menu items */
  snappy: {
    type: 'spring' as const,
    stiffness: 520,
    damping: 34,
    mass: 0.68,
  },
  /** Primary folder expand/collapse & shared-element FLIP icon flight */
  folder: {
    type: 'spring' as const,
    stiffness: 350,
    damping: 30,
    mass: 0.88,
  },
  /** Structural morphs: auto-height, settings panels, grid resize */
  smooth: {
    type: 'spring' as const,
    stiffness: 380,
    damping: 33,
    mass: 0.85,
  },
  /** Tactile settle: drop into folder, badge arrival */
  bouncy: {
    type: 'spring' as const,
    stiffness: 430,
    damping: 24,
    mass: 0.78,
  },
} as const;

export const EASINGS = {
  /** Optical blur/opacity crossfades (never linear) */
  optical: [0.22, 1, 0.36, 1] as const,
  /** Crisp exit so incoming state gets the stage immediately */
  exit: [0.4, 0, 1, 1] as const,
} as const;

export const DURATIONS = {
  swap: 0.18,
  backdropIn: 0.26,
  backdropOut: 0.2,
  stagger: 0.025,
} as const;

export const BLUR_SWAP_VARIANTS = {
  initial: { opacity: 0, filter: 'blur(4px)', scale: 0.96 },
  animate: { opacity: 1, filter: 'blur(0px)', scale: 1 },
  exit: { opacity: 0, filter: 'blur(4px)', scale: 0.96 },
} as const;
