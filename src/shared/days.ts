// Rules both sides must agree on: which day it is, which shop that is, and how a score reads.
import { SHOPS } from './shops.ts';

export const LAUNCH = '2026-12-27'; // the day that counts as #1
export const GOAL = 100; // dollars to win
// New shop at 05:00 UTC, midnight US Eastern in winter. Keep in step with the cron in devvit.json.
export const DAY_STARTS_UTC = 5;

export type Result = { time: number; marks: string }; // seconds, and one letter per event
export type Row = { rank: number; name: string; time: number };
/** What the server knows about one player on one day. */
export type Info = {
  day: string;
  testing: boolean;
  started: boolean;
  run: string | null;
  result: Result | null;
  commented: boolean;
  streak: number;
  players: number;
  top: Row[];
  me: Row | null;
};

export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Dates are 'YYYY-MM-DD' strings handled in UTC, so no time zone can shift the weekday.
export const isDay = (k: unknown): k is string =>
  typeof k === 'string' && /^\d{4}-\d\d-\d\d$/.test(k) && !Number.isNaN(Date.parse(k)) && ymd(toDate(k)) === k;
export const toDate = (k: string) => new Date(k + 'T00:00:00Z');
export const ymd = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (k: string, n: number) => ymd(new Date(toDate(k).getTime() + n * 864e5));
export const dayNo = (k: string) => Math.round((toDate(k).getTime() - toDate(LAUNCH).getTime()) / 864e5) + 1;
export const gameDay = (now: number) => ymd(new Date(now - DAY_STARTS_UTC * 36e5));
export const shopOn = (k: string) => SHOPS[toDate(k).getUTCDay()]!;

export const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

const SQUARE: Record<string, string> = { g: '🟩', y: '🟨', o: '🟧', r: '🟥', x: '⬛' };
export const squares = (marks: string) => [...marks].map((k) => SQUARE[k]).join('');

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const served = (marks: string) => marks.replace(/[rx]/g, '').length;
export function tally(marks: string) {
  const count = (k: string) => marks.split(k).length - 1;
  return [plural(served(marks), 'drink'), count('r') && plural(count('r'), 'dump'), count('x') && plural(count('x'), 'walkout')]
    .filter(Boolean)
    .join(', ');
}
export const scoreText = (day: string, r: Result) =>
  `Pour Decisions #${dayNo(day)} · ${shopOn(day).name}\n\n$${GOAL} in ${clock(r.time)} · ${tally(r.marks)}\n\n${squares(r.marks)}`;
