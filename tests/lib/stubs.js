// Browser-side test stubs. Loaded before the AllScan scripts on every test page.
// They replace the network, EventSource, alert() and confirm() so the pages can be driven deterministically.
// URL parameter tx: how much node 2000's total Tx time grows per stats request (see statsReply).

const testParams = new URLSearchParams(location.search);

window.__es = [];         // Fake EventSource objects the page created. Use .emit(type, data) to send an event
window.__alerts = [];     // alert() and confirm() messages
window.__confirms = [];
window.__log = [];        // Requests made, as 'route [[param, value], ...]'
window.__fetchTimes = []; // Date.now() of each request
window.__counters = {};   // Stats requests received per node
window.__lastStats = {};  // Last stats reply per node

window.alert = msg => window.__alerts.push('alert:' + msg);
window.confirm = msg => {
	window.__confirms.push('confirm:' + msg);
	return true;
};

class FakeEventSource {
	constructor(url) {
		this.url = url;
		this.listeners = {};
		this.closed = false;
		this.onerror = null;
		window.__es.push(this);
	}
	addEventListener(type, fn) {
		if(!this.listeners[type])
			this.listeners[type] = [];
		this.listeners[type].push(fn);
	}
	close() {
		this.closed = true;
	}
	emit(type, data) {
		for(const fn of this.listeners[type] || [])
			fn({data: JSON.stringify(data)});
	}
}
window.EventSource = FakeEventSource;

// Scrolling is instant so it doesn't depend on animation timing
Element.prototype.scrollBy = function(options) {
	this.scrollTop += (options && options.top) || 0;
	this.dispatchEvent(new Event('scroll'));
};

// Same formatting as secsToTimeUnits() in include/common.php
function secsToTimeUnits(secs) {
	if(secs === 0)
		return 0;
	if(!secs)
		return '-';
	const units = [['y', 31536000], ['w', 604800], ['d', 86400], ['h', 3600], ['m', 60]];
	for(const [name, size] of units) {
		if(secs >= size)
			return Math.round(secs / size) + name;
	}
	return secs + 's';
}

// Keytime values cycled through by the fake stats, so each color/format range gets used
const KEYTIMES = [0, 45, 250, 299, 300, 400, 3700, 90000, 700000, 40000000, null];

// The fake server's reply to a stats request for a node, the k'th time it is requested.
//   2001: always "node not found" (404)       2002: rate limited (429) the first 2 times
//   2003: HTTP error 500 twice, then an error reply once, then OK      other nodes: OK
function statsReply(node, k) {
	const json = obj => JSON.stringify(obj);
	if(node === '2001')
		return {status: 200, body: json({event: 'stats', data: {node: node, retcode: 404, status: 'Node not found'}})};
	if(node === '2002' && k <= 2)
		return {status: 200, body: json({event: 'stats', data: {node: node, retcode: 429, status: 'Too many'}})};
	if(node === '2003' && k <= 2)
		return {status: 500, body: 'boom'};
	if(node === '2003' && k === 3)
		return {status: 200, body: json({event: 'stats', data: {node: node, retcode: 500, status: 'Server said no'}})};
	const txStep = Number(testParams.get('tx') || 2);
	const stats = {
		node: node,
		keyed: (node === '2000' && k % 5 === 0) ? 1 : 0,
		keyups: 10 + Math.floor(k / 3),
		txtime: 100 + (node === '2000' ? txStep : 0) * k,
		active: (node === '5000' || node === '2000') ? 1 : 0,
		wt: k % 2,
		busyPct: (node === '5000' && k % 2) ? '-' : (node === '55555' ? 50 : k % 7),
		linkCnt: node === '55555' ? 40 : (node === '5000' ? '-' : k % 9)
	};
	if(node !== '55555') {
		stats.keytime = KEYTIMES[(k + (Number(node) % 7)) % KEYTIMES.length];
		if(stats.keytime === null)
			delete stats.keytime;
	}
	stats.ktf = (stats.keytime === undefined) ? '-' : secsToTimeUnits(stats.keytime);
	window.__lastStats[node] = stats;
	return {status: 200, body: json({event: 'stats', data: {status: 'stats ok ' + node, stats: stats}})};
}

// The fake server. Returns {status, body} and logs the request
function __serve(url, body) {
	const route = new URL(url, location.href).pathname.replace('/allscan', '');
	const params = [...new URLSearchParams(body || '').entries()];
	params.sort((a, b) => a[0] < b[0] ? -1 : 1);
	window.__log.push(route + ' ' + JSON.stringify(params));
	const q = Object.fromEntries(params);
	const json = obj => JSON.stringify(obj);
	if(route.endsWith('stats.php')) {
		const count = window.__counters[q.node] = (window.__counters[q.node] || 0) + 1;
		return statsReply(q.node, count);
	}
	if(route.endsWith('schedule.php')) {
		const entries = [
			{id: 'a1', desc: 'Connect 2000 at 08:00', autodisc: true, enabled: true},
			{id: 'b2', desc: 'Disc', autodisc: false, enabled: false}
		];
		return {status: 200, body: json({ok: true, runner: q.action !== 'list', servertime: '12:00', entries: entries})};
	}
	if(route === '/api/' || route === '/api')
		return {status: 200, body: json({event: 'getCpuTemp', data: {data: '48C'}})};
	if(route.endsWith('connect.php') || route.endsWith('cmd.php')) {
		const status = (q.remotenode === '9999') ? 500 : 200;
		return {status: status, body: 'OK ' + route.split('/').pop() + ' ' + (q.button || '')};
	}
	return {status: 404, body: 'Not found'};
}

// Requests are answered right away (in microtasks), so results don't depend on real network timing
window.fetch = function(url, options) {
	window.__fetchTimes.push(Date.now());
	const reply = __serve(url, options && options.body);
	return Promise.resolve({status: reply.status, text: () => Promise.resolve(reply.body)});
};

// For older code that still uses XMLHttpRequest
window.XMLHttpRequest = class {
	constructor() {
		this.readyState = 0;
		this.status = 0;
		this.responseText = '';
		this.onreadystatechange = null;
		this.listeners = {};
	}
	open(method, url) {
		this.url = url;
		this.readyState = 1;
	}
	setRequestHeader() {}
	abort() {}
	addEventListener(type, fn) {
		if(!this.listeners[type])
			this.listeners[type] = [];
		this.listeners[type].push(fn);
	}
	send(body) {
		window.__fetchTimes.push(Date.now());
		const reply = __serve(this.url, body);
		Promise.resolve().then(() => {
			this.status = reply.status;
			this.responseText = reply.body;
			this.readyState = 4;
			if(this.onreadystatechange)
				this.onreadystatechange();
			for(const fn of this.listeners.loadend || [])
				fn();
		});
	}
};
