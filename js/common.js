// AllScan shared functions, used by both the main page (main.js) and the TouchGUI (simple.js)
// This file must be loaded before main.js or simple.js
const $ = id => document.getElementById(id);
let c0;

// POST url-encoded data. cb(status, responseText) is called when done; status is 0 if the request failed
async function post(url, data, cb) {
	const options = {
		method: 'POST',
		headers: {'Content-Type': 'application/x-www-form-urlencoded'},
		body: new URLSearchParams(data).toString()
	};
	let status = 0;
	let text = '';
	try {
		const response = await fetch(url, options);
		text = await response.text();
		status = response.status;
	} catch(e) {
		// Request failed. Status stays 0
	}
	cb(status, text);
}

function convertRange(val, min, max) {
	if(val > 100)
		val = 100;
	else if(val < 0)
		val = 0;
	return Math.round(val * (max - min) / 100 + min);
}

// Stats values are numbers, or '-' (or missing) when the node has no data
const isNum = v => v !== undefined && v !== null && isFinite(Number(v));

// Node numbers that ASL stats can be requested for. Skips private and EchoLink node#s.
const isStatsNode = node => Number(node) >= 2000 && Number(node) < 3000000;

function calcReqIntvl(statsReqCnt, favsCnt) {
	// Do initial stats requests quickly to populate Favs table then reduce request rate so if multiple
	// clients are using the node the ASL stats request limit (30/min) will be less likely to be exceeded
	if(statsReqCnt > 9000)
		return 10000; // 6/min after 12hrs
	if(statsReqCnt > 4000)
		return 6000; // 10/min after 4hrs
	if(statsReqCnt > 600)
		return 4000; // 15/min after 30min
	if(statsReqCnt > 200)
		return 3000; // 20/min after first 5-10 scans of table
	if(statsReqCnt > 2 * favsCnt || statsReqCnt > 20)
		return 2000; // 30/min after initial scan
	return 1000;
}

// ASL stats: requests the stats for one node at a time, cycling through a list of nodes. Used by both Views
// so that they have the same request timing and error handling. Options:
//   url: the stats request URL
//   getNodes(): returns the array of node#s to scan
//   onStats(stats, status): called with the stats for each node, and the status message
//   onMsg(msg): optional, called with scan messages
//   onError(msg): optional, called with HTTP errors, the first time one occurs
class StatsPoller {
	constructor(options) {
		this.options = options;
		this.idx = 0;      // Index of the next node to request
		this.reqCnt = 0;   // Count of requests made
		this.nodeCnt = 0;  // Count of nodes being scanned
		this.err = false;  // Set once an HTTP error has been reported, until the next successful response
		this.tmr = null;
	}
	// Request the next node's stats in delay ms
	start(delay) {
		clearTimeout(this.tmr);
		this.tmr = setTimeout(() => this.request(), delay);
	}
	stop() {
		clearTimeout(this.tmr);
	}
	// Start again in delay ms with the request rate starting over, eg. after going back online
	restart(delay) {
		this.reqCnt = 0;
		this.start(delay);
	}
	request() {
		// ASL API request limit is 30 reqs/minute. In case of multiple users ideally do no
		// more than one req per 4 secs and increase that time if any requests return an error.
		const nodes = this.options.getNodes();
		this.nodeCnt = nodes.length;
		if(this.nodeCnt == 0)
			return;
		if(this.idx >= this.nodeCnt)
			this.idx = 0;
		const node = nodes[this.idx];
		//statMsg('Requesting ASL Stats for ' + node + '...');
		//var parms = 'node=' + rnodes.join(',');
		this.reqCnt++;
		post(this.options.url, {node: node}, (status, text) => this.handleResponse(status, text));
	}
	handleResponse(status, text) {
		if(status != 200) {
			this.error('/stats/ HTTP error ' + status + '. Retrying in 15 Secs...');
			return;
		}
		// statMsg('statsResponse: ' + xhs.responseText);
		let data;
		try {
			data = JSON.parse(text).data;
		} catch(e) {}
		// Data structure: event=stats; status=LogMsg; stats=statsStruct
		if(!data) {
			this.error('/stats/ invalid response. Retrying in 15 Secs...');
			return;
		}
		if(data.stats === undefined) {
			if(data.retcode == 404) {
				this.msg('ASL Stats 404 response for node ' + data.node + '. Check node number.');
				this.idx++;
				this.start(calcReqIntvl(this.reqCnt, this.nodeCnt));
				return;
			}
			if(data.retcode != 429) {
				this.msg(data.status + '. Will retry in 15 Seconds...');
				this.idx++;
			}
			this.start(15000);
			return;
		}
		this.idx++;
		this.options.onStats(data.stats, data.status);
		let tms = calcReqIntvl(this.reqCnt, this.nodeCnt);
		// Don't request stats for same node more than every ~30s
		if(tms * this.nodeCnt < 30000 && this.reqCnt >= 2 * this.nodeCnt)
			tms = 30000 / this.nodeCnt;
		this.start(tms);
		this.err = false;
	}
	// Report an error the first time it happens, and try the same node again in 15 secs
	error(msg) {
		if(!this.err) {
			if(this.options.onError)
				this.options.onError(msg);
			this.err = true;
		}
		this.start(15000);
	}
	msg(text) {
		if(this.options.onMsg)
			this.options.onMsg(text);
	}
}

