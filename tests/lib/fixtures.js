// Test pages that mirror the HTML the PHP code generates. If the PHP markup that the JS depends on changes
// (element ids, table columns, window.simpleConfig, ...), update these to match.
//   main page: index.php, include/viewUtils.php      Touch GUI: simple/index.php
const fs = require('fs');
const path = require('path');
const { channels } = require('./channels');

const FAVORITES = [
	// [#, node, name, description, location]. Nodes below 2000 or above 3000000 don't get stats
	[1, 2000, 'Alpha', 'Alpha desc', 'City A'],
	[2, 2001, 'Bravo', 'b', 'City B'],
	[3, 2002, 'Charlie', 'c', 'C'],
	[4, 2003, 'Delta', 'd', 'D'],
	[5, 5000, 'Echo', 'e', 'E'],
	[6, 1000, 'Private', 'p', 'P'],
	[7, 55555, 'Foxtrot', 'f', 'F'],
	[8, 3000001, 'EchoLink', 'el', 'EL']
];

function favoritesTable() {
	let rows = '';
	for(const [num, node, name, desc, loc] of FAVORITES) {
		rows += `
<tr>
	<td>${num}</td>
	<td class="nodeNum" data-fav-label="${name} label" onClick="selectFavorite(this)" onDblClick="connectNode('connect')">${node}</td>
	<td>${name}</td><td>${desc}</td><td>${loc}</td>
	<td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td>
</tr>`;
	}
	return `
<table class="favs" id="favs">
<thead><tr>
	<th><a href="#" onclick="sortFavStats(0); return false;">#<span class="arrow"></span></a></th>
	<th><a href="#" onclick="sortFavStats(1); return false;">Node<span class="arrow"></span></a></th>
	<th><a href="#" onclick="sortFavStats(2); return false;">Name<span class="arrow"></span></a></th>
	<th><a href="#" onclick="sortFavStats(3); return false;">Desc<span class="arrow"></span></a></th>
	<th><a href="#" onclick="sortFavStats(4); return false;">Location<span class="arrow"></span></a></th>
	<th><a href="#" onclick="sortFavStats(5); return false;"><small>Keyed</small><span class="arrow"></span></a></th>
	<th><a href="#" onclick="sortFavStats(6); return false;"><small>Rx%</small><span class="arrow"></span></a></th>
	<th><a href="#" onclick="sortFavStats(7); return false;"><small>LCnt</small><span class="arrow"></span></a></th>
</tr></thead>
<tbody>${rows}
</tbody>
</table>`;
}

