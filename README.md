# Chain Tracker

Every errand is a chain of steps. Tick a step and the app asks: done, or what's next? Finished steps stay visible as a compact trail, with a daily progress tally, so you can see how far you've come.

- **Web app** that installs on a phone's home screen (PWA). Sign in with Google or an email link.
- **Today** view with the top 3 and the reason each is there; **Waiting** steps with follow-up dates; **Upcoming** calendar; **Done**.
- **Family**: make a family group, send the invite link on WhatsApp, then ask each other to do things and follow each step.
- **Claude**: "Plan my day" picks your top 3; "Bring in bills" reads pasted statements or emails and suggests deadline tasks.
- **WhatsApp bot**: message it in plain language ("renew car insurance by 20th", "called the agent, waiting for a quote", "ask papa to pay the electricity bill", "what's on today?"). Claude updates the tracker and confirms. Optional 8 AM brief.

## How it's built

| Part | Where |
|---|---|
| App (plain HTML/JS, no build step) | `public/` (`app.js`, `chain.js` shared chain logic) |
| Database, sign-in, privacy rules | Supabase; schema in `supabase/schema.sql` |
| Server functions | Vercel, `api/` (`whatsapp.js` webhook, `plan.js`, `import.js`, `cron/brief.js`) |
| AI | Claude API (`lib/claude.js`, model `claude-opus-5-5` by default, override with `CLAUDE_MODEL`) |
| WhatsApp | Meta WhatsApp Business Cloud API (`lib/whatsapp.js`) |

Settings are environment variables, listed in `.env.example`. Setup steps for each account are in the setup guide.

## Checks

```
npm install
npm run check
```
