import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const SCRIPT = read("../sbisec.user.js");
const SPARKLINE = read("../node_modules/@fnando/sparkline/dist/sparkline.js");

// The markup below mirrors the real account page; names and numbers are made up.

function holding({
	name = "1234&nbsp;<a>銘柄</a>",
	quantity = "100",
	cost,
	price,
	profit,
}) {
	return `
		<tr bgcolor="#b9e8ae"><td class="mtext" colspan="2">${name}</td><td class="stext" colspan="2" align="right"><a>現買</a>&nbsp;<a>現売</a></td></tr>
		<tr bgcolor="#eaf4e8" align="right" class="values"><td class="mtext">${quantity}</td><td class="mtext">${cost}</td><td class="mtext">${price}</td><td class="mtext"><b>${profit}</b></td></tr>`;
}

function accountTable(
	title,
	holdings,
	{ quantityHeader = "保有株数", priceHeader = "現在値" } = {},
) {
	return `
		<table width="400"><tbody>
		<tr><td class="mtext" colspan="4"><font><b>${title}</b></font></td></tr>
		<tr bgcolor="#79b26b" align="center"><td class="mtext"><font>${quantityHeader}</font></td><td class="mtext"><font>取得単価</font></td><td class="mtext"><font>${priceHeader}</font></td><td class="mtext"><font>評価損益</font></td></tr>
		${holdings.map(holding).join("")}
		</tbody></table>`;
}

const CHART_KEY = "0123456789abcdef0123456789abcdef01234567";
/** The part of SBI's stock page that matters here. */
const STOCK_PAGE = `<iframe src="https://mchart.iris.sbisec.co.jp/sbi/gchart/gc2/chart?hash=${CHART_KEY}&amp;type=delay&amp;ricCode=1234.T"></iframe>`;

/** Runs the userscript on an account page and returns its document. */
const openAccountPage = (...tables) => openPage(tables).document;

/** Like openAccountPage, with the chart pictures SBI has, as returned by chartPicture. */
const openWithCharts = (pictures, ...tables) =>
	openAndSettle(tables, { pictures });

async function openAndSettle(tables, options) {
	const page = openPage(tables, options);
	await new Promise((resolve) => setTimeout(resolve, 0));
	return page;
}

/** Pages opened with the same `storage` share what the userscript saved. */
function openPage(
	tables,
	{
		pictures = {},
		stockPage = STOCK_PAGE,
		storage = new Map(),
		now = "2026-12-25T09:00",
	} = {},
) {
	const { window } = new JSDOM(
		`<!doctype html><table><tr><td>${tables.join("<br>")}</td></tr></table>`,
		{ runScripts: "outside-only" },
	);
	const requests = [];
	const warnings = [];
	window.console.warn = (message) => warnings.push(message);
	window.Date = class extends Date {
		constructor() {
			super(now);
		}
	};
	window.GM_getValue = (name) => JSON.parse(storage.get(name) ?? "null");
	window.GM_setValue = (name, value) =>
		storage.set(name, JSON.stringify(value));
	window.fetch = async (url) => {
		requests.push({ url });
		return { text: async () => stockPage };
	};
	window.GM_xmlhttpRequest = (request) => {
		requests.push(request);
		const code = new URL(request.url).searchParams.get("ricCode");
		// SBI answers an unknown stock with a picture that holds no line.
		request.onload({ response: pictures[code] ?? chartPicture([]) });
	};
	// jsdom cannot decode pictures, so a picture is its pixels from the start.
	window.createImageBitmap = async (picture) => picture;
	window.OffscreenCanvas = class {
		getContext() {
			let drawn;
			return {
				drawImage: (picture) => {
					drawn = picture;
				},
				getImageData: () => drawn,
			};
		}
	};
	window.eval(`${SPARKLINE}\n${SCRIPT}`);
	const chartRequests = () =>
		requests.filter(({ url }) => url.startsWith("https://chart.iris."));
	return { document: window.document, requests, chartRequests, warnings };
}

/**
 * A white picture with grey grid lines, like SBI's chart. Each entry of `line`
 * lists the rows, counted from the top, that the price line covers in a column.
 */
