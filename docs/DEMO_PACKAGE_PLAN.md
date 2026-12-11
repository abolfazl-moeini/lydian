# پلن ساخت پکیج مستقل دمو (`lydian-demo`) روی خروجی `lydian`

این سند معماری و پلن پیاده‌سازی یک پکیج/مخزن مستقل (مثلاً `/Users/moeini/Dev/lydian-demo`) را تعریف می‌کند که **مصرف‌کننده خروجی‌های استاندارد `lydian`** است و بدون آلوده کردن هسته تست، دموهای ویدئویی و تعاملی می‌سازد.

---

## ۱. فلسفه معماری و قرارداد اتصال به `lydian`

۹۰٪ سختی دموسازی واقعی (راه‌اندازی محیط ایزوله با `Mockoon` و `Docker Compose`، ریست دیتا، لاگین چند نقش هم‌زمان، انتظارهای قطعی و اجرای بدون خطا) در `lydian` انجام می‌شود. `lydian-demo` هیچ تست‌پارسر یا رانر مرورگر جدیدی نمی‌سازد؛ فقط پوشه خروجی `evidence/<run_id>/` را مصرف می‌کند:

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ هسته lydian (منبع حقیقت اجرا و ضبط خام)                               │
│   lydian run --manifest ... --feature ... --record-demo                 │
│   خروجی: evidence/<run_id>/                                             │
│     ├── summary.json       (باید status === "passed" باشد)             │
│     ├── storyboard.json    (صحنه‌ها، زمان‌بندی، کپشن، نقش و تارگت)     │
│     ├── video.webm         (یا خروجی خام Maestro / DemoTape / VHS .tape)│
│     └── steps/<step_id>/   (before.png, after.png, assertion.json)      │
└────────────────────────────────────┬────────────────────────────────────┘
                                     │ (قرارداد فایل‌محور؛ بدون وابستگی به src/ lydian)
                                     ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ پکیج مستقل lydian-demo (تدوین، صداگذاری و انتشار)                      │
