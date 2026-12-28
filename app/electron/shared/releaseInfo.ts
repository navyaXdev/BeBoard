export interface ReleaseNoteEntry {
  version: string;
  releaseDate: string | null;
  channel: 'stable' | 'dev';
  title: string;
  features: readonly string[];
  improvements: readonly string[];
  fixes: readonly string[];
}

/**
 * Verified local release notes bundled with BeBoard Desktop.
 * Contains only functionality actually implemented in this repository.
 * No fabricated dates or remote release feed claims.
 */
export const LOCAL_RELEASE_NOTES: readonly ReleaseNoteEntry[] = [
  {
    version: '0.1.0',
    releaseDate: null,
    channel: 'dev',
    title: 'BeBoard Desktop Foundation & Native Integration',
    features: [
      'Secure Windows Electron desktop foundation with isolated app://beboard/ renderer origin and strict CSP.',
      'Native local .beboard project file integration with atomic saves, rolling backups (up to 5 valid copies), and recent projects list.',
      'Native Windows application menu (File, Edit, View, Window, Help) with keyboard accelerators.',
      'Window state persistence with multi-display bounds validation and unsaved-changes close confirmation.',
      'About BeBoard, Release Notes, and Check for Updates placeholder dialogs supporting Light and Dark themes.',
    ],
    improvements: [
      'Single-source version and build metadata driven from package.json and shared desktop metadata.',
      'Single-instance window focus handling and debounced native autosave across active case edits.',
      'Approved-path IPC allowlist ensuring native file access occurs strictly through Windows dialogs or recent entries.',
    ],
    fixes: [
      'Resolved Electron Node-lib TypeScript compatibility when validating .beboard archives.',
      'Prevented corrupted project archives from overwriting valid recovery backups.',
    ],
  },
];
