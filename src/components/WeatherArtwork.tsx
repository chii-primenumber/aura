import React, { useId } from 'react';
import { WeatherGlyph } from '../utils/weather';

/**
 * Generates a smooth Material 3 Expressive 12-lobe scalloped / soft-cookie SVG path
 * centered in a width × height box.
 */
export function buildScallopPath(
  width: number,
  height: number,
  lobes = 12,
  amplitudeRatio = 0.056,
  inset = 1.5
): string {
  const cx = width / 2;
  const cy = height / 2;
  const baseR = Math.min(width, height) / 2 - inset;
  const amp = baseR * amplitudeRatio;
  const rMid = baseR - amp;
  const steps = lobes * 10;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < steps; i++) {
    const theta = (i / steps) * Math.PI * 2 - Math.PI / 2;
    const r = rMid + amp * Math.cos(lobes * theta);
    pts.push([cx + r * Math.cos(theta), cy + r * Math.sin(theta)]);
  }
  if (!pts.length) return '';
  let d = `M ${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)}`;
  for (let i = 1; i < pts.length; i++) {
    d += ` L ${pts[i][0].toFixed(2)} ${pts[i][1].toFixed(2)}`;
  }
  return `${d} Z`;
}

/**
 * Generates a Material 3 Expressive organic arch / dome or full circle SVG path.
 * For square (2x2), yields a crisp circle; for wide (3x2), yields an architectural arch dome.
 */
export function buildDomePath(width: number, height: number, inset = 1.5): string {
  const w = Math.max(10, width - inset * 2);
  const h = Math.max(10, height - inset * 2);
  const x0 = inset;
  const y0 = inset;
  if (Math.abs(w - h) <= 18) {
    const r = Math.min(w, h) / 2;
    const cx = width / 2;
    const cy = height / 2;
    return [
      `M ${cx} ${cy - r}`,
      `A ${r} ${r} 0 1 1 ${cx} ${cy + r}`,
      `A ${r} ${r} 0 1 1 ${cx} ${cy - r}`,
      'Z',
    ].join(' ');
  }
  // Wide arch / dome: tall sweeping top curve + softly rounded base
  const topR = Math.min(w * 0.44, h * 0.64);
  const botR = Math.min(28, h * 0.2);
  const x1 = x0 + w;
  const y1 = y0 + h;
  return [
    `M ${x0 + topR} ${y0}`,
    `L ${x1 - topR} ${y0}`,
    `Q ${x1} ${y0} ${x1} ${y0 + topR}`,
    `L ${x1} ${y1 - botR}`,
    `Q ${x1} ${y1} ${x1 - botR} ${y1}`,
    `L ${x0 + botR} ${y1}`,
    `Q ${x0} ${y1} ${x0} ${y1 - botR}`,
    `L ${x0} ${y0 + topR}`,
    `Q ${x0} ${y0} ${x0 + topR} ${y0}`,
    'Z',
  ].join(' ');
}

export interface WeatherAtmospherePalette {
  gradient: string;
  accentGlow: string;
  pillBg: string;
  cardBg: string;
  cardBorder: string;
  accentColor: string;
  tintOverlay: string;
}

/**
 * Returns Apple-inspired dynamic atmospheric palette keyed to weather glyph and day/night.
 */
