import type { Activity, Annotation, Capabilities, ClientInfo, Person, PullRequest, Reference, Side, Suggestion, Thread, Tone } from '@insight/protocol';

export type { Activity, Annotation, Capabilities, HoverCard, Person, PullRequest, Reference, Side, Suggestion, Thread, Tone } from '@insight/protocol';

export type ViewId = 'review' | 'waiting' | 'merged';
/** The three places of the inbox, and what others are in: open but not for you, or closed without merging. */
export type Status = ViewId | 'open' | 'closed';
export type SortKey = 'title' | 'status' | 'reason' | 'author' | 'repo' | 'approvals' | 'checks' | 'changes' | 'walkthrough' | 'updated';
export type Sort = { by: SortKey; down: boolean };
export type Chip = { key: string; value: string };
export type Filter = { chips: Chip[]; text: string };
export type SavedView = { id: string; name: string; icon: string; filter: Filter; count: number; unread: number };
export type WalkthroughState = 'ready' | 'none' | 'busy' | 'unsupported';

export type InboxRow = {
  id: string; repo: string; number: number; title: string; author: Person;
  reason: string; snippet: string; unread: boolean; status: Status;
  additions: number; deletions: number; updatedAt: string;
  approvals: { given: number; needed: number }; checks: PullRequest['checks']; walkthrough: WalkthroughState;
};

/** Counted on the newest revision. "outdated" is who approved an earlier one and has to look again. */
export type Approvals = { needed: number; given: Person[]; outdated: Person[] };

export type InboxPage = { rows: InboxRow[]; total: number; unread: number };

export type FileInfo = {
  path: string; previousPath?: string; status: 'added' | 'modified' | 'deleted' | 'renamed';
  additions: number; deletions: number; viewed: boolean; hasPatch: boolean;
};

export type Preview = {
  row: InboxRow; summary: string; details: { label: string; value: string; tone: Tone }[];
  files: { path: string; additions: number; deletions: number }[]; fileCount: number; approvals: Approvals;
};

export type AnswerState = 'streaming' | 'done' | 'stopped' | 'failed';
/** What an answer is doing while it is being written. "asked" and "heard" are when it began and when the client last gave a sign of life. */
export type Live = { key: string; phase: 'waiting' | 'thinking' | 'writing'; status: string; asked: number; heard: number };
/** Text from the AI. "live" is there while "state" is "streaming". */
export type Summary = { state: AnswerState; markdown: string; live?: Live };
/** What the author changed from one revision to another. */
export type Comparison = { base: string; revision: string; files: FileInfo[]; patches: { path: string; patch: string | null }[]; summary: Summary | null };
/** A pull request as it was while an earlier revision was the newest. */
export type Snapshot = { revision: string; files: FileInfo[]; patches: { path: string; patch: string | null }[]; threads: Thread[]; approvals: Approvals; activity: Activity[] };
/** Whether what you see is the newest state, and since when Insight has it. */
export type Fresh = { state: 'checking' | 'ok' | 'failed'; at: number | null; message?: string };

export type DraftData =
  | {
    type: 'comment'; path: string; side: Side; line: number | null; body: string; suggestion?: Suggestion;
    /** The text of the commented line, used to find it again after a push. */
    lineText?: string; outdated?: boolean; origin?: { source: string; annotationId: string };
  }
  | { type: 'reply'; threadId: string; parentId: string; body: string }
  | { type: 'resolve'; threadId: string; resolved: boolean };
export type Draft = { id: string; createdAt: number; error?: string } & DraftData;

export type ChatMessage = {
  id: string; conversation: string; role: 'user' | 'assistant'; text: string; references: Reference[];
  state: AnswerState; createdAt: number; live?: Live;
};

export type SourceAnnotation = Annotation & { source: string; revision: string; stale: boolean };

export type Submission = { id: string; state: 'sending' | 'unknown' | 'accepted' | 'partial' | 'rejected'; message: string | null };

export type PullDetail = {
  pull: PullRequest; row: InboxRow; files: FileInfo[] | null; walkthrough: { markdown: string; stale: boolean } | null;
  /** A walkthrough that is being written, or that did not finish. */
  attempt: Summary | null;
  threads: Thread[]; annotations: SourceAnnotation[]; activity: Activity[];
  drafts: Draft[]; approvals: Approvals; fresh: Fresh;
  /** "cleared": a new revision took back an approval that was not sent yet. */
  review: { approving: boolean; decision: 'comment' | 'requestChanges'; summary: string; cleared: boolean };
  submission: Submission | null; messages: ChatMessage[];
};

export type Settings = {
  accent: 'blue' | 'mint' | 'coral' | 'white'; codeSize: 'small' | 'medium' | 'large'; density: 'compact' | 'relaxed';
  diffColors: 'green-red' | 'blue-orange'; diffStyle: 'unified' | 'split';
  panels: { files: PanelPlace; ai: PanelPlace; threads: PanelPlace; activity: PanelPlace };
  /** Source ids the reviewer switched off. */
  hiddenSources: string[];
};
export type PanelPlace = 'left' | 'right' | 'bottom' | 'hidden';

export const DEFAULT_SETTINGS: Settings = {
  accent: 'blue', codeSize: 'medium', density: 'compact', diffColors: 'green-red', diffStyle: 'unified',
  panels: { files: 'left', ai: 'right', threads: 'right', activity: 'right' }, hiddenSources: [],
};

export type ConnectionState = { state: 'connecting' | 'ok' | 'degraded' | 'signedOut' | 'offline'; message?: string; url?: string; syncing: boolean };

export type Boot = {
  client: ConnectionState; reviewer: ClientInfo['reviewer'] | null; clientName: string | null; capabilities: Capabilities;
  sources: ClientInfo['sources']; filters: { key: string; label: string; description: string }[];
  settings: Settings; views: { id: ViewId; count: number; unread: number }[]; saved: SavedView[];
};

export type SearchHit = {
  row: InboxRow;
  /** Where the text was found, when it was not in the title. */
  found?: { kind: 'code' | 'comment' | 'text'; text: string; label: string; path?: string; line?: number; side?: Side };
};
export type SearchRequest = { chips: Chip[]; text: string; pick?: { key: string; want: string } };
export type SearchResponse =
  | { kind: 'values'; values: { value: string; count: number; avatar?: Person }[] }
  | { kind: 'pulls'; hits: SearchHit[]; total: number; textUnavailable?: boolean };

export type Notice = { id: string; tone: 'info' | 'good' | 'warn' | 'bad'; title: string; text: string; pullId?: string;
  /** How a submitted review ended. The submit panel shows it too. */
  submission?: boolean;
  /** New code. An open review says so by itself, right where you read. */
  push?: boolean };

/** Pushed to the window as things happen. */
export type LiveEvent =
  | { type: 'inbox' }
  /** The search index changed, so the same search may find something else. */
  | { type: 'search' }
  | { type: 'pull'; id: string; what: 'data' | 'files' }
  | { type: 'boot' }
  | { type: 'summary'; pullId: string; base: string; revision: string; summary: Summary }
  | { type: 'notice'; notice: Notice }
  /** The next words of an answer. They belong after its first "from" characters. */
  | { type: 'answer'; pullId: string; from: number; add: string; live: Live };
