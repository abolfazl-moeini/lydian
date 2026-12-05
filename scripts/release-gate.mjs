import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));

function run(cmd, args, cwd, env = process.env) {
  return execFileSync(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] }).toString('utf8').trim();
}

function sha256(filePath) {
  return `sha256:${createHash('sha256').update(readFileSync(filePath)).digest('hex')}`;
}

async function main() {
  let revision = 'nogit';
  try {
    revision = run('git', ['rev-parse', '--short', 'HEAD'], rootDir) || 'nogit';
  } catch {
    // Ignore when git is unavailable
  }

  const expectedBuildId = process.env.LYDIAN_BUILD_ID ?? `${pkg.version}-${revision}-${Date.now().toString(36)}`;
  const buildEnv = { ...process.env, LYDIAN_BUILD_ID: expectedBuildId };

  console.error(`[lydian:release:gate] Building lydian once (LYDIAN_BUILD_ID=${expectedBuildId})...`);
  run('npm', ['run', 'build'], rootDir, buildEnv);

  const tmpRoot = join(tmpdir(), `lydian-gate-${Date.now()}`);
  const packDir = join(tmpRoot, 'pack');
  const installDir = join(tmpRoot, 'install');
  mkdirSync(packDir, { recursive: true });
  mkdirSync(installDir, { recursive: true });

  const reportOut = join(rootDir, 'release-gate.json');
  try {
    const tgzName = run('npm', ['pack', '--pack-destination', packDir], rootDir, buildEnv)
      .split(/\r?\n/)
      .filter(Boolean)
      .pop();
    const tarballPath = join(packDir, tgzName);
    const artifactDigest = sha256(tarballPath);

    console.error(`[lydian:release:gate] Installing ${tgzName} (${artifactDigest}) outside checkout...`);
    run('npm', ['install', '--no-save', '--ignore-scripts', tarballPath], installDir);

    const lydianBin = join(installDir, 'node_modules', '.bin', 'lydian');
    const versionInfo = JSON.parse(run(lydianBin, ['--version', '--json'], installDir));
    if (versionInfo.buildId !== expectedBuildId) {
      throw new Error(`Installed lydian buildId "${versionInfo.buildId}" !== expected "${expectedBuildId}"`);
    }

    // Verify MV3 recorder extension bundle is present in the installed package
    const recorderManifest = join(installDir, 'node_modules', 'lydian', 'recorder-extension', 'manifest.json');
    const recorderBg = join(installDir, 'node_modules', 'lydian', 'recorder-extension', 'dist', 'background.js');
    if (!existsSync(recorderManifest) || !existsSync(recorderBg)) {
      throw new Error('Packaged tarball is missing recorder-extension/manifest.json or recorder-extension/dist/background.js');
    }

    const doctorJson = JSON.parse(run(lydianBin, ['doctor', '--strict', '--json'], installDir));
    if (doctorJson.exitCode !== 0 || doctorJson.buildId !== expectedBuildId) {
      throw new Error(`lydian doctor --strict failed: ${JSON.stringify(doctorJson)}`);
    }

    // Evaluate release-gate contract using the installed lydian gate CLI itself
    const reqFile = join(tmpRoot, 'required.json');
    const resFile = join(tmpRoot, 'results.json');
    writeFileSync(
      reqFile,
      JSON.stringify({
        release_candidate: {
          project: 'lydian',
          revision,
          artifact_digest: artifactDigest,
          expected_build_id: expectedBuildId,
        },
        required_scenarios: [
          { id: 'tarball-cli-and-doctor-strict', environment: 'clean-temp-install' },
          { id: 'recorder-mv3-bundle-present', environment: 'clean-temp-install' },
        ],
      }),
    );
    writeFileSync(
      resFile,
      JSON.stringify({
        scenario_results: [
          {
            id: 'tarball-cli-and-doctor-strict',
            environment: 'clean-temp-install',
            artifact_digest: artifactDigest,
            running_build_id: versionInfo.buildId,
            status: 'passed',
            evidence: tarballPath,
          },
          {
            id: 'recorder-mv3-bundle-present',
            environment: 'clean-temp-install',
            artifact_digest: artifactDigest,
            running_build_id: versionInfo.buildId,
            status: 'passed',
            evidence: recorderBg,
          },
        ],
      }),
    );

    const decisionText = run(lydianBin, ['gate', '--required', reqFile, '--results', resFile, '--out', reportOut], installDir);
    console.error(`[lydian:release:gate] APPROVED:\n${decisionText}`);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`[lydian:release:gate] FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
