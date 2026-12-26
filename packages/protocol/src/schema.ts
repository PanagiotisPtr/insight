import { z } from 'zod';

/** The contract between Insight (the host) and a client. See docs/client-guide.md. */
export const PROTOCOL_VERSION = '1.0';

const id = z.string().min(1);
const time = z.iso.datetime({ offset: true });

export const Tone = z.enum(['good', 'bad', 'warn', 'info', 'neutral']);
export const Side = z.enum(['old', 'new']);

export const Person = z.object({
  id,
  name: z.string().min(1),
  avatar: z.string().startsWith('data:image/').optional().describe('A small image as a data: URL. Insight works offline, so it never loads one from the network.'),
});

export const ReviewRequest = z.object({
  person: id.optional().describe('Person id, when one person was asked.'),
  team: z.string().optional().describe('Team name, when a team was asked.'),
  label: z.string().optional().describe('Short reason shown in the inbox, such as "Security owner".'),
  reason: z.string().optional().describe('One sentence that explains why.'),
});

export const Revision = z.object({
  id,
  number: z.number().int().positive().describe('Counts up from 1. It keeps its number when an older revision disappears.'),
  createdAt: time,
  author: Person.optional(),
  title: z.string().default('').describe('Such as the message of the last commit.'),
});

export const PullRequest = z.object({
  id,
  repo: z.string().min(1),
  number: z.number().int(),
  title: z.string(),
  url: z.string().optional(),
  description: z.string().default('').describe('Markdown.'),
  summary: z.string().default('').describe('One to three plain sentences for the inbox preview.'),
  author: Person,
  state: z.enum(['open', 'merged', 'closed']),
  closedBy: Person.optional().describe('Who merged or closed it.'),
  sourceBranch: z.string(),
  targetBranch: z.string(),
  revision: id.describe('Changes whenever the code changes, such as the head commit id.'),
  revisions: z.array(Revision).default([]).describe('Every revision, oldest first. The last one is "revision". Leave it out if you only know the current one.'),
  createdAt: time,
  updatedAt: time,
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  reviewRequests: z.array(ReviewRequest).default([]),
  reviews: z.array(z.object({
    person: Person,
    decision: z.enum(['approve', 'requestChanges', 'comment']),
    revision: id,
    summary: z.string().default(''),
    at: time,
  })).default([]),
  approvals: z.object({ needed: z.number().int().nonnegative() }).describe('How many approvals are needed. Insight counts them itself, from the reviews on the newest revision.'),
  checks: z.object({ passed: z.number().int(), failed: z.number().int(), total: z.number().int() }),
  packages: z.array(z.string()).default([]),
  fields: z.record(z.string(), z.array(z.string())).default({}).describe('Values for the filter fields declared in initialize.'),
  details: z.array(z.object({
    label: z.string(),
    value: z.string(),
    tone: Tone.default('neutral'),
  })).default([]).describe('Rows shown in the inbox preview.'),
  walkthroughs: z.boolean().default(true).describe('False when a walkthrough cannot be generated for this pull request.'),
});

type Field<T extends z.ZodType> = T extends z.ZodDefault<infer I> ? z.ZodOptional<I & z.ZodType> : T extends z.ZodOptional<infer I> ? z.ZodOptional<z.ZodNullable<I & z.ZodType>> : z.ZodOptional<T>;
type Fields = Omit<typeof PullRequest.shape, 'id'>;
/** The same fields, all optional. Defaults go, because one would erase what Insight has for a field that was left out. */
const some = Object.fromEntries(Object.entries(PullRequest.shape).filter(([k]) => k !== 'id').map(([k, s]) => {
  const inner = s instanceof z.ZodDefault ? (s.unwrap() as z.ZodType).optional() : s instanceof z.ZodOptional ? (s.unwrap() as z.ZodType).nullable().optional() : (s as z.ZodType).optional();
  return [k, s.description ? inner.describe(s.description) : inner];
})) as { [K in keyof Fields]: Field<Fields[K]> };
export const PullRequestUpdate = z.object({ id, ...some });

export const Suggestion = z.object({
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  text: z.string().describe('Replaces the lines startLine to endLine of the new file.'),
});

export const Thread = z.object({
  id,
  pullRequest: id,
  path: z.string().nullable().describe('Null for a comment on the whole pull request.'),
  side: Side.default('new'),
  line: z.number().int().positive().nullable().describe('Line in the current revision. Null for a comment on the file, or when the line is gone.'),
  places: z.array(z.object({
    revision: id,
    path: z.string().optional().describe('Only when the file had another name then.'),
    side: Side.default('new'),
    line: z.number().int().positive().nullable().describe('Null for a comment on the file, or when the line was not there.'),
  })).optional().describe('Where it was on earlier revisions. The oldest is the one it was written on. Insight shows it there when someone looks at that revision.'),
  resolved: z.boolean().default(false),
  resolvedAt: time.optional().describe('When it was resolved, so that an earlier revision can show whether it was open then.'),
  comments: z.array(z.object({
    id,
    author: Person,
    body: z.string(),
    createdAt: time,
    parentId: id.optional().describe('The comment this one replies to.'),
    suggestion: Suggestion.optional(),
  })).min(1),
});

