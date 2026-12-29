import type { Context as DevvitContext, reddit as Reddit, redis as Redis } from '@devvit/web/server';
import type { T2, UiResponse } from '@devvit/web/shared';
import { Hono, type Context } from 'hono';
import { addDays, gameDay, GOAL, isDay, numbered, PER_PAGE, served, shopOn, type Board, type Info, type Result, type Row } from '../shared/days.ts';

export type Deps = {
  redis: Pick<
    typeof Redis,
    'hGet' | 'hMGet' | 'hSet' | 'hSetNX' | 'hDel' | 'hKeys' | 'hLen' | 'get' | 'set' | 'mGet' | 'del' | 'zAdd' | 'zRem' | 'zRange' | 'zRank' | 'zCard'
  >;
  reddit: Pick<typeof Reddit, 'submitCustomPost' | 'getSnoovatarUrl' | 'getUserById'>;
  context: Pick<DevvitContext, 'userId' | 'username' | 'subredditName' | 'postData'>;
  now?: () => number;
};

// Players are stored by Reddit id only. Names and snoovatars are looked up from the id and kept for a
// day at most, so they don't outlive a deleted account.
//
// Redis layout, separate for every subreddit the app is installed in:
//   player:<id>   hash    <day>:start | run | result, and streak ("<last day>:<count>")
//   times:<day>   sorted  player id -> time in milliseconds
//   profile:<id>  string  {name, avatar}, expires after a day
//   posts         hash    <day> -> post id, so the daily job never posts a day twice
//   numbers       hash    <day> -> post number: 1 for the first day posted here, then 2, 3...
const userKey = (id: string) => `player:${id}`;
const boardKey = (day: string) => `times:${day}`;
const profileKey = (id: string) => `profile:${id}`;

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

  // How many saved times are as fast as this one or faster. Redis here can't count by score, so search by rank.
  async function countUpTo(day: string, ms: number, players: number) {
    let lo = 0;
    let hi = players;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const [row] = await redis.zRange(boardKey(day), mid, mid, { by: 'rank' });
      if (row && row.score <= ms) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** `guestTime` slots a logged-out player's time into the page without storing it. */
  async function boardPage(day: string, wanted: unknown, guestTime?: number): Promise<Board> {
    const saved = await redis.zCard(boardKey(day));
    const at = guestTime === undefined ? Infinity : await countUpTo(day, Math.round(guestTime * 1000), saved);
    const guest: Row | undefined = guestTime === undefined ? undefined : { rank: at + 1, name: 'You', time: guestTime, avatar: null, you: true };
    const players = saved + (guest ? 1 : 0);
    const last = Math.max(0, Math.ceil(players / PER_PAGE) - 1);
    const page = Number.isInteger(wanted) ? Math.min(Math.max(wanted as number, 0), last) : 0;
    // Everyone the guest beats moves down one place, so the saved rows to fetch start one earlier after them.
    const first = page * PER_PAGE;
    const here = at >= first && at < first + PER_PAGE;
    const from = first - (at < first ? 1 : 0);
    const found = await redis.zRange(boardKey(day), from, from + PER_PAGE - (here ? 2 : 1), { by: 'rank' });
    const who = await profiles(found.map((r) => r.member as T2));
    const gone = found.filter((_, i) => who[i] === 'gone');
    if (gone.length) {
      // Deleted or suspended accounts leave the board. A suspended player who returns is put back by the client.
      await redis.zRem(boardKey(day), gone.map((r) => r.member));
      return boardPage(day, wanted, guestTime);
    }
    const me = player()?.id;
    const rows: Row[] = found.map((r, i) => ({
      rank: from + i + (from + i >= at ? 2 : 1),
      time: r.score / 1000,
      ...(who[i] as Profile),
      you: r.member === me,
    }));
    if (guest && here) rows.splice(at - first, 0, guest);
    return { page, players, rows, guest };
  }

  /* ---------- players ---------- */
  type Profile = Pick<Row, 'name' | 'avatar'>;
  const player = () => (context.userId && context.username ? { id: context.userId, name: context.username } : null);

  async function keepProfile(id: string, p: Profile) {
    await redis.set(profileKey(id), JSON.stringify(p), { expiration: new Date(now() + 864e5) });
    return p;
  }

  async function profiles(ids: T2[]): Promise<(Profile | 'gone')[]> {
    if (!ids.length) return [];
    const saved = await redis.mGet(ids.map(profileKey));
    return Promise.all(ids.map((id, i) => (saved[i] ? (JSON.parse(saved[i]) as Profile) : fetchProfile(id))));
  }

  async function fetchProfile(id: T2): Promise<Profile | 'gone'> {
    try {
      const user = await reddit.getUserById(id);
      if (!user) return 'gone';
      return await keepProfile(id, { name: user.username, avatar: (await user.getSnoovatarUrl()) ?? null });
    } catch (e) {
      console.error('profile lookup', e);
      return { name: '[unavailable]', avatar: null }; // not kept, so the next look tries again
    }
  }

  // A player's own visits refresh their profile, so a new snoovatar shows up straight away.
  async function myProfile({ id, name }: { id: T2; name: string }): Promise<Profile> {
    try {
      return await keepProfile(id, { name, avatar: (await reddit.getSnoovatarUrl(name)) ?? null });
    } catch (e) {
      console.error('snoovatar lookup', e);
      const old = await redis.get(profileKey(id));
      return { name, avatar: old ? (JSON.parse(old) as Profile).avatar : null };
    }
  }

  async function forgetDays(id: string, days: Iterable<string>) {
    for (const d of days) {
      await redis.zRem(boardKey(d), [id]);
      await redis.hDel(userKey(id), ['start', 'run', 'result'].map((f) => `${d}:${f}`));
    }
  }

  async function info(day: string): Promise<Info> {
    const p = player();
    const [no, mine] = await Promise.all([
      numberOf(day),
      p ? redis.hMGet(userKey(p.id), [`${day}:start`, `${day}:run`, `${day}:result`, 'streak']) : [],
    ]);
    const [start, run, saved, streak] = mine;
    const result: Result | null = saved ? JSON.parse(saved) : null;
    const [last, count] = (streak ?? '').split(':');
    const profile = p && result ? await myProfile(p) : null;
    const board = await boardPage(day, 0);
    const place = p && result ? await redis.zRank(boardKey(day), p.id) : undefined;
    return {
      day,
      no,
      testing: testing(),
      started: !!start,
      run: run ?? null,
      result,
      streak: last === day || last === addDays(day, -1) ? Number(count) : 0,
      board,
      me: profile && result && place != null ? { rank: place + 1, time: result.time, ...profile } : null,
    };
  }

  /* ---------- game ---------- */
  app.post('/api/init', async (c) => c.json(await info((await body(c)).day)));

  app.post('/api/board', async (c) => {
    const { day, page, time } = await body(c);
    const guest = !player() && typeof time === 'number' && time >= 0 && time < 36000;
    return c.json(await boardPage(day, page, guest ? time : undefined));
  });

  app.post('/api/start', async (c) => {
    const { day } = await body(c);
    const p = player();
    if (!p) return c.json({ error: 'log in first' }, 401);
    await redis.hSetNX(userKey(p.id), `${day}:start`, String(now()));
    return c.json({ ok: true });
  });

  app.post('/api/save', async (c) => {
    const { day, run } = await body(c);
    const p = player();
    if (!p) return c.json({ error: 'log in first' }, 401);
    if (typeof run !== 'string' || run.length > 8000) return c.json({ error: 'bad run' }, 400);
    const key = userKey(p.id);
    if (!(await redis.hGet(key, `${day}:result`))) await redis.hSet(key, { [`${day}:run`]: run });
    return c.json({ ok: true });
  });

  app.post('/api/finish', async (c) => {
    const { day, time, marks } = await body(c);
    const p = player();
    if (!p) return c.json({ error: 'log in first' }, 401);
    const key = userKey(p.id);
    const start = await redis.hGet(key, `${day}:start`);
    if (!plausible(time, marks, start)) return c.json({ error: 'bad score' }, 400);

    const result: Result = { time: Math.round((time as number) * 1000) / 1000, marks: marks as string };
    // Only the first finish of the day counts. A repeat reuses the stored result, so retrying
    // after a failed write still puts the player on the board.
    const first = await redis.hSetNX(key, `${day}:result`, JSON.stringify(result));
    const kept: Result = first ? result : JSON.parse((await redis.hGet(key, `${day}:result`))!);
    await redis.zAdd(boardKey(day), { member: p.id, score: Math.round(kept.time * 1000) });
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

  app.post('/api/reset', async (c) => {
    const { day, all } = await body(c);
    if (!testing()) return c.json({ error: 'test subreddits only' }, 403);
    const p = player();
    if (!p) return c.json({ ok: true });
    if (all) {
      const days = (await redis.hKeys(userKey(p.id))).map((f) => f.split(':')[0]!).filter(isDay);
      await forgetDays(p.id, new Set(days));
      await redis.del(userKey(p.id), profileKey(p.id));
    } else await forgetDays(p.id, [day]);
    return c.json({ ok: true });
  });

  /* ---------- posts ---------- */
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
