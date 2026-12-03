# cc-mods

Claude Code の Mod（hooks モジュールのプラグイン）を集めたマーケットプレイスです。

## 収録している Mod

| Mod | できること | 開き方 |
| --- | --- | --- |
| `peek` | 会話に出てきたファイルの絶対パスを拾って候補に並べ、選んだファイルの中身を横のパネルに表示する。`.md` は Markdown として、それ以外は行番号付きのコードとして表示する | `/peek` |
| `usage-panel` | プロンプトの上に、モデル・リポジトリとブランチ・コンテキストの使用量・利用枠・経過時間・費用を表示する。パネルにはコンテキストの内訳を出し、使用量が 80% と 90% を超えたら通知する | `/usage-panel` |

`usage-panel` は Nerd Font のアイコンを使います。端末のフォントが Nerd Font でないと、アイコンが四角で表示されます。

## インストール

Claude Code の端末のセッションで、入れたい Mod ごとに次の 1 行を実行します。

```
/plugin install peek --marketplace B16B1RD/cc-mods
/plugin install usage-panel --marketplace B16B1RD/cc-mods
```

初回は `Add marketplace?` と聞かれるので `y` で答え、続けてインストールする範囲（スコープ）を選びます。ユーザーのスコープを選ぶと、それ以降に起動するすべてのセッションで動きます。

シェルからは次のように入れます。

```sh
claude plugin install peek --marketplace B16B1RD/cc-mods
```

デスクトップアプリでは `/plugin` が使えないので、プロンプト欄の横の + から Plugins を開き、Add marketplace に `B16B1RD/cc-mods` を入れてから、Add plugin で入れたい Mod を選びます。

## 構成

```
.claude-plugin/marketplace.json   収録する Mod の一覧
plugins/<Mod の名前>/
  .claude-plugin/plugin.json      Mod の名前・バージョン・説明
  hooks/hooks.json                読み込む hooks モジュール
  hooks/register.tsx              Mod の本体
  hooks/*.test.ts(x)              テスト
  types/index.d.ts                $.state の型の宣言
```

## Mod を追加する

1. `plugins/<Mod の名前>/` に Mod のフォルダを置きます。フォルダ名は `plugin.json` の `name` と同じにします。
2. `.claude-plugin/marketplace.json` の `plugins` に `{ "name": "<Mod の名前>", "source": "./plugins/<Mod の名前>" }` を足します。
3. 次のコマンドで確かめます。

   ```sh
   claude plugin validate .
   claude plugin validate plugins/<Mod の名前>
   claude plugin test plugins/<Mod の名前>
   ```

4. 上の「収録している Mod」の表とインストールの行を足します。

開発中の Mod は `claude --plugin-dir plugins/<Mod の名前>` で起動すると、そのフォルダから読み込まれます。
