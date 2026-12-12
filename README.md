# Markdowner

Markdownを表示・編集・保存できるアプリです。HTMLのWebアプリと、同じ画面をWebViewで動かすAndroidアプリがあります。すべてのライブラリを同梱しているため、オフラインで動きます。

## 機能

- **表示**: GFM(テーブル、チェックリスト、取り消し線)、脚注、LaTeX数式(KaTeX)、Mermaid図、コードのシンタックスハイライト
- **編集**: 記号の直接入力と、ツールバーからの入力の両方に対応
  - 文字を選択してボタンを押すと、その部分に見出し・太字などを適用します。もう一度押すと解除します
  - 選択していないときは、入力用の仮の文字を挿入します
  - 表はダイアログで作成します。表の中にカーソルを置いて開くと、その表を編集できます。タブ区切りやカンマ区切りの文字を選択して開くと、表に変換します
  - 数式はダイアログでプレビューしながら入力できます
  - リストと引用はEnterで続きを入力できます
- **保存**: 新規保存と上書き保存。Shift_JISのファイルも開けます(保存時はUTF-8)。改行コードは元のファイルに合わせます
- **設定**: 拡大率(50〜300%)、テーマ(端末に合わせる/ライト/ダーク)、シンタックスハイライト(オン/オフ、配色)
- **保持**: 設定、編集中の文書、カーソル位置は、アプリを閉じても残ります

### ショートカット(PC)

| 操作 | キー |
| :--- | :--- |
| 上書き保存 | Ctrl+S |
| 名前を付けて保存 | Ctrl+Shift+S |
| 開く | Ctrl+O |
| 太字 / 斜体 / リンク | Ctrl+B / Ctrl+I / Ctrl+K |

## Webアプリ

ビルドは不要です。`web/index.html` をブラウザで開くと動きます。`web/` フォルダをそのまま静的ホスティングに置くこともできます。

上書き保存はChrome、Edgeなど File System Access API に対応したブラウザで使えます。Firefox、Safariでは保存がダウンロードになります。

開発用サーバー:

```bash
npm run serve
```

## Androidアプリ

Android 8.0以上で動きます。`android/` でビルドします(JDK 17とAndroid SDK 35が必要です)。

```bash
cd android && ./gradlew assembleDebug
```

APKは `android/app/build/outputs/apk/debug/app-debug.apk` に出力されます。`android/local.properties` の `sdk.dir` に、Android SDKの場所を指定してください。

Google Playなどで配布するときは、リリース用の署名設定を追加してください。

## 制限事項

- 文書からの相対パスの画像は表示できません。画像はURLで指定してください
- 他のアプリから共有されたファイルは、読み取り専用のことがあります。そのときは上書きに失敗し、名前を付けて保存の画面を開きます

## 開発

```
web/                 Webアプリ本体(Androidもここを直接読み込みます)
  js/md-core.js      書式操作、表の解析、文字コード判定(DOM非依存)
  js/render.js       Markdown → HTML
  js/platform.js     ブラウザとAndroidの差を吸収する層
  js/app.js          画面と状態管理
  vendor/            同梱ライブラリ(scripts/vendor.mjs が生成)
android/             WebViewのシェルとファイルアクセス
tests/               md-core.js の単体テスト
```

```bash
npm test
```

ライブラリを更新するときは、`npm install` のあとで `npm run vendor` を実行します。

## ライセンス

同梱ライブラリのライセンスは `web/vendor/licenses/` にあります。marked-footnote はMITライセンスです。
