#!/usr/bin/env python3
"""A minimal Insight client. Its "code host" is this file plus one JSON file.

Standard output carries the protocol and nothing else: a stray print() breaks
the connection. Use log(), which writes to standard error.
"""
import copy
import json
import os
import sys
import uuid
from datetime import datetime, timezone

STATE_PATH = os.environ.get("CLIENT_STATE") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "state.json")

# --- Made-up data. Replace this part with calls to your code host. ---

ME = {"id": "robin", "name": "Robin Vale"}  # use the same id for the reviewer everywhere
INES = {"id": "ines", "name": "Ines Calder"}
PR, FIRST, REVISION = "harbor/ferry#12", "77be210", "a1f3c09"  # two revisions, the newest last

# A patch starts at the first "@@" line, without the "---" and "+++" lines.
FILES = [
    {"path": "ferry/timetable.py", "status": "modified", "additions": 2, "deletions": 1, "patch":
     "@@ -1,4 +1,5 @@\n # Minutes between two boats.\n-INTERVAL = 30\n+INTERVAL = 20\n+LAST_BOAT = 23\n \n def next_boat(minute):\n"},
    {"path": "docs/timetable.md", "status": "added", "additions": 2, "deletions": 0, "patch":
     "@@ -0,0 +1,2 @@\n+# Timetable\n+A boat leaves every 20 minutes.\n"},
]
# The whole change as it was on the first revision, for a reviewer who looks at that one.
FIRST_FILES = [
    {"path": "ferry/timetable.py", "status": "modified", "additions": 1, "deletions": 1, "patch":
     "@@ -1,4 +1,4 @@\n # Minutes between two boats.\n-INTERVAL = 30\n+INTERVAL = 20\n \n def next_boat(minute):\n"},
    FILES[1],
]
# What the author changed from the first revision to the second. A real client asks the code host, and leaves out
# what only came from the target branch. The new side has to be exactly the text of the second revision.
BETWEEN = [
    {"path": "ferry/timetable.py", "status": "modified", "additions": 1, "deletions": 0, "patch":
     "@@ -1,4 +1,5 @@\n # Minutes between two boats.\n INTERVAL = 20\n+LAST_BOAT = 23\n \n def next_boat(minute):\n"},
]
# What exists before anybody reviews. A pull request comes before its threads.
SEED = [
    {"type": "pullRequest.set", "pullRequest": {
        "id": PR, "repo": "harbor/ferry", "number": 12, "title": "Run a boat every 20 minutes",
        "summary": "More boats, and a fixed last one.", "author": INES, "state": "open",
        "sourceBranch": "ines/more-boats", "targetBranch": "main", "revision": REVISION, "revisions": [
            {"id": FIRST, "number": 1, "createdAt": "2026-03-02T08:00:00Z", "author": INES, "title": "Run more boats"},
            {"id": REVISION, "number": 2, "createdAt": "2026-03-02T09:00:00Z", "author": INES, "title": "Fix the last boat"}],
        "createdAt": "2026-03-02T08:00:00Z", "updatedAt": "2026-03-02T09:00:00Z", "additions": 4, "deletions": 1,
        "reviewRequests": [{"person": ME["id"]}], "reviews": [],
        "approvals": {"needed": 1}, "checks": {"passed": 3, "failed": 0, "total": 3}}},
    {"type": "thread.set", "thread": {
        "id": "t1", "pullRequest": PR, "path": "ferry/timetable.py", "side": "new", "line": 3, "comments": [
            {"id": "c1", "author": INES, "body": "Is 23 late enough, @robin?", "createdAt": "2026-03-02T09:05:00Z"}]}},
]

# --- State on disk ---
# events:      every change since SEED, oldest first. A cursor is "<epoch>:<number of events>"
# epoch:       random, so that a cursor from a deleted state file is not taken for one of ours
# submissions: submissionId -> the result we answered


def save(new_state):
    """Replace the file in one step, so a crash leaves the old one or the new one."""
    with open(STATE_PATH + ".tmp", "w", encoding="utf-8") as file:
        json.dump(new_state, file, indent=1)
        file.flush()
        os.fsync(file.fileno())
    os.replace(STATE_PATH + ".tmp", STATE_PATH)


