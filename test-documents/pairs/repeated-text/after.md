# Release checklist

Follow these steps for every release, including hotfixes.

## Before the release

Freeze the release branch first.

Run the full test suite on the release branch. Check that the tests pass on
every supported platform.

Tag the release commit and write the release notes.

## After the release

Announce the release in the team channel and close the milestone.

## Hotfixes

Run the full test suite on the release branch. Check that the tests pass on
every supported platform. A hotfix waits for the same checks as a release.
