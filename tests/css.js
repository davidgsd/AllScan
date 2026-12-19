// CSS test: loads the same page with the old and new css/main.css or css/simple.css, at many screen sizes, and
// compares the computed style of every element (and the ::before/::after/file-button parts), and its position
// and size. Any difference means the two stylesheets render differently. Use it to check a CSS cleanup
// that should look exactly the same.
const { openPage, tick, emit, run, disablePolling } = require('./lib/driver');

const VIEWPORTS = [[320, 568], [360, 400], [375, 667], [390, 844], [430, 932], [844, 390], [667, 375], [701, 430],
	[700, 431], [768, 1024], [1024, 768], [1366, 400], [1920, 1080], [380, 800], [381, 800], [431, 900], [900, 900]];

// Collects every element's computed style and box
function collect(page) {
	return page.evaluate(() => {
		const out = [];
		const parts = [null, '::after', '::before', '::file-selector-button'];
		document.querySelectorAll('*').forEach((el, index) => {
			for(const part of parts) {
				const isFileButton = el.tagName === 'INPUT' && el.type === 'file';
				if(part === '::file-selector-button' && !isFileButton)
					continue;
				const style = getComputedStyle(el, part);
				if((part === '::after' || part === '::before') && style.content === 'none')
					continue;
				const values = {};
				for(const name of style)
					values[name] = style.getPropertyValue(name);
				const box = el.getBoundingClientRect();
				const classes = (typeof el.className === 'string' && el.className) ? '.' + el.className.split(' ').join('.') : '';
				out.push({
					name: el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + classes + (part || ''),
					index: index,
					values: values,
					box: [box.x, box.y, box.width, box.height].map(v => Math.round(v * 100) / 100)
				});
			}
		});
		return out;
	});
}

// Loads a page, puts it in a set of states, and returns collect() for it
async function pageData(browser, url, viewport, prepare) {
	const { context, page } = await openPage(browser, url, {width: viewport[0], height: viewport[1]});
	await prepare(page);
	const data = await collect(page);
	await context.close();
	return data;
}

const noPreparation = async () => {};

// The Touch GUI in several states: channels with activity, a connected channel, extra connections
async function prepareTouchGui(page) {
	await disablePolling(page);
	await page.evaluate(() => {
		// 12 channels cover all the card states. Comparing every style of all of them would take far longer
		window.simpleConfig.channels = window.simpleConfig.channels.slice(0, 12);
		const activity = [
			{active: true, wt: true, txAverage: 38, rxPct: 13, linkCnt: 21, ktf: '4w', keytime: 2419200},
			{active: true, wt: false, txAverage: 40, rxPct: '-', linkCnt: '-', ktf: '-', keytime: undefined},
			{active: false, wt: false, txAverage: 0, rxPct: 30, linkCnt: 9, ktf: '5m', keytime: 300},
			{active: true, wt: true, txAverage: 0, rxPct: 3, linkCnt: 3, ktf: '2h', keytime: 7200},
			{active: true, wt: false, txAverage: 0, rxPct: 0, linkCnt: 1, ktf: '3d', keytime: 259200},
			{active: true, wt: false, txAverage: 0, rxPct: 50, linkCnt: 40, ktf: '51w', keytime: 30900000}
		];
		activity.forEach((a, i) => { window.simpleConfig.channels[i].activity = a; });
	});
	await run(page, 'simpleInit()');
	await tick(page, 100);
	const row = (node, mode, extra = {}) => Object.assign({node: node, info: 'x', ip: '1.1.1.1', keyed: 'no',
		last_keyed: '', direction: 'OUT', elapsed: '', mode: mode}, extra);
	await emit(page, 0, 'nodes', {1999: {remote_nodes: [row(1, ''), row(2000, 'T', {cos_keyed: 1}), row(2001, 'R'), row(88888, 'T')]}});
	await tick(page, 100);
}

// Compares the data collected with the old and new stylesheet. Returns a description of each kind of difference
function differences(oldData, newData) {
	const found = new Map();
	const note = (text) => found.set(text, (found.get(text) || 0) + 1);
	if(oldData.length !== newData.length)
		note(`different number of elements/parts: ${oldData.length} vs ${newData.length}`);
	for(let i = 0; i < Math.min(oldData.length, newData.length); i++) {
		const a = oldData[i];
		const b = newData[i];
		if(JSON.stringify(a.box) !== JSON.stringify(b.box))
			note(`${a.name}: position or size ${JSON.stringify(a.box)} -> ${JSON.stringify(b.box)}`);
		for(const name in a.values) {
			if(a.values[name] !== b.values[name])
				note(`${a.name} | ${name}: ${a.values[name]} -> ${b.values[name]}`);
		}
	}
	return found;
}

// Returns {ok, lines}
async function runCss(browser, baseUrl) {
	const lines = [];
	let ok = true;
	const subjects = [
		['css/main.css', side => `${baseUrl}/css-main.html?css=${side}`, noPreparation],
		['css/simple.css', side => `${baseUrl}/simple.html?side=new&css=${side}&modify=1`, prepareTouchGui]
	];
	for(const [name, urlFor, prepare] of subjects) {
		const all = new Map();
		for(const viewport of VIEWPORTS) {
			const oldData = await pageData(browser, urlFor('old'), viewport, prepare);
			const newData = await pageData(browser, urlFor('new'), viewport, prepare);
			for(const [text, count] of differences(oldData, newData))
				all.set(text, (all.get(text) || 0) + count);
		}
		lines.push(`${name}: ${VIEWPORTS.length} screen sizes, ${all.size ? 'DIFFERENCES FOUND' : 'renders identically'}`);
		if(all.size) {
			ok = false;
			for(const [text, count] of [...all].slice(0, 15))
				lines.push(`    ${count} x ${text}`);
			if(all.size > 15)
				lines.push(`    ... and ${all.size - 15} more kinds of difference`);
		}
	}
	return { ok, lines };
}

module.exports = { runCss };
