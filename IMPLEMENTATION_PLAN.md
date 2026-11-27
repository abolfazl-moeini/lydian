# پلن اجرایی گام‌به‌گام سیستم E2E (`lydian`)

این سند، نسخه کامل و مستقیم‌الاجرای پلن پیاده‌سازی مخزن `/Users/moeini/Dev/lydian` است. هر فاز به تسک‌های اتمی (`T0.1` تا `T6.4`) شکسته شده و برای هر تسک، فایل‌های دقیق، تست شکست‌خورده اول (RED)، پیاده‌سازی حداقلی (GREEN) و دستور تایید مشخص شده است. هیچ فازی نباید پیش از پاس شدن کامل معیار قبولی (DoD) فاز قبل آغاز شود.

> نکته نام‌گذاری: در برخی مستندات اولیه نام مخزن `e2e` نوشته شده است؛ مسیر واقعی این پروژه `/Users/moeini/Dev/lydian` و دستور CLI آن `lydian` است. در گام `T0.1` این نام‌گذاری در مستندات مرجع هم یکدست می‌شود. تمام قراردادها با [AGENTS.md](./AGENTS.md)، [TOOLS.md](./TOOLS.md)، [ARCHITECTURE.md](./ARCHITECTURE.md)، [PRD.md](./PRD.md) و [POC_PLAN.md](./POC_PLAN.md) هم‌تراز شده‌اند.

> دامنه MVP و اقلام پس از MVP: ابزار `e2e-inc/e2e` (`agent.act` و `--strict-cache` که در [TOOLS.md](./TOOLS.md) و [ARCHITECTURE.md](./ARCHITECTURE.md) آمده است) عمداً برای فاز پس از MVP کنار گذاشته شده است تا هسته فاز ۰ تا ۶ روی اجرای قطعی و سبک (`Cucumber.js` + `Playwright` + درایورهای تخصصی) متمرکز بماند و ایجنت‌ها با دیدن نام آن در مستندات ابزار دچار سردرگمی نشوند.

---

## ۱. وضعیت محیط فعلی و پیش‌نیازها

بررسی محیط محلی روی دستگاه فعلی نشان می‌دهد:

| ابزار / مسیر | وضعیت فعلی | اقدام لازم |
| :--- | :--- | :--- |
| مسیر پروژه `/Users/moeini/Dev/lydian` | فقط ۸ فایل مستندات موجود است (هنوز `git` و `package.json` ندارد) | راه‌اندازی اولیه در `T0.1` |
| زمان‌اجرا `Node.js` و `npm` | نصب است (`Node v26.13.1`، `npm 11.20.0`؛ `pnpm` نصب نیست) | استفاده یکپارچه از `npm` و `package-lock.json` |
| ابزارهای صوت و موبایل محلی | `ffmpeg`، `flutter`، `adb`، `xcrun`، `cargo` و `brew` نصب هستند | بررسی خودکار در `lydian doctor` |
| ابزارهای `whisper.cpp` و `yek` | هنوز نصب نیستند | نصب محلی در فاز ۲ (`yek`) و فاز ۵ (`whisper-cpp`)؛ نبود آن‌ها در فازهای دیگر نباید اجرا را متوقف کند |
| مخزن بالادستی `/Users/moeini/Dev/asf-v6` | موجود است (`asf_factory.loop.verify` و `watchdog.py`) | اتصال دقیق به قرارداد واقعی `verify` در فاز ۶ |
| پروژه مرجع `/Users/moeini/Dev/spot` | موجود است (`apps/backend`، `apps/desktop`، `apps/mobile`) | تعریف مانیفست مرجع در فاز ۶ پس از تثبیت فیکسچر داخلی |

---

## ۲. قوانین غیرقابل نقض هنگام اجرای این پلن

1. **رعایت انضباط TDD:** برای هر تسک ابتدا تست شکست‌خورده بنویس، شکست آن را با دلیل مورد انتظار ببین، حداقل کد لازم را پیاده کن و سپس همه تست‌ها را سبز کن. در تاریخچه Git، کامیت `test(scope): ...` پیش از `feat(scope): ...` ثبت شود.
2. **حفظ اندازه کوچک ماژول‌ها:** هر فایل کد حداکثر ۳۰۰ خط، هر تابع حداکثر ۴۰ خط و هر Interface حداکثر ۷ متد داشته باشد. اگر فایلی بزرگ‌تر شد، پیش از ادامه آن را بشکن.
3. **جداسازی تست‌های Unit و Live:** تست‌های Unit (`npm test`) نباید هیچ وابستگی به شبکه، مرورگر واقعی، شبیه‌ساز موبایل یا سرور بیرونی داشته باشند؛ مرزهای بیرونی از طریق Dependency Injection جایگزین می‌شوند. تست‌های زنده فقط با دستور `npm run test:live` اجرا شوند.
4. **پرهیز از ابزارهای ممنوع:** نصب یا استفاده از `prooflinedev/cli`، `prooflinedev/mcp`، `CARBON Core`، `QAIA`، `TestZeus Hercules v2`، `BrowserSkill`، `OpenTest`، `Chorus BDD`، `AutoGherk`، `Specwright`، `Terminator` و ابزارهای SaaS بسته‌متن مطلقاً ممنوع است.
5. **محافظت از کلیدها و داده‌های حساس:** هرگونه Token، Cookie، هدر `Authorization` و پسورد باید پیش از ذخیره در `summary.json`، `network.har` یا لاگ‌ها توسط ماژول `redact` سانسور شود.
6. **گزارش صادقانه محدودیت محیط:** اگر ابزار پلتفرمی (مثل شبیه‌ساز موبایل یا مجوز Accessibility مک) در دسترس نبود، تست نباید Pass دروغین بدهد یا کرش نامفهوم کند؛ وضعیت رسمی `coverage_gap` یا `blocked` ثبت شود.

---

## ۳. ساختار نهایی پوشه‌ها و قرارداد CLI

### ۳.۱ ساختار پوشه‌های مخزن `/Users/moeini/Dev/lydian`

