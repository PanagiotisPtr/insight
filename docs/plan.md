# Insight build plan

Copy of the approved plan, https://claude.ai/artifact/UmhJ6yYfWbQyaiawGBnbzF, from December 24, 2026. The document is the original.

Insight will be a complete code review app for the Mac that works fully offline, with its own SQLite database and Meilisearch index inside the app. Everything from outside arrives through a client that also runs on your Mac, using one contract modeled on LSP. Other people write the real clients, and I build a mock one so the whole app works in the demo.

The build has ten milestones and starts by proving the three riskiest parts: very large diffs, fast search and the client connection. It is finished when you can complete the ten-step demo at the end of this plan and every performance budget passes.

## Who owns what

The client moves data and actions between Insight and the outside world. Everything a reviewer sees, saves, searches or configures belongs to Insight. LSP calls the editor the client; here **Insight is the host** and the **client** is the program someone else writes.

| Area | Insight does | The client does |
| --- | --- | --- |
| Pull requests | Stores them, sorts them into views, tracks unread and done | Sends pull requests and every later change |
| Diffs | Parses, draws, highlights, finds text, tracks viewed files | Sends the patch for each file, and full file contents on request |
| Search | Indexes and answers everything | Nothing |
| Views and settings | Built-in views, saved views, layout, appearance | Can declare extra filter fields, such as `@team` |
| Comments and review | Drafts, nested replies, decision, summary, retry after a failure | Posts the submitted review and reports what happened |
| AI chat | Conversation history, streaming display, stop button | Produces the answers |
| Walkthroughs | Draws the markdown and the code pane | Sends or generates the markdown |
| Hover cards and annotations | Placement, timing, caching, display | Supplies the content |
| Inbox detail rows | Draws them | Sends label, value and tone for each row |
| Notifications | Decides what to announce, stacks and closes them | Sends the change that caused it |
| Accounts and secrets | Never sees them | Holds all credentials for GitHub, the AI provider and so on |

Insight never calls GitHub, a CI system or an AI provider itself. If a feature needs the outside world, it goes through the client contract.

## Architecture and technology

Insight is a Mac app that works fully offline. It has its own window, menus, Dock badge and notifications, and it carries its database, search engine and fonts inside the app. There is no web server and no browser. Insight itself never opens an internet connection; only the client does, if it needs one.

*Diagram: Only the client touches the outside world (Insight and the client contract)*

Insight.app, fully offline\
App window · Inbox, review, search, walkthrough and settings\
Insight engine · Sync, views, drafts, notifications and search\
SQLite · The source of truth\
Meilisearch · Text index, rebuildable\
Client · Also on your Mac\
Outside world · Code host, CI, AI\
private channel inside the app\
client contract

