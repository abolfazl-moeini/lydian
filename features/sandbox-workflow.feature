Feature: Multi-actor sandbox workflow

  Scenario: An item created by the applicant is visible to the reviewer
    Given applicant is using web target "web_portal"
    And reviewer is using web target "web_portal"
    When applicant creates item "Request 42" through the UI
    When reviewer approves the first item through the UI
    Then applicant proves item "Request 42" after reload at API path "/api/items?status=approved" and in reviewer session
