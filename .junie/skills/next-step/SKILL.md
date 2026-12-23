---
name: next-step
description: Do the next open step of docs/specs/steps.md. Use it when asked for "the next step".
---

# Next step

1. Read `AGENTS.md`, `docs/specs/steps.md` and the spec it names.
2. The next step is the first one that does not say **Done**. Do that one, all of it, and nothing after it.
3. If the step starts with notes from a review, do those first. Every fix gets a test that fails without it.
4. Keep to the rules at the top of `steps.md`. Do not commit, and do not mark the step as done: a person does both after reading the changes.
5. Before you stop, run `npm run check` and `npm test` in `web`. Then say in a few lines what you changed, and what you are not sure about.
