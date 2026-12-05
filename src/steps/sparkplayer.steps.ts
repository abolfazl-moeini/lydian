import { Given, Then, When, setDefaultTimeout } from '@cucumber/cucumber';
import { expect, type Page, type Response } from '@playwright/test';
import { interpolate } from '../core/context.js';
import { BlockedError, CoverageGapError, OfficialStatusError } from '../core/errors.js';
import { LydianWorld } from './world.js';

setDefaultTimeout(60_000);

const TARGET = 'web_portal';
const TIMEOUT = 30_000;
const RESET_TOKEN = process.env.E2E_RESET_TOKEN ?? 'e2e-webapp-reset-token-2026';
const STUDENT_PHONE = process.env.E2E_CUSTOMER_PHONE ?? '09120000003';
const INSTRUCTOR_EMAIL = process.env.E2E_INSTRUCTOR_EMAIL ?? 'instructor@spotplayer.test';
const INSTRUCTOR_PASSWORD = process.env.E2E_INSTRUCTOR_PASSWORD ?? 'InstructorPass123!';
const ADMIN_EMAIL = process.env.E2E_SUPERADMIN_EMAIL ?? 'superadmin@spotplayer.test';
const ADMIN_PASSWORD = process.env.E2E_SUPERADMIN_PASSWORD ?? 'SuperAdminPass123!';
const ACTIVE_KEY = 'SPOT-WEB-ACTIVE-0001';
const API_KEY_PATTERN = /^spk_live_[a-f0-9]{48}$/;

interface ResetPayload {
  success: boolean;
  data: { courses: { course_1_id: number; course_2_id: number }; device_activation_id: string | null };
}
interface OtpPayload { data: { code: string } }

const pageErrors = new WeakMap<LydianWorld, Map<string, string[]>>();

function baseUrl(world: LydianWorld): string {
  const target = world.manifestTarget(TARGET);
  if (target.type !== 'web') throw new CoverageGapError(`${TARGET} is not a web target`);
  return target.base_url.replace(/\/+$/, '');
}

function errorLog(world: LydianWorld): Map<string, string[]> {
  let log = pageErrors.get(world);
  if (!log) {
    log = new Map<string, string[]>();
    pageErrors.set(world, log);
  }
  return log;
}

async function ensureSession(world: LydianWorld, actor: string): Promise<void> {
  const key = `${actor}:${TARGET}`;
  if (world.handles.has(key)) return;
  world.requireActor(actor, TARGET);
  const handle = await world.adapter(TARGET).startSession(actor, { targetId: TARGET, options: { baseUrl: baseUrl(world) } });
  world.context.setSession(actor, TARGET, handle);
  world.actorTargets.set(actor, TARGET);
  world.handles.set(key, handle.id);
  const page = (handle.native as { page?: Page } | undefined)?.page;
  if (!page) throw new CoverageGapError(`No Playwright page for ${key}`);
  const errors = errorLog(world).get(key) ?? [];
  page.on('pageerror', (error) => { errors.push(error.message); });
  errorLog(world).set(key, errors);
}

function pageFor(world: LydianWorld, actor: string): Page {
  const handle = world.session(actor, world.activeTarget(actor));
  const page = (handle.native as { page?: Page } | undefined)?.page;
  if (!page) throw new CoverageGapError(`No Playwright page for actor ${actor}`);
  return page;
}

