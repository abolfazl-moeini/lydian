const CATALOG = [
  /^actor ([\w-]+) uses target ([\w-]+)$/i,
  /^[\w-]+ is using web target "[^"]+"$/i,
  /^[\w-]+ creates item "[^"]*" through the UI$/i,
  /^[\w-]+ approves the first item through the UI$/i,
  /^[\w-]+ proves item "[^"]+" after reload at API path "[^"]+" and in [\w-]+ session$/i,
  /^[\w-]+ is denied approval for item "[^"]+" and [\w-]+ still sees it pending$/i,
  /^[\w-]+ proves no blank item was created after reload and in [\w-]+ session$/i,
  /^navigate to .+$/i,
  /^click (?:the )?.+$/i,
  /^enter .+ into .+$/i,
  /^verify .+$/i,
];

export function lintSteps(steps: string[]): { unmapped: string[] } {
  return { unmapped: steps.filter((step) => !CATALOG.some((pattern) => pattern.test(step.trim()))) };
}
