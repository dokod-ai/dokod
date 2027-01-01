---
name: dokod-tdd
description: Test-driven development (red → green vertical slices). Use when the user asks to write tests before the implementation, mentions "TDD" or "red-green loop", or needs unit, integration, or regression tests added for a feature or defect.
---

# TDD

Run the **red → green** loop in vertical slices at a public seam: test only the behavior that callers can observe, and do not reach into the internal implementation. When you write or review each test, check its design against two criteria. If it still passes after the behavior is broken (a wrong calculation, a missed call), its assertion does not work. If it fails when the internal implementation changes but the external result does not, it is tied to the implementation. When a test went from red to green and you verified the reason for its failure before you changed production code, you do not need to break production code on purpose afterwards and rerun the test as second proof. Assert the error type that callers depend on, and do not tie the test to the error message text.

## Loop rules

1. **Follow the repository's existing test setup**: Prefer the test framework, fixtures, and conventions that the code path already has. Do not start a separate setup or rework unrelated fixtures for the sake of the process.
2. **One slice at a time**: Pick one public seam (an API, service interface, exported function, or component interaction boundary) and write one focused failing test. Then write the direct implementation that is just enough to turn that contract green.
3. **First see it turn red for the right reason**: Run the test before you change production code. If it passes right away, or fails because of a syntax or environment error, fix the test first.
4. **Clean up the structure after it turns green**: Do not mix refactoring into the red-green loop. After all behavior slices are green, check whether the implementation left temporary patches, special-case branches, or duplicated logic. Finish the structural cleanup under the protection of the tests before you deliver.

## Four anti-patterns

- **Implementation coupling**: Mocking internal collaborators, testing private methods, or bypassing the interface to query the underlying store (the behavior has not changed, yet a refactor turns the test red).
- **Tautology**: Computing the expected value with the same algorithm as the production code (such as `expect(add(a, b)).toBe(a + b)`). The expected value must come from an independent literal or the specification.
- **Mock drift**: A boundary double returns a shape that the real dependency would never produce. The double must match recorded responses, types, or contract tests.
- **Horizontal slicing**: Writing all the tests in one go before the implementation. The tests degrade into checks of the code's shape instead of its behavior.

## When to skip honestly

Presentation changes such as styles and TSX layout, class names, appearance props, and purely visual elements have no business behavior to test. The same is true of changes to pure copy, language dictionaries, and static configuration. Do not write new tests for them. Running the repository's existing checks is enough.

When a test would need huge infrastructure, fragile mocks, or unstable timing, or when the seam is so shallow that it gives only a false sense of safety, **prefer no new test to a bad test**. Use the executable check closest to real behavior instead, and explain the gap. Never break a test to fit a wrong implementation, and do not silence a failure by weakening assertions or using `.skip`. When you report a behavior change, state which tests went from red to green and show their output. If you could not demonstrate red, explain the reason and the verification you used instead.
