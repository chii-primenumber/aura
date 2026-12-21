import React from 'react';
import type { DynamicIconPalette } from '../utils/md3Theme';

interface AuraBrandIconProps {
  palette: DynamicIconPalette;
  size?: number;
  className?: string;
}

export const AuraBrandIcon: React.FC<AuraBrandIconProps> = ({
  palette,
  size = 24,
  className,
}) => {
  const uid = React.useId().replace(/:/g, '');
  const gradId = `aura-bg-${uid}`;
  const glowId = `aura-glow-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden
    >
      <defs>
        <linearGradient
          id={gradId}
          x1="3.2"
          y1="3.2"
          x2="60.8"
          y2="60.8"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor={palette.gradStart} />
          <stop offset="100%" stopColor={palette.gradEnd} />
        </linearGradient>
        <radialGradient
          id={glowId}
          cx="14.08"
          cy="11.52"
          r="41.6"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor={palette.glow} stopOpacity="0.42" />
          <stop offset="100%" stopColor={palette.glow} stopOpacity="0" />
        </radialGradient>
      </defs>

      <rect
        x="3.2"
        y="3.2"
        width="57.6"
        height="57.6"
        rx="16.64"
        fill={`url(#${gradId})`}
      />
      <rect
        x="3.2"
        y="3.2"
        width="57.6"
        height="57.6"
        rx="16.64"
        fill={`url(#${glowId})`}
      />
      <rect
        x="3.95"
        y="3.95"
        width="56.1"
        height="56.1"
        rx="15.89"
        stroke={palette.rimTint}
        strokeOpacity="0.32"
        strokeWidth="1.5"
      />

      {/* 3 asymmetric frosted bento tiles */}
      <rect
        x="13.76"
        y="13.76"
        width="16.64"
        height="16.32"
        rx="5.76"
        fill={palette.tileTint}
        fillOpacity="0.96"
      />
      <rect
        x="13.76"
        y="33.92"
        width="16.64"
        height="16.32"
        rx="5.76"
        fill={palette.tileTint}
        fillOpacity="0.58"
      />
      <rect
        x="33.6"
        y="13.76"
        width="16.64"
        height="36.48"
        rx="5.76"
        fill={palette.tileTint}
        fillOpacity="0.84"
      />
    </svg>
  );
};
