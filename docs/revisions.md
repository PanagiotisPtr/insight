# How revisions work

Decisions behind milestone 10, and where they differ from the design suggested in the build brief.

## Contract

- `pullRequest.revisions` is optional. Without it Insight assumes one revision, the current one. That also covers data stored by an older Insight.
- `approvals` has only `needed`. Insight counts approvals on the newest revision, one per person. **Different:** the newest *decision* wins, not the newest review. A plain comment after an approval does not take it back, because nobody expects a follow-up remark to do that. Asking for changes does.
- `revision/files` has an optional `base`. The new side is exactly the text of `revision`. The old side is `base` with the changes of the target branch already in it, so it is not a real file in any revision. Insight therefore never asks for the old side. It works it out from the new text and the patch.
- `pullRequest/refresh` is behind the capability `refresh`. **Added**, so that a client that already pushes everything at once does not have to answer it.

## Engine

- Migration 2 adds `comparisons`, `summaries`, `inbox.reviewed`, `pulls.checked_at` and `reviews.cleared`. It also clears the cursor, so the client sends everything once more and old rows get their revisions. Drafts, views and settings stay.
- Approvals are counted when a row is read, from the reviews and the revision, so there is no stored number that can be wrong. The filter `@approval` (Approved, Pending) is written whenever a pull request changes.
- The window says which revision it shows when the reviewer approves. Insight refuses an approval for code the reviewer has not been shown.
- Comparisons are kept for the 8 used last per pull request, and removed when a force push removes one of their revisions. Summaries stay until the pull request goes.

## Window

- A comment in a comparison that ends at the newest revision lands on that line. On a removed line it lands on the same line of the old side of the whole change, if it is there. Otherwise Insight says why not.
- **Different:** in a comparison that ends at an older revision you cannot comment. Finding the line again would need the changes of the target branch, which the client leaves out, so a guess could be wrong. Insight says so and offers the newest revision.
