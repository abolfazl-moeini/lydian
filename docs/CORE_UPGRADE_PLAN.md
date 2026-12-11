# پلن ارتقای هسته تست و زیرساخت `lydian` (`K0` تا `K3`)

این سند نقشه اجرایی ارتقای هسته `lydian` را بر اساس ممیزی ابزارهای غربال‌شده (بدون ورود ابزارهای رندر ویدئو و TTS به هسته تست) و هم‌تراز با قوانین [AGENTS.md](../AGENTS.md) و [docs/TESTING_AND_ASF_ARCHITECTURE.md](./TESTING_AND_ASF_ARCHITECTURE.md) مشخص می‌کند.

---

## ۱. اصول و مرزهای غیرقابل مذاکره

1. **جداسازی کامل تست از دموسازی:** هسته `lydian` فقط مسئول اجرای دترمینستیک، اثبات ۴لایه (`ProofGate`)، Clean-Room `release:gate` و تولید `Evidence Bundle` است. هیچ وابستگی TTS، Auto-Zoom یا رندر ویدئو به `dependencies` در [package.json](../package.json) اضافه نمی‌شود.
2. **انضباط TDD و سقف اندازه ماژول‌ها:** برای هر تسک ابتدا تست شکست‌خورده (`RED`)، سپس حداقل کد (`GREEN`) و سپس چک‌های کامل اجرا می‌شوند. سقف‌ها: حداکثر ۳۰۰ خط در هر فایل، ۴۰ خط در هر تابع و ۷ متد در هر اینترفیس.
3. **Fail-Closed در `--strict` و `release:gate`:** نبود باینری‌های اختیاری (`mockoon`, `maestro`, `xa11y`, `agent-browser`, `vhs`) در اجرای توسعه وضعیت `coverage_gap` برمی‌گرداند و در حالت `--strict` یا `release:gate` صراحتاً fail می‌شود (هرگز Pass دروغین یا `skip` خاموش مجاز نیست).
4. **پاک‌بودن لایسنس:** استفاده از ابزارهای `MIT` و `Apache-2.0`؛ پرهیز از ادغام مستقیم کدهای `AGPL` (مثل `Specreel`) یا لایسنس‌های تجاری/محدود در هسته `lydian`.

---

## ۲. خلاصه ابزارهای تاییدشده برای هسته و دلیل هر انتخاب

| شکاف فعلی در `lydian` | راهکار / ابزار منتخب | لایسنس | نقش دقیق در هسته |
| :--- | :--- | :--- | :--- |
| قطع فلو در `block_external_origins` هنگام تماس با API ثالث | **Mockoon** (CLI / Sidecar) | MIT / Apache-2.0 | شبیه‌سازی محلی و دترمینستیک درگاه پرداخت، SMS و OAuth در Clean-Room |
| نبود گزارش بصری آفلاین کنار JSON/HAR | الگوی **Specreel** (پیاده‌سازی بومی بدون کد AGPL) | داخلی (MIT) | ساخت `report.html` مستقل و آفلاین در `evidence/<run_id>/` |
| اتصال دمو بدون آلوده کردن هسته | قرارداد `storyboard.json` + ضبط خام Playwright | داخلی | خروجی استاندارد برای مصرف توسط پکیج جداگانه `lydian-demo` |
| `UnavailableAdapter` برای `desktop_native` در [factory.ts](../src/adapters/factory.ts) | `xa11y` / `Peekaboo` + الگوی **DemoTape** | MIT | افزودن Rehearsal/Dry-Run و Scene Assertion به [desktop-native.ts](../src/adapters/desktop-native.ts) |
| `UnavailableAdapter` برای `mobile_native` در [factory.ts](../src/adapters/factory.ts) | **Maestro** (+ `maestro mcp`) و **Docker-Android + ws-scrcpy** | Apache-2.0 / OSS | درایور واقعی موبایل Native + اجرای ایزوله و قابل مشاهده در CI |
| نبود درایور کم‌مصرف برای `--mode exploratory` | **agent-browser** (Vercel) | Apache-2.0 | اکتشاف با Accessibility Snapshot (`@e1`) و قفل خروجی در `.feature` قطعی |
| تست ابزارهای ترمینالی و CLI در Gherkin (اختیاری) | آداپتور `cli` + **Charm VHS** | MIT | اجرای دستورات CLI/TUI و ثبت `.tape` در شواهد |

---

## ۳. پلن مرحله‌به‌مرحله

### فاز `K0`: تثبیت وضعیت فعلی و بهداشت بیلد (`v0.2.1`)