export const Annotation = z.object({
  id,
  path: z.string(),
  side: Side.default('new'),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  startColumn: z.number().int().positive().optional(),
  endColumn: z.number().int().positive().optional().describe('Exclusive.'),
  tone: Tone.default('neutral'),
  title: z.string(),
  body: z.string().describe('Markdown.'),
  suggestion: Suggestion.optional(),
});

export const Activity = z.object({
  id,
  pullRequest: id,
  actor: Person.optional(),
  title: z.string(),
  text: z.string().default(''),
  at: time,
  path: z.string().optional(),
  line: z.number().int().positive().optional(),
});

export const Change = z.discriminatedUnion('type', [
  z.object({ type: z.literal('pullRequest.set'), pullRequest: PullRequest }),
  z.object({ type: z.literal('pullRequest.update'), pullRequest: PullRequestUpdate })
    .describe('Changes only the fields that are there. A list replaces the whole list. Null clears "url" or "closedBy".'),
  z.object({ type: z.literal('pullRequest.remove'), id }),
  z.object({ type: z.literal('thread.set'), thread: Thread }),
  z.object({ type: z.literal('thread.remove'), id }),
  z.object({
    type: z.literal('annotations.set'),
    pullRequest: id,
    revision: id,
    source: id.describe('Id of a source declared in initialize.'),
    items: z.array(Annotation),
  }).describe('Replaces every annotation from this source on this pull request.'),
  z.object({ type: z.literal('walkthrough.set'), pullRequest: id, revision: id, markdown: z.string() }),
  z.object({ type: z.literal('activity.add'), activity: Activity }),
]);

export const FileChange = z.object({
  path: z.string(),
  previousPath: z.string().optional(),
  status: z.enum(['added', 'modified', 'deleted', 'renamed']),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  patch: z.string().nullable().describe('Unified diff hunks, starting at the first @@ line. Null for a binary or oversized file.'),
});

const Comment = z.object({
  id,
  type: z.literal('comment'),
  path: z.string(),
  side: Side,
  line: z.number().int().positive().nullable().describe('Null comments on the file.'),
  body: z.string(),
  suggestion: Suggestion.optional(),
});
const Reply = z.object({ id, type: z.literal('reply'), threadId: id, parentId: id, body: z.string() });
const Resolve = z.object({ id, type: z.literal('resolve'), threadId: id, resolved: z.boolean() });
export const ReviewItem = z.discriminatedUnion('type', [Comment, Reply, Resolve]);

export const SubmitResult = z.object({
  status: z.enum(['accepted', 'partial', 'rejected']),
  message: z.string().optional().describe('Shown to the reviewer when something failed.'),
  decisionPosted: z.boolean().default(true).describe('For partial: whether the decision and summary were posted.'),
  failed: z.array(z.object({ id, reason: z.string() })).default([]).describe('For partial: items that were not posted.'),
  changes: z.array(Change).default([]).describe('The resulting threads and pull request, applied together with the result.'),
});

export const Reference = z.object({ path: z.string(), line: z.number().int().positive(), endLine: z.number().int().positive().optional() });

const Context = z.object({
  pullRequest: id,
  revision: id,
  path: z.string().optional(),
  side: Side.optional(),
  line: z.number().int().positive().optional(),
  quote: z.string().optional().describe('The comment or annotation the question is about.'),
});

export const HoverCard = z.object({
  title: z.string().optional().describe('Shown as code.'),
  body: z.string().default('').describe('Markdown.'),
  rows: z.array(z.object({
    label: z.string(),
    value: z.string().default(''),
    source: id.optional().describe('Source id, so the reviewer can switch it off.'),
    target: Reference.optional().describe('Makes the label a link to this code.'),
  })).default([]),
});

export const Capabilities = z.object({
  ai: z.boolean().default(false),
  walkthroughGenerate: z.boolean().default(false),
  hover: z.boolean().default(false),
  fileContent: z.boolean().default(false),
  requestChanges: z.boolean().default(false),
  resolveThreads: z.boolean().default(false),
  compareRevisions: z.boolean().default(false),
  revisionSummary: z.boolean().default(false),
  refresh: z.boolean().default(false),
});

