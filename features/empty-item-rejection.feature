Feature: Empty request validation

  Scenario: The UI does not create a blank request
    Given applicant is using web target "web_portal"
    And reviewer is using web target "web_portal"
    When applicant creates item "" through the UI
    Then applicant proves no blank item was created after reload and in reviewer session
