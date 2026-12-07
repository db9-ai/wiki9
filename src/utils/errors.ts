import { displayText } from "./output.js";

class BackendError extends Error {}
class CliError extends Error {}

const POSIX_FS_CODES = new Set([
  "ENOENT",
  "EACCES",
  "EPERM",
  "EEXIST",
  "EISDIR",
  "ENOTDIR",
  "ENOTEMPTY",
  "ELOOP",
  "ENAMETOOLONG",
  "ENOSPC",
  "EDQUOT",
  "EROFS",
  "EMFILE",
  "ENFILE",
  "EBADF",
  "EBUSY",
  "EIO",
  "ENXIO",
  "EXDEV",
]);

export function isBackendError(error: unknown): error is Error {
  return error instanceof BackendError;
}

export function isCliError(error: unknown): error is Error {
  return error instanceof CliError;
}

export function cliError(message: string): Error {
  return new CliError(message);
}

export function backendError(context: string, error: unknown): Error {
  const details = error && typeof error === "object"
    ? error as { code?: unknown; status?: unknown; sqlstate?: unknown }
    : {};
  const code = details.sqlstate ?? details.code;
  const state = typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)
    ? ` (code ${code})`
    : "";
  const status = typeof details.status === "number" && Number.isInteger(details.status)
    && details.status >= 400 && details.status <= 599
    ? ` (HTTP ${details.status})`
    : "";
  return new BackendError(`${context}${state}${status}`);
}

export function formatCliError(error: unknown): string {
  if (isCliError(error) || isBackendError(error)) {
    return displayText(error.message);
  }
  const code = error && typeof error === "object" ? (error as { code?: unknown }).code : undefined;
  if (typeof code === "string" && POSIX_FS_CODES.has(code)) {
    return code === "ENOENT"
      ? "File not found (ENOENT)"
      : `File access failed (${code})`;
  }
  return displayText(backendError("Command failed", error).message);
}
