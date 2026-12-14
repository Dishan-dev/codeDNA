const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{10,}\b/g,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
  /\b(?:AKIA[0-9A-Z]{16}|AIza[A-Za-z0-9_-]{30,}|sk-(?:ant-)?[A-Za-z0-9_-]{20,})\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
];
const SECRET_ASSIGNMENT = /((?:secret|password|passwd|token|api[_-]?key|private[_-]?key)\w*\s*[:=]\s*)(['"`])([^'"`\n]{8,})\2/gi;

/** Hide recognizable credentials in learner text, extracted facts, and displayed excerpts. */
export function redactSecrets(text: string): string {
  let result = text;
  for (const pattern of SECRET_PATTERNS) result = result.replace(pattern, '[hidden secret]');
  return result.replace(SECRET_ASSIGNMENT, (_match, prefix: string, quote: string) => `${prefix}${quote}[hidden secret]${quote}`);
}
