const SECRET_KEY = /^(authorization|proxy-authorization|cookie|set-cookie|.*(?:api[_-]?key|password|secret|token).*)$/i;
const SECRET_TEXT = /(authorization\s*:\s*(?:bearer|basic)\s+)[^\s,;]+|((?:api[_-]?key|password|secret|token)\s*[=:]\s*)[^\s,;"']+|(cookie|set-cookie)\s*:\s*[^\r\n]+/gi;

export function redactString(text: string): string {
  return text.replace(SECRET_TEXT, (_match, auth: string | undefined, pair: string | undefined, cookie: string | undefined) => {
    if (auth) return `${auth}[REDACTED]`;
    if (pair) return `${pair}[REDACTED]`;
    return `${cookie}: [REDACTED]`;
  });
}

export function redactSecrets<T>(input: T): T {
  if (typeof input === 'string') return redactString(input) as T;
  if (Array.isArray(input)) return input.map(redactSecrets) as T;
  if (input && typeof input === 'object') {
    const entries = Object.entries(input);
    const headerName = entries.find(([key]) => key.toLowerCase() === 'name')?.[1];
    const result = Object.fromEntries(entries.map(([key, value]) => {
      const headerValue = key.toLowerCase() === 'value' && typeof headerName === 'string' && SECRET_KEY.test(headerName);
      return [key, SECRET_KEY.test(key) || headerValue ? '[REDACTED]' : redactSecrets(value)];
    }));
    return result as T;
  }
  return input;
}
