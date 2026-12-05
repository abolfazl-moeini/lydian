Feature: SparkPlayer Web portal access and role isolation
  The web portal is exercised against the real seeded backend at
  http://127.0.0.1:8019 (APP_ENV=testing). All accounts are synthetic.

  @guards
  Scenario: Unauthenticated protected routes redirect to their login pages
    Given student opens a fresh SparkPlayer web session at "/"
    When student visits "/dashboard" and is redirected to "/login"
    And student visits "/admin" and is redirected to "/admin/login"
    And student visits "/instructor" and is redirected to "/instructor/login"
    Then student proves the SparkPlayer web state after reload, through the backend, and across sessions

  @student @otp @rtl
  Scenario: Student signs in with OTP and sees active courses in Persian RTL
    Given student opens a fresh SparkPlayer web session at "/login"
    When student signs in with OTP using phone "09120000003"
    Then student is on "/dashboard" and the page is Persian RTL
    And student sees the active course "دوره جامع امنیت وب E2E" in the course list
    Then student proves the SparkPlayer web state after reload, through the backend, and across sessions

  @admin @filament
  Scenario: SuperAdmin signs in and sees the Admin Dashboard and its resources
    Given admin opens a fresh SparkPlayer web session at "/admin/login"
    When admin signs in to the admin panel with the seeded superadmin credentials
    Then admin sees the Admin Dashboard widgets and all six resources
    Then admin proves the SparkPlayer web state after reload, through the backend, and across sessions

  @instructor @rbac
  Scenario: Instructor signs in but cannot reach the admin panel
    Given instructor opens a fresh SparkPlayer web session at "/instructor/login"
    When instructor signs in to the instructor panel with the seeded instructor credentials
    Then instructor sees the Instructor panel and its three resources
    When instructor visits "/admin" and is denied the admin panel
    Then instructor proves the SparkPlayer web state after reload, through the backend, and across sessions