```text
lydian/
├── AGENTS.md
├── ARCHITECTURE.md
├── IMPLEMENTATION_PLAN.md
├── POC_PLAN.md
├── PRD.md
├── README.md
├── RESEARCH_AND_TOOLING.md
├── TOOLS.md
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── eslint.config.mjs
├── cucumber.mjs
├── bin/
│   └── lydian.ts                        # نقطه ورود CLI
├── src/
│   ├── cli/
│   │   ├── index.ts                     # مسیریابی زیرفرمان‌ها و کدهای خروج
│   │   ├── doctor.ts                    # بررسی پیش‌نیازهای محلی و خروجی JSON
│   │   └── run-command.ts               # اجرای سناریو در حالت spec یا exploratory
│   ├── core/
│   │   ├── manifest.ts                  # بارگذاری و اعتبارسنجی Zod برای app-manifest.yaml
│   │   ├── adapter.ts                   # اینترفیس TargetAdapter (۶ متد) و تایپ‌های پایه
│   │   ├── context.ts                   # SharedTestContext (sessions، vars، correlationId)
│   │   ├── status.ts                    # ۷ وضعیت رسمی، اسکیمای summary.json و محاسبه fingerprint
│   │   ├── proof-gate.ts                # دروازه اثبات ۴لایه (Reload + Network/Console + API + Cross-Session)
│   │   ├── state-model.ts               # مدل XState برای تست مسیرهای منفی و انتقال غیرمجاز
│   │   └── reconfirm.ts                 # بازتولید مستقل در نشست تمیز برای تعیین confirmed_defect
│   ├── adapters/
│   │   ├── registry.ts                  # مسیریاب Target به درایور متناظر
│   │   ├── web-playwright.ts            # درایور وب چندسشن + هدر Correlation + APIRequestContext
│   │   ├── web-devtools.ts              # پل شواهد عمیق Chrome DevTools MCP/CLI
│   │   ├── mobile-flutter.ts            # درایور فلاتر (Marionette MCP + Dart MCP + خروجی Patrol)
│   │   ├── mobile-native.ts             # درایور موبایل Native (Callstack Agent Device + ADB/MobileBuildMCP)
│   │   ├── desktop-native.ts            # درایور دسکتاپ (xa11y + Peekaboo مک + stdout/stderr)
│   │   ├── desktop-visual-fallback.ts   # قلاب Midscene.js فقط برای گام‌های دارای تگ @visual
│   │   └── desktop-electron.ts          # اتصال اختیاری Electron (WebdriverIO + Node Inspector)
│   ├── evidence/
│   │   ├── redact.ts                    # سانسور توکن‌ها، کلیدها و هدرهای حساس
│   │   ├── bundler.ts                   # ساخت پوشه evidence/<run_id>/ و telemetry.jsonl
│   │   ├── trimmer.ts                   # فشرده‌سازی L0 تا L3 با محافظت از خطاها و صوت
│   │   ├── shape-summary.ts             # خلاصه‌سازی ساختاری آرایه‌های حجیم JSON
│   │   └── context-pack.ts              # اتصال به yek برای ساخت Context Pack از Stack Trace
│   ├── compiler/
│   │   ├── stt-adapter.ts               # پل محلی /audio/transcriptions به whisper.cpp (/inference)
│   │   ├── ingest-server.ts             # وب‌هوک محلی /api/ingest برای دریافت آرشیو رکوردر وب
│   │   ├── scenario-builder.ts          # تبدیل متن/ضبط + manifest به scenario.json و questions.json
│   │   ├── gherkin-emitter.ts           # تولید فایل .feature استاندارد با تگ @low-confidence
│   │   └── step-linter.ts               # بررسی انطباق گام‌ها با Step Catalog (گزارش unmapped step)
│   ├── integrations/
│   │   └── asf-bridge.ts                # خروجی سازگار با asf-v6 (verify-report.json، Heartbeat و circuit breaker)
│   └── steps/
│       ├── world.ts                     # اتصال Cucumber World به SharedTestContext و AdapterRegistry
│       └── common.steps.ts              # گام‌های استاندارد چندپلتفرمی و چندکاربره (فارسی و انگلیسی)
├── recorder-extension/                  # فورک هرس‌شده session-recorder-chrome-extension (فاز ۵)
├── features/
│   ├── sandbox-workflow.feature         # سناریوی مرجع روی فیکسچر داخلی
│   └── spot-reference.feature           # سناریوی مرجع برای پروژه spot
├── manifests/
│   ├── sandbox.manifest.yaml            # مانیفست فیکسچر داخلی
│   └── spot.manifest.yaml               # مانیفست پروژه مرجع spot
└── tests/
    ├── unit/                            # تست‌های سریع بدون شبکه و مرورگر
    ├── integration/                     # تست‌های ترکیبی روی فیکسچر محلی
    ├── live/                            # تست‌های زنده روی موبایل، دسکتاپ و spot (اجرا با test:live)
    └── fixtures/
        └── sandbox-web/                 # وب‌اپ آزمایشی چندکاربره با ۵ باگ کاشته‌شده قابل تنظیم
```

### ۳.۲ قرارداد فرمان‌های CLI و کدهای خروج

| فرمان | کاربرد | کدهای خروج |
| :--- | :--- | :--- |
| `lydian doctor [--manifest <path>] [--json]` | بررسی ابزارهای نصب‌شده، مرورگر Playwright، `ffmpeg`، `yek`، `whisper-server`، `flutter`، `xa11y` و (در صورت دادن `--manifest`) اعتبارسنجی فایل `app-manifest.yaml` | `0` آماده، `2` نقص پیش‌نیاز حیاتی یا خطای مانیفست |
| `lydian run --manifest <path> --feature <path> [--mode spec\|exploratory] [--out <dir>] [--reconfirm]` | اجرای یکپارچه سناریوی Gherkin، اعمال دروازه ۴لایه و تولید Evidence Bundle | `0` وضعیت `passed`، `1` وضعیت `failed` یا `confirmed_defect`، `2` وضعیت `blocked`، `coverage_gap` یا خطای پیکربندی |
| `lydian compile --manifest <path> (--text <file> \| --audio <file> \| --recording <zip>) --out <dir>` | تولید `scenario.json`، `questions.json` و فایل `.feature` به همراه چک `Step Catalog` | `0` تولید بدون ابهام، `3` تولید با گام‌های `@low-confidence` نیازمند پاسخ کاربر، `2` خطای ورودی |
| `lydian ingest --port <port> --out <dir>` | راه‌اندازی وب‌هوک محلی برای دریافت ضبط دستی از اکستنشن کروم | اجرا تا سیگنال توقف |
| `lydian pack-context --evidence <dir> --repo <path> --out <file>` | استخراج فایل‌های مرتبط با خطا و تولید Context Pack با `yek` | `0` موفق، `2` نبود `yek` یا شواهد |
| `lydian verify-asf --manifest <path> --feature <path> --run-dir <asf_run_dir>` | اجرای تست و تولید گزارش سازگار با `asf_factory.loop.verify` | مطابق کدهای `lydian run` |

---

## ۴. قراردادهای قفل‌شده هسته (پیش از شروع کدنویسی)

### ۴.۱ اینترفیس `TargetAdapter` (دقیقاً ۶ متد، مطابق سقف ۷ متد)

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

### ۴.۲ وضعیت‌های رسمی ۷گانه و اسکیمای `summary.json`

وضعیت هر گام و کل اجرا فقط یکی از این ۷ مقدار است:
`passed` · `failed` · `blocked` · `not_attempted` · `inconclusive` · `coverage_gap` · `confirmed_defect`

