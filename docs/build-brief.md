# Build brief

Where the build stands, what is decided, and what is left. Delete this file when the app is finished.

## What Insight is

A complete, fully offline Mac app for code review, laid out like an email inbox. Insight owns the screens, search, data, done marks, saved views, drafts, AI conversations and notifications. A separate **client** program, written by other people, does only outside work: fetching pull requests, sending live updates, AI answers and posting reviews. The client also runs on the Mac. Insight starts it as a child process and talks JSON-RPC over stdin and stdout, like an editor and a language server. We ship a mock client for the demo.

The approved plan, with exit criteria and speed budgets: [plan.md](plan.md)

Panagiotis wants exceptional speed, flawless UX, and a finished app to test at the end. Work until it is done.

## Decided

- Electron 45, packaged as a real `.app`. No web server, no browser, no localhost page, no WebSocket, no phone version. Insight opens no internet connections.
- The window (React) is sandboxed with context isolation. It asks the engine for named actions over a private channel (`Engine.call(name, input)`), and gets live events (`Bus`) pushed back. The engine runs in an Electron `utilityProcess`. The UI loads from a custom `app://` protocol with a strict content security policy (`img-src 'self' data:`).
- React 19, Vite 8, TypeScript 7 (erasable syntax only, `.ts` imports, Node runs the source directly), `@pierre/diffs` for the diff, TanStack Virtual and Query, Base UI, CSS Modules with CSS variables, react-markdown with remark-gfm, Geist fonts from `@fontsource-variable`, Zod. Vitest, Playwright (it can drive Electron) and axe for tests.
- Meilisearch 1.60.2 is bundled in the app (`scripts/fetch-meilisearch.ts` downloads it at build time and checks its sha256). It listens on loopback with a random key.
- `better-sqlite3` 13 uses N-API, so it needs no rebuild for Electron.
- Data lives in `~/Library/Application Support/Insight`, with the demo's data apart from real data.
- Mac behavior: native menus with shortcuts, Dock badge with the unread count, macOS notifications while the window is in the background, the window returns where it was.
- No Apple Developer account, so sign ad hoc.
- First launch without a client offers the demo or choosing a client. Settings has a small Client section (name, status, change).
- The demo has a **Demo Controls** window. It talks to the mock client over the Unix socket in `MOCK_CONTROL` (see the end of `packages/mock-client/src/main.ts`). Run the mock client with Electron's own binary and `ELECTRON_RUN_AS_NODE=1`, so the Mac needs no Node.

## UI rules from Panagiotis

- Dark only, in the style of Vercel, Linear and Zed. `design/screens` shows every approved screen and `design/source` its markup and exact values. `@@name` tokens: ground #0B0B0C, panel #0F0F11, sheet #0B0B0C, raise #17171A, ink #EDEDEF, mid #9A9AA3, line #2A2A2F, soft #1D1D21, hl #4A3A12, hlink #FFE2A0, blue #7DB3FF, bluesoft #14243B, onink #0B0B0C, add #0E2318, addink #5FD08F, dele #2B1316, delink #FF8A8A, kw #C9A2F5, str #8FD6A8, num #F0B27A, amber #F2C14E, shadow rgba(0,0,0,.6).
- Reviewers never change code. "Accept" on an AI or CI note saves it as a draft. Nothing is sent before Submit review. Approve is its own visible button. The submit panel shows only approve or not, the number of comments and a summary, plus Comment or Request changes when not approving.
- One file at a time in the diff, chosen in a file tree. Unified, Split and Suggest edit in a menu. A comments menu with All, Unresolved and No comments. Nested replies. Resolved threads fold.
- "Ask about this" opens a private AI thread under the note. No suggested prompts.
- The walkthrough is its own screen: plain markdown left, one scrolling code view right. File links such as `[retry.ts:21-24](src/delivery/retry.ts#L21-L24)` scroll it.
- The same back arrow on every screen, never an X. Dialogs and notifications have an X.
- Search is Cmd J, as in `design/source/search.js`. Type `@package` and Enter picks the highlighted value as a filter. Enter always picks the highlighted item. Cmd Enter is "Apply View" and filters the inbox. Free text searches everything. Backspace removes a chip.
- Cmd P opens a file by name. Cmd F finds in the diff ("This file" or "All files") and scrolls smoothly between matches.
- Inbox: approvals, checks and walkthrough on each row, "Generate" when a walkthrough is missing, a "Not supported" notification when it cannot be made, confetti when empty, Settings bottom left, icons on views, no list of shortcuts in the sidebar. j, k and e work.
- The preview pane draws the rows the client sends (`details`).
- Notifications bottom right, stacked, each with an X, expandable, Close all.
- Must work at half width and in a very narrow window (`Half*`, `Phone*` screens).
- Live changes to the open file are announced in a bar ("CI just added 1 annotation to this file. Show it") and never move the page by themselves.

