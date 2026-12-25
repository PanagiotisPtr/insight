# Acceptance

What the [plan](plan.md) promised, and how each promise was checked. All results are for the app built from commit `c6951c0`, run as the packaged `dist/Insight.app` on an Apple M4 with macOS 27.2.1. Later commits changed only test scripts and documents.

**Pass** means it was run and it passed. **Pass, checked differently** means it passed, but not in the way the plan describes. **Partly** means that something in it has not been checked. **Open** means not done yet.

| Suite | Command | Result |
| --- | --- | --- |
| Engine, client and contract | `pnpm vitest run` | 95 of 95 |
| End-to-end, packaged app | `INSIGHT_APP=dist/Insight.app npx playwright test` | 52 of 52 |
| Ten demo steps, packaged app, network blocked | `INSIGHT_EXEC=$PWD/scripts/offline.sh pnpm demo:check` | 3 of 3 widths |
| Speed, packaged app | `SPEED=1 INSIGHT_APP=dist/Insight.app npx playwright test` | Every budget met |
| 8-hour run, packaged app | `INSIGHT_APP=dist/soak-app/Insight.app caffeinate -dis node e2e/soak.ts 8` | Open: stopped after 19 minutes on 25 December 2026, at the owner's request, without a problem. See [the record](results/long-run-stopped-2026-12-25.ndjson) |

## Checked differently, or not checked

- **Offline.** The demo ran with every connection beyond this Mac refused by macOS (`scripts/offline.sh`), not with Wi-Fi off. That run needs Chromium's own sandbox switched off. All other runs had it on.
- **By hand.** A script did the ten demo steps with mouse and keyboard events, and the pictures of every step were looked at. Nobody has yet clicked through them on the real screen.
- **Menu shortcuts.** Tests choose the menu items, because key combinations sent by the test tool do not reach the Mac's menus. The real combinations, such as ⌘J, were not pressed.
- **macOS notifications and Dock badge.** Tests check what Insight asks macOS to show. No real notification was seen.
- **CPU slowdown.** "4x" slows the window. The engine and Meilisearch run at normal speed.
- **Two budgets ran at normal speed only:** opening the app, and a key press during the first import.
- **One unexplained error.** The first start of the 8-hour run counted one problem in its first seconds. The run was stopped, and the text of the problem had not been saved. It did not come back in 6 short runs, 113 launches and a second start that ran for 7 minutes. That one was stopped to fix three small flaws found by other checks. The script now saves problems within a minute.
- **One test depends on a quiet Mac.** "5,000 pull requests import and a restart resumes" once took 256 ms where 250 is allowed, while the end-to-end tests ran at the same time. It passes alone.

## Milestones

