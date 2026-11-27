# گزارش جامع و غربال‌شده ارزیابی ابزارها (نوامبر ۲۰۲۶)

این سند حاصل ادغام، راستی‌آزمایی مستقیم مخازن و غربالگری نهایی بیش از ۳۰ ابزار در چهار حوزه **Coding Agent Orchestrator**، **Open-Source QA/Debug**، **ابزارهای تخصصی Flutter** و **پلتفرم‌های تجاری** است.

## ۱. انتخاب مغز ارکستراسیون (Coding Agent)

| ابزار | ستاپ و فیکس کد | تست وب داخلی | پوشش Mobile و Desktop | ریسک در لوپ‌های طولانی QA | حکم نهایی |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Codex CLI** | عالی؛ تسلط کامل روی ترمینال و اسکریپت‌ها | از طریق CLI/MCP | کامل از طریق CLI/MCP/Skills | پایین؛ پایدار و اسکریپت‌پذیر | **انتخاب اصلی** |
| **Claude Code** | عالی؛ تحلیل چندفایلی و ریشه‌یابی قوی | از طریق CLI/MCP | کامل از طریق CLI/MCP/Skills | پایین؛ مدیریت قوی زیرکارها | **انتخاب اصلی** |
| **[Google Antigravity 2.0](https://antigravity.google/docs/browser/)** | خوب | سریع‌ترین شروع با Browser Subagent داخلی | بومی ندارد (وابسته به ابزار بیرونی) | بالا؛ [محدودیت سهمیه هفتگی و تغییرات Quota](https://emergent.sh/learn/google-antigravity-review) و حذف مدل‌های جایگزین رایگان از ۳۰ نوامبر ۲۰۲۶ ([GamsGo](https://www.gamsgo.com/blog/google-antigravity-free)) | فقط برای تست سریع پروژه‌های صرفاً وب |

## ۲. اصل بنیادین معماری: تفکیک سه لایه

بزرگ‌ترین خطا در ارزیابی ابزارهای QA، یکی گرفتن سه لایه متفاوت است:
1. **UI Automation:** کلیک، تایپ و خواندن ساختار رابط کاربری (Playwright، WebdriverIO، xa11y، Peekaboo، Marionette).
2. **Runtime Observability & Evidence:** جمع‌آوری Network Body، Console، Logs، Crash Dump و Profiling (Chrome DevTools MCP، Callstack Agent Device).
3. **Source-Level Debugging:** اتصال Debugger واقعی با Breakpoint، Variable و Call Stack (LLDB/MobileBuildMCP، Node.js Inspector، Android Studio/ADB، WinDbg).

## ۳. برندگان نهایی غربال‌شده (Open-Source)

### الف) هسته اجرای Gherkin چندپلتفرمی و چندسشن
* **[Cucumber.js + Serenity/JS](https://github.com/serenity-js/serenity-js):** بهترین معماری آماده برای مدل‌سازی نقش‌های متعدد (`Actor`های مستقل مثل Admin و Student) با الگوی Screenplay، تعریف `Ability` اختصاصی برای هر پلتفرم و گزارش ساختاریافته ([Serenity/JS Docs](https://serenity-js.org/getting-started/playwright/)).
* **[WebdriverIO v10](https://webdriver.io/docs/multiremote) (`Cucumber` + `MultiRemote`):** نزدیک‌ترین پایه آماده برای اجرای هم‌زمان چند Session بین وب، موبایل (Appium)، Electron، Tauri و macOS در یک تست واحد ([QAble Review](https://www.qable.io/knowledge-hub/tools/webdriverio)، [TestDino](https://testdino.com/blog/playwright-vs-webdriverio)).
* **[Robot Framework](https://github.com/MarketSquare/awesome-robotframework):** جایگزین بالغ در اکوسیستم پایتون (با Playwright، Appium، `RPA.Windows` و `rf-mcp`)؛ اما زبان اصلی آن Robot DSL است نه Gherkin استاندارد.

### ب) درایورها و ابزارهای دیباگ دقیق به تفکیک پلتفرم

| پلتفرم | درایور کنترل UI | دیباگ فنی و Evidence | لایه AI / Replay |
| :--- | :--- | :--- | :--- |
| **Web** | **[Playwright CLI](https://playwright.dev/docs/getting-started-cli)** (Trace Viewer + Multi-Context + `APIRequestContext`) و **[Vercel `agent-browser`](https://github.com/vercel-labs/agent-browser)** (AX Refs + HAR تا ۲ مگابایت) | **[Chrome DevTools MCP / CLI](https://github.com/ChromeDevTools/chrome-devtools-mcp)** (Network Body، Console، CSS Cascade، Logpoints، Heap Snapshot و Retaining Paths) | **[e2e (`e2e-inc/e2e`)](https://github.com/e2e-inc/e2e)** (`--strict-cache`) + **[Playwright Test Agents](https://playwright.dev/docs/test-agents)** (`planner`/`generator`/`healer`) |
| **Flutter (Mobile & Desktop)** | **[Marionette MCP](https://github.com/leancodepl/marionette_mcp)** (یک پروتکل Widget Tree واحد روی Android/iOS/Desktop/Web، [Robocitrus](https://robocitrus.com/en/blog/marionette-mcp-ki-agenten-flutter-apps-testen)) + **[Patrol 4.0](https://leancode.co/blog/patrol-vs-maestro-flutter-e2e-testing)** (کنترل دیالوگ‌های Native) + **[Appium Flutter Integration Driver](https://www.drizz.dev/post/flutter-app-testing-in-2026-complete-guide-patrol-vs-appium-vs-vision-ai)** | **[Dart & Flutter MCP Server](https://docs.flutter.dev/ai/get-started)** (`get_runtime_errors`، `get_widget_tree`، `hot_reload`) | **[Patrol MCP](https://leancode.co/blog/patrol-mcp-release)** |
| **Mobile Native (iOS & Android)** | **[Callstack Agent Device](https://github.com/callstack/agent-device)** (CLI + MCP + Typed Node.js API، `audit --json`، خروجی Maestro YAML؛ نکته: Network Inspection آن مبتنی بر Logcat/Unified Logging است و Packet Capture کامل نیست) + **[Maestro](https://github.com/mobile-dev-inc/maestro/blob/main/CHANGELOG.md)** (`maestro mcp` ← رگرسیون YAML) | **iOS:** **[MobileBuildMCP](https://www.augmentcode.com/mcp/xcodebuild-mcp)** (نام جدید `getsentry/XcodeBuildMCP` با LLDB Breakpoint/Stack روی iOS Simulator) · **Android:** ADB / Android Studio Profiler | **[e2e (`e2e-inc/e2e`)](https://github.com/e2e-inc/e2e)** (موتور `agent-device`) |
| **Desktop Native (Rust/Slint, macOS, Win, Linux)** | **[xa11y (`@crowecawcaw/xa11y`)](https://xa11y.dev/)** (پکیج Node.js/Rust با Locator شبیه Playwright روی `AXUIElement` مک، `UI Automation` ویندوز و `AT-SPI2` لینوکس، [GitHub](https://github.com/xa11y/xa11y/)) + **[Peekaboo](https://github.com/openclaw/Peekaboo)** (مک) | `Xcode / LLDB / Instruments` (مک) · `WinDbg / Visual Studio / windows-mcp-server` (ویندوز) | **[Midscene.js](https://github.com/web-infra-dev/midscene)** (فقط Visual Fallback برای بخش‌های بدون AX Tree مثل Canvas/OpenGL) |
| **Desktop Electron** | سرویس Electron در **WebdriverIO** یا `agent-browser` / Playwright روی CDP | `Chrome DevTools` (Renderer) + `Node.js Inspector` (Main Process) + Correlation ID برای IPC | `Playwright` / `agent-browser` |

### ج) تبدیل صوت و متن به Gherkin
* **[whisper.cpp](https://github.com/ggml-org/whisper.cpp):** تبدیل محلی صوت فارسی/انگلیسی به متن بدون وابستگی به SaaS.
* **لایه تبدیل و کنترل ابهام:** به جای ابزارهای نیمه‌بالغ، اتصال خروجی `whisper.cpp` به یک Skill اختصاصی روی Codex/Claude Code که `app-manifest.yaml` را می‌خواند، مدل میانی JSON تولید می‌کند و الگوی `@low-confidence` + «سوالات باز» را اعمال می‌نماید.

## ۴. خلاصه ابزارهای تجاری و جایگزین‌های Open-Source آن‌ها

هیچ محصول تجاری شناخته‌شده‌ای سورس‌کد موتور خودش را نمی‌فروشد و اغلب آن‌ها برای گزارش QA (نه دیباگ فنی عمیق در کنار Coding Agent) ساخته شده‌اند:

| ابزار تجاری | مدل اجرا و قیمت تقریبی | مزیت اصلی | نقطه ضعف برای هدف ما | نزدیک‌ترین جایگزین Open-Source |
| :--- | :--- | :--- | :--- | :--- |
| **[Katalon Studio 11.7](https://docs.katalon.com/katalon-studio/studioassist/mcp-servers/katalons-built-in-mcp-servers)** | اپ دسکتاپ نصبی + لایسنس آنلاین (~$1,800/سال Professional + KRE جدا برای CI، [Katalon Plans](https://katalon.com/resources-center/blog/ks-free-vs-kse)) | Gherkin واقعی + MCP تولید Step (`writeStepDefinition`) | دسکتاپ فقط ویندوز؛ دیباگ فنی عمیق ندارد | **[WebdriverIO + Cucumber](https://webdriver.io/docs/multiremote)** · **[Karate v2](https://karatelabs.io/compare/katalon)** (Web+API) |
| **[Momentic](https://momentic.ai/)** | CLI محلی + مغز AI ابری (مصرفی از $125/ماه، [AIAgentsList](https://www.aiagentslist.io/agents/momentic-mo)) | فایل YAML در Git + MCP/CLI عالی + Reproducer Agent | Desktop Native ندارد؛ موبایل بدون دستگاه واقعی | **[e2e (`e2e-inc/e2e`)](https://github.com/e2e-inc/e2e)** + **[Playwright Test Agents](https://playwright.dev/docs/test-agents)** |
| **[TestMu AI KaneAI](https://www.testmuai.com/blog/gherkin-test-cases/)** | SaaS ابری ($49–$89/ماه + Kane CLI) | ورودی صوتی و مستندات به BDD + Export کد | Gherkin ناقص (بدون Background/Outline)؛ بدون Desktop بومی | **[whisper.cpp](https://github.com/ggml-org/whisper.cpp)** + Skill تبدیل Gherkin |
| **[testRigor](https://testrigor.com/landing/desktop-testing-tool/)** | SaaS ابری (~$499–$900+/ماه، [Rework](https://resources.rework.com/tools/ai-agents/best-ai-agents-for-qa-testing-2026)) | اجرای Web + Mobile + Desktop در یک تست واحد | DSL اختصاصی (نه Gherkin)؛ بدون دیباگ فنی کد | **[Testsigma Open Source](https://github.com/testsigmahq/testsigma)** (Self-Hosted) |
| **[ACCELQ](https://katalon.com/resources-center/blog/katalon-vs-accelq)** | SaaS ابری + Local Agent (Quote سازمانی) | شواهد مستند قوی برای Multi-Session وب و موبایل | نبود `.feature` بومی؛ خروجی کد مستقل ندارد | **WebdriverIO MultiRemote + Serenity/JS** |

## ۵. ابزارهای خط‌خورده (و دلیل فنی حذف)

| ابزار | دلیل حذف از اولویت اصلی |
| :--- | :--- |
| **[BrowserSkill](https://github.com/Tencent/BrowserSkill)** | آسیب‌پذیری [CVE-2026-125361](https://nvd.nist.gov/vuln/detail/CVE-2026-125361) (تا 0.4.2)، باز بودن پیش‌فرض اتصال جفت‌نشده محلی ([Docs](https://github.com/Tencent/BrowserSkill/blob/main/docs/remote-extension-connection.md)) و گزارش تماس دوره‌ای با سرور آپدیت ([Issue #14347](https://github.com/code-yeongyu/oh-my-openagent/issues/14347))؛ فقط در صورت نیاز خاص به Session لاگین‌شده مرورگر واقعی با نسخه `0.5.0+` و `bsk daemon pair` استفاده شود. |
| **[CARBON Core](https://github.com/jarbon/carbon-free)** | بلوغ پایین و مصرف بالای Context؛ قانون شواهدش با یک Skill سبک داخل Coding Agent بهتر اجرا می‌شود. |
| **[QAIA](https://github.com/QAIA-Project/QAIA)** | Pre-alpha، صرفاً وب، و طبق بنچمارک خود مخزن حدود ۲٫۹ برابر پرامپت مستقیم هزینه دارد بدون کشف باگ بیشتر (فقط الگوی `@low-confidence` آن اقتباس می‌شود). |
| **[TestZeus Hercules v2](https://github.com/test-zeus-ai/testzeus-hercules)** | در نسخه `2.0.1` فرمت اصلی به JSON تغییر کرده (پشتیبانی ناقص از Gherkin)، جابه‌جایی Web↔Mobile در یک Case ندارد و فاقد Desktop Native است. |
| **[Keysight Eggplant](https://docs.eggplantsoftware.com/gai/307-gai-download-assets/)** و **[AskUI](https://qapick.com/reviews/askui)** | موتور اجرایی عمدتاً Vision-based (بدون دیباگ ساختاری DOM/AX و Stack Trace). |
| **[Google ARTEMIS](https://github.com/google/artemis)** و **[Mobilerun](https://github.com/droidrun/mobile-harness)** | ذخیره برای فاز ۲ (فقط اگر موبایل اکتشافی سنگین نیاز شد؛ ARTEMIS فقط Android دارد و پیش‌نیازهای سنگین می‌خواهد). |
| **سایر موارد حذف‌شده** | `OpenTest` (آرشیوشده)، `Chorus BDD` (اکوسیستم کوچک JS)، `AutoGherk` (۱۷ کامیت، فقط ویدیو)، `Specwright` (فقط وب)، [TestComplete 15.86](https://support.smartbear.com/testcomplete/docs/mcp/index_mcp.html) (فقط ویندوز)، `Ranorex` (SpecFlow منسوخ‌شده)، `Terminator` (جایگزین‌شده با `xa11y`)، `Tricentis Tosca`، `UiPath`، `Mabl` و `Functionize`. |

## ۶. نتیجه ممیزی کدسطحی اکوسیستم `prooflinedev` (دو گزارش هم‌سو)

* **[`session-recorder-chrome-extension`](https://github.com/prooflinedev/session-recorder-chrome-extension) — حکم: فورک هدفمند فقط برای «ضبط دستی تعاملی وب»:** معماری WXT + React + Manifest V3، ذخیره ۱۰۰٪ محلی در IndexedDB، خروجی ZIP/HAR بدون نیاز به حساب Proofline، ضبط صدای Offscreen (WebM/Opus)، اسکرین‌شات CDP با حذف تکراری (Average Hash) و بوم Annotation (Fabric.js).
  * **محدودیت قطعی:** `chrome.debugger.attach()` انحصاری است و با Playwright/DevTools هم‌زمان روی یک تب تداخل دارد؛ پس **هرگز** در اجرای خودکار E2E استفاده نشود.
  * **تطبیق‌های لازم در فورک:** حذف `lib/proofline/` و `lib/sharing/`، ساخت یک Local STT Adapter کوچک بین `/audio/transcriptions` اکستنشن و `/inference` در `whisper.cpp` (با تبدیل WebM→WAV)، و اجرای اجباری در پروفایل کروم ایزوله (چون IndexedDB رمزنگاری at-rest ندارد).
* **[`prooflinedev/yek`](https://github.com/prooflinedev/yek) — حکم: استفاده به عنوان ابزار کمکی:** ابزار ۱۰۰٪ محلی Rust برای ساخت سریع Context Pack از سورس‌کد مرتبط در مرحله `Investigation Agent`.
* **`prooflinedev/cli` و `prooflinedev/mcp` و `skills` — حکم: رد برای هسته محلی:** صرفاً کلاینت و پل اتصال به سرویس ابری `proofline.sh` هستند؛ فقط الگوهای طراحی `Agentic QA` آن‌ها (مدل **Coverage Gap** و تایید مستقل باگ با اجرای مجدد) اقتباس می‌شود.

