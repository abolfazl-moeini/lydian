#!/usr/bin/env node
/**
 * 3-Model Cloud Visual Grounding Benchmark (Zero dependencies, Node 20+)
 * Models:
 *   1. OpenRouter: perceptron/perceptron-mk1.5  (env: OPENROUTER_API_KEY)
 *   2. NVIDIA Build: Cosmos3-Nano-Reasoner      (env: NVIDIA_API_KEY, NVIDIA_COSMOS_MODEL)
 *   3. NVIDIA Build: Nemotron 3 Nano Omni       (env: NVIDIA_API_KEY, NVIDIA_NEMOTRON_MODEL)
 *
 * Usage:
 *   OPENROUTER_API_KEY=... NVIDIA_API_KEY=... \
 *     node /tmp/lydian-visual-bench/benchmark-cloud-vision.mjs \
 *     "/path/to/Screenshot 2026-12-11 at 04.23.13.jpg" \
 *     "/path/to/Screenshot 2026-12-11 at 04.25.50.jpg" \
 *     "/path/to/Screenshot 2026-12-11 at 04.25.22.jpg"
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const imageArgs = process.argv.slice(2);
if (imageArgs.length === 0) {
  console.error('Usage: OPENROUTER_API_KEY=... NVIDIA_API_KEY=... node scripts/visual-benchmark/benchmark-cloud-vision.mjs <img1> <img2> <img3>');
  process.exit(1);
}

const OUT_DIR = join(HERE, 'cloud-results');
await mkdir(OUT_DIR, { recursive: true });

// Tailored UX prompts per screenshot (matched by filename fragment or index)
const PROMPT_SETS = [
  {
    match: '04.23.13',
    label: 'WordPress RTL Admin Dashboard',
    prompt: `Analyze this Persian RTL WordPress admin screenshot.
Locate and return normalized bounding boxes [x1, y1, x2, y2] in 0..1000 scale for:
1. primary_cta: the blue "الان صفحات را اضافه کنید" button inside the RocketCDN banner
2. error_banner: the red Wordfence firewall error banner
3. rtl_sidebar: the dark right-hand navigation sidebar
4. broken_english_banner: the top English "Table of Contents Plus" notice banner
Return ONLY valid JSON: {"items":[{"label":"...","found":true,"bbox":[x1,y1,x2,y2]}]}.`,
  },
  {
    match: '04.25.50',
    label: 'Mizito Dark RTL Workspace',
    prompt: `Analyze this Persian RTL dark-mode project chat workspace screenshot.
Locate and return normalized bounding boxes [x1, y1, x2, y2] in 0..1000 scale for:
1. search_input: the top-left search input box ("جستجو")
2. online_meeting_btn: the green "جلسه آنلاین" button
3. chat_input: the bottom message input bar ("پیام خود را بگذارید...")
4. error_banner: any red error alert banner (if none exists, set found:false and bbox:null)
Return ONLY valid JSON: {"items":[{"label":"...","found":true,"bbox":[x1,y1,x2,y2]}]}.`,
  },
  {
    match: '04.25.22',
    label: 'Tavangary RTL Storefront',
    prompt: `Analyze this Persian RTL e-commerce course storefront screenshot.
Locate and return normalized bounding boxes [x1, y1, x2, y2] in 0..1000 scale for:
1. login_cta: the top-left green "ورود / ثبت‌نام" button
2. promo_popup: the floating green 40% discount popup widget at the bottom-right
3. promo_cta: the white "مشاهده پیشنهادها" button inside that bottom-right popup
4. course_card_cta: one green "تهیه درس" button
Return ONLY valid JSON: {"items":[{"label":"...","found":true,"bbox":[x1,y1,x2,y2]}]}.`,
  },
];

const MODELS = [
  {
    id: 'nemotron3-omni',
    provider: 'nvidia',
    color: '#ea580c',
    url: 'https://integrate.api.nvidia.com/v1/chat/completions',
    apiKey: process.env.NVIDIA_API_KEY,
    model: process.env.NVIDIA_NEMOTRON_MODEL ?? 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
  },
  {
    id: 'nemotron3.5-super-vl',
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
    id: 'perceptron-mk1.5',
    provider: 'openrouter',
    color: '#2563eb',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    apiKey: process.env.OPENROUTER_API_KEY,
    model: process.env.OPENROUTER_MODEL ?? 'perceptron/perceptron-mk1.5',
  },
];

function mimeFor(file) {
  const ext = extname(file).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

function normalizeItem(it, idx) {
  const box = it?.bbox ?? it?.bbox_2d;
  const validBox = Array.isArray(box) && box.length === 4 && !box.every((v) => v === 0);
  const found = it?.found === false ? false : validBox;
  return { label: String(it?.label ?? `box_${idx + 1}`), found, bbox: found ? box.map(Number) : null };
}

function extractItems(text) {
  const cleaned = String(text ?? '').replace(/```json|```/g, '').trim();
  const firstArr = cleaned.indexOf('[');
  const firstObj = cleaned.indexOf('{');
  const candidates = [];
  if (firstObj !== -1) candidates.push(cleaned.slice(firstObj, cleaned.lastIndexOf('}') + 1));
  if (firstArr !== -1) candidates.push(cleaned.slice(firstArr, cleaned.lastIndexOf(']') + 1));
  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : null;
      if (list) return list.map(normalizeItem);
    } catch { /* try next */ }
  }
  const items = [];
  const re = /\[\s*(\d{1,4})\s*,\s*(\d{1,4})\s*,\s*(\d{1,4})\s*,\s*(\d{1,4})\s*\]/g;
  let m; let i = 1;
  while ((m = re.exec(cleaned)) !== null) {
    const box = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    if (!box.every((v) => v === 0)) items.push({ label: `box_${i++}`, found: true, bbox: box });
  }
  return items;
}

