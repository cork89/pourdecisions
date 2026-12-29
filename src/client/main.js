import {context, requestExpandedMode, showLoginPrompt, showShareSheet} from '@devvit/web/client';
import {addDays, clock, DAYS, GOAL, numbered, PER_PAGE, scoreText, shopOn, squares, tally, toDate} from '../shared/days.ts';
import {canMake, SHOPS} from '../shared/shops.ts';

// splash.html (inside the post) and game.html (expanded) share this file.
const SPLASH = document.body.dataset.view === 'splash';

const WASTE = 2;                                 // dollars lost per layer dumped
const FULL = 4, POUR = .3, MOVE = .32, GRACE = .35, SERVE = .55;
const $ = id => document.getElementById(id);
const mod = (n, m) => ((n % m) + m) % m;
const ease = t => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;

let S, paused = false;
let day, no, shop, ING, BY, DRINKS;               // no: the post's number, given out when it was created

/* ---------- days ---------- */
const seedOf = k => { let h = 2166136261; for (const c of k) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
function rng(a) {
  return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
// The nth order of a run depends only on the seed, so everyone gets the same queue.
let queue = {};
function drinkAt(seed, n) {
  if (queue.seed !== seed || queue.shop !== shop) queue = {seed, shop, next:rng(seed), list:[]};
  const q = queue.list;
  while (q.length <= n) {
    const tier = q.length < 2 ? 0 : q.length < 5 ? 1 : 2;
    const pool = DRINKS.filter(d => d.tier <= tier && !q.slice(-3).includes(d));
    q.push(pool[queue.next() * pool.length | 0]);
  }
  return q[n];
}

/* ---------- saved progress ----------
   The server owns the scored run. This device keeps a copy so a dropped request loses nothing,
   and it is the only copy for players who are logged out. */
const user = context.username;
let testDay = null;                              // set by the Test panel, test subreddits only
let info = null;                                 // the server's last answer for this day
let mine = {run:null, result:null};
const key = who => `pourdecisions:${who || 'guest'}:${day}`;
function read(who) { try { return JSON.parse(localStorage.getItem(key(who))) || {}; } catch { return {}; } }
function keep() { try { localStorage.setItem(key(user), JSON.stringify(mine)); } catch {} }
function forget(who) { try { localStorage.removeItem(key(who)); } catch {} }
async function api(name, body = {}) {
  const res = await fetch('/api/' + name, {method:'POST', headers:{'content-type':'application/json'}, keepalive:true,
    body:JSON.stringify({...body, day:testDay || undefined})});
  if (!res.ok) throw new Error(`${name}: ${res.status}`);
  return res.json();
}
let sentRun = '';
function saveRun(send) {
  if (!S || !S.on || S.mode !== 'scored') return;
  mine.run = S; keep();
  const at = S.marks + S.time;
  if (send && user && sentRun !== at) { sentRun = at; api('save', {run:JSON.stringify(S)}).catch(() => {}); }
}
async function load() {
  info = await api('init');
  if (info.day !== day) setShop(info.day);
  no = info.no;
  const here = read(user), guest = user ? read() : {};
  const saved = info.run ? JSON.parse(info.run) : null;
  const local = here.run || !info.started && guest.run;
  mine = {result:info.result, run:!local || saved && saved.time > local.time ? saved : local};
  if (info.result) {
    mine.run = null;
    if (user && !info.me) await submit(info.result);                   // saved, but missing from the leaderboard
  }
  else if (here.result) await submit(here.result);                     // finished, but never reached the server
  else if (guest.result && !info.started) await submit(guest.result);  // played logged out, then logged in
  if (user) forget();
  keep();
}
async function submit(result) {
  mine.result = result; mine.run = null; keep();
  if (!user) {
    // Logged-out times are never saved: this only asks where the time would rank.
    try { info = {...info, board:await api('board', {page:0, time:result.time})}; } catch {}
    return;
  }
  try { info = await api('finish', {time:result.time, marks:result.marks}); mine.result = info.result; keep(); }
  catch { info = {...info, unsaved:true}; }
}

function newCup() { return {layers:[], pour:0, ing:null, queue:0, wait:0, serve:0, shake:0, enter:.25}; }
function reset(seed, mode) {
  const rand = rng(seed ^ 0x5bd1e995);
  S = {seed, mode, day, n:0, marks:'', markAt:0, dumps:0, left:0, on:false, won:0, cash:0, combo:0, served:0, time:0, base:rand() * 6 | 0, dir:rand() < .5 ? 1 : -1, dwell:0, m:0,
       cups:[newCup()], orders:[null, null, null], next:0, floats:[], oid:0};
}
const dwellTime = () => Math.max(.7, 1.25 - S.served * .025);
const patience  = () => Math.max(50, 100 - S.served * 1.5);
const maxOrders = () => S.served < 6 ? 2 : 3;
const orderGap  = () => Math.max(11, 26 - S.served * .6);
const waste = cup => Math.min(S.cash, cup.layers.length * WASTE);
const over = () => ING[mod(S.base, 6)];

/* ---------- actions ---------- */
function tap(c) {
  if (!S.on || S.won) return;
  const cup = S.cups[c];
  if (cup.serve) return;
  const planned = cup.layers.length + (cup.pour ? 1 : 0) + cup.queue + cup.wait;
  if (planned >= FULL) { if (!cup.shake) sfx.no(); cup.shake = .3; return; }
  if (cup.pour) cup.queue++;
  else if (S.m > GRACE) cup.wait++;           // pipe is mid-turn: pour what's arriving
  else startPour(cup, c);
}
function startPour(cup, c) { cup.ing = over(); cup.pour = .0001; sfx.pour(cup.ing); }
function dump(c) {
  const cup = S.cups[c];
  if (!S.on || S.won || cup.serve || !(cup.layers.length || cup.pour)) return;
  const lost = waste(cup);
  if (cup.layers.length) { S.dumps++; S.marks += 'r'; }
  S.cash -= lost;
  if (lost) S.floats.push({c, text:`Wasted  -$${lost}`, t:0, bad:true});
  S.cups[c] = newCup(); sfx.dump(); syncHud(); syncBar(); saveRun(true);
}
let turns = 0;
function reverse() {
  if (!S.on) return;
  if (S.m > 0) { S.base += S.dir; S.m = 1 - S.m; }
  else S.dwell = Math.max(S.dwell, dwellTime() * .7);
  S.dir *= -1; sfx.click();
  turns++; $('rev').firstChild.style.transform = `rotate(${turns * 180}deg)`;
}
function trySer(c) {
  const cup = S.cups[c];
  if (cup.layers.length < FULL || cup.serve || cup.pour) return false;
  const key = cup.layers.join('');
  // The right layers in the wrong order still sell, for half. An exact match always comes first.
  const most = list => list.sort((a, b) => a.left - b.left)[0], open = S.orders.filter(Boolean);
  const exact = most(open.filter(o => o.d.r === key)), hit = exact || most(open.filter(o => canMake(o.d.r, key)));
  if (!hit) return false;
  S.combo++; S.served++;
  const took = S.time - S.markAt; S.markAt = S.time;
  S.marks += took <= 15 ? 'g' : took <= 25 ? 'y' : 'o';
  const tip = Math.ceil(hit.left / hit.max * 4) + Math.min(S.combo - 1, 5);
  const pay = exact ? hit.d.pay + tip : Math.floor((hit.d.pay + tip) / 2);
  S.cash += pay;
  S.orders[S.orders.indexOf(hit)] = null;
  if (!S.orders.some(Boolean)) S.next = Math.min(S.next, 1.2);
  cup.serve = .0001;
  S.floats.push({c, text:`${exact ? '' : 'Mixed up '}${hit.d.name}  +$${pay}` + (S.combo > 1 ? `  (${S.combo} in a row)` : ''), t:0});
  if (S.cash >= GOAL) { S.won = .0001; sfx.win(); } else sfx.ding();
  drawOrders(); syncHud(); saveRun(true);
  return true;
}
function addOrder() {
  const slot = S.orders.indexOf(null);
  if (slot < 0) return;
  const d = drinkAt(S.seed, S.n++);
  const max = patience();
  S.orders[slot] = {id:++S.oid, d, left:max, max};
  drawOrders(); syncBar();
  S.cups.forEach((_, c) => trySer(c));        // a glass made ahead of time serves instantly
}

/* ---------- loop ---------- */
function step(dt) {
  if (!S.won) S.time += dt;
  let pouring = false;
  S.cups.forEach((cup, c) => {
    cup.shake = Math.max(0, cup.shake - dt);
    cup.enter = Math.max(0, cup.enter - dt);
    if (cup.serve) { cup.serve += dt; if (cup.serve > SERVE) { S.cups[c] = newCup(); syncBar(); } return; }
    if (cup.pour) {
      pouring = true;
      cup.pour += dt / POUR;
      if (cup.pour >= 1) {
        cup.layers.push(cup.ing.id); cup.pour = 0;
        if (cup.layers.length === FULL && !trySer(c)) { cup.shake = .35; sfx.no(); S.combo = 0; syncHud(); }
        else if (cup.queue) { cup.queue--; startPour(cup, c); }
        syncBar();
      }
    }
  });
  if (pouring && S.m <= GRACE) S.m = Math.max(0, S.m - dt / .15);   // late tap: swing back over the glass
  if (!pouring) {                              // pipe holds still while anything is pouring
    if (S.m > 0 || (S.dwell += dt) >= dwellTime()) {
      S.m += dt / MOVE;
      if (S.m >= 1) {
        S.base += S.dir; S.m = 0; S.dwell = 0;
        S.cups.forEach((cup, c) => { if (cup.wait) { cup.queue = cup.wait - 1; cup.wait = 0; startPour(cup, c); } });
      }
    }
  }
  S.floats.forEach(f => f.t += dt); S.floats = S.floats.filter(f => f.t < 1.3);
  if (S.won) { if ((S.won += dt) > 1.1) end(); return; }   // let the last drink slide off first
  S.orders.forEach((o, i) => {
    if (!o) return;
    o.left -= dt;
    if (o.left <= 0) {
      S.orders[i] = null; S.combo = 0; S.marks += 'x'; S.left++;
      S.floats.push({c:0, text:`${o.d.name} walked out`, t:0, bad:true});
      sfx.miss(); drawOrders(); syncHud(); syncBar(); saveRun(true);
      if (!S.orders.some(Boolean)) S.next = Math.min(S.next, 1.5);
    }
  });
  S.next -= dt;
  if (S.next <= 0 && S.orders.filter(Boolean).length < maxOrders()) { S.next = orderGap(); addOrder(); }
  syncTimers();
}
let prev = 0, savedAt = 0;
function frame(now) {
  const dt = Math.min(.05, (now - prev) / 1000 || 0); prev = now;
  if (S.on && !paused) step(dt);
  if (SPLASH) demo();
  else if (now - savedAt > 1000) { savedAt = now; saveRun(); }
  if (!SPLASH) syncLever();
  draw(now / 1000);
  requestAnimationFrame(frame);
}

/* ---------- DOM ---------- */
function drawOrders() {
  S.orders.forEach((o, i) => {
    const el = $('orders').children[i], id = o ? String(o.id) : '';
    if (el && el.dataset.id === id) return;
    const n = document.createElement('div');
    n.dataset.id = id;
    if (!o) n.className = 'empty';
    else {
      n.className = 'ticket';
      const runs = [];
      for (const k of o.d.r) { const l = runs[runs.length - 1]; if (l && l.k === k) l.n++; else runs.push({k, n:1}); }
      n.innerHTML = `<b>${o.d.name}</b><div class="recipe">` + runs.reverse().map(r =>
        `<i>${BY[r.k].name}${r.n > 1 ? ' ×' + r.n : ''}</i>`).join('') +
        `</div><div class="time"><span></span></div>`;
      n.querySelectorAll('i').forEach((el, j) => Object.assign(el.style, {flex:runs[j].n, background:BY[runs[j].k].color, color:BY[runs[j].k].text}));
    }
    el ? el.replaceWith(n) : $('orders').append(n);
  });
}
function syncTimers() {
  syncClock();
  S.orders.forEach((o, i) => {
    if (!o) return;
    const el = $('orders').children[i], f = Math.max(0, o.left / o.max), s = el.querySelector('.time span');
    s.style.transform = `scaleX(${f})`;
    s.style.background = f > .5 ? 'var(--good)' : f > .22 ? '#e79a1c' : 'var(--bad)';
    el.classList.toggle('late', f < .15);
  });
}
function syncClock() {
  const t = clock(S.time);
  if (S.shown !== t) $('clock').textContent = S.shown = t;
}
function syncHud() {
  $('cash').textContent = `$${S.cash} / $${GOAL}`;
  $('cash').style.setProperty('--p', Math.min(100, S.cash / GOAL * 100) + '%');
  syncClock();
}
function syncBar() {
  if (SPLASH) return;
  const cup = S.cups[0], btn = $('dump'), key = cup.layers.join(''), fits = S.orders.filter(o => o && canMake(o.d.r, key));
  const neat = fits.filter(o => o.d.r.startsWith(key)), names = list => list.map(o => o.d.name).join(' or ');
  const bad = !!key && !fits.length && !cup.serve;
  $('hint').textContent = !key || cup.serve ? (S.mode === 'practice' ? 'Practice round' : '') : bad ? 'No order for this' : neat.length ? names(neat) : `Half price: ${names(fits)}`;
  $('hint').classList.toggle('bad', bad); btn.classList.toggle('need', bad);
  btn.disabled = !key || !!cup.serve;
  btn.textContent = waste(cup) && !cup.serve ? `Dump -$${waste(cup)}` : 'Dump';
}
// The grip takes the color of whatever a pull would pour right now.
let gripIng;
function syncLever() {
  const cup = S.cups[0], ing = cup.pour ? cup.ing : ING[mod(S.base + (S.m > GRACE ? S.dir : 0), 6)];
  if (gripIng !== ing) { gripIng = ing; $('grip').style.background = ing.color; $('grip').style.color = ing.text; }
  $('lever').classList.toggle('pull', !!(cup.pour || cup.wait));
}
// Pour and reverse act on press, not release, because timing matters. Keyboard clicks have detail 0.
function onPress(id, fn) {
  $(id).addEventListener('pointerdown', e => { if (!e.button) fn(); });
  $(id).addEventListener('click', e => { if (!e.detail) fn(); else e.currentTarget.blur(); });
}

/* ---------- runs ---------- */
function play() {
  S.on = true; audio(); drawOrders(); syncHud(); syncBar(); saveRun();
  $('overlay').hidden = true; document.activeElement?.blur();
}
function startScored() {
  if (mine.result) return home();
  if (user) api('start').catch(() => {});
  reset(seedOf(day), 'scored'); play();
}
function startPractice() { reset(Math.random() * 2 ** 32 >>> 0, 'practice'); play(); }
function resume() {
  S = mine.run;
  S.cups.forEach(c => { if (c.ing) c.ing = BY[c.ing.id]; });
  S.shown = null; play();
}
async function end() {
  S.on = false;
  const r = {time:S.time, marks:S.marks};
  if (S.mode === 'practice') return showPractice(r);
  card(`<h1>$${GOAL} in ${clock(r.time)}</h1><p>${user ? 'Saving your time' : 'Checking your rank'}…</p>`);
  await submit(r);
  showResult();
}
// The splash plays itself: wait for the next ingredient of the first order, then pour it.
function demo() {
  const cup = S.cups[0], o = S.orders.find(Boolean);
  if (S.won || S.cash > GOAL - 25) { reset(seedOf(day), 'demo'); S.on = true; }
  else if (o && !cup.pour && !cup.serve && !S.m && over().id === o.d.r[cup.layers.length]) tap(0);
}

/* ---------- cards ---------- */
const esc = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const exact = t => `${clock(t)}.${Math.floor(t * 10 % 10)}`;
function card(html, actions = {}) {
  $('card').innerHTML = html;
  for (const [id, fn] of Object.entries(actions)) { const b = $('card').querySelector('#' + id); if (b) b.onclick = fn; }
  $('overlay').hidden = false;
}
// A player's snoovatar, or their initial if they have none or it won't load.
const avatar = r => `<i class="face" aria-hidden="true">${esc(r.name[0].toUpperCase())}${r.avatar ? `<img src="${esc(r.avatar)}" alt="">` : ''}</i>`;
document.addEventListener('error', e => { if (e.target.matches?.('.face img')) e.target.remove(); }, true);
// One page of the leaderboard. The player's own row is always there: last, if it isn't on this page.
function boardRows({rows, guest}) {
  const me = guest ?? info.me;
  const list = rows.some(r => r.you) || !me ? rows : [...rows, {...me, you:true}];
  return list.map((r, i) => `<li class="${r.you ? 'me' : ''}${i && r.rank !== list[i - 1].rank + 1 ? ' gap' : ''}"><span>${r.rank}</span>${avatar(r)}<b>${esc(r.name)}</b><span>${exact(r.time)}</span></li>`).join('');
}
const pageText = ({page, players, rows}) => `${page * PER_PAGE + 1}–${page * PER_PAGE + rows.length} of ${players}`;
function board() {
  const b = info.board;
  if (!b.players) return '';
  return `<ol class="board">${boardRows(b)}</ol>` + (b.players > PER_PAGE ? `<div class="pager">
    <button id="prev" aria-label="Faster times" disabled>‹</button><span id="page" aria-live="polite">${pageText(b)}</span><button id="next" aria-label="Slower times">›</button></div>` : '');
}
function bindPager() {
  const prev = $('prev'), next = $('next'), label = $('page'), list = document.querySelector('.board');
  if (!prev) return;
  let at = 0, busy = false;
  const turn = by => async () => {
    if (busy) return;
    busy = true;
    try {
      const b = await api('board', {page:at + by, time:user ? undefined : mine.result?.time});
      at = b.page;
      list.style.minHeight = list.offsetHeight + 'px';   // a short last page keeps the buttons in place
      list.innerHTML = boardRows(b); label.textContent = pageText(b);
      prev.disabled = !at; next.disabled = (at + 1) * PER_PAGE >= b.players;
    } catch { label.textContent = "Didn't load. Try again."; }
    busy = false;
  };
  prev.onclick = turn(-1); next.onclick = turn(1);
}
function home() {
  reset(seedOf(day), 'idle'); drawOrders(); syncHud(); syncBar();
  if (mine.result) return showResult();
  const head = `<h1>${shop.name}</h1>`;
  if (mine.run) {
    return card(`${head}<p>Your run is paused at <b>$${mine.run.cash}</b> and <b>${clock(mine.run.time)}</b>.</p><button class="go" id="go">Resume</button>`, {go:resume});
  }
  card(`${head}
    <p>Race to <b>$${GOAL}</b>. Your time is your score.</p>
    <p><b>Pull the lever</b> or tap the glass to pour what's above it. The <b>round arrow button</b> reverses the pipe.</p>
    <p>Dumping costs money.</p>
    <button class="go" id="go">Open the shop</button>`, {go:startScored});
}
function showPractice(r) {
  card(`<p class="shop">Practice · ${shop.name}</p><h1>$${GOAL} in ${clock(r.time)}</h1><p>${tally(r.marks)}.</p>
    <div class="row"><button class="go" id="again">Practice again</button><button class="alt" id="back">My result</button></div>`,
    {again:startPractice, back:home});
}
function showResult() {
  const r = mine.result, main = info.unsaved ? '<button class="go" id="retry">Save my time</button>'
    : !user ? '<button class="go" id="login">Log in</button>' : '';
  card(`${no ? `<span class="no">#${no}</span>` : ''}
    <h1>$${GOAL} in ${clock(r.time)}</h1>
    <div class="marks" aria-hidden="true">${squares(r.marks)}</div>
    ${info.unsaved ? "<p>Your time hasn't been saved. Check your connection and try again.</p>" : !user ? '<p>Log in to save your time and start a streak.</p>' : ''}
    ${board()}
    ${info.streak ? `<p>Streak: <b>${info.streak} ${info.streak === 1 ? 'day' : 'days'}</b></p>` : ''}
    ${main}
    <div class="row"><button class="${main ? 'alt' : 'go'}" id="share">Share</button><button class="alt" id="again">Practice</button></div>`,
    {again:startPractice, login:() => showLoginPrompt(), retry:async () => { await submit(r); showResult(); },
      share:() => showShareSheet({title:numbered('Pour Decisions', no), text:`${scoreText(day, no, r)}\n\nCan you beat my time?`}).catch(() => {})});
  bindPager();
}

/* ---------- opening a day ---------- */
function setShop(k) {
  day = k; no = k === context.postData?.day ? context.postData.no : null; shop = shopOn(day);
  ING = shop.ing.map(([id, name, color, text, w, tex, bits]) => ({id, name, color, text, w, tex, bits}));
  BY = Object.fromEntries(ING.map(i => [i.id, i]));
  DRINKS = shop.drinks.map(([name, r, pay, tier]) => ({name, r, pay, tier}));
  document.documentElement.style.setProperty('--wall', shop.wall);
  reset(seedOf(day), 'idle');
  if (SPLASH) { S.mode = 'demo'; S.on = !matchMedia('(prefers-reduced-motion:reduce)').matches; }
  drawOrders(); syncHud(); syncBar(); resize();
}
async function open() {
  if (!SPLASH) card(`<h1>${shop.name}</h1><p>Opening…</p>`);
  try { await load(); }
  catch {
    if (SPLASH) return;                          // the button still opens the game, which can retry
    return card(`<h1>${shop.name}</h1><p>The shop didn't load. Check your connection and try again.</p><button class="go" id="go">Try again</button>`, {go:open});
  }
  SPLASH ? syncSplash() : home();
  syncTest();
}
function syncSplash() {
  $('title').textContent = shop.name; $('no').textContent = no ? `#${no}` : '';
  if (!info) return;
  const r = mine.result;
  $('open').textContent = r ? 'See the leaderboard' : mine.run ? 'Resume' : 'Open the shop';
  $('blurb').textContent = r ? `You made $${GOAL} in ${clock(r.time)}.`
    : mine.run ? `Your run is paused at $${mine.run.cash}.` : '';
}
function boot() {
  // The post carries its own date, so everyone who opens it gets the same shop.
  setShop(context.postData?.day || new Date().toISOString().slice(0, 10));
  if (SPLASH) {
    syncSplash();
    $('open').addEventListener('click', e => requestExpandedMode(e, 'game'));
    addEventListener('focus', open);             // back from the game: show the new result
  } else {
    bindInput();
    addEventListener('pagehide', () => saveRun(true));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { saveRun(true); ac?.suspend(); } else ac?.resume();
    });
  }
  open();
}

