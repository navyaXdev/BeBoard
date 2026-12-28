import {
  CASE_DESC_MAX_CHARS,
  CASE_NAME_MAX_CHARS,
  type CaseFilter,
  type CaseRecord,
  type CaseSort,
} from '../../types/case';

export function normalizeCaseName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

export function normalizeCaseDescription(raw: string): string {
  return raw.replace(/\r\n/g, '\n').trim().slice(0, CASE_DESC_MAX_CHARS);
}

export function validateCaseName(
  rawName: string,
  existingCases: readonly CaseRecord[],
  excludeId?: string
): string | null {
  const clean = normalizeCaseName(rawName);
  if (!clean) {
    return 'Case name is required.';
  }
  if (clean.length > CASE_NAME_MAX_CHARS) {
    return `Case name must be ${CASE_NAME_MAX_CHARS} characters or fewer.`;
  }
  const lower = clean.toLowerCase();
  const duplicate = existingCases.some(
    (c) => c.id !== excludeId && c.name.trim().toLowerCase() === lower
  );
  if (duplicate) {
    return 'A case with this name already exists.';
  }
  return null;
}

export function filterAndSortCases(
  cases: readonly CaseRecord[],
  filter: CaseFilter,
  sort: CaseSort,
  searchQuery: string
): CaseRecord[] {
  const q = searchQuery.trim().toLowerCase();

  let list = cases.filter((c) => {
    if (filter === 'archived') {
      if (c.status !== 'archived') return false;
    } else if (filter === 'favorites') {
      if (!c.isFavorite || c.status === 'archived') return false;
    } else if (filter === 'recent') {
      if (c.status === 'archived') return false;
    } else {
      // 'all': show non-archived cases
      if (c.status === 'archived') return false;
    }

    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      c.description.toLowerCase().includes(q)
    );
  });

  list = [...list];
  list.sort((a, b) => {
    if (filter === 'recent' || sort === 'lastOpened') {
      const ta = a.lastOpenedAt ?? a.updatedAt ?? a.createdAt;
      const tb = b.lastOpenedAt ?? b.updatedAt ?? b.createdAt;
      if (tb !== ta) return tb - ta;
      return b.createdAt - a.createdAt;
    }
    if (sort === 'createdAt') {
      if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
      return a.name.localeCompare(b.name);
    }
    return a.name.localeCompare(b.name);
  });

  return list;
}

export function formatCaseDate(timestamp: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(timestamp));
  } catch {
    return new Date(timestamp).toISOString().slice(0, 10);
  }
}

export function formatLastOpened(
  timestamp: number | null,
  now: number = Date.now()
): string {
  if (timestamp === null || !Number.isFinite(timestamp)) {
    return 'Not opened yet';
  }
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 60) return 'Opened just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Opened ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Opened ${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return 'Opened yesterday';
  if (diffDays < 30) return `Opened ${diffDays}d ago`;
  return `Opened ${formatCaseDate(timestamp)}`;
}