ساختار ثابت `summary.json` در پوشه `evidence/<run_id>/`:

```json
{
  "run_id": "20261127-190000-a1b2",
  "mode": "spec",
  "status": "confirmed_defect",
  "correlation_id": "e2e-9f8c...",
  "feature_file": "features/sandbox-workflow.feature",
  "started_at": "2026-11-27T19:00:00.000Z",
  "finished_at": "2026-11-27T19:00:14.250Z",
  "counts": {
    "passed": 8,
    "failed": 0,
    "confirmed_defect": 1,
    "blocked": 0,
    "not_attempted": 2,
    "inconclusive": 0,
    "coverage_gap": 0
  },
  "defects": [
    {
      "step_id": "05-applicant-approve-denied",
      "feature_line": 25,
      "actor": "applicant",
      "target": "web_portal",
      "status": "confirmed_defect",
      "fingerprint": "sha256:...",
      "proof_layers": {
        "ui_after_reload": false,
        "network_and_console": false,
        "backend_api": false,
        "cross_session": true
      },
      "evidence_dir": "steps/05-applicant-approve-denied"
    }
  ]
}
```

### ۴.۳ قرارداد هم‌سویی با `asf-v6` (`verify.py` و `watchdog.py`)

بر اساس کد واقعی `/Users/moeini/Dev/asf-v6/packages/asf-factory/src/asf_factory/loop/verify.py`:
- فایل `telemetry.jsonl` باید حداقل هر ۱۵ ثانیه در طول اجرای تست، یک خط JSON شامل `ts`، `run_id`، `event` (`heartbeat` | `phase_start` | `step_done` | `run_end`)، `step_id` و `status` ثبت کند تا Watchdog غیرمخرب `asf-v6` (`INACTIVITY_WATCHDOG_S = 600`) اجرای زنده را متوقف‌شده فرض نکند.
- پل `asf-bridge.ts` باید خروجی `verify-report.json` (با حجم زیر ۶۴ کیلوبایت) شامل فیلدهای `passed`، `routes`، `visited`، `errors` و `runtime_log_evidence` تولید کند تا مستقیم توسط تابع `_valid_browser_report` در `asf-v6` اعتبارسنجی شود.

---

## ۵. پلن اجرایی فاز به فاز (فاز ۰ تا فاز ۶)

### فاز ۰: اسکلت پروژه، تنظیمات و قراردادهای هسته (۱ تا ۲ روز)

**پیش‌نیاز ورودی:** نصب بودن `Node.js` و `npm` در مسیر `/Users/moeini/Dev/lydian`.

#### تسک `T0.1`: راه‌اندازی مخزن Git، یکدست‌سازی نام پروژه، TypeScript، Vitest و ESLint
- **فایل‌ها:** `package.json`، `tsconfig.json`، `vitest.config.ts`، `eslint.config.mjs`، `.gitignore`، `bin/lydian.ts`، `src/cli/index.ts`، `tests/unit/cli.test.ts`، به همراه به‌روزرسانی نام پروژه در `AGENTS.md`، `README.md`، `PRD.md` و `ARCHITECTURE.md`
- **تست قرمز اول (RED):** نوشتن تست در `tests/unit/cli.test.ts` که بررسی کند اجرای `parseCliArgs(['--help'])` راهنما را برمی‌گرداند و دستور نامعتبر کد خروج `2` می‌دهد.
- **پیاده‌سازی حداقلی (GREEN):** اجرای `git init`، ایجاد `.gitignore` (حذف `node_modules/`، `dist/`، `evidence/`، `*.env`)، یکدست‌سازی نام پروژه از `e2e` (`/Users/moeini/Dev/e2e`) به `lydian` (`/Users/moeini/Dev/lydian`) در `AGENTS.md`، `README.md`، `PRD.md` و `ARCHITECTURE.md`، تنظیم ESM با `tsconfig.json` (`strict: true`)، نصب وابستگی‌های پایه (`zod`، `yaml`، `vitest`، `typescript`، `tsx`، `eslint`) و ساخت اسکلت CLI در `src/cli/index.ts`.
- **دستور تایید:** `npm run typecheck && npm run lint && npm test`

#### تسک `T0.2`: بارگذاری و اعتبارسنجی `app-manifest.yaml`
- **فایل‌ها:** `src/core/manifest.ts`، `tests/unit/manifest.test.ts`
- **تست قرمز اول (RED):** تست‌های اعتبارسنجی برای مانیفست معتبر (شامل `web`، `mobile_flutter`، `desktop_native` و `http`)، خطای نامفهوم نبودن در صورت حذف `reset_hook` یا ارجاع `actor.allowed_targets` به هدف ناموجود، و رد کردن فیلدهای ناشناخته.
- **پیاده‌سازی حداقلی (GREEN):** پیاده‌سازی اسکیمای Zod با `loadManifest(filePath)` و `parseManifest(rawYaml)` در کمتر از ۱۵۰ خط.
- **دستور تایید:** `npx vitest run tests/unit/manifest.test.ts`

#### تسک `T0.3`: قرارداد `TargetAdapter` و کلاس `SharedTestContext`
- **فایل‌ها:** `src/core/adapter.ts`، `src/core/context.ts`، `tests/unit/context.test.ts`
- **تست قرمز اول (RED):** تست‌های ثبت و بازیابی Session با کلید `actor:target`، جلوگیری از تداخل Session دو Actor مختلف، جایگذاری الگوهای `$item_id` و `${item_id}` در رشته‌ها و آبجکت‌ها، خطا روی متغیر تعریف‌نشده، و تولید `correlationId` یکتا با پیشوند `e2e-`.
- **پیاده‌سازی حداقلی (GREEN):** تعریف دقیق اینترفیس ۶متده `TargetAdapter` و پیاده‌سازی `SharedTestContext` به همراه تابع `interpolate(template, vars)`.
- **دستور تایید:** `npx vitest run tests/unit/context.test.ts`

#### تسک `T0.4`: وضعیت‌های ۷گانه، اسکیمای `summary.json` و دستور `lydian doctor`
- **فایل‌ها:** `src/core/status.ts`، `src/cli/doctor.ts`، `tests/unit/status.test.ts`، `tests/unit/doctor.test.ts`
- **تست قرمز اول (RED):** تست تجمیع وضعیت کل اجرا (قانون اولویت: اگر حتی یک `confirmed_defect` یا `failed` باشد، وضعیت کل هرگز `passed` نمی‌شود؛ اگر فقط `coverage_gap` یا `blocked` باشد، همان گزارش می‌شود)، تست محاسبه پایدار `fingerprint`، تست خروجی JSON دستور `doctor` با Injector فیک برای باینری‌ها، و تست اعتبارسنجی فایل با `--manifest <path>` (کد خروج `2` در صورت نامعتبر بودن مانیفست).
- **پیاده‌سازی حداقلی (GREEN):** تعریف enum هفت‌گانه، اعتبارسنجی Zod برای `summary.json`، تولید `fingerprint` با SHA-256 و پیاده‌سازی `runDoctor(probeFn, manifestPath?)` با پشتیبانی از `--manifest`.
- **دستور تایید:** `npm run typecheck && npm run lint && npm test && npx tsx bin/lydian.ts doctor --json`

