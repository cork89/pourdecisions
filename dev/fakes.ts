// In-memory stand-ins for Redis and the Reddit API, for local play and tests.
import type { Deps } from '../src/server/app.ts';

export function fakes() {
  const hashes = new Map<string, Map<string, string>>();
  const boards = new Map<string, Map<string, number>>();
  const hash = (k: string) => hashes.get(k) ?? hashes.set(k, new Map()).get(k)!;
  const board = (k: string) => boards.get(k) ?? boards.set(k, new Map()).get(k)!;
  const sorted = (k: string) =>
    [...board(k)].map(([member, score]) => ({ member, score })).sort((a, b) => a.score - b.score || (a.member < b.member ? -1 : 1));
  const redis = {
    hGet: async (k: string, f: string) => hash(k).get(f),
    hMGet: async (k: string, fs: string[]) => fs.map((f) => hash(k).get(f) ?? null),
    hSet: async (k: string, v: Record<string, string>) => (Object.entries(v).forEach(([f, x]) => hash(k).set(f, x)), 1),
    hSetNX: async (k: string, f: string, v: string) => (hash(k).has(f) ? 0 : (hash(k).set(f, v), 1)),
    hDel: async (k: string, fs: string[]) => fs.filter((f) => hash(k).delete(f)).length,
    hKeys: async (k: string) => [...hash(k).keys()],
    hLen: async (k: string) => hash(k).size,
    del: async (...ks: string[]) => ks.forEach((k) => (hashes.delete(k), boards.delete(k))),
    zAdd: async (k: string, ...ms: { member: string; score: number }[]) => (ms.forEach((m) => board(k).set(m.member, m.score)), ms.length),
    zRem: async (k: string, ms: string[]) => ms.filter((m) => board(k).delete(m)).length,
    zCard: async (k: string) => board(k).size,
    zRange: async (k: string, a: number, b: number) => sorted(k).slice(a, b + 1),
    zRank: async (k: string, m: string) => {
      const i = sorted(k).findIndex((r) => r.member === m);
      return i < 0 ? undefined : i;
    },
  };
  const posts: any[] = [];
  const comments: any[] = [];
  const reddit = {
    submitCustomPost: async (o: any) => (posts.push(o), { id: `t3_${posts.length}`, url: '#' }),
    submitComment: async (o: any) => {
      const c = { ...o, id: `t1_${comments.length + 1}`, replyTo: o.id, distinguish: async (sticky: boolean) => void (c.sticky = sticky) };
      comments.push(c);
      return c;
    },
  };
  return { redis: redis as unknown as Deps['redis'], reddit: reddit as unknown as Deps['reddit'], posts, comments };
}
