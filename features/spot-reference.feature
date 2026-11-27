@low-confidence
Feature: Spot cross-platform course workflow

  @low-confidence
  Scenario: Confirm the intended student and administrator journey
    Given the approved Spot test workflow and synthetic accounts are configured
    When the confirmed workflow is run across web, mobile, and desktop
    Then every required state change is proven after reload, through the backend, and across sessions