**معیار قبولی فاز ۰ (DoD):**
- تمام فایل‌های زیر `src/core/` زیر ۲۰۰ خط و دارای پوشش تست Unit صددرصدی باشند.
- دستور `npx tsx bin/lydian.ts doctor --json` گزارش دقیق ابزارهای نصب‌شده و نصب‌نشده سیستم فعلی را برگرداند.

---

### فاز ۱: فیکسچر آزمایشی، درایور وب چندکاربره، دروازه اثبات ۴لایه و State Model (۲ تا ۳ روز)

**پیش‌نیاز ورودی:** پاس شدن کامل فاز ۰ و نصب `@playwright/test`، `@cucumber/cucumber` و `xstate`.

#### تسک `T1.1`: فیکسچر داخلی چندکاربره (`sandbox-web`) با ۵ باگ کاشته‌شده قابل تنظیم
- **فایل‌ها:** `tests/fixtures/sandbox-web/server.ts`، `tests/fixtures/sandbox-web/store.ts`، `manifests/sandbox.manifest.yaml`، `tests/unit/sandbox-server.test.ts`
- **تست قرمز اول (RED):** تست API و صفحات HTML فیکسچر برای احراز هویت مستقل `applicant` و `reviewer` (کوکی مجزا)، پیش‌شرط `X` پیش از صفحه `C`، ایجاد آیتم در جدول `D`، رد تایید توسط `applicant` با `HTTP 403`، تایید توسط `reviewer`، ثبت Audit Trail و عملکرد `POST /__test/reset`. همچنین تست فعال‌سازی جداگانه ۵ باگ کاشته‌شده با متغیر محیطی `SEEDED_BUGS=1..5` (۱: عبور از دسترسی، ۲: خطای ۵۰۰ در تایید، ۳: پذیرش فرم خالی، ۴: پوشش دکمه تایید در CSS/RTL، ۵: کش کهنه پس از Refresh).
- **پیاده‌سازی حداقلی (GREEN):** ساخت سرور HTTP سبک با Node داخلی (`node:http`) بدون وابستگی اضافه که هر دو رابط UI ساده و API را سرو کند.
- **دستور تایید:** `npx vitest run tests/unit/sandbox-server.test.ts`

#### تسک `T1.2`: درایور وب چندسشن Playwright و پل DevTools
- **فایل‌ها:** `src/adapters/registry.ts`، `src/adapters/web-playwright.ts`، `src/adapters/web-devtools.ts`، `tests/integration/web-playwright.test.ts`
- **تست قرمز اول (RED):** تست باز کردن هم‌زمان دو `BrowserContext` مجزا (`applicant` و `reviewer`) روی فیکسچر `sandbox-web`، تایید تزریق خودکار هدر `X-E2E-Correlation-ID` در تمام درخواست‌ها، ثبت خطاهای Console و پاسخ‌های شبکه (`status >= 400`)، و فراخوانی `APIRequestContext` بدون دخالت در کوکی Actor مقابل.
- **پیاده‌سازی حداقلی (GREEN):** پیاده‌سازی `WebPlaywrightAdapter` مطابق `TargetAdapter` با مدیریت کامل Lifecycle و بستن تمیز Contextها در `closeSession`. افزودن ماژول کمکی `web-devtools.ts` برای استخراج بدنه Request/Response و پیام‌های Console در صورت اتصال Chrome DevTools MCP/CLI.
- **دستور تایید:** `npx vitest run tests/integration/web-playwright.test.ts`

#### تسک `T1.3`: دروازه اثبات ۴لایه و حفاظت از `Specification Mode`
- **فایل‌ها:** `src/core/proof-gate.ts`، `tests/unit/proof-gate.test.ts`
- **تست قرمز اول (RED):** تست ۴ سناریوی شکست عمدی: (۱) تغییر UI پس از Hard Reload ناپدید شود، (۲) درخواست شبکه کد ۵۰۰ یا خطای Console داشته باشد، (۳) وضعیت API با UI هم‌خوان نباشد، (۴) نشست Actor دوم پس از Refresh وضعیت جدید را نبیند. در تمام این ۴ حالت، خروجی `ProofGate.verify()` باید `passed: false` باشد و دقیقاً مشخص کند کدام لایه شکست خورده است.
- **پیاده‌سازی حداقلی (GREEN):** پیاده‌سازی `ProofGate` با اجرای اجباری هر ۴ چک و ممنوعیت حذف گام یا دور زدن UI در حالت `mode: "spec"`.
- **دستور تایید:** `npx vitest run tests/unit/proof-gate.test.ts`

#### تسک `T1.4`: اتصال Cucumber.js، گام‌های استاندارد و مدل مسیرهای منفی XState
- **فایل‌ها:** `cucumber.mjs`، `src/steps/world.ts`، `src/steps/common.steps.ts`، `src/core/state-model.ts`، `features/sandbox-workflow.feature`، `tests/integration/cucumber-runner.test.ts`
- **تست قرمز اول (RED):** تست اجرای فایل `features/sandbox-workflow.feature` با دو نقش هم‌زمان در حالت سالم (خروجی `passed`) و در حالت فعال بودن باگ شماره ۱ و شماره ۲ روی `sandbox-web` (خروجی قطعی `failed` بدون هیچ Pass دروغین). همچنین تست ماشین وضعیت `XState` که حداقل ۲ انتقال غیرمجاز (تایید توسط `applicant` و باز کردن صفحه `C` بدون پیش‌شرط `X`) را بررسی کند.
- **پیاده‌سازی حداقلی (GREEN):** پیاده‌سازی `LydianWorld`، گام‌های پایه (`Given/When/Then` با پشتیبانی فارسی و انگلیسی)، مدل XState برای چرخه حیات آیتم، و اتصال فرمان `lydian run`.
- **دستور تایید:** `npx vitest run tests/integration/cucumber-runner.test.ts`

**معیار قبولی فاز ۱ (DoD):**
- سناریوی دوکاربره `features/sandbox-workflow.feature` روی `sandbox-web` بدون خطا اجرا و با هر ۴ لایه اثبات تایید شود.
- با فعال کردن هرکدام از باگ‌های `SEEDED_BUGS=1` یا `SEEDED_BUGS=2`، دستور `lydian run --mode spec` با کد خروج `1` متوقف شود (۰٪ False-Pass).

---

### فاز ۲: بسته شواهد (Evidence Bundle)، سانسور، فشرده‌سازی L0 تا L3 و اتصال `yek` (۲ روز)

