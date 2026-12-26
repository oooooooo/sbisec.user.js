# sbisec.user.js

SBI 証券の「口座管理」ページで、次の 2 つを表示する userscript です。

- 評価損益の下に、損益率
- 株式の現在値の左に、直近 3 か月（63 営業日）の終値のグラフ

![現在値の左にグラフ、評価損益の下に損益率が表示された表（銘柄と数字は架空）](screenshot.png)

## インストール

[Tampermonkey](https://www.tampermonkey.net/) を入れてから、
[sbisec.user.js](https://github.com/oooooooo/sbisec.user.js/raw/refs/heads/main/sbisec.user.js)
を開きます。

## 開発

```sh
pnpm install
pnpm test
pnpm check
```

## ライセンス

[AGPL-3.0-or-later](LICENSE)
