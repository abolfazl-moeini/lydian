Feature: Approval permissions

  Scenario: The applicant cannot approve their own request
    Given applicant is using web target "web_portal"
    And reviewer is using web target "web_portal"
    When applicant creates item "Restricted Request" through the UI
    And applicant approves the first item through the UI
    Then applicant is denied approval for item "Restricted Request" and reviewer still sees it pending
