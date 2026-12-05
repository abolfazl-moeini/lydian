Feature: SparkPlayer student download portal
  A signed-in student sees every platform release card, follows real
  download links, and keeps the portal usable when the network fails.

  Background:
    Given the SparkPlayer E2E backend is reset
    And student is signed in to SparkPlayer

  Scenario: A student sees every platform card after OTP login
    When student opens "/dashboard/downloads"
    Then student sees all platform download cards
    And student verifies every download link is real
    And student sees the "rtl" layout

  Scenario: A download link returns HTTP 200 with a valid body
    Given the external download host serves a deterministic file
    When student opens "/dashboard/downloads"
    And student follows the "SparkPlayer-1.0.0-Setup.exe" download link
    Then the download responds with HTTP 200
    And student still sees the download portal without a page crash

  Scenario: A 503 from the download endpoint does not crash the portal
    When student opens "/dashboard/downloads"
    And the download endpoint is forced to return 503
    And student follows the "SparkPlayer-1.0.0-Setup.exe" download link
    Then the download responds with HTTP 503
    And student still sees the download portal without a page crash
    And the browser has no uncaught page errors

  Scenario: The download portal is proven after reload and across sessions
    Given admin is signed in to SparkPlayer
    When student opens "/dashboard/downloads"
    And admin opens "/admin"
    Then student proves "SparkPlayer-1.0.0-Setup.exe" after reload at "/dashboard/downloads" and admin sees "دوره‌ها"
