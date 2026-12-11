export function resolveExtraHeaders(
  extraHeadersEnv?: Record<string, string>,
  explicitHeaders?: Record<string, string>,
): Record<string, string> {
  const resolved: Record<string, string> = {};
  if (extraHeadersEnv) {
    for (const [headerName, envVar] of Object.entries(extraHeadersEnv)) {
      const value = process.env[envVar];
      if (headerName.trim() && value !== undefined && value !== '') {
        resolved[headerName.trim()] = value;
      }
    }
  }
  if (explicitHeaders) {
    for (const [headerName, value] of Object.entries(explicitHeaders)) {
      if (headerName.trim() && value !== undefined) {
        resolved[headerName.trim()] = value;
      }
    }
  }
  return resolved;
}