## Done

- `packages/protocol`, `packages/client-sdk`: the contract, JSON-RPC and stdio transport.
- `packages/engine`: storage, sync, inbox rules, files, chat, submitting with lost-answer recovery, notifications, search, and the list of actions (`engine.ts`).
- `packages/mock-client`: the demo client and its Demo Controls, covered by the engine and end-to-end tests.
- `packages/mac`, `packages/ui`: the app and every screen.
- `e2e`: tests that drive the real app (`pnpm build && pnpm e2e`).
- `spikes`: measurements behind the diff and search choices.

## Left

1. (Done: `npx vitest run`, 55 tests, including 100 kills of the client and 100 of Insight.) Tests for the engine with the mock client: kill the client 100 times during a sync and lose nothing, resume and snapshot, every inbox rule, each submission outcome (accepted, partial, rejected, lost, crash and restart), search, migrations, and that Meilisearch stops when Insight is killed (`meili.ts` uses a small shell wrapper for this).
2. (Done.) Counts of saved views that include free text are 0 in `store.savedViews`. Ask `search` for them.
3. (Done.) `packages/mac` (main, preload, engine process, menus, Dock, notifications, Demo Controls) and `scripts/dev.ts`, `build.ts`, `package.ts`.
4. (Done.) `packages/ui`: all screens, plus loading, empty, error and offline states.
5. (Done.) `packages/conformance`, `docs/client-guide.md` and `examples/python-client`, which was written from the guide and the schema alone.
6. (Done: end-to-end tests, screenshots compared, axe, no outgoing connections, `pnpm speed` for the budgets, `pnpm demo:check` for the ten steps.) The long run was shortened to two hours at the owner's request. Left: the checks by hand, see acceptance.md.
7. (Done.) README and the packaged app.

## When it is finished

Panagiotis asked for the entire plan, and wants to hear back once everything works and has been verified and tested by hand. So the build is finished when every exit criterion, every budget and all ten demo steps in `plan.md` have passed, with proof.

- Keep `docs/acceptance.md`: one line per criterion, budget and demo step, with pass or fail, how it was checked and on which commit. A criterion that was not checked, or was checked in another way than the plan says, is written down as that. Never tick one from reading the code.
- Do the ten demo steps yourself in the packaged `.app`, by mouse and by keyboard, at full, half and narrow width. Look at the screenshots. Fix what you find, then go through all ten again on the final build.
- Test offline by blocking the app's network access, not by turning off Wi-Fi on the Mac. The build session needs the connection.
- The long run was shortened to two hours at the owner's request on December 25, and is not repeated.

## Rules

- Commit and push to `main` often. No pull requests unless Panagiotis asks.
- Keep Panagiotis's name, email and project out of anything sent to outside services.

## Milestone 10: revisions, refresh, loading states and AI streaming

Panagiotis's words, December 25: "PRs can have revisions and we need to also diff between revisions. We also need to be able to generate AI summaries of what changed between revisions. Also everything is instant now, I don't know if you have skeleton loading states but if not you should add those. Also when a PR is opened it should refresh. If a PR was approved but then a new revision was added then it should go back to pending. All of this should work well."

The rules and exit criteria are in `plan.md`. This is the suggested design. Change it where the code shows a better way, and write down why.

**Contract.** No client exists outside this repository yet, so change the contract directly and update the schema, guide, examples, conformance and the Python client together.

