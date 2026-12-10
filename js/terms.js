// 利用規約とプライバシーポリシー（プレイ画面の開始前とエディタで表示する）

const REPO = 'https://github.com/negidaku29979/YoutubeFurikaeriQuiz';

export const TERMS_HTML = `
<h3>利用規約</h3>
<ol>
  <li>本アプリは YouTube API サービスを利用しています。本アプリの利用者は、<a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener">YouTube 利用規約</a>に同意したものとみなします。</li>
  <li>動画の権利は各権利者に帰属します。元の動画の権利者が定めるガイドラインに従って利用してください。</li>
  <li>本アプリは現状のまま提供し、動作を保証しません。利用によって生じた損害について、運営者は責任を負いません。</li>
</ol>
<h3>プライバシーポリシー</h3>
<ol>
  <li>本アプリは YouTube API サービスを利用しており、<a href="https://policies.google.com/privacy" target="_blank" rel="noopener">Google プライバシーポリシー</a>が適用されます。</li>
  <li>運営者は個人情報を収集しません。下書き・設定・進行状況は、利用者のブラウザ内にのみ保存します。</li>
  <li>共有URLには、クイズの内容（作成者名を含む）が含まれます。</li>
  <li>YouTube の埋め込みプレーヤーと Google Fonts が、Cookie などを使用したり、IPアドレスなどを取得したりする場合があります。</li>
</ol>
<p class="terms-meta">運営者：negidaku29979／お問い合わせ：<a href="${REPO}" target="_blank" rel="noopener">GitHub</a>／制定日：2026年12月10日</p>
`;