/* ---------- test panel: only when the server says this is a test subreddit ---------- */
function syncTest() {
  if (SPLASH || !info?.testing) return;
  $('testBtn').hidden = false; $('testBtn').onclick = () => toggleTest(true);
  const seed = seedOf(day), wd = toDate(day).getUTCDay(), first = Array.from({length:8}, (_, i) => drinkAt(seed, i).name).join(', ');
  const goTo = k => async () => { testDay = k; info = null; setShop(k || context.postData?.day || day); await open(); };
  const wipe = async all => { S.on = false; forget(user); forget(); mine = {run:null, result:null}; await api('reset', {all}); };
  const live = fn => async () => { if (!S.on) { await wipe(); startScored(); } fn(); syncHud(); syncBar(); toggleTest(false); };
  const rows = [
    [1, 2, 3, 4, 5, 6, 0].map(d => [`${DAYS[d].slice(0, 3)}: ${SHOPS[d].name}`, goTo(addDays(day, (d + 6) % 7 - (wd + 6) % 7)), d === wd ? 'on' : '']),
    [['Previous day', goTo(addDays(day, -1))], ['Next day', goTo(addDays(day, 1))], ["This post's day", goTo(null)]],
    [['Start scored run', async () => { await wipe(); toggleTest(false); startScored(); }], ['Start practice', () => { toggleTest(false); startPractice(); }]],
    [['+$25', live(() => S.cash = Math.min(GOAL - 1, S.cash + 25))], ['+30 seconds', live(() => S.time += 30)], ['Finish now', live(() => { S.cash = GOAL; S.marks ||= 'g'; S.won = .0001; })], ['Walkout', live(() => { if (!S.orders.some(Boolean)) addOrder(); S.orders.find(Boolean).left = 0; })]],
    [['Reset this day', async () => { await wipe(); await open(); }], ['Reset all my days', async () => { await wipe(true); await open(); }, 'danger']],
  ];
  const box = document.createElement('div'); box.className = 'in';
  box.innerHTML = `<div><b>${toDate(day).toUTCString().slice(0, 16)}</b> · ${no ? '#' + no : 'never posted'} · ${shop.name}${testDay ? ' (test date)' : ''}<br>
    ${mine.result ? 'Already played' : 'Not played yet'} · ${user ? 'u/' + esc(user) : 'logged out'}<br>Orders: ${first}…</div>`;
  for (const row of rows) {
    const el = document.createElement('div'); el.className = 'row';
    for (const [label, fn, cls] of row) { const b = document.createElement('button'); b.textContent = label; b.onclick = fn; if (cls) b.className = cls; el.append(b); }
    box.append(el);
  }
  const close = document.createElement('button'); close.textContent = 'Close'; close.onclick = () => toggleTest(false); box.append(close);
  $('test').replaceChildren(box);
}
function toggleTest(show) { if (show) syncTest(); $('test').hidden = !show; paused = show; }

