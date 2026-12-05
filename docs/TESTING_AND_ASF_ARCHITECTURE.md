# معماری کلان تست در Lydian: استقلال کامل، هم‌ترازی با `asf-v6` و قفلِ ضدباگ پیش از انتشار

این سند معماری مرجع `lydian` را برای حل سه هدف هم‌زمان مشخص می‌کند:
1. **هماهنگی کامل با `asf-v6`** (اتصال استاندارد به Gateها، Watchdog، Packaging و چرخهٔ Verify/Gap/Fix)
2. **استفادهٔ کاملاً مستقل (Standalone)** در هر پروژهٔ Web، Mobile، Backend، Desktop یا CLI بدون نیاز به `asf-v6`
3. **حذف باگ‌های لحظهٔ انتشار** با معماری ۴ لایهٔ تست و گیتِ Fail-Closed روی آرتیفکت نهایی

---

## ۱. مسئله‌ای که این معماری حل می‌کند

تست‌های واحدِ سبز و Code Review چندمرحله‌ای به‌تنهایی جلوی چهار دسته باگ را نمی‌گیرند:
1. **تستِ مقلدِ فرض پیاده‌سازی:** تست‌هایی که به‌جای رفتار واقعی میزبان، متن کانفیگ یا Mock/Transport ساختگی را چک می‌کنند.
2. **گم‌شدن داده در مرز ماژول‌ها:** هر بخش در تست واحد سبز است، اما پارامتر بین ورودی عمومی (CLI/API/MCP) و لایهٔ اجرا منتقل نمی‌شود.
3. **گسست بین `src/` و بستهٔ نهایی:** تست‌ها روی سورس محلی یا با ایمپورت مسیر مطلق اجرا می‌شوند، در حالی که بستهٔ منتشرشده (`tarball`، `MV3`، `wheel`، `ZIP`) فایل جاافتاده یا بیلد ناسازگار دارد.
4. **سبز شدنِ کاذب با `skip` یا فیلتر:** در نبودِ پیش‌نیاز (مثلاً شبیه‌ساز موبایل یا مرورگر)، تست `skip` می‌شود و خروجی همچنان سبز می‌ماند.

---

## ۲. دو حالت بهره‌برداری از Lydian (Standalone و ASF-v6)

هستهٔ `lydian` باید **۱۰۰٪ مستقل** بماند و اتصال به `asf-v6` صرفاً یک **لایهٔ آداپتور/پُل (Bridge)** در لبهٔ خروجی و CLI باشد.

```text
                    ┌──────────────────────────────────────────┐
                    │           Lydian Core Engine             │
                    │  (Manifest · Compiler · Runner ·         │
                    │   Adapters · Evidence · Artifact Gate)   │
                    └────────────────────┬─────────────────────┘
                                         │
                 ┌───────────────────────┴───────────────────────┐
                 ▼                                               ▼
┌─────────────────────────────────┐             ┌─────────────────────────────────┐
│     حالت ۱: کاملاً مستقل        │             │     حالت ۲: متصل به asf-v6      │
│         (Standalone)            │             │       (ASF Gate Bridge)         │
├─────────────────────────────────┤             ├─────────────────────────────────┤
│ • نصب از npm package / CLI      │             │ • فراخوانی از طریق Gate cmd     │
│ • بدون نیاز به Python / asf-v6  │             │ • پشتیبانی از {filter},         │
│ • تنظیم با app-manifest.yaml    │             │   {workdir}, {artifact}         │
│ • خروجی: evidence/<run_id>/     │             │ • خروجی AsfVerifyBridge:        │
│   (summary.json + HAR + trace)  │             │   verify-report.json (<64KiB)   │
│ • مناسب Web/Mobile/Backend/CLI  │             │   defects.json + telemetry.jsonl│
└─────────────────────────────────┘             └─────────────────────────────────┘
```

### الف) الزامات استفادهٔ کاملاً مستقل (Standalone)
* **بسته‌بندی واقعی به‌جای ایمپورت سورس:** در وضعیت فعلی (`private: true` و اشارهٔ `bin` به `./bin/lydian.ts`)، پروژه‌های مصرف‌کننده مجبور به لینک مستقیم یا ایمپورت مسیر مطلق از سورس می‌شوند. در معماری جدید:
  * خروجی کامپایل‌شده در `dist/` ساخته می‌شود و `bin` به `dist/bin/lydian.js` اشاره می‌کند.
  * ابزار به‌صورت بستهٔ استاندارد (`npm pack` / `npx lydian`) قابل نصب در هر مخزن یا محیط تمیز است.
