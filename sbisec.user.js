// ==UserScript==
// @name         SBI Profit Percentage
// @namespace    https://github.com/oooooooo/sbisec.user.js
// @version      1.3.1
// @description  Show the profit percentage and a three-month price graph of each holding on the SBI Securities account page
// @author       oooooooo
// @license      AGPL-3.0-or-later
// @match        https://*.sbisec.co.jp/ETGate/*_ControlID=WPLETacR001Control*
// @require      https://cdn.jsdelivr.net/npm/@fnando/sparkline@0.3.10/dist/sparkline.js#sha256=FaUiEtYuBmz0siGBqE8EQLI/kyfYOdZ7NDWMCs/JcRA=
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      chart.iris.sbisec.co.jp
// ==/UserScript==

// Copyright (C) 2026 oooooooo
// SPDX-License-Identifier: AGPL-3.0-or-later

(() => {
	// Stocks list a 現在値, investment trusts a 基準価額.
	const VALUE_HEADERS = /^取得単価,(現在値|基準価額),評価損益$/;

	const LINE_COLOR = [0, 51, 153];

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

	/** The key in the chart URLs of any stock page opens the charts of every stock. */
	async function fetchChartKey(code) {
		const page = await fetch(
			`/ETGate/?_ControlID=WPLETsiR001Control&_PageID=WPLETsiR001Idtl30&_DataStoreID=DSWPLETsiR001Control&_ActionID=DefaultAID&getFlg=on&i_dom_flg=1&i_exchange_code=JPN&i_output_type=2&exchange_code=TKY&stock_sec_code_mul=${code}&i_stock_sec=${code}`,
			{ credentials: "omit" },
		);
		const key = (await page.text()).match(
			/chart\.iris\.sbisec\.co\.jp[^"]*[?&;]hash=(\w+)/,
		)?.[1];
		if (!key) throw new Error("no chart key in SBI's stock page");
		return key;
	}

	/** SBI offers past prices only as a picture: 63 daily closes, about three months. */
	function fetchChart(code, key) {
		return new Promise((resolve, reject) => {
			GM_xmlhttpRequest({
				url: `https://chart.iris.sbisec.co.jp/sbi/as/Mchart-mchart.html?type=delay&hash=${key}&size=0&mode=D&DispNum=63&main=L&addon=None&sub=None&ricCode=${code}.T`,
				anonymous: true,
				responseType: "blob",
				onload: ({ response }) => resolve(response),
				onerror: ({ error }) => reject(new Error(error)),
			});
		});
	}

	/** Returns the height of the price line in each pixel column, 0 being the lowest. */
	async function readLine(chart) {
		const bitmap = await createImageBitmap(chart);
		const { width, height } = bitmap;
		const context = new OffscreenCanvas(width, height).getContext("2d");
		context.drawImage(bitmap, 0, 0);
		const { data } = context.getImageData(0, 0, width, height);

		const isLine = (x, y) =>
			LINE_COLOR.every(
				(value, channel) => data[(y * width + x) * 4 + channel] === value,
			);
		const line = [];
		for (let x = 0; x < width; x += 1) {
			const rows = [];
			for (let y = 0; y < height; y += 1) if (isLine(x, y)) rows.push(y);
			// A steep line covers several rows of one column.
			if (rows.length > 0) line.push((rows[0] + rows.at(-1)) / 2);
		}
		if (line.length === 0) throw new Error("no price line in SBI's chart");

		const lowest = Math.max(...line);
		return line.map((y) => lowest - y);
	}

	function drawGraph(priceCell, line) {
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
		sparkline.sparkline(svg, line);
		priceCell.style.whiteSpace = "nowrap";
		priceCell.prepend(svg);
	}

	const today = new Date().toDateString();

	/** Returns undefined unless the line was saved today, so SBI is asked once a day. */
	function savedLine(code) {
		const saved = GM_getValue(code);
		return saved?.date === today ? saved.line : undefined;
	}

	function drawGraphs(priceCells, line) {
		for (const cell of priceCells) drawGraph(cell, line);
	}

	async function fetchGraph(code, priceCells, key) {
		try {
			const line = await readLine(await fetchChart(code, key));
			GM_setValue(code, { date: today, line });
			drawGraphs(priceCells, line);
		} catch (error) {
			console.warn(
				`sbisec.user.js: no price graph for ${code}: ${error.message}`,
			);
		}
	}

	async function showGraphs(priceCellsByCode) {
		const unsaved = [];
		for (const [code, priceCells] of priceCellsByCode) {
			const line = savedLine(code);
			if (line) drawGraphs(priceCells, line);
			else unsaved.push([code, priceCells]);
		}
		if (unsaved.length === 0) return;

		try {
			const [[anyCode]] = unsaved;
			const key = await fetchChartKey(anyCode);
			for (const [code, priceCells] of unsaved) {
				fetchGraph(code, priceCells, key);
			}
		} catch (error) {
			console.warn(`sbisec.user.js: no price graphs: ${error.message}`);
		}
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

	showGraphs(priceCellsByCode);
})();
