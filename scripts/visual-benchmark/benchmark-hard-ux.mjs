#!/usr/bin/env node
/**
 * Hard UX-Audit Visual Grounding Benchmark (Stronger Models + Deterministic UX Checks)
 * Models:
 *   1. NVIDIA Build (Free): nvidia/nemotron-3.5-super-vl-120b-a12b
 *   2. OpenRouter:          qwen/qwen3-vl-235b-a22b-instruct
 *   3. NVIDIA Build (Base): nvidia/nemotron-3-nano-omni-30b-a3b-reasoning
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const imageArgs = process.argv.slice(2);
if (imageArgs.length === 0) {
  console.error('Usage: OPENROUTER_API_KEY=... NVIDIA_API_KEY=... node scripts/visual-benchmark/benchmark-hard-ux.mjs <img1> <img2> <img3>');
  process.exit(1);
}

const OUT_DIR = join(HERE, 'hard-ux-results');
await mkdir(OUT_DIR, { recursive: true });

// Pure deterministic UX geometry helpers (prototype for Lydian visual-geometry.ts)
function intersectArea(a, b) {
  const x1 = Math.max(a[0], b[0]);
  const y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[2], b[2]);
  const y2 = Math.min(a[3], b[3]);
  return Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
}
function boxArea(a) { return Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1]); }
function computeIoU(a, b) {
  const inter = intersectArea(a, b);
  const union = boxArea(a) + boxArea(b) - inter;
  return union > 0 ? inter / union : 0;
}

const HARD_PROMPTS = [
  {
    match: '04.23.13',
    label: 'WordPress RTL Admin — Clutter & Tiny Close Icon Audit',
    prompt: `You are a strict UX visual grounding engine analyzing a Persian RTL WordPress admin screenshot.
Locate and return normalized bounding boxes [x1, y1, x2, y2] in 0..1000 scale for EVERY item below:
1. banner_1_toc: the top white English "Table of Contents Plus" notice banner
2. banner_2_terawallet: the second white "TeraWallet 1.6.1" notice banner
3. banner_3_rocketcdn: the third white "RocketCDN" notice banner
4. banner_4_wordfence: the fourth pink/red Wordfence firewall error banner
5. dismiss_x_rocketcdn: ONLY the tiny "x" close icon on the far left of the RocketCDN banner
6. elementor_new_page_btn: the blue-outlined "+ ایجاد برگه جدید" button near the bottom-left
Return ONLY valid JSON: {"items":[{"label":"...","found":true,"bbox":[x1,y1,x2,y2]}]}.`,
    audit(items) {
      const banners = items.filter((i) => i.found && i.label.startsWith('banner_') && i.bbox);
      const totalHeightPct = banners.reduce((acc, b) => acc + (b.bbox[3] - b.bbox[1]) / 10, 0);
      return [
        `Banners detected: ${banners.length}/4`,
        `Above-the-fold vertical clutter: ${totalHeightPct.toFixed(1)}% ${totalHeightPct > 40 ? '(UX WARNING: >40%)' : '(OK)'}`,
        `Tiny dismiss X found: ${items.some((i) => i.label === 'dismiss_x_rocketcdn' && i.found) ? 'YES' : 'NO'}`,
      ];
    },
  },
  {
    match: '04.25.50',
    label: 'Mizito Dark RTL — Tiny Icons, Full Bar & Negative Modal Test',
    prompt: `You are a strict UX visual grounding engine analyzing a Persian RTL dark-mode project chat workspace.
Locate and return normalized bounding boxes [x1, y1, x2, y2] in 0..1000 scale for EVERY item below:
1. tiny_send_icon: ONLY the tiny paper-plane send icon at the far bottom-left of the message bar
2. tiny_red_badge_18: ONLY the tiny red "18" notification badge next to "وظایف" in the right sidebar
3. add_task_pill: the small "+ وظیفه" pill button inside the bottom chat bar
4. full_chat_bar: the ENTIRE bottom rounded message input bar container (from send icon on the left to the user avatar on the right)
5. modal_dialog: any popup modal dialog overlaying the center of the screen (if NONE exists, return found:false and bbox:null)
Return ONLY valid JSON: {"items":[{"label":"...","found":true,"bbox":[x1,y1,x2,y2]}]}.`,
    audit(items) {
      const modal = items.find((i) => i.label === 'modal_dialog');
      const bar = items.find((i) => i.label === 'full_chat_bar' && i.found && i.bbox);
      const barWidthPct = bar ? ((bar.bbox[2] - bar.bbox[0]) / 10).toFixed(1) : '0';
      return [
        `Negative test (no modal): ${modal && modal.found === false ? 'PASS (no hallucination)' : 'FAIL (hallucinated modal)'}`,
        `Full chat bar width captured: ${barWidthPct}% ${Number(barWidthPct) > 40 ? '(good full container)' : '(too tight)'}`,
        `Tiny icons found: ${items.filter((i) => i.label.startsWith('tiny_') && i.found).length}/2`,
      ];
    },
  },
  {
    match: '04.25.22',
    label: 'Tavangary RTL — Occlusion/Overlap Detection & Tiny Icons',
    prompt: `You are a strict UX visual grounding engine analyzing a Persian RTL course storefront screenshot.
Locate and return normalized bounding boxes [x1, y1, x2, y2] in 0..1000 scale for EVERY item below:
1. promo_popup: the floating green 40% discount popup widget at the bottom-right corner
2. card_hedaya: the ENTIRE rightmost course card titled "هدایای نگرانی" (from its top image edge to its bottom text edge)
3. tiny_promo_close_x: ONLY the tiny "x" close icon at the top-left corner inside the green promo popup
4. floating_support_fab: the circular green user/support button at the bottom-left corner
5. cart_icon: ONLY the tiny shopping cart icon at the top-left next to the "ورود / ثبت‌نام" button
Return ONLY valid JSON: {"items":[{"label":"...","found":true,"bbox":[x1,y1,x2,y2]}]}.`,
    audit(items) {
      const popup = items.find((i) => i.label === 'promo_popup' && i.found && i.bbox);
      const card = items.find((i) => i.label === 'card_hedaya' && i.found && i.bbox);
      if (!popup || !card) return ['Overlap check: INCOMPLETE (missing popup or card box)'];
      const inter = intersectArea(popup.bbox, card.bbox);
      const iou = computeIoU(popup.bbox, card.bbox);
      const cardCoveredPct = boxArea(card.bbox) > 0 ? (inter / boxArea(card.bbox)) * 100 : 0;
      return [
        `UX Occlusion detected (popup overlaps course card): ${inter > 0 ? `YES (${cardCoveredPct.toFixed(1)}% of card, IoU=${iou.toFixed(3)})` : 'NO'}`,
        `Tiny close X found: ${items.some((i) => i.label === 'tiny_promo_close_x' && i.found) ? 'YES' : 'NO'}`,
        `Tiny cart icon found: ${items.some((i) => i.label === 'cart_icon' && i.found) ? 'YES' : 'NO'}`,
      ];
    },
  },
];

const MODELS = [
  {
    id: 'nemotron3.5-super-120b',
    provider: 'nvidia',
    color: '#16a34a',
    url: 'https://integrate.api.nvidia.com/v1/chat/completions',
    apiKey: process.env.NVIDIA_API_KEY,
    model: process.env.NVIDIA_SUPER_VL_MODEL ?? 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  },
  {
    id: 'qwen3-vl-235b',
    provider: 'openrouter',
    color: '#9333ea',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    apiKey: process.env.OPENROUTER_API_KEY,
    model: process.env.OPENROUTER_QWEN_MODEL ?? 'qwen/qwen3-vl-235b-a22b-instruct',
  },
  {
    id: 'nemotron3-omni-30b',
    provider: 'nvidia',
    color: '#ea580c',
    url: 'https://integrate.api.nvidia.com/v1/chat/completions',
    apiKey: process.env.NVIDIA_API_KEY,
    model: process.env.NVIDIA_NEMOTRON_MODEL ?? 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
  },
];

function mimeFor(file) {
  const ext = extname(file).toLowerCase();
  return ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
}

function normalizeItem(it, idx) {
  const box = it?.bbox ?? it?.bbox_2d;
  const validBox = Array.isArray(box) && box.length === 4 && !box.every((v) => v === 0);
  const found = it?.found === false ? false : validBox;
  return { label: String(it?.label ?? `box_${idx + 1}`), found, bbox: found ? box.map(Number) : null };
}

function extractItems(text) {
  const cleaned = String(text ?? '').replace(/```json|```/g, '').trim();
  const candidates = [];
  const firstObj = cleaned.indexOf('{');
  const firstArr = cleaned.indexOf('[');
  if (firstObj !== -1) candidates.push(cleaned.slice(firstObj, cleaned.lastIndexOf('}') + 1));
  if (firstArr !== -1) candidates.push(cleaned.slice(firstArr, cleaned.lastIndexOf(']') + 1));
  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : null;
      if (list) return list.map(normalizeItem);
    } catch { /* try next */ }
  }
  return [];
}

