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

1. (Done: `npx vitest run`, 54 tests, including 100 kills of the client and 100 of Insight.) Tests for the engine with the mock client: kill the client 100 times during a sync and lose nothing, resume and snapshot, every inbox rule, each submission outcome (accepted, partial, rejected, lost, crash and restart), search, migrations, and that Meilisearch stops when Insight is killed (`meili.ts` uses a small shell wrapper for this).
2. (Done.) Counts of saved views that include free text are 0 in `store.savedViews`. Ask `search` for them.
3. (Done.) `packages/mac` (main, preload, engine process, menus, Dock, notifications, Demo Controls) and `scripts/dev.ts`, `build.ts`, `package.ts`.
4. (Done.) `packages/ui`: all screens, plus loading, empty, error and offline states.
5. `packages/conformance`, `docs/client-guide.md` and a minimal client in Python that passes conformance.
6. (Done: end-to-end tests, screenshots compared, axe, no outgoing connections.) Left: speed budgets and the long run.
7. README and the packaged app.

## When it is finished

Panagiotis asked for the entire plan, and wants to hear back once everything works and has been verified and tested by hand. So the build is finished when every exit criterion, every budget and all ten demo steps in `plan.md` have passed, with proof.

- Keep `docs/acceptance.md`: one line per criterion, budget and demo step, with pass or fail, how it was checked and on which commit. A criterion that was not checked, or was checked in another way than the plan says, is written down as that. Never tick one from reading the code.
- Do the ten demo steps yourself in the packaged `.app`, by mouse and by keyboard, at full, half and narrow width. Look at the screenshots. Fix what you find, then go through all ten again on the final build.
- Test offline by blocking the app's network access, not by turning off Wi-Fi on the Mac. The build session needs the connection.
- The plan's large pull request has 3,000 files and 100,000 changed lines. `huge()` in the mock client makes 50 files, so change it.
- The 8-hour run really takes 8 hours. Start it on a build that has passed everything else, and run it again if a later fix touches sync, live updates or the window.

## Rules

- Commit and push to `main` often. No pull requests unless Panagiotis asks.
- Keep Panagiotis's name, email and project out of anything sent to outside services.
