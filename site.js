/*
 * 政大學生會第 27 屆｜這一學期的感謝：全站共用設定（會公開）
 *
 * 這裡只放誰都能看的設定。各單位的內容、會長的信、簽名、照片都在 src/（不公開），
 * 用 `node build.mjs` 加密成 data/*.bin，只有拿到連結的人才解得開。
 */
window.SITE = {
  // 換成部長確認過的真實資料後改成 false，每頁右上角的「範例資料」標籤就會消失
  sample: false,

  org: '政大學生會',
  term: '第 27 屆',
  termNo: 27,
  semester: '115-1',
  year: 2026,
  president: '曹敦閔',
  home: 'https://nccusa.tw/',
  // 填了，最後一頁會出現「回信給我們」
  email: null,

  // 加密後的內容放在 Google（後台按「產生連結」就會更新）。空字串就只讀網站上的 data/
  api: "https://script.google.com/macros/s/AKfycbz57oJFghhB8FOJ5WFe4RolnVc9lb3osVPQFa64oZt3YGT3nzkHNZ1SueIaAlF54QXD/exec",
};
