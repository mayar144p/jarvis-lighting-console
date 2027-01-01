---
name: verify-work
description: Run runtime verification and falsifiable checks before declaring any feature or bugfix complete.
---

# Verification Workflow
1. **Define done criteria:** List the exact user-visible behavior and the terminal/UI proof required.
2. **Verify test validity:** For any new test, verify a realistic bug in the target code would make it fail (do not test mocks).
3. **Run the real artifact:** Execute the test suite and start/exercise the real application flow.
4. **Test blocked/edge cases:** Confirm invalid inputs or missing states fail cleanly as expected.
5. **Independent check (if subagents are available):** Spawn a fresh subagent with zero prior context to run the verification steps and grade the output against the done criteria.
6. **Report proof:** Return the command output, logs, or failure trace—never just a summary saying "tests pass."