export function getWeatherAtmospherePalette(
  glyph: WeatherGlyph,
  isDay: boolean
): WeatherAtmospherePalette {
  switch (glyph) {
    case 'clear-day':
      return {
        gradient:
          'linear-gradient(155deg, #1d6fe2 0%, #3491f2 44%, #61b5f8 82%, #8bd0fb 100%)',
        accentGlow:
          'radial-gradient(circle at 84% 12%, rgba(255, 232, 148, 0.58) 0%, rgba(255, 200, 96, 0.22) 34%, transparent 66%)',
        pillBg: 'rgba(255, 255, 255, 0.17)',
        cardBg: 'rgba(14, 52, 114, 0.26)',
        cardBorder: 'rgba(255, 255, 255, 0.22)',
        accentColor: '#fde047',
        tintOverlay: 'linear-gradient(140deg, rgba(46, 134, 235, 0.42), rgba(251, 191, 36, 0.16))',
      };
    case 'clear-night':
      return {
        gradient:
          'linear-gradient(160deg, #090f24 0%, #111c3d 48%, #1a2954 84%, #233769 100%)',
        accentGlow:
          'radial-gradient(circle at 82% 14%, rgba(196, 214, 255, 0.28) 0%, rgba(129, 140, 248, 0.12) 38%, transparent 68%)',
        pillBg: 'rgba(255, 255, 255, 0.12)',
        cardBg: 'rgba(8, 13, 32, 0.42)',
        cardBorder: 'rgba(255, 255, 255, 0.14)',
        accentColor: '#fde68a',
        tintOverlay: 'linear-gradient(145deg, rgba(15, 23, 56, 0.56), rgba(49, 64, 128, 0.28))',
      };
    case 'partly-day':
      return {
        gradient:
          'linear-gradient(155deg, #2b6cb8 0%, #4b8cd1 46%, #77acd9 84%, #a1c5df 100%)',
        accentGlow:
          'radial-gradient(circle at 82% 15%, rgba(255, 241, 184, 0.45) 0%, rgba(255, 255, 255, 0.16) 40%, transparent 68%)',
        pillBg: 'rgba(255, 255, 255, 0.17)',
        cardBg: 'rgba(18, 48, 88, 0.26)',
        cardBorder: 'rgba(255, 255, 255, 0.22)',
        accentColor: '#fcd34d',
        tintOverlay: 'linear-gradient(140deg, rgba(56, 122, 196, 0.40), rgba(190, 218, 244, 0.20))',
      };
    case 'partly-night':
      return {
        gradient:
          'linear-gradient(160deg, #10172c 0%, #1d2945 48%, #2a3a5e 85%, #374a72 100%)',
        accentGlow:
          'radial-gradient(circle at 80% 16%, rgba(214, 224, 255, 0.24) 0%, rgba(148, 163, 184, 0.10) 40%, transparent 68%)',
        pillBg: 'rgba(255, 255, 255, 0.13)',
        cardBg: 'rgba(10, 16, 34, 0.40)',
        cardBorder: 'rgba(255, 255, 255, 0.15)',
        accentColor: '#e2e8f0',
        tintOverlay: 'linear-gradient(145deg, rgba(22, 33, 62, 0.52), rgba(55, 74, 114, 0.28))',
      };
    case 'rain':
    case 'drizzle':
      return {
        gradient: isDay
          ? 'linear-gradient(160deg, #273a52 0%, #354c68 48%, #47627e 86%, #597591 100%)'
          : 'linear-gradient(160deg, #111b2b 0%, #1c2a3e 52%, #283b54 100%)',
        accentGlow:
          'radial-gradient(ellipse 75% 42% at 50% 0%, rgba(147, 197, 253, 0.24), transparent 72%)',
        pillBg: 'rgba(255, 255, 255, 0.14)',
        cardBg: 'rgba(12, 22, 36, 0.36)',
        cardBorder: 'rgba(255, 255, 255, 0.17)',
        accentColor: '#7dd3fc',
        tintOverlay: 'linear-gradient(145deg, rgba(35, 56, 82, 0.48), rgba(96, 165, 250, 0.18))',
      };
    case 'thunder':
      return {
        gradient:
          'linear-gradient(160deg, #151728 0%, #23263d 48%, #303452 86%, #3f4365 100%)',
        accentGlow:
          'radial-gradient(circle at 74% 18%, rgba(250, 204, 21, 0.22) 0%, rgba(129, 140, 248, 0.18) 38%, transparent 68%)',
        pillBg: 'rgba(255, 255, 255, 0.13)',
        cardBg: 'rgba(11, 13, 28, 0.45)',
        cardBorder: 'rgba(255, 255, 255, 0.16)',
        accentColor: '#facc15',
        tintOverlay: 'linear-gradient(145deg, rgba(24, 27, 48, 0.56), rgba(129, 140, 248, 0.22))',
      };
    case 'snow':
      return {
        gradient: isDay
          ? 'linear-gradient(160deg, #4b6e8c 0%, #6b8fab 50%, #92b2ca 100%)'
          : 'linear-gradient(160deg, #19293d 0%, #283f59 52%, #3a5675 100%)',
        accentGlow:
          'radial-gradient(circle at 78% 16%, rgba(224, 242, 254, 0.36) 0%, transparent 62%)',
        pillBg: 'rgba(255, 255, 255, 0.18)',
        cardBg: 'rgba(18, 36, 56, 0.32)',
        cardBorder: 'rgba(255, 255, 255, 0.24)',
        accentColor: '#bae6fd',
        tintOverlay: 'linear-gradient(145deg, rgba(75, 110, 140, 0.44), rgba(186, 230, 253, 0.24))',
      };
    case 'fog':
      return {
        gradient: isDay
          ? 'linear-gradient(160deg, #4d5d6b 0%, #677886 52%, #8696a3 100%)'
          : 'linear-gradient(160deg, #1f2933 0%, #303e4b 54%, #425261 100%)',
        accentGlow:
          'radial-gradient(ellipse 80% 45% at 50% 25%, rgba(226, 232, 240, 0.22), transparent 74%)',
        pillBg: 'rgba(255, 255, 255, 0.16)',
        cardBg: 'rgba(20, 28, 36, 0.32)',
        cardBorder: 'rgba(255, 255, 255, 0.19)',
        accentColor: '#cbd5e1',
        tintOverlay: 'linear-gradient(145deg, rgba(71, 85, 105, 0.42), rgba(203, 213, 225, 0.18))',
      };
    default:
      return {
        gradient: isDay
          ? 'linear-gradient(160deg, #3e556e 0%, #56708a 50%, #738da6 100%)'
          : 'linear-gradient(160deg, #182234 0%, #24334b 52%, #334663 100%)',
        accentGlow:
          'radial-gradient(ellipse 72% 40% at 62% 14%, rgba(226, 232, 240, 0.22), transparent 72%)',
        pillBg: 'rgba(255, 255, 255, 0.15)',
        cardBg: 'rgba(16, 26, 40, 0.34)',
        cardBorder: 'rgba(255, 255, 255, 0.18)',
        accentColor: '#e2e8f0',
        tintOverlay: 'linear-gradient(145deg, rgba(62, 85, 110, 0.42), rgba(148, 163, 184, 0.18))',
      };
  }
}

