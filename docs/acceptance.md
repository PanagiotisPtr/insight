# Acceptance

What the [plan](plan.md) promised, and how each promise was checked. Unless another build is named, results are for the app built from commit `95e4a11`, run as the packaged `dist/Insight.app` on an Apple M4 with macOS 27.2.1.

Milestone 11 came after that. Its build is `d2b37fa`. On it ran: type check, 162 of 162 unit tests, 82 of 82 end-to-end tests and the ten demo steps at three widths. The end-to-end tests and the demo ran on Linux with a virtual screen and the unpackaged app, because the owner did not want test windows on the Mac. The speed table and the long run below are older, and were not repeated.

The last build before milestone 11 is `4ee47f3`. After `95e4a11` only the app icon, the logo on the welcome screen and the inbox header changed. The owner asked for the logo and the word "Insight" to be removed from the top left, and for no more test runs. So on `4ee47f3` only this ran: type check, unit tests, and one look at the header at 1440, 720 and 400 px.

**Pass** means it was run and it passed. **Pass, checked differently** means it passed, but not in the way the plan describes. **Partly** means that something in it has not been checked. **Open** means not done yet.

| Suite | Command | Result |
| --- | --- | --- |
| Engine, client and contract, build `d2b37fa` | `pnpm vitest run` | 162 of 162 |
| End-to-end, build `d2b37fa`, unpackaged, on Linux | `npx playwright test` | 82 of 82 |
| Ten demo steps by script, build `d2b37fa`, unpackaged, on Linux | `DEMO=1 npx playwright test` | 3 of 3 widths |
| End-to-end, packaged app | `INSIGHT_APP=dist/Insight.app npx playwright test` | 71 of 71 on `b033cc9`, the build before the last header change. **Not run on the final build, at the owner's request** |
| Ten demo steps by script, packaged app, network blocked | `INSIGHT_EXEC=$PWD/scripts/offline.sh pnpm demo:check` | 3 of 3 widths on `4356d3f` |
| Speed, packaged app | `SPEED=1 INSIGHT_APP=dist/Insight.app npx playwright test` | Every budget met |
| Long run, build `c6951c0` | `caffeinate -dis node e2e/soak.ts` | **Shortened, not a passed 8-hour run.** It ended after 122 minutes at the owner's request, with no errors. See [the record](results/long-run-2026-12-25.ndjson) and Long run below |
| Memory after the fix, build `bf51aca` | the same script, updates five times as fast | 20 minutes, levels off. See [the record](results/short-run-2026-12-25.ndjson) |

## Checked differently, or not checked

