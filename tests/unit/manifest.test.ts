import { describe, expect, it } from 'vitest';
import { parseManifest } from '../../src/core/manifest.js';

const valid = {
  project: 'sample', reset_hook: 'reset',
  targets: {
    web: { type: 'web', driver: 'playwright', base_url: 'http://localhost' },
    mobile: { type: 'mobile_flutter', driver: 'marionette_mcp' },
    desktop: { type: 'desktop_native', driver: 'xa11y' },
    api: { type: 'http', base_url: 'http://localhost/api' },
  },
  actors: { user: { role: 'user', allowed_targets: ['web', 'api'] } },
};

describe('parseManifest', () => {
  it('accepts all target families and valid actor references', () => {
    expect(parseManifest(valid).project).toBe('sample');
  });
  it('rejects missing reset hooks, unknown targets, and unknown keys', () => {
    expect(() => parseManifest({ ...valid, reset_hook: undefined })).toThrow();
    expect(() => parseManifest({ ...valid, actors: { user: { role: 'user', allowed_targets: ['missing'] } } })).toThrow(/unknown target/i);
    expect(() => parseManifest({ ...valid, unexpected: true })).toThrow();
  });
});