/** Requests Insight sends to the client. */
export const HostRequests = {
  'initialize': {
    params: z.object({ protocolVersion: z.string(), insightVersion: z.string() }),
    result: z.object({
      protocolVersion: z.string(),
      client: z.object({ name: z.string(), version: z.string() }),
      reviewer: Person.extend({ teams: z.array(z.string()).default([]) }),
      capabilities: Capabilities.prefault({}),
      sources: z.array(z.object({ id, name: z.string(), description: z.string().default('') })).default([]),
      fields: z.array(z.object({
        key: z.string().regex(/^[a-z][a-z0-9-]*$/),
        label: z.string(),
        description: z.string().default(''),
      })).default([]),
    }),
  },
  'sync/start': {
    params: z.object({ cursor: z.string().nullable() }),
    result: z.object({ mode: z.enum(['resume', 'snapshot']) }),
  },
  'revision/files': {
    params: z.object({
      pullRequest: id, revision: id, page: z.string().nullable(),
      base: id.optional().describe('An earlier or later revision. Then the answer is what the author changed from "base" to "revision".'),
    }),
    result: z.object({ files: z.array(FileChange), nextPage: z.string().nullable().default(null) }),
  },
  'pullRequest/refresh': {
    params: z.object({ pullRequest: id }),
    result: z.object({ changes: z.array(Change).default([]).describe('What you know about it now. Insight keeps what it has for everything you leave out.') }),
  },
  'file/content': {
    params: z.object({ pullRequest: id, revision: id, path: z.string(), side: Side }),
    result: z.object({ content: z.string() }),
  },
  'review/submit': {
    params: z.object({
      submissionId: id,
      pullRequest: id,
      revision: id,
      decision: z.enum(['approve', 'requestChanges', 'comment']),
      summary: z.string(),
      items: z.array(ReviewItem),
    }),
    result: SubmitResult,
  },
  'review/status': {
    params: z.object({ submissionId: id }),
    result: z.object({
      state: z.enum(['unknown', 'pending', 'finished']),
      result: SubmitResult.optional().describe('Required when finished.'),
    }),
  },
  'ai/send': {
    params: z.object({
      conversationId: id,
      messages: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string() })).min(1),
      context: Context,
      progressToken: id,
    }),
    result: z.object({ text: z.string(), references: z.array(Reference).default([]) }),
  },
  'walkthrough/generate': {
    params: z.object({ pullRequest: id, revision: id, progressToken: id }),
    result: z.object({ markdown: z.string() }),
  },
  'revisions/summarize': {
    params: z.object({ pullRequest: id, from: id, to: id, progressToken: id }),
    result: z.object({ markdown: z.string() }),
  },
  'hover/get': {
    params: z.object({
      pullRequest: id, revision: id, path: z.string(), side: Side,
      line: z.number().int().positive(), column: z.number().int().positive(),
      text: z.string().describe('The word under the pointer.'),
    }),
    result: HoverCard.nullable(),
  },
  'shutdown': { params: z.object({}), result: z.null() },
} as const;

/** Requests the client sends to Insight. */
export const ClientRequests = {
  'sync/push': {
    params: z.object({
      cursor: z.string().min(1),
      changes: z.array(Change),
      snapshotComplete: z.boolean().default(false).describe('Set on the last push of a snapshot. Insight then drops what the snapshot did not contain.'),
    }),
    result: z.null(),
  },
} as const;

/** Notifications have no answer. */
export const HostNotifications = {
  '$/cancelRequest': z.object({ id: z.union([z.string(), z.number()]) }),
} as const;

export const ClientNotifications = {
  'client/status': z.object({
    state: z.enum(['ok', 'degraded', 'signedOut']),
    message: z.string().optional(),
    url: z.string().optional(),
  }),
  '$/progress': z.object({
    token: id,
    kind: z.enum(['status', 'text']).describe('"status": what you are doing now. It replaces the status before it. "text": the next piece of the answer.'),
    text: z.string().describe('A status such as "Reading retry.ts", or empty for just "Thinking". Or only the new words of the answer, never the words before them again.'),
  }),
} as const;

export type Tone = z.infer<typeof Tone>;
export type Side = z.infer<typeof Side>;
export type Person = z.infer<typeof Person>;
export type Revision = z.infer<typeof Revision>;
export type PullRequest = z.infer<typeof PullRequest>;
export type PullRequestUpdate = z.infer<typeof PullRequestUpdate>;
export type Thread = z.infer<typeof Thread>;
export type Annotation = z.infer<typeof Annotation>;
export type Activity = z.infer<typeof Activity>;
export type Suggestion = z.infer<typeof Suggestion>;
export type Change = z.infer<typeof Change>;
export type ChangeInput = z.input<typeof Change>;
export type FileChange = z.infer<typeof FileChange>;
export type ReviewItem = z.infer<typeof ReviewItem>;
export type SubmitResult = z.infer<typeof SubmitResult>;
export type Reference = z.infer<typeof Reference>;
export type HoverCard = z.infer<typeof HoverCard>;
export type Capabilities = z.infer<typeof Capabilities>;

export type HostMethod = keyof typeof HostRequests;
export type HostParams<M extends HostMethod> = z.infer<(typeof HostRequests)[M]['params']>;
export type HostResult<M extends HostMethod> = z.infer<(typeof HostRequests)[M]['result']>;
export type HostResultInput<M extends HostMethod> = z.input<(typeof HostRequests)[M]['result']>;
export type ClientInfo = HostResult<'initialize'>;
export type PushParams = z.infer<(typeof ClientRequests)['sync/push']['params']>;
export type PushInput = z.input<(typeof ClientRequests)['sync/push']['params']>;
export type ClientStatus = z.infer<(typeof ClientNotifications)['client/status']>;
