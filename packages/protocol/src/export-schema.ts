// Writes docs/protocol.schema.json, for client authors who do not use TypeScript.
import { writeFileSync } from 'node:fs';
import { z } from 'zod';
import { ClientNotifications, ClientRequests, HostNotifications, HostRequests, PROTOCOL_VERSION } from './schema.ts';

type Io = 'input' | 'output';
const json = (s: z.ZodType, io: Io) => {
  const { $schema: _, ...rest } = z.toJSONSchema(s, {
    io,
    // Both sides ignore fields they do not know, so that newer versions can add some.
    override: ({ jsonSchema }) => { if (jsonSchema.additionalProperties === false) delete jsonSchema.additionalProperties; },
  });
  return rest;
};
// "input" is what the client may send, with defaults optional. "output" is what Insight always sends in full.
const requests = (all: Record<string, { params: z.ZodType; result: z.ZodType }>, fromClient: 'params' | 'result') =>
  Object.fromEntries(Object.entries(all).map(([method, s]) => [method, {
    params: json(s.params, fromClient === 'params' ? 'input' : 'output'),
    result: json(s.result, fromClient === 'result' ? 'input' : 'output'),
  }]));
const notes = (all: Record<string, z.ZodType>, io: Io) => Object.fromEntries(Object.entries(all).map(([m, s]) => [m, json(s, io)]));

const file = new URL('../../../docs/protocol.schema.json', import.meta.url);
writeFileSync(file, JSON.stringify({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'Insight client contract',
  version: PROTOCOL_VERSION,
  insightToClient: { requests: requests(HostRequests, 'result'), notifications: notes(HostNotifications, 'output') },
  clientToInsight: { requests: requests(ClientRequests, 'params'), notifications: notes(ClientNotifications, 'input') },
}, null, 2) + '\n');