**پیش‌نیاز ورودی:** پاس شدن فاز ۱. برای آزمایش واقعی `pack-context` نصب `yek` (`cargo install yek` یا باینری رسمی) انجام شود.

#### تسک `T2.1`: ماژول سانسور داده‌های حساس (`redact.ts`)
- **فایل‌ها:** `src/evidence/redact.ts`، `tests/unit/redact.test.ts`
- **تست قرمز اول (RED):** تست سانسور هدرهای `Authorization: Bearer ...`، `Cookie`، `Set-Cookie`، کلیدهای `api_key`، `password`، `secret`، `token` در رشته‌های متنی، آبجکت‌های تو در تو و ساختار HAR.
- **پیاده‌سازی حداقلی (GREEN):** پیاده‌سازی تابع بازگشتی `redactSecrets(input)` و `redactString(text)` با جایگزینی `[REDACTED]`.
- **دستور تایید:** `npx vitest run tests/unit/redact.test.ts`

#### تسک `T2.2`: سازنده بسته شواهد (`bundler.ts`) و فایل `telemetry.jsonl`
- **فایل‌ها:** `src/evidence/bundler.ts`، `tests/unit/bundler.test.ts`
- **تست قرمز اول (RED):** تست ساخت ساختار کامل `evidence/<run_id>/` شامل `summary.json`، `telemetry.jsonl` (هر خط JSON معتبر شامل `ts`، `event`، `step_id`) و پوشه `steps/<step_id>/` (`before.png`، `after.png`، `network.har`، `console.log`، `assertion.json`) با اطمینان از اجرای `redact` پیش از نوشتن روی دیسک.
- **پیاده‌سازی حداقلی (GREEN):** پیاده‌سازی `EvidenceBundler` با نوشتن اتمی فایل‌ها (temp file + rename) تا در صورت قطع ناگهانی فایل نیمه‌کاره باقی نماند.
- **دستور تایید:** `npx vitest run tests/unit/bundler.test.ts`

#### تسک `T2.3`: فشرده‌سازی شواهد (`trimmer.ts`) و خلاصه‌ساز JSON (`shape-summary.ts`)
- **فایل‌ها:** `src/evidence/trimmer.ts`، `src/evidence/shape-summary.ts`، `tests/unit/trimmer.test.ts`، `tests/unit/shape-summary.test.ts`
- **تست قرمز اول (RED):**
  - تست `shape-summary`: آرایه ۲۰۰ عنصری به رشته فشرده `Array(200) of { id: number, status: string, ... }` تبدیل شود بدون از دست رفتن نام کلیدها.
  - تست `trimmer`: در سطوح `L0` (خام) تا `L3` (حداکثر فشرده‌سازی برای LLM)، رویدادهای تکراری حذف شوند اما رویدادهای دارای `protected: true` (خطای Console، کد HTTP `>= 400`، تایم‌استمپ صوت و درخواست‌های مرتبط با `linkedRequestId`) هرگز حذف نشوند و حجم خروجی زیر بودجه کاراکتری تعیین‌شده (پیش‌فرض ۱۶ کیلوبایت) بماند.
- **پیاده‌سازی حداقلی (GREEN):** پیاده‌سازی `summarizeJsonShape` و `trimEvidence(events, level, maxChars)`.
- **دستور تایید:** `npx vitest run tests/unit/trimmer.test.ts tests/unit/shape-summary.test.ts`

#### تسک `T2.4`: پل `yek` برای ساخت Context Pack جهت `Investigation Agent`
- **فایل‌ها:** `src/evidence/context-pack.ts`، `tests/unit/context-pack.test.ts`
- **تست قرمز اول (RED):** تست استخراج مسیر فایل‌های سورس از Stack Trace خطا، فراخوانی `yek` (با Executor تزریق‌شده در تست Unit) برای تولید `context-pack.md`، و برگرداندن وضعیت ساختاریافته `coverage_gap` در صورت نصب نبودن `yek`.
- **پیاده‌سازی حداقلی (GREEN):** پیاده‌سازی `buildContextPack` و اتصال به فرمان `lydian pack-context`.
- **دستور تایید:** `npx vitest run tests/unit/context-pack.test.ts`

**معیار قبولی فاز ۲ (DoD):**
- اجرای `lydian run` روی `sandbox-web` با `SEEDED_BUGS=2` پوشه کامل `evidence/<run_id>/` را بسازد.
- هیچ توکن یا کوکی خام در فایل‌های خروجی وجود نداشته باشد.
- خروجی فشرده L3 زیر ۱۶ کیلوبایت باشد و خطای HTTP 500 را به همراه `linkedRequestId` حفظ کند.

---

### فاز ۳: درایورهای موبایل (Flutter و Native) (۳ روز)

**پیش‌نیاز ورودی:** پاس شدن فاز ۲. وجود `flutter` و `adb`/`xcrun` (در محیط فعلی نصب هستند) برای تست‌های Live؛ تست‌های Unit بدون شبیه‌ساز اجرا می‌شوند.

#### تسک `T3.1`: کلاینت MCP و درایور Flutter (`mobile-flutter.ts`)
- **فایل‌ها:** `src/adapters/mcp-client.ts`، `src/adapters/mobile-flutter.ts`، `tests/unit/mobile-flutter.test.ts`
- **تست قرمز اول (RED):** با یک Fake MCP Transport، تست اتصال به `Marionette MCP` (اجرای `tap`، `enterText`، `getWidgetTree`) و `Dart & Flutter MCP Server` (خواندن `get_runtime_errors` و `get_widget_tree`)، جمع‌آوری `widget-tree.json` و `runtime-errors.log` در `collectEvidence`، و برگرداندن `coverage_gap` در صورت در دسترس نبودن سرور MCP.
- **پیاده‌سازی حداقلی (GREEN):** پیاده‌سازی `McpStdioClient` سبک و `FlutterMobileAdapter` مطابق `TargetAdapter`.
- **دستور تایید:** `npx vitest run tests/unit/mobile-flutter.test.ts`

#### تسک `T3.2`: مولد تست قطعی Patrol 4.0 برای CI بدون مصرف توکن
- **فایل‌ها:** `src/adapters/patrol-emitter.ts`، `tests/unit/patrol-emitter.test.ts`
- **تست قرمز اول (RED):** تست تبدیل گام‌های تاییدشده یک سناریوی فلاتر (شامل دیالوگ‌های Native مثل Permission) به فایل استاندارد `integration_test/*_test.dart` سازگار با Patrol 4.0 و بررسی نحو خروجی.
- **پیاده‌سازی حداقلی (GREEN):** پیاده‌سازی `emitPatrolTest(scenario)` برای قفل کردن تست‌های رگرسیون فلاتر در CI.
- **دستور تایید:** `npx vitest run tests/unit/patrol-emitter.test.ts`

