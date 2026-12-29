# Pour Decisions

Pour Decisions is a daily arcade game for Reddit. Each day a different drink shop opens as a new post: an iced tea stand on Sunday, a coffee shop on Monday, then boba, juice, sodas, mocktails and sundaes. A copper pipe turns six ingredients over your glass. Pour them in the right order to fill orders, and race to $100.

It is made for any community that enjoys quick daily games. Everyone who opens a post gets the same shop and the same orders, so times can be compared fairly.

## How to play

1. Open the post and tap **Open the shop**.
2. Read the order tickets at the top. Build each drink from the bottom layer up. The right layers in the wrong order still sell, for half the price and tip.
3. **Pull the lever** (or tap the glass) to pour whatever is above it.
4. The **round arrow button** reverses the pipe.
5. **Dump** empties the glass, but costs $2 a layer.
6. Serve quickly for bigger tips. Customers who wait too long walk out.

Your time to reach $100 is your score. You get one scored try per post, and unlimited practice after that. If you leave partway through, your run waits for you.

On a keyboard: Space pours, R reverses, D dumps, M mutes.

## Leaderboard and streaks

- Logged-in players appear on that day's leaderboard, fastest first, five to a page, with their snoovatars. Once you finish, your own rank is always shown, even if you're far down the list.
- Playing each day's shop on its own day builds a streak.
- You can play logged out. Log in afterwards to add your time to the leaderboard.

## For moderators

Install the app and it posts that day's shop straight away, then a new one every day at 05:00 UTC. There is nothing to configure. To post today's shop again, open the subreddit menu and choose **Post today's shop**. Both posts share one leaderboard and one number.

Posts are numbered as they are created: the first day posted in your subreddit is #1, the next is #2, and so on.

## Data

For each player the app stores their Reddit user id, their run and result for each day, and their streak. Usernames and snoovatars are looked up from the id and kept for a day at most. Players whose accounts are gone are left off the leaderboard. The data is kept in the app's own Reddit-hosted storage and used only to run the game. Nothing is sent outside Reddit.

## Development

| Command | What it does |
| --- | --- |
| `npm run local` | Play at http://localhost:7474 with Reddit and Redis faked in memory. Add `?guest` to be logged out, or `?day=2026-12-29` to open another day's post. |
| `npm test` | Type check and server tests |
| `npm run dev` | Playtest on Reddit in your test subreddit |
| `npm run launch` | Test, then submit to Reddit for review |

In a subreddit whose name ends in `_dev`, and in local play, a **Test** button lets you switch shops, finish a run instantly and reset your data. It never appears anywhere else, and the server refuses those requests.

- `src/shared`: shop menus, and the date and score rules both sides use
- `src/client/main.js`: the game and the in-feed splash screen
- `src/server/app.ts`: scores, streaks, leaderboard and daily posts
- `public`: pages and styles
- `dev`: local runner and fakes
