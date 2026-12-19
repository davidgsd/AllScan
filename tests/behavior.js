// Behavior test: runs the same scripted steps against the old and new js and reports any difference in what the
// page shows (HTML, form values, title, localStorage), the alerts shown, the EventSource connections and the
// requests sent. The old version is also run twice to prove the steps are repeatable.
//
// By default the pages' own stats polling is switched off and identical stats replies are fed to both versions,
// so a change in request timing doesn't show up as a difference (timing is tested by poller.js).
// With the polling option, each version polls by itself.
const { openPage, tick, run, setValue, emit, recorder, disablePolling } = require('./lib/driver');

const STATS_NODES = ['2000', '2001', '2002', '2003', '5000', '55555']; // Stats nodes in the main page's Favorites table

// ---------------------------------------------------------------------------------------------------------
// Main page (js/main.js)

// The data the SSE 'nodes' event sends. Options set the COS and PTT keyed flags
function nodesData(keyed = {}) {
	const self = {node: 1, info: 'self', lnodes: ['2000', '5000'], num_links: 2, num_alinks: 3,
		ip: '', last_keyed: '', direction: '', elapsed: '', mode: ''};
	const remote = (node, info, ip, extra) => Object.assign({node: node, info: info, ip: ip, keyed: 'no',
		last_keyed: 'Never', direction: 'OUT', elapsed: '01:00:00', mode: 'R'}, extra);
	return {1999: {remote_nodes: [
		self,
		remote(2000, '<a href="#">Alpha</a>', '1.1.1.1', {keyed: 'yes', cos_keyed: keyed.cos ? 1 : 0, tx_keyed: keyed.tx ? 1 : 0,
			last_keyed: '00:01', elapsed: '00:10:00', mode: 'T'}),
		remote(2002, '', '2.2.2.2', {direction: 'IN', elapsed: '00:00:05', mode: 'C'}),
		remote(55555, 'Foxtrot', '3.3.3.3', {}),
		remote(77777, 'Other', '4.4.4.4', {mode: 'X'})
	]}};
}

