# AGENTS.md — راهنمای ایجنت‌های Lydian

> هر ایجنتی که روی این مخزن کار می‌کند باید **اول این فایل را بخواند**. قوانین اینجا ساده، قطعی و غیرقابل مذاکره هستند.

## ۱. هدف این پروژه به زبان ساده

این سیستم یک موتور تست و دیباگ خودکار و **۱۰۰٪ محلی (Self-Hosted)** برای پروژه‌های چندپلتفرمی (Web، Mobile و Desktop) است که به کارخانه نرم‌افزار `asf-v6` وصل می‌شود.

کار سیستم در ۵ جمله:
1. کاربر توضیح می‌دهد چه فرآیندی می‌خواهد (با **صدای فارسی/انگلیسی**، **متن** یا **کار دستی در مرورگر**).
2. سیستم آن را به یک فایل سناریوی استاندارد **Gherkin (`.feature`)** تبدیل می‌کند و اگر ابهامی بود سوال می‌پرسد (حدس نمی‌زند).
3. یک سناریوی واحد می‌تواند هم‌زمان چند کاربر (`Applicant`، `Reviewer`) و چند اپلیکیشن (`Web`، `Mobile`، `Desktop`) را پشت سر هم اجرا کند.
4. هر پلتفرم با **دقیق‌ترین ابزار تخصصی خودش** کنترل و دیباگ می‌شود (نه یک ابزار عمومی ضعیف برای همه).
5. اگر خطایی رخ دهد، یک بسته شواهد کامل (`Evidence Bundle`) ساخته می‌شود تا ایجنت دیگری ریشه باگ را پیدا کند و ایجنت سوم کد را اصلاح کند.

## ۲. ترتیب خواندن مستندات (برای هر ایجنت جدید)

1. `AGENTS.md` (همین فایل — قوانین و خط قرمزها)
2. `TOOLS.md` (فهرست دقیق ابزارهای مجاز و ابزارهای ممنوع)
3. `ARCHITECTURE.md` (معماری ۵ لایه، `app-manifest.yaml` و پروتکل `TargetAdapter`)
4. `IMPLEMENTATION_PLAN.md` (پلن مرحله‌به‌مرحله پیاده‌سازی از فاز ۰ تا فاز ۶)
5. `PRD.md` و `POC_PLAN.md` (نیازمندی‌های کامل و سناریوی پذیرش)

## ۳. قوانین غیرقابل مذاکره (مخصوص جلوگیری از خطای ایجنت‌ها)

1. **هرگز از صفر Test Framework نساز:** از پروژه‌های بالغ موجود (`Cucumber.js`، `Serenity/JS` / `WebdriverIO`، `Playwright`، `Patrol`، `Marionette`، `xa11y`) استفاده کن؛ کار ما فقط نوشتن لایه اتصال (Adapter)، مدیریت Context مشترک، بسته شواهد و کامپایلر ورودی است.
2. **هرگز Pass دروغین نده (Specification Mode):** وقتی فایل `.feature` در حال اجراست، حق نداری گامی را حذف کنی، از روی Assertion شکست‌خورده بپری یا به جای کلیک در UI، با API مستقیم وضعیت را عوض کنی تا تست سبز شود.
3. **اثبات ۴لایه برای هر مرحله مهم:** صرف دیدن یک پیام Toast یا تغییر موقت در صفحه کافی نیست. باید بررسی شود: (۱) UI بعد از Hard Reload، (۲) پاسخ Network و نبود خطای Console، (۳) وضعیت واقعی در API/Backend، (۴) دیده شدن تغییر در Session کاربر مقابل.
4. **هرگز روی ابهام حدس نزن:** هنگام تبدیل ویس یا متن به Gherkin، هر جا قانون تجاری یا پیش‌شرط نامشخص بود، تگ `@low-confidence` بزن و سوال را در `questions.json` بنویس.
5. **تداخل انحصاری Chrome Debugger (CDP) را فراموش نکن:** اکستنشن فورک‌شده `session-recorder` **فقط** برای ضبط دستی توسط انسان در مرورگر است. هرگز هم‌زمان با اجرای خودکار `Playwright` یا `Chrome DevTools MCP` روی همان تب باز نباشد.
6. **تفکیک ۳ نقش ایجنت:**
   - **Reproduction Agent:** فقط اجرا و تولید شواهد (بدون حق تغییر کد پروژه هدف).
   - **Investigation Agent:** فقط خواندن کد و شواهد برای کشف علت ریشه‌ای (فقط‌خواندنی).
   - **Fix Agent:** اصلاح کد با TDD و تحویل دوباره به `Reproduction Agent` مستقل برای تایید.