async function loginStudent(world: LydianWorld, actor: string): Promise<void> {
  await ensureSession(world, actor);
  const page = pageFor(world, actor);
  await page.goto(`${baseUrl(world)}/login`, { waitUntil: 'domcontentloaded' });
  await page.locator('#phone').fill(STUDENT_PHONE);
  await page.locator('#btn-send-otp').click();
  await expect(page.locator('#step-otp')).toBeVisible({ timeout: TIMEOUT });
  const response = await fetch(new URL('/api/v1/testing/webapp-e2e/otp-code', baseUrl(world)), {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-E2E-Reset-Token': RESET_TOKEN },
    body: JSON.stringify({ phone: STUDENT_PHONE }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!response.ok) throw new OfficialStatusError('blocked', `OTP endpoint failed: HTTP ${response.status}`);
  const payload = await response.json() as OtpPayload;
  await page.locator('#code').fill(payload.data.code);
  await page.locator('#btn-verify-otp').click();
  await page.waitForURL(/\/dashboard(?:\?.*)?$/, { timeout: TIMEOUT, waitUntil: 'domcontentloaded' });
}

async function loginPanel(world: LydianWorld, actor: string): Promise<void> {
  await ensureSession(world, actor);
  const page = pageFor(world, actor);
  const isAdmin = actor === 'admin';
  await page.goto(`${baseUrl(world)}${isAdmin ? '/admin/login' : '/instructor/login'}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => Boolean((window as unknown as { Livewire?: unknown }).Livewire),
    { timeout: TIMEOUT },
  );
  await page.locator('input[type="email"]').first().fill(isAdmin ? ADMIN_EMAIL : INSTRUCTOR_EMAIL);
  await page.locator('input[type="password"]').first().fill(isAdmin ? ADMIN_PASSWORD : INSTRUCTOR_PASSWORD);
  await Promise.all([
    page.waitForURL(isAdmin ? /\/admin(?:\/|$)/ : /\/instructor(?:\/|$)/, { timeout: TIMEOUT, waitUntil: 'domcontentloaded' }),
    page.locator('button[type="submit"]').first().click(),
  ]);
  await expect(page.locator('.fi-layout, .fi-main-ctn').first()).toBeVisible({ timeout: TIMEOUT });
}

async function signIn(world: LydianWorld, actor: string): Promise<void> {
  if (actor === 'student') await loginStudent(world, actor);
  else if (actor === 'instructor' || actor === 'admin') await loginPanel(world, actor);
  else throw new BlockedError(`Unknown SparkPlayer actor: ${actor}`);
}

Given('the SparkPlayer E2E backend is reset', async function (this: LydianWorld) {
  await this.step(async () => {
    const response = await fetch(new URL('/api/v1/testing/webapp-e2e/reset', baseUrl(this)), {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-E2E-Reset-Token': RESET_TOKEN },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!response.ok) throw new OfficialStatusError('blocked', `E2E reset failed: HTTP ${response.status}`);
    const payload = await response.json() as ResetPayload;
    if (payload.success !== true) throw new OfficialStatusError('blocked', 'E2E reset payload was not successful');
    this.context.setVar('course1Id', String(payload.data.courses.course_1_id));
    this.context.setVar('course2Id', String(payload.data.courses.course_2_id));
    this.context.setVar('deviceId', payload.data.device_activation_id ?? '');
    this.context.setVar('activeKey', ACTIVE_KEY);
  });
});

Given('{word} has a SparkPlayer web session', async function (this: LydianWorld, actor: string) {
  await this.step(() => ensureSession(this, actor));
});

Given('{word} is signed in to SparkPlayer', async function (this: LydianWorld, actor: string) {
  await this.step(() => signIn(this, actor));
});

When('{word} logs in via OTP', async function (this: LydianWorld, actor: string) {
  await this.step(() => loginStudent(this, actor));
});

When('{word} logs in to the panel', async function (this: LydianWorld, actor: string) {
  await this.step(() => loginPanel(this, actor));
});

When('{word} opens {string}', async function (this: LydianWorld, actor: string, rawPath: string) {
  await this.step(async () => {
    const path = interpolate(rawPath, this.context.vars);
    const response = await pageFor(this, actor).goto(new URL(path, baseUrl(this)).toString(), { waitUntil: 'domcontentloaded' });
    if (!response?.ok()) throw new OfficialStatusError('failed', `GET ${path} returned ${response?.status() ?? 'no response'}`);
  });
});

When('{word} reloads the page', async function (this: LydianWorld, actor: string) {
  await this.step(async () => {
    await pageFor(this, actor).reload({ waitUntil: 'domcontentloaded', timeout: TIMEOUT });
  });
});

Then('{word} sees {string}', async function (this: LydianWorld, actor: string, rawText: string) {
  await this.step(async () => {
    const text = interpolate(rawText, this.context.vars);
    await expect(pageFor(this, actor).getByText(text, { exact: false }).first()).toBeVisible({ timeout: TIMEOUT });
  });
});

Then('{word} does not see {string}', async function (this: LydianWorld, actor: string, rawText: string) {
  await this.step(async () => {
    const text = interpolate(rawText, this.context.vars);
    await expect(pageFor(this, actor).getByText(text, { exact: false })).toHaveCount(0);
  });
});

Then('{word} sees the {string} layout', async function (this: LydianWorld, actor: string, rawDirection: string) {
  await this.step(async () => {
    const direction = rawDirection.replace(/^"|"$/g, '').toLowerCase();
    const page = pageFor(this, actor);
    if (direction === 'rtl') {
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      await expect(page.locator('html')).toHaveAttribute('lang', 'fa');
      const metrics = await page.evaluate(() => ({
        direction: getComputedStyle(document.body).direction,
        noOverflow: document.documentElement.scrollWidth <= window.innerWidth + 2,
      }));
      if (metrics.direction !== 'rtl' || !metrics.noOverflow) {
        throw new OfficialStatusError('failed', `RTL layout check failed: ${JSON.stringify(metrics)}`);
      }
    } else if (direction === 'ltr') {
      await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    } else {
      throw new CoverageGapError(`Unsupported layout direction: ${direction}`);
    }
  });
});

When('{word} switches the locale to {string}', async function (this: LydianWorld, actor: string, locale: string) {
  await this.step(async () => {
    if (locale !== 'fa' && locale !== 'en') throw new CoverageGapError(`Unsupported locale: ${locale}`);
    const page = pageFor(this, actor);
    const button = page.locator(`form[action="/locale"] input[name="locale"][value="${locale}"] ~ button[type="submit"]`);
    await expect(button).toBeVisible({ timeout: TIMEOUT });
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: TIMEOUT }), button.click()]);
  });
});

Then('{word} sees all platform download cards', async function (this: LydianWorld, actor: string) {
  await this.step(async () => {
    const page = pageFor(this, actor);
    await expect(page.getByRole('heading', { level: 1, name: 'مرکز دانلود اسپارک پلیر' })).toBeVisible({ timeout: TIMEOUT });
    for (const name of ['Windows (64-bit)', 'macOS (Apple Silicon & Intel)', 'Linux (Ubuntu / Fedora)', 'Android (گوشی و تبلت)']) {
      await expect(page.getByRole('heading', { name })).toBeVisible({ timeout: TIMEOUT });
    }
  });
});

Then('{word} verifies every download link is real', async function (this: LydianWorld, actor: string) {
  await this.step(async () => {
    const page = pageFor(this, actor);
    const links = page.locator('a', { hasText: /SparkPlayer-1\.0\.0|spark-player-1\.0\.0/ });
    const count = await links.count();
    if (count < 4) throw new OfficialStatusError('failed', `Expected at least 4 download links, found ${count}`);
    for (let index = 0; index < count; index += 1) {
      const href = await links.nth(index).getAttribute('href');
      if (!href || href === '#') throw new OfficialStatusError('failed', `Download link ${index + 1} has a placeholder target`);
    }
  });
});

Given('the external download host serves a deterministic file', async function (this: LydianWorld) {
  await this.step(async () => {
    // Stub only the third-party release CDN; the SparkPlayer page itself stays real.
    await pageFor(this, 'student').route('**/releases/1.0.0/**', (route) => route.fulfill({
      status: 200,
      contentType: 'application/octet-stream',
      body: 'sparkplayer-e2e-fixture',
    }));
  });
});

When('{word} follows the {string} download link', async function (this: LydianWorld, actor: string, filename: string) {
  await this.step(async () => {
    const page = pageFor(this, actor);
    const link = page.locator('a', { hasText: filename });
    await expect(link).toBeVisible({ timeout: TIMEOUT });
    const responsePromise = page.waitForResponse((response) => response.url().includes(filename), { timeout: TIMEOUT });
    await link.click();
    const response = await responsePromise;
    this.context.setVar('downloadStatus', String(response.status()));
    this.context.setVar('downloadBodySize', String((await response.body()).byteLength));
  });
});

When('the download endpoint is forced to return 503', async function (this: LydianWorld) {
  await this.step(async () => {
    // Fault injection: verify the real page keeps working when a download fails.
    await pageFor(this, 'student').route('**/SparkPlayer-1.0.0-Setup.exe*', (route) =>
      route.fulfill({ status: 503, contentType: 'text/plain', body: 'simulated download outage' }));
  });
});

Then('the download responds with HTTP {int}', async function (this: LydianWorld, expected: number) {
  await this.step(async () => {
    if (this.context.vars.get('downloadStatus') !== String(expected)) {
      throw new OfficialStatusError('failed', `Expected HTTP ${expected}, got ${this.context.vars.get('downloadStatus') ?? 'none'}`);
    }
    if (Number(this.context.vars.get('downloadBodySize') ?? '0') <= 0) {
      throw new OfficialStatusError('failed', 'Download response had an empty body');
    }
  });
});

Then('{word} still sees the download portal without a page crash', async function (this: LydianWorld, actor: string) {
  await this.step(async () => {
    const page = pageFor(this, actor);
    if (page.isClosed()) throw new OfficialStatusError('failed', 'Download page crashed and closed');
    await expect(page.getByRole('heading', { level: 1, name: 'مرکز دانلود اسپارک پلیر' })).toBeVisible({ timeout: TIMEOUT });
    await expect(page.getByText('v1.0.0', { exact: true }).first()).toBeVisible({ timeout: TIMEOUT });
  });
});

Then('the browser has no uncaught page errors', async function (this: LydianWorld) {
  await this.step(async () => {
    const target = this.activeTarget('student');
    const errors = errorLog(this).get(`student:${target}`) ?? [];
    if (errors.length > 0) throw new OfficialStatusError('failed', `Uncaught page errors: ${errors.join(' | ')}`);
  });
});

Then('{word} sees the masked license key', async function (this: LydianWorld, actor: string) {
  await this.step(async () => {
    const page = pageFor(this, actor);
    const key = (await page.locator('code').first().innerText()).trim();
    if (!key.includes('****') || !key.includes('SPOT-') || key.includes(ACTIVE_KEY)) {
      throw new OfficialStatusError('failed', `Invalid masked license key: ${key}`);
    }
    await expect(page.getByRole('button', { name: 'نمایش کلید' })).toBeVisible({ timeout: TIMEOUT });
  });
});

When('{word} reveals the license key', async function (this: LydianWorld, actor: string) {
  await this.step(async () => {
    const page = pageFor(this, actor);
    await page.getByRole('button', { name: 'نمایش کلید' }).click();
    await expect(page.getByRole('button', { name: 'کپی کلید لایسنس' })).toBeVisible({ timeout: TIMEOUT });
  });
});

Then('{word} sees the revealed license key', async function (this: LydianWorld, actor: string) {
  await this.step(async () => {
    const page = pageFor(this, actor);
    await expect(page.locator('code').first()).toHaveText(ACTIVE_KEY);
    await expect(page.locator('a[href^="courseplayer://activate?key="]')).toHaveAttribute('href', `courseplayer://activate?key=${ACTIVE_KEY}`);
  });
});

