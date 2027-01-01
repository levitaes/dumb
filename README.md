# dumb-website

**dumb** is a small bun app drawer for dumb-phones.
It delivers needed and useful features to these devices without compromising on the "dumbphone" part.

I use it on Opera Mini native v4.4, but it should run on any browser.
Every page is plain html with links and forms, with the server rendering everything so the phone just has to display it.
  
It's one Bun process, no build step, no node_modules.

All credit to https://github.com/codefl0w/MiniOS for the inspiration.

![the home screen on the phone](github_res/home.png)

## Apps

| app | what it does |
|-----|--------------|
| weather | Open-Meteo, rain outlook and hourly list, orange for rain and special weather, details under nerd stats, cached to disk |
| notes | reads and writes the sqlite file of my main dashboard project, so notes taken on the phone show up on the pc and back. without that file the app turns itself off |
| todo | same dashboard sqlite file and todos table as notes: tick, untick, prioritize, make daily, add, restore and delete tasks |
| maps | daily train routes and saved places on one page, train and bus connections via gdir.telae.net with countdown and changes, place search, walking, cycling and driving routes and map pictures via geoapify |
| mail | plain imap, read only, as many accounts as you put in the .env |
| discord | private chats on your own server, through a bot |
| calendar | month view and agenda with your own events to add, edit and delete. every calendar ticked in google (through a refresh token) and public apple calendar links show alongside, read only, each labelled with its calendar name |
| news | three topics from google news rss, articles open in the reading mode |
| surfer | search via duckduckgo lite, reading mode scores pages like a reader app, past searches saved |
| mistral | ai chat used as a search replacement, system prompt editable in settings |
| games | trivia, mental math and blackjack, one screen per move, built for the d-pad. minesweeper with the cursor |

Every app checks for its own credentials at startup and hides itself when
something is missing. Start with an empty .env and add keys as you go.

The home screen shows numbers next to some apps: mail in the inbox, open
pinned tasks, unread discord messages and today's events. Slow ones show the
last known value and update in the background every few minutes. The discord
chat list shows the unread number of each chat.

## Self hosting

You need docker with compose and a domain pointed at the box. traefik is the
reverse proxy here, swap it if you use something else.

1. clone this repo
2. `cp .env.example app/.env` and fill in what you need
3. `cp app/config.example.json app/config.json` and put your login in, see
   the next section
4. edit the traefik labels in compose.yml to your domain. if you do not run
   the notes/todo apps, also delete the `../den-website/data` volume line
5. `docker compose up -d`

The site listens on port 3000 inside the container.

## Login

config.json holds a username plus an scrypt hash of the password. Generate
both with one command, then paste the output into the file:

```
bun -e 'const{scryptSync,randomBytes}=require("crypto");const pw="yourpassword";const salt=randomBytes(16).toString("hex");console.log(JSON.stringify({session_days:90,users:{you:{salt,hash:scryptSync(pw,Buffer.from(salt,"hex"),64).toString("hex")}}},null,2))'
```

Change `you` to whatever username you want. Login with user and password
works in any browser, the session lasts 90 days.

Typing a long password on a t9 phone is no fun, so there is also a pairing
pin. Run this on the server, then type the code into the phone once:

```
ssh yourbox /path/to/repo/newpin.sh
```

The code works for one device and dies after 30 minutes.

## env vars

| var | what it is |
|-----|------------|
| MAIL_USERNAME, MAIL_PASSWORD | first imap account. app password, not your normal one |
| MAIL_IMAP_HOST, MAIL_IMAP_PORT | defaults to imap.gmail.com and 993 |
| STUD_MAIL_USERNAME, STUD_MAIL_PASSWORD, STUD_MAIL_IMAP_HOST, STUD_MAIL_IMAP_PORT | second account, same pattern, leave empty to skip |
| EXTRA_MAIL_USERNAME, EXTRA_MAIL_PASSWORD, EXTRA_MAIL_IMAP_HOST, EXTRA_MAIL_IMAP_PORT, EXTRA_MAIL_NAME | third account, host required, leave empty to skip |
| GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN | calendar, needs the calendar.readonly scope |
| GOOGLE_CALENDAR_ID | used when the calendar list can not be read, defaults to primary |
| APPLE_CALENDAR_URLS | public icloud calendar links, comma separated. anyone with a link can read that calendar |
| DISCORD_BOT_TOKEN, DISCORD_PUBLIC_KEY, DISCORD_GUILD_ID | discord bot, see below |
| GEOAPIFY_API_KEY | place search, routes and map pictures for maps, free tier is plenty |
| MISTRAL_API_KEY, MISTRAL_MODEL | ai chat, the settings app can hold the key instead |
| NEWS_CACHE_TTL, WEATHER_CACHE_TTL, BOARDS_CACHE_TTL | optional cache minutes |

## The discord app

Make an empty server and an application in the Discord developer portal. Turn
on the message content intent, invite the bot as administrator and fill in the
three variables. Put `https://your-domain/discord/interactions` into the
interactions endpoint url field of the application. Then open settings, discord
and press set up server.

Newcomers see one channel with a button. It opens a private chat that only they,
the bot and server admins can see. Nothing stays connected, pages are fetched
when you open them, so there are no notifications on the phone. A board post has
a share button that sends the link of the post into one of the chats.

## The notes/todo apps

The notes and todo apps talk to a sqlite file directly instead of running
their own api. In my setup that file belongs to my main dashboard project,
so notes and tasks taken on the phone show up on the pc and back. That
dashboard is not part of this repo. On the phone selecting a row ticks or unticks it,
`x` deletes for good and completed tasks can be restored.

For everyone else there are two options.

Skip it: delete the `../den-website/data` volume line from compose.yml,
the app turns itself off and the rest of the site keeps working.

Or give it its own database:

```
mkdir -p notesdata/uploads
sqlite3 notesdata/dashboard.db < notes.schema.sql
```

and change the volume line to:

```yaml
      - ./notesdata:/dashboard
```

The username in config.json is the username the app writes into the notes
table. They have to match.

Soft deletes work the same as on my pc: a delete on the phone only moves
the note into a trash column, and it stays recoverable there for 30 days.
The phone app pretends trashed notes do not exist, a pc client can show
them and restore them.

## The reader

Reading mode follows MiniOS (github.com/codefl0w/MiniOS): the page is parsed into
a tree, nodes are scored like Mozilla's reader view (class hints, comma counts,
link density), and the winning region is sanitized (ads, cookie banners,
sidebars, popups and hidden nodes dropped) before it is re-serialized as a small
html subset in the site theme: headings, paragraphs, lists, quotes, links and
images. Pages that need js or sit behind a challenge can not be read. Articles
are cached in memory for 30 minutes (READER_CACHE_TTL seconds). Wikipedia keeps
its sanctioned api path, google news links keep their decoder. News stays
plain text on purpose; the structured rendering lives in surfer.

## The T9 writer

The TT9 button next to send in a discord chat opens a writer for keypad phones.
Stay in Abc mode, press each key once per letter, then pick other readings word
by word. English and German are recognised on their own. Other forms of the site
can use the same page.

The word lists in app/lib/t9 are taken unchanged from
[FrequencyWords](https://github.com/hermitdave/FrequencyWords) by Hermit Dave and
licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

## Settings

Theme colors, font size, which apps show and in what order, which games
are on, weather location, train routes, mail and calendar cache, the mistral
system prompt, home screen as a list or a grid.
All in the settings app, stored in data/settings.json. Nothing secret goes
in there, keys live in the .env.