/* ---------- canvas ---------- */
const cv = $('c'), g = cv.getContext('2d');
let W = 0, H = 0;
function resize() {
  const b = $('stage').getBoundingClientRect(), d = Math.min(3, devicePixelRatio || 1);
  W = b.width; H = b.height; cv.width = W * d; cv.height = H * d; g.setTransform(d, 0, 0, d, 0, 0);
  drawBg(b, d);
}
new ResizeObserver(resize).observe($('stage'));
addEventListener('resize', resize);
function geo() {
  const R = W / 3 / .866, ry = Math.min(R * .2, H * .075), nh = Math.min(H * .2, 92);
  const cupH = Math.min(H * .46, W * .52), cupW = Math.min(W * .36, cupH * .7);
  return {R, ry, nh, cupH, cupW, ringY: H * .1 + ry, cupY: H - cupH - 22, cx:() => W / 2};
}
const rr = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
function copper(x0, x1) {
  const q = g.createLinearGradient(x0, 0, x1, 0);
  q.addColorStop(0, '#8d4522'); q.addColorStop(.35, '#ffb27a'); q.addColorStop(.6, '#d5753c'); q.addColorStop(1, '#7c3a1b');
  return q;
}
function nozzlePos(i, G) {
  const rot = S.base + S.dir * ease(S.m), a = Math.PI / 2 + (i - rot) * Math.PI / 3, s = Math.sin(a);
  const k = lerp(.62, 1, (s + 1) / 2);
  return {x: W / 2 + G.R * Math.cos(a), y: G.ringY + G.ry * s, k, s};
}
function hopper(x, y, w, h) {
  const b = w * .07;
  g.beginPath(); g.moveTo(x, y); g.lineTo(x + w, y); g.lineTo(x + w - b, y + h * .84);
  g.quadraticCurveTo(x + w - b * 1.2, y + h, x + w - b * 3, y + h); g.lineTo(x + b * 3, y + h);
  g.quadraticCurveTo(x + b * 1.2, y + h, x + b, y + h * .84); g.closePath();
}
function shade(hex, a) {                        // a < 0 darkens, a > 0 lightens
  const n = parseInt(hex.slice(1), 16), to = a < 0 ? 0 : 255, f = v => Math.round(lerp(v, to, Math.abs(a))).toString(16).padStart(2, '0');
  return '#' + f(n >> 16) + f(n >> 8 & 255) + f(n & 255);
}
function drawNozzle(i, G) {
  const p = nozzlePos(i, G), ing = ING[i], w = Math.min(W * .235, 112) * p.k, h = G.nh * p.k, x = p.x - w / 2, y = p.y + h * .12;
  g.fillStyle = copper(p.x - w * .12, p.x + w * .12);
  g.fillRect(p.x - w * .1, p.y - 2, w * .2, h);
  g.beginPath(); g.moveTo(p.x - w * .1, p.y + h - 3); g.lineTo(p.x + w * .1, p.y + h - 3);
  g.lineTo(p.x + w * .065, p.y + h * 1.14); g.lineTo(p.x - w * .065, p.y + h * 1.14); g.fill();
  hopper(x, y, w, h * .62); g.fillStyle = ing.color; g.fill();
  g.save(); g.clip(); g.fillStyle = '#ffffff30'; g.fillRect(x + w * .09, y, w * .07, h); g.fillStyle = '#0000001c'; g.fillRect(x + w * .84, y, w * .2, h); g.restore();
  g.lineWidth = 2.5 * p.k; g.strokeStyle = '#5b2f18'; g.stroke();
  g.fillStyle = copper(x, x + w);
  rr(x - w * .03, y - h * .06, w * 1.06, h * .14, h * .05); g.fill();
  rr(x + w * .2, y + h * .57, w * .6, h * .1, h * .04); g.fill();
  g.fillStyle = ing.text; g.textAlign = 'center'; g.textBaseline = 'middle';
  const font = z => g.font = `800 ${z}px ui-rounded,"SF Pro Rounded","Arial Rounded MT Bold",system-ui`, size = Math.min(16, w * .175);
  font(size); font(size * Math.min(1, w * .76 / g.measureText(ing.name).width));   // long names shrink to stay inside the hopper
  g.fillText(ing.name, p.x, y + h * .36);
  const fade = p.s < 0 ? .5 : .38 * Math.min(1, (1 - p.s) * 2);
  if (fade > .01) { g.globalAlpha = fade; hopper(x - 2, y - h * .07, w + 4, h * .7); g.fillStyle = shade(shop.wall, -.4); g.fill(); g.globalAlpha = 1; }
}
function draw(t) {
  if (!W) return;
  const G = geo();
  g.clearRect(0, 0, W, H);
  // pipe: ceiling feed, back of ring, back nozzles, front of ring, front nozzles
  const cx = W / 2;
  g.lineCap = 'round';
  g.strokeStyle = '#8d4522'; g.lineWidth = 11;
  g.beginPath(); g.ellipse(cx, G.ringY, G.R, G.ry, 0, Math.PI, 0); g.stroke();
  const order = ING.map((_, i) => i).sort((a, b) => nozzlePos(a, G).s - nozzlePos(b, G).s);
  order.filter(i => nozzlePos(i, G).s < 0).forEach(i => drawNozzle(i, G));
  g.fillStyle = copper(cx - 15, cx + 15); g.fillRect(cx - 14, -10, 28, G.ringY + 10);
  for (const i of order) {
    const p = nozzlePos(i, G);
    g.strokeStyle = '#b9602f'; g.lineWidth = 6; g.beginPath(); g.moveTo(cx, G.ringY); g.lineTo(p.x, p.y); g.stroke();
  }
  g.fillStyle = '#d5753c'; g.beginPath(); g.ellipse(cx, G.ringY, 24, 11, 0, 0, 7); g.fill();
  g.strokeStyle = '#c96a35'; g.lineWidth = 14; g.beginPath(); g.ellipse(cx, G.ringY, G.R, G.ry, 0, 0, Math.PI); g.stroke();
  g.strokeStyle = '#ffb27a'; g.lineWidth = 4; g.beginPath(); g.ellipse(cx, G.ringY - 3, G.R, G.ry, 0, .1, Math.PI - .1); g.stroke();
  const front = order.filter(i => nozzlePos(i, G).s >= 0);
  // streams sit behind the front nozzles
  S.cups.forEach((cup, c) => {
    if (!cup.pour || DROPS.has(cup.ing.tex)) return;
    const p = nozzlePos(ING.indexOf(cup.ing), G), y0 = p.y + G.nh * p.k * 1.05;
    const y1 = G.cupY + G.cupH - fill(G.cupH).foot - (cup.layers.length + cup.pour) * fill(G.cupH).u, x1 = G.cx(c);
    g.strokeStyle = cup.ing.color; g.lineWidth = cup.ing.w * Math.min(1, W / 440) * (1 + .12 * Math.sin(t * 40));
    g.beginPath(); g.moveTo(p.x, y0); g.quadraticCurveTo(x1, y0 + 10, x1, lerp(y0, y1, Math.min(1, cup.pour * 4))); g.stroke();
  });
  front.forEach(i => drawNozzle(i, G));
  drawArrow(G);
  S.cups.forEach((cup, c) => drawCup(cup, c, G, t));
  for (const f of S.floats) {
    g.globalAlpha = Math.min(1, (1.3 - f.t) * 2.5);
    g.font = '800 17px ui-rounded,"SF Pro Rounded","Arial Rounded MT Bold",system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const tw = g.measureText(f.text).width / 2 + 12, fx = Math.max(tw + 4, Math.min(W - tw - 4, G.cx(f.c))), fy = G.cupY + G.cupH * .4 - f.t * 45;
    rr(fx - tw, fy - 16, tw * 2, 32, 16); g.fillStyle = f.bad ? '#d9412f' : '#ffcf56'; g.fill();
    g.fillStyle = f.bad ? '#fff' : '#2c1a12'; g.fillText(f.text, fx, fy + 1); g.globalAlpha = 1;
  }
}
function drawArrow(G) {                         // which way the pipe is turning
  const cx = W / 2, y = G.ringY - G.ry - 6, d = S.dir;
  g.fillStyle = '#ffcf56';
  for (let i = -1; i <= 1; i++) {
    const x = cx + i * 11;
    g.beginPath(); g.moveTo(x - 4 * d, y - 7); g.lineTo(x + 5 * d, y); g.lineTo(x - 4 * d, y + 7); g.fill();
  }
}
// Tapered latte glass; inset shrinks it for the liquid area.
function glassPath(x, y, w, h, inset = 0, foot = 0) {
  const t = w * .15, r = w * .09, b = y + h - foot, l = x + inset, rt = x + w - inset;
  g.beginPath(); g.moveTo(l, y); g.lineTo(rt, y); g.lineTo(rt - t, b - r);
  g.quadraticCurveTo(rt - t - 1, b, rt - t - r, b); g.lineTo(l + t + r, b);
  g.quadraticCurveTo(l + t + 1, b, l + t, b - r); g.closePath();
}
function texture(ing, x, w, top, bot, hh, t) {
  const dot = (px, py, r) => { if (py - r > top && py + r < bot) { g.beginPath(); g.arc(px, py, r, 0, 7); g.fill(); } };
  const rnd = n => mod(Math.sin(n) * 43758.5, 1);
  const spot = (i, pad) => [x + w * (.12 + .76 * (i * .618 % 1)), top + pad + rnd(i * 12.99 + 4) * Math.max(1, hh - pad * 2)];
  if (ing.tex === 'foam') { g.fillStyle = '#ead9c0'; for (let i = 0; i < 12; i++) dot(...spot(i, 6), 1.4 + i % 3); }
  if (ing.tex === 'pearls') for (let i = 0; i < 16; i++) { const p = spot(i, w * .06); g.fillStyle = '#1c0e08'; dot(...p, w * .05); g.fillStyle = '#ffffff50'; dot(p[0] - w * .015, p[1] - w * .018, w * .012); }
  if (ing.tex === 'fizz') { g.fillStyle = '#ffffff80'; for (let i = 0; i < 12; i++) dot(x + w * (.12 + .76 * (i * .618 % 1)), bot - mod(rnd(i * 7.7) * 90 + t * (9 + i % 4 * 3), hh), 1.3 + i % 3 * .7); }
  if (ing.tex === 'ice') for (let i = 0; i < 7; i++) {
    const z = w * .13, [px, py] = spot(i, z * .7);
    if (py - z * .6 < top || py + z * .6 > bot) continue;
    g.save(); g.translate(px, py); g.rotate(i * 1.3); g.fillStyle = '#ffffff8c';
    g.beginPath(); g.roundRect(-z / 2, -z / 2, z, z, z * .15); g.fill(); g.restore();
  }
}
// Solids hold their shape: no ripples, no blending into the layer below.
const SOLID = new Set(['scoop', 'whip', 'sauce', 'bits']), DROPS = new Set(['scoop', 'whip', 'bits']);
const isSolid = l => l && SOLID.has(l[0].tex);
const fill = h => shop.glass === 'sundae' ? {foot:h * .21, u:h * .19} : {foot:h * .07, u:h * .84 / FULL};
const hash = n => mod(Math.sin(n) * 43758.5, 1);
function ball(ing, x, y, r) {
  g.fillStyle = shade(ing.color, -.1);          // ragged skirt left by the scoop
  for (let i = 0; i < 7; i++) { const a = .25 + i * .44; g.beginPath(); g.arc(x + Math.cos(a) * r * .9, y + Math.sin(a) * r * .84, r * .2, 0, 7); g.fill(); }
  const q = g.createRadialGradient(x - r * .35, y - r * .4, r * .08, x, y, r * 1.05);
  q.addColorStop(0, shade(ing.color, .55)); q.addColorStop(.5, ing.color); q.addColorStop(1, shade(ing.color, -.13));
  g.fillStyle = q; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
  g.fillStyle = shade(ing.color, -.28);
  for (let i = 0; i < 6; i++) { const a = hash(i + 3) * 6.3, d = r * (.25 + .5 * hash(i * 5 + 1)); g.beginPath(); g.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, r * .035, 0, 7); g.fill(); }
}
function bit(ing, i, x, y, z) {
  g.save(); g.translate(x, y); g.rotate(hash(i * 3.3) * 6.3); g.fillStyle = ing.bits[i % ing.bits.length];
  g.beginPath(); g.roundRect(-z / 2, -z * .2, z, z * .4, z * .2); g.fill(); g.restore();
}
function swirl(ing, x, y, hw, bh) {             // one piped ring of whipped cream
  const n = Math.max(2, Math.round(hw / (bh * .55)));
  g.fillStyle = shade(ing.color, -.1); g.beginPath(); g.ellipse(x, y + bh * .12, hw, bh * .6, 0, 0, 7); g.fill();
  for (let i = 0; i <= n; i++) {
    const px = x - hw * .86 + i * hw * 1.72 / n;
    g.save(); g.translate(px, y); g.rotate(.55);
    g.fillStyle = shade(ing.color, -.12); g.beginPath(); g.ellipse(bh * .08, bh * .05, bh * .4, bh * .66, 0, 0, 7); g.fill();
    g.fillStyle = ing.color; g.beginPath(); g.ellipse(0, 0, bh * .36, bh * .62, 0, 0, 7); g.fill(); g.restore();
  }
}
function solid(ing, x, w, top, bot, u, below, last) {
  const mx = x + w / 2, hh = bot - top, deep = !below ? 4 : isSolid(below) ? u * .5 : 0;   // tuck in behind the layer under it
  if (hh < 2) return;
  if (ing.tex === 'scoop') {
    const r = Math.min(u * .68, w * .19), cy = top + r * .86, xs = [-.3, .3, 0];
    g.fillStyle = shade(ing.color, -.07); g.fillRect(x, cy, w, Math.max(0, bot + deep - cy - (below && !deep ? r * .5 : 0)));
    if (below && !deep) for (const k of xs) { g.beginPath(); g.arc(mx + k * w, bot - r * .6, r, 0, 7); g.fill(); }   // floats: rounded undersides in the drink
    for (const k of xs) ball(ing, mx + k * w, cy + (k ? r * .12 : 0), r);
  } else if (ing.tex === 'whip') {
    const rows = 3, bh = u / rows * 1.25;
    g.fillStyle = shade(ing.color, -.06); g.fillRect(x, top + hh * .4, w, hh * .6 + deep);
    for (let i = 0; i < rows; i++) {
      const y = bot - (i + .5) * hh / rows; swirl(ing, mx, y, w * (last ? .5 - i * .1 : .5), bh);
    }
    if (last) {
      swirl(ing, mx, top - u * .06, w * .15, bh * .9);
      g.fillStyle = ing.color; g.beginPath(); g.moveTo(mx - w * .07, top - u * .1); g.quadraticCurveTo(mx - w * .02, top - u * .3, mx + w * .035, top - u * .48); g.quadraticCurveTo(mx + w * .07, top - u * .25, mx + w * .08, top - u * .08); g.fill();
    }
  } else if (ing.tex === 'bits') {
    g.fillStyle = ing.color; g.beginPath(); g.moveTo(x, bot + deep);
    for (let i = 0; i <= 12; i++) g.lineTo(x + w * i / 12, top + u * .06 + Math.abs(Math.sin(i * 1.7)) * u * .1);
    g.lineTo(x + w, bot + deep); g.fill();
    const z = Math.max(5, w * .065), n = Math.round(80 * hh / u);
    for (let i = 0; i < n; i++) bit(ing, i, x + w * (i * .618 % 1), top + u * .08 + hash(i * 12.99) * (hh + deep * .6), z);
  } else {
    g.fillStyle = ing.color; g.beginPath(); g.moveTo(x, bot + deep); g.lineTo(x, top + u * .1);
    g.quadraticCurveTo(mx, top - u * .1, x + w, top + u * .1); g.lineTo(x + w, bot + deep); g.fill();
    g.strokeStyle = '#ffffff55'; g.lineWidth = Math.max(2, u * .07); g.beginPath(); g.moveTo(mx - w * .28, top + u * .2); g.quadraticCurveTo(mx - w * .1, top + u * .1, mx + w * .06, top + u * .12); g.stroke();
  }
}
function drips(ing, x, w, bot, u) {
  g.fillStyle = ing.color; g.fillRect(x, bot - u * .16, w, u * .18);
  [[.2, .3], [.36, .62], [.52, .24], [.66, .5], [.8, .34]].forEach(([k, l]) => {
    const px = x + w * k, z = w * .045;
    g.beginPath(); g.moveTo(px - z * 2, bot); g.quadraticCurveTo(px - z, bot, px - z, bot + u * .14); g.lineTo(px - z, bot + u * l);
    g.arc(px, bot + u * l, z, Math.PI, 0, true); g.lineTo(px + z, bot + u * .14); g.quadraticCurveTo(px + z, bot, px + z * 2, bot); g.fill();
  });
}
function dropping(ing, x, y0, y1, k, u, w, t) {    // what falls from the spout, k = 0..1
  if (ing.tex === 'scoop') { if (k < .6) { const f = k / .6; ball(ing, x, lerp(y0, y1 - u * .4, f * f), Math.min(u * .68, w * .19) * lerp(.45, 1, f)); } }
  else if (ing.tex === 'bits') for (let i = 0; i < 22; i++) { const f = mod(hash(i * 4.1) + k * 2.2, 1); bit(ing, i, x + (hash(i * 9.7) - .5) * w * lerp(.08, .42, f), lerp(y0, y1, f * f), Math.max(5, w * .065)); }
  else { const n = Math.max(1, Math.round((y1 - y0) / (w * .07))); for (let i = 0; i <= n * Math.min(1, k * 4); i++) { const y = y0 + (y1 - y0) * i / n, px = x + Math.sin(i * .9 + t * 16) * w * .015; g.fillStyle = shade(ing.color, i % 2 ? -.1 : 0); g.beginPath(); g.ellipse(px, y, w * .095, w * .055, .3, 0, 7); g.fill(); } }
}
// Footed sundae dish. open raises the mouth so toppings can stand above the rim.
function dishPath(x, y, w, h, inset = 0, open = 0) {
  const l = x + inset, rt = x + w - inset, mx = x + w / 2, b = y + h * .81 - inset;
  g.beginPath(); g.moveTo(l, y - open); g.lineTo(rt, y - open); g.lineTo(rt, y);
  g.bezierCurveTo(rt - w * .04, y + h * .46, rt - w * .12, b, mx + w * .14, b); g.lineTo(mx - w * .14, b);
  g.bezierCurveTo(l + w * .12, b, l + w * .04, y + h * .46, l, y); g.closePath();
}
function drawCup(cup, c, G, t) {
  const w = G.cupW, h = G.cupH, {u, foot} = fill(h), dish = shop.glass === 'sundae';
  let mx = G.cx(c), y = G.cupY;
  g.save();
  if (cup.serve) { const k = ease(cup.serve / SERVE); g.globalAlpha = 1 - k; mx += k * W * .45; }   // slides down the bar
  if (cup.enter) { const k = cup.enter / .25; g.globalAlpha = 1 - k; mx -= k * 40; }
  if (cup.shake) mx += Math.sin(cup.shake * 60) * 4;
  const x = mx - w / 2, by = y + h;
  const mug = shop.glass === 'mug', tumbler = shop.glass === 'tumbler';
  // what the glass stands on
  g.fillStyle = '#0000002e'; g.beginPath(); g.ellipse(mx, by + 9, w * .74, 9, 0, 0, 7); g.fill();
  if (tumbler) {
    g.fillStyle = '#8f5f35'; g.beginPath(); g.ellipse(mx, by + 3, w * .5, 8, 0, 0, 7); g.fill();
    g.fillStyle = '#d6a873'; g.beginPath(); g.ellipse(mx, by, w * .5, 7, 0, 0, 7); g.fill();
    g.lineWidth = Math.max(5, w * .07); g.strokeStyle = shop.accent;                    // straw, leaning clear of the spout
    g.beginPath(); g.moveTo(mx + w * .1, by - h * .2); g.lineTo(mx + w * .52, y - h * .16); g.stroke();
  } else {
  g.fillStyle = '#cdbba2'; g.beginPath(); g.ellipse(mx, by + 4, w * .7, 10, 0, 0, 7); g.fill();
  g.fillStyle = '#fff8ea'; g.beginPath(); g.ellipse(mx, by + 1, w * .7, 9, 0, 0, 7); g.fill();
  g.fillStyle = '#e6d6bd'; g.beginPath(); g.ellipse(mx, by + 1, w * .44, 5, 0, 0, 7); g.fill();
  g.strokeStyle = '#b9b4ab'; g.lineWidth = 4; g.beginPath(); g.moveTo(mx - w * .4, by); g.lineTo(mx - w * .78, by - 5); g.stroke();
  }
  // handle
  const hx = x + w - w * .06;
  if (mug) for (const [col, lw] of [['#fff6e6b0', w * .085], ['#ffffff70', w * .025]]) {
    g.strokeStyle = col; g.lineWidth = lw; g.beginPath(); g.moveTo(hx, y + h * .2);
    g.bezierCurveTo(hx + w * .34, y + h * .16, hx + w * .28, y + h * .62, hx - w * .055, y + h * .62); g.stroke();
  }
  // glass body
  if (dish) {                                   // stem and foot
    g.fillStyle = '#fff6e6a6'; g.beginPath(); g.moveTo(mx - w * .1, y + h * .8); g.quadraticCurveTo(mx - w * .02, y + h * .9, mx - w * .26, by - 2); g.lineTo(mx + w * .26, by - 2); g.quadraticCurveTo(mx + w * .02, y + h * .9, mx + w * .1, y + h * .8); g.fill();
    g.beginPath(); g.ellipse(mx, by - 2, w * .28, 4, 0, 0, 7); g.fill();
    dishPath(x, y, w, h);
  } else glassPath(x, y, w, h);
  g.fillStyle = '#1b130e8c'; g.fill();
  g.save(); if (dish) dishPath(x, y, w, h, 3, h * .2); else glassPath(x, y, w, h, 4, foot);
  if (!dish && isSolid([BY[cup.layers[FULL - 1]] || {}])) g.rect(x + 4, y - h * .2, w - 8, h * .2);
  g.clip();
  const all = cup.layers.map(id => [BY[id], 1]);
  // a scoop only counts once it lands; everything else fills steadily
  if (cup.pour) all.push([cup.ing, cup.ing.tex === 'scoop' ? ease(Math.max(0, (cup.pour - .5) * 2)) : cup.pour]);
  const spans = [];
  let yy = by - foot;
  all.forEach(([ing, amt], n) => {
    const hh = u * amt, top = yy - hh, last = n === all.length - 1, below = all[n - 1], amp = last ? (cup.pour ? 3 : 1.2) : 0;
    spans.push([ing, top, yy, below, last]);
    if (isSolid([ing])) { yy = top; return; }
    const dip = isSolid(below) ? u * .5 : 1;    // run down between the scoops below
    g.fillStyle = ing.color; g.beginPath(); g.moveTo(x, yy + dip);
    for (let i = 0; i <= 10; i++) g.lineTo(x + w * i / 10, top + Math.sin(i * .9 + t * (cup.pour ? 14 : 3)) * amp);
    g.lineTo(x + w, yy + dip); g.fill();
    if (n && !isSolid(below)) {                                    // layers bleed together a little
      const q = g.createLinearGradient(0, yy - 7, 0, yy + 7), under = below[0].color;
      q.addColorStop(0, ing.color); q.addColorStop(1, under); g.fillStyle = q; if (hh > 8) g.fillRect(x, yy - 7, w, 14);
    }
    if (hh > 6) texture(ing, x, w, top, yy, hh, t);
    yy = top;
  });
  for (const [ing, a, b, below, last] of [...spans].reverse()) if (isSolid([ing])) solid(ing, x, w, a, b, u, below, last);
  for (const [ing, a, b, below] of spans) if (ing.tex === 'sauce' && below && b - a > u * .5) drips(ing, x, w, b, u);
  g.restore();
  if (cup.pour && DROPS.has(cup.ing.tex)) dropping(cup.ing, mx, G.ringY + G.ry + G.nh * 1.16, by - foot - u * (cup.layers.length + (cup.ing.tex === 'scoop' ? .6 : cup.pour)), cup.pour, u, w, t);
  // thick glass foot, highlights, outline
  g.save(); if (dish) dishPath(x, y, w, h); else glassPath(x, y, w, h);
  g.clip();
  if (!dish) { g.fillStyle = '#fff3dc66'; g.fillRect(x, by - foot, w, foot); }
  g.fillStyle = '#ffffff3d'; g.beginPath(); g.moveTo(x + w * .09, y); g.lineTo(x + w * .17, y); g.lineTo(x + w * .28, by - foot); g.lineTo(x + w * .22, by - foot); g.fill();
  g.restore();
  if (dish) dishPath(x, y, w, h); else glassPath(x, y, w, h);
  g.lineWidth = 2.5; g.strokeStyle = '#fff6e6d9'; g.lineJoin = 'round'; g.stroke();
  g.lineWidth = 4; g.strokeStyle = '#fffaf0'; g.beginPath(); g.moveTo(x - 1, y); g.lineTo(x + w + 1, y); g.globalAlpha *= all.length === FULL && isSolid(all[FULL - 1]) ? .45 : 1; g.stroke();
  // steam
  if (mug && all.length && !cup.pour && !cup.serve) {
    g.lineWidth = 5; g.strokeStyle = '#ffffff30';
    for (let i = -1; i <= 1; i += 2) {
      g.beginPath();
      for (let j = 0; j <= 10; j++) g.lineTo(mx + i * w * .24 + Math.sin(j * .6 + t * 2.4 + i) * 5, y - 6 - j * 3.4);
      g.stroke();
    }
  }
  g.restore();
}