When('{word} revokes the device {string}', async function (this: LydianWorld, actor: string, name: string) {
  await this.step(async () => {
    const page = pageFor(this, actor);
    const row = page.locator('li').filter({ hasText: name });
    await expect(row).toBeVisible({ timeout: TIMEOUT });
    page.once('dialog', (dialog) => { void dialog.accept(); });
    await row.getByRole('button', { name: 'حذف دستگاه' }).click();
    await expect(page.getByText('دستگاه با موفقیت غیرفعال شد.')).toBeVisible({ timeout: TIMEOUT });
  });
});

When('{word} creates an API key {string} with scope {string}', async function (this: LydianWorld, actor: string, name: string, scope: string) {
  await this.step(async () => {
    const page = pageFor(this, actor);
    const form = page.locator('#name').locator('xpath=ancestor::form[1]');
    await form.locator('#name').fill(name);
    await form.locator(`input[type="checkbox"][value="${scope}"]`).check();
    await form.getByRole('button', { name: 'ایجاد کلید' }).click();
    await expect(page.getByText('مهم: کلید API خود را ذخیره کنید')).toBeVisible({ timeout: TIMEOUT });
    const plainKey = (await page.locator('.font-mono.bg-gray-900 span').first().innerText()).trim();
    if (!API_KEY_PATTERN.test(plainKey)) throw new OfficialStatusError('failed', `Invalid one-time API key: ${plainKey}`);
    this.context.setVar('apiKeyName', name);
  });
});

