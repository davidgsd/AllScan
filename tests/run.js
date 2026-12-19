#!/usr/bin/env node
// AllScan front-end tests. Run from anywhere: node tests/run.js [suites] [options]   (see tests/README.md)
//
// Suites (all run if none are named):
//   behavior   old vs new js: same scripted steps on the main page and Touch GUI, compares everything they do
//   poller     the stats request timing in js/common.js against a model of the intended policy
//   css        old vs new css/main.css and css/simple.css: do they render identically?
//   layout     Touch GUI buttons: text fits the cells, cells are equal and fill the button
//
// Options:
//   --old <ref|dir>   the version to compare against: a git ref (branch, tag, commit) or a directory that has js/ and css/.
//                     Default HEAD, ie. the last commit
//   --new <ref|dir>   the version being tested. Default . (this checkout's working tree)
//   --quick           behavior: skip the repeatability run of the old version
//   --full            poller: simulate hours instead of minutes, to reach the slow request rates
//   --polling         behavior: let each version run its own stats polling (default: both get identical stats replies)
//   --shots <dir>     layout: also write Touch GUI screenshots to this directory
const { launchBrowser, resolveSide, startServer } = require('./lib/env');
const { mainPage, touchGuiPage, mainCssPage } = require('./lib/fixtures');
const { runBehavior } = require('./behavior');
const { runPoller } = require('./poller');
const { runCss } = require('./css');
const { runLayout } = require('./layout');

const SUITES = ['behavior', 'poller', 'css', 'layout'];

function parseArguments(argv) {
	const options = { suites: [], old: 'HEAD', new: '.', quick: false, full: false, polling: false, shots: null };
	for(let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if(arg === '--old' || arg === '--new' || arg === '--shots')
			options[arg.slice(2)] = argv[++i];
		else if(arg === '--quick' || arg === '--full' || arg === '--polling')
			options[arg.slice(2)] = true;
		else if(SUITES.includes(arg))
			options.suites.push(arg);
		else {
			console.log(require('fs').readFileSync(__filename, 'utf8').split('\n').slice(1, 19).map(l => l.replace(/^\/\/ ?/, '')).join('\n'));
			process.exit(arg === '--help' ? 0 : 2);
		}
	}
	if(!options.suites.length)
		options.suites = SUITES;
	return options;
}

(async () => {
	const options = parseArguments(process.argv.slice(2));
	const sides = { old: resolveSide(options.old), new: resolveSide(options.new) };
	console.log(`old: ${options.old} (${sides.old})\nnew: ${options.new} (${sides.new})\n`);

	const pages = {
		'/main.html': p => mainPage(p.get('side')),
		'/simple.html': p => touchGuiPage(p.get('side'), p.get('css') || p.get('side'), p.get('modify') !== '0'),
		'/css-main.html': p => mainCssPage(p.get('css')),
		'/poller.html': p => `<!DOCTYPE html><html><body><script src="/js/${p.get('side')}/common.js"></script></body></html>`
	};
	const server = await startServer(sides, pages);
	const browser = await launchBrowser();
	const runners = {
		behavior: () => runBehavior(browser, server.url, options),
		poller: () => runPoller(browser, server.url, options),
		css: () => runCss(browser, server.url),
		layout: () => runLayout(browser, server.url, options)
	};
	let allOk = true;
	for(const name of options.suites) {
		const started = Date.now();
		const result = await runners[name]();
		allOk = allOk && result.ok;
		console.log(`== ${name}: ${result.ok ? 'PASS' : 'FAIL'} (${Math.round((Date.now() - started) / 1000)} s)`);
		for(const line of result.lines)
			console.log('   ' + line);
		console.log('');
	}
	await browser.close();
	server.close();
	console.log(allOk ? 'ALL PASSED' : 'FAILED');
	process.exit(allOk ? 0 : 1);
})().catch(error => {
	console.error(error);
	process.exit(2);
});
