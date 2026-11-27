# معماری فنی Lydian و اتصال به `asf-v6`

این سند معماری اجرایی سیستم `lydian` را در پنج لایه ماژولار مشخص می‌کند تا بدون ساخت یک فریم‌ورک تست از صفر، تمام پلتفرم‌ها (Web، Mobile Flutter/Native و Desktop Native/Electron) را زیر یک فایل Gherkin واحد تست و دیباگ کند.

## ۱. نمای کلی معماری (۵ لایه)

```text
[ورودی کاربر: صوت فارسی/انگلیسی یا متن]
        │
        ▼  (لایه ۱: Spec Compiler)
whisper.cpp ──► LLM + app-manifest.yaml ──► مدل میانی JSON + تشخیص @low-confidence
                                                  │ (تایید کاربر روی ابهام‌ها)
                                                  ▼
                                        features/*.feature (Gherkin واحد)
                                                  │
        ▼  (لایه ۲: Orchestrator & State Model)   │
Cucumber.js + Serenity/JS (Actors, Shared Context, XState Negative Transitions)
        │
        ├──► [web:*]      Playwright CLI + Chrome DevTools MCP/CLI
        ├──► [mobile:*]   Marionette MCP + Dart/Flutter MCP + Patrol / Agent Device
        ├──► [desktop:*]  xa11y (@crowecawcaw/xa11y) + Peekaboo/LLDB + Midscene (Fallback)
        └──► [api:*]      Playwright APIRequestContext (بررسی Authoritative Backend & Audit)
        │
        ▼  (لایه ۴: Unified Evidence Bundle)
evidence/<run_id>/ (summary.json, telemetry.jsonl, screenshots, network.har, console.log)
        │
        ▼  (لایه ۵: حلقه دیباگ سه‌مرحله‌ای در asf-v6)
Reproduction Agent (اجرا) ──► Investigation Agent (ریشه‌یابی فقط‌خواندنی) ──► Fix Agent (TDD) ──► Re-Test
```

## ۲. نقشه درایورها به تفکیک پلتفرم

