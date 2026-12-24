# Quest Calendar

A weekly availability planner for a D&D group. The static site can be hosted on GitHub Pages and use Supabase for one shared online schedule. Anyone who has the site link can read and edit the planner.

## Set up the shared online planner

1. Create a project at [Supabase](https://supabase.com/). Create a database password and keep it private.
2. For a new database, open **SQL Editor**, create a query, paste all of `supabase-setup.sql`, and run it. If upgrading the existing JSON-backed planner, run `supabase-player-rows-migration.sql` instead; it copies current players and selected hours into separate tables and leaves the old table intact.
3. Open **Project Settings → API**. Copy the Project URL and the **publishable key** (older projects may call it the `anon` key). Do not use a `service_role` or secret key in the website.
4. Put those two values in `supabase-config.js`:

   ```js
   window.QUEST_CALENDAR_SUPABASE = {
     url: 'https://YOUR-PROJECT.supabase.co',
     anonKey: 'YOUR-PUBLISHABLE-OR-ANON-KEY'
   };
   ```

5. Commit and push the site files to GitHub, then enable **Settings → Pages** for the repository. The site is ready at the Pages URL; share that URL with the group.

Anyone with the link can change any player’s availability, add or remove players, and clear a week. Players are stored as individual rows, with each selected hour stored separately. The app combines adjacent hours with the same availability count into continuous suggested windows. The table has no sign-in, group separation, or per-player permissions. Do not put private information in player names. Supabase’s publishable/anon key is visible to visitors by design; database access is controlled by the policies in the SQL file.

The browser refreshes shared state every 2.5 seconds. Individual player and availability rows reduce collisions when multiple people edit at once.

## Time zones

Availability hours currently use each viewer’s local browser time. International players should agree on a single reference time zone before marking slots. The app does not yet label or convert a group time zone.

## Local use

Opening `index.html` directly works with browser local storage, but it does not share data. To use the included Node server on a local network, run `node server.js` from this folder. That mode stores data in `data/party.json` and is reachable only where the host computer/network is reachable.