/**
 * Multi-layered crisp SVG weather glyph with unique gradient IDs per instance
 * so multiple widgets & style previews never suffer SVG ID collisions.
 */
export const WeatherIcon: React.FC<{
  glyph: WeatherGlyph;
  size: number;
  darkInk?: boolean;
  className?: string;
}> = ({ glyph, size, darkInk = false, className }) => {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const iconStyle: React.CSSProperties = {
    filter: darkInk
      ? 'drop-shadow(0 1px 1.5px rgba(15, 23, 42, 0.16))'
      : 'drop-shadow(0 1px 2.5px rgba(10, 16, 30, 0.32)) drop-shadow(0 3px 8px rgba(10, 16, 30, 0.16))',
  };

  switch (glyph) {
    case 'clear-day':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 36 36"
          fill="none"
          style={iconStyle}
          className={className}
          aria-hidden
        >
          <circle cx="18" cy="18" r="8.6" fill={`url(#sun-${uid})`} />
          <g
            stroke={darkInk ? '#D97706' : '#FBBF24'}
            strokeWidth="2.2"
            strokeLinecap="round"
            opacity={darkInk ? '0.96' : '0.92'}
          >
            <line x1="18" y1="3.4" x2="18" y2="6.2" />
            <line x1="18" y1="29.8" x2="18" y2="32.6" />
            <line x1="3.4" y1="18" x2="6.2" y2="18" />
            <line x1="29.8" y1="18" x2="32.6" y2="18" />
            <line x1="7.7" y1="7.7" x2="9.7" y2="9.7" />
            <line x1="26.3" y1="26.3" x2="28.3" y2="28.3" />
            <line x1="28.3" y1="7.7" x2="26.3" y2="9.7" />
            <line x1="9.7" y1="26.3" x2="7.7" y2="28.3" />
          </g>
          <defs>
            <radialGradient id={`sun-${uid}`} cx="0.35" cy="0.3" r="0.75">
              <stop offset="0%" stopColor={darkInk ? '#FDE047' : '#FEF08A'} />
              <stop offset={darkInk ? '55%' : '58%'} stopColor={darkInk ? '#F59E0B' : '#FBBF24'} />
              <stop offset="100%" stopColor={darkInk ? '#D97706' : '#F59E0B'} />
            </radialGradient>
          </defs>
        </svg>
      );
    case 'clear-night':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 36 36"
          fill="none"
          style={iconStyle}
          className={className}
          aria-hidden
        >
          <path
            d="M24.8 22.8A10.2 10.2 0 0 1 13.2 11.2a10.2 10.2 0 1 0 11.6 11.6Z"
            fill={`url(#moon-${uid})`}
            stroke={darkInk ? '#B45309' : undefined}
            strokeWidth={darkInk ? '0.6' : undefined}
            strokeOpacity={darkInk ? '0.35' : undefined}
          />
          <circle
            cx="25.5"
            cy="10.5"
            r="1.45"
            fill={darkInk ? '#D97706' : '#FEF08A'}
            opacity={darkInk ? '0.95' : '0.92'}
          />
          <circle
            cx="29"
            cy="14.6"
            r="0.95"
            fill={darkInk ? '#F59E0B' : '#FEF9C3'}
            opacity={darkInk ? '0.88' : '0.78'}
          />
          <defs>
            <linearGradient
              id={`moon-${uid}`}
              x1="8"
              y1="8"
              x2="27"
              y2="28"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor={darkInk ? '#F59E0B' : '#FEF3C7'} />
              <stop offset="100%" stopColor={darkInk ? '#C2410C' : '#FBBF24'} />
            </linearGradient>
          </defs>
        </svg>
      );
    case 'partly-day':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 36 36"
          fill="none"
          style={iconStyle}
          className={className}
          aria-hidden
        >
          <circle cx="22.6" cy="13" r="6.4" fill={`url(#psun-${uid})`} />
          <path
            d="M11.5 27h13.8a5.2 5.2 0 0 0 .5-10.37A7.2 7.2 0 0 0 11.7 15a5.8 5.8 0 0 0-.2 12Z"
            fill={`url(#pcloud-${uid})`}
            stroke={darkInk ? '#64748B' : undefined}
            strokeWidth={darkInk ? '0.9' : undefined}
            strokeOpacity={darkInk ? '0.45' : undefined}
          />
          <defs>
            <radialGradient id={`psun-${uid}`} cx="0.35" cy="0.3" r="0.75">
              <stop offset="0%" stopColor={darkInk ? '#FBBF24' : '#FEF08A'} />
              <stop offset="100%" stopColor={darkInk ? '#EA580C' : '#F59E0B'} />
            </radialGradient>
            <linearGradient id={`pcloud-${uid}`} x1="12" y1="12" x2="22" y2="28" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor={darkInk ? '#B4C6DA' : '#FFFFFF'} />
              <stop offset="100%" stopColor={darkInk ? '#7A90AA' : '#E2E8F0'} />
            </linearGradient>
          </defs>
        </svg>
      );
    case 'partly-night':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 36 36"
          fill="none"
          style={iconStyle}
          className={className}
          aria-hidden
        >
          <path
            d="M27.6 16.5a6.2 6.2 0 0 1-7-7 6.2 6.2 0 1 0 7 7Z"
            fill={darkInk ? '#D97706' : '#FDE68A'}
          />
          <path
            d="M11 27.2h13.5a5 5 0 0 0 .5-9.97 6.9 6.9 0 0 0-13.5-1.4 5.5 5.5 0 0 0-.5 11.37Z"
            fill={darkInk ? `url(#pncloud-${uid})` : '#E2E8F0'}
            fillOpacity={darkInk ? undefined : '0.94'}
            stroke={darkInk ? '#475569' : undefined}
            strokeWidth={darkInk ? '0.9' : undefined}
            strokeOpacity={darkInk ? '0.4' : undefined}
          />
          {darkInk && (
            <defs>
              <linearGradient id={`pncloud-${uid}`} x1="11" y1="12" x2="22" y2="28" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#9FB3C8" />
                <stop offset="100%" stopColor="#64748B" />
              </linearGradient>
            </defs>
          )}
        </svg>
      );
    case 'rain':
    case 'drizzle':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 36 36"
          fill="none"
          style={iconStyle}
          className={className}
          aria-hidden
        >
          <path
            d="M11 22.8h14a4.8 4.8 0 0 0 .5-9.57 6.8 6.8 0 0 0-13.2-1.5 5.4 5.4 0 0 0-1.3 11.07Z"
            fill={darkInk ? `url(#rcloud-${uid})` : '#E2E8F0'}
            fillOpacity={darkInk ? undefined : '0.95'}
            stroke={darkInk ? '#475569' : undefined}
            strokeWidth={darkInk ? '0.9' : undefined}
            strokeOpacity={darkInk ? '0.38' : undefined}
          />
          <g
            stroke={darkInk ? '#2563EB' : '#60A5FA'}
            strokeWidth={darkInk ? '2.2' : '2.1'}
            strokeLinecap="round"
          >
            <line x1="13" y1="25.5" x2="11.5" y2="29.5" />
            <line x1="18.5" y1="25.5" x2="17" y2="30.5" />
            <line x1="24" y1="25.5" x2="22.5" y2="29.5" />
          </g>
          {darkInk && (
            <defs>
              <linearGradient id={`rcloud-${uid}`} x1="11" y1="10" x2="22" y2="24" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#9FB3C8" />
                <stop offset="100%" stopColor="#64748B" />
              </linearGradient>
            </defs>
          )}
        </svg>
      );
    case 'thunder':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 36 36"
          fill="none"
          style={iconStyle}
          className={className}
          aria-hidden
        >
          <path
            d="M11 22h14a4.8 4.8 0 0 0 .5-9.57 6.8 6.8 0 0 0-13.2-1.5 5.4 5.4 0 0 0-1.3 11.07Z"
            fill={darkInk ? `url(#tcloud-${uid})` : '#CBD5E1'}
            stroke={darkInk ? '#334155' : undefined}
            strokeWidth={darkInk ? '0.85' : undefined}
            strokeOpacity={darkInk ? '0.35' : undefined}
          />
          <path
            d="M19.5 20.5 15 26.8h3.4l-1.3 4.7 5.5-6.7h-3.5l1.4-4.3Z"
            fill={darkInk ? '#F59E0B' : '#FACC15'}
            stroke={darkInk ? '#B45309' : undefined}
            strokeWidth={darkInk ? '0.6' : undefined}
            strokeLinejoin={darkInk ? 'round' : undefined}
          />
          {darkInk && (
            <defs>
              <linearGradient id={`tcloud-${uid}`} x1="11" y1="9" x2="22" y2="23" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#879BB2" />
                <stop offset="100%" stopColor="#475569" />
              </linearGradient>
            </defs>
          )}
        </svg>
      );
    case 'snow':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 36 36"
          fill="none"
          style={iconStyle}
          className={className}
          aria-hidden
        >
          <path
            d="M11 22.5h14a4.8 4.8 0 0 0 .5-9.57 6.8 6.8 0 0 0-13.2-1.5 5.4 5.4 0 0 0-1.3 11.07Z"
            fill={darkInk ? `url(#scloud-${uid})` : '#F1F5F9'}
            stroke={darkInk ? '#64748B' : undefined}
            strokeWidth={darkInk ? '0.9' : undefined}
            strokeOpacity={darkInk ? '0.42' : undefined}
          />
          <g fill={darkInk ? '#0284C7' : '#BAE6FD'}>
            <circle cx="13" cy="27.2" r="1.75" />
            <circle cx="18.5" cy="29" r="1.75" />
            <circle cx="24" cy="27.2" r="1.75" />
          </g>
          {darkInk && (
            <defs>
              <linearGradient id={`scloud-${uid}`} x1="11" y1="10" x2="22" y2="24" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#A8BCD2" />
                <stop offset="100%" stopColor="#7289A4" />
              </linearGradient>
            </defs>
          )}
        </svg>
      );
    case 'fog':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 36 36"
          fill="none"
          style={iconStyle}
          className={className}
          aria-hidden
        >
          <path
            d="M11.5 21.5h13a4.5 4.5 0 0 0 .4-8.97 6.4 6.4 0 0 0-12.4-1.3 5 5 0 0 0-1 10.27Z"
            fill={darkInk ? `url(#fcloud-${uid})` : '#E2E8F0'}
            fillOpacity={darkInk ? undefined : '0.9'}
            stroke={darkInk ? '#64748B' : undefined}
            strokeWidth={darkInk ? '0.85' : undefined}
            strokeOpacity={darkInk ? '0.38' : undefined}
          />
          <g
            stroke={darkInk ? '#64748B' : '#CBD5E1'}
            strokeWidth="2.1"
            strokeLinecap="round"
            opacity={darkInk ? '0.92' : '0.86'}
          >
            <line x1="9.5" y1="25.5" x2="26.5" y2="25.5" />
            <line x1="12.5" y1="29.5" x2="23.5" y2="29.5" />
          </g>
          {darkInk && (
            <defs>
              <linearGradient id={`fcloud-${uid}`} x1="11" y1="10" x2="22" y2="23" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#A2B5CA" />
                <stop offset="100%" stopColor="#6B819B" />
              </linearGradient>
            </defs>
          )}
        </svg>
      );
    default:
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 36 36"
          fill="none"
          style={iconStyle}
          className={className}
          aria-hidden
        >
          <path
            d="M11 25.5h14.2a5.2 5.2 0 0 0 .5-10.37A7.2 7.2 0 0 0 11.5 13.5a5.8 5.8 0 0 0-.5 12Z"
            fill={darkInk ? `url(#ccloud-${uid})` : '#F1F5F9'}
            fillOpacity={darkInk ? undefined : '0.94'}
            stroke={darkInk ? '#64748B' : undefined}
            strokeWidth={darkInk ? '0.9' : undefined}
            strokeOpacity={darkInk ? '0.44' : undefined}
          />
          {darkInk && (
            <defs>
              <linearGradient id={`ccloud-${uid}`} x1="11" y1="12" x2="22" y2="27" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#ADC0D5" />
                <stop offset="100%" stopColor="#748BA6" />
              </linearGradient>
            </defs>
          )}
        </svg>
      );
  }
};

