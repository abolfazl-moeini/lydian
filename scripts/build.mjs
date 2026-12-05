import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));

let gitSha = 'nogit';
try {
  gitSha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: rootDir }).toString('utf8').trim() || 'nogit';
} catch {
  // Ignore when git is unavailable
}

const cliHash = createHash('sha256')
  .update(readFileSync(join(rootDir, 'src/cli/index.ts')))
  .digest('hex')
  .slice(0, 8);
const buildId = process.env.LYDIAN_BUILD_ID || `${pkg.version}-${gitSha}-${cliHash}`;

const tscBin = join(rootDir, 'node_modules', '.bin', 'tsc');
execFileSync(tscBin, ['-p', 'tsconfig.build.json'], { cwd: rootDir, stdio: 'inherit' });

const cliEntry = join(rootDir, 'dist', 'bin', 'lydian.js');
if (existsSync(cliEntry)) {
  chmodSync(cliEntry, 0o755);
}

writeFileSync(join(rootDir, 'dist', 'build-meta.json'), `${JSON.stringify({ buildId }, null, 2)}\n`, 'utf8');
execFileSync('npm', ['run', 'build:recorder'], { cwd: rootDir, stdio: 'inherit' });
console.error(`[lydian:build] Built dist/ (${buildId}) and recorder-extension/dist/`);
