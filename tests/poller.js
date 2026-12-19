// StatsPoller (js/common.js) timing test. Checks the requests it makes (which node, and when) and the messages
// it reports against an independent model of the intended policy:
//   - one node at a time, cycling through the list; first request 250 ms after start()
//   - after a good reply: wait calcReqIntvl(), and once 2 scans are done keep each node to once per ~30 s
//   - bad node number (404): next node after calcReqIntvl()
//   - rate limited (429): same node again after 15 s
//   - other error replies: next node after 15 s
//   - HTTP error, network failure or garbled reply: same node again after 15 s (reported once, until a good reply)
// Uses a fake clock and a fake network, so even hours of requests take seconds.
const { openPage, START } = require('./lib/driver');

// The fake server's reply for the node at list position i, the k'th time it is requested
function replyKind(i, k) {
	if(i % 11 === 3)
		return 'notfound';
	if(i === 5)
		return k <= 2 ? 'ratelimit' : 'ok';
	if(i === 7)
		return k <= 2 ? 'http500' : (k === 3 ? 'errorreply' : 'ok');
	if(i === 9)
		return k === 1 ? 'garbled' : 'ok';
	if(i === 8)
		return k === 1 ? 'networkfail' : 'ok';
	return 'ok';
}

// The interval table from calcReqIntvl()
function intervalFor(requests, nodes) {
	if(requests > 9000)
		return 10000;
	if(requests > 4000)
		return 6000;
	if(requests > 600)
		return 4000;
	if(requests > 200)
		return 3000;
	if(requests > 2 * nodes || requests > 20)
		return 2000;
	return 1000;
}

// The model. nodeCount nodes, simulated for duration ms. events are {type: 'stop'|'restart', at, delay}
function model(nodeCount, duration, events) {
	const requests = [];
	const messages = [];
	const calls = {};
	const pending = events.slice().sort((a, b) => a.at - b.at);
	let next = 250;  // Time of the next request, or null if stopped
	let index = 0;
	let count = 0;
	let errorShown = false;
	while(true) {
		const eventTime = pending.length ? pending[0].at : Infinity;
		if(next === null && eventTime === Infinity)
			break;
		if(eventTime <= (next === null ? Infinity : next)) {
			const event = pending.shift();
			if(event.type === 'stop') {
				next = null;
			} else {
				count = 0;
				next = event.at + event.delay;
			}
			continue;
		}
		if(next > duration)
			break;
		if(index >= nodeCount)
			index = 0;
		const node = 'n' + index;
		count++;
		calls[node] = (calls[node] || 0) + 1;
		requests.push([next, node]);
		const kind = replyKind(index, calls[node]);
		if(kind === 'http500' || kind === 'networkfail' || kind === 'garbled') {
			if(!errorShown) {
				messages.push([next, 'error']);
				errorShown = true;
			}
			next += 15000;
		} else if(kind === 'notfound') {
			messages.push([next, 'notfound']);
			index++;
			next += intervalFor(count, nodeCount);
		} else if(kind === 'ratelimit') {
			next += 15000;
		} else if(kind === 'errorreply') {
			messages.push([next, 'scanmsg']);
			index++;
			next += 15000;
		} else {
			index++;
			let wait = intervalFor(count, nodeCount);
			if(wait * nodeCount < 30000 && count >= 2 * nodeCount)
				wait = 30000 / nodeCount;
			next += wait;
			errorShown = false;
		}
	}
	return { requests, messages };
}

// Runs a real StatsPoller with a fake network for duration ms. Returns what it requested and reported
async function requestsFromPoller(browser, url, nodeCount, duration, events) {
	const { context, page } = await openPage(browser, url, {width: 400, height: 300});
	await page.evaluate(([nodeCount, events, start, replyKindSource]) => {
		const replyKind = eval('(' + replyKindSource + ')');
		const requests = [];
		const reports = [];
		const calls = {};
		window.__requests = requests;
		window.__reports = reports;
		const elapsed = () => Date.now() - start;
		// A fake post() that answers immediately
		window.post = (url, data, callback) => {
			const node = data.node;
			const index = Number(node.slice(1));
			const k = calls[node] = (calls[node] || 0) + 1;
			requests.push([elapsed(), node]);
			const kind = replyKind(index, k);
			const reply = body => JSON.stringify({data: body});
			if(kind === 'notfound')
				callback(200, reply({node: node, retcode: 404, status: 'not found'}));
			else if(kind === 'ratelimit')
				callback(200, reply({node: node, retcode: 429, status: 'rate limited'}));
			else if(kind === 'errorreply')
				callback(200, reply({node: node, retcode: 500, status: 'error'}));
			else if(kind === 'http500')
				callback(500, 'error');
			else if(kind === 'networkfail')
				callback(0, '');
			else if(kind === 'garbled')
				callback(200, '<html>not json');
			else
				callback(200, reply({status: 'ok', stats: {node: node}}));
		};
		const nodes = [];
		for(let i = 0; i < nodeCount; i++)
			nodes.push('n' + i);
		const poller = new StatsPoller({
			url: 'stats.php',
			getNodes: () => nodes,
			onStats: () => reports.push([elapsed(), 'stats']),
			onMsg: msg => reports.push([elapsed(), msg.includes('404 response') ? 'notfound' : 'scanmsg']),
			onError: () => reports.push([elapsed(), 'error'])
		});
		poller.start(250);
		for(const event of events) {
			if(event.type === 'stop')
				setTimeout(() => poller.stop(), event.at);
			else
				setTimeout(() => poller.restart(event.delay), event.at);
		}
	}, [nodeCount, events, START, replyKind.toString()]);
	await page.clock.runFor(duration);
	const result = await page.evaluate(() => ({requests: window.__requests, reports: window.__reports}));
	await context.close();
	return result;
}

