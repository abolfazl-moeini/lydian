Feature: Deterministic visual geometry violation

  Scenario: An unsatisfiable approved gap rule fails with its rule id
    Given applicant is using web target "web_portal"
    And reviewer is using web target "web_portal"
    When applicant creates item "Visual item 8" through the UI
    Then applicant visual rule "VG-GAP-1" checks gap between "#approve-btn" and "#tiny-icon" is at least 999 px on "web_portal"
