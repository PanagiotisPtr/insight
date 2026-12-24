import type { Activity, Annotation, Capabilities, ClientInfo, Person, PullRequest, Reference, Side, Suggestion, Thread, Tone } from '@insight/protocol';

export type { Activity, Annotation, Capabilities, HoverCard, Person, PullRequest, Reference, Side, Suggestion, Thread, Tone } from '@insight/protocol';

export type ViewId = 'review' | 'mentions' | 'waiting' | 'done';
export type Chip = { key: string; value: string };
export type Filter = { chips: Chip[]; text: string };
export type SavedView = { id: string; name: string; icon: string; filter: Filter; count: number; unread: number };
export type WalkthroughState = 'ready' | 'none' | 'busy' | 'unsupported';

export type InboxRow = {
  id: string; repo: string; number: number; title: string; author: Person;
  reason: string; snippet: string; unread: boolean; view: ViewId | null;
  additions: number; deletions: number; updatedAt: string;
  approvals: PullRequest['approvals']; checks: PullRequest['checks']; walkthrough: WalkthroughState;
};

export type InboxPage = { rows: InboxRow[]; total: number; unread: number };

export type FileInfo = {
  path: string; previousPath?: string; status: 'added' | 'modified' | 'deleted' | 'renamed';
  additions: number; deletions: number; viewed: boolean; hasPatch: boolean;
};

export type Preview = {
  row: InboxRow; summary: string; details: { label: string; value: string; tone: Tone }[];
  files: { path: string; additions: number; deletions: number }[]; fileCount: number;
};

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
  state: 'done' | 'streaming' | 'stopped' | 'failed'; createdAt: number;
};

export type SourceAnnotation = Annotation & { source: string; revision: string; stale: boolean };

export type Submission = { id: string; state: 'sending' | 'unknown' | 'accepted' | 'partial' | 'rejected'; message: string | null };

export type PullDetail = {
  pull: PullRequest; row: InboxRow; files: FileInfo[] | null; walkthrough: { markdown: string; stale: boolean } | null;
  threads: Thread[]; annotations: SourceAnnotation[]; activity: Activity[];
  drafts: Draft[]; review: { approving: boolean; decision: 'comment' | 'requestChanges'; summary: string };
  submission: Submission | null; messages: ChatMessage[]; done: boolean;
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
  submission?: boolean };

/** Pushed to the window as things happen. */
export type LiveEvent =
  | { type: 'inbox' }
  /** The search index changed, so the same search may find something else. */
  | { type: 'search' }
  | { type: 'pull'; id: string; what: 'data' | 'files' }
  | { type: 'boot' }
  | { type: 'notice'; notice: Notice }
  | { type: 'chat'; pullId: string; messageId: string; text: string };
