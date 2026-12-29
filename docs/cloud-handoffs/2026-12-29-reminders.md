# Task dates and in-app reminders, 29 December 2026

## Scope

Preserve Markdown spacing and blank tasks when editing an in-app schedule. Rank due rows before limiting results and keep dismissed reminders scoped to the active visit.

Related work includes #1345, #1310.

## Source and review order

The review branch `codex/cloud-swarm-20261229-reminders` starts at `12a1fbc0f7749ffe5365999d66a73e1ce2d09d0d`, the main commit checked before publication. Its original offline checkpoint is `e2944f02922f7ec5d72d8ad9763637717e994cc1`. The PR consolidates the code and tests from that checkpoint with this handoff. The PR head identifies the published snapshot. The IDs below identify the offline source commits, oldest first.

```text
01a5c699b7061b3482a85fd0d6facab7e8ca91bd fix(tasks): preserve blank lines and spacing when editing a schedule
5c556b0160044c45a7b8989fdccd1988a6ab7c4e fix(tasks): rank scheduled rows before applying the result limit
7e5f12591629d26d950caf07c2f2f48dfbfda9ce test(tasks): cover timed in-app reminder save and clear after reload
2b68ceb8396449cfcf8719486d656cda88f0ba49 docs(tasks): hand off schedule preservation and reminder ordering
9b415732948f787f396275130b8540dfc5141930 fix(tasks): continue capped reminders after dismissal and recover missed reads
c963552285880dff4518877e86ce9b555bca8b46 docs(tasks): record reminder continuation and WebKit verification
a0beb8a99afee6ece9372f76f3cf3239308cac78 fix(tasks): bind reminder dismissal to the current workspace visit
e2944f02922f7ec5d72d8ad9763637717e994cc1 docs(tasks): record reminder session regression checks
```

This uses the in-app scheduler introduced in #1345. Keep the native notification proposal and its Save investigation separate.

## Verification

[#1345](https://github.com/devot-notes/devot/pull/1345) and [#1310](https://github.com/devot-notes/devot/pull/1310) triage. Preserve blank tasks, hard breaks and adjacent text. Rank the earliest due rows before applying the result cap. Twenty-eight focused tests passed. Generated fixtures covered 5,001 tasks in one note and 401 matching notes. WebKit saved an in-app reminder, reloaded, cleared it and checked the stored Markdown. This tests the current scheduling form. The older F2/native notification flow remains separate and its Mac Save problem remains open. A follow-up excludes previously dismissed reminders before the limit, loads subsequent pages on demand and retries a failed read on the existing clock tick. Twenty focused cases passed, including 401 same-time reminders in one note and an edited label at the same position. In an additional one-off WebKit exercise the editor saved 201 synthetic tasks for midnight. After reload, dismissing the first 200 notices in order revealed number 201, which could also be dismissed. The notice queue is scoped to the active workspace and day. Five mounted component tests cover the follow-up that invalidates old work on an A to B to A workspace visit or a core replacement. Two cases failed before the change.

Run the focused checks from a clean checkout, then run the full `pnpm test:fast` suite and the applicable repository gates before merging.

```sh
pnpm format:check && pnpm lint && pnpm typecheck
pnpm test:fast src/renderer/src/TaskReminders.test.tsx tests/core/task-rows.test.ts --maxWorkers=1
DEVOT_UI_WORKERS=1 pnpm test:ui --project=webkit tests/ui/notes.spec.ts --retries=0
```

## Published paths

```text
docs/cloud-handoffs/2026-12-29-reminders.md
src/core/notes/search.ts
src/core/notes/types.ts
src/core/taskSchedule.ts
src/core/taskSearch.ts
src/renderer/src/TaskReminders.test.tsx
src/renderer/src/TaskReminders.tsx
tests/core/task-rows.test.ts
tests/ui/notes.spec.ts
```
