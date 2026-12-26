# Write a client for Insight

Insight shows and submits code reviews. It knows nothing about your code host, your CI or your AI service. A **client** is a program you write that connects Insight to them.

Insight starts your client on the same Mac and talks to it over standard input and output, as an editor does with a language server. There is no port, no server and no token. Use any language.

What you need:

- This guide.
- [`protocol.schema.json`](protocol.schema.json), the exact shape of the `params` and `result` of every message. It is grouped by who sends the message, then by method. Shared shapes, such as a pull request, are under `$defs`. Each one lists what is `required`; everything else may be left out.
- A copy of the Insight repository, to run `pnpm conformance -- <your command>` in. It runs your client and tells you which rules it breaks.

Writing in TypeScript? `packages/client-sdk` handles the transport, checks every message and gives you types. [`packages/mock-client`](../packages/mock-client/src/main.ts) uses it. For a small client without any library, see [`examples/python-client`](../examples/python-client).

## The smallest useful client

A client has to handle six requests: [`initialize`](#initialize), [`sync/start`](#syncstart), [`revision/files`](#revisionfiles), [`review/submit`](#reviewsubmit), [`review/status`](#reviewstatus) and [`shutdown`](#shutdown). It sends one: [`sync/push`](#syncpush).

Everything else is optional. You say what you support in `initialize`, and Insight hides or explains the rest.

## Messages

Messages are [JSON-RPC 2.0](https://www.jsonrpc.org/specification), one per line, in UTF-8. A message never contains a raw line break, because JSON writes one inside a string as `\n`.

- Read requests from standard input. Write answers and your own messages to standard output, and flush after every line.
- **Write nothing else to standard output.** Logs go to standard error. Insight shows the last line of standard error when your client stops unexpectedly.
- A message with a `method` and an `id` is a request, and needs exactly one answer with the same `id`. A message with a `method` and no `id` is a notification, and gets no answer.
- Both sides send requests, and each side chooses its own ids. An answer has no `method`, so you can always tell an answer to you from a request to you, even when the ids are equal.
- Answers may come in any order. Do not let a slow request, such as an AI answer, block the others. One loop that reads a line and answers it is fine as long as every answer is quick. If you wait for a network, work in threads or tasks, and write one whole line at a time.
- Ignore fields you do not know. Ignore notifications you do not know. Answer a request you do not know with error `-32601`.
- Dates are ISO 8601 with a time zone, such as `2026-03-02T09:30:00Z`. Line and column numbers start at 1.

An answer has a `result`. It has to be there even when it is `null`, so make sure that your JSON library does not leave it out:

```json
{ "jsonrpc": "2.0", "id": 7, "result": { "mode": "resume" } }
```

Or it has an `error`. Insight shows the message to the reviewer, so write it for a person:

```json
{ "jsonrpc": "2.0", "id": 7, "error": { "code": -32603, "message": "You are signed out of the code host." } }
```

| Code | Meaning |
| --- | --- |
| `-32601` | You do not know this method |
| `-32700` | The line was not JSON. There is no id to answer, so use `null` |
| `-32602` | The parameters are wrong, or name something that does not exist, such as an unknown revision |
| `-32603` | Anything else went wrong |
| `-32800` | The request was cancelled |

## The life of a client

1. Insight starts your client and sends `initialize`. You answer with who you are and what you can do.
2. Insight sends `sync/start` with the last cursor it stored, or `null` the first time. You answer `resume` or `snapshot`. **Do not push anything before that answer.**
3. You send what changed with `sync/push`, and keep doing so for as long as you run.
4. Meanwhile Insight asks for files, answers and cards when the reviewer needs them.
5. Insight sends `shutdown` and closes your standard input. Save what you need and exit within two seconds. Also exit when standard input ends without a `shutdown`, because then Insight itself is gone.

If your client stops, Insight starts it again, waiting a little longer each time, and carries on from the last cursor.

### Cursors

A cursor is a string, not empty, that means "everything up to here has been sent". You choose what is in it. An event number is a good start. Put something in front of it that changes when your own data is lost or rebuilt, such as `k3f9:120`. Otherwise an old `120` looks like one of yours. Insight stores it together with the changes of the same push and gives it back in `sync/start`. It never looks inside.

- **`resume`**: you know this cursor. Send only what happened after it. If that is nothing, send nothing.
- **`snapshot`**: the cursor is `null`, or you do not know it, or it is too old. Send everything that exists now. Set `snapshotComplete` to `true` on the last push. Insight then removes whatever you did not send. Drafts and settings of the reviewer always stay.

A client that keeps no history can always answer `snapshot`. That is allowed. Its cursor can be any text, such as the time.

If your client stops in the middle of a snapshot, the next `sync/start` has the cursor `null`, and you start the snapshot again.

## What Insight asks

### initialize

The first message. Say which version of the contract you speak, who is signed in, and what you support.

```json request
{ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "1.0", "insightVersion": "0.1.0" } }
```

```json result
{
  "protocolVersion": "1.0",
  "client": { "name": "Acme client", "version": "2.3.0" },
  "reviewer": { "id": "sam", "name": "Sam Ortiz", "teams": ["Delivery", "Security"] },
  "capabilities": { "ai": true, "hover": true, "fileContent": true, "requestChanges": true, "compareRevisions": true, "refresh": true },
  "sources": [
    { "id": "ci", "name": "CI", "description": "Failed tests, on the line that failed" },
    { "id": "owners", "name": "Code owners", "description": "Hover cards" }
  ],
  "fields": [{ "key": "team", "label": "Teams", "description": "Team that owns the change" }]
}
```

- `protocolVersion`: always `1.0` for this guide. Insight refuses a client with another first number.
- `reviewer`: the person who uses Insight. Their `id` has to be the same id you use for them as an author or a requested reviewer, and `teams` the same names you use in review requests. The inbox depends on it.
- `capabilities`: what is left out counts as `false`.

| Capability | What you promise |
| --- | --- |
| `ai` | You answer [`ai/send`](#aisend) |
| `walkthroughGenerate` | You answer [`walkthrough/generate`](#walkthroughgenerate). Without it you can still send finished walkthroughs in a push |
| `hover` | You answer [`hover/get`](#hoverget) |
| `fileContent` | You answer [`file/content`](#filecontent). Without it the reviewer cannot expand unchanged lines or suggest edits in a whole file |
| `compareRevisions` | You answer [`revision/files`](#revisionfiles) with a `base`, and also for earlier revisions. Without it the reviewer always sees the latest revision |
| `revisionSummary` | You answer [`revisions/summarize`](#revisionssummarize) |
| `refresh` | You answer [`pullRequest/refresh`](#pullrequestrefresh). Leave it out if you push every change the moment it happens |
| `requestChanges` | `review/submit` may have the decision `requestChanges` |
| `resolveThreads` | `review/submit` may contain `resolve` items |

- `sources`: everything of yours that adds annotations or hover rows. Each one gets a switch in Settings.
- `fields`: extra filters for search. Each key becomes an `@key`. `@author`, `@package`, `@repo` and other common filters already exist. A key has lowercase letters, digits and dashes.

### sync/start

Says where Insight left off. See [Cursors](#cursors).

```json request
{ "jsonrpc": "2.0", "id": 2, "method": "sync/start", "params": { "cursor": "evt_90210" } }
```

```json result
{ "mode": "resume" }
```

Write this answer first and only then start pushing.

### revision/files

The changed files of one revision of a pull request. Insight keeps them, so it asks once per revision.

```json request
{ "jsonrpc": "2.0", "id": 3, "method": "revision/files", "params": { "pullRequest": "acme/relay#482", "revision": "9f2c1e7", "page": null } }
```

```json result
{
  "files": [
    {
      "path": "src/limits.ts",
      "status": "modified",
      "additions": 2,
      "deletions": 1,
      "patch": "@@ -1,2 +1,3 @@\n // How hard we try.\n-export const EVERY = 30_000;\n+export const ATTEMPTS = 5;\n+export const DELAY = 60_000;\n"
    },
    { "path": "logo.png", "status": "added", "additions": 0, "deletions": 0, "patch": null }
  ],
  "nextPage": null
}
```

- `patch` is a unified diff of this one file. It starts at the first `@@` line, without the `diff`, `---` and `+++` lines. The numbers in each `@@` line have to be right, and so do `additions` and `deletions`.
- `patch` is `null` for a binary file, or for one that is too big to show.
- `status` is `added`, `modified`, `deleted` or `renamed`. A renamed file also has `previousPath`.
- Send big pull requests in pages of a few hundred files. Set `nextPage` to any string that is not empty, and Insight sends it back as `page`. `null` means that this was the last page.
- Answer with an error when you do not have the revision. Never answer with another one.

#### Earlier revisions

With the capability `compareRevisions`, the reviewer can also open an earlier revision and see the pull request as it was then. Insight asks for it in the same way, with the `id` of that revision and without a `base`:

```json request
{ "jsonrpc": "2.0", "id": 14, "method": "revision/files", "params": { "pullRequest": "acme/relay#482", "revision": "77be210", "page": null } }
```

- Send the whole change of that revision against its target branch, as it was at that time.
- `file/content` can come with an earlier revision too.
- Insight works out the rest from what it has: which comments and approvals existed before the next revision came. To put comments on the right lines there, it uses the `places` of a [thread](#syncpush).

#### Comparing two revisions

With the capability `compareRevisions`, Insight also asks what changed from one revision to another. Then `base` is there, and is the `id` of a revision from the same pull request:

```json request
{ "jsonrpc": "2.0", "id": 12, "method": "revision/files", "params": { "pullRequest": "acme/relay#482", "base": "77be210", "revision": "9f2c1e7", "page": null } }
```

```json result
{
  "files": [
    { "path": "src/limits.ts", "status": "modified", "additions": 1, "deletions": 1, "patch": "@@ -1,3 +1,3 @@\n // How hard we try.\n-export const ATTEMPTS = 3;\n+export const ATTEMPTS = 5;\n export const DELAY = 60_000;\n" }
  ],
  "nextPage": null
}
```

- Send what **the author** changed. Leave out everything that only came from the target branch. A revision that does nothing but merge `main` has no files.
- The new side has to be exactly the text of `revision`, because comments go on those lines. The old side is the text of `base` with the changes of the target branch already in it. Insight never asks for the old side with `file/content`.
- A file that is not part of the change any more is in the answer too, with the lines that went back.
- A file that got another name between the two revisions is `renamed`.
- Insight asks for the comparison since the reviewer's last review ahead of time, so that it works offline. Answer with an error when you do not have one of the two revisions any more.

### pullRequest/refresh

Needs the capability `refresh`. The reviewer just opened this pull request, and Insight already shows what it has. Look up what is new and answer with it.

```json request
{ "jsonrpc": "2.0", "id": 13, "method": "pullRequest/refresh", "params": { "pullRequest": "acme/relay#482" } }
```

```json result
{
  "changes": [
    { "type": "pullRequest.update", "pullRequest": { "id": "acme/relay#482", "title": "Retry webhook deliveries", "checks": { "passed": 42, "failed": 0, "total": 42 }, "updatedAt": "2026-03-02T09:40:00Z" } }
  ]
}
```

- `changes` is the same list as in [`sync/push`](#syncpush). Send whatever you have. **Insight keeps what it had for everything you leave out**: fields, threads, annotations, the walkthrough and activity. Nothing disappears without a `remove`.
- Answer with an empty list when nothing is new.
- Insight applies answers and pushes in the order in which you write them. So look up, then write the answer. Do not hold back an answer while newer pushes go out.
- When the code changed, send `revision` and `revisions` together, and also the `additions`, the `deletions` and the threads whose line moved.
- Answer with an error when you cannot reach your code host. Insight shows the reviewer how old its version is. It gives up after 15 seconds.

### file/content

Needs the capability `fileContent`. The full text of one file, before (`old`) or after (`new`) the change. It has to match the lines in the patch.

```json request
{ "jsonrpc": "2.0", "id": 4, "method": "file/content", "params": { "pullRequest": "acme/relay#482", "revision": "9f2c1e7", "path": "src/limits.ts", "side": "new" } }
```

```json result
{ "content": "// How hard we try.\nexport const ATTEMPTS = 5;\nexport const DELAY = 60_000;\n" }
```

For the `old` side of a renamed file, `path` is still the new path.

### review/submit

Posts a review. This is the one request that changes something for other people, so read this part twice.

```json request
{
  "jsonrpc": "2.0", "id": 5, "method": "review/submit",
  "params": {
    "submissionId": "0b0f8c1e-6a51-4b27-9d1c-3f1a0c9f8f55",
    "pullRequest": "acme/relay#482",
    "revision": "9f2c1e7",
    "decision": "approve",
    "summary": "Nice work.",
    "items": [
      { "id": "d1", "type": "comment", "path": "src/limits.ts", "side": "new", "line": 3, "body": "Is a minute enough?" },
      { "id": "d2", "type": "comment", "path": "src/limits.ts", "side": "new", "line": 2, "body": "", "suggestion": { "startLine": 2, "endLine": 2, "text": "export const ATTEMPTS = 6;" } },
      { "id": "d3", "type": "reply", "threadId": "t_71", "parentId": "c_204", "body": "Good, that covers it." },
      { "id": "d4", "type": "resolve", "threadId": "t_71", "resolved": true }
    ]
  }
}
```

```json result
{
  "status": "accepted",
  "changes": [
    { "type": "pullRequest.set", "pullRequest": {
      "id": "acme/relay#482", "repo": "acme/relay", "number": 482, "title": "Retry webhook deliveries with backoff",
      "author": { "id": "mina", "name": "Mina Okafor" }, "state": "open", "sourceBranch": "mina/backoff", "targetBranch": "main", "revision": "9f2c1e7",
      "createdAt": "2026-03-02T07:10:00Z", "updatedAt": "2026-03-02T09:30:00Z", "additions": 2, "deletions": 1,
      "reviewRequests": [],
      "reviews": [{ "person": { "id": "sam", "name": "Sam Ortiz" }, "decision": "approve", "revision": "9f2c1e7", "summary": "Nice work.", "at": "2026-03-02T09:30:00Z" }],
      "approvals": { "needed": 2 }, "checks": { "passed": 41, "failed": 1, "total": 42 }
    } },
    { "type": "thread.set", "thread": {
      "id": "t_90", "pullRequest": "acme/relay#482", "path": "src/limits.ts", "side": "new", "line": 3,
      "comments": [{ "id": "c_310", "author": { "id": "sam", "name": "Sam Ortiz" }, "body": "Is a minute enough?", "createdAt": "2026-03-02T09:30:00Z" }]
    } },
    { "type": "thread.set", "thread": {
      "id": "t_91", "pullRequest": "acme/relay#482", "path": "src/limits.ts", "side": "new", "line": 2,
      "comments": [{ "id": "c_311", "author": { "id": "sam", "name": "Sam Ortiz" }, "body": "", "createdAt": "2026-03-02T09:30:00Z", "suggestion": { "startLine": 2, "endLine": 2, "text": "export const ATTEMPTS = 6;" } }]
    } },
    { "type": "thread.set", "thread": {
      "id": "t_71", "pullRequest": "acme/relay#482", "path": "src/limits.ts", "side": "new", "line": 2, "resolved": true,
      "comments": [
        { "id": "c_204", "author": { "id": "mina", "name": "Mina Okafor" }, "body": "It covers an hour.", "createdAt": "2026-03-02T09:10:00Z" },
        { "id": "c_312", "author": { "id": "sam", "name": "Sam Ortiz" }, "body": "Good, that covers it.", "createdAt": "2026-03-02T09:30:00Z", "parentId": "c_204" }
      ]
    } }
  ]
}
```

- `decision` is `approve`, `requestChanges` or `comment`. `summary` may be empty. `items` may be empty.
- A comment with `line: null` is about the whole file. A `suggestion` replaces the lines `startLine` to `endLine` of the new file with `text`. An empty `text` removes them.
- `comment`, `reply` and the decisions `approve` and `comment` need no capability, so every client gets them. Insight never sends `requestChanges` or a `resolve` that you did not offer.
- **What you posted has to come back to Insight**, or it disappears from the screen together with the drafts. Put it in `changes`, which Insight applies in the same moment, or send it in the next `sync/push`. Both is fine. From then on it belongs to your data, so every later snapshot has it too. What has to come back:
  - The pull request, with the reviewer's decision and summary added to `reviews`, and without the review request that this review answered. **A request that stays keeps the pull request in "Needs your review".**
  - Each new thread, and each thread that got a reply or was resolved. The author is the reviewer, with the `id` from `initialize`.
- **Never post the same `submissionId` twice.** When you get one again, return the result you returned before, whatever it was. A reviewer who tries again after `rejected` or `partial` gets a new `submissionId`, so an old answer is never in the way.
- Store the `submissionId` on disk before you post, and the result before you answer. If you start again and find an id without a result, ask your code host whether the review is there, and say `pending` in `review/status` until you know. If your code host accepts an idempotency key, send the `submissionId` as that key, and simply post again.

`status` is one of three:

| Status | Meaning | What Insight does |
| --- | --- | --- |
| `accepted` | Everything is posted | Removes the drafts |
| `partial` | Some of it is posted | Keeps only the items in `failed` as drafts, each with its reason |
| `rejected` | Nothing is posted | Keeps every draft and shows `message` |

```json result review/submit
{
  "status": "partial",
  "message": "One comment could not be posted.",
  "decisionPosted": true,
  "failed": [{ "id": "d1", "reason": "That line is not part of the change any more." }]
}
```

`decisionPosted` says whether the decision and the summary were posted. Without it Insight assumes that they were.

Return `rejected` when the review cannot be posted, for example because the revision is out of date, the pull request is closed, or the code host refuses. An `error` means the same to the reviewer, so use it for everything unexpected, but only when you are sure that nothing was posted. If you do not know, do not answer at all: stop, and let Insight ask `review/status`. It also asks that when it has waited 30 seconds.

### review/status

Insight asks this when it never got the answer to a submission, for example because your client crashed. It decides whether the reviewer may send the review again, so a wrong answer posts a review twice.

```json request
{ "jsonrpc": "2.0", "id": 6, "method": "review/status", "params": { "submissionId": "0b0f8c1e-6a51-4b27-9d1c-3f1a0c9f8f55" } }
```

```json result
{ "state": "finished", "result": { "status": "accepted" } }
```

- `finished`: it was handled, also when it was rejected. Then `result` has to be there, and is the same as the answer to `review/submit`.
- `pending`: it is still being posted. Insight asks again.
- `unknown`: you never posted it. Insight offers to send it again.

### ai/send

Needs the capability `ai`. One question in a conversation, with everything said before it.

```json request
{
  "jsonrpc": "2.0", "id": 8, "method": "ai/send",
  "params": {
    "conversationId": "chat-1",
    "messages": [{ "role": "user", "text": "Can this wait longer than a minute?" }],
    "context": { "pullRequest": "acme/relay#482", "revision": "9f2c1e7", "path": "src/limits.ts", "side": "new", "line": 3 },
    "progressToken": "p-17"
  }
}
```

```json result
{ "text": "No. `DELAY` is the upper limit.", "references": [{ "path": "src/limits.ts", "line": 3 }] }
```

- The last message is the question. `context` says what it is about. `path`, `side` and `line` are there when the reviewer asked about a line. `quote` is there when they asked about a comment or an annotation.
- Send the answer piece by piece with [`$/progress`](#progress) and the `progressToken`, and say what you are doing until the first words are there. The `text` in the result is the whole answer once more.
- `references` become links to the code. Only refer to files in the pull request, or to others when you support `fileContent`.

### walkthrough/generate

Needs the capability `walkthroughGenerate`. Writes a guided tour of a change, in Markdown. A link to `path#L4` or `path#L4-L9` shows that code beside the text.

```json request
{ "jsonrpc": "2.0", "id": 9, "method": "walkthrough/generate", "params": { "pullRequest": "acme/relay#482", "revision": "9f2c1e7", "progressToken": "p-18" } }
```

```json result
{ "markdown": "## Limits\n\nA delivery now gets five attempts.\n\n[limits.ts:2](src/limits.ts#L2)" }
```

Stream it with [`$/progress`](#progress), like an answer to `ai/send`. A walkthrough that was stopped or did not finish never replaces a finished one.

### revisions/summarize

Needs the capability `revisionSummary`. Says what changed from one revision to another, in Markdown, for someone who has read the first one. Links to `path#L4` open that code.

```json request
{ "jsonrpc": "2.0", "id": 14, "method": "revisions/summarize", "params": { "pullRequest": "acme/relay#482", "from": "77be210", "to": "9f2c1e7", "progressToken": "p-19" } }
```

```json result
{ "markdown": "A delivery now gets five attempts instead of three, in [limits.ts:2](src/limits.ts#L2)." }
```

Stream it with [`$/progress`](#progress), like an answer to `ai/send`. Insight keeps it, so it asks again only when the reviewer does.

### hover/get

Needs the capability `hover`. What to show for the word under the pointer. Answer `null` when you have nothing to say, which is normal for most words.

```json request
{ "jsonrpc": "2.0", "id": 10, "method": "hover/get", "params": { "pullRequest": "acme/relay#482", "revision": "9f2c1e7", "path": "src/limits.ts", "side": "new", "line": 3, "column": 14, "text": "DELAY" } }
```

```json result
{
  "title": "const DELAY = 60_000",
  "body": "The longest wait between two attempts.",
  "rows": [
    { "label": "src/retry.ts:23", "value": "Used here", "target": { "path": "src/retry.ts", "line": 23 } },
    { "label": "Code owners", "value": "Delivery team", "source": "owners" }
  ]
}
```

Be quick. After five seconds Insight gives up, and most pointers have moved on long before.

### shutdown

Insight is closing. Answer `null`, then exit.

```json request
{ "jsonrpc": "2.0", "id": 11, "method": "shutdown", "params": {} }
```

```json result
null
```

### $/cancelRequest

A notification. The reviewer does not need the answer to request `id` any more: the pointer moved on, or they pressed Stop.

```json notification
{ "jsonrpc": "2.0", "method": "$/cancelRequest", "params": { "id": 8 } }
```

Stop the work, send no more `$/progress` for it, and answer the request with error `-32800`. If the answer is already on its way, or the id is unknown, ignore the notification. You have to be able to read this message while you are still working on the request.

## What you send

### sync/push

Changes, in the order they happened, and the cursor that follows them.

```json request
{
  "jsonrpc": "2.0", "id": 41, "method": "sync/push",
  "params": {
    "cursor": "evt_90211",
    "changes": [
      { "type": "pullRequest.set", "pullRequest": {
        "id": "acme/relay#482", "repo": "acme/relay", "number": 482,
        "title": "Retry webhook deliveries with backoff",
        "summary": "Failed webhooks now wait longer between each attempt.",
        "description": "Replaces the fixed wait. See the runbook.",
        "author": { "id": "mina", "name": "Mina Okafor" },
        "state": "open", "sourceBranch": "mina/backoff", "targetBranch": "main", "revision": "9f2c1e7",
        "createdAt": "2026-03-02T07:10:00Z", "updatedAt": "2026-03-02T09:20:00Z",
        "additions": 2, "deletions": 1,
        "reviewRequests": [{ "person": "sam" }, { "team": "Security", "label": "Security owner", "reason": "Touches src/auth." }],
        "revisions": [
          { "id": "77be210", "number": 1, "createdAt": "2026-03-02T07:10:00Z", "author": { "id": "mina", "name": "Mina Okafor" }, "title": "Double the wait" },
          { "id": "9f2c1e7", "number": 2, "createdAt": "2026-03-02T09:20:00Z", "author": { "id": "mina", "name": "Mina Okafor" }, "title": "Cap the attempts" }
        ],
        "approvals": { "needed": 2 }, "checks": { "passed": 41, "failed": 1, "total": 42 },
        "packages": ["@acme/delivery"], "fields": { "team": ["Delivery"] },
        "details": [{ "label": "CI", "value": "41 of 42 checks passed", "tone": "bad" }]
      } },
      { "type": "thread.set", "thread": {
        "id": "t_71", "pullRequest": "acme/relay#482", "path": "src/limits.ts", "side": "new", "line": 2, "resolved": false,
        "comments": [
          { "id": "c_203", "author": { "id": "tomas", "name": "Tomás Rey" }, "body": "Why five?", "createdAt": "2026-03-02T09:00:00Z" },
          { "id": "c_204", "author": { "id": "mina", "name": "Mina Okafor" }, "body": "It covers an hour. @sam agreed.", "createdAt": "2026-03-02T09:10:00Z", "parentId": "c_203" }
        ]
      } },
      { "type": "annotations.set", "pullRequest": "acme/relay#482", "revision": "9f2c1e7", "source": "ci", "items": [
        { "id": "retry-test", "path": "src/limits.ts", "startLine": 3, "endLine": 3, "tone": "bad", "title": "Test failed", "body": "expected at most 60000 and got 60118" }
      ] },
      { "type": "walkthrough.set", "pullRequest": "acme/relay#482", "revision": "9f2c1e7", "markdown": "## Limits\n\n[limits.ts:2](src/limits.ts#L2)" },
      { "type": "activity.add", "activity": { "id": "a_55", "pullRequest": "acme/relay#482", "actor": { "id": "mina", "name": "Mina Okafor" }, "title": "Pushed 2 commits", "at": "2026-03-02T09:20:00Z" } },
      { "type": "pullRequest.update", "pullRequest": { "id": "acme/relay#479", "checks": { "passed": 42, "failed": 0, "total": 42 }, "updatedAt": "2026-03-02T09:20:00Z" } },
      { "type": "thread.remove", "id": "t_12" },
      { "type": "pullRequest.remove", "id": "acme/relay#401" }
    ],
    "snapshotComplete": false
  }
}
```

Insight answers once the changes are safe on disk:

```json result
null
```

**Wait for that answer before you send the next push.** That is what makes a slow Insight slow you down instead of filling your memory. If Insight closes the connection first, it does not have the push. The next `sync/start` tells you where to go on.

An error means that the push broke the schema and nothing in it was stored. That is a mistake in your client, and sending the same thing again will not help. Log it, leave out the change that is wrong, and send the rest. The error says which one it was.

| Change | What it does |
| --- | --- |
| `pullRequest.set` | Adds a pull request, or replaces it. Always send all of it, not only what changed |
| `pullRequest.update` | Changes only the fields that are there, and keeps the rest. An error if Insight does not have the pull request |
| `pullRequest.remove` | Removes it with everything that belongs to it. For one that was merged or closed, send `pullRequest.set` with that `state` instead |
| `thread.set` | Adds or replaces a whole thread with all its comments, oldest first |
| `thread.remove` | Removes a thread |
| `annotations.set` | Replaces all annotations from one source on one pull request. An empty `items` clears them |
| `walkthrough.set` | Adds or replaces the walkthrough |
| `activity.add` | Adds a line to the activity list. An id that is already there is replaced |

- **Order matters.** Send a pull request before anything that belongs to it.
- If your code host has no CI, send `{ "passed": 0, "failed": 0, "total": 0 }` as `checks`. If it needs no approvals, `needed` is 0. `additions` and `deletions` are the totals of all files.
- `places` in a thread says where it was on earlier revisions, the oldest first: `{ "revision": "77be210", "line": 12 }`. The first one is where it was written. Add `path` when the file had another name then, and use `line: null` when the line was not there. Without `places`, Insight looks for the same text in the old code. `resolvedAt` says when a thread was resolved, so that an earlier revision shows whether it was still open.
- A thread with `path: null` is about the whole pull request, and one with `line: null` about the whole file.
- In a `pullRequest.update`, a list replaces the whole list, and an empty one clears it. `null` clears `url` or `closedBy`. A field that is missing keeps its value, so a CI result needs only `checks` and `updatedAt`.
- `revisions` lists every revision, oldest first, and ends with the current one. Leave it out if you only know the current one. The `title` can be the message of the last commit. When a force push removes a revision, leave it out of the list, and let the others keep their `number`.
- **Insight counts approvals itself.** An approval in `reviews` counts only when its `revision` is the current one. Each person counts once, with their newest approval or request for changes. So send every review with the revision it was given on, and keep old ones in the list: that is how Insight knows who has to look again. A code host that keeps approvals after a push does not change this.
- `revision` has to change whenever the code changes, and only then. The head commit is a good one. When it changes, also send the threads whose `line` moved. Use `line: null` when the line is gone.
- Every pull request the reviewer could want to find belongs in the sync, not only those that wait for them. Insight decides where each one goes:
  - Waiting for author: they have a review in `reviews` on the current revision.
  - Needs your review: they, or one of their teams, are in `reviewRequests`, or the code changed since their last review. A comment that says `@` with their `id` or name, or answers a comment of theirs, brings it here too, until they answer.
  - Merged: `state` is `merged`, and one of the above was true.
- A snapshot can be split over many pushes. A few hundred changes per push works well. Use the same cursor for all of them, and `snapshotComplete` only on the last one.
- An `avatar` is a small image as a `data:image/…` URL. Insight works offline and never loads one from the network.

### client/status

A notification. Tell Insight when something is wrong on your side, and when it works again. You do not have to send `ok` at the start.

```json notification
{ "jsonrpc": "2.0", "method": "client/status", "params": { "state": "signedOut", "message": "Your session has ended.", "url": "https://code.example.com/login" } }
```

`state` is `ok`, `degraded` (some things work) or `signedOut`. While signed out, reading, search and writing drafts keep working, and submitting and AI wait. `url` becomes a button that opens the page in the browser.

Keep running while you are signed out. Do not exit.

### $/progress

How an answer streams. A notification, for `ai/send`, `walkthrough/generate` and `revisions/summarize` only, and the same for all three. `token` is the `progressToken` of that request. Every try has a new one.

```json notification
{ "jsonrpc": "2.0", "method": "$/progress", "params": { "token": "p-17", "kind": "status", "text": "Reading limits.ts" } }
```

```json notification
{ "jsonrpc": "2.0", "method": "$/progress", "params": { "token": "p-17", "kind": "text", "text": "No. `DELAY` " } }
```

- `status` says what you are doing now, in a few words. It replaces the status before it. Leave `text` empty when you have nothing more to say than "Thinking". You may send one between two pieces too, for example while the AI looks something up.
- `text` is the next piece of the answer, with its spaces and line breaks. Send only what is new, not the words before it again. Pieces may be of any size and may end in the middle of a word or of Markdown. Insight draws them at most about 40 times a second, so there is no need to collect them.
- All pieces together are the text of the result.

| The reviewer sees | When |
| --- | --- |
| Waiting | They asked, and nothing has come from you yet |
| Thinking, or your status | You sent a `status` |
| The words | You sent `text` |
| Waiting for more | Nothing new came for a second, in the middle of the answer |
| How long it has been quiet | Nothing at all came for ten seconds |

**Send a status at once, and then something at least every ten seconds.** An answer may take as long as it needs, but after two minutes without any message Insight cancels the request and calls the answer failed. What arrived stays, and the reviewer can try again. The same goes when you answer with an error or stop halfway.

## Check your client

```sh
pnpm conformance -- python3 my_client.py
```

This runs your client three times, as Insight would, and lists every rule with `pass`, `FAIL` and the reason, or `skip`. It reads only, and starts your client with its normal settings.

To check submitting too, name a pull request that may get a real comment:

```sh
pnpm conformance --submit-to 'acme/relay#482' -- python3 my_client.py
```

This posts one comment, sends the same submission again, restarts your client and asks what happened to it.

## Use your client

In Insight, open Settings, then Client, and type the command that starts it. The command runs in your login shell, so it sees the same `PATH` as your terminal. Use full paths for files.

To see what Insight thinks of your messages, start it with `INSIGHT_LOG=1`.