function chartPicture(line) {
	const width = line.length + 2;
	const height = 12;
	const data = new Uint8ClampedArray(width * height * 4).fill(255);
	const paint = (x, y, color) => data.set(color, (y * width + x) * 4);
	for (let y = 0; y < height; y += 1) paint(0, y, [153, 153, 153]);
	line.forEach((rows, index) => {
		for (const y of rows) paint(index + 1, y, [0, 51, 153]);
	});
	return { width, height, data };
}

/** Returns the text of every 評価損益 cell. */
const profitCells = (document) =>
	[...document.querySelectorAll(".values")].map(
		(row) => row.cells[3].textContent,
	);

const gain = {
	cost: "1,000",
	price: "1,200.5",
	profit: '<font color="red">+20,050</font>',
};
const loss = {
	cost: "2,000",
	price: "1,500",
	profit: '<font color="blue">-50,000</font>',
};

it("shows how far the current price is from the acquisition price", () => {
	const document = openAccountPage(
		accountTable("株式（現物/特定預り）", [gain, loss]),
	);
	expect(profitCells(document)).toEqual(["+20,050+20.05%", "-50,000-25.00%"]);
});

it("covers every account type on the page", () => {
	const document = openAccountPage(
		accountTable("株式（現物/特定預り）", [gain]),
		accountTable("株式（現物/NISA預り（成長投資枠））", [loss]),
	);
	expect(profitCells(document)).toEqual(["+20,050+20.05%", "-50,000-25.00%"]);
});

it("covers investment trusts, whose price column is named 基準価額", () => {
	const document = openAccountPage(
		accountTable(
			"投資信託（金額/NISA預り（つみたて投資枠））",
			[
				{
					quantity: "500,000",
					cost: "20,000",
					price: "25,000",
					profit: '<font color="red">+250,000</font>',
				},
			],
			{ quantityHeader: "保有口数", priceHeader: "基準価額" },
		),
	);
	expect(profitCells(document)).toEqual(["+250,000+25.00%"]);
});

it("puts the percentage on its own line in the color of the profit or loss", () => {
	const document = openAccountPage(
		accountTable("株式（現物/特定預り）", [loss]),
	);
	expect(document.querySelector('font[color="blue"]').innerHTML).toBe(
		"-50,000<br>-25.00%",
	);
});

it("shows no sign when the price has not moved", () => {
	const document = openAccountPage(
		accountTable("株式（現物/特定預り）", [
			{ cost: "1,000", price: "1,000", profit: "0" },
		]),
	);
	expect(profitCells(document)).toEqual(["00.00%"]);
});

it("leaves a holding without a price untouched", () => {
	const document = openAccountPage(
		accountTable("株式（現物/特定預り）", [
			{ cost: "1,000", price: "--", profit: "--" },
			gain,
		]),
	);
	expect(profitCells(document)).toEqual(["--", "+20,050+20.05%"]);
});

/** Returns the heights of the graph's points in each 現在値 cell; 0 is the top. */
const graphHeights = (document) =>
	[...document.querySelectorAll(".values")].map((row) => {
		const line = row.cells[2].querySelector(".sparkline--line");
		return line
			?.getAttribute("d")
			.split("L")
			.slice(1) // The path first moves to the first point, then repeats it.
			.map((point) => Number(point.trim().split(" ")[1]));
	});

it("draws the price line of SBI's chart beside the current price", async () => {
	const { document } = await openWithCharts(
		{ "1234.T": chartPicture([[10], [0], [4, 5, 6]]) },
		accountTable("株式（現物/特定預り）", [gain]),
	);
	expect(graphHeights(document)).toEqual([[26.5, 3.5, 15]]);
	expect(document.querySelector(".values").cells[2].textContent).toBe(
		"1,200.5",
	);
});

