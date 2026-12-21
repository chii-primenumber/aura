/**
 * Material 3 Expressive & Silky UI Motion physics & timing tokens.
 * 60/120fps GPU-only spring curves, always interruptible.
 */

export const SPRINGS = {
  /** M3E Fast Spatial: icon press, pills, segmented controls, context menu items */
  snappy: {
    type: 'spring' as const,
    stiffness: 540,
    damping: 32,
    mass: 0.66,
  },
  /** M3E Menu Pop: directional context menu & popover entrance */
  menu: {
    type: 'spring' as const,
    stiffness: 520,
    damping: 31,
    mass: 0.65,
  },
  /** Primary folder expand/collapse & shared-element FLIP icon flight */
  folder: {
    type: 'spring' as const,
    stiffness: 350,
    damping: 30,
    mass: 0.88,
  },
  /** M3E Default Spatial: auto-height, settings panels, grid resize, dialogs */
  smooth: {
    type: 'spring' as const,
    stiffness: 380,
    damping: 31,
    mass: 0.84,
  },
  /** M3E Expressive Bouncy: drop into folder, badge arrival, playful settles */
  bouncy: {
    type: 'spring' as const,
    stiffness: 440,
    damping: 22,
    mass: 0.76,
  },
} as const;

export const EASINGS = {
  /** Optical blur/opacity crossfades (never linear) */
  optical: [0.22, 1, 0.36, 1] as const,
  /** MD3 Emphasized decelerate */
  emphasized: [0.2, 0, 0, 1] as const,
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

export function panelTiming(closing: boolean, reduced: boolean, bubble = true) {
  return {
    duration: reduced ? 1 : bubble ? (closing ? 295 : 355) : (closing ? 260 : 285),
    easing: bubble ? 'cubic-bezier(.28, .02, .16, 1)' : 'cubic-bezier(.32, 0, .18, 1)',
    fill: closing ? 'forwards' as const : 'none' as const,
  };
}
