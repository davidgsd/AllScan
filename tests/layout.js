// Touch GUI layout test (new js/css only): the four stats cells on the left of each channel button must hold the
// longest values that can appear ("128", "51w", "100%", "999") without clipping, be equal in height, and fill the
// button. Also reports the smallest and largest button heights at each screen size, so a CSS change that makes the
// buttons taller or shorter is noticed. With options.shots (a directory), also writes screenshots of buttons
// matching a mockup, to look at.
const fs = require('fs');
const path = require('path');
const { openPage, tick, run, disablePolling } = require('./lib/driver');

const VIEWPORTS = [[1280, 800], [1024, 768], [820, 1180], [430, 932], [390, 844], [360, 640], [844, 390],
	[667, 375], [568, 320], [320, 568]];

// The longest value each cell can hold
const WORST_CASE = {'.channel-index': '128', '.channel-keyed': '51w', '.channel-rx': '100%', '.channel-lcnt': '999'};

// Looks for problems in every channel button on the page. Returns {heights, problems}
function inspectButtons(page) {
	return page.evaluate(worstCase => {
		const result = {heights: [], problems: []};
		document.querySelectorAll('.channel-btn').forEach((button, i) => {
			for(const selector in worstCase)
				button.querySelector(selector).textContent = worstCase[selector];
			const cells = button.querySelectorAll('.channel-side > span');
			const box = button.getBoundingClientRect();
			const side = button.querySelector('.channel-side').getBoundingClientRect();
			result.heights.push(Math.round(box.height));
			const cellHeights = [];
			for(const cell of cells) {
				const range = document.createRange();
				range.selectNodeContents(cell);
				const text = range.getBoundingClientRect();
				const cellBox = cell.getBoundingClientRect();
				cellHeights.push(cellBox.height);
				if(text.width > cellBox.width - 2 || text.height > cellBox.height + 0.5) {
					result.problems.push(`button ${i + 1} ${cell.className}: text ${Math.round(text.width)}x${Math.round(text.height)} ` +
						`does not fit its cell ${Math.round(cellBox.width)}x${Math.round(cellBox.height)}`);
				}
			}
			if(Math.max(...cellHeights) - Math.min(...cellHeights) > 1.5)
				result.problems.push(`button ${i + 1}: cells are not equal in height`);
			if(Math.abs(side.height - (box.height - 4)) > 1)
				result.problems.push(`button ${i + 1}: cells do not fill the button`);
		});
		return result;
	}, WORST_CASE);
}

// Channels shaped like the Touch GUI mockup
const MOCKUP = [
	{node: '458800', call: 'WM9W', label: '', desc: '224.52MHz', loc: 'Chicago',
		activity: {active: true, wt: true, txAverage: 38, rxPct: 13, linkCnt: 21, ktf: '4w', keytime: 2419200}},
	{node: '2462', call: 'WW7PSR', label: '', desc: '146.960-', loc: 'Seattle, WA',
		activity: {active: true, wt: true, txAverage: 40, rxPct: 13, linkCnt: 21, ktf: '4w', keytime: 2419200}}
];

async function takeScreenshots(browser, baseUrl, directory) {
	fs.mkdirSync(directory, { recursive: true });
	for(const [width, height, name] of [[640, 300, 'wide'], [390, 500, 'phone'], [844, 390, 'landscape']]) {
		const { context, page } = await openPage(browser, `${baseUrl}/simple.html?side=new&css=new&modify=1`, {width: width, height: height});
		await disablePolling(page);
		await page.evaluate(channels => { window.simpleConfig.channels = channels; }, MOCKUP);
		await run(page, 'simpleInit()');
		await tick(page, 100);
		await page.locator('.channels-viewport').screenshot({ path: path.join(directory, `touchgui-${name}.png`) });
		await context.close();
	}
}

// options: {shots}. Returns {ok, lines}
async function runLayout(browser, baseUrl, options) {
	const lines = [];
	let ok = true;
	for(const [width, height] of VIEWPORTS) {
		const { context, page } = await openPage(browser, `${baseUrl}/simple.html?side=new&css=new&modify=1`, {width: width, height: height});
		await disablePolling(page);
		await run(page, 'simpleInit()');
		await tick(page, 100);
		const { heights, problems } = await inspectButtons(page);
		const font = await page.evaluate(() => getComputedStyle(document.querySelector('.channel-rx')).fontSize);
		lines.push(`layout: ${width}x${height}: button heights ${Math.min(...heights)}-${Math.max(...heights)} px, cell text ${font}, ` +
			(problems.length ? `${problems.length} PROBLEMS` : 'no problems'));
		for(const problem of problems.slice(0, 3))
			lines.push('    ' + problem);
		if(problems.length)
			ok = false;
		await context.close();
	}
	if(options.shots) {
		await takeScreenshots(browser, baseUrl, options.shots);
		lines.push(`layout: screenshots written to ${options.shots}`);
	}
	return { ok, lines };
}

module.exports = { runLayout };
