import { context, createServer, getServerPort, reddit, redis } from '@devvit/web/server';
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';

serve({ fetch: createApp({ redis, reddit, context }).fetch, createServer, port: getServerPort() });