// The calcReqIntvl() table, checked at and around each boundary
async function checkIntervalTable(browser, url) {
	const { context, page } = await openPage(browser, url, {width: 400, height: 300});
	const wrong = await page.evaluate(intervalSource => {
		const expected = eval('(' + intervalSource + ')');
		const bad = [];
		for(const requests of [0, 1, 5, 20, 21, 22, 25, 40, 41, 200, 201, 600, 601, 4000, 4001, 9000, 9001, 20000]) {
			for(const nodes of [0, 1, 3, 10, 12, 50, 128]) {
				if(calcReqIntvl(requests, nodes) !== expected(requests, nodes))
					bad.push(`calcReqIntvl(${requests}, ${nodes}) = ${calcReqIntvl(requests, nodes)}, expected ${expected(requests, nodes)}`);
			}
		}
		return bad;
	}, intervalFor.toString());
	await context.close();
	return wrong;
}

// options: {full}. Returns {ok, lines}
async function runPoller(browser, baseUrl, options) {
	const url = `${baseUrl}/poller.html?side=new`;
	const probe = await openPage(browser, url, {width: 400, height: 300});
	const present = await probe.page.evaluate(() => typeof StatsPoller !== 'undefined');
	await probe.context.close();
	if(!present)
		return { ok: true, lines: ['poller: skipped (no StatsPoller class in this version of js/common.js)'] };

	const lines = [];
	let ok = true;
	const intervalProblems = await checkIntervalTable(browser, url);
	lines.push(`poller: calcReqIntvl table ${intervalProblems.length ? 'WRONG' : 'ok'}`);
	for(const problem of intervalProblems.slice(0, 5))
		lines.push('    ' + problem);
	ok = ok && !intervalProblems.length;

	// A long run is needed to reach the slower request rates (after 600, 4000 and 9000 requests)
	const long = options.full;
	const cases = [
		[1, long ? 40e6 : 3e6, []],
		[6, long ? 60e6 : 3e6, []],
		[6, long ? 60e6 : 3e6, [{type: 'stop', at: 1e6}, {type: 'restart', at: 1.2e6, delay: 15000}]],
		[14, long ? 60e6 : 3e6, []],
		[15, long ? 60e6 : 3e6, []],
		[30, long ? 60e6 : 3e6, []],
		[128, long ? 80e6 : 3e6, []],
		[128, long ? 80e6 : 3e6, [{type: 'stop', at: 1e6}, {type: 'restart', at: 2e6, delay: 15000}]]
	];
	for(const [nodeCount, duration, events] of cases) {
		const got = await requestsFromPoller(browser, url, nodeCount, duration, events);
		const expected = model(nodeCount, duration, events);
		let requestMismatches = 0;
		let first = '';
		const total = Math.max(got.requests.length, expected.requests.length);
		for(let i = 0; i < total; i++) {
			const g = got.requests[i];
			const e = expected.requests[i];
			// Allow a small difference: the model keeps fractions of a millisecond, a browser's timer may not
			if(!g || !e || g[1] !== e[1] || Math.abs(g[0] - e[0]) > 0.05) {
				requestMismatches++;
				if(!first)
					first = `request ${i + 1}: got ${JSON.stringify(g)}, expected ${JSON.stringify(e)}`;
			}
		}
		const reported = got.reports.filter(r => r[1] !== 'stats');
		let messageMismatches = 0;
		for(let i = 0; i < Math.max(reported.length, expected.messages.length); i++) {
			const g = reported[i];
			const e = expected.messages[i];
			if(!g || !e || g[1] !== e[1] || Math.abs(g[0] - e[0]) > 0.05)
				messageMismatches++;
		}
		const caseOk = !requestMismatches && !messageMismatches;
		ok = ok && caseOk;
		const label = `${nodeCount} nodes${events.length ? ', stop and restart' : ''}, ${duration / 1000} s`;
		lines.push(`poller: ${label}: ${got.requests.length} requests (model ${expected.requests.length}), ${caseOk ? 'ok' : 'MISMATCHES'}`);
		if(!caseOk)
			lines.push(`    ${requestMismatches} request and ${messageMismatches} message mismatches. First: ${first}`);
	}
	return { ok, lines };
}

module.exports = { runPoller };
