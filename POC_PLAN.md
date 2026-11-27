# برنامه PoC پنج‌روزه — اثبات معماری E2E چندپلتفرمی

هدف این PoC اثبات عملی کل چرخه (تبدیل ویس به Gherkin ← اجرای یک سناریوی چندپلتفرمی و چندکاربره ← اثبات ۴لایه ← کشف باگ‌های کاشته‌شده ← تحویل Evidence به Coding Agent برای فیکس) پیش از توسعه کامل سیستم است.

## ۱. سناریوی پذیرش مرجع (چندکاربره و چندپلتفرمی در یک فایل `.feature`)

این سناریو تمام پیچیدگی‌های کلیدی (دو نقش هم‌زمان، سه سطح اجرایی Desktop + Web + Mobile، پیش‌شرط دسترسی، انتقال وضعیت و مسیر منفی) را در **یک فایل Gherkin واحد** می‌سنجد:

```gherkin
Feature: چرخه چندپلتفرمی ثبت، بررسی و تایید آیتم بین دو نقش مجزا

  Scenario: درخواست‌دهنده پیش‌شرط را کامل می‌کند، آیتم می‌سازد و بازبین در موبایل آن را تایید می‌کند
    Given "applicant" در "desktop_app" احراز هویت شده است
    And "reviewer" در "mobile_app" احراز هویت شده است

    When "applicant" در "desktop_app" صفحه "C" را باز می‌کند
    Then دسترسی به صفحه "C" باید رد شود و پیش‌شرط "X" درخواست گردد

    When "applicant" پیش‌شرط "X" را در "web_portal" تکمیل می‌کند
    And به صفحه "C" در "desktop_app" برمی‌گردد
    Then جدول "D" باید قابل مشاهده باشد

    When "applicant" در جدول "D" آیتم جدید ثبت می‌کند و شناسه آن را در "$item_id" ذخیره می‌کند
    Then وضعیت "$item_id" باید در UI و پاسخ API برابر "pending_review" باشد
    And تلاش "applicant" برای تایید "$item_id" باید با خطای عدم دسترسی رد شود

    When "reviewer" در "mobile_app" صف بررسی را باز می‌کند
    Then آیتم "$item_id" باید با وضعیت "pending_review" نمایش داده شود

    When "reviewer" آیتم "$item_id" را تایید (Approve) می‌کند
    Then پاسخ API باید 200 باشد و هیچ خطای Runtime یا کرشی ثبت نشود

    When "applicant" نشست اصلی خود در "desktop_app" را Refresh می‌کند
    Then وضعیت "$item_id" باید به "approved" تغییر کرده باشد
    And در Audit Trail سمت سرور شناسه "reviewer" و زمان تایید ثبت شده باشد
```

## ۲. پروتکل کاشت ۵ باگ هدفمند (Seeded Bugs)

پیش از اجرای PoC، بدون اطلاع به ایجنت تستر، این ۵ باگ مشخص در پروژه آزمایشی کاشته می‌شود:
1. **باگ دسترسی/منطقی:** اجازه تایید آیتم توسط نقش `applicant` یا عبور از پیش‌شرط `X`.
2. **باگ شبکه/API (HTTP 500):** شکست در Endpoint تایید آیتم تحت یک ورودی خاص.
3. **باگ Validation فرم:** پذیرش ورودی خالی یا نامعتبر در فرم ایجاد آیتم جدید.
4. **باگ ظاهری/چیدمان (CSS / RTL):** به‌هم‌ریختگی جدول یا پوشیده شدن دکمه تایید در عرض کوچک.
5. **باگ State / Cross-Session:** باقی ماندن وضعیت `pending_review` در کلاینت اول پس از تایید توسط کاربر دوم حتی بعد از Refresh.

## ۳. برنامه اجرایی ۵ روزه

* **روز ۱ — هسته Gherkin و دو Session وب:** راه‌اندازی `Cucumber.js + Serenity/JS` (یا [WebdriverIO v10](https://webdriver.io/docs/multiremote)) با [Playwright](https://playwright.dev/docs/getting-started-cli) و [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp) برای دو Actor مستقل + اسکریپت `state_reset_cmd`.
* **روز ۲ — اتصال موبایل (Flutter / Native):** اتصال درایور موبایل ([Marionette MCP](https://github.com/leancodepl/marionette_mcp) + [Dart & Flutter MCP Server](https://docs.flutter.dev/ai/get-started) + [Patrol](https://leancode.co/blog/patrol-vs-maestro-flutter-e2e-testing) برای Flutter، یا [Callstack Agent Device](https://github.com/callstack/agent-device) برای Native).
* **روز ۳ — اتصال دسکتاپ:** آزمایش [xa11y (`@crowecawcaw/xa11y`)](https://xa11y.dev/) و [Peekaboo](https://github.com/openclaw/Peekaboo) روی اپ دسکتاپ Native (یا سرویس Electron در WebdriverIO) و تعیین مرز نیاز به [Midscene.js](https://github.com/web-infra-dev/midscene) به عنوان Visual Fallback.
* **روز ۴ — پایپلاین Voice → Gherkin:** اجرای [whisper.cpp](https://github.com/ggml-org/whisper.cpp) روی یک ویس ۲ دقیقه‌ای فارسی ← استخراج JSON میانی با `app-manifest.yaml` ← تولید `.feature` با تگ `@low-confidence` روی ابهام‌ها و چک Step Catalog.
* **روز ۵ — آزمون ۵ باگ کاشته‌شده و حلقه دیباگ:** اجرای کامل `Reproduction → Investigation → Fix → Re-Test` با `Codex CLI` / `Claude Code` و ثبت تمام معیارها.

## ۴. چک‌لیست ۱۲گانه قبولی PoC (Go / No-Go)

- [ ] تمام مراحل دسکتاپ، وب و موبایل در یک فایل `.feature` واحد اجرا شدند (بدون شکستن به تست‌های جدا).
- [ ] دو Session مستقل (`applicant` و `reviewer`) هم‌زمان فعال ماندند و تداخل احراز هویت رخ نداد.
- [ ] شناسه `$item_id` به صورت خودکار بین پلتفرم‌ها از طریق Shared Context منتقل شد.
- [ ] هر `Then` کلیدی با اثبات ۴لایه (UI پس از Hard Reload + Network + API + Cross-Session) تایید شد.
- [ ] ایجنت در `Specification Mode` هیچ Assertion ناموفقی را دور نزد (۰٪ False-Pass).
- [ ] انتقال غیرمجاز (تایید توسط `applicant`) به درستی رد و تایید شد.
- [ ] حداقل ۴ مورد از ۵ باگ کاشته‌شده کشف شدند (Bug Recall `>= 80%`).
- [ ] برای هر باگ کشف‌شده، Evidence Bundle کامل (اسکرین‌شات + لاگ شبکه/Runtime + شماره خط `.feature`) ساخته شد.
- [ ] Investigation Agent (فقط‌خواندنی) علت ریشه‌ای صحیح خطای HTTP 500 و باگ دسترسی را پیدا کرد.
- [ ] پس از فیکس توسط Fix Agent، اجرای مجدد پس از State Reset سبز شد و تست رگرسیون قطعی ثبت گردید.
- [ ] یک ویس فارسی با اصطلاحات فنی توسط `whisper.cpp` + LLM به Gherkin معتبر تبدیل شد و ابهام عمدی را با `@low-confidence` پرسید.
- [ ] در ۳ اجرای متوالی پس از State Reset، سناریو بدون کرش یا دخالت انسانی کامل شد.
