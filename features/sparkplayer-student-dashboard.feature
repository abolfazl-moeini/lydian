Feature: SparkPlayer student dashboard
  OTP login, locale switching, license keys, device revocation and scoped
  API keys are driven through the real UI and re-checked after a hard reload.

  Background:
    Given the SparkPlayer E2E backend is reset
    And student is signed in to SparkPlayer

  Scenario: The locale switches between fa and en and persists across reloads
    Then student sees the "rtl" layout
    When student switches the locale to "en"
    Then student sees the "ltr" layout
    When student reloads the page
    Then student sees the "ltr" layout
    When student switches the locale to "fa"
    Then student sees the "rtl" layout
    When student reloads the page
    Then student sees the "rtl" layout

  Scenario: The active course shows a masked license key that can be revealed
    When student opens "/dashboard/courses/${course1Id}"
    Then student sees "دوره جامع امنیت وب E2E"
    And student sees the masked license key
    When student reveals the license key
    Then student sees the revealed license key

  Scenario: A student revokes a device and the change survives a hard reload
    When student opens "/dashboard/devices"
    And student revokes the device "MacBook Pro E2E"
    And student reloads the page
    Then student sees "غیرفعال شده"

  Scenario: A student creates and revokes a scoped API key
    When student opens "/dashboard/api-keys"
    And student creates an API key "E2E Student Scoped Key" with scope "customer:entitlements.read"
    Then student sees the one-time API key
    When student reloads the page
    Then student sees "E2E Student Scoped Key"
    When student revokes the API key "E2E Student Scoped Key"
    And student reloads the page
    Then student sees "غیرفعال شده"

  Scenario: The revoked device is proven after reload and in the admin session
    Given admin is signed in to SparkPlayer
    When student opens "/dashboard/devices"
    And student revokes the device "MacBook Pro E2E"
    And admin opens "/admin/device-activations"
    Then student proves "غیرفعال شده" after reload at "/dashboard/devices" and admin sees "macos"
