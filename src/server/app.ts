import type { Context as DevvitContext, reddit as Reddit, redis as Redis } from '@devvit/web/server';
import type { UiResponse } from '@devvit/web/shared';
import { Hono, type Context } from 'hono';
import { addDays, gameDay, GOAL, isDay, numbered, scoreText, served, shopOn, type Info, type Result } from '../shared/days.ts';

export type Deps = {
  redis: Pick<
    typeof Redis,
    'hGet' | 'hMGet' | 'hSet' | 'hSetNX' | 'hDel' | 'hKeys' | 'hLen' | 'del' | 'zAdd' | 'zRem' | 'zRange' | 'zRank' | 'zCard'
  >;
  reddit: Pick<typeof Reddit, 'submitCustomPost' | 'submitComment'>;
  context: Pick<DevvitContext, 'username' | 'subredditName' | 'postId' | 'postData'>;
  now?: () => number;
};

// Redis layout, separate for every subreddit the app is installed in:
//   u:<username>  hash    <day>:start | run | result | comment, and streak ("<last day>:<count>")
//   board:<day>   sorted  username -> time in milliseconds
//   posts         hash    <day> -> post id, so the daily job never posts a day twice
//   numbers       hash    <day> -> post number: 1 for the first day posted here, then 2, 3...
//   prompts       hash    <post id> -> pinned comment that score comments reply to
const userKey = (name: string) => `u:${name}`;
const boardKey = (day: string) => `board:${day}`;

