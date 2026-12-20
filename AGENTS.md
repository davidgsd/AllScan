# AllScan

AllStarLink Favorites Management & Scanning Web App<br>
Author: David Gleason (NR9V). License: GPL-3.0.<br>
Repo: https://github.com/davidgsd/AllScan (public, default branch `main`)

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

## For AI agents: getting started
- Get the code with `git clone --depth 1 https://github.com/davidgsd/AllScan` (read-only: deliver changed files, don't try to push)
- The PHP is ~220 KB. Don't read it all: use the "Where to change what" table below and open only the files a task touches
- PHP may not be installed in your sandbox. Check JS with `node --check <file>`; PHP with `php -l <file>` if available
- `README.md` has the feature list and the release notes. Keep it, `include/common.php` version, and the code in sync (see Releases)

## Architecture (MVC)
- **Models** (`include/`):
  - `DB.php` — Database API layer
  - `DataSource.php` — Data source abstraction, interface to SQLite3
  - `CfgModel.php` — Configuration model (reads/writes config)
  - `UserModel.php` — User authentication & roles
  - `Html.php` — HTML generation
  - `favsUtils.php` — Favorites loading/parsing helpers
  - `viewUtils.php` — View-layer utilities (node control form, connection status table)
  - `commonForms.php`, `scheduleUtils.php`, `hwUtils.php`, `logUtils.php`, `dbUtils.php`, `timeUtils.php`, `timezones.php` — form, schedule, hardware, logging, DB and time helpers
  - `common.php` — Shared initialization, constants, utility functions. Holds `$AllScanVersion` and the page header that loads the JS/CSS
  - `apiInit.php` — API endpoint initialization (auth + config bootstrap)
- **Controllers / entry points:**
  - `index.php` — Main dashboard (routing, auth check, page render)
  - `simple/index.php` — Touch GUI
  - `cfg/index.php`, `user/index.php` — Config and user/login pages (views in `CfgView.php`, `UserView.php`)
  - `astapi/` — AMI client and AJAX/SSE endpoints: `server.php` (SSE live status), `connect.php`, `cmd.php`, `schedule.php`, `nodeInfo.php`, `AMI.php` (socket client class)
  - `stats/stats.php` — Proxy to the ASL Stats API (curl)
  - `api/index.php` — Small JSON API (eg. CPU temp)
  - `_tools/` — CLI-only scripts, eg. `runSchedule.php` (cron runner for the scheduler)
- **Frontend assets:**
  - `js/common.js` — JavaScript common to both Views. Must load first
  - `js/main.js` — Main Dashboard GUI (Table-view) logic (SSE, table updates, connect buttons)
  - `js/simple.js` — Touch GUI (Grid-view) logic
  - `css/main.css` — Main Dashboard styles
  - `css/simple.css` — Touch GUI styles

## Where to change what
- **New stat/column in the Favorites table** (eg. the "Keyed" column): `stats/stats.php` (stat value in `parseStats`), `include/favsUtils.php` (row cells), `index.php` (header cells, add a `FAV_SORT_KEYS` entry in `js/main.js`), `js/main.js` (`updateFavStats`, `favCellValue`, `sortFavStats`), and for the Touch GUI `js/simple.js` (card markup, `applyChannelActivity`) + `css/simple.css`
- **Colors / rolling Tx average / stats request timing:** `js/common.js` (`indexColor`, `keyedColor`, `rxColor`, `linkColor`, `TxTracker`, `StatsPoller`, `calcReqIntvl`). Both Views use these, so keep them consistent
- **Connect/disconnect/DTMF/restart actions:** `astapi/connect.php`, `astapi/cmd.php` + `connectNode()`, `disconnectNode()`, `dtmfCmd()`, `astrestart()` in `js/main.js`
- **Favorites add/edit/delete:** `index.php` (`processForm`), `include/favsUtils.php`, editor dialog in `js/main.js`
- **Scheduler:** `astapi/schedule.php`, `include/scheduleUtils.php`, `_tools/runSchedule.php`, dialog in `js/main.js`
- **Touch GUI layout:** `css/simple.css`; card text rules in `js/simple.js` (`channelNote`, `channelDescription`, `fitChannel*`)

## JS ↔ PHP contract (change both sides together)
- Scripts are plain `<script>` tags with no modules. `pageInit()` in `include/common.php` loads `common.js` then `main.js` on **every** page that uses it (dashboard, cfg, user pages), so `main.js` top-level code must tolerate pages that lack its elements. `simple/index.php` loads `common.js` then `simple.js`
- All JS is plain globals. Top-level `const`/`let`/`class` names must be unique across `common.js`, `main.js` and `simple.js` or the page fails to load
- Functions PHP calls from inline handlers (don't rename; the JS `asInit()` in `main.js` is unrelated to the PHP `asInit()` init function in `common.php`): `asInit`, `connectNode`, `disconnectNode`, `dtmfCmd`, `setNodeBox`, `selectFavorite`, `sortFavStats`, `openFavoriteEditor`, `submitFavoriteEdit`, `closeFavoriteEditor`, `favoriteEditorBackdrop`, `openScheduleDialog`, `closeScheduleDialog`, `scheduleBackdrop`, `addSchedule`, `astrestart`, `confirmFavAction`, and `simpleInit` (Touch GUI `onload`)
- DOM ids and `data-` attributes that JS reads are set in `index.php`, `include/viewUtils.php`, `simple/index.php`. Find them with `grep -n "\$('" js/main.js`. Favorites table (`#favs`) column order: #, Node, Name, Description, Location, Keyed, Rx%, LCnt (JS uses cell indexes). PHP outputs the table in # order and does no sorting: `js/main.js` sorts it (`fs`/`fso` URL parms on load, header clicks, and re-sort on live stats changes)
- Touch GUI gets its settings from `window.simpleConfig` in `simple/index.php` (`baseUrl`, `loginUrl`, `localNode`, `canModify`, `autodiscDefault`, `channels`, `startupMessages`)

## Data interfaces
- **SSE** (`astapi/server.php`): events `nodes` (connection table data per local node; the row with node 1 carries `lnodes`, `num_links`, `num_alinks`), `nodetimes`, `connection`, and `errMsg` (default)
- **Stats** (`stats/stats.php`, POST `node`): reply `{event, data:{status, stats:{node, keyed, keyups, txtime, active, wt, busyPct, linkCnt, keytime, ktf, ...}}}`. On errors `data` has `retcode` (404 bad node, 429 rate limited) and no `stats`
- **ASL Stats API limit is 30 requests/min per IP.** `StatsPoller` in `common.js` is the one place that paces requests for both Views. Don't add other stats polling
- **POST endpoints** (form-encoded): `connect.php` (`remotenode`, `perm`, `button`, `localnode`, `autodisc`, `automondisc`), `cmd.php` (`button`, `cmd`, `localnode`), `schedule.php` (`action`, `action2`, `node`, `time`, `days`, `perm`, `autodisc`, `id`), `api/` (`f`)

## Environment
- Runs on Debian or similar OS's on a Mini PC, Raspberry Pi, Arduino Uno Q or other Linux SBC
- ASL install path: `/var/www/html/allscan/`
- HamVOIP install path: `/srv/http/allscan/`
- Web server group: `www-data` (ASL) or `http` (HamVOIP)
- Accessible at `http://[node].local/allscan/` or `http://[node#].nodes.allstarlink.org/allscan/`
- AllStar node definitions and AMI credentials read from .conf files in `/etc/asterisk/`
- Other runtime files: `favorites.ini`, `astdb.txt` (auto-downloaded if missing), `/etc/allscan/` (SQLite DB file, optional `asdb.txt` overrides)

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
- Avoid chained-call code and non-standard / esoteric JS without approval.<br>
  The following examples are fine and should not be changed:<br>
  `ELEMENT_IDS.forEach(id => el[id] = $(id)); // This is clear and elegant`<br>
  `const escapeRegExp = txt => String(txt).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');`<br>
  But avoid chained-calls that span multiple lines or that look like a run-on sentence eg.<br>
  `.then(r => r.text().then(text => [...])).catch(() => [0, '']).then...`
- Follow general style conventions used in the PHP code
- Style at a glance: tabs for indentation, single quotes, `if(` with no space, braces omitted for single-statement bodies. Match the surrounding code (some older functions use a different brace style)
- Simple functions are preferred in compact one-line arrow form (eg. `const escapeHtml = txt => ...;`)

## Releases
- Version is `$AllScanVersion = "v1.NN";` in `include/common.php`. The installer's version check only accepts 3-4 characters after the `v` (eg. `v1.14`)
- Add an entry at the top of the release notes in `README.md`, format `**v1.14 2026-12-16**<br>` then a line of text
- `js/` and `css/` links are cache-busted with `?v=$AllScanVersion`, so bump the version whenever JS or CSS changes
- `AllScanInstallUpdate.php` downloads `main.zip` and replaces the whole install folder, so new files deploy automatically and removed files disappear

## Don't
- Don't remove existing code comments without approval
- Don't remove existing debug functions even if not currently used
- Don't add a build step, bundler, or framework without approval
- Don't break the MVC separation (models in `include/`, controllers at root)
- Don't change the SQLite schema without a migration path (users upgrade in place)
- Don't break the `favorites.ini` format (other apps use it)
- Don't add external JS/CSS CDN dependencies
- Don't bypass `DB.php` with raw SQLite calls

## Working with the maintainer
- Deliver complete changed files at their repo-relative paths. Not patches or zips
- Keep diffs small: don't reformat or rename untouched code. When moving code, move its comments with it
- List any behavior changes explicitly, and say how you verified behavior was preserved
- Ask before removing comments, debug functions, or anything that looks unused

## Testing
- AllStarLink ASL3 can be installed on a Debian VM as documented at `https://allstarlink.github.io/install/debian/install/`
- Verify by running on a node that has ASL3 installed and accessing AllScan through the web interface
- The app expects ASL to be running for live features
- There is no automated test suite. For JS/CSS changes an agent can check behavior in headless Chromium (Playwright) with the SSE `EventSource` and the POST endpoints faked, comparing old vs. new file versions. If a harness is added to the repo, document it here
