import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakes } from '../../dev/fakes.ts';
import { addDays, gameDay, isDay, shopOn, tally } from '../shared/days.ts';
import { createApp } from './app.ts';

const GOOD = { time: 90, marks: 'gggyggrgg' };

function setup(subredditName = 'pourdecisions') {
  const f = fakes();
  const clock = { now: Date.parse('2026-12-28T12:00:00Z') }; // a Monday
  const context: any = { username: 'ana', subredditName, postId: 't3_1', postData: { day: '2026-12-28' } };
  const app = createApp({ ...f, context, now: () => clock.now });
  const call = async (path: string, body: object = {}) => {
    const res = await app.request(path, { method: 'POST', body: JSON.stringify(body) });
    return { status: res.status, data: (await res.json()) as any };
  };
  const play = async (user: string, score: object = GOOD) => {
    context.username = user;
    await call('/api/start');
    clock.now += 100_000;
    return call('/api/finish', score);
  };
  return { ...f, clock, context, call, play };
}

test('days: weekday shop and the 05:00 UTC changeover', () => {
  assert.equal(shopOn('2026-12-28').name, 'Coffee Shop');
  assert.equal(gameDay(Date.parse('2026-12-28T04:59:00Z')), '2026-12-27');
  assert.equal(gameDay(Date.parse('2026-12-28T05:00:00Z')), '2026-12-28');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(isDay('2026-02-30'), false);
  assert.equal(isDay('garbage'), false);
  assert.equal(tally('ggyrx'), '3 drinks, 1 dump, 1 walkout');
});

test('one scored try: the first finish stands', async () => {
  const s = setup();
  assert.equal((await s.play('ana')).data.result.time, 90);
  const again = await s.play('ana', { ...GOOD, time: 40 });
  assert.equal(again.data.result.time, 90);
  assert.equal(again.data.players, 1);
});

test('leaderboard ranks fastest first and marks the player', async () => {
  const s = setup();
  await s.play('ana', { ...GOOD, time: 90 });
  await s.play('ben', { ...GOOD, time: 70.25 });
  const { data } = await s.play('cat', { ...GOOD, time: 80 });
  assert.deepEqual(data.top.map((r: any) => [r.rank, r.name, r.time]), [[1, 'ben', 70.25], [2, 'cat', 80], [3, 'ana', 90]]);
  assert.equal(data.me.rank, 2);
});

test('a failed leaderboard write is repaired by a retry', async () => {
  const s = setup();
  const zAdd = s.redis.zAdd;
  s.redis.zAdd = async () => { throw new Error('storage full'); };
  assert.equal((await s.play('ana')).status, 500);
  assert.equal((await s.call('/api/init')).data.me, null);
  s.redis.zAdd = zAdd;
  const { data } = await s.call('/api/finish', GOOD);
  assert.deepEqual([data.me.rank, data.players, data.streak], [1, 1, 1]);
  assert.equal((await s.call('/api/finish', GOOD)).data.streak, 1);
});

test('impossible scores are refused', async () => {
  for (const bad of [{ time: 5 }, { time: -1 }, { time: 'x' }, { time: 5000 }, { marks: 'ggg' }, { marks: '<b>' }, { marks: '' }]) {
    assert.equal((await setup().play('ana', { ...GOOD, ...bad })).status, 400, JSON.stringify(bad));
  }
});

test('a run is saved, handed back, and dropped once finished', async () => {
  const s = setup();
  await s.call('/api/start');
  await s.call('/api/save', { run: '{"time":12}' });
  assert.equal((await s.call('/api/init')).data.run, '{"time":12}');
  assert.equal((await s.call('/api/save', { run: 'x'.repeat(9000) })).status, 400);
  assert.equal((await s.play('ana')).data.run, null);
  await s.call('/api/save', { run: '{"time":1}' });
  assert.equal((await s.call('/api/init')).data.run, null);
});

test('streaks grow daily, break after a miss, and ignore old posts', async () => {
  const s = setup();
  const on = async (day: string) => {
    s.context.postData.day = day;
    return (await s.play('ana')).data.streak;
  };
  assert.equal(await on('2026-12-28'), 1);
  assert.equal(await on('2026-12-27'), 0); // yesterday's post, played late
  s.clock.now += 864e5;
  assert.equal(await on('2026-12-29'), 2);
  s.clock.now += 2 * 864e5;
  assert.equal(await on('2026-12-31'), 1);
});

test('logged-out players can look but not save', async () => {
  const s = setup();
  s.context.username = undefined;
  assert.equal((await s.call('/api/init')).status, 200);
  for (const p of ['start', 'save', 'finish', 'comment']) assert.equal((await s.call(`/api/${p}`, GOOD)).status, 401);
});

test('changing the day and resetting work only in a test subreddit', async () => {
  const live = setup();
  assert.equal((await live.call('/api/init', { day: '2026-12-30' })).data.day, '2026-12-28');
  assert.equal((await live.call('/api/reset', { all: true })).status, 403);
  const dev = setup('pourdecisions_dev');
  assert.equal((await dev.call('/api/init', { day: '2026-12-30' })).data.day, '2026-12-30');
  await dev.play('ana');
  await dev.call('/api/reset', { all: true });
  const { data } = await dev.call('/api/init');
  assert.deepEqual([data.result, data.players, data.streak], [null, 0, 0]);
});

test('score comment: posted once, as the player, under the pinned comment', async () => {
  const s = setup();
  assert.equal((await s.call('/api/comment')).status, 400);
  await s.call('/internal/cron/daily');
  s.context.postId = 't3_1';
  await s.play('ana');
  await s.call('/api/comment');
  await s.call('/api/comment');
  assert.equal(s.comments.length, 2);
  assert.deepEqual([s.comments[0].runAs, s.comments[0].sticky, s.comments[0].replyTo], ['APP', true, 't3_1']);
  assert.deepEqual([s.comments[1].runAs, s.comments[1].replyTo], ['USER', 't1_1']);
  assert.match(s.comments[1].text, /Pour Decisions #1 · Coffee Shop\n\n\$100 in 1:30 · 8 drinks, 1 dump/);
});

test('daily job posts each day once and can retry after a failure', async () => {
  const s = setup();
  const submit = s.reddit.submitCustomPost;
  s.reddit.submitCustomPost = async () => { throw new Error('reddit is down'); };
  assert.equal((await s.call('/internal/cron/daily')).status, 500);
  s.reddit.submitCustomPost = submit;
  await s.call('/internal/cron/daily');
  await s.call('/internal/on/install');
  assert.equal(s.posts.length, 1);
  assert.equal(s.posts[0].title, 'Pour Decisions #1: Coffee Shop');
  assert.deepEqual(s.posts[0].postData, { day: '2026-12-28', no: 1 });
});

test('posts are numbered in the order their days are posted', async () => {
  const s = setup();
  assert.equal((await s.call('/api/init')).data.no, null);
  await s.call('/internal/on/install');
  await s.call('/internal/menu/post'); // same day again: same number
  s.clock.now += 3 * 864e5; // days without a post leave no gap
  const submit = s.reddit.submitCustomPost;
  s.reddit.submitCustomPost = async () => { throw new Error('reddit is down'); };
  await s.call('/internal/cron/daily'); // a failed post doesn't use one up
  s.reddit.submitCustomPost = submit;
  await s.call('/internal/cron/daily');
  assert.deepEqual(s.posts.map((p) => p.postData.no), [1, 1, 2]);
  assert.equal((await s.call('/api/init')).data.no, 1);
  s.context.postData = s.posts[2].postData;
  assert.equal((await s.call('/api/init')).data.no, 2);
});
