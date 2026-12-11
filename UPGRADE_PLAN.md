# پلن ارتقای سیستم تست Lydian (`UPGRADE_PLAN.md`)

این سند نقشه راه اجرایی ارتقای مخزن `/Users/moeini/Dev/lydian` است که بر پایه وضعیت فعلی کد (پوشش عملیاتی `web` و `http`، هسته آماده `ProofGate`، `EvidenceBundler` و `release-gate`) و نتایج غربالگری ابزارهای تست تدوین شده است.

> **مرز قانونی و خط قرمزها ([AGENTS.md](./AGENTS.md) و [TOOLS.md](./TOOLS.md)):**
> * هسته داوری غير-AI ([`ProofGate`](./src/core/proof-gate.ts))، وضعیت‌های رسمی ([`status.ts`](./src/core/status.ts))، بسته‌بندی شواهد و سانسور داده حساس ([`EvidenceBundler`](./src/evidence/bundler.ts) و [`redactSecrets`](./src/evidence/redact.ts)) و گیت fail-closed ([`src/gate/`](./src/gate/)) **از قبل آماده هستند** و بازنویسی نمی‌شوند.
> * ابزارهای ممنوع در [`AGENTS.md`](./AGENTS.md) (از جمله **`TestZeus Hercules v2`**، **`CARBON Core`**، `QAIA`، `BrowserSkill`، `OpenTest` و ابزارهای تجاری بسته‌متن) همچنان **ممنوع** می‌مانند و وارد این پلن نمی‌شوند.
> * **جداسازی تست از دموسازی (هم‌راستا با [`CORE_UPGRADE_PLAN.md`](./docs/CORE_UPGRADE_PLAN.md)):** هیچ وابستگی TTS، Auto-Zoom یا رندر ویدئو وارد `dependencies` در [`package.json`](./package.json) نمی‌شود؛ همچنین از ورود کدهای `AGPL` (مثل `Specreel` یا `Skyvern`) به هسته خودداری می‌شود.
> * کاندیداهای Tier 2 مانند `Optics Framework`، `Browser-Use` و `UFO²/³` تا زمان نیاز اثبات‌شده در هسته وارد نمی‌شوند.

---

## ۱. شکاف‌های فعلی کد که این پلن آن‌ها را می‌بندد

| لایه / فایل مرجع | وضعیت فعلی در مخزن | هدف ارتقا |
| :--- | :--- | :--- |
| [`src/adapters/factory.ts`](./src/adapters/factory.ts) | فقط `web` و `http` ساخته می‌شوند؛ بقیه به `UnavailableAdapter` می‌روند | اتصال واقعی `mobile_flutter`، `mobile_native`، `desktop_electron`، `desktop_native` و آداپتور اختیاری `cli` |
| [`src/adapters/web-playwright.ts`](./src/adapters/web-playwright.ts) | اجرای قطعی Playwright بدون لایه کش اکتشافی و بدون چک خودکار A11y | چرخه `Explore → Lock → Heal` (Stagehand) + **`agent-browser`** صرفاً در `--mode exploratory` + `axe-core` + Visual Diff |
| [`src/adapters/mobile-native.ts`](./src/adapters/mobile-native.ts) | فقط Transport انتزاعی؛ بدون درایور رگرسیون CI | اتصال به **Maestro + `maestro mcp`** + پروفایل **`Docker-Android` / `ws-scrcpy`** برای CI و **ARTEMIS / Mobilerun** برای اکتشاف |
| [`src/adapters/desktop-native.ts`](./src/adapters/desktop-native.ts) و [`desktop-visual-fallback.ts`](./src/adapters/desktop-visual-fallback.ts) | متکی به `xa11y` (بدون درایور ویندوز بالغ و بدون پیاده‌سازی `@midscene/computer`) | افزودن حالت **`rehearsal`** و Scene Assertion + **Appium 2.x (WinCore/Mac2) + WebdriverIO MCP**، **Windows-MCP**، **`@midscene/computer`** (+ **OmniParser**) و **Cua** |
| [`src/gate/drivers.ts`](./src/gate/drivers.ts) و [`src/adapters/http-playwright.ts`](./src/adapters/http-playwright.ts) | شکست `lint` روی `join` استفاده‌نشده + نبود شبیه‌ساز سرویس ثالث در `block_external_origins` | رفع `lint` + **Mockoon** در Clean-Room + تست قرارداد **Schemathesis** (و گزینه **Keploy**) |
| [`src/compiler/scenario-builder.ts`](./src/compiler/scenario-builder.ts) | تبدیل خطی متن/رویداد ضبط به Gherkin | افزودن الگوهای طراحی تست **SPECTRA** (مرزی/جدول تصمیم/مسیر منفی) و مهارت‌های منتخب `qa-skills` |
| [`src/evidence/bundler.ts`](./src/evidence/bundler.ts) | فقط خروجی ماشینی `summary.json` و `telemetry.jsonl` | تولید گزارش آفلاین `report.html` (XSS-safe) + Exporter اختیاری **Allure 3** + قلاب اختیاری `--record-demo` (`storyboard.json`) |