| Part | Choice | Why |
| --- | --- | --- |
| Mac app | Electron 45 | Keeps the approved design and the measured diff engine, and allows every screen to be tested automatically |
| Interface | React 19, Vite 8, TypeScript | Largest pool of people who can build on it, and the diff engine ships React components |
| Diff view | [`@pierre/diffs`](https://diffs.com/llms-full.txt) | Unified and split views, inline annotations, hover events on code, editing, and a virtualized list. Its authors [tested it on a 700 MB Linux diff](https://pierre.computer/writing/on-rendering-diffs) |
| Long lists | TanStack Virtual | Only visible inbox rows are drawn |
| Screen data | TanStack Query, updated by live events | Cached screens open at once, and actions show before they are saved |
| Menus, dialogs | Base UI, unstyled | Keyboard and screen reader behavior without a borrowed look |
| Styling | CSS and CSS variables | The mockup colors, type and spacing become one token file, and Settings changes variables only |
| Engine | A separate background process inside the app | Syncing and searching never slow down the window |
| Data | SQLite through `better-sqlite3` | Fast, one file, nothing to install |
| Search | Meilisearch 1.60, inside the app | Fast typo-tolerant text search. The [Community Edition is MIT licensed](https://www.meilisearch.com/docs/resources/self_hosting/enterprise_edition.md). It adds about 350 MB to the app |
| Contract | Zod schemas, exported as JSON Schema | TypeScript authors get types, and Go, Python or Rust authors get a schema |
| Tests | Vitest, Playwright, axe | Logic, journeys through the real app and accessibility |

The window cannot reach the disk, the network or other programs. It can only ask the engine for a fixed list of actions over a private channel inside the app. Markdown from the client is sanitized before display. Data lives in `~/Library/Application Support/Insight`.

The code is one repository with seven packages: `protocol`, `client-sdk`, `conformance`, `mock-client`, `engine`, `ui` and `mac`. Client authors need only the first three.

## Client contract

The contract uses JSON-RPC 2.0 and borrows LSP’s [handshake, capabilities, cancellation and progress](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/). The client is a program on your Mac. Insight starts it and talks over standard input and output, as an editor does with a language server. It can be written in any language and needs no port, server or token.

### Connection

1. Insight sends `initialize` with its protocol version. The client answers with its name, the signed-in reviewer, its capabilities and any extra filter fields.
2. Insight sends `sync/start` with the last cursor it saved, or none on first run.
3. The client sends its changes, then keeps sending new ones as they happen.
4. On exit, Insight sends `shutdown`. If the client crashes, Insight restarts it with increasing delays and resumes from the cursor.

The capabilities are `ai`, `walkthrough.generate`, `hover`, `fileContent`, `review.requestChanges` and `review.resolveThreads`. Insight hides or explains anything a client does not declare. For example, a missing `walkthrough.generate` gives the “Not supported” notification from the mockup. A client that only syncs pull requests and submits reviews is valid.

### Messages

| Message | Direction | Purpose |
| --- | --- | --- |
| `sync/push` | Client to Insight | An ordered batch of changes plus a cursor. Insight replies only after saving the batch, so a slow Insight slows the client down |
| `client/status` | Client to Insight | Working, degraded or signed out, with a message and optional link |
| `revision/files` | Insight to client | Changed files and their patches for one revision, or between two revisions, in pages |
| `file/content` | Insight to client | Full file text, for expanding unchanged lines and suggesting edits |
| `review/submit` | Insight to client | The whole review: decision, summary, comments, replies, suggestions and resolved threads |
| `review/status` | Insight to client | What happened to a submission whose answer was lost |
| `ai/send` | Insight to client | A conversation plus its context. The client streams its status and the text of the answer back through `$/progress` |
| `walkthrough/generate` | Insight to client | Returns markdown, streamed in the same way |
| `hover/get` | Insight to client | A card for a position in a file, or nothing |
| `pullRequest/refresh` | Insight to client | Asks for the newest state of one pull request, because the reviewer just opened it. The client answers with whatever it has, and Insight keeps its stored value for anything left out |
| `revisions/summarize` | Insight to client | An AI summary of what changed between two revisions, streamed |
| `$/cancelRequest` | Either way | Stops an answer, a generation or a stale hover |

`sync/push` carries these changes: `pullRequest`, `thread`, `annotations`, `walkthrough` and `activity`, each as an update or a removal. A pull request includes its author and photo, branches, list of revisions, requested reviewers, approvals, checks, packages, extra fields and the detail rows for the preview pane.

A push looks like this:

```json
{
  "jsonrpc": "2.0",
  "id": 41,
  "method": "sync/push",
  "params": {
    "cursor": "evt_90211",
    "changes": [
      {
        "type": "annotations.set",
        "pullRequest": "acme/relay#482",
        "revision": "9f2c1e7",
        "source": "CI",
        "items": [
          {
            "id": "retry-test",
            "path": "src/delivery/retry.ts",
            "side": "new",
            "startLine": 23,
            "endLine": 23,
            "tone": "bad",
            "title": "Test failed",
            "body": "expected at most 60000 and got 60118"
          }
        ]
      }
    ]
  }
}
```

### Failures

- **Lost sync position:** the client sends a full snapshot, and Insight removes whatever the snapshot no longer contains.
- **Client offline:** cached pull requests, search and drafts keep working. Submit and AI are disabled with the reason shown.
- **Review rejected:** nothing is lost. Each rejected comment stays a draft with its reason beside it.
- **Review partly posted:** the client reports each item, and Insight keeps only the failed ones as drafts.
- **No answer to a submission:** every submission has a unique ID. Insight asks `review/status` before offering a retry, and the client must not post the same ID twice.
- **Newer or older client:** versions are agreed in `initialize`. Unknown fields are ignored, and an incompatible version shows one clear message.

### What client authors get

They get the JSON Schema, a written guide, a small TypeScript SDK and a conformance command. That command runs against any client and lists which rules pass or fail, so authors can finish a client without reading Insight’s code.

## Behavior Insight owns

The [approved mockups](https://claude.ai/artifact/VEBp4mvXwVvx7uKoWbvFL2) set the style. Milestone 11 changed the layout after the first real use, and these rules describe the result.

### Getting around

- There is a dashboard, and below it a pull request and the settings. Review and Walkthrough are two tabs of one pull request.
- The bar at the top of every screen shows the path to where you are, such as Dashboard / Retry webhook deliveries with backoff. Each part of it is a link.
- Back goes one level up that path, and never to wherever you were before. ⌘←, ⌘[ and the back button of a mouse do the same.
- Every border between two areas can be dragged. Its place is remembered, and a double-click resets it.

### Dashboard

- A pull request has one of three statuses, which Insight works out by itself.
- **Needs your review:** you or your team are asked to review, you reviewed an earlier revision, or a mention still waits for your answer.
- **Waiting for author:** you submitted a review on the newest revision, whatever it said. A new revision always moves it back to Needs your review.
- **Merged:** it is merged, and you were part of it. One that is closed without merging leaves the lists, and search still finds it.
- Each list is a table. A click on a column sorts by it, and each list remembers its order. An empty list is the same table without rows.
- Unread, viewed files, drafts and saved views are stored in SQLite. The client sees only what you submit.

### Review

- All changed files are one page that you scroll. The file tree follows what is on screen, and ⌘F searches every file.
- Submitting a review leads back to the dashboard. If something was not posted, the review stays open and says what.
- Nothing leaves Insight before Submit review. Replies, accepted AI comments, suggestions and resolved threads wait as drafts too.
- Drafts survive a reload, a crash and a new push. If their line is gone, they stay visible and are marked outdated.
- A live update never moves the code you are reading. A bar says what arrived, and you choose when to show it.
- A file marked viewed becomes unviewed only if its own patch changes.

### AI answers

- Chat answers, walkthroughs and revision summaries appear word by word, as the client sends them.
- From the moment you ask until the first words arrive, Insight shows that it is waiting or that the AI is thinking. The client can say what it is doing, such as “Reading retry.ts”. The sign comes back when an answer pauses halfway, and shows the time after a long silence.
- You can stop an answer at any point and keep what has arrived. An answer continues while you look at another file or pull request.

### Revisions and approvals

- Insight keeps the list of revisions of each pull request. You can open any revision as it was then, with its code, comments and approvals, or compare any two.
- **An approval counts only for the revision it was given on.** When a new revision arrives, the pull request is pending again, returns to Needs your review and shows who has to approve again. This applies to everyone's approvals, and to an Approve you had chosen but not submitted yet. Draft comments stay.
- Opening a pull request shows the stored version at once and asks the client for the newest state. What arrives follows the live update rule, so the code you are reading does not move.
- A summary of what changed between two revisions is generated when you ask for it, and is kept.
- Screens that wait for data show a skeleton in the shape of what is coming. Data that is ready within 100 ms appears directly, without a flash.

### Search

- ⌘J works on every screen and follows the agreed flow: `@package`, Enter to add the filter, then the matching pull requests. Every other filter chains the same way. Enter always picks the highlighted item, and ⌘Enter is Apply View.
- SQLite answers filters and their counts. Meilisearch answers free text over titles, descriptions, people, file paths, comments and changed lines. A status change is therefore correct in search at once, without waiting for reindexing.
- Long diffs are indexed in chunks, because Meilisearch [ignores words past 65,535 in one field](https://www.meilisearch.com/docs/resources/help/known_limitations.md).
- Meilisearch [matches the beginning of words](https://www.meilisearch.com/docs/learn/engine/prefix). Insight also indexes the parts of code names, so `Delay` finds `nextDelay`.
- ⌘F and ⌘P search the open pull request directly in the window, without waiting for the engine.

### Notifications

Insight announces merges, review requests, mentions, replies, new pushes to something you reviewed, failed checks, finished walkthroughs and the result of a submitted review. After a reconnect it shows one summary instead of a pile of old events.

### Customization

- Reviewers change accent, code size, density, diff colors and panel positions, and turn each source of annotations or hover cards on or off.
- Client authors add content through the contract: detail rows, annotations, hover cards, walkthroughs, activity and filter fields.
- In Settings, “Extensions” lists what the connected client provides. How to write a client is in the client guide.

## Milestones and exit criteria

Each milestone ends with a running build. The next one starts only when every box is ticked. Automated tests run on every change from milestone 1.

### 1. Prove the risky parts

Build throwaway versions of the diff view, search and client connection, and measure them.

- [x] A diff of 100,000 changed lines scrolls within the frame budget below, with an open thread, a hover card and a ⌘F highlight on screen.
- [x] Text search over 5,000 pull requests meets the search budget, including part of a code name.
- [x] A client started by Insight survives being killed and resumes without losing or repeating a change.
- [x] Any choice that fails is replaced in this plan before milestone 2.

### 2. Contract, conformance and mock client

- [x] Every message has a schema, an example and a page in the guide.
- [x] The conformance command passes against the mock client.
- [x] It fails, with a clear reason, against deliberately broken clients: wrong order, duplicate submission, missing cancellation and bad schema.
- [x] A minimal client in Python passes using only the guide and the schema.

### 3. Sync and storage

- [x] 5,000 pull requests import while the app stays usable, and a restart resumes from the saved cursor.
- [x] Killing Insight at random points during sync 100 times never loses, repeats or corrupts data.
- [x] Deleting the search index rebuilds it from SQLite with identical results.
- [x] The database upgrades from the previous version without losing drafts or saved views.

### 4. Inbox

- [x] All inbox mockups work with live data: views, saved views, preview pane, detail rows, walkthrough states, stacked notifications and confetti when empty.
- [x] Every rule under Inbox and Notifications above has a passing test.
- [x] The whole inbox works by keyboard, and a live update never changes which row is selected.

### 5. Review and diff

- [x] Unified, Split and Suggest edit work, with the file tree, viewed files, ⌘F and ⌘P.
- [x] Comments, nested replies, resolving, drafts, Approve and Submit review work from end to end.
- [x] Rejected, partly posted, timed-out and offline submissions each recover without losing or double-posting a comment.
- [x] A new push during a review keeps the scroll position and every draft.

### 6. Search

- [x] The `@` flow matches the agreed behavior in every step, by keyboard and by mouse.
- [x] Apply View filters the inbox, and the result can be saved as a view.
- [x] Opening a result found in code or a comment lands on that exact line.
- [x] A new pull request is findable by text within 2 seconds of arriving.

### 7. AI, walkthroughs, hovers and annotations

- [x] The side chat and “Ask about this” stream, stop, retry and survive a reload.
- [x] Accepting an AI comment creates a draft and sends nothing.
- [x] Walkthrough links load and highlight the right lines, including lines outside the diff.
- [x] Hover cards cancel when the pointer moves on, and never cover the code being pointed at.
- [x] Live annotations appear without moving the page.

### 8. Settings, small screens and polish

- [x] Every setting applies at once and survives a restart.
- [x] Every screen matches its mockup in a full, half-width and narrow window, checked against its screenshot.
- [x] Every screen has designed loading, empty, error and offline states.
- [x] No critical or serious axe findings, full keyboard use, and reduced motion respected.
- [ ] The app behaves like a Mac app: menus with shortcuts, Dock badge, notifications while it is in the background, and the window returns where you left it.

### 9. Demo release

- [ ] Insight opens from the Applications folder on your Mac and runs the whole demo with Wi-Fi off.
- [ ] Every budget and every step in the acceptance section below passes.
- [x] A two-hour run with constant live updates (shortened from 8 hours on December 25) shows no errors and no steady memory growth.
- [ ] No known bug remains that loses data, blocks a journey or is visible in the demo.

### 10. Revisions, refresh, loading states and AI streaming

Added on December 25 at Panagiotis's request.

- [x] Any two revisions can be compared, in Unified and Split, with the file tree, ⌘F and ⌘P. “Since your last review” is one click away and works offline.
- [x] A revision that only brings in the target branch shows no changes of its own.
- [x] A comment written in a comparison lands on the right line of the newest revision. Where commenting is not possible, Insight says why.
- [x] An AI summary of any comparison streams, stops, retries, links to the code and survives a restart. A client that cannot make one gives the “Not supported” notification.
- [x] A new revision turns every approval back to pending, in the inbox, the open review, search and saved views, also when it arrives while the review is open, while Insight is closed or while an approval is being submitted.
- [x] Opening a pull request refreshes it. With a slow, failing or offline client, the stored version stays readable and Insight says how old it is. An answer with only some of the fields changes only those.
- [x] Every screen has a skeleton that matches its final layout, and nothing jumps when the data arrives. Demo Controls can slow the client down, so these states can be seen.
- [x] Chat answers, “Ask about this”, walkthroughs and revision summaries stream from the client. Half-finished Markdown never flickers, and the view follows the text only while you are at the bottom.
- [x] Waiting, thinking, writing, paused, stopped and failed each look different, in the chat, below a comment, in a walkthrough and in a summary. Demo Controls can make the AI think for longer, pause halfway and fail halfway.
- [x] Tests, conformance rules, the client guide, the Python client and the speed budgets cover all of the above.

### 11. Polish after the first real use

Added on December 26, from Panagiotis's 14 points.

- [ ] All files of a pull request are one page to scroll, and find covers all of them.
- [ ] Submitting a review leads back to the dashboard.
- [ ] Three statuses, worked out by Insight.
- [ ] The dashboard is a sortable table, also when it is empty.
- [ ] Back goes one level up everywhere, with a path at the top and ⌘←.
- [ ] Any revision can be opened as it was then, and any two can be compared.
- [ ] Every border can be dragged and stays where it was put.
- [ ] Settings are separate pages with their own dropdowns and spacing, and without “Build your own”.
- [ ] Every screen is looked at in a wide, a half-width and a narrow window.

## Final acceptance

### Performance budgets

These are targets to be measured, not results. The test data is 5,000 pull requests and one pull request with 3,000 files and 100,000 changed lines. Automated runs slow the processor by 4 times, and I also measure the release at normal speed.

| Action | Budget, 95th percentile |
| --- | --- |
| Click, key press or toggle to visible response | 100 ms. Google calls [200 ms or less good](https://web.dev/articles/inp) |
| Search key press to updated results | 100 ms |
| Open a typical pull request already synced | 150 ms to readable code |
| Open the 100,000-line pull request | 500 ms to readable code |
| Scroll any list or diff | 99% of frames within 16.7 ms at normal speed |
| Change received from the client to visible | 250 ms |
| Open the app | 1.5 seconds to a usable inbox |
| Open a comparison between two revisions already loaded | 150 ms to readable code |
| Piece of an AI answer received from the client to visible | 100 ms |

### The demo you will test

The mock client comes with realistic pull requests, scripted AI answers and a small Demo Controls window. That window lets you trigger outside events yourself while you use Insight.

1. Start the demo and see the dashboard fill.
2. Press ⌘J, add `@package` and `@author`, open a result, then apply and save the filter as a view.
3. Open a pull request, switch between Unified and Split, find text, open a file by name and mark files viewed.
4. Hover over code, read a CI annotation, ask AI about it and accept an AI comment as a draft.
5. Generate a walkthrough and follow its links to the code.
6. Comment, reply, suggest an edit, approve and submit. Demo Controls shows exactly what the client received.
7. From Demo Controls, make a submission fail and see every draft still there. Retry it successfully.
8. Push a commit to a pull request you approved, and see it go back to pending. Compare the two revisions and generate a summary of what changed. Then fail a check and merge a pull request. Watch the dashboard, the open review and the notifications update.
9. Disconnect the client, keep reading and searching, then reconnect.
10. Review everything until Needs your review is empty. Repeat any step in a narrow window and with Wi-Fi off.

The release is accepted when you complete all ten steps without finding a bug that needs fixing first.

## Risks and decisions

### Risks

| Risk | Response |
| --- | --- |
| The diff library moves quickly, and its code hover events are marked experimental | Pin the version, keep it behind one component and prove it in milestone 1. The fallback is CodeMirror 6 |
| ⌘F highlighting must work on lines that are not drawn yet | Search the patch text rather than the page. Proven in milestone 1 |
| Meilisearch is a separate program inside the app | Pin the version and verify its checksum. If it stops, filters keep working and Insight restarts it |
| Code hosts differ in what they can post at once | The contract reports the result of every comment, so a partial post is never hidden |

### Decisions for you

I will build with the recommendation unless you comment otherwise.

- [ ] **One reviewer per installation.** Everything stays on your Mac, so there are no accounts and no phone version. The narrow layouts from the mockups apply to narrow windows.
- [ ] **One client at a time.** Someone who needs GitHub and GitLab together combines them inside one client.
- [ ] **Extensions are part of the client.** No third-party code runs in the window, which changes the Settings examples from the mockup.
- [ ] **Resolving a thread waits for Submit review.** This follows your rule that nothing is sent earlier.
- [ ] **Mac only.** Sharing the app with other people also needs an Apple Developer account to sign it. Running it on your own Mac does not.

The code lives in the private GitHub repository `insight`.

### Not included

Real GitHub, GitLab or AI clients, merging pull requests, applying fixes to code, light mode and multiple users.
