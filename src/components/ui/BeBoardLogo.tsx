interface BeBoardLogoProps {
  /**
   * - `sm`: compact header / navigation / about mark (`beboard-logo-small.png`, 31.9 KB)
   * - `md`: medium empty-state / splash mark (`beboard-logo-full.png`, proportional 512x343)
   * - `lg`: prominent standalone mark (`beboard-logo-full.png`)
   */
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  alt?: string;
  decorative?: boolean;
}

const VARIANT_CONFIG = {
  sm: {
    src: '/branding/beboard-logo-small.png',
    width: 192,
    height: 129,
    defaultClass: 'h-8 w-auto',
  },
  md: {
    src: '/branding/beboard-logo-full.png',
    width: 512,
    height: 343,
    defaultClass: 'h-16 w-auto',
  },
  lg: {
    src: '/branding/beboard-logo-full.png',
    width: 512,
    height: 343,
    defaultClass: 'h-24 w-auto',
  },
} as const;

/**
 * Official BeBoard chalkboard brand mark.
 * Uses transparent optimized PNG variants preserving original wood, green, and
 * gold colors across both Light and Dark themes (never CSS-inverted or recolored).
 */
export function BeBoardLogo({
  size = 'sm',
  className,
  alt = 'BeBoard logo',
  decorative = false,
}: BeBoardLogoProps) {
  const cfg = VARIANT_CONFIG[size];
  return (
    <img
      src={cfg.src}
      width={cfg.width}
      height={cfg.height}
      alt={decorative ? '' : alt}
      aria-hidden={decorative ? true : undefined}
      draggable={false}
      decoding="async"
      className={[
        'block shrink-0 select-none object-contain drop-shadow-[0_2px_6px_rgba(0,0,0,0.22)]',
        className ?? cfg.defaultClass,
      ].join(' ')}
    />
  );
}
