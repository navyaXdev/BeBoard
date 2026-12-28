import { Laptop, Monitor, Smartphone, Tablet } from 'lucide-react';
import { BeBoardLogo } from './BeBoardLogo';

const BOARD_BG_STYLE = {
  touchAction: 'pan-y',
  backgroundColor: '#12221B',
  backgroundImage:
    'url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'160\' height=\'160\' viewBox=\'0 0 160 160\'%3E%3Cfilter id=\'c\'%3E%3CfeTurbulence type=\'fractalNoise\' baseFrequency=\'0.85\' numOctaves=\'3\' stitchTiles=\'stitch\'/%3E%3CfeColorMatrix type=\'matrix\' values=\'0 0 0 0 0.88 0 0 0 0 0.9 0 0 0 0 0.86 0 0 0 0.045 0\'/%3E%3C/filter%3E%3Crect width=\'160\' height=\'160\' filter=\'url(%23c)\'/%3E%3C/svg%3E"), radial-gradient(ellipse 90% 70% at 50% 18%, rgba(49, 86, 68, 0.48) 0%, rgba(18, 34, 27, 0.92) 64%, rgba(6, 12, 9, 1) 100%), linear-gradient(rgba(234, 219, 184, 0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(234, 219, 184, 0.045) 1px, transparent 1px)',
  backgroundSize: '160px 160px, 100% 100%, 32px 32px, 32px 32px',
} as const;

/**
 * Standalone restriction notice rendered for unsupported mobile phones BEFORE
 * Three.js, React Three Fiber, pdfjs, or any BeBoard stores are imported/initialized.
 */
export function MobileUnsupportedScreen() {
  return (
    <main
      role="main"
      aria-labelledby="beboard-mobile-title"
      style={BOARD_BG_STYLE}
      className="flex h-dvh w-full items-center justify-center overflow-x-hidden overflow-y-auto px-5 py-8"
    >
      <div className="relative my-auto w-full max-w-[23.5rem]">
        {/* Tactile red push-pin centered above the case-file card */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 -top-2.5 z-20 -translate-x-1/2"
        >
          <div className="h-4 w-4 rounded-full border border-[var(--hud-red-border)] bg-[radial-gradient(circle_at_35%_30%,#C95448_0%,#8E2F25_58%,#521610_100%)] shadow-[0_3px_6px_rgba(0,0,0,0.65)]" />
        </div>

        <section className="hud-paper-sheet hud-paper-curl relative rounded-[4px] px-6 pb-6 pt-8 text-center">
          {/* Inner stitched border & brass corner rivets */}
          <span
            aria-hidden="true"
            className="hud-paper-stitch pointer-events-none absolute inset-[5px] rounded-[2px]"
          />
          <span aria-hidden="true" className="hud-brass-rivet absolute left-2.5 top-2.5" />
          <span aria-hidden="true" className="hud-brass-rivet absolute right-2.5 top-2.5" />
          <span aria-hidden="true" className="hud-brass-rivet absolute left-2.5 bottom-2.5" />
          <span aria-hidden="true" className="hud-brass-rivet absolute right-2.5 bottom-2.5" />

          <div className="relative flex flex-col items-center">
            {/* Official BeBoard brand mark */}
            <BeBoardLogo
              size="sm"
              className="h-11 w-auto"
              alt="BeBoard"
            />
            <div className="mt-1.5 font-hud-heading text-xs tracking-[0.14em] text-[var(--hud-ink-soft)]">
              BEBOARD
            </div>

            {/* Clear phone-not-supported visual */}
            <div
              aria-hidden="true"
              className="relative mt-4 flex h-16 w-16 items-center justify-center rounded-full border-2 border-[var(--hud-red)]/75 bg-[var(--hud-key-bg)] shadow-[inset_0_1px_3px_rgba(43,33,24,0.18)]"
            >
              <Smartphone className="h-8 w-8 text-[var(--hud-ink)]" strokeWidth={1.75} />
              <span className="absolute inset-0 flex items-center justify-center">
                <span className="h-[2.5px] w-11 -rotate-45 rounded-full bg-[var(--hud-red)] shadow-[0_0_0_1.5px_#EADBB8]" />
              </span>
            </div>

            <h1
              id="beboard-mobile-title"
              className="mt-4 text-balance font-hud-heading text-xl leading-snug tracking-[0.04em] text-[var(--hud-ink)]"
            >
              Sorry! BeBoard is not available on mobile phones.
            </h1>

            <p className="mt-3 font-hud-data text-[16px] font-medium leading-relaxed text-[var(--hud-ink-soft)]">
              BeBoard is designed for PC, laptop, desktop and tablet devices to provide the
              best investigation-board experience.
            </p>

            <p className="mt-2.5 font-hud-data text-[15px] font-semibold leading-relaxed text-[var(--hud-ink-soft)]">
              Please open BeBoard on a PC, laptop or tablet to continue.
            </p>

            {/* Supported device legend */}
            <div
              aria-label="Supported devices: PC, laptop, desktop, and tablet"
              className="mt-5 flex w-full items-center justify-center gap-2 border-t border-dashed border-[var(--hud-paper-stitch)]/75 pt-4"
            >
              <div className="flex flex-1 flex-col items-center gap-1 rounded-[3px] border border-[var(--hud-paper-stitch)]/55 bg-[var(--hud-key-bg)]/70 px-2 py-2">
                <Monitor className="h-4 w-4 text-[var(--hud-ink)]" aria-hidden="true" />
                <span className="font-hud-data text-xs font-bold text-[var(--hud-ink)]">
                  PC / Desktop
                </span>
              </div>
              <div className="flex flex-1 flex-col items-center gap-1 rounded-[3px] border border-[var(--hud-paper-stitch)]/55 bg-[var(--hud-key-bg)]/70 px-2 py-2">
                <Laptop className="h-4 w-4 text-[var(--hud-ink)]" aria-hidden="true" />
                <span className="font-hud-data text-xs font-bold text-[var(--hud-ink)]">
                  Laptop
                </span>
              </div>
              <div className="flex flex-1 flex-col items-center gap-1 rounded-[3px] border border-[var(--hud-paper-stitch)]/55 bg-[var(--hud-key-bg)]/70 px-2 py-2">
                <Tablet className="h-4 w-4 text-[var(--hud-ink)]" aria-hidden="true" />
                <span className="font-hud-data text-xs font-bold text-[var(--hud-ink)]">
                  Tablet
                </span>
              </div>
            </div>

            <p className="mt-4 font-hud-note text-xl font-semibold text-[var(--hud-ink)]">
              Thank you for understanding!
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