def load():
    if not os.path.exists(STATE_PATH):
        save({"epoch": uuid.uuid4().hex[:8], "events": [], "submissions": {}})
    with open(STATE_PATH, encoding="utf-8") as file:
        return json.load(file)


def current(kind):
    """The newest version of every "pullRequest" or "thread", by id."""
    return {c[kind]["id"]: c[kind] for c in SEED + state["events"] if c["type"] == kind + ".set"}


# --- Requests from Insight ---

class RequestError(Exception):
    """RequestError(code, message). The reviewer sees the message, so write it for a person."""


def initialize(params):  # capabilities that are left out count as false
    return {"protocolVersion": "1.0", "client": {"name": "Ferry example", "version": "1.0.0"}, "reviewer": ME,
            "capabilities": {"compareRevisions": True, "revisionSummary": True, "refresh": True}}


def sync_start(params):
    global sent
    epoch, _, number = (params["cursor"] or "").partition(":")
    known = epoch == state["epoch"] and number.isdecimal() and int(number) <= len(state["events"])
    sent = int(number) if known else None
    return {"mode": "resume" if known else "snapshot"}  # main() pushes only after this is written


def revision_files(params):
    asked = (params["pullRequest"], params.get("base"), params["revision"])
    if asked == (PR, FIRST, REVISION):  # "base" is there when the reviewer compares two revisions
        return {"files": BETWEEN, "nextPage": None}
    if asked == (PR, None, FIRST):
        return {"files": FIRST_FILES, "nextPage": None}
    if asked != (PR, None, REVISION):  # never answer with another revision
        raise RequestError(-32602, "This client does not have that revision.")
    return {"files": FILES, "nextPage": None}


def refresh(params):
    """The reviewer opened a pull request. Send what you know now, and Insight keeps the rest."""
    pr = current("pullRequest").get(params["pullRequest"])
    if pr is None:
        return {"changes": [{"type": "pullRequest.remove", "id": params["pullRequest"]}]}
    # Only some fields: what a real client would look up again.
    fresh = {key: pr[key] for key in ("id", "state", "revision", "revisions", "reviews", "checks", "updatedAt")}
    return {"changes": [{"type": "pullRequest.update", "pullRequest": fresh}]}


def summarize(params):  # a real client would ask an AI service here
    progress(params, "status", "Comparing the revisions")  # say something every few seconds until the first words
    files = revision_files({"pullRequest": params["pullRequest"], "base": params["from"], "revision": params["to"]})["files"]
    words = [f"- [{f['path']}]({f['path']}) has {f['additions']} new lines.\n" for f in files]
    for piece in words:
        progress(params, "text", piece)  # only what is new, never the words before it again
    return {"markdown": "".join(words)}  # the whole text once more


def progress(params, kind, text):
    write({"method": "$/progress", "params": {"token": params["progressToken"], "kind": kind, "text": text}})


def review_submit(params):
    global state
    submission = params["submissionId"]
    if submission in state["submissions"]:  # asked twice: same answer, and nothing posted again
        return state["submissions"][submission]
    result = post_review(params)
    # The state file is our code host, so posting and remembering are one write. With a
    # real one, save the submissionId as "pending" BEFORE you post. After a crash, find
    # out whether it was posted before you answer review/status.
    new_state = {**state, "events": state["events"] + result.get("changes", []),
                 "submissions": {**state["submissions"], submission: result}}
    save(new_state)  # before the answer, so a crash after this line loses nothing
    state = new_state
    return result


