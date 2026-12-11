Feature: Deterministic visual geometry

  Scenario: Healthy layout passes visual rules and the four-layer proof
    Given applicant is using web target "web_portal"
    And reviewer is using web target "web_portal"
    When applicant creates item "Visual item 7" through the UI
    Then applicant visual rule "VG-CLIP-1" checks "#approve-btn" is inside the viewport on "web_portal"
    And applicant visual rule "VG-HIT-1" checks "#approve-btn" is clickable on "web_portal"
    And applicant visual rule "VG-MODAL-1" checks no element "#modal" is visible on "web_portal"
    And applicant visual rule "VG-GAP-1" checks gap between "#approve-btn" and "#tiny-icon" is at least 8 px on "web_portal"
    And applicant visual rule "VG-OVERLAP-1" checks overlap of ".banner-a" over ".banner-b" is at most 0.9 on "web_portal"
    And applicant visual rule "VG-CLUTTER-1" checks clutter of ".banner-a,.banner-b" is at most 0.4 on "web_portal"
    Then applicant proves item "Visual item 7" after reload at API path "/api/items?status=pending" and in reviewer session