- `pullRequest.revisions`: every revision, oldest first, with `id`, `number`, `createdAt`, `author` and `title` (such as the commit message). `revision` stays the newest one.
- `revision/files` takes an optional `base` revision and then returns the patch between the two. The client leaves out what only came from the target branch. The client owns this because only the code host knows the history. Capability `compareRevisions`.
- `revisions/summarize` with `from`, `to` and a progress token streams markdown with file links like a walkthrough. Capability `revisionSummary`.
- `pullRequest/refresh` answers with `changes`, the same list `sync/push` and `review/submit` use. Panagiotis asked for this to work as a patch: the client gives all the updated information it has, and Insight keeps what it had for everything else.
  - A new change `pullRequest.update` carries an id and any subset of the pull request's fields. A missing field means "keep". An empty list, or null for an optional field, means "cleared". A list that is present replaces the whole list. `sync/push` may use it too, so a CI update needs only `checks`.
  - Threads, annotations, the walkthrough and activity that are not in the answer stay. Removing one takes an explicit remove.
  - Apply the answer in the same queue as `sync/push`, in the order the messages arrive, so an older answer can never overwrite a newer push. The merged result is checked against the full schema before it is stored, and an update for an unknown pull request is refused with a clear reason.
  - Defaults in the schema must not fill in missing fields of an update, because that would erase stored values.
- `approvals` needs only `needed`. Insight counts the approvals itself, from the reviews on the newest revision, one per person, newest review wins.

**Engine.** Store comparisons and summaries by pull request, from and to, with a migration that keeps existing data. Load the comparison since the last review ahead for pull requests in the inbox. Refresh on open at most once every few seconds per pull request, and do not ask twice at the same time. A new revision clears a chosen but unsent Approve and tells the reviewer. A review submitted for an old revision must never count for the new one.

**Window.** A revision menu beside the View menu, in the same style: All changes, Since your last review, and a choice of any two. The header says what is being compared, and one click leads back to all changes. The summary sits above the code in a comparison, with Generate, Stop and Try again. The inbox reason says "Changed since you approved", and the preview and review show whose approval is out of date. After a push, the live update bar offers "Show what changed".

**Skeletons.** Inbox rows, counts, preview, file tree, code, comments panel, AI, walkthrough, search and settings that wait for the client. Same sizes as the real content, a quiet shimmer, none with reduced motion, shown only after 100 ms and then for long enough not to flicker. Screen readers hear "Loading" once. Demo Controls gets a "Slow client" switch.

**AI streaming.** Panagiotis's words, December 25: "For AI responses I want proper streaming for the answers from the client and some indication when it's thinking / we're waiting." Chat already appends pieces and shows "Thinking" until the first one. What is missing:

- `$/progress` says what it carries: `kind: "status"` with a short text that replaces the previous status, such as "Reading retry.ts", or `kind: "text"` with the next piece of the answer. An empty status text means just "Thinking". The same rules hold for `ai/send`, `walkthrough/generate` and `revisions/summarize`, so a walkthrough streams its text as well. The result still holds the whole text and replaces the pieces.
- States to show: waiting (asked, nothing heard from the client yet), thinking (the client sent a status), writing, paused (nothing new for about a second in the middle of an answer), stopped and failed. After about ten seconds of silence, add the elapsed time. Stop works in all of them and keeps the text that arrived. A stopped or failed answer offers Try again.
- No request that streams may fail on a fixed total time. Only silence counts, status messages count as a sign of life, and the client guide says how often to send one.
- Send pieces to the window at most once per frame, and only what is new. A long answer must not get slower as it grows, so parse and draw only the last block again. Unfinished Markdown (an open code fence, half a link, half a table) must not flicker or show its raw characters.
- The view follows the text only while the reader is at the bottom. Text selection survives while words arrive. The answer goes on when the panel, the review or the window is closed, and is there on return. When the client or the engine dies halfway, the text stays, marked as failed.
- Screen readers hear that an answer started and that it is finished, not every word. Reduced motion gets a still sign.
- The mock client streams in pieces of uneven size with a visible thinking phase and statuses. Demo Controls gets "Think longer", "Pause halfway" and "Fail halfway".

