import crypto from 'node:crypto';

export function createRandomProjectId(): string {
  try {
    return `case-${crypto.randomUUID()}`;
  } catch {
    return `case-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}