* **عدم وابستگی اجباری به `asf-v6`:** هیچ دستور یا ماژولی در `doctor`، `compile`، `run` و `gate` نباید فرض کند که `asf-v6` یا Python روی سیستم نصب است.
* **پروفایل درایورهای اختیاری:** یک پروژهٔ Backend یا Web نباید به‌خاطر نبودِ Flutter/Android SDK خطا بدهد. `doctor` فقط درایورهایی را الزامی می‌داند که در `app-manifest.yaml` همان پروژه تعریف شده‌اند.

### ب) موتور انتزاعی و یکپارچهٔ گیت انتشار برای «هر پروژه» (`lydian init-gate` + `lydian release-gate`)
به‌جای نوشتن اسکریپت‌های تکراری در هر مخزن (وردپرس، پایتون، نود، داکر، موبایل)، خود `lydian` یک **رانرِ اعلانی و پروژه-آگنوستیک** ارائه می‌دهد ([src/gate/runner.ts](file:///Users/moeini/Dev/lydian/src/gate/runner.ts) و [src/gate/presets.ts](file:///Users/moeini/Dev/lydian/src/gate/presets.ts)):

1. **ساخت سریع قالب در هر مخزن جدید یا قدیمی:**
   `lydian init-gate --preset <npm-cli|python-wheel|wp-plugin|docker-web|mobile> --project <name>`
2. **اجرای کامل گیت روی بستهٔ نهایی با یک فرمان واحد:**
   `lydian release-gate --config release-gate.yaml --out release-gate.json`
3. **چیزهایی که خود موتور به‌صورت انتزاعی تضمین می‌کند (بدون کدنویسی در پروژهٔ هدف):**
   * بیلد یک‌باره (`artifact.build_cmd`)، محاسبهٔ `sha256` قبل **و** بعد از اجرا (تشخیص تغییر/بازسازی پنهانی آرتیفکت)؛
   * درایورهای Clean-Room آماده (`npm-tarball`، `python-wheel`، `zip-extract`، `custom`) + پاکسازی تضمینی (`teardown_cmd` در `finally`)؛
   * بررسی هویت بیلد در زمان اجرا (`identity_probe` ← تطبیق `running_build_id === expected_build_id`)؛
   * اجرای سناریوهای مثبت و کنترل منفی (`kind: positive | negative`, `expect_exit`, `assert_json`, `assert_stdout_regex`) با قانون Fail-Closed و حذف اسرار (`redactSecrets`).

### ج) الزامات هم‌ترازی کامل با `asf-v6`
در `asf-v6`، هر Derivative از طریق قرارداد `Gate` (در `packages/asf-factory/src/asf_factory/contracts.py`) با ۵ مرحله کار می‌کند:
`fast` ← `full` ← `acceptance` ← `package` ← `verify`

نگاشت دستورات Lydian به مراحل `asf-v6`:

| مرحله در `asf-v6` | دستور معادل در Lydian | نقش و شرط قبولی (Fail-Closed) |
| :--- | :--- | :--- |
| `fast` / `full` | `lydian doctor --manifest ... --strict` | بررسی پیش‌نیازهای اعلام‌شده در مانیفست بدون اجرای UI سنگین |
| `acceptance` | `lydian run --manifest ... --feature {filter} --strict` | اجرای سناریوی متناظر با ویژگی (`{filter}`)؛ `skip` یا `0` سناریو = شکست |
| `package` / `verify` | `lydian verify-asf --manifest ... --artifact {artifact}` | اجرای تست روی **آرتیفکت نهایی** (`{artifact}`) در محیط تمیز + نوشتن گزارش ASF |

#### قرارداد خروجی برای `asf-v6` و موتور گیت انتشار (`lydian gate` + `AsfVerifyBridge` v2)
* **قرارداد واحد گیت انتشار (هم‌تراز با [00-master-roadmap.fa.md](file:///Users/moeini/Dev/plans/testing/00-master-roadmap.fa.md)):** اسکیمای v2 خروجی `verify-report.json` و دستور جدید `lydian gate --required <yaml> --results <json>` فراتر از مسیرهای `/` وب عمل می‌کند و شامل `release_candidate` (`revision`, `artifact_digest`, `expected_build_id`)، `required_scenarios`، `scenario_results` (با `running_build_id`, `attempts`, `first_attempt_status`) و `gate_decision` است.
* **هم‌ترازی مسیر با `asf-v6`:** خروجی `verify-asf --run-dir <dir>` در مسیر واحد مورد انتظار [verify.py](file:///Users/moeini/Dev/asf-v6/packages/asf-factory/src/asf_factory/loop/verify.py) (`<run-dir>/logs/verify/verify-report.json`، `defects.json` و `telemetry.jsonl`) نوشته می‌شود و هرگونه fallback جعلی (مثل تولید `['/']` هنگام نبود شواهد) حذف می‌گردد.
* **محدودیت حجم و امنیت:** فایل `verify-report.json` زیر `64 KiB`، با حذف اسرار (`redactSecrets`) و دسترسی `0o600` نوشته می‌شود.
* **Heartbeat برای Watchdog:** در اجراهای طولانی، رویدادهای زنده در `telemetry.jsonl` ثبت می‌شوند تا Watchdog پروژهٔ `asf-v6` گیت را به‌عنوان گیرکرده (hung) متوقف نکند.
* **نگاشت وضعیت‌های ۷گانهٔ Lydian به Exit Code گیت‌های `asf-v6`:**
  * `passed` ← Exit Code `0` (قبول)
  * `failed` / `confirmed_defect` ← Exit Code `1` (رد و ارسال به `defects.json` با `defectFingerprint`)
  * `blocked` / `inconclusive` / `coverage_gap` / `not_attempted` ← در حالت عادیِ `acceptance` و `verify` (و با پرچم `--strict`) **هرگز سبز نمی‌شوند** (Exit Code غیرصفر) تا `asf-v6` نتواند با تستِ اجرا نشده مرحله را ببندد.

---

## ۳. معماری ۴ لایهٔ تست (هم برای خود Lydian، هم برای پروژه‌های هدف)

این ساختار در تمام پروژه‌ها (Web، Mobile، Backend، CLI، Extension) یکسان پیاده می‌شود تا هیچ لایه‌ای با لایهٔ دیگر اشتباه گرفته نشود:

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ لایه ۴: گیت آرتیفکت و محیط تمیز (release:gate)                         │
│ • بیلد یک‌بار ← نصب بستهٔ نهایی در محیط خالی ← چک Build ID ← Smoke واقعی │
├─────────────────────────────────────────────────────────────────────────┤
│ لایه ۳: جریان واقعی E2E (test:e2e)                                      │
│ • ۳ تا ۵ مسیر حیاتی (Golden Path) روی مرورگر/شبیه‌ساز/سرور واقعی       │
│ • بدون Mock داخلی؛ Fail-Closed روی skip یا نبود پیش‌نیاز                 │
├─────────────────────────────────────────────────────────────────────────┤
│ لایه ۲: قرارداد و مرز ماژول‌ها (test:contract)                          │
│ • ورودی عمومی (CLI/API/MCP/Schema) تا خروجی/DB واقعی بدون Mock میانی    │
│ • شکار باگ‌های گم‌شدن پارامتر و ناهماهنگی قرارداد                       │
├─────────────────────────────────────────────────────────────────────────┤
│ لایه ۱: منطق خالص (test:fast)                                           │
│ • فقط الگوریتم، پارسر، State Machine و اعتبارسنجی بدون I/O               │
│ • بدون تست کردن متن کانفیگ یا Wrapperهای ساده                           │
└─────────────────────────────────────────────────────────────────────────┘
```

### جزئیات هر لایه برای خود مخزن `lydian`
1. **لایه ۱ (`test:fast`):** تست کامپایلر Gherkin، تشخیص `@low-confidence`، `Evidence Trimmer`، `redactSecrets` و `defectFingerprint`.
2. **لایه ۲ (`test:contract`):**
   * اجرای CLI (`parseCliArgs` تا خروجی JSON و Exit Code) برای دستورات `doctor`, `run`, `verify-asf`.
   * تست `AsfVerifyBridge` (تضمین سقف ۶۴ کیلوبایت، تولید `defects.json` و `telemetry.jsonl`).
   * تست کامل pipeline کامپایل تا اجرا روی فیکسچر `sandbox-web` بدون Mock کردن لایهٔ میانی.
3. **لایه ۳ (`test:e2e`):**
   * **Web:** اجرای واقعی Playwright روی `sandbox-web` (با باگ‌های کاشته‌شده `SEEDED_BUGS=1..5`) و بررسی تولید Evidence Bundle کامل.
   * **Mobile (در پروفایل `mobile`):** اجرای واقعی سناریو روی شبیه‌ساز Flutter با Marionette/Patrol (بدون `MockTransport`).
4. **لایه ۴ (`release:gate`):**
   * ساخت بستهٔ واقعی (`npm pack` + `npm run build:recorder`).
   * نصب tarball در یک پوشهٔ موقتِ کاملاً خالی (خارج از مخزن `lydian`).
   * اجرای `lydian --version` و تطبیق شناسه/هش بیلد.
   * اجرای یک سناریوی کامل روی `sandbox-web` با نسخهٔ نصب‌شده و بررسی اکستنشن MV3 بیلدشده در پروفایل تمیز مرورگر.
   * **قانون غیرقابل مذاکره:** هیچ تستی در `release:gate` حق `skip` شدن ندارد.

---

## ۴. پنج قانون ضدباگ برای جلوگیری از «توهم اطمینان»

1. **قانون تطبیق هویت بیلد (Build Identity Verification):**
   هر آرتیفکتِ قابل نصب (CLI، اکستنشن Chrome، سرور یا اپ موبایل) باید یک شناسه/هش بیلد در خروجی `status`/`doctor` یا handshake برگرداند. گیت انتشار فقط زمانی سبز می‌شود که شناسهٔ نمونهٔ در حال اجرا با شناسهٔ آرتیفکتِ تازه‌ساخته‌شده یکی باشد.
2. **قانون منع اتصال سورسِ محلی در پروژه‌های مصرف‌کننده:**
   پروژه‌های کاربردی (مثل `didar`، `Digits-Clone`، `spot`) در تست‌های یکپارچه‌شان نباید سورس `lydian` را از مسیر مطلق دیسک ایمپورت کنند. اتصال باید از طریق **بستهٔ نصب‌شده (`tarball` / `npm` / `CLI`)** انجام شود تا خطاهای بسته‌بندی پیش از انتشار کشف شوند.
3. **قانون Fail-Closed در پروفایل انتشار (`--strict`):**
   فیلتر کردن یا `skip` تست‌های سنگین فقط در اجراهای سریع توسعه مجاز است. در `release:gate` و گیت‌های `acceptance`/`verify` در `asf-v6`، اگر حتی یک سناریوی الزامی `skip` شود، پیش‌نیاز غایب باشد یا صفر تست جمع‌آوری شود، خروجی `FAIL` است.
4. **شکستن اتاق پژواک AI در تست‌نویسی و بازبینی:**
   * تست‌های لایه ۲ و ۳ بر اساس **مشخصات رفتار (`app-manifest.yaml` + `.feature`)** و مستقل از جزئیات داخلی کد نوشته می‌شوند.
   * هر باگی که در محیط واقعی کشف شود، پیش از بستن باید یک **تست رگرسیون در ارزان‌ترین لایهٔ بازتولیدکننده** (لایه ۲، ۳ یا ۴) داشته باشد.
5. **تفکیک کامل نقش‌ها در دیباگ خودکار:**
   `Reproduction Agent` (اجرا و ثبت Evidence Bundle واقعی) ← `Investigation Agent` (خواندن فقط‌خواندنی کد و شواهد و نوشتن `investigation.md`) ← `Fix Agent` (اصلاح با TDD) ← بازگشت به `Reproduction Agent` مستقل برای تایید نهایی روی محیط واقعی.

---

## ۵. نقشهٔ پیاده‌سازی مرحله‌ای (Roadmap)

این سند معماری است و کدها در گام‌های بعدی بر اساس آن اصلاح می‌شوند:

* **فاز A (آماده‌سازی بستهٔ مستقل):** افزودن بیلد استاندارد TypeScript به `dist/`، تنظیم `bin` و `exports` در `package.json` و حذف نیاز مصرف‌کنندگان به ایمپورت مسیر سورس.
* **فاز B (حالت `--strict` و هویت بیلد):** افزودن پرچم `--strict` به `doctor`، `run` و `verify-asf` برای Fail-Closed کردن `coverage_gap`/`blocked`/صفر-تست، و افزودن `buildId` به خروجی `doctor` و `verify-report.json`.
* **فاز C (اسکریپت `release:gate`):** ساخت اسکریپت بسته‌بندی + نصب در محیط موقت تمیز + اجرای دود واقعی وب و اکستنشن MV3.
* **فاز D (اتصال تمیز به `asf-v6` و پروژه‌های مصرف‌کننده):** جایگزینی فراخوانی‌های مسیر مطلق با نسخهٔ پکیج‌شدهٔ `lydian` و اتصال مستقیم خروجی `AsfVerifyBridge` به گیت‌های `acceptance` و `verify` در `asf-v6`.
