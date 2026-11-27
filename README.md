# Lydian — موتور E2E چندپلتفرمی و دیباگ فنی با AI

این مخزن مستندات طراحی، قوانین ایجنت‌ها، فهرست ابزارهای Open-Source، سند نیازمندی‌ها (PRD)، معماری فنی و پلن پیاده‌سازی سیستم **Cross-Platform Business-Workflow E2E & Technical Debugging** را نگه می‌دارد.

این سیستم به عنوان لایه تایید و دیباگ خودکار و **۱۰۰٪ محلی (Self-Hosted)** برای **[`asf-v6`](/Users/moeini/Dev/asf-v6)** طراحی شده و همزمان **Web، Mobile (Flutter/Native) و Desktop (Native/Electron)** را زیر یک فایل استاندارد Gherkin پوشش می‌دهد.

## ترتیب پیشنهادی مطالعه (برای انسان و ایجنت‌های کدنویسی)

| ترتیب | فایل | محتوا و کاربرد |
| :---: | :--- | :--- |
| ۱ | [AGENTS.md](./AGENTS.md) | **اول این را بخوانید:** خلاصه ساده هدف سیستم، ۱۰ قانون غیرقابل مذاکره برای ایجنت‌ها و لیست ابزارهای ممنوع |
| ۲ | [TOOLS.md](./TOOLS.md) | فهرست کامل و سرراست ابزارهای Open-Source مجاز برای هر پلتفرم، کاربرد دقیق، محدودیت‌ها و ابزارهای ردشده |
| ۳ | [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md) | **پلن اجرایی فاز به فاز (فاز ۰ تا ۶):** ساختار پوشه‌ها، کارهای دقیق هر فاز و معیار قبولی (DoD) برای اجرای TDD |
| ۴ | [ARCHITECTURE.md](./ARCHITECTURE.md) | معماری ۵ لایه، اسکیمای `app-manifest.yaml`، پروتکل `TargetAdapter`، ساختار Evidence Bundle و مدل ۷ وضعیتی `Coverage Gap` |
| ۵ | [PRD.md](./PRD.md) | سند کامل نیازمندی‌های محصول، اهداف، الزامات کارکردی، اتصال به `asf-v6` و معیارهای پذیرش |
| ۶ | [POC_PLAN.md](./POC_PLAN.md) | سناریوی مرجع چندکاربره و چندپلتفرمی، پروتکل ۵ باگ کاشته‌شده و چک‌لیست ۱۲گانه قبولی |
| ۷ | [RESEARCH_AND_TOOLING.md](./RESEARCH_AND_TOOLING.md) | گزارش کامل غربالگری و مقایسه ابزارهای Open-Source، تجاری و ممیزی کدسطحی اکوسیستم `prooflinedev` |

## شروع توسعه

```sh
npm install
npm run typecheck
npm run lint
npm test
```

فیکسچر آزمایشی را در یک ترمینال اجرا کنید:

```sh
npm run sandbox
```

سپس سناریوی نمونه را از ترمینال دیگر اجرا کنید:

```sh
npm run lydian -- doctor --manifest manifests/sandbox.manifest.yaml --json
npm run lydian -- run --manifest manifests/sandbox.manifest.yaml --feature features/sandbox-workflow.feature
npm run build:recorder
./scripts/launch-recorder-profile.sh
```

فیکسچر فقط روی `127.0.0.1` گوش می‌دهد. خطاهای کاشته‌شده را می‌توان با `SEEDED_BUGS=1` تا `SEEDED_BUGS=5` فعال کرد. رکوردر دستی Chrome فقط روی پروفایل ایزوله اجرا می‌شود و CDP تب را تا زمان توقف ضبط در اختیار می‌گیرد. ورودی صوتی در `lydian compile --audio` به سرویس محلی `whisper-server` و `ffmpeg` نیاز دارد؛ سناریوهای دارای `@low-confidence` تا پاسخ به پرسش‌هایشان اجرا نمی‌شوند.
