/**
 * Verified GitHub Releases configuration derived from `git remote -v`:
 *   origin  https://github.com/navyaXdev/BeBoard.git
 *
 * NOTE: Unauthenticated GitHub API checks returned HTTP 404 on 2026-12-28.
 * Do NOT embed personal access tokens inside the desktop application.
 * Either publish releases from a public repository or configure an external
 * authenticated update proxy in a future task.
 */
export const GITHUB_RELEASE_OWNER = 'navyaXdev';
export const GITHUB_RELEASE_REPO = 'BeBoard';
export const GITHUB_RELEASE_CHANNEL = 'latest';
export const GITHUB_REPOSITORY_URL = `https://github.com/${GITHUB_RELEASE_OWNER}/${GITHUB_RELEASE_REPO}`;

export interface ParsedGitHubRepo {
  owner: string;
  repo: string;
  url: string;
}

const GITHUB_HTTPS_RE = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/;
const GITHUB_SSH_RE = /^git@github\.com:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/;

export function parseGitHubRemoteUrl(remoteUrl: string): ParsedGitHubRepo | null {
  const trimmed = remoteUrl.trim();
  const match = GITHUB_HTTPS_RE.exec(trimmed) ?? GITHUB_SSH_RE.exec(trimmed);
  if (!match) return null;
  const owner = match[1];
  const repo = match[2];
  return {
    owner,
    repo,
    url: `https://github.com/${owner}/${repo}`,
  };
}

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

const SEMVER_PARSE_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseSemver(version: string): ParsedSemver | null {
  const match = SEMVER_PARSE_RE.exec(version.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

/**
 * Pure semantic version comparator returning:
 *  -1 when a < b, 0 when a === b, 1 when a > b, or null if either is invalid.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 | null {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;

  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;

  // Release without prerelease is greater than prerelease
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;

  const maxLen = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < maxLen; i++) {
    const idA = pa.prerelease[i];
    const idB = pb.prerelease[i];
    if (idA === undefined) return -1;
    if (idB === undefined) return 1;
    if (idA === idB) continue;
    const numA = /^\d+$/.test(idA);
    const numB = /^\d+$/.test(idB);
    if (numA && numB) return Number(idA) < Number(idB) ? -1 : 1;
    if (numA) return -1;
    if (numB) return 1;
    return idA < idB ? -1 : 1;
  }
  return 0;
}

export function isPrereleaseVersion(version: string): boolean {
  const parsed = parseSemver(version);
  return Boolean(parsed && parsed.prerelease.length > 0);
}

/**
 * Sanitizes remote release notes into safe plain text lines (no HTML/JS execution).
 * Strips script/style blocks, HTML tags, dangerous URL schemes, and control chars.
 */
export function sanitizeReleaseNotesText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';

  let text = '';
  if (typeof raw === 'string') {
    text = raw;
  } else if (Array.isArray(raw)) {
    text = raw
      .map((item) => {
        if (item && typeof item === 'object' && 'note' in item) {
          return String((item as { note?: unknown }).note ?? '');
        }
        return typeof item === 'string' ? item : '';
      })
      .filter(Boolean)
      .join('\n\n');
  } else {
    return '';
  }

  return text
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\b(?:javascript|vbscript|data):[^\s)]+/gi, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 12_000);
}
