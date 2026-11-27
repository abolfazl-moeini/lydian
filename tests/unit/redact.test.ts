import { describe, expect, it } from 'vitest';
import { redactSecrets, redactString } from '../../src/evidence/redact.js';

describe('redactSecrets', () => {
  it('redacts credentials in text, nested objects, and HAR-like headers', () => {
    expect(redactString('Authorization: Bearer abc123')).not.toContain('abc123');
    const safe = redactSecrets({ api_key: 'secret', nested: { password: 'p' }, headers: [{ name: 'Cookie', value: 'sid=abc' }] });
    expect(JSON.stringify(safe)).not.toMatch(/secret|sid=abc|"p"/);
    expect(safe).toMatchObject({ api_key: '[REDACTED]', nested: { password: '[REDACTED]' } });
  });
});
