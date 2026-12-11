import { randomUUID } from 'node:crypto';
import { chromium, firefox, webkit, type Browser, type BrowserContext, type Page } from '@playwright/test';
import type { ActionResult, SessionConfig, SessionHandle, StateQuery, StepAction, StepEvidence, TargetAdapter } from '../core/adapter.js';
import { resolveExtraHeaders } from './headers.js';

interface WebSession { context: BrowserContext; page: Page; baseUrl: string; errors: string[]; network: Array<{ url: string; status: number; method: string }> }
interface AdapterOptions {
  targetId?: string;
  baseUrl?: string;
  browserType?: 'chromium' | 'firefox' | 'webkit';
  launchOptions?: { headless?: boolean };
  correlationId?: string;
  ignoreHttpsErrors?: boolean;
  extraHeadersEnv?: Record<string, string>;
  blockExternalOrigins?: boolean;
  allowedOrigins?: string[];
}
export class WebPlaywrightAdapter implements TargetAdapter {
  readonly targetId: string;
  private browser: Browser | undefined;
  private readonly sessions = new Map<string, WebSession>();
  private readonly browserType: 'chromium' | 'firefox' | 'webkit';
  private readonly launchOptions: { headless?: boolean };
  private readonly correlationId: string;
  private readonly baseUrl: string;
  private readonly ignoreHttpsErrors: boolean;
  private readonly extraHeadersEnv: Record<string, string> | undefined;
  private readonly blockExternalOrigins: boolean;
  private readonly allowedOrigins: string[];

  constructor(options: AdapterOptions = {}) {
    this.targetId = options.targetId ?? 'web';
    this.baseUrl = options.baseUrl ?? '';
    this.browserType = options.browserType ?? 'chromium';
    this.launchOptions = options.launchOptions ?? { headless: true };
    this.correlationId = options.correlationId ?? `e2e-${randomUUID()}`;
    this.ignoreHttpsErrors = options.ignoreHttpsErrors ?? false;
    this.extraHeadersEnv = options.extraHeadersEnv;
    this.blockExternalOrigins = options.blockExternalOrigins ?? false;
    this.allowedOrigins = options.allowedOrigins ?? [];
  }

