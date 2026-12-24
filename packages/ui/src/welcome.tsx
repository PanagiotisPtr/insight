import { useState } from 'react';
import { Button } from './bits.tsx';
import { mac } from './engine.ts';
import { Logo } from './inbox.tsx';
import { ClientForm } from './settings.tsx';
import css from './welcome.module.css';

/** The first launch, before there is anything to show. */
export function Welcome({ onDone }: { onDone(): void }) {
  const [client, setClient] = useState(false);
  return (
    <main className={css.all}>
      <div className={css.box}>
        <Logo />
        <h1>Welcome to Insight</h1>
        <p>Insight keeps your reviews on this Mac. A client brings the pull requests in.</p>
        <section><h2>Try the demo</h2><p>Made-up pull requests, live updates and AI answers. Nothing leaves your Mac.</p><Button kind="main" autoFocus onClick={() => void mac.useDemo().then(onDone)}>Start the demo</Button></section>
        <section><h2>Connect a client</h2><p>A program on this Mac that knows your code host.</p>{client ? <ClientForm start="" onDone={onDone} /> : <Button onClick={() => setClient(true)}>Choose a client</Button>}</section>
      </div>
    </main>
  );
}