// side: which version's js to load ('old' or 'new')
function mainPage(side) {
	return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>AllScan Test</title>
<script src="/lib/stubs.js"></script>
<script src="/js/${side}/common.js"></script>
<script src="/js/${side}/main.js"></script>
</head><body>
<header><span id="hb"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="16" height="16"></span> <span id="cputemp">--</span></header>
<h2>Connection Status</h2>
<div class="twrap"><table class="grid" id="table_1999">
	<thead><tr><th colspan="6"><i>Title</i></th></tr></thead>
	<tbody><tr><td colspan="6">Waiting...</td></tr></tbody>
</table></div>
<form id="nodeForm" method="post" action="/allscan/"><fieldset>
	<input type="hidden" id="localnode" name="localnode" value="1999">
	<input type="hidden" id="conncnt" name="conncnt" value="0">
	<input type="hidden" id="originalnode" name="originalnode" value="">
	<input type="hidden" id="editlabel" name="editlabel" value="">
	<input type="hidden" id="editorder" name="editorder" value="">
	<input type="text" id="node" name="node" maxlength="10" value="">
	<input type="checkbox" id="permanent">
	<input type="checkbox" id="autodisc" checked data-autodisc-default="true">
	<input type="checkbox" id="automondisc">
	<div id="favoriteEditModal" class="favEditModal" hidden onClick="favoriteEditorBackdrop(event);"><div class="favEditPanel">
		<input type="text" id="favoriteEditNode" maxlength="8">
		<input type="number" id="favoriteEditOrder">
		<input type="text" id="favoriteEditLabel" maxlength="120">
		<button type="submit" name="Submit" value="Edit Favorite" onClick="return submitFavoriteEdit();">Save</button>
		<input type="button" value="Cancel" onClick="closeFavoriteEditor();">
	</div></div>
</fieldset></form>
<div id="scheduleModal" class="favEditModal" hidden onClick="scheduleBackdrop(event);"><div class="favEditPanel">
	<div id="schedWarn" hidden>warn</div>
	<select id="schedAction"><option value="connect">Connect</option><option value="disconnect">Disconnect</option></select>
	<input type="text" id="schedNode"><span id="schedServerTime"></span>
	<input type="time" id="schedTime" value="08:00">
	<input type="checkbox" class="schedDay" value="0"><input type="checkbox" class="schedDay" value="1"><input type="checkbox" class="schedDay" value="2">
	<input type="checkbox" id="schedPerm"><input type="checkbox" id="schedAutodisc">
	<div id="schedMsg"></div><table id="schedList"></table>
</div></div>
${favoritesTable()}
<div id="scanmsg"></div><div id="statmsg"></div>
</body></html>`;
}

// side: js version, cssSide: css version (they can differ, to test a css change with the same js),
// canModify: false for the read-only view
function touchGuiPage(side, cssSide, canModify) {
	const config = {
		baseUrl: '/allscan',
		loginUrl: '/allscan/user/',
		localNode: '1999',
		canModify: canModify,
		autodiscDefault: true,
		channels: channels,
		startupMessages: 'Startup message<br>Second line'
	};
	return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>AllScan</title>
<script src="/lib/stubs.js"></script>
<link rel="stylesheet" href="/css/${cssSide}/simple.css">
<script src="/js/${side}/common.js"></script>
<script src="/js/${side}/simple.js"></script>
</head><body>
<div class="simple-app">
<header class="topbar"><a class="brand" href="#">AllScan</a></header>
<main class="simple-main">
	<section id="statusPanel" class="status-panel state-idle">
		<div><div id="statusLabel" class="status-label">Idle</div><div id="statusDetail" class="status-detail"></div></div>
		<div class="status-actions">
			<button id="autodiscBtn" class="autodisc-btn" type="button" aria-pressed="true">x</button>
			<button id="disconnectBtn" class="disconnect-btn" type="button" disabled>Disconnect</button>
		</div>
	</section>
	<section id="warningPanel" class="warning-panel hidden">
		<div><div class="warning-title">EXTRA</div><div id="warningDetail" class="warning-detail"></div></div>
		<button id="disconnectAllBtn" class="disconnect-all-btn" type="button" disabled>DISCONNECT ALL</button>
	</section>
	<section id="readonlyPanel" class="readonly-panel hidden">
		<div class="readonly-title">READ ONLY</div><button id="loginBtn" class="login-btn" type="button">Login</button>
	</section>
	<section class="channels-shell">
		<button id="scrollUpBtn" class="scroll-btn" type="button">&#9650;</button>
		<div id="channelsViewport" class="channels-viewport"><div id="channelsGrid" class="channels-grid"></div></div>
		<button id="scrollDownBtn" class="scroll-btn" type="button">&#9660;</button>
	</section>
</main>
<footer class="simple-footer"><div id="scanmsg"></div><div id="statmsg"></div></footer>
</div>
<script>window.simpleConfig = ${JSON.stringify(config)};</script>
</body></html>`;
}

// A static page that uses a lot of the main.css selectors. Used to compare two versions of main.css
function mainCssPage(cssSide) {
	return fs.readFileSync(path.join(__dirname, 'css-main.html'), 'utf8').replace('CSSSIDE', cssSide);
}

module.exports = { mainPage, touchGuiPage, mainCssPage, FAVORITES };
