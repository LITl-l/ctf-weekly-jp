# ctf-weekly-jp

CTFtime の今週のCTFを **毎週** Discord に日本語で通知する Bot です。
各イベントに **AI による要約・ジャンル推定・初心者向け度の判定** が付きます。

Cloudflare Workers の無料枠のみで動作します（サーバー常時起動は不要）。

## 通知イメージ

```
## 📢 今週のCTF（8月19日〜8月26日）— 全 6件
うち初心者向け 1件 🟢
難易度はAIによる推定です。参加前に必ず公式情報をご確認ください。

🟢 BrunnerCTF 2026
  📅 開催期間（JST）: 8月21日(金) 21:00 〜 8月23日(日) 21:00（2日）
  🎯 形式: Jeopardy（問題解答形式） / オンライン
  🔑 参加条件: 誰でも参加可
  ⚖️ weight: 24.66
  🧩 予想ジャンル: web / crypto / rev
  🟢 初心者向け（AI推定）: 公式説明に入門者歓迎と明記されています。
```

## 仕組み

```
Cron (毎週月曜 09:00 JST)  ─┐
/ctf next（スラッシュコマンド）─┴─► CTFtime取得 → 絞り込み → AI要約 → 埋め込み生成 → Discord投稿
```

Cloudflare Workers は常時接続（Gateway）を維持できないため、Discord Bot は
**HTTP Interactions 方式**で実装しています。Cron Trigger と同じ Worker に同居します。

## セットアップ

### 1. Discord Webhook を作る

通知したいチャンネル → 「連携サービス」→「ウェブフックを作成」→ URL をコピー。

### 2. AI プロバイダを選ぶ

OpenAI 互換 API なら何でも使えます。無料枠のあるもの:

| プロバイダ | `AI_BASE_URL` | `AI_MODEL` の例 | 無料枠 |
|---|---|---|---|
| Google Gemini（既定） | `https://generativelanguage.googleapis.com/v1beta/openai/` | `gemini-3.5-flash-lite` | 無料枠あり |
| Mistral | `https://api.mistral.ai/v1` | `mistral-small-latest` | Experiment ティア（毎月更新） |
| NVIDIA NIM | `https://integrate.api.nvidia.com/v1` | `meta/llama-3.3-70b-instruct` | 初回1,000クレジット・40 RPM |
| Groq | `https://api.groq.com/openai/v1` | `llama-3.3-70b-versatile` | 無料枠あり |
| ローカル llama.cpp | `http://localhost:8080/v1` | 任意 | 完全無料 |

> **Gemini を使う場合は、思考レベルが `minimal` のモデルを選んでください。**
> `src/ai.ts` は `max_tokens: 700` を固定で送信しますが、Gemini ではこの上限が
> **思考トークンと出力トークンの合計**に適用されます。思考レベルが `medium` 以上で
> それを無効化できないモデル（`gemini-3.8-flash` など）は 700 トークンを思考だけで
> 使い切り、出力が空のまま `finish_reason: "incomplete"` を返します。結果として
> 全イベントが恒久的にルールベース判定にフォールバックします。
>
> また `gemini-flash-lite-latest` のようなエイリアスではなく、
> `gemini-3.5-flash-lite` のように**バージョンを固定**してください。エイリアスは
> 思考既定値の異なるモデルに差し替わることがあり、こちらの設定を何も変えていないのに
> 上記の状態に陥ります。詳細は
> [ADR-0006](docs/adr/0006-gemini-flash-lite-as-default-ai-provider.md) に記録しています。

APIキーを設定しない場合も動作します。その場合 AI 要約は行われず、
weight からのルールベース判定にフォールバックします（その旨が埋め込みに明記されます）。

### 3. Cloudflare にデプロイ

