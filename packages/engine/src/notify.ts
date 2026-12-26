import type { PullRequest } from '@insight/protocol';
import type { Notice } from './api-types.ts';
import type { Bus } from './bus.ts';
import { lastMention } from './inbox.ts';
import type { Before, Store } from './store.ts';

type News = Omit<Notice, 'id'>;

/** Decides which changes are worth telling the reviewer about. */
export function newsFrom(store: Store, before: Before): News[] {
  const me = store.me;
  if (!me) return [];
  const news: News[] = [];
  for (const [id, old] of before) {
    const pull = store.pull(id);
    const state = store.inboxState(id);
    if (!pull || !state || (state.view === null && state.mention === 0)) continue;
    const say = (tone: News['tone'], title: string, text: string) => news.push({ tone, title, text, pullId: id });
    const name = `${pull.title}`;

    if (pull.state !== 'open') {
      if (old.pull?.state === 'open' && pull.closedBy?.id !== me.id) {
        say(pull.state === 'merged' ? 'good' : 'info', pull.state === 'merged' ? 'Merged' : 'Closed', `${pull.closedBy ? `${pull.closedBy.name}: ` : ''}${name}`);
      }
      continue;
    }
    const asked = (p: PullRequest | null) => p?.reviewRequests.some((r) => r.person === me.id || (r.team !== undefined && me.teams.includes(r.team))) ?? false;
    if (asked(pull) && !asked(old.pull)) say('info', 'Review requested', `${pull.author.name}: ${name}`);

    const now = lastMention(store.threads(id), me);
    const was = lastMention(old.threads, me);
    if (now && now.id !== was?.id && (!was || now.at > was.at)) say('info', now.reply ? `${now.author} replied to you` : `${now.author} mentioned you`, now.body.slice(0, 140));

    if (old.pull && old.pull.revision !== pull.revision && old.approving) {
      say('warn', 'Your approval was taken back', `${pull.author.name} pushed new changes before you sent it: ${name}`);
    } else if (old.pull && old.pull.revision !== pull.revision && pull.reviews.some((r) => r.person.id === me.id)) {
      news.push({ tone: 'info', title: 'Changes pushed', text: `${pull.author.name}: ${name}`, pullId: id, push: true });
    }
    if (old.pull && pull.checks.failed > old.pull.checks.failed && old.pull.checks.failed === 0) say('bad', 'Checks failed', name);
  }
  return news;
}

/** Sends news to the browser. After a reconnect, many old events become one summary. */
export function announce(bus: Bus, news: News[], catchingUp: boolean) {
  if (!news.length) return;
  if (!catchingUp) {
    for (const n of news) bus.notice(n);
    return;
  }
  const pulls = new Set(news.map((n) => n.pullId)).size;
  bus.notice({ tone: 'info', title: 'You’re up to date again', text: `${pulls === 1 ? '1 pull request' : `${pulls} pull requests`} changed while you were away.` });
}
