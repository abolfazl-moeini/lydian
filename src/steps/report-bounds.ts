const MAX_REPORT_ERRORS = 50;
const MAX_ERROR_LEN = 500;
const MAX_REPORT_ROUTES = 32;
const MAX_ROUTE_LEN = 2048;

/** Deduplicate and truncate runtime errors to stay within AsfReportV1Schema limits. */
export function boundReportErrors(rawErrors: readonly string[]): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const item of rawErrors) {
    const clipped = item.length > MAX_ERROR_LEN ? `${item.slice(0, MAX_ERROR_LEN - 3)}...` : item;
    if (!seen.has(clipped)) {
      seen.add(clipped);
      unique.push(clipped);
      if (unique.length >= MAX_REPORT_ERRORS) break;
    }
  }
  return unique;
}

/** Deduplicate and cap visited route paths to satisfy AsfReportV1Schema limits. Never fabricates routes: empty stays empty. */
export function boundReportRoutes(visited: ReadonlySet<string>): string[] {
  const routes: string[] = [];
  for (const route of visited) {
    if (!route.startsWith('/')) continue;
    routes.push(route.length > MAX_ROUTE_LEN ? route.slice(0, MAX_ROUTE_LEN) : route);
    if (routes.length >= MAX_REPORT_ROUTES) break;
  }
  return routes;
}