Then('{word} sees the one-time API key', async function (this: LydianWorld, actor: string) {
  await this.step(async () => {
    const page = pageFor(this, actor);
    const plainKey = (await page.locator('.font-mono.bg-gray-900 span').first().innerText()).trim();
    if (!API_KEY_PATTERN.test(plainKey)) throw new OfficialStatusError('failed', 'One-time API key is missing');
    await expect(page.locator('tbody tr', { hasText: this.context.vars.get('apiKeyName') ?? '' })).toBeVisible({ timeout: TIMEOUT });
  });
});

When('{word} revokes the API key {string}', async function (this: LydianWorld, actor: string, name: string) {
  await this.step(async () => {
    const page = pageFor(this, actor);
    const row = page.locator('tbody tr', { hasText: name });
    page.once('dialog', (dialog) => { void dialog.accept(); });
    await row.getByRole('button', { name: 'ابطال' }).click();
    await expect(page.getByText('کلید API با موفقیت ابطال شد.')).toBeVisible({ timeout: TIMEOUT });
  });
});

When('{word} creates a course {string}', async function (this: LydianWorld, actor: string, title: string) {
  await this.step(async () => {
    const page = pageFor(this, actor);
    await page.goto(`${baseUrl(this)}/instructor/instructor-courses/create`, { waitUntil: 'domcontentloaded' });
    await page.locator('input[id$="title"]').first().fill(title);
    await page.locator('input[id$="slug"]').first().fill(`e2e-course-${Date.now()}`);
    await page.locator('button[type="submit"]').filter({ hasText: /Create|ایجاد/ }).first().click();
    await page.waitForURL(/\/instructor\/instructor-courses(?:\/\d+\/edit)?(?:\?.*)?$/, { timeout: TIMEOUT, waitUntil: 'domcontentloaded' });
    const match = page.url().match(/\/instructor\/instructor-courses\/(\d+)\/edit/);
    if (match?.[1]) this.context.setVar('createdCourseId', match[1]);
    this.context.setVar('createdCourseTitle', title);
    await page.goto(`${baseUrl(this)}/instructor/instructor-courses`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByText(title, { exact: false }).first()).toBeVisible({ timeout: TIMEOUT });
  });
});

