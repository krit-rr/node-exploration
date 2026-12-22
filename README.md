# node-exploration

A modern professional network management platform that helps you organize and maintain your relationships effectively.

## Features

### Automatic Contact Import
Connect your email and instantly import your professional network. Works with Gmail, with Outlook support coming soon.

### Meetings as touches
Connect your Google or Outlook calendar from the insights page and every meeting
you have had with someone counts like an email: it feeds the rhythm model, the
orbit map and the going-cold queue, and people you only ever meet get a contact
of their own. Node reads event titles, times, places and attendees from the
last two years, never descriptions. The calendar is a separate, optional consent.
For Google, enable the Calendar API in the same Google Cloud project as the
Gmail API and add `calendar.events.readonly` to the consent screen; for
Microsoft, add the delegated `Calendars.Read` permission to the app registration.

### Before your next meeting
With the calendar connected, the insights page shows the next two weeks of
meetings with a card for everyone on each invite: where you met, who
introduced them, their rhythm, the last thing you traded, what they promised,
your note. Strangers on an invite are added in one tap, and a meeting that
just ended takes a one-line note onto everyone who was there. The Monday
digest lists the week's meetings too.

### Travel mode
Say where you will be and Node lists everyone you know there, with the line
that says how it knows (where you met, a meeting place, a City column, a
note like "based in Berlin"), their rhythm, and a note ready to send. With
the calendar connected, trips are read from it: an all-day "Berlin", a
meeting with an address, "Lunch in Austin". City names and coordinates come
from [GeoNames](https://www.geonames.org) (CC BY 4.0), kept on the server.

### Where you know people, on a map
The organize view draws the cities where you know people, one dot per
metro sized by how many, on a world outline. Tap a dot for the people there
and make them a group. The outline comes from Natural Earth via
[world-atlas](https://github.com/topojson/world-atlas).

### Smart Groups
Automatically organize your contacts based on:
- Organizations and domains
- Interaction frequency
- Communication patterns
- Custom groupings

### Semantic Search (vector database)
Contacts and recent email subjects/snippets are embedded (OpenAI
`text-embedding-3-small`) and stored in Supabase Postgres with the pgvector
extension. This powers:
- **Semantic contact search**: when the literal text filter on the contacts
  page finds nothing, the search falls back to meaning-based matching
  (`GET /api/search?q=...`)
- **Interaction memory**: search what you last discussed with someone
  (`GET /api/search?q=...&scope=interactions&contact=a@b.com`)
- **Similar contacts**: nearest neighbors of any contact, with no model call
  (`GET /api/contacts/similar?email=a@b.com`)

Setup: run the files in `supabase/migrations/` in date order in your Supabase
SQL editor (each is safe to run again), and set `SUPABASE_SERVICE_ROLE_KEY` (see below). Embeddings sync
automatically (`POST /api/embeddings/sync`) whenever the contacts page loads
fresh data; only changed contacts are re-embedded.


## Getting Started

### Prerequisites
- Node.js (v18.0.0 or higher)
- npm (v9.0.0 or higher)

### Installation

1. Clone the repository
```bash
git clone https://github.com/krit-rr/node-exploration.git
cd node-exploration
```

2. Install dependencies
```bash
npm install
```

3. Create a `.env.local` file in the root directory:
```env
NEXTAUTH_URL=http://localhost:3000
NEXTAUTH_SECRET=your-secret-key
GOOGLE_CLIENT_ID=your-google-client-id
GOOGLE_CLIENT_SECRET=your-google-client-secret

# AI enrichment + semantic search
OPENAI_API_KEY=your-openai-key
# OPENAI_EMBED_MODEL=text-embedding-3-small   # optional; must be a text-embedding-3 model

# Supabase (waitlist + vector search)
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
# Server-only: bypasses RLS, never expose to the browser
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key

# Monday digest (optional): Resend sends it, the scheduler calls GET or POST
# /api/digest/send with CRON_SECRET as a bearer token (Vercel does this, with GET,
# for the cron in vercel.json); a re-run inside the same week sends nothing twice
RESEND_API_KEY=your-resend-key
DIGEST_FROM=Node <digest@your-domain.com>
CRON_SECRET=a-long-random-string
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.


