export interface PatrolStep { type: 'tap' | 'enterText' | 'native-dialog'; text?: string; value?: string; action?: 'allow' | 'deny' }
export interface PatrolScenario { name: string; steps: PatrolStep[] }
function quote(value: string): string { return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`; }

export function emitPatrolTest(scenario: PatrolScenario): string {
  const lines = scenario.steps.map((step) => {
    if (step.type === 'tap') return `    await $(${quote(step.text ?? '')}).tap();`;
    if (step.type === 'enterText') return `    await $(${quote(step.text ?? '')}).enterText(${quote(step.value ?? '')});`;
    if (step.type === 'native-dialog') return `    await $.native.selectCoarseLocation(${step.action === 'deny' ? 'false' : 'true'});`;
    throw new Error(`Unsupported Patrol step: ${step.type}`);
  });
  return `import 'package:patrol/patrol.dart';\n\nvoid main() {\n  patrolTest(${quote(scenario.name)}, ($) async {\n${lines.join('\n')}\n  });\n}\n`;
}
