// AllScan main page script: connection status table, favorites table, node controls.
// Everything lives inside this closure. The functions PHP calls from inline handlers
// (onClick="connectNode(...)", onLoad="asInit(...)", etc.) are exported at the bottom.
(function() {
'use strict';

const astApiDir = 'astapi/';
const statsDir = 'stats/';
const apiDir = 'api/';
const $ = id => document.getElementById(id);

let source, evtSrcUrl, evtSrcRldTmr, statsTmr;
let hbcnt = 0, pgTitle, favsCnt = 0, c0;
let statsIdx = 0, statsReqCnt = 0, statsErr = false;
let lastStatMsg = '', localNode, lnodes = [];
// Per-node Tx activity tracking: keyup count, last sample time, total Tx time, rolling average
const txCnt = {}, txTim = {}, txTT = {}, txAvg = {};
// DOM elements
let hb, rnode, conncnt, ftbl, statmsg, scanmsg, cputemp;

// POST url-encoded data. cb(status, responseText) is called when done; status is 0 if the request failed.
function post(url, data, cb) {
	fetch(url, {
		method: 'POST',
		headers: {'Content-Type': 'application/x-www-form-urlencoded'},
		body: new URLSearchParams(data).toString()
	})
		.then(r => r.text().then(text => [r.status, text]))
		.catch(() => [0, ''])
		.then(([status, text]) => cb(status, text));
}

function asInit(url) {
	if(typeof(EventSource) === 'undefined') {
		alert("ERROR: Your browser does not support server-sent events.");
		return;
	}
	hb = $('hb');
	ftbl = $('favs');
	localNode = $('localnode').value;
	rnode = $('node');
	conncnt = $('conncnt');
	statmsg = $('statmsg');
	scanmsg = $('scanmsg');
	cputemp = $('cputemp');
	pgTitle = document.title;
	// Init Event Source (Connection Status Table data source)
	evtSrcUrl = url;
	initEventSrc();
	// Handle offline/online events
	window.addEventListener('online', handleOnlineEvent);
	window.addEventListener('offline', handleOfflineEvent);
	// Init ASL stats & API functions
	statsTmr = setTimeout(getStats, 250);
}

function initEventSrc() {
	closeEventSrc();
	source = new EventSource(astApiDir + evtSrcUrl);
	source.onerror = handleEventSourceError;
	// Close event stream on exit
	window.addEventListener('beforeunload', closeEventSrc);
	// Node data: update whole Conn Status table
	source.addEventListener('nodes', handleNodesEvent, false);
	// Nodetimes data: update Conn Status time columns
	source.addEventListener('nodetimes', handleNodetimesEvent, false);
	source.addEventListener('connection', handleConnectionEvent, false);
	source.addEventListener('errMsg', handleErrMsgEvent, false);
}
function closeEventSrc() {
	window.removeEventListener('beforeunload', closeEventSrc);
	if(source) {
		source.close();
		source = null;
	}
}
function handleEventSourceError(event) {
	if(event !== null && typeof event === 'object')
		event = JSON.stringify(event);
	const msg = (event === '{"isTrusted":true}') ? 'Check internet/LAN connections and power to node' : event;
	statMsg('Event Source error: ' + msg);
	// Try to reinit
	clearTimeout(evtSrcRldTmr);
	evtSrcRldTmr = setTimeout(initEventSrc, 15000);
}

function handleOnlineEvent() {
	statMsg('Online event received: Restarting EventSrc & Stats in 15 Seconds...');
	evtSrcRldTmr = setTimeout(initEventSrc, 14750);
	statsTmr = setTimeout(getStats, 15000);
	statsReqCnt = 0;
}
function handleOfflineEvent() {
	statMsg('Offline event received');
	clearTimeout(evtSrcRldTmr);
	clearTimeout(statsTmr);
}

// ASL stats: request one favorite's stats at a time and show them in the Favorites table
function getStats() {
	// ASL API request limit is 30 reqs/minute. In case of multiple users ideally do no
	// more than one req per 4 secs and increase that time if any requests return an error.
	// No favorites table exists if no favorites have been added yet
	if(!ftbl)
		return;
	// Parse favorites table for node numbers, skipping EchoLink / invalid node#s
	const nodes = [];
	for(let r = 1; r < ftbl.rows.length; r++) {
		const node = ftbl.rows[r].cells[1].innerHTML;
		if(node >= 2000 && node < 3000000)
			nodes.push(node);
	}
	favsCnt = nodes.length;
	if(favsCnt == 0)
		return;
	if(statsIdx >= favsCnt)
		statsIdx = 0;
	post(statsDir + 'stats.php', {node: nodes[statsIdx]}, handleStatsResponse);
	statsReqCnt++;
}
function handleStatsResponse(status, text) {
	if(status != 200) {
		if(!statsErr) {
			statMsg('/stats/ HTTP error ' + status + '. Retrying in 15 Secs...');
			statsErr = true;
		}
		statsTmr = setTimeout(getStats, 15000);
		return;
	}
	// Data structure: event=stats; data={status=LogMsg, stats=statsStruct}
	const data = JSON.parse(text).data;
	if(data.stats === undefined) {
		if(data.retcode == 404) {
			scanMsg('ASL Stats 404 response for node ' + data.node + '. Check node number.');
			statsIdx++;
			statsTmr = setTimeout(getStats, calcReqIntvl());
			return;
		}
		if(data.retcode != 429) {
			scanMsg(data.status + '. Will retry in 15 Seconds...');
			statsIdx++;
		}
		statsTmr = setTimeout(getStats, 15000);
		return;
	}
	statsIdx++;
	const s = data.stats;
	if(!ftbl)
		return;
	const time = unixtime();
	const n = ftbl.rows.length - 1;
	for(let r = 1; r <= n; r++) {
		const cells = ftbl.rows[r].cells;
		const node = cells[1].innerHTML;
		if(node != s.node)
			continue;
		const {txd, ttd} = updateTxActivity(node, s, time);
		// Highlight Fav#
		if(c0)
			c0.style.textDecoration = 'none';
		c0 = cells[0];
		c0.style.textDecoration = 'underline';
		// Show stats
		const txInfo = (s.keyed != 1 && txAvg[node]) ? (' Tx%=' + txAvg[node] + ' ' + txd + '/' + ttd) : '';
		scanMsg(c0.innerHTML + ': ' + data.status + txInfo);
		//statMsg(c0.innerHTML + ': ' + resp.data.status + s2);
		// Highlight # column red, {6-100%} -> 15%-30% lum
		var lum;
		if(txAvg[node] > 5) {
			lum = convertRange(txAvg[node], 15, 29);
			c0.style.backgroundColor = 'hsl(0,100%,'+lum+'%)';
		} else if(s.ktf !== '-' && s.keytime < 300) {
			lum = convertRange(100 - s.keytime/3, 15, 29);
			c0.style.backgroundColor = 'hsl(0,100%,'+lum+'%)';
		} else {
			if(s.active == 1)
				c0.style.backgroundColor = (s.wt == 1) ? 'hsl(150,50%,20%)' : 'hsl(150,50%,15%)';
			else
				c0.style.backgroundColor = 'transparent';
		}
		// Highlight Keyed column red, {3-50+%} -> 5%-30% lum
		// The keyed, txAvg (diff between subsequent txtime vals), and keytime (time since node Rx last keyed)
		// values can be inconsistent. Some nodes never show keyed=1 even when they are in fact keyed; some nodes
		// show an old keytime yet TxAvg indicates recent activity. Don't show bgnd color if data not consistent
		var rxkeyed = cells[5];
		rxkeyed.innerHTML = s.ktf;
		lum = convertRange(100 - 9 * Math.log(s.keytime), 5, 29); // log of 60, 3600, 86400 ~= 4, 8, 11
		var showbgnd = (s.ktf !== '-') && !(s.keytime > 600 && txAvg[node] > 10);
		rxkeyed.style.backgroundColor = showbgnd ? 'hsl(0,100%,'+lum+'%)' : 'transparent';
		// Highlight Rx% column green, {3-50+%} -> 10%-30% lum
		var busy = cells[6];
		busy.innerHTML = s.busyPct;
		lum = convertRange(2 * s.busyPct, 10, 30);
		busy.style.backgroundColor = (s.busyPct > 2) ? 'hsl(125,40%,'+lum+'%)' : 'transparent';
		// Highlight LCnt column blue, {3-33+} -> 15%-30% lum
		var lcnt = cells[7];
		lcnt.innerHTML = s.linkCnt;
		lum = convertRange(3 * s.linkCnt, 15, 30);
		lcnt.style.backgroundColor = (s.linkCnt > 2) ? 'hsl(240,40%,'+lum+'%)' : 'transparent';
		// Store last Tx Cnt & total time
		txCnt[node] = s.keyups;
		txTT[node] = s.txtime;
	}
	let tms = calcReqIntvl();
	// Don't request stats for same node more than every ~30s
	if(tms * n < 30000 && statsReqCnt >= 2 * n)
		tms = 30000 / n;
	statsTmr = setTimeout(getStats, tms);
	statsErr = false;
}
// Calculate rolling avg Tx activity indication. Returns Tx count and time deltas
function updateTxActivity(node, s, time) {
	if(!txCnt[node] || s.keyups < txCnt[node] || s.txtime < txTT[node]) {
		txCnt[node] = s.keyups;
		txTim[node] = 0;
		txTT[node] = s.txtime;
		txAvg[node] = 0;
	}
	let txd = s.keyups - txCnt[node];
	let ttd = s.txtime - txTT[node];
	const dt = time - txTim[node];
	if(ttd > 2 * dt || txd > dt / 3)
		txd = ttd = 0;
	txTim[node] = time;
	const txp = dt ? Math.min(100, Math.round(100 * ttd / dt)) : 0;
	if(s.keyed == 1)
		txAvg[node] = 100;
	else if(txAvg[node] + txp > 2)
		txAvg[node] = Math.round(txAvg[node] / 2 + txp / 2);
	else
		txAvg[node] = 0;
	return {txd, ttd};
}
function convertRange(val, min, max) {
	if(val > 100)
		val = 100;
	else if(val < 0)
		val = 0;
	return Math.round(val * (max - min) / 100 + min);
}
function calcReqIntvl() {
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

function statMsg(msg) {
	// Prevent duplicate error messages
	if(msg === lastStatMsg && /error/i.test(msg))
		return;
	if(statmsg.innerHTML.length > 50000)
		statmsg.innerHTML = '';
	statmsg.innerHTML = (statmsg.innerHTML === '') ? msg : (statmsg.innerHTML + '<br>' + msg);
	statmsg.scrollTop = statmsg.scrollHeight;
	lastStatMsg = msg;
}
function scanMsg(msg) {
	scanmsg.innerHTML = msg;
}

function handleErrMsgEvent(event) {
	statMsg('ERROR: ' + JSON.parse(event.data).status);
}
function handleConnectionEvent(event) {
	const data = JSON.parse(event.data);
	statMsg(data.status);
	if(!data.node)
		return;
	const tbl = $('table_' + data.node);
	if(tbl)
		tbl.tBodies[0].innerHTML = '<tr><td colspan="6">' + data.status + '</td></tr>';
}

// [row class, status text, page title prefix] indexed by (tx_keyed ? 1 : 0) + (cos_keyed ? 2 : 0)
const KEYED_STATES = [
	['gColor', 'Idle', ''],
	['tColor', 'PTT Keyed', '\u{1F534} '],      // Red Circle
	['lColor', 'COS Keyed', '\u{1F7E2} '],      // Green Circle
	['bColor', 'COS & PTT Keyed', '\u{1F7E1} '] // Yellow Circle
];
const MODE_LABELS = {R: 'Receive Only', T: 'Transceive', C: 'Connecting'};

function handleNodesEvent(event) {
	// Clear reinit timer if set
	clearTimeout(evtSrcRldTmr);
	const tabledata = JSON.parse(event.data);
	for(const n in tabledata) {
		const remoteNodes = tabledata[n].remote_nodes;
		let totalNodes = 0, numLinks = 0, numALinks = 0;
		let cosKeyed = 0, txKeyed = 0;
		for(const row in remoteNodes) {
			if(remoteNodes[row].cos_keyed == 1)
				cosKeyed = 1;
			if(remoteNodes[row].tx_keyed == 1)
				txKeyed = 1;
		}
		const stateIdx = txKeyed + 2 * cosKeyed;
		const [stateClass, stateText, pgTitlePrefix] = KEYED_STATES[stateIdx];
		let html = '<tr class="' + stateClass + '"><td>' + n + '</td><td' + (stateIdx == 3 ? ' colspan="2"' : '') + '>'
			+ stateText + '</td><td colspan="4"></td></tr>';
		for(const row in remoteNodes) {
			const rowdata = remoteNodes[row];
			if(rowdata.info === 'NO CONNECTION') {
				html += '<tr><td colspan="6">No Connections</td></tr>';
				if(lnodes.length) {
					lnodes = [];
					updateFavsTableNodeCol();
				}
				continue;
			}
			const nodeNum = rowdata.node;
			if(nodeNum == 1) {
				if(lnodes.toString() !== rowdata.lnodes.toString()) {
					lnodes = rowdata.lnodes;
					updateFavsTableNodeCol();
				}
				numLinks = rowdata.num_links;
				numALinks = rowdata.num_alinks;
				continue;
			}
			totalNodes++;
			// Set background color
			const rowClass = rowdata.keyed == 'yes' ? ' class="rColor"' : (rowdata.mode == 'C' ? ' class="cColor"' : '');
			html += '<tr' + rowClass + '><td id="t' + n + 'c0r' + row + '" class="nodeNum" onClick="setNodeBox(\''
				+ nodeNum + '\')" onDblClick="disconnectNode();">' + nodeNum + '</td>'
				// Show info or IP
				+ '<td>' + (rowdata.info != "" ? rowdata.info : rowdata.ip) + '</td>'
				+ '<td id="lkey' + row + '">' + rowdata.last_keyed + '</td>'
				+ '<td>' + rowdata.direction + '</td>'
				+ '<td id="elap' + row + '">' + rowdata.elapsed + '</td>'
				+ '<td>' + (MODE_LABELS[rowdata.mode] || rowdata.mode) + '</td></tr>';
		}
		// totalNodes is the count of nodes in the table, connected in any mode
		// numLinks is the count of nodes connected in any mode other than Local monitor
		// numALinks is the total count of direct or adjacent connected nodes
		if(totalNodes > 1)
			html += '<tr><td colspan="6">' + totalNodes + ' nodes connected (' + numALinks +
				' direct, ' + numLinks + ' adjacent)</td></tr>';
		$('table_' + n).tBodies[0].innerHTML = html;
		if(conncnt)
			conncnt.value = totalNodes;
		document.title = pgTitlePrefix + pgTitle;
	}
}
function handleNodetimesEvent(event) {
	clearTimeout(evtSrcRldTmr);
	const tabledata = JSON.parse(event.data);
	for(const n in tabledata) {
		const remoteNodes = tabledata[n].remote_nodes;
		for(const row in remoteNodes) {
			setHtml('lkey' + row, remoteNodes[row].last_keyed); // Received
			setHtml('elap' + row, remoteNodes[row].elapsed);    // Connected
		}
	}
	hb.style.visibility = (hb.style.visibility == 'visible') ? "hidden" : "visible";
	// Update CPU Temp once per ~minute
	if(cputemp && ++hbcnt % 120 == 0)
		post(apiDir, {f: 'getCpuTemp'}, handleApiResponse);
}
function setHtml(id, html) {
	const el = $(id);
	if(el)
		el.innerHTML = html;
}

// Highlight Node cells of favorites that are connected to this node
function updateFavsTableNodeCol() {
	if(!ftbl)
		return;
	for(let r = 1; r < ftbl.rows.length; r++) {
		const cell = ftbl.rows[r].cells[1];
		const node = cell.innerHTML;
		if(node == localNode)
			cell.style.backgroundColor = '#003377';
		else if(lnodes.length && lnodes.includes(node))
			cell.style.backgroundColor = '#005010';
		else
			cell.style.backgroundColor = 'transparent';
	}
}

function handleApiResponse(status, text) {
	if(status !== 200) {
		statMsg('/api/ HTTP error ' + status + '.');
		return;
	}
	// Data structure: event=API function (getCpuTemp); status=LogMsg; data=result
	const resp = JSON.parse(text);
	if(resp.data === undefined) {
		statMsg('API function' + resp.event + ': No data.');
		return;
	}
	// Update cputemp span
	if(cputemp)
		cputemp.innerHTML = resp.data.data;
}

// Node control buttons
function connectNode(button) {
	const remoteNode = rnode.value;
	if(remoteNode < 1) {
		alert('Please enter a valid remote node number.');
		return;
	}
	// Independent disconnect-before actions. They apply only when links are connected.
	let autodisc = $('autodisc').checked;
	let automondisc = (button === 'monitor') && $('automondisc').checked;
	if(conncnt.value < 1)
		autodisc = automondisc = false;
	sendCmd('connect.php', {remotenode: remoteNode, perm: $('permanent').checked, button: button,
		localnode: localNode, autodisc: autodisc, automondisc: automondisc});
}
function disconnectNode() {
	const remoteNode = rnode.value;
	if(remoteNode.length == 0) {
		alert('Please enter the remote node number.');
		return;
	}
	sendCmd('connect.php', {remotenode: remoteNode, perm: $('permanent').checked, button: 'disconnect',
		localnode: localNode});
}
function dtmfCmd() {
	const cmd = rnode.value;
	if(cmd.length == 0) {
		alert('Please enter a valid DTMF command in the Node# field.');
		return;
	}
	sendCmd('cmd.php', {button: 'dtmf', cmd: cmd, localnode: localNode});
}
function astrestart() {
	closeEventSrc();
	sendCmd('cmd.php', {button: 'restart', localnode: localNode});
	// Reinit Event Source
	evtSrcRldTmr = setTimeout(initEventSrc, 1000);
}
function sendCmd(script, data) {
	post(astApiDir + script, data, (status, text) =>
		statMsg(status === 200 ? text : 'Error response from server: ' + status));
}

function confirmFavAction(actionLabel) {
	const nodeEl = $('node');
	if(!nodeEl || !nodeEl.value)
		return false;
	return window.confirm(`${actionLabel} node ${nodeEl.value.trim()}?`);
}

function setNodeBox(n) {
	if(rnode)
		rnode.value = n;
}
function unixtime() {
	return Math.floor(Date.now() / 1000);
}
function varDump(v) {
	const logLines = ["Property (Typeof): Value", `Var (${typeof v}): ${v}`];
	for(const prop in v)
		logLines.push(`${prop} (${typeof v[prop]}): ${v[prop] || "n/a"}`);
	console.log(logLines.join("\n"));
}

// The Disconnect before Connect checkbox is remembered per local node in localStorage
function initAutodiscPreference() {
	const checkbox = $('autodisc');
	if(!checkbox)
		return;
	const key = 'allscan.autodisc.' + ($('localnode') || {}).value;
	const save = value => {
		try { localStorage.setItem(key, value ? 'true' : 'false'); } catch(e) {}
	};
	try {
		const value = localStorage.getItem(key);
		if(value === 'true' || value === 'false')
			checkbox.checked = value === 'true';
		else {
			checkbox.checked = checkbox.dataset.autodiscDefault === 'true';
			save(checkbox.checked);
		}
	} catch(e) {}
	checkbox.addEventListener('change', () => save(checkbox.checked));
	window.addEventListener('storage', event => {
		if(event.key === key && (event.newValue === 'true' || event.newValue === 'false'))
			checkbox.checked = event.newValue === 'true';
	});
}
if(document.readyState === 'loading')
	document.addEventListener('DOMContentLoaded', initAutodiscPreference);
else
	initAutodiscPreference();

// Client-side sorting for Favorites Rx% and LCnt columns
let favStatsSortCol = -1, favStatsSortAsc = true;

function sortFavStats(col) {
	const table = $('favs');
	if(!table || !table.tBodies.length || table.tBodies[0].rows.length < 2 || col < 5 || col > 7)
		return;
	if(favStatsSortCol === col)
		favStatsSortAsc = !favStatsSortAsc;
	else {
		favStatsSortCol = col;
		favStatsSortAsc = false;
	}
	const tbody = table.tBodies[0];
	const rows = Array.from(tbody.rows);
	var sortedRows = rows.map(function(row, index) {
		var text = row.cells[col] ? row.cells[col].textContent.trim() : '';
		if(col == 5)
			text = toSeconds(text);
		var value = parseFloat(text);
		return {row:row, index:index, value:value, missing:isNaN(value)};
	});
	sortedRows.sort(function(a, b) {
		if(a.missing && b.missing) return a.index - b.index;
		if(a.missing) return 1;
		if(b.missing) return -1;
		if(a.value === b.value) return a.index - b.index;
		return favStatsSortAsc ? a.value - b.value : b.value - a.value;
	});
	sortedRows.forEach(function(item) { tbody.appendChild(item.row); });
	var arrow = favStatsSortAsc ? '▲' : '▼';
	var rxtSort = $('rxtSort');
	var rxSort = document.getElementById('rxSort');
	var lcntSort = document.getElementById('lcntSort');
	if(rxtSort)
		rxtSort.textContent = (col == 5) ? arrow : '';
	if(rxSort)
		rxSort.textContent = (col == 6) ? arrow : '';
	if(lcntSort)
		lcntSort.textContent = (col == 7) ? arrow : '';
}

const TIME_UNITS = {s:1, m:60, h:3600, d:86400, w:604800, y:365*86400};
function toSeconds(str) {
	if(str === '' || str === '-')
		return str;
	let total = 0;
	const re = /(\d+)\s*([smhdwy])/gi;
	let match;
	while((match = re.exec(str))) {
		total += parseInt(match[1]) * TIME_UNITS[match[2].toLowerCase()];
	}
	return total;
}

// Favorites editor with Node, Order, and Friendly Label fields
const favNodeCells = () => Array.from(document.querySelectorAll('#favs td.nodeNum'));

function selectFavorite(cell) {
	if(!cell) return;
	const node = cell.textContent.trim();
	setNodeBox(node);
	rnode.dataset.favoriteNode = node;
	rnode.dataset.favoriteLabel = cell.getAttribute('data-fav-label') || '';
}
function findSelectedFavorite() {
	const currentNode = rnode.value.trim();
	if(currentNode && (rnode.dataset.favoriteNode || '') === currentNode)
		return true;
	const cell = favNodeCells().find(c => c.textContent.trim() === currentNode);
	if(!cell)
		return false;
	selectFavorite(cell);
	return true;
}
function openFavoriteEditor() {
	if(!findSelectedFavorite()) {
		alert('Select an existing favorite by clicking its node number before editing.');
		return;
	}
	const nodeInput = $('favoriteEditNode');
	const favNode = rnode.dataset.favoriteNode || '';
	nodeInput.value = favNode;
	$('favoriteEditLabel').value = rnode.dataset.favoriteLabel || '';
	const order = favNodeCells().findIndex(c => c.textContent.trim() === favNode);
	if(order >= 0)
		$('favoriteEditOrder').value = order + 1;
	$('favoriteEditModal').hidden = false;
	nodeInput.focus();
	nodeInput.select();
}
function closeFavoriteEditor() {
	const modal = $('favoriteEditModal');
	if(modal) modal.hidden = true;
}
function favoriteEditorBackdrop(event) {
	if(event.target && event.target.id === 'favoriteEditModal') closeFavoriteEditor();
}
function submitFavoriteEdit() {
	const originalNode = rnode.dataset.favoriteNode || '';
	const newNode = $('favoriteEditNode').value.trim();
	const newLabel = $('favoriteEditLabel').value.trim();
	const newOrder = $('favoriteEditOrder').value.trim();
	if(!/^[0-9]{4,8}$/.test(newNode)) {
		alert('Node number must contain 4 to 8 digits.');
		return false;
	}
	if(!newLabel || newLabel.length > 120 || /["\r\n]/.test(newLabel)) {
		alert('Friendly label must be 1 to 120 characters and cannot contain double quotes or line breaks.');
		return false;
	}
	if(!/^[1-9][0-9]*$/.test(newOrder)) {
		alert('Order must be a positive number.');
		return false;
	}
	$('originalnode').value = originalNode;
	$('editlabel').value = newLabel;
	$('editorder').value = newOrder;
	rnode.value = newNode;
	return true;
}
document.addEventListener('keydown', event => {
	const modal = $('favoriteEditModal');
	if(event.key === 'Escape' && modal && !modal.hidden) closeFavoriteEditor();
});

// Scheduled connect/disconnect dialog. Schedules are stored server side and run by _tools/runSchedule.php
function schedPost(data, cb) {
	post(astApiDir + 'schedule.php', data, (status, text) => {
		let r;
		try { r = JSON.parse(text); } catch(e) { r = {ok: false, msg: 'Error response from server: ' + status}; }
		cb(r);
	});
}
function schedRender(r) {
	$('schedMsg').textContent = r.ok ? '' : r.msg;
	if(!r.ok) return;
	$('schedWarn').hidden = r.runner;
	$('schedServerTime').textContent = 'server time ' + r.servertime;
	const t = $('schedList');
	t.textContent = '';
	r.entries.forEach(e => {
		const tr = t.insertRow();
		tr.insertCell().textContent = e.desc + (e.autodisc ? ' (disc first)' : '') + (e.enabled ? '' : ' [off]');
		const c = tr.insertCell();
		[['toggle', e.enabled ? 'Disable' : 'Enable'], ['delete', 'Delete']].forEach(([action, label]) => {
			const b = document.createElement('input');
			b.type = 'button'; b.className = 'small'; b.value = label;
			b.onclick = () => schedPost({action: action, id: e.id}, schedRender);
			c.appendChild(b);
		});
	});
}
function openScheduleDialog() {
	$('schedNode').value = rnode.value.trim();
	$('scheduleModal').hidden = false;
	schedPost({action: 'list'}, schedRender);
}
function closeScheduleDialog() {
	$('scheduleModal').hidden = true;
}
function scheduleBackdrop(event) {
	if(event.target && event.target.id === 'scheduleModal') closeScheduleDialog();
}
function addSchedule() {
	const days = Array.from(document.querySelectorAll('.schedDay')).filter(c => c.checked).map(c => c.value);
	const node = $('schedNode').value.trim();
	if(!/^[0-9]{1,7}$/.test(node)) {
		alert('Enter a valid node number.');
		return;
	}
	schedPost({action: 'add', action2: $('schedAction').value, node: node, time: $('schedTime').value,
		days: days.join(','), perm: $('schedPerm').checked, autodisc: $('schedAutodisc').checked}, schedRender);
}

// Functions called from PHP-generated inline handlers
Object.assign(window, {asInit, astrestart, connectNode, disconnectNode, dtmfCmd, setNodeBox, sortFavStats,
	selectFavorite, confirmFavAction, openFavoriteEditor, closeFavoriteEditor, favoriteEditorBackdrop,
	submitFavoriteEdit, openScheduleDialog, closeScheduleDialog, scheduleBackdrop, addSchedule});
})();
