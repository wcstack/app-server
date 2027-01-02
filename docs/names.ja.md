# 1.0 で凍結する名前

[English](names.md)

1.0 から、ここにある名前と意味は、次のメジャーまで変えません。足すことはあります。ここに無いもの(エラーの文、`dist/` の中のファイル、`/wcs-client/` の下の住所、ページに書き込まれる印、ログ)は、いつでも変わります。1.0 までは、マイナーで変わることがあります。

タグと属性、型の名前は、`__tests__/names.test.ts` がコードと比べます。名前を足すときは、ここにも書きます。

## ファイル

| 名前 | 意味 |
|---|---|
| `server.html` `index.html` `state.js` `access.js` | 1ページのアプリ |
| `app.js` `app.html` `pages/` `pages/404.html` `rooms/<種類>/` | ページと部屋のあるアプリ |
| `pages/[name]/` | 住所の一区切り |
| `public/` `data/` | そのまま送るもの、書き込む所 |

`state.js` と `access.js` は、`server.html` の `src` で別の名前にできます。

## server.html のタグと属性

| タグ | 属性 |
|---|---|
| `wcs-server-access` | `src` `sign-in` `unsaved` `instances` `rate` `user-rate` |
| `wcs-server-sqlite` | `path` `table` `key` `columns` `index` `poll` `room-column` `shared` |
| `wcs-server-postgres` | `url-env` `table` `key` `columns` `index` `room-column` `shared` |
| `wcs-server-session` | `path` `days` `max` `poll` |
| `wcs-server-session[url-env]` | `url-env` `table` `days` `max` |
| `wcs-server-file` | `path` `type` `max` `poll` `readonly` |
| `wcs-server-directory` | `path` `url` `accept` `max-files` `poll` |
| `wcs-server-uploads` | `path` `url` `accept` `max` `max-files` `max-total` `poll` |
| `wcs-server-uploads[bucket-env]` | `bucket-env` `url-env` `table` `url` `accept` `max` `max-files` `max-total` |
| `wcs-server-env` | `name` `type` `default` `public` |
| `wcs-server-schedule` | `every` `at` |
| `wcs-server-webhook` | `url` `token-env` `signed` `secret-env` `shape` |

つなぐもの: `rows`、`value`、`files`、`eventToken.fired`、`eventToken.received`。

## ページ

| 名前 | 意味 |
|---|---|
| `<wcs-state src="/rooms/<種類>/state.js" room="…">` | 部屋を映す。`room` は名前か `{name}` |
| `connect="no"` | つながない |
| `mount` `enable-ssr` | `@wcstack/state` のもの |
| `<button name="wcs-command" value="addCard(title)">` | スクリプトの要らないフォーム |
| `<slot></slot>` | `app.html` の、ページの入る所 |
| `/wcs-client.js` | ページのスクリプト |

`status` に入る `sync.state` の値のうち、このパッケージのものは `drawn` です。ほかの値と、`sync.user`、`sync.error`、`sync.search` などは `@wcstack/state` の `$remote` のもので、`sync.user.at` はこのパッケージが足します。

## access.js と app.js

| どこ | 名前 |
|---|---|
| access.js(`@wcstack/sync` のもの) | `mode` `authenticate` `room` `days` `shape` `write` `commands` `profile` |
| access.js(このパッケージのもの) | `receive` `mcp` `routes` |
| `mcp` | `name` `about` `read` `commands` |
| app.js | `authenticate` `signIn` `routes` |
| `routes` の関数に渡るもの | `(req, app)` の `app.recheck()` |

読み込めるもの: `refuse` と、型の `AppAccess` `RoomAccess` `SiteAccess` `Route` `Data` `defineState`。

## 住所

`/wcs-state`(接続)、`/wcs-health`、`/mcp`、`/rooms/<種類>/…`。`/wcs-` で始まる住所は、このパッケージのために空けておいてください。

## コマンドと環境変数

`wcs-app-server new|dev|start|sql|worker`、`new` の `--like`。

`PORT` `HOST` `ORIGINS` `PG_CONNECTIONS` `RECHECK` `CAGE`、Cloudflareの `QUIET`。クラウドが決めている名前(`AWS_…` など)は、そのクラウドのものです。

## 凍結の前に決めること

- **`url-env` を `database-env` に変えるか。** `url` はサイトの住所、`url-env` はデータベースの場所の入った環境変数で、`<wcs-server-uploads>` では二つが並びます。`bucket-env`、`token-env`、`secret-env` は、どれも「何の環境変数か」を言っています。
- 単位は、そのままにする案です。`every`、`poll`、`RECHECK`、`QUIET` はミリ秒、`days` は日、`rate` は1秒あたり、`max` はバイトです。