/* ---------- the shop (static, redrawn on resize) ---------- */
function drawBg(st, d) {
  const cvb = $('bg'), b = cvb.getContext('2d'), w = innerWidth, h = innerHeight, cx = st.left + st.width / 2;
  cvb.width = w * d; cvb.height = h * d; b.setTransform(d, 0, 0, d, 0, 0);
  const R = (x, y, ww, hh, r, f) => { b.fillStyle = f; b.beginPath(); b.roundRect(x, y, ww, hh, r); b.fill(); };
  const E = (x, y, rx, ry, f, a0 = 0, a1 = 7) => { b.fillStyle = f; b.beginPath(); b.ellipse(x, y, rx, ry, 0, a0, a1); b.fill(); };
  const top = st.bottom - 30, G = geo();       // back edge of the counter
  // painted wall over glazed subway tile
  b.fillStyle = shop.wall; b.fillRect(0, 0, w, h);
  const ty = st.top + G.ringY + G.ry + 6, tw = 62, th = 28, tones = [0, .04, -.05, .07].map(a => shade(shop.tile, a));
  b.fillStyle = shade(shop.wall, .05); b.fillRect(0, ty, w, top - ty);
  for (let j = 0, y = top - th; y > ty - th; y -= th, j++)
    for (let i = -1; i < w / tw + 1; i++) {
      const yy = Math.max(y, ty), x = i * tw + (j % 2 ? tw / 2 : 0) + mod(cx, tw);
      R(x + 1.5, yy + 1.5, tw - 3, Math.max(1, y + th - yy - 3), 3, tones[mod(i * 7 + j * 5 + i * j, 4)]);
      b.fillStyle = '#ffffff14'; b.fillRect(x + 5, yy + 4, tw - 12, 2);
    }
  R(-5, ty - 9, w + 10, 11, 0, '#8d5832'); b.fillStyle = '#c08650'; b.fillRect(0, ty - 9, w, 3);
  const glow = (x, y, r, a) => { const q = b.createRadialGradient(x, y, 0, x, y, r); q.addColorStop(0, `rgba(255,206,130,${a})`); q.addColorStop(1, 'rgba(255,206,130,0)'); b.fillStyle = q; b.fillRect(x - r, y - r, r * 2, r * 2); };
  glow(cx, top - G.cupH * .5, Math.max(260, st.width * .6), .34);
  // the feed pipe drops from the order rail, behind the tickets
  const oy = $('orders').getBoundingClientRect().top, cq = b.createLinearGradient(cx - 14, 0, cx + 14, 0);
  [[0, '#8d4522'], [.35, '#ffb27a'], [.6, '#d5753c'], [1, '#7c3a1b']].forEach(([o, c]) => cq.addColorStop(o, c));
  b.fillStyle = cq; b.fillRect(cx - 14, oy, 28, st.top - oy + 1);
  // counter top
  b.fillStyle = '#c98f57'; b.fillRect(0, top, w, 40); b.fillStyle = '#e6b27a'; b.fillRect(0, top, w, 4);
  b.strokeStyle = '#a96f3d66'; b.lineWidth = 1.5;
  for (let i = 0; i < w / 90; i++) { b.beginPath(); b.moveTo(i * 97 + 10, top + 11 + (i * 7) % 14); b.lineTo(i * 97 + 60 + (i * 31) % 40, top + 11 + (i * 7) % 14); b.stroke(); }
  // to-go cups on the left, a treat on the right
  const u = Math.min(st.width * .2, G.cupH * .52, 110), base = top + 14, lx = st.left + st.width * .14, rx = st.left + st.width * .86;
  const shadow = (x, ww) => E(x, base, ww, 5, '#0000002b');
  shadow(lx, u * .42);
  for (let i = 3; i >= 0; i--) {
    const y = base - u * .62 - i * u * .13, a = u * .33, z = u * .23;
    b.fillStyle = i % 2 ? '#efe0c8' : '#fff4e0'; b.beginPath(); b.moveTo(lx - a, y); b.lineTo(lx + a, y); b.lineTo(lx + z, y + u * .62); b.lineTo(lx - z, y + u * .62); b.fill();
    R(lx - a - 2, y - 3, a * 2 + 4, 6, 3, '#d9c4a3');
  }
  b.fillStyle = shop.accent; b.beginPath(); b.moveTo(lx - u * .3, base - u * .46); b.lineTo(lx + u * .3, base - u * .46); b.lineTo(lx + u * .26, base - u * .16); b.lineTo(lx - u * .26, base - u * .16); b.fill();
  if (shop.machine === 'espresso') bean(b, lx, base - u * .31, u * .085, '#fff0d8', shop.accent); else E(lx, base - u * .31, u * .09, u * .09, '#fff0d8');
  shadow(rx, u * .56);
  R(rx - u * .08, base - u * .2, u * .16, u * .18, 2, '#e9d8bd'); E(rx, base - 2, u * .26, 5, '#e9d8bd'); E(rx, base - u * .2, u * .52, u * .07, '#fff4e0');
  const pile = [[-.27, -.3], [0, -.3], [.27, -.3], [-.13, -.5], [.14, -.5]];
  if (shop.snack === 'croissant') for (const [ox, oy] of [[-.2, -.29], [.2, -.29], [0, -.43]]) croissant(b, rx + ox * u, base + oy * u, u * .19);
  if (shop.snack === 'cupcake') for (const [ox, oy] of [[-.22, -.22], [.22, -.22]]) cupcake(b, rx + ox * u, base + oy * u, u * .36, shop.accent);
  if (shop.snack === 'fruit') pile.forEach(([ox, oy], i) => { const c = shop.fruit[i % shop.fruit.length], z = u * .145; E(rx + ox * u, base + oy * u, z, z, c); E(rx + ox * u - z * .3, base + oy * u - z * .35, z * .25, z * .2, '#ffffff70'); E(rx + ox * u + 1, base + oy * u - z, z * .3, z * .16, '#5b8f3a'); });
  else {
  b.fillStyle = '#ffffff1f'; b.strokeStyle = '#ffffff80'; b.lineWidth = 2;
  b.beginPath(); b.moveTo(rx - u * .45, base - u * .21); b.lineTo(rx - u * .45, base - u * .42); b.arc(rx, base - u * .42, u * .45, Math.PI, 0); b.lineTo(rx + u * .45, base - u * .21); b.closePath(); b.fill(); b.stroke();
  E(rx, base - u * .91, u * .06, u * .06, '#d98f4f');
  }
  // wide screens get the rest of the shop either side
  const m = st.left;
  if (m < 190) return;
  const L = m / 2, Rr = w - m / 2, sw = Math.min(m - 50, 300);
  for (const x of [L, Rr]) {
    b.strokeStyle = '#1a120d'; b.lineWidth = 3; b.beginPath(); b.moveTo(x, 0); b.lineTo(x, h * .1); b.stroke();
    glow(x, h * .19, 230, .5);
    E(x, h * .1 + 38, 15, 15, '#fff0c4');
    b.fillStyle = '#c4773f'; b.beginPath(); b.moveTo(x - 46, h * .1 + 36); b.quadraticCurveTo(x - 40, h * .1, x, h * .1 - 4); b.quadraticCurveTo(x + 40, h * .1, x + 46, h * .1 + 36); b.fill();
    b.fillStyle = '#f0ab74'; b.fillRect(x - 46, h * .1 + 33, 92, 4);
  }
  const sy = Math.min(ty + 62, h * .56);
  for (const x of [L, Rr]) { R(x - sw / 2, sy, sw, 12, 2, '#9a6238'); b.fillStyle = '#c98f57'; b.fillRect(x - sw / 2, sy, sw, 3); for (const k of [-1, 1]) R(x + k * sw * .36 - 3, sy + 12, 6, 16, 2, '#1a120d'); }
  const mug = (x, y, z, c) => { b.strokeStyle = c; b.lineWidth = z * .16; b.beginPath(); b.arc(x + z * .5, y - z * .42, z * .22, -1.6, 1.6); b.stroke(); R(x - z * .45, y - z * .85, z * .95, z * .85, [3, 3, z * .25, z * .25], c); b.fillStyle = '#ffffff30'; b.fillRect(x - z * .3, y - z * .75, z * .1, z * .55); };
  ['#f3dfc0', '#d9654a', '#f3dfc0', '#e8b04f'].forEach((c, i) => mug(L + (i - 1.5) * sw * .235, sy, 40, c));
  const jar = (x, c) => { R(x - 23, sy - 58, 46, 58, 7, '#ffffff38'); R(x - 20, sy - 42, 40, 39, 5, c); R(x - 20, sy - 68, 40, 12, 4, '#c98f57'); };
  [2, 1, 0].forEach((n, i) => jar(Rr + sw * (-.32 + i * .24), ING[n].color));
  plant(b, Rr + sw * .37, sy, 30);
  // shop sign
  const gy = h * .1 + 66, gh = Math.min(64, sy - gy - 62);
  if (gh > 34) {
    R(L - sw / 2 + 6, gy, sw - 12, gh, 10, '#5f3720'); R(L - sw / 2 + 11, gy + 5, sw - 22, gh - 10, 7, '#fff1dc');
    b.fillStyle = '#4a2614'; b.textAlign = 'center'; b.textBaseline = 'middle';
    b.font = `800 ${Math.min(27, (sw - 40) / shop.name.length * 1.65)}px ui-rounded,"SF Pro Rounded","Arial Rounded MT Bold",system-ui`; b.fillText(shop.name, L, gy + gh / 2 + 1);
  }
  // the shop's equipment sits on the counter
  const mw = Math.min(sw * .95, 240), mh = Math.min(150, (top - sy) * .72), x0 = L - mw / 2, y0 = base - mh;
  shadow(L, mw * .54);
  if (shop.machine === 'taps') {                // drink taps, one handle per ingredient
    R(x0, base - mh * .2, mw, mh * .2, 6, '#d8d2c6'); R(x0 + mw * .42, base - mh * .72, mw * .16, mh * .54, 4, '#b9602f');
    R(x0 + 6, base - mh * .82, mw - 12, mh * .2, mh * .1, '#d5753c'); R(x0 + 14, base - mh * .79, mw - 28, mh * .05, 3, '#ffb27a');
    ING.forEach((g, i) => { const tx = x0 + mw * (.1 + i * .16); R(tx - 4, base - mh * .64, 8, mh * .16, 2, '#e9e3d6'); R(tx - 8, base - mh, 16, mh * .24, 6, g.color); });
  } else if (shop.machine === 'freezer') {      // ice cream display case
    R(x0, base - mh * .5, mw, mh * .5, 8, '#f6e3ea'); R(x0, base - mh * .16, mw, mh * .07, 0, shop.accent);
    const tubs = ING.filter(g => g.tex === 'scoop').map(g => g.color).concat('#8a5a3c', '#a8dcc0'), tw = (mw - 24) / tubs.length;
    tubs.forEach((c, i) => { const m = x0 + 12 + tw * (i + .5), y = base - mh * .5; for (const [k, l] of [[-.2, .06], [.2, .06], [0, .14]]) { E(m + k * tw, y - mh * l, tw * .3, tw * .3, c); E(m + k * tw - tw * .1, y - mh * l - tw * .1, tw * .08, tw * .06, '#ffffff80'); } R(m - tw * .46, y - mh * .06, tw * .92, mh * .14, 4, '#d8d2c6'); });
    b.fillStyle = '#ffffff26'; b.strokeStyle = '#ffffff99'; b.lineWidth = 2; b.beginPath(); b.moveTo(x0 + 3, base - mh * .46); b.lineTo(x0 + 3, base - mh * .72); b.quadraticCurveTo(x0 + 3, base - mh, x0 + mh * .3, base - mh); b.lineTo(x0 + mw - 3, base - mh); b.lineTo(x0 + mw - 3, base - mh * .46); b.closePath(); b.fill(); b.stroke();
  } else if (shop.machine === 'blender') {
    [[.27, 0, 1], [.73, 3, 4]].forEach(([k, a, c]) => {
      const m = x0 + mw * k, z = mh * .3, jb = base - mh * .3, jt = base - mh * .92, ym = lerp(jb, jt, .45), poly = (y1, y2, f) => { const e = y => z * lerp(.72, 1, (jb - y) / (jb - jt)); b.fillStyle = f; b.beginPath(); b.moveTo(m - e(y1), y1); b.lineTo(m + e(y1), y1); b.lineTo(m + e(y2), y2); b.lineTo(m - e(y2), y2); b.fill(); };
      R(m - z, base - mh * .3, z * 2, mh * .3, 8, '#2a211c'); E(m, base - mh * .14, 8, 8, '#d8d2c6');
      poly(jb, jt, '#ffffff38'); poly(jb, ym, ING[a].color); poly(ym, lerp(jb, jt, .8), ING[c].color);
      R(m - z * 1.05, jt - 9, z * 2.1, 12, 4, '#2a211c');
    });
  } else {
  shadow(L, mw * .54);
  R(x0, y0, mw, mh * .46, 10, '#c9452f'); R(x0 + 10, y0 + mh * .4, mw - 20, mh * .5, 0, '#3a2a22'); R(x0, base - mh * .16, mw, mh * .16, 5, '#d8d2c6');
  R(x0 - 4, y0 - 6, mw + 8, 9, 4, '#e9e3d6'); R(x0 + 14, y0 + mh * .14, mw - 28, mh * .15, 6, '#e9e3d6');
  for (const k of [.27, .73]) { const gx = x0 + mw * k; R(gx - 19, y0 + mh * .42, 38, mh * .1, 3, '#d8d2c6'); R(gx - 4, y0 + mh * .52, 8, mh * .09, 2, '#d8d2c6'); R(gx + 14, y0 + mh * .455, 28, 8, 4, '#16100c'); mug(gx - 2, base - mh * .16, mh * .2, '#fff4e0'); }
  }
  if (shop.machine === 'espresso') {
  const gx = Rr - sw * .18; shadow(gx, 42);
  R(gx - 30, base - mh * .6, 60, mh * .6, 8, '#2a211c'); b.fillStyle = '#5a321c'; b.beginPath(); b.moveTo(gx - 38, base - mh); b.lineTo(gx + 38, base - mh); b.lineTo(gx + 20, base - mh * .6); b.lineTo(gx - 20, base - mh * .6); b.fill();
  R(gx - 41, base - mh - 6, 82, 9, 4, '#c98f57'); R(gx - 9, base - mh * .42, 18, 14, 3, '#d8d2c6');
  const bx = Rr + sw * .22, bh = mh * .68; shadow(bx, 40);
  R(bx - 34, base - bh, 68, bh, 5, '#d2a874'); R(bx - 34, base - bh, 68, 13, 3, '#a97b48'); R(bx - 24, base - bh * .66, 48, bh * .42, 4, '#fff4e0'); bean(b, bx, base - bh * .45, 11, '#5a321c', '#fff4e0');
  } else {                                      // a crate of the day's produce
    const kw = Math.min(sw * .8, 200), kh = mh * .42, cols = shop.fruit || ['#d4213f', '#ef5f8d', '#ff9320'];
    shadow(Rr, kw * .54);
    for (let i = 0; i < 11; i++) { const z = kw * .085, up = i > 5; E(Rr - kw * .42 + (up ? (i - 6) * .19 + .04 : i * .168) * kw, base - kh - (up ? z * 1.5 : z * .2), z, z, cols[i % cols.length]); }
    for (let i = 0; i < 3; i++) R(Rr - kw / 2, base - kh + i * kh / 3 + 1, kw, kh / 3 - 3, 3, i % 2 ? '#b98149' : '#c98f57');
    for (const k of [-1, 1]) R(Rr + k * kw * .47 - 5, base - kh, 10, kh, 2, '#8d5832');
  }
}
function bean(b, x, y, r, c, line) {
  b.save(); b.translate(x, y); b.rotate(.5); b.fillStyle = c; b.beginPath(); b.ellipse(0, 0, r, r * 1.4, 0, 0, 7); b.fill();
  b.strokeStyle = line; b.lineWidth = r * .25; b.beginPath(); b.moveTo(0, -r * 1.3); b.quadraticCurveTo(r * .5, 0, 0, r * 1.3); b.stroke(); b.restore();
}
function cupcake(b, x, y, z, c) {
  b.fillStyle = '#c98f57'; b.beginPath(); b.moveTo(x - z * .42, y - z * .5); b.lineTo(x + z * .42, y - z * .5); b.lineTo(x + z * .3, y); b.lineTo(x - z * .3, y); b.fill();
  [[.48, .56], [.36, .8], [.2, 1]].forEach(([r, h], i) => { b.fillStyle = shade(c, i * .18); b.beginPath(); b.ellipse(x, y - z * h, z * r, z * .19, 0, 0, 7); b.fill(); });
  b.fillStyle = '#d4213f'; b.beginPath(); b.arc(x, y - z * 1.22, z * .1, 0, 7); b.fill();
}
function croissant(b, x, y, r) {
  [-2, 2, -1, 1, 0].forEach(i => { b.fillStyle = i % 2 ? '#c9772e' : '#e09a45'; b.beginPath(); b.ellipse(x + i * r * .42, y + Math.abs(i) * r * .13, r * .36, r * (.62 - Math.abs(i) * .13), i * .3, 0, 7); b.fill(); });
}
function plant(b, x, y, z) {
  for (let i = -3; i <= 3; i++) { b.fillStyle = i % 2 ? '#7fae62' : '#94c274'; b.save(); b.translate(x, y - z * .8); b.rotate(i * .38); b.beginPath(); b.ellipse(0, -z * .7, z * .2, z * .75, 0, 0, 7); b.fill(); b.restore(); }
  b.fillStyle = '#d9784f'; b.beginPath(); b.moveTo(x - z * .5, y - z * .85); b.lineTo(x + z * .5, y - z * .85); b.lineTo(x + z * .36, y); b.lineTo(x - z * .36, y); b.fill();
}

