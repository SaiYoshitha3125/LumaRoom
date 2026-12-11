import React, { useId } from 'react';

interface LumaRoomLogoProps {
  className?: string;
}

/**
 * Bespoke LumaRoom geometric diamond-aperture + crystal prism + optical light-beam emblem.
 * Uses unique SVG gradient IDs per instance so multiple sizes render crisply without ID collision.
 */
export const LumaRoomLogo: React.FC<LumaRoomLogoProps> = ({
  className = 'w-6 h-6',
}) => {
  const uid = useId().replace(/:/g, '');
  const metalId = `lrm-${uid}`;
  const prismId = `lrp-${uid}`;
  const beamId = `lrb-${uid}`;

  return (
    <svg
      viewBox="0 0 128 128"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={metalId} x1="15%" y1="10%" x2="85%" y2="90%">
          <stop offset="0%" stopColor="#646d7d" />
          <stop offset="50%" stopColor="#2d313a" />
          <stop offset="100%" stopColor="#191b20" />
        </linearGradient>
        <linearGradient id={prismId} x1="10%" y1="40%" x2="70%" y2="95%">
          <stop offset="0%" stopColor="#e0f2fe" />
          <stop offset="45%" stopColor="#93c5fd" />
          <stop offset="80%" stopColor="#fde68a" />
          <stop offset="100%" stopColor="#ffffff" />
        </linearGradient>
        <linearGradient id={beamId} x1="25%" y1="75%" x2="80%" y2="25%">
          <stop offset="0%" stopColor="#fb923c" stopOpacity="0" />
          <stop offset="25%" stopColor="#f59e0b" />
          <stop offset="52%" stopColor="#fffbeb" />
          <stop offset="78%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0" />
        </linearGradient>
      </defs>

      <rect width="128" height="128" rx="28" fill="#141518" />

      <g transform="rotate(45 64 64)">
        <rect
          x="24"
          y="24"
          width="80"
          height="80"
          rx="14"
          fill={`url(#${metalId})`}
          stroke="#7b8598"
          strokeWidth="3"
        />
      </g>

      <polygon points="16,64 40,44 44,80 64,110" fill={`url(#${prismId})`} opacity="0.9" />
      <polygon points="64,110 44,80 83,85" fill="#dbeafe" opacity="0.72" />

      <circle cx="64" cy="62" r="24" fill="#14161b" stroke="#64748b" strokeWidth="2.4" />
      <g fill="#262b35" stroke="#111317" strokeWidth="1.4">
        <path d="M64,41 L79,50 L68,54 L56,47 Z" />
        <path d="M81,53 L81,71 L70,66 L70,54 Z" />
        <path d="M79,74 L64,83 L60,72 L72,68 Z" />
        <path d="M64,83 L49,74 L60,70 L72,77 Z" />
        <path d="M47,71 L47,53 L58,58 L58,70 Z" />
        <path d="M49,50 L64,41 L68,52 L56,56 Z" />
      </g>
      <polygon
        points="64,53 71.5,57.5 71.5,66.5 64,71 56.5,66.5 56.5,57.5"
        fill="#0e1014"
      />

      <line
        x1="36"
        y1="86"
        x2="94"
        y2="32"
        stroke={`url(#${beamId})`}
        strokeWidth="6.5"
        strokeLinecap="round"
      />
      <line
        x1="44"
        y1="79"
        x2="86"
        y2="39"
        stroke="#ffffff"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
};
