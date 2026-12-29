// Plays the real client and server on this machine, with Redis and Reddit faked in memory.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { getRequestListener } from '@hono/node-server';
import { build } from 'esbuild';
import { createApp } from '../src/server/app.ts';
import { gameDay } from '../src/shared/days.ts';
import { fakes } from './fakes.ts';

const root = new URL('../', import.meta.url);
const port = Number(process.env.PORT ?? 7474);
const { redis, reddit } = fakes();
const rivals: Record<string, number> = { espresso_emma: 71_300, latte_larry: 88_900, boba_fett_fan: 104_200, mocha_mo: 131_700, decaf_dan: 162_400, tea_total: 201_000 };
for (let i = 1; i <= 17; i++) rivals[`regular_${i}`] = 205_000 + i * 7_300; // enough for several leaderboard pages
for (const [member, score] of Object.entries(rivals)) await redis.zAdd(`times:${gameDay(Date.now())}`, { member: `t2_${member}`, score });

// Stand-in snoovatars: full-body and see-through, like the real ones. Every third rival has none; one is broken.
const snoo = (hue: number) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 380 600"><g fill="hsl(${hue} 70% 55%)"><rect x="115" y="290" width="150" height="190" rx="50"/><rect x="130" y="460" width="45" height="110" rx="20"/><rect x="205" y="460" width="45" height="110" rx="20"/></g><path d="M190 90 215 35" stroke="#222" stroke-width="9"/><circle cx="218" cy="35" r="17" fill="#fff" stroke="#222" stroke-width="6"/><ellipse cx="190" cy="185" rx="125" ry="100" fill="#fff" stroke="#222" stroke-width="8"/><circle cx="145" cy="175" r="22" fill="#f43"/><circle cx="235" cy="175" r="22" fill="#f43"/><path d="M145 225q45 32 90 0" fill="none" stroke="#222" stroke-width="9"/></svg>`)}`;
const names = Object.keys(rivals);
reddit.getSnoovatarUrl = async (name) => {
  const i = names.indexOf(name);
  return i === 3 ? '/broken.png' : i % 3 === 2 ? undefined : snoo(200 + i * 47);
};

// Today's post, made the way the daily job makes it, so it has a number.
await createApp({ redis, reddit, context: { userId: undefined, username: undefined, subredditName: 'local_dev', postData: undefined } }).request('/internal/cron/daily', { method: 'POST' });

const types: Record<string, string> = { html: 'text/html', css: 'text/css', js: 'text/javascript' };
createServer(
  getRequestListener(async (req) => {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      const from = new URL(req.headers.get('referer') ?? req.url).searchParams;
      const username = from.has('guest') ? undefined : from.get('user') || 'you';
      const context = {
        username,
        userId: username ? (`t2_${username}` as const) : undefined,
        subredditName: 'local_dev',
        postData: from.get('day') ? { day: from.get('day')! } : undefined,
      };
      return createApp({ redis, reddit, context }).fetch(req);
    }
    if (url.pathname === '/main.js') {
      const out = await build({
        entryPoints: [new URL('src/client/main.js', root).pathname], bundle: true, format: 'esm', write: false, sourcemap: 'inline',
        alias: { '@devvit/web/client': new URL('dev/devvit-client.js', root).pathname },
      });
      return new Response(out.outputFiles[0]!.text, { headers: { 'content-type': types.js! } });
    }
    const name = url.pathname === '/' ? 'splash.html' : url.pathname.slice(1);
    if (!/^[\w-]+\.(html|css)$/.test(name)) return new Response('Not found', { status: 404 });
    return new Response(await readFile(new URL(`public/${name}`, root)), { headers: { 'content-type': types[name.split('.')[1]!]! } });
  }),
).listen(port, () => console.log(`Pour Decisions on http://localhost:${port}`));
