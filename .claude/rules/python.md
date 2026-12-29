---
paths:
  - "companion/**/*.py"
---

- Pydantic models inherit from `hemi.models.Model`, which is frozen and rejects unknown fields.
- Pass the current time in as an argument. Do not call `datetime.now()` inside a rule, so tests can fix the clock.
- Raise on states that should be impossible. Do not log and continue, because a silent fallback in the consent or action path is a privacy bug.
- Test behaviour through public functions. Name a test after the promise it checks, such as `test_consent_does_not_reach_back`.
