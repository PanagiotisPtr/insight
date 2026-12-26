# Insight

Code review as an app for the Mac: what needs you, what waits for its author, and what is merged. Everything is stored on the Mac, and Insight itself never opens an internet connection.

Pull requests come from a **client**, a separate program on the same Mac that knows your code host. Insight starts it and talks to it over standard input and output. A demo client with made-up pull requests is included.

## Try it

You need a Mac with Apple silicon, Node 24 and pnpm. The first build downloads Meilisearch, which does the text search, and checks its checksum.

```bash
pnpm install
```

```bash
pnpm package
```

```bash
open dist/Insight.app
```

Choose **Start the demo**. **Demo > Demo Controls** (⇧⌘D) plays the outside world: new commits, failed checks, a review that is refused, a client that crashes.

The app is signed for the Mac that built it, not with an Apple Developer certificate. On another Mac, macOS will refuse to open it at first.

## Keys

| | |
| --- | --- |
| ⌘J | Search, or type `@` to filter. ⌘Enter applies the search to the dashboard |
| ⌘← | Back, one level up |
| ⌘1, ⌘2, ⌘3 | Needs your review, Waiting for author, Merged |
| ↑, ↓, Enter | Move through the table, open |
| ⌘P, ⌘F | Open a file by name, find in all files |
| ], [, v | Next file, previous file, viewed |
| c | Comment on the line |

**Settings > Shortcuts** lists them all.

## Connect your own client

[docs/client-guide.md](docs/client-guide.md) explains the contract, and [examples/python-client](examples/python-client/client.py) is a complete client in one file. Check yours with:

```bash
pnpm conformance -- python3 examples/python-client/client.py
```

Then pick it in **Settings > Client**.

## Where things are

| | |
| --- | --- |
| `packages/mac` | The Electron app: window, menus, notifications |
| `packages/ui` | Every screen, in React |
| `packages/engine` | Storage, sync, the rules of the dashboard, search, submitting. Runs in its own process |
| `packages/protocol` | The contract with clients |
| `packages/client-sdk` | Helps to write a client in TypeScript |
| `packages/mock-client` | The demo client |
| `packages/conformance` | Checks a client against the contract |
| `e2e` | Tests that use the real app |

Your data is in `~/Library/Application Support/Insight`. SQLite holds everything, and the search index can always be rebuilt from it.

## Work on it

| | |
| --- | --- |
| `pnpm demo` | Runs the app from source with the demo |
| `pnpm check`, `pnpm test` | Types, and tests of the engine, contract and clients |
| `pnpm build && pnpm e2e` | Tests that drive the app |
| `pnpm package && pnpm speed` | Measures every speed budget |
| `pnpm demo:check` | Goes through the ten demo steps in the packaged app and takes pictures |

What Insight should do, and how fast: [docs/plan.md](docs/plan.md). What was checked, and how: [docs/acceptance.md](docs/acceptance.md).
