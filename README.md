# Wazi Journal

*The world, thoughtfully told.* A personal morning news brief on AI and technology, cybersecurity, world affairs, Ethiopia and new things happening. Short summaries, a link to every full story, saved stories, weekly and monthly highlights.

It updates itself every morning. No server, no database, no Claude session needed:

```
GitHub Actions (06:30 Ethiopia time)
  └─ scripts/daily.mjs reads ~17 news feeds
       ├─ with ANTHROPIC_API_KEY: Claude picks the stories and writes summaries + "detection angle"
       └─ without it: newest items per topic, using each feed's own short description
  └─ commits data/days/YYYY-MM-DD.json (+ weekly on Sundays, monthly on the 1st)
        └─ Vercel sees the push and redeploys → your phone shows the new edition
```

## One-time setup (about 10 minutes)

1. **GitHub:** push this folder to a new repository (public or private).
2. **Vercel:** go to https://vercel.com/new → *Import* the repository → Framework preset **Other** → no build command → **Deploy**. You get a link like `wazi-journal.vercel.app`.
3. **Claude summaries (optional, recommended):** create an API key at https://console.anthropic.com → in GitHub open the repo → *Settings → Secrets and variables → Actions → New repository secret* → name `ANTHROPIC_API_KEY`, paste the key. Usage is billed by Anthropic per token; one edition is a small request (check current pricing in the console). Without the key the site still updates daily, with feed descriptions instead of rewritten summaries.
4. **First edition now:** GitHub → *Actions → Daily edition → Run workflow*.
5. **On your phone:** open your Vercel link in Safari → Share → **Add to Home Screen**. It opens full-screen with the Wazi icon, like an app.

## Change things

| What | Where |
|---|---|
| News sources | `FEEDS` at the top of `scripts/daily.mjs` (any RSS/Atom URL; a broken feed is skipped) |
| Time of day | `cron` in `.github/workflows/daily.yml` (UTC; Ethiopia = UTC+3) |
| Claude model | repository variable or env `CLAUDE_MODEL` (default `claude-sonnet-5-5`) |
| Look | `index.html` |

Test locally: `node scripts/daily.mjs` (add `WAZI_FORCE=1` to rebuild today, `WAZI_DATE=2026-12-27` to pretend it's another day).

## Notes
- Saved stories are kept in the browser on each device.
- GitHub may start scheduled runs a few minutes late. Daily commits keep the schedule active.
- The header cave photo comes from the Wazi branding image.
