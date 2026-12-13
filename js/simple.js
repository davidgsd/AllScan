// AllScan TouchGUI script. The only function PHP calls is simpleInit() (body onload).
(function() {
'use strict';

const $ = id => document.getElementById(id);
const simple = {
	source: null,
	channels: [],
	channelByNode: {},
	currentNode: '',
	connectedNodes: [],
	canModify: false,
	autodiscDefault: true,
	autodisc: true,
	autodiscStorageKey: '',
	baseUrl: '',
	loginUrl: '',
	localNode: '',
	statsTmr: null,
	statsIndex: 0,
	retryTmr: null,
	// Per-node Tx activity tracking: keyup count, last sample time, total Tx time, rolling average
	txCnt: {}, txTim: {}, txTT: {}, txAvg: {}
};
// DOM elements, looked up in simpleInit()
const el = {};
const ELEMENT_IDS = ['statmsg', 'scanmsg', 'statusPanel', 'statusLabel', 'statusDetail', 'warningPanel', 'warningDetail',
	'readonlyPanel', 'loginBtn', 'disconnectBtn', 'disconnectAllBtn', 'autodiscBtn', 'channelsViewport', 'channelsGrid',
	'scrollUpBtn', 'scrollDownBtn'];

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

function simpleInit() {
	const cfg = window.simpleConfig || {};
	simple.channels = cfg.channels || [];
	simple.canModify = !!cfg.canModify;
	simple.autodiscDefault = cfg.autodiscDefault !== false;
	simple.baseUrl = cfg.baseUrl || '';
	simple.loginUrl = cfg.loginUrl || (simple.baseUrl + '/user/');
	simple.localNode = cfg.localNode || '';
	ELEMENT_IDS.forEach(id => el[id] = $(id));
	simple.autodiscStorageKey = 'allscan.autodisc.' + simple.localNode;
	initAutodiscPreference();

	if(cfg.startupMessages)
		statMsg(cfg.startupMessages);
	renderChannels();
	bindControls();
	updateReadOnlyPanel();
	setStatus('NO CONNECTION', 'Waiting for node status...', 'idle');
	initEventSource();
	getChannelStats();
}

function bindControls() {
	el.autodiscBtn.addEventListener('click', toggleAutodiscPreference);
	window.addEventListener('storage', handleAutodiscStorage);
	el.disconnectBtn.addEventListener('click', () => {
		if(simple.currentNode)
			disconnectNode(simple.currentNode);
	});
	el.disconnectAllBtn.addEventListener('click', disconnectLocalNodes);
	el.loginBtn.addEventListener('click', () => { window.location.href = simple.loginUrl; });
	el.scrollUpBtn.addEventListener('click', () => scrollChannels(-1));
	el.scrollDownBtn.addEventListener('click', () => scrollChannels(1));
	el.channelsViewport.addEventListener('scroll', updateScrollButtons);
	window.addEventListener('resize', updateScrollButtons);
	window.addEventListener('beforeunload', () => {
		closeEventSource();
		closeChannelStats();
	});
}

function updateReadOnlyPanel() {
	el.readonlyPanel.classList.toggle('hidden', simple.canModify);
}

function renderChannels() {
	simple.channelByNode = {};
	el.channelsGrid.innerHTML = '';
	if(!simple.channels.length) {
		el.channelsGrid.innerHTML = '<div class="empty-channels">No channels configured</div>';
		return;
	}
	simple.channels.forEach((channel, i) => {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'channel-btn';
		btn.dataset.node = channel.node;
		btn.disabled = !simple.canModify;
		// Card rows: callsign meta, description, name, location
		btn.innerHTML = '<span class="channel-side"><span class="channel-index">' + (i + 1) + '</span>'
			+ '<span class="channel-stats"><span class="channel-rx">—</span><span class="channel-lcnt">—</span></span></span>'
			+ '<span class="channel-content"><span class="channel-meta">' + escapeHtml(channelMeta(channel)) + '</span>'
			+ '<span class="channel-description">' + escapeHtml(channelDescription(channel)) + '</span>'
			+ '<span class="channel-note"><span class="channel-note-name">' + escapeHtml(channelNote(channel)) + '</span>'
			+ '<span class="channel-location">' + escapeHtml(channelLocation(channel)) + '</span></span></span>';
		requestAnimationFrame(() => fitChannelCard(btn));
		btn.addEventListener('click', () => connectChannel(channel.node));
		simple.channelByNode[channel.node] = channel;
		if(channel.activity)
			applyChannelActivity(btn, channel.activity);
		el.channelsGrid.appendChild(btn);
	});
	updateScrollButtons();
}

function initEventSource() {
	if(typeof(EventSource) === 'undefined') {
		statMsg('ERROR: Browser does not support server-sent events.');
		return;
	}
	closeEventSource();
	simple.source = new EventSource(simple.baseUrl + '/astapi/server.php?nodes=' + encodeURIComponent(simple.localNode));
	simple.source.addEventListener('nodes', handleNodesEvent, false);
	simple.source.addEventListener('connection', handleConnectionEvent, false);
	simple.source.addEventListener('errMsg', handleErrMsgEvent, false);
	simple.source.onerror = () => {
		statMsg('Event Source error. Retrying...');
		clearTimeout(simple.retryTmr);
		simple.retryTmr = setTimeout(initEventSource, 15000);
	};
}

function closeEventSource() {
	clearTimeout(simple.retryTmr);
	simple.retryTmr = null;
	if(simple.source) {
		simple.source.close();
		simple.source = null;
	}
}

function getChannelStatsNodes() {
	const nodes = [];
	simple.channels.forEach(channel => {
		const node = String(channel.node);
		const number = Number(node);
		if(number >= 2000 && number < 3000000 && !nodes.includes(node))
			nodes.push(node);
	});
	return nodes;
}

function getChannelStats() {
	const nodes = getChannelStatsNodes();
	if(!nodes.length)
		return;
	if(simple.statsIndex >= nodes.length)
		simple.statsIndex = 0;
	const node = nodes[simple.statsIndex++];
	post(simple.baseUrl + '/stats/stats.php', {node: node}, (status, text) => {
		let delay = Math.max(2000, Math.ceil(30000 / nodes.length));
		let data = null;
		if(status === 200) {
			try { data = JSON.parse(text).data || null; } catch(e) {}
		}
		if(status === 429 || (data && data.retcode == 429)) {
			simple.statsIndex = Math.max(0, simple.statsIndex - 1);
			delay = 15000;
		} else if(data && data.stats && String(data.stats.node) === node) {
			updateChannelActivity(data.stats);
		} else if(status !== 200 && status !== 0) {
			delay = 15000;
		} else if(data && data.retcode != 404) {
			delay = 15000;
		}
		simple.statsTmr = setTimeout(getChannelStats, delay);
	});
}

function closeChannelStats() {
	clearTimeout(simple.statsTmr);
}

function updateChannelActivity(stats) {
	const node = String(stats.node);
	const now = Math.floor(Date.now() / 1000);
	// Calculate rolling avg Tx activity indication
	if(!simple.txCnt[node] || stats.keyups < simple.txCnt[node] || stats.txtime < simple.txTT[node]) {
		simple.txCnt[node] = stats.keyups;
		simple.txTim[node] = 0;
		simple.txTT[node] = stats.txtime;
		simple.txAvg[node] = 0;
	}
	let keyupDelta = stats.keyups - simple.txCnt[node];
	let txDelta = stats.txtime - simple.txTT[node];
	const elapsed = now - simple.txTim[node];
	if(txDelta > 2 * elapsed || keyupDelta > elapsed / 3)
		keyupDelta = txDelta = 0;
	simple.txTim[node] = now;
	const txPercent = elapsed ? Math.min(100, Math.round(100 * txDelta / elapsed)) : 0;
	if(stats.keyed == 1)
		simple.txAvg[node] = 100;
	else if(simple.txAvg[node] + txPercent > 2)
		simple.txAvg[node] = Math.round(simple.txAvg[node] / 2 + txPercent / 2);
	else
		simple.txAvg[node] = 0;
	simple.txCnt[node] = stats.keyups;
	simple.txTT[node] = stats.txtime;
	const channel = simple.channelByNode[node];
	if(!channel)
		return;
	channel.activity = {active: stats.active == 1, wt: stats.wt == 1, txAverage: simple.txAvg[node],
		rxPct: stats.busyPct, linkCnt: stats.linkCnt};
	const button = el.channelsGrid.querySelector('[data-node="' + node + '"]');
	if(button)
		applyChannelActivity(button, channel.activity);
}

// Stats values are numbers, or '-' (or missing) when the node has no data
const isNum = v => v !== undefined && v !== null && isFinite(Number(v));

function applyChannelActivity(button, activity) {
	const keyed = activity.txAverage > 5;
	const hasRx = isNum(activity.rxPct);
	const hasLinks = isNum(activity.linkCnt);
	const rxPct = Number(activity.rxPct);
	const linkCount = Number(activity.linkCnt);
	const index = button.querySelector('.channel-index');
	const rx = button.querySelector('.channel-rx');
	const links = button.querySelector('.channel-lcnt');
	if(index) {
		index.style.backgroundColor = keyed ? 'hsl(0,100%,' + convertActivityRange(activity.txAverage, 15, 29) + '%)'
			: (activity.active ? (activity.wt ? 'hsl(150,50%,20%)' : 'hsl(150,50%,15%)') : 'transparent');
	}
	if(rx) {
		rx.textContent = hasRx ? String(activity.rxPct) + '%' : '—';
		rx.style.backgroundColor = hasRx && rxPct > 2 ? 'hsl(125,40%,' + convertActivityRange(2 * rxPct, 10, 30) + '%)' : '';
	}
	if(links) {
		links.textContent = activity.linkCnt === undefined || activity.linkCnt === null ? '—' : String(activity.linkCnt);
		links.style.backgroundColor = hasLinks && linkCount > 2 ? 'hsl(240,40%,' + convertActivityRange(3 * linkCount, 15, 30) + '%)' : '';
	}
	button.dataset.activity = keyed ? 'keyed' : (activity.active ? (activity.wt ? 'active-wt' : 'active') : 'idle');
	button.style.backgroundColor = '';
}

function convertActivityRange(value, min, max) {
	if(value > 100)
		value = 100;
	else if(value < 0)
		value = 0;
	return Math.round(value * (max - min) / 100 + min);
}

function handleConnectionEvent(event) {
	const data = JSON.parse(event.data);
	if(data.status)
		statMsg(data.status);
}

function handleErrMsgEvent(event) {
	statMsg('ERROR: ' + JSON.parse(event.data).status);
}

function handleNodesEvent(event) {
	const nodeData = JSON.parse(event.data)[simple.localNode];
	if(!nodeData)
		return;
	let directNodes = [];
	let keyed = false, txKeyed = false, connecting = false, connectingNode = '';
	nodeData.remote_nodes.forEach(row => {
		if(row.cos_keyed == 1)
			keyed = true;
		if(row.tx_keyed == 1)
			txKeyed = true;
		if(row.info === 'NO CONNECTION' || row.node == 1)
			return;
		if(row.node)
			directNodes.push(String(row.node));
		if(row.mode === 'C') {
			connecting = true;
			connectingNode = String(row.node);
		}
	});
	directNodes = unique(directNodes);
	simple.connectedNodes = directNodes;
	updateState(directNodes, keyed, txKeyed, connecting, connectingNode);
}

function updateState(directNodes, keyed, txKeyed, connecting, connectingNode) {
	// The first connected node that is one of our channels is the active channel
	const activeNode = directNodes.find(node => simple.channelByNode[node]) || '';
	simple.currentNode = activeNode;
	updateChannelButtons(activeNode);

	const extras = directNodes.filter(node => node !== activeNode);
	const hasExternalOnly = !activeNode && directNodes.length > 0;
	const hasExtras = extras.length > 0 || hasExternalOnly;
	let label = 'Idle';
	let state = 'idle';
	let detail = hasExternalOnly ? 'Only unlisted node(s) connected.' : 'Tap a channel to connect.';

	const statusNode = connectingNode || activeNode;
	if(statusNode) {
		if(txKeyed && keyed)
			label = 'COS & PTT Keyed';
		else if(txKeyed)
			label = 'PTT Keyed';
		else if(keyed)
			label = 'COS Keyed';
		else
			label = connecting ? 'Connecting' : 'Connected';
		detail = channelTitle(statusNode);
		state = txKeyed ? 'tx' : (keyed ? 'rx' : (connecting ? 'connecting' : 'connected'));
	}

	setStatus(label, detail, state);
	updateWarning(hasExtras, directNodes);
	el.disconnectBtn.disabled = !simple.canModify || !activeNode || hasExtras;
}

function setStatus(label, detail, state) {
	el.statusLabel.textContent = label;
	el.statusDetail.textContent = detail;
	el.statusPanel.className = 'status-panel state-' + state;
	document.title = label + ' - AllScan TouchGUI';
}

function updateWarning(show, directNodes) {
	el.warningPanel.classList.toggle('hidden', !show);
	if(!show)
		return;
	el.warningDetail.textContent = directNodes.length ? 'Connected node(s): ' + directNodes.join(', ') : 'Nodes are connected.';
	el.disconnectAllBtn.disabled = !simple.canModify;
}

function updateChannelButtons(activeNode) {
	el.channelsGrid.querySelectorAll('.channel-btn').forEach(btn => {
		const node = btn.dataset.node;
		btn.classList.toggle('active', node === activeNode);
		btn.classList.toggle('connected-extra', simple.connectedNodes.includes(node) && node !== activeNode);
	});
}

function connectChannel(node) {
	if(!simple.canModify)
		return;
	statMsg('Connecting to channel ' + node + '...');
	sendControl({remotenode: node, perm: 'false', button: 'connect', localnode: simple.localNode, autodisc: simple.autodisc});
}

function disconnectNode(node) {
	if(!simple.canModify)
		return;
	statMsg(node === '0' ? 'Disconnecting all nodes...' : 'Disconnecting ' + node + '...');
	sendControl({remotenode: node, perm: 'false', button: 'disconnect', localnode: simple.localNode});
}

function disconnectLocalNodes() {
	if(!simple.canModify || !simple.connectedNodes.length)
		return;
	statMsg('Disconnecting locally connected node(s): ' + simple.connectedNodes.join(', ') + '...');
	sendControl({remotenode: '0', perm: 'false', button: 'disconnect', localnode: simple.localNode});
}

function sendControl(data) {
	post(simple.baseUrl + '/astapi/connect.php', data, (status, text) =>
		statMsg(status === 200 ? text : 'Control request failed: HTTP ' + status));
}

function scrollChannels(direction) {
	const amount = Math.max(120, Math.floor(el.channelsViewport.clientHeight * 0.85));
	el.channelsViewport.scrollBy({top: direction * amount, behavior: 'smooth'});
}

function updateScrollButtons() {
	const vp = el.channelsViewport;
	const canScroll = vp.scrollHeight > vp.clientHeight + 2;
	el.scrollUpBtn.disabled = !canScroll || vp.scrollTop <= 1;
	el.scrollDownBtn.disabled = !canScroll || vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 1;
}

// Shorten the multi-line ASL Ver / channel driver settings status message to two lines
function formatTouchguiStatusMessage(msg) {
	if(typeof msg !== 'string' || msg.indexOf('ASL Ver:') !== 0)
		return msg;
	const lines = msg.split(/<br\s*\/?\s*>/i).map(line => line.trim());
	if(lines.length < 3)
		return msg;
	const settingsIndex = lines.indexOf('Channel driver settings:');
	if(settingsIndex < 0 || settingsIndex === lines.length - 1)
		return msg;
	const settings = lines.slice(settingsIndex + 1).filter(line => line !== '')
		.map(line => line.replace(/ Level currently set to /, ' '));
	if(!settings.length)
		return msg;
	return lines.slice(0, settingsIndex).join(' - ') + '<br>Channel settings: ' + settings.join(' | ');
}

function statMsg(msg) {
	if(!el.statmsg || !msg)
		return;
	el.statmsg.innerHTML = formatTouchguiStatusMessage(msg);
}

// ---- Channel card text. Each card shows: [node - call], description, name, location ----

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
// Collapse repeated spaces and trim separators from both ends
const tidy = s => s.replace(/\s{2,}/g, ' ').replace(/^[\s,;:.()]+|[\s,;:.()]+$/g, '').trim();
// Remove every match of pattern from text. Pattern group 1 is the leading separator, which is kept if it has text.
const dropToken = (text, pattern) => text.replace(pattern, (match, prefix) => prefix && prefix.trim() ? prefix : '');
const usPair = (a, b) => (a === 'us' && b === 'usa') || (a === 'usa' && b === 'us');

// Banner text for the connected channel
function channelTitle(node) {
	const channel = simple.channelByNode[node];
	if(!channel)
		return 'Node ' + node;
	let nodeCall = String(node);
	if(channel.call)
		nodeCall += ' - ' + String(channel.call).trim();
	return channelLabel(channel) + ' (' + nodeCall + ')';
}

// Friendly label with the node number and callsign removed
function channelLabel(channel) {
	const callsign = channel.call ? String(channel.call).trim() : '';
	const clean = text => {
		text = String(text || '');
		if(channel.node)
			text = dropToken(text, new RegExp('(^|[\\s,;:-]+)' + escapeRegExp(channel.node) + '([\\s,;:-]*$|(?=[\\s,;:-]+))', 'g'));
		if(callsign)
			text = dropToken(text, new RegExp('(^|[\\s,;:.()]+)' + escapeRegExp(callsign) + '(?=$|[\\s,;:.()]+)', 'gi'));
		return tidy(text);
	};
	return clean(channel.label || channel.name || '') || clean(channel.desc) || clean(channel.loc) || channel.node || '';
}

function channelDescription(channel) {
	let description = String(channel.desc || '').trim();
	const location = String(channel.loc || '').trim();
	const country = value => String(value || '').replace(/[^a-z]/gi, '').toUpperCase();
	const isUS = c => c === 'US' || c === 'USA';
	const descMatch = description.match(/(?:^|[^a-z])(U\.?S\.?A?\.?)\.?$/i);
	const locationMatch = location.match(/(?:^|[^a-z])(U\.?S\.?A?\.?)\.?($|[^a-z])/i);
	// Drop a trailing US/USA that the location row already shows
	if(isUS(descMatch ? country(descMatch[1]) : '') && isUS(locationMatch ? country(locationMatch[1]) : ''))
		description = description.replace(/[\s,;:-]*U\.?S\.?A?\.?\.?$/i, '');
	return tidy(description);
}

function channelLocation(channel) {
	return String(channel.loc || '').trim();
}

// True if the name text just repeats the description or location (exact, US/USA, containment or mostly-shared text)
function channelNameMatchesDescription(name, description) {
	const a = norm(name), b = norm(description);
	if(a === b || usPair(a, b))
		return !!a;
	if(a.length < 6 || b.length < 6)
		return false;
	if(a.includes(b) || b.includes(a))
		return true;
	// Longest common subsequence length
	let previous = new Array(b.length + 1).fill(0);
	for(let i = 0; i < a.length; i++) {
		const current = [0];
		for(let j = 0; j < b.length; j++)
			current[j + 1] = a.charAt(i) === b.charAt(j) ? previous[j] + 1 : Math.max(previous[j + 1], current[j]);
		previous = current;
	}
	const sharedLength = previous[b.length];
	return sharedLength >= 6 && sharedLength / a.length >= 0.75;
}

// Name row: the friendly label minus anything already shown in the other rows, or the location if nothing is left
function channelNote(channel) {
	let text = String(channel.label || '');
	const fields = [channel.node, channel.call, channel.desc, channel.loc]
		.filter(value => value !== undefined && value !== null && String(value).trim() && String(value).trim() !== '-')
		.map(value => String(value).trim())
		.sort((a, b) => b.length - a.length);
	fields.forEach(value => {
		text = dropToken(text, new RegExp('(^|[\\s,;:-]+)' + escapeRegExp(value) + '(?=$|[\\s,;:-]+)', 'gi'));
	});
	text = tidy(text);
	// Remove up to 3 leading words that repeat the end of the description
	const descriptionWords = String(channel.desc || '').match(/[a-z0-9]+/gi) || [];
	const noteWords = [];
	const wordPattern = /[a-z0-9]+/gi;
	let wordMatch;
	while((wordMatch = wordPattern.exec(text)) !== null)
		noteWords.push({value: wordMatch[0], end: wordPattern.lastIndex});
	const isUS = w => w === 'US' || w === 'USA';
	let overlap = 0;
	for(let count = Math.min(3, descriptionWords.length, noteWords.length); count > 0; count--) {
		let matches = true;
		for(let i = 0; i < count; i++) {
			const descWord = descriptionWords[descriptionWords.length - count + i].replace(/[^a-z0-9]/gi, '').toUpperCase();
			const noteWord = noteWords[i].value.replace(/[^a-z0-9]/gi, '').toUpperCase();
			if(isUS(descWord) && isUS(noteWord))
				continue;
			if(descWord !== noteWord) {
				matches = false;
				break;
			}
		}
		if(matches) {
			overlap = count;
			break;
		}
	}
	if(overlap)
		text = text.slice(noteWords[overlap - 1].end).replace(/^[\s,;:.()/-]+/, '').trim();
	if(!text || channelNameMatchesDescription(text, channel.desc) || channelNameMatchesDescription(text, channel.loc))
		return channelLocation(channel);
	return text;
}

function channelMeta(channel) {
	return [channel.node, channel.call].filter(Boolean).join(' - ');
}

// ---- Fit card text to the card width: shrink the font, then squeeze or wrap ----

function fitChannelMeta(button) {
	const meta = button.querySelector('.channel-meta');
	if(!meta || !meta.clientWidth)
		return;
	meta.style.fontSize = '';
	meta.style.transform = '';
	let textWidth = meta.scrollWidth;
	if(textWidth > meta.clientWidth) {
		const fontSize = parseFloat(window.getComputedStyle(meta).fontSize);
		const isPortrait = window.matchMedia && window.matchMedia('(orientation: portrait)').matches;
		const minFontSize = isPortrait ? 10 : Math.max(12, fontSize * 0.9);
		meta.style.fontSize = Math.max(minFontSize, fontSize * meta.clientWidth / textWidth) + 'px';
		textWidth = meta.scrollWidth;
		if(textWidth > meta.clientWidth) {
			const scaleFactor = isPortrait ? 0.90 : 0.96;
			meta.style.transform = 'scaleX(' + (meta.clientWidth / textWidth * scaleFactor) + ')';
		}
	}
}

function fitChannelText(label, maxFontSize, minFontSize) {
	if(!label || !label.clientWidth)
		return;
	Object.assign(label.style, {fontSize: '', transform: '', overflowWrap: '', display: '', maxHeight: '', overflow: '',
		whiteSpace: 'nowrap'});
	const fontSize = parseFloat(window.getComputedStyle(label).fontSize);
	const targetFontSize = maxFontSize ? Math.max(fontSize, maxFontSize) : fontSize;
	if(maxFontSize)
		label.style.fontSize = targetFontSize + 'px';
	const textWidth = label.scrollWidth;
	if(textWidth > label.clientWidth) {
		const isSmallScreen = window.matchMedia && window.matchMedia('(max-width:700px)').matches;
		const minSize = minFontSize || Math.min(isSmallScreen ? 12 : 14, fontSize);
		label.style.fontSize = Math.max(minSize, targetFontSize * label.clientWidth / textWidth) + 'px';
		if(label.scrollWidth > label.clientWidth) {
			if(maxFontSize && label.scrollWidth <= label.clientWidth * 1.12) {
				// Nearly fits: squeeze horizontally
				label.style.transform = 'scaleX(' + (label.clientWidth / label.scrollWidth * 0.98) + ')';
				label.style.overflow = 'visible';
			} else {
				label.style.whiteSpace = 'normal';
				label.style.overflowWrap = 'anywhere';
				label.style.display = 'block';
			}
		}
	} else if(!maxFontSize) {
		label.style.whiteSpace = '';
	}
}

function fitChannelDescription(button) {
	fitChannelText(button.querySelector('.channel-description'), 18, 13);
}

function fitChannelLabel(button) {
	const note = button.querySelector('.channel-note-name');
	const location = button.querySelector('.channel-location');
	if(!note)
		return;
	fitChannelText(note);
	if(!location)
		return;
	location.style.position = 'absolute';
	location.style.visibility = 'hidden';
	fitChannelText(location);
	// Collapse a US/USA name and location into the one row
	let noteText = String(note.textContent || '').trim().toLowerCase();
	const locationText = String(location.textContent || '').trim().toLowerCase();
	if(usPair(norm(noteText), norm(locationText))) {
		note.textContent = location.textContent;
		fitChannelText(note);
		noteText = locationText;
	}
	if(!note.clientWidth || !noteText || !locationText || noteText === locationText || note.style.whiteSpace === 'normal')
		return;
	location.style.position = 'static';
	location.style.visibility = 'visible';
}

function fitChannelCard(button) {
	fitChannelMeta(button);
	fitChannelDescription(button);
	fitChannelLabel(button);
}
window.addEventListener('resize', () => document.querySelectorAll('.channel-btn').forEach(fitChannelCard));

// ---- Helpers ----

const unique = items => Array.from(new Set(items.map(String))).filter(Boolean);

const HTML_ESCAPES = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'};
const escapeHtml = txt => String(txt).replace(/[&<>"']/g, c => HTML_ESCAPES[c]);
const escapeRegExp = txt => String(txt).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The Disconnect before Connect setting is remembered per local node in localStorage
function initAutodiscPreference() {
	try {
		const value = localStorage.getItem(simple.autodiscStorageKey);
		if(value === 'true' || value === 'false')
			simple.autodisc = value === 'true';
		else {
			simple.autodisc = simple.autodiscDefault;
			localStorage.setItem(simple.autodiscStorageKey, simple.autodisc ? 'true' : 'false');
		}
	} catch(e) {
		simple.autodisc = simple.autodiscDefault;
	}
	updateAutodiscButton();
}

function toggleAutodiscPreference() {
	simple.autodisc = !simple.autodisc;
	try { localStorage.setItem(simple.autodiscStorageKey, simple.autodisc ? 'true' : 'false'); } catch(e) {}
	updateAutodiscButton();
}

function updateAutodiscButton() {
	if(!el.autodiscBtn)
		return;
	el.autodiscBtn.textContent = 'Disconnect before Connect: ' + (simple.autodisc ? 'ON' : 'OFF');
	el.autodiscBtn.setAttribute('aria-pressed', simple.autodisc ? 'true' : 'false');
}

function handleAutodiscStorage(event) {
	if(event.key === simple.autodiscStorageKey && (event.newValue === 'true' || event.newValue === 'false')) {
		simple.autodisc = event.newValue === 'true';
		updateAutodiscButton();
	}
}

window.simpleInit = simpleInit;
})();
