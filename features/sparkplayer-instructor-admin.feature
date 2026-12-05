Feature: SparkPlayer instructor and SuperAdmin panels
  Instructor ownership isolation, course + section creation, RBAC boundaries,
  and SuperAdmin entitlements, devices, and audit logs are exercised through the real Filament UI.

  Background:
    Given the SparkPlayer E2E backend is reset

  Scenario: An instructor sees only their own courses and cannot edit another instructor's course or open admin routes
    Given instructor is signed in to SparkPlayer
    When instructor opens "/instructor/instructor-courses"
    Then instructor sees "دوره جامع امنیت وب E2E"
    And instructor does not see "دوره اختصاصی مدرس دوم E2E"
    When instructor cannot open "/instructor/instructor-courses/${course2Id}/edit"
    And instructor cannot open "/admin"

  Scenario: An instructor creates a course with a section that the SuperAdmin can also see
    Given instructor is signed in to SparkPlayer
    And admin is signed in to SparkPlayer
    When instructor creates a course "دوره جامع تست خودکار"
    And instructor adds a section "فصل اول" to the current course
    And instructor opens "/instructor/instructor-courses"
    And admin opens "/admin/courses"
    Then instructor sees "دوره جامع تست خودکار"
    And instructor proves "دوره جامع تست خودکار" after reload at "/instructor/instructor-courses" and admin sees "دوره جامع تست خودکار"

  Scenario: The SuperAdmin lists entitlements devices and audit logs
    Given admin is signed in to SparkPlayer
    When admin opens "/admin/entitlements"
    Then admin sees "SPOT-WEB-ACTIVE-0001"
    When admin opens "/admin/device-activations"
    Then admin sees "macos"
    When admin opens "/admin/audit-logs"
    Then admin sees the audit log listing