- **Offline.** The demo ran with every connection beyond this Mac refused by macOS (`scripts/offline.sh`), not with Wi-Fi off. That run needs Chromium's own sandbox switched off. All other runs had it on.
- **Ten demo steps by hand: not done, at the owner's request.** A script did them with mouse and keyboard events, and the pictures of the steps were looked at. By hand on the real screen, on `95e4a11`: the inbox arrived, two filters were picked, applied and saved as a view, a result was opened, a file was opened by name and text was found in it. Steps 4 to 10 were not done by hand.
- **Menu shortcuts: checked by hand on `95e4a11`.** ⌘J, ⌘P, ⌘F, ⌘G, ⇧⌘G, ⌘[, ⌘1 to ⌘4 and ⌘, work with real key presses. ⌘Return in search does too. ⇧⌘D for Demo Controls was not pressed.
- **macOS notification: not done, at the owner's request.** Insight handed one to macOS, which then asked whether Insight may send notifications. No notification has been seen on screen.
- **Dock badge and icon: seen by hand.** On `95e4a11` the badge showed 5, and 4 after a pull request was opened. After macOS had asked about notifications, the badge no longer showed on `4356d3f`. The likely reason is that notifications for Insight were not allowed, which was not confirmed. The new icon was seen in the Dock on `4356d3f`.
- **CPU slowdown.** "4x" slows the window. The engine and Meilisearch run at normal speed.
- **Two budgets ran at normal speed only:** opening the app, and a key press during the first import. The import is measured with 40,000 pull requests, because 5,000 arrive before the keys can be pressed.
- **No long run on the final build.** Milestone 10 came after both long runs and changed sync, live updates and the window. The build brief asked for a new run in that case. The owner said "that's enough" about the long run before milestone 10 was built, so it was not repeated, and the brief was changed to say so. That was the builder's reading of the owner's words, not a separate decision by the owner.
- **A force push while a comparison is open** is tested in the engine, not on screen.
- **AI answers come from the demo client.** They are scripted. No real AI service was used.
- **One unexplained error.** The first start of the long run, on 24 December 2026, counted one problem in its first seconds. The run was stopped, and the text of the problem had not been saved. It did not come back in 6 short runs, 113 launches or any later start, the two long runs included. It is still unexplained. The script now saves problems within a minute.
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
| **2.** It fails with a clear reason against broken clients | Pass | 27 kinds of broken client, including the four in the plan |
| **2.** A Python client passes using only the guide and schema | Pass | First written by a separate agent that was given only those two. The parts for milestone 10 were added later, by the builder of Insight. 21 rules pass, 4 are for features it does not offer |
| **3.** 5,000 pull requests import while the app stays usable, and a restart resumes | Pass | `sync.test.ts`, and the speed run presses keys during the import |
| **3.** Killing Insight 100 times during sync loses, repeats or corrupts nothing | Pass | `kill.test.ts` |
| **3.** A deleted search index is rebuilt with identical results | Pass | `search.test.ts` |
| **3.** A database upgrade keeps drafts and saved views | Pass | `db.test.ts` and `revisions.test.ts`, drafts included. Also a copy of a real database from the first version, with 139 pull requests, 726 threads and 2 saved views: every count stayed the same. That copy held no drafts. A copy of the owner's own data, from the first version, also opened in the final build with every count unchanged |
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
| **8.** Behaves like a Mac app | Partly | `app.spec.ts`. Shortcuts, Dock badge and icon were checked by hand. A real notification was not seen |
| **9.** Opens from the Applications folder and runs the demo with Wi-Fi off | Pass, checked differently | Build `95e4a11` passed all ten steps by script on the copy in `/Applications`, at three widths, and 26 end-to-end tests. The network was blocked for the app, Wi-Fi stayed on. The final build is installed there, and was not opened from there |
| **9.** Every budget and demo step passes | Pass, checked differently | Below. The steps were done by a script, not by hand |
| **9.** Two hours of live updates without errors or steady memory growth (shortened from 8 hours) | Pass, on older builds | See Long run |
| **9.** No known bug that loses data, blocks a journey or shows in the demo | Partly | None known, apart from the badge described above. The checks by hand were ended early at the owner's request |
| **10.** Any two revisions, Unified and Split, tree, ⌘F, ⌘P, “Since your last review” offline | Pass | `e2e/revisions.spec.ts`, `revisions.test.ts` |
| **10.** A merge of the target branch shows no changes of its own | Pass | `revisions.test.ts`, and step 8 of the demo |
| **10.** A comment in a comparison lands on the right line, or Insight says why not | Pass | `e2e/revisions.spec.ts`. Not possible in a comparison that ends at an older revision, see [revisions.md](revisions.md) |
| **10.** Summaries stream, stop, retry, link to code and survive a restart. “Not supported” otherwise | Pass | `e2e/revisions.spec.ts`, `e2e/stream.spec.ts`, `revisions.test.ts` |
| **10.** A new revision turns approvals back to pending everywhere, in every situation | Pass | `revisions.test.ts`, `e2e/revisions.spec.ts` |
| **10.** Opening refreshes, as a patch. Slow, failing and offline clients leave the stored version readable | Pass | `revisions.test.ts`, `e2e/revisions.spec.ts` |
| **10.** Skeletons match the final layout and nothing jumps | Pass | The slow client test in `e2e/revisions.spec.ts` measures the parts of the review. Inbox, review, comparison and walkthrough were looked at in pictures while loading. Search and settings read from this Mac and appear at once, also with a slow client |
| **10.** Every AI answer streams, Markdown never flickers, the view follows only at the bottom | Pass | `e2e/stream.spec.ts` looks at every frame, `blocks.test.ts` |
| **10.** Waiting, thinking, writing, paused, stopped and failed look different everywhere | Pass | `e2e/stream.spec.ts`, and pictures of each |
| **10.** Tests, conformance, guide, Python client and budgets cover it | Pass | The suites above |
| **11.** All files in one scroll, and find covers all of them | Pass | `review.spec.ts` |
| **11.** Submitting leads back to the dashboard | Pass | `review.spec.ts`, `inbox.spec.ts` |
| **11.** Three statuses, worked out by Insight | Pass | `inbox.test.ts`, and "a review moves it to Waiting for author…" in `inbox.spec.ts` |
| **11.** A sortable table, also when it is empty | Pass | `inbox.spec.ts` |
| **11.** Back goes one level up everywhere, with a path at the top and ⌘← | Pass, checked differently | `inbox.spec.ts` presses the keys in a test window. ⌘← and the side button of a mouse were not pressed by hand |
| **11.** Any revision as it was then, and any two compared | Pass | `revisions.spec.ts`, `revisions.test.ts` |
| **11.** Every border can be dragged and stays | Pass | `inbox.spec.ts`, `review.spec.ts` |
| **11.** Settings as pages, without “Build your own” | Pass | `app.spec.ts`, and pictures of every page |
| **11.** Every screen at three widths | Pass, checked differently | Pictures at 1440, 720 and 420 px, looked at off screen on Linux, not on the Mac |

## Speed

95th percentile, with 5,000 pull requests and one with 3,000 files and 100,000 changed lines.

| Action | CPU | Budget | Median | 95th percentile | Samples |
| --- | --- | --- | --- | --- | --- |
| Key press during the first import | 1x | 100 ms | 6 ms | 9 ms | 24 |
| Open the app to a usable inbox | 1x | 1500 ms | 301 ms | 333 ms | 7 |
| Move through the inbox | 4x | 100 ms | 12 ms | 18 ms | 24 |
| Switch views, one with 3,000 or so | 4x | 100 ms | 28 ms | 33 ms | 20 |
| Open search | 4x | 100 ms | 10 ms | 17 ms | 8 |
| Search key press to results | 4x | 100 ms | 24 ms | 45 ms | 38 |
| Open a synced pull request to readable code | 4x | 150 ms | 55 ms | 102 ms | 20 |
| Mark a file viewed | 4x | 100 ms | 8 ms | 11 ms | 20 |
| Go to the next file | 4x | 100 ms | 48 ms | 57 ms | 20 |
| Open the view menu, and Unified or Split | 4x | 100 ms | 57 ms | 85 ms | 24 |
| Switch side panels | 4x | 100 ms | 12 ms | 16 ms | 12 |
| Compare two revisions that are loaded | 4x | 150 ms | 32 ms | 39 ms | 12 |
| Open a comment box | 4x | 100 ms | 25 ms | 34 ms | 8 |
| Find in a file while typing | 4x | 100 ms | 15 ms | 38 ms | 20 |
| Change at the client to visible | 4x | 250 ms | 48 ms | 53 ms | 12 |
| Words of a long AI answer to visible | 4x | 100 ms | 40 ms | 54 ms | 44 |
| Open the 100,000-line pull request | 4x | 500 ms | 81 ms | 126 ms | 10 |
| Large: go to the next file | 4x | 100 ms | 30 ms | 52 ms | 40 |
| Large: mark a file viewed | 4x | 100 ms | 22 ms | 29 ms | 40 |
| Large: find in the long file while typing | 4x | 100 ms | 25 ms | 59 ms | 42 |
| Large: find in all files while typing | 4x | 100 ms | 21 ms | 58 ms | 42 |
| Move through the inbox | 1x | 100 ms | 7 ms | 7 ms | 24 |
| Switch views, one with 3,000 or so | 1x | 100 ms | 6 ms | 12 ms | 20 |
| Open search | 1x | 100 ms | 3 ms | 6 ms | 8 |
| Search key press to results | 1x | 100 ms | 15 ms | 17 ms | 38 |
| Open a synced pull request to readable code | 1x | 150 ms | 12 ms | 37 ms | 20 |
| Mark a file viewed | 1x | 100 ms | 7 ms | 9 ms | 20 |
| Go to the next file | 1x | 100 ms | 12 ms | 14 ms | 20 |
| Open the view menu, and Unified or Split | 1x | 100 ms | 14 ms | 49 ms | 24 |
| Switch side panels | 1x | 100 ms | 7 ms | 32 ms | 12 |
| Compare two revisions that are loaded | 1x | 150 ms | 12 ms | 13 ms | 12 |
| Open a comment box | 1x | 100 ms | 18 ms | 21 ms | 8 |
| Find in a file while typing | 1x | 100 ms | 7 ms | 12 ms | 20 |
| Change at the client to visible | 1x | 250 ms | 50 ms | 53 ms | 12 |
| Words of a long AI answer to visible | 1x | 100 ms | 35 ms | 43 ms | 44 |
| Open the 100,000-line pull request | 1x | 500 ms | 22 ms | 30 ms | 10 |
| Large: go to the next file | 1x | 100 ms | 15 ms | 16 ms | 40 |
| Large: mark a file viewed | 1x | 100 ms | 6 ms | 9 ms | 40 |
| Large: find in the long file while typing | 1x | 100 ms | 7 ms | 15 ms | 42 |
| Large: find in all files while typing | 1x | 100 ms | 8 ms | 15 ms | 42 |

### Scrolling

At normal speed on a 120 Hz screen.

| Surface | Budget | Frames within 16.7 ms | Frames |
| --- | --- | --- | --- |
| a long inbox | 99% | 100% | 598 |
| a diff with threads | 99% | 99.83% | 597 |
| the 100,000-line diff: thread, hover card, find | 99% | 100% | 601 |
| 3,000 files in the tree | 99% | 100% | 599 |

## Long run

The longest run used build `c6951c0` for 122 minutes: 3,272 updates, 380 refused as expected, 1,426 review rounds, 9 deliberate client crashes with recovery, no errors. The window's memory for scripts rose from 13 to 22 MB and its total stayed between 227 and 312 MB. Two causes were found: the diff library keeps a limited number of files, and the demo client's own data file grew without limit. The second was a bug and is fixed. Slow frames were not recorded.

After the fix, build `bf51aca` ran for 20 minutes with updates five times as fast: 2,687 updates, 3 crashes with recovery, no errors. Script memory was 15.9 MB after 11 minutes and 16.4 MB at the end, and 12.9 MB after a fresh start. The window's total ended at 240 MB, below its peak of 280 MB.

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
| 8. Push takes the approval back, compare and summarize, failed check and merge update everything | Pass |
| 9. Disconnect, read and search, reconnect | Pass |
| 10. Clear the inbox, confetti | Pass |
