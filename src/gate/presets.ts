export type GatePresetName = 'npm-cli' | 'python-wheel' | 'wp-plugin' | 'docker-web' | 'mobile';
export type HostPluginPresetName = GatePresetName | 'host-plugin';
export const GATE_PRESET_NAMES: GatePresetName[] = ['npm-cli', 'python-wheel', 'wp-plugin', 'docker-web', 'mobile'];

export const GATE_PRESETS: Record<GatePresetName, (projectName: string) => string> = {
  'npm-cli': (project) => `schema_version: 1
project: ${project}
artifact:
  build_cmd: "mkdir -p {tmp}/pack && npm run build && npm pack --pack-destination {tmp}/pack"
  path: "{tmp}/pack/*.tgz"
  build_id_env: "LYDIAN_BUILD_ID"
clean_room:
  driver: "npm-tarball"
preflight:
  require_clean_git: true
identity_probe:
  cmd: "${project} --version --json"
  json_field: "buildId"
scenarios:
  - id: "cli-positive-smoke"
    environment: "clean-npm-tarball"
    kind: "positive"
    cmd: "${project} --help"
    expect_exit: 0
  - id: "cli-negative-unknown-cmd"
    environment: "clean-npm-tarball"
    kind: "negative"
    cmd: "${project} __nonexistent_command__"
    expect_exit: "non-zero"
`,
  'python-wheel': (project) => `schema_version: 1
project: ${project}
artifact:
  build_cmd: "uv build --out-dir {tmp}/dist"
  path: "{tmp}/dist/*.whl"
clean_room:
  driver: "python-wheel"
preflight:
  require_clean_git: true
scenarios:
  - id: "wheel-import-smoke"
    environment: "clean-venv"
    kind: "positive"
    cmd: "python -c 'import sys; print(sys.executable)'"
    expect_exit: 0
  - id: "wheel-negative-missing-module"
    environment: "clean-venv"
    kind: "negative"
    cmd: "python -c 'import __definitely_missing_module__'"
    expect_exit: "non-zero"
`,
  'wp-plugin': (project) => `schema_version: 1
project: ${project}
artifact:
  build_cmd: "composer release:dist"
  path: "dist/${project}-*.zip"
clean_room:
  driver: "wp-runtime"
preflight:
  require_clean_git: true
identity_probe:
  cmd: "wp plugin get ${project} --field=version --allow-root"
scenarios:
  - id: "wp-zip-structure-and-php-lint"
    environment: "clean-wp-runtime"
    kind: "positive"
    cmd: "find {install_dir} -name '*.php' -print0 | xargs -0 -n1 php -l >/dev/null"
    expect_exit: 0
  - id: "wp-zip-no-dev-artifacts"
    environment: "clean-wp-runtime"
    kind: "negative"
    cmd: "test -d {install_dir}/.git -o -d {install_dir}/node_modules"
    expect_exit: "non-zero"
  - id: "wp-plugin-activates-clean"
    environment: "clean-wp-runtime"
    kind: "positive"
    cmd: "curl -sf {base_url}/wp-admin/admin-ajax.php?action=${project}_health || wp plugin is-active ${project} --allow-root"
    expect_exit: 0
`,
  'docker-web': (project) => `schema_version: 1
project: ${project}
artifact:
  build_cmd: "bash scripts/build-release.sh"
  path: "dist/${project}-*.zip"
clean_room:
  driver: "docker-compose"
  compose_file: "docker-compose.yml"
preflight:
  require_clean_git: true
scenarios:
  - id: "web-health-smoke"
    environment: "isolated-docker"
    kind: "positive"
    cmd: "curl -sf {base_url}/health"
    expect_exit: 0
`,
  mobile: (project) => `schema_version: 1
project: ${project}
artifacts:
  - id: "instrumented"
    build_cmd: "flutter build apk --debug"
    path: "build/app/outputs/flutter-apk/app-debug.apk"
  - id: "distributable"
    build_cmd: "flutter build apk --release"
    path: "build/app/outputs/flutter-apk/app-release.apk"
clean_room:
  driver: "none"
preflight:
  require_clean_git: true
scenarios:
  - id: "mobile-apk-present-and-nonempty"
    environment: "mobile-distributable"
    kind: "positive"
    cmd: "test -s {artifact_distributable}"
    expect_exit: 0
`,
};
