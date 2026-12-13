import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(HERE, '../../package.json'));
const { chromium } = require('@playwright/test');

const outDir = process.env.BENCH_DIR ?? join(HERE, 'fixtures');
await mkdir(outDir, { recursive: true });

let browser;
try {
  browser = await chromium.launch({ headless: true });
} catch {
  browser = await chromium.launch({ headless: true, channel: 'chrome' });
}

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const groundTruth = {};

async function capture(name, html, selectors) {
  await page.setContent(html, { waitUntil: 'networkidle' });
  const boxes = {};
  for (const [key, sel] of Object.entries(selectors)) {
    const box = await page.locator(sel).first().boundingBox();
    if (box) {
      boxes[key] = [
        Math.round(box.x),
        Math.round(box.y),
        Math.round(box.x + box.width),
        Math.round(box.y + box.height),
      ];
    }
  }
  await page.screenshot({ path: join(outDir, `${name}.png`) });
  groundTruth[name] = { viewport: [1280, 720], boxes };
}

// 1. Lydian sandbox-web workflow
await capture(
  '01_sandbox_web',
  `<!doctype html><html><body style="font-family: -apple-system, sans-serif; padding: 32px;">
    <main>
      <h1>Sandbox workflow</h1>
      <div style="margin: 12px 0;">
        <label>Role <select id="role"><option>applicant</option><option>reviewer</option></select></label>
        <button id="login" style="margin-left: 8px; padding: 6px 14px;">Sign in</button>
      </div>
      <div style="margin: 12px 0;">
        <label>Title <input id="title" value="Invoice #402" style="padding: 6px;"></label>
        <button id="create" style="margin-left: 8px; padding: 6px 14px; background:#2563eb; color:#fff; border:none; border-radius:4px;">Create</button>
      </div>
      <section id="items" style="margin:16px 0; padding:12px; background:#f3f4f6; border-radius:6px;">[{"id":"item-1","title":"Invoice #402","status":"pending"}]</section>
      <button id="approve" style="margin:12px 0; padding: 8px 16px; background:#16a34a; color:#fff; border:none; border-radius:4px;">Approve selected</button>
    </main>
  </body></html>`,
  { sign_in_btn: '#login', create_btn: '#create', approve_btn: '#approve' },
);

// 2. Persian RTL checkout form (Primary CTA, Secondary, Disabled, Search, Error)
await capture(
  '02_persian_rtl_form',
  `<!doctype html><html dir="rtl" lang="fa"><body style="margin:0; font-family: Tahoma, Arial, sans-serif; background:#f8fafc; color:#0f172a;">
    <header style="display:flex; align-items:center; justify-content:space-between; padding:16px 32px; background:#fff; border-bottom:1px solid #e2e8f0;">
      <div style="font-weight:bold; font-size:20px;">فروشگاه بیدار</div>
      <input id="search" type="search" placeholder="جستجو در محصولات..." style="width:360px; padding:10px 14px; border:1px solid #cbd5e1; border-radius:8px; font-size:14px;">
      <nav id="nav" style="display:flex; gap:20px; font-size:14px;"><span>صفحه اصلی</span><span>سفارش‌ها</span><span>پشتیبانی</span></nav>
    </header>
    <main style="max-width:560px; margin:48px auto; background:#fff; padding:32px; border-radius:12px; box-shadow:0 2px 12px rgba(0,0,0,0.06);">
      <h2 style="margin-top:0;">تکمیل خرید</h2>
      <div id="error-box" style="background:#fef2f2; border:1px solid #ef4444; color:#b91c1c; padding:12px 16px; border-radius:8px; margin-bottom:20px; font-size:14px;">
        خطا: شماره موبایل وارد شده معتبر نیست.
      </div>
      <label style="display:block; margin-bottom:16px;">شماره موبایل
        <input value="0912000" style="display:block; width:100%; margin-top:6px; padding:10px; border:1px solid #ef4444; border-radius:6px; box-sizing:border-box;">
      </label>
      <div style="display:flex; gap:10px; margin-bottom:24px;">
        <input placeholder="کد تخفیف" style="flex:1; padding:10px; border:1px solid #cbd5e1; border-radius:6px;">
        <button id="disabled-btn" disabled style="padding:10px 18px; background:#e2e8f0; color:#94a3b8; border:none; border-radius:6px; cursor:not-allowed;">اعمال کد تخفیف</button>
      </div>
      <div style="display:flex; gap:12px; justify-content:flex-start;">
        <button id="primary-cta" style="padding:12px 28px; background:#2563eb; color:#fff; border:none; border-radius:8px; font-size:16px; font-weight:bold;">تایید و پرداخت</button>
        <button id="secondary-btn" style="padding:12px 24px; background:#fff; color:#334155; border:1px solid #cbd5e1; border-radius:8px; font-size:15px;">انصراف</button>
      </div>
    </main>
  </body></html>`,
  {
    search_input: '#search',
    error_box: '#error-box',
    disabled_btn: '#disabled-btn',
    primary_cta: '#primary-cta',
    secondary_btn: '#secondary-btn',
  },
);