const STARS = [
  { x: 10, y: 12, r: 1.1, d: 0 },
  { x: 22, y: 8, r: 1.4, d: 1.1 },
  { x: 35, y: 16, r: 1.0, d: 0.4 },
  { x: 48, y: 9, r: 1.5, d: 1.8 },
  { x: 60, y: 18, r: 1.1, d: 0.9 },
  { x: 74, y: 11, r: 1.6, d: 0.2 },
  { x: 88, y: 15, r: 1.2, d: 1.5 },
  { x: 15, y: 28, r: 0.9, d: 2.1 },
  { x: 29, y: 24, r: 1.2, d: 0.7 },
  { x: 54, y: 27, r: 1.0, d: 1.4 },
  { x: 68, y: 25, r: 1.3, d: 2.4 },
  { x: 83, y: 30, r: 1.1, d: 0.5 },
  { x: 92, y: 22, r: 1.4, d: 1.9 },
  { x: 42, y: 20, r: 0.9, d: 1.2 },
];

const RAIN_DROPS = Array.from({ length: 22 }, (_, i) => ({
  left: ((i * 19 + 5) % 98) + 1,
  delay: (i * 0.13) % 1.4,
  duration: 0.72 + (i % 5) * 0.14,
  height: 18 + (i % 4) * 9,
  opacity: 0.24 + (i % 4) * 0.1,
}));

