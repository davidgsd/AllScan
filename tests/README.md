# AllScan front-end tests

Checks the JavaScript and CSS (`js/`, `css/`) in a headless Chromium browser, with the network and server-sent
events faked. It needs no Asterisk node and no PHP. Nothing here is part of the app: it is for developers and
for AI agents working on the repo.

The main use is **"did my change do only what I intended?"**: it runs an old and a new version of the code through the
same steps and shows every difference.

## Setup
Needs Node.js 18+ and Playwright with Chromium. In `tests/`:
```
npm install
npx playwright install chromium
```
(The app itself has no npm dependencies. This is only for the tests.) In an environment where Playwright and Chromium
are already installed elsewhere, set `PLAYWRIGHT_PATH` to the playwright module and `CHROME` to the chromium
executable.

## Running
```
node tests/run.js                      # all suites, new = working tree, old = last commit (HEAD)
node tests/run.js behavior css         # only some suites
node tests/run.js --old v1.12          # compare against a tag, branch or commit
node tests/run.js --old ../AllScan-old # or a folder that has js/ and css/
node tests/run.js layout --shots /tmp/shots   # also save Touch GUI screenshots to look at
```
The exit code is 0 if everything passed. A full run takes about 2 minutes.

## What the suites check
| Suite | What it does |
|---|---|
| `behavior` | Runs the same ~40 scripted steps on the main page and ~28 on the Touch GUI (editable and read-only), with old and new `js/`: SSE events, connect/disconnect/DTMF, favorites editor and sorting, scheduler dialog, stats updates, offline/online, event-source errors. Compares the page HTML, form values, title, localStorage, alerts, EventSource connections and every request sent. The old version is run twice first to make sure the steps are repeatable. Both versions get identical stats replies, so a change in request timing does not show up here. |
| `poller` | Checks `StatsPoller` and `calcReqIntvl()` in `js/common.js` against an independent model of the request policy (one node at a time, 1 s then 2 s then slower, 30 s per node, 15 s retry after errors, reporting errors once). Uses a fake clock, so hours of requests take seconds. `--full` simulates up to 22 hours to reach the slowest rates. |
| `css` | Loads the same page with the old and new `css/main.css` and `css/simple.css` at 17 screen sizes (around the 380, 430 and 700 px and 430 px-tall breakpoints) and compares the computed style, position and size of every element. For a CSS cleanup that must look identical. |
| `layout` | Touch GUI only: the four stats cells on each button hold the longest values ("128", "51w", "100%", "999") without clipping, are equal in height and fill the button. Prints the smallest and largest button heights at 10 screen sizes. |

When you intend a difference (a new feature, a restyle), the suite reports it: read the list and confirm it is only what you
meant. A difference you did not intend is a bug.

## Limits
- The test pages (`tests/lib/fixtures.js`) are written by hand to mirror what the PHP generates. **If you change markup that
  the JS depends on** (element ids, the Favorites table columns, `window.simpleConfig`, inline handlers), update
  `fixtures.js` too. A mismatch usually shows up as page errors in the `behavior` output.
- The fake server (`tests/lib/stubs.js`) returns fixed, scripted stats and replies. If you add a request or a stats
  field, add it there and add steps to `behavior.js`.
- Values right on a threshold can slip through (eg. changing `txAvg > 10` to `> 11` in `keyedColor()`) because the stats
  samples may not land exactly on it. If you change a threshold, add a stats sample that does.
- The PHP side is not tested. Check PHP with `php -l <file>` and on a node.

## Files
```
tests/run.js         command line runner
tests/behavior.js    old vs new scripted behavior
tests/poller.js      StatsPoller timing model
tests/css.js         old vs new stylesheet rendering
tests/layout.js      Touch GUI button layout checks and screenshots
tests/lib/env.js       finds Chromium, resolves --old/--new, serves the pages
tests/lib/driver.js    fake clock, page snapshots, helpers
tests/lib/stubs.js     browser side: fake network, EventSource, alert/confirm
tests/lib/fixtures.js  the test pages
tests/lib/channels.js  sample Touch GUI channels
tests/lib/css-main.html  static page using most main.css selectors
```

## Keeping tests/ out of node installs
`AllScanInstallUpdate.php` installs everything in the repo's `main.zip`. The `.gitattributes` file at the repo root has
`tests/ export-ignore`, which leaves `tests/` out of `git archive` and GitHub's zip downloads, so it stays in the repo but is not
installed on nodes. (After the first push, check that `main.zip` no longer contains `tests/`.)
