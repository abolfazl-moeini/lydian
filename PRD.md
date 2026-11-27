# سند نیازمندی‌های محصول (PRD) — Lydian، سیستم E2E چندپلتفرمی برای ASF

- **تاریخ:** ۲۷ نوامبر ۲۰۲۶
- **پروژه میزبان:** `/Users/moeini/Dev/lydian`
- **ارکستراتور بالادستی:** [`asf-v6`](/Users/moeini/Dev/asf-v6) (`asf-router` → `asf-factory` → `asf-wordpress` / Derivatives)
- **پروژه مرجع (Reference Target):** [`spot`](/Users/moeini/Dev/spot) (Web Laravel/Filament/Livewire + Mobile Flutter + Desktop Rust/Slint)

## ۱. صورت مسئله

در حلقه تولید خودکار نرم‌افزار در `asf-v6`، لایه تایید فعلی (`monitor/tests/features/*.spec.ts`) عمدتاً مبتنی بر Playwright و متمرکز بر وب‌اپ و افزونه‌های وردپرس است. در پروژه‌های چندپلتفرمی واقعی مثل `spot` سه شکاف جدی وجود دارد:

1. **کلیک سطحی AI به جای تستر انسانی:** وقتی به یک Coding Agent گفته می‌شود «اپ را تست کن»، چند کلیک روی Happy Path انجام می‌دهد و بدون بررسی نقش‌ها، پیش‌شرط‌ها و اثر متقابل روی سایر کاربران اعلام Pass می‌کند.
2. **گسست بین پلتفرم‌ها:** جریان‌های تجاری واقعی در یک پلتفرم نمی‌مانند؛ یک عملیات در وب آغاز می‌شود، در اپ دسکتاپ ادامه می‌یابد، در اپ موبایل تایید یا رد می‌شود و نتیجه نهایی دوباره در دسکتاپ یا وب دیده می‌شود.
3. **نبود شواهد فنی برای Root Cause Analysis:** ابزارهای صرفاً Vision یا رکوردهای ساده QA نهایتاً اسکرین‌شات خطا می‌دهند و شواهد عمیق فنی (Network Body، Console، Widget Tree، Main Process Stack، Crash Dump و LLDB) را برای اصلاح ریشه‌ای کد در اختیار ایجنت Fixer نمی‌گذارند.

## ۲. اهداف و غیرهدف‌ها

### اهداف اصلی (Goals)
* تعریف تمام جریان‌های چندکاربره و چنداپلیکیشنی در یک زبان واحد و قابل خواندن (**Gherkin `.feature`**).
* تبدیل ورودی صوتی (فارسی/انگلیسی فنی) و متنی کاربر به فایل‌های Gherkin دقیق با تشخیص خودکار ابهام‌ها.
* اجرای یک سناریوی واحد بین **Web + Mobile (Flutter/Native) + Desktop (Rust/Slint, Electron, Native)** با استفاده از دقیق‌ترین درایور هر پلتفرم.
* پشتیبانی از چند نقش و چند Session هم‌زمان و مستقل با اشتراک State بین گام‌ها.
* تحویل بسته شواهد استاندارد (**Unified Evidence Bundle**) به حلقه `verify → gap → build (TDD) → accept → package → verify` در `asf-v6`.

### غیرهدف‌ها (Non-Goals)
* ساخت یک Test Framework جدید از صفر (بخش عمده اجرا باید روی پروژه‌های Open-Source بالغ سوار شود).
* وابستگی به ابزارهای SaaS بسته‌متن یا ارسال اجباری کد و دیتای تست به کلودهای تجاری QA.
* جایگزینی تست‌های Unit و Integration داخلی هر پروژه (این سیستم مکمل لایه E2E و Acceptance است).

## ۳. الزامات کارکردی (Functional Requirements)

