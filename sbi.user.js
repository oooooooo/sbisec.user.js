// ==UserScript==
// @name         SBI Profit Percentage
// @namespace    https://github.com/oooooooo/sbi.user.js
// @version      1.1.0
// @description  Show the profit percentage and a three-month price graph of each holding on the SBI Securities account page
// @author       oooooooo
// @match        https://*.sbisec.co.jp/ETGate/*_ControlID=WPLETacR001Control*
// @require      https://cdn.jsdelivr.net/npm/@fnando/sparkline@0.3.10/dist/sparkline.js#sha256=FaUiEtYuBmz0siGBqE8EQLI/kyfYOdZ7NDWMCs/JcRA=
// @grant        GM_xmlhttpRequest
// @connect      query1.finance.yahoo.com
// ==/UserScript==

(() => {
	// Stocks list a 現在値, investment trusts a 基準価額.
	const VALUE_HEADERS = /^取得単価,(現在値|基準価額),評価損益$/;

	const percentFormat = new Intl.NumberFormat("ja-JP", {
		style: "percent",
		minimumFractionDigits: 2,
		maximumFractionDigits: 2,
		signDisplay: "exceptZero",
	});

	/** The first column is ignored: its header depends on the kind of holding. */
	function isHeaderRow(row) {
		const [, ...headers] = [...row.cells].map((cell) =>
			cell.textContent.trim(),
		);
		return VALUE_HEADERS.test(headers.join());
	}

	/** Returns NaN for a placeholder such as "--". */
	const parsePrice = (cell) =>
		Number.parseFloat(cell.textContent.replaceAll(",", ""));

	function showProfitRate(row) {
		const [, costCell, priceCell, profitCell] = row.cells;
		const cost = parsePrice(costCell);
		const rate = (parsePrice(priceCell) - cost) / cost;
		if (!Number.isFinite(rate)) return;

		// The page colors the profit with a <font>; writing inside it shares the color.
		const target = profitCell.querySelector("font") ?? profitCell;
		target.append(document.createElement("br"), percentFormat.format(rate));
	}

	/** Returns undefined for an investment trust, which shows no code. */
	const stockCodeOf = (row) =>
		row.previousElementSibling.cells[0].textContent.match(
			/^\s*(\d[\dA-Z]{3})\s/,
		)?.[1];

	function drawGraph(priceCell, closes) {
		const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
		const attributes = {
			width: 64,
			height: 30,
			"stroke-width": 1.5,
			stroke: "#555",
			fill: "none",
			style: "vertical-align: middle; margin-right: 4px",
		};
		for (const [name, value] of Object.entries(attributes)) {
			svg.setAttribute(name, value);
		}
		// sparkline's axis starts at zero, which would flatten a stock price.
		const lowest = Math.min(...closes);
		sparkline.sparkline(
			svg,
			closes.map((close) => close - lowest),
		);
		priceCell.style.whiteSpace = "nowrap";
		priceCell.prepend(svg);
	}

	function showGraphs(code, priceCells) {
		const warn = (reason) =>
			console.warn(`sbi.user.js: no price graph for ${code}: ${reason}`);

		GM_xmlhttpRequest({
			url: `https://query1.finance.yahoo.com/v8/finance/chart/${code}.T?range=3mo&interval=1d`,
			anonymous: true,
			responseType: "json",
			onload: ({ status, response }) => {
				const quote = response?.chart?.result?.[0].indicators.quote[0];
				// Yahoo Finance reports a day without trades as null.
				const closes = quote?.close?.filter((close) => close !== null);
				if (!closes?.length) {
					warn(response?.chart?.error?.description ?? `HTTP ${status}`);
					return;
				}
				for (const cell of priceCells) drawGraph(cell, closes);
			},
			onerror: ({ error }) => warn(error),
		});
	}

	const priceCellsByCode = new Map();

	for (const table of document.querySelectorAll("table")) {
		const rows = [...table.rows];
		const headerIndex = rows.findIndex(isHeaderRow);
		if (headerIndex === -1) continue;

		const valueRows = rows
			.slice(headerIndex + 1)
			.filter((row) => row.cells.length === rows[headerIndex].cells.length);
		for (const row of valueRows) {
			showProfitRate(row);

			const code = stockCodeOf(row);
			if (!code) continue;
			const priceCells = priceCellsByCode.get(code) ?? [];
			priceCellsByCode.set(code, [...priceCells, row.cells[2]]);
		}
	}

	for (const [code, priceCells] of priceCellsByCode) {
		showGraphs(code, priceCells);
	}
})();
