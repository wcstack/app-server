# @wcstack/app-server

4つのファイルで、Webアプリの全体を作ります。ページを [wcstack](https://github.com/wcstack/wcstack) のバインドで書くのと同じように、サーバー側もバインドで書きます。

```html
<!-- server.html: ブラウザーには送られない -->
<wcs-state src="./state.js"></wcs-state>
<wcs-server-access src="./access.js"></wcs-server-access>

<wcs-server-sqlite path="./data/todo.db" table="todo"
  data-wcs="rows: items"></wcs-server-sqlite>
```

これで、状態の `items` は、表 `todo` そのものになります。どこかのページが `items` を変えると表が変わり、開いているすべてのページに出ます。

> **実験版です。** 1.0までは名前が変わることがあります。これからの予定は[ロードマップ](https://github.com/wcstack/app-server/blob/main/docs/roadmap.ja.md)にあります。English: [README.md](README.md)

## 4つのファイル

| ファイル | 読むのは | 書くこと |
|---|---|---|
| `index.html` | サーバーが描き、ブラウザーが続ける | ページ(`data-wcs`) |
| `state.js` | 両方 | 状態。共有するものを `$remote.paths` に書く |
| `server.html` | サーバーだけ | 共有する値をどこに保存するか、ほかに何が起きるか |
| `access.js` | サーバーだけ | だれが入れるか、何が入ってこられるか、だれが何を変えられるか |

そばに置いた `public/` は、ブラウザーがそのまま取れるものです。フォルダーのほかのものは送られません。リクエストは、`public/` のファイル、`state.js`、`/wcs-client.js`(ページ側の、このパッケージのスクリプト)とその部品の一覧から探されるだけです。

共有の仕事をするのは [`@wcstack/sync`](https://github.com/wcstack/wcstack/tree/main/packages/sync) です。変更を審査し、保存し、それからほかの人に送ります。サーバーがすでにあるなら、そちらだけを使ってください。このパッケージは、サーバーを書かずに済ませたいときのものです。

## 始める

Node.js 22.13以降を使います。

```bash
npx @wcstack/app-server new tasks
cd tasks && npm install
npm run dev                  # http://localhost:3000/
```

二つのウィンドウで開くと、片方で足したものがもう片方にも出ます。作業は `data/tasks.db` に入っています。`--like notes` を付けると、[例](#例)の一つから始まります(`todo`、`cart`、`notes`、`board`)。

アプリは、次の4つのファイルです。

```html
<!-- index.html -->
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Tasks</title>
  <script type="module" src="/wcs-client.js"></script>
</head>
<body>
<wcs-state src="./state.js" enable-ssr></wcs-state>
<form data-wcs="onsubmit#prevent: add">
  <input aria-label="New task" data-wcs="value: draft"> <button>Add</button>
</form>
<ul>
  <template data-wcs="for: items">
    <li><label><input type="checkbox" data-wcs="checked: .done"> {{ .title }}</label></li>
  </template>
</ul>
<p role="alert" data-wcs="textContent: sync.error"></p>
</body>
</html>
```

```js
// state.js
export default {
  $remote: { paths: ["items"], status: "sync" },
  $listKeys: { items: "id" },
  items: [],
  draft: "",
  sync: { state: "connecting", error: "" },
  add() {
    this.items = this.items.concat({ id: crypto.randomUUID(), title: this.draft, done: false });
    this.draft = "";
  },
};
```

```html
<!-- server.html -->
<wcs-state src="./state.js"></wcs-state>
<wcs-server-access src="./access.js"></wcs-server-access>
<wcs-server-sqlite path="./data/tasks.db" table="task"
  data-wcs="rows: items"></wcs-server-sqlite>
```

```js
// access.js
export default {
  authenticate: () => ({ user: { id: "guest" } }),   // だれでも、サインインなし
  room: false,                                       // 全員で一つの一覧
  shape: (t) => ({ items: t.list({ id: t.text(64), title: t.text(200), done: t.flag() }, 1000) }),
  write: { "items.*": true },
};
```

## ページと部屋を増やす

4つのファイルは、1ページと一つの状態です。もっと要るアプリでは、ページを `pages/` のフォルダーに、部屋の種類を `rooms/` のフォルダーに、一つずつ置きます。

```
app.js                       だれからのリクエストか、どこでサインインするか、アプリ自身の住所
rooms/board/                 state.js  server.html  access.js
rooms/me/                    同じ3つ
pages/index.html             /
pages/boards/[board]/        index.html: /boards/red、/boards/blue、…
pages/desk/                  index.html  state.js(そのページだけの状態。無くてもよい)
pages/404.html               無い住所に返すページ(無くてもよい)
app.html                     どのページにも共通する外枠(無くてもよい)
public/                      これまでと同じ
```

どの部屋を映すかは、ページの `<wcs-state>` に書きます。

```html
<!-- pages/boards/[board]/index.html -->
<wcs-state src="/rooms/board/state.js" room="{board}" enable-ssr></wcs-state>
```

```js
// app.js
export default {
  authenticate: async (req) => ({ user: { id: "ann" } }),      // すべての部屋とページに効く
  signIn: "/sign-in.html",
  routes: { "/sign-in": async (req, app) => new Response("…") },
};
```

```js
// rooms/board/access.js: 下で説明する access.js から、routes を除いたもの。authenticate は app.js のものを使う
export default {
  room: (user, params) => (mayEnter(user, params.get("room")) ? params.get("room") : null),
  shape: (t) => ({ … }),
  write: { … },
};
```

- **部屋は、種類と名前の組ごとに一つです。** `/boards/red` と `/boards/red/print` は同じ部屋を映し、片方で変えたものは、もう片方にも出ます。
- **部屋に入れるかどうかは、その部屋の `access.js` だけが決めます。** ページ(403)にも、接続にも効きます。`params` に入るのは、ページや接続が求めた `room` だけです。ページの住所の `?` より後ろは入りません。状態からは `sync.search` で読めます。
- 部屋も、ページだけの状態も無いページは、だれにでもそのまま送ります。`mode: "single"` と `room: false` の種類には、`room=` を書きません。`mode: "single"` は利用者ごとの部屋になります(その access.js に `authenticate: false` と書けば、ブラウザーごと)。
- `[board]` は住所の一区切りで、部屋の名前です(英数字と `-`、`_`。64文字まで)。ほかのものは404になります。名前を書いたフォルダーは `[…]` より先に選ばれるので、`pages/boards/new/` があると、`new` という部屋には行けません。
- 部屋のタグが返すものの住所は、部屋の住所の下になります。`url="/files"` なら `/rooms/board/red/files` です。手前の部分(`/rooms/board/red`)は状態の `sync.user.at` にあるので、state.js には `` `${this.sync.user.at}/files` `` と書きます。webhookの `url` は、書いたとおりの住所です。
- `rooms/…/server.html` の `src` は、そのファイルから見た場所です。`path` は、アプリのフォルダーから見た場所です。
- 始まるときに、すべてを調べます。どのページも一度組み立て、無い部屋、だれも読まない `[name]`、同じ住所の二つのページがあれば始まりません。二つの種類の部屋が、同じファイルや同じ表に置くときも始まりません。

[`examples/board`](examples/board) が、この形のアプリです。

### 1ページに、いくつもの部屋

ページの状態の中に場所を決めて(`mount`)、部屋を並べます。部屋の state.js は、書き換えずにそのまま使えます。

```html
<!-- pages/desk/index.html -->
<wcs-state src="./state.js" enable-ssr></wcs-state>                          <!-- ページだけの状態 -->
<wcs-state mount="mine" src="/rooms/me/state.js"></wcs-state>
<wcs-state mount="red" src="/rooms/board/state.js" room="red"></wcs-state>
<wcs-state mount="blue" src="/rooms/board/state.js" room="blue"></wcs-state>

<input data-wcs="value: mine.memo">
<button data-wcs="onclick: red.add">足す</button> 接続: <output data-wcs="textContent: red.sync.state"></output>
<ul><template data-wcs="for: red.cards"><li data-wcs="textContent: .title"></li></template></ul>
```

- **`mount` の無い `<wcs-state>` は、ページに一つです。** それがページの状態です。ページだけの状態(`./state.js`)でも、`json="{}"` でも、部屋でもかまいません。
- **ページだけの状態は、`index.html` の隣の `state.js` です。** 部屋の値を、`this["red.cards"]` のように読めます。だれとも共有しないので、`$remote` は書けません。サーバーが描くときにも読まれるので、秘密は書かないでください。
- **接続は部屋ごとです。** 入れない部屋、切れた部屋があっても、ほかの部屋は動きます。どうなっているかは、部屋ごとの `status` で分かります(`red.sync.state`: `live`、`refused`、`signed-out`、`offline` など)。
- **ページごと断るのは、次のときだけです。** ページの状態そのものである部屋(`mount` の無いもの)に入れないときと、どの部屋にも入れないときです。入れない人に見せてはいけないページなら、中心になる部屋には `mount` を付けないでください。
- サーバーは、それぞれの部屋に値を尋ね、集めてから一度に描きます。Cloudflareでは、部屋(Durable Object)が値を答え、手前のWorkerが描きます。

[`examples/board`](examples/board) の `/desk` が、このページです。

### つながないページ

見るだけのページでは、部屋に `connect="no"` を付けます。描いたときの値がそのまま残り、ほかの人の変更は、読み直すまで出ません。

```html
<!-- pages/boards/[board]/print/index.html -->
<wcs-state src="/rooms/board/state.js" room="{board}" connect="no" enable-ssr></wcs-state>
<h1 data-wcs="textContent: heading"></h1>
<ol><template data-wcs="for: cards"><li data-wcs="textContent: .title"></li></template></ol>
```

- **入れる人は変わりません。** `authenticate` と `room` の検査は、つながるページと同じです。部屋の state.js も、書き換えずに使えます。
- `status` の `state` は `drawn` です。共有するパスに書いても、そのページの中で変わるだけで、どこにも届きません。書くところがあるなら、[`wcs-command` のフォーム](#スクリプトが無くても送れるフォーム)を使ってください。
- 付けられるのは、`/rooms/…` の部屋だけです。1ページに、つながる部屋とつながない部屋を並べることもできます。

**ページが受け取るスクリプトは、使うものだけです。** `start` とCloudflareでは、サーバーがページごとに要る部品を選び、`/wcs-client.js` の住所に書きます。つながる部屋が一つも無いページは、WebSocketも、同期のコードも受け取りません。

| ページ | Brotli | gzip |
|---|---|---|
| つながる部屋が無い | 34KB | 37KB |
| つながる部屋がある | 49KB | 54KB |
| つながる部屋があり、`mount` を使う | 58KB | 64KB |

`$watch`、`$stream`、`$recursion` を使う状態のあるページには、その部品が加わります。ページに自分の `<script>` があると、何を使うか分からないので、接続のほかの部品をすべて送ります。自分のスクリプトからあとで使うものがあれば、状態に `$features: ["temporal"]` と書いても届きます。

## 文書としてのページ

### `<head>` の中のバインド

`<title>` や `<meta>` にも `data-wcs` を書けます。サーバーが値を入れて描くので、検索エンジンや、リンクを貼られたサービスにも届きます。ページが動き出したあとは、状態が変わると `<head>` も変わります。

```html
<title data-wcs="textContent: heading">Board</title>
<meta property="og:title" data-wcs="attr.content: heading">
```

`<head>` では、`{{ }}` と、`for:` や `if:` の一覧と分岐は使えません。`<html>` にも書けません。どれも、始まるときに断ります。

### 共通のレイアウト

`pages/` のあるアプリでは、どのページにも共通する外枠を `app.html` に書き、ページの入る所に `<slot></slot>` を一つ置きます。

```html
<!-- app.html -->
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Boards</title>
  <link rel="stylesheet" href="/style.css">
  <script type="module" src="/wcs-client.js"></script>
</head>
<body>
  <nav><a href="/">Your boards</a></nav>
  <slot></slot>
</body>
</html>
```

```html
<!-- pages/boards/[board]/index.html -->
<title data-wcs="textContent: heading">Board</title>

<wcs-state src="/rooms/board/state.js" room="{board}" enable-ssr></wcs-state>
<h1 data-wcs="textContent: heading"></h1>
```

- **`<body>` の無いページが `app.html` に入ります。** `<body>` のあるページは、それだけで全体であり、そのまま使います。
- ページの初めに並ぶ `<title>`、`<meta>`、`<link>`、`<style>`、`<script>` は `<head>` に入ります。`<title>`、`<base>`、canonical の `<link>`、同じ名前の `<meta>` は、ページのものが `app.html` のものに代わります。
- `app.html` にも `data-wcs` や `<wcs-state mount="…">` を書けます。そのときは、入るページのすべてに、ページの状態(`mount` の無いもの)が要ります。
- `404.html` も入りますが、描かずに送るので、`app.html` に `data-wcs` や `<wcs-state>` があるなら、`<body>` のある全体として書いてください。

### スクリプトが無くても送れるフォーム

ボタンの名前を `wcs-command` にすると、ブラウザーが自分でフォームを送っても、access.js の `commands` が動きます。スクリプトを切っている人にも、読み込みが終わる前に押した人にも効きます。

```html
<form method="post" data-wcs="onsubmit#prevent: add">
  <input name="title" required maxlength="200" data-wcs="value: draft">
  <button name="wcs-command" value="addCard(title)">Add</button>
</form>
<p role="alert" data-wcs="textContent: sync.error"></p>
```

- `value` は、コマンドの名前と、引数にする欄の名前です。引数は、コマンドの `args` の順に並べます。引数が無ければ `value="clearDone"` です。`mount` のある部屋のコマンドは、`red.addCard(title)` と書きます。
- 欄の文字は、`args` に書いた型に合わせて読みます。`t.integer` なら数に、`t.flag` ならチェックの有無に、`t.maybe` なら空を null にします。`{ name, kind }` のように項目のある引数 `card` は、欄を `card.name`、`card.kind` と名付けます。キーが数の行なら、`t.id` ではなく `t.integer` を使ってください。
- **権利は増えません。** `authenticate`、`room`、`allow`、shape の検査は、つながったページから呼ぶときと同じです。フォームから呼べるのは、そのページのフォームに書いてあるコマンドだけです。別のサイトから送られたものは403になります。
- 済んだら、同じ住所へ303で戻します。読み直しても、二度送ることにはなりません。断られたら、理由を `status` の `error`(上の例では `sync.error`)に入れ、書いた文字を `value:` のバインドの先に残して、ページを描き直します(422)。`status` が無ければ、理由だけを返します。
- フォームは自分のページに送るので、`action` は書きません。コマンドの名前や欄の書き間違いがあれば、始まりません。
- スクリプトが動いているときは、`onsubmit#prevent` が受け、ページは読み直されません。書かなければ、いつもブラウザーが送ります。
- ファイルは、この方法では送れません。

### 戻ったときと、次のページ

- **サインインのあるページは、ブラウザーに残しません(`no-store`)。** サインアウトした後に「戻る」を押しても、前の画面は出ません。代わりに、戻るたびに読み直します。だれのものでもないページ(部屋が無いか、部屋がどれも `authenticate: false` の `mode: "single"`)は `private, no-cache` なので、ブラウザーは離れたときの画面のまま戻り、自分でつなぎ直します。
- **ページを移ると、書きかけの文字は消えます。** 残したいものは、`sessionStorage` に置いてください。`$connectedCallback` は、サーバーが描くときにも呼ばれます。

  ```js
  $connectedCallback() {
    if (typeof document !== "undefined") this.draft = sessionStorage.getItem("draft") ?? this.draft;
  },
  keep(event) {                       // <input data-wcs="value: draft; oninput: keep">
    sessionStorage.setItem("draft", event.target.value);
  },
  ```

- ページを移る動きは、CSSに `@view-transition { navigation: auto; }` と書けば付きます。次のページを先に用意させるには、`<script type="speculationrules">{"prerender":[{"where":{"href_matches":"/boards/*"}}]}</script>` と書きます。先に用意されたページは、人が見るまで部屋につながりません。どちらも、できないブラウザーでは普通に移ります。

## 例

```bash
git clone https://github.com/wcstack/app-server.git && cd app-server
npm ci && npm run build
node dist/cli.js dev examples/cart    # http://localhost:3000/
```

- [`examples/todo`](examples/todo): 全員で一つの一覧。夜に片付ける時計と、作業を足すwebhook。環境変数 `TODO_HOOK_TOKEN`(送り手が知っている合言葉)が要る。
- [`examples/board`](examples/board): 4ページのアプリ。署名したクッキーでのサインイン、共通のレイアウト、スクリプトが無くても送れるフォーム、メンバーと役割のある二つの掲示板、本人だけに見える覚え書き、文章ファイルに置くお知らせ、ファイルの共有。`/desk` は、二つの掲示板と覚え書きを1ページに出す。`/boards/red/print` は、つながないページ。環境変数 `SESSION_SECRET`(32文字以上)が要る。
- [`examples/notes`](examples/notes): 自分だけの覚え書き。アカウントを作ってパスワードで入るか、GitHubで入る([サインイン](#サインイン))。環境変数は要らないが、GitHubには `GITHUB_ID` と `GITHUB_SECRET` が要る。Cloudflareでは動かない。
- [`examples/cart`](examples/cart): サインインなし。ブラウザーごとに自分のカートがあり、注文は表に入る。環境変数は要らないが、`COUPON=…` でクーポンが使えるようになる。

## コマンド

```
wcs-app-server new <dir>     新しいアプリのフォルダーを作る。--like notes で、例の一つから
wcs-app-server dev [dir]     作るとき: 足りない表や列を作る。ページの間違いを詳しく言う
wcs-app-server start [dir]   使ってもらうとき: 表は変えない
wcs-app-server sql [dir]     表にまだ要るSQLを表示する
wcs-app-server worker [dir]  Cloudflare Workersのプログラムを作る
```

**表はあなたのものです。** `start` は、表が `server.html` のとおりでなければ止まり、そうするためのSQLを示します。自分で実行するか、マイグレーションに入れてください(PostgreSQLでも、`start` に表を作る権限は要りません)。列の型、キー、行は、どちらのコマンドも変えません。足りない索引と、表を作ったときに無かった制約は、知らせるだけです。(`<wcs-server-session path>` は自分専用のファイルに値を置き、その一つの表は自分で作ります。`database-env` のときは、ほかと同じくあなたの表です。)

| 環境変数 | 意味 |
|---|---|
| `PORT`、`HOST` | 待ち受ける場所。3000、127.0.0.1 |
| `ORIGINS` | ブラウザーに出る、このサイトの住所(`https://shop.example`)。`HOST` をこのマシンの外に開くなら必須。別の名前へのリクエストは421、別のサイトからの接続やフォームは403になる。このマシン以外の `http://` の住所でも動くが、途中のだれでも読み書きできるので、始まるときに警告する |
| `PG_CONNECTIONS` | サーバー1台が一つのPostgreSQLに持つ接続の上限(8)。ほかに、知らせを聞く接続が一つ |
| `RECHECK` | つながっている人を確かめ直す間隔(30000ミリ秒。Cloudflareでは5000)。サインアウトした人や、掲示板から外れた人の接続を切る |

`GET /wcs-health` は、だれにでも `ok` と答え、終わりかけているときは503を返します。SIGTERMを受けると、始まっている仕事を終えて保存し、ページの接続を切ります。ページは自分でつなぎ直します。

## タグ

どれにも `data-wcs` を書きます(フィルターは使えません)。知らないタグ、属性、パスがあれば、始まりません。

| タグ | つなぐもの | 属性 |
|---|---|---|
| `<wcs-server-access>` | なし | `src`(access.js)、`sign-in`(知らない人を送る先)、`unsaved`(失われてよい共有パス)、`instances="one"`([何台ものサーバーで動かす](#何台ものサーバーで動かす))、`rate` と `user-rate`([ページが書ける速さ](#ページが書ける速さ)) |
| `<wcs-server-sqlite>` | `rows` | `path` `table` `columns` `key`(`id`) `index`、`room-column` か `shared`、`poll` |
| `<wcs-server-postgres>` | `rows` | `database-env` `table` `columns` `key`(`id`) `index`、`room-column` か `shared` |
| `<wcs-server-session>` | `value` | `path` `poll` か、`database-env` `table`。`days`(30) `max` |
| `<wcs-server-file>` | `value` | `path` `type`(`json` / `text`) `readonly` `max` `poll` |
| `<wcs-server-uploads>` | `files` | `path` `poll` か、`bucket-env` `database-env` `table`。`url` `accept` `max` `max-files` `max-total` |
| `<wcs-server-directory>` | `files` | `path` `url` `accept` `max-files` `poll` |
| `<wcs-server-env>` | `value` | `name` `type`(`text` / `number` / `flag`) `default` `public` |
| `<wcs-server-schedule>` | `eventToken.fired` | `every`(ミリ秒)か `at`(`03:00`、サーバーの時刻) |
| `<wcs-server-webhook>` | `eventToken.received` | `url` `shape` と、`token-env` か、`signed`(`github` / `stripe`) `secret-env` |

`path` はアプリのフォルダーの中の場所、`url` はサイトの住所です。書き込むのは `data/` の中だけです。

**共有するパスには、保存する場所があるか、無いと書いてあるかのどちらかです。** `$remote.paths` にあって、どのタグも保存せず、`unsaved` にも無いパスがあると、始まりません。最後のページが閉じたときに、その値が消えてしまうからです。

### ページが書ける速さ

部屋の変更は一つずつ順に行うので、休みなく書き続けるページがあると、ほかの人が待たされます。そこで、接続一つにつき毎秒50通(`rate`)、利用者一人につき全部の接続とフォームを合わせて毎秒200通(`user-rate`)までにしています。一度に送れるのは4秒分です。長いものは、16KBごとに一通と数えます。速すぎるものは断らず、順番を待たせます。その間も、ほかの人は先へ進みます。2,000通か8MBを超えて待たせている人は接続を切り、つなぎ直してもらいます。

- `<wcs-server-access rate="20" user-rate="none">`: 数を変える、または限らない。
- `authenticate: () => ({ user: { id: "guest" } })` なら、全員が一人の利用者です。順番は代わる代わる回りますが、毎秒200通を全員で分けることになります。`user-rate` を変えるか、一人ひとりに別の id を付けてください。
- 数えるのはサーバーごと、部屋の種類ごとで、Cloudflareでは部屋ごとです。ファイルの送信、`routes`、エージェントの頼み(`/mcp`)、ページを描くことは数えません。それらはプロキシで制限してください。

### `<wcs-server-sqlite>`

- 行を一つずつ保存します。そのとき、変更のもとになった行と、今ある行を比べます。その間にほかのプログラムが変えていれば、今の行の上で変更をやり直します。ほかのプログラムが書いたものには、`poll` ミリ秒(500)以内に気づきます。
- 列は `access.shape` から作られます。`t.text` と `t.id` は `text`、`t.integer` は `integer`、`t.number` は `real`、`t.flag` は `boolean` になり、`t.maybe` の付かないものは `not null` です。shape の上限は表には入りません。その前に検査しているからです。
- もっと書きたい列だけは、`columns="title text check(length(title) > 0)"` と自分で書けます。型より後ろはSQLです。書かなかった項目の列は、上のとおりに作られます。どのページにも無い列を書けるのは、ほかの列も全部書いたときだけです(書き間違えた名前では始まりません)。列に入れると別の値になるものは、保存せずに断ります。
- 部屋のあるアプリでは、`room-column="board"` で部屋ごとの行になり、`shared` でどの部屋も同じ行になります。
- `index="done; done, title"` は、索引が二つです。それぞれ、前に部屋、後ろにキーが付きます。
- 大きな表では、一覧を `$remote.windows` に書き、`shape` で `t.table(…)` を使います。ページは尋ねた行だけを持ち、表の全体が読まれることはありません。

### `<wcs-server-postgres>`

同じことを、PostgreSQLでします。`database-env` は、住所(`postgres://user:password@host:5432/name?sslmode=verify-full`)の入った環境変数の名前です。住所そのものは `server.html` に書きません。

- 列の型は `text`、`integer`(64ビット)、`real`、`boolean` です。すでにある表なら、`varchar`、`smallint`、`real` の列でもかまいません。
- 表には、`key` と部屋の列だけのキーが要ります。主キーか、nullにならない列の一意索引です。
- 表に `wcs_at bigint GENERATED ALWAYS AS IDENTITY` の列があれば、行は作られた順に並びます(`dev` が作る表にはあります)。なければ、キーの順です。
- トリガーや制約が断ったものは、保存されません。トリガーが途中で書き換えるものも同じです。トリガーがほかの行を変えたときは、読み直します。

ほかのプログラムが表に書いたら、そのことを知らせてもらう必要があります。知らせがないと、ページに出るのは次の変更のときです。トリガーを一つ置けば、どのプログラムの分も知らされます。

```sql
CREATE FUNCTION wcs_tell() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF current_setting('application_name') <> 'wcstack' OR pg_trigger_depth() > 1 THEN PERFORM pg_notify('wcs_state', '- ' || TG_TABLE_NAME); END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER wcs_tell AFTER INSERT OR UPDATE OR DELETE ON orders FOR EACH STATEMENT EXECUTE FUNCTION wcs_tell();
```

### 何台ものサーバーで動かす

`server.html` に `database-env` があれば、同じアプリをロードバランサーの後ろの何台のサーバーでも動かせます。一台が保存したものは、ほかのサーバーにつながっているページにもすぐ届きます。[`examples/cart`](examples/cart) なら、二つのタグをこう変えます。

```html
<wcs-server-session database-env="DATABASE_URL" table="cart_session" data-wcs="value: cart"></wcs-server-session>
<wcs-server-postgres database-env="DATABASE_URL" table="orders" room-column="buyer"
  data-wcs="rows: orders"></wcs-server-postgres>
```

- 一台だけが持つことになるものがあると、始まりません。`data/` の中のもの、`unsaved` のパス、`<wcs-server-schedule>` です。値はデータベースに置き、時計は外の一つ(クラウドのスケジューラーなど)から `<wcs-server-webhook>` を呼んでください。サーバーがいつも一台だけなら、`<wcs-server-access instances="one">` と書けば、どれもPostgreSQLと一緒に使えます。
- `access.js` が自分で持っているものは、この検査では見つかりません。サインインを `Map` に置いているなら、データベースか、`examples/board` のような署名したクッキーに移してください。
- サーバーどうしは `LISTEN` と `NOTIFY` で知らせ合います。PgBouncerなどの接続プールではなく、データベース自身の住所を書いてください。
- データベースにつながらなくなっても、サーバーは動き続けます。その間の変更は断り(`not saved: unavailable`)、つながったら、聞き逃した分を読み直します。
- このパッケージの版を上げるときに古い版と新しい版のサーバーを並べて動かすと、新しいページが、古いサーバーにスクリプトの部品を尋ねることがあります。部品が無ければ、ページは描かれたまま動かず、読み直すと動きます。入れ替えの間は、同じ人を同じサーバーに送るよう、ロードバランサーを設定してください。

### `<wcs-server-session>`

部屋ごとに(`mode: "single"` ならブラウザーごとに)一つの値を持ち、`days` のあいだだれも来なければ忘れます。カートや、書きかけのフォームのためのものです。注文は表に入れてください。

### `<wcs-server-file>`

値の全体を一つのファイルに置きます。まるごと置き換わるか、まったく変わらないかのどちらかです。`./data/{room}/notice.txt` と書くと部屋ごとのファイルになります。`{room}` は、必ず一つのフォルダーの名前です。`readonly` なら、アプリの中のどこにあってもかまいません。

### `<wcs-server-uploads>` と `<wcs-server-directory>`

`files` は `{ id, name, type, size, at, owner }` の一覧です。uploads では、行の規則がそのままファイルの規則になります。`add` は送ること、`remove` は消すこと、`name` の変更は名前の変更です。ページは `url` にフォームを送り(`<wcs-upload>` か `fetch`)、`url/<id>` で読みます。directory のファイルは、だれかがそこに置いたもので、このタグが書き込むことはありません。

ディスクの上では、サーバーが付けた名前になります。中身の始まりが、名前の示す種類と合わなければ受け取りません。渡すときは、このサイトのページとして動くことはなく、その場に表示されるのは画像だけです。

#### ファイルをバケットに置く

何台ものサーバーで動かすアプリでは、一覧をPostgreSQLに、中身をクラウドのストレージに置きます。ページ、`state.js`、`access.js` は変わりません。

```html
<wcs-server-uploads bucket-env="FILES_BUCKET" database-env="DATABASE_URL" table="file" url="/files" accept=".png,.pdf" data-wcs="files: files"></wcs-server-uploads>
```

| ストレージ | `FILES_BUCKET` の値 | 頼むときの身分 |
|---|---|---|
| Amazon S3 | `s3://バケット/接頭辞?region=…` | ECSのタスクの役割か、`AWS_ACCESS_KEY_ID` と `AWS_SECRET_ACCESS_KEY` |
| S3と同じに話すもの(R2、MinIO) | 上に `&endpoint=https://…` を足す | 二つの環境変数 |
| Google Cloud Storage | `gs://バケット/接頭辞` | Cloud Runのサービスアカウント |
| Azure Blob Storage | `https://アカウント.blob.core.windows.net/コンテナー/接頭辞` | マネージドID(どれかは `AZURE_CLIENT_ID`)か、住所に付けたSAS |

- バケットは非公開のままにします。読み書きはすべてサーバーを通り、部屋に入れる人かどうかを毎回確かめます。
- 始まるときに小さなものを書き、読み、消してみます。できなければ始まりません。
- `access.shape` には `owner` を必ず書き、`t.text(…)` か `t.integer()` のどちらかにします。列が持てる型は一つだからです。
- 表は二つです。一覧の表と、`<table>_content` です。中身は、送る前にここに書き留めます。サーバーがいつ落ちても、バケットに残ったものは見つかり、消されます。一覧から消したファイルの中身も、約10分後に消えます。ストレージ側で古い版や消したものを残す設定(バージョニング、論理的な削除)にしていると、そこには残ります。その設定を切るか、期限で消す規則を付けてください。
- `max-files` と `max-total` は、すべてのサーバーを合わせた上限です。数えるのは一覧にあるものです。消したファイルの分は、中身がバケットに残っている間も、すぐに空きます。

### `<wcs-server-env>`

値はサーバーのコードのためのものです。共有パスにつなぐと、`public` と書かないかぎり始まりません。鍵やパスワードのタグはありません。必要とするタグが、環境変数の名前を受け取ります(`token-env`、`secret-env`)。

### `<wcs-server-schedule>` と `<wcs-server-webhook>`

どちらもイベントを起こし、`state.js` の `$on` が受けます。部屋のあるアプリでは、時計はだれもいない部屋にも順に来ます。webhookには、本文の形(access.jsの `receive`)と、送り手を確かめる方法が要ります。送り手に204が返るのは、受けた側が書いたものが保存されてからです。本文は1MiBまでです。webhookは、部屋のあるアプリではまだ使えません。

**時計が動くのは、サーバーが動いている間だけです。** Node.js、Deno、Bunでは、いつ動くはずだったかをどこにも残しません。止まっている間に過ぎた `at` は、あとから実行されません。`every` は始まるたびに数え直すので、その間隔より短く再起動を繰り返すと、一度も動きません。抜けては困る仕事は、まだ済んでいないものを受け取る側で調べるようにするか、外からwebhookで呼んでください(Cloudflareでは、時刻が部屋と一緒に残ります)。

**webhookの送り手を確かめる方法**は、二つのどちらかです。

- `token-env="TODO_HOOK_TOKEN"`: 送り手が `Authorization: Bearer …` を付けます。本文にあってよいのは、形に書いた項目だけです。
- `signed="github"` か `signed="stripe"` と、`secret-env`: サービスが、互いに知っている秘密の値で本文に署名します。

```html
<wcs-server-webhook url="/hooks/github" signed="github" secret-env="GITHUB_HOOK_SECRET" shape="issue"
  data-wcs="eventToken.received: issueCame"></wcs-server-webhook>
```

```js
// access.js: GitHubが送るもののうち、受ける側に届くのはこれだけ
receive: { issue: (t) => ({ action: t.text(40), issue: { id: t.integer(), title: t.text(300) } }) },
```

- こうしたサービスは、要るものよりずっと多くを送り、項目を足すこともあります。形に書いていない項目は除きます。書いてあるのに無い項目や、合わない項目があれば400で断り、どの項目かを答えに書きます。サービス側の配信の一覧で読めます。
- イベントの種類ごとに住所を分け、サービス側でもその種類だけを選んでください。種類が違えば、形も違うからです。GitHubでは `application/json` を選びます。GitHubの `ping` には応えるだけで、受ける側には渡しません。
- 同じものが二度届くことがあります。サービスの付けたid(`evt_…`、`issue.id`)を行のキーにして、もうあるかどうかを確かめてください。Stripeの署名は5分間だけ有効です。GitHubの署名には時刻がありません。
- ほかの署名の方式は、まだ使えません。`routes` では代わりになりません。このサイトのページから来たのではないPOSTは、403になるからです。

## access.js

```js
export default {
  authenticate: async (req) => ({ user: { id: "ann" } }),      // null: 知らない人
  room: (user, params) => params.get("board"),                 // null: 入れない。`room: false`: 部屋なし
  shape: (t) => ({ cards: t.list({ id: t.text(64), title: t.text(200), done: t.flag() }, 500) }),
  write: { "cards.*": { add: true, remove: ({ user, row }) => row.owner === user.id || "ほかの人のものです" } },
  commands: { clearDone: true },
  receive: { posted: (t) => ({ title: t.text(200) }) },        // webhookの本文
  mcp: { about: "…", read: { cards: "カード" } },               // エージェントが使えるもの
  routes: { "/sign-in": async (req, app) => new Response("…") },
};
```

`receive` と `mcp` と `routes` のほかは、[`@wcstack/sync` の `access`](https://github.com/wcstack/wcstack/tree/main/packages/sync#readme) です。規則の無いものは書き換えられません。`routes` はアプリ自身の住所です。何かを変えるリクエストは、このサイトのページからのものだけが届きます。`app.recheck()` は、すべての接続をその場で確かめ直します。

**サインアウトさせたとき、だれかを部屋から外したときは、`app.recheck()` を呼んでください。** 呼ばなければ、つながったままのページが切れるのは、次に確かめ直すとき(`RECHECK`)で、遅ければその1.5倍かかります。確かめ直すときの `authenticate` は、同じブラウザーの接続をまとめて一度だけ呼びます。app.js の `authenticate` は、どの部屋のことかを知らされません。1枚のページを描くときも、部屋がいくつあっても一度だけです。

**人を分けるのは部屋です。** 部屋にいる人には、そこで共有しているものがすべて見えます。一人にだけ見せたいものは、その人だけの部屋に置いてください(`mode: "single"` と `authenticate`)。

### サインイン

アカウントの仕組みは、このパッケージにはありません。`authenticate` と `routes` に書きます。手本が二つあり、どちらも写して使えます。

| | [`examples/notes`](examples/notes) | [`examples/board`](examples/board) |
|---|---|---|
| 確かめ方 | パスワード(scrypt)か、GitHub(OAuth 2とPKCE) | なし(名前を選ぶだけ。あなたの確かめ方に代える) |
| だれが入っているか | サーバーのファイルに置く。クッキーは合言葉だけ | 署名したクッキーに書く |
| サインアウト | その場で終わる。全部の端末からもできる | 期限までは、写し取られたクッキーが使える |
| 動く所 | 1台のサーバー。何台もなら、`accounts.js` の三つの表をPostgreSQLに移す | 何台のサーバーでも、Cloudflareでも |

`examples/notes` が守っていること:

- パスワードもセッションの合言葉も、そのままでは置きません。間違いが続いた名前は待たせ、大勢が同時に来ても、確かめる計算は二つずつです。
- GitHubの人は、GitHubの変わらない番号で見分けます。同じ名前やメールアドレスのアカウントがあっても、その人とはみなしません。
- GitHubから戻ってきたリクエストは、このブラウザーが頼んだものだけを受けます。

自分で足すもの: メールアドレスの確認、パスワードの変更と忘れたとき(変えたら `endAll` を呼ぶ)、漏れたパスワードとの照合、接続元ごとの回数の制限(プロキシで)、二つ目の確かめ方。

## エージェントから使う(MCP)

access.js に `mcp` を書くと、アプリは `/mcp` で [MCP](https://modelcontextprotocol.io) のサーバーにもなります。Claudeなどのエージェントが、ページで共有しているものを読み、コマンドを呼べます。

```js
  commands: {
    addCard: {
      args: (t) => [t.text(200)],
      returns: (t) => t.text(64),
      allow: true,
      run(state, { user, args: [title], refuse }) { /* … */ },
    },
    clearDone: { allow: ({ user }) => !user.agent || "エージェントにはできません。人に頼んでください", run(state) { /* … */ } },
  },
  mcp: {
    name: "board",
    about: "チームで使うカードの掲示板。",
    read: { cards: "カード(done: 済んだもの)" },                                       // 共有パス: それが何か
    commands: {
      addCard: { about: "カードを足し、そのidを返す", args: ["title"] },                 // 引数の一つひとつに名前
      clearDone: { about: "済んだカードをすべて消す", effect: "destroys" },
    },
  },
```

- **権利が増えることはありません。** エージェントも、`authenticate` が知っている人として来て、`room` で部屋に入り、`allow` にページと同じ言葉で断られます。変えたものは、ほかの変更と同じように保存され、ページに出ます。
- **だれなのか**は、リクエストのたびに `Authorization: Bearer <鍵>` で伝わり、あなたの `authenticate` が調べます。答えに自分で印を付ければ(`{ user: { id: "ann", agent: true } }`)、規則の中で、エージェントと、その持ち主の人を見分けられます。`examples/board` は、`AGENT_TOKENS='{"<鍵>":"ann"}'` でそうしています。鍵はパスワードと同じに扱ってください。長く、無作為で、エージェントごとに一つ、すぐに取り消せるものにします。
- 名前を挙げていないものは、エージェントには見えません。エージェントがアプリについて知るのは、`about` と、それぞれの名前に添えた言葉だけです。項目の意味や単位も書いてください。
- `effect` は、`"reads"` なら何も変えない、`"destroys"` なら元に戻せないものを消す、という意味です。エージェントはこれを見て、先に持ち主に尋ねるかを決めます。目安であり、何かを防ぐものではありません。防ぐのは `allow` です。
- `read` が渡すのは、共有パスの全体です。状態が計算するもの(getter)や、表(`$remote.windows`)の行は、`returns` と `effect: "reads"` を書いたコマンドで返してください。
- 部屋のあるアプリでは、住所で部屋を選びます(`/mcp?board=red`)。`rooms/` のあるアプリでは、種類と名前を書きます(`/mcp?kind=board&room=red`)。`mcp` は、エージェントに使わせる種類ごとに、その access.js に書きます。`mode: "single"` では `authenticate` が要ります。エージェントはクッキーを持たないからです。
- 話せるのは、2026-07-28 の版と、2025-03-26 から 2025-11-25 までの版です。あるのはツールだけです。

```bash
export SESSION_SECRET=$(openssl rand -hex 32)
AGENT_TOKENS='{"k-123":"ann"}' node dist/cli.js dev examples/board
claude mcp add --transport http board "http://localhost:3000/mcp?kind=board&room=red" --header "Authorization: Bearer k-123"
```

**エージェントは、ほかの人が書いたものも読みます。** 「全部消して」と書かれたカードは、人にはただの文ですが、エージェントには命令に見えるかもしれません。そういう文にさせてもよいことだけを、許してください。**OAuthでのサインインは、まだありません。** MCPサーバーにつなぐサービスには、それを求めるものが多くあります。いま使えるのは、自分でヘッダーを付けられるエージェントです。

## 型

行の形を書くのは、access.js の `shape` の一か所だけです。表の列はそこから作られ、ページの側の型もそこから取り出せます。型はコメントに書くので、ブラウザは access.js を読まず、ビルドも要りません。

```js
// (access.js)
/** @satisfies {import("@wcstack/app-server").AppAccess} */
const access = {
  shape: (t) => ({ items: t.list({ id: t.text(64), title: t.text(200), done: t.flag() }, 1000) }),
  // …
};
export default access;
```

```js
// (state.js)
/** @typedef {import("@wcstack/app-server").Data<typeof import("./access.js").default.shape>} Shared */
/** @type {typeof import("@wcstack/app-server").defineState} */
const defineState = (state) => state;

export default defineState({
  items: /** @type {Shared["items"]} */ ([]),
  rename() {
    this["items.*.title"] = this.draft;
  },
  draft: "",
  // …
});
```

```bash
npm install -D typescript@5 @types/node @wcstack/typescript @wcstack/lint
npx tsc --noEmit --allowJs --checkJs --strict --noImplicitAny false --skipLibCheck --module nodenext --target esnext state.js access.js
npx wcs-schema emit state.js && npx wcs-validate --strict index.html
```

- `title` の書き間違いは、state.js では `tsc` が、index.html では `wcs-validate` が見つけます。`wcs-validate` が使う `wcstack.manifest.json` は、`wcs-schema` が書きます。shape を変えたら作り直してください(`wcs-schema check` が教えます)。`@wcstack/typescript`と`@wcstack/lint`は5.7以降が要ります。`pages/`のあるアプリでは、サイトの場所も渡します: `npx wcs-validate --strict --root=. pages/index.html`。
- `@satisfies` は `const` の前に書きます。`export default {` の前に書くと、TypeScriptは何も言わずに読み飛ばし、`Data` の型が分からなくなります。
- `defineState` は、渡されたものを返すだけの関数です。その型が、`this` に型を付けます。state のキー、`$getAll` など、`this["items.*.title"]` のような角かっこの中のパスが対象です。state.js は何も import できないので、関数はファイルに書き、型だけをパッケージから借ります。`wcs-schema` と `wcs-validate` がこの名前を探すので、名前は変えないでください。
- getter の中の `this` は、戻り値の型を書くと検査されます(`/** @returns {number} */`)。
- 角かっこの中のパスの書き間違いは、`wcs-validate` が見つけます。`--noImplicitAny false` を外すと `tsc` も見つけますが、すべての引数に型を書く必要が出ます。
- [`examples/`](examples) は、この書き方です。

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
| Cloudflare Workers | 実行環境そのもの。ディスクも、ほかのプロセスも無い |

## Cloudflare Workers

```bash
npx wcs-app-server worker .          # ./worker を作る
cd worker && npx wrangler dev        # http://localhost:8787/ すべてこのマシンの上で動く
npx wrangler deploy                  # 先に、サイトの住所を wrangler.jsonc の ORIGINS に書く
```

どの種類の部屋も、一つひとつが、自分のSQLiteを持つ[Durable Object](https://developers.cloudflare.com/durable-objects/)になります。部屋のないアプリでは、それが一つだけです。手前のWorkerは、だれなのかと、どの部屋に入れるのかを確かめ、リクエストをそのまま渡します。部屋は自分でもう一度確かめ、だれが来たかについて、ほかの言うことを信じません。

`worker/index.js` と `worker/public/` は、毎回作り直します。`wrangler.jsonc` と `.dev.vars` は最初に一度だけ作り、あとはあなたのものです。秘密の値は `wrangler secret put` で入れます。`RECHECK` もここの変数です。

**部屋は休止します。** 30秒間(`QUIET`、ミリ秒)だれも何も言わず、動いているコマンドもないときです。ページはつながったままで、何も変わりません。`unsaved` のパスがある部屋は、人がいる間は休止しません。その間は料金がかかるので、残せるものは残してください。残すものが何もない部屋は消えます。

| もの | Cloudflareでは |
|---|---|
| `<wcs-server-sqlite>`、`<wcs-server-session path>` | 部屋のデータベースに置く。部屋はアプリが動いている間にできるので、足りない表と列は自動で作る。すでにあるものは変えない。`shared` は使えない |
| `<wcs-server-file>` | 部屋のデータベースの行になる。`readonly` のファイルは、プログラムと一緒に送る |
| `<wcs-server-uploads>` | `bucket-env` はR2のバインディングの名前。`database-env` と `table` は書かない。ファイル一つは12MBまで |
| `<wcs-server-schedule>` | `at` はUTC。休止している部屋も起こす。足した時計や変えた時計は、その部屋に次に人が来たときから動く |
| `<wcs-server-env>`、`<wcs-server-webhook>` | ほかと同じ |
| `<wcs-server-postgres>`、`<wcs-server-directory>` | 使えない |

- **サインインしている人を、`access.js` の変数に覚えておくことはできません。** Workerと部屋は、メモリーを共有しないからです。署名したクッキーを使うか、ほかのサービスに尋ねてください(`examples/board` がそのクッキーの例です)。署名したクッキーは、サインアウトした後も期限までは有効です。すぐに終わらせたいなら、全部が尋ねる場所が要ります。`mode: "single"` は、そのままで動きます。
- `routes` はWorkerで動きます。そこから `app.recheck()` を呼んでも、部屋には届きません。サインアウトした人の接続は、`RECHECK` の間隔のうちに切れます。
- `wrangler dev`(Cloudflareの実行環境を手元で動かすもの)で確かめました。実際のCloudflareには、まだ置いていません。

## しないこと

- **4つのファイルのアプリに、2枚目のページはありません。** そのアプリのページは `/` の一枚で、`?` より後ろは、ページにも、`room` にも、サーバーが描くときにも届きます(`/?board=home`)。
- **ページ、`state.js`、`public/` のファイルは圧縮しません。** 圧縮するプロキシかCDNを前に置いてください。`/wcs-client.js` とその部品(`/wcs-client/…`)は圧縮して届けます。`index.html` が頼む住所には `start` が中身の印(`?v=…`)を付け、部品の名前にも印があるので、ブラウザーは版が変わるまで尋ね直しません。Cloudflare Workersでは `/wcs-client.js` に印は付かず、圧縮は手前のCloudflareがします。
- **`mode: "single"` のメモリーを制限しません。** 何かを変えた訪問者は、それぞれ自分の状態をメモリーに持ちます。`examples/cart` では一人あたり約100KBで、いなくなってから30分残ります。同時に1万人分までなので、最大で約1GBを見込んでください。どちらの数も、まだ設定では変えられません。
- 一つの `data/` に、サーバーは一つです。入れ替えの間だけ、二つが重なってもかまいません。
- PostgreSQLとバケットは、一台のマシンの上で試しただけです。バケットは、三つのストレージと同じに話すプログラムで確かめました。クラウドではまだ試していません。
- ファイルは、読むときもサーバーを通ります。大きな動画には向きません。
- 一つのデータベースの表にまたがる変更は、一つのトランザクションで保存します。ほかの表を参照する表(`references`)は、`server.html` でその表より後に書いてください。別のデータベースやファイルにまたがる変更は、順に保存します。後のほうが断れば、先のほうも元に戻します。その間にプロセスが強制的に止められると、先のほうにだけ残ります。
- `state.js` は一つのファイルです。importしたものは、ページに届きません。
- アカウントとパスワードの仕組みはありません。`authenticate` が、あなたの仕組みに尋ねます。[手本](#サインイン)があります。
- 送るファイルの `max` は32MBまでです。一度に送るフォームは、16MBか、ファイル一つ分までです。

## 開発

```bash
npm run lint && npm run typecheck && npm run test:coverage
npm run build && RUNTIMES=node,bun,deno npm run test:e2e    # 例を、実際のブラウザーで
npm run test:package        # npmに出る形にして空のフォルダーに入れ、「始める」の4つのファイルを動かす
```

試験のしかたと、週1回の実行ですることは、[docs/testing.ja.md](https://github.com/wcstack/app-server/blob/main/docs/testing.ja.md) にあります。

`WRANGLER=…`(`wrangler` のパス)があると、Workersとしても動かします。

`DATABASE_URL=postgres://…` があると、PostgreSQLのテストも動きます。どのテストも自分のスキーマを作り、終わったら消します。`S3_AT`、`GCS_AT`、`AZURE_AT` は、[versitygw](https://github.com/versity/versitygw)、[fake-gcs-server](https://github.com/fsouza/fake-gcs-server)、[Azurite](https://github.com/Azure/Azurite) が待っている場所です。始め方は `.github/workflows/ci.yml` にあります。

三つの `@wcstack/` の依存は、同じ一つの版に固定しています。`dist/client.js` にその版が入っているからです。wcstackの新しい版は、三つを一度に変えて、このパッケージの新しい版として出します。

出すときは、package.jsonの `version` とCHANGELOG.mdを書き、mainでワークフロー `Release` を実行します。CIのすべてを通してから公開し、タグを付けます。

[MIT](LICENSE)