| نوع اپلیکیشن | درایور اجرای UI | ابزار دیباگ فنی و شواهد | لایه AI / Replay |
| :--- | :--- | :--- | :--- |
| **Web App** (Admin / Dashboard / SPA) | [Playwright CLI](https://playwright.dev/docs/getting-started-cli) (چند Context مجزا برای نقش‌ها) یا [Vercel `agent-browser`](https://github.com/vercel-labs/agent-browser) | [Chrome DevTools MCP / CLI](https://github.com/ChromeDevTools/chrome-devtools-mcp) (Network Body، Console، Heap Snapshot، Performance) + `APIRequestContext` | [e2e (`e2e-inc/e2e`)](https://github.com/e2e-inc/e2e) (`--strict-cache`) + [Playwright Test Agents](https://playwright.dev/docs/test-agents) |
| **Mobile App (Flutter)** | [Marionette MCP](https://github.com/leancodepl/marionette_mcp) (پروتکل Widget Tree واحد روی Android/iOS/Desktop/Web) + [Patrol 4.0](https://leancode.co/blog/patrol-vs-maestro-flutter-e2e-testing) | [Dart & Flutter MCP Server](https://docs.flutter.dev/ai/get-started) (`get_runtime_errors`، `get_widget_tree`، `hot_reload`) + `MobileBuildMCP` / `ADB` | [Patrol MCP](https://leancode.co/blog/patrol-mcp-release) |
| **Mobile App (Native / React Native)** | [Callstack Agent Device](https://github.com/callstack/agent-device) (Node.js API + CLI + MCP) یا `Appium` در [WebdriverIO](https://webdriver.io/docs/multiremote) | [MobileBuildMCP](https://www.augmentcode.com/mcp/xcodebuild-mcp) (iOS Simulator LLDB) + `ADB / Android Studio` | [e2e (`e2e-inc/e2e`)](https://github.com/e2e-inc/e2e) + خروجی [Maestro](https://github.com/mobile-dev-inc/maestro/blob/main/CHANGELOG.md) YAML |
| **Desktop App (Native: Rust/Slint, macOS, Win, Linux)** | [xa11y (`@crowecawcaw/xa11y`)](https://xa11y.dev/) (کتابخانه Node.js روی Accessibility Tree هر سه OS) + [Peekaboo](https://github.com/openclaw/Peekaboo) (مک) | `Xcode / LLDB` (مک) · `WinDbg / windows-mcp-server` (ویندوز) · لاگ stdout/stderr | [Midscene.js](https://github.com/web-infra-dev/midscene) صرفاً به عنوان Visual Fallback برای بخش‌های Canvas/OpenGL بدون AX Tree |
| **Desktop App (Electron / Tauri)** | سرویس رسمی [WebdriverIO](https://www.qable.io/knowledge-hub/tools/webdriverio) یا `Playwright` روی CDP | `Chrome DevTools` (Renderer) + `Node.js Inspector` (Main Process) + Correlation ID برای IPC | `Playwright` / `agent-browser` |

## ۳. ساختار فایل `app-manifest.yaml`

هر پروژه هدف یک فایل `app-manifest.yaml` در ریشه دارد که هم ورودی کامپایلر **Voice/Text → Gherkin** است و هم تنظیمات درایورها و نقش‌ها را به Runner می‌دهد:

```yaml
project: sample-multiplatform-app
reset_hook: reset-test-state

targets:
  web_portal:
    type: web
    driver: playwright
    debugger: chrome-devtools-mcp
    base_url: "http://localhost:8000"
  desktop_app:
    type: desktop_native
    driver: xa11y
    visual_fallback: midscene
    app_name: "SampleDesktopApp"
  mobile_app:
    type: mobile_flutter
    driver: marionette_mcp
    regression_driver: patrol
    debugger: dart_flutter_mcp
  api:
    type: http
    base_url: "http://localhost:8000/api/v1"

actors:
  applicant:
    role: applicant
    allowed_targets: [web_portal, desktop_app, api]
  reviewer:
    role: reviewer
    allowed_targets: [web_portal, mobile_app, api]
```

## ۴. پروتکل Adapterها و Shared Context

تمام درایورها پشت یک رابط حداقلی (حداکثر ۷ متد، همسو با قوانین کدنویسی `asf-v6`) پیاده می‌شوند:

```ts
export interface TargetAdapter {
  readonly targetId: string;
  startSession(actorId: string, config: SessionConfig): Promise<SessionHandle>;
  navigate(handle: SessionHandle, destination: string): Promise<void>;
  perform(handle: SessionHandle, action: StepAction): Promise<ActionResult>;
  queryState(handle: SessionHandle, query: StateQuery): Promise<unknown>;
  collectEvidence(handle: SessionHandle, stepId: string): Promise<StepEvidence>;
  closeSession(handle: SessionHandle): Promise<void>;
}
```

### ساختار `SharedTestContext`
* `sessions: Map<string, SessionHandle>` — نگاشت `actor:target` به Session زنده (مثلاً `applicant:desktop_app` و `reviewer:mobile_app`).
* `vars: Map<string, string>` — ذخیره مقادیر بین‌گامی مثل `$item_id`، `$session_ref` و `$device_id`.
* `correlationId: string` — تزریق در هدرهای HTTP (`X-E2E-Correlation-ID`) برای ردیابی هم‌زمان درخواست در کلاینت، لاگ سرور و Evidence Bundle.

## ۵. ساختار Evidence Bundle و اتصال به `asf-v6`

هر اجرا یک دایرکتوری خروجی استاندارد تولید می‌کند تا `asf-factory` بتواند در فاز `verify` آن را بخواند و در صورت شکست، به صورت خودکار وارد `gap → build (TDD) → accept → package → verify` شود:

```text
evidence/<run_id>/
├── summary.json          # وضعیت کلی، گام‌های پاس/فیل، شماره خط دقیق .feature و لیست نقص‌ها
├── telemetry.jsonl       # Heartbeat و گذار مراحل برای Watchdog غیرمخرب asf-v6
├── steps/
│   ├── 01-applicant-create-item/
│   │   ├── before.png
│   │   ├── after.png
│   │   ├── network.har
│   │   ├── console.log
│   │   └── assertion.json
│   └── 02-reviewer-approve-item/
│       ├── widget-tree.json
│       ├── runtime-errors.log
│       └── assertion.json
└── investigation.md      # خروجی Investigation Agent (فقط‌خواندنی، پیش از ارسال به Fix Agent)
```

### قواعد کلیدی اتصال به `asf-v6`
* **جداسازی کامل نقش‌ها:** `Reproduction Agent` فقط تست را اجرا و شواهد تولید می‌کند؛ `Investigation Agent` فقط کد و شواهد را می‌خواند؛ `Fix Agent` با TDD اصلاح می‌کند و نتیجه دوباره به `Reproduction Agent` مستقل برمی‌گردد.
* **کنترل هزینه توکن:** در اجراهای روزمره CI، سناریوهای تثبیت‌شده به صورت قطعی (`Playwright` / `Patrol` / `e2e --strict-cache`) اجرا می‌شوند و ایجنت‌های LLM فقط در حالت `Exploratory` یا هنگام شکست تست (`Investigation` / `Healer`) فعال می‌گردند.

## ۶. ضبط دستی وب، فشرده‌سازی شواهد و مدل وضعیت‌های Coverage Gap

بر اساس ممیزی کدسطحی [`session-recorder-chrome-extension`](https://github.com/prooflinedev/session-recorder-chrome-extension) و الگوهای [Proofline Agentic QA](https://proofline.sh/help/qa-environments/)، سه الگوی زیر به معماری `e2e` اضافه می‌شود:

* **تفکیک ضبط دستی از اجرای خودکار (برای جلوگیری از تداخل CDP):**
  * **ضبط دستی کاربر در وب:** فورک سبک‌شده `session-recorder-chrome-extension` (پروفایل ایزوله + Local STT Adapter به `whisper.cpp`) ← ارسال به وب‌هوک محلی ← تولید `scenario.json` و `.feature` با تگ `@low-confidence`.
  * **اجرای خودکار E2E:** تماماً از طریق `Playwright Trace` / `Chrome DevTools MCP` (وب)، `Marionette` / `Patrol` (فلاتر) و `xa11y` (دسکتاپ) بدون دخالت اکستنشن.
* **فشرده‌سازی قطعی شواهد برای LLM:** پیاده‌سازی الگوی **Evidence Trimmer (L0–L3)** و **JSON Shape Summary** (محافظت از رویدادهای خطا، صوت و `linkedRequestId` و فشرده‌سازی آرایه‌های حجیم) + استفاده از [`yek`](https://github.com/prooflinedev/yek) برای ساخت Context Pack هدفمند در مرحله `Investigation Agent`.
* **وضعیت‌های رسمی گزارش در `summary.json` (به جای Pass/Fail ساده):**
  * `passed` · `failed` · `blocked` (نبود پیش‌نیاز/مجوز) · `not_attempted` · `inconclusive` (شواهد ناکافی) · `coverage_gap` (محدودیت فنی ابزار/محیط) · `confirmed_defect` (تنها پس از بازتولید مستقل در یک نشست جدید).

