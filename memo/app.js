/**
 * ============================================================
 * 隨手記｜LINE 內網頁（LIFF）主程式
 * ------------------------------------------------------------
 * 兩個入口共用這一支：
 *   index.html  滿頁。?p=list 待辦、cal 日曆、buy 買東西、keep 收藏、photo 收藏的照片、me 我的
 *   edit.html   半頁。?id=記事編號，只畫編輯畫面，存好就關掉回聊天室
 *
 * 資料流程：
 *   1. 先畫手機裡上次的資料（localStorage），打開就有畫面
 *   2. liff.init() 取得 LINE 身分憑證（idToken）
 *   3. 每次向 Apps Script POST JSON 並帶上憑證；那邊確認身分後才回傳資料
 *   4. 完成、修改、刪除先改畫面再送出；失敗就改回來，並且告訴使用者
 *
 * 沒有用任何框架，直接用字串組 HTML；使用者打的字一律經過 esc() 才放進畫面。
 * 時間都是台灣時間的文字 'yyyy-MM-dd HH:mm'，可以直接比大小（和 隨手記.gs 一樣）。
 * ============================================================
 */
(function () {
  'use strict';

  const CFG = window.APP_CONFIG;
  const HALF = document.body.classList.contains('half');       // 是不是半頁的編輯畫面
  const $ = (q, el) => (el || document).querySelector(q);
  const $$ = (q, el) => Array.from((el || document).querySelectorAll(q));
  const app = $('#app');
  const SC = $('#scroller');

  /* ==========================================================
   * 固定的選項
   * ========================================================== */
  /** 標籤底色，要和 隨手記.gs 的 TAG_COLORS 一樣。有哪些標籤由後台給（S.tags） */
  const COLORS = ['#4c7186', '#4f7a63', '#8a6a2c', '#a65a55', '#76618f', '#5e6468'];
  /** 旗幟顏色。聊天室卡片用的是同樣圖案的 flag-red.png 等四個檔案，改顏色要一起換 */
  const FLAGS = { red: ['#c9504a', '紅旗'], teal: ['#2f959c', '藍綠旗'], green: ['#4f9a5b', '綠旗'] };
  const REPEATS = [['', '不重複'], ['每1天', '每天'], ['每1週', '每週'], ['每1月', '每月'], ['每1年', '每年']];
  const FILE_MAX = 10 * 1048576, FILE_COUNT = 10;               // 和 隨手記.gs 一樣
  const THEMES = { '灰綠': '#a9bdb1', '霧粉': '#d9bcb8', '萊姆': '#d9f55b' };   // 要和 隨手記.gs 的 THEMES 一樣
  const RULES = ['', '準時', '當天', '1天前', '3天前', '7天前'];           // 提醒選項，存進試算表的寫法
  const KEEPS = ['資料', '連結', '照片'];                        // 收藏頁的分類，照這個順序排
  const GROUPS = ['過期', '有期限', '沒有期限', '紀錄'];
  const WEEK = '日一二三四五六';
  const INK = '#141414', LATE = '#a3201a';
  /** 日曆的星星，依件數換形狀：1 件 4 角、2 件 5 角、3 件 6 角、4 件以上 10 角（畫布 44×44） */
  const STAR = ['',
    'M18.9 2.5Q22.0 -1.5 25.1 2.5L29.2 7.7Q32.3 11.7 36.4 14.8L41.8 18.9Q45.9 22.0 41.8 25.1L36.4 29.2Q32.3 32.3 29.2 36.1L25.1 41.1Q22.0 44.9 18.9 41.1L14.8 36.1Q11.7 32.3 7.6 29.2L2.2 25.1Q-1.8 22.0 2.2 18.9L7.6 14.8Q11.7 11.7 14.8 7.7Z',
    'M19.4 2.6Q22.0 -0.5 24.6 2.6L28.1 6.8Q30.7 10.0 34.6 11.5L39.9 13.4Q43.8 14.9 41.5 18.4L38.4 23.1Q36.1 26.6 35.7 30.5L35.2 35.8Q34.9 39.7 31.0 38.9L25.9 37.7Q22.0 36.9 18.0 37.9L12.6 39.4Q8.6 40.4 8.4 36.3L8.1 30.7Q7.9 26.6 5.8 23.2L3.0 18.6Q0.9 15.1 4.6 13.6L9.6 11.5Q13.3 10.0 15.9 6.8Z',
    'M19.4 2.3Q22.0 -0.5 24.6 2.3L27.4 5.4Q30.0 8.2 33.8 8.9L38.0 9.8Q41.8 10.6 40.6 14.2L39.2 18.3Q38.0 22.0 38.9 25.5L40.0 29.4Q41.0 32.9 37.5 33.9L33.5 34.9Q30.0 35.8 27.4 38.7L24.6 41.9Q22.0 44.8 19.4 41.9L16.6 38.7Q14.0 35.8 10.4 35.0L6.4 34.0Q2.8 33.1 3.8 29.5L5.0 25.6Q6.0 22.0 4.9 18.4L3.6 14.3Q2.5 10.7 6.2 9.9L10.3 9.0Q14.0 8.2 16.6 5.4Z',
    'M20.2 2.2Q22.0 0.5 23.8 2.2L25.5 3.9Q27.3 5.6 29.9 5.2L32.3 4.7Q34.9 4.3 35.2 6.9L35.6 9.3Q35.9 11.9 37.9 13.1L39.9 14.3Q41.9 15.5 41.0 17.7L40.1 19.8Q39.2 22.0 40.4 24.3L41.5 26.4Q42.7 28.7 40.4 29.9L38.2 31.0Q35.9 32.1 35.4 34.5L35.0 36.8Q34.5 39.2 32.0 38.9L29.7 38.6Q27.3 38.4 25.5 40.1L23.8 41.8Q22.0 43.5 20.2 41.8L18.5 40.1Q16.7 38.4 14.1 38.8L11.7 39.3Q9.1 39.7 8.8 37.1L8.4 34.7Q8.1 32.1 6.1 30.9L4.1 29.7Q2.1 28.5 3.0 26.3L3.9 24.2Q4.8 22.0 3.6 19.7L2.5 17.6Q1.3 15.3 3.6 14.1L5.8 13.0Q8.1 11.9 8.6 9.5L9.0 7.2Q9.5 4.8 12.0 5.1L14.3 5.4Q16.7 5.6 18.5 3.9Z'];

  /** 「我的 › 隨手記指令」的內容：只列可以打的字，說明寫在教學手冊（guideParts）。改了聊天室的規則，兩邊都要改 */
  const HELP = () => [
    ['修浴室燈', '直接打就記起來'],
    ['12/14 12345678', '只有日期是紀錄，不提醒'],
    ['交月報表 12/31 前3天', '12/28 的提醒時間提醒'],
    ['下週三10點 開會', '有寫幾點就會提醒'],
    ['1800 提醒大家交表單', '四位數時間，18:00 提醒'],
    ['2小時後 收衣服', '2 小時後提醒'],
    ['澆花 每3天提醒', '固定週期提醒'],
    ['提醒' + mateName() + ' 1800 領蛋糕', '到時間提醒對方'],
    ['#家庭 1/1 遛狗', '# 後面是標籤'],
    ['買 濕紙巾 牛奶*4', '兩個人共用的清單'],
    ['貼上網址', '存到收藏的連結，不算待辦'],
    ['寫備註（泡泡）', '下一句補在剛剛的連結上'],
    ['一次貼好幾行', '存成一篇資料'],
    ['傳照片，再打一句', '那一句是照片的說明'],
    ['買東西的 ＋（網頁）', '可以直接加照片'],
    ['要買的（泡泡）', '把剛傳的照片放進買東西'],
    ['找 5678', '找內容、號碼或日期'],
    ['待辦', '跳出卡片，可以直接打勾']
  ];

  /* ==========================================================
   * 全域狀態
   * ========================================================== */
  const S = {
    page: 'list',        // 目前在哪一頁
    me: null,            // { name, theme }
    tags: null,          // 我的標籤和底色 [{ n, c }]
    notes: null,         // 所有看得到的記事，格式見 隨手記.gs 的 webNote_
    ready: false,        // LIFF 登入完成了沒
    seq: 0,              // 每次改資料就加 1；背景抓回來的舊資料才不會蓋掉剛剛的修改
    fetched: 0,          // 上次抓完整資料的時間
    word: '', tag: '全部', who: '全部', whoOpen: false, showDone: false,
    day: '', month: '',  // 日曆選到的日期、正在看的月份
    keep: '資料', openDocs: {}, pics: 27,
    thumbs: {},          // 縮圖，只留在記憶體，關掉網頁就沒了
    guide: {},           // 教學手冊裡打開的段落
    gone: {},            // 左滑刪掉、還沒真的送出的：編號 → 原本那一筆
    ed: null             // 正在編輯的那一筆
  };

  /* ==========================================================
   * 小工具
   * ========================================================== */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  /** 台灣的現在，'yyyy-MM-dd HH:mm'。手機在別的時區也不會算錯天 */
  function now(add) { return new Date(Date.now() + 288e5 + (add || 0) * 6e4).toISOString().slice(0, 16).replace('T', ' '); }
  function today() { return now().slice(0, 10); }
  function addDays(day, n) { return new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10); }
  function daysTo(day) { return Math.round((Date.parse(day.slice(0, 10)) - Date.parse(today())) / 864e5); }
  /** '2026-12-31 14:30' → '12/31（四）14:30'；不是今年的加上年份 */
  function label(s) {
    const y = s.slice(0, 4) === today().slice(0, 4) ? '' : s.slice(0, 4) + '/';
    return y + Number(s.slice(5, 7)) + '/' + Number(s.slice(8, 10)) + '（' + WEEK[new Date(s.slice(0, 10)).getUTCDay()] + '）' + s.slice(11, 16);
  }
  function monthAdd(ym, k) {
    return new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + k, 1)).toISOString().slice(0, 7);
  }
  /** 顏色加白（to=255）或加黑（to=0） */
  function mix(c, to, k) {
    return '#' + [1, 3, 5].map(i => Math.round(parseInt(c.slice(i, i + 2), 16) * (1 - k) + to * k).toString(16).padStart(2, '0')).join('');
  }
  function accent() { return THEMES[S.me && S.me.theme] || THEMES['灰綠']; }
  /** 轉圈圈。畫面上不寫字，報讀軟體會唸 say */
  const spin = say => '<i class="spin" role="status"><span class="sr">' + say + '</span></i>';
  /** 按鈕送出中：鎖住原本的大小，內容換成轉圈。回傳的函式會把按鈕恢復原狀 */
  function busyBtn(btn, say) {
    const html = btn.innerHTML, r = btn.getBoundingClientRect(), name = btn.getAttribute('aria-label');
    btn.style.width = r.width + 'px';
    btn.style.height = r.height + 'px';
    btn.disabled = true;
    btn.classList.add('busy');
    btn.removeAttribute('aria-label');                          // 有這個名稱的話，報讀軟體不會唸裡面的字
    btn.innerHTML = spin(say);
    return () => {
      btn.innerHTML = html;
      btn.style.width = btn.style.height = '';
      btn.disabled = false;
      btn.classList.remove('busy');
      if (name) btn.setAttribute('aria-label', name);
    };
  }
  /** '08:00' → 早上 8 點、'13:30' → 下午 1:30。要和 隨手記.gs 的 clockText_ 一樣 */
  function clockText(at) {
    const h = Number(at.slice(0, 2)), m = at.slice(3);
    return (h < 6 ? '凌晨' : h < 12 ? '早上' : h === 12 ? '中午' : h < 18 ? '下午' : '晚上') + ' ' + (h > 12 ? h - 12 : h) + (m === '00' ? ' 點' : ':' + m);
  }
  const remindAt = () => clockText(S.me.at || '08:00');           // 手機裡可能還留著沒有這個欄位的舊資料
  function toast(msg, action) {
    $$('.toast').forEach(t => t.remove());
    const t = document.createElement('div');
    t.className = 'toast';
    t.setAttribute('role', 'status');
    t.innerHTML = '<span>' + esc(msg) + '</span>' + (action ? '<button>' + esc(action.label) + '</button>' : '');
    document.body.appendChild(t);
    requestAnimationFrame(() => t.classList.add('show'));
    const close = () => { t.classList.remove('show'); setTimeout(() => t.remove(), 250); };
    if (action) $('button', t).onclick = () => { close(); action.run(); };
    setTimeout(close, action ? 5000 : 2600);
  }

  /* ==========================================================
   * 記事的判斷規則（畫面上的分組、日曆、過期都看這裡）
   * ========================================================== */
  const isOpen = n => n.status === '未完成';
  const isClosed = n => n.status === '已完成' || n.status === '不做了';
  /** 寫在未來的紀錄日期（「12/31 看牙」，記的那天還沒到）：當成那天有事，但不會變成過期 */
  const isPlan = n => !n.due && !!n.day && n.day > n.at.slice(0, 10);
  const dateOf = n => n.due || (isPlan(n) ? n.day : '');
  /** 過期了沒。有寫幾點的，過了 60 分鐘才算，剛到的提醒才不會一片紅。要和 隨手記.gs 的 isLate_ 一樣 */
  const isLate = n => isOpen(n) && !!n.due && (n.due.length > 10 ? n.due < now(-60) : n.due < today());
  /** 內容裡的網址。規則要和 隨手記.gs 的 URLS 一樣 */
  const URLS = /https?:\/\/[^\s<>"「」（）]+/g;
  /** 拆成備註和網址；存的時候是「備註 網址」放在一起 */
  const splitLink = text => ({ memo: text.replace(URLS, ' ').replace(/[ \t]+/g, ' ').trim(), urls: text.match(URLS) || [] });
  /** 單純存起來的連結：沒有期限也沒有提醒。只放收藏，不算待辦；加上期限就會回到待辦（和 隨手記.gs 的 isLink_ 一樣） */
  const isLink = n => n.kind === '記事' && !n.due && !n.rule && !n.next && !isPlan(n) && splitLink(n.text).urls.length > 0;
  const todos = () => S.notes.filter(n => n.kind === '記事' && isOpen(n) && !isLink(n));
  const byDate = (a, b) => (dateOf(a) < dateOf(b) ? -1 : dateOf(a) > dateOf(b) ? 1 : 0);
  const byNew = (a, b) => (a.at > b.at ? -1 : a.at < b.at ? 1 : 0);
  /** 0 過期、1 有期限、2 沒有期限、3 紀錄 */
  function groupOf(n) {
    if (isLate(n)) return 0;
    if (n.due || (isPlan(n) && n.day >= today())) return 1;
    return n.day ? 3 : 2;
  }
  function ruleText(rule, due) {
    if (!rule) return '不提醒';
    if (rule === '準時') return '準時' + (due && due.length > 10 ? ' ' + due.slice(11) : '');
    return rule.replace(/^(\d+)(天|小時|分鐘)前$/, '前 $1 $2').replace(/^每(\d+)天$/, '每 $1 天');
  }
  /** '每1月' → 每月、'每2週' → 每 2 週 */
  function repText(rep) {
    const known = REPEATS.find(r => r[0] === rep);
    return known ? known[1] : rep.replace(/^每(\d+)(.)$/, (all, k, u) => '每 ' + k + ' ' + (u === '月' ? '個月' : u));
  }
  /** 另一個人的名字，後台給的；手機裡的舊資料還沒有這一欄，就寫對方 */
  const mateName = () => S.me.mateName || '對方';
  /** 指定提醒某個人的：寫出要提醒誰、是誰交代的。和 隨手記.gs 的 askedBy_ 一樣 */
  const askedBy = n => (n.who === 'mate' ? '提醒' + mateName() : n.who === 'me' && n.by !== S.me.name ? n.by + '交代的' : '');
  /**
   * 名字圓章：第一個字放在圓圈裡，看得出是誰記的。自己的用主題色（和「我的」的頭像一樣），另一個人的是深色。
   * say 是報讀軟體唸的整句；cls 是 's' 時縮小，放在小字旁邊
   */
  const whoBadge = (name, say, cls) => '<span class="seal' + (name === S.me.name ? '' : ' mate') + (cls ? ' ' + cls : '') + '" role="img" aria-label="' + esc(say) + '">' + esc(Array.from(name || '？')[0]) + '</span>';
  /** 共同的才有圓章，個人的回傳空字串 */
  const sealOf = (n, cls) => (n.shared ? whoBadge(n.by, '共同，' + n.by + '記的', cls) : '');

  /** 內容下面的小字。共同的由圓章表示，這裡不用再寫 */
  function whenText(n) {
    const d = dateOf(n), out = [];
    if (askedBy(n)) out.push(askedBy(n));
    if (d) {
      const k = daysTo(d);
      out.push(label(d));
      if (isLate(n)) out.push(k < 0 ? '過了 ' + -k + ' 天' : '時間過了');
      else if (isOpen(n) && d.length > 10 && d <= now()) out.push('時間到了');
      else if (k >= 0) out.push(k === 0 ? '今天' : k === 1 ? '明天' : '剩 ' + k + ' 天');
    } else if (n.day) out.push('記在 ' + label(n.day));
    else if (n.rule) out.push(ruleText(n.rule) + '提醒');
    else out.push('沒有期限');
    if (n.sub && n.sub.length) out.push('子任務 ' + n.sub.filter(x => x.ok).length + '/' + n.sub.length);
    if (n.rep) out.push(repText(n.rep));
    if (n.files && n.files.length) out.push('附件 ' + n.files.length);
    return out.join('・');
  }
  /** 搜尋：空白隔開的每個字都要符合；可以打 12/24 找日期 */
  function hit(n, word) {
    const flat = s => s.toLowerCase().replace(/\s+/g, '');
    const dates = [n.due, n.day, n.at].filter(Boolean).map(s => Number(s.slice(5, 7)) + '/' + Number(s.slice(8, 10)));
    return word.trim().split(/\s+/).filter(Boolean).every(w => {
      const m = w.match(/^(\d{1,2})[/月](\d{1,2})[日號]?$/);
      return flat(n.text + (n.sub || []).map(x => x.t).join('')).includes(flat(w)) || n.tag.includes(w) || (m && dates.includes(Number(m[1]) + '/' + Number(m[2])));
    });
  }
  /** 我的標籤，加上剛存好、後台還沒給底色的 */
  function tagList() {
    const list = (S.tags || ['工作', '家庭', '學習'].map((t, i) => ({ n: t, c: COLORS[i] }))).slice();
    (S.notes || []).forEach(n => { if (n.tag && !list.some(t => t.n === n.tag)) list.push({ n: n.tag, c: COLORS[5] }); });
    return list;
  }
  const allTags = () => tagList().map(t => t.n);

  /* ==========================================================
   * 呼叫 Apps Script
   * 用 text/plain 送出，瀏覽器就不會先發跨網域預檢（Apps Script 不支援）
   * ========================================================== */
  let readyDone;
  const READY = new Promise(r => { readyDone = r; });

  async function api(name, params) {
    if (!S.ready) await READY;
    let j;
    try {
      const res = await fetch(CFG.API_URL, {
        method: 'POST', keepalive: name === 'del',          // 刪除可能在關掉網頁的那一刻才送出，要讓它送完
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ api: name, idToken: liff.getIDToken() }, params))
      });
      j = await res.json();
    } catch (e) { throw new Error('連不上，請看一下網路再試一次'); }
    if (j.ok) return j.data;
    if (/過期/.test(j.error)) relogin();
    if (/還沒登記/.test(j.error)) { try { localStorage.removeItem(CACHE_KEY); } catch (e) { /* 不能用就算了 */ } }
    throw new Error(j.error || '發生錯誤');
  }

  /** 憑證過期就重新登入。正在打的字先留在手機，回來會接著編輯；1 分鐘內只試一次，避免一直轉圈 */
  function relogin() {
    try {
      if (Date.now() - Number(sessionStorage.getItem('memo-login') || 0) < 60000) return;
      sessionStorage.setItem('memo-login', String(Date.now()));
      if (S.ed && !S.ed.alone) sessionStorage.setItem('memo-draft', JSON.stringify(S.ed));
    } catch (e) { return; }
    liff.logout();
    liff.login({ redirectUri: backUrl() });
  }
  function backUrl() {
    return location.origin + location.pathname + (HALF ? '?id=' + encodeURIComponent(S.editId || '') : '?p=' + (S.page === 'help' ? 'me' : S.page));
  }

  /* ---------- 手機裡的暫存：下次打開先畫上次的資料 ---------- */
  const CACHE_KEY = 'memo-cache-v1';
  function persist() {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ me: S.me, tags: S.tags, notes: S.notes })); } catch (e) { /* 空間不足就算了 */ }
  }
  function loadCache() {
    try {
      const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (!c || !c.me || !Array.isArray(c.notes)) return false;
      S.me = c.me;
      S.tags = c.tags || null;
      S.notes = c.notes.filter(n => !S.gone[n.id]);
      return true;
    } catch (e) { return false; }
  }

  /** 抓最新的資料。抓的期間有改過東西，就不用這份舊的，再抓一次 */
  async function refresh() {
    const seq = S.seq;
    const d = await api('all');
    if (seq !== S.seq) { if (!S.busy) return refresh(); return; }
    S.me = d.me;
    S.tags = d.tags || null;
    if (S.tag !== '全部' && !d.notes.some(n => n.tag === S.tag) && !(d.tags || []).some(t => t.n === S.tag)) S.tag = '全部';   // 正在篩選的標籤被改名或刪掉
    S.notes = d.notes.filter(n => !S.gone[n.id]);           // 正在等「復原」的那幾筆，試算表裡還在，先不要顯示
    S.fetched = Date.now();
    persist();
  }

  /** 換掉或加入一筆，null 表示拿掉。at 是要插在第幾個，沒給就放最後 */
  function patch(id, note, at) {
    S.seq++;
    const i = S.notes.findIndex(n => n.id === id);
    if (note && i >= 0) S.notes.splice(i, 1, note);
    else if (note) S.notes.splice(at === undefined ? S.notes.length : at, 0, note);
    else if (i >= 0) S.notes.splice(i, 1);
    persist();
  }
  /** 先改畫面，再送出；失敗就改回原本的樣子 */
  async function change(id, after, name, params) {
    const before = S.notes.find(n => n.id === id), was = heroNums();
    patch(id, after);
    glide(ROWS, rowKey, draw);                           // 少一列或多一列時，其他列平順補位
    rollNums(was);
    S.busy = (S.busy || 0) + 1;
    try {
      const got = await api(name, params);
      if (after) patch(id, got);
      return true;
    } catch (e) {
      patch(id, before);
      toast(e.message);
      return false;
    } finally {
      S.busy--;
      draw();
    }
  }

  /* ==========================================================
   * 完成、還原
   * ========================================================== */
  function finish(id) {
    const n = S.notes.find(x => x.id === id);
    if (!n || !isOpen(n)) return;
    change(id, Object.assign({}, n, { status: '已完成', doneBy: S.me.name, doneAt: now() + ':00', next: '' }), 'done', { id: id }).then(ok => { if (ok && n.rep) refresh().then(draw).catch(() => {}); });   // 後台會自動新增下一次
    if (n.kind === '記事') toast(n.rep ? '完成了，會自動排下一次' : '完成了，不會再提醒', { label: '還原', run: () => restore(id) });
  }
  function restore(id) {
    const n = S.notes.find(x => x.id === id);
    if (!n || !isClosed(n)) return;
    toast(n.kind === '買' ? '放回要買的清單了' : isLink(n) ? '放回收藏的連結了' : '放回待辦了');
    change(id, Object.assign({}, n, { status: '未完成', doneBy: '', doneAt: '' }), 'undo', { id: id }).then(ok => { if (ok && n.rep) refresh().then(draw).catch(() => {}); });
  }

  /* ==========================================================
   * 左滑刪除
   * 後台的刪除會清空內容，救不回來，所以先從畫面拿掉，等 5 秒的「復原」過了才真的送出。
   * 等待中的編號也存在手機：萬一這時候網頁被關掉，下次打開會接著刪完
   * ========================================================== */
  const GONE_KEY = 'memo-gone', timers = {}, sending = {};
  function keepGone() {
    try { localStorage.setItem(GONE_KEY, JSON.stringify(Object.keys(S.gone))); } catch (e) { /* 不能用就算了 */ }
  }
  function loadGone() {
    try { JSON.parse(localStorage.getItem(GONE_KEY) || '[]').forEach(id => { S.gone[id] = true; }); } catch (e) { /* 沒有就算了 */ }
  }
  /** 換掉一筆並重畫，其他列平順補位，數字跟著跳 */
  function redraw(id, note, at) {
    const was = heroNums();
    patch(id, note, at);
    glide(ROWS, rowKey, draw);
    rollNums(was);
  }
  function drop(id) {
    const at = S.notes.findIndex(x => x.id === id), n = S.notes[at];
    if (!n) return;
    S.gone[id] = n;
    keepGone();
    redraw(id, null);
    timers[id] = setTimeout(() => sendDrop(id), 5300);
    toast(n.shared || n.kind === '買' ? '刪掉了，對方也看不到了' : '刪掉了', { label: '復原', run() {
      if (!S.gone[id] || sending[id]) return toast('來不及復原，已經刪掉了');
      clearTimeout(timers[id]);
      delete S.gone[id];
      keepGone();
      redraw(id, n, at);
    } });
  }
  async function sendDrop(id) {
    if (sending[id]) return;
    clearTimeout(timers[id]);
    sending[id] = true;
    const n = S.gone[id];
    let failed = '';
    try { await api('del', { id: id }); } catch (e) { if (!/找不到/.test(e.message)) failed = e.message; }   // 找不到就是已經刪了
    delete S.gone[id];
    delete sending[id];
    keepGone();
    S.seq++;                                                    // 刪除前就在抓的資料是舊的，不能拿來用
    if (!failed) return;
    toast('沒有刪成功，' + failed);
    if (n !== true) return redraw(id, n);
    refresh().then(draw).catch(() => {});
  }
  /** 離開網頁或切到別的 App：不等了，馬上送出，「復原」也一起收掉 */
  function flushDrops() {
    const ids = Object.keys(S.gone);
    if (!ids.length || !S.ready) return;
    $$('.toast').forEach(t => { t.hidden = true; });
    ids.forEach(sendDrop);
  }

  const SW_OPEN = -84;                                          // 打開時往左移多少，等於紅色按鈕的寬度
  let swEl = null, swShut = 0;                                  // 現在打開的那一列（一次只開一列）；上次因為碰到別處而收回的時間
  const swBody = el => el.firstElementChild;
  function closeSwipe(el) {
    if (!el) return;
    if (swEl === el) swEl = null;
    swBody(el).style.transition = swBody(el).style.transform = '';
    el.classList.remove('open');
    clearTimeout(el._t);
    el._t = setTimeout(() => { if (!el.classList.contains('open')) el.classList.remove('sw-on'); }, 300);   // 收回去之後才藏紅色按鈕
  }
  /** 手指左右滑。只綁一次在 #app 上，重畫後也有效 */
  function bindSwipe() {
    const box = $('#app');
    let el = null, x0 = 0, y0 = 0, base = 0, x = 0, mode = '';
    box.addEventListener('touchstart', e => {
      const t = e.touches[0];
      el = e.touches.length === 1 ? e.target.closest('.swr') : null;
      if (swEl && swEl !== el) { closeSwipe(swEl); swShut = Date.now(); }
      if (!el || e.target.closest('.sw-del')) { el = null; return; }
      x0 = t.clientX; y0 = t.clientY; mode = '';
      base = x = el === swEl ? SW_OPEN : 0;
    }, { passive: true });
    box.addEventListener('touchmove', e => {
      if (!el || mode === 'v') return;
      const t = e.touches[0], mx = t.clientX - x0, my = t.clientY - y0;
      if (!mode) {
        // 先動超過 8px 才決定方向：明顯橫的才算左滑，其他都當成上下捲動；沒打開時往右滑不理，留給手機的返回手勢
        if (Math.abs(mx) > 8 && Math.abs(mx) > Math.abs(my) * 1.2 && (mx < 0 || base)) mode = 'h';
        else if (Math.abs(my) > 8 || mx > 8) mode = 'v';
      }
      if (mode !== 'h') return;
      e.preventDefault();
      clearTimeout(el._t);
      el.classList.add('sw-on');                                // 確定是左滑才露出紅色按鈕，捲動時才不會閃
      x = base + mx;
      if (x > 0) x = x / 4;                                     // 往右拉、拉過頭都有阻力
      if (x < SW_OPEN) x = SW_OPEN + (x - SW_OPEN) / 3;
      swBody(el).style.transition = 'none';
      swBody(el).style.transform = 'translateX(' + x + 'px)';
    }, { passive: false });
    const end = () => {
      if (el && mode === 'h') {
        if (x < SW_OPEN / 2) {
          swBody(el).style.transition = '';
          swBody(el).style.transform = 'translateX(' + SW_OPEN + 'px)';
          el.classList.add('open');
          swEl = el;
        } else closeSwipe(el);
      }
      el = null;
    };
    box.addEventListener('touchend', end);
    box.addEventListener('touchcancel', end);
  }

  /* ==========================================================
   * 畫面零件
   * ========================================================== */
  const CHECK = '<svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12"><path d="M2.5 6.3L5 8.7L9.5 3.6" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const FLAG = f => '<svg class="flag" role="img" aria-label="' + (f ? FLAGS[f][1] : '沒有旗幟') + '" width="24" height="24" viewBox="0 0 24 24"><path d="M5 22.5V2h14.5l-3.4 5.2 3.4 5.2H5" fill="' + (f ? FLAGS[f][0] : 'none') + '" stroke="' + (f ? FLAGS[f][0] : '#9a9a9a') + '" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>';
  const flagOf = n => (n.flag === true ? 'red' : FLAGS[n.flag] ? n.flag : '');   // 手機裡可能還留著舊資料的 true
  const tagHtml = t => '<span class="tag" style="background:' + (tagList().find(x => x.n === t) || { c: COLORS[5] }).c + '">' + esc(t) + '</span>';
  const DOWN = '<svg aria-hidden="true" width="12" height="8" viewBox="0 0 12 8"><path d="M1.5 1.5L6 6L10.5 1.5" fill="none" stroke="#9a9a9a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const CROSS = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><path d="M3 3L13 13M13 3L3 13" fill="none" stroke="#141414" stroke-width="1.7" stroke-linecap="round"/></svg>';
  const firstLine = n => n.text.split('\n')[0];
  /** 清單上的名稱：有寫備註的連結只顯示備註，網址不用整串露出來 */
  const nameOf = n => (n.kind === '記事' && splitLink(n.text).urls.length && splitLink(n.text).memo.split('\n')[0]) || firstLine(n);
  const PEN = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18"><path d="M3 15l.8-3.4L11.9 3.5a1.4 1.4 0 0 1 2 0l.6.6a1.4 1.4 0 0 1 0 2L6.4 14.2z" fill="none" stroke="#8a8a8a" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  const num = k => '<span class="n" data-n="' + k + '">' + k + '</span>';   // 會跳動的數字，見 rollNums()

  /** 包成可以左滑刪除的一列。first 是卡片裡的第一列，上面不畫線 */
  function swipeHtml(id, inner, cls) {
    return '<div class="swr' + (cls ? ' ' + cls : '') + '">' + inner + '<button class="sw-del" data-del="' + id + '">刪除</button></div>';
  }
  /** 縮圖的位置，圖由 loadThumbs() 補上 */
  const thumb = id => '<span class="im" data-im="' + id + '"' + (S.thumbs[id] ? ' style="background-image:url(' + S.thumbs[id] + ')"' : '') + '></span>';
  function rowHtml(n) {
    return swipeHtml(n.id, '<div class="row"><button class="tick" data-done="' + n.id + '" aria-label="完成"><i>' + CHECK + '</i></button>' +
      '<button class="body" data-edit="' + n.id + '"><span class="tx"><span>' + esc(nameOf(n)) + '</span><small' + (isLate(n) ? ' class="late"' : '') + '>' + esc(whenText(n)) + '</small></span>' +
      sealOf(n) + (n.tag ? tagHtml(n.tag) : '') + '</button><button class="fl" data-flag="' + n.id + '" aria-label="選旗幟顏色">' + FLAG(flagOf(n)) + '</button></div>');
  }
  function filterBar(name, list, on) {
    return '<div class="bl-f">' + list.map(t => '<button data-' + name + '="' + esc(t) + '"' + (t === on ? ' class="on" aria-pressed="true"' : '') + '>' + esc(t) + '</button>').join('') + '</div>';
  }
  /** 星星的顏色：件數越多越深 */
  function tones() { const a = accent(); return ['', mix(a, 255, .55), mix(a, 255, .25), a, mix(a, 0, .14)]; }
  function starSvg(size, k, fill, line, w) {
    return '<svg aria-hidden="true" width="' + size + '" height="' + size + '" viewBox="0 0 44 44"><path d="' + STAR[k] + '" fill="' + fill + '" stroke="' + line + '" stroke-width="' + w + '" stroke-linejoin="round"/></svg>';
  }
  /** 月曆。pick=true 是編輯時選日期用的小月曆，不畫星星 */
  function calHtml(ym, chosen, pick) {
    const first = new Date(ym + '-01'), lead = first.getUTCDay();
    const total = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    const TONE = tones(), list = pick ? [] : todos();
    let out = '<div class="calh"><button data-month="-1" aria-label="上個月">‹</button><span>' + first.getUTCFullYear() + ' 年 ' + (first.getUTCMonth() + 1) + ' 月</span><button data-month="1" aria-label="下個月">›</button></div>' +
      '<div class="cal' + (pick ? ' pick' : '') + '">' + WEEK.split('').map((w, i) => '<span' + (i % 6 ? '' : ' class="we"') + '>' + w + '</span>').join('') + '<span></span>'.repeat(lead);
    for (let d = 1; d <= total; d++) {
      const day = ym + '-' + String(d).padStart(2, '0'), on = day === chosen;
      const here = list.filter(n => dateOf(n).slice(0, 10) === day), k = Math.min(here.length, 4), late = here.some(isLate);
      const cls = [on ? 'on' : '', k ? 'has' : '', late ? 'late' : '', day === today() ? 'today' : ''].filter(Boolean).join(' ');
      // 選到的那天：黑色星星（過期是紅色）、白字，沒有待辦也用 4 角星。滿頁的由 placePills() 畫，才能滑動；選日期的小月曆直接畫
      // 沒選到的：過期是紅框空心；今天多一圈框，沒有待辦時是灰框的 4 角星
      const isToday = day === today();
      const star = on ? (pick ? starSvg(40, 1, INK, INK, 1.8) : '')
        : late ? starSvg(44, k, '#fff', LATE, 1.8)
          : k ? starSvg(44, k, TONE[k], isToday ? INK : TONE[k], 1.8)
            : isToday ? starSvg(pick ? 40 : 44, 1, '#fff', '#bdbdbd', 1.8) : '';
      out += '<button data-day="' + day + '" data-k="' + (k || 1) + '" class="' + cls + '" aria-label="' + label(day) + (k ? '，' + here.length + ' 件' + (late ? '，已過期' : '') : '') + '">' + star + '<b>' + d + '</b></button>';
    }
    return out + '</div>';
  }

  /* ==========================================================
   * 各頁
   * ========================================================== */
  const PAGES = {
    list() {
      const mine = n => S.who === '全部' || n.shared === (S.who === '共同');
      const all = todos(), show = all.filter(mine), day7 = addDays(today(), 7);
      const soon = show.filter(n => groupOf(n) === 1 && dateOf(n).slice(0, 10) <= day7).length;
      const added = S.notes.filter(n => n.by === S.me.name && n.at.slice(0, 10) === today()).length;
      return '<div class="hero"><button class="who-btn" id="who" aria-expanded="' + S.whoOpen + '">' + S.who +
        '<svg aria-hidden="true" width="10" height="7" viewBox="0 0 10 7"><path d="M1 1.2L5 5.4L9 1.2" fill="none" stroke="#141414" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
        (S.whoOpen ? '<div class="pop">' + ['全部', '個人', '共同'].map(t => '<button data-who="' + t + '"' + (t === S.who ? ' class="on"' : '') + '><span>' + t + '</span><span>' +
          all.filter(n => t === '全部' || n.shared === (t === '共同')).length + ' 件</span></button>').join('') + '</div>' : '') +
        '<b class="t">還沒完成</b><div class="num">' + num(show.length) + ' <small>件</small></div><div class="two"><span>7 天內到期 <b>' + num(soon) + '</b></span><span>今天記了 <b>' + num(added) + '</b> 筆</span></div></div>' +
        '<label class="search"><span class="sr">找紀錄</span><input class="tin search" id="word" type="search" enterkeyhint="search" placeholder="找內容、號碼或日期" value="' + esc(S.word) + '"></label>' +
        filterBar('tag', ['全部'].concat(allTags()), S.tag) + '<div id="found">' + foundHtml() + '</div>';
    },

    cal() {
      if (!S.day) { S.day = today(); S.month = S.day.slice(0, 7); }
      const TONE = tones(), rows = todos().filter(n => dateOf(n).slice(0, 10) === S.day).sort(byDate);
      return '<section class="card" style="padding:8px 10px 14px">' + calHtml(S.month, S.day) + '<div class="keys">' +
        ['1 件', '2 件', '3 件', '4 件以上'].map((t, i) => '<span>' + starSvg(20, i + 1, TONE[i + 1], TONE[i + 1], 1.8) + t + '</span>').join('') +
        '<span>' + starSvg(20, 1, '#fff', LATE, 4) + '過期</span></div></section>' +
        '<section class="card" id="dayList"><h2 class="gh"><span>' + label(S.day) + (S.day === today() ? ' 今天' : '') + '</span><span>' + rows.length + ' 件</span></h2>' +
        (rows.map(rowHtml).join('') || '<p class="none l">這天沒有還沒完成的事</p>') + '</section>';
    },

    buy() {
      const buys = S.notes.filter(n => n.kind === '買');
      const left = buys.filter(isOpen), got = buys.filter(n => n.status === '已完成' && n.doneAt.slice(0, 10) === today());
      // 今天買到的留在下面，按錯可以再點一次改回來
      return '<div class="hero"><b class="t">要買的東西</b><div class="num">' + num(left.length) + ' <small>樣</small></div><div>兩個人看到同一份</div></div>' +
        '<section class="card" style="padding:2px 16px">' + (left.concat(got).map((n, i) => {
          const ok = !isOpen(n);
          return swipeHtml(n.id, '<div class="row"><button class="tick' + (ok ? ' on' : '') + '" data-' + (ok ? 'undo' : 'done') + '="' + n.id + '" aria-label="' + (ok ? '還沒買到' : '買到了') + '"><i>' + CHECK + '</i></button>' +
            (n.pic ? '<button class="th" data-pic="' + n.id + '" aria-label="看照片">' + thumb(n.id) + '</button>' : '') +
            '<button class="body" data-edit="' + n.id + '"><span class="tx"><span' + (ok ? ' class="struck"' : n.text ? '' : ' class="muted"') + '>' + esc(n.text || '還沒寫品名') + '</span></span>' +
            (ok ? '<small class="muted">買到了</small>' + whoBadge(n.doneBy, n.doneBy + '買到了') : whoBadge(n.by, n.by + '加的')) + '</button></div>', i ? '' : 'first');
        }).join('') || '<p class="none">目前沒有要買的，按 ＋ 加進來</p>') + '</section>';
    },

    keep() {
      return filterBar('keep', KEEPS, S.keep) + '<div id="kept">' + ({ '資料': docsHtml, '連結': linksHtml, '照片': photosHtml }[S.keep])() + '</div>';
    },

    me() {
      const ic = d => '<svg class="li-ic" viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>';
      return '<div class="card pad prof"><span class="avatar">' + esc(S.me.name.slice(0, 1)) + '</span><div><b style="font-size:17px">' + esc(S.me.name) + '</b><div class="muted" style="font-size:13px;margin-top:2px">這裡只看得到自己的和共同的</div></div></div>' +
        '<div class="grp-t">個人設定</div><div class="card lst">' +
        '<div class="li-row">' + ic('<circle cx="12" cy="12" r="8.5"/><circle cx="9" cy="9.5" r="1"/><circle cx="14.5" cy="9" r="1"/><circle cx="9.5" cy="14.5" r="1"/>') + '<span>主題色</span><span class="sw">' +
        Object.keys(THEMES).map(t => '<button class="swatch' + (THEMES[t] === accent() ? ' on' : '') + '" data-theme="' + t + '" aria-label="' + t + '"><i style="background:' + THEMES[t] + '"></i></button>').join('') + '</span></div>' +
        '<button class="li-row" id="setAt">' + ic('<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5h4"/>') + '<span class="li-2">提醒時間<small>沒寫幾點的，在這個時間提醒</small></span><span class="v">' + remindAt() + '</span><span class="chev">›</span></button>' +
        '<div class="li-row">' + ic('<path d="M5 6h14v10h-8l-4 3.5V16H5z"/><path d="M12 8.6v4.8M9.6 11h4.8"/>') + '<span class="li-2">新記的預設<small>剛記下來時，誰看得到</small></span><span class="mini" role="group" aria-label="新記的預設">' +
        [['', '個人'], ['1', '共同']].map(x => '<button data-share="' + x[0] + '" aria-pressed="' + (!!x[0] === !!S.me.share) + '"' + (!!x[0] === !!S.me.share ? ' class="on"' : '') + '>' + x[1] + '</button>').join('') + '</span></div>' +
        '<button class="li-row" id="setTags">' + ic('<path d="M4 12.5V5h7.5l8 8-7 7z"/><path d="M8.2 9.2h.01"/>') + '<span>管理標籤</span><span class="v">' + allTags().length + ' 個</span><span class="chev">›</span></button></div>' +
        '<div class="grp-t">說明</div><div class="card lst"><button class="li-row" data-go="guide">' + ic('<path d="M12 6.8C10.2 5.4 7.6 5 4.5 5v13c3.1 0 5.7.4 7.5 1.8 1.8-1.4 4.4-1.8 7.5-1.8V5c-3.1 0-5.7.4-7.5 1.8zM12 6.8v13"/>') +
        '<span class="li-2">教學手冊<small>第一次用，從這裡開始</small></span><span class="chev">›</span></button><button class="li-row" id="help" data-go="help">' + ic('<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.4a2.5 2.5 0 0 1 4.9.6c0 1.6-2.5 2-2.5 3.6M12 16.6h.01"/>') +
        '<span class="li-2">隨手記指令<small>可以打哪些字</small></span><span class="chev">›</span></button></div>';
    },

    help() {
      return '<div class="card pad"><div class="sec">在聊天室直接打字</div><p class="say" style="margin:0 0 6px;font-size:13px">照自己的話打就好，不用先選功能</p>' +
        HELP().map(h => '<div class="help"><code>' + esc(h[0]) + '</code><span>' + esc(h[1]) + '</span></div>').join('') + '</div>' +
        '<button class="wide" data-go="guide">想看詳細說明，打開教學手冊</button>' + BACK;
    },

    guide() {
      const g = guideParts();
      return '<div class="hero"><b class="t">教學手冊</b><div class="g-h">先會這三件事就夠了</div><div>其他的，需要時再點開看</div></div>' +
        g.first.map((x, i) => '<section class="card pad"><h2 class="g-n"><i>' + (i + 1) + '</i>' + x[0] + '</h2><p class="say">' + x[1] + '</p>' + x[2] + '</section>').join('') +
        g.more.map(m => '<div class="grp-t">' + m[0] + '</div><div class="card lst">' + m[1].map(x => {
          const open = !!S.guide[x[0]];
          return '<div class="g-s' + (open ? ' open' : '') + '"><button class="li-row" data-guide="' + x[0] + '" aria-expanded="' + open + '" aria-controls="g-' + x[0] + '"><span>' + x[1] + '</span>' + GDOWN + '</button>' +
            '<div class="g-b" id="g-' + x[0] + '"><div>' + x[2] + '</div></div></div>';
        }).join('') + '</div>').join('') +
        '<button class="wide" data-go="help">看全部可以打的字</button>' + BACK;
    }
  };

  /* ==========================================================
   * 教學手冊的內容（我的 › 教學手冊）
   * 只寫真的有的功能；例子都是編的，這個檔案是公開的，不能放真的記事。
   * 改了功能或 隨手記.gs 的規則，這裡和上面的 HELP 要一起改。
   * ========================================================== */
  const BACK = '<div class="savebar"><button class="btn" id="back">返回</button></div>';
  const GDOWN = '<svg class="g-a" aria-hidden="true" width="12" height="8" viewBox="0 0 10 7"><path d="M1 1.2L5 5.4L9 1.2" fill="none" stroke="#8a8a8a" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const SUBS = ['help', 'guide'];                               // 「我的」裡面的下一層，沒有底部分頁，有返回

  /** 手冊的小圖：用網頁自己的樣式畫，主題色和標籤顏色會跟著變，不用另外放圖片 */
  const DEMO = {
    chat: list => '<div class="g-c">' + list.join('') + '</div>',
    me: t => '<span class="g-me">' + t + '</span>',
    bot: (t, chips) => '<span class="g-bot">' + t + '</span>' + (chips ? '<span class="g-ch">' + chips.map(c => '<i>' + c + '</i>').join('') + '</span>' : ''),
    row: (t, sub, tag, flag, on, seal) => '<div class="g-r"><span class="tick' + (on ? ' on' : '') + '"><i>' + CHECK + '</i></span><span class="tx"><span' + (on ? ' class="struck"' : '') + '>' + t + '</span>' + (sub ? '<small>' + sub + '</small>' : '') + '</span>' + (seal || '') +
      (tag ? tagHtml(tag) : '') + (flag === undefined ? '' : FLAG(flag)) + '</div>',
    card: (title, body, btns) => '<div class="g-card"><b>' + title + '</b>' + body + (btns ? '<div class="two">' + btns.map(b => '<span class="btn">' + b + '</span>').join('') + '</div>' : '') + '</div>'
  };
  const say = t => '<p class="say">' + t + '</p>';
  const eg = list => list.map(h => '<div class="help"><code>' + h[0] + '</code><span>' + h[1] + '</span></div>').join('');
  const tools = list => list.map(t => '<div class="g-t"><svg class="li-ic" viewBox="0 0 24 24" aria-hidden="true">' + ICON[t[0]][1] + '</svg><b>' + ICON[t[0]][0] + '</b><span>' + t[1] + '</span></div>').join('');

  function guideParts() {
    const D = DEMO, T = tones(), at6 = label(today() + ' 18:00');      // 例子用今天的日期
    const him = esc(mateName()), mine = whoBadge(S.me.name, S.me.name), his = whoBadge(mateName(), mateName());
    return {
      first: [
        ['想到就傳', '照平常傳 LINE 的樣子打，不用選功能，也不用打開網頁。看到「記好了」就是存好了。',
          D.chat([D.me('修浴室燈'), D.bot('記好了')])],
        ['要提醒，就寫幾點', '寫了時間就會提醒你，不用另外設定。',
          D.chat([D.me('1800 領蛋糕'), D.bot(at6 + ' 提醒你：領蛋糕', ['不用提醒', '改提醒'])])],
        ['要看、要找，回聊天室', '按「待辦」泡泡，或打「待辦」，會跳出卡片。做完就點圓圈。找以前的，打「找」加一個空格，再加關鍵字。',
          D.chat([D.me('待辦')]) + D.card('待辦', D.row('領蛋糕', at6 + '・今天', '家庭', '') + D.row('修浴室燈', '沒有期限', '', '')) + D.chat([D.me('找 蛋糕')])]
      ],
      more: [
        ['每天會用到', [
          ['when', '什麼寫法會提醒', eg([['1100 訂便當', '11:00 提醒'], ['明天下午3點 打電話', '明天 15:00 提醒'], ['2小時後 收衣服', '2 小時後提醒'], ['交報告 12/31 前3天', '12/28 提醒'], ['12/14 12345678', '只當紀錄，不提醒']]) +
            say('四位數的時間要放最前面，或接在日期後面。只寫幾點、今天又已經過了，會排到明天。') +
            say('只有日期的，會當成那天的紀錄。想要提醒，就加上幾點、「前3天」，或在前面寫「提醒我」。沒寫幾點的，在' + remindAt() + '提醒，可以到「我的」改。') +
            say('機器人猜錯了，按「不用提醒」或「改提醒」泡泡。')],
          ['late', '提醒會準時嗎', D.card('記得這件事', D.row('領蛋糕', at6 + '・時間到了', '', ''), ['明天再提醒', '看待辦']) +
            say('機器人每 5 分鐘檢查一次，所以可能晚幾分鐘。要趕車、關火這種一分鐘都不能晚的，請用手機鬧鐘。') +
            say('提醒就是一則 LINE 訊息。手機靜音，或這個聊天室關了通知，就不會響。') +
            say('時間過了還沒打勾，接下來 3 天每天會再提醒一次，之後每 7 天一次。不想再收到，就打勾或刪除。')],
          ['done', '做完、改內容、刪除', D.card('', D.row('修浴室燈', '沒有期限', '', undefined, true)) +
            say('<b>做完：</b>點圓圈。紀錄會留在待辦網頁最下面的「已完成」，再點一次勾勾就放回待辦。') +
            say('<b>改內容：</b>點那一筆的文字，改好按右下角的黑色箭頭。') +
            '<div class="g-sw"><div class="g-r"><span class="tick"><i></i></span><span class="tx"><span>舊的事</span><small>沒有期限</small></span></div><em>刪除</em></div>' +
            say('<b>刪除：</b>在網頁裡把那一筆往左滑，按「刪除」。5 秒內可以按「復原」，過了就找不回來。')],
          ['find', '找以前記的', eg([['找 5678', '號碼的其中幾碼'], ['找 12/14', '那一天的紀錄'], ['找 冷氣 電話', '兩個詞都要有']]) +
            say('待辦網頁最上面也能搜尋，待辦、已完成、資料、連結和照片的說明會一起找。')],
          ['ask', '提醒另一個人', D.chat([D.me('提醒' + him + ' 1800 領蛋糕'), D.bot(at6 + ' 提醒' + him + '：領蛋糕<br>' + him + '現在就看得到這一筆，做完會通知你', ['改成提醒我', '改提醒'])]) +
            say('要提醒兩個人，寫「提醒我和' + him + '」。也可以點開一筆，按時鐘圖示，在「提醒誰」選。') +
            say('選了對方，這一筆對方就看得到。提醒會寫是誰交代的；對方打勾後，幾分鐘內會通知你。') +
            say('提醒兩個人會用掉 2 則 LINE 免費訊息，提醒一個人是 1 則。') + (S.me.mate ? '' : say('<b>' + him + '還沒加入，現在提醒不到。</b>加入之後就可以用。'))],
          ['own', '個人和共同', say('平常記的只有自己看得到。買東西的清單一直是兩個人共用。') +
            D.chat([D.me('週六大掃除'), D.bot('記好了', ['設成共同'])]) + D.card('', D.row('週六大掃除', '沒有期限', '', '', false, mine)) +
            say('有名字圓章的，就是兩個人都看得到的，裡面是記的人名字的第一個字。點開那一筆，會寫完整的名字和時間。') +
            say('剛傳完，按「設成共同」泡泡；之後要改，點開那一筆，按右下角的「個人」。改成共同後，兩個人都看得到、都能改，也都會收到提醒。') +
            say('想要一記下來就是共同的，到「我的」改「新記的預設」。')]
        ]],
        ['想存東西', [
          ['pic', '照片，和下載回手機', D.chat([D.me('（照片）'), D.bot('照片記好了。接著打一句，就是它的說明', ['要買的', '設成共同']), D.me('冷氣保固卡')]) +
            say('3 分鐘內打的下一句，會變成照片的說明，之後就找得到。') +
            say('<b>下載：</b>收藏 › 照片，點一張，按「下載」。iPhone 選「儲存影像」；有些手機會改用瀏覽器打開，再按「下載到手機」。') +
            say('聊天室只存文字和照片，影片、語音和檔案不會存。檔案請加在附件。')],
          ['link', '連結和備註', D.chat([D.me('https://example.com'), D.bot('記好了', ['寫備註', '設成共同']), D.me('想買的書櫃')]) +
            say('網址會放在「收藏」的「連結」，不算待辦。按「寫備註」，下一句就是它的備註。') +
            say('之後要補或改，按連結右邊的筆。幫它加上日期，就會出現在待辦。')],
          ['doc', '一次貼很多字', say('一次貼好幾行，或超過 100 個字，會存成一篇「資料」，在「收藏」裡看，打「資料」也可以。資料不會提醒。') +
            say('每一行開頭都是日期的，會自動一行記一筆。')],
          ['buy', '買東西', D.chat([D.me('買 濕紙巾 牛奶*4')]) + D.card('要買的東西', D.row('濕紙巾', '', '', undefined, false, mine) + D.row('牛奶 × 4', '', '', undefined, false, his)) +
            say('用空格分開，一次可以加好幾樣。買到了就點圓圈，另一個人也會看到。') +
            say('右邊的圓章是誰加的：和「我的」頭像同色的是你，深色的是另一個人。') +
            say('<b>加照片：</b>在買東西按 ＋，再按「加照片」。已經在清單上的，點開那一樣也能加、換或拿掉。') +
            say('在聊天室傳照片後，按「要買的」泡泡，下一句就是品名。以前存的，到收藏 › 照片點開，按「要買的」。放進去後，兩個人都看得到那張照片。買到了照片也會留著，在收藏裡找得到。')]
        ]],
        ['想整理時', [
          ['tag', '標籤和旗幟', D.chat([D.me('#家庭 1/1 遛狗')]) + D.card('', D.row('遛狗', '1/1（五）', '家庭', 'red')) +
            say('<b>標籤：</b>打 # 加名稱，前後用空格隔開；也可以點開一筆，在右上角選。待辦網頁上面可以只看一種標籤。') +
            say('<b>改顏色、改名：</b>到「我的」的「管理標籤」。改名會連舊的一起改。') +
            say('<b>旗幟：</b>點旗子選紅、藍綠或綠。三種顏色代表什麼，自己決定就好。')],
          ['cal', '日曆的星星', '<div class="g-st">' + ['1 件', '2 件', '3 件', '4 件以上'].map((t, i) => '<span>' + starSvg(30, i + 1, T[i + 1], T[i + 1], 1.8) + t + '</span>').join('') + '<span>' + starSvg(30, 1, '#fff', LATE, 4) + '過期</span></div>' +
            say('星星的角越多，那天的事越多。點日期，下面會列出那天要做的。')],
          ['edit', '編輯畫面的圖示', tools([['clock', '選日期、幾點、多久前提醒'], ['rep', '每天、每週、每月。做完會自動排下一次'], ['attach', '照片或檔案，一個最大 10 MB，最多 10 個'], ['keep', '存成資料，不再是待辦'], ['del', '會再問一次才刪']]) +
            say('圖示變黑、多一個小點，代表已經設定了。「新增子任務」可以把一件事拆成幾步。')]
        ]],
        ['遇到狀況', [
          ['gone', '下面的泡泡不見了', say('這是 LINE 的設計：泡泡只跟著最新一則回覆，再傳訊息就會收起來。打「待辦」，泡泡就回來了。')],
          ['miss', '不確定有沒有記到', say('打「待辦」，卡片下面會寫「你今天記了幾筆」。傳了卻沒有任何回覆，就再傳一次。')],
          ['pass', '密碼可以記嗎', say('請不要。看起來像密碼的句子，機器人不會存，也會請你把那則訊息收回。')]
        ]]
      ]
    };
  }

  /** 待辦頁下半部。打字搜尋時只重畫這一塊，鍵盤才不會收起來 */
  function foundHtml() {
    const ok = n => (S.who === '全部' || n.shared === (S.who === '共同')) && (S.tag === '全部' || n.tag === S.tag) && hit(n, S.word);
    const open = todos().filter(ok);
    const done = S.notes.filter(n => n.kind === '記事' && isClosed(n) && ok(n)).sort((a, b) => (a.doneAt > b.doneAt ? -1 : 1));
    let out = GROUPS.map((t, i) => {
      const rows = open.filter(n => groupOf(n) === i).sort(i < 2 ? byDate : byNew);
      return rows.length ? '<section class="card"><h2 class="gh"><span>' + t + '</span><span>' + rows.length + ' 件</span></h2>' + rows.map(rowHtml).join('') + '</section>' : '';
    }).join('') || '<p class="none">這裡沒有還沒完成的事</p>';
    // 搜尋時資料、照片、買東西也一起找，不用先想它放在哪一頁
    const other = S.word.trim() ? S.notes.filter(n => (n.kind === '資料' || n.kind === '照片' || (isLink(n) && isOpen(n)) || (n.kind === '買' && isOpen(n))) && ok(n)).sort(byNew) : [];
    if (other.length) {
      out += '<section class="card"><h2 class="gh"><span>其他地方</span><span>' + other.length + ' 筆</span></h2>' + other.map(n =>
        '<div class="row"><button class="body" data-' + (n.kind === '照片' ? 'pic' : 'edit') + '="' + n.id + '"><span class="tx"><span>' + esc(nameOf(n)) + '</span><small>' + (isLink(n) ? '連結' : n.kind) + '・' + label(n.at.slice(0, 10)) + '</small></span></button></div>').join('') + '</section>';
    }
    const show = S.showDone || (S.word.trim() && done.length);
    if (done.length) {
      out += '<section class="card"><button class="gh" id="showDone" aria-expanded="' + !!show + '"><span>已完成</span><span>' + done.length + ' 件' + DOWN + '</span></button>' +
        // 打了勾的圓圈再點一次就是還原，和打勾是同一個動作
        (show ? '<div id="doneRows">' + done.map(n => swipeHtml(n.id, '<div class="row"><button class="tick on" data-undo="' + n.id + '" aria-label="還原"><i>' + CHECK + '</i></button>' +
          '<button class="body" data-edit="' + n.id + '"><span class="tx"><span class="struck">' + esc(nameOf(n)) + '</span><small>' +
          esc(label(n.doneAt.slice(0, 10)) + '・' + n.doneBy + (n.status === '不做了' ? ' 決定不做了' : ' 完成')) + '</small></span></button></div>')).join('') + '</div>' : '') + '</section>';
    }
    return out;
  }

  /** 展開或收起「已完成」：高度慢慢變，箭頭跟著轉 */
  function toggleDone() {
    if (S.word.trim()) return;                                  // 搜尋時一定會列出來，不用收
    const opening = !S.showDone;
    S.showDone = opening;
    if (opening) draw();
    const box = $('#doneRows'), arrow = $('#showDone svg');
    if (!MOTION || !box || !box.animate) return draw();
    const h = [{ height: '0px', opacity: 0 }, { height: box.offsetHeight + 'px', opacity: 1 }], r = [{ transform: 'rotate(0deg)' }, { transform: 'rotate(180deg)' }];
    const opt = { duration: 260, easing: 'cubic-bezier(.3, .5, .3, 1)', fill: opening ? 'none' : 'forwards' };
    box.style.overflow = 'hidden';
    arrow.animate(opening ? r : r.slice().reverse(), opt);
    box.animate(opening ? h : h.slice().reverse(), opt).onfinish = () => { if (S.showDone === opening) draw(); };
  }

  function docsHtml() {
    const docs = S.notes.filter(n => n.kind === '資料').sort(byNew);
    return docs.map(n => {
      const lines = n.text.split('\n'), title = lines[0].slice(0, 60);
      const full = (lines[0].length > 60 ? n.text : lines.slice(1).join('\n')).trim();
      const cut = full.split('\n').slice(0, 2).join('\n').slice(0, 80), more = full !== cut, open = S.openDocs[n.id];
      return swipeHtml(n.id, '<article class="card pad doc"><div class="top"><h2>' + esc(title) + (lines[0].length > 60 ? '…' : '') + '</h2><span>' + sealOf(n, 's') + label(n.at.slice(0, 10)) + '</span></div>' +
        (full ? '<p>' + esc(open ? full : cut + (more ? '…' : '')) + '</p>' : '') +
        '<div class="act">' + (more ? '<button class="link s" data-doc="' + n.id + '">' + (open ? '收起' : '看全部') + '</button>' : '<span></span>') + '<button class="link s" data-edit="' + n.id + '">編輯</button></div></article>', 'big');
    }).join('') || '<p class="none">還沒有資料。在聊天室一次貼好幾行文字，就會存在這裡。</p>';
  }

  /** 連結不用另外存：記過的內容裡有網址就會出現 */
  function linksHtml() {
    const list = [];
    S.notes.filter(n => n.kind !== '買').sort(byNew).forEach(n => splitLink(n.text).urls.forEach((u, i, all) => {
      let host = '';
      try { host = new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return; }
      const memo = splitLink(n.text).memo.split('\n')[0], name = memo || host;
      // 點主體打開網站，右邊的筆改備註。上面是備註、下面是網站，沒寫備註就提示可以寫
      const row = '<div class="row"><button class="lk" data-url="' + esc(u) + '"><i>' + esc(Array.from(name)[0].toUpperCase()) + '</i><span class="tx"><span>' + esc(name) + '</span><small>' + sealOf(n, 's') +
        esc([memo ? host : '還沒寫備註', label(n.at.slice(0, 10)), n.tag].filter(Boolean).join('・')) + '</small></span></button><button class="pen" data-edit="' + n.id + '" aria-label="' + (memo ? '改備註' : '寫備註') + '">' + PEN + '</button></div>';
      // 單純的連結才能左滑刪除。資料、待辦、照片裡的網址，左滑會把整篇一起刪掉，所以只能點筆進去
      list.push(isLink(n) && all.length === 1 ? swipeHtml(n.id, row, list.length ? '' : 'first') : row);
    }));
    return list.length ? '<section class="card" style="padding:2px 16px">' + list.join('') + '</section>' : '<p class="none">還沒有連結。傳有網址的訊息，就會出現在這裡。</p>';
  }

  function photosHtml() {
    const all = S.notes.filter(n => n.kind === '照片' || n.pic).sort(byNew), list = all.slice(0, S.pics);
    if (!list.length) return '<p class="none">還沒有照片。在聊天室傳照片，就會存在這裡。</p>';
    const days = list.map(n => n.at.slice(0, 10)).filter((d, i, a) => a.indexOf(d) === i);
    return days.map(d => {
      const rows = list.filter(n => n.at.slice(0, 10) === d);
      return '<section class="card"><h2 class="gh"><span>' + label(d) + '</span><span>' + rows.length + ' 張</span></h2><div class="pics">' + rows.map(n =>
        '<button data-pic="' + n.id + '">' + thumb(n.id) + '<small' + (n.text ? '' : ' class="muted"') + '>' + esc((n.kind === '買' ? (isOpen(n) ? '要買的・' : '買到了・') : '') + (firstLine(n) || (n.kind === '買' ? '還沒寫品名' : '沒寫說明'))) + '</small></button>').join('') + '</div></section>';
    }).join('') + (all.length > list.length ? '<button class="wide" id="morePics">看更早的照片（還有 ' + (all.length - list.length) + ' 張）</button>' : '');
  }

  /** 縮圖分批拿，一次 9 張；拿到就直接貼上去，不重畫整頁 */
  let loadingPics = false;
  async function loadThumbs() {
    if (loadingPics) return;
    loadingPics = true;
    try {
      for (;;) {
        const ids = $$('[data-im]').map(x => x.dataset.im).filter(id => S.thumbs[id] === undefined).slice(0, 9);
        if (!ids.length) break;
        const got = await api('thumbs', { ids: ids });
        ids.forEach(id => {
          S.thumbs[id] = got[id] || '';
          if (got[id]) $$('[data-im="' + id + '"]').forEach(el => { el.style.backgroundImage = 'url(' + got[id] + ')'; });
        });
      }
    } catch (e) { toast('照片沒有載入：' + e.message); }
    loadingPics = false;
  }

  /** 點照片放大 */
  async function viewPhoto(id) {
    const n = S.notes.find(x => x.id === id);
    if (!n) return;
    const buy = n.kind === '買', inEdit = !!S.ed;                  // 從編輯畫面點開的只能看和下載，才不會蓋掉正在改的內容
    const v = document.createElement('div');
    v.className = 'viewer';
    v.innerHTML = '<div class="im">' + (S.thumbs[id] ? '<img alt="" src="' + S.thumbs[id] + '">' : spin('載入中')) + '</div><div class="cap">' + esc(n.text || (buy ? '還沒寫品名' : '沒寫說明')) + '<small>' + (n.shared ? sealOf(n, 's') + esc(n.by) + '・' : '') + label(n.at.slice(0, 16)) + '</small></div>' +
      (inEdit || (buy && !isOpen(n)) ? '' : '<div class="one1"><button class="btn" id="vBuy">' + (buy ? '改回照片' : '要買的') + '</button></div>') +
      '<div class="two' + (inEdit ? ' b2' : '') + '">' + (inEdit ? '' : '<button class="btn" id="vEdit">編輯</button>') + '<button class="btn" id="vSave" disabled>下載</button><button class="btn" id="vShut">關閉</button></div>';
    document.body.appendChild(v);
    v.onclick = e => e.stopPropagation();
    $('#vShut', v).onclick = () => v.remove();
    if (!inEdit) $('#vEdit', v).onclick = () => { v.remove(); openEdit(n); };
    if ($('#vBuy', v)) $('#vBuy', v).onclick = e => swapBuy(n, e.target, v);
    try {
      const d = await api('photo', { id: id });
      const img = document.createElement('img');
      img.alt = n.text;
      img.src = d.src;
      $('.im', v).replaceChildren(img);
      const file = toFile(d.src, n);
      $('#vSave', v).disabled = false;
      $('#vSave', v).onclick = () => savePhoto(n, file);
    } catch (e) { toast(e.message); }
  }

  /** 照片放進買東西，或改回照片。個人的照片放進去對方就看得到，所以先講清楚，再按一次才放 */
  async function swapBuy(n, btn, v) {
    const buy = n.kind === '買';
    if (!buy && !n.shared && !btn.dataset.sure) {
      btn.dataset.sure = '1';
      btn.textContent = mateName() + (S.me.mate ? '會看到這張照片，確定放' : '加入後會看到這張照片，確定放');
      return;
    }
    const say = btn.textContent;
    busyBtn(btn, '處理中');
    try {
      const got = await api(buy ? 'topic' : 'tobuy', { id: n.id });
      patch(n.id, got);
      v.remove();
      draw();
      toast(!buy ? '放進買東西了' : got.shared ? '改回照片了' : '改回照片了，只有自己看得到');
      if (!buy && !got.text) openEdit(got);                     // 還沒有品名，直接打開讓人寫；不寫也已經放好了
    } catch (e) { btn.disabled = false; btn.textContent = say; toast(e.message); }
  }

  /** 圖片文字編碼 → 檔案，檔名是日期加說明 */
  function toFile(src, n, as) {
    const m = src.match(/^data:([^;]+);base64,(.*)$/), raw = atob(m[2]), bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const name = as || '隨手記_' + n.at.slice(0, 10) + (n.text ? '_' + firstLine(n).replace(/[\\/:*?"<>|]/g, ' ').slice(0, 20) : '') + (m[1] === 'image/png' ? '.png' : '.jpg');
    return new File([bytes], name, { type: m[1] });
  }

  /**
   * 下載照片回手機。LINE 裡的網頁不支援一般的下載連結，所以分兩種：
   *   (1) 手機支援分享檔案（多半是 iPhone）：叫出系統選單，選「儲存影像」
   *   (2) 不支援（多半是 Android）：用手機的瀏覽器打開 save.html 下載
   * https://developers.line.biz/en/docs/liff/differences-between-liff-browser-and-external-browser/
   */
  async function savePhoto(n, file, fid) {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) {
        if (e.name === 'AbortError') return;                     // 使用者自己關掉選單
      }
    }
    try {
      const t = await api('ticket', fid ? { id: n.id, fid: fid } : { id: n.id });
      // 下載碼放在 # 後面，不會送到放網頁的伺服器
      liff.openWindow({ url: new URL('save.html', location.href).href.replace(/[?#].*$/, '') + '#' + t.ticket, external: true });
    } catch (e) { toast(e.message); }
  }

  /** 看附件：圖片直接顯示，其他檔案只能下載後用手機的 App 開 */
  async function viewFile(n, f) {
    const v = document.createElement('div'), pic = /^image\//.test(f.type);
    v.className = 'viewer';
    v.innerHTML = '<div class="im">' + spin('載入中') + '</div><div class="cap">' + esc(f.name) + '</div><div class="two" style="grid-template-columns:1fr 1fr"><button class="btn" id="vSave" disabled>下載</button><button class="btn" id="vShut">關閉</button></div>';
    document.body.appendChild(v);
    v.onclick = e => e.stopPropagation();
    $('#vShut', v).onclick = () => v.remove();
    try {
      const d = await api('file', { id: n.id, fid: f.id });
      const img = document.createElement('img');
      img.alt = f.name;
      img.onerror = () => { $('.im', v).textContent = '這個格式不能直接看，請按下載'; };
      if (pic) { img.src = d.src; $('.im', v).replaceChildren(img); } else $('.im', v).textContent = '按下載，用手機的 App 打開';
      const file = toFile(d.src, n, f.name);
      $('#vSave', v).disabled = false;
      $('#vSave', v).onclick = () => savePhoto(n, file, f.id);
    } catch (e) { $('.im', v).textContent = e.message; }
  }

  /* ==========================================================
   * 畫出目前這一頁，並接上按鈕
   * ========================================================== */
  /**
   * 切換動畫，樣子和家庭記帳一樣（動畫本身寫在 style.css）：
   *   in-r 從右邊滑入：右邊的分頁或選項、往裡一層、下個月　in-l 從左邊滑入：左邊的分頁或選項、返回、上個月
   *   in-f 往上浮出：只換內容、沒有左右之分　fade-in：小選單、第一次載入
   * 只在使用者按了東西時播放；背景更新資料只呼叫 draw()，畫面不會自己動
   */
  function play(el, name) {
    if (!el) return;
    el.classList.remove('in-r', 'in-l', 'in-f', 'fade-in', 'stars');
    void el.offsetWidth;                                        // 強制重新計算，同一個動畫才能重播
    el.classList.add(name);
  }
  /**
   * 會滑動的黑色方塊（標籤篩選、收藏分類）和黑色星星（日曆選到的日期）。
   * 每次都整頁重畫，舊的方塊會不見，所以做法是：重畫前用 pillAt() 記住舊位置，重畫後用 movePill() 從那裡滑到新位置
   */
  const MOTION = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;   // 手機開了「減少動態效果」就不滑
  const SLIDE = { duration: 340, easing: 'cubic-bezier(.34, 1.25, .5, 1)' };       // 稍微回彈，和編輯畫面的黑色滑塊同一種感覺
  function placePills() {
    $$('.bl-f, .cal:not(.pick)', app).forEach(box => {
      const on = $('button.on', box);
      if (!on) return;                                          // 選到的日期不在這個月
      const i = document.createElement('i');
      i.className = 'pill';
      const c = on.classList.contains('late') ? LATE : INK;
      if (on.dataset.day) i.innerHTML = starSvg(44, on.dataset.k, c, c, 1.8);   // 日曆：幾角星看那天有幾件
      i.style.cssText = 'left:' + on.offsetLeft + 'px;top:' + on.offsetTop + 'px;width:' + on.offsetWidth + 'px;height:' + on.offsetHeight + 'px';
      box.prepend(i);
    });
  }
  function pillAt() {
    const i = $('.pill', app);
    return i && { x: i.offsetLeft, y: i.offsetTop, w: i.offsetWidth };
  }
  function movePill(was) {
    const i = $('.pill', app);
    if (!was || !i || !MOTION || !i.animate) return;
    const on = $('button.on', i.parentNode);
    const from = { transform: 'translate(' + (was.x - i.offsetLeft) + 'px,' + (was.y - i.offsetTop) + 'px)', width: was.w + 'px' };
    const to = { transform: 'translate(0px,0px)', width: i.offsetWidth + 'px' };
    i.animate([from, to], SLIDE);
    // 字跟著方塊慢慢變白，方塊還沒到之前才看得到字
    ($('b', on) || on).animate([{ color: INK }, { color: '#fff' }], { duration: 220 });
  }
  /** 主題色卡片上的數字往上跳，算法和家庭記帳相同。from 是舊的數字；沒有舊的就從 0 開始 */
  const heroNums = () => $$('.hero .n', app).map(el => Number(el.dataset.n));
  function rollNums(from) {
    if (!MOTION) return;
    $$('.hero .n', app).forEach((el, i) => {
      const a = from && from[i] !== undefined ? from[i] : 0, z = Number(el.dataset.n), t0 = performance.now();
      if (a === z) return;
      el.textContent = a;
      const step = t => {
        const p = Math.min(Math.max(t - t0, 0) / 700, 1);
        el.textContent = Math.round(a + (z - a) * (1 - Math.pow(1 - p, 3)));   // 先快後慢
        if (p < 1 && el.isConnected) requestAnimationFrame(step);              // 畫面重畫過，舊的就停掉
      };
      requestAnimationFrame(step);
    });
  }
  /**
   * 重畫後，還在的那幾列從舊位置平順移到新位置，不會突然跳。
   * paint 是真正重畫的函式；key 用來認出重畫前後的同一列
   */
  function glide(sel, key, paint) {
    const was = {};
    $$(sel).forEach(el => { was[key(el)] = el.getBoundingClientRect().top; });
    paint();
    if (!MOTION) return;
    $$(sel).forEach(el => {
      const dy = was[key(el)] - el.getBoundingClientRect().top;                // 新出現的列算出來是 NaN，不用動
      if (dy && el.animate) el.animate([{ transform: 'translateY(' + dy + 'px)' }, { transform: 'translateY(0px)' }], { duration: 300, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    });
  }
  const ROWS = '#app .swr, #app :not(.swr) > .row';            // 可以左滑的外框，和不能左滑的列
  const rowKey = el => ($('[data-edit]', el) || { dataset: {} }).dataset.edit || el.textContent;
  /** 收起「全部／個人／共同」選單：重畫後補一個舊選單，讓它淡出 */
  function drawClosing() {
    const old = $('.pop', app);
    draw();
    if (!old || !MOTION || !$('.hero', app)) return;
    old.classList.add('bye');
    old.classList.remove('open');
    $('.hero', app).appendChild(old);
    setTimeout(() => old.remove(), 180);
  }

  /** 新選的在舊的右邊就從右邊滑入，在左邊就從左邊 */
  const side = (list, from, to) => (list.indexOf(to) < list.indexOf(from) ? 'in-l' : 'in-r');
  const TABS = ['list', 'cal', 'buy', 'keep', 'me'];

  /** 底部的「返回」移到頁面外面。留在 #app 裡，滑動時手機會把它算在頁面裡，按鈕會跟著跳 */
  function placeBar() {
    $$('body > .savebar').forEach(b => b.remove());
    const bar = $('.savebar', app);
    if (bar) document.body.appendChild(bar);
  }

  function draw() {
    if (HALF || !S.notes) return;
    document.documentElement.style.setProperty('--accent', accent());
    const typing = document.activeElement && document.activeElement.id === 'word';
    const bar = $('.bl-f', app), left = bar ? bar.scrollLeft : 0;   // 標籤很多時，重畫後要停在原本捲到的地方
    if (typing) $('#found').innerHTML = foundHtml();            // 正在打字：只換下面的結果
    else app.innerHTML = PAGES[S.page]();
    placeBar();
    if (!typing) {
      placePills();
      if ($('.bl-f', app)) $('.bl-f', app).scrollLeft = left;
    }
    const tab = SUBS.includes(S.page) ? 'me' : S.page;
    $$('.tabbar button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    $('.tabbar').hidden = SUBS.includes(S.page);
    $('.tabbar .line').style.transform = 'translateX(' + TABS.indexOf(tab) * 100 + '%)';   // 短線滑過去，速度寫在 style.css
    $('#add').hidden = !(S.page === 'list' || S.page === 'buy');
    $('#add').setAttribute('aria-label', S.page === 'buy' ? '加要買的東西' : '記一筆');
    if ($('[data-im]', app)) loadThumbs();                      // 收藏的照片、買東西裡有照片的
  }
  function go(page) {
    const from = S.page;
    S.page = page;
    S.whoOpen = false;
    // 用 replaceState，不新增瀏覽紀錄；登入完成前不能改網址，會洗掉 LINE 放在 # 後面的登入資料
    if (S.ready) history.replaceState(null, '', location.pathname + '?p=' + (page === 'help' ? 'me' : page));
    draw();
    SC.scrollTop = 0;
    if (page !== from) rollNums();
    if (page === 'cal' && page !== from) play($('.cal', app), 'stars');
    if (page !== from) play(app, SUBS.includes(page) ? 'in-r' : SUBS.includes(from) ? 'in-l' : side(TABS, from, page));
    if (S.ready && Date.now() - S.fetched > 60000) refresh().then(draw).catch(() => {});   // 超過 1 分鐘就在背景更新
  }

  /** 所有點擊集中在這裡處理：看被點的東西帶著哪個 data- 屬性 */
  function onTap(e) {
    const b = e.target.closest('button');
    // 有一列滑開著：點別的地方先收回去；點到的如果是某一列，這一下只收回，不打開編輯
    if (!(b && b.dataset.del) && (swEl || Date.now() - swShut < 600)) {
      const open = !swEl || swEl.isConnected;                   // 畫面重畫過，那一列已經不在，就當成平常的點
      closeSwipe(swEl);
      swShut = 0;
      if (open && e.target.closest('.swr')) return;
    }
    if (S.whoOpen && !(b && (b.id === 'who' || b.dataset.who))) { S.whoOpen = false; drawClosing(); if (!b) return; }
    if (!b) return;
    const d = b.dataset, find = id => S.notes.find(n => n.id === id);
    if (d.del) { swEl = null; return drop(d.del); }
    if (d.tab) return go(d.tab);
    if (d.go) return go(d.go);
    if (d.guide) {                                              // 手冊的段落：原地展開，不重畫，才看得到滑開
      const open = S.guide[d.guide] = !S.guide[d.guide];
      b.setAttribute('aria-expanded', open);
      return void b.parentNode.classList.toggle('open', open);
    }
    if (d.done) { b.classList.add('on'); b.closest('.row').classList.add('go'); return void setTimeout(() => finish(d.done), 220); }   // 先看到打勾再收起來
    if (d.undo) { b.classList.remove('on'); return void setTimeout(() => restore(d.undo), 180); }   // 先看到勾勾拿掉
    if (d.flag) {
      const n = find(d.flag);
      return n && flagMenu(b, flagOf(n), f => { if (f !== flagOf(n)) change(n.id, Object.assign({}, find(n.id), { flag: f }), 'save', { id: n.id, flag: f }); });
    }
    if (d.edit) return find(d.edit) && openEdit(find(d.edit));
    if (d.pic) return viewPhoto(d.pic);
    if (d.who) { const was = heroNums(); S.who = d.who; S.whoOpen = false; drawClosing(); rollNums(was); return play($('#found'), 'in-f'); }
    if (d.tag || d.keep) {
      const was = pillAt(), old = d.tag ? S.tag : S.keep, to = d.tag || d.keep;
      if (old === to) return;                                   // 按同一個就不用動
      if (d.tag) S.tag = to; else S.keep = to;
      draw();
      movePill(was);
      return play($(d.tag ? '#found' : '#kept'), side(d.tag ? ['全部'].concat(allTags()) : KEEPS, old, to));
    }
    if (d.doc) { S.openDocs[d.doc] = !S.openDocs[d.doc]; return draw(); }
    if (d.day) {
      const was = pillAt(), old = S.day;
      if (old === d.day) return;
      S.day = d.day;
      draw();
      movePill(was);
      return play($('#dayList'), old < d.day ? 'in-r' : 'in-l');
    }
    if (d.month) { S.month = monthAdd(S.month, Number(d.month)); draw(); play($('.cal', app), d.month > 0 ? 'in-r' : 'in-l'); return $('.cal', app).classList.add('stars'); }
    if (d.url) return liff.openWindow({ url: d.url, external: false });
    if (d.theme) return setMe('theme', d.theme);
    if (d.share !== undefined) return !!d.share !== !!S.me.share && setMe('share', !!d.share, d.share ? '之後新記的，兩個人都看得到' : '之後新記的，只有自己看得到');
    if (b.id === 'setAt') return openSet('at');
    if (b.id === 'setTags') return openSet('manage');
    if (b.id === 'who') { S.whoOpen = !S.whoOpen; if (!S.whoOpen) return drawClosing(); draw(); return $('.pop', app).classList.add('open'); }
    if (b.id === 'showDone') return toggleDone();
    if (b.id === 'morePics') { S.pics += 27; return draw(); }
    if (b.id === 'back') return go('me');
    if (b.id === 'add') return openEdit(S.page === 'buy' ? { kind: '買', text: '' } : { kind: '記事', text: '' });
  }
  /** 主題色、新記的預設：按了馬上換，存不成再換回來。key 同時是後台的功能名稱和欄位名稱 */
  async function setMe(key, value, said) {
    const old = S.me[key], one = {};
    one[key] = value;
    S.me = Object.assign({}, S.me, one);
    S.seq++;
    draw();
    try { await api(key, one); persist(); if (said) toast(said); } catch (e) { S.me[key] = old; draw(); toast(e.message); }
  }

  /* ==========================================================
   * 編輯畫面（滿頁裡的下半部，或半頁 LIFF 的整個畫面）
   * 最上面一列是日期、標籤、旗幟；中間是標題、子任務、附件；底部一排工具和送出鈕。
   * 工具打開的是從下面滑出的面板（E.pan），面板裡改的先放在 S.ed，按送出才存。
   * S.ed（E）裡：old 是原本那一筆（新增時沒有），add 是還沒上傳的附件，fdel 是要拿掉的附件編號，其他是目前畫面上的值
   * ========================================================== */
  const ICON = {
    clock: ['日期和提醒', '<circle cx="12" cy="12.5" r="8"/><path d="M12 8v4.8l3.2 1.9M5 3.8L3 5.8M19 3.8l2 2"/>'],
    rep: ['重複', '<path d="M19.5 10.5A7.6 7.6 0 0 0 5.6 8.2M4.5 13.5a7.6 7.6 0 0 0 13.9 2.3M5.2 4.2v4.2h4.2M18.8 19.8v-4.2h-4.2"/>'],
    attach: ['加附件', '<path d="M8 7.5v8.3a4 4 0 0 0 8 0V6.6a2.7 2.7 0 0 0-5.4 0v8.6a1.3 1.3 0 0 0 2.7 0V8"/>'],
    share: ['分享到 LINE', '<path d="M20 4L3.8 10.2l6.4 3.2L20 4zM20 4l-4.6 15.5-5.2-6.1v5"/>'],
    keep: ['移到收藏', '<path d="M4 9.5h16v9.5H4zM6.5 9.5V6h11v3.5M12 12v4.2M9.9 14.4l2.1 2 2.1-2"/>'],
    del: ['刪除這筆', '<path d="M5 7h14M9.5 7V4.5h5V7M7 7l.8 12.5h8.4L17 7M10.3 10.5v5.5M13.7 10.5v5.5"/>']
  };
  const UP = '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 22 22"><path d="M11 18V4.5M5.2 10L11 4.2 16.8 10" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const TICK = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 12 12"><path d="M2 6.3L5 9L10 3" fill="none" stroke="#141414" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const X2 = '<svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16"><path d="M3 3L13 13M13 3L3 13" fill="none" stroke="#8a8a8a" stroke-width="1.7" stroke-linecap="round"/></svg>';
  /** 會存起來的內容，用來比較有沒有改過 */
  /** 時間到提醒誰：me 自己、mate 對方、both 兩個人。個人的一定是自己，共同的沒有指定就是兩個人 */
  const whoOf = n => (!n.shared ? 'me' : n.who || 'both');
  /** 寫成一句話用的：「你」「宇辰」「你和宇辰」 */
  const whoSay = n => ({ me: '你', mate: mateName(), both: S.me.mate ? '你和' + mateName() : '你' }[whoOf(n)]);
  const core = E => JSON.stringify([E.text, E.due, E.rule, E.rep, E.tag, E.flag, E.shared, E.who, cleanSub(E.sub), E.add.length, E.fdel, !!E.pdel]);
  const cleanSub = list => list.map(x => ({ t: x.t.replace(/\s+/g, ' ').trim(), ok: !!x.ok })).filter(x => x.t);
  /** 能不能分享到 LINE：要在 LINE 裡，而且後台啟用過；不能用就不放圖示 */
  const canSend = () => { try { return !!liff.isApiAvailable && liff.isApiAvailable('shareTargetPicker'); } catch (e) { return false; } };

  /** 「我的」裡的設定：只打開一個面板，沒有編輯畫面。alone 就是這種情況，返回時直接關掉 */
  function openSet(name) {
    S.ed = { alone: true, pan: '', at: S.me.at || '08:00' };
    $$('.mask').forEach(m => m.remove());
    const m = document.createElement('div');
    m.className = 'mask';
    m.innerHTML = '<button class="shut" aria-label="關閉"></button>';
    document.body.appendChild(m);
    m.onclick = onEditTap;
    m.addEventListener('input', onEditInput);
    openPan(name);
  }
  function openEdit(n, draft) {
    S.ed = draft || { id: n.id || '', kind: n.kind, text: n.text, due: n.id ? dateOf(n) : '', rule: n.rule || '', rep: n.rep || '', tag: n.tag || '', flag: flagOf(n), shared: n.id ? !!n.shared : !!S.me.share, who: whoOf(n.id ? n : { shared: !!S.me.share }),
      sub: (n.sub || []).map(x => ({ t: x.t, ok: x.ok })), files: n.files || [], fdel: [], pan: '', cal: '', old: n.id ? n : null };
    const E = S.ed;
    E.who = E.who || whoOf(E);                                  // 更新前留下的草稿沒有這一欄
    E.add = [];                                                 // 檔案存不進草稿，重新登入後要再選一次
    E.pan = '';
    // 有網址的記事：輸入框只放備註，網址列在下面，改備註就不會動到網址
    const link = E.kind === '記事' && E.old ? splitLink(E.old.text) : { urls: [] };
    if (link.urls.length && !E.urls) { E.urls = link.urls; E.text = link.memo; E.memo = link.memo; }
    if (!draft) E.snap = core(E);
    $$('.mask').forEach(m => m.remove());
    closeFlag();
    const isBuy = E.kind === '買', m = document.createElement('div');
    m.className = 'mask';
    m.innerHTML = '<button class="shut" aria-label="關閉"></button><div class="sheet" role="dialog" aria-label="編輯"><div class="hd"><span>' + (E.id ? '編輯' : isBuy ? '加要買的東西' : '記一筆') + '</span><button class="x" aria-label="關閉">' + CROSS + '</button></div>' +
      '<div class="top1" id="top1"></div><div class="in"><label><span class="sr">內容</span><textarea class="ttl' + (E.kind === '資料' ? ' doc' : '') + '" id="text" rows="1" placeholder="' + (E.urls ? '寫備註，之後找得到' : E.kind === '照片' ? '寫一句說明，之後找得到' : isBuy ? (E.id ? '寫品名，例如 洗衣精' : '可以一次寫好幾樣，用空白隔開') : '要記什麼') + '">' + esc(E.text) + '</textarea></label>' +
      (E.urls || []).map(u => '<button class="url" data-open="' + esc(u) + '">' + esc(u) + '</button>').join('') +
      '<div id="more"></div></div><div class="ft" id="ft"></div></div><input type="file" id="pick" hidden ' + (isBuy ? 'accept="image/*">' : 'multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip">');
    document.body.appendChild(m);
    const ta = $('#text', m);
    const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, E.kind === '資料' ? 260 : 200) + 'px'; };   // 跟著內容長高，再多就在框裡捲動
    drawEdit();
    ta.oninput = () => { E.text = ta.value; grow(); };
    grow();
    if (!E.id) ta.focus();
    m.onclick = onEditTap;
    m.addEventListener('input', onEditInput);
    m.addEventListener('keydown', onEditKey);
    $('#pick', m).onchange = e => addFiles(e.target);
  }
  function closeEdit() {
    closeFlag();
    if (HALF) return liff.isInClient() ? liff.closeWindow() : toast('可以關掉這一頁了');
    S.ed = null;
    $$('.mask').forEach(m => { m.classList.add('bye'); setTimeout(() => m.remove(), 220); });   // 先滑下去再拿掉
  }

  /** 畫出輸入框以外的部分。標題的輸入框不重畫，打字的游標才不會跑掉 */
  function drawEdit() { drawTop(); drawMore(); drawTools(); }
  function drawTop() {
    const E = S.ed, k = E.due ? daysTo(E.due) : 9, open = E.kind === '記事' && !(E.old && isClosed(E.old));
    const day = E.kind === '記事' ? (E.due ? (k === 0 ? '今天 ' : k === 1 ? '明天 ' : '') + label(E.due.slice(0, 10)) + (E.due.length > 10 ? ' ' + E.due.slice(11) : '') : '沒有期限') : E.kind === '買' ? '' : label((E.old ? E.old.at : now()).slice(0, 10));
    $('#top1').hidden = E.kind === '買';
    $('#top1').innerHTML = (open ? '<button class="day" data-pan="clock">' + esc(day) + '</button>' : '<span class="day" style="line-height:44px">' + esc(day) + '</span>') +
      '<button class="tb" data-pan="tag" aria-label="選標籤">' + (E.tag ? tagHtml(E.tag) : '<span class="tag no">未分類</span>') + '</button>' +
      (E.kind === '記事' ? '<button class="fl" id="eflag" aria-label="選旗幟顏色">' + FLAG(E.flag) + '</button>' : '');
  }
  const CAMERA = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 8.2h3.2l1.6-2.4h6.4l1.6 2.4H20v10.6H4z"/><circle cx="12" cy="13.2" r="3.3"/></svg>';
  /**
   * 買東西的照片：還沒有的是「加照片」，有的可以放大、換掉、拿掉。按送出才會真的存。
   * E.add 放新選的那一張（最多一張），E.pdel 是要拿掉原本的
   */
  function buyPicHtml(E) {
    const old = E.old, had = !!(old && old.pic), add = E.add[0];
    if (old && isClosed(old)) return had ? '<button class="pv" data-view="' + old.id + '" aria-label="放大照片">' + thumb(old.id) + '</button>' : '';
    if (!add && (!had || E.pdel)) {
      return '<button class="bp-add" id="bpick">' + CAMERA + '<span>加照片</span></button>' + (E.pdel ? '<p class="bp-say">按送出後，原本的照片會刪掉</p>' : '');
    }
    return '<div class="bp">' + (add ? '<span class="pv"><img class="im" alt="剛選的照片" src="' + add.url + '"></span>' : '<button class="pv" data-view="' + old.id + '" aria-label="放大照片">' + thumb(old.id) + '</button>') +
      '<div><button class="btn" id="bpick">換照片</button><button class="btn" id="bpdel">拿掉</button></div></div>' +
      (add && had ? '<p class="bp-say">按送出後，原本的照片會刪掉</p>' : add && !old ? '<p class="bp-say">有照片時，上面整句是一樣東西的名字，可以先不寫</p>' : '');
  }
  function drawMore() {
    const E = S.ed, old = E.old;
    let h = '';
    if (E.kind === '買') h += buyPicHtml(E);
    else if (old && old.kind === '照片') h += '<button class="pv" data-view="' + old.id + '" aria-label="放大照片">' + thumb(old.id) + '</button>';
    if (old && isClosed(old)) h += '<div class="frow"><span>' + old.status + '</span><span>' + esc(label(old.doneAt.slice(0, 16)) + '・' + old.doneBy) + '<button class="link" data-back="1">還原</button></span></div>';
    if (E.kind === '記事') {
      h += E.sub.map((x, i) => '<div class="sub"><button class="tick' + (x.ok ? ' on' : '') + '" data-sok="' + i + '" aria-label="完成子任務"><i>' + CHECK + '</i></button><input data-sub="' + i + '" class="' + (x.ok ? 'ok' : '') + '" value="' + esc(x.t) + '" maxlength="100" placeholder="輸入子任務" enterkeyhint="next" aria-label="子任務"><button class="sx" data-sx="' + i + '" aria-label="刪掉子任務">' + X2 + '</button></div>').join('') +
        (E.sub.length < 30 ? '<button class="addsub" id="sadd">＋ 新增子任務</button>' : '');
    }
    h += E.files.filter(f => !E.fdel.includes(f.id)).map(f => '<div class="file"><button data-file="' + esc(f.id) + '"><b>' + esc(f.name) + '</b></button><button class="sx" data-fx="' + esc(f.id) + '" aria-label="拿掉附件">' + X2 + '</button></div>').join('') +
      (E.kind === '買' ? [] : E.add).map((f, i) => '<div class="file"><span>' + (f.url ? '<img alt="" src="' + f.url + '">' : '') + '<b>' + esc(f.name) + '</b><small>按送出後上傳</small></span><button class="sx" data-ax="' + i + '" aria-label="拿掉附件">' + X2 + '</button></div>').join('');
    // 清單上只有一個字的圓章，完整的名字和時間寫在這裡
    if (old && (old.shared || old.kind === '買')) h += '<div class="by">' + whoBadge(old.by, old.by, 's') + '<span>' + esc(old.by + (old.kind === '買' ? '加的・' : '記的・') + label(old.at.slice(0, 16))) + (askedBy(old) ? '・' + esc(askedBy(old)) : '') + '</span></div>';
    $('#more').innerHTML = h;
    if ($('[data-im]', $('#more'))) loadThumbs();
  }
  function drawTools() {
    const E = S.ed, note = E.kind === '記事', open = note && !(E.old && isClosed(E.old));
    const files = E.files.length - E.fdel.length + E.add.length;
    const t = (k, set) => '<button class="t' + (set ? ' set' : '') + '" data-tool="' + k + '"' + (k === 'del' ? ' id="del"' : '') + ' aria-label="' + ICON[k][0] + (set ? '（設定過）' : '') + '"><svg aria-hidden="true" viewBox="0 0 24 24">' + ICON[k][1] + '</svg></button>';
    $('#ft').innerHTML = '<div class="tools">' + (open ? t('clock', E.due || E.rule) + t('rep', E.rep) : '') + (note || E.kind === '資料' ? t('attach', files) : '') +
      (E.id && E.kind !== '買' && E.kind !== '照片' && canSend() ? t('share') : '') + (E.id && open && !isLink(E.old) ? t('keep') : '') + (E.id ? t('del') : '') + '<span class="sp"></span>' +
      (E.kind === '買' ? '' : '<button class="own' + (E.shared ? ' on' : '') + '" id="own" role="switch" aria-checked="' + E.shared + '" aria-label="兩個人都看得到">' + (E.shared ? '共同' : '個人') + '</button>') +
      '<button class="send" id="save" aria-label="儲存">' + UP + '<span>儲存</span></button></div>';
  }

  /* ---------- 旗幟的小選單，清單和編輯畫面共用 ---------- */
  function closeFlag() { $$('.fpop, .fhit').forEach(x => x.remove()); }
  /** btn 是被點的旗幟；選好後呼叫 done(顏色)，清除是空字串 */
  function flagMenu(btn, now, done) {
    closeFlag();
    const hitBox = document.createElement('div'), p = document.createElement('div'), r = btn.getBoundingClientRect();
    hitBox.className = 'fhit';
    p.className = 'fpop';
    p.innerHTML = '<div class="c3">' + Object.keys(FLAGS).map(f => '<button data-f="' + f + '"' + (f === now ? ' class="on"' : '') + ' aria-label="' + FLAGS[f][1] + '">' + FLAG(f) + '</button>').join('') + '</div><div class="two"><button class="btn" data-f="">清除</button><button class="btn">取消</button></div>';
    document.body.append(hitBox, p);
    p.style.right = Math.max(8, document.documentElement.clientWidth - r.right) + 'px';
    p.style.top = Math.max(8, Math.min(r.bottom, document.documentElement.clientHeight - p.offsetHeight - 8)) + 'px';   // 下面放不下就往上移
    hitBox.onclick = closeFlag;
    p.onclick = e => { const b = e.target.closest('button'); if (!b) return; closeFlag(); if (b.dataset.f !== undefined) done(b.dataset.f); };
  }

  /* ---------- 從下面滑出的面板 ---------- */
  const panel = (title, body, ok) => '<div class="ph"><button data-pan="">返回</button><span>' + title + '</span>' + (ok ? '<button id="pok">' + ok + '</button>' : '<span></span>') + '</div><div class="pb">' + body + '</div>';
  const askBox = (title, text, yes, id, cls) => '<div class="ask"><b>' + title + '</b><p>' + text + '</p><div class="pair"><button class="btn" data-pan="">取消</button><button class="btn ' + cls + '" id="' + id + '">' + yes + '</button></div></div>';
  const PANELS = {
    clock(E) {
      const time = E.due.slice(11), list = RULES.includes(E.rule) ? RULES : RULES.concat(E.rule);     // 聊天室設的「2小時前」「每3天」也要看得到
      return panel('日期和提醒', '<div class="pickbox">' + calHtml(E.cal, E.due.slice(0, 10), true) + '</div><div class="lab">幾點</div><div class="tm"><input class="tin" id="time" type="time" value="' + time + '" aria-label="幾點"><button class="btn" id="notime">不設幾點</button></div>' +
        '<div class="lab">什麼時候提醒</div><div class="opts">' + list.map(r => '<button class="opt' + (r === E.rule ? ' on' : '') + '" data-rule="' + r + '">' + esc(r === '準時' ? '準時' : ruleText(r, E.due)) + '</button>').join('') + '</div>' +
        '<div class="lab">「準時」以外的，都在' + (E.who === 'mate' ? esc(mateName()) + '設的提醒時間' : E.who === 'both' && E.old && E.old.shared && E.old.by !== S.me.name ? esc(E.old.by) + '設的提醒時間' : remindAt()) + '提醒</div>' +
        '<div class="lab">提醒誰</div><div class="opts">' + [['me', '自己'], ['mate', esc(mateName())], ['both', '兩個人']].map(w => '<button class="opt' + (w[0] === (S.me.mate ? E.who : 'me') ? ' on' : '') + (w[0] !== 'me' && !S.me.mate ? ' off' : '') + '" data-whom="' + w[0] + '">' + w[1] + '</button>').join('') + '</div>' +
        '<div class="lab">' + (!S.me.mate ? esc(mateName()) + '還沒加入，現在提醒不到' : E.who === 'mate' ? esc(mateName()) + '看得到這一筆，做完會通知你' : E.who === 'both' ? '兩個人都看得到，也都會收到提醒' : E.shared ? '兩個人都看得到，只提醒你' : '只有你看得到') + '</div><button class="btn wide" id="nodue">不要期限</button>', '完成');
    },
    rep(E) {
      const m = E.rep.match(/^每(\d+)(.)$/), mine = E.custom || (m && !REPEATS.some(r => r[0] === E.rep));
      return panel('重複', REPEATS.map(r => '<button class="one" data-rep="' + r[0] + '"><span>' + r[1] + '</span>' + (!mine && r[0] === E.rep ? TICK : '') + '</button>').join('') +
        '<button class="one" id="custom"><span>自訂</span>' + (mine ? TICK : '') + '</button>' +
        (mine ? '<div class="tm"><span>每</span><input class="tin" id="every" type="number" inputmode="numeric" min="1" max="99" value="' + (m ? m[1] : 2) + '" aria-label="間隔"></div><div class="opts" style="padding-top:8px">' + [['天', '天'], ['週', '週'], ['月', '個月']].map(u => '<button class="opt' + ((m ? m[2] : '週') === u[0] ? ' on' : '') + '" data-unit="' + u[0] + '">' + u[1] + '</button>').join('') + '</div>' : '') +
        '<div class="lab">按完成後，這次留著當紀錄，再自動排下一次。附件不會帶過去。</div>', '完成');
    },
    tag(E) {
      return panel('標籤', '<button class="one" data-tag=""><span>未分類</span>' + (E.tag ? '' : TICK) + '</button>' +
        tagList().map(t => '<button class="one" data-tag="' + esc(t.n) + '"><span>' + tagHtml(t.n) + '</span>' + (E.tag === t.n ? TICK : '') + '</button>').join('') + '<button class="btn wide" data-pan="manage">管理標籤</button>');
    },
    manage(E) {
      return panel('管理標籤', E.mg.map((t, i) => '<div class="mt"><div class="tm"><input class="tin" data-mn="' + i + '" value="' + esc(t.n) + '" maxlength="8" placeholder="標籤名稱" aria-label="標籤名稱">' +
        (E.mdel === i ? '<button class="btn redfull" data-mdel2="' + i + '">確定刪除</button>' : '<button class="btn del" data-mdel="' + i + '">刪除</button>') + '</div>' +
        (E.mdel === i ? '<div class="lab warn">' + S.notes.filter(n => t.old && n.tag === t.old).length + ' 筆記事會變成「未分類」，內容不會刪掉</div>'
          : '<div class="cs">' + COLORS.map((c, j) => '<button data-mcol="' + i + ',' + j + '"' + (c === t.c ? ' class="on"' : '') + ' aria-label="底色 ' + (j + 1) + '"><i style="background:' + c + '"></i></button>').join('') + '</div>') + '</div>').join('') +
        '<button class="btn wide" id="madd">＋ 新增標籤</button>', '儲存');
    },
    at(E) {
      return panel('提醒時間', '<div class="lab">沒寫幾點的，在這個時間提醒</div><div class="opts">' + ['07:00', '08:00', '09:00', '12:00', '18:00', '21:00'].map(t => '<button class="opt' + (t === E.at ? ' on' : '') + '" data-at="' + t + '">' + clockText(t) + '</button>').join('') + '</div>' +
        '<div class="lab">自己選</div><div class="tm"><input class="tin" id="at" type="time" value="' + E.at + '" aria-label="自己選時間"></div>' +
        '<div class="lab">已經排好的會一起改。有寫幾點的，照原本的時間</div>', '儲存');
    },
    share(E) { return panel('分享到 LINE', '<div class="lab">會傳出去的文字，附件不會一起傳</div><div class="say2">' + esc(shareText(E)) + '</div><button class="btn dark" id="dosend">選好友或群組</button>'); },
    keep() { return askBox('移到收藏的「資料」？', '會離開待辦，也不再提醒。內容和子任務都會留著。', '移到收藏', 'dokeep', 'dark'); },
    del(E) { return askBox('刪除這一筆？', (E.shared || E.kind === '買' ? '對方也會看不到。' : '') + (E.old && E.old.pic ? '照片會一起刪。' : '') + '刪了找不回來。', '刪除', 'delyes', 'redfull'); }
  };
  function shareText(E) {
    return [E.urls ? [E.text.trim()].concat(E.urls).filter(Boolean).join('\n') : E.text.trim(), E.due ? label(E.due.slice(0, 10)) + (E.due.length > 10 ? ' ' + E.due.slice(11) : '') : '']
      .concat(cleanSub(E.sub).map(x => (x.ok ? '✓ ' : '・') + x.t)).filter(Boolean).join('\n').slice(0, 4000);
  }
  /** 打開、換成別的、或關掉（name 是空字串）面板。同一個面板重畫時不重播滑出動畫，也留在原本捲到的地方 */
  function pan(name) {
    const E = S.ed, was = E.pan, top = was === name && $('.pb') ? $('.pb').scrollTop : 0;
    E.pan = name;
    $$('.mask .pan, .mask .pback').forEach(x => x.remove());
    if (!name) return E.alone ? closeEdit() : drawEdit();
    if (was !== name && document.activeElement && document.activeElement.blur) document.activeElement.blur();   // 收起鍵盤，面板才有地方放
    const back = document.createElement('div'), p = document.createElement('div');
    back.className = 'pback';
    if (was || E.alone) back.style.animation = 'none';
    p.className = 'pan' + (was === name ? '' : ' go');
    p.innerHTML = PANELS[name](E);
    $('.mask').append(back, p);
    if (top) $('.pb', p).scrollTop = top;
  }
  /** 打開面板；按「返回」要能回到打開前的樣子，所以先記住 */
  function openPan(name) {
    const E = S.ed;
    if (!name) {
      if (E.pan === 'manage' && !E.alone) return pan('tag');
      if (E.keepOld) Object.assign(E, E.keepOld);
      E.keepOld = null;
      return pan('');
    }
    if (name === 'clock') { E.keepOld = { due: E.due, rule: E.rule, rep: E.rep, who: E.who, shared: E.shared }; E.cal = (E.due || today()).slice(0, 7); }
    if (name === 'rep') { E.keepOld = { due: E.due, rep: E.rep }; E.custom = false; }
    if (name === 'manage') { E.mg = tagList().map(t => ({ n: t.n, c: t.c, old: t.n })); E.had = allTags(); E.mdel = -1; }
    pan(name);
  }
  const setDay = (E, day) => { E.due = day + E.due.slice(10); };

  function onEditTap(e) {
    e.stopPropagation();      // 不要傳到底下的頁面，否則點編輯裡的標籤會連清單的篩選一起換掉
    const E = S.ed;
    if (!E) return;
    if (e.target.classList.contains('pback')) return openPan('');
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset, id = b.id;
    if (b.classList.contains('shut') || b.classList.contains('x')) return closeEdit();
    if (d.open) return liff.openWindow({ url: d.open, external: false });
    if (id === 'save') return save(b);
    if (d.back) return restoreHere();
    if (d.pan !== undefined) return openPan(d.pan);
    if (d.tool === 'attach' || id === 'bpick') return $('#pick').click();
    if (id === 'bpdel') {                                       // 剛選的先取消；沒有剛選的，才是拿掉原本的
      if (E.add.length) E.add = []; else E.pdel = true;
      return drawMore();
    }
    if (d.tool) return openPan(d.tool);
    if (id === 'eflag') return flagMenu(b, E.flag, f => { E.flag = f; drawTop(); });
    if (d.view) return viewPhoto(d.view);
    if (d.whom) {
      if (d.whom !== 'me' && !S.me.mate) return toast(mateName() + '還沒加入，現在提醒不到');
      E.who = d.whom;
      if (d.whom !== 'me') E.shared = true;                     // 要提醒對方，對方就要看得到
      return pan('clock');
    }
    if (id === 'own') { E.shared = !E.shared; E.who = E.shared ? 'both' : 'me'; drawTools(); return toast(E.shared ? '按送出後，兩個人都看得到' : '按送出後，只有自己看得到'); }
    // 子任務、附件
    if (d.sok) { E.sub[d.sok].ok = !E.sub[d.sok].ok; return drawMore(); }
    if (d.sx) { E.sub.splice(d.sx, 1); return drawMore(); }
    if (id === 'sadd') return addSub();
    if (d.file) return viewFile(E.old, E.files.find(f => f.id === d.file));
    if (d.fx) { E.fdel.push(d.fx); drawMore(); drawTools(); return toast('按送出後才會真的拿掉'); }
    if (d.ax) { E.add.splice(d.ax, 1); drawMore(); return drawTools(); }
    // 面板：日期和提醒
    if (d.at) { E.at = d.at; return pan('at'); }
    if (id === 'pok') return E.pan === 'manage' ? saveTags(b) : E.pan === 'at' ? saveAt(b) : panOk();
    if (d.month) { const was = E.cal; E.cal = monthAdd(E.cal, Number(d.month)); pan('clock'); return play($('.pan .cal'), E.cal > was ? 'in-r' : 'in-l'); }
    if (d.day) { setDay(E, d.day); return pan('clock'); }
    if (d.rule !== undefined) {
      E.rule = d.rule;
      if (d.rule === '準時' && E.due.length < 11) toast('再選幾點，才知道什麼時候提醒');
      else if (d.rule && !E.due && !/^每/.test(d.rule)) toast('再選一天，才知道哪天提醒');
      return pan('clock');
    }
    if (id === 'notime') { E.due = E.due.slice(0, 10); if (E.rule === '準時') E.rule = '當天'; return pan('clock'); }
    if (id === 'nodue') { E.due = ''; if (!/^每/.test(E.rule)) E.rule = ''; E.rep = ''; E.keepOld = null; return pan(''); }
    // 面板：重複
    if (d.rep !== undefined) { E.rep = d.rep; E.custom = false; return pan('rep'); }
    if (id === 'custom') { E.custom = true; if (!E.rep || REPEATS.some(r => r[0] === E.rep)) E.rep = '每2週'; return pan('rep'); }
    if (d.unit) { E.rep = '每' + E.rep.replace(/\D/g, '') + d.unit; E.custom = true; return pan('rep'); }
    // 面板：標籤
    if (d.tag !== undefined) { E.tag = d.tag; return pan(''); }
    if (d.mcol) { const x = d.mcol.split(','); E.mg[x[0]].c = COLORS[x[1]]; return pan('manage'); }
    if (d.mdel) { E.mdel = Number(d.mdel); return pan('manage'); }
    if (d.mdel2) { E.mg.splice(d.mdel2, 1); E.mdel = -1; return pan('manage'); }
    if (id === 'madd') { E.mg.push({ n: '', c: COLORS[E.mg.length % COLORS.length], old: '' }); E.mdel = -1; pan('manage'); return $('[data-mn="' + (E.mg.length - 1) + '"]').focus(); }
    // 面板：分享、移到收藏、刪除
    if (id === 'dosend') return sendOut();
    if (id === 'dokeep') return leave(b, 'keep', '移到收藏的「資料」了');
    if (id === 'delyes') return leave(b, 'del', '刪掉了');
  }
  function panOk() {
    const E = S.ed;
    if (E.pan === 'clock') {
      if (E.due.length > 0 && E.due.length < 10) E.due = '';
      if (E.rule && !E.due && !/^每/.test(E.rule)) return toast('要提醒的話，請先選日期');
      if (E.rule === '準時' && E.due.length < 11) return toast('「準時」要先選幾點');
      if (!E.rule && E.who !== E.keepOld.who && E.who !== 'me') return toast('再選什麼時候提醒');   // 只選了人，沒選時間就不會提醒
    }
    if (E.pan === 'rep' && E.rep && !E.due) { E.due = today(); toast('日期先設成今天，可以再改'); }   // 沒有日期就算不出下一次
    E.keepOld = null;
    pan('');
  }
  function onEditInput(e) {
    const t = e.target, E = S.ed;
    if (t.dataset.sub) E.sub[t.dataset.sub].t = t.value;
    else if (t.dataset.mn) E.mg[t.dataset.mn].n = t.value;
    else if (t.id === 'at') {
      if (t.value) E.at = t.value;
      $$('.pan [data-at]').forEach(b => b.classList.toggle('on', b.dataset.at === E.at));
    } else if (t.id === 'time') {
      // 只選幾點沒選日期：今天還沒到就是今天，過了就是明天
      const day = E.due.slice(0, 10) || (t.value > now().slice(11) ? today() : addDays(today(), 1));
      E.due = t.value ? day + ' ' + t.value : E.due.slice(0, 10);
      if (t.value && !E.rule) E.rule = '準時';
      if (!t.value && E.rule === '準時') E.rule = '當天';
      $$('.pan [data-rule]').forEach(b => b.classList.toggle('on', b.dataset.rule === E.rule));       // 不整個重畫，選時間的滾輪才不會被關掉
    } else if (t.id === 'every') E.rep = '每' + Math.max(1, Math.min(99, parseInt(t.value, 10) || 1)) + E.rep.slice(-1);
  }
  /** 子任務按換行：跳到下一個；最後一個有寫字就再加一個 */
  function onEditKey(e) {
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || !e.target.dataset.sub) return;     // 注音選字時的換行不算
    e.preventDefault();
    const i = Number(e.target.dataset.sub), next = $('[data-sub="' + (i + 1) + '"]');
    if (next) next.focus(); else if (e.target.value.trim()) addSub();
  }
  function addSub() {
    const E = S.ed;
    if (E.sub.length >= 30) return;
    E.sub.push({ t: '', ok: false });
    // 只在後面加一列，不重畫前面的，手機鍵盤才不會收起來又跳出來
    const box = document.createElement('div'), i = E.sub.length - 1;
    box.className = 'sub';
    box.innerHTML = '<button class="tick" data-sok="' + i + '" aria-label="完成子任務"><i>' + CHECK + '</i></button><input data-sub="' + i + '" maxlength="100" placeholder="輸入子任務" enterkeyhint="next" aria-label="子任務"><button class="sx" data-sx="' + i + '" aria-label="刪掉子任務">' + X2 + '</button>';
    $('#sadd').before(box);
    if (E.sub.length >= 30) $('#sadd').remove();
    $('input', box).focus();
    $('input', box).scrollIntoView({ block: 'nearest' });
  }

  /* ---------- 附件 ---------- */
  /** 選好檔案先放著，按送出才上傳。照片先縮小，省流量也省雲端空間 */
  async function addFiles(input) {
    const E = S.ed, list = Array.from(input.files);
    input.value = '';
    if (E.kind === '買') {                                      // 買東西一樣只放一張照片，再選一次就是換掉
      const f = list[0];
      if (!f) return;
      if (!/^image\//.test(f.type)) return toast('這裡只能放照片');
      const small = await shrink(f);
      if (small.size > FILE_MAX) return toast('照片超過 10 MB');
      if (S.ed !== E) return;
      E.add = [{ name: small.name, type: small.type, blob: small, url: URL.createObjectURL(small) }];
      return drawMore();
    }
    for (const f of list) {
      if (E.files.length - E.fdel.length + E.add.length >= FILE_COUNT) { toast('一筆最多 ' + FILE_COUNT + ' 個附件'); break; }
      if (/^video\//.test(f.type)) { toast('錄影檔太大，不能放'); continue; }
      const small = await shrink(f);
      if (small.size > FILE_MAX) { toast('「' + f.name.slice(0, 12) + '」超過 10 MB'); continue; }
      E.add.push({ name: small.name, type: small.type || 'application/octet-stream', blob: small, url: /^image\//.test(small.type) ? URL.createObjectURL(small) : '' });
    }
    if (S.ed !== E) return;
    drawMore();
    drawTools();
  }
  /** 長邊超過 1600 的照片縮成 JPG；讀不出來的格式就照原樣 */
  async function shrink(f) {
    if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(f.type) || f.size < 600000) return f;
    try {
      const img = await createImageBitmap(f), k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      const g = c.getContext('2d');
      g.fillStyle = '#fff';                                     // 透明的地方變成白色，不會變黑
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .85));
      return blob && blob.size < f.size ? new File([blob], f.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : f;
    } catch (e) { return f; }
  }
  function toBase64(blob) {
    return new Promise((ok, no) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result).replace(/^[^,]*,/, ''));
      r.onerror = () => no(new Error('這個檔案讀不出來'));
      r.readAsDataURL(blob);
    });
  }

  /* ---------- 存檔 ---------- */
  async function save(btn) {
    const E = S.ed, old = E.old;
    const text = !E.urls ? E.text.trim() : E.text.trim() === E.memo ? old.text : [E.text.trim()].concat(E.urls).filter(Boolean).join(' ');   // 備註沒改就整串照舊
    const pic = E.kind === '買' ? E.add[0] : null;               // 買東西新選的照片
    if (!text && E.kind !== '照片' && !pic && !(old && old.pic && !E.pdel)) return toast(E.pdel ? '沒有照片，就要寫品名' : '還沒寫內容');
    // 只送有改到的欄位
    const p = {}, was = old || {};
    if (!old || text !== old.text) p.text = text;
    if (E.kind === '記事' && !(old && isClosed(old))) {
      if (E.due !== (old ? dateOf(old) : '')) p.due = E.due;
      if (E.rule !== (was.rule || '')) { p.rule = E.rule; p.due = E.due; }
      if (E.rep !== (was.rep || '')) { p.rep = E.rep; p.due = E.due; }
    }
    if (E.kind === '記事' && JSON.stringify(cleanSub(E.sub)) !== JSON.stringify(cleanSub(was.sub || []))) p.sub = cleanSub(E.sub);
    if (E.tag !== (was.tag || '')) p.tag = E.tag;
    if (E.flag !== flagOf(was)) p.flag = E.flag;
    if ((!old || E.shared !== !!was.shared) && E.kind !== '買') p.shared = E.shared;   // 新增的一定要送，不然會照預設
    // 提醒誰：沒有特別指定時，後台會照個人或共同自己決定，所以和那個預設不同才送
    if (E.kind === '記事' && E.who !== (old && E.shared === !!was.shared ? whoOf(old) : E.shared ? 'both' : 'me')) p.who = E.who;
    if (old && !Object.keys(p).length && !E.add.length && !E.fdel.length && !E.pdel) return closeEdit();
    if (old) p.id = old.id;

    busyBtn(btn, '儲存中');                                     // 存好會關掉，失敗會整排重畫，不用自己恢復
    S.busy = (S.busy || 0) + 1;
    try {
      const fresh = !old && pic;                                // 新的一樣，品名和照片一起送
      let got = fresh ? [] : !old || Object.keys(p).length > 1 ? [].concat(await api(!old && E.kind === '買' ? 'buy' : 'save', p)) : [old];
      got.forEach(n => patch(n.id, n));
      let n = got[0];
      // 新增的已經存好了：附件如果失敗，再按一次只會重傳附件，不會多出一筆
      if (n && !old && E.kind !== '買') { E.id = n.id; E.old = n; }
      if (pic) {
        n = await api('buyPic', { id: old ? old.id : '', text: old ? '' : text, name: pic.name, type: pic.type, data: await toBase64(pic.blob) });
        S.thumbs[n.id] = pic.url;                               // 直接用手機裡的這一張，不用等縮圖
        E.add = [];
        patch(n.id, n);
      } else if (E.pdel && old.pic) {
        n = await api('buyPicDel', { id: old.id });
        delete S.thumbs[n.id];
        patch(n.id, n);
      }
      while (E.fdel.length) { n = await api('fileDel', { id: n.id, fid: E.fdel[0] }); E.fdel.shift(); E.files = n.files; E.old = n; patch(n.id, n); }
      while (E.add.length) {
        const f = E.add[0];
        n = await api('attach', { id: n.id, name: f.name, type: f.type, data: await toBase64(f.blob) });
        E.add.shift();
        E.files = n.files;
        E.old = n;
        patch(n.id, n);
      }
      try { sessionStorage.removeItem('memo-draft'); } catch (e) { /* 不能用就算了 */ }
      closeEdit();
      draw();
      if (!HALF) toast(!n ? '本來就在清單上了' : n.next ? label(n.next) + ' 提醒' + whoSay(n) : isLink(n) ? '存在收藏的連結' : '存好了');
    } catch (e) {
      toast(e.message);
      if (S.ed === E) drawEdit();
    } finally { S.busy--; }
  }

  /** 刪除、移到收藏：確認後送出，成功才關掉 */
  async function leave(btn, name, said) {
    const id = S.ed.old.id;
    busyBtn(btn, '處理中');
    S.busy = (S.busy || 0) + 1;
    try {
      const n = await api(name, { id: id });
      patch(id, name === 'del' ? null : n);
      closeEdit();
      draw();
      if (!HALF) toast(said);
    } catch (e) {
      toast(e.message);
      if (S.ed) pan('');
    } finally { S.busy--; }
  }
  async function restoreHere() {
    const id = S.ed.old.id;
    try {
      const n = await api('undo', { id: id });
      patch(id, n);
      if (n.rep) await refresh();
      openEdit(S.notes.find(x => x.id === id) || n);
      draw();
      toast('還原了');
    } catch (e) { toast(e.message); }
  }

  /** 存標籤清單。改名、刪除會動到舊的記事，所以存好後整份資料重抓一次 */
  async function saveTags(btn) {
    const E = S.ed, list = E.mg.map(t => ({ n: t.n.trim(), c: t.c, old: t.old }));
    if (list.some(t => !t.n)) return toast('有標籤還沒寫名稱');
    if (list.some(t => !/^[^\s#＃\d][^\s#＃]*$/.test(t.n))) return toast('標籤不能有空白或 #，開頭不能是數字');
    if (list.some((t, i) => list.findIndex(x => x.n === t.n) !== i)) return toast('有兩個標籤同名');
    const back = busyBtn(btn, '儲存中');
    S.busy = (S.busy || 0) + 1;
    try {
      const got = await api('tags', { list: list, had: E.had });
      const to = t => { const x = list.find(y => y.old === t); return x ? x.n : E.had.includes(t) ? '' : t; };
      E.tag = to(E.tag);                                        // 正在編輯的這一筆也跟著改
      if (S.tag !== '全部') S.tag = to(S.tag) || '全部';
      S.seq++;
      await refresh();
      if (E.old) E.old = S.notes.find(n => n.id === E.old.id) || E.old;
      draw();
      if (S.ed !== E) return;
      pan(E.alone ? '' : 'tag');
      toast(got.count ? '改好了，' + got.count + ' 筆記事一起更新' : '標籤存好了');
    } catch (e) {
      toast(e.message);
      back();
    } finally { S.busy--; }
  }

  /** 存提醒時間。後台會把排好的一起移過去，所以整份重抓 */
  async function saveAt(btn) {
    const E = S.ed;
    if (E.at === (S.me.at || '08:00')) return pan('');
    const back = busyBtn(btn, '儲存中');
    S.busy = (S.busy || 0) + 1;
    try {
      const got = await api('at', { at: E.at });
      S.me = Object.assign({}, S.me, { at: got.at });
      S.seq++;
      await refresh().catch(() => {});                          // 已經存好了，抓不到最新的也不算失敗
      draw();
      if (S.ed === E) pan('');
      toast('改成' + remindAt() + '提醒' + (got.count ? '，排好的 ' + got.count + ' 筆一起改了' : ''));
    } catch (e) {
      toast(e.message);
      back();
    } finally { S.busy--; }
  }

  /** 分享：LINE 會跳出好友和群組讓使用者自己選，這裡不會知道選了誰。https://developers.line.biz/en/reference/liff/#share-target-picker */
  async function sendOut() {
    try {
      const res = await liff.shareTargetPicker([{ type: 'text', text: shareText(S.ed) }]);
      if (S.ed) pan('');
      if (res) toast('傳出去了');
    } catch (e) { toast('沒有傳成功，請再試一次'); }
  }

  /* ==========================================================
   * 手機鍵盤
   * iPhone 的鍵盤是蓋在網頁上面，不會把固定在底部的編輯畫面推上去；新版 iPhone 鍵盤上方還有一條浮著的
   * 工具列（上下箭頭和打勾），網頁量到的高度不一定有扣掉它。2026-12-24 婷的截圖：輸入框剛好被那條蓋住。
   * 做法：打字時把編輯畫面縮到看得見的範圍，iPhone 底部再多留 BAR 的空白給工具列
   * ========================================================== */
  const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent), BAR = IOS ? 58 : 0;
  let tall = 0, tallW = 0, seen = 0, kbT = 0;                   // 沒有鍵盤時的高度和當時的寬度、上次量到有鍵盤時看得見的高度、計時器
  /** 會不會跳出鍵盤。選時間跳出來的是滾輪，浮在畫面上，不佔位置；當成鍵盤的話，面板會縮短留下一片空白（2026-12-24 婷的錄影） */
  const typing = el => !!el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(time|file)$/.test(el.type)));
  function fitKeyboard() {
    const vv = window.visualViewport, root = document.documentElement, el = document.activeElement;
    if (!vv) return;
    if (tallW !== root.clientWidth) { tallW = root.clientWidth; tall = seen = 0; }   // 手機轉了方向，重新量
    tall = Math.max(tall, root.clientHeight);
    let see = 0;
    if (typing(el)) {
      if (tall - vv.height > 120) see = seen = vv.height;       // 少了一大塊，就是鍵盤打開了
      else if (IOS) see = seen || Math.round(tall * .52) + BAR; // iPhone 要等鍵盤完全升起才量得到，先用估的，輸入框才不會被蓋住再跳上來
    }
    const was = document.body.classList.contains('kb');
    document.body.classList.toggle('kb', !!see);
    document.body.classList.toggle('tight', !!see && see - BAR < 170);   // 半頁剩很矮時只留輸入框，收起鍵盤才出現儲存
    if (!see) return;
    root.style.setProperty('--see', see + 'px');
    root.style.setProperty('--off', vv.offsetTop + 'px');       // 手機自己把畫面往上推的距離
    root.style.setProperty('--kb', Math.max(tall - see, 0) + BAR + 'px');
    root.style.setProperty('--bar', BAR + 'px');
    if (!was && el.id === 'text' && $('.sheet .in')) $('.sheet .in').scrollTop = 0;   // 標題在最上面
    if (el.closest('.in, .pb')) el.scrollIntoView({ block: 'nearest' });              // 子任務、標籤名稱：捲到看得見的地方
  }
  function bindKeyboard() {
    if (!window.visualViewport) return;
    const later = () => { clearTimeout(kbT); kbT = setTimeout(() => { kbT = 0; fitKeyboard(); }, 250); };
    const soon = () => { if (!kbT) fitKeyboard(); };
    fitKeyboard();
    visualViewport.addEventListener('resize', soon);
    visualViewport.addEventListener('scroll', soon);
    // 點進輸入框馬上調整；離開輸入框晚一點才放回去，因為打字時按「儲存」，按鈕如果馬上移走就會按空
    document.addEventListener('focusin', e => {
      if (!typing(e.target)) return later();
      clearTimeout(kbT);
      kbT = 0;
      fitKeyboard();
    });
    document.addEventListener('focusout', later);
  }

  /* ==========================================================
   * 啟動
   * ========================================================== */
  /**
   * 讀網址參數。LINE 第一次打開時，參數包在 ?liff.state=%3Fp%3Dcal 裡，liff.init 之後才會變成 ?p=cal，兩種都要看。
   * 不看 # 後面：那裡放的是 LINE 的登入資料
   */
  function param(name) {
    const q = new URLSearchParams(location.search), st = q.get('liff.state');
    return q.get(name) || (st ? new URLSearchParams(st.replace(/^[^?]*\?/, '')).get(name) : '') || '';
  }
  function fail(msg) {
    if (HALF) document.body.innerHTML = '<div class="state">' + esc(msg) + '</div>';
    else app.innerHTML = '<div class="state">' + esc(msg) + '</div>';
  }
  /** 半頁：找到那一筆就畫出來。keep=true 表示畫面已經有了，使用者可能正在改，不要重畫 */
  function openById(keep) {
    const n = (S.notes || []).find(x => x.id === S.editId);
    if (!n || keep) return !!n;
    document.documentElement.style.setProperty('--accent', accent());
    openEdit(n);
    // 從聊天室點旗幟進來的：直接打開選顏色
    if (param('flag') && !S.flagged) { S.flagged = true; $('#eflag').click(); }
    return true;
  }

  async function start() {
    if (!window.liff) return fail('請從 LINE 裡打開這個頁面');
    bindKeyboard();
    if (HALF) S.editId = param('id');
    else {
      const p = param('p');
      if (p === 'photo') { S.page = 'keep'; S.keep = '照片'; } else if (TABS.concat('guide').includes(p)) S.page = p;
      document.addEventListener('click', e => { if (!e.target.closest('.mask, .viewer, .toast, .fpop, .fhit')) onTap(e); });
      bindSwipe();
      app.addEventListener('input', e => { if (e.target.id === 'word') { S.word = e.target.value; $('#found').innerHTML = foundHtml(); } });
      app.addEventListener('keydown', e => { if (e.target.id === 'word' && e.key === 'Enter') e.target.blur(); });
      // 手指碰到畫面時，停在最上面就先往下捲 1px、停在最底就往上 1px，LINE 才不會跟著往下拉
      SC.addEventListener('touchstart', () => {
        const max = SC.scrollHeight - SC.clientHeight;
        if (max < 2) return;
        if (SC.scrollTop <= 0) SC.scrollTop = 1;
        else if (SC.scrollTop >= max) SC.scrollTop = max - 1;
      }, { passive: true });
    }

    // (1) 先畫手機裡上次的資料
    loadGone();
    const cached = loadCache();
    let shown = cached && (HALF ? openById() : (draw(), rollNums(), true));
    if (!shown) { fail(''); $('.state').innerHTML = spin('載入中'); }

    // (2) 登入，再抓最新的
    try {
      await liff.init({ liffId: HALF ? CFG.LIFF_HALF : CFG.LIFF_FULL });
      if (!liff.isLoggedIn()) return liff.login({ redirectUri: backUrl() });
      S.ready = true;
      readyDone();
      const before = shown && HALF ? JSON.stringify(S.notes.find(n => n.id === S.editId)) : '';
      Object.keys(S.gone).forEach(sendDrop);                    // 上次關掉網頁前沒刪完的，接著刪
      await refresh();
      if (HALF) {
        const fresh = S.notes.find(n => n.id === S.editId);
        if (!fresh) return fail('找不到這一筆，可能已經刪除了');
        // 畫面上是舊的，而使用者還沒動過，就換成最新的；已經在改就留著他打的
        const E = S.ed, same = E && E.old && core(E) === E.snap && !$('.pan, .fpop');
        if (!shown || (same && JSON.stringify(fresh) !== before)) { document.body.innerHTML = ''; openById(); }
      } else {
        draw();
        if (!shown) { play(app, 'fade-in'); rollNums(); }                       // 從轉圈換成內容時淡入
      }
      restoreDraft();
    } catch (e) {
      if (!shown || /還沒登記/.test(e.message)) return fail(e.message || String(e));
      toast(e.message || String(e));
    }
    // 切出去再回來，超過 30 秒就更新（例如剛在聊天室又記了一筆）
    window.addEventListener('pagehide', flushDrops);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) flushDrops();
      if (!HALF && !document.hidden && !S.busy && Date.now() - S.fetched > 30000) refresh().then(draw).catch(() => {});
    });
  }
  /** 重新登入前沒存完的編輯，接著打開 */
  function restoreDraft() {
    try {
      const d = JSON.parse(sessionStorage.getItem('memo-draft') || 'null');
      sessionStorage.removeItem('memo-draft');
      if (d && (!HALF || d.id === S.editId)) { openEdit(null, d); toast('剛剛還沒存，請再按一次儲存'); }
    } catch (e) { /* 沒有草稿 */ }
  }

  start();
})();