async function queryModel(cfg, dataUrl, prompt) {
  const t0 = Date.now();
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify({
      model: cfg.model,
      temperature: 0,
      max_tokens: 1024,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: dataUrl } },
          ],
        },
      ],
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
  console.error('Error: set at least OPENROUTER_API_KEY or NVIDIA_API_KEY in your environment.');
  process.exit(1);
}

const reportData = [];

for (let i = 0; i < imageArgs.length; i++) {
  const filePath = resolve(imageArgs[i]);
  const name = basename(filePath);
  const bytes = await readFile(filePath);
  const dataUrl = `data:${mimeFor(filePath)};base64,${bytes.toString('base64')}`;
  const spec = PROMPT_SETS.find((p) => name.includes(p.match)) ?? PROMPT_SETS[i % PROMPT_SETS.length];

  console.log(`\n=== [${i + 1}/${imageArgs.length}] ${spec.label} (${name}) ===`);
  const modelResults = [];

  for (const cfg of activeModels) {
    try {
      const out = await queryModel(cfg, dataUrl, spec.prompt);
      console.log(`  [OK] ${cfg.id} (${cfg.model}) -> ${out.items.length} boxes in ${out.elapsedMs} ms`);
      modelResults.push({ ...cfg, apiKey: undefined, ok: true, ...out });
    } catch (err) {
      console.error(`  [ERR] ${cfg.id} (${cfg.model}) -> ${err.message}`);
      modelResults.push({ ...cfg, apiKey: undefined, ok: false, error: err.message, items: [] });
    }
  }
  reportData.push({ name, label: spec.label, dataUrl, modelResults });
}

await writeFile(
  join(OUT_DIR, 'results.json'),
  JSON.stringify(reportData.map((entry) => { const rest = { ...entry }; delete rest.dataUrl; return rest; }), null, 2),
);

// Build self-contained visual overlay HTML report
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Cloud Visual Grounding Benchmark</title>
<style>
  body { font-family: -apple-system, sans-serif; background: #0f172a; color: #e2e8f0; margin: 24px; }
  .card { background: #1e293b; border-radius: 12px; padding: 20px; margin-bottom: 32px; }
  .stage { position: relative; display: inline-block; width: 100%; max-width: 1200px; }
  .stage img { width: 100%; display: block; border-radius: 8px; }
  .stage svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .legend { display: flex; gap: 16px; margin: 12px 0; flex-wrap: wrap; }
  .pill { padding: 4px 10px; border-radius: 999px; font-size: 13px; font-weight: 600; color: #fff; }
  pre { background: #0f172a; padding: 12px; border-radius: 8px; overflow: auto; font-size: 12px; max-height: 220px; }
</style></head><body>
<h1>Cloud Visual Grounding Benchmark (3 Real Persian/RTL Screenshots)</h1>
${reportData.map((r) => `
  <div class="card">
    <h2>${esc(r.label)} — <code>${esc(r.name)}</code></h2>
    <div class="legend">
      ${r.modelResults.map((m) => `<span class="pill" style="background:${m.color}">${esc(m.id)} (${m.ok ? `${m.items.length} boxes · ${m.elapsedMs}ms` : 'ERR'})</span>`).join('')}
    </div>
    <div class="stage">
      <img src="${r.dataUrl}" />
      <svg viewBox="0 0 1000 1000" preserveAspectRatio="none">
        ${r.modelResults.flatMap((m) =>
          (m.items ?? []).filter((it) => it.found !== false && Array.isArray(it.bbox) && it.bbox.length === 4).map((it) => {
            const [x1, y1, x2, y2] = it.bbox;
            return `<rect x="${x1}" y="${y1}" width="${Math.max(1, x2 - x1)}" height="${Math.max(1, y2 - y1)}" fill="none" stroke="${m.color}" stroke-width="3" />
                    <text x="${x1 + 4}" y="${Math.max(14, y1 + 14)}" fill="${m.color}" font-size="14" font-weight="bold">${esc(m.id)}: ${esc(it.label)}</text>`;
          }),
        ).join('')}
      </svg>
    </div>
    ${r.modelResults.map((m) => `<details><summary>${esc(m.id)} raw output (${m.ok ? `${m.elapsedMs}ms` : 'error'})</summary><pre>${esc(m.ok ? m.rawText : m.error)}</pre></details>`).join('')}
  </div>
`).join('')}
</body></html>`;

const reportPath = join(OUT_DIR, 'cloud-report.html');
await writeFile(reportPath, html);
console.log(`\nVisual comparison report ready: ${reportPath}`);
console.log(`Run: open ${reportPath}`);
