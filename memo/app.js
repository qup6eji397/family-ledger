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
  const TAGS = ['工作', '家庭', '學習'];                          // 一定會出現的標籤；聊天室打 #其他字 的會自動加在後面
  const THEMES = { '灰綠': '#a9bdb1', '霧粉': '#d9bcb8', '萊姆': '#d9f55b' };   // 要和 隨手記.gs 的 THEMES 一樣
  const RULES = ['', '當天', '1天前', '3天前', '7天前'];           // 提醒選項，存進試算表的寫法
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

  /** 「我的 › 隨手記指令」的內容。只列已經做好的功能；改了聊天室的規則，這裡也要一起改 */
  const HELP = [
    ['修浴室燈', '直接打就記起來'],
    ['12/14 12345678', '只有日期是紀錄，不提醒'],
    ['交月報表 12/31 前3天', '12/28 早上 8 點提醒'],
    ['下週三10點 開會', '有寫幾點就會提醒'],
    ['1800 提醒大家確認薪資', '四位數時間，18:00 提醒'],
    ['2小時後 關火', '2 小時後提醒'],
    ['澆花 每3天提醒', '固定週期提醒'],
    ['#家庭 1/1 遛狗', '# 後面是標籤'],
    ['買 濕紙巾 牛奶*4', '兩個人共用的清單'],
    ['貼上網址', '存到收藏的連結，不算待辦'],
    ['寫備註（泡泡）', '下一句補在剛剛的連結上'],
    ['一次貼好幾行', '存成一篇資料'],
    ['傳照片，再打一句', '那一句是照片的說明'],
    ['找 5678', '找內容、號碼或日期'],
    ['待辦', '跳出卡片，可以直接打勾']
  ];

  /* ==========================================================
   * 全域狀態
   * ========================================================== */
  const S = {
    page: 'list',        // 目前在哪一頁
    me: null,            // { name, theme }
    notes: null,         // 所有看得到的記事，格式見 隨手記.gs 的 webNote_
    ready: false,        // LIFF 登入完成了沒
    seq: 0,              // 每次改資料就加 1；背景抓回來的舊資料才不會蓋掉剛剛的修改
    fetched: 0,          // 上次抓完整資料的時間
    word: '', tag: '全部', who: '全部', whoOpen: false, showDone: false,
    day: '', month: '',  // 日曆選到的日期、正在看的月份
    keep: '資料', openDocs: {}, pics: 27,
    thumbs: {},          // 縮圖，只留在記憶體，關掉網頁就沒了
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
  function now() { return new Date(Date.now() + 288e5).toISOString().slice(0, 16).replace('T', ' '); }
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
  const isLate = n => isOpen(n) && !!n.due && (n.due.length > 10 ? n.due < now() : n.due < today());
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
  /** 內容下面的小字 */
  function whenText(n) {
    const d = dateOf(n), out = [];
    if (n.shared) out.push('共同');
    if (d) {
      const k = daysTo(d);
      out.push(label(d));
      if (isLate(n)) out.push(k < 0 ? '過了 ' + -k + ' 天' : '時間過了');
      else if (k >= 0) out.push(k === 0 ? '今天' : k === 1 ? '明天' : '剩 ' + k + ' 天');
    } else if (n.day) out.push('記在 ' + label(n.day));
    else if (n.rule) out.push(ruleText(n.rule) + '提醒');
    else out.push('沒有期限');
    return out.join('・');
  }
  /** 搜尋：空白隔開的每個字都要符合；可以打 12/24 找日期 */
  function hit(n, word) {
    const flat = s => s.toLowerCase().replace(/\s+/g, '');
    const dates = [n.due, n.day, n.at].filter(Boolean).map(s => Number(s.slice(5, 7)) + '/' + Number(s.slice(8, 10)));
    return word.trim().split(/\s+/).filter(Boolean).every(w => {
      const m = w.match(/^(\d{1,2})[/月](\d{1,2})[日號]?$/);
      return flat(n.text).includes(flat(w)) || n.tag.includes(w) || (m && dates.includes(Number(m[1]) + '/' + Number(m[2])));
    });
  }
  /** 固定的標籤加上聊天室自己打過的 */
  function allTags() {
    return TAGS.concat((S.notes || []).map(n => n.tag).filter((t, i, a) => t && !TAGS.includes(t) && a.indexOf(t) === i));
  }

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
      if (S.ed) sessionStorage.setItem('memo-draft', JSON.stringify(S.ed));
    } catch (e) { return; }
    liff.logout();
    liff.login({ redirectUri: backUrl() });
  }
  function backUrl() {
    return location.origin + location.pathname + (HALF ? '?id=' + encodeURIComponent(S.editId || '') : '?p=' + S.page.replace('help', 'me'));
  }

  /* ---------- 手機裡的暫存：下次打開先畫上次的資料 ---------- */
  const CACHE_KEY = 'memo-cache-v1';
  function persist() {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ me: S.me, notes: S.notes })); } catch (e) { /* 空間不足就算了 */ }
  }
  function loadCache() {
    try {
      const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (!c || !c.me || !Array.isArray(c.notes)) return false;
      S.me = c.me;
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
    change(id, Object.assign({}, n, { status: '已完成', doneBy: S.me.name, doneAt: now() + ':00', next: '' }), 'done', { id: id });
    if (n.kind === '記事') toast('完成了，不會再提醒', { label: '還原', run: () => restore(id) });
  }
  function restore(id) {
    const n = S.notes.find(x => x.id === id);
    if (!n || !isClosed(n)) return;
    toast(n.kind === '買' ? '放回要買的清單了' : isLink(n) ? '放回收藏的連結了' : '放回待辦了');
    change(id, Object.assign({}, n, { status: '未完成', doneBy: '', doneAt: '' }), 'undo', { id: id });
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
  const FLAG = on => '<svg class="flag" role="img" aria-label="' + (on ? '重要' : '一般') + '" width="16" height="16" viewBox="0 0 16 16"><path d="M4 14V2.5h8.5l-2 3 2 3H4" fill="' + (on ? '#c2847f' : 'none') + '" stroke="' + (on ? '#a8605a' : '#8a8a8a') + '" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"/></svg>';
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
  function rowHtml(n) {
    return swipeHtml(n.id, '<div class="row"><button class="tick" data-done="' + n.id + '" aria-label="完成"><i>' + CHECK + '</i></button>' +
      '<button class="body" data-edit="' + n.id + '"><span class="tx"><span>' + esc(nameOf(n)) + '</span><small' + (isLate(n) ? ' class="late"' : '') + '>' + esc(whenText(n)) + '</small></span>' +
      (n.tag ? '<span class="tag">' + esc(n.tag) + '</span>' : '') + FLAG(n.flag) + '</button></div>');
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
            '<button class="body" data-edit="' + n.id + '"><span class="tx"><span' + (ok ? ' class="struck"' : '') + '>' + esc(n.text) + '</span></span><small class="muted">' + esc(ok ? n.doneBy + '買到了' : n.by + '加的') + '</small></button></div>', i ? '' : 'first');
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
        '<div class="li-row">' + ic('<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5h4"/>') + '<span>沒寫幾點時</span><span class="v">早上 08:00 提醒</span></div>' +
        '<div class="li-row">' + ic('<path d="M4 12.5V5h7.5l8 8-7 7z"/><path d="M8.2 9.2h.01"/>') + '<span>標籤</span><span class="v">' + esc(allTags().slice(0, 4).join('、')) + (allTags().length > 4 ? '…' : '') + '</span></div></div>' +
        '<div class="grp-t">說明</div><div class="card lst"><button class="li-row" id="help">' + ic('<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.4a2.5 2.5 0 0 1 4.9.6c0 1.6-2.5 2-2.5 3.6M12 16.6h.01"/>') +
        '<span>隨手記指令</span><span class="chev">›</span></button></div>';
    },

    help() {
      return '<div class="card pad"><div class="sec">在聊天室直接打字</div><p class="say" style="margin:0 0 6px;font-size:13px">照自己的話打就好，不用先選功能</p>' +
        HELP.map(h => '<div class="help"><code>' + esc(h[0]) + '</code><span>' + esc(h[1]) + '</span></div>').join('') + '</div>' +
        '<div class="card pad"><div class="sec">下面的泡泡</div><p class="say">按「待辦」會在聊天室跳出卡片，可以直接打勾；日曆、買東西、收藏、我的會打開那一頁。要找以前記的，在待辦網頁上面搜尋，或在聊天室打「找」加關鍵字。</p></div>' +
        '<div class="card pad"><div class="sec">什麼時候會提醒</div><p class="say">有寫幾點、「幾小時後」、「前幾天」或「提醒我」，就會提醒；沒寫幾點的在早上 8 點。只寫日期的當成紀錄，不會提醒。四位數的時間（1100、1800）要放最前面或日期後面；今天已經過了的會排到明天，按「不用提醒」就變成補記。猜錯了，按「不用提醒」泡泡就取消。</p></div>' +
        '<div class="card pad"><div class="sec">做完了、記錯了</div><p class="say">點圓圈就是完成，紀錄會留著，在待辦最下面的「已完成」，再點一次勾勾就會放回待辦。點內容可以改字、期限、提醒和標籤，也可以刪除。在網頁裡把一筆往左滑，按「刪除」更快，5 秒內可以復原。</p></div>' +
        '<div class="card pad"><div class="sec">連結和備註</div><p class="say">貼上網址會存在「收藏」的「連結」，不算待辦。只傳網址時，按「寫備註」泡泡再打一句就補上；之後要改，在連結右邊點筆。幫連結加上期限，就會出現在待辦。</p></div>' +
        '<div class="card pad"><div class="sec">誰看得到</div><p class="say">記事、資料和照片平常只有自己看得到。剛傳完按「設成共同」泡泡，或在編輯裡改成共同，兩個人才都看得到。買東西一直是共同的。</p></div>' +
        '<div class="savebar"><button class="btn" id="back">返回</button></div>';
    }
  };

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
      return swipeHtml(n.id, '<article class="card pad doc"><div class="top"><h2>' + esc(title) + (lines[0].length > 60 ? '…' : '') + '</h2><span>' + (n.shared ? '共同・' : '') + label(n.at.slice(0, 10)) + '</span></div>' +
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
      const row = '<div class="row"><button class="lk" data-url="' + esc(u) + '"><i>' + esc(Array.from(name)[0].toUpperCase()) + '</i><span class="tx"><span>' + esc(name) + '</span><small>' +
        esc([memo ? host : '還沒寫備註', n.shared ? '共同' : '', label(n.at.slice(0, 10)), n.tag].filter(Boolean).join('・')) + '</small></span></button><button class="pen" data-edit="' + n.id + '" aria-label="' + (memo ? '改備註' : '寫備註') + '">' + PEN + '</button></div>';
      // 單純的連結才能左滑刪除。資料、待辦、照片裡的網址，左滑會把整篇一起刪掉，所以只能點筆進去
      list.push(isLink(n) && all.length === 1 ? swipeHtml(n.id, row, list.length ? '' : 'first') : row);
    }));
    return list.length ? '<section class="card" style="padding:2px 16px">' + list.join('') + '</section>' : '<p class="none">還沒有連結。傳有網址的訊息，就會出現在這裡。</p>';
  }

  function photosHtml() {
    const all = S.notes.filter(n => n.kind === '照片').sort(byNew), list = all.slice(0, S.pics);
    if (!list.length) return '<p class="none">還沒有照片。在聊天室傳照片，就會存在這裡。</p>';
    const days = list.map(n => n.at.slice(0, 10)).filter((d, i, a) => a.indexOf(d) === i);
    return days.map(d => {
      const rows = list.filter(n => n.at.slice(0, 10) === d);
      return '<section class="card"><h2 class="gh"><span>' + label(d) + '</span><span>' + rows.length + ' 張</span></h2><div class="pics">' + rows.map(n =>
        '<button data-pic="' + n.id + '"><span class="im" data-im="' + n.id + '"' + (S.thumbs[n.id] ? ' style="background-image:url(' + S.thumbs[n.id] + ')"' : '') + '></span><small' + (n.text ? '' : ' class="muted"') + '>' + esc(firstLine(n) || '沒寫說明') + '</small></button>').join('') + '</div></section>';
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
          const el = $('[data-im="' + id + '"]');
          if (el && got[id]) el.style.backgroundImage = 'url(' + got[id] + ')';
        });
      }
    } catch (e) { toast('照片沒有載入：' + e.message); }
    loadingPics = false;
  }

  /** 點照片放大 */
  async function viewPhoto(id) {
    const n = S.notes.find(x => x.id === id);
    if (!n) return;
    const v = document.createElement('div');
    v.className = 'viewer';
    v.innerHTML = '<div class="im">' + (S.thumbs[id] ? '<img alt="" src="' + S.thumbs[id] + '">' : '載入中') + '</div><div class="cap">' + esc(n.text || '沒寫說明') + '<small>' + (n.shared ? '共同・' : '') + label(n.at.slice(0, 16)) + '</small></div>' +
      '<div class="two"><button class="btn" id="vEdit">編輯</button><button class="btn" id="vSave" disabled>下載</button><button class="btn" id="vShut">關閉</button></div>';
    document.body.appendChild(v);
    v.onclick = e => e.stopPropagation();
    $('#vShut', v).onclick = () => v.remove();
    $('#vEdit', v).onclick = () => { v.remove(); openEdit(n); };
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

  /** 圖片文字編碼 → 檔案，檔名是日期加說明 */
  function toFile(src, n) {
    const m = src.match(/^data:([^;]+);base64,(.*)$/), raw = atob(m[2]), bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const name = '隨手記_' + n.at.slice(0, 10) + (n.text ? '_' + firstLine(n).replace(/[\\/:*?"<>|]/g, ' ').slice(0, 20) : '') + (m[1] === 'image/png' ? '.png' : '.jpg');
    return new File([bytes], name, { type: m[1] });
  }

  /**
   * 下載照片回手機。LINE 裡的網頁不支援一般的下載連結，所以分兩種：
   *   (1) 手機支援分享檔案（多半是 iPhone）：叫出系統選單，選「儲存影像」
   *   (2) 不支援（多半是 Android）：用手機的瀏覽器打開 save.html 下載
   * https://developers.line.biz/en/docs/liff/differences-between-liff-browser-and-external-browser/
   */
  async function savePhoto(n, file) {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) {
        if (e.name === 'AbortError') return;                     // 使用者自己關掉選單
      }
    }
    try {
      const t = await api('ticket', { id: n.id });
      // 下載碼放在 # 後面，不會送到放網頁的伺服器
      liff.openWindow({ url: new URL('save.html', location.href).href.replace(/[?#].*$/, '') + '#' + t.ticket, external: true });
    } catch (e) { toast(e.message); }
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
    const tab = S.page === 'help' ? 'me' : S.page;
    $$('.tabbar button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    $('.tabbar').hidden = S.page === 'help';
    $('.tabbar .line').style.transform = 'translateX(' + TABS.indexOf(tab) * 100 + '%)';   // 短線滑過去，速度寫在 style.css
    $('#add').hidden = !(S.page === 'list' || S.page === 'buy');
    $('#add').setAttribute('aria-label', S.page === 'buy' ? '加要買的東西' : '記一筆');
    if (S.page === 'keep' && S.keep === '照片') loadThumbs();
  }
  function go(page) {
    const from = S.page;
    S.page = page;
    S.whoOpen = false;
    // 用 replaceState，不新增瀏覽紀錄；登入完成前不能改網址，會洗掉 LINE 放在 # 後面的登入資料
    if (S.ready) history.replaceState(null, '', location.pathname + '?p=' + page.replace('help', 'me'));
    draw();
    SC.scrollTop = 0;
    if (page !== from) rollNums();
    if (page === 'cal' && page !== from) play($('.cal', app), 'stars');
    if (page !== from) play(app, page === 'help' ? 'in-r' : from === 'help' ? 'in-l' : side(TABS, from, page));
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
    if (d.done) { b.classList.add('on'); b.closest('.row').classList.add('go'); return void setTimeout(() => finish(d.done), 220); }   // 先看到打勾再收起來
    if (d.undo) { b.classList.remove('on'); return void setTimeout(() => restore(d.undo), 180); }   // 先看到勾勾拿掉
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
    if (d.theme) return setTheme(d.theme);
    if (b.id === 'who') { S.whoOpen = !S.whoOpen; if (!S.whoOpen) return drawClosing(); draw(); return $('.pop', app).classList.add('open'); }
    if (b.id === 'showDone') return toggleDone();
    if (b.id === 'morePics') { S.pics += 27; return draw(); }
    if (b.id === 'help') return go('help');
    if (b.id === 'back') return go('me');
    if (b.id === 'add') return openEdit(S.page === 'buy' ? { kind: '買', text: '' } : { kind: '記事', text: '' });
  }
  async function setTheme(t) {
    const old = S.me.theme;
    S.me = Object.assign({}, S.me, { theme: t });
    S.seq++;
    draw();
    try { await api('theme', { theme: t }); persist(); } catch (e) { S.me.theme = old; draw(); toast(e.message); }
  }

  /* ==========================================================
   * 編輯畫面（滿頁裡的下半部，或半頁 LIFF 的整個畫面）
   * S.ed 裡：old 是原本那一筆（新增時沒有），其他是目前畫面上的值
   * ========================================================== */
  function openEdit(n, draft) {
    S.ed = draft || { id: n.id || '', kind: n.kind, text: n.text, due: n.id ? dateOf(n) : '', rule: n.rule || '', tag: n.tag || '', flag: !!n.flag, shared: !!n.shared, acc: '', cal: '', old: n.id ? n : null };
    const E = S.ed, isBuy = E.kind === '買';
    // 有網址的記事：輸入框只放備註，網址列在下面，改備註就不會動到網址
    const link = E.kind === '記事' && E.old ? splitLink(E.old.text) : { urls: [] };
    if (link.urls.length && !E.urls) { E.urls = link.urls; E.text = link.memo; E.memo = link.memo; }
    $$('.mask').forEach(m => m.remove());
    const m = document.createElement('div');
    m.className = 'mask';
    m.innerHTML = '<button class="shut" aria-label="關閉"></button><div class="sheet" role="dialog" aria-label="編輯"><div class="hd"><span>' + (E.id ? '編輯' : isBuy ? '加要買的東西' : '記一筆') + '</span><button class="x" aria-label="關閉">' + CROSS + '</button></div>' +
      '<div class="in"><label><span class="sr">內容</span><textarea class="tin" id="text" rows="1" placeholder="' + (E.urls ? '寫備註，之後找得到' : E.kind === '照片' ? '寫一句說明，之後找得到' : isBuy && !E.id ? '可以一次寫好幾樣，用空白隔開' : '要記什麼') + '">' + esc(E.text) + '</textarea></label>' + (E.urls || []).map(u => '<button class="url" data-open="' + esc(u) + '">' + esc(u) + '</button>').join('') + '<div id="rows" style="margin-top:6px"></div>' +
      '<div style="height:10px"></div></div>' +
      // 底部固定一排：左邊刪除、右邊儲存；新增時還沒有東西可以刪，只放儲存
      '<div class="ft' + (E.id ? ' two' : '') + '">' + (E.id ? '<button class="btn del" id="del">刪除這筆</button>' : '') + '<button class="btn dark" id="save">儲存</button></div></div>';
    document.body.appendChild(m);
    const ta = $('#text', m);
    const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, 168) + 'px'; };   // 跟著內容長高，最多 7 行
    ta.oninput = () => { E.text = ta.value; grow(); };
    grow();
    if (!E.id) ta.focus();
    drawRows();
    m.onclick = onEditTap;
  }
  function closeEdit() {
    if (HALF) return liff.isInClient() ? liff.closeWindow() : toast('可以關掉這一頁了');
    S.ed = null;
    $$('.mask').forEach(m => { m.classList.add('bye'); setTimeout(() => m.remove(), 220); });   // 先滑下去再拿掉
  }

  /** 內容下面的各列。點選項時只重畫這一塊，打字的游標不會跑掉 */
  function drawRows() {
    const E = S.ed, old = E.old;
    const opt = (k, v, t, on) => '<button class="opt' + (on ? ' on' : '') + '" data-' + k + '="' + esc(v) + '" aria-pressed="' + on + '">' + esc(t) + '</button>';
    const head = (k, name, val) => '<button class="frow' + (E.acc === k ? ' open' : '') + '" data-acc="' + k + '" aria-expanded="' + (E.acc === k) + '"><span>' + name + '</span><span>' + esc(val) + DOWN + '</span></button>';
    const seg = (k, name, a, b, on) => '<div class="frow"><span>' + name + '</span><button class="seg2' + (on ? ' r' : '') + '" data-seg="' + k + '" role="switch" aria-checked="' + on + '" aria-label="' + b + '"><span>' + a + '</span><span>' + b + '</span></button></div>';
    let h = '';
    if (old && isClosed(old)) {
      h += '<div class="frow"><span>' + old.status + '</span><span>' + esc(label(old.doneAt.slice(0, 16)) + '・' + old.doneBy) + '<button class="link" data-back="1">還原</button></span></div>';
    } else if (E.kind === '記事') {
      const t0 = today(), t1 = addDays(t0, 1), day = E.due.slice(0, 10), other = !!day && day !== t0 && day !== t1;
      h += head('due', '期限', E.due ? label(E.due) : '沒有');
      if (E.acc === 'due') {
        h += '<div class="opts">' + opt('due', '', '沒有', !day && !E.cal) + opt('due', t0, '今天', day === t0) + opt('due', t1, '明天', day === t1) + opt('cal', '1', '選日期', !!E.cal || other) + '</div>';
        if (E.cal) h += '<div class="pickbox">' + calHtml(E.cal, day, true) + '</div>';
      }
      h += head('rule', '提醒', ruleText(E.rule, E.due));
      if (E.acc === 'rule') {
        const list = RULES.includes(E.rule) ? RULES : RULES.concat(E.rule);          // 聊天室設的「2小時前」「每3天」也要看得到
        h += '<div class="opts">' + list.map(r => opt('rule', r, ruleText(r, E.due), r === E.rule)).join('') + '</div>' +
          '<p class="tip">' + (E.due ? '早上 8 點提醒。要指定幾點，在聊天室打「明天 15:00 …」' : '要先選期限，才知道哪天提醒') + '</p>';
      }
    }
    if (E.kind !== '買') {
      h += head('tag', '標籤', E.tag || '沒有');
      if (E.acc === 'tag') h += '<div class="opts">' + allTags().map(t => opt('tag', t, t, t === E.tag)).join('') + '</div>';
      if (E.kind === '記事') h += seg('flag', '重要', '一般', '重要', E.flag);
      h += seg('shared', '誰看得到', '個人', '共同', E.shared);
    }
    $('#rows').innerHTML = h;
  }

  function onEditTap(e) {
    e.stopPropagation();      // 不要傳到底下的頁面，否則點編輯裡的標籤會連清單的篩選一起換掉
    const b = e.target.closest('button'), E = S.ed;
    if (!b || !E) return;
    const d = b.dataset;
    if (b.classList.contains('shut') || b.classList.contains('x')) return closeEdit();
    if (d.open) return liff.openWindow({ url: d.open, external: false });
    if (b.id === 'save') return save(b);
    if (b.id === 'del') return askDelete(b);
    if (d.back) { restoreHere(); return; }
    const acc = E.acc, cal = E.cal;                             // 記住按之前的樣子，等一下只有剛打開的那塊要動
    if (d.acc) { E.acc = E.acc === d.acc ? '' : d.acc; E.cal = ''; }
    else if (d.cal) E.cal = E.cal ? '' : (E.due || today()).slice(0, 7);
    else if (d.month) E.cal = monthAdd(E.cal, Number(d.month));
    else if (d.day || d.due !== undefined) {
      const day = d.day || d.due;
      // 換日期時保留原本寫的幾點；不要期限的話，跟著期限走的提醒也拿掉
      E.due = day ? day + E.due.slice(10) : '';
      if (!day && !/^每/.test(E.rule)) E.rule = '';
      E.cal = '';
    } else if (d.rule !== undefined) {
      E.rule = d.rule;
      if (d.rule && !E.due && !/^每/.test(d.rule)) { E.acc = 'due'; toast('再選一個期限，才知道哪天提醒'); }
    } else if (d.tag) E.tag = E.tag === d.tag ? '' : d.tag;
    else if (d.seg) {
      E[d.seg] = !E[d.seg];
      // 只換滑塊的位置，讓它滑過去
      b.classList.toggle('r', E[d.seg]);
      b.setAttribute('aria-checked', E[d.seg]);
      return;
    } else return;
    glide('#rows > .frow', el => $('span', el).textContent, drawRows);   // 打開或收起選項時，下面幾列平順移開
    if (E.acc && E.acc !== acc) play($('#rows .opts'), 'in-f');
    if (E.cal && E.cal !== cal) play(cal ? $('#rows .cal') : $('#rows .pickbox'), !cal ? 'in-f' : E.cal > cal ? 'in-r' : 'in-l');
  }

  async function save(btn) {
    const E = S.ed, old = E.old;
    const text = !E.urls ? E.text.trim() : E.text.trim() === E.memo ? old.text : [E.text.trim()].concat(E.urls).filter(Boolean).join(' ');   // 備註沒改就整串照舊
    if (!text && E.kind !== '照片') return toast('還沒寫內容');
    if (E.rule && !E.due && !/^每/.test(E.rule)) { E.acc = 'due'; drawRows(); return toast('要提醒的話，請先選期限'); }
    // 只送有改到的欄位
    const p = {};
    if (!old || text !== old.text) p.text = text;
    if (E.kind === '記事' && !(old && isClosed(old))) {
      if (E.due !== (old ? dateOf(old) : '')) p.due = E.due;
      if (E.rule !== (old ? old.rule : '')) { p.rule = E.rule; p.due = E.due; }
    }
    if (E.tag !== (old ? old.tag : '')) p.tag = E.tag;
    if (E.flag !== !!(old && old.flag)) p.flag = E.flag;
    if (E.shared !== !!(old && old.shared) && E.kind !== '買') p.shared = E.shared;
    if (old && !Object.keys(p).length) return closeEdit();
    if (old) p.id = old.id;

    btn.disabled = true;
    btn.textContent = '儲存中…';
    S.busy = (S.busy || 0) + 1;
    try {
      const got = [].concat(await api(!old && E.kind === '買' ? 'buy' : 'save', p));
      got.forEach(n => patch(n.id, n));
      try { sessionStorage.removeItem('memo-draft'); } catch (e) { /* 不能用就算了 */ }
      const n = got[0];
      closeEdit();
      draw();
      if (!HALF) toast(!n ? '本來就在清單上了' : n.next ? label(n.next) + ' 提醒你' : isLink(n) ? '存在收藏的連結' : '存好了');
    } catch (e) {
      toast(e.message);
      btn.disabled = false;
      btn.textContent = '儲存';
    } finally { S.busy--; }
  }

  /** 刪除要按兩次。3 秒內沒按第二次就恢復原樣 */
  async function askDelete(btn) {
    const old = S.ed.old;
    if (!btn.dataset.sure) {
      btn.dataset.sure = '1';
      btn.classList.add('sure');
      btn.textContent = '再按一次刪除';
      toast('刪了找不回來');
      setTimeout(() => { if (btn.isConnected && !btn.disabled) { delete btn.dataset.sure; btn.classList.remove('sure'); btn.textContent = '刪除這筆'; } }, 3000);
      return;
    }
    btn.disabled = true;
    btn.textContent = '刪除中…';
    S.busy = (S.busy || 0) + 1;
    try {
      await api('del', { id: old.id });
      patch(old.id, null);
      closeEdit();
      draw();
      if (!HALF) toast('刪掉了');
    } catch (e) {
      toast(e.message);
      btn.disabled = false;
      delete btn.dataset.sure;
      btn.classList.remove('sure');
      btn.textContent = '刪除這筆';
    } finally { S.busy--; }
  }
  async function restoreHere() {
    const id = S.ed.old.id;
    try {
      const n = await api('undo', { id: id });
      patch(id, n);
      openEdit(n);
      draw();
      toast('還原了');
    } catch (e) { toast(e.message); }
  }

  /* ==========================================================
   * 手機鍵盤
   * iPhone 的鍵盤是蓋在網頁上面，不會把固定在底部的編輯畫面推上去；新版 iPhone 鍵盤上方還有一條浮著的
   * 工具列（上下箭頭和打勾），網頁量到的高度不一定有扣掉它。2026-12-24 婷的截圖：輸入框剛好被那條蓋住。
   * 做法：打字時把編輯畫面縮到看得見的範圍，iPhone 底部再多留 BAR 的空白給工具列
   * ========================================================== */
  const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent), BAR = IOS ? 58 : 0;
  let tall = 0, tallW = 0, seen = 0, kbT = 0;                   // 沒有鍵盤時的高度和當時的寬度、上次量到有鍵盤時看得見的高度、計時器
  function fitKeyboard() {
    const vv = window.visualViewport, root = document.documentElement, el = document.activeElement;
    if (!vv) return;
    if (tallW !== root.clientWidth) { tallW = root.clientWidth; tall = seen = 0; }   // 手機轉了方向，重新量
    tall = Math.max(tall, root.clientHeight);
    let see = 0;
    if (el && /^(TEXTAREA|INPUT)$/.test(el.tagName)) {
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
    if (!was && $('.sheet .in')) $('.sheet .in').scrollTop = 0; // 輸入框在最上面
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
      if (!/^(TEXTAREA|INPUT)$/.test(e.target.tagName)) return later();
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
    return true;
  }

  async function start() {
    if (!window.liff) return fail('請從 LINE 裡打開這個頁面');
    bindKeyboard();
    if (HALF) S.editId = param('id');
    else {
      const p = param('p');
      if (p === 'photo') { S.page = 'keep'; S.keep = '照片'; } else if (['list', 'cal', 'buy', 'keep', 'me'].includes(p)) S.page = p;
      document.addEventListener('click', e => { if (!e.target.closest('.mask, .viewer, .toast')) onTap(e); });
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
    if (!shown) fail('載入中');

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
        const E = S.ed, same = E && E.old && E.text === (E.urls ? E.memo : E.old.text) && E.due === dateOf(E.old) && E.rule === E.old.rule && E.tag === E.old.tag && E.flag === E.old.flag && E.shared === E.old.shared;
        if (!shown || (same && JSON.stringify(fresh) !== before)) { document.body.innerHTML = ''; openById(); }
      } else {
        draw();
        if (!shown) { play(app, 'fade-in'); rollNums(); }                       // 從「載入中」換成內容時淡入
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