| Criterion | Result | How |
| --- | --- | --- |
| **1.** 100,000-line diff scrolls in budget with a thread, hover card and ⌘F highlight | Pass | Speed run, see Scrolling. All three are on screen when scrolling starts |
| **1.** Text search over 5,000 pull requests, with parts of code names | Pass | Speed run for the time, `search.test.ts` for parts of code names |
| **1.** A killed client resumes without losing or repeating a change | Pass | `kill.test.ts`, 100 kills |
| **1.** A choice that fails is replaced in the plan | Pass | `spikes/README.md` has the measurements |
| **2.** Every message has a schema, an example and a page in the guide | Pass | `guide.test.ts` |
| **2.** Conformance passes against the mock client | Pass | `conformance.test.ts` |
| **2.** It fails with a clear reason against broken clients | Pass | 17 kinds of broken client, including the four in the plan |
| **2.** A Python client passes using only the guide and schema | Pass | Written by a separate agent that was given only those two. 15 rules pass, 6 are for features it does not offer |
| **3.** 5,000 pull requests import while the app stays usable, and a restart resumes | Pass | `sync.test.ts`, and the speed run presses keys during the import |
| **3.** Killing Insight 100 times during sync loses, repeats or corrupts nothing | Pass | `kill.test.ts` |
| **3.** A deleted search index is rebuilt with identical results | Pass | `search.test.ts` |
| **3.** A database upgrade keeps drafts and saved views | Pass, checked differently | `db.test.ts` upgrades a real database to a made-up next version, because there is no older version yet |
| **4.** All inbox mockups work with live data | Pass | `inbox.spec.ts`, and screenshots compared with the designs |
| **4.** Every Inbox and Notifications rule has a test | Pass | `inbox.test.ts`, `sync.test.ts`, `chat.test.ts`, `review.test.ts`, `inbox.spec.ts` |
| **4.** Works by keyboard, and live updates never change the selected row | Pass | `inbox.spec.ts` |
| **5.** Unified, Split, Suggest edit, tree, viewed files, ⌘F and ⌘P | Pass | `review.spec.ts` |
| **5.** Comments, replies, resolving, drafts, Approve and Submit | Pass | `review.spec.ts`, `review.test.ts` |
| **5.** Rejected, partly posted, timed-out and offline submissions recover | Pass | `review.spec.ts`, `review.test.ts` |
| **5.** A push during a review keeps the place and every draft | Pass | `review.spec.ts` |
| **6.** The `@` flow by keyboard and by mouse | Pass | `search.spec.ts` |
| **6.** Apply View filters the inbox and can be saved | Pass | `search.spec.ts` |
| **6.** A result in code or a comment opens that exact line | Pass | `search.spec.ts` |
| **6.** A new pull request is findable by text within 2 seconds | Pass | `search.spec.ts`, `search.test.ts` |
| **7.** Side chat and "Ask about this" stream, stop, retry and survive | Pass | The AI tests in `e2e`, `chat.test.ts` |
| **7.** Accepting an AI comment makes a draft and sends nothing | Pass | The AI tests in `e2e` |
| **7.** Walkthrough links show the right lines, also outside the diff | Pass | The AI tests in `e2e` |
| **7.** Hover cards cancel, and never cover the code | Pass | The AI tests in `e2e`, `chat.test.ts` |
| **7.** Annotations arrive without moving the page | Pass | `review.spec.ts` |
| **8.** Every setting applies at once and survives a restart | Pass | `app.spec.ts` changes every kind of setting and checks each after a restart |
| **8.** Every screen matches its mockup at three widths | Pass, checked differently | Screenshots compared by eye. The mockups do not show every screen at every width. The header leaves room for the Mac's window buttons |
| **8.** Designed loading, empty, error and offline states on every screen | Pass | `app.spec.ts`, "waiting, empty, error and offline screens", at three widths with a client made for it, and the pictures were looked at. Other tests cover the first start, search catching up, a client that does not work, signed out and refused reviews |
| **8.** No serious axe findings, full keyboard use, reduced motion | Pass | `app.spec.ts` at 1440, 720 and 400 px |
| **8.** Behaves like a Mac app | Pass, checked differently | `app.spec.ts`. See the notes above on shortcuts and notifications |
| **9.** Opens from the Applications folder and runs the demo with Wi-Fi off | Partly | Copied to `/Applications` on 25 December 2026. It opens from there, and 4 end-to-end tests pass on that copy. The whole demo passed offline from `dist`, on the same build |
| **9.** Every budget and demo step passes | Pass | Below |
| **9.** 8 hours of live updates without errors or memory growth | Open | 19 minutes ran: 513 updates, 223 review rounds and 1 deliberate client crash, with no errors. Window memory went from 228 to 270 MB, and the run was too short to say whether that levels off |
| **9.** No known bug that loses data, blocks a journey or shows in the demo | Open | None known. Decided after the 8-hour run |

## Speed

95th percentile, with 5,000 pull requests and one with 3,000 files and 100,000 changed lines.