#### تسک `T3.3`: درایور موبایل Native (`mobile-native.ts`) با Callstack Agent Device
- **فایل‌ها:** `src/adapters/mobile-native.ts`، `tests/unit/mobile-native.test.ts`
- **تست قرمز اول (RED):** تست فراخوانی API نودجی‌اس `agent-device` (تزریق‌شده در تست Unit) برای راه‌اندازی Session، تعامل با المان‌ها، و جمع‌آوری لاگ از `adb logcat` (اندروید) یا `MobileBuildMCP` / `xcrun simctl` (iOS) در `collectEvidence`. ثبت صریح هشدار محدودیت Network Inspection روی موبایل Native در متادیتای شواهد.
- **پیاده‌سازی حداقلی (GREEN):** پیاده‌سازی `NativeMobileAdapter` مطابق `TargetAdapter` و ثبت هر دو درایور در `AdapterRegistry`.
- **دستور تایید:** `npx vitest run tests/unit/mobile-native.test.ts`

#### تسک `T3.4`: تست یکپارچه انتقال Context بین وب و موبایل (`$item_id`)
- **فایل‌ها:** `tests/integration/cross-platform-web-mobile.test.ts`، `tests/live/flutter-smoke.test.ts`
- **تست قرمز اول (RED):** اجرای یک فایل `.feature` واحد که در گام اول روی `web_portal` آیتم بسازد و `$item_id` را ذخیره کند، در گام دوم همان `$item_id` را به درایور موبایل تحویل دهد و تایید کند، و در گام سوم نتیجه تایید را پس از Hard Reload در وب بررسی نماید.
- **پیاده‌سازی حداقلی (GREEN):** تکمیل نگاشت گام‌های چندپلتفرمی در `src/steps/common.steps.ts` و افزودن تست Smoke زنده برای شبیه‌ساز فلاتر تحت `npm run test:live`.
- **دستور تایید:** `npx vitest run tests/integration/cross-platform-web-mobile.test.ts`

**معیار قبولی فاز ۳ (DoD):**
- یک سناریوی `.feature` واحد بدون شکستن به تست‌های جدا بین `web_portal` و `mobile_app` جابه‌جا شود و `$item_id` را منتقل کند.
- شواهد فلاتر شامل `widget-tree.json` و `runtime-errors.log` در `evidence/<run_id>/steps/` ذخیره شوند.

---

### فاز ۴: درایورهای دسکتاپ (Native، Visual Fallback و Electron) (۲ تا ۳ روز)

**پیش‌نیاز ورودی:** پاس شدن فاز ۳.

#### تسک `T4.1`: درایور دسکتاپ Native با `@crowecawcaw/xa11y` (با Fallback به CLI) و پشتیبانی Peekaboo مک
- **فایل‌ها:** `src/adapters/desktop-native.ts`، `tests/unit/desktop-native.test.ts`
- **تست قرمز اول (RED):** تست پیدا کردن پنجره و المان‌ها از طریق لایه تزریق‌شده `xa11y` (Accessibility Tree)، تست مسیر جایگزین (Fallback) به اجرای باینری CLI مستقل `xa11y` در صورت خطای لود شدن Native Addon روی `Node v26`، ضبط لاگ `stdout/stderr` پروسه اپلیکیشن دسکتاپ در `collectEvidence`، اسکرین‌شات از طریق `Peekaboo` روی macOS در صورت موجود بودن، گزارش `blocked` در صورت نداشتن مجوز Accessibility مک، و گزارش `coverage_gap` در صورت نبود هر دو مسیر Native و CLI.
- **پیاده‌سازی حداقلی (GREEN):** پیاده‌سازی `DesktopNativeAdapter` مطابق `TargetAdapter` با لایه Transport قابل تعویض (`NativeXa11yTransport` و `CliXa11yTransport`).
- **دستور تایید:** `npx vitest run tests/unit/desktop-native.test.ts`

#### تسک `T4.2`: قلاب کنترل‌شده Visual Fallback (`Midscene.js`) فقط برای تگ `@visual`
- **فایل‌ها:** `src/adapters/desktop-visual-fallback.ts`، `tests/unit/desktop-visual-fallback.test.ts`
- **تست قرمز اول (RED):** تست این قانون سخت‌گیرانه که هر گام بدون تگ `@visual` هرگز نباید به `Midscene.js` ارسال شود (باید خطای صریح بدهد)؛ و گام‌های دارای `@visual` (مثل بررسی Canvas یا واترمارک ویدیو) فقط از طریق این قلاب اجرا شوند و اسکرین‌شات قبل و بعد را در Evidence Bundle ذخیره کنند.
- **پیاده‌سازی حداقلی (GREEN):** پیاده‌سازی `VisualFallbackExecutor` و اتصال آن به `DesktopNativeAdapter`.
- **دستور تایید:** `npx vitest run tests/unit/desktop-visual-fallback.test.ts`

#### تسک `T4.3`: درایور اختیاری Electron (WebdriverIO / CDP + Node Inspector)
- **فایل‌ها:** `src/adapters/desktop-electron.ts`، `tests/unit/desktop-electron.test.ts`
- **تست قرمز اول (RED):** تست اتصال به Renderer از طریق CDP و جمع‌آوری Stack Trace پروسه Main از طریق Node Inspector همراه با تزریق `X-E2E-Correlation-ID` روی IPC.
- **پیاده‌سازی حداقلی (GREEN):** پیاده‌سازی `ElectronDesktopAdapter` و ثبت درایورهای دسکتاپ در `AdapterRegistry`.
- **دستور تایید:** `npx vitest run tests/unit/desktop-electron.test.ts`

**معیار قبولی فاز ۴ (DoD):**
- یک سناریوی `.feature` واحد بین `desktop_app` و `web_portal` اجرا شود و تغییر وضعیت را در هر دو محیط ثبت و تایید کند.
- گام‌های بدون تگ `@visual` هرگز به `Midscene.js` نروند.

---

### فاز ۵: فورک هرس‌شده رکوردر وب و پایپلاین `Voice / Recording → Gherkin` (۴ تا ۵ روز)

**پیش‌نیاز ورودی:** پاس شدن فاز ۴، نصب `whisper.cpp` محلی (`brew install whisper-cpp` + مدل `ggml-medium.bin` یا `ggml-large-v3-turbo.bin` برای فارسی) و وجود `ffmpeg` (در محیط فعلی نصب است).