  async startSession(actorId: string, config: SessionConfig): Promise<SessionHandle> {
    if (!this.browser) this.browser = await this.getBrowser().launch(this.launchOptions);
    const baseUrl = String(config.options?.baseUrl ?? this.baseUrl ?? '');
    const optionHeaders =
      config.options?.extraHTTPHeaders && typeof config.options.extraHTTPHeaders === 'object'
        ? (config.options.extraHTTPHeaders as Record<string, string>)
        : undefined;
    const headers = {
      'X-E2E-Correlation-ID': this.correlationId,
      ...resolveExtraHeaders(this.extraHeadersEnv, optionHeaders),
    };
    const ignoreHttps =
      typeof config.options?.ignoreHttpsErrors === 'boolean'
        ? config.options.ignoreHttpsErrors
        : this.ignoreHttpsErrors;
    const storageState = typeof config.options?.storageState === 'string' ? config.options.storageState : undefined;

    const context = await this.browser.newContext({
      extraHTTPHeaders: headers,
      ignoreHTTPSErrors: ignoreHttps,
      ...(storageState ? { storageState } : {}),
    });

    const blockedUrls = new Set<string>();
    const blockExternal =
      typeof config.options?.blockExternalOrigins === 'boolean'
        ? config.options.blockExternalOrigins
        : this.blockExternalOrigins;
    if (blockExternal && baseUrl) {
      const allowed = new Set<string>();
      try { allowed.add(new URL(baseUrl).origin); } catch { /* ignore */ }
      for (const extraOrigin of this.allowedOrigins) {
        try { allowed.add(new URL(extraOrigin).origin); } catch { /* ignore */ }
      }
      await context.route('**/*', (route) => {
        const reqUrl = route.request().url();
        if (reqUrl.startsWith('data:') || reqUrl.startsWith('blob:') || reqUrl.startsWith('about:')) {
          return route.continue();
        }
        try {
          if (allowed.has(new URL(reqUrl).origin)) return route.continue();
          blockedUrls.add(reqUrl);
          return route.abort('blockedbyclient');
        } catch {
          return route.continue();
        }
      });
    }

    const page = await context.newPage();
    const session: WebSession = { context, page, baseUrl, errors: [], network: [] };

    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const locUrl = message.location()?.url ?? '';
      if (blockedUrls.size > 0 && (blockedUrls.has(locUrl) || message.text().includes('ERR_BLOCKED_BY_CLIENT'))) {
        return;
      }
      session.errors.push(message.text());
    });
    page.on('pageerror', (error) => session.errors.push(error.message));
    page.on('response', (response) => session.network.push({ url: response.url(), status: response.status(), method: response.request().method() }));
    const handle = { id: randomUUID(), actorId, targetId: config.targetId, native: session };
    this.sessions.set(handle.id, session);
    return handle;
  }

  async navigate(handle: SessionHandle, destination: string): Promise<void> {
    const session = this.requireSession(handle);
    if (!destination.startsWith('http') && !session.baseUrl) {
      throw new Error(`Base URL is required for relative navigation: ${destination}`);
    }
    await session.page.goto(destination.startsWith('http') ? destination : new URL(destination, session.baseUrl).toString());
  }

  async perform(handle: SessionHandle, action: StepAction): Promise<ActionResult> {
    const page = this.requireSession(handle).page;
    if (action.type === 'click') await page.getByRole('button', { name: String(action.name) }).click({ timeout: 3000 });
    else if (action.type === 'fill') await page.locator(String(action.selector)).fill(String(action.value ?? ''));
    else if (action.type === 'select') await page.locator(String(action.selector)).selectOption(String(action.value ?? ''));
    else if (action.type === 'reload') await page.reload({ waitUntil: 'networkidle' });
    else return { status: 'coverage_gap', value: `Unsupported Playwright action: ${action.type}` };
    return { status: 'passed' };
  }

  async queryState(handle: SessionHandle, query: StateQuery): Promise<unknown> {
    const session = this.requireSession(handle);
    const page = session.page;
    if (query.type === 'url') return page.url();
    if (query.type === 'text') return page.getByText(String(query.text)).innerText();
    if (query.type === 'visible') return page.locator(String(query.selector)).isVisible();
    if (query.type === 'html') return page.locator('body').innerHTML();
    if (query.type === 'geometry') return this.geometry(session, String(query.selector));
    if (query.type === 'hit-test') return this.hitTest(session, String(query.selector));
    if (query.type === 'visual-frame-info') return this.frameInfo(session);
    if (query.type === 'regions') {
      const selectors = Array.isArray(query.selectors) ? query.selectors.map(String) : [];
      const regions = [];
      for (const selector of selectors) regions.push({ selector, ...(await this.geometry(session, selector)) });
      return regions;
    }
    if (query.type === 'api-contains') {
      const targetUrl = String(query.path);
      if (!targetUrl.startsWith('http') && !session.baseUrl) {
        throw new Error(`Base URL is required for relative API query: ${targetUrl}`);
      }
      const response = await page.request.get(targetUrl.startsWith('http') ? targetUrl : new URL(targetUrl, session.baseUrl).toString());
      const text = await response.text();
      return response.ok() && text.includes(String(query.expected));
    }
    throw new Error(`Unsupported state query: ${query.type}`);
  }

  async collectEvidence(handle: SessionHandle, stepId: string): Promise<StepEvidence> {
    const session = this.requireSession(handle);
    let screenshot: Buffer = Buffer.alloc(0);
    if (!session.page.isClosed()) {
      screenshot = await session.page.screenshot().catch(() => Buffer.alloc(0));
    }
    return { stepId, url: session.page.url(), screenshot, console: [...session.errors], network: [...session.network] };
  }

  async closeSession(handle: SessionHandle): Promise<void> {
    const session = this.requireSession(handle);
    try { await session.context.close(); }
    finally {
      this.sessions.delete(handle.id);
      if (this.sessions.size === 0 && this.browser) {
        const browser = this.browser;
        this.browser = undefined;
        await browser.close().catch(() => {});
      }
    }
  }

  /** Typed geometry readout in css px (unclipped, viewport-relative). Raw Page never leaves this class. */
  private async geometry(session: WebSession, selector: string) {
    const found = await session.page.locator(selector).count();
    const viewport = session.page.viewportSize() ?? { width: 0, height: 0 };
    if (found !== 1) return { found: found > 0, rect: null, visible: false, viewport };
    const data = await session.page.locator(selector).evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const style = window.getComputedStyle(element);
      const visible = rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
      return { rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, visible };
    });
    return { found: true, rect: data.rect, visible: data.visible, viewport };
  }

  private async hitTest(session: WebSession, selector: string) {
    const found = await session.page.locator(selector).count();
    if (found !== 1) return { found: false, blocked: true, point: null };
    return session.page.locator(selector).evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const cx = rect.x + rect.width / 2;
      const cy = rect.y + rect.height / 2;
      const top = document.elementFromPoint(cx, cy);
      const blocked = !top || (top !== element && !element.contains(top) && !top.contains(element));
      return { found: true, blocked, point: { x: cx, y: cy } };
    });
  }

  private async frameInfo(session: WebSession) {
    return session.page.evaluate(() => {
      const url = new URL(window.location.href);
      return {
        origin: url.origin,
        path: url.pathname,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        scroll: { x: window.scrollX, y: window.scrollY },
        devicePixelRatio: window.devicePixelRatio,
      };
    });
  }

  /**
   * Limited internal frame capture for the visual pipeline: masks sensitive and
   * unknown-surface (iframe/canvas/video) elements inside Chromium, captures the
   * approved crop at css scale, and verifies frame stability around the shot.
   */
  async captureVisualFrame(
    handle: SessionHandle,
    spec: { crop: { x: number; y: number; width: number; height: number }; sensitiveSelectors?: string[]; unknownSelectors?: string[] },
  ): Promise<{ png: Buffer; before: unknown; after: unknown; sensitiveRects: Array<{ x: number; y: number; width: number; height: number }>; unknownRects: Array<{ x: number; y: number; width: number; height: number }> }> {
    const session = this.requireSession(handle);
    const page = session.page;
    const before = await this.frameInfo(session);
    const unknownSelectors = spec.unknownSelectors?.length ? spec.unknownSelectors : ['iframe', 'canvas', 'video'];
    const rectsOf = async (selectors: string[]) => {
      const regions = await page.evaluate((sels) => {
        const out: Array<{ x: number; y: number; width: number; height: number }> = [];
        for (const sel of sels) {
          for (const element of Array.from(document.querySelectorAll(sel))) {
            const rect = element.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) out.push({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
          }
        }
        return out;
      }, selectors);
      return regions;
    };
    const sensitiveRects = await rectsOf(spec.sensitiveSelectors ?? []);
    const unknownRects = await rectsOf(unknownSelectors);
    const maskHandles = [];
    for (const selector of [...(spec.sensitiveSelectors ?? []), ...unknownSelectors]) {
      const locator = page.locator(selector);
      const count = await locator.count().catch(() => 0);
      for (let i = 0; i < count; i += 1) {
        const item = locator.nth(i);
        if (await item.isVisible().catch(() => false)) maskHandles.push(item);
      }
    }
    const png = await page.screenshot({
      clip: spec.crop, scale: 'css', maskColor: '#ff00ff',
      ...(maskHandles.length ? { mask: maskHandles } : {}),
    });
    const after = await this.frameInfo(session);
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      throw new Error('frame_unstable: page changed during visual capture');
    }
    return { png, before, after, sensitiveRects, unknownRects };
  }

  private requireSession(handle: SessionHandle): WebSession {
    const session = this.sessions.get(handle.id);
    if (!session) throw new Error(`Unknown Playwright session: ${handle.id}`);
    return session;
  }
  private getBrowser() { return { chromium, firefox, webkit }[this.browserType]; }
}