When('{word} cannot open {string}', async function (this: LydianWorld, actor: string, rawPath: string) {
  await this.step(async () => {
    const path = interpolate(rawPath, this.context.vars);
    const page = pageFor(this, actor);
    const response = await page.goto(new URL(path, baseUrl(this)).toString(), { waitUntil: 'domcontentloaded' });
    const status = response?.status() ?? 0;
    if (!([403, 404].includes(status) || /\/login(?:\?.*)?$/.test(page.url()))) {
      throw new OfficialStatusError('failed', `Expected 403/404/login redirect for ${path}, got ${status}`);
    }
    this.proofsRun += 1;
  });
});

When('{word} adds a section {string} to the current course', async function (this: LydianWorld, actor: string, sectionTitle: string) {
  await this.step(async () => {
    const page = pageFor(this, actor);
    const courseId = this.context.vars.get('createdCourseId');
    const courseTitle = this.context.vars.get('createdCourseTitle') ?? '';
    if (courseId) {
      await page.goto(`${baseUrl(this)}/instructor/instructor-courses/${courseId}/edit`, { waitUntil: 'domcontentloaded' });
    } else if (!page.url().includes('/edit')) {
      await page.locator('table tbody tr', { hasText: courseTitle }).first().getByRole('link', { name: /Edit|ویرایش/ }).first().click();
      await page.waitForURL(/\/instructor\/instructor-courses\/\d+\/edit/, { timeout: TIMEOUT });
    }
    const sectionsTab = page.getByRole('tab', { name: 'سرفصل‌ها' });
    if ((await sectionsTab.count()) > 0) await sectionsTab.click();
    const tabPanel = page.getByRole('tabpanel', { name: 'سرفصل‌ها' }).first();
    await tabPanel.scrollIntoViewIfNeeded();
    await tabPanel.locator('table').first().waitFor({ state: 'visible', timeout: TIMEOUT });
    await tabPanel.getByRole('button', { name: /New|Create|ایجاد|ساخت/ }).first().click();
    const modal = page.locator('.fi-modal-window:visible, [role="dialog"]:visible').last();
    await expect(modal).toBeVisible({ timeout: TIMEOUT });
    await modal.locator('input[type="text"]').first().fill(sectionTitle);
    await modal.locator('button[type="submit"]').first().click();
    await expect(tabPanel.getByText(sectionTitle, { exact: false }).first()).toBeVisible({ timeout: TIMEOUT });
  });
});

