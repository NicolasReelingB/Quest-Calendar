# Quest Calendar

A weekly availability planner for a D&D group. The static site can be hosted on GitHub Pages and use Supabase for one shared online schedule. Anyone who has the site link can read and edit the planner.

## Set up the shared online planner

1. Create a project at [Supabase](https://supabase.com/). Create a database password and keep it private.
2. In the Supabase project, open **SQL Editor**, create a query, paste all of `supabase-setup.sql`, and run it. This creates the one shared schedule row and allows public reads and edits.
3. Open **Project Settings → API**. Copy the Project URL and the **publishable key** (older projects may call it the `anon` key). Do not use a `service_role` or secret key in the website.
4. Put those two values in `supabase-config.js`:

   ```js
   window.QUEST_CALENDAR_SUPABASE = {
     url: 'https://YOUR-PROJECT.supabase.co',
     anonKey: 'YOUR-PUBLISHABLE-OR-ANON-KEY'
   };
   ```

5. Commit and push the site files to GitHub, then enable **Settings → Pages** for the repository. The site is ready at the Pages URL; share that URL with the group.

Anyone with the link can change any player’s availability, add or remove players, and clear a week. The table has no sign-in, group separation, or per-player permissions. Do not put private information in player names. Supabase’s publishable/anon key is visible to visitors by design; database access is controlled by the policies in the SQL file.

The browser refreshes shared state every 2.5 seconds. Since the app stores the schedule as a single JSON document, avoid editing at the exact same time as another player; overlapping saves can replace one another. This is suitable for a small group, but a per-player row design with transactional writes is preferable if simultaneous editing becomes common.

## Time zones

Availability hours currently use each viewer’s local browser time. International players should agree on a single reference time zone before marking slots. The app does not yet label or convert a group time zone.

## Local use

Opening `index.html` directly works with browser local storage, but it does not share data. To use the included Node server on a local network, run `node server.js` from this folder. That mode stores data in `data/party.json` and is reachable only where the host computer/network is reachable.
