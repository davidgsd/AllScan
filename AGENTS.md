# AllScan

AllStarLink Favorites Management & Scanning Web App<br>
Author: David Gleason (NR9V). License: GPL-3.0.<br>
Repo: https://github.com/davidgsd/AllScan

## What it does
- Dashboard Table or Grid views of user's AllStarLink "Favorites" (list of remote nodes)<br>
  with live status (last keyed, Rx%, connected link count) from the ASL Stats API
- One-click connect/disconnect of favorite nodes via Asterisk Manager Interface (AMI)
- Add/Delete/Edit favorites (updates `favorites.ini` on the node)
- User authentication, roles (admin vs. read-only public), per-user settings
- Scheduling feature supports node connects/disconnects on a daily or weekly schedule
- Touchscreen-optimized GUI (simplified mobile interface) at `/simple/`
- Includes utility files in `/_tools/` useful for adding configurable features to ASL3

## Stack
- **Language:** PHP 8.x — MVC architecture, class-based
- **Frontend:** Vanilla JavaScript, plain CSS (no frameworks, no build steps)
- **Database:** SQLite3 (auto-created on first run)
- **Web server:** Apache (ASL) or lighttpd (HamVOIP)
- **Runtime deps:** php-sqlite3, Asterisk, AllStarLink / HamVOIP / DVSwitch
- **No** Composer, npm, webpack, or any build/packaging steps

## Architecture (MVC)
- **Models** (`include/`):
  - `DB.php` — Database API layer
  - `DataSource.php` — Data source abstraction, interface to SQLite3
  - `CfgModel.php` — Configuration model (reads/writes config)
  - `UserModel.php` — User authentication & roles
  - `Html.php` — HTML generation
  - `favsUtils.php` — Favorites loading/parsing helpers
  - `viewUtils.php` — View-layer utilities
  - `common.php` — Shared initialization, constants, utility functions
  - `apiInit.php` — API endpoint initialization (auth + config bootstrap)
- **Controllers / entry points:**
  - `index.php` — Main dashboard (routing, auth check, page render)
  - `simple/index.php` — Touch GUI
  - `astapi/connect.php` — Asterisk API endpoint
  - `astapi/server.php` — Asterisk AMI event stream (SSE) for live status
- **Services:**
  - `astapi/AMI.php` — Asterisk AMI client class (socket commands)
- **Frontend assets:**
  - `js/main.js` — Main Dashboard GUI (Table-view) logic (SSE, table updates, connect buttons)
  - `js/simple.js` — Touch GUI (Grid-view) logic
  - `js/common.js` — JavaScript common to both Views
  - `css/main.css` — Main Dashboard styles
  - `css/simple.css` — Touch GUI styles

## File layout (key files)
- `index.php` — Entry point, routing, auth, dashboard render
- `simple/index.php` — Touch GUI entry
- `include/` — All model/utility classes
- `astapi/` — AMI client + API endpoints (connect, server)
- `js/` — Frontend JavaScript
- `css/` — Frontend stylesheets
- `favorites.ini` — AllStar favorite nodes list (read/written by AllScan)
- `astdb.txt` — AllStarLink node database (auto-downloaded if missing)
- `/etc/allscan/` — AllScan config (SQLite DB file, optional `asdb.txt` overrides)

## Environment
- Runs on Debian or similar OS's on a Mini PC, Raspberry Pi, Arduino Uno Q or other Linux SBC
- ASL install path: `/var/www/html/allscan/`
- HamVOIP install path: `/srv/http/allscan/`
- Web server group: `www-data` (ASL) or `http` (HamVOIP)
- Accessible at `http://[node].local/allscan/` or `http://[node#].nodes.allstarlink.org/allscan/`
- AllStar node definitions and AMI credentials read from .conf files in `/etc/asterisk/`

## Conventions
- PHP: Class-based MVC, one concern per class in `include/`
- JS: Vanilla, no modules, loaded via `<script>` tags in HTML
- CSS: Plain, no preprocessor, mobile-first responsive
- DB access: Through `DB.php` class (SQLite3)
- API calls to ASL Stats: `curl` with node credentials from config
- Auth: cookie-based, role checked per-page via `UserModel`
- HTML generation: through `Html` class methods (not inline echo)
- Files should not mix languages eg. ideally no HTML, CSS, JS, or SQL in PHP files
- Code should emphasize readability and simplicity
- Avoid chained-call code and non-standard / esoteric / unusual JS without approval.<br>
  The following examples are fine and should not be changed:<br>
  `ELEMENT_IDS.forEach(id => el[id] = $(id)); // This is clear and elegant`<br>
  `const escapeRegExp = txt => String(txt).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');`<br>
  But avoid chained-calls that span multiple lines or that look like a run-on sentence eg.<br>
  `.then(r => r.text().then(text => [...])).catch(() => [0, '']).then...`
- Follow general style conventions used in the PHP code

## Don't
- Don't remove existing code comments without approval
- Don't remove existing debug functions even if not currently used
- Don't add a build step, bundler, or framework without approval
- Don't break the MVC separation (models in `include/`, controllers at root)
- Don't change the SQLite schema without a migration path (users upgrade in place)
- Don't break the `favorites.ini` format (other apps use it)
- Don't add external JS/CSS CDN dependencies
- Don't bypass `DB.php` with raw SQLite calls

## Testing
- AllStarLink ASL3 can be installed on a Debian VM as documented at `https://allstarlink.github.io/install/debian/install/`
- Verify by running on a node that has ASL3 installed and accessing AllScan through the web interface
- The app expects ASL to be running for live features
- Check PHP syntax: `php -l <file>`
