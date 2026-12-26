# sbi.user.js

SBI 証券の「口座管理」ページで、次の 2 つを表示する userscript です。

- 評価損益の下に、損益率
- 株式の現在値の左に、直近 3 か月の終値のグラフ

## 損益率

損益率は `(現在値 − 取得単価) ÷ 取得単価 × 100` で計算します。
投資信託では、現在値の代わりに基準価額を使います。
取得単価 1,000 円、現在値 1,200 円なら `+20.00%` です。

## グラフ

- 縦軸は銘柄ごとに、3 か月の最安値から最高値までです。銘柄どうしの値動きの大きさは比べられません。
- 株価は Yahoo Finance から取得します。このとき、保有銘柄の証券コードを Yahoo に送ります。株数・金額・Cookie は送りません。
- 投資信託には表示しません。
- 描画には [@fnando/sparkline](https://github.com/fnando/sparkline)（MIT）を使います。

## インストール

[Tampermonkey](https://www.tampermonkey.net/) に `sbi.user.js` の中身を新しいスクリプトとして貼り付けて保存します。

## 開発

```sh
pnpm install
pnpm test
pnpm check
```
