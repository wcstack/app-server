# @wcstack/app-server

4つのファイルで、Webアプリの全体を作ります。ページを [wcstack](https://github.com/wcstack/wcstack) のバインドで書くのと同じように、サーバー側もバインドで書きます。

```html
<!-- server.html: ブラウザーには送られない -->
<wcs-state src="./state.js"></wcs-state>
<wcs-server-access src="./access.js"></wcs-server-access>

<wcs-server-sqlite path="./data/todo.db" table="todo" columns="id text, title text, done boolean"
  data-wcs="rows: items"></wcs-server-sqlite>
```

これで、状態の `items` は、表 `todo` そのものになります。どこかのページが `items` を変えると表が変わり、開いているすべてのページに出ます。

> **実験版です。** npmにはまだありません。wcstack 5.5で入る `$remote` と `@wcstack/sync` を使うためです。1.0までは名前が変わることがあります。English: [README.md](README.md)

## 4つのファイル

| ファイル | 読むのは | 書くこと |
|---|---|---|
| `index.html` | サーバーが描き、ブラウザーが続ける | ページ(`data-wcs`) |
| `state.js` | 両方 | 状態。共有するものを `$remote.paths` に書く |
| `server.html` | サーバーだけ | 共有する値をどこに保存するか、ほかに何が起きるか |
| `access.js` | サーバーだけ | だれが入れるか、何が入ってこられるか、だれが何を変えられるか |

そばに置いた `public/` は、ブラウザーがそのまま取れるものです。フォルダーのほかのものは送られません。リクエストは、`public/` のファイル、`state.js`、`/wcs-client.js`(ページ側の、このパッケージのスクリプト)の一覧から探されるだけです。

共有の仕事をするのは [`@wcstack/sync`](https://github.com/wcstack/wcstack/tree/main/packages/sync) です。変更を審査し、保存し、それからほかの人に送ります。サーバーがすでにあるなら、そちらだけを使ってください。このパッケージは、サーバーを書かずに済ませたいときのものです。

## 試す

```bash
git clone https://github.com/wcstack/app-server.git && cd app-server
node scripts/wcstack.mjs     # 必要なwcstackのパッケージをビルドする(5.5がnpmに出るまで)
npm ci && npm run build
TODO_HOOK_TOKEN=secret node dist/cli.js dev examples/todo    # http://localhost:3000/
```

- [`examples/todo`](examples/todo): 全員で一つの一覧。夜に片付ける時計と、作業を足すwebhook。
- [`examples/board`](examples/board): サインイン、メンバーと役割のある二つの掲示板、文章ファイルに置くお知らせ、ファイルの共有。
- [`examples/cart`](examples/cart): サインインなし。ブラウザーごとに自分のカートがあり、注文は表に入る。環境変数は要らないが、`COUPON=…` でクーポンが使えるようになる。

## コマンド

```
wcs-app-server dev [dir]     作るとき: 足りない表や列を作る
wcs-app-server start [dir]   使ってもらうとき: 表は変えない
wcs-app-server sql [dir]     表にまだ要るSQLを表示する
```

**表はあなたのものです。** `start` は、表が `server.html` のとおりでなければ止まり、そうするためのSQLを示します。自分で実行するか、マイグレーションに入れてください。列の型、キー、行は、どちらのコマンドも変えません。足りない索引と、表を作ったときに無かった制約は、知らせるだけです。(`<wcs-server-session>` は自分専用のファイルに値を置き、その一つの表は自分で作ります。)

| 環境変数 | 意味 |
|---|---|
| `PORT`、`HOST` | 待ち受ける場所。3000、127.0.0.1 |
| `ORIGINS` | ブラウザーに出る、このサイトの住所(`https://shop.example`)。`HOST` をこのマシンの外に開くなら必須。別の名前へのリクエストは421、別のサイトからの接続やフォームは403になる |
| `RECHECK` | つながっている人を確かめ直す間隔(5000ミリ秒)。サインアウトした人や、掲示板から外れた人の接続を切る |

`GET /wcs-health` は、だれにでも `ok` と答え、終わりかけているときは503を返します。SIGTERMを受けると、始まっている仕事を終えて保存し、ページの接続を切ります。ページは自分でつなぎ直します。

## タグ

どれにも `data-wcs` を書きます(フィルターは使えません)。知らないタグ、属性、パスがあれば、始まりません。

| タグ | つなぐもの | 属性 |
|---|---|---|
| `<wcs-server-access>` | なし | `src`(access.js)、`sign-in`(知らない人を送る先)、`unsaved`(失われてよい共有パス) |
| `<wcs-server-sqlite>` | `rows` | `path` `table` `columns` `key`(`id`) `index`、`room-column` か `shared`、`poll` |
| `<wcs-server-session>` | `value` | `path` `days`(30) `max` `poll` |
| `<wcs-server-file>` | `value` | `path` `type`(`json` / `text`) `readonly` `max` `poll` |
| `<wcs-server-uploads>` | `files` | `path` `url` `accept` `max` `max-files` `max-total` `poll` |
| `<wcs-server-directory>` | `files` | `path` `url` `accept` `max-files` `poll` |
| `<wcs-server-env>` | `value` | `name` `type`(`text` / `number` / `flag`) `default` `public` |
| `<wcs-server-schedule>` | `eventToken.fired` | `every`(ミリ秒)か `at`(`03:00`、サーバーの時刻) |
| `<wcs-server-webhook>` | `eventToken.received` | `url` `token-env` `shape` |

`path` はアプリのフォルダーの中の場所、`url` はサイトの住所です。書き込むのは `data/` の中だけです。

**共有するパスには、保存する場所があるか、無いと書いてあるかのどちらかです。** `$remote.paths` にあって、どのタグも保存せず、`unsaved` にも無いパスがあると、始まりません。最後のページが閉じたときに、その値が消えてしまうからです。

### `<wcs-server-sqlite>`

- 行を一つずつ保存します。そのとき、変更のもとになった行と、今ある行を比べます。その間にほかのプログラムが変えていれば、今の行の上で変更をやり直します。ほかのプログラムが書いたものには、`poll` ミリ秒(500)以内に気づきます。
- `columns="id text not null, title text check(length(title) > 0), done boolean"` の、型より後ろはSQLです。`access.shape` の項目には、それを持てる列が要ります。列に入れると別の値になるものは、保存せずに断ります。
- 部屋のあるアプリでは、`room-column="board"` で部屋ごとの行になり、`shared` でどの部屋も同じ行になります。
- `index="done; done, title"` は、索引が二つです。それぞれ、前に部屋、後ろにキーが付きます。
- 大きな表では、一覧を `$remote.windows` に書き、`shape` で `t.table(…)` を使います。ページは尋ねた行だけを持ち、表の全体が読まれることはありません。

### `<wcs-server-session>`

部屋ごとに(`mode: "single"` ならブラウザーごとに)一つの値を持ち、`days` のあいだだれも来なければ忘れます。カートや、書きかけのフォームのためのものです。注文は表に入れてください。

### `<wcs-server-file>`

値の全体を一つのファイルに置きます。まるごと置き換わるか、まったく変わらないかのどちらかです。`./data/{room}/notice.txt` と書くと部屋ごとのファイルになります。`{room}` は、必ず一つのフォルダーの名前です。`readonly` なら、アプリの中のどこにあってもかまいません。

### `<wcs-server-uploads>` と `<wcs-server-directory>`

`files` は `{ id, name, type, size, at, owner }` の一覧です。uploads では、行の規則がそのままファイルの規則になります。`add` は送ること、`remove` は消すこと、`name` の変更は名前の変更です。ページは `url` にフォームを送り(`<wcs-upload>` か `fetch`)、`url/<id>` で読みます。directory のファイルは、だれかがそこに置いたもので、このタグが書き込むことはありません。

ディスクの上では、サーバーが付けた名前になります。中身の始まりが、名前の示す種類と合わなければ受け取りません。渡すときは、このサイトのページとして動くことはなく、その場に表示されるのは画像だけです。

### `<wcs-server-env>`

値はサーバーのコードのためのものです。共有パスにつなぐと、`public` と書かないかぎり始まりません。鍵やパスワードのタグはありません。必要とするタグが、環境変数の名前を受け取ります(`token-env`)。

### `<wcs-server-schedule>` と `<wcs-server-webhook>`

どちらもイベントを起こし、`state.js` の `$on` が受けます。部屋のあるアプリでは、時計はだれもいない部屋にも順に来ます。webhookには `Bearer` の鍵と、本文の形(access.jsの `receive`)が要ります。送り手に204が返るのは、受けた側が書いたものが保存されてからです。webhookは、部屋のあるアプリではまだ使えません。

## access.js

```js
export default {
  authenticate: async (req) => ({ user: { id: "ann" } }),      // null: 知らない人
  room: (user, params) => params.get("board"),                 // null: 入れない。`room: false`: 部屋なし
  shape: (t) => ({ cards: t.list({ id: t.text(64), title: t.text(200), done: t.flag() }, 500) }),
  write: { "cards.*": { add: true, remove: ({ user, row }) => row.owner === user.id || "ほかの人のものです" } },
  commands: { clearDone: true },
  receive: { posted: (t) => ({ title: t.text(200) }) },        // webhookの本文
  routes: { "/sign-in": async (req, app) => new Response("…") },
};
```

`receive` と `routes` のほかは、[`@wcstack/sync` の `access`](https://github.com/wcstack/wcstack/tree/main/packages/sync#readme) です。規則の無いものは書き換えられません。`routes` はアプリ自身の住所です。何かを変えるリクエストは、このサイトのページからのものだけが届きます。`app.recheck()` は、すべての接続をその場で確かめ直します。

**人を分けるのは部屋です。** 部屋にいる人には、そこで共有しているものがすべて見えます。一人にだけ見せたいものは、その人だけの部屋に置いてください(`mode: "single"` と `authenticate`)。

## サーバーとの境界

ブラウザーとサーバーの間にあるのは、上の規則だけではありません。規則を書き間違えても守られるように作っています。

- 入ってきたものを、そのまま使うことはありません。値は `shape` から項目ごとに新しく作ります。そこに無い名前は、探しても見つかりません。
- リクエストがファイルを指すことはありません。指せるのは一覧にある住所かidだけで、ファイルを知っているのは一覧のほうです。リンクはたどりません。
- 動いているプロセスは、文字列からコードを作ること、`__proto__` に触れること、組み込みのものを変えること、ほかのプロセスを始めること、`data/` の外に書くことができません。それを自分で確かめ、そうなっていなければ始まりません。

| 実行環境 | 守るもの |
|---|---|
| Node.js 22.13以上 | 権限の仕組み。**お勧め** |
| Deno 2 | 権限の仕組み |
| Bun 1.4 | なし。Bunには権限の仕組みが無い。`start` には `CAGE=outside` が要る。`data/` のほかは読み取り専用で、rootでないコンテナーが代わりをする、という宣言になる |

## しないこと

- 一つの `data/` に、サーバーは一つです。入れ替えの間だけ、二つが重なってもかまいません。PostgreSQL、バケット、Cloudflare Workersは、もとになった研究では動いていて、これから入れます。
- 二つのSQLiteファイルにまたがる変更は、順に保存します。後のほうが断れば、先のほうも元に戻します。その間にプロセスが強制的に止められると、先のほうにだけ残ります。
- `state.js` は一つのファイルです。importしたものは、ページに届きません。
- アカウントとパスワードの仕組みはありません。`authenticate` が、あなたの仕組みに尋ねます。
- 送るファイルの `max` は32MBまでです。一度に送るフォームは、16MBか、ファイル一つ分までです。

## 開発

```bash
npm run lint && npm run typecheck && npm run test:coverage
npm run build && RUNTIMES=node,bun,deno npm run test:e2e    # 例を、実際のブラウザーで
```

土台にするwcstackのコミットは `wcstack.json` にあります。[MIT](LICENSE)
