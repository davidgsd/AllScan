// Test environment helpers: finds Playwright and Chromium, resolves the code versions to compare,
// and serves the test pages.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const TEST_DIR = path.resolve(__dirname, '..');

function loadPlaywright() {
	// A local "npm install playwright" in tests/ is found first, then PLAYWRIGHT_PATH
	const candidates = ['playwright', process.env.PLAYWRIGHT_PATH, '/opt/npm-tools/node_modules/playwright'];
	for(const name of candidates) {
		if(!name)
			continue;
		try {
			return require(name);
		} catch(e) {}
	}
	throw new Error('Playwright not found. See tests/README.md (npm install playwright).');
}

// Chromium location: $CHROME if set, else a Playwright browser folder if one exists, else Playwright's default
function chromePath() {
	if(process.env.CHROME)
		return process.env.CHROME;
	const dir = '/opt/pw-browsers';
	if(fs.existsSync(dir)) {
		for(const name of fs.readdirSync(dir)) {
			const exe = path.join(dir, name, 'chrome-linux64', 'chrome');
			if(name.startsWith('chromium-') && fs.existsSync(exe))
				return exe;
		}
	}
	return undefined;
}

function launchBrowser() {
	const { chromium } = loadPlaywright();
	return chromium.launch({ executablePath: chromePath(), args: ['--no-sandbox'] });
}

// A "side" is a directory that has js/ and css/ folders. spec can be '.' (this checkout's working tree),
// a directory path, or a git ref (branch, tag or commit) which is exported to a temp directory.
function resolveSide(spec) {
	if(spec === '.')
		return REPO_ROOT;
	const asDir = path.resolve(spec);
	if(fs.existsSync(path.join(asDir, 'js')))
		return asDir;
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'allscan-test-'));
	const tarball = execFileSync('git', ['-C', REPO_ROOT, 'archive', spec, 'js', 'css'], { maxBuffer: 50 * 1024 * 1024 });
	execFileSync('tar', ['-x', '-C', dir], { input: tarball });
	process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
	return dir;
}

// Serves the test pages and the js/css of each side. sides is {name: directory}.
// pages is {'/main.html': (params) => html}. A js or css file that doesn't exist in a side is served empty,
// so older versions without common.js still load.
function startServer(sides, pages) {
	const server = http.createServer((req, res) => {
		const url = new URL(req.url, 'http://localhost');
		const send = (type, body, code = 200) => {
			res.writeHead(code, { 'Content-Type': type });
			res.end(body);
		};
		if(pages[url.pathname])
			return send('text/html', pages[url.pathname](url.searchParams));
		const m = url.pathname.match(/^\/(js|css)\/([a-z]+)\/([A-Za-z0-9_.-]+)$/);
		if(m && sides[m[2]]) {
			const file = path.join(sides[m[2]], m[1], m[3]);
			const body = fs.existsSync(file) ? fs.readFileSync(file) : '';
			return send(m[1] === 'js' ? 'text/javascript' : 'text/css', body);
		}
		if(url.pathname === '/lib/stubs.js')
			return send('text/javascript', fs.readFileSync(path.join(__dirname, 'stubs.js')));
		send('text/plain', 'Not found', 404);
	});
	return new Promise(resolve => {
		server.listen(0, '127.0.0.1', () => {
			resolve({ url: 'http://127.0.0.1:' + server.address().port, close: () => server.close() });
		});
	});
}

module.exports = { REPO_ROOT, TEST_DIR, loadPlaywright, launchBrowser, resolveSide, startServer };
