export const CASES_STORAGE_KEY = 'beboard.cases.v1';
export const CASES_SCHEMA_VERSION = 1;
export const CASE_NAME_MAX_CHARS = 80;
export const CASE_DESC_MAX_CHARS = 240;

export type CaseStatus = 'active' | 'archived';

export type CaseFilter = 'all' | 'recent' | 'favorites' | 'archived';

export type CaseSort = 'lastOpened' | 'createdAt' | 'name';

export type AppScreen = 'home' | 'board';

export interface CaseRecord {
  id: string;
  name: string;
  description: string;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number | null;
  isFavorite: boolean;
  status: CaseStatus;
}

export interface CasesStoragePayloadV1 {
  version: typeof CASES_SCHEMA_VERSION;
  cases: CaseRecord[];
  activeCaseId: string | null;
  /**
   * Temporary single-workspace adapter: records which case ID is explicitly
   * associated with BeBoard's existing local board storage (`beboard.board.v1`, etc.)
   * until isolated `.beboard` project files land in a future task.
   */
  boundBoardCaseId: string | null;
}

export interface CaseMutationResult {
  ok: boolean;
  error?: string;
  caseRecord?: CaseRecord;
}