async function mainPageSteps(browser, baseUrl, side, polling) {
	const { context, page, errors } = await openPage(browser, `${baseUrl}/main.html?side=${side}&tx=2`, {width: 900, height: 900});
	const steps = [];
	const step = recorder(page, steps);
	const call = code => run(page, code);

	if(!polling)
		await disablePolling(page);
	await call("asInit('server.php?nodes=1999')");
	await step('init');

	if(polling) {
		await tick(page, 400000);
		await step('stats polling');
	} else {
		// Feed the same stats replies to both versions, 7 seconds apart, instead of letting them poll
		for(let round = 0; round < 30; round++) {
			for(const node of STATS_NODES) {
				await page.evaluate(node => {
					const reply = __serve('/allscan/stats/stats.php', 'node=' + node);
					if(typeof statsPoller !== 'undefined')
						statsPoller.handleResponse(reply.status, reply.body);
					else
						handleStatsResponse(reply.status, reply.body);
				}, node);
				await page.clock.runFor(7000);
			}
			// Look at the early rounds too: the stats values change every round, and the colors have thresholds
			if(round < 10)
				await step(`stats replies, round ${round + 1}`);
		}
		await step('stats replies');
	}

	// Server-sent events
	await emit(page, 0, 'nodes', nodesData());
	await step('nodes event');
	const times = {1: {last_keyed: '11:11', elapsed: '22:22'}, 2: {last_keyed: '33:33', elapsed: '44:44'}, 99: {last_keyed: 'x', elapsed: 'y'}};
	await emit(page, 0, 'nodetimes', {1999: {remote_nodes: times}});
	await step('nodetimes');
	for(const [cos, tx] of [[1, 0], [0, 1], [1, 1], [0, 0]]) {
		await emit(page, 0, 'nodes', nodesData({cos: cos, tx: tx}));
		await step(`nodes cos=${cos} tx=${tx}`);
	}
	await emit(page, 0, 'nodes', {1999: {remote_nodes: [{node: 1, info: 'NO CONNECTION', lnodes: []}]}});
	await step('no connection');
	await emit(page, 0, 'nodes', nodesData());
	await emit(page, 0, 'connection', {status: 'Connection status here', node: '1999'});
	await step('connection event');
	await emit(page, 0, 'connection', {status: 'no node field'});
	await emit(page, 0, 'errMsg', {status: 'bad thing'});
	await step('errMsg');
	for(let i = 0; i < 125; i++)
		await emit(page, 0, 'nodetimes', {1999: {remote_nodes: {}}});
	await tick(page, 10);
	await step('125 nodetimes (CPU temp request)');

	// Node control buttons
	await setValue(page, 'node', '2000');
	for(const [label, code] of [['connect', "connectNode('connect')"], ['monitor', "connectNode('monitor')"],
			['local monitor', "connectNode('localmonitor')"], ['disconnect', 'disconnectNode()'], ['dtmf', 'dtmfCmd()']]) {
		await call(code);
		await step(label);
	}
	await page.evaluate(() => {
		document.getElementById('permanent').checked = true;
		document.getElementById('automondisc').checked = true;
		document.getElementById('autodisc').checked = false;
	});
	await call("connectNode('monitor')");
	await step('connect with permanent and auto monitor disconnect');
	await setValue(page, 'node', '*712#,A');
	await call('dtmfCmd()');
	await step('dtmf with special characters');
	await setValue(page, 'node', '9999');
	await call("connectNode('connect')");
	await step('server error response');
	await setValue(page, 'node', '0');
	await call("connectNode('connect')");
	await setValue(page, 'node', '');
	await call("connectNode('connect')");
	await call('disconnectNode()');
	await call('dtmfCmd()');
	await step('validation alerts');

	// Disconnect before Connect setting
	await page.evaluate(() => {
		const checkbox = document.getElementById('autodisc');
		checkbox.checked = true;
		checkbox.dispatchEvent(new Event('change'));
		window.dispatchEvent(new StorageEvent('storage', {key: 'allscan.autodisc.1999', newValue: 'false'}));
	});
	await step('autodisc setting');

	// Sorting the Favorites table by Keyed, Rx% and LCnt
	for(const col of [5, 5, 6, 6, 5, 7])
		await call(`sortFavStats(${col})`);
	await step('sort');

	// Favorites editor
	await page.evaluate(() => document.querySelectorAll('#favs td.nodeNum')[4].click());
	await call('openFavoriteEditor()');
	await step('editor opened');
	for(const [node, label, order] of [['12', 'x', '1'], ['1234', '', '1'], ['1234', 'a"b', '1'], ['1234', 'ok', '0'], ['2345', 'New label', '3']]) {
		await setValue(page, 'favoriteEditNode', node);
		await setValue(page, 'favoriteEditLabel', label);
		await setValue(page, 'favoriteEditOrder', order);
		await call('submitFavoriteEdit()');
	}
	await step('editor validation and submit');
	await page.evaluate(() => document.getElementById('favoriteEditModal').dispatchEvent(new MouseEvent('click', {bubbles: true})));
	await step('editor backdrop click');
	await setValue(page, 'node', '4242');
	await call('openFavoriteEditor()');
	await setValue(page, 'node', '2002');
	await call('openFavoriteEditor()');
	await page.keyboard.press('Escape');
	await step('editor alert and Escape key');
	await setValue(page, 'node', '2000');
	await call("confirmFavAction('Delete Favorite')");
	await setValue(page, 'node', '');
	await call("confirmFavAction('Delete Favorite')");
	await step('confirm');

	// Schedule dialog
	await setValue(page, 'node', '2000');
	await call('openScheduleDialog()');
	await step('schedule dialog opened');
	await page.evaluate(() => document.querySelectorAll('#schedList input[type=button]')[0].click());
	await step('schedule toggle');
	await page.evaluate(() => document.querySelectorAll('#schedList input[type=button]')[1].click());
	await step('schedule delete');
	await setValue(page, 'schedNode', 'abc');
	await call('addSchedule()');
	await setValue(page, 'schedNode', '2000');
	await page.evaluate(() => {
		document.querySelectorAll('.schedDay')[0].checked = true;
		document.querySelectorAll('.schedDay')[2].checked = true;
		document.getElementById('schedPerm').checked = true;
	});
	await call('addSchedule()');
	await step('schedule add');
	await page.evaluate(() => document.getElementById('scheduleModal').dispatchEvent(new MouseEvent('click', {bubbles: true})));
	await step('schedule backdrop click');

	// Asterisk restart, then offline and online
	await tick(page, 150000);
	await step('150 seconds later');
	await call('astrestart()');
	await step('restart sent');
	await tick(page, 1200);
	await step('restart +1.2 seconds');
	await tick(page, 400);
	await step('event source reconnected');
	await page.evaluate(() => window.dispatchEvent(new Event('offline')));
	await tick(page, 60000);
	await step('offline');
	await page.evaluate(() => window.dispatchEvent(new Event('online')));
	await tick(page, 20000);
	await step('online');
	for(let i = 0; i < 3; i++)
		await emit(page, -1, 'error', {isTrusted: true});
	await emit(page, -1, 'error', 'string error');
	await step('event source errors');
	await tick(page, 16000);
	await step('event source reconnect after errors');

	await context.close();
	return { steps, errors };
}

