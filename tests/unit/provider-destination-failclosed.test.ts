import { describe, expect, it } from 'vitest';
import { validateProviderDestination } from '../../src/visual/provider-registry.js';

describe('provider destination SSRF fail-closed (review fix)', () => {
  it.each(['https://localhost:8443/v1', 'https://[::1]/v1', 'http://localhost:8080/v1', 'https://127.0.0.2:8443/v1'])(
    'rejects loopback %s for openai_compatible',
    (url) => {
      expect(() => validateProviderDestination('openai_compatible', url)).toThrow();
    },
  );

  it('allows loopback for local provider', () => {
    expect(() => validateProviderDestination('local', 'http://127.0.0.1:11434/v1')).not.toThrow();
    expect(() => validateProviderDestination('local', 'http://localhost:11434/v1')).not.toThrow();
  });

  it('still allows a public https endpoint', () => {
    expect(() => validateProviderDestination('openai_compatible', 'https://api.example.com/v1')).not.toThrow();
  });
});