def post_review(params):
    now = datetime.now(timezone.utc).isoformat()  # a date needs its time zone
    pr = copy.deepcopy(current("pullRequest").get(params["pullRequest"]))
    if pr is None:
        raise RequestError(-32602, "This pull request does not exist.")
    if params["revision"] != pr["revision"]:
        return {"status": "rejected", "message": "The code has changed since you wrote this review."}
    if params["decision"] == "requestChanges":  # we did not offer this capability
        return {"status": "rejected", "message": "This code host cannot request changes."}
    threads, changed, failed = copy.deepcopy(current("thread")), {}, []
    for item in params["items"]:
        new_id = f"{params['submissionId']}/{item['id']}"
        comment = {"id": "c/" + new_id, "author": ME, "body": item.get("body", ""), "createdAt": now}
        if item["type"] == "comment" and any(file["path"] == item["path"] for file in FILES):
            if "suggestion" in item:
                comment["suggestion"] = item["suggestion"]
            thread = {"id": "t/" + new_id, "pullRequest": PR, "path": item["path"],
                      "side": item["side"], "line": item["line"], "comments": [comment]}
        elif item["type"] == "reply" and item["threadId"] in threads:
            thread = threads[item["threadId"]]
            thread["comments"].append({**comment, "parentId": item["parentId"]})
        else:
            failed.append({"id": item["id"], "reason": "This could not be posted here."})
            continue
        threads[thread["id"]] = changed[thread["id"]] = thread
    # The decision has to come back too, as a review on the pull request.
    pr["reviews"] = [{"person": ME, "decision": params["decision"], "revision": REVISION,
                      "summary": params["summary"], "at": now}]  # nobody else reviews here
    pr["reviewRequests"] = []
    pr["updatedAt"] = now
    # "set" replaces the whole object, so always send all of it.
    changes = [{"type": "pullRequest.set", "pullRequest": pr}]
    changes += [{"type": "thread.set", "thread": thread} for thread in changed.values()]
    if failed:
        return {"status": "partial", "message": "Some items could not be posted.", "failed": failed, "changes": changes}
    return {"status": "accepted", "changes": changes}


def review_status(params):
    result = state["submissions"].get(params["submissionId"])
    return {"state": "finished", "result": result} if result else {"state": "unknown"}


HANDLERS = {"initialize": initialize, "sync/start": sync_start, "revision/files": revision_files,
            "pullRequest/refresh": refresh, "revisions/summarize": summarize,
            "review/submit": review_submit, "review/status": review_status, "shutdown": lambda params: None}

# --- Transport ---

state = load()
started = False   # have we answered sync/start?
sent = None       # how many events Insight has, or None when it needs a snapshot
in_flight = None  # (id, number of events) of the push that Insight has not answered yet
push_id = 0       # our own ids. They may equal Insight's: only an answer has no "method"


def log(*words):
    print(*words, file=sys.stderr, flush=True)


def write(message):  # json.dumps escapes line breaks, so this is always one line
    sys.stdout.buffer.write(json.dumps({"jsonrpc": "2.0", **message}).encode() + b"\n")
    sys.stdout.buffer.flush()


def push_next():
    """Send what Insight does not have yet. Never a second push before the first is answered."""
    global in_flight, push_id
    total = len(state["events"])
    if not started or in_flight or sent == total:
        return
    changes = state["events"][sent or 0:]
    if sent is None:  # a snapshot has everything as it is now, also what was posted earlier
        changes = [{"type": kind + ".set", kind: value}
                   for kind in ("pullRequest", "thread") for value in current(kind).values()]
    push_id += 1
    in_flight = (push_id, total)
    write({"id": push_id, "method": "sync/push", "params": {
        "cursor": f"{state['epoch']}:{total}", "changes": changes, "snapshotComplete": sent is None}})


def handle_answer(message):
    global in_flight, sent
    if in_flight and message.get("id") == in_flight[0]:
        if "error" in message:  # the push broke the schema, so sending it again will not help
            log("Insight refused a push:", message["error"])
        sent, in_flight = in_flight[1], None


def handle_request(message):
    global started
    method = message["method"]
    try:
        if method not in HANDLERS:
            raise RequestError(-32601, f"This client does not know {method}.")
        write({"id": message["id"], "result": HANDLERS[method](message.get("params"))})  # null is a result too
        started = started or method == "sync/start"
    except RequestError as error:
        write({"id": message["id"], "error": {"code": error.args[0], "message": error.args[1]}})
    except Exception as error:
        log(f"{method} failed: {error!r}")
        write({"id": message["id"], "error": {"code": -32603, "message": "Something went wrong in the client."}})


def main():
    # One loop is enough because every answer here is instant. If yours waits for a
    # network, answer in threads and put a lock around write().
    for line in sys.stdin.buffer:  # ends when Insight closes it, or is gone
        message = json.loads(line)
        if "method" not in message:
            handle_answer(message)
        elif "id" in message:
            handle_request(message)
            if message["method"] == "shutdown":
                return
        # Else a notification, such as $/cancelRequest. This client needs none of them.
        push_next()


if __name__ == "__main__":
    main()
