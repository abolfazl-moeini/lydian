Feature: Advisory vision requires an exploratory policy

  Scenario: Vision audit is a coverage gap outside exploratory runs
    Given applicant is using web target "web_portal"
    When applicant records advisory vision audit rule "VG-VISION-1" for label "Approve selected button" on "web_portal"