// Rolling avg Tx activity indication for each node, from successive ASL stats samples
class TxTracker {
	constructor() {
		this.cnt = {}; // Last Tx Cnt (keyups)
		this.tim = {}; // Time of last sample
		this.tt = {};  // Last total Tx time
		this.avg = {}; // Rolling avg Tx activity, 0-100
	}
	// Calculate rolling avg Tx activity indication. Returns Tx count and time deltas since the last
	// sample, and the new average.
	update(node, s, time) {
		if(!this.cnt[node] || s.keyups < this.cnt[node] || s.txtime < this.tt[node]) {
			this.cnt[node] = s.keyups;
			this.tim[node] = 0;
			this.tt[node] = s.txtime;
			this.avg[node] = 0;
		}
		let txd = s.keyups - this.cnt[node];
		let ttd = s.txtime - this.tt[node];
		const dt = time - this.tim[node];
		if(ttd > 2 * dt || txd > dt / 3)
			txd = ttd = 0;
		this.tim[node] = time;
		const txp = dt ? Math.min(100, Math.round(100 * ttd / dt)) : 0;
		if(s.keyed == 1)
			this.avg[node] = 100;
		else if(this.avg[node] + txp > 2)
			this.avg[node] = Math.round(this.avg[node] / 2 + txp / 2);
		else
			this.avg[node] = 0;
		// Store last Tx Cnt & total time
		this.cnt[node] = s.keyups;
		this.tt[node] = s.txtime;
		return {txd: txd, ttd: ttd, avg: this.avg[node]};
	}
}

// Same format as secsToTimeUnits() in include/common.php: '-' if no value, else the secs in the largest whole unit
const KEYTIME_UNITS = [{u: 'y', secs: 31536000}, {u: 'w', secs: 604800}, {u: 'd', secs: 86400}, {u: 'h', secs: 3600}, {u: 'm', secs: 60}];
function secsToTimeUnits(secs) {
	if(!isNum(secs) || secs === '' || secs === false)
		return '-';
	secs = Number(secs);
	if(secs === 0)
		return '0';
	for(let i = 0; i < KEYTIME_UNITS.length; i++) {
		const unit = KEYTIME_UNITS[i];
		if(secs >= unit.secs)
			return Math.round(secs / unit.secs) + unit.u;
	}
	return secs + 's';
}

