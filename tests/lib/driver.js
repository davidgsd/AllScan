// Helpers for driving a test page: fake clock, settling, snapshots, and sending events to the page.
const T0 = 1700000000000; // Fake clock start
const START = T0 + 60500; // Fake time the scripted steps begin at. The clock runs in real time while a page loads, so this leaves room for that

// Opens a page with a fake clock that only moves when tick() is called, so timers are deterministic.
// Returns {context, page, errors} where errors collects the page's uncaught JS errors.
async function openPage(browser, url, viewport) {
	const context = await browser.newContext({ viewport: viewport });
	const page = await context.newPage();
	const errors = [];
	page.on('pageerror', e => errors.push(String(e).split('\n')[0]));
	await page.clock.install({ time: T0 });
	await page.goto(url);
	await page.clock.pauseAt(START);
	return { context, page, errors };
}

// Lets promises and queued events finish. The fake network answers in microtasks, but a few
// message-channel round trips also let anything chained after them run
async function settle(page) {
	for(let i = 0; i < 3; i++) {
		await page.evaluate(() => new Promise(resolve => {
			const channel = new MessageChannel();
			channel.port1.onmessage = () => resolve();
			channel.port2.postMessage(0);
		}));
	}
}

// Moves the fake clock forward ms. It moves in 997 ms steps (settling after each) so that at most one of the
// pages' round-number timers fires per step, which keeps the order of events stable
async function tick(page, ms) {
	while(ms > 0) {
		const step = Math.min(ms, 997);
		await page.clock.runFor(step);
		await settle(page);
		ms -= step;
	}
}

// Runs JS code (a string) in the page. Strings are used so that top-level const/let/class names of the
// AllScan scripts can be referenced
const run = (page, code) => page.evaluate(code);

// Sets a form field's value
const setValue = (page, id, value) => page.evaluate(([id, value]) => { document.getElementById(id).value = value; }, [id, value]);

// Sends an event from the fake EventSource at index (negative counts from the end). Type 'error' calls onerror
const emit = (page, index, type, data) => page.evaluate(([index, type, data]) => {
	const source = window.__es[index < 0 ? window.__es.length + index : index];
	if(type === 'error')
		source.onerror(data);
	else
		source.emit(type, data);
}, [index, type, data]);

// Everything about the page's state that a test compares
function snapshot(page) {
	return page.evaluate(() => {
		const forms = [];
		for(const el of document.querySelectorAll('input,select,textarea'))
			forms.push((el.id || el.className) + '=' + (el.type === 'checkbox' ? el.checked : el.value));
		const sources = [];
		for(const source of window.__es)
			sources.push(source.url + (source.closed ? ' (closed)' : ''));
		return {
			html: document.body.innerHTML,
			title: document.title,
			localStorage: JSON.stringify(Object.entries(localStorage).sort()),
			alerts: window.__alerts.slice(),
			confirms: window.__confirms.slice(),
			eventSources: sources,
			forms: forms
		};
	});
}

// Returns step(label), which records a snapshot and the requests made since the previous step into steps
function recorder(page, steps) {
	return async label => {
		await settle(page);
		const requests = await page.evaluate(() => window.__log.splice(0));
		steps.push({ label: label, snapshot: await snapshot(page), requests: requests });
	};
}

// Switches off the pages' own stats polling (old code: getStats / getChannelStats, new code: StatsPoller), so a test
// can control what stats the page gets
function disablePolling(page) {
	return page.evaluate(() => {
		if(typeof StatsPoller !== 'undefined')
			StatsPoller.prototype.start = function() {};
		else if(typeof getStats !== 'undefined')
			getStats = function() {};
		else if(typeof getChannelStats !== 'undefined')
			getChannelStats = function() {};
	});
}

module.exports = { T0, START, openPage, settle, tick, run, setValue, emit, snapshot, recorder, disablePolling };