- **هدف:** تمیز کردن وضعیت فعلی مخزن پیش از اضافه کردن قابلیت‌های جدید.
- **کارها:**
  1. حذف ایمپورت استفاده‌نشده `join` در [src/gate/drivers.ts](../src/gate/drivers.ts#L4) برای پاس شدن `eslint .`.
  2. جایگزینی نسخه هاردکدشده `0.2.0` در تولید HAR داخل [src/steps/world.ts](../src/steps/world.ts#L175) با `getBuildInfo().version` از [src/core/build-info.ts](../src/core/build-info.ts).
  3. بررسی و تثبیت تغییرات در دست اقدام (`LYD-1..LYD-5`: `sdk.ts`, `lifecycle.ts`, `report-bounds.ts`, `http-playwright.ts`, `headers.ts`).
- **دستور تایید:**
  ```bash
  npm run typecheck && npm run lint && npm run build && npm run test:fast && npm run test:contract
  ```

---

### فاز `K1`: محیط ایزوله (`Mockoon`)، گالری شواهد و قلاب `storyboard.json`

#### تسک `K1.1`: پشتیبانی `Mockoon` در Clean-Room (`release:gate` و `docker-compose`)
- **فایل‌ها:** `src/gate/drivers.ts`، `src/gate/runner.ts`، `tests/unit/release-gate-mockoon.test.ts`
- **تست قرمز اول (RED):**
  - تست اعتبارسنجی فیلد اختیاری `clean_room.mockoon` (مسیر فایل environment JSON و پورت اختیاری) در `ReleaseGateSpecSchema`.
  - تست راه‌اندازی Mockoon روی پورت آزاد با `allocateFreePort()`، تزریق `LYDIAN_MOCK_URL` به env سناریوها، و تضمین خاموش شدن پروسه در `finally` حتی هنگام شکست سناریو.
- **پیاده‌سازی حداقلی (GREEN):**
  - افزودن تنظیمات `mockoon` به `clean_room` در [src/gate/runner.ts](../src/gate/runner.ts) و helperهای `provisionMockoon` / `teardownMockoon` در [src/gate/drivers.ts](../src/gate/drivers.ts).
  - در نبود باینری `mockoon-cli`، ثبت خطای صریح در `release:gate` (Fail-Closed).

#### تسک `K1.2`: گالری آفلاین شواهد (`evidence/<run_id>/report.html`)
- **فایل‌ها:** `src/evidence/html-report.ts`، `src/evidence/bundler.ts`، `tests/unit/html-report.test.ts`
- **تست قرمز اول (RED):**
  - تست تولید `report.html` خودبسنده (بدون درخواست شبکه بیرونی) با ورودی خلاصه `summary.json` و پوشه `steps/` شامل: وضعیت کل، شماره خط `.feature`، تصاویر `before.png`/`after.png`، خطاهای `console.log` و خلاصه `network.har`.
  - تست این‌که تمام داده‌ها پیش از درج در HTML توسط [redact.ts](../src/evidence/redact.ts) سانسور و HTML-Escape می‌شوند (جلوگیری از XSS و نشت توکن).
- **پیاده‌سازی حداقلی (GREEN):**
  - افزودن `renderEvidenceHtmlReport` و فراخوانی آن در پایان `runScenario` (بدون تغییر قرارداد `summary.json`).

#### تسک `K1.3`: قلاب اختیاری ضبط خام و تولید `storyboard.json` برای پکیج دمو
- **فایل‌ها:** `src/evidence/storyboard.ts`، `src/adapters/web-playwright.ts`، `src/cli/run-command.ts`، `tests/unit/storyboard.test.ts`
- **تست قرمز اول (RED):**
  - تست فعال‌شدن `recordVideo` در Playwright فقط با پرچم صریح `--record-demo` (در حالت عادی خاموش باشد).
  - تست تولید `evidence/<run_id>/storyboard.json` شامل `schema_version`، `run_id`، `status`، `feature_file` و آرایه `scenes` (`step_id`, `actor`, `target`, `started_at_ms`, `duration_ms`, `caption`, `screenshot_path`, `video_path`).
- **پیاده‌سازی حداقلی (GREEN):**
  - افزودن گزینه `--record-demo` در [src/cli/index.ts](../src/cli/index.ts) و [src/cli/run-command.ts](../src/cli/run-command.ts)، ثبت تایم‌لاین گام‌ها و ذخیره اتمی `storyboard.json` با `EvidenceBundler`.

---

### فاز `K2`: جایگزینی `UnavailableAdapter` با درایورهای واقعی

#### تسک `K2.1`: سیم‌کشی `DesktopNativeAdapter` با الگوی `DemoTape`
- **فایل‌ها:** `src/adapters/desktop-native.ts`، `src/adapters/factory.ts`، `tests/unit/desktop-native-rehearsal.test.ts`
- **تست قرمز اول (RED):**
  - تست حالت `rehearsal` (بررسی پیش‌شرط دسترسی Accessibility و وجود پنجره/المان هدف پیش از اجرای گام‌های جهشی).
  - تست Scene Assertion در `queryState` / `perform` با برگرداندن ساختار قابل ثبت در `EvidenceBundler`.
  - تست بازگشت صریح `desktop_native` از `createRegistry` در [src/adapters/factory.ts](../src/adapters/factory.ts) (به‌جای `UnavailableAdapter`).
- **پیاده‌سازی حداقلی (GREEN):**
  - تکمیل Transport واقعی برای `xa11y` CLI / `Peekaboo` (روی macOS) و حفظ وضعیت `blocked` روی خطای TCC/Accessibility و `coverage_gap` در نبود باینری.

#### تسک `K2.2`: سیم‌کشی `NativeMobileAdapter` با `Maestro` و پروفایل `Docker-Android`
- **فایل‌ها:** `src/adapters/maestro-transport.ts`، `src/adapters/mobile-native.ts`، `src/adapters/factory.ts`، `src/gate/drivers.ts`، `tests/unit/maestro-transport.test.ts`
- **تست قرمز اول (RED):**
  - تست نگاشت `StepAction` و `StateQuery` به دستورات `Maestro` CLI / `maestro mcp` (با Runner تزریق‌شده در Unit Test) و برگرداندن `coverage_gap` در نبود `maestro` یا دیوایس متصل.
  - تست پروفایل اختیاری `docker-android` در `gate/drivers.ts` (پورت ایزوله ADB/ws-scrcpy و پاکسازی کامل در `teardown`).
- **پیاده‌سازی حداقلی (GREEN):**
  - اتصال `mobile_native` در `createRegistry` به `NativeMobileAdapter` با `MaestroTransport`.

#### تسک `K2.3`: درایور `agent-browser` برای حالت `--mode exploratory`
- **فایل‌ها:** `src/adapters/web-agent-browser.ts`، `src/adapters/factory.ts`، `tests/unit/web-agent-browser.test.ts`
- **تست قرمز اول (RED):**
  - تست این قانون سخت‌گیرانه که `WebAgentBrowserAdapter` **فقط** در `mode === 'exploratory'` مجاز است و در `mode === 'spec'` یا `--strict` خطای صریح می‌دهد.
  - تست نگاشت Snapshot (`@e1` ref) به اکشن و ذخیره مسیر کشف‌شده برای تولید فایل `.feature` قطعی.
- **پیاده‌سازی حداقلی (GREEN):**
  - پیاده‌سازی `WebAgentBrowserAdapter` مطابق اینترفیس ۶متده [TargetAdapter](../src/core/adapter.ts) روی `agent-browser` CLI.

---

### فاز `K3`: آداپتور `cli` و ضبط ترمینالی با `Charm VHS` (اختیاری)

#### تسک `K3.1`: پشتیبانی `type: 'cli'` در مانیفست و رانر
- **فایل‌ها:** `src/core/manifest.ts`، `src/adapters/cli-terminal.ts`، `src/adapters/factory.ts`، `tests/unit/cli-terminal.test.ts`
- **تست قرمز اول (RED):**
  - تست پارس تارگت `type: 'cli'` (`command`, `cwd`, `env_allowlist`, `record_tape?: boolean`) در [src/core/manifest.ts](../src/core/manifest.ts).
  - تست اجرای دستور، Assert روی `stdout`/`stderr`/exit code، سانسور اسرار در لاگ، و تولید اختیاری فایل `.tape` برای مصرف `VHS` در شواهد.
- **پیاده‌سازی حداقلی (GREEN):**
  - پیاده‌سازی `CliTerminalAdapter` و ثبت آن در `createRegistry`.

---

## ۴. معیارهای قبولی (Definition of Done)

- `npm run typecheck && npm run lint && npm run test:fast && npm run test:contract && npm run test:e2e` کاملاً سبز (صفر `skip` در `release:gate`).
- `npm run release:gate` روی tarball بسته‌شده (`npm pack`) در Clean-Room پاس شود و `buildId` زمان اجرا با آرتیفکت یکی باشد.
- هیچ فایل کد جدید یا ویرایش‌شده بیش از ۳۰۰ خط نباشد.
- با `--record-demo`، فایل `storyboard.json` معتبر بدون تغییر رفتار یا ضعیف‌شدن `ProofGate` تولید شود.