│   lydian-demo build --evidence <run_dir> --config demo.yaml --out dist/ │
│     ├── لایه ۱: تولید صدا با TTS محلی (Kokoro / Qwen3-TTS)              │
│     ├── لایه ۲: برش مکث‌ها و Auto-Zoom (FFmpeg / OpenScreen)           │
│     ├── لایه ۳: Intro/Outro، Callout و قاب دستگاه (HyperFrames)         │
│     └── لایه ۴: خروجی تعاملی کلیکی (OpenShowcase — MIT)                │
└─────────────────────────────────────────────────────────────────────────┘
```

### قوانین کلیدی مرز میان دو پکیج
1. **قانون پاس‌بودن پیش‌شرط دمو (Fail-Closed):** `lydian-demo` از روی اجرایی که `summary.json` آن `passed` نباشد دمو نمی‌سازد (دمو فقط از جریان سالم و تاییدشده تولید می‌شود).
2. **صفر قفل SaaS (Local-First):** تمام مراحل TTS، تدوین، رندر و گالری تعاملی بدون کلید API پولی و کاملاً آفلاین کار کنند.
3. **لایسنس پاک:** `HyperFrames` (`Apache-2.0`) به‌جای `Remotion`، `OpenScreen` (`MIT`) برای تدوین/Auto-Zoom، `OpenShowcase` (`MIT`) برای گالری تعاملی عمومی، و `Charm VHS` (`MIT`) برای ترمینال.
4. **عدم کوپلینگ به سورس داخلی `lydian`:** مطابق قانون منع اتصال سورس محلی در [AGENTS.md](../AGENTS.md)، `lydian-demo` فقط قرارداد JSON (`summary.json` و `storyboard.json`) یا پکیج منتشرشده `lydian` را مصرف می‌کند.

---

## ۲. قرارداد ورودی `storyboard.json` (تولیدشده توسط `lydian` در فاز `K1.3`)

```json
{
  "schema_version": 1,
  "run_id": "20261210-003000-a1b2",
  "project": "sample-app",
  "status": "passed",
  "feature_file": "features/workflow.feature",
  "video_path": "video.webm",
  "scenes": [
    {
      "step_id": "01-applicant-create-item",
      "actor": "applicant",
      "target": "web_portal",
      "started_at_ms": 1200,
      "duration_ms": 3400,
      "caption": "Applicant creates a new item in table D",
      "narration": "متقاضی آیتم جدید را در جدول ثبت می‌کند",
      "focus_box": { "x": 420, "y": 280, "width": 220, "height": 44 },
      "before_png": "steps/01-applicant-create-item/before.png",
      "after_png": "steps/01-applicant-create-item/after.png",
      "raw_media": null
    }
  ]
}
```

---

## ۳. پلن مرحله‌به‌مرحله ساخت `lydian-demo`

### فاز `D0`: اسکلت پکیج و اعتبارسنجی قرارداد ورودی

- **ساختار پیشنهادی مخزن `/Users/moeini/Dev/lydian-demo`:**
  ```text
  lydian-demo/
  ├── package.json
  ├── bin/lydian-demo.ts
  ├── src/
  │   ├── cli/index.ts              # فرمان‌های doctor, build, interactive
  │   ├── core/storyboard.ts        # اسکیمای Zod برای storyboard.json و demo.yaml
  │   ├── audio/tts-router.ts       # پل TTS محلی (Kokoro / Qwen3-TTS / silent)
  │   ├── video/trim-and-zoom.ts    # FFmpeg + الگوهای video-use / aidemo
  │   ├── video/hyperframes.ts      # رندر Intro/Outro، Badge نقش و قاب دستگاه
  │   ├── platforms/mobile-vhs.ts   # مصرف خروجی Maestro و Charm VHS (.tape)
  │   └── interactive/showcase.ts   # تولید گالری کلیکی با الگوی OpenShowcase
  └── tests/
      ├── unit/
      └── fixtures/sample-evidence/
  ```
- **تست قرمز اول (RED):**
  - رد شدن فوری اگر `summary.json` وضعیتی غیر از `passed` داشته باشد.
  - رد شدن اگر `storyboard.json` فاقد `scenes` یا فایل مدیای اشاره‌شده در دیسک باشد.
- **دستور تایید:** `npm run typecheck && npm run test`

---

### فاز `D1`: گویندگی محلی (`Kokoro` / `Qwen3-TTS`) و تدوین هوشمند (`FFmpeg` / `OpenScreen`)

#### تسک `D1.1`: موتور TTS محلی و هم‌ترازی زمانی (`tts-router.ts`)
- **هدف:** تبدیل `narration` (یا `caption`) هر صحنه در `storyboard.json` به فایل صوتی و محاسبه طول دقیق هر کلیپ صوتی.
- **انتخاب‌ها:**
  - انگلیسی/سریع: **`Kokoro`** (سلف‌هاست، بدون GPU سنگین).
  - فارسی/دوزبانه: **`Qwen3-TTS`** (یا جایگزین تزریق‌پذیر محلی از طریق Adapter).
  - بدون صدا: حالت `silent` برای ویدئوهای صرفاً کپشن‌دار.
- **قانون همگام‌سازی:** اگر طول صدای تولیدشده برای یک صحنه بیشتر از `duration_ms` بود، بخش بین‌گامی ویدیو با `FFmpeg` کشیده (Freeze Frame تمیز روی `after.png`) یا سرعت صدا در بازه مجاز (`<= 1.15x`) تنظیم می‌شود؛ هرگز صدای صحنه روی صحنه بعدی نمی‌افتد.

#### تسک `D1.2`: حذف مکث‌ها و Auto-Zoom دترمینستیک (`trim-and-zoom.ts`)
- **الهام از `aidemo` / `Hmache/demo` / `video-use` و `OpenScreen`:**
  - حذف فریم‌های سکون طولانی بین `started_at_ms` صحنه‌ها با `FFmpeg`.
  - اعمال Auto-Zoom نرم روی `focus_box` هر صحنه (یا خروجی قابل باز کردن در پروژه `OpenScreen` برای ویرایش دستی دقیق‌تر پیش از انتشار نهایی).
  - افزودن زیرنویس (SRT/ASS) از روی `caption` یا `narration`.

---

### فاز `D2`: سکانس‌های Intro/Outro، Badge نقش‌ها و قاب دستگاه (`HyperFrames`)

- **هدف:** تبدیل ویدئوی خام تست به دموی محصول حرفه‌ای بدون استفاده از `Remotion` (به‌دلیل محدودیت لایسنس تجاری).
- **کارها:**
  - تعریف قالب‌های HTML/CSS/JS در **`HyperFrames`** (`Apache-2.0`):
    - اسلاید شروع (نام پروژه، سناریو و خلاصه جریان).
    - نوار وضعیت یا Badge بالای صحنه که تغییر نقش (`Applicant` ↔ `Reviewer`) و تغییر پلتفرم (`Web` ↔ `Mobile` ↔ `Desktop`) را در سناریوهای چندکاربره نمایش می‌دهد.
    - قاب دستگاه (Browser Frame / Mobile Frame / Terminal Frame).
    - اسلاید پایان (Call-to-Action / خلاصه قابلیت).
  - رندر کاملاً دترمینستیک از طریق CLI `HyperFrames` به `demo.mp4` با وضوح `1080p` یا `4K`.

---

### فاز `D3`: پشتیبانی یکپارچه موبایل، دسکتاپ و ترمینال در همان تایم‌لاین

- **موبایل (`Maestro`):** اگر `raw_media` صحنه از `maestro record --local` (یا ضبط `ws-scrcpy` روی `Docker-Android`) آمده باشد، در تایم‌لاین `HyperFrames` داخل قاب موبایل قرار می‌گیرد.
- **دسکتاپ (`DemoTape` / `OpenScreen`):** مصرف مستقیم ویدئو/اسکرین‌شات خروجی `DesktopNativeAdapter` در همان توالی صحنه‌ها (برای سناریوهای ترکیبی Web + Desktop + Mobile).
- **ترمینال (`Charm VHS`):** اگر صحنه مربوط به تارگت `cli` و دارای فایل `.tape` باشد، رندر خودکار توسط `vhs` به MP4/GIF و الحاق به تایم‌لاین نهایی.

---

### فاز `D4`: خروجی تعاملی کلیکی (Interactive Walkthrough)

- **مسیر پیش‌فرض (لایسنس آزاد `MIT`):**
  - ساخت بسته استاتیک HTML/JS با **`OpenShowcase`** (یا رندر سبک بومی از روی `steps/*/after.png` + `focus_box` + `caption`) که کاربر بتواند گام‌به‌گام روی Hotspotها کلیک کند و جریان را در مرورگر بدون نیاز به نصب اپ طی کند.
- **مسیر اختیاری داخلی (با پرچم صریح لایسنس):**
  - در صورت استفاده صرفاً داخلی و عدم نیاز به توزیع محصولی، بررسی تبدیل مستقیم `Playwright trace.zip` با **`Specreel`** (`AGPL`).

---

## ۴. نقشه اولویت اجرا بین دو پلن

1. **ابتدا پلن ۱ — فاز `K0` و `K1` در `lydian`:** چون تا وقتی `Mockoon`، `report.html` و خروجی `storyboard.json` در `lydian` آماده نشوند، پکیج دمو ورودی استاندارد و محیط ایزوله قابل اتکا ندارد.
2. **سپس پلن ۲ — فاز `D0` و `D1` در `lydian-demo`:** تولید اولین `demo.mp4` واقعی از روی خروجی یک تست سبز `sandbox-web` در `lydian`.
3. **در ادامه به‌صورت موازی:** تکمیل درایورهای `K2` (`DesktopNative`, `Maestro`, `agent-browser`) در `lydian` و اتصال آن‌ها به `D2`/`D3` (`HyperFrames`, موبایل/ترمینال، و `OpenShowcase`).
