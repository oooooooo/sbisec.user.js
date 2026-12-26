import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { expect, it } from "vitest";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const SCRIPT = read("../sbi.user.js");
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

/** The parts of a real Yahoo Finance chart response that matter here. */
const chartOf = (close) => ({
	chart: { result: [{ indicators: { quote: [{ close }] } }], error: null },
});
const NOT_FOUND = {
	chart: {
		result: null,
		error: {
			code: "Not Found",
			description: "No data found, symbol may be delisted",
		},
	},
};

/** Runs the userscript on an account page and returns its document. */
const openAccountPage = (...tables) => openWithCharts({}, ...tables).document;

/** Like openAccountPage, with the closing prices Yahoo Finance knows by symbol. */
function openWithCharts(closesBySymbol, ...tables) {
	const { window } = new JSDOM(
		`<!doctype html><table><tr><td>${tables.join("<br>")}</td></tr></table>`,
		{ runScripts: "outside-only" },
	);
	const requests = [];
	window.console.warn = () => {};
	window.GM_xmlhttpRequest = (request) => {
		requests.push(request);
		const symbol = new URL(request.url).pathname.split("/").at(-1);
		const closes = closesBySymbol[symbol];
		request.onload({ response: closes ? chartOf(closes) : NOT_FOUND });
	};
	window.eval(`${SPARKLINE}\n${SCRIPT}`);
	return { document: window.document, requests };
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

it("draws the price movement from the lowest to the highest close beside the current price", () => {
	const { document } = openWithCharts(
		{ "1234.T": [1000, 1100, null, 1050] },
		accountTable("株式（現物/特定預り）", [gain]),
	);
	expect(graphHeights(document)).toEqual([[26.5, 3.5, 15]]);
	expect(document.querySelector(".values").cells[2].textContent).toBe(
		"1,200.5",
	);
});

it("asks for three months of daily prices once per stock, without cookies", () => {
	const other = { ...loss, name: "130A&nbsp;<a>別の銘柄</a>" };
	const { document, requests } = openWithCharts(
		{ "1234.T": [1, 2], "130A.T": [2, 1] },
		accountTable("株式（現物/特定預り）", [gain, other]),
		accountTable("株式（現物/NISA預り（成長投資枠））", [gain]),
	);
	expect(requests.map(({ url, anonymous }) => [url, anonymous])).toEqual([
		[
			"https://query1.finance.yahoo.com/v8/finance/chart/1234.T?range=3mo&interval=1d",
			true,
		],
		[
			"https://query1.finance.yahoo.com/v8/finance/chart/130A.T?range=3mo&interval=1d",
			true,
		],
	]);
	expect(graphHeights(document)).toEqual([
		[26.5, 3.5],
		[3.5, 26.5],
		[26.5, 3.5],
	]);
});

it("keeps the percentage and draws no graph when no prices are found", () => {
	const document = openAccountPage(
		accountTable("株式（現物/特定預り）", [gain]),
	);
	expect(document.querySelector("svg")).toBeNull();
	expect(profitCells(document)).toEqual(["+20,050+20.05%"]);
});

it("requests nothing for an investment trust", () => {
	const { requests } = openWithCharts(
		{},
		accountTable(
			"投資信託（金額/NISA預り（つみたて投資枠））",
			[{ ...gain, name: "<a>ｅＭＡＸＩＳ　Ｓｌｉｍ</a>" }],
			{ quantityHeader: "保有口数", priceHeader: "基準価額" },
		),
	);
	expect(requests).toEqual([]);
});

it("draws no graph when the stock was not traded for three months", () => {
	const { document } = openWithCharts(
		{ "1234.T": [null, null] },
		accountTable("株式（現物/特定預り）", [gain]),
	);
	expect(document.querySelector("svg")).toBeNull();
});
