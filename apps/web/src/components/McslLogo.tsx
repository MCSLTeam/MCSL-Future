import { useId } from "react";

interface McslLogoProps {
  className?: string;
}

/**
 * Inline vector MCSL Future logo.
 * Rendering as inline DOM `<svg>` (instead of `<img src="/logo.svg">`) ensures
 * mobile browsers (especially iOS WebKit during pinch-zoom) always re-rasterize
 * the vector paths crisply at native resolution rather than upscaling a 28px bitmap.
 */
export function McslLogo({ className }: McslLogoProps) {
  const rawId = useId();
  const id = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const clipId = `${id}-clip`;
  const gLeftTop = `${id}-lt`;
  const gLeftBot = `${id}-lb`;
  const gRightTop = `${id}-rt`;
  const gRightBot = `${id}-rb`;
  const gInnerL = `${id}-il`;
  const gInnerR = `${id}-ir`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="118 118 788 788"
      fill="none"
      role="img"
      aria-label="MCSL Future"
      className={className}
    >
      <defs>
        <clipPath id={clipId}>
          <path d="M375.17,213.0 L512.0,134.0 L839.36,323.0 L839.36,500.0 L717.36,570.44 L717.36,506.44 L750.36,487.38 L750.36,374.38 L512.0,236.77 L464.17,264.38 Z" />
          <path d="M839.36,543.0 L839.36,701.0 L512.0,890.0 L358.71,801.5 L358.71,660.63 L414.14,692.63 L414.14,730.74 L512.0,787.24 L750.36,649.62 L750.36,594.39 Z" />
          <path d="M321.47,780.0 L184.64,701.0 L184.64,323.0 L337.93,234.5 L459.93,304.93 L404.5,336.93 L371.5,317.88 L273.64,374.38 L273.64,649.62 L321.47,677.23 Z" />
          <path
            fillRule="evenodd"
            d="M512.0,298.0 L697.3,405.0 L697.3,619.0 L512.0,726.0 L326.7,619.0 L326.7,405.0 Z M415.9,456.5 L415.9,567.5 L512.0,623.0 L608.1,567.5 L608.1,456.5 L512.0,401.0 Z"
          />
        </clipPath>
        <linearGradient id={gLeftTop} x1="184" y1="260" x2="512" y2="540" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2DF5B4" />
          <stop offset="48%" stopColor="#14D8C6" />
          <stop offset="100%" stopColor="#0BA9DC" />
        </linearGradient>
        <linearGradient id={gLeftBot} x1="184" y1="340" x2="512" y2="880" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#22E8B5" />
          <stop offset="42%" stopColor="#0BB3D4" />
          <stop offset="80%" stopColor="#2283EA" />
          <stop offset="100%" stopColor="#2B6BF5" />
        </linearGradient>
        <linearGradient id={gRightTop} x1="512" y1="134" x2="840" y2="540" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#10C8CF" />
          <stop offset="45%" stopColor="#0DA7E4" />
          <stop offset="100%" stopColor="#2E5AFD" />
        </linearGradient>
        <linearGradient id={gRightBot} x1="512" y1="420" x2="840" y2="880" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3359FD" />
          <stop offset="55%" stopColor="#2643FC" />
          <stop offset="100%" stopColor="#1C34FC" />
        </linearGradient>
        <linearGradient id={gInnerL} x1="327" y1="340" x2="512" y2="726" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#22E8B5" />
          <stop offset="48%" stopColor="#0BB3D4" />
          <stop offset="100%" stopColor="#2283EA" />
        </linearGradient>
        <linearGradient id={gInnerR} x1="512" y1="298" x2="697" y2="726" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2283EA" />
          <stop offset="45%" stopColor="#3359FD" />
          <stop offset="100%" stopColor="#1C34FC" />
        </linearGradient>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <rect x="118" y="118" width="394" height="788" fill={`url(#${gLeftBot})`} />
        <rect x="512" y="118" width="394" height="788" fill={`url(#${gRightBot})`} />
        <polygon points="118,118 512,118 512,272 184,461 118,423" fill={`url(#${gLeftTop})`} />
        <polygon points="512,118 906,118 906,423 840,461 512,272" fill={`url(#${gRightTop})`} />
        <polygon points="512,298 326.7,405 326.7,619 512,726" fill={`url(#${gInnerL})`} />
        <polygon points="512,298 697.3,405 697.3,619 512,726" fill={`url(#${gInnerR})`} />
      </g>
    </svg>
  );
}