---

## ۲. قوانین اجرای این پلن (TDD و کنترل کیفیت)

1. **TDD اجباری (Red → Green):** پیش از تغییر کد تولید، تست شکست‌خورده در `tests/unit/` (بدون شبکه/دستگاه واقعی، با DI) یا `tests/integration/` نوشته شود.
2. **ماژول‌های کوچک:** هر فایل جدید حداکثر ۳۰۰ خط و `TargetAdapter` ([`src/core/adapter.ts`](./src/core/adapter.ts)) همچنان حداکثر ۷ متد داشته باشد.
3. **تفکیک کامل Explore از CI (`--strict`):** در اجرای CI، فراخوانی LLM ممنوع است؛ فقط فایل‌های Lock قطعی، YAMLهای Maestro، تست‌های Patrol/Playwright و بررسی‌های قطعی `ProofGate` اجرا می‌شوند.
4. **Fail-Closed بودن وضعیت محیط:** اگر ابزار پلتفرمی (شبیه‌ساز، Appium، Maestro، مجوز AX مک) در دسترس نبود، خروجی رسمی `blocked` یا `coverage_gap` برگردد و هرگز Pass دروغین تولید نشود.
5. **جداسازی چهار لایه تست:** `npm run test:fast`، `npm run test:contract`، `npm run test:e2e` و `npm run release:gate` پس از هر فاز سبز بمانند.

---

## ۳. نقشه راه فازبه‌فاز

### فاز U0: تثبیت پایه فعلی، بهداشت بیلد و هم‌ترازی پیش‌نیازها
**هدف:** رفع خطای فعلی lint/نسخه، بستن تغییرات در حال انجام مخزن و آماده کردن [`doctor.ts`](./src/cli/doctor.ts) و [`manifest.ts`](./src/core/manifest.ts) برای درایورهای جدید.

