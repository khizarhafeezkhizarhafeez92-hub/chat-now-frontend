"use client";

import { useId } from "react";

/**
 * The ChatX logo — the same artwork as the browser favicon (app/icon.svg), so
 * the tab icon and the in-app brand stay identical.
 *
 * The C and its tail are each drawn twice, a wider rim-lit copy under a chrome
 * copy, rather than with an SVG filter: filters get muddy once the mark is
 * scaled down to a 16px favicon, two stacked strokes do not.
 */
export default function BrandMark({ size = 28, className }: { size?: number; className?: string }) {
  // Gradient ids must be unique per instance; fixed ids would collide when more
  // than one mark is on the page and the later ones would render unfilled.
  const uid = useId();
  const tile = `${uid}-tile`;
  const rim = `${uid}-rim`;
  const chrome = `${uid}-chrome`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      className={className}
      role="img"
      aria-label="ChatX"
    >
      <defs>
        <linearGradient id={tile} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1b2233" />
          <stop offset="1" stopColor="#090c14" />
        </linearGradient>
        <linearGradient id={rim} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#22d3ee" />
          <stop offset="0.55" stopColor="#3b82f6" />
          <stop offset="1" stopColor="#7c3aed" />
        </linearGradient>
        <linearGradient id={chrome} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.42" stopColor="#eceef4" />
          <stop offset="0.68" stopColor="#b3bacb" />
          <stop offset="1" stopColor="#8b93a8" />
        </linearGradient>
      </defs>

      <rect width="32" height="32" rx="8" fill={`url(#${tile})`} />

      <g fill="none" stroke={`url(#${rim})`} strokeLinecap="round" strokeLinejoin="round">
        <path d="M21.2 7.2 A9.3 9.3 0 1 0 21.2 22.8" strokeWidth="6.6" />
        <path d="M6.0 21.5 L11.4 26.0 L4.8 28.3 Z" strokeWidth="2.6" fill={`url(#${rim})`} />
      </g>
      <g fill="none" stroke={`url(#${chrome})`} strokeLinecap="round" strokeLinejoin="round">
        <path d="M21.2 7.6 A9 9 0 1 0 21.2 22.4" strokeWidth="5.2" />
        <path d="M6.7 21.5 L11.2 25.2 L5.3 27.7 Z" strokeWidth="2" fill={`url(#${chrome})`} />
      </g>

      <circle cx="13.6" cy="15" r="1.95" fill="#f2f4f8" />
      <circle cx="19.4" cy="15" r="1.95" fill="#f2f4f8" />
    </svg>
  );
}