it("asks SBI for three months of daily closes once per stock, without cookies", async () => {
	const other = { ...loss, name: "130A&nbsp;<a>別の銘柄</a>" };
	const { document, chartRequests } = await openWithCharts(
		{
			"1234.T": chartPicture([[10], [0]]),
			"130A.T": chartPicture([[0], [10]]),
		},
		accountTable("株式（現物/特定預り）", [gain, other]),
		accountTable("株式（現物/NISA預り（成長投資枠））", [gain]),
	);
	const chartUrl = (code) =>
		`https://chart.iris.sbisec.co.jp/sbi/as/Mchart-mchart.html?type=delay&hash=${CHART_KEY}&size=0&mode=D&DispNum=63&main=L&addon=None&sub=None&ricCode=${code}.T`;
	expect(chartRequests().map(({ url, anonymous }) => [url, anonymous])).toEqual(
		[
			[chartUrl("1234"), true],
			[chartUrl("130A"), true],
		],
	);
	expect(graphHeights(document)).toEqual([
		[26.5, 3.5],
		[3.5, 26.5],
		[26.5, 3.5],
	]);
});

it("keeps the percentage, draws no graph and warns when SBI has no chart", async () => {
	const { document, warnings } = await openWithCharts(
		{},
		accountTable("株式（現物/特定預り）", [gain]),
	);
	expect(document.querySelector("svg")).toBeNull();
	expect(profitCells(document)).toEqual(["+20,050+20.05%"]);
	expect(warnings).toEqual([
		"sbisec.user.js: no price graph for 1234: no price line in SBI's chart",
	]);
});

it("warns once and asks for no chart when the stock page has no chart key", async () => {
	const { chartRequests, warnings } = await openAndSettle(
		[accountTable("株式（現物/特定預り）", [gain, loss])],
		{ stockPage: "<p>メンテナンス中</p>" },
	);
	expect(chartRequests()).toEqual([]);
	expect(warnings).toEqual([
		"sbisec.user.js: no price graphs: no chart key in SBI's stock page",
	]);
});

it("requests nothing for an investment trust", async () => {
	const { requests, warnings } = await openWithCharts(
		{},
		accountTable(
			"投資信託（金額/NISA預り（つみたて投資枠））",
			[{ ...gain, name: "<a>ｅＭＡＸＩＳ　Ｓｌｉｍ</a>" }],
			{ quantityHeader: "保有口数", priceHeader: "基準価額" },
		),
	);
	expect(requests).toEqual([]);
	expect(warnings).toEqual([]);
});

describe("opening the account page again", () => {
	const pictures = {
		"1234.T": chartPicture([[10], [0]]),
		"130A.T": chartPicture([[0], [10]]),
	};
	const table = accountTable("株式（現物/特定預り）", [gain]);

	it("draws the graph on the same day without asking SBI", async () => {
		const storage = new Map();
		await openAndSettle([table], { pictures, storage });
		const { document, requests } = await openAndSettle([table], {
			storage,
			now: "2026-12-25T23:59",
		});
		expect(graphHeights(document)).toEqual([[26.5, 3.5]]);
		expect(requests).toEqual([]);
	});

	it("asks SBI again on the next day", async () => {
		const storage = new Map();
		await openAndSettle([table], { pictures, storage });
		const { document } = await openAndSettle([table], {
			pictures: { "1234.T": chartPicture([[0], [10]]) },
			storage,
			now: "2026-12-26T00:00",
		});
		expect(graphHeights(document)).toEqual([[3.5, 26.5]]);
	});

	it("asks SBI only for a stock bought since", async () => {
		const storage = new Map();
		await openAndSettle([table], { pictures, storage });
		const bought = { ...loss, name: "130A&nbsp;<a>別の銘柄</a>" };
		const { document, chartRequests } = await openAndSettle(
			[accountTable("株式（現物/特定預り）", [gain, bought])],
			{ pictures, storage },
		);
		expect(graphHeights(document)).toEqual([
			[26.5, 3.5],
			[3.5, 26.5],
		]);
		expect(chartRequests()).toHaveLength(1);
	});

	it("tries again on the same day after a failure", async () => {
		const storage = new Map();
		await openAndSettle([table], { storage });
		const { document } = await openAndSettle([table], { pictures, storage });
		expect(graphHeights(document)).toEqual([[26.5, 3.5]]);
	});
});