// ---------------------------------------------------------------------------------------------------------
// Touch GUI (js/simple.js)

const TOUCHGUI_NODES = ['2000', '2001', '2002', '2003', '5000', '55555', '2005', '2006', '2007', '2008'];

// SSE 'nodes' event rows for the Touch GUI's local node
const row = (node, mode, extra = {}) => Object.assign({node: node, info: 'x', ip: '1.1.1.1', keyed: 'no',
	last_keyed: '', direction: 'OUT', elapsed: '', mode: mode}, extra);

async function touchGuiSteps(browser, baseUrl, side, polling, canModify) {
	const url = `${baseUrl}/simple.html?side=${side}&css=${side}&modify=${canModify ? 1 : 0}&tx=100`;
	const { context, page, errors } = await openPage(browser, url, {width: 820, height: 900});
	const steps = [];
	const step = recorder(page, steps);
	const nodes = rows => emit(page, 0, 'nodes', {1999: {remote_nodes: rows}});

	if(!polling)
		await disablePolling(page);
	await run(page, 'simpleInit()');
	await step('init');
	await tick(page, 100);
	await step('after text fitting');

	if(polling) {
		await tick(page, 1000000);
		await step('stats polling');
	} else {
		// Feed the same stats replies to both versions
		for(let round = 0; round < 12; round++) {
			for(const node of TOUCHGUI_NODES) {
				await page.evaluate(node => {
					const reply = __serve('/allscan/stats/stats.php', 'node=' + node);
					if(reply.status === 200) {
						const data = JSON.parse(reply.body).data;
						if(data.stats)
							updateChannelActivity(data.stats);
					}
				}, node);
				await page.clock.runFor(30000);
			}
			await step(`stats replies, round ${round + 1}`);
		}
		await step('stats replies');
	}

	// Connection states shown in the status panel
	await nodes([row(1, ''), row(2000, 'T')]);
	await step('connected to a channel');
	await nodes([row(1, ''), row(2000, 'T', {cos_keyed: 1})]);
	await step('rx');
	await nodes([row(1, ''), row(2000, 'T', {tx_keyed: 1, cos_keyed: 1})]);
	await step('tx and rx');
	await nodes([row(1, ''), row(2000, 'T', {tx_keyed: 1})]);
	await step('tx');
	await nodes([row(1, ''), row(2001, 'C')]);
	await step('connecting');
	await nodes([row(1, ''), row(2000, 'T'), row(2001, 'R'), row(88888, 'T')]);
	await step('extra connections');
	await nodes([row(1, ''), row(88888, 'T')]);
	await step('only a node that is not a channel');
	await nodes([{info: 'NO CONNECTION', node: 0}]);
	await step('no connection');
	await emit(page, 0, 'nodes', {7777: {remote_nodes: []}});
	await step('data for another node');
	await emit(page, 0, 'connection', {status: 'Conn msg'});
	await emit(page, 0, 'connection', {});
	await emit(page, 0, 'errMsg', {status: 'oops'});
	await step('connection and error messages');

	// Buttons
	await nodes([row(1, ''), row(2000, 'T'), row(2001, 'R')]);
	await step('extra connections again');
	await page.evaluate(() => document.querySelectorAll('.channel-btn')[1].click());
	await step('click channel 2');
	await page.evaluate(() => document.getElementById('disconnectAllBtn').click());
	await step('disconnect all');
	await nodes([row(1, ''), row(2000, 'T')]);
	await page.evaluate(() => document.getElementById('disconnectBtn').click());
	await step('disconnect');
	await page.evaluate(() => {
		document.getElementById('autodiscBtn').click();
		document.querySelectorAll('.channel-btn')[0].click();
	});
	await step('autodisc toggled, then connect');
	await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', {key: 'allscan.autodisc.1999', newValue: 'true'})));
	await step('autodisc changed in another tab');
	await page.evaluate(() => {
		document.getElementById('scrollDownBtn').click();
		document.getElementById('scrollUpBtn').click();
	});
	await tick(page, 1500);
	await step('scroll buttons');
	await page.evaluate(() => {
		const viewport = document.getElementById('channelsViewport');
		viewport.scrollTop = 300;
		viewport.dispatchEvent(new Event('scroll'));
	});
	await step('viewport scrolled');

	// Screen size changes re-fit the card text
	for(const [width, height] of [[500, 700], [1100, 500]]) {
		await page.setViewportSize({width: width, height: height});
		await page.evaluate(() => window.dispatchEvent(new Event('resize')));
		await tick(page, 100);
		await step(`resize ${width}x${height}`);
	}

	// Footer status message formatting
	await emit(page, 0, 'nodes', {1999: {remote_nodes: []}});
	const asl = 'ASL Ver: 3.5<br>Line two<br>Channel driver settings:<br>Foo Level currently set to 3<br>Bar Level currently set to 2';
	await emit(page, 0, 'connection', {status: asl});
	await step('status message formatting');
	await emit(page, 0, 'connection', {status: 'ASL Ver: x<br>only'});
	await step('short status message');

	// Event source errors
	await emit(page, 0, 'error', {isTrusted: true});
	await step('event source error');
	await tick(page, 16000);
	await step('event source reconnect');
	await emit(page, -1, 'error', {isTrusted: true});
	await emit(page, -1, 'error', {isTrusted: true});
	await tick(page, 16000);
	await step('repeated event source errors');

	await context.close();
	return { steps, errors };
}

