import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface BuildInfo {
  name: string;
  version: string;
  buildId: string;
}

export function getBuildInfo(): BuildInfo {
  const here = dirname(fileURLToPath(import.meta.url));
  const rootCandidates = [join(here, '../..'), join(here, '../../..')];
  let name = 'lydian';
  let version = '0.1.0';
  let buildId = process.env.LYDIAN_BUILD_ID || '';

  for (const root of rootCandidates) {
    const pkgPath = join(root, 'package.json');
    if (existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { name?: string; version?: string };
        if (pkg.name) name = pkg.name;
        if (pkg.version) version = pkg.version;
      } catch {
        // Ignore malformed package.json
      }
      const metaPath = join(root, 'dist', 'build-meta.json');
      if (!buildId && existsSync(metaPath)) {
        try {
          const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as { buildId?: string };
          if (meta.buildId) buildId = meta.buildId;
        } catch {
          // Ignore malformed build-meta.json
        }
      }
      break;
    }
  }

  return { name, version, buildId: buildId || `${version}-dev` };
}