* **U0.1 — بهداشت بیلد و نهایی‌سازی تغییرات جاری مخزن (برگرفته از `K0`):**
  * حذف ایمپورت استفاده‌نشده `join` در [`src/gate/drivers.ts`](./src/gate/drivers.ts#L4) (در حال حاضر باعث شکست `npm run lint` می‌شود).
  * جایگزینی نسخه هاردکدشده `'0.2.0'` در تولید HAR داخل [`src/steps/world.ts`](./src/steps/world.ts#L175) با `getBuildInfo().version` از [`src/core/build-info.ts`](./src/core/build-info.ts).
  * مرور، تکمیل تست و تثبیت فایل‌های جدید روی شاخه فعلی: [`src/steps/sdk.ts`](./src/steps/sdk.ts)، [`src/steps/lifecycle.ts`](./src/steps/lifecycle.ts)، [`src/steps/report-bounds.ts`](./src/steps/report-bounds.ts)، [`src/adapters/http-playwright.ts`](./src/adapters/http-playwright.ts)، [`src/adapters/headers.ts`](./src/adapters/headers.ts) و [`tests/integration/sdk-and-adapters.test.ts`](./tests/integration/sdk-and-adapters.test.ts).
* **U0.2 — توسعه Schema در [`src/core/manifest.ts`](./src/core/manifest.ts):**
  * افزودن فیلدهای اختیاری و سازگار به عقب برای درایورها و حالت اجرا (`maestro`، `appium-wincore`، `appium-mac2`، `windows-mcp`، `stagehand`، `agent-browser`، `cua`، نوع تارگت اختیاری `cli` و تنظیمات `action_cache` / `a11y`).
  * حفظ `.strict()` روی اسکیما تا مانیفست نامعتبر همچنان Fail-Closed بماند.
* **U0.3 — به‌روزرسانی [`src/cli/doctor.ts`](./src/cli/doctor.ts) و [`TOOLS.md`](./TOOLS.md):**
  * افزودن Probe برای ابزارهای اختیاری/تخصصی جدید (`maestro`، `appium`، `schemathesis`، `mockoon-cli`، `agent-browser`، `lume`/`cua`، `vhs`) متناسب با `target.driver` در مانیفست (نبود باینری اختیاری در `--strict` / `release:gate` به `coverage_gap` یا fail می‌انجامد).
  * به‌روزرسانی [`TOOLS.md`](./TOOLS.md) پس از تایید کاربر برای هم‌سویی مستندات مرجع.
* **معیار قبولی (DoD):** `npm run typecheck && npm run lint && npm run test:fast` سبز کامل.

---

### فاز U1: ارتقای لایه وب — چرخه `Explore → Lock → Heal` + دسترس‌پذیری و بصری
**هدف:** حذف شکنندگی سلکتورها بدون هزینه توکن در CI و افزودن چک خودکار A11y و مقایسه بصری.

* **U1.1 — ماژول کش و قفل اکشن (`src/adapters/action-cache.ts`):**
  * پیاده‌سازی الگوی **Stagehand** (`observe` / `act` / `extract` با Action Cache):
    * در حالت **`explore`**: اجرای تعامل روی Accessibility Tree (و در نبود سلکتور، LLM محلی یا مدل پیکربندی‌شده) و ذخیره سلکتور/اکشن قطعی تاییدشده در `features/.lock/<scenario>.lock.json` با هش ساختار صفحه.
    * در حالت **`lock` (پیش‌فرض CI / `--strict`)**: فقط خواندن از Lock و اجرای مستقیم Playwright بدون هیچ فراخوانی AI؛ در صورت شکست یا نبود Lock، ثبت `failed` یا `coverage_gap` (هرگز دور زدن باگ مجاز نیست).
* **U1.2 — اتصال پیشنهادی `Healer` (بر مبنای Playwright Test Agents):**
  * هنگام شکست تست به دلیل تغییر UI (نه شکست Assertion تجاری یا API)، ذخیره پیشنهاد ترمیم Lock در مسیر شواهد (`evidence/<run_id>/heal-proposal.json`) برای بازبینی/تایید در حلقه `Fix Agent` — بدون تغییر خودکار در Specification Mode.
* **U1.3 — دسترس‌پذیری (`axe-core`) و Visual Regression:**
  * افزودن ماژول `src/adapters/web-a11y.ts` برای اجرای `axe-core` روی `Page` پس از گام‌های ناوبری/رندر (با آستانه قابل پیکربندی در مانیفست و ذخیره گزارش در `steps/<step_id>/a11y.json`).
  * افزودن قابلیت مقایسه اسکرین‌شات (`Playwright Visual Comparisons`) در `WebPlaywrightAdapter` زیر تگ `@visual-diff` با ذخیره تصویر مرجع و diff در بسته شواهد.
* **U1.4 — درایور کم‌مصرف `agent-browser` صرفاً در `--mode exploratory` (برگرفته از `K2.3`):**
  * افزودن `src/adapters/web-agent-browser.ts` منطبق با [`TargetAdapter`](./src/core/adapter.ts) روی `agent-browser` CLI (`@e1` Accessibility Snapshot) با قید سخت‌گیرانه که فقط در `mode === 'exploratory'` مجاز باشد و در `mode === 'spec'` یا `--strict` خطای صریح بدهد.
* **معیار قبولی (DoD):** تست Unit برای hit/miss کش، رد شدن `agent-browser` در `--strict`، و تست Integration روی `tests/fixtures/sandbox-web` با گام دارای نقض عمدی A11y.

---

### فاز U2: واقعی‌سازی لایه موبایل (`mobile_flutter` و `mobile_native`)
**هدف:** حذف `UnavailableAdapter` برای اهداف موبایل و پشتیبانی واقعی از رگرسیون CI + اکتشاف.

* **U2.1 — اتصال `mobile_flutter` در [`factory.ts`](./src/adapters/factory.ts):**
  * نمونه‌سازی واقعی [`FlutterMobileAdapter`](./src/adapters/mobile-flutter.ts) با [`McpStdioClient`](./src/adapters/mcp-client.ts) متصل به `marionette_mcp` و `dart_flutter_mcp`.
  * تکمیل [`src/adapters/patrol-emitter.ts`](./src/adapters/patrol-emitter.ts) برای پشتیبانی کامل از اکشن‌های فرم، اسکرول، Assertion ویجت و دیالوگ‌های Native جهت تولید تست رگرسیون قطعی Patrol در CI.
* **U2.2 — اتصال `mobile_native` با Maestro + پروفایل `Docker-Android` + مسیر اکتشاف (تجمیع با `K2.2`):**
  * پیاده‌سازی `src/adapters/maestro-transport.ts` / `mobile-native.ts` (منطبق با `TargetAdapter`) برای اجرای فایل‌های YAML **Maestro** و اتصال به `maestro mcp` به عنوان مسیر اصلی رگرسیون Android/iOS در CI.
  * افزودن پروفایل اختیاری **`docker-android` + `ws-scrcpy`** در [`src/gate/drivers.ts`](./src/gate/drivers.ts) با پورت ایزوله ADB و پاکسازی کامل در `teardown` برای اجرای ایزوله اندروید در CI.
  * افزودن آداپتر/انتقال اکتشافی اختیاری برای **Google ARTEMIS** (Android) یا **Mobilerun** (Android/iOS) فقط در حالت `explore` که خروجی آن به YAML قطعی Maestro قفل شود.
  * حفظ محدودیت صادقانه Network Inspection در [`NativeMobileAdapter`](./src/adapters/mobile-native.ts) و برگرداندن `blocked`/`coverage_gap` هنگام نبود شبیه‌ساز یا باینری `maestro`.
* **معیار قبولی (DoD):** تست Unit با Mock transport برای Maestro YAML emitter و MCP calls + تست قرارداد وضعیت `blocked` هنگام در دسترس نبودن شبیه‌ساز؛ اسموک زنده در `tests/live/`.

---

### فاز U3: ارتقای لایه دسکتاپ (`desktop_electron` و `desktop_native`) و سندباکس
**هدف:** پوشش بالغ macOS، Windows و Electron با Fallback بصری کنترل‌شده و ایزوله‌سازی محیطی.

* **U3.1 — اتصال `desktop_electron` در [`factory.ts`](./src/adapters/factory.ts):**
  * پیاده‌سازی Transport واقعی برای [`ElectronDesktopAdapter`](./src/adapters/desktop-electron.ts) روی Playwright Electron/CDP + اتصال اختیاری [`WebDevToolsEvidence`](./src/adapters/web-devtools.ts) و Node Inspector با حفظ اجباری `X-E2E-Correlation-ID`.
* **U3.2 — توسعه درایورهای `desktop_native` + الگوی `rehearsal` (`DemoTape`) (تجمیع با `K2.1`):**
  * حفظ [`xa11y`](./src/adapters/desktop-native.ts) / `Peekaboo` (روی macOS) و افزودن حالت **`rehearsal`** (بررسی پیش‌شرط مجوز Accessibility و وجود پنجره/المان هدف پیش از گام‌های جهشی) + Scene Assertion ساختاریافته در `queryState` / `perform`.
  * افزودن Transport جدید برای **Appium 2.x (`Mac2` / `WinCore`) + WebdriverIO MCP** و درایور سبک **Windows-MCP** (UI Tree ویندوز با تاخیر پایین) قابل انتخاب از طریق `driver` در `app-manifest.yaml`.
* **U3.3 — اتصال واقعی Fallback بصری (`@midscene/computer` + `OmniParser`):**
  * اتصال [`VisualFallbackExecutor`](./src/adapters/desktop-visual-fallback.ts) (که همچنان فقط با تگ `@visual` مجاز است) به **`@midscene/computer`** و ماژول اختیاری **OmniParser** (Set-of-Mark) برای بخش‌های Canvas/OpenGL بدون Accessibility Tree، همراه با ثبت اجباری `before.png` و `after.png`.
* **U3.4 — سندباکس دسکتاپ با Cua (Lume VM):**
  * افزودن درایور ایزوله‌ساز `cua-vm` در [`src/gate/drivers.ts`](./src/gate/drivers.ts) برای اجرای تست‌های دسکتاپ داخل VM ایزوله تا تست مخرب روی فایل‌ها و تنظیمات سیستم میزبان اثر نگذارد.
* **معیار قبولی (DoD):** تست Unit برای انتخاب درایور از مانیفست، اجبار تگ `@visual` روی Midscene/OmniParser و نگاشت خطای مجوز Accessibility به `blocked`.

---

### فاز U4: Clean-Room با `Mockoon`، تست قرارداد API، ارتقای کامپایلر و آداپتور CLI
**هدف:** شبیه‌سازی ایزوله سرویس‌های ثالث در `release:gate`، کشف باگ‌های قراردادی API بدون نیاز به UI و غنی‌سازی سناریوها.

* **U4.1 — شبیه‌سازی سرویس‌های ثالث در Clean-Room با `Mockoon` (برگرفته از `K1.1`):**
  * افزودن فیلد اختیاری `clean_room.mockoon` (فایل environment JSON و پورت اختیاری) در [`src/gate/runner.ts`](./src/gate/runner.ts) و helperهای `provisionMockoon` / `teardownMockoon` در [`src/gate/drivers.ts`](./src/gate/drivers.ts) با `allocateFreePort()` و تزریق `LYDIAN_MOCK_URL`.
  * حل قطع‌شدن فلوهای درگاه پرداخت، SMS و OAuth هنگام فعال‌بودن `block_external_origins` (در نبود `mockoon-cli`، ثبت خطای صریح Fail-Closed در `release:gate`).
* **U4.2 — تست خودکار OpenAPI/GraphQL با Schemathesis (و گزینه Keploy):**
  * افزودن ماژول `src/gate/api-contract.ts` و دستور یا Preset گیت برای اجرای **Schemathesis** روی اسکیمای OpenAPI/GraphQL هدف در کنار [`HttpPlaywrightRequestAdapter`](./src/adapters/http-playwright.ts) (با سانسور خروجی توسط `redactSecrets` و ثبت شواهد در `evidence/<run_id>/`).
  * طراحی Hook اختیاری برای مصرف تست‌ها/Mockهای تولیدشده توسط **Keploy** در سناریوهای ایزوله سرویس.
* **U4.3 — ارتقای کامپایلر با SPECTRA و مهارت‌های منتخب `qa-skills`:**
  * افزودن تحلیلگر طراحی تست `src/compiler/test-design.ts` (الهام از **SPECTRA**: کلاس‌های هم‌ارزی، مقادیر مرزی، جدول تصمیم و حالت‌های منفی هم‌راستا با [`state-model.ts`](./src/core/state-model.ts)) پیش از [`scenario-builder.ts`](./src/compiler/scenario-builder.ts).
  * افزودن پوشه سبک مهارت‌های عملیاتی برگرفته از **`petrkindlmann/qa-skills`** و مهارت‌های رسمی Playwright (مدیریت OTP/ایمیل، کنترل هزینه توکن، قفل‌کردن اکتشاف) — با حفظ اجباری `@low-confidence` و `questions.json` روی هر ابهام.
* **U4.4 — آداپتور اختیاری `type: 'cli'` + ضبط `.tape` با `Charm VHS` (برگرفته از `K3.1`):**
  * پشتیبانی `type: 'cli'` (`command`, `cwd`, `env_allowlist`, `record_tape?: boolean`) در [`manifest.ts`](./src/core/manifest.ts) و `src/adapters/cli-terminal.ts` برای Assert روی `stdout`/`stderr`/exit code، سانسور اسرار در لاگ و ثبت اختیاری فایل `.tape`.
* **معیار قبولی (DoD):** تست Unit روی `Mockoon` lifecycle، تولید گام‌های مرزی/منفی با حفظ `@low-confidence`، `CliTerminalAdapter` و تست قرارداد Schemathesis روی OpenAPI fixture.

---

### فاز U5: گزارش آفلاین HTML، صادرکننده Allure 3، قلاب دمو و دروازه انتشار
**هدف:** گزارش بصری آفلاین بدون سرور اضافه، داشبورد تیمی اختیاری و بستن نسخه بدون شکستن قرارداد `asf-v6`.

* **U5.1 — گالری آفلاین شواهد (`evidence/<run_id>/report.html`) (برگرفته از `K1.2`):**
  * پیاده‌سازی `src/evidence/html-report.ts` (`renderEvidenceHtmlReport`) بدون کد `AGPL` و بدون درخواست شبکه بیرونی: نمایش وضعیت کل، شماره خط `.feature`، تصاویر `before.png`/`after.png`، خطاهای `console.log` و خلاصه `network.har` با عبور کامل از [`redactSecrets`](./src/evidence/redact.ts) و HTML-Escape (ضد XSS).
* **U5.2 — صادرکننده اختیاری Allure 3 (`src/evidence/allure-exporter.ts`):**
  * تبدیل غیرمخرب `evidence/<run_id>/summary.json` و پوشه `steps/` به فرمت **Allure 3** هنگام پاس‌دادن فلگ `--allure-out <dir>` در `lydian run`، با حفظ [`summary.json`](./src/cli/run-command.ts) و [`asf-report.ts`](./src/integrations/asf-report.ts) به عنوان منبع حقیقت.
* **U5.3 — قلاب اختیاری ضبط خام و `storyboard.json` (برگرفته از `K1.3`، اولویت پایین‌تر):**
  * افزودن پرچم صریح `--record-demo` در `lydian run` (`recordVideo` فقط با این پرچم روشن شود) و تولید `evidence/<run_id>/storyboard.json` برای مصرف احتمالی در پکیج مجزای `lydian-demo` بدون ورود هیچ کد ویدئو/TTS به هسته.
* **U5.4 — بستن نسخه و گیت انتشار (مطابق قوانین Release در `AGENTS.md`):**
  * به‌روزرسانی هماهنگ SemVer در `package.json` و فایل‌های نسخه.
  * ساخت یک‌باره (`npm run build`).
  * اجرای کامل هر چهار لایه و پاس شدن بدون Skip/Gap (سقف حداکثر ۳۰۰ خط در هر فایل رعایت شود):
    ```bash
    npm run typecheck
    npm run lint
    npm run test:fast
    npm run test:contract
    npm run test:e2e
    npm run release:gate
    ```

---

## ۴. اولویت پیشنهادی برای شروع فوری

| اولویت | فاز | دلیل |
| :---: | :--- | :--- |
| **۱** | **فاز U0 + U1** | رفع خطای فعلی `lint`/`world.ts` + بیشترین بازده روی وب (`Explore → Lock`، `agent-browser` اکتشافی، `axe-core`) |
| **۲** | **فاز U4.1 + U4.2** | رفع مشکل `block_external_origins` با `Mockoon` + کشف باگ‌های API با `Schemathesis` |
| **۳** | **فاز U5.1** | داشتن گزارش آفلاین `report.html` سانسورشده بدون نیاز به سرور Allure |
| **۴** | **فاز U2 یا U3** | بسته به پروژه هدف بعدی (موبایل: Maestro + `Docker-Android` + Patrol؛ دسکتاپ: `rehearsal`/Electron/WinCore/Midscene/Cua) |
| **۵** | **فاز U4.3/U4.4 + U5.2/U5.3/U5.4** | ارتقای کامپایلر (SPECTRA)، آداپتور CLI، Allure 3 / قلاب دمو و Release Gate نهایی |
