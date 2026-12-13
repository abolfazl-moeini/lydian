import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { redactSecrets } from './redact.js';
import { parseVisualAudit, type VisualAudit } from '../visual/rules.js';

// Offline, self-contained evidence report (U5.1). SVG overlays are drawn only
// from numerically validated bboxes; every text node is HTML-escaped and the
// whole payload passes redactSecrets. No external fonts/scripts/images.

export function escapeHtml(value: unknown): string {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export interface HtmlReportInput {
  summary?: Record<string, unknown>;
  audits: VisualAudit[];
  /** stepId -> data URL (already masked) or null */
  maskedImages?: Record<string, string | null>;
  auditStepIds?: string[];
}

const KIND_LABEL: Record<string, string> = {
  clipping: 'Clipping',
  occlusion: 'Occlusion',
  'modal-absence': 'Modal absence',
  gap: 'Gap',
  overlap: 'Overlap',
  clutter: 'Clutter',
  'vision-locate': 'Vision locate',
  'primary-cta-hierarchy': 'Primary CTA hierarchy',
  'tiny-target': 'Tiny target',
  'failure-diagnosis': 'Failure diagnosis',
};

function overlaySvg(audit: VisualAudit): string {
  const rects = audit.findings
    .filter((finding) => finding.bbox)
    .map((finding) => {
      const [x1, y1, x2, y2] = finding.bbox as unknown as [number, number, number, number];
      const color = finding.outcome === 'failed' ? '#c62828' : finding.outcome === 'advisory' ? '#ef6c00' : '#2e7d32';
      return `<rect x="${x1}" y="${y1}" width="${x2 - x1}" height="${y2 - y1}" fill="none" stroke="${color}" stroke-width="3"><title>${escapeHtml(finding.reason_code)}</title></rect>`;
    })
    .join('');
  return `<svg viewBox="0 0 1000 1000" width="100%" preserveAspectRatio="none" role="img" aria-label="finding boxes">${rects}</svg>`;
}

export function renderEvidenceHtmlReport(input: HtmlReportInput): string {
  const summary = redactSecrets(input.summary ?? {}) as Record<string, unknown>;
  const status = escapeHtml(summary.status ?? 'unknown');
  const runId = escapeHtml(summary.run_id ?? '');
  const auditsHtml = input.audits.map((value, index) => {
    const audit = parseVisualAudit(redactSecrets(value));
    const findings = audit.findings.map((finding) => {
      const threshold = finding.threshold !== undefined ? ` / ${finding.threshold}${finding.unit ? ` ${escapeHtml(finding.unit)}` : ''}` : '';
      return `<li><strong>${escapeHtml(KIND_LABEL[finding.kind] ?? finding.kind)}</strong> ${escapeHtml(finding.reason_code)} — ${escapeHtml(finding.metric)}: ${finding.value}${threshold} <em>(${escapeHtml(finding.outcome)})</em></li>`;
    }).join('');
    const stepId = input.auditStepIds?.[index] ?? `${audit.actor}-visual`;
    const image = input.maskedImages?.[stepId];
    const visual = image && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(image)
      ? `<div class="capture"><img alt="masked capture" src="${image}">${overlaySvg(audit)}</div>`
      : overlaySvg(audit);
    return `<section><h2>${escapeHtml(audit.rule_id)} <small>${escapeHtml(audit.source)} · ${escapeHtml(audit.level)}</small></h2>${visual}<ul>${findings}</ul></section>`;
  }).join('\n');
  const summaryText = escapeHtml(JSON.stringify(summary, null, 2));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>Lydian evidence ${runId}</title><style>body{font-family:system-ui,sans-serif;margin:2rem;color:#111}section{border-top:1px solid #ccc;padding:1rem 0}.capture{position:relative;width:fit-content;max-width:100%}.capture img{display:block;max-width:100%}.capture svg{position:absolute;inset:0;height:100%}svg:empty{display:none}pre{background:#f5f5f5;padding:1rem;overflow:auto}.status-passed{color:#2e7d32}.status-failed{color:#c62828}</style></head><body><h1>Lydian evidence ${runId}</h1><p class="status-${escapeHtml(String(summary.status ?? 'unknown'))}">Status: ${status}</p>${auditsHtml || '<p>No visual audits recorded.</p>'}<details><summary>summary.json</summary><pre>${summaryText}</pre></details></body></html>\n`;
}

export async function renderEvidenceHtmlReportFromDir(runDir: string): Promise<string> {
  let summary: Record<string, unknown> = {};
  try {
    summary = JSON.parse(await readFile(join(runDir, 'summary.json'), 'utf8')) as Record<string, unknown>;
  } catch { /* missing summary renders as unknown */ }
  const audits: VisualAudit[] = [];
  const maskedImages: Record<string, string | null> = {};
  const stepsDir = join(runDir, 'steps');
  const auditStepIds: string[] = [];
  let stepIds: string[] = [];
  try {
    stepIds = (await readdir(stepsDir, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch { /* no steps recorded */ }
  for (const stepId of stepIds.sort()) {
    try {
      const raw = JSON.parse(await readFile(join(stepsDir, stepId, 'visual-audit.json'), 'utf8')) as unknown;
      audits.push(parseVisualAudit(raw));
      auditStepIds.push(stepId);
    } catch { continue; }
    try {
      const png = await readFile(join(stepsDir, stepId, 'visual-masked.png'));
      if (png.byteLength <= 2 * 1024 * 1024 && png.byteLength > 0) {
        maskedImages[stepId] = `data:image/png;base64,${png.toString('base64')}`;
      }
    } catch { /* no masked image for this step */ }
  }
  return renderEvidenceHtmlReport({ summary, audits, maskedImages, auditStepIds });
}
