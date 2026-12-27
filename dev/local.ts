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
const rivals = { espresso_emma: 71_300, latte_larry: 88_900, boba_fett_fan: 104_200, mocha_mo: 131_700, decaf_dan: 162_400, tea_total: 201_000 };
for (const [member, score] of Object.entries(rivals)) await redis.zAdd(`board:${gameDay(Date.now())}`, { member, score });

// Today's post, made the way the daily job makes it, so it has a number.
await createApp({ redis, reddit, context: { username: undefined, subredditName: 'local_dev', postId: undefined, postData: undefined } }).request('/internal/cron/daily', { method: 'POST' });

const types: Record<string, string> = { html: 'text/html', css: 'text/css', js: 'text/javascript' };
createServer(
  getRequestListener(async (req) => {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      const from = new URL(req.headers.get('referer') ?? req.url).searchParams;
      const context = {
        username: from.has('guest') ? undefined : from.get('user') || 'you',
        subredditName: 'local_dev',
        postId: 't3_local' as const,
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