// 3. UX Overlap / Occlusion bug (floating banner covering Submit Order CTA)
await capture(
  '03_overlap_bug',
  `<!doctype html><html><body style="margin:0; font-family: -apple-system, sans-serif; background:#f8fafc; height:720px; position:relative;">
    <main style="max-width:600px; margin:80px auto; background:#fff; padding:32px; border-radius:12px; border:1px solid #e2e8f0;">
      <h2>Confirm Subscription</h2>
      <p style="color:#475569;">Plan: Pro Monthly ($29/mo). Click below to complete your order.</p>
      <div style="margin-top:340px; display:flex; justify-content:flex-end;">
        <button id="submit-order" style="padding:14px 32px; background:#16a34a; color:#fff; border:none; border-radius:8px; font-size:16px; font-weight:bold;">Submit Order</button>
      </div>
    </main>
    <div id="blocking-banner" style="position:fixed; bottom:110px; right:300px; width:420px; background:#1e293b; color:#fff; padding:20px; border-radius:10px; box-shadow:0 10px 25px rgba(0,0,0,0.3); z-index:99;">
      <strong>Cookie Notice</strong>
      <p style="margin:8px 0 0; font-size:13px; color:#cbd5e1;">We use cookies to personalize content. Please accept to continue.</p>
    </div>
  </body></html>`,
  { submit_order_btn: '#submit-order', blocking_banner: '#blocking-banner' },
);

// 4. Clean English form with NO error message (negative / no-target test)
await capture(
  '04_clean_no_error',
  `<!doctype html><html><body style="margin:0; font-family: -apple-system, sans-serif; background:#f1f5f9;">
    <main style="max-width:480px; margin:100px auto; background:#fff; padding:32px; border-radius:12px; box-shadow:0 2px 10px rgba(0,0,0,0.05);">
      <h2 style="margin-top:0;">Create Account</h2>
      <label style="display:block; margin-bottom:16px;">Email
        <input id="email" type="email" value="alex@example.com" style="display:block; width:100%; margin-top:6px; padding:10px; border:1px solid #cbd5e1; border-radius:6px; box-sizing:border-box;">
      </label>
      <label style="display:block; margin-bottom:24px;">Password
        <input type="password" value="••••••••••" style="display:block; width:100%; margin-top:6px; padding:10px; border:1px solid #cbd5e1; border-radius:6px; box-sizing:border-box;">
      </label>
      <button id="signup" style="width:100%; padding:12px; background:#2563eb; color:#fff; border:none; border-radius:8px; font-size:15px; font-weight:600;">Sign Up</button>
    </main>
  </body></html>`,
  { signup_btn: '#signup', email_input: '#email' },
);

