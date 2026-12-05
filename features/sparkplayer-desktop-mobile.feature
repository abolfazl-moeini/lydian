@app @role:student @drm
Feature: SparkPlayer desktop and mobile course registration and DRM lifecycle
  Real-world scenarios consolidated from video walkthroughs, web documentation,
  and generated edge cases. All account data is synthetic and the app starts
  from a freshly reset staging backend before every scenario.

  Background:
    Given the SparkPlayer staging backend is reset with the seeded E2E syllabus
    And the student launches SparkPlayer in Persian RTL with no stored license

  @happy-path
  Scenario: Activate a valid license and play an encrypted lesson
    When the student activates the active license key "SPOT-E2E-ACTIVE-0001"
    Then the course "دوره جامع تست موبایل E2E" appears in the course list
    When the student opens "فصل اول: ویدیو و مبانی" and selects "درس ۱: ویدیو تست رمزگذاری شده"
    Then the encrypted lesson is downloaded as a ".enc" file with an offline badge
    When the student goes offline and starts playback
    Then the player surface and the moving phone-number watermark are visible
    And no plaintext media file exists on disk

  @validation
  Scenario: Empty and invalid license keys are rejected without side effects
    When the student submits an empty license key
    Then an inline "خطا در فعالسازی" message is shown and the course list stays empty
    When the student submits the expired key "SPOT-E2E-EXPIRED-0003"
    Then a Persian activation error is shown and no course is added
    And no license token is stored in the secure vault

  @authz @403
  Scenario: Revoked license and device quota failures return 403 and wipe local keys
    When the student activates the quota-exceeded key "SPOT-E2E-QUOTA-0002"
    Then the activation fails with HTTP 403 and error code "TOTAL_DEVICE_QUOTA_EXCEEDED"
    When the student activates the revocable key "SPOT-E2E-REVOKE-0004" and the backend revokes the device
    Then the refresh call fails with HTTP 403 and error code "DEVICE_REVOKED" with "wipe_local_keys" set
    And the secure vault is empty and no ".enc" file remains on disk

  @network @500
  Scenario: Offline activation and a backend 500 are handled without a false success
    When the student submits a valid key while the device has no network
    Then a clear offline error is shown and no course is added
    When the network returns but the activation endpoint responds with HTTP 500
    Then no license is stored and the student can retry cleanly
    When the student retries after the backend recovers
    Then the seeded course appears and the app has no unhandled crash

  @drm @license-file
  Scenario: Deleted local license file blocks protected playback
    Given the student has activated a valid license and downloaded one ".enc" lesson
    When the local license file is deleted outside the app
    Then playback is blocked with a missing-license DRM error
    And the encrypted lesson cannot be decoded and no plaintext is written to disk
    When the student reactivates the same valid license key
    Then playback is allowed again and the watermark is restored

  @clock-guard
  Scenario: ClockGuard rejects a system clock rollback greater than five minutes
    Given the student is playing an offline lesson with a recorded high-water timestamp
    When the device clock is rolled back by 301 seconds
    Then playback is blocked with error "ClockTampered" and no offline token is accepted
    When the clock is restored and advanced forward again
    Then the high-water mark advances and offline playback is allowed

  @ram-only-pdf @cold-start
  Scenario: Encrypted PDFs render in RAM only and survive a cold start
    When the student opens "فصل دوم: جزوه و محتوای پیشرفته" and downloads "درس ۲: جزوه امن PDF"
    Then the secure PDF viewer shows the lesson with a watermark overlay
    And no ".pdf" file or decrypted media exists on disk
    When the app is fully closed and relaunched against the persistent database
    Then the activated course and its offline lessons are still present
    And the PDF viewer still renders without writing plaintext to disk
