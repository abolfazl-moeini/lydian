import { randomUUID } from 'node:crypto';
import { chromium, firefox, webkit, type Browser, type BrowserContext, type Page } from '@playwright/test';
import type { ActionResult, SessionConfig, SessionHandle, StateQuery, StepAction, StepEvidence, TargetAdapter } from '../core/adapter.js';

interface WebSession { context: BrowserContext; page: Page; baseUrl: string; errors: string[]; network: Array<{ url: string; status: number; method: string }> }
interface AdapterOptions { targetId?: string; baseUrl?: string; browserType?: 'chromium' | 'firefox' | 'webkit'; launchOptions?: { headless?: boolean }; correlationId?: string }
export class WebPlaywrightAdapter implements TargetAdapter {
  readonly targetId: string;
  private browser: Browser | undefined;
  private readonly sessions = new Map<string, WebSession>();
  private readonly browserType: 'chromium' | 'firefox' | 'webkit';
  private readonly launchOptions: { headless?: boolean };
  private readonly correlationId: string;
  private readonly baseUrl: string;

  constructor(options: AdapterOptions = {}) {
    this.targetId = options.targetId ?? 'web';
    this.baseUrl = options.baseUrl ?? '';
    this.browserType = options.browserType ?? 'chromium';
    this.launchOptions = options.launchOptions ?? { headless: true };
    this.correlationId = options.correlationId ?? `e2e-${randomUUID()}`;
  }

  async startSession(actorId: string, config: SessionConfig): Promise<SessionHandle> {
    if (!this.browser) this.browser = await this.getBrowser().launch(this.launchOptions);
    const context = await this.browser.newContext({ extraHTTPHeaders: { 'X-E2E-Correlation-ID': this.correlationId } });
    const page = await context.newPage();
    const baseUrl = String(config.options?.baseUrl ?? this.baseUrl ?? '');
    const session: WebSession = { context, page, baseUrl, errors: [], network: [] };
    page.on('console', (message) => { if (message.type() === 'error') session.errors.push(message.text()); });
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

  private requireSession(handle: SessionHandle): WebSession {
    const session = this.sessions.get(handle.id);
    if (!session) throw new Error(`Unknown Playwright session: ${handle.id}`);
    return session;
  }
  private getBrowser() { return { chromium, firefox, webkit }[this.browserType]; }
}
