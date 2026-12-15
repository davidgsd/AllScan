// AllScan shared functions, used by both the main page (main.js) and the TouchGUI (simple.js)
// This file must be loaded before main.js or simple.js
function $(id) {
	return document.getElementById(id);
}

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
function isNum(v) {
	return v !== undefined && v !== null && isFinite(Number(v));
}

// Node numbers that ASL stats can be requested for. Skips private and EchoLink node#s.
function isStatsNode(node) {
	node = Number(node);
	return node >= 2000 && node < 3000000;
}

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

// Background colors for the stats elements. These return a CSS color, or null if the element
// should have none. indexColor() returns 'transparent' instead
function hsl(h, s, l) {
	return 'hsl(' + h + ',' + s + '%,' + l + '%)';
}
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
	if(ktf === undefined || ktf === null || ktf === '-')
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
