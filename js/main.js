// AllScan main page script: connection status table, favorites table, node controls
const astApiDir = 'astapi/';
const statsDir = 'stats/';
const apiDir = 'api/';

let source, evtSrcUrl, evtSrcRldTmr, statsPoller;
let hbcnt = 0, pgTitle;
let lastStatMsg = '', localNode, lnodes = [];
const favInfo = {}; // Last active and web transceiver status of each favorite
let favSortTmr = null;
const txTracker = new TxTracker();
// DOM elements
let hb, rnode, conncnt, ftbl, statmsg, scanmsg, cputemp;

function asInit(url, sortParms) {
	if(typeof(EventSource) === 'undefined') {
		alert("ERROR: Your browser does not support Server-Sent Events.");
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
	// Update the Keyed column when the page becomes visible again
	document.addEventListener('visibilitychange', handleVisibilityChange);
	// Apply any sort specified in the URL parms to the Favorites table
	initFavSort(sortParms);
	// Init ASL stats & API functions
	statsPoller = new StatsPoller({
		url: statsDir + 'stats.php',
		getNodes: getFavNodes,
		onStats: updateFavStats,
		onMsg: scanMsg,
		onStatsDone: handleStatsDone,
		onError: statMsg,
		onDebug: debugMsg,
		onResume: handleResume
	});
	statsPoller.start(250);
}

function initEventSrc() {
	closeEventSrc();
	// Start SSE
	source = new EventSource(astApiDir + evtSrcUrl);
	source.onerror = handleEventSourceError;
	// Close event stream on exit
	window.addEventListener('beforeunload', closeEventSrc);
	// Handle node data, update whole Conn Status table
	source.addEventListener('nodes', handleNodesEvent, false);
	// Handle nodetimes data, update Conn Status time columns
	source.addEventListener('nodetimes', handleNodetimesEvent, false);
	// Handle connection data
	source.addEventListener('connection', handleConnectionEvent, false);
	// Handle error responses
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
	statsPoller.restart(15000);
	handleResume();
}
// Stats scanning was interrupted, eg. the PC was asleep
function handleResume() {
	txTracker.markGap(unixtime());
	refreshFavKeyed();
}
function handleOfflineEvent() {
	statMsg('Offline event received');
	clearTimeout(evtSrcRldTmr);
	// Stats requests keep retrying every 15s while offline, so scanning can't be left stopped if no online event arrives
}
const handleVisibilityChange = () => document.hidden || refreshFavKeyed();

// ASL stats: request one favorite's stats at a time and show them in the Favorites table
function getFavNodes() {
	// No favorites table exists if no favorites have been added yet
	if(!ftbl)
		return [];
	// Parse favorites table for node numbers
	const favs = [];
	for(let r = 1; r < ftbl.rows.length; r++) {
		const node = ftbl.rows[r].cells[1].innerHTML;
		if(isStatsNode(node)) // Skip EchoLink / invalid node#s
			favs.push({num: favCellValue(ftbl.rows[r], 0), node: node});
	}
	// Scan in Favorite # order, regardless of how the table is currently sorted
	favs.sort((a, b) => a.num - b.num);
	return favs.map(fav => fav.node);
}
function updateFavStats(s, status) {
	const time = unixtime();
	// Update favs table
	if(!ftbl)
		return;
	const n = ftbl.rows.length - 1;
	let resort = false;
	for(let r = 1; r <= n; r++) {
		//for(var c=0, m=ftbl.rows[r].cells.length; c < m; c++) {
		const cells = ftbl.rows[r].cells;
		const node = cells[1].innerHTML;
		if(node != s.node)
			continue;
		// Note the sorted column's value, to re-sort if the stats below change it
		const sortCell = cells[favSortCol];
		const sortText = sortCell.textContent;
		// Update the time the node was last keyed
		const tx = txTracker.update(node, s, time);
		favInfo[node] = {active: s.active == 1, wt: s.wt == 1};
		// Highlight Fav# and show stats, when scanning one node at a time. The status is not given if all nodes' stats are updated at once
		if(status !== undefined) {
			if(c0)
				c0.style.textDecoration = 'none';
			c0 = cells[0];
			c0.style.textDecoration = 'underline';
			const txInfo = (s.keyed != 1 && (tx.txd || tx.ttd)) ? (' Tx ' + tx.txd + '/' + tx.ttd) : '';
			scanMsg(c0.innerHTML + ': ' + status + txInfo);
		}
		//statMsg(c0.innerHTML + ': ' + resp.data.status + s2);
		// Highlight # column red, {6-100%} -> 15%-30% lum
		const parrot = isParrot(cells[2].textContent, cells[3].textContent, cells[4].textContent);
		const kt = parrot ? {keytime: null, ktf: '-'} : adjustKeytime(s, tx);
		cells[0].style.backgroundColor = indexColor(kt.ktf, kt.keytime, s.active == 1, s.wt == 1);
		// Highlight Keyed column red, {3-50+%} -> 5%-30% lum
		setStatCell(cells[5], kt.ktf, keyedColor(kt.ktf, kt.keytime));
		// Highlight Rx% column green, {3-50+%} -> 10%-30% lum
		setStatCell(cells[6], s.busyPct, rxColor(s.busyPct));
		// Highlight LCnt column blue, {3-33+} -> 15%-30% lum
		setStatCell(cells[7], s.linkCnt, linkColor(s.linkCnt));
		if(favSortCol >= FAV_STATS_COL && sortCell.textContent !== sortText)
			resort = true;
	}
	if(resort)
		scheduleFavSort();
}
// Show when all of the nodes' stats were updated, and how many are active or were recently keyed
function handleStatsDone(status) {
	scanMsg(timestamp() + ': ' + status + ', ' + countRecentlyKeyed() + ' active/recently keyed');
}
// Count of the favorites keyed within KEYED_RECENT secs, ie. those with a red # column
function countRecentlyKeyed() {
	if(!ftbl)
		return 0;
	const time = unixtime();
	let cnt = 0;
	for(let r = 1; r < ftbl.rows.length; r++) {
		const cells = ftbl.rows[r].cells;
		const last = txTracker.last[cells[1].innerHTML];
		if(last && time - last < KEYED_RECENT && !isParrot(cells[2].textContent, cells[3].textContent, cells[4].textContent))
			cnt++;
	}
	return cnt;
}
// Sort the table once after any stats updates in progress, eg. all of the nodes in a multi-node response
function scheduleFavSort() {
	clearTimeout(favSortTmr);
	favSortTmr = setTimeout(applyFavSort, 0);
}
// Update the # and Keyed columns from the time each node was last keyed, so they are correct even if the stats
// scan has been stopped or delayed, eg. if the browser was asleep. Values for nodes that keyed during that time
// are corrected by their next stats response.
function refreshFavKeyed() {
	if(!ftbl)
		return;
	const time = unixtime();
	for(let r = 1; r < ftbl.rows.length; r++) {
		const cells = ftbl.rows[r].cells;
		const node = cells[1].innerHTML;
		const last = txTracker.last[node];
		const info = favInfo[node];
		if(!last || !info || isParrot(cells[2].textContent, cells[3].textContent, cells[4].textContent))
			continue;
		const keytime = Math.max(time - last, 0);
		const ktf = secsToTimeUnits(keytime);
		cells[0].style.backgroundColor = indexColor(ktf, keytime, info.active, info.wt);
		setStatCell(cells[5], ktf, keyedColor(ktf, keytime));
	}
	if(favSortCol >= FAV_STATS_COL)
		applyFavSort();
}
function setStatCell(cell, val, color) {
	cell.innerHTML = val;
	cell.style.backgroundColor = color || 'transparent';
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
const scanMsg = msg => scanmsg.innerHTML = msg;
const debugMsg = msg => statMsg('<pre>' + msg + '</pre>');
const handleErrMsgEvent = event => statMsg('ERROR: ' + JSON.parse(event.data).status);

function handleConnectionEvent(event) {
	const data = JSON.parse(event.data);
	statMsg(data.status);
	//console.log('ConnectionEvent: ' + data.status);
	if(!data.node)
		return;
	//$('#' + tableID + ' tbody:first').html('<tr><td colspan="6">' + data.status + '</td></tr>');
	const tbl = $('table_' + data.node);
	if(tbl)
		tbl.tBodies[0].innerHTML = '<tr><td colspan="6">' + data.status + '</td></tr>';
}

// [row class, status text, page title prefix] indexed by (tx_keyed ? 1 : 0) + (cos_keyed ? 2 : 0)
const KEYED_STATES = [
	['gColor', 'Idle', ''],
	['tColor', 'PTT Keyed', '\u{1F534} '],      // Red Circle
	['lColor', 'COS Keyed', '\u{1F7E2} '],      // Green Circle
	['bColor', 'COS & PTT Keyed', '\u{1F7E1} '] // Orange Circle
];
const MODE_LABELS = {R: 'Receive Only', T: 'Transceive', C: 'Connecting'};

function handleNodesEvent(event) {
	// Clear rldTmr if set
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
				// Show mode
				+ '<td>' + (MODE_LABELS[rowdata.mode] || rowdata.mode) + '</td></tr>';
		}
		// Display Count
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
	// Clear rdlTmr if set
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
		// If node is in lnodes connected list, highlight Node cell in green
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
	// statMsg('statsResponse: ' + xha.responseText);
	const resp = JSON.parse(text);
	// Data structure: event=API function (getCpuTemp); status=LogMsg; data=result
	if(resp.data === undefined) {
		statMsg('API function' + resp.event + ': No data.');
		return;
	}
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
	// Independent disconnect-before actions. They apply only when links are connected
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
const sendCmd = (script, data) => post(astApiDir + script, data, handleCmdResponse);
function handleCmdResponse(status, text) {
	if(status === 200)
		statMsg(text);
	else
		statMsg('Error response from server: ' + status);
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
const unixtime = () => Math.floor(Date.now() / 1000);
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
	const localNodeEl = $('localnode');
	const nodeNum = localNodeEl ? localNodeEl.value : undefined;
	const pref = new AutodiscPref(nodeNum, checkbox.dataset.autodiscDefault === 'true');
	checkbox.checked = pref.load();
	checkbox.addEventListener('change', function() {
		pref.save(checkbox.checked);
	});
	pref.watch(function(value) {
		checkbox.checked = value;
	});
}
if(document.readyState === 'loading')
	document.addEventListener('DOMContentLoaded', initAutodiscPreference);
else
	initAutodiscPreference();

// Favorites table sorting. PHP outputs the table in default (#) order. All sorting is done here: the fs (column key)
// and fso (a|d) URL parms are applied on page load, header clicks call sortFavStats(), and the table re-sorts
// itself when live stats change a cell in the sorted column
const FAV_SORT_KEYS = ['num', 'node', 'name', 'desc', 'loc', 'keyed', 'rx', 'lcnt'];
const FAV_STATS_COL = 5; // First live stats column (Keyed, Rx%, LCnt)
let favSortCol = 0, favSortAsc = true;

// Keyed sorts ascending (most recently keyed first), Rx% and LCnt descending (highest first)
const favDefaultAsc = col => col !== 6 && col !== 7;
// postParms: the sort parms (fs=...&fso=...) of a form POST, which PHP passes on since the URL of a POST response has none
function initFavSort(postParms) {
	const inUrl = new URLSearchParams(location.search).has('fs');
	const parms = new URLSearchParams(inUrl ? location.search : postParms);
	const col = FAV_SORT_KEYS.indexOf(parms.get('fs'));
	if(col >= 0) {
		favSortCol = col;
		favSortAsc = favDefaultAsc(col);
		const order = parms.get('fso');
		if(order === 'a')
			favSortAsc = true;
		else if(order === 'd')
			favSortAsc = false;
	}
	applyFavSort();
	if(col >= 0)
		setFavSortUrl();
}
function sortFavStats(col) {
	if(col < 0 || col >= FAV_SORT_KEYS.length)
		return;
	if(favSortCol === col)
		favSortAsc = !favSortAsc;
	else {
		favSortCol = col;
		favSortAsc = favDefaultAsc(col);
	}
	applyFavSort();
	setFavSortUrl();
}
// Keep the sort in the URL so it survives a page reload. The default sort needs no parms
function setFavSortUrl() {
	const url = new URL(location.href);
	if(favSortCol === 0 && favSortAsc) {
		url.searchParams.delete('fs');
		url.searchParams.delete('fso');
	} else {
		url.searchParams.set('fs', FAV_SORT_KEYS[favSortCol]);
		url.searchParams.set('fso', favSortAsc ? 'a' : 'd');
	}
	history.replaceState(null, '', url);
	setFormSortParms(url);
}
// Make form submits carry the sort parms, as hidden inputs that are removed again for the default sort
function setFormSortParms(url) {
	for(let f = 0; f < document.forms.length; f++) {
		setFormSortParm(document.forms[f], 'fs', url.searchParams.get('fs'));
		setFormSortParm(document.forms[f], 'fso', url.searchParams.get('fso'));
	}
}
function setFormSortParm(form, name, val) {
	let input = form.querySelector('input[data-favsort="' + name + '"]');
	if(val === null) {
		if(input)
			input.remove();
		return;
	}
	if(!input) {
		input = document.createElement('input');
		input.type = 'hidden';
		input.name = name;
		input.dataset.favsort = name;
		form.appendChild(input);
	}
	input.value = val;
}
// Returns a number (# and stats columns), a lowercase string (text columns), or undefined if the cell has no value yet
function favCellValue(row, col) {
	const cell = row.cells[col];
	let text = cell ? cell.textContent.trim() : '';
	if(col === 0 || col >= FAV_STATS_COL) {
		if(col === 5)
			text = toSeconds(text);
		const value = parseFloat(text);
		return isNaN(value) ? undefined : value;
	}
	// '-' is the placeholder for an empty Desc/Location
	return (text === '-') ? '' : text.toLowerCase();
}
// Rows with no value always go last. Ties keep the # order
function compareFavRows(a, b) {
	const missA = (a.value === undefined);
	const missB = (b.value === undefined);
	if(missA !== missB)
		return missA ? 1 : -1;
	if(!missA && a.value !== b.value) {
		const cmp = (a.value < b.value) ? -1 : 1;
		return favSortAsc ? cmp : -cmp;
	}
	return a.num - b.num;
}
function applyFavSort() {
	const table = $('favs');
	if(!table || !table.tBodies.length)
		return;
	const tbody = table.tBodies[0];
	const rows = Array.from(tbody.rows);
	const items = rows.map(row => ({row: row, value: favCellValue(row, favSortCol), num: favCellValue(row, 0)}));
	items.sort(compareFavRows);
	// Only touch the DOM if the order changed, so a live stats update doesn't disturb clicks on the table
	if(items.some((item, i) => item.row !== rows[i]))
		items.forEach(item => tbody.appendChild(item.row));
	showFavSortArrow(table);
}
function showFavSortArrow(table) {
	if(!table.tHead)
		return;
	const symbol = favSortAsc ? '▲' : '▼';
	const hdrCells = table.tHead.rows[0].cells;
	for(let c = 0; c < hdrCells.length; c++) {
		const arrow = hdrCells[c].querySelector('.arrow');
		if(arrow)
			arrow.textContent = (c === favSortCol) ? symbol : '';
	}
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

const favNodeCells = () => document.querySelectorAll('#favs td.nodeNum');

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
	for(const cell of favNodeCells()) {
		if(cell.textContent.trim() === currentNode) {
			selectFavorite(cell);
			return true;
		}
	}
	return false;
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
	const cells = favNodeCells();
	for(let i = 0; i < cells.length; i++) {
		if(cells[i].textContent.trim() === favNode) {
			$('favoriteEditOrder').value = i + 1;
			break;
		}
	}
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
	post(astApiDir + 'schedule.php', data, function(status, text) {
		let r;
		try {
			r = JSON.parse(text);
		} catch(e) {
			r = {ok: false, msg: 'Error response from server: ' + status};
		}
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
	for(const e of r.entries) {
		const tr = t.insertRow();
		tr.insertCell().textContent = e.desc + (e.autodisc ? ' (disc first)' : '') + (e.enabled ? '' : ' [off]');
		const c = tr.insertCell();
		addSchedButton(c, e, 'toggle', e.enabled ? 'Disable' : 'Enable');
		addSchedButton(c, e, 'delete', 'Delete');
	}
}
function addSchedButton(cell, entry, action, label) {
	const b = document.createElement('input');
	b.type = 'button';
	b.className = 'small';
	b.value = label;
	b.onclick = function() {
		schedPost({action: action, id: entry.id}, schedRender);
	};
	cell.appendChild(b);
}
function openScheduleDialog() {
	$('schedNode').value = rnode.value.trim();
	$('scheduleModal').hidden = false;
	schedPost({action: 'list'}, schedRender);
}
const closeScheduleDialog = () => $('scheduleModal').hidden = true;
function scheduleBackdrop(event) {
	if(event.target && event.target.id === 'scheduleModal') closeScheduleDialog();
}
function addSchedule() {
	const days = [];
	for(const c of document.querySelectorAll('.schedDay')) {
		if(c.checked)
			days.push(c.value);
	}
	const node = $('schedNode').value.trim();
	if(!/^[0-9]{1,7}$/.test(node)) {
		alert('Enter a valid node number.');
		return;
	}
	schedPost({action: 'add', action2: $('schedAction').value, node: node, time: $('schedTime').value,
		days: days.join(','), perm: $('schedPerm').checked, autodisc: $('schedAutodisc').checked}, schedRender);
}