| Action | CPU | Budget | Median | 95th percentile | Samples |
| --- | --- | --- | --- | --- | --- |
| Key press during the first import | 1x | 100 ms | 6 ms | 11 ms | 24 |
| Open the app to a usable inbox | 1x | 1500 ms | 289 ms | 312 ms | 7 |
| Move through the inbox | 4x | 100 ms | 9 ms | 15 ms | 24 |
| Switch views, one with 3,000 or so | 4x | 100 ms | 23 ms | 29 ms | 20 |
| Open search | 4x | 100 ms | 9 ms | 14 ms | 8 |
| Search key press to results | 4x | 100 ms | 24 ms | 35 ms | 38 |
| Open a synced pull request to readable code | 4x | 150 ms | 39 ms | 86 ms | 20 |
| Mark a file viewed | 4x | 100 ms | 8 ms | 10 ms | 20 |
| Go to the next file | 4x | 100 ms | 31 ms | 41 ms | 20 |
| Open the view menu, and Unified or Split | 4x | 100 ms | 40 ms | 72 ms | 24 |
| Switch side panels | 4x | 100 ms | 9 ms | 12 ms | 12 |
| Open a comment box | 4x | 100 ms | 25 ms | 31 ms | 8 |
| Find in a file while typing | 4x | 100 ms | 14 ms | 30 ms | 20 |
| Change at the client to visible | 4x | 250 ms | 47 ms | 55 ms | 12 |
| Open the 100,000-line pull request | 4x | 500 ms | 76 ms | 78 ms | 10 |
| Large: go to the next file | 4x | 100 ms | 29 ms | 50 ms | 40 |
| Large: mark a file viewed | 4x | 100 ms | 21 ms | 26 ms | 40 |
| Large: find in the long file while typing | 4x | 100 ms | 20 ms | 48 ms | 42 |
| Large: find in all files while typing | 4x | 100 ms | 20 ms | 58 ms | 42 |
| Move through the inbox | 1x | 100 ms | 7 ms | 9 ms | 24 |
| Switch views, one with 3,000 or so | 1x | 100 ms | 5 ms | 6 ms | 20 |
| Open search | 1x | 100 ms | 4 ms | 5 ms | 8 |
| Search key press to results | 1x | 100 ms | 15 ms | 16 ms | 38 |
| Open a synced pull request to readable code | 1x | 150 ms | 10 ms | 17 ms | 20 |
| Mark a file viewed | 1x | 100 ms | 7 ms | 8 ms | 20 |
| Go to the next file | 1x | 100 ms | 12 ms | 14 ms | 20 |
| Open the view menu, and Unified or Split | 1x | 100 ms | 12 ms | 49 ms | 24 |
| Switch side panels | 1x | 100 ms | 5 ms | 9 ms | 12 |
| Open a comment box | 1x | 100 ms | 16 ms | 18 ms | 8 |
| Find in a file while typing | 1x | 100 ms | 6 ms | 12 ms | 20 |
| Change at the client to visible | 1x | 250 ms | 50 ms | 52 ms | 12 |
| Open the 100,000-line pull request | 1x | 500 ms | 27 ms | 29 ms | 10 |
| Large: go to the next file | 1x | 100 ms | 18 ms | 20 ms | 40 |
| Large: mark a file viewed | 1x | 100 ms | 7 ms | 9 ms | 40 |
| Large: find in the long file while typing | 1x | 100 ms | 8 ms | 16 ms | 42 |
| Large: find in all files while typing | 1x | 100 ms | 9 ms | 17 ms | 42 |

### Scrolling

At normal speed on a 120 Hz screen.

| Surface | Budget | Frames within 16.7 ms | Frames |
| --- | --- | --- | --- |
| a long inbox | 99% | 100% | 601 |
| a diff with threads | 99% | 99.83% | 596 |
| the 100,000-line diff: thread, hover card, find | 99% | 100% | 601 |
| 3,000 files in the tree | 99% | 100% | 600 |

## The ten demo steps

Every step passed at 1440, 720 and 400 px, with the network blocked, in `e2e/demo.ts`.

| Step | Result |
| --- | --- |
| 1. Start the demo, a full inbox arrives | Pass |
| 2. ⌘J, `@package` and `@author`, open a result, apply and save | Pass |
| 3. Unified and Split, find, open by name, mark viewed | Pass |
| 4. Hover, CI annotation, ask AI, accept as a draft | Pass |
| 5. Generate a walkthrough and follow its links | Pass |
| 6. Comment, reply, suggest, approve, submit, and see what the client received | Pass |
| 7. A refused submission keeps every draft and then goes through | Pass |
| 8. Push, failed check and merge update everything | Pass |
| 9. Disconnect, read and search, reconnect | Pass |
| 10. Clear the inbox, confetti | Pass |