#### تسک `T5.1`: پل محلی صوت به متن (`stt-adapter.ts`)
- **فایل‌ها:** `src/compiler/stt-adapter.ts`، `tests/unit/stt-adapter.test.ts`
- **تست قرمز اول (RED):** تست دریافت فایل `audio.webm` روی endpoint محلی `POST /audio/transcriptions`، تبدیل آن به `WAV 16kHz mono` با `ffmpeg` (تزریق‌شده در تست Unit)، ارسال به `POST /inference` در سرور محلی `whisper.cpp` با پارامتر `language=fa`، و برگرداندن JSON شامل `text` و آرایه `words` با تایم‌استمپ. همچنین تست خطای `coverage_gap` در صورت خاموش بودن `whisper-server`.
- **پیاده‌سازی حداقلی (GREEN):** پیاده‌سازی `SttAdapterServer` و کلاینت `transcribeAudio`.
- **دستور تایید:** `npx vitest run tests/unit/stt-adapter.test.ts`

#### تسک `T5.2`: کامپایلر `scenario.json`، تشخیص `@low-confidence` و `Step Catalog Linter`
- **فایل‌ها:** `src/compiler/scenario-builder.ts`، `src/compiler/gherkin-emitter.ts`، `src/compiler/step-linter.ts`، `tests/unit/compiler.test.ts`
- **تست قرمز اول (RED):**
  - تست تطبیق تایم‌استمپ جملات فارسی (شامل اصطلاحات انگلیسی مثل `Pending Review` و `Approve`) با رویدادهای کلیک/تایپ و `app-manifest.yaml`.
  - تست الزام قانون ۴ (`AGENTS.md`): اگر پیش‌شرط یا نقش در ورودی مبهم باشد، کامپایلر نباید حدس بزند؛ باید تگ `@low-confidence` روی سناریو/گام بزند و سوال مشخص در `questions.json` بنویسد.
  - تست `step-linter.ts`: هر گامی که با عبارات منظم `common.steps.ts` منطبق نباشد، به صورت صریح `unmapped step` گزارش شود.
- **پیاده‌سازی حداقلی (GREEN):** پیاده‌سازی مدل میانی `scenario.json`، تولیدکننده استاندارد `.feature` و اتصال به فرمان `lydian compile`.
- **دستور تایید:** `npx vitest run tests/unit/compiler.test.ts`

#### تسک `T5.3`: وب‌هوک دریافت ضبط محلی (`ingest-server.ts`)
- **فایل‌ها:** `src/compiler/ingest-server.ts`، `tests/unit/ingest-server.test.ts`
- **تست قرمز اول (RED):** تست دریافت آرشیو ZIP شامل `events.json`، `network.har` و `audio.webm` روی `POST http://127.0.0.1:<PORT>/api/ingest`، محدودیت اتصال فقط به `127.0.0.1`، اجرای خودکار `redact` روی HAR و تحویل به پایپلاین `compile`.
- **پیاده‌سازی حداقلی (GREEN):** پیاده‌سازی سرور محلی `ingest` و اتصال به فرمان `lydian ingest`.
- **دستور تایید:** `npx vitest run tests/unit/ingest-server.test.ts`

#### تسک `T5.4`: فورک هرس‌شده `session-recorder-chrome-extension`
- **فایل‌ها:** `recorder-extension/` (فورک از `prooflinedev/session-recorder-chrome-extension`)، `scripts/launch-recorder-profile.sh`
- **کارها (با چک امنیتی و CDP):**
  1. حذف کامل `lib/proofline/`، `lib/sharing/cloudflare.ts` و `lib/sharing/github.ts`.
  2. تغییر مقصد دکمه ارسال به وب‌هوک محلی `http://127.0.0.1:<PORT>/api/ingest` و تنظیم آدرس STT روی `stt-adapter` محلی.
  3. نوشتن اسکریپت `scripts/launch-recorder-profile.sh` که کروم را صرفاً با `--user-data-dir=/tmp/lydian-recorder-profile` (پروفایل ایزوله تست، نه مرورگر روزمره) و هشدار عدم هم‌زمانی با Playwright باز کند.
- **دستور تایید:** بیلد بدون خطای اکستنشن در `recorder-extension/` + تست نبود هیچ ارجاعی به `proofline.sh` یا `cloudflare` با دستور `grep`.

**معیار قبولی فاز ۵ (DoD):**
- یک ضبط دستی ۲ دقیقه‌ای در پروفایل ایزوله کروم با توضیح صوتی فارسی (بدون اتصال اینترنت) تبدیل به فایل `.feature` معتبر شود.
- ابهام عمدی موجود در صدا با تگ `@low-confidence` مشخص و سوال متناظر در `questions.json` ذخیره شود.
- تمام گام‌های تولیدشده از `step-linter` بدون خطای `unmapped step` عبور کنند.

---

### فاز ۶: تایید مستقل باگ، اتصال به حلقه `asf-v6` و آزمون ۵ باگ کاشته‌شده (۲ تا ۳ روز)

**پیش‌نیاز ورودی:** پاس شدن فاز ۵.

#### تسک `T6.1`: موتور بازتولید مستقل (`reconfirm.ts`) برای تفکیک Flakiness از `confirmed_defect`
- **فایل‌ها:** `src/core/reconfirm.ts`، `tests/unit/reconfirm.test.ts`
- **تست قرمز اول (RED):** تست این منطق که اگر یک سناریو در اجرای اول شکست بخورد:
  - ابتدا `reset_hook` اجرا و نشست تازه ایجاد شود؛
  - اگر همان `fingerprint` در اجرای دوم تکرار شد ← وضعیت `confirmed_defect` ثبت شود؛
  - اگر اجرای دوم سبز شد ← وضعیت `inconclusive` (احتمال Flakiness) ثبت و در گزارش مشخص شود.
- **پیاده‌سازی حداقلی (GREEN):** پیاده‌سازی `reconfirmFailures` و فعال‌سازی با فلگ `--reconfirm` در `lydian run`.
- **دستور تایید:** `npx vitest run tests/unit/reconfirm.test.ts`

#### تسک `T6.2`: پل یکپارچه‌سازی با `asf-v6` (`asf-bridge.ts`)
- **فایل‌ها:** `src/integrations/asf-bridge.ts`، `tests/integration/asf-bridge.test.ts`
- **تست قرمز اول (RED):** تست تولید خروجی `verify-report.json` سازگار با تابع `_valid_browser_report` در `/Users/moeini/Dev/asf-v6/packages/asf-factory/src/asf_factory/loop/verify.py` (حجم کمتر از ۶۴ کیلوبایت، فیلدهای `passed`، `routes`، `visited`، `errors`، `runtime_log_evidence`)، انتشار Heartbeat در `telemetry.jsonl`، و تولید فایل پرونده نقص (`defects.json` با `fingerprint` پایدار برای circuit breaker سه‌تایی `asf-v6`).
- **پیاده‌سازی حداقلی (GREEN):** پیاده‌سازی `AsfVerifyBridge` و اتصال به فرمان `lydian verify-asf`.
- **دستور تایید:** `npx vitest run tests/integration/asf-bridge.test.ts`

