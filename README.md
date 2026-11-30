# Chess Online

Play chess online in the browser. Join an open game from the lobby, post your own, or send a private link to a friend.

- **Open games lobby:** the home page shows a live list of public games waiting for an opponent. Click Join to play. A game drops off the list once someone joins, or if its creator closes the page.
- **Public or private:** public games are listed in the lobby; private games can only be joined with the link.
- **Nicknames:** pick a display name (or roll a random one). It's remembered in your browser. No accounts or passwords.
- **Accounts (optional):** sign up with a username and password. Guests can still play casual games.
- **Ratings:** rated games update separate Bullet, Blitz, Rapid and Classical ratings using Glicko-2 (the system Lichess uses). A "?" marks a provisional rating that hasn't settled yet. Games that end before both players move don't count.
- **Game history and profiles:** every finished game involving an account is saved, including variant games and games against Stockfish on the Analysis page. Log in partway through a casual game and it's saved to your account. Profiles show ratings, win/draw/loss records and recent games, and any saved game can be reopened and reviewed.
- **Leaderboard** for each speed.
- **Move review:** step through the game with the step buttons, the arrow keys, or by clicking a move. Works during a game too; touch the board or press "Back to the game" to return.
- **Stockfish game review:** after a game ends, Stockfish analyses every move. You get each player's accuracy, brilliant moves (!!), inaccuracies (?!), mistakes (?) and blunders (??), an evaluation graph and bar, and an arrow showing the engine's best move. It runs in your browser, so it costs the server nothing, and it's locked during play so nobody can use it to cheat.
- **Analysis board:** move pieces freely with Stockfish's top 3 lines, eval bar and arrows updating live. Load any PGN or FEN, or open a finished game from its review panel.
- **Play vs Stockfish** at 8 levels, with take-backs.
- **Variants** (casual only):
  - *Hidden Queen:* each player keeps their normal queen and, before their first move, secretly picks one pawn to be a second, hidden queen. It moves like a pawn or a queen and looks like a pawn to the opponent. It's revealed when it makes a non-pawn move, reaches the last rank, gives check, or blocks an opponent's move (a move it makes illegal is refused, the queen is revealed and the opponent moves again). If it's captured while hidden, nobody learns it was a queen until the game ends.
  - *Hidden Queen (No Check):* the same, but with no check or checkmate. Nothing is announced and any move is allowed, even walking into a hidden queen's line of fire, so testing moves gives nothing away. Capture the king to win.
  - *Crazyhouse:* captured pieces switch sides and go into your pocket. On your turn, either move a piece or drop one from your pocket onto any empty square (drops can give check or mate; pawns can't be dropped on the first or last rank). A captured promoted piece goes back to the pocket as a pawn, and dropped rooks can't castle. Click a piece in your pocket, then a highlighted square, to drop it.
  - *Hidden King:* there are no kings on the board. Before the first move, each player secretly picks one of their pieces (pawns included) as their king. Capture your opponent's hidden king to win; there's no check. Both are revealed when the game ends.
  - *Hidden King (Swap):* the same, plus once per game, as your move, you can make another of your pieces your king. That piece becomes a visible king that moves only like a king and is now the one that must not be captured; the old one becomes an ordinary piece again.
  - *Fog of War:* you only see squares your pieces can reach. There's no check; capture the king to win.
- **Challenges:** the lobby lists who's online. Challenge someone directly with a time control, colour, variant and rated/casual; they get an Accept/Decline pop-up on any page.
- **Premoves:** queue a move while your opponent thinks. It plays instantly if it's still legal.
- **Drawings:** right-click a square for a circle, right-drag for an arrow. Hold Shift (red), Alt (blue) or both (yellow) for other colours. Left-click clears them.
- **Coaching:** in casual games, invite a coach with a private link. They watch from your side and you both see each other's drawings live. Your opponent is told a coach is watching.
- **GIF reactions:** build your own GIF collection from GIPHY or Tenor links and send them during games. Star one as your victory GIF and it plays when you win. Only GIPHY/Tenor images are accepted, and anyone can turn GIFs off.
- **Draw offer limit:** 3 offers per player per game, and after one is declined you wait 10 moves before offering again.
- **Settings (gear icon):** 9 piece sets, 7 board colours, move sounds, premoves, blindfold mode (hides the pieces on your screen) and GIFs on/off. Saved in your browser.

- Moves sync live over WebSockets, and the server checks every move with [chess.js](https://github.com/jhlywa/chess.js), so nobody can cheat by editing their browser.
- Optional clocks (3+2, 5+0, 10+0, 15+10, 30+0, or custom), run by the server.
- Click or drag to move, with legal-move dots, check highlight, and a promotion picker.
- Resign, draw offers, and rematch (colours swap).
- Refresh or lose connection and you're put back in your seat. Extra people who open the link watch as spectators.
- Works on phones.

Games are kept in memory, so they disappear when the server restarts. Games idle for 24 hours are removed.

## Run it locally

You need Node.js 18 or newer.

```bash
npm install
npm run build   # bundles the Neon Auth and Realtime browser code into public/build
npm start
```

Open http://localhost:3000. To test online play by yourself, open the invite link in a private window.

Without Neon settings the app runs in guest-only mode: no accounts, ratings or saved games. To turn everything on, use the Neon project's variables:

```bash
neon env pull          # writes DATABASE_URL, NEON_AUTH_*, NEON_REALTIME_*, AWS_* to .env.local
node --env-file=.env.local server.js
```

Tables are created automatically on startup. `.env.local` holds secrets and is git-ignored.

## Neon services

The app uses four Neon services, declared in `neon.ts` and provisioned with `neon deploy`:

| Service | Used for | Code |
| --- | --- | --- |
| **Postgres** | Players, ratings, sessions and game history. `pg` (node-postgres) pool on the pooled `DATABASE_URL`; tables are set up over the direct `DATABASE_URL_UNPOOLED`. | `db.js`, `store.js` |
| **Neon Auth** (Managed Better Auth) | Sign-up and login with email and password. The browser signs in with `@neon/auth`, then trades its JWT (checked against Neon's JWKS) for the app's own session cookie. | `src/client/neon-auth.js`, `auth.js`, `neon-services.js` |
| **Realtime** | The leaderboard is a live SQL query: it updates on screen the moment a rated game finishes. The server seals the query; the browser subscribes with `@neon/realtime`. | `src/client/live.js`, `public/leaderboard.html`, `neon-services.js` |
| **Object Storage** | Profile pictures, in the private `uploads` bucket, shown through short-lived signed links. | `neon-services.js`, `public/profile.html` |

Each service switches on only when its variables are set, so the app still starts without them.

## Put it online

The game runs on [Render](https://render.com) (it needs a server that stays running, so static or serverless hosts won't work), with everything stored in Neon.

### 1. Neon

The Neon project is already set up (`neon.ts`). To apply changes to it:

```bash
npm i -g neon@latest
neon login
neon deploy            # provisions what neon.ts declares and refreshes .env.local
```

### 2. Deploy on Render

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/michaelogclarke/chess)

1. Sign up at [render.com](https://render.com) with your GitHub account.
2. Click the button above, or in Render choose **New → Blueprint** and pick this repo.
3. When Render asks for the environment variables, copy each value from your `.env.local`: `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `NEON_AUTH_BASE_URL`, `NEON_AUTH_JWKS_URL`, `NEON_REALTIME_URL`, `NEON_REALTIME_SECRET`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_ENDPOINT_URL_S3`, `AWS_REGION`.
4. Click **Apply**. Render builds (`npm install && npm run build`) and starts the game, and gives you a URL like `https://chess-online-xxxx.onrender.com`.

If the service already exists, add the same variables under **Environment** and save; it redeploys by itself.

### 3. Tell Neon about your Render address

Neon only accepts logins and live connections from addresses it trusts. With your Render URL:

```bash
neon neon-auth domain add https://chess-online-xxxx.onrender.com
APP_ORIGIN=https://chess-online-xxxx.onrender.com neon deploy --update-existing
```

The first command lets the login page talk to Neon Auth; the second adds the address to Realtime's allowed origins in `neon.ts`.

If the repo is private, the Deploy button may not work. Use **New → Blueprint** instead, and give Render access to the repo when it asks.

### Free tier limits

- Render's free tier sleeps after about 15 minutes with no visitors. The first visit afterwards takes around 30 seconds, and games **in progress** are lost (finished games are safe in the database). The Starter plan (about $7/month) keeps it always on.
- Neon's free tier pauses the database when idle and wakes it in about a second, so you won't notice.

### Quick test without hosting

Run `npm start` on your computer, then in another terminal run `npx localtunnel --port 3000`. It prints a temporary public URL you can send to a friend. It works while your computer stays on.

## Tests

```bash
npm run build
npm test                 # rules unit tests + browser tests (starts its own server)
npm run test:unit        # just the fast rules tests
TEST_DATABASE_URL=postgres://user:pass@localhost/chess npm test   # also tests games surviving a restart
```

The browser tests use Playwright's Chromium (`npx playwright install chromium` once). GitHub runs everything on every push (`.github/workflows/test.yml`).

## How it works

| File | What it does |
| --- | --- |
| `server.js` | Express + Socket.IO server. Creates games, gives out seats, validates moves, runs clocks, and ends games. |
| `db.js` | Postgres connection (pooled for queries, direct for table setup). |
| `auth.js` | Trades a Neon Auth login for an app session; sessions and logout. |
| `neon-services.js` | Neon Auth token checks, Realtime query sealing, Object Storage for avatars. |
| `neon.ts` | Neon services this app uses (`neon deploy` applies it). |
| `src/client/` | Browser code for Neon Auth and Realtime, bundled by `npm run build`. |
| `store.js` | Saving games, updating ratings, leaderboard and profile queries. |
| `glicko2.js` | The Glicko-2 rating calculation. |
| `public/index.html` | Lobby: nickname, live list of open games, and the create-game form. |
| `public/login.html`, `public/leaderboard.html`, `public/profile.html` | Account, leaderboard and player pages. |
| `public/nav.js` | The top bar shared by every page. |
| `public/game.html`, `public/app.js` | Game page: draws the board, handles input, shows clocks, move list and buttons. |
| `public/review.js` | Game review maths: replays moves, grades each one, works out accuracy. |
| `public/engine.js` | Runs Stockfish in a Web Worker and talks to it. |
| `variants.js` | Hidden Queen, Fog of War and Crazyhouse rules, and what each player is allowed to see. Crazyhouse rules come from [chessops](https://github.com/niklasf/chessops) (GPLv3). |
| `public/analysis.html`, `public/analysis.js` | Analysis board and play vs Stockfish. |
| `public/challenge.js` | Online presence and challenge pop-ups. |
| `public/style.css` | Styles. |
| `public/pieces/` | SVG piece images. |
| `render.yaml` | Render deployment settings. |

Each player gets a secret seat token, saved in their browser. It's how the server knows who you are when you reconnect. The shareable link doesn't contain it, so sharing the link can't give away your seat. Logged-in players also get their seat back from any device.

## Credits

Piece sets, taken from [Lichess](https://github.com/lichess-org/lila) and chosen because their licences allow free use:

| Set | Author | Licence |
| --- | --- | --- |
| cburnett | [Colin M.L. Burnett](https://en.wikipedia.org/wiki/User:Cburnett) | GPLv2+ |
| merida | Armando Hernandez Marroquin | GPLv2+ |
| chessnut | [Alexis Luengas](https://github.com/LexLuengas/chessnut-pieces) | Apache 2.0 |
| celtic, fantasy, spatial | [Maurizio Monge](https://github.com/maurimo/chess-art) | MIT |
| papercut | [Nikolay Anzarov](https://nikoichu.itch.io/) | CC BY 4.0 |
| rhosgfx | [RhosGFX](https://rhosgfx.itch.io/) | CC0 1.0 |
| shapes | [flugsio](https://github.com/flugsio/chess_shapes) | CC BY-SA 4.0 |

Sounds are generated in the browser, so there are no audio files.

The review engine is [Stockfish](https://stockfishchess.org) 19 via [stockfish.js](https://github.com/nmrugg/stockfish.js) (the "lite, single-threaded" WASM build), licensed under GPLv3. Move grading and the accuracy formula follow [Lichess's published approach](https://lichess.org/page/accuracy).
