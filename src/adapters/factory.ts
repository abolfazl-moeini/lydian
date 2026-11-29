import type { AppManifest } from '../core/manifest.js';
import type { TargetAdapter } from '../core/adapter.js';
import { AdapterRegistry } from './registry.js';
import { WebPlaywrightAdapter } from './web-playwright.js';
import { UnavailableAdapter } from './unavailable.js';

export function createRegistry(manifest: AppManifest, options: { correlationId: string }): AdapterRegistry {
  const registry = new AdapterRegistry();
  for (const [targetId, target] of Object.entries(manifest.targets)) {
    let adapter: TargetAdapter;
    if (target.type === 'web') {
      adapter = new WebPlaywrightAdapter({ targetId, baseUrl: target.base_url, correlationId: options.correlationId });
    } else {
      adapter = new UnavailableAdapter(targetId, `type ${target.type} has no executable driver in this milestone`);
    }
    registry.register(adapter);
  }
  return registry;
}