async function queryModel(cfg, dataUrl, prompt) {
  const t0 = Date.now();
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({
      model: cfg.model,
      temperature: 0,
      max_tokens: 1500,
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: dataUrl } }] }],
    }),
  });
  const elapsedMs = Date.now() - t0;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${JSON.stringify(json).slice(0, 300)}`);
  const text = json.choices?.[0]?.message?.content ?? '';
  return { elapsedMs, usage: json.usage ?? null, rawText: text, items: extractItems(text) };
}

const activeModels = MODELS.filter((m) => Boolean(m.apiKey));
if (activeModels.length === 0) {
  console.error('Set OPENROUTER_API_KEY and/or NVIDIA_API_KEY');
  process.exit(1);
}

const reportData = [];
for (let i = 0; i < imageArgs.length; i++) {
  const filePath = resolve(imageArgs[i]);
  const name = basename(filePath);
  const dataUrl = `data:${mimeFor(filePath)};base64,${(await readFile(filePath)).toString('base64')}`;
  const spec = HARD_PROMPTS.find((p) => name.includes(p.match)) ?? HARD_PROMPTS[i % HARD_PROMPTS.length];

  console.log(`\n=== [${i + 1}/${imageArgs.length}] ${spec.label} ===`);
  const modelResults = [];
  for (const cfg of activeModels) {
    try {
      const out = await queryModel(cfg, dataUrl, spec.prompt);
      const checks = spec.audit(out.items);
      console.log(`  [OK] ${cfg.id} -> ${out.items.length} items in ${out.elapsedMs} ms`);
      for (const line of checks) console.log(`       • ${line}`);
      modelResults.push({ ...cfg, apiKey: undefined, ok: true, checks, ...out });
    } catch (err) {
      console.error(`  [ERR] ${cfg.id} -> ${err.message}`);
      modelResults.push({ ...cfg, apiKey: undefined, ok: false, error: err.message, items: [], checks: [] });
    }
  }
  reportData.push({ name, label: spec.label, dataUrl, modelResults });
}

await writeFile(
  join(OUT_DIR, 'results.json'),
  JSON.stringify(reportData.map((entry) => { const rest = { ...entry }; delete rest.dataUrl; return rest; }), null, 2),
);

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Hard UX-Audit Visual Grounding Benchmark</title>
<style>
  body { font-family: -apple-system, sans-serif; background: #0f172a; color: #e2e8f0; margin: 24px; }
  .card { background: #1e293b; border-radius: 12px; padding: 20px; margin-bottom: 32px; }
  .stage { position: relative; display: inline-block; width: 100%; max-width: 1200px; }
  .stage img { width: 100%; display: block; border-radius: 8px; }
  .stage svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 12px; margin: 12px 0; }
  .box { background: #0f172a; border-left: 4px solid; padding: 12px; border-radius: 8px; font-size: 13px; }
  pre { background: #0f172a; padding: 12px; border-radius: 8px; overflow: auto; font-size: 12px; max-height: 220px; }
</style></head><body>
<h1>Hard UX-Audit Benchmark (Nemotron 3.5 Super 120B vs Qwen3-VL 235B vs Nemotron 3 Nano Omni)</h1>
${reportData.map((r) => `
  <div class="card">
    <h2>${esc(r.label)} — <code>${esc(r.name)}</code></h2>
    <div class="grid">
      ${r.modelResults.map((m) => `
        <div class="box" style="border-color:${m.color}">
          <strong>${esc(m.id)}</strong> (${m.ok ? `${m.elapsedMs} ms` : 'ERROR'})
          <ul>${(m.checks ?? []).map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
        </div>`).join('')}
    </div>
    <div class="stage">
      <img src="${r.dataUrl}" />
      <svg viewBox="0 0 1000 1000" preserveAspectRatio="none">
        ${r.modelResults.flatMap((m) =>
          (m.items ?? []).filter((it) => it.found && Array.isArray(it.bbox)).map((it) => {
            const [x1, y1, x2, y2] = it.bbox;
            return `<rect x="${x1}" y="${y1}" width="${Math.max(1, x2 - x1)}" height="${Math.max(1, y2 - y1)}" fill="none" stroke="${m.color}" stroke-width="2.5" />
                    <text x="${x1 + 3}" y="${Math.max(13, y1 + 13)}" fill="${m.color}" font-size="13" font-weight="bold">${esc(m.id.split('-')[0])}: ${esc(it.label)}</text>`;
          }),
        ).join('')}
      </svg>
    </div>
    ${r.modelResults.map((m) => `<details><summary>${esc(m.id)} raw output</summary><pre>${esc(m.ok ? m.rawText : m.error)}</pre></details>`).join('')}
  </div>
`).join('')}
</body></html>`;

const reportPath = join(OUT_DIR, 'hard-ux-report.html');
await writeFile(reportPath, html);
console.log(`\nHard UX audit report ready: ${reportPath}`);
console.log(`Run: open ${reportPath}`);
