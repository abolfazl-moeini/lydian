const CATALOG = [
  /^actor ([\w-]+) uses target ([\w-]+)$/i,
  /^[\w-]+ is using web target "[^"]+"$/i,
  /^[\w-]+ creates item "[^"]*" through the UI$/i,
  /^[\w-]+ approves the first item through the UI$/i,
  /^[\w-]+ proves item "[^"]+" after reload at API path "[^"]+" and in [\w-]+ session$/i,
  /^[\w-]+ is denied approval for item "[^"]+" and [\w-]+ still sees it pending$/i,
  /^[\w-]+ proves no blank item was created after reload and in [\w-]+ session$/i,
  /^seed profile "[^"]+" is loaded$/i,
  /^[\w-]+ requests api path "[^"]+" and verifies it contains "[^"]*"$/i,
  /^[\w-]+ sends \d+ concurrent "[A-Z]+" requests to "[^"]+" with body "[^"]*"$/i,
  /^at most 1 concurrent request succeeded with write and invariant "[^"]+" holds$/i,
  /^network faults inject (?:503|timeout|abort) once on "[^"]+" for actor "[^"]+"$/i,
  /^[\w-]+ visual rule "[^"]+" checks "[^"]+" is inside the viewport on "[^"]+"$/i,
  /^[\w-]+ visual rule "[^"]+" checks "[^"]+" is clickable on "[^"]+"$/i,
  /^[\w-]+ visual rule "[^"]+" checks no element "[^"]+" is visible on "[^"]+"$/i,
  /^[\w-]+ visual rule "[^"]+" checks gap between "[^"]+" and "[^"]+" is at least \d+ px on "[^"]+"$/i,
  /^[\w-]+ visual rule "[^"]+" checks overlap of "[^"]+" over "[^"]+" is at most [\d.]+ on "[^"]+"$/i,
  /^[\w-]+ visual rule "[^"]+" checks clutter of "[^"]+" is at most [\d.]+ on "[^"]+"$/i,
  /^[\w-]+ records advisory vision audit rule "[^"]+" for label "[^"]+" on "[^"]+"(?: cropped to "[^"]+")?$/i,
  /^[\w-]+ records advisory vision batch audit rule "[^"]+" on "[^"]+"$/i,
  /^navigate to .+$/i,
  /^click (?:the )?.+$/i,
  /^enter .+ into .+$/i,
  /^verify .+$/i,
];

export function lintSteps(steps: string[]): { unmapped: string[] } {
  return { unmapped: steps.filter((step) => !CATALOG.some((pattern) => pattern.test(step.trim()))) };
}

export interface FeatureLintIssue { code: string; severity: 'error' | 'warning'; line: number; message: string }
export interface FeatureLintResult { issues: FeatureLintIssue[]; ok: boolean }

const NEGATIVE_TAGS = ['@negative', '@unauthorized', '@idempotency'];
const WRITE_RE = /\b(creates?|approves?|submits?|sends?|writes?|posts?|deletes?)\b/i;
const PROOF_RE = /\b(proves?|verify|verifies|assert|invariant|api path|still sees|shows|visible|contains)\b/i;

/**
 * Feature-quality lint over raw .feature source (B4):
 * 1. at least one @negative/@unauthorized/@idempotency scenario per file,
 * 2. no fixed sleeps/waits,
 * 3. write scenarios need a real proof step.
 */
export function lintFeatureSource(source: string, options: { strict?: boolean } = {}): FeatureLintResult {
  const strict = options.strict ?? false;
  const issues: FeatureLintIssue[] = [];
  const lines = source.split(/\r?\n/);
  const scenarios: Array<{ nameLine: number; tags: string[]; steps: Array<{ line: number; text: string }> }> = [];
  let pendingTags: string[] = [];
  let current: (typeof scenarios)[number] | null = null;

  lines.forEach((raw, index) => {
    const line = index + 1;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    if (trimmed.startsWith('@')) {
      pendingTags.push(...trimmed.split(/\s+/));
      return;
    }
    if (/^Scenario( Outline)?:/.test(trimmed)) {
      current = { nameLine: line, tags: pendingTags, steps: [] };
      scenarios.push(current);
      pendingTags = [];
      return;
    }
    if (/^(Given|When|Then|And|But)\b/.test(trimmed) && current) {
      current.steps.push({ line, text: trimmed });
    }
  });

  if (scenarios.length > 0 && !scenarios.some((s) => s.tags.some((tag) => NEGATIVE_TAGS.includes(tag)))) {
    issues.push({
      code: 'missing_negative_scenario',
      severity: strict ? 'error' : 'warning',
      line: scenarios[0]!.nameLine,
      message: `feature needs at least one ${NEGATIVE_TAGS.join(' / ')} scenario`,
    });
  }

  for (const scenario of scenarios) {
    for (const step of scenario.steps) {
      if (/\b(sleep|wait)\b[^"\n]*\b\d+\s*(seconds?|second|ms|s)\b/i.test(step.text) || /\bwaits?\s+\d+/i.test(step.text)) {
        issues.push({ code: 'fixed_sleep', severity: 'error', line: step.line, message: `fixed sleep/wait is forbidden: ${step.text}` });
      }
    }
    const hasWrite = scenario.steps.some((step) => WRITE_RE.test(step.text));
    const hasProof = scenario.steps.some((step) => PROOF_RE.test(step.text));
    if (hasWrite && !hasProof) {
      issues.push({
        code: 'missing_proof_step', severity: 'error', line: scenario.nameLine,
        message: 'write scenario has no proof/assertion step',
      });
    }
  }

  return { issues, ok: !issues.some((issue) => issue.severity === 'error') };
}