// ---------------------------------------------------------------------------------------------------------

// Compares two runs. Returns lines describing every difference
function compare(label, a, b) {
	const lines = [];
	const show = text => JSON.stringify(text).slice(0, 300);
	if(a.steps.length !== b.steps.length)
		lines.push(`[${label}] number of steps differs: ${a.steps.length} vs ${b.steps.length}`);
	a.steps.forEach((stepA, i) => {
		const stepB = b.steps[i];
		if(!stepB)
			return;
		for(const key of Object.keys(stepA.snapshot)) {
			const x = JSON.stringify(stepA.snapshot[key]);
			const y = JSON.stringify(stepB.snapshot[key]);
			if(x === y)
				continue;
			lines.push(`[${label}] step "${stepA.label}": ${key} differs`);
			let at = 0;
			while(at < x.length && x[at] === y[at])
				at++;
			lines.push('    first: ...' + x.slice(Math.max(0, at - 70), at + 110));
			lines.push('    second: ...' + y.slice(Math.max(0, at - 70), at + 110));
		}
		if(JSON.stringify(stepA.requests) !== JSON.stringify(stepB.requests)) {
			lines.push(`[${label}] step "${stepA.label}": requests differ`);
			lines.push('    first: ' + show(stepA.requests));
			lines.push('    second: ' + show(stepB.requests));
		}
	});
	if(JSON.stringify(a.errors) !== JSON.stringify(b.errors))
		lines.push(`[${label}] page errors differ: ${show(a.errors)} vs ${show(b.errors)}`);
	return lines;
}

// Runs the old and new versions through a scenario. runScenario(side) returns {steps, errors}
async function compareSides(name, runScenario, quick, out) {
	const oldRun = await runScenario('old');
	const newRun = await runScenario('new');
	let failed = false;
	if(!quick) {
		const again = await runScenario('old');
		const repeat = compare(name + ' repeatability', oldRun, again);
		if(repeat.length) {
			failed = true;
			out.push(`${name}: steps are not repeatable (flaky test, not a code difference):`, ...repeat.slice(0, 6));
		}
	}
	const differences = compare(name, oldRun, newRun);
	const errorNote = newRun.errors.length ? `, page errors in new: ${newRun.errors.length}` : '';
	out.push(`${name}: ${oldRun.steps.length} steps, ${differences.length ? 'DIFFERENCES FOUND' : 'identical'}${errorNote}`);
	if(differences.length) {
		failed = true;
		out.push(...differences.slice(0, 30));
		if(differences.length > 30)
			out.push(`    ... and ${differences.length - 30} more lines`);
	}
	if(newRun.errors.length) {
		failed = true;
		out.push('    page errors in new: ' + JSON.stringify(newRun.errors));
	}
	return !failed;
}

// options: {polling, quick}. Returns {ok, lines}
async function runBehavior(browser, baseUrl, options) {
	const out = [];
	let ok = true;
	ok = await compareSides('main page', side => mainPageSteps(browser, baseUrl, side, options.polling), options.quick, out) && ok;
	for(const canModify of [true, false]) {
		const name = canModify ? 'Touch GUI' : 'Touch GUI (read-only)';
		ok = await compareSides(name, side => touchGuiSteps(browser, baseUrl, side, options.polling, canModify), options.quick, out) && ok;
	}
	return { ok, lines: out };
}

module.exports = { runBehavior };
