// AllScan TouchGUI JS
const simple = {
	source: null,
	channels: [],
	channelByNode: {},
	currentNode: '',
	connectedNodes: [],
	canModify: false,
	autodiscDefault: true,
	autodisc: true,
	autodiscPref: null,
	baseUrl: '',
	loginUrl: '',
	localNode: '',
	statsTmr: null,
	statsIndex: 0,
	statsReqCnt: 0,
	retryTmr: null
};
const txTracker = new TxTracker();
// DOM elements, looked up in simpleInit()
const el = {};
const ELEMENT_IDS = ['statmsg', 'scanmsg', 'statusPanel', 'statusLabel', 'statusDetail', 'warningPanel', 'warningDetail',
	'readonlyPanel', 'loginBtn', 'disconnectBtn', 'disconnectAllBtn', 'autodiscBtn', 'channelsViewport', 'channelsGrid',
	'scrollUpBtn', 'scrollDownBtn'];

function simpleInit() {
	const cfg = window.simpleConfig || {};
	simple.channels = cfg.channels || [];
	simple.canModify = !!cfg.canModify;
	simple.autodiscDefault = cfg.autodiscDefault !== false;
	simple.baseUrl = cfg.baseUrl || '';
	simple.loginUrl = cfg.loginUrl || (simple.baseUrl + '/user/');
	simple.localNode = cfg.localNode || '';
	for(const id of ELEMENT_IDS)
		el[id] = $(id);
	simple.autodiscPref = new AutodiscPref(simple.localNode, simple.autodiscDefault);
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
	simple.autodiscPref.watch(value => {
		simple.autodisc = value;
		updateAutodiscButton();
	});
	el.disconnectBtn.addEventListener('click', () => {
		if(simple.currentNode)
			disconnectNode(simple.currentNode);
	});
	el.disconnectAllBtn.addEventListener('click', disconnectLocalNodes);
	el.loginBtn.addEventListener('click', () => {
		window.location.href = simple.loginUrl;
	});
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
		// AllScan Mods: TouchGUI callsign-first card content v1.46.
		// AllScan Mods: TouchGUI three-row card data v1.52.
		// Card rows: callsign meta, description, name, location
		btn.innerHTML = '<span class="channel-side"><span class="channel-index">' + (i + 1) + '</span>'
			+ '<span class="channel-stats"><span class="channel-keyed">—</span><span class="channel-rx">—</span><span class="channel-lcnt">—</span></span></span>'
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
		if(isStatsNode(node) && !nodes.includes(node))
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
	simple.statsReqCnt++;
	post(simple.baseUrl + '/stats/stats.php', {node: node}, (status, text) => {
		let delay = Math.max(2000, Math.ceil(30000 / nodes.length));
		// Slow the request rate over time like the main page does, so that long running pages and multiple
		// clients are less likely to exceed the ASL stats request limit (30/min)
		delay = Math.max(delay, calcReqIntvl(simple.statsReqCnt, nodes.length));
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
	// Calculate rolling avg Tx activity indication
	const tx = txTracker.update(node, stats, Math.floor(Date.now() / 1000));
	const channel = simple.channelByNode[node];
	if(!channel)
		return;
	channel.activity = {active: stats.active == 1, wt: stats.wt == 1, txAverage: tx.avg,
		rxPct: stats.busyPct, linkCnt: stats.linkCnt, ktf: stats.ktf, keytime: stats.keytime};
	const button = el.channelsGrid.querySelector('[data-node="' + node + '"]');
	if(button)
		applyChannelActivity(button, channel.activity);
}

// Set a card element's text and background color. Color is null for none, ie. use the default.
function setBadge(badge, text, color) {
	if(!badge)
		return;
	badge.textContent = text;
	badge.style.backgroundColor = color || '';
}

function applyChannelActivity(button, activity) {
	const keyed = activity.txAverage > 5;
	const hasKeytime = activity.ktf !== undefined && activity.ktf !== null && activity.ktf !== '-';
	const index = button.querySelector('.channel-index');
	if(index)
		index.style.backgroundColor = indexColor(activity.txAverage, activity.active, activity.wt);
	setBadge(button.querySelector('.channel-keyed'), hasKeytime ? String(activity.ktf) : '—',
		keyedColor(activity.ktf, activity.keytime, activity.txAverage));
	setBadge(button.querySelector('.channel-rx'), isNum(activity.rxPct) ? String(activity.rxPct) + '%' : '—',
		rxColor(activity.rxPct));
	setBadge(button.querySelector('.channel-lcnt'),
		activity.linkCnt === undefined || activity.linkCnt === null ? '—' : String(activity.linkCnt),
		linkColor(activity.linkCnt));
	button.dataset.activity = keyed ? 'keyed' : (activity.active ? (activity.wt ? 'active-wt' : 'active') : 'idle');
	button.style.backgroundColor = '';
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
	post(simple.baseUrl + '/astapi/connect.php', data, handleControlResponse);
}
function handleControlResponse(status, text) {
	if(status === 200)
		statMsg(text);
	else
		statMsg('Control request failed: HTTP ' + status);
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
	const parts = msg.split(/<br\s*\/?\s*>/i);
	const lines = [];
	for(const part of parts)
		lines.push(part.trim());
	if(lines.length < 3)
		return msg;
	const settingsIndex = lines.indexOf('Channel driver settings:');
	if(settingsIndex < 0 || settingsIndex === lines.length - 1)
		return msg;
	const settings = [];
	for(const line of lines.slice(settingsIndex + 1)) {
		if(line !== '')
			settings.push(line.replace(/ Level currently set to /, ' '));
	}
	if(!settings.length)
		return msg;
	const header = lines.slice(0, settingsIndex);
	return header.join(' - ') + '<br>Channel settings: ' + settings.join(' | ');
}

function statMsg(msg) {
	if(!el.statmsg || !msg)
		return;
	el.statmsg.innerHTML = formatTouchguiStatusMessage(msg);
}

// ---- Channel card text. Each card shows: [node - call], description, name, location ----

// Lowercase text with everything except letters and numbers removed
function norm(s) {
	let text = String(s || '');
	text = text.toLowerCase();
	return text.replace(/[^a-z0-9]/g, '');
}
// Collapse repeated spaces and trim separators from both ends
function tidy(s) {
	let text = s.replace(/\s{2,}/g, ' ');
	text = text.replace(/^[\s,;:.()]+|[\s,;:.()]+$/g, '');
	return text.trim();
}
// Remove every match of pattern from text. Pattern group 1 is the leading separator, which is kept if it has text
function dropToken(text, pattern) {
	return text.replace(pattern, function(match, prefix) {
		if(prefix && prefix.trim())
			return prefix;
		return '';
	});
}
// Uppercase text with everything except letters and numbers removed
function upperAlnum(s) {
	const text = s.replace(/[^a-z0-9]/gi, '');
	return text.toUpperCase();
}
// Lowercase text with leading and trailing space removed
function lowerTrim(s) {
	let text = String(s || '');
	text = text.trim();
	return text.toLowerCase();
}
function usPair(a, b) {
	return (a === 'us' && b === 'usa') || (a === 'usa' && b === 'us');
}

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
	function cleanLabel(text) {
		text = String(text || '');
		if(channel.node)
			text = dropToken(text, new RegExp('(^|[\\s,;:-]+)' + escapeRegExp(channel.node) + '([\\s,;:-]*$|(?=[\\s,;:-]+))', 'g'));
		if(callsign)
			text = dropToken(text, new RegExp('(^|[\\s,;:.()]+)' + escapeRegExp(callsign) + '(?=$|[\\s,;:.()]+)', 'gi'));
		return tidy(text);
	}
	return cleanLabel(channel.label || channel.name || '') || cleanLabel(channel.desc) || cleanLabel(channel.loc) || channel.node || '';
}
function channelDescription(channel) {
	let description = String(channel.desc || '').trim();
	const location = String(channel.loc || '').trim();
	function country(value) {
		const letters = String(value || '').replace(/[^a-z]/gi, '');
		return letters.toUpperCase();
	}
	function isUS(c) {
		return c === 'US' || c === 'USA';
	}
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
// Name row: the friendly label minus anything already shown in the other rows, or the location if nothing left
function channelNote(channel) {
	let text = String(channel.label || '');
	const fields = [];
	for(const value of [channel.node, channel.call, channel.desc, channel.loc]) {
		if(value === undefined || value === null)
			continue;
		const field = String(value).trim();
		if(field && field !== '-')
			fields.push(field);
	}
	// Remove longest fields first
	fields.sort(function(a, b) { return b.length - a.length; });
	for(const value of fields)
		text = dropToken(text, new RegExp('(^|[\\s,;:-]+)' + escapeRegExp(value) + '(?=$|[\\s,;:-]+)', 'gi'));
	text = tidy(text);
	// Remove up to 3 leading words that repeat the end of the description
	const descriptionWords = String(channel.desc || '').match(/[a-z0-9]+/gi) || [];
	const noteWords = [];
	const wordPattern = /[a-z0-9]+/gi;
	let wordMatch;
	while((wordMatch = wordPattern.exec(text)) !== null)
		noteWords.push({value: wordMatch[0], end: wordPattern.lastIndex});
	function isUS(w) {
		return w === 'US' || w === 'USA';
	}
	let overlap = 0;
	for(let count = Math.min(3, descriptionWords.length, noteWords.length); count > 0; count--) {
		let matches = true;
		for(let i = 0; i < count; i++) {
			const descWord = upperAlnum(descriptionWords[descriptionWords.length - count + i]);
			const noteWord = upperAlnum(noteWords[i].value);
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
	if(overlap) {
		text = text.slice(noteWords[overlap - 1].end);
		text = text.replace(/^[\s,;:.()/-]+/, '');
		text = text.trim();
	}
	if(!text || channelNameMatchesDescription(text, channel.desc) || channelNameMatchesDescription(text, channel.loc))
		return channelLocation(channel);
	return text;
}
function channelMeta(channel) {
	const parts = [];
	if(channel.node)
		parts.push(channel.node);
	if(channel.call)
		parts.push(channel.call);
	return parts.join(' - ');
}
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
	// AllScan Mods: TouchGUI US/USA note-location collapse v1.69.
	// Collapse a US/USA name and location into the one row
	let noteText = lowerTrim(note.textContent);
	const locationText = lowerTrim(location.textContent);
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
window.addEventListener('resize', fitAllChannelCards);
function fitAllChannelCards() {
	for(const button of document.querySelectorAll('.channel-btn'))
		fitChannelCard(button);
}

// ---- Helpers ----
// Strings from items, without duplicates or empty values
function unique(items) {
	const out = [];
	for(const item of items) {
		const text = String(item);
		if(text && !out.includes(text))
			out.push(text);
	}
	return out;
}

const HTML_ESCAPES = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'};
function escapeHtml(txt) {
	return String(txt).replace(/[&<>"']/g, function(c) {
		return HTML_ESCAPES[c];
	});
}
function escapeRegExp(txt) {
	return String(txt).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// The Disconnect before Connect setting is remembered per local node in localStorage
function initAutodiscPreference() {
	simple.autodisc = simple.autodiscPref.load();
	updateAutodiscButton();
}
function toggleAutodiscPreference() {
	simple.autodisc = !simple.autodisc;
	simple.autodiscPref.save(simple.autodisc);
	updateAutodiscButton();
}
function updateAutodiscButton() {
	if(!el.autodiscBtn)
		return;
	el.autodiscBtn.textContent = 'Disconnect before Connect: ' + (simple.autodisc ? 'ON' : 'OFF');
	el.autodiscBtn.setAttribute('aria-pressed', simple.autodisc ? 'true' : 'false');
}
