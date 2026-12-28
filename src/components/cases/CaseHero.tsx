import { FolderOpen, Plus, Upload } from 'lucide-react';

interface CaseHeroProps {
  hasCases: boolean;
  onNewCase: () => void;
  onOpenCase: () => void;
  onImportProject: () => void;
}

export function CaseHero({
  hasCases,
  onNewCase,
  onOpenCase,
  onImportProject,
}: CaseHeroProps) {
  return (
    <section
      aria-labelledby="case-hero-heading"
      className="flex flex-col gap-5 border-b border-[var(--hud-paper-border)]/45 pb-6 md:flex-row md:items-end md:justify-between"
    >
      <div className="max-w-[640px]">
        <h1
          id="case-hero-heading"
          className="font-hud-heading text-[clamp(2.5rem,4.4vw,3.75rem)] leading-[0.95] tracking-[0.04em] text-[var(--hud-ink)]"
        >
          Your Cases.
        </h1>
        <p className="mt-2.5 font-hud-data text-[19px] font-medium leading-snug text-[var(--hud-ink-soft)]">
          Independent investigation workspaces. Organize evidence, connect ideas, and export portable <span className="font-mono text-[15px] text-[var(--hud-ink)]">.beboard</span> projects.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={onNewCase}
          className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-[5px] border border-[#14392C] bg-[#1E5440] px-5 font-hud-heading text-[13px] tracking-[0.09em] text-[#F3EDE0] shadow-[0_2px_0_#102B21,0_5px_14px_rgba(16,43,33,0.28)] transition-transform duration-100 hover:-translate-y-0.5 hover:bg-[#24624B] active:translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--hud-focus-ring)]"
        >
          <Plus className="h-4 w-4 shrink-0" strokeWidth={2.4} />
          <span>New Case</span>
        </button>

        <button
          type="button"
          onClick={onOpenCase}
          aria-label={hasCases ? 'Open an existing project' : 'Open project selector'}
          className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-[5px] border border-[var(--hud-paper-border)] bg-[var(--hud-key-bg)] px-5 font-hud-heading text-[13px] tracking-[0.09em] text-[var(--hud-ink)] shadow-[0_2px_0_var(--hud-key-shadow)] transition-transform duration-100 hover:-translate-y-0.5 hover:bg-[var(--hud-key-hover)] active:translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--hud-focus-ring)]"
        >
          <FolderOpen className="h-4 w-4 shrink-0" />
          <span>Open Project</span>
        </button>

        <button
          type="button"
          onClick={onImportProject}
          aria-label="Import a .beboard project file"
          className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-[5px] border border-[var(--hud-paper-border)]/75 bg-transparent px-4 font-hud-heading text-[12px] tracking-[0.08em] text-[var(--hud-ink-soft)] transition-colors hover:border-[var(--hud-paper-border)] hover:bg-[var(--hud-key-bg)]/80 hover:text-[var(--hud-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--hud-focus-ring)] md:hidden"
        >
          <Upload className="h-4 w-4 shrink-0" />
          <span>Import</span>
        </button>
      </div>
    </section>
  );
}
