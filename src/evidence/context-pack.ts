import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';

const exec = promisify(execFile);
export type Executor = (command: string, args: string[]) => Promise<{ stdout: string }>;
export interface ContextPackResult { status: 'passed' | 'coverage_gap'; output?: string; reason?: string; files: string[] }

export function extractSourcePaths(stack: string): string[] {
  const matches = stack.matchAll(/(?:\(|at\s+)?(?:file:\/\/)?((?:\.{0,2}\/|\/|[\w-]+\/)[\w./-]+\.[cm]?[jt]sx?):\d+(?::\d+)?\)?/g);
  return [...new Set([...matches].map((match) => match[1]!))];
}

export async function buildContextPack(stack: string, repo: string, output: string, executor: Executor = (command, args) => exec(command, args)): Promise<ContextPackResult> {
  const repoRoot = resolve(repo);
  const files = extractSourcePaths(stack)
    .map((item) => (isAbsolute(item) ? item : resolve(repoRoot, item)))
    .filter((item) => item.startsWith(repoRoot));
  if (files.length === 0) return { status: 'coverage_gap', reason: 'No source paths found in stack trace', files };
  try {
    const result = await executor('yek', ['--root', repo, ...files]);
    await writeFile(output, result.stdout, { mode: 0o600 });
    return { status: 'passed', output, files };
  } catch (error) {
    return { status: 'coverage_gap', reason: error instanceof Error ? error.message : String(error), files };
  }
}