#### تسک `T6.3`: اجرای کامل پروتکل ۵ باگ کاشته‌شده (Seeded Bugs) و آزمون پایداری ۳باره
- **فایل‌ها:** `tests/integration/seeded-bugs-acceptance.test.ts`
- **تست قرمز اول (RED):** اجرای خودکار سناریوی پذیرش روی `sandbox-web` در ۶ حالت:
  - حالت‌های ۱ تا ۵ (هر بار یک باگ کاشته‌شده از لیست ۵تایی `POC_PLAN.md` فعال است): باید حداقل ۴ مورد از ۵ باگ (هدف ۵ از ۵) به صورت `confirmed_defect` کشف و هر کدام با Evidence Bundle کامل ثبت شوند، با ۰٪ False-Pass.
  - حالت ۶ (همه باگ‌ها خاموش): اجرای ۳ بار متوالی پس از `reset_hook` که هر ۳ بار باید `passed` شوند.
- **پیاده‌سازی حداقلی (GREEN):** رفع هرگونه ضعف باقی‌مانده در چک‌های CSS/RTL (باگ ۴)، Validation فرم (باگ ۳) و کش Cross-Session (باگ ۵).
- **دستور تایید:** `npx vitest run tests/integration/seeded-bugs-acceptance.test.ts`

#### تسک `T6.4`: تعریف مانیفست و سناریوی مرجع روی پروژه واقعی `spot`
- **فایل‌ها:** `manifests/spot.manifest.yaml`، `features/spot-reference.feature`
- **کارها:** نگاشت دقیق سه اپلیکیشن واقعی `/Users/moeini/Dev/spot` (`apps/backend`، `apps/desktop` و `apps/mobile`)، دو نقش واقعی (`admin` و `student`) و اجرای آزمایشی در حالت `test:live` با تفکیک کامل ۳ نقش (`Reproduction` ← `Investigation` فقط‌خواندنی ← `Fix` با TDD ← بازتست مستقل).
- **دستور تایید:** `npx tsx bin/lydian.ts doctor --manifest manifests/spot.manifest.yaml`

**معیار قبولی نهایی کل پروژه (Go / No-Go از `POC_PLAN.md`):**
- حداقل ۴ مورد از ۵ باگ کاشته‌شده با وضعیت `confirmed_defect` کشف شوند (`Bug Recall >= 80%`).
- نرخ عبور دروغین در `Specification Mode` دقیقاً `0%` باشد.
- صددرصد شکست‌ها دارای Evidence Bundle کامل (اسکرین‌شات قبل و بعد، لاگ فنی سانسورشده، شماره خط `.feature` و گزارش فشرده L3) باشند.
- پس از اصلاح باگ توسط `Fix Agent`، سناریو در ۳ اجرای متوالی پس از State Reset بدون دخالت انسانی سبز شود.
- خروجی `lydian verify-asf` بدون خطای اسکیما توسط `asf-v6` پذیرفته شود.

---

## ۶. ماتریس ریسک و راهکار پیشگیرانه

| ریسک فنی | اثر | راهکار پیشگیرانه در این پلن |
| :--- | :--- | :--- |
| تداخل انحصاری `chrome.debugger` بین اکستنشن رکوردر و Playwright | قطع اتصال یا کرش تب در اجرای خودکار | جداسازی کامل فاز ضبط دستی (`recorder-extension` روی پروفایل ایزوله) از فاز اجرا (`Playwright` / `DevTools MCP`) |
| ناسازگاری ماژول‌های ESM در `Node v26` با `Cucumber.js` | خطای بارگذاری Step Definitionها در فاز ۱ | تثبیت تنظیمات `cucumber.mjs` با `tsx` و تست یکپارچه `T1.4` پیش از توسعه درایورهای بعدی |
| خطای لود شدن باینری Native پکیج `@crowecawcaw/xa11y` روی `Node v26` | از کار افتادن درایور دسکتاپ در فاز ۴ | طراحی لایه Transport دوگانه در `T4.1`: تلاش اول با Binding نیتیو Node و در صورت شکست، سوئیچ خودکار به اجرای باینری CLI مستقل `xa11y` (و ثبت `coverage_gap` در نبود هر دو) |
| نبود `whisper.cpp`، `yek` یا مجوز Accessibility مک روی دستگاه جدید | شکست کاذب در محیط‌های ناقص | بررسی پیش‌نیازها در `lydian doctor` و ثبت وضعیت رسمی `coverage_gap` یا `blocked` به‌جای کرش |
| انفجار مصرف توکن هنگام ارسال لاگ شبکه و DOM به `Investigation Agent` | هزینه بالا و افت دقت ریشه‌یابی | فشرده‌سازی اجباری L0 تا L3 (`trimmer.ts`)، خلاصه‌سازی JSON (`shape-summary.ts`) و اجرای روزمره قطعی بدون LLM |
| تفاوت Flakiness موقت با باگ واقعی در CI | ارسال گزارش اشتباه به حلقه `Fix` در `asf-v6` | اجرای الزامی بازتولید مستقل (`reconfirm.ts`) و قفل کردن `confirmed_defect` فقط پس از تکرار همان `fingerprint` |

---

## ۷. چک‌لیست پیگیری پیشرفت اجرا

- [ ] **فاز ۰:** `T0.1` اسکلت و CLI · `T0.2` مانیفست · `T0.3` قرارداد `TargetAdapter` و Context · `T0.4` وضعیت‌های ۷گانه و `doctor`
- [ ] **فاز ۱:** `T1.1` فیکسچر `sandbox-web` با ۵ باگ · `T1.2` درایور Playwright چندسشن · `T1.3` دروازه اثبات ۴لایه · `T1.4` Cucumber و XState
- [ ] **فاز ۲:** `T2.1` ماژول `redact` · `T2.2` سازنده Evidence و `telemetry.jsonl` · `T2.3` فشرده‌ساز L0 تا L3 و `shape-summary` · `T2.4` پل `yek`
- [ ] **فاز ۳:** `T3.1` درایور Flutter (Marionette/Dart MCP) · `T3.2` مولد Patrol 4.0 · `T3.3` درایور موبایل Native · `T3.4` تست انتقال `$item_id` وب↔موبایل
- [ ] **فاز ۴:** `T4.1` درایور دسکتاپ Native (`xa11y`/Peekaboo) · `T4.2` قلاب `@visual` (`Midscene`) · `T4.3` درایور Electron
- [ ] **فاز ۵:** `T5.1` پل محلی `whisper.cpp` · `T5.2` کامپایلر `@low-confidence` و `step-linter` · `T5.3` سرور `ingest` · `T5.4` فورک هرس‌شده رکوردر کروم
- [ ] **فاز ۶:** `T6.1` بازتولید مستقل `confirmed_defect` · `T6.2` پل `asf-v6` · `T6.3` آزمون ۵ باگ کاشته‌شده و پایداری ۳باره · `T6.4` مانیفست پروژه مرجع `spot`