// The ASL stats keytime (time since the node last keyed) is not reliably reported, and some nodes never show
// keyed=1 even when active. Fill it in from the other activity indications: if keyed=1 the node is keyed now, so
// keytime is the age of the stats report (timeAgo). Else if the Tx avg is > 0 and keytime is missing, 0 (nodes that
// don't report it can show 0, false or null) or over KEYTIME_MAX, use timeAgo if the total Tx time increased in the last request (tx.ttd), or else estimate it from the
// Tx avg: 60s (avg 100) up to KEYTIME_MAX (avg 1). tx is the result of TxTracker.update().
// Returns the keytime in secs and its formatted version.
const KEYTIME_MAX = 600;
function adjustKeytime(s, tx) {
	let keytime = s.keytime;
	// A keytime of 0 (even as the string "0"), false, '' or null means the node doesn't report it
	if(!(Number(keytime) > 0))
		keytime = null;
	if(isNum(s.timeAgo)) {
		const timeAgo = Number(s.timeAgo);
		const invalid = (keytime === null) || Number(keytime) > KEYTIME_MAX;
		if(s.keyed == 1)
			keytime = timeAgo;
		else if(tx.avg > 0 && invalid)
			keytime = (tx.ttd > 0) ? timeAgo : Math.round(Math.max(60, KEYTIME_MAX / Math.sqrt(tx.avg)));
	}
	return {keytime: keytime, ktf: secsToTimeUnits(keytime)};
}

// Background colors for the stats elements. These return a CSS color, or null if the element
// should have none. indexColor() returns 'transparent' instead
const hsl = (h, s, l) => 'hsl(' + h + ',' + s + '%,' + l + '%)';
// # column: red when Tx is active, or when recently keyed (if keytime is passed), else green if the
// node is active, and darker green if it is also a web transceiver
function indexColor(txAvg, active, wt, keytime) {
	if(txAvg > 5)
		return hsl(0, 100, convertRange(txAvg, 15, 29));
	if(keytime !== undefined && keytime !== null && keytime < 300)
		return hsl(0, 100, convertRange(100 - keytime / 3, 15, 29));
	if(active)
		return wt ? hsl(150, 50, 20) : hsl(150, 50, 15);
	return 'transparent';
}
// Keyed column. ktf is the formatted keytime, '-' if the node has none.
// The keyed, txAvg (diff between subsequent txtime vals), and keytime (time since node Rx last keyed)
// values can be inconsistent. Some nodes never show keyed=1 even when they are in fact keyed; some nodes
// show an old keytime yet TxAvg indicates recent activity. Don't show bgnd color if data not consistent
function keyedColor(ktf, keytime, txAvg) {
	if(ktf === undefined || ktf === null || ktf === '-' || keytime > 86400)
		return null;
	if(keytime > 600 && txAvg > 10)
		return null;
	// log of 60, 3600, 86400 ~= 4, 8, 11
	return hsl(0, 100, convertRange(100 - 9 * Math.log(keytime), 5, 29));
}
function rxColor(pct) {
	if(isNum(pct) && Number(pct) > 2)
		return hsl(125, 40, convertRange(2 * pct, 10, 30));
	return null;
}
function linkColor(count) {
	if(isNum(count) && Number(count) > 2)
		return hsl(240, 40, convertRange(3 * count, 15, 30));
	return null;
}

// The Disconnect before Connect setting is remembered per local node in localStorage
class AutodiscPref {
	constructor(localNode, defaultValue) {
		this.key = 'allscan.autodisc.' + localNode;
		this.defaultValue = defaultValue;
	}
	save(value) {
		try {
			localStorage.setItem(this.key, value ? 'true' : 'false');
		} catch(e) {}
	}
	// The saved setting. If there is none the default is saved and returned.
	load() {
		try {
			const value = localStorage.getItem(this.key);
			if(value === 'true' || value === 'false')
				return value === 'true';
			localStorage.setItem(this.key, this.defaultValue ? 'true' : 'false');
		} catch(e) {}
		return this.defaultValue;
	}
	// Calls cb(value) when the setting is changed in another browser tab
	watch(cb) {
		window.addEventListener('storage', event => {
			if(event.key === this.key && (event.newValue === 'true' || event.newValue === 'false'))
				cb(event.newValue === 'true');
		});
	}
}