/* ---------- input ---------- */
function bindInput() {
  setMuted(muted);
  $('mute').onclick = e => { setMuted(!muted); e.currentTarget.blur(); };
  onPress('lever', () => { if (!paused) tap(0); });
  onPress('rev', () => { if (!paused) reverse(); });
  $('dump').onclick = e => { dump(0); e.currentTarget.blur(); };
  cv.addEventListener('pointerdown', e => {
    if (paused) return;
    const b = cv.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top, G = geo();
    if (Math.abs(x - W / 2) < G.cupW * .9 && y > G.ringY + G.ry + G.nh) tap(0);
  });
  addEventListener('keydown', e => {
    if (e.repeat || e.metaKey || e.ctrlKey) return;
    const k = e.key.toLowerCase();
    if (k === 'm') return setMuted(!muted);
    if (!S.on || paused) return;
    if (k === ' ') { e.preventDefault(); tap(0); }
    else if (k === 'r') reverse();
    else if (k === 'd') dump(0);
  });

}

/* ---------- sound ---------- */
let ac, muted = false;
try { muted = localStorage.getItem('pourdecisions:muted') === '1'; } catch {}
function setMuted(on) {
  muted = on;
  try { localStorage.setItem('pourdecisions:muted', on ? '1' : '0'); } catch {}
  $('mute').classList.toggle('off', on); $('mute').setAttribute('aria-pressed', on);
}
function audio() { try { ac = ac || new (window.AudioContext || webkitAudioContext)(); ac.resume(); } catch {} }
function tone(f, d, type = 'sine', v = .12, at = 0, to = f) {
  if (!ac || muted) return;
  const o = ac.createOscillator(), a = ac.createGain(), t = ac.currentTime + at;
  o.type = type; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(to, t + d);
  a.gain.setValueAtTime(v, t); a.gain.exponentialRampToValueAtTime(.001, t + d);
  o.connect(a).connect(ac.destination); o.start(t); o.stop(t + d);
}
function noise(d, f, v) {
  if (!ac || muted) return;
  const n = ac.sampleRate * d | 0, b = ac.createBuffer(1, n, ac.sampleRate), q = b.getChannelData(0);
  for (let i = 0; i < n; i++) q[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * i / n);
  const s = ac.createBufferSource(), l = ac.createBiquadFilter(), a = ac.createGain();
  s.buffer = b; l.type = 'bandpass'; l.frequency.value = f; a.gain.value = v;
  s.connect(l).connect(a).connect(ac.destination); s.start();
}
const sfx = {
  pour: ing => { if (ing.tex === 'scoop') return tone(210, .13, 'sine', .22, .14, 90); if (ing.tex === 'bits') return noise(.3, 5200, .3);
    noise(.34, ing.tex === 'foam' || ing.tex === 'whip' ? 3800 : ing.tex === 'fizz' ? 2600 : 900, .3); tone(260, .3, 'sine', .05, 0, 520); },
  ding: () => { tone(880, .25, 'triangle', .16); tone(1320, .4, 'triangle', .14, .09); },
  win:  () => [660, 880, 1100, 1320].forEach((f, i) => tone(f, .35, 'triangle', .14, i * .11)),
  no:   () => { tone(233, .12, 'sine', .13); tone(185, .18, 'sine', .11, .1); },
  miss: () => { tone(392, .22, 'triangle', .08); tone(311, .4, 'triangle', .07, .17); },
  dump: () => noise(.3, 450, .4),
  click:() => tone(520, .06, 'triangle', .1),
};

/* ---------- boot ---------- */
boot();
requestAnimationFrame(frame);
