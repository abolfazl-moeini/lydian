import { describe, expect, it } from 'vitest';
import { parseCliArgs } from '../../src/cli/index.js';

describe('parseCliArgs', () => {
  it('returns help for --help', () => {
    expect(parseCliArgs(['--help'])).toMatchObject({ help: expect.stringContaining('lydian') });
  });

  it('returns exit code 2 for an unknown command', () => {
    expect(parseCliArgs(['unknown'])).toMatchObject({ exitCode: 2 });
  });
});