**Watch out for:** drafts and threads on lines that exist in only one of the two revisions, a revision that arrives while a comparison or summary is open, files renamed between revisions, very large comparisons, force pushes that remove a revision, and a pull request with a single revision, where the menu has nothing to compare.

## Milestone 11: polish round after the first real use

Panagiotis used the app and wrote this on December 26:

> 1. on the review page I expect to see all files the one below another, I shouldn't have to click on each file I should be able to just scroll
> 2. Search on the same page should also be across all files
> 3. On "Submit Review" I should be redirected back to the main view
> 4. empty state page looks very empty and weird. Just make it a normal table and keep it empty
> 5. I want shortcuts that make sense to go back to the dashboard or go back in general, maybe cmd+back_arrow
> 6. There shouldn't be 4 status for PRs. There are 3: 1\ "Needs you review", 2\ "Waiting for author", 3\ "Merged". If the user's review has been submitted on the latest revision then it automatically goes to "Waiting for author". If it gets the rest of approvals and gets merged it goes to "Merged". Regardless of wether or not a PR has been approved, a new Revision moves the PR back to "Needs your review" - I hope this makes sense
> 7. For revisions, it's not good. I expect the dropdown to be options, Revision 1, Revision 2, etc. I may want to see a specific revision with everything as it was then, not just the diff between revision.
> 8. By the way, I found why navigation is bad. Is because it goes back and forth when I click the back arrow. Like Walkthrough -> Review and then back goes to Walkthrough whereas normally if I open a review back gets me to dashboard. I want consistent good navigation with navbars/breadcrumbs.
> 9. Tables should be sortable, the tables you use on the dashboard are honestly very bad.
> 10. Every border should be resizable. Not just columns in tables but also the side bar (with Open Review / Walkthrough)
> 11. On the settings page the side panel is not rendered properly at the end
> 12. At the "Client" settings there's no margin at the bottom and looks terrible
> 13. dropdowns Left/Right have no margin at the arrow and look bad.
> 14. Build you own completely missing from the settings idk what this is supposed to be.
>
> I expect a beautiful CX/UX experience at the level of Vercel / Linear please fix everything and anything else you notice. Your goal to build an extremely polished product

Where this differs from an older section, an older design or a mockup, this wins.

### Decisions

**Places.** The app has a dashboard, and two things below it: a pull request and settings. A pull request has two tabs, Review and Walkthrough. Changing tabs is not a step. Back always goes one level up, so from a pull request to the dashboard as you left it, and never to the other tab. The bar at the top says where you are: `Dashboard / Retry webhook deliveries with backoff`, and every part of it is a link. Settings opened from a pull request are inside it, so back leads there. ⌘← and ⌘[ go back, and so does the side button of a mouse. ⌘← keeps its normal meaning in a text field. ⌘1 to ⌘3 open the three lists.

**Three statuses,** worked out and never set by hand:

| Status | When |
| --- | --- |
| Needs your review | You or your team are asked to review, or you reviewed an earlier revision |
| Waiting for author | You submitted a review on the newest revision, whatever it said |
| Merged | It is merged, and you were part of it |

A new revision moves it back to Needs your review, also when you had approved. "Mentions and replies", "Done" and "Mark as done" are gone. A mention or a reply shows as the reason in the table and as a notification. A pull request where you are only mentioned counts as needing you until you answer. One that is closed without merging leaves the lists, and search still finds it.

**Tables.** One line per pull request, a header you can click to sort and borders you can drag. An empty list is the same table with no rows and one quiet line of text.

**Review.** All files in one scroll, with the file's name staying at the top while you read it. The tree follows what is on screen, and a click scrolls there.

**Revisions.** The menu lists Revision 3, Revision 2 and Revision 1. Picking one shows the pull request as it was then. Comparing two is a second choice in the same menu.

**Sizes.** Every border between two areas can be dragged, with `Resizer` in `packages/ui/src/resize.tsx`. Sizes stay after a restart, and a double-click resets one.

### Tests

Panagiotis asked for fewer test runs, and test windows on their screen are in the way. On the Mac, run unit tests freely, and run anything with a window hidden. The full on-screen suite runs in the cloud, off screen.

