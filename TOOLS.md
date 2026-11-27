# فهرست ابزارهای Open-Source مورد نیاز سیستم E2E

این سند به زبان ساده مشخص می‌کند برای هر لایه از سیستم چه ابزاری نصب شود، کارش چیست و چه محدودیتی دارد تا هر ایجنت کدنویسی بدون سردرگمی از آن استفاده کند.

## ۱. هسته اجرای Gherkin (مشترک بین همه پلتفرم‌ها)

* **[Cucumber.js + Serenity/JS](https://github.com/serenity-js/serenity-js):** فایل `.feature` را می‌خواند و چند کاربر هم‌زمان (`Actor`) را در یک سناریو مدیریت می‌کند. نکته: اسم Actor به تنهایی Session جدا نمی‌سازد؛ هر Actor باید از طریق Adapter خودش Session مجزا بگیرد.
* **[WebdriverIO v10](https://webdriver.io/docs/multiremote):** اجرای هم‌زمان چند مرورگر و دستگاه (`MultiRemote`) + سرویس Electron و Tauri. برای دسکتاپ Native ویندوز ضعیف است (آنجا از `xa11y` استفاده کن).
* **[XState](https://stately.ai/docs/model-based-testing):** تعریف وضعیت‌های مجاز و غیرمجاز در لایه تست برای بررسی مسیرهای منفی.

## ۲. ابزارهای وب (Web App)

* **[Playwright CLI](https://playwright.dev/docs/getting-started-cli):** ابزار اصلی اجرای وب با چند `BrowserContext` هم‌زمان، Trace Viewer و `APIRequestContext`. در اجرای عادی همیشه از CLI قطعی استفاده کن تا توکن نسوزد.
* **[Chrome DevTools MCP / CLI](https://github.com/ChromeDevTools/chrome-devtools-mcp):** دیباگ عمیق مرورگر شامل بدنه Request/Response شبکه، Console، CSS، Logpoints و Heap Snapshot (فقط روی Chrome).
* **[Vercel `agent-browser`](https://github.com/vercel-labs/agent-browser):** CLI سبک Rust با لیست فشرده المان‌ها (`@e1`) و خروجی HAR؛ مکمل سبک برای تعامل سریع AI و Electron.
* **[Playwright Test Agents](https://playwright.dev/docs/test-agents):** سه ایجنت رسمی (`planner`، `generator`، `healer`) برای طراحی و ترمیم خودکار تست وب؛ `healer` را فقط هنگام شکست تست در CI صدا بزن (چون مصرف توکن MCP حدود ۴ برابر CLI است).

## ۳. ابزارهای موبایل و Flutter

* **[Dart & Flutter MCP Server](https://docs.flutter.dev/ai/get-started):** ابزار رسمی فلاتر برای خواندن `get_runtime_errors`، `get_widget_tree` و `hot_reload` روی Android، iOS، Desktop و Web.
* **[Marionette MCP](https://github.com/leancodepl/marionette_mcp):** تعامل زنده AI با ویجت‌های فلاتر با یک پروتکل واحد روی موبایل و دسکتاپ فلاتر (مخصوص مرحله توسعه و تست زنده).
* **[Patrol 4.0 + Patrol MCP](https://leancode.co/blog/patrol-vs-maestro-flutter-e2e-testing):** تست E2E قطعی فلاتر در CI همراه با کنترل دیالوگ‌های Native (Permission، Notification، WebView).
* **[Callstack Agent Device](https://github.com/callstack/agent-device):** کنترل و جمع‌آوری شواهد روی Android/iOS/Desktop با API مستقیم Node.js. نکته: Network Inspection آن کامل نیست (مبتنی بر Logcat/Unified Logging).
* **[MobileBuildMCP](https://www.augmentcode.com/mcp/xcodebuild-mcp):** بیلد Xcode، اجرای Simulator و اتصال واقعی LLDB برای iOS Simulator.
* **[Maestro](https://github.com/mobile-dev-inc/maestro/blob/main/CHANGELOG.md):** اجرای سریع فایل‌های YAML برای رگرسیون موبایل از طریق `maestro mcp` داخلی CLI (مخزن قدیمی `maestro-mcp` آرشیو شده است).

## ۴. ابزارهای دسکتاپ (Native و Electron)

* **[xa11y (`@crowecawcaw/xa11y`)](https://xa11y.dev/):** کنترل اپلیکیشن‌های Native دسکتاپ روی macOS، Windows و Linux در Node.js با سینتکس شبیه Playwright.
* **[Peekaboo](https://github.com/openclaw/Peekaboo):** کنترل و اسکرین‌شات اپ‌های Native مک (`AXUIElement`)؛ ابزار UI است و برای دیباگ کد مک از `LLDB` استفاده می‌شود.
* **Node.js Inspector + Chrome DevTools:** دیباگ کامل Electron (صفحه با DevTools و Main Process با Node Inspector).
* **[Midscene.js](https://github.com/web-infra-dev/midscene):** **فقط Visual Fallback** برای بخش‌هایی که Accessibility Tree خالی است (مثل Canvas و OpenGL).

## ۵. ضبط دستی وب، صوت به متن، Replay و Context

* **[e2e (`e2e-inc/e2e`)](https://github.com/e2e-inc/e2e):** اجرای گام‌های زبان طبیعی با AI (`agent.act`) + چک قطعی + Replay Cache (`--strict-cache`) روی Playwright و `agent-device`.
* **[Session Recorder Chrome Extension](https://github.com/prooflinedev/session-recorder-chrome-extension) (فورک سبک):** ضبط دستی کاربر در کروم با صدای فارسی، Annotation، Network و Console به صورت ۱۰۰٪ محلی. **هشدار:** فقط برای ضبط دستی انسان و روی پروفایل کروم مجزا استفاده شود؛ هم‌زمان با Playwright روی یک تب تداخل CDP دارد.
* **[whisper.cpp](https://github.com/ggml-org/whisper.cpp):** تبدیل ۱۰۰٪ محلی صدای فارسی/انگلیسی به متن؛ بین اکستنشن و `whisper.cpp` یک Adapter کوچک تبدیل فرمت صوت قرار می‌گیرد.
* **[yek](https://github.com/prooflinedev/yek):** ابزار محلی Rust برای ساخت سریع Context Pack از سورس‌کد مرتبط برای `Investigation Agent`.

## ۶. ابزارهای ردشده (نصب نشوند)

* `prooflinedev/cli` و `prooflinedev/mcp` (کلاینت سرویس ابری، نه محلی).
* `CARBON Core`، `QAIA` (فقط الگوی `@low-confidence` آن را پیاده کن)، `TestZeus Hercules v2`، `BrowserSkill`، `OpenTest`، `Chorus BDD`، `AutoGherk`، `Specwright` و `Terminator`.
