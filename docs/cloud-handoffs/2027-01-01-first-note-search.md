# First local note · keyboard search handoff

## Scope and evidence

- Branch `codex/devot-first-note-search-20270101` from main `941b3fae06701fbd4904b53f16d0c66efaa5ea28`.
- Implementation on GitHub `69eb4d7a95da7d177f4af02287aa706a19966518` corresponds to isolated local commit `052b524244ef0eadeae8d4d52c670b628350ec66`. Both have tree `4de6509f42e31056b57490b3f50066534b13dd5b`. The following commit adds only this handoff. The draft tracks the exact review head and hosted results.
- The seeded library already has two sample notes and New Note already puts the keyboard in the body. Capture, local autosave and optional sync stay unchanged. This change covers finding a note again from the desktop search field. No setup, account, AI, network or new instrumentation is needed.
- Previously a quick Return during the 40/120 ms debounce submitted the query. Moving to results then took **a second Return**. Between dispatch and reply a single Return could focus a stale row. Waiting until results were visible already took just one Return.
- Now one unmodified Return requests the current results' existing tab stop. The field retains focus while waiting. The editor stays on the open note until a separate open command. This removes one keystroke on the fast submission path and avoids acting on stale results. No human completion time or under-60-second rate has been measured.

## Reproduction with synthetic data

1. Launch with the seeded welcome fixture. Use New Note, type `Pack the telescope` in the body and wait for the fixture store to contain it. Reload and open the welcome note.
2. Press Shift+Cmd+F, enter `telescope`, hold the worker's search reply and press Return. Check the search field still has focus. Release the reply. Only the match should take focus. Verify the welcome title is still open. Cmd+Return now opens the matching body.
3. Also exercise submission before the debounce fires. Try changing query or notebook, starting composition, leaving and refocusing the field, no match, a failed reply and explicit retry. The earlier request must never pull focus away. A later background refresh must not complete a failed Return.
4. Check the result outline, IME candidate acceptance and VoiceOver on macOS before sign-off. The phone shell, permission controls, sample content, and production storage were untouched. Keep #1377 and #1380 separate, recheck CI on the eventual main, and do not bypass any gates.

## Paths and checks

- `src/renderer/src/useSearch.ts` keeps the handoff tied to the current search and clears it on failure or input/scope change. `src/renderer/src/SearchField.tsx` checks continued keyboard intent. `src/renderer/src/ListHeader.tsx` delegates to the current layout after rows mount.
- `src/renderer/src/searchReturn.test.tsx` and `src/renderer/src/useSearch.test.ts` cover the component and worker boundaries. The first two regression cases failed on main as expected (no handoff and a handoff to the previous row). One intermediate case also caught a failed search taking focus on a later refresh.
- Linux, Node 24.24.0, pnpm 12.10.1, offline frozen lock. `pnpm format`, `pnpm lint`, `pnpm typecheck` passed. The four focused suites below passed 50/50. `pnpm test:fast` was red with 10,334 passed, 42 skipped, one timeout at `src/renderer/src/editor/markdown.test.ts:581` (6,164 ms against 5,000 ms). The unchanged parser case passed separately in 4,149 ms. Retain the full-run failure.
- `tests/ui/search.spec.ts` tests the fast path. `tests/ui/welcome.spec.ts` exercises the seeded journey. The second command below discovered 44 tests with `--list`. WebKit 2370 was absent locally. Verify the hosted WebKit result on the exact draft head. Browser fixtures simulate IPC and storage. Native Apple behavior and real-user timing remain unverified.

```sh
pnpm exec vitest run --project fast src/renderer/src/{searchReturn.test.tsx,SearchField.test.tsx,useSearch.test.ts,ListHeader.test.tsx}
pnpm test:ui --project=webkit tests/ui/search.spec.ts tests/ui/welcome.spec.ts tests/ui/keyboard-nav.spec.ts tests/ui/search-view.spec.ts
```