デプロイには Cloudflare の [`cf` CLI](https://developers.cloudflare.com/cf/) を使います。
設定は `cloudflare.config.ts` にあり、`wrangler.toml` はありません。
`cf` はこの Worker のビルドを Wrangler に委ねるため、`wrangler` は devDependency として残っています
（`cf` からの委譲には Wrangler 4.163.0 以上が必要）。

```bash
npm ci

# Cloudflare にログイン（Wrangler のログインとは別に必要）
npm run cf -- auth login

# 初回デプロイ。DISCORD_WEBHOOK_URL と DISCORD_PUBLIC_KEY は必須シークレットとして
# 宣言してあるため、まだ存在しない Worker には --secrets-file で一緒に渡す必要がある
npm run deploy -- --secrets-file <リポジトリ外のファイル>

# AI_API_KEY（任意）や、以後のシークレット差し替え
npm run cf -- workers secrets update AI_API_KEY --worker ctf-weekly-jp
```

> KV 名前空間は自分で作る必要がありません。`cloudflare.config.ts` の `CONFIG` には id を
> 書かず、初回デプロイで自動作成され、2回目以降はデプロイ済み Worker に紐づいている
> 名前空間がそのまま使われます（[ADR-0009](docs/adr/0009-kv-namespace-without-id.md)）。
> Worker を削除してからデプロイし直すと、空の名前空間が新しく作られる点だけ注意してください。

> `DISCORD_APP_ID` は Worker のシークレットとしては**不要**です。`src/` のどこからも
> 読んでいません。コマンド登録スクリプトがローカルの環境変数として使うだけなので、
> 手順4で `DISCORD_APP_ID=... npm run register` の形で渡してください。

> `npx` を使わないのは意図的です。`npx` はローカルに無いパッケージをレジストリから
> 取得して実行するため、CI やセットアップ手順に混ぜるとサプライチェーン上の穴になります。
> `npm run cf` は `package-lock.json` で固定された `node_modules/.bin` の版だけを
> 実行し、レジストリを参照しません。どうしても直接実行したい場合は
> `npm exec --no -- cf ...`（未インストールなら取得せず失敗する）を使ってください。

ログは `npm run cf -- observability tail --worker ctf-weekly-jp` で流せます
（`cloudflare.config.ts` で Workers Logs を有効にしてあります）。

### 4. スラッシュコマンドを登録し、アプリをサーバーに導入する

```bash
DISCORD_APP_ID=... DISCORD_BOT_TOKEN=... npm run register
# 開発中は DISCORD_GUILD_ID=... も指定すると即時反映されます
```

Discord Developer Portal →「Interactions Endpoint URL」に
`https://ctf-weekly-jp.<your-subdomain>.workers.dev/interactions` を設定します。

最後に**アプリを対象サーバーに導入します**。コマンドを登録しただけでは、
アプリが導入されていないサーバーにはコマンドが現れません。Developer Portal の
「Installation」（または「OAuth2」の URL Generator）で導入 URL を生成して開き、
対象サーバーを選んで承認してください。

必要なスコープは **`applications.commands` のみ**です。本Botは HTTP Interactions
方式（[ADR-0001](docs/adr/0001-cloudflare-workers-http-interactions.md)）で動作し
Gateway に接続しないため、`bot` スコープは要りません。

## コマンド

| コマンド | 説明 |
|---|---|
| `/ctf next` | 今週のCTF一覧をその場で表示 |
| `/ctf config show` | 現在の絞り込み条件を表示 |
| `/ctf config set <key> <value>` | 条件を変更（KVに保存） |
| `/ctf config reset` | 初期値に戻す |
| `/ctf links show [category] [share]` | CTFで使う便利サイトの一覧を表示（既定は自分だけに表示。`share:True` でチャンネルに投稿） |
| `/ctf links add <category> <name> <url> [note]` | サイトを追加（**サーバー管理権限が必要**、KVに保存） |
| `/ctf links remove <category> <name>` | サイトを削除（**サーバー管理権限が必要**） |
| `/ctf links reset` | Discordからの追加・削除を取り消し、初期一覧に戻す（**サーバー管理権限が必要**） |

### 便利サイト一覧の編集

初期一覧は `src/links.ts` の `LINK_CATEGORIES` にあります。サーバー管理（または管理者）権限を持つ
メンバーは `/ctf links add` / `remove` で Discord から直接サイトを足し引きでき、その結果は設定と同じ
KV（キー `links`）に保存されます。一度でも編集したカテゴリは KV の内容が使われ、触っていない
カテゴリは `src/links.ts` の初期値のままです。`/ctf links reset` で KV の編集を消すと初期一覧に戻ります。

カテゴリの追加・改名だけはコードの変更が必要です。`LINK_CATEGORIES` を直してデプロイし、
選択肢を更新するため `npm run register` も再実行してください。Discord の文字数上限を超える
初期一覧は `npm test` が、超える追加は `/ctf links add` がエラーで知らせます。

### 設定できる項目

| キー | 既定値 | 説明 |
|---|---|---|
| `days` | `7` | 何日先までのCTFを対象にするか |
| `online_only` | `true` | オンライン開催のみに絞る |
| `include_restricted` | `false` | 予選通過者限定などの制限付きも含める |
| `weight_min` | `0` | 最小 weight（**未評価イベントは常に表示**） |
| `max_events` | `15` | 1回の通知の最大件数 |

## 難易度推定について

難易度は **AI による推定** であり、公式のものではありません。判定は次を根拠にしています:

- CTFtime の `weight`（イベント格付け）
- 開催形式・参加制限・開催時間・登録チーム数
- 主催者による公式説明文

**`weight: 0` は「簡単」ではなく「未評価」を意味します。**
新規開催のCTFは必ず 0 から始まるため、これを低難易度と誤読すると
初心者に上級者向けイベントを勧めてしまいます。本Botは 0 を必ず
`⚪ 未評価` として扱い、説明文に明確な初心者向け記述がない限り
`初心者向け` とは判定しません。

## 開発

グローバルな Node は前提にしていません。すべて nix 経由で実行します。

```bash
nix shell nixpkgs#nodejs_26 --command npm ci
nix shell nixpkgs#nodejs_26 --command npm test        # 135 tests
nix shell nixpkgs#nodejs_26 --command npm run typecheck
nix shell nixpkgs#nodejs_26 --command npm run dryrun  # 実際の CTFtime を叩いて結果を標準出力に表示（Discordには投稿しない）

# 環境変数は nix shell の前に置けばそのまま渡ります
AI_API_KEY=xxx nix shell nixpkgs#nodejs_26 --command npm run dryrun   # AI要約つきで確認
MAX_EVENTS=1 nix shell nixpkgs#nodejs_26 --command npm run dryrun     # 遅いローカルモデル用に1件だけ
```

> `flake.nix` には `nix develop` も用意してありますが、**このリポジトリでは現状
> そのままでは動作しません**。スクリプトから回す場合も含め、上記の
> `nix shell nixpkgs#nodejs_26 --command` を使ってください。

AI 呼び出しが失敗したときは、`npm run dryrun` の出力末尾に `ai failures:` 行が出ます。
HTTP ステータスとプロバイダの応答本文（200文字まで）が種類ごとに集計されるので、
引退したモデル（404）・鍵の不備（400）・レート制限（429）を見分けられます。

## 設計判断の記録

なぜこの形なのかは `docs/adr/` に残しています。

| ADR | 内容 |
|---|---|
| [0001](docs/adr/0001-cloudflare-workers-http-interactions.md) | Cloudflare Workers + HTTP Interactions で動かす |
| [0002](docs/adr/0002-openai-compatible-ai-provider.md) | AI プロバイダはベンダーではなく OpenAI 互換 URL として扱う |
| [0003](docs/adr/0003-ctftime-weight-zero-is-unrated.md) | `weight: 0` は未評価であり、初心者向けとは判定しない |
| [0004](docs/adr/0004-errors-as-values-zero-runtime-dependencies.md) | エラーは値、データは不変、実行時依存ゼロ |
| [0005](docs/adr/0005-defer-multi-guild-and-richer-persistence.md) | 複数サーバー対応は延期（再検討の条件つき） |
| [0006](docs/adr/0006-gemini-flash-lite-as-default-ai-provider.md) | 既定プロバイダは Gemini、モデルは思考予算の都合でバージョン固定 |
| [0007](docs/adr/0007-deploy-with-cf-cli.md) | デプロイは Wrangler ではなく `cf` CLI で行う |

## 設計上の注意点

- **CTFtime は User-Agent が無いと 403 を返します。** `CTFTIME_USER_AGENT` は必須です。
- **Discord の Interaction は3秒以内に応答が必要です。** `/ctf next` は
  即座に deferred 応答を返し、実処理は `waitUntil` で継続してから元メッセージを編集します。
- **通知が無いこと自体を通知します。** 該当0件・CTFtime障害・AI障害のいずれの場合も
  必ず何かを投稿します。沈黙は「壊れている」と区別がつかないためです。
- **AI が落ちてもイベントは落としません。** 個別の失敗は weight ベースの
  自動判定にフォールバックし、その旨をフッターに明記します。
- **エラーは例外ではなく値です。** 失敗しうる関数は `Result<T, E>` を返し、
  `try/catch` は `fetch` などのプラットフォーム API を包む境界にだけ置きます。
  実行時依存はゼロで、`Result` も外部ライブラリではなく自前の40行です。

## ライセンス

MIT
