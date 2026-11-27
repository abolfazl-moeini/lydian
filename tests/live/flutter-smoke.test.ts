import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { it } from 'vitest';

const exec = promisify(execFile);
const appPath = process.env.LYDIAN_FLUTTER_APP;
const testPath = process.env.LYDIAN_FLUTTER_TEST;

it.skipIf(!appPath || !testPath)('runs the configured Flutter integration smoke test', async () => {
  await exec('flutter', ['test', testPath!], { cwd: appPath, timeout: 10 * 60 * 1000 });
}, 10 * 60 * 1000);
