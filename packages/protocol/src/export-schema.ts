// Writes docs/protocol.schema.json, for client authors who do not use TypeScript.
import { writeFileSync } from 'node:fs';
import { z } from 'zod';
import * as contract from './schema.ts';

const { ClientNotifications, ClientRequests, HostNotifications, HostRequests, PROTOCOL_VERSION } = contract;
type Io = 'input' | 'output';
/** Shapes that appear in more than one place. */
const shared = ['Person', 'Revision', 'PullRequest', 'PullRequestUpdate', 'Thread', 'Annotation', 'Activity', 'Change', 'FileChange', 'Suggestion', 'Reference', 'SubmitResult', 'ReviewItem', 'HoverCard', 'Capabilities'] as const;
const names = z.registry<{ id: string }>();
for (const n of shared) names.add(contract[n], { id: n });
const $defs: Record<string, unknown> = {};

const json = (s: z.ZodType, io: Io) => {
  const { $schema: _, $defs: found, ...rest } = z.toJSONSchema(s, {
    io, metadata: names,
    // Both sides ignore fields they do not know, so that newer versions can add some.
    override: ({ jsonSchema }) => {
      if (jsonSchema.additionalProperties === false) delete jsonSchema.additionalProperties;
      if ((jsonSchema.format as string | undefined) === 'starts_with') delete jsonSchema.format;
      delete jsonSchema.id;
    },
  });
  // What Insight sends always has every field, so those shapes can differ from what a client may send.
  const text = JSON.stringify(io === 'output' ? { ...rest, $defs: found } : rest);
  if (io === 'input') Object.assign($defs, found);
  return JSON.parse(text) as object;
};
// "input" is what the client may send, with defaults optional. "output" is what Insight always sends in full.
const requests = (all: Record<string, { params: z.ZodType; result: z.ZodType }>, fromClient: 'params' | 'result') =>
  Object.fromEntries(Object.entries(all).map(([method, s]) => [method, {
    params: json(s.params, fromClient === 'params' ? 'input' : 'output'),
    result: json(s.result, fromClient === 'result' ? 'input' : 'output'),
  }]));
const notes = (all: Record<string, z.ZodType>, io: Io) => Object.fromEntries(Object.entries(all).map(([m, s]) => [m, json(s, io)]));

const file = new URL('../../../docs/protocol.schema.json', import.meta.url);
const messages = {
  insightToClient: { requests: requests(HostRequests, 'result'), notifications: notes(HostNotifications, 'output') },
  clientToInsight: { requests: requests(ClientRequests, 'params'), notifications: notes(ClientNotifications, 'input') },
};
writeFileSync(file, JSON.stringify({ $schema: 'https://json-schema.org/draft/2020-12/schema', title: 'Insight client contract', version: PROTOCOL_VERSION, ...messages, $defs }, null, 2) + '\n');
