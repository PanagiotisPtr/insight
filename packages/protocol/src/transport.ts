import type { Readable, Writable } from 'node:stream';

export interface Transport {
  send(text: string): void;
  close(): void;
  onMessage: (text: string) => void;
  onClose: () => void;
}

/** One JSON message per line. JSON never contains a raw line break, so no other framing is needed. */
export function streamTransport(input: Readable, output: Writable): Transport {
  let parts: string[] = [];
  const t: Transport = {
    send: (text) => void output.write(text + '\n'),
    close: () => void output.end(),
    onMessage: () => {},
    onClose: () => {},
  };
  input.setEncoding('utf8');
  input.on('data', (chunk: string) => {
    let from = 0;
    for (let at = chunk.indexOf('\n'); at >= 0; at = chunk.indexOf('\n', from)) {
      parts.push(chunk.slice(from, at));
      const line = parts.join('').trim();
      parts = [];
      from = at + 1;
      if (line) t.onMessage(line);
    }
    if (from < chunk.length) parts.push(chunk.slice(from));
  });
  input.on('close', () => t.onClose());
  input.on('end', () => t.onClose());
  output.on('error', () => t.onClose());
  return t;
}
