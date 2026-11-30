// 表示の色(自動・ライト・ダーク)とサイドメニューの開閉を、描く前に当てる
(function () { try {
  var t = localStorage.getItem('fos-theme'); if (t) document.documentElement.dataset.theme = t;
  if (localStorage.getItem('fos-nav') === 'closed') document.documentElement.dataset.nav = 'closed';
} catch (e) {} })();