7. **تفکیک خطای محیط از باگ واقعی:** نتیجه تست فقط `Pass/Fail` نیست. از وضعیت‌های رسمی استفاده کن: `passed`، `failed`، `blocked`، `not_attempted`، `inconclusive`، `coverage_gap`، `confirmed_defect`. باگ تنها زمانی `confirmed_defect` است که در یک اجرای مجدد مستقل دوباره تکرار شود.
8. **ایمنی داده‌ها:** اکستنشن ضبط دستی فقط روی پروفایل کرومِ مخصوص تست (با داده مصنوعی) اجرا شود، نه مرورگر روزمره. کلیدها و توکن‌ها هرگز در گزارش یا لاگ چاپ نشوند.
9. **کنترل هزینه توکن:** در اجرای روزمره CI، تست‌های قطعی (`Playwright` / `Patrol` / `e2e --strict-cache`) اجرا شوند. مدل AI فقط در حالت اکتشافی (`Exploratory`) یا هنگام شکست تست (`Investigation` / `Healer`) صدا زده شود.
10. **انضباط TDD و ماژول‌های کوچک:** قبل از نوشتن هر کد جدید، تست شکست‌خورده بنویس، سپس حداقل کد لازم را بنویس و همه تست‌ها را پاس کن. هر فایل کوتاه و متمرکز (ترجیحاً زیر ۳۰۰ خط) و هر Interface حداکثر ۷ متد داشته باشد.

## ۴. ابزارهای ممنوع (نصب نکن)

این ابزارها در غربالگری فنی رد شده‌اند؛ آن‌ها را وارد پروژه نکن:
* `prooflinedev/cli` و `prooflinedev/mcp` (کلاینت سرویس SaaS ابری هستند، نه محلی).
* `CARBON Core`، `QAIA` (فقط الگوی `@low-confidence` آن را پیاده کن، نه خودش را)، `TestZeus Hercules v2`، `BrowserSkill`، `OpenTest`، `Chorus BDD`، `AutoGherk`، `Specwright`، `Terminator`.
* ابزارهای پولی SaaS بسته‌متن (`testRigor`، `ACCELQ`، `Katalon`، `Momentic`، `KaneAI`، `Eggplant`، `AskUI`).

## Release & Testing Invariants (Fail-Closed)
1. **Four-Layer Separation:** Maintain `test:fast` (pure domain logic), `test:contract` (public input to real output/DB without mocking internal boundaries), `test:e2e` (critical Golden Paths on real runtime), and `release:gate` (clean-room verification of the exact packaged artifact).
2. **Version Bump Before Build-Once Gate:** Synchronize SemVer across all version files FIRST, build the release artifact ONCE, run `release:gate` against that exact artifact (verifying `artifact_digest` and `running_build_id`), and publish that exact artifact without rebuilding.
3. **Fail-Closed Release Gate:** In `release:gate` and `--strict` CI/ASF stages, zero tests collected, missing required scenario IDs, `skip`, `blocked`, or `coverage_gap` MUST fail the release.
4. **No Local-Source Consumer Coupling:** Consumer repos must test against packaged/versioned artifacts of internal tools (`lydian`, `ui-level`, `figcp`, `asf-v6`), never absolute local `src/` paths.
5. **Break the Review Echo Chamber:** Every bug fix or boundary change requires a behavior-level test that failed for the expected reason before the fix (Red-Green) and maps to a concrete scenario ID in review.

## Accurate-Tests Guardrails (Maker ≠ Checker)

- Specs first: non-trivial features start from `specs/<feature>.md` (Invariants + Negative Cases + Behavioral Obligations). Contradictions go to `CONFLICT_REPORT.md` + `blocked_conflict` — never silently "fix" a test.
- Role firewall (enforced by `agent-harness-core` `pre_tool.py`): `test_designer` sessions cannot read `src/**`/`app/**` bodies; `implementer` sessions cannot write oracle paths (`specs/**`, `tests/acceptance/**`, `tests/hidden/**`, `features/**`, `release-gate.yaml`, CI/linter configs) or touch `tests/hidden/**`/`meta/**`. Unsigned/forged roles fail closed to `implementer`.
- Evidence over green bars: every new test needs Red-on-HEAD proof, two clean consecutive runs (no hidden retry), clean Diff-Guard, and the independent `lydian` oracle (`--profile fast` in PRs; full ProofGate + invariants pre-release).
- Vision stays advisory/exploratory only: `--strict` and `release:gate` must produce zero model requests even with warm caches, keys, or trigger flags set.
- Full guardrail text: `/Users/moeini/Documents/ideas/accurate-tests/project_agents_guardrails.md` and `agent-harness-core` `AGENTS.md` / `docs/verify-loop.md`.
