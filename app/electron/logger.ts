import fs from 'node:fs';
import path from 'node:path';

const MAX_LOG_BYTES = 1024 * 1024; // ~1 MB cap with 1 rotated backup

export interface AppLogger {
  logPath: string;
  info(message: string): void;
  warn(message: string): void;
  error(message: string, err?: unknown): void;
}

function formatError(err: unknown): string {
  if (!err) return '';
  if (err instanceof Error) return ` | ${err.name}: ${err.message}`;
  return ` | ${String(err)}`;
}

/**
 * Minimal rotating file logger writing to `<logsDir>/main.log` (~1 MB max, 1 backup).
 * Never logs personal document/case contents, telemetry, or analytics.
 */
export function createAppLogger(logsDir: string): AppLogger {
  const logPath = path.join(logsDir, 'main.log');
  const backupPath = path.join(logsDir, 'main.1.log');

  try {
    fs.mkdirSync(logsDir, { recursive: true });
  } catch {
    // Non-fatal if logs directory cannot be created
  }

  const rotateIfNeeded = () => {
    try {
      const stat = fs.statSync(logPath);
      if (stat.size >= MAX_LOG_BYTES) {
        try {
          if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
        } catch {
          // Ignore rotation cleanup error
        }
        fs.renameSync(logPath, backupPath);
      }
    } catch {
      // File may not exist yet
    }
  };

  const write = (level: 'INFO' | 'WARN' | 'ERROR', message: string) => {
    const line = `[${new Date().toISOString()}] [${level}] ${message}\n`;
    try {
      rotateIfNeeded();
      fs.appendFileSync(logPath, line, 'utf8');
    } catch {
      // Ignore write failures cleanly
    }
  };

  return {
    logPath,
    info(message) {
      write('INFO', message);
    },
    warn(message) {
      write('WARN', message);
    },
    error(message, err) {
      write('ERROR', `${message}${formatError(err)}`);
    },
  };
}
