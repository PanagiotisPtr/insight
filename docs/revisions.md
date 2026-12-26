# How revisions work

Decisions behind milestone 10, and where they differ from the design suggested in the build brief.

## Contract

- `pullRequest.revisions` is optional. Without it Insight assumes one revision, the current one. That also covers data stored by an older Insight.
- `approvals` has only `needed`. Insight counts approvals on the newest revision, one per person. **Different:** the newest *decision* wins, not the newest review. A plain comment after an approval does not take it back, because nobody expects a follow-up remark to do that. Asking for changes does.
- `revision/files` has an optional `base`. The new side is exactly the text of `revision`. The old side is `base` with the changes of the target branch already in it, so it is not a real file in any revision. Insight therefore never asks for the old side. It works it out from the new text and the patch.
- `pullRequest/refresh` answers with `changes`, the list that `sync/push` uses. Panagiotis asked for it to work as a patch, so there is a change `pullRequest.update` with any of the fields. A field that is missing keeps its value, an empty list or `null` clears it, and the merged result is checked against the full schema. An update for an unknown pull request is refused.
- Answers and pushes go through one queue, in the order in which they arrive, so a late answer cannot undo a newer push that came after it.
- `refresh` is a capability. **Added**, so that a client that already pushes everything at once does not have to answer it.

## Engine

- Migration 2 adds `comparisons`, `summaries`, `inbox.reviewed`, `pulls.checked_at` and `reviews.cleared`. It also clears the cursor, so the client sends everything once more and old rows get their revisions. Drafts, views and settings stay.
- Approvals are counted when a row is read, from the reviews and the revision, so there is no stored number that can be wrong. The filter `@approval` (Approved, Pending) is written whenever a pull request changes.
- The window says which revision it shows when the reviewer approves. Insight refuses an approval for code the reviewer has not been shown.
- Comparisons and earlier revisions are kept for the 16 used last per pull request, and removed when a force push removes one of their revisions. Summaries stay until the pull request goes.

## Window

- A comment in a comparison that ends at the newest revision lands on that line. On a removed line it lands on the same removed line of the whole change. Both changes lead to the same new text, so the place between the new lines tells which one it is. When the whole change does not remove that line, it was never in the target branch, and Insight says that you cannot comment there.
- Threads and annotations show in a comparison when their line is in it. The Threads panel always lists all of them, and picking one that is not in the comparison goes to the whole change.
- After a push the bar offers the whole change (Show them) and only what is new (Show what changed). In a comparison it keeps the start and moves the end to the newest revision.
- How old the stored version is stands in the header, not above the code, so the code never moves because of it.

## An earlier revision, as it was then

- The menu lists every revision, the newest first. Picking an older one shows the pull request at that time: its whole change, and the comments, approvals and activity from before the next revision came. Comparing is a second part of the same menu.
- The client only sends the code (`revision/files` without a `base`). Insight works out the rest in `past.ts`. A thread can say where it was on earlier revisions (`places`) and when it was resolved (`resolvedAt`). Without them Insight looks for the same text in the old code, and otherwise shows the thread on the file.
- The code is kept in `comparisons` with an empty `base`. The revision that was the newest moves there when another one arrives, so it needs no second download. Migration 4 clears the cursor, so that clients send the new thread fields.
- It is read only, with the reason on the buttons. Annotations are left out, because Insight only knows the ones of today.

## Skeletons

- One component. It shows after 100 ms and then stays for at least 350 ms. What is already on this Mac appears at once.
- Each skeleton uses the styles of what it stands for, so the sizes come from the same place. A test measures that the parts of the review stay where they are.
- "Loading" is said once, however many parts of the screen wait.
- **Different:** in a comparison that ends at an older revision you cannot comment. Finding the line again would need the changes of the target branch, which the client leaves out, so a guess could be wrong. Insight says so and offers the newest revision.