// 5. Dense SaaS dashboard
await capture(
  '05_dense_dashboard',
  `<!doctype html><html><body style="margin:0; font-family: -apple-system, sans-serif; display:flex; height:720px; background:#f8fafc;">
    <aside id="sidebar" style="width:220px; background:#0f172a; color:#e2e8f0; padding:24px 16px;">
      <div style="font-weight:bold; font-size:18px; margin-bottom:24px;">Acme CRM</div>
      <div style="padding:8px 12px; background:#1e293b; border-radius:6px; margin-bottom:6px;">Dashboard</div>
      <div style="padding:8px 12px; margin-bottom:6px;">Invoices</div>
      <div style="padding:8px 12px; margin-bottom:6px;">Customers</div>
      <div style="padding:8px 12px;">Settings</div>
    </aside>
    <div style="flex:1; padding:24px 32px;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:24px;">
        <h2 style="margin:0;">Recent Invoices</h2>
        <div style="display:flex; gap:12px;">
          <input id="filter" placeholder="Search invoices..." style="padding:8px 12px; border:1px solid #cbd5e1; border-radius:6px; width:240px;">
          <button id="export-btn" style="padding:8px 16px; background:#0f172a; color:#fff; border:none; border-radius:6px;">Export CSV</button>
        </div>
      </div>
      <table style="width:100%; background:#fff; border-collapse:collapse; border-radius:8px; overflow:hidden; border:1px solid #e2e8f0;">
        <thead><tr style="background:#f1f5f9; text-align:left;"><th style="padding:12px;">ID</th><th style="padding:12px;">Customer</th><th style="padding:12px;">Amount</th><th style="padding:12px;">Status</th><th style="padding:12px;">Actions</th></tr></thead>
        <tbody>
          <tr style="border-top:1px solid #e2e8f0;"><td style="padding:12px;">#INV-101</td><td style="padding:12px;">Delta Corp</td><td style="padding:12px;">$1,240</td><td style="padding:12px;"><span style="background:#dcfce7; color:#166534; padding:4px 8px; border-radius:12px; font-size:12px;">Paid</span></td><td style="padding:12px;"><button style="padding:4px 10px; margin-right:6px;">Edit</button><button id="delete-row-1" style="padding:4px 10px; background:#dc2626; color:#fff; border:none; border-radius:4px;">Delete</button></td></tr>
          <tr style="border-top:1px solid #e2e8f0;"><td style="padding:12px;">#INV-102</td><td style="padding:12px;">Nova Labs</td><td style="padding:12px;">$890</td><td style="padding:12px;"><span style="background:#fef9c3; color:#854d0e; padding:4px 8px; border-radius:12px; font-size:12px;">Pending</span></td><td style="padding:12px;"><button style="padding:4px 10px; margin-right:6px;">Edit</button><button style="padding:4px 10px; background:#dc2626; color:#fff; border:none; border-radius:4px;">Delete</button></td></tr>
        </tbody>
      </table>
    </div>
  </body></html>`,
  { sidebar: '#sidebar', export_btn: '#export-btn', delete_row_1: '#delete-row-1', filter_input: '#filter' },
);

// 6. Pure Canvas chart (no DOM inside canvas)
await capture(
  '06_canvas_chart',
  `<!doctype html><html><body style="margin:0; display:flex; align-items:center; justify-content:center; height:720px; background:#f8fafc;">
    <canvas id="c" width="900" height="500" style="background:#fff; border:1px solid #cbd5e1; border-radius:12px;"></canvas>
    <script>
      const ctx = document.getElementById('c').getContext('2d');
      ctx.fillStyle = '#0f172a'; ctx.font = 'bold 24px sans-serif';
      ctx.fillText('Monthly Latency (ms)', 40, 50);
      ctx.fillStyle = '#2563eb'; ctx.fillRect(700, 22, 160, 40);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 15px sans-serif'; ctx.fillText('Download PNG', 725, 48);
      const vals = [120, 145, 130, 340, 110, 125];
      const labels = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'];
      vals.forEach((v, i) => {
        const x = 80 + i * 130; const h = v; const y = 430 - h;
        ctx.fillStyle = i === 3 ? '#dc2626' : '#3b82f6';
        ctx.fillRect(x, y, 70, h);
        ctx.fillStyle = '#334155'; ctx.font = '16px sans-serif';
        ctx.fillText(labels[i], x + 20, 460);
      });
    </script>
  </body></html>`,
  { canvas: '#c' },
);
const cBox = groundTruth['06_canvas_chart'].boxes.canvas;
groundTruth['06_canvas_chart'].boxes.canvas_download_btn = [cBox[0] + 700, cBox[1] + 22, cBox[0] + 860, cBox[1] + 62];
groundTruth['06_canvas_chart'].boxes.red_bar_apr = [cBox[0] + 80 + 3 * 130, cBox[1] + 430 - 340, cBox[0] + 80 + 3 * 130 + 70, cBox[1] + 430];

await writeFile(join(outDir, 'ground-truth.json'), JSON.stringify(groundTruth, null, 2));
await browser.close();
console.log('Generated 6 benchmark screenshots + ground-truth.json in:', outDir);