Then('{word} sees the audit log listing', async function (this: LydianWorld, actor: string) {
  await this.step(async () => {
    const page = pageFor(this, actor);
    await expect(page.locator('table')).toBeVisible({ timeout: TIMEOUT });
    await expect(page.getByRole('link', { name: /New|Create|ایجاد/ })).toHaveCount(0);
    this.proofsRun += 1;
  });
});

Then('{word} proves {string} after reload at {string} and {word} sees {string}', async function (
  this: LydianWorld,
  actor: string,
  primaryTextArg: string,
  apiPathArg: string,
  otherActor: string,
  otherTextArg: string,
) {
  await this.step(async () => {
    const primary = pageFor(this, actor);
    const secondary = pageFor(this, otherActor);
    const primaryText = interpolate(primaryTextArg, this.context.vars);
    const apiPath = interpolate(apiPathArg, this.context.vars);
    const otherText = interpolate(otherTextArg, this.context.vars);

    const freshNetwork: Array<{ url: string; status: number }> = [];
    const freshErrors: string[] = [];
    const onResponse = (response: Response): void => { freshNetwork.push({ url: response.url(), status: response.status() }); };
    const onPageError = (error: Error): void => { freshErrors.push(error.message); };
    primary.on('response', onResponse);
    primary.on('pageerror', onPageError);
    try {
      await primary.reload({ waitUntil: 'domcontentloaded', timeout: TIMEOUT });
    } finally {
      primary.off('response', onResponse);
      primary.off('pageerror', onPageError);
    }
    const uiAfterReload = await primary.getByText(primaryText, { exact: false }).first().isVisible();
    const networkClean = freshNetwork.every((entry) => entry.status < 500) && freshErrors.length === 0;

    const apiResponse = await primary.request.get(new URL(apiPath, baseUrl(this)).toString());
    const apiMatches = apiResponse.ok() && (await apiResponse.text()).includes(primaryText);

    await secondary.reload({ waitUntil: 'domcontentloaded', timeout: TIMEOUT });
    const crossSessionMatches = await secondary.getByText(otherText, { exact: false }).first().isVisible();

    const result = this.proofGate.verify({ uiAfterReload, networkClean, apiMatches, crossSessionMatches }, 'spec');
    this.assertions.push({ actor, stepId: 'sparkplayer-four-layer-proof', layers: result.layers });
    if (!result.passed) throw new OfficialStatusError('failed', `Four-layer proof failed: ${result.failedLayers.join(', ')}`);
    this.proofsRun += 1;
  });
});