export function createApp({ redis, reddit, context, now = Date.now }: Deps) {
  const app = new Hono();

  // Playtest subreddits are named <app>_dev. Only there may a player change the date or reset.
  const testing = () => /_dev$/i.test(context.subredditName);
  const today = () => gameDay(now());
  const posted = () => (isDay(context.postData?.day) ? (context.postData.day as string) : today());

  async function body(c: Context) {
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    return { ...b, day: testing() && isDay(b.day) ? b.day : posted() } as Record<string, unknown> & { day: string };
  }

  const numberOf = async (day: string) => Number(await redis.hGet('numbers', day)) || null;

  async function info(day: string): Promise<Info> {
    const name = context.username;
    const [no, top, players, mine, place] = await Promise.all([
      numberOf(day),
      redis.zRange(boardKey(day), 0, 9, { by: 'rank' }),
      redis.zCard(boardKey(day)),
      name ? redis.hMGet(userKey(name), [`${day}:start`, `${day}:run`, `${day}:result`, `${day}:comment`, 'streak']) : [],
      name ? redis.zRank(boardKey(day), name) : undefined,
    ]);
    const [start, run, saved, comment, streak] = mine;
    const result: Result | null = saved ? JSON.parse(saved) : null;
    const [last, count] = (streak ?? '').split(':');
    return {
      day,
      no,
      testing: testing(),
      started: !!start,
      run: run ?? null,
      result,
      commented: !!comment,
      streak: last === day || last === addDays(day, -1) ? Number(count) : 0,
      players,
      top: top.map((r, i) => ({ rank: i + 1, name: r.member, time: r.score / 1000 })),
      me: name && result && place != null ? { rank: place + 1, name, time: result.time } : null,
    };
  }

  /* ---------- game ---------- */
  app.post('/api/init', async (c) => c.json(await info((await body(c)).day)));

  app.post('/api/start', async (c) => {
    const { day } = await body(c);
    if (!context.username) return c.json({ error: 'log in first' }, 401);
    await redis.hSetNX(userKey(context.username), `${day}:start`, String(now()));
    return c.json({ ok: true });
  });

  app.post('/api/save', async (c) => {
    const { day, run } = await body(c);
    if (!context.username) return c.json({ error: 'log in first' }, 401);
    if (typeof run !== 'string' || run.length > 8000) return c.json({ error: 'bad run' }, 400);
    const key = userKey(context.username);
    if (!(await redis.hGet(key, `${day}:result`))) await redis.hSet(key, { [`${day}:run`]: run });
    return c.json({ ok: true });
  });

  app.post('/api/finish', async (c) => {
    const { day, time, marks } = await body(c);
    const name = context.username;
    if (!name) return c.json({ error: 'log in first' }, 401);
    const key = userKey(name);
    const start = await redis.hGet(key, `${day}:start`);
    if (!plausible(time, marks, start)) return c.json({ error: 'bad score' }, 400);

    const result: Result = { time: Math.round((time as number) * 1000) / 1000, marks: marks as string };
    // Only the first finish of the day counts. A repeat reuses the stored result, so retrying
    // after a failed write still puts the player on the board.
    const first = await redis.hSetNX(key, `${day}:result`, JSON.stringify(result));
    const kept: Result = first ? result : JSON.parse((await redis.hGet(key, `${day}:result`))!);
    await redis.zAdd(boardKey(day), { member: name, score: Math.round(kept.time * 1000) });
    await redis.hDel(key, [`${day}:run`]);
    await bumpStreak(key, day);
    return c.json(await info(day));
  });

  // The browser reports its own time, so this only stops impossible scores, not careful cheating.
  function plausible(time: unknown, marks: unknown, start: string | undefined) {
    if (typeof time !== 'number' || !(time >= 0 && time < 36000)) return false;
    if (typeof marks !== 'string' || !/^[gyorx]{1,400}$/.test(marks)) return false;
    if (testing()) return true;
    if (start && now() - Number(start) < (time - 5) * 1000) return false; // claims more play than has passed
    const drinks = served(marks);
    return drinks * 17 >= GOAL && time >= drinks * 1.7; // best drink pays $17; pouring and serving take 1.75s
  }

  async function bumpStreak(key: string, day: string) {
    if (day !== today() && !testing()) return; // catching up on an old post doesn't build a streak
    const [last, count] = ((await redis.hGet(key, 'streak')) ?? '').split(':');
    if (last === day) return;
    await redis.hSet(key, { streak: `${day}:${last === addDays(day, -1) ? Number(count) + 1 : 1}` });
  }

  app.post('/api/comment', async (c) => {
    const { day } = await body(c);
    const { username, postId } = context;
    if (!username || !postId) return c.json({ error: 'log in first' }, 401);
    const key = userKey(username);
    const saved = await redis.hGet(key, `${day}:result`);
    if (!saved) return c.json({ error: 'no score yet' }, 400);
    if (!(await redis.hSetNX(key, `${day}:comment`, '1'))) return c.json({ ok: true });
    try {
      await reddit.submitComment({ id: await promptFor(postId), text: scoreText(day, await numberOf(day), JSON.parse(saved)), runAs: 'USER' });
    } catch (e) {
      await redis.hDel(key, [`${day}:comment`]);
      throw e;
    }
    return c.json({ ok: true });
  });

  app.post('/api/reset', async (c) => {
    const { day, all } = await body(c);
    if (!testing()) return c.json({ error: 'test subreddits only' }, 403);
    const name = context.username;
    if (!name) return c.json({ ok: true });
    const key = userKey(name);
    const days = all ? new Set((await redis.hKeys(key)).map((f) => f.split(':')[0]!).filter(isDay)) : [day];
    for (const d of days) {
      await redis.zRem(boardKey(d), [name]);
      await redis.hDel(key, ['start', 'run', 'result', 'comment'].map((f) => `${d}:${f}`));
    }
    if (all) await redis.del(key);
    return c.json({ ok: true });
  });

  /* ---------- posts ---------- */
  type T1 = `t1_${string}`;
  type T3 = `t3_${string}`;

  // Reddit's rules: score comments must reply to one pinned comment, not fill the thread.
  async function promptFor(postId: T3): Promise<T1> {
    const known = await redis.hGet('prompts', postId);
    if (known) return known as T1;
    const comment = await reddit.submitComment({ id: postId, text: 'Post your time here once the shop is closed.', runAs: 'APP' });
    await redis.hSet('prompts', { [postId]: comment.id });
    await comment.distinguish(true);
    return comment.id;
  }

  async function postShop(day: string) {
    const shop = shopOn(day);
    // Counts days posted, not days passed. Posting a day again reuses its number.
    const no = (await numberOf(day)) ?? (await redis.hLen('numbers')) + 1;
    const post = await reddit.submitCustomPost({
      subredditName: context.subredditName,
      title: `${numbered('Pour Decisions', no)}: ${shop.name}`,
      entry: 'default',
      postData: { day, no },
      styles: { backgroundColor: `${shop.wall}FF`, backgroundColorDark: `${shop.wall}FF` },
      textFallback: { text: `Today's shop is the ${shop.name}. Open this post on new Reddit or in the app to race to $${GOAL}.` },
    });
    await redis.hSet('posts', { [day]: post.id });
    await redis.hSet('numbers', { [day]: String(no) });
    // The post matters more than its pinned comment, which /api/comment can still create later.
    await promptFor(post.id).catch((e) => console.error('pinned comment failed', e));
    return post;
  }

  // The nightly job and the install trigger may both run, or run twice: one post per day.
  async function postOnce() {
    const day = today();
    if (!(await redis.hSetNX('posts', day, 'posting'))) return;
    try {
      await postShop(day);
    } catch (e) {
      await redis.hDel('posts', [day]);
      throw e;
    }
  }
  app.post('/internal/cron/daily', async (c) => (await postOnce(), c.json({ status: 'ok' })));
  app.post('/internal/on/install', async (c) => (await postOnce(), c.json({ status: 'ok' })));
  app.post('/internal/menu/post', async (c) => {
    const post = await postShop(today());
    return c.json<UiResponse>({ navigateTo: post, showToast: "Posted today's shop" });
  });

  app.onError((e, c) => {
    console.error(c.req.path, e);
    return c.json({ error: 'server error' }, 500);
  });
  return app;
}
