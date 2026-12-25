import type { CSSProperties } from 'react';

export type UniPassLogoProps = {
  /** Icon width and height in px (wordmark scales proportionally). */
  size?: number;
  /** 'icon' renders only the emblem; 'full' renders emblem + "UniPass" wordmark. */
  variant?: 'icon' | 'full';
  /** Optional subtitle below the wordmark. */
  subtitle?: string;
  /** 'dark' for light backgrounds, 'light' for dark backgrounds (e.g. sidebar). */
  tone?: 'dark' | 'light';
  className?: string;
  style?: CSSProperties;
};

/**
 * Reusable UniPass brand logo component for admin-web.
 * Renders the vector emblem from logo.svg and optional wordmark scaled by `size`.
 */
export function UniPassLogo({
  size = 32,
  variant = 'full',
  subtitle,
  tone = 'dark',
  className,
  style,
}: UniPassLogoProps) {
  const fontSize = Math.max(13, Math.round(size * 0.56));
  const gap = Math.max(8, Math.round(size * 0.3));
  const textColor = tone === 'light' ? '#FFFFFF' : 'var(--color-ink, #222a27)';
  const subtitleColor = tone === 'light' ? '#C2C9C1' : 'var(--color-muted, #6b716d)';

  return (
    <span
      className={className}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap,
        ...style,
      }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 512 512"
        fill="none"
        aria-hidden="true"
        style={{ flexShrink: 0, display: 'block' }}
      >
        <defs>
          <linearGradient id="unipass-roof-indigo" x1="120" y1="88" x2="392" y2="432" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#5B52F0" />
            <stop offset="100%" stopColor="#4338CA" />
          </linearGradient>
          <linearGradient id="unipass-roof-amber" x1="256" y1="168" x2="388" y2="380" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FBBF24" />
            <stop offset="100%" stopColor="#F59E0B" />
          </linearGradient>
        </defs>
        <rect x="24" y="24" width="464" height="464" rx="112" fill="#FFFFFF" />
        <path
          d="M256 96L108 164L256 226L404 164L256 96Z"
          fill="url(#unipass-roof-indigo)"
          stroke="url(#unipass-roof-indigo)"
          strokeWidth="14"
          strokeLinejoin="round"
        />
        <path
          d="M168 186V224C168 228 172 232 176 232H336C340 232 344 228 344 224V186L256 224L168 186Z"
          fill="url(#unipass-roof-indigo)"
        />
        <path d="M380 174V238" stroke="url(#unipass-roof-amber)" strokeWidth="12" strokeLinecap="round" />
        <circle cx="380" cy="246" r="10" fill="url(#unipass-roof-amber)" />
        <path d="M370 256L365 288H395L390 256H370Z" fill="url(#unipass-roof-amber)" />
        <path
          d="M158 242C158 232 166 224 176 224H336C346 224 354 232 354 242L370 390C372 406 359 420 343 420H169C153 420 140 406 142 390L158 242Z"
          fill="url(#unipass-roof-indigo)"
        />
        <path
          d="M208 248V204C208 177.49 229.49 156 256 156C282.51 156 304 177.49 304 204V248"
          stroke="#FFFFFF"
          strokeWidth="20"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M214 344C202 326 204 301 220 286C235 272 257 271 274 282"
          stroke="#FFFFFF"
          strokeWidth="20"
          strokeLinecap="round"
        />
        <path d="M265 262L294 287L259 298L265 262Z" fill="#FFFFFF" />
        <path
          d="M298 310C310 328 308 353 292 368C277 382 255 383 238 372"
          stroke="url(#unipass-roof-amber)"
          strokeWidth="20"
          strokeLinecap="round"
        />
        <path d="M247 392L218 367L253 356L247 392Z" fill="url(#unipass-roof-amber)" />
      </svg>
      {variant === 'full' ? (
        <span style={{ display: 'inline-flex', flexDirection: 'column', lineHeight: 1.1 }}>
          <span
            style={{
              fontSize,
              fontWeight: 800,
              letterSpacing: '0.06em',
              color: textColor,
              whiteSpace: 'nowrap',
            }}
          >
            UNIPASS
          </span>
          {subtitle ? (
            <span
              style={{
                fontSize: 10,
                fontWeight: 700,
                letterSpacing: '0.14em',
                color: subtitleColor,
                marginTop: 4,
                whiteSpace: 'nowrap',
              }}
            >
              {subtitle}
            </span>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}
