# Quest Calendar

A weekly availability planner for a D&D group. The static site is hosted on GitHub Pages and uses Supabase for one shared online schedule. Anyone with the site link can read and edit the planner.

Anyone with the link can change any player’s availability, add or remove players, and clear a week. Players are stored as individual rows, with each selected hour stored separately. The app combines adjacent hours with the same availability count into continuous suggested windows. The table has no sign-in, group separation, or per-player permissions. Do not put private information in player names. Supabase’s publishable/anon key is visible to visitors by design; database access is controlled by the project policies.

The browser refreshes shared state every 2.5 seconds. Individual player and availability rows reduce collisions when multiple people edit at once.

## Time zones

The group time zone is selected in the planner and shared through the **Copy group link** button. Everyone should use that link so calendar dates and availability hours have the same reference. The timezone is part of the URL; if the host changes it, share the updated link.

The shortlist can be filtered by minimum session length, and **Copy shortlist** copies the visible recommendations and player names for group chat. Each selected player can bring their own previous week’s availability forward without changing anyone else’s schedule.

## Local use

Opening `index.html` directly works with browser local storage, but it does not share data. To use the included Node server on a local network, run `node server.js` from this folder. That mode stores data in `data/party.json` and is reachable only where the host computer/network is reachable.
