Feature: SpotPlayer Application Settings Management
  به عنوان یک دانشجو (Student)
  می‌خواهم زبان رابط کاربری، رفتار پخش ویدیو، دانلود شبانه و تنظیمات شبکه را شخصی‌سازی کنم
  تا اپلیکیشن متناسب با زبان و منابع سیستم من کار کند.

  Background:
    Given اپلیکیشن SpotPlayer اجرا شده و کاربر در نقش "Student" در صفحه "Courses List" قرار دارد

  # ------------------------------------------------------------------
  # Happy Path
  # ------------------------------------------------------------------
  @e2e @app @happy-path @role:student @settings
  Scenario: تغییر زبان رابط کاربری به فارسی و ذخیره تنظیمات پخش و دانلود شبانه
    # Actor/Role: Student
    When کاربر روی آیکون چرخ‌دنده "Settings" در هدر "Courses List" کلیک می‌کند
    And در بخش "General Settings"، مقدار منوی کشویی "Language" را از "English" به "فارسی" تغییر می‌دهد
    And تیک گزینه "Pause On Remove Window Focus" را فعال می‌کند
    And در بخش "Night Download"، ساعت شروع "From" را روی "02:00" و ساعت پایان "Till" را روی "07:00" تنظیم می‌کند
    And در بخش "Network Settings"، اسلایدر "Concurrent Download Per File" را تغییر می‌دهد
    And در بخش "Video Settings"، وضعیت "Render Video Using GPU" و کیفیت "Quality" را تنظیم می‌کند
    And روی آیکون بازگشت "Back to Courses" در هدر "Settings" کلیک می‌کند
    Then جهت چیدمان رابط کاربری و برچسب منوها به زبان فارسی تغییر می‌یابد
    When کاربر اپلیکیشن را بسته و مجدداً اجرا (Reload/Restart) کرده و وارد صفحه "Settings" می‌شود
    Then زبان انتخابی ("فارسی")، وضعیت چک‌باکس "Pause On Remove Window Focus"، بازه "Night Download" ("02:00" تا "07:00") و مقادیر "Network/Video Settings" عیناً در فایل پیکربندی محلی (Local Config/DB) و UI حفظ شده‌اند

  # ------------------------------------------------------------------
  # Edge Cases
  # ------------------------------------------------------------------
  @e2e @app @edge-case @validation @role:student @settings
  Scenario: رفتار سیستم هنگام تنظیم بازه نامعتبر یا خالی در دانلود شبانه (Night Download)
    # Actor/Role: Student
    Given کاربر در صفحه "Settings" قرار دارد
    When کاربر در بخش "Night Download" مقدار "From" و "Till" را برابر یکدیگر انتخاب می‌کند (یا فقط یکی از دو فیلد را پر می‌کند)
    And به صفحه "Courses List" بازمی‌گردد و مجدداً به "Settings" مراجعه می‌کند
    Then سیستم بازه زمان‌بندی نامعتبر را فعال نمی‌کند یا پیام راهنمای اصلاح بازه نمایش می‌دهد
    And هیچ دانلود خودکاری خارج از بازه معتبر آغاز نمی‌شود