const SNOW_FLAKES = Array.from({ length: 18 }, (_, i) => ({
  left: ((i * 23 + 7) % 94) + 3,
  delay: (i * 0.37) % 4.5,
  duration: 4.2 + (i % 4) * 1.1,
  size: 3 + (i % 4) * 1.6,
  opacity: 0.35 + (i % 4) * 0.14,
}));

/**
 * Lightweight GPU-composited Apple-style dynamic weather atmosphere layer.
 * Only mounts inside the open Detailed Weather Panel so background desktop cost is zero.
 */
export const WeatherAtmosphereLayer: React.FC<{
  glyph: WeatherGlyph;
  isDay: boolean;
  backdropOpacity?: number;
  glowOpacity?: number;
  lightSurface?: boolean;
  showInnerRim?: boolean;
}> = ({
  glyph,
  isDay,
  backdropOpacity = 1,
  glowOpacity = 1,
  lightSurface = false,
  showInnerRim = true,
}) => {
  const palette = getWeatherAtmospherePalette(glyph, isDay);
  const showStars = !isDay && (glyph === 'clear-night' || glyph === 'partly-night');
  const showSunHalo = isDay && (glyph === 'clear-day' || glyph === 'partly-day');
  const showClouds =
    glyph === 'partly-day' ||
    glyph === 'partly-night' ||
    glyph === 'cloudy' ||
    glyph === 'fog' ||
    glyph === 'rain' ||
    glyph === 'drizzle' ||
    glyph === 'thunder';
  const showRain = glyph === 'rain' || glyph === 'drizzle' || glyph === 'thunder';
  const showLightning = glyph === 'thunder';
  const showSnow = glyph === 'snow';

  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      {/* Translucent atmospheric sky gradient (omitted when backdropOpacity is 0 so clear Liquid Glass shines through) */}
      {backdropOpacity > 0 && (
        <div
          className="absolute inset-0"
          style={{ background: palette.gradient, opacity: backdropOpacity }}
        />
      )}

      {/* Ambient radial light & horizon glow */}
      <div
        className="absolute inset-0"
        style={{ background: palette.accentGlow, opacity: glowOpacity }}
      />

      {/* Sun radiant halo */}
      {showSunHalo && (
        <>
          <div
            className="weather-sun-halo absolute -right-16 -top-16 h-[290px] w-[290px] rounded-full"
            style={{
              background:
                'radial-gradient(circle, rgba(255, 244, 190, 0.52) 0%, rgba(255, 212, 102, 0.22) 38%, transparent 70%)',
            }}
          />
          <div
            className="weather-sun-beam absolute -right-8 -top-12 h-[320px] w-[320px] rounded-full opacity-35"
            style={{
              background:
                'conic-gradient(from 195deg at 70% 25%, transparent 0deg, rgba(255,250,220,0.34) 24deg, transparent 54deg, rgba(255,250,220,0.22) 86deg, transparent 130deg)',
            }}
          />
        </>
      )}

      {/* Night starfield */}
      {showStars && (
        <div className="absolute inset-x-0 top-0 h-[48%]">
          {STARS.map((s, idx) => (
            <span
              key={idx}
              className="weather-star absolute rounded-full bg-white"
              style={{
                left: `${s.x}%`,
                top: `${s.y}%`,
                width: s.r * 2,
                height: s.r * 2,
                animationDelay: `${s.d}s`,
              }}
            />
          ))}
        </div>
      )}

      {/* Drifting soft atmospheric cloud banks */}
      {showClouds && (
        <>
          <div
            className="weather-cloud-drift-slow absolute -left-24 top-6 h-[180px] w-[420px] rounded-full blur-3xl"
            style={{
              background: lightSurface
                ? 'radial-gradient(closest-side, rgba(255,255,255,0.42), transparent)'
                : isDay
                ? 'radial-gradient(closest-side, rgba(255,255,255,0.26), transparent)'
                : 'radial-gradient(closest-side, rgba(186,204,235,0.14), transparent)',
            }}
          />
          <div
            className="weather-cloud-drift-alt absolute -right-20 top-20 h-[210px] w-[460px] rounded-full blur-3xl"
            style={{
              background: lightSurface
                ? 'radial-gradient(closest-side, rgba(255,255,255,0.34), transparent)'
                : isDay
                ? 'radial-gradient(closest-side, rgba(255,255,255,0.20), transparent)'
                : 'radial-gradient(closest-side, rgba(148,163,184,0.12), transparent)',
            }}
          />
        </>
      )}

      {/* Fog mist bands */}
      {glyph === 'fog' && (
        <div
          className="weather-cloud-drift-slow absolute inset-x-0 top-[24%] h-[140px] blur-2xl"
          style={{
            background:
              'linear-gradient(90deg, transparent, rgba(255,255,255,0.22) 35%, rgba(255,255,255,0.28) 65%, transparent)',
          }}
        />
      )}

      {/* Falling rain streaks */}
      {showRain && (
        <div className="absolute inset-0 overflow-hidden">
          {RAIN_DROPS.map((drop, i) => (
            <span
              key={i}
              className="weather-rain-drop absolute top-0 w-[1.5px] rounded-full"
              style={{
                left: `${drop.left}%`,
                height: drop.height,
                opacity: drop.opacity,
                background: lightSurface
                  ? 'linear-gradient(to bottom, transparent, rgba(37, 99, 235, 0.55))'
                  : 'linear-gradient(to bottom, transparent, rgba(219, 234, 254, 0.85))',
                animationDelay: `${drop.delay}s`,
                animationDuration: `${drop.duration}s`,
              }}
            />
          ))}
        </div>
      )}

      {/* Subtle distant lightning sheet */}
      {showLightning && (
        <div
          className="weather-lightning absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 60% 40% at 72% 18%, rgba(254, 240, 138, 0.26), transparent 72%)',
          }}
        />
      )}

      {/* Falling soft snow bokeh */}
      {showSnow && (
        <div className="absolute inset-0 overflow-hidden">
          {SNOW_FLAKES.map((flake, i) => (
            <span
              key={i}
              className="weather-snow-flake absolute top-0 rounded-full bg-white"
              style={{
                left: `${flake.left}%`,
                width: flake.size,
                height: flake.size,
                opacity: lightSurface ? Math.min(0.85, flake.opacity + 0.18) : flake.opacity,
                boxShadow: lightSurface ? '0 0 4px rgba(15, 23, 42, 0.22)' : undefined,
                animationDelay: `${flake.delay}s`,
                animationDuration: `${flake.duration}s`,
              }}
            />
          ))}
        </div>
      )}

      {/* Subtle inner glass highlight */}
      {showInnerRim && (
        <div
          className="absolute inset-0"
          style={{
            boxShadow:
              'inset 0 1px 0 rgba(255, 255, 255, 0.28), inset 0 0 0 1px rgba(255, 255, 255, 0.14)',
            borderRadius: 'inherit',
          }}
        />
      )}
    </div>
  );
};