### FR-1: کامپایلر ورودی صوتی و متنی به Gherkin دقیق
* سیستم باید فایل صوتی یا شرح متنی کاربر را دریافت کند و با استفاده از [`whisper.cpp`](https://github.com/ggml-org/whisper.cpp) (برای صوت محلی) به متن نرمال‌شده تبدیل نماید.
* LLM نباید مستقیماً از متن خام فایل `.feature` اجرایی بسازد؛ ابتدا باید با خواندن فایل `app-manifest.yaml` پروژه (فهرست اپلیکیشن‌ها، نقش‌ها، URLها و اکانت‌های تست) یک مدل میانی JSON شامل `actors`، `applications`، `entities`، `states` و `open_questions` استخراج کند.
* هر بخش مبهم یا فاقد معیار پذیرش مشخص باید با تگ `@low-confidence` و سوال باز علامت‌گذاری شود تا کاربر پیش از اجرا تکلیف آن را روشن کند.
* یک Step Catalog Linter باید اطمینان دهد گام‌های تولیدشده به درایورهای تعریف‌شده نگاشت می‌شوند و گام‌های نگاشت‌نشده را به صورت `unmapped step` گزارش کند.

### FR-2: فایل Gherkin چندپلتفرمی با Context مشترک
* یک فایل `.feature` واحد باید بتواند گام‌هایی روی اپلیکیشن‌های مختلف (مثلاً `Web Admin`، `Web Dashboard`، `Desktop App` و `Mobile App`) را پشت سر هم اجرا کند.
* سیستم باید یک **Shared Test Context** نگهداری کند تا شناسه‌های تولیدشده در یک پلتفرم (مانند `$license_key`، `$device_id` یا `$item_id`) و `correlation_id` در پلتفرم‌های بعدی همان سناریو قابل استفاده باشند.

### FR-3: چند نقش و چند Session کاملاً ایزوله
* سیستم باید بتواند هم‌زمان حداقل دو Actor مستقل (مثلاً `Admin` و `Student` یا `Applicant` و `Reviewer`) را در Sessionهای جداگانه زنده نگه دارد بدون اینکه مجبور به Logout/Login متوالی شود.
* در وب این جداسازی از طریق Browser Contextهای مجزا ([Playwright](https://playwright.dev/docs/getting-started-cli) / [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp)) و در موبایل از طریق دو شبیه‌ساز/دستگاه مجزا مدیریت می‌شود.

### FR-4: پوشش مسیرهای منفی با Model-Based Testing
* علاوه بر Happy Path در Gherkin، سیستم باید امکان تعریف یک State Model (مثلاً با XState یا مدل Typed در لایه تست) برای موجودیت‌های حساس (مانند وضعیت لایسنس یا چرخه Review) را فراهم کند تا انتقال‌های غیرمجاز (مثلاً فعال‌سازی بیش از سقف `max_total_devices` یا تایید توسط نقش غیرمجاز) به صورت خودکار آزمایش شوند.

### FR-5: دو حالت اجرا و دروازه اثبات ۴لایه
* **Exploratory Mode:** ایجنت اجازه اکتشاف، یافتن باگ‌های پیش‌بینی‌نشده (ظاهری، خطای Console، خطای ۵۰۰) و پیشنهاد سناریوی جدید را دارد.
* **Specification Mode:** مسیر دقیقاً در Gherkin قفل است؛ ایجنت حق ندارد گامی را حذف کند، با API مستقیم از باگ UI عبور کند یا Assertion ناموفق را Pass گزارش دهد.
* هر `Then` کلیدی باید با **۴ لایه اثبات** تایید شود:
  1. **UI پس از Hard Reload** (اطمینان از پایداری واقعی، نه State موقت فرانت‌اند).
  2. **Network و Console** (کد HTTP، بدنه پاسخ و نبود خطای Runtime).
  3. **Backend / Authoritative API** (تایید وضعیت ذخیره‌شده و Audit Trail).
  4. **Cross-Session** (مشاهده اثر تغییر در Session نقش مقابل).

### FR-6: مسیریاب درایورهای تخصصی (Pluggable Precision Router)
* سیستم باید بر اساس نوع Target در `app-manifest.yaml`، هر گام را به دقیق‌ترین درایور آن پلتفرم روت کند (وب، موبایل Flutter، دسکتاپ Rust/Slint یا Electron/Native) و در صورت نبود Accessibility Tree (مثل بخش‌های Canvas/OpenGL) به صورت کنترل‌شده از Visual Fallback استفاده کند.

### FR-7: بسته شواهد یکپارچه و حلقه سه‌مرحله‌ای دیباگ
* هر اجرا (موفق یا ناموفق) باید یک **Evidence Bundle** شامل شماره خط Gherkin، Actor، Target، اسکرین‌شات قبل/بعد، DOM/AX یا Widget Tree Snapshot، لاگ Console/Network/Runtime و Stack Trace تولید کند.
* جداسازی مسئولیت ایجنت‌ها الزامی است:
  1. **Reproduction / Execution Agent:** فقط اجرا و تولید Evidence (بدون دسترسی ویرایش کد).
  2. **Investigation Agent:** خواندن کد و Evidence برای تشخیص ریشه خطا (فقط‌خواندنی، بدون تغییر کد).
  3. **Fix & Verification Agent:** اصلاح کد با TDD و بازگرداندن به Execution Agent مستقل برای تایید نهایی.

## ۴. یکپارچه‌سازی با `asf-v6`

* **انطباق با معماری ۳ لایه ASF:** سیستم `e2e` به صورت یک ابزار/پکیج مستقل (مشابه `tools/` در مونوریپوهای خروجی ASF) توسط فاز `verify` در `asf-factory` فراخوانی می‌شود و خروجی ساختاری JSON برمی‌گرداند.
* **همسویی با Watchdog غیرمخرب ASF:** تمام اجراهای طولانی E2E باید Heartbeat و پیشرفت مرحله‌ای (Micro-phase JSON telemetry) منتشر کنند تا Supervisor Inspector در `asf-v6` اجرای زنده را با توقف واقعی (Stall) اشتباه نگیرد.
* **همسویی با Tri-Agent:** خروجی Evidence Bundle مستقیم به `auditor` و `reviewer` در چرخه ASF تحویل داده می‌شود.

## ۵. الزامات غیرکارکردی و معیارهای پذیرش (Acceptance Metrics)

| معیار | تعریف و هدف پذیرش در PoC |
| :--- | :--- |
| **Bug Recall** | کشف حداقل ۴ مورد از ۵ باگ کاشته‌شده (Seeded Bugs) در پشته واقعی |
| **Zero False-Pass** | ۰٪ عبور خاموش از Assertion ناموفق در `Specification Mode` |
| **Cross-Session Consistency** | تطابق ۱۰۰٪ وضعیت بین دو نقش هم‌زمان پس از Reload و بررسی API |
| **Evidence Completeness** | ۱۰۰٪ شکست‌ها همراه با لاگ فنی مرتبط، اسکرین‌شات و شماره خط `.feature` |
| **Replay Determinism** | اجرای ۳ بار متوالی پس از State Reset بدون نیاز به دخالت انسانی و با حداقل مصرف توکن AI |
| **Self-Hosted Ownership** | تمام فایل‌های `.feature`، Adapterها و شواهد در Git محلی پروژه نگهداری شوند |
