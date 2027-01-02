/**
 * ============================================================
 * 家庭記帳｜LINE 內網頁（LIFF）主程式
 * ------------------------------------------------------------
 * 頁面（看網址 # 後面）：
 *   #detail        明細：月份結餘、待對帳提醒、篩選、按日期列出每一筆
 *   #edit/<交易ID>  點一筆支出進來編輯（欄位在原地展開，按「儲存」一次送出）
 *   #inc/<收入ID>   點一筆收入進來編輯（可以跟支出互換）
 *   #analysis      分析：月報（誰付的、比上月）＋分類圓餅圖
 *   #savings       存款：版面跟分析頁一樣；記存入、每個帳戶的存入明細、存錢目標
 *   #me            我的：本週打勾、個人設定、怎麼記帳
 * 聊天室小按鈕打開時網址帶 ?p=頁面代號
 *
 * 資料流程：
 *   1. liff.init() 之後取得 idToken（LINE 身分憑證）
 *   2. 每次向 Apps Script（APP_CONFIG.API_URL）POST JSON，帶上 idToken
 *   3. Apps Script 驗證身分後回傳 { ok, data } 或 { ok:false, error }
 *
 * 沒有任何框架，直接用字串組 HTML；使用者輸入一律經過 esc() 跳脫。
 * ============================================================
 */
(function () {
  'use strict';

  const CFG = window.APP_CONFIG || {};
  const app = document.getElementById('app');
  // 內容在 #scroller 裡捲動（不捲整個網頁），LINE 才不會在往下拉時把視窗縮小
  const SC = document.getElementById('scroller') || document.scrollingElement;

  /*
   * 不讓 LINE 把網頁拉小：
   * LINE 只有在網頁「捲不動」時才會接手往下拉的手勢（存款頁內容比螢幕短就會這樣）。
   * 手指一碰到畫面，如果停在最上面就先偷偷往下捲 1px、停在最底就往上 1px，
   * 這樣不管往哪個方向拉，都是網頁自己在捲，LINE 不會動。
   * 搭配 CSS：#app 至少比畫面高幾 px，保證一定捲得動。
   */
  if (SC && SC.id === 'scroller') {
    SC.addEventListener('touchstart', () => {
      const max = SC.scrollHeight - SC.clientHeight;
      if (max < 2) return;
      if (SC.scrollTop <= 0) SC.scrollTop = 1;
      else if (SC.scrollTop >= max) SC.scrollTop = max - 1;
    }, { passive: true });
  }
  function scrollToY(y) { SC.scrollTop = y; }

  /**
   * 換頁：用 replaceState 改網址，不新增瀏覽紀錄。
   * 新增紀錄的話 LINE 會把上方標題列換成有網址、返回鍵的瀏覽器模式。
   */
  function go(page) {
    S.page = page;
    syncUrl();
    route();
  }
  /**
   * 目前在哪一頁一律看 S.page，不看網址。
   * 原因：LINE 剛打開網頁時，網址 # 後面放的是登入資料（access_token…），liff.init 才會用掉。
   * 以前直接把 # 後面當成頁面代號，認不得就畫出「明細」，等登入完才跳到存款或我的。
   */
  function pageHash() { return '#' + S.page; }
  /** 把頁面代號寫回網址。登入完成前不能改，會洗掉 LINE 放在 # 後面的登入資料 */
  function syncUrl() {
    if (S.ready) history.replaceState(null, '', location.pathname + location.search + '#' + S.page);
  }
  /** # 後面是不是我們的頁面代號（不是的話通常是 LINE 的登入資料） */
  function isPage(h) { return /^(detail|analysis|savings|me|(edit|inc|me)\/.+)$/.test(h); }
  /** 網址的 # 被改掉時（例如按上一頁）才會跑到這裡；認不得的就不理它 */
  function onHashChange() {
    const h = location.hash.slice(1);
    if (!isPage(h) || h === S.page) return;
    S.page = h;
    route();
  }
  /** 重新登入後要回來的網址：用 ?p= 帶頁面代號，登入轉址時才不會遺失 */
  function backUrl() {
    const m = S.page.match(/^(edit|inc)\/(.+)$/);
    const p = m ? m[1] + '&id=' + m[2] : S.page === 'me/bills' ? 'bills' : S.page.split('/')[0];
    return location.origin + location.pathname + '?p=' + p;
  }

  /** 全域狀態 */
  const S = {
    page: 'detail',      // 目前的頁面代號，例如 savings、me/cats、edit/交易ID
    me: null,            // 目前使用者 { name, accent, users }
    ym: thisMonth(),     // 正在看的月份 'YYYY-MM'
    who: 'all',          // 篩選：all／名字／共同
    month: null,         // 這個月的資料（apiMonth_ 的回傳）
    options: null        // 編輯用選項（分類、帳戶、歸屬），第一次用到才載入
  };

  /* ==========================================================
   * 小工具
   * ========================================================== */

  /** HTML 跳脫，避免品項文字被當成 HTML */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  /** 千分位 */
  function money(n) { return Number(n || 0).toLocaleString('zh-TW'); }
  /** 今天所在月份 */
  function thisMonth() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  }
  /** 月份加減 */
  function shiftMonth(ym, k) {
    const [y, m] = ym.split('-').map(Number);
    const d = new Date(y, m - 1 + k, 1);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  }
  /** 'YYYY-MM-DD' → '12/20（日）' */
  function dayLabel(iso) {
    const d = new Date(iso + 'T00:00:00');
    return (d.getMonth() + 1) + '/' + String(d.getDate()).padStart(2, '0') + '（' + '日一二三四五六'[d.getDay()] + '）';
  }
  /** 整頁狀態訊息（載入中、錯誤） */
  function showState(msg) { app.innerHTML = '<div class="state">' + esc(msg) + '</div>'; app.classList.remove('skel'); document.querySelectorAll('body > .savebar').forEach(b => b.remove()); }

  /* ==========================================================
   * 呼叫 Apps Script
   * 用 text/plain 送出，瀏覽器就不會先發跨網域預檢（Apps Script 不支援）
   * ========================================================== */
  // 登入完成的訊號：start() 裡 liff.init 成功後呼叫 readyDone()
  let readyDone;
  const READY = new Promise(r => { readyDone = r; });

  async function api(name, params) {
    // LIFF 還沒初始化好（正在顯示快取或骨架）時先等登入完成再送出
    if (!S.ready) await READY;
    const body = Object.assign({ api: name, idToken: liff.getIDToken() }, params || {});
    const res = await fetch(CFG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    });
    const j = await res.json();
    // 改過紀錄後，別的月份「帶入的上月結餘」也可能跟著變，所以看過的月份都標成舊的
    if (j.ok && CARRY_WRITES.indexOf(name) >= 0) Object.keys(S.monthCache).forEach(k => { S.monthCache[k].stale = true; });
    if (j.ok && PERSIST_APIS.indexOf(name) >= 0) setTimeout(persist, 0);   // 存一份到手機，下次打開先顯示
    if (!j.ok) {
      // 憑證過期：重新登入一次
      if (/過期/.test(j.error || '')) { liff.logout(); liff.login({ redirectUri: backUrl() }); }
      throw new Error(j.error || '發生錯誤');
    }
    return j.data;
  }

  /* ==========================================================
   * 手機端快取（localStorage）
   * 打開網頁時先畫上次的資料（不用等 Apps Script），背景再更新成最新的。
   * 只存在這支手機的 LINE 裡，不會上傳到任何地方。
   * ========================================================== */
  const CACHE_KEY = 'family-ledger-cache-v1';
  const PERSIST_APIS = ['boot', 'options', 'month', 'report', 'savings', 'mine', 'savdelete', 'goalsave', 'goalmove', 'goaldel', 'setme', 'savetx', 'saveinc', 'convert', 'delete', 'delinc', 'undo', 'undoinc', 'split', 'toinst'];
  // 會改到收入、支出或存入的 API；成功後其他月份的上月結餘要重抓（見 api()）
  const CARRY_WRITES = ['savetx', 'saveinc', 'convert', 'delete', 'delinc', 'undo', 'undoinc', 'split', 'toinst', 'savdeposit', 'savdelete', 'billpaid', 'billundo', 'recondo'];
  function persist() {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({
        me: S.me, month: S.month, report: S.report, savings: S.savings, mine: S.mine, options: S.options, at: Date.now()
      }));
    } catch (e) { /* 空間不足或不能用就算了 */ }
  }
  function loadCache() {
    try {
      const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (!c || !c.me) return false;
      S.me = c.me;
      // 只沿用「這個月」的資料，跨月後重新抓
      if (c.month && c.month.ym === thisMonth()) S.month = c.month;
      if (c.report && c.report.ym === thisMonth()) S.report = c.report;
      S.savings = c.savings || null;
      S.mine = c.mine || null;
      // 編輯頁的分類、帳戶選項：先用上次的，登入後 loadOptions() 會重抓，有變動再換上
      if (c.options && c.options.me === c.me.name) S.options = c.options;
      // 快取一律當作舊資料，畫完後背景更新
      S.monthStale = S.reportStale = true;
      return true;
    } catch (e) { return false; }
  }

  /* ==========================================================
   * 畫面切換動畫
   * route() 先決定這次要用哪種動畫（S.nextAnim），
   * 各頁面用 mount(html) 放上內容時套用一次；背景悄悄更新時不會再動。
   * ========================================================== */
  const PICK_MS = 220;   // 選好選項後，等黑色方塊滑到再收起來（毫秒）
  const ANIM_ON = !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  function mount(html) {
    const fromSkel = app.classList.contains('skel');
    app.innerHTML = html;
    app.classList.remove('loading', 'skel');
    placeBar();
    let a = S.nextAnim;
    S.nextAnim = null;
    if (!a && fromSkel) a = 'swap';     // 從骨架換成真正內容：輕輕淡入
    placePills();
    play(app, a);
  }

  /**
   * 播放一次切換動畫（動畫本身寫在 style.css 的「切換動畫」）：
   *   in-r 從右邊滑入：右邊的分頁或選項、往裡一層、比較晚的月份
   *   in-l 從左邊滑入：左邊的分頁或選項、返回、比較早的月份
   *   in-f 往上浮出：只換內容、沒有左右之分　fade-in：只淡入（搜尋打字時用，動作太大會干擾）
   * 只在使用者按了東西時呼叫；背景更新資料時不要呼叫，畫面才不會自己動
   */
  function play(el, name) {
    if (!el || !name || !ANIM_ON) return;
    el.classList.remove('in-r', 'in-l', 'in-f', 'swap', 'fade-in');
    void el.offsetWidth;             // 強制重新計算，同一個動畫才能重播
    el.classList.add(name);
  }
  /** 新選的在舊的右邊就從右邊滑入，在左邊就從左邊滑入 */
  function side(list, from, to) { return list.indexOf(to) < list.indexOf(from) ? 'in-l' : 'in-r'; }

  /**
   * 會滑動的選取方塊：每日／每週／關、按月／按年、月份、繳費篩選、編輯頁的選項和日曆。
   * 每一排裡放一個 <i class="sel-pill">，位置對準有 on 的按鈕；on 換人時 CSS 會讓方塊滑過去。
   * 有放方塊的那一排會加上 has-pill，按鈕自己的底色才會拿掉；沒放成功就維持原本的底色，字不會看不見。
   * 使用者點擊後會自動對準（見下面的 click 監聽），所以各頁只要照常切換 on 就好。
   * 不是點擊造成的改變（例如存檔失敗改回原樣），改完要自己呼叫 placePills()。
   */
  const PILL_ROWS = '.mini, .seg, .mp-seg, .mo-grid, .bl-f, .opts, .cal-grid';
  let pillFrom = null;   // 整頁重畫前記住的舊位置 { row, x, y, w, h }，重畫後從那裡滑到新位置
  function placePills(noAnim) {
    const from = pillFrom;
    pillFrom = null;
    document.querySelectorAll(PILL_ROWS).forEach(row => {
      const on = row.querySelector(':scope > button.on');
      let i = row.querySelector(':scope > .sel-pill');
      if (!on || !on.offsetWidth) {                      // 沒有選到的（例如選到的日期不在這個月）
        if (i) i.remove();
        row.classList.remove('has-pill');
        return;
      }
      const to = { x: on.offsetLeft, y: on.offsetTop, w: on.offsetWidth, h: on.offsetHeight };
      const put = p => { i.style.transform = 'translate(' + p.x + 'px,' + p.y + 'px)'; i.style.width = p.w + 'px'; i.style.height = p.h + 'px'; };
      const jump = p => { i.style.transition = 'none'; put(p); void i.offsetWidth; i.style.transition = ''; };   // 直接放過去，不滑
      if (!i) {
        i = document.createElement('i');
        i.className = 'sel-pill';
        row.appendChild(i);
        row.classList.add('has-pill');
        jump(from && row.matches(from.row) ? from : to);
      }
      if (noAnim) jump(to); else put(to);
    });
  }
  /** 整頁重畫之前呼叫，記住這一排的方塊現在在哪裡 */
  function keepPill(row) {
    const on = app.querySelector(row + ' > button.on');
    pillFrom = on ? { row: row, x: on.offsetLeft, y: on.offsetTop, w: on.offsetWidth, h: on.offsetHeight } : null;
  }
  // 按鈕各自的 onclick 跑完、畫面更新之前，把方塊對準新選的按鈕
  document.addEventListener('click', () => requestAnimationFrame(() => placePills()), true);
  // 手機轉向、字型載入完成後按鈕大小會變，重新對準
  window.addEventListener('resize', () => placePills(true));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => placePills(true));

  /** 底部分頁：換亮起來的字，上面的短線滑過去（第一次打開直接放好，不滑） */
  function setTab(tab) {
    const bar = document.querySelector('.tabbar');
    bar.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    let line = bar.querySelector('.line');
    const first = !line;
    if (first) {
      line = document.createElement('i');
      line.className = 'line';
      line.style.transition = 'none';
      bar.appendChild(line);
      bar.classList.add('has-line');
    }
    line.style.transform = 'translateX(' + Math.max(TAB_ORDER.indexOf(tab), 0) * 100 + '%)';   // 短線的寬度是一格，移動 100% 就是下一格
    if (first) { void line.offsetWidth; line.style.transition = ''; }
  }

  /**
   * 底部按鈕列（返回／儲存）移到頁面外面。
   * 留在 #app 裡的話，換頁動畫期間 iPhone 會把它算在頁面裡，按鈕會先出現在內容下面、動畫結束才掉到底部
   */
  function placeBar() {
    const old = document.querySelectorAll('body > .savebar');
    old.forEach(b => b.remove());
    const bar = app.querySelector('.savebar');
    if (!bar) return;
    if (old.length) bar.style.animation = 'none';   // 本來就有按鈕列（例如按篩選重畫），不用再從下面升上來一次
    document.body.appendChild(bar);
  }

  /**
   * 還沒有資料時顯示灰色骨架（不顯示「載入中」文字），資料到了直接換上
   * kind：list（列表頁）／form（表單頁）／page（一般頁）
   */
  function showSkeleton(kind) {
    // 每一頁都有跟真正版面一樣位置的灰色色塊，資料一到就直接換上去
    const ln = (w, c) => '<i class="sk' + (c ? ' ' + c : '') + '" style="width:' + w + '"></i>';
    const card = (rows, c) => '<div class="card sk-card' + (c ? ' ' + c : '') + '">' + rows + '</div>';
    const row = (l, r) => '<div class="sk-row"><div class="sk-col">' + l + '</div>' + r + '</div>';
    const monthBar = card(row(ln('42%', 'h16'), '<i class="sk sq"></i>'), 'sk-mb');
    const hero = '<div class="sk-hero">' + ln('22%') + ln('48%', 'big') + '<div class="sk-row">' + ln('26%') + ln('26%') + '</div></div>';
    const listCard = n => card('<div class="sk-row sk-head">' + ln('30%') + ln('18%') + '</div>' +
      Array(n).fill(row(ln('40%') + ln('62%', 'thin'), ln('22%'))).join(''));
    let h;
    if (kind === 'detail') h = monthBar + hero + card(row(ln('46%'), ''), 'sk-strip') + listCard(3) + listCard(2) + listCard(2);
    else if (kind === 'analysis') h = monthBar + hero + '<div class="sk-seg"></div>' +
      card('<div class="sk-ring"></div><div class="sk-row sk-legend">' + ln('18%') + ln('18%') + ln('18%') + ln('18%') + '</div>') +
      card(Array(4).fill(row(ln('35%'), ln('24%'))).join(''));
    else if (kind === 'savings') h = hero + '<div class="sk-seg"></div>' +
      card('<div class="sk-ring"></div><div class="sk-row sk-legend">' + ln('24%') + ln('24%') + '</div>') +
      card(Array(3).fill(row(ln('35%'), ln('24%'))).join(''));
    else if (kind === 'me') h = card('<div class="sk-row sk-prof"><i class="sk av"></i><div class="sk-col">' + ln('30%') + ln('48%', 'thin') + '</div></div>') +
      card(row(ln('24%'), ln('36%')) + Array(2).fill('<div class="sk-dots">' + ln('36px') + Array(7).fill('<i class="sk dot"></i>').join('') + '</div>').join('')) +
      card(Array(2).fill(row('<i class="sk ic"></i>' + ln('40%'), ln('16%'))).join('')) +
      card(Array(4).fill(row('<i class="sk ic"></i>' + ln('40%'), ln('22%'))).join(''));
    else if (kind === 'form') h = card(row(ln('22%'), ln('26%', 'pill')) + '<i class="sk big" style="width:45%"></i>') +
      card(Array(3).fill(row(ln('18%'), ln('38%', 'box'))).join('')) +
      card(Array(3).fill(row(ln('18%'), ln('30%', 'box'))).join('')) +
      '<i class="sk btnsk"></i>';
    else if (kind === 'list') h = card(Array(7).fill(row('<i class="sk ic"></i>' + ln('42%'), ln('12%'))).join(''));
    else h = monthBar + hero + listCard(4);
    mount(h);
    S.nextAnim = null;
    app.classList.add('skel');
  }

  /** 依網址決定要用哪一種骨架 */
  function skelKind(hash) {
    const h = (hash || '').replace(/^#/, '') || 'detail';
    if (h.startsWith('edit/') || h.startsWith('inc/') || h.startsWith('me/field') || h.startsWith('me/cat/') || h.startsWith('me/acct/') || h.startsWith('me/bill/') || h === 'me/budget') return 'form';
    if (h.startsWith('me/')) return 'list';
    return ['detail', 'analysis', 'savings', 'me'].indexOf(h) >= 0 ? h : 'detail';
  }

  /** 數字從舊值滾動到新值（結餘、收入、支出） */
  function countUp(el, from, to, dur, fmt) {
    if (!el) return;
    fmt = fmt || money;                            // 預設顯示成金額，也可以傳別的格式（例如百分比）
    if (!ANIM_ON || from === to || from == null) { el.textContent = fmt(to); return; }
    const t0 = performance.now();
    dur = dur || 450;
    const step = now => {
      const p = Math.min(Math.max(now - t0, 0) / dur, 1);
      const e = 1 - Math.pow(1 - p, 3);          // easeOutCubic
      el.textContent = fmt(Math.round(from + (to - from) * e));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /** 底部提示，可以帶一個按鈕（例如「復原」） */
  function toast(msg, action) {
    document.querySelectorAll('.toast').forEach(t => t.remove());
    const t = document.createElement('div');
    t.className = 'toast';
    t.innerHTML = '<span>' + esc(msg) + '</span>' + (action ? '<button>' + esc(action.label) + '</button>' : '');
    document.body.appendChild(t);
    requestAnimationFrame(() => t.classList.add('show'));
    const close = () => { t.classList.remove('show'); setTimeout(() => t.remove(), 250); };
    if (action) t.querySelector('button').onclick = () => { close(); action.run(); };
    setTimeout(close, action ? 5000 : 2200);
  }

  /* ==========================================================
   * 頁面路由
   * ========================================================== */
  const TAB_ORDER = ['detail', 'analysis', 'savings', 'me'];
  function route() {
    const h = S.page;
    const isSub = h.startsWith('edit/') || h.startsWith('inc/') || h.startsWith('me/');   // 子頁面：從右邊滑入、隱藏分頁列
    const prev = S.lastHash || '';
    // 動畫方向：往深一層從右邊滑入、往回一層從左邊滑回；底部分頁照左右順序滑；其他同一層的往上浮出
    const isTab = x => TAB_ORDER.indexOf(x) >= 0;
    const depth = x => x.split('/').length;
    S.nextAnim = !prev || prev === h ? null : depth(h) > depth(prev) ? 'in-r' : depth(h) < depth(prev) ? 'in-l' : isTab(h) && isTab(prev) ? side(TAB_ORDER, prev, h) : 'in-f';
    const fromSub = prev.startsWith('edit/') || prev.startsWith('inc/');
    S.lastHash = h;

    const tab = h.startsWith('me/') ? 'me' : (isSub ? (S.formFrom || 'detail') : h);
    setTab(tab);
    document.body.classList.toggle('form-mode', isSub);   // 子頁面隱藏底部分頁，改顯示底部按鈕列

    if (h.startsWith('edit/')) { scrollToY(0); return openForm('tx', decodeURIComponent(h.slice(5))); }
    if (h.startsWith('inc/')) { scrollToY(0); return openForm('inc', decodeURIComponent(h.slice(4))); }
    if (h.startsWith('me/')) { scrollToY(0); return renderMeSub(h); }
    if (h === 'analysis') { if (!fromSub) S.anaShownTotal = null;   // 每次進分析，圓餅圖中間的總額跟圓弧一起從 0 長上來
      if (!fromSub) scrollToY(0); else setTimeout(() => scrollToY(S.anaScroll || 0), 0); return renderAnalysis(true); }
    if (h === 'savings') { scrollToY(0); return openCached('savings', 'savings', renderSavings); }
    if (h === 'me') { scrollToY(0); return openCached('me', 'mine', renderMe); }
    return renderDetail(true, fromSub);
  }

  /** 從明細或分析點一筆進編輯頁；記住從哪裡來，返回時回到原頁 */
  function openFormFrom(from, kind, id) {
    S.formFrom = from;
    if (from === 'detail') S.detailScroll = SC.scrollTop; else S.anaScroll = SC.scrollTop;
    go((kind === 'inc' ? 'inc/' : 'edit/') + encodeURIComponent(id));
  }

  /**
   * 存款、我的：手上有資料就先畫，同時背景重抓；沒有才顯示載入中
   * key：S 裡的欄位（savings／mine）
   */
  function openCached(hash, key, render) {
    if (S[key]) {
      render(S[key]);
      if (!S[key + 'Fresh']) {
        api(key).then(d => {
          S[key + 'Fresh'] = true;
          if (pageHash() !== '#' + hash) { S[key] = d; return; }
          if (JSON.stringify(d) === JSON.stringify(S[key])) return;   // 沒有變動就不重畫，避免閃一下
          const y = SC.scrollTop; render(d, true); scrollToY(y);
        }).catch(() => {});
      }
    } else {
      render();
    }
  }

  /* ==========================================================
   * 月份選擇器（明細、分析共用）
   * 點標題展開：上面切年份，下面 12 個月；明細頁右邊多一個搜尋鈕
   * ========================================================== */
  function monthBar(withSearch, allowYear) {
    const [y, mm] = S.ym.split('-');
    const yr = allowYear && S.anaYear;
    S.pickYear = S.pickYear || Number(y);
    const now = thisMonth();
    let months = '';
    for (let m = 1; m <= 12; m++) {
      const ym = S.pickYear + '-' + String(m).padStart(2, '0');
      months += '<button class="mo' + (ym === S.ym ? ' on' : '') + '" data-ym="' + ym + '"' + (ym > now ? ' disabled' : '') + '>' + m + ' 月</button>';
    }
    return '<div class="card mp">' +
      '<div class="mp-head"><button class="mp-title" id="mpToggle">' + (yr ? S.anaY + ' 年' : y + ' 年 ' + Number(mm) + ' 月') + '<i class="chev-d"></i></button>' +
      (withSearch ? '<button class="icon-btn" id="srToggle" aria-label="搜尋"><svg viewBox="0 0 24 24" width="20" height="20"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 20l-4-4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>' : '') +
      '</div>' +
      '<div class="acc" id="mpAcc"><div>' +
      (allowYear ? '<div class="mp-seg"><button data-pm="m" class="' + (yr ? '' : 'on') + '">按月</button><button data-pm="y" class="' + (yr ? 'on' : '') + '">按年</button></div>' : '') +
      (yr ? '<div class="mo-grid">' + yearList().map(v => '<button class="mo' + (v === S.anaY ? ' on' : '') + '" data-yr="' + v + '">' + v + '</button>').join('') + '</div>'
        : '<div class="mp-year"><button data-y="-1" aria-label="前一年">‹</button><b>' + S.pickYear + '</b>' +
          '<button data-y="1" aria-label="下一年"' + (S.pickYear >= Number(now.slice(0, 4)) ? ' disabled' : '') + '>›</button></div>' +
          '<div class="mo-grid">' + months + '</div>') + '</div></div>' +
      (withSearch ? '<div class="acc" id="srAcc"><div><div class="sr-box"><input id="srInput" type="search" placeholder="搜尋品項、分類、帳戶" value="' + esc(S.q || '') + '">' +
        '<button class="link" id="srAll">搜尋全部月份</button></div></div></div>' : '') +
      '</div>';
  }

  /** 可以選的年份：今年往前 5 年 */
  function yearList() {
    const now = Number(thisMonth().slice(0, 4));
    return [0, 1, 2, 3, 4, 5].map(k => now - 5 + k);
  }

  /** 綁定月份選擇器；onChange 在換月份後呼叫 */
  function bindMonthBar(onChange) {
    const acc = document.getElementById('mpAcc');
    const tg = document.getElementById('mpToggle');
    tg.onclick = () => {
      const open = acc.classList.toggle('open'); tg.classList.toggle('open');
      // 打開月份選擇器時，先在背景抓前三個月，點下去比較快
      if (open) for (let k = 1; k <= 3; k++) prefetchMonth(shiftMonth(S.ym, -k));
    };
    if (S.mpOpen || S.mpClosing) {
      // 整頁重畫前選單是打開的，新畫的這一個也直接放成打開（先關掉動畫，不然會從 0 再長一次）
      acc.style.transition = 'none';
      acc.classList.add('open'); tg.classList.add('open');
      void acc.offsetWidth;
      acc.style.transition = '';
      if (S.mpClosing) { acc.classList.remove('open'); tg.classList.remove('open'); }   // 選好月份了：從打開的樣子收起來
      S.mpOpen = false;
    }
    /**
     * 選了月份或年份：方塊先滑到新選的那一格，再收起選單、換下面的內容。
     * later：新的比較晚就是 true，內容從右邊滑入；比較早從左邊
     */
    const chosen = (b, later) => {
      Array.from(b.parentNode.children).forEach(x => x.classList.toggle('on', x === b));
      S.monthChanged = later ? 'in-r' : 'in-l';
      setTimeout(() => {
        if (!S.mpOpen) { acc.classList.remove('open'); tg.classList.remove('open'); }
        S.mpClosing = !S.mpOpen;            // 手上有資料時 onChange 會馬上重畫，bindMonthBar 會用到
        onChange();
        S.mpClosing = false;
      }, ANIM_ON ? 200 : 0);
    };
    app.querySelectorAll('[data-y]').forEach(b => b.onclick = () => {
      if (b.disabled) return;
      S.pickYear += Number(b.dataset.y);
      S.mpOpen = true;                      // 換年份後保持展開
      const card = app.querySelector('.mp');
      const tmp = document.createElement('div');
      tmp.innerHTML = monthBar(!!document.getElementById('srToggle'), !!app.querySelector('[data-pm]'));
      card.replaceWith(tmp.firstChild);
      bindMonthBar(onChange);
      play(app.querySelector('.mo-grid'), Number(b.dataset.y) > 0 ? 'in-r' : 'in-l');
      if (S.bindSearch) S.bindSearch();
    });
    // 分析頁：按月／按年切換、選年份
    app.querySelectorAll('[data-pm]').forEach(b => b.onclick = () => {
      const y = b.dataset.pm === 'y';
      if (y === !!S.anaYear) return;
      S.anaYear = y;
      if (y) S.anaY = S.anaY || Number(S.ym.slice(0, 4));
      S.mpOpen = y;                       // 換成按年時保持展開，讓人直接選年份
      chosen(b, y);
    });
    app.querySelectorAll('[data-yr]').forEach(b => b.onclick = () => {
      const y = Number(b.dataset.yr), old = S.anaY;
      if (y === old) { acc.classList.remove('open'); tg.classList.remove('open'); return; }
      S.anaY = y;
      chosen(b, y > old);
    });
    app.querySelectorAll('.mo:not([data-yr])').forEach(b => b.onclick = () => {
      if (b.disabled) return;
      const ym = b.dataset.ym, old = S.ym;
      if (ym === old) { acc.classList.remove('open'); tg.classList.remove('open'); return; }
      S.ym = ym;
      chosen(b, ym > old);
    });
  }

  /* ==========================================================
   * 明細頁
   * ========================================================== */
  S.monthCache = {};   // 看過的月份暫存，切回來不用再等
  S.yearCache = {};    // 分析「按年」看過的年份

  /**
   * useCache：有這個月的資料就直接畫
   * restore：從編輯頁回來時，捲回原本看的位置
   * 資料被改過（S.monthStale）時，先畫舊的，再在背景重抓、悄悄更新
   */
  async function renderDetail(useCache, restore) {
    if ((!S.month || S.month.ym !== S.ym) && S.monthCache[S.ym]) S.month = S.monthCache[S.ym];
    const hasCache = useCache !== false && S.month && S.month.ym === S.ym;
    if (!hasCache) {
      // 已經有畫面時只把列表變淡，不整頁換成「載入中」
      if (app.querySelector('.hero') && !app.classList.contains('skel')) app.classList.add('loading'); else showSkeleton(skelKind(pageHash()));
      try { S.month = await api('month', { ym: S.ym, who: 'all' }); S.monthStale = false; S.monthCache[S.ym] = S.month; }
      catch (e) { app.classList.remove('loading'); return toast(e.message); }
    }
    drawDetail();
    scrollToY(restore ? (S.detailScroll || 0) : 0);
    prefetchAround(S.ym);
    if (hasCache && (S.monthStale || S.month.stale)) refreshMonthQuietly();
  }

  /**
   * 預先在背景抓某個月份（還沒看過才抓），切過去時就不用等 Apps Script
   */
  const monthLoading = {};
  function prefetchMonth(ym) {
    if (!S.ready || S.monthCache[ym] || monthLoading[ym] || ym > thisMonth()) return;
    monthLoading[ym] = true;
    api('month', { ym: ym, who: 'all' }).then(d => { S.monthCache[ym] = d; }).catch(() => {}).then(() => { delete monthLoading[ym]; });
  }
  /** 目前月份的前後各一個月 */
  function prefetchAround(ym) { prefetchMonth(shiftMonth(ym, -1)); prefetchMonth(shiftMonth(ym, 1)); }

  /** 兩份月份資料內容一樣嗎（一樣就不用重畫，避免畫面跳動） */
  function sameMonth(a, b) {
    return !!a && !!b && a.ym === b.ym && JSON.stringify([a.records, a.incomes, a.pendingRecon, a.deposits, a.carry]) === JSON.stringify([b.records, b.incomes, b.pendingRecon, b.deposits, b.carry]);
  }

  /** 背景重抓這個月，抓到後保持捲動位置重畫 */
  function refreshMonthQuietly() {
    const ym = S.ym;
    api('month', { ym: ym, who: 'all' }).then(d => {
      S.monthCache[ym] = d;
      if (S.ym !== ym) return;
      const same = sameMonth(S.month, d);
      S.month = d; S.monthStale = false;
      if (same) return;   // 沒有變動就不重畫
      if (pageHash() === '#detail') { const y = SC.scrollTop; drawDetail(true); scrollToY(y); } else syncForm();
    }).catch(() => {});
  }

  /** 依目前篩選算出結餘卡片要顯示的數字 */
  /**
   * 篩選規則（明細、分析、上方數字共用）
   *   all：全部
   *   共同：歸屬是共同的
   *   名字：只看「歸屬」是這個人的（歸屬填了別人，就不會出現在自己這裡）
   *   acct:帳戶名稱：付款帳戶（收入是入帳帳戶）是這個帳戶的
   */
  function passTx(r, who) {
    if (who === 'all') return true;
    if (who.indexOf('acct:') === 0) return r.account === who.slice(5);
    return r.owner === who;
  }
  function passInc(i, who) {
    if (who === 'all') return true;
    if (who.indexOf('acct:') === 0) return i.account === who.slice(5);
    return i.owner === who;
  }
  /**
   * 顯示用的短帳戶名稱：自己的帳戶拿掉前面的人名，例如婷看到「國泰世華」。
   * 另一人的帳戶維持全名（例如「宇辰國泰世華」），兩人的紀錄排在一起時才分得出來。
   * 只用在畫面文字；篩選、儲存、送到後端的一律用全名。
   * @param {string} name  帳戶全名（試算表「帳戶名稱」）
   * @param {string} owner 已經有「誰的帳戶」標題時傳那個人的名字，會改成拿掉他的名字；沒傳就是自己
   */
  function acctName(name, owner) {
    const n = String(name || ''), who = String(owner || (S.me && S.me.name) || '');
    return who && n.length > who.length && n.indexOf(who) === 0 ? n.slice(who.length) : n;
  }
  /** 下拉選單上顯示的名字 */
  function whoLabel(f) { return f === 'all' ? '全部' : f.indexOf('acct:') === 0 ? acctName(f.slice(5)) : f; }
  /** 帳戶篩選：自己的帳戶＋共同的帳戶 */
  function myAccounts() {
    return (S.me.accounts || []).filter(a => a.owner === S.me.name || a.owner === '共同').map(a => 'acct:' + a.name);
  }

  /** 分析頁「按年」時用整年的資料，其他時候用這個月 */
  function anaSrc() {
    return (S.anaYear && pageHash() === '#analysis' && S.yearCache[S.anaY]) || S.month;
  }

  /**
   * 依篩選算出上方卡片的數字。
   * 有用「存」轉進存款時，大數字＝收入－支出－存入，標題寫「可動用（已扣存款）」；支出不變。
   * 手動更新餘額不算存入。篩選帳戶時，只扣從那個帳戶轉出的（x.from，來自試算表「設定」的「存款轉出帳戶_名字」）。
   * 上個月的結餘（m.carry，後端 carryOver_ 即時推算）會加進大數字，但不算收入，收入和支出維持當月的數字。
   * 共同（只看支出）和單一帳戶不帶入：刷卡記在信用卡，不會從扣款帳戶扣掉，累加起來會越差越多。
   */
  function heroNumbers(who) {
    const m = anaSrc();
    const expense = m.records.filter(r => r.counted && passTx(r, who)).reduce((s, r) => s + r.amount, 0);
    const income = m.incomes.filter(i => passInc(i, who)).reduce((s, r) => s + r.amount, 0);
    const acct = who.indexOf('acct:') === 0;
    // 舊快取沒有 deposits 時當作 0，等背景更新
    const saved = acct && !income ? 0   // 只有支出的帳戶顯示花了多少，不是可動用，所以不扣
      : (m.deposits || []).filter(x => who === 'all' || x.name === who || (acct && x.from === who.slice(5))).reduce((s, x) => s + x.amt, 0);
    const pre = m.year ? m.ym + ' 年' : '';
    // 沒有 carry（起算月份以前、或舊快取）時當作 0
    const carry = !m.carry || who === '共同' || acct ? 0 : who === 'all' ? m.carry.all : m.carry.people[who] || 0;
    let label = who === 'all' ? (m.year ? pre + '結餘' : '本月結餘') : who === '共同' ? pre + '共同支出'
      : acct ? whoLabel(who) + (income ? '的結餘' : '的支出') : who + (m.year ? ' ' + pre : '的') + '結餘';
    if (saved) label = (who === 'all' ? (m.year ? pre : '本月') : whoLabel(who) + (m.year ? ' ' + pre : '')) + '可動用（已扣存款）';
    // 只有支出的帳戶（信用卡）直接顯示花了多少，比顯示負數好懂
    const big = who === '共同' || (acct && !income) ? expense : carry + income - expense - saved;
    return { expense: expense, income: income, saved: saved, carry: carry, carryText: carryText(carry, m.year), label: label, big: big };
  }

  /** 大數字下面那行小字：含上月結餘 12,345；上個月透支時寫「已扣上月透支」；沒有帶入就是空字串 */
  function carryText(n, year) {
    const t = year ? '去年' : '上月';
    return !n ? '' : (n > 0 ? '含' + t + '結餘 ' : '已扣' + t + '透支 ') + money(Math.abs(n));
  }

  /** 畫整個明細頁（quiet：背景更新，不跑進場動畫、不重設數字動畫） */
  function drawDetail(quiet) {
    const m = S.month;
    if (S.who.indexOf('acct:') === 0 && myAccounts().indexOf(S.who) < 0) S.who = 'all';
    const n = heroNumbers(S.who);
    const filters = ['all'].concat(S.me.users, ['共同']);
    const whoName = f => f === 'all' ? '全部' : f;

    let html = monthBar(true);
    html += heroHtml(n);

    if (m.pendingRecon > 0) {
      html += '<button class="notice" id="reconGo"><span>還有 <b>' + m.pendingRecon + '</b> 張發票待對帳</span><span class="muted">開始對帳 ›</span></button>';
    }
    html += '<div id="list"></div>';
    if (quiet) { const keep = S.nextAnim; S.nextAnim = null; mount(html); S.nextAnim = keep; } else mount(html);
    drawList();

    if (!quiet) afterMonthDraw(n); else S.shown = { who: S.who, big: n.big, income: n.income, expense: n.expense };

    bindMonthBar(() => renderDetail());
    const rg = document.getElementById('reconGo');
    if (rg) rg.onclick = () => go('me/recon');
    bindSearch();
    S.bindSearch = bindSearch;

    bindHero(() => drawList('in-f'));
  }
  /**
   * 明細、分析共用的換月份效果：
   * 結餘數字從上次顯示的值滾過去，月份選擇器下面的內容照月份先後從右邊或左邊滑入
   */
  function afterMonthDraw(n) {
    if (S.shown && S.shown.who === S.who) {
      const big = document.getElementById('heroBig');
      if (S.shown.big !== n.big && n.big >= 0 && S.shown.big >= 0) countUp(big, S.shown.big, n.big);
      countUp(document.getElementById('heroInc'), S.shown.income, n.income);
      countUp(document.getElementById('heroExp'), S.shown.expense, n.expense);
    }
    S.shown = { who: S.who, big: n.big, income: n.income, expense: n.expense };
    if (S.monthChanged) {
      Array.from(app.children).forEach(el => {
        if (!el.classList.contains('mp')) play(el, S.monthChanged);
      });
    }
    S.monthChanged = null;
  }

  /** 結餘卡片（明細、分析共用）：右上角下拉選單切換 全部／每個人／共同 */
  function heroHtml(n) {
    const filters = ['all'].concat(S.me.users, ['共同']);
    const accts = myAccounts();
    const whoName = whoLabel;
    const item = f => { const x = heroNumbers(f); return '<button class="pop-i' + (f === S.who ? ' on' : '') + '" data-who="' + esc(f) + '"><span>' + esc(whoName(f)) + '</span><span class="num">' +
      (x.big < 0 ? '−' : '') + money(Math.abs(x.big)) + '</span></button>'; };
    let html = '';
    html += '<div class="hero"><div class="row"><div class="label" id="heroLabel">' + esc(n.label) + '</div>' +
      '<button class="who-btn" id="whoBtn">' + esc(whoName(S.who)) + '<i class="chev-d sm"></i></button></div>' +
      '<div class="big num" id="heroBig">' + (n.big < 0 ? '−' : '') + money(Math.abs(n.big)) + '</div>' +
      '<div class="carry num" id="heroCarry"' + (n.carryText ? '' : ' hidden') + '>' + esc(n.carryText) + '</div>' +
      '<div class="foot"><span>收入 <b class="num" id="heroInc">' + money(n.income) + '</b></span><span>支出 <b class="num" id="heroExp">' + money(n.expense) + '</b></span>' +
      '<span id="heroSavBox"' + (n.saved ? '' : ' hidden') + '>存入 <b class="num" id="heroSav">' + money(n.saved) + '</b></span></div>' +
      '<div class="pop" id="whoPop">' + filters.map(item).join('') +
      (accts.length ? '<div class="pop-t">我的帳戶</div>' + accts.map(item).join('') : '') + '</div></div>';
    return html;
  }

  /** 更新卡片標題、「上月結餘」那行和「存入」那一格（沒有就藏起來） */
  function showHeroSaved(n) {
    const label = document.getElementById('heroLabel');
    if (!label) return;
    label.textContent = n.label;
    const carry = document.getElementById('heroCarry');
    carry.hidden = !n.carryText;
    carry.textContent = n.carryText;
    document.getElementById('heroSavBox').hidden = !n.saved;
    document.getElementById('heroSav').textContent = money(n.saved);
  }

  /** 綁定下拉選單；切換後數字滾動，再呼叫 onChange 更新下面的內容 */
  function bindHero(onChange) {
    const whoName = whoLabel;
    const pop = document.getElementById('whoPop');
    document.getElementById('whoBtn').onclick = e => { e.stopPropagation(); pop.classList.toggle('open'); };
    pop.querySelectorAll('[data-who]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      pop.classList.remove('open');
      if (b.dataset.who === S.who) return;
      const old = heroNumbers(S.who);
      S.who = b.dataset.who;
      const nn = heroNumbers(S.who);
      document.getElementById('whoBtn').firstChild.textContent = whoName(S.who);
      showHeroSaved(nn);
      pop.querySelectorAll('.pop-i').forEach(x => x.classList.toggle('on', x.dataset.who === S.who));
      const big = document.getElementById('heroBig');
      if (old.big >= 0 && nn.big >= 0) countUp(big, old.big, nn.big); else big.textContent = (nn.big < 0 ? '−' : '') + money(Math.abs(nn.big));
      countUp(document.getElementById('heroInc'), old.income, nn.income);
      countUp(document.getElementById('heroExp'), old.expense, nn.expense);
      S.shown = { who: S.who, big: nn.big, income: nn.income, expense: nn.expense };
      onChange();
    });
  }

  // 點畫面其他地方就收起下拉選單
  document.addEventListener('click', () => { const p = document.getElementById('whoPop'); if (p) p.classList.remove('open'); });

  /** 搜尋：打字即時篩選這個月；按「搜尋全部月份」查全部 */
  function bindSearch() {
    const tg = document.getElementById('srToggle');
    if (!tg) return;
    const acc = document.getElementById('srAcc');
    const inp = document.getElementById('srInput');
    if (S.q) acc.classList.add('open');
    tg.onclick = () => {
      const open = acc.classList.toggle('open');
      if (open) setTimeout(() => inp.focus(), 50);
      else if (S.q || S.searchAll) { S.q = ''; inp.value = ''; S.searchAll = null; drawList('fade-in'); }
    };
    inp.oninput = () => { S.q = inp.value.trim(); S.searchAll = null; drawList('fade-in'); };
    document.getElementById('srAll').onclick = async () => {
      if (!S.q) return toast('先輸入要找的字');
      const box = document.getElementById('list');
      box.classList.add('dim');
      try { S.searchAll = await api('search', { q: S.q }); drawList('fade-in'); }
      catch (e) { toast(e.message); }
      box.classList.remove('dim');
    };
  }

  /** 一列紀錄（支出或收入）；可以修改的列包在可左滑刪除的外框裡 */
  function rowHtml(r, kind, showYear) {
    const canSwipe = r.editable && r.source !== '分期';
    const dateTxt = showYear ? '<span class="muted sm">' + r.date.slice(0, 4) + '/' + dayLabel(r.date) + '</span>' : '';
    let inner;
    if (kind === 'inc') {
      inner = '<div class="main"><div class="cat inc-c">收入' + (r.account ? '<span class="tag">' + esc(acctName(r.account)) + '</span>' : '') + dateTxt + '</div>' +
        '<div class="item">' + esc(r.item || '收入') + '</div></div>' +
        '<div class="amt inc num">+' + money(r.amount) + '<span class="chev">›</span></div>';
    } else {
      const tags = (r.source === '載具' ? '<span class="tag">載具</span>' : '') +
        (r.source === '分期' ? '<span class="tag">分期</span>' : '') +
        (!r.counted ? '<span class="tag">不算支出</span>' : '');
      inner = '<div class="main"><div class="cat">' + esc(r.category) + (r.account ? '<span class="tag">' + esc(acctName(r.account)) + '</span>' : '') + dateTxt + '</div>' +
        '<div class="item">' + esc(r.item || r.category) + tags + '</div></div>' +
        '<div class="amt num' + (r.counted ? '' : ' off') + '">-' + money(r.amount) + '<span class="chev">›</span></div>';
    }
    const hl = S.highlight === r.id ? ' flash' : '';
    return '<div class="swr' + hl + '" data-id="' + esc(r.id) + '" data-kind="' + kind + '">' +
      (canSwipe ? '<button class="sw-del" aria-label="刪除"><svg viewBox="0 0 24 24" width="22" height="22"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg></button>' : '') +
      '<div class="rec' + (canSwipe ? ' can-sw' : '') + '">' + inner + '</div></div>';
  }

  /**
   * 紀錄的排序：越晚的越上面。
   * 先比消費日期（新到舊），同一天再比記下的時間（新到舊），
   * 所以補記舊日期或匯入舊發票時，會排在它自己的日期，不會蓋過今天的消費。
   * 記下的時間取自紀錄 ID：Apps Script 的 newId_ 產生「T 或 R＋年月日時分秒＋流水號」，
   * 拿掉開頭字母後，支出和收入可以直接一起比。
   */
  function newestFirst(a, b) {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    const x = String(a.id || '').slice(1), y = String(b.id || '').slice(1);
    return x === y ? 0 : x < y ? 1 : -1;
  }

  /** 只重畫列表（篩選、搜尋時用，不動上面的卡片和輸入框）；anim 是 play() 的動畫名稱，沒給就不動 */
  function drawList(anim) {
    const box = document.getElementById('list');
    if (!box) return;
    let html = '';
    const q = (S.q || '').toLowerCase();
    const hit = r => !q || [r.item, r.category, r.account].some(s => String(s || '').toLowerCase().indexOf(q) >= 0);

    if (S.searchAll) {
      // 全部月份的搜尋結果
      const all = S.searchAll.records.map(r => ({ r: r, k: 'tx' })).concat(S.searchAll.incomes.map(r => ({ r: r, k: 'inc' })))
        .sort((a, b) => newestFirst(a.r, b.r));
      html += '<div class="sec-t">全部月份找到 ' + all.length + ' 筆「' + esc(S.searchAll.q) + '」</div>';
      html += all.length ? '<div class="day">' + all.map(x => rowHtml(x.r, x.k, true)).join('') + '</div>' : '<div class="state">找不到</div>';
    } else {
      const m = S.month;
      const pass = r => passTx(r, S.who);
      const rows = m.records.filter(r => pass(r) && hit(r)).map(r => ({ r: r, k: 'tx' }))
        .concat(m.incomes.filter(i => passInc(i, S.who) && hit(i)).map(i => ({ r: i, k: 'inc' })))
        .sort((a, b) => newestFirst(a.r, b.r));   // 同一天裡最後記的排最上面
      const days = {};
      rows.forEach(x => { (days[x.r.date] = days[x.r.date] || []).push(x); });
      const dates = Object.keys(days).sort().reverse();
      if (!dates.length) html += '<div class="state">' + (q ? '這個月找不到「' + esc(S.q) + '」' : '這個月還沒有紀錄') + '</div>';
      dates.forEach(d => {
        const list = days[d];
        const out = list.filter(x => x.k === 'tx' && x.r.counted).reduce((s, x) => s + x.r.amount, 0);
        const inc = list.filter(x => x.k === 'inc').reduce((s, x) => s + x.r.amount, 0);
        const net = inc - out;
        html += '<div class="day"><div class="day-head"><span>' + dayLabel(d) + '</span><span class="num">' + (net ? (net > 0 ? '+' : '−') + money(Math.abs(net)) : '') + '</span></div>' +
          list.map(x => rowHtml(x.r, x.k)).join('') + '</div>';
      });
    }
    box.innerHTML = html;
    play(box, anim);
    S.highlight = null;
    bindRows(box);
  }

  /* ---------- 左滑刪除 ---------- */
  const SW_OPEN = -84;           // 打開時往左移多少
  let swOpenEl = null;           // 目前打開的那一列

  function closeSwipe(el) {
    if (!el) return;
    const rec = el.querySelector('.rec');
    rec.style.transition = '';
    rec.style.transform = '';
    el.classList.remove('open');
    if (swOpenEl === el) swOpenEl = null;
    // 等收回的動畫跑完，再把紅色刪除鈕藏起來
    clearTimeout(el._swT);
    el._swT = setTimeout(() => { if (!el.classList.contains('open')) el.classList.remove('sw-on'); }, ANIM_ON ? 300 : 0);
  }

  function bindRows(box) {
    box.querySelectorAll('.swr').forEach(el => {
      const rec = el.querySelector('.rec');
      const kind = el.dataset.kind, id = el.dataset.id;

      // 點一下：打開的列先收起來，其他情況進編輯頁
      rec.addEventListener('click', () => {
        if (el.classList.contains('open') || swOpenEl) { closeSwipe(swOpenEl); return; }
        openFormFrom('detail', kind, id);
      });

      const del = el.querySelector('.sw-del');
      if (!del) return;
      del.onclick = () => swipeDelete(el, kind, id);

      // 手指左右滑動
      let x0 = 0, y0 = 0, base = 0, dx = 0, mode = '';
      rec.addEventListener('touchstart', e => {
        const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; dx = 0; mode = '';
        base = el.classList.contains('open') ? SW_OPEN : 0;
        if (swOpenEl && swOpenEl !== el) closeSwipe(swOpenEl);
      }, { passive: true });
      rec.addEventListener('touchmove', e => {
        const t = e.touches[0];
        const mx = t.clientX - x0, my = t.clientY - y0;
        if (!mode) { if (Math.abs(mx) > 8 && Math.abs(mx) > Math.abs(my)) mode = 'h'; else if (Math.abs(my) > 8) mode = 'v'; }
        if (mode !== 'h') return;
        e.preventDefault();
        if (!el.classList.contains('sw-on')) { clearTimeout(el._swT); el.classList.add('sw-on'); }   // 確定是左右滑才顯示刪除鈕
        dx = mx;
        let x = base + dx;
        if (x > 0) x = x / 4;                              // 往右拉有阻力
        if (x < SW_OPEN) x = SW_OPEN + (x - SW_OPEN) / 3;  // 拉超過也有阻力
        rec.style.transition = 'none';
        rec.style.transform = 'translateX(' + x + 'px)';
      }, { passive: false });
      rec.addEventListener('touchend', () => {
        if (mode !== 'h') return;
        rec.style.transition = '';
        const x = base + dx;
        if (x < SW_OPEN / 2) { rec.style.transform = 'translateX(' + SW_OPEN + 'px)'; el.classList.add('open'); swOpenEl = el; }
        else closeSwipe(el);
      });
    });
  }

  /** 左滑後按垃圾桶：這一列收起來、從試算表刪除，下方提示可以復原 */
  async function swipeDelete(el, kind, id) {
    const list = kind === 'inc' ? S.month.incomes : S.month.records;
    const idx = list.findIndex(r => r.id === id);
    const rec = idx >= 0 ? list[idx] : null;
    swOpenEl = null;
    el.style.height = el.offsetHeight + 'px';
    void el.offsetWidth;
    el.classList.add('gone');                 // CSS 讓高度縮到 0
    if (rec) list.splice(idx, 1);
    const after = () => { recalcMonth(); const y = SC.scrollTop; drawDetail(); scrollToY(y); };
    setTimeout(after, ANIM_ON ? 260 : 0);
    try {
      await api(kind === 'inc' ? 'delinc' : 'delete', { id: id });
      S.monthStale = true; S.reportStale = true;
      toast('已刪除' + (rec ? '「' + (rec.item || '') + '」' : ''), { label: '復原', run: () => undoDelete(kind, id, rec) });
    } catch (e) {
      if (rec) list.splice(idx, 0, rec);
      recalcMonth(); drawDetail();
      toast(e.message);
    }
  }

  async function undoDelete(kind, id, rec) {
    try {
      const r = await api(kind === 'inc' ? 'undoinc' : 'undo', { id: id });
      (kind === 'inc' ? S.month.incomes : S.month.records).push(r || rec);
      S.highlight = id;
      recalcMonth();
      if (pageHash() === '#detail') { const y = SC.scrollTop; drawDetail(); scrollToY(y); }
      toast('已復原');
    } catch (e) { toast(e.message); }
  }

  /** 依手上的紀錄重新加總這個月的收入、支出、結餘 */
  function recalcMonth() {
    const m = S.month;
    if (!m) return;
    m.expense = m.records.filter(r => r.counted).reduce((s, r) => s + r.amount, 0);
    m.income = m.incomes.reduce((s, r) => s + r.amount, 0);
    m.balance = m.income - m.expense;
    S.monthCache[m.ym] = m;
  }

  /** 改完一筆後更新手上的資料；newRec 為 null 表示刪掉，kindNew 不同表示支出↔收入互換 */
  function patchRecord(kindOld, id, newRec, kindNew) {
    S.patchSeq = (S.patchSeq || 0) + 1;   // 記下「手上的資料改過了」，start() 用來判斷 boot 的回傳是不是改之前的
    S.reportStale = true;
    S.monthStale = true;
    if (!S.month) return;
    const from = kindOld === 'inc' ? S.month.incomes : S.month.records;
    const i = from.findIndex(r => r.id === id);
    if (i >= 0) from.splice(i, 1);
    if (newRec && newRec.date.slice(0, 7) === S.month.ym) {
      const to = (kindNew || kindOld) === 'inc' ? S.month.incomes : S.month.records;
      if (i >= 0 && (kindNew || kindOld) === kindOld) to.splice(i, 0, newRec); else to.push(newRec);
      S.highlight = newRec.id;
    }
    recalcMonth();
  }

  /* ==========================================================
   * 編輯頁（支出、收入共用）
   * 每個欄位點了在原地展開（分類、日期、帳戶、歸屬），改完按下面「儲存」一次送出
   * ========================================================== */
  const E = {};   // 正在編輯的紀錄：{ kind, orig, d(草稿), canEdit, lock }

  /**
   * 抓編輯頁的選項（分類、帳戶、歸屬）。同時被呼叫多次時共用同一個請求。
   * 如果編輯頁已經用手機裡的舊選項畫好，抓到新的會直接換上，不影響正在填的內容。
   */
  async function loadOptions() {
    if (!S.optionsP) {
      S.optionsP = api('options').then(d => {
        const changed = S.options && JSON.stringify(S.options) !== JSON.stringify(d);
        S.options = d;
        if (changed && formOpen()) refreshForm();
        return d;
      }).catch(e => { S.optionsP = null; throw e; });
    }
    return S.optionsP;
  }

  /** 抓單筆支出；同一筆正在抓的時候共用同一個請求（start() 會提早先抓） */
  const txLoading = {};
  function fetchTx(id) {
    if (!txLoading[id]) {
      const clear = () => { delete txLoading[id]; };
      txLoading[id] = api('tx', { id: id });
      txLoading[id].then(clear, clear);
    }
    return txLoading[id];
  }

  /** 目前手上的資料裡找這一筆（這個月 → 搜尋結果 → 按年） */
  function findLocal(kind, id) {
    const pick = m => m && (kind === 'inc' ? m.incomes : m.records).find(x => x.id === id);
    return pick(S.month) || pick(S.searchAll) || (S.anaYear && pick(S.yearCache[S.anaY])) || null;
  }

  /**
   * 打開編輯頁。
   * 速度重點：每問一次 Apps Script 都要一兩秒，所以「這筆紀錄」和「選項」同時抓，不要一個等一個；
   * 手機裡已經有的就直接畫，等 start() 的 boot 回來再用 syncForm() 核對成最新內容。
   */
  let openSeq = 0;   // 每次打開編輯頁加 1；等資料時如果又打開一次或離開了，舊的那次就作廢，才不會重畫洗掉輸入
  async function openForm(kind, id) {
    const seq = ++openSeq, page = S.page;
    const stale = () => seq !== openSeq || page !== S.page;
    const options = S.options ? null : loadOptions();
    if (options) options.catch(() => {});   // 真正的錯誤在下面 await 時處理
    let r = findLocal(kind, id);
    if ((!r || !S.options) && !app.classList.contains('skel')) showSkeleton('form');
    try {
      if (!r && kind === 'inc') {
        // 收入：從聊天卡片直接打開時，手機上可能還沒有那個月的資料，抓那個月再找
        await READY;
        for (const ym of new Set([S.ym, thisMonth(), shiftMonth(thisMonth(), -1)])) {
          const m = S.monthCache[ym] || await api('month', { ym: ym });
          if (stale()) return;
          r = (m.incomes || []).find(x => x.id === id);
          if (r) break;
        }
        if (!r) return showState('找不到這筆收入，可能已經刪除了');
      } else if (!r) {
        r = await fetchTx(id);
      }
      if (options) await options;
    } catch (e) { if (!stale()) showState(e.message); return; }
    if (stale()) return;
    E.kind = kind;
    E.orig = r;
    E.gone = false;
    // 草稿：type 是目前選的屬性（支出 tx／收入 inc），可以切換
    E.d = Object.assign({ type: kind }, draftOf(r));
    E.lock = !r.editable ? '這筆是 ' + (r.recorder || '另一半') + ' 記的，只能看不能改'
      : (kind === 'tx' && r.source === '分期' ? '分期款請在聊天室按「修正」改整個分期' : '');
    E.canEdit = !E.lock;
    E.calYm = r.date.slice(0, 7);
    drawForm();
  }

  /** 紀錄 → 編輯頁草稿要用的欄位 */
  function draftOf(r) {
    return { amount: r.amount, date: r.date, item: r.item || '', category: r.category || '其他',
      account: r.account || '', owner: r.owner || S.me.name };
  }

  /** 編輯頁現在是不是已經畫好、開著 */
  function formOpen() {
    return !!E.orig && /^(edit|inc)\//.test(S.page) && S.page.endsWith('/' + encodeURIComponent(E.orig.id)) && !!app.querySelector('.form');
  }

  /**
   * 編輯頁可能是用手機裡的舊資料先畫的，這裡用最新內容核對：
   *   還沒動過的欄位 → 換成最新的；已經改過的欄位 → 保留使用者打的。
   * 婷和宇辰可能同時改帳，核對過才不會看到舊金額。儲存時本來就只送有改的欄位，不會蓋掉另一人的修改。
   */
  async function syncForm() {
    if (!formOpen()) return;
    const old = E.orig, kind = E.kind, patched = S.patchSeq;
    let r = (kind === 'inc' ? S.month.incomes : S.month.records).find(x => x.id === old.id);
    if (!r && kind === 'tx') {
      try { r = await fetchTx(old.id); }
      catch (e) {
        if (/找不到/.test(e.message) && formOpen() && E.orig === old) { E.gone = true; updateSaveBtn(); toast('這筆已經被刪除了'); }
        return;
      }
    }
    const saveBtn = document.getElementById('save');
    // 等待期間換了一筆、拆過帳、或正在儲存，就不要動
    if (!r || !formOpen() || E.orig !== old || S.patchSeq !== patched || (saveBtn && saveBtn.classList.contains('busy'))) return;
    const a = draftOf(old), b = draftOf(r);
    let changed = false;
    Object.keys(b).forEach(k => {
      if (a[k] === b[k]) return;
      changed = true;
      if (E.d[k] === a[k]) E.d[k] = b[k];
    });
    E.orig = r;
    if (changed) refreshForm();
  }

  /** 不重畫整頁，只把編輯頁的值和選項換成 E.d、S.options 的內容（鍵盤和展開中的欄位不受影響） */
  function refreshForm() {
    const d = E.d;
    const put = (id, f) => { const el = document.getElementById(id); if (el) f(el); };
    put('amt', el => { if (Number(el.value) !== Number(d.amount)) el.value = d.amount; });
    put('item', el => { if (el.value.trim() !== d.item) el.value = d.item; });
    put('v-cat', el => { el.textContent = d.category; });
    put('v-date', el => { el.textContent = longDate(d.date); });
    put('v-acct', el => { el.textContent = acctName(d.account) || '未填'; });
    put('v-owner', el => { el.textContent = d.owner; });
    put('acc-cat', el => { el.firstElementChild.innerHTML = optGrid(S.options.categories, d.category, 'cat'); });
    put('acc-acct', el => { el.firstElementChild.innerHTML = accountOpts(); });
    put('ownerOpts', el => { el.innerHTML = optGrid(ownerList(), d.owner, 'owner'); });
    E.calYm = d.date.slice(0, 7);
    drawCal();   // 裡面會呼叫 placePills()，上面剛換過的選項也一起放好方塊
    if (E.canEdit) { E.bindOpts(); E.fitInputs(); updateSaveBtn(); }
    else app.querySelectorAll('.form .opt').forEach(b => { b.disabled = true; });
  }

  /** 日期文字：2026 年 12 月 20 日（日） */
  function longDate(iso) {
    const d = new Date(iso + 'T00:00:00');
    return d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日（' + '日一二三四五六'[d.getDay()] + '）';
  }

  /** 選項按鈕；show 可以指定畫面上怎麼顯示（data 裡仍是原本的值） */
  function optGrid(list, cur, attr, show) {
    return '<div class="opts">' + list.map(o =>
      '<button class="opt' + (o === cur ? ' on' : '') + '" data-' + attr + '="' + esc(o) + '">' + esc(show ? show(o) : o) + '</button>').join('') + '</div>';
  }

  function accountOpts() {
    const o = S.options;
    const owners = Object.keys(o.accounts).sort((a, b) => (a === o.me ? -1 : b === o.me ? 1 : 0));
    return owners.map(k => '<div class="group">' + esc(k) + ' 的帳戶</div>' + optGrid(o.accounts[k], E.d.account, 'acct', n => acctName(n, k))).join('');
  }

  function ownerList() {
    return E.d.type === 'inc' ? S.me.users : S.options.owners;
  }

  /** 畫編輯頁 */
  function drawForm() {
    const d = E.d, r = E.orig, dis = E.canEdit ? '' : ' disabled';
    const isTx = d.type === 'tx';
    let h = '<div class="form' + (E.canEdit ? '' : ' ro') + '">';

    // 屬性＋分類
    h += '<div class="card f">' +
      '<div class="frow"><span class="k">屬性</span><div class="seg2" id="typeSeg"><button data-type="tx" class="' + (isTx ? 'on' : '') + '"' + dis + '>支出</button>' +
      '<button data-type="inc" class="' + (isTx ? '' : 'on') + '"' + dis + '>收入</button><i class="seg-pill"></i></div></div>' +
      '<div class="acc' + (isTx ? ' open' : '') + '" id="catWrap"><div>' +
      '<button class="frow" data-acc="cat"' + dis + '><span class="k">分類</span><span class="v" id="v-cat">' + esc(d.category) + '</span><i class="chev-d"></i></button>' +
      '<div class="acc" id="acc-cat"><div>' + optGrid(S.options.categories, d.category, 'cat') + '</div></div>' +
      '</div></div></div>';

    // 金額＋日期
    h += '<div class="card f">' +
      '<label class="frow"><span class="k">金額</span><span class="amtbox"><span class="sign" id="sign">' + (isTx ? '−' : '+') + '</span>' +
      '<input id="amt" inputmode="numeric" pattern="[0-9]*" value="' + d.amount + '"' + dis + '></span></label>' +
      '<button class="frow" data-acc="date"' + dis + '><span class="k">日期</span><span class="v" id="v-date">' + longDate(d.date) + '</span><i class="chev-d"></i></button>' +
      '<div class="acc" id="acc-date"><div><div class="cal" id="cal"></div></div></div>' +
      '</div>';

    // 品項
    h += '<div class="card f"><div class="k" style="padding:12px 0 8px">品項</div>' +
      // 用會自動長高的多行欄位，品項很長（載具的商品名稱）也看得到全部的字
      // 上限 100 字，要和 Apps Script 儲存品項的上限一致
      '<textarea id="item" class="tin tarea" rows="1" maxlength="100" placeholder="例如 午餐"' + dis + '>' + esc(d.item) + '</textarea></div>';

    // 帳戶＋歸屬
    h += '<div class="card f">' +
      '<button class="frow" data-acc="acct"' + dis + '><span class="k">帳戶</span><span class="v" id="v-acct">' + esc(acctName(d.account) || '未填') + '</span><i class="chev-d"></i></button>' +
      '<div class="acc" id="acc-acct"><div>' + accountOpts() + '</div></div>' +
      '<button class="frow" data-acc="owner"' + dis + '><span class="k" id="k-owner">' + (isTx ? '歸屬' : '誰的') + '</span><span class="v" id="v-owner">' + esc(d.owner) + '</span><i class="chev-d"></i></button>' +
      '<div class="acc" id="acc-owner"><div id="ownerOpts">' + optGrid(ownerList(), d.owner, 'owner') + '</div></div>' +
      '</div>';

    // 唯讀資訊
    h += '<div class="card f info">' +
      (r.recorder ? '<div class="frow"><span class="k">記錄者</span><span class="v">' + esc(r.recorder) + '</span></div>' : '') +
      (r.invoice ? '<div class="frow"><span class="k">發票</span><span class="v muted">' + esc(r.invoice) + '</span></div>' : '') +
      (r.source && E.kind === 'tx' ? '<div class="frow"><span class="k">來源</span><span class="v muted">' + esc(r.source) + '</span></div>' : '') +
      '</div>';

    if (E.canEdit) {
      if (E.kind === 'tx') h += '<div class="btns" id="txTools"><button class="btn" id="split">拆帳</button><button class="btn" id="toinst">改成分期</button></div>';
      h += '<button class="btn-del" id="del">刪除這筆</button>';
    } else {
      h += '<div class="lock">' + esc(E.lock) + '</div>';
    }
    h += '</div>';

    // 底部儲存列
    h += '<div class="savebar"><button class="btn" id="back">返回</button>' +
      (E.canEdit ? '<button class="btn dark" id="save" disabled>儲存</button>' : '') + '</div>';

    mount(h);
    drawCal();
    bindForm();
  }

  /** 草稿跟原本的差在哪裡 */
  function formChanges() {
    const d = E.d, r = E.orig, c = {};
    if (Number(d.amount) !== r.amount) c['金額'] = d.amount;
    if (d.date !== r.date) c['日期'] = d.date;
    if (d.item !== (r.item || '')) c['品項'] = d.item;
    if (d.account !== (r.account || '')) c['帳戶'] = d.account;
    if (d.type === 'tx') {
      if (d.category !== (r.category || '其他')) c['分類'] = d.category;
      if (d.owner !== (r.owner || '')) c['歸屬'] = d.owner;
    } else if (d.owner !== (r.owner || '')) c['誰的'] = d.owner;
    return c;
  }

  function updateSaveBtn() {
    const b = document.getElementById('save');
    if (!b) return;
    const dirty = E.d.type !== E.kind || Object.keys(formChanges()).length > 0;
    b.disabled = E.gone || !dirty || !(Number(E.d.amount) > 0);
  }

  /** 同時只展開一個欄位 */
  function toggleAcc(name, force) {
    app.querySelectorAll('.form [data-acc]').forEach(btn => {
      const acc = document.getElementById('acc-' + btn.dataset.acc);
      const open = btn.dataset.acc === name ? (force != null ? force : !acc.classList.contains('open')) : false;
      acc.classList.toggle('open', open);
      btn.classList.toggle('open', open);
    });
  }

  function bindForm() {
    document.getElementById('back').onclick = () => { go(S.formFrom || 'detail'); };
    if (!E.canEdit) return;
    const d = E.d;

    app.querySelectorAll('.form [data-acc]').forEach(btn => btn.onclick = () => {
      document.activeElement && document.activeElement.blur();
      toggleAcc(btn.dataset.acc);
    });

    // 屬性：支出 ↔ 收入
    const seg = document.getElementById('typeSeg');
    seg.querySelectorAll('[data-type]').forEach(b => b.onclick = () => {
      if (d.type === b.dataset.type) return;
      d.type = b.dataset.type;
      seg.querySelectorAll('[data-type]').forEach(x => x.classList.toggle('on', x === b));
      document.getElementById('catWrap').classList.toggle('open', d.type === 'tx');
      document.getElementById('sign').textContent = d.type === 'tx' ? '−' : '+';
      document.getElementById('k-owner').textContent = d.type === 'tx' ? '歸屬' : '誰的';
      if (d.type === 'inc' && S.me.users.indexOf(d.owner) < 0) { d.owner = S.me.name; document.getElementById('v-owner').textContent = d.owner; }
      document.getElementById('ownerOpts').innerHTML = optGrid(ownerList(), d.owner, 'owner');
      bindOwnerOpts();
      const tools = document.getElementById('txTools');
      if (tools) tools.classList.toggle('hide', d.type !== 'tx' || E.kind !== 'tx');
      toggleAcc(null);
      updateSaveBtn();
    });

    // 選項：選了就收起來
    const pick = (attr, key, label) => app.querySelectorAll('[data-' + attr + ']').forEach(b => b.onclick = () => {
      d[key] = b.dataset[attr];
      app.querySelectorAll('[data-' + attr + ']').forEach(x => x.classList.toggle('on', x === b));
      document.getElementById(label).textContent = key === 'account' ? acctName(d[key]) : d[key];
      setTimeout(() => toggleAcc(null), ANIM_ON ? PICK_MS : 0);
      updateSaveBtn();
    });
    function bindOwnerOpts() { pick('owner', 'owner', 'v-owner'); }
    // 選項按鈕換過之後（refreshForm）要重新綁定，所以留在 E 裡給它呼叫
    E.bindOpts = () => {
      pick('cat', 'category', 'v-cat');
      pick('acct', 'account', 'v-acct');
      bindOwnerOpts();
    };
    E.bindOpts();

    const amt = document.getElementById('amt');
    // 金額欄寬度跟著數字長度，正負號才會貼在數字旁邊
    const fit = () => { amt.style.width = (Math.max(amt.value.length, 1) * 0.62 + 0.4) + 'em'; };
    fit();
    amt.onfocus = () => { toggleAcc(null); setTimeout(() => amt.select(), 0); };
    amt.oninput = () => { amt.value = amt.value.replace(/[^\d]/g, ''); d.amount = Number(amt.value) || 0; fit(); updateSaveBtn(); };
    const item = document.getElementById('item');
    item.onfocus = () => toggleAcc(null);
    // 高度跟著字數長；按 Enter 不換行，直接收鍵盤（品項只要一行）
    // scrollHeight 不含上下框線，要補上框線高度，最後一行才不會被切掉一點
    const grow = () => { item.style.height = 'auto'; item.style.height = (item.scrollHeight + item.offsetHeight - item.clientHeight) + 'px'; };
    item.oninput = () => { item.value = item.value.replace(/\n/g, ''); d.item = item.value.trim(); grow(); updateSaveBtn(); };
    item.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); item.blur(); } };
    requestAnimationFrame(grow);
    E.fitInputs = () => { fit(); grow(); };

    document.getElementById('save').onclick = saveForm;
    document.getElementById('del').onclick = deleteFromForm;
    const sp = document.getElementById('split'); if (sp) sp.onclick = () => splitSheet(E.orig);
    const ti = document.getElementById('toinst'); if (ti) ti.onclick = () => instSheet(E.orig);
  }

  /** 日曆：上面年、月下拉選單和左右箭頭，週末用主題色 */
  function drawCal() {
    const box = document.getElementById('cal');
    if (!box) return;
    const [y, m] = E.calYm.split('-').map(Number);
    const first = new Date(y, m - 1, 1).getDay();
    const days = new Date(y, m, 0).getDate();
    const today = new Date().toISOString().slice(0, 10);
    let years = '';
    for (let yy = y - 3; yy <= y + 1; yy++) years += '<option value="' + yy + '"' + (yy === y ? ' selected' : '') + '>' + yy + ' 年</option>';
    let months = '';
    for (let mm = 1; mm <= 12; mm++) months += '<option value="' + mm + '"' + (mm === m ? ' selected' : '') + '>' + mm + ' 月</option>';
    let h = '<div class="cal-head"><button data-cm="-1" aria-label="上個月">‹</button>' +
      '<select id="calY">' + years + '</select><select id="calM">' + months + '</select>' +
      '<button data-cm="1" aria-label="下個月">›</button></div>' +
      '<div class="cal-grid">' + '日一二三四五六'.split('').map((w, i) => '<span class="w' + (i === 0 || i === 6 ? ' we' : '') + '">' + w + '</span>').join('');
    for (let i = 0; i < first; i++) h += '<span></span>';
    for (let dd = 1; dd <= days; dd++) {
      const iso = y + '-' + String(m).padStart(2, '0') + '-' + String(dd).padStart(2, '0');
      const wd = (first + dd - 1) % 7;
      h += '<button class="dd' + (wd === 0 || wd === 6 ? ' we' : '') + (iso === E.d.date ? ' on' : '') + (iso === today ? ' today' : '') + '" data-day="' + iso + '">' + dd + '</button>';
    }
    box.innerHTML = h + '</div>';
    placePills();
    const go = ym => { const dir = ym > E.calYm ? 'in-r' : 'in-l'; E.calYm = ym; drawCal(); play(box.querySelector('.cal-grid'), dir); };
    box.querySelectorAll('[data-cm]').forEach(b => b.onclick = () => go(shiftMonth(E.calYm, Number(b.dataset.cm))));
    box.querySelector('#calY').onchange = e => go(e.target.value + '-' + String(m).padStart(2, '0'));
    box.querySelector('#calM').onchange = e => go(y + '-' + String(e.target.value).padStart(2, '0'));
    box.querySelectorAll('[data-day]').forEach(b => b.onclick = () => {
      if (!E.canEdit) return;
      E.d.date = b.dataset.day;
      box.querySelectorAll('.dd').forEach(x => x.classList.toggle('on', x === b));
      document.getElementById('v-date').textContent = longDate(E.d.date);
      setTimeout(() => toggleAcc(null), ANIM_ON ? PICK_MS : 0);
      updateSaveBtn();
    });
  }

  /** 儲存：同屬性就改欄位，換了屬性就轉成另一種紀錄 */
  async function saveForm() {
    const btn = document.getElementById('save');
    const changes = formChanges();
    btn.disabled = true;
    btn.classList.add('busy');
    try {
      let rec, kindNew = E.d.type;
      if (E.d.type !== E.kind) {
        if (E.d.type === 'inc') changes['歸屬'] = E.d.owner;
        else { changes['分類'] = E.d.category; changes['歸屬'] = E.d.owner; }
        const res = await api('convert', { id: E.orig.id, from: E.kind, changes: changes });
        rec = res.record; kindNew = res.kind;
      } else if (E.kind === 'inc') {
        rec = await api('saveinc', { id: E.orig.id, changes: changes });
      } else {
        rec = await api('savetx', { id: E.orig.id, changes: changes });
      }
      patchRecord(E.kind, E.orig.id, rec, kindNew);
      toast(E.d.type !== E.kind ? (kindNew === 'inc' ? '已改成收入' : '已改成支出') : '已儲存');
      go(S.formFrom || 'detail');
    } catch (e) {
      btn.classList.remove('busy');
      updateSaveBtn();
      toast(e.message);
    }
  }

  /** 編輯頁的刪除：回明細，下方提示可以復原 */
  async function deleteFromForm() {
    const kind = E.kind, id = E.orig.id, rec = E.orig;
    const btn = document.getElementById('del');
    btn.disabled = true;
    try {
      await api(kind === 'inc' ? 'delinc' : 'delete', { id: id });
      patchRecord(kind, id, null);
      go(S.formFrom || 'detail');
      toast('已刪除「' + (rec.item || '') + '」', { label: '復原', run: () => undoDelete(kind, id, rec) });
    } catch (e) { btn.disabled = false; toast(e.message); }
  }

  /* ==========================================================
   * 底部選單（拆帳、改成分期、存款、設定共用）
   * ========================================================== */
  function openSheet(inner) {
    const mask = document.createElement('div');
    mask.className = 'sheet-mask';
    mask.innerHTML = '<div class="sheet"><i class="grab"></i>' + inner + '</div>';
    document.body.appendChild(mask);
    requestAnimationFrame(() => mask.classList.add('show'));
    const sheet = mask.querySelector('.sheet');
    sheet.close = () => { mask.classList.remove('show'); setTimeout(() => mask.remove(), ANIM_ON ? 260 : 0); };
    mask.onclick = e => { if (e.target === mask) sheet.close(); };
    return sheet;
  }

  /** 選項按鈕 */
  function optButtons(list, current) {
    return '<div class="opts">' + list.map(o =>
      '<button class="opt' + (o === current ? ' on' : '') + '" data-v="' + esc(o) + '">' + esc(o) + '</button>').join('') + '</div>';
  }

  /** 拆帳：輸入要拆出來的金額和品項 */
  function splitSheet(t) {
    const sh = openSheet('<h3>拆帳</h3><p class="muted">從這筆 ' + money(t.amount) + ' 元拆出一部分，變成另一筆紀錄。</p>' +
      '<input id="amt2" inputmode="numeric" pattern="[0-9]*" placeholder="拆出的金額，例如 300">' +
      '<input id="item2" type="text" maxlength="100" placeholder="拆出的品項，例如 衛生紙">' +
      '<button class="btn dark" id="ok">拆開</button>');
    setTimeout(() => sh.querySelector('#amt2').focus(), 280);
    sh.querySelector('#ok').onclick = async () => {
      const amount = sh.querySelector('#amt2').value, item = sh.querySelector('#item2').value;
      sh.close();
      try {
        const nt = await api('split', { id: t.id, amount: amount, item: item });
        patchRecord('tx', t.id, nt);
        E.orig = nt; E.d.amount = nt.amount;
        const a = document.getElementById('amt'); if (a) a.value = nt.amount;
        updateSaveBtn();
        toast('已拆出 ' + money(amount) + ' 元');
      } catch (e) { toast(e.message); }
    };
  }

  /** 改成分期：選期數 */
  function instSheet(t) {
    const sh = openSheet('<h3>改成分期</h3><p class="muted">' + money(t.amount) + ' 元要分幾期？首期依帳戶的結帳日計算。</p>' +
      optButtons(['3', '6', '12', '18', '24', '30'], '') +
      '<input id="n" inputmode="numeric" pattern="[0-9]*" placeholder="其他期數" style="margin-top:10px">' +
      '<button class="btn dark" id="ok">確定</button>');
    const n = sh.querySelector('#n');
    sh.querySelectorAll('.opt').forEach(b => b.onclick = () => {
      n.value = b.dataset.v;
      sh.querySelectorAll('.opt').forEach(x => x.classList.toggle('on', x === b));
    });
    sh.querySelector('#ok').onclick = async () => {
      const periods = n.value;
      sh.close();
      try {
        await api('toinst', { id: t.id, periods: periods });
        patchRecord('tx', t.id, null);
        toast('已改成 ' + periods + ' 期');
        go(S.formFrom || 'detail');
      } catch (e) { toast(e.message); }
    };
  }


  /* ==========================================================
   * 分析頁
   * 結餘卡片 → 支出／收入切換 → 可以左右滑的圖表（圓餅圖、每日長條圖）
   * → 各分類（點開看這個分類的每一筆）→ 月報摘要
   * ========================================================== */
  const PIE_COLORS = ['#a9bdb1', '#d9bcb8', '#c9b79c', '#9fb3c8', '#e3c58f', '#b7a6c9', '#cfcfcf', '#d9f55b'];
  S.anaMode = 'out';     // out：支出／in：收入
  S.anaPage = 0;         // 圖表停在第幾頁

  async function renderAnalysis(useCache) {
    if (S.anaYear) return renderAnalysisYear();
    if ((!S.month || S.month.ym !== S.ym) && S.monthCache[S.ym]) S.month = S.monthCache[S.ym];
    const hasMonth = useCache !== false && S.month && S.month.ym === S.ym;
    if (!hasMonth) {
      if (app.querySelector('.hero') && !app.classList.contains('skel')) app.classList.add('loading'); else showSkeleton(skelKind(pageHash()));
      try { S.month = await api('month', { ym: S.ym, who: 'all' }); S.monthStale = false; S.monthCache[S.ym] = S.month; }
      catch (e) { app.classList.remove('loading'); return toast(e.message); }
    }
    drawAnalysis();
    prefetchAround(S.ym);
    // 月報摘要（比上月、誰付的）另外抓，不擋畫面
    if (!S.report || S.report.ym !== S.ym || S.reportStale) {
      const ym = S.ym;
      api('report', { ym: ym }).then(d => {
        S.report = d; S.reportStale = false;
        if (pageHash() === '#analysis' && S.ym === ym) drawReportNotes();
      }).catch(() => {});
    }
    if (hasMonth && (S.monthStale || S.month.stale)) {
      const ym = S.ym;
      api('month', { ym: ym, who: 'all' }).then(d => {
        S.monthCache[ym] = d;
        if (S.ym !== ym) return;
        const same = sameMonth(S.month, d);
        S.month = d; S.monthStale = false;
        if (same || pageHash() !== '#analysis') return;   // 沒有變動就不重畫
        // 有變動：只更新數字和圖表，直接顯示最後的樣子，不重跑動畫
        const n = heroNumbers(S.who);
        const big = document.getElementById('heroBig');
        if (big) {
          showHeroSaved(n);
          if (S.shown.big >= 0 && n.big >= 0) countUp(big, S.shown.big, n.big); else big.textContent = (n.big < 0 ? '−' : '') + money(Math.abs(n.big));
          countUp(document.getElementById('heroInc'), S.shown.income, n.income);
          countUp(document.getElementById('heroExp'), S.shown.expense, n.expense);
          S.shown = { who: S.who, big: n.big, income: n.income, expense: n.expense };
        }
        const y = SC.scrollTop; drawAnaBody(true, true); scrollToY(y);
      }).catch(() => {});
    }
  }

  /** 按年：有快取先畫，同時背景重抓，有變動再悄悄更新 */
  async function renderAnalysisYear() {
    const y = S.anaY;
    const cached = S.yearCache[y];
    if (!cached) {
      if (app.querySelector('.hero') && !app.classList.contains('skel')) app.classList.add('loading'); else showSkeleton('analysis');
      try { S.yearCache[y] = await api('year', { y: y }); } catch (e) { app.classList.remove('loading'); return toast(e.message); }
      if (!S.anaYear || S.anaY !== y || pageHash() !== '#analysis') return;
      return drawAnalysis();
    }
    drawAnalysis();
    api('year', { y: y }).then(d => {
      const same = JSON.stringify(d) === JSON.stringify(S.yearCache[y]);
      S.yearCache[y] = d;
      if (same || !S.anaYear || S.anaY !== y || pageHash() !== '#analysis') return;
      const yy = SC.scrollTop; drawAnalysis(true); scrollToY(yy);
    }).catch(() => {});
  }

  /** 依目前篩選、支出或收入，整理出這個月的分組資料 */
  function anaData() {
    const m = anaSrc(), who = S.who, out = S.anaMode === 'out';
    const list = out
      ? m.records.filter(r => r.counted && passTx(r, who))
      : m.incomes.filter(i => passInc(i, who));
    const groups = {};
    list.forEach(r => {
      const k = out ? (r.category || '其他') : (r.item || '收入');
      (groups[k] = groups[k] || { name: k, amt: 0, rows: [] });
      groups[k].amt += r.amount;
      groups[k].rows.push(r);
    });
    const arr = Object.values(groups).sort((a, b) => b.amt - a.amt);
    arr.forEach(g => g.rows.sort(newestFirst));
    const total = arr.reduce((s, g) => s + g.amt, 0);
    // 長條圖：按月看是每天，按年看是每個月
    if (m.year) {
      const months = new Array(12).fill(0);
      list.forEach(r => { months[Number(r.date.slice(5, 7)) - 1] += r.amount; });
      return { out: out, groups: arr, total: total, days: months, year: true };
    }
    const [y, mm] = S.ym.split('-').map(Number);
    const days = new Array(new Date(y, mm, 0).getDate()).fill(0);
    list.forEach(r => { days[Number(r.date.slice(8, 10)) - 1] += r.amount; });
    return { out: out, groups: arr, total: total, days: days };
  }

  function drawAnalysis(quiet) {
    const n = heroNumbers(S.who);
    const out = S.anaMode === 'out';
    let html = monthBar(false, true);
    html += heroHtml(n);
    html += '<div class="seg2 wide" id="anaSeg"><button data-mode="out" class="' + (out ? 'on' : '') + '">支出</button>' +
      '<button data-mode="in" class="' + (out ? '' : 'on') + '">收入</button><i class="seg-pill"></i></div>';
    html += '<div id="anaBody"></div><div id="anaNotes"></div>';
    if (quiet) { const keep = S.nextAnim; S.nextAnim = null; mount(html); S.nextAnim = keep; } else mount(html);
    if (!quiet) afterMonthDraw(n); else S.shown = { who: S.who, big: n.big, income: n.income, expense: n.expense };
    drawAnaBody(true, quiet);
    if (S.anaYear) document.getElementById('anaNotes').innerHTML = ''; else drawReportNotes();
    bindMonthBar(() => renderAnalysis());
    bindHero(() => drawAnaBody());
    const seg = document.getElementById('anaSeg');
    seg.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => {
      if (S.anaMode === b.dataset.mode) return;
      S.anaMode = b.dataset.mode;
      seg.querySelectorAll('[data-mode]').forEach(x => x.classList.toggle('on', x === b));
      drawAnaBody(false, false, S.anaMode === 'in' ? 'in-r' : 'in-l');
    });
  }

  /** 圖表＋分類列表（切換篩選、支出收入時只重畫這一塊） */
  /**
   * noFade：這一塊不要自己動（換分頁、換月份時外面已經在滑）
   * quiet：背景更新，圖表直接顯示最後的樣子，不重跑動畫
   * anim：要播放的動畫（支出換收入從右邊滑入，換回來從左邊），沒給就往上浮出
   */
  function drawAnaBody(noFade, quiet, anim) {
    const box = document.getElementById('anaBody');
    if (!box) return;
    const d = anaData();
    const label = d.out ? '總支出' : '總收入';
    const empty = !d.total;
    // 圓餅圖：每一段是一條圓弧，先畫成 0，下一幀再長到實際長度（CSS 會補動畫）
    const R = 70, C = 2 * Math.PI * R;
    const top = d.groups.slice(0, 7);
    let offset = 0;
    const arcs = top.map((g, i) => {
      const len = g.amt / d.total * C;
      const seg = '<circle class="arc" r="' + R + '" cx="100" cy="100" fill="none" stroke="' + PIE_COLORS[i % PIE_COLORS.length] +
        '" stroke-width="30" data-len="' + Math.max(len - 1.5, 0.5) + '" stroke-dasharray="0 ' + C + '" stroke-dashoffset="' + (-offset) + '" transform="rotate(-90 100 100)"/>';
      offset += len;
      return seg;
    }).join('');
    // 中間的總額從上次顯示的數字滾過去（第一次從 0 開始），跟圓弧一起長
    const startTotal = quiet ? d.total : (S.anaShownTotal != null && S.anaShownMode === S.anaMode ? S.anaShownTotal : 0);
    const pie = '<svg class="donut" width="210" height="210" viewBox="0 0 200 200"><circle r="' + R + '" cx="100" cy="100" fill="none" stroke="#efefef" stroke-width="30"/>' + arcs +
      '<text x="100" y="90" text-anchor="middle" font-size="12" fill="#6b6b6b">' + label + '</text>' +
      '<text id="anaTotal" x="100" y="116" text-anchor="middle" font-size="22" font-weight="700" fill="' + (empty ? '#b5b5b5' : '#141414') + '">' + money(startTotal) + '</text></svg>' +
      '<div class="pie-legend">' + (empty ? '<span>這個月還沒有' + (d.out ? '支出' : '收入') + '</span>'
        : top.slice(0, 4).map((g, i) => '<span><i style="background:' + PIE_COLORS[i] + '"></i>' + esc(g.name) + ' ' + Math.round(g.amt / d.total * 100) + '%</span>').join('')) + '</div>';

    // 每日長條圖
    const max = Math.max.apply(null, d.days) || 1;
    const W = 300, H = 150, bw = W / d.days.length;
    const today = new Date().toISOString().slice(0, 10);
    const src = anaSrc();
    const isNow = i => d.year ? (src.ym + '-' + String(i + 1).padStart(2, '0')) === thisMonth() : (S.ym + '-' + String(i + 1).padStart(2, '0')) === today;
    const bars = d.days.map((v, i) => {
      const h = v / max * (H - 18);
      return '<rect class="dbar" x="' + (i * bw + bw * (d.year ? 0.2 : 0.18)) + '" y="' + (H - h) + '" width="' + (bw * (d.year ? 0.6 : 0.64)) + '" height="' + Math.max(h, v ? 2 : 0) + '" rx="' + (d.year ? 4 : 2) + '" fill="' + (isNow(i) ? 'var(--ink)' : 'var(--accent)') + '" style="transition-delay:' + (i * (d.year ? 30 : 12)) + 'ms"/>';
    }).join('');
    const tickList = d.year ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] : [1, 5, 10, 15, 20, 25, d.days.length];
    const ticks = tickList.map(dd => '<text x="' + ((dd - 0.5) * bw) + '" y="' + (H + 14) + '" text-anchor="middle" font-size="9" fill="#8a8a8a">' + dd + (d.year ? '月' : '') + '</text>').join('');
    const peak = d.days.indexOf(max);
    const barSvg = '<div class="bar-cap"><span class="muted">' + (d.year ? '每月' : '每日') + (d.out ? '支出' : '收入') + '</span><span class="muted">' + (empty ? '還沒有紀錄' : '最多 ' + (peak + 1) + (d.year ? ' 月 ' : ' 號 ') + money(max)) + '</span></div>' +
      '<svg class="bars" viewBox="0 0 ' + W + ' ' + (H + 18) + '" preserveAspectRatio="none">' +
      '<line x1="0" y1="' + H + '" x2="' + W + '" y2="' + H + '" stroke="#e6e6e6"/>' + bars + ticks + '</svg>';

    let html = '<div class="card car"><div class="car-track" id="carTrack"><div class="car-page">' + pie + '</div><div class="car-page">' + barSvg + '</div></div>' +
      '<div class="dots"><i class="' + (S.anaPage === 0 ? 'on' : '') + '"></i><i class="' + (S.anaPage === 1 ? 'on' : '') + '"></i></div></div>';

    if (!d.year && d.out) html += budgetCardHtml();
    // 分類列表：點開看這一類的每一筆
    html += empty ? '<div class="card"><div class="muted" style="text-align:center;padding:18px 0">記了之後，這裡會依分類列出每一筆</div></div>' : '<div class="card cgl">' + d.groups.map((g, i) =>
      '<div class="cg"><button class="cg-h" data-cg="' + i + '"><i class="dot" style="background:' + PIE_COLORS[Math.min(i, PIE_COLORS.length - 1)] + '"></i>' +
      '<span class="cg-n">' + esc(g.name) + ' <small>' + g.rows.length + ' 筆</small></span><span class="pct">' + Math.round(g.amt / d.total * 100) + '%</span>' +
      '<b class="num">' + (d.out ? '-' : '+') + money(g.amt) + '</b><i class="chev-d"></i></button>' +
      '<div class="acc"><div>' + g.rows.map(r =>
        '<button class="cg-r" data-id="' + esc(r.id) + '" data-kind="' + (d.out ? 'tx' : 'inc') + '"><span class="muted">' + dayLabel(r.date) + '</span>' +
        '<span class="cg-i">' + esc(r.item || r.category || '') + '</span><span class="num">' + money(r.amount) + '</span></button>').join('') +
      '</div></div></div>').join('') + '</div>';

    box.innerHTML = html;
    if (!noFade && !quiet) play(box, anim || 'in-f');
    S.anaShownTotal = d.total;
    S.anaShownMode = S.anaMode;

    if (quiet || !ANIM_ON) {
      // 背景更新：直接畫成最後的樣子
      box.classList.add('no-anim');
      box.querySelectorAll('.arc').forEach(a => a.setAttribute('stroke-dasharray', a.dataset.len + ' ' + C));
      box.querySelectorAll('.dbar').forEach(b => b.classList.add('grow'));
      document.getElementById('anaTotal').textContent = money(d.total);
      requestAnimationFrame(() => box.classList.remove('no-anim'));
    } else {
      // 下一幀才把圓弧、長條長出來，CSS 的 transition 就會跑動畫；中間總額同時滾動
      requestAnimationFrame(() => requestAnimationFrame(() => {
        box.querySelectorAll('.arc').forEach(a => a.setAttribute('stroke-dasharray', a.dataset.len + ' ' + C));
        box.querySelectorAll('.dbar').forEach(b => b.classList.add('grow'));
        countUp(document.getElementById('anaTotal'), startTotal, d.total, 800);
      }));
    }

    // 圖表左右滑：用捲動對齊，停下來時更新下面的小圓點
    const track = document.getElementById('carTrack');
    const dots = box.querySelectorAll('.dots i');
    track.scrollLeft = S.anaPage * track.clientWidth;
    let t = null;
    track.addEventListener('scroll', () => {
      clearTimeout(t);
      t = setTimeout(() => {
        S.anaPage = Math.round(track.scrollLeft / track.clientWidth);
        dots.forEach((x, i) => x.classList.toggle('on', i === S.anaPage));
      }, 60);
    }, { passive: true });
    dots.forEach((x, i) => x.onclick = () => track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' }));

    box.querySelectorAll('.cg-h').forEach(b => b.onclick = () => {
      b.classList.toggle('open');
      b.nextElementSibling.classList.toggle('open');
    });
    box.querySelectorAll('.cg-r').forEach(b => b.onclick = () => openFormFrom('analysis', b.dataset.kind, b.dataset.id));
    const bg = document.getElementById('bgGo');
    if (bg) bg.onclick = () => go('me/budget');
    if (ANIM_ON && !quiet) requestAnimationFrame(() => requestAnimationFrame(() => box.querySelectorAll('.bg-bar i').forEach(x => { x.style.width = x.dataset.w; })));
    else box.querySelectorAll('.bg-bar i').forEach(x => { x.style.width = x.dataset.w; });
  }

  /**
   * 預算卡片：這個月總預算和各分類預算用了多少（兩個人合計）
   * 用這個月的明細直接算，不用另外等 Apps Script
   */
  function budgetCardHtml() {
    const B = S.budgets && S.budgets.settings;
    const cats = B ? Object.keys(B.cats) : [];
    if (!B || (!B.total && !cats.length)) {
      return '<button class="card bg-empty" id="bgGo"><span>設定每月預算，快超過時會提醒你</span><span class="chev">›</span></button>';
    }
    const spent = { _all: 0 };
    S.month.records.filter(r => r.counted).forEach(r => { spent._all += r.amount; spent[r.category || '其他'] = (spent[r.category || '其他'] || 0) + r.amount; });
    const row = (name, budget, used) => {
      const pct = Math.round(used / budget * 100);
      const left = budget - used;
      return '<div class="bg-row"><div class="bg-top"><span>' + esc(name) + '</span><span class="' + (left < 0 ? 'over' : pct >= 80 ? 'warn' : 'muted') + '">' +
        (left < 0 ? '超過 ' + money(-left) : '剩 ' + money(left)) + '</span></div>' +
        '<div class="bg-bar' + (left < 0 ? ' over' : pct >= 80 ? ' warn' : '') + '"><i data-w="' + Math.min(pct, 100) + '%"></i></div>' +
        '<div class="bg-sub muted">' + money(used) + ' / ' + money(budget) + '・' + pct + '%</div></div>';
    };
    let h = '<div class="card bg-card"><div class="row"><div class="sec" style="margin:0">' + Number(S.ym.slice(5)) + ' 月預算</div><button class="link" id="bgGo">設定 ›</button></div>';
    if (B.total) h += row('全部', B.total, spent._all);
    cats.map(c => ({ c: c, p: (spent[c] || 0) / B.cats[c] })).sort((a, b) => b.p - a.p).forEach(x => { h += row(x.c, B.cats[x.c], spent[x.c] || 0); });
    return h + '</div>';
  }

  /** 月報摘要：存下幾 %、比上個月、誰付的、爸媽的載具 */
  function drawReportNotes() {
    const box = document.getElementById('anaNotes');
    const r = S.report;
    if (!box || !r || r.ym !== S.ym) return;
    const later = r.isNow ? '，月底前還會變動' : '';
    const notes = [];
    // 有轉存時寫實際存進存款的比例，跟上方「存入」對得起來；沒有轉存才寫還沒花掉的比例
    const saved = S.month && S.month.ym === r.ym ? (S.month.deposits || []).reduce((s, x) => s + x.amt, 0) : 0;
    if (r.income > 0 && saved > 0) notes.push('存進收入的 ' + Math.round(saved / r.income * 100) + '%' + later);
    else if (r.income > 0 && r.balance > 0) notes.push('存下收入的 ' + Math.round(r.balance / r.income * 100) + '%' + later);
    if (r.prevExpense > 0) {
      const dd = r.expense - r.prevExpense;
      notes.push('支出比上個月' + (dd >= 0 ? '多 ' : '少 ') + money(Math.abs(dd)) + '（' + Math.round(Math.abs(dd) / r.prevExpense * 100) + '%）' + later);
    }
    if (r.excluded) notes.push(r.excluded.names + '用載具 ' + r.excluded.count + ' 筆 ' + money(r.excluded.amount) + '，不算在支出內');
    let html = '';
    if (r.bySource.length) {
      html += '<div class="card legend"><div class="sec">誰付的</div>' + r.bySource.map(x =>
        '<div class="li two"><span>' + esc(x.name) + '</span><b class="num">' + money(x.amt) + '</b></div>').join('') + '</div>';
    }
    if (notes.length) html += '<div class="card">' + notes.map(t => '<div class="muted" style="padding:3px 0">' + esc(t) + '</div>').join('') + '</div>';
    box.innerHTML = html;
  }

  /* ==========================================================
   * 存款頁
   * ========================================================== */
  /** 存款頁的提示：每個人這個月存了收入的幾 %（list 是後端 depositSummary_ 的結果，還沒記收入時 pct 是 null） */
  function depositNotes(list) {
    return (list || []).map(x => x.name + '本月存入 ' + money(x.amt) + (x.pct == null ? '，這個月還沒記收入' : '，是收入的 ' + x.pct + '%'));
  }

  /** data：後端 apiSavings_ 的結果，沒有就去抓；quiet：背景更新，圖表直接畫成最後的樣子 */
  async function renderSavings(data, quiet) {
    if (!data) {
      showSkeleton('savings');
      try { data = await api('savings'); S.savingsFresh = true; } catch (e) { return showState(e.message); }
    }
    const d = S.savings = data;
    const entries = d.entries || [];   // 手機裡的舊快取沒有這個欄位，等背景更新
    const saved = (d.deposits || []).reduce((s, x) => s + x.amt, 0);

    // ① 上方卡片：跟分析頁同一種排法（標題、大數字、下面一排小數字）
    let html = '<div class="hero"><div class="row"><div class="label">儲蓄合計</div></div>' +
      '<div class="big num" id="svTotal">' + money(S.svShownTotal || 0) + '</div>' +
      '<div class="foot"><span>本月存入 <b class="num">' + money(saved) + '</b></span>' +
      '<span>可以撐 <b class="num">' + (d.runway == null ? '—' : d.runway) + '</b> 個月</span></div></div>';

    // ② 圖表卡片：左右滑，第一頁各帳戶佔比，第二頁近 12 個月的合計
    const accts = d.accounts.map(a => ({ name: a.name, amt: a.balance || 0, rows: entries.filter(e => e.account === a.name) }))
      .sort((a, b) => b.amt - a.amt);
    const color = i => PIE_COLORS[i % PIE_COLORS.length];
    const pct = a => (d.total ? Math.round(a.amt / d.total * 100) : 0);
    const R = 70, C = 2 * Math.PI * R;
    let offset = 0;
    const arcs = accts.filter(a => a.amt > 0).map((a, i) => {
      const len = a.amt / d.total * C;
      const seg = '<circle class="arc" r="' + R + '" cx="100" cy="100" fill="none" stroke="' + color(i) + '" stroke-width="30" data-len="' + Math.max(len - 1.5, 0.5) +
        '" stroke-dasharray="0 ' + C + '" stroke-dashoffset="' + (-offset) + '" transform="rotate(-90 100 100)"/>';
      offset += len;
      return seg;
    }).join('');
    const pie = '<svg class="donut" width="210" height="210" viewBox="0 0 200 200"><circle r="' + R + '" cx="100" cy="100" fill="none" stroke="#efefef" stroke-width="30"/>' + arcs +
      '<text x="100" y="90" text-anchor="middle" font-size="12" fill="#6b6b6b">總存款</text>' +
      '<text x="100" y="116" text-anchor="middle" font-size="22" font-weight="700" fill="' + (d.total ? '#141414' : '#b5b5b5') + '">' + money(d.total) + '</text></svg>' +
      '<div class="pie-legend">' + (d.total ? accts.slice(0, 4).map((a, i) => '<span><i style="background:' + color(i) + '"></i>' + esc(acctName(a.name)) + ' ' + pct(a) + '%</span>').join('') : '<span>還沒有存款紀錄</span>') + '</div>';
    if (S.svPage == null) S.svPage = 0;
    html += '<div class="card car"><div class="car-track" id="svTrack"><div class="car-page">' + pie + '</div><div class="car-page">' + savBars(d.history || []) + '</div></div>' +
      '<div class="dots" id="svDots">' + [0, 1].map(i => '<i class="' + (i === S.svPage ? 'on' : '') + '"></i>').join('') + '</div></div>';

    // ③ 存錢目標：跟分析頁的預算卡片同一種進度條，點一列可以修改
    html += '<div class="card bg-card"><div class="row"><div class="sec" style="margin:0">存錢目標</div>' +
      (d.goals.length < d.maxGoals ? '<button class="link" id="addgoal">新增 ›</button>' : '') + '</div>';
    if (!d.goals.length) html += '<div class="muted" style="padding:10px 0">例如 寶寶基金 100000、緊急備用金 6 個月</div>';
    html += d.goals.map((g, i) => {
      const p = g.target > 0 ? Math.round(g.got / g.target * 100) : 0;
      const done = g.target > 0 && g.got >= g.target;
      return '<button class="bg-row sv-goal" data-goal="' + i + '"><div class="bg-top"><span>' + esc(g.name) + '</span><span class="muted">' +
        (done ? '已存滿' : '還差 ' + money(Math.max(g.target - g.got, 0))) + '</span></div>' +
        '<div class="bg-bar"><i data-w="' + Math.min(p, 100) + '%"></i></div>' +
        '<div class="bg-sub muted">' + money(g.got) + ' / ' + money(g.target) + '・' + p + '%' + (g.months ? '・' + g.months + ' 個月支出' : '') + '</div></button>';
    }).join('') + '</div>';

    // ④ 各帳戶：跟分析頁的分類列表一樣，點開看這個月的每一筆存入；自己記的點一下可以刪
    if (accts.length) {
      html += '<div class="card cgl">' + accts.map((a, i) =>
        '<div class="cg"><button class="cg-h' + (S.svOpen === a.name ? ' open' : '') + '" data-acct="' + esc(a.name) + '"><i class="dot" style="background:' + color(i) + '"></i>' +
        '<span class="cg-n">' + esc(acctName(a.name)) + ' <small>本月 ' + a.rows.length + ' 筆</small></span><span class="pct">' + pct(a) + '%</span>' +
        '<b class="num">' + money(a.amt) + '</b><i class="chev-d"></i></button>' +
        '<div class="acc' + (S.svOpen === a.name ? ' open' : '') + '"><div>' + (a.rows.length ? a.rows.map(e =>
          '<button class="cg-r" data-entry="' + e.row + '"><span class="muted">' + dayLabel(e.date) + '</span>' +
          '<span class="cg-i">' + esc(e.by) + '存入</span><span class="num">+' + money(e.amount) + '</span></button>').join('')
          : '<div class="muted sv-none">這個月還沒有存入</div>') + '</div></div></div>').join('') + '</div>';
    }

    // ⑤ 摘要：跟分析頁最下面一樣用小字
    const notes = depositNotes(d.deposits);
    if (d.instRemain > 0) notes.push('還在繳的分期 ' + money(d.instRemain));
    notes.push('領錢出來或有利息時，在 LINE 打「更新存款」改成最新餘額');
    html += '<div class="card">' + notes.map(t => '<div class="muted" style="padding:3px 0">' + esc(t) + '</div>').join('') + '</div>';

    mount(html);
    const from = S.svShownTotal || 0;
    S.svShownTotal = d.total;

    const ag = document.getElementById('addgoal');
    if (ag) ag.onclick = () => goalSheet(null);
    app.querySelectorAll('[data-goal]').forEach(b => b.onclick = () => goalSheet(d.goals[Number(b.dataset.goal)], Number(b.dataset.goal)));
    app.querySelectorAll('[data-acct]').forEach(b => b.onclick = () => {
      const open = b.classList.toggle('open');
      b.nextElementSibling.classList.toggle('open', open);
      if (open) S.svOpen = b.dataset.acct; else if (S.svOpen === b.dataset.acct) S.svOpen = null;   // 存完或刪完重畫時保持展開
    });
    app.querySelectorAll('[data-entry]').forEach(b => b.onclick = () => entrySheet(entries.find(e => e.row === Number(b.dataset.entry))));

    // 圖表左右滑：停下來時更新小圓點
    const track = document.getElementById('svTrack'), dots = document.querySelectorAll('#svDots i');
    track.scrollLeft = S.svPage * track.clientWidth;
    let t = null;
    track.addEventListener('scroll', () => {
      clearTimeout(t);
      t = setTimeout(() => {
        S.svPage = Math.round(track.scrollLeft / track.clientWidth);
        dots.forEach((x, i) => x.classList.toggle('on', i === S.svPage));
      }, 60);
    }, { passive: true });
    dots.forEach((x, i) => x.onclick = () => track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' }));

    const grow = () => {
      app.querySelectorAll('.arc').forEach(a => a.setAttribute('stroke-dasharray', a.dataset.len + ' ' + C));
      app.querySelectorAll('.dbar').forEach(b => b.classList.add('grow'));
      app.querySelectorAll('.bg-bar i').forEach(x => { x.style.width = x.dataset.w; });
    };
    if (quiet || !ANIM_ON) {
      app.classList.add('no-anim');
      grow();
      document.getElementById('svTotal').textContent = money(d.total);
      requestAnimationFrame(() => app.classList.remove('no-anim'));
      return;
    }
    // 動畫：下一幀才長出來，CSS 的 transition 會補動畫（跟分析頁一樣）
    requestAnimationFrame(() => requestAnimationFrame(() => {
      countUp(document.getElementById('svTotal'), from, d.total, 800);
      grow();
    }));
  }

  /** 近 12 個月每月底的存款合計長條圖，樣式同分析頁的每月長條圖；這個月用深色 */
  function savBars(history) {
    const vals = history.map(h => h.total || 0);
    const max = Math.max.apply(null, vals.concat(1));
    const W = 300, H = 150, bw = W / (history.length || 1);
    const bars = history.map((h, i) => {
      const v = vals[i], ht = v / max * (H - 18);
      return '<rect class="dbar" x="' + (i * bw + bw * 0.2) + '" y="' + (H - ht) + '" width="' + (bw * 0.6) + '" height="' + Math.max(ht, v ? 2 : 0) +
        '" rx="4" fill="' + (h.ym === thisMonth() ? 'var(--ink)' : 'var(--accent)') + '" style="transition-delay:' + (i * 30) + 'ms"/>';
    }).join('');
    const ticks = history.map((h, i) => '<text x="' + ((i + 0.5) * bw) + '" y="' + (H + 14) + '" text-anchor="middle" font-size="9" fill="#8a8a8a">' + Number(h.ym.slice(5)) + '月</text>').join('');
    const had = history.filter(h => h.total != null);
    const diff = had.length > 1 ? had[had.length - 1].total - had[0].total : null;
    return '<div class="bar-cap"><span class="muted">每月存款合計</span><span class="muted">' +
      (diff == null ? '下個月起可以比較' : '一年來 ' + (diff >= 0 ? '+' : '−') + money(Math.abs(diff))) + '</span></div>' +
      '<svg class="bars" viewBox="0 0 ' + W + ' ' + (H + 18) + '" preserveAspectRatio="none">' +
      '<line x1="0" y1="' + H + '" x2="' + W + '" y2="' + H + '" stroke="#e6e6e6"/>' + bars + ticks + '</svg>';
  }

  /** 存入或刪除後：存款重畫，明細和分析的「可動用」下次打開時重抓 */
  async function savRun(name, params, msg) {
    try {
      const r = await api(name, params);
      S.monthStale = S.reportStale = true;
      S.yearCache = {};
      renderSavings(r);
      toast(msg);
      return true;
    } catch (e) { toast(e.message); return false; }
  }

  /** 看一筆存入；自己記的可以刪除 */
  function entrySheet(e) {
    if (!e) return;
    const sh = openSheet('<h3>' + esc(acctName(e.account)) + ' +' + money(e.amount) + '</h3><p class="muted">' + dayLabel(e.date) + '，' + esc(e.by) + '存入</p>' +
      (e.mine ? '<button class="btn danger" id="del">刪除這筆存入</button>' : '<p class="muted">這筆是' + esc(e.by) + '記的，要由本人刪除。</p>'));
    const del = sh.querySelector('#del');
    if (del) del.onclick = async () => {
      del.disabled = true;
      sh.close();
      savRun('savdelete', { row: e.row, amount: e.amount, balance: e.balance }, '已刪除這筆存入');
    };
  }

  /**
   * 新增或修改目標；g 為 null 表示新增
   * 對應帳戶（g.account）：選了就看那個帳戶的餘額，下面的已存金額藏起來，存錢一律在 LINE 打字（存 寶寶基金 5000）
   * 已存金額（g.saved）：沒有對應帳戶時，有填就用這個數字；留空白＝用剩下的存款依順序分配
   */
  function goalSheet(g, idx) {
    const d = S.savings;
    const byMonths = g ? g.months > 0 : false;
    let inner = '<h3>' + (g ? '修改目標' : '新增目標') + '</h3>' +
      '<input id="gname" type="text" maxlength="20" placeholder="名稱，例如 寶寶基金" value="' + esc(g ? g.name : '') + '">' +
      '<div class="seg" id="gtype"><button data-t="amt" class="' + (byMonths ? '' : 'on') + '">固定金額</button><button data-t="mon" class="' + (byMonths ? 'on' : '') + '">幾個月支出</button></div>' +
      '<input id="gval" inputmode="numeric" pattern="[0-9]*" placeholder="' + (byMonths ? '月數，例如 6' : '金額，例如 100000') + '" value="' + (g ? (byMonths ? g.months : g.target) : '') + '">' +
      '<div class="group">對應帳戶（這個目標的錢放在哪裡）</div>' +
      '<select id="gacct"><option value="">不指定</option>' + d.accounts.map(a =>
        '<option value="' + esc(a.name) + '"' + (g && g.account === a.name ? ' selected' : '') + '>' + esc(acctName(a.name)) + '</option>').join('') + '</select>' +
      '<div id="gsavedBox"><div class="group">已存金額（留空白就依順序自動分配）</div>' +
      '<input id="gsaved" inputmode="numeric" pattern="[0-9]*" placeholder="目前存了多少，例如 25000" value="' + (g && !g.account && g.saved != null ? g.saved : '') + '"></div>' +
      '<button class="btn dark" id="ok">儲存</button>';
    if (g) {
      inner += '<div class="btns" style="margin-top:10px">' +
        '<button class="btn" id="up" style="background:#f1f1f1"' + (idx === 0 ? ' disabled' : '') + '>往上</button>' +
        '<button class="btn" id="down" style="background:#f1f1f1"' + (idx === d.goals.length - 1 ? ' disabled' : '') + '>往下</button></div>' +
        '<button class="btn danger" id="del">刪除這個目標</button>';
    }
    const sh = openSheet(inner);
    let type = byMonths ? 'mon' : 'amt';
    sh.querySelectorAll('#gtype button').forEach(b => b.onclick = () => {
      type = b.dataset.t;
      sh.querySelectorAll('#gtype button').forEach(x => x.classList.toggle('on', x === b));
      sh.querySelector('#gval').placeholder = type === 'mon' ? '月數，例如 6' : '金額，例如 100000';
    });
    // 有對應帳戶就看帳戶餘額，不用另外填
    const acct = sh.querySelector('#gacct'), savedInp = sh.querySelector('#gsaved'), savedBox = sh.querySelector('#gsavedBox');
    acct.onchange = () => { savedBox.hidden = !!acct.value; };
    acct.onchange();
    const run = async (name, params, msg) => {
      sh.close();
      try { renderSavings(await api(name, params)); toast(msg); } catch (e) { toast(e.message); }
    };
    sh.querySelector('#ok').onclick = () => {
      const v = sh.querySelector('#gval').value;
      const data = { row: g ? g.row : '', name: sh.querySelector('#gname').value,
        amount: type === 'amt' ? v : '', months: type === 'mon' ? v : '', account: acct.value };
      if (!acct.value) data.saved = savedInp.value;   // 不傳 saved，後端就不會動到帳戶餘額
      run('goalsave', data, '目標已儲存');
    };
    if (g) {
      const up = sh.querySelector('#up'), down = sh.querySelector('#down');
      up.onclick = () => { if (!up.disabled) run('goalmove', { row: g.row, dir: 'up' }, '已往上移'); };
      down.onclick = () => { if (!down.disabled) run('goalmove', { row: g.row, dir: 'down' }, '已往下移'); };
      sh.querySelector('#del').onclick = () => run('goaldel', { row: g.row }, '目標已刪除');
    }
  }

  /* ==========================================================
   * 我的：本週打勾＋設定列表
   * 點列表的項目會滑進子頁面（#me/...），底部換成「返回／儲存」或「←／＋新增」
   * ========================================================== */
  const THEMES = [['灰綠', '#a9bdb1'], ['霧粉', '#d9bcb8'], ['萊姆', '#d9f55b']];
  const HELP = [
    ['午餐 120', '品項加金額'],
    ['昨天 全聯856', '補記前幾天的'],
    ['國泰 加油1000', '指定用哪張卡付'],
    ['早餐 60（換行）停車 30', '一次記好幾筆'],
    ['推車18000分6期', '分期記一次就好'],
    ['收入 年終 30000', '記獎金、年終這類收入'],
    ['今天沒花錢', '晚上就不會再提醒你']
  ];
  // 列表前面的小圖示（線條風格）
  const ICON = {
    cat: '<rect x="4" y="4" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1"/>',
    acct: '<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="M3.5 9.5h17"/>',
    theme: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" stroke="none"/>',
    bell: '<path d="M6.5 15.5V11a5.5 5.5 0 0 1 11 0v4.5l1.8 2H4.7zM10 20h4"/>',
    code: '<path d="M4.5 5.5v13M7.5 5.5v13M11 5.5v13M14 5.5v13M17 5.5v13M19.5 5.5v13"/>',
    pay: '<circle cx="12" cy="12" r="8.5"/><path d="M14.5 9.3c-.4-.8-1.4-1.3-2.5-1.3-1.5 0-2.5.8-2.5 1.9 0 2.6 5 1.3 5 4.1 0 1.1-1.1 2-2.5 2-1.2 0-2.2-.6-2.6-1.4M12 6.5v1.5M12 16v1.5"/>',
    budget: '<circle cx="12" cy="12" r="8.5"/><path d="M12 12V3.5M12 12l6 6"/>',
    rule: '<path d="M4 7h9M4 12h6M4 17h9"/><path d="M15 9.5l3 2.5-3 2.5"/>',
    bill: '<path d="M6 3.5h12v17l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4-2 1.4z"/><path d="M9 8.5h6M9 12h6M9 15.5h3.5"/>',
    help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.4a2.5 2.5 0 0 1 4.9.6c0 1.6-2.5 2-2.5 3.6M12 16.6h.01"/>'
  };
  const ic = k => '<svg class="li-ic" viewBox="0 0 24 24">' + ICON[k] + '</svg>';

  async function renderMe(data) {
    if (!data) {
      showSkeleton('me');
      try { data = await api('mine'); S.mineFresh = true; } catch (e) { return showState(e.message); }
    }
    const d = S.mine = data;
    const wk = '一二三四五六日';

    let html = '<div class="card row" style="justify-content:flex-start"><span class="avatar">' + esc(d.name.slice(0, 1)) + '</span>' +
      '<div><b style="font-size:17px">' + esc(d.name) + '</b><div class="muted" style="font-size:12px" id="meSub">' + esc(d.theme) + '・' + esc(d.remind) + '提醒</div></div></div>';

    html += '<div class="card"><div class="row"><div class="sec" style="margin:0">這週記帳</div><span class="muted" style="font-size:12px">記帳或按「今天沒花錢」都算</span></div>';
    d.week.forEach(u => {
      html += '<div class="week"><span class="wn">' + esc(u.name) + '</span>' + u.days.map((x, i) =>
        '<span class="wd"><small>' + wk[i] + '</small><i class="' + (x.done ? 'ok' : (x.future ? 'fu' : '')) + '">' + (x.done ? '✓' : '') + '</i></span>').join('') + '</div>';
    });
    html += '</div>';

    html += '<div class="grp-t">記帳設定</div><div class="card lst">' +
      '<button class="li-row" data-go="me/cats">' + ic('cat') + '<span>管理分類</span><span class="li-v">' + d.categories + ' 個</span><span class="chev">›</span></button>' +
      '<button class="li-row" data-go="me/accts">' + ic('acct') + '<span>管理帳戶</span><span class="li-v">' + d.accounts + ' 個</span><span class="chev">›</span></button>' +
      '<button class="li-row" data-go="me/budget">' + ic('budget') + '<span>每月預算</span><span class="li-v">' + budgetLabel() + '</span><span class="chev">›</span></button>' +
      '<button class="li-row" data-go="me/rules">' + ic('rule') + '<span>自動分類規則</span><span class="li-v">' + (S.rules ? (S.rules.list.length ? S.rules.list.length + ' 條' : '還沒設定') : '') + '</span><span class="chev">›</span></button>' +
      '<button class="li-row" data-go="me/bills">' + ic('bill') + '<span>繳費提醒</span><span class="li-v' + (d.bills && d.bills.soon ? ' hot' : '') + '">' +
      (!d.bills || !d.bills.count ? '還沒設定' : d.bills.soon ? d.bills.soon + ' 筆快到期' : d.bills.count + ' 筆') + '</span><span class="chev">›</span></button></div>';

    html += '<div class="grp-t">個人設定</div><div class="card lst">' +
      '<div class="li-row">' + ic('theme') + '<span>主題色</span><span class="sw">' + THEMES.map(t =>
        '<button class="swatch' + (d.theme === t[0] ? ' on' : '') + '" data-theme="' + t[0] + '" style="background:' + t[1] + '" aria-label="' + t[0] + '"></button>').join('') + '</span></div>' +
      '<div class="li-row">' + ic('bell') + '<span>記帳提醒</span><span class="mini">' + ['每日', '每週', '關'].map(t =>
        '<button class="' + (d.remind === t ? 'on' : '') + '" data-remind="' + t + '">' + t + '</button>').join('') + '</span></div>' +
      '<button class="li-row" data-go="me/field/carrier">' + ic('code') + '<span>手機條碼</span><span class="li-v">' + esc(d.carrier || '還沒設定') + '</span><span class="chev">›</span></button>' +
      '<button class="li-row" data-go="me/field/salaryDay">' + ic('pay') + '<span>薪水入帳日</span><span class="li-v">' + (d.salaryDay ? d.salaryDay + ' 號' : '還沒設定') + '</span><span class="chev">›</span></button></div>';

    html += '<div class="grp-t">說明</div><div class="card lst">' +
      '<button class="li-row" data-go="me/help">' + ic('help') + '<span>記帳指令</span><span class="chev">›</span></button></div>';
    mount(html);

    app.querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
    app.querySelectorAll('[data-theme]').forEach(b => b.onclick = () => { if (b.dataset.theme !== d.theme) quickSetMe('theme', b.dataset.theme); });
    app.querySelectorAll('[data-remind]').forEach(b => b.onclick = () => { if (b.dataset.remind !== d.remind) quickSetMe('remind', b.dataset.remind); });
  }

  /** 存個人設定；stay 為 true 時不重畫我的頁（子頁面自己處理） */
  async function saveMe(field, value, msg, stay) {
    try {
      const r = await api('setme', { field: field, value: value });
      if (r.accent) { document.documentElement.style.setProperty('--accent', r.accent); S.me.accent = r.accent; }
      S.mine = r;
      toast(msg);
      if (!stay && pageHash() === '#me') { const y = SC.scrollTop; renderMe(r); scrollToY(y); }
      return true;
    } catch (e) { toast(e.message); return false; }
  }

  /**
   * 主題色、記帳提醒：按下去畫面立刻改好（顏色、上面的小字、提示），
   * 再在背景存到試算表；存失敗才改回原本的樣子
   */
  function quickSetMe(field, value) {
    const d = S.mine;
    const old = { theme: d.theme, remind: d.remind, accent: S.me.accent };
    const apply = (theme, remind, accent) => {
      d.theme = theme; d.remind = remind;
      if (accent) { S.me.accent = accent; document.documentElement.style.setProperty('--accent', accent); }
      const sub = document.getElementById('meSub');
      if (sub) sub.textContent = theme + '・' + remind + '提醒';
      app.querySelectorAll('[data-theme]').forEach(x => x.classList.toggle('on', x.dataset.theme === theme));
      app.querySelectorAll('[data-remind]').forEach(x => x.classList.toggle('on', x.dataset.remind === remind));
      placePills();   // 存失敗改回原樣時沒有點擊，方塊要自己對準
    };
    if (field === 'theme') {
      const t = THEMES.find(x => x[0] === value);
      apply(value, d.remind, t && t[1]);
      toast('主題色換成' + value);
    } else {
      apply(d.theme, value, null);
      toast(value === '關' ? '記帳提醒已關閉' : '記帳提醒改成' + value);
    }
    setTimeout(persist, 0);
    S.meSaving = (S.meSaving || Promise.resolve()).then(() => api('setme', { field: field, value: value })).then(r => {
      if (r.accent) S.me.accent = r.accent;
      Object.assign(S.mine, r);
    }).catch(e => { apply(old.theme, old.remind, old.accent); toast('沒有存到：' + e.message); });
  }

  /* ---------- 子頁面路由 ---------- */
  function renderMeSub(path) {
    const [p1, p2] = [path.split('/')[1], decodeURIComponent(path.split('/').slice(2).join('/'))];
    if (p1 === 'cats') return renderCats();
    if (p1 === 'cat') return renderCatEdit(p2);
    if (p1 === 'accts') return renderAccts();
    if (p1 === 'acct') return renderAcctEdit(p2);
    if (p1 === 'field') return renderField(p2);
    if (p1 === 'help') return renderHelp();
    if (p1 === 'bills') return renderBills();
    if (p1 === 'recon') return renderRecon();
    if (p1 === 'budget') return renderBudget();
    if (p1 === 'rules') return renderRules();
    if (p1 === 'bill') return renderBillEdit(p2);
    go('me');
  }

  /** 底部列：返回＋主要按鈕 */
  function subBar(mainLabel, mainId, disabled) {
    return '<div class="savebar' + (mainId === 'add' ? ' list' : '') + '"><button class="btn" id="back">' + (mainId === 'add' ? '‹' : '返回') + '</button>' +
      (mainLabel ? '<button class="btn dark" id="' + mainId + '"' + (disabled ? ' disabled' : '') + '>' + mainLabel + '</button>' : '') + '</div>';
  }

  /** 分類、帳戶改過之後，編輯頁的選項要重抓 */
  function bustOptions() { S.options = null; S.optionsP = null; loadOptions().catch(() => {}); }

  /* ---------- 管理分類（可以拖拉排序） ---------- */
  async function renderCats() {
    if (!S.cats) {
      showSkeleton('list');
      try { S.cats = await api('cats'); } catch (e) { return showState(e.message); }
    }
    let html = '<div class="hint">拖動左邊的 ≡ 調整分類順序，順序也會套用到編輯時的選項</div>';
    html += '<div class="card lst drag" id="catList">' + S.cats.list.map(c =>
      '<div class="li-row dr" data-name="' + esc(c.name) + '"><span class="handle" aria-label="拖動排序"><i></i><i></i><i></i></span>' +
      '<button class="dr-main"><span>' + esc(c.name) + '</span><span class="li-v">' + (c.month ? '本月 ' + money(c.month) : c.count + ' 筆') + '</span><span class="chev">›</span></button></div>').join('') + '</div>';
    html += subBar('＋ 新增', 'add');
    mount(html);
    document.getElementById('back').onclick = () => go('me');
    document.getElementById('add').onclick = () => go('me/cat/');
    app.querySelectorAll('.dr-main').forEach(b => b.onclick = () => go('me/cat/' + encodeURIComponent(b.parentElement.dataset.name)));
    bindDrag(document.getElementById('catList'), async names => {
      try { S.cats = await api('catorder', { names: names }); bustOptions(); toast('順序已更新'); }
      catch (e) { toast(e.message); S.cats = null; renderCats(); }
    });
  }

  /**
   * 拖拉排序：按住左邊的把手上下拖
   * 拖的那一列浮起來跟著手指，其他列用動畫讓位，放開後才真的換位置
   */
  function bindDrag(list, onDone) {
    list.querySelectorAll('.handle').forEach(h => {
      h.addEventListener('pointerdown', e => {
        e.preventDefault();
        const row = h.parentElement;
        const rows = Array.from(list.children);
        const from = rows.indexOf(row);
        const step = row.offsetHeight;
        const y0 = e.clientY;
        let to = from;
        h.setPointerCapture(e.pointerId);
        row.classList.add('lift');
        rows.forEach(r => { if (r !== r.parentElement.children[from]) r.style.transition = 'transform .2s var(--ease)'; });
        const move = ev => {
          const dy = ev.clientY - y0;
          row.style.transform = 'translateY(' + dy + 'px) scale(1.02)';
          to = Math.max(0, Math.min(rows.length - 1, from + Math.round(dy / step)));
          rows.forEach((r, j) => {
            if (r === row) return;
            let off = 0;
            if (from < to && j > from && j <= to) off = -step;
            if (to < from && j >= to && j < from) off = step;
            r.style.transform = off ? 'translateY(' + off + 'px)' : '';
          });
        };
        const up = () => {
          h.removeEventListener('pointermove', move);
          h.removeEventListener('pointerup', up);
          h.removeEventListener('pointercancel', up);
          row.style.transition = 'transform .2s var(--ease)';
          row.style.transform = 'translateY(' + ((to - from) * step) + 'px)';
          setTimeout(() => {
            rows.forEach(r => { r.style.transition = 'none'; r.style.transform = ''; });
            row.classList.remove('lift');
            if (to !== from) list.insertBefore(row, to > from ? rows[to].nextSibling : rows[to]);
            void list.offsetWidth;
            rows.forEach(r => { r.style.transition = ''; });
            if (to !== from) onDone(Array.from(list.children).map(r => r.dataset.name));
          }, ANIM_ON ? 200 : 0);
        };
        h.addEventListener('pointermove', move);
        h.addEventListener('pointerup', up);
        h.addEventListener('pointercancel', up);
      });
    });
  }

  /** 新增或修改分類 */
  function renderCatEdit(name) {
    const c = name && S.cats ? S.cats.list.find(x => x.name === name) : null;
    if (name && !c) return go('me/cats');
    let html = '<div class="card f"><div class="k" style="padding:14px 0 8px;font-weight:700">分類名稱</div>' +
      '<input id="cname" class="tin" type="text" maxlength="10" value="' + esc(c ? c.name : '') + '" placeholder="例如 寶寶">' +
      '<div class="muted counter" id="ccount"></div></div>';
    if (c && c.count) html += '<div class="muted note">改名後，過去用「' + esc(c.name) + '」的 ' + c.count + ' 筆紀錄也會一起改。</div>';
    if (c) html += '<button class="btn-del" id="cdel">刪除這個分類</button>';
    html += subBar('儲存', 'save', true);
    mount(html);
    const inp = document.getElementById('cname'), save = document.getElementById('save');
    const upd = () => {
      document.getElementById('ccount').textContent = inp.value.length + '/10 字元';
      save.disabled = !inp.value.trim() || (c && inp.value.trim() === c.name);
    };
    upd();
    inp.oninput = upd;
    if (!c) setTimeout(() => inp.focus(), 320);
    document.getElementById('back').onclick = () => go('me/cats');
    save.onclick = async () => {
      save.disabled = true; save.classList.add('busy');
      try {
        S.cats = await api('catsave', { old: c ? c.name : '', name: inp.value.trim() });
        bustOptions();
        if (S.mine) S.mine.categories = S.cats.list.length;
        S.monthStale = true;
        toast(c ? '已改名' : '已新增「' + inp.value.trim() + '」');
        go('me/cats');
      } catch (e) { save.classList.remove('busy'); upd(); toast(e.message); }
    };
    const del = document.getElementById('cdel');
    if (del) del.onclick = () => {
      const sh = openSheet('<h3>刪除「' + esc(c.name) + '」？</h3><p class="muted">已經記的 ' + c.count + ' 筆會保留原本的分類名稱，只是之後選不到。</p>' +
        '<div class="btns"><button class="btn" id="no" style="background:#f1f1f1">不刪了</button><button class="btn danger" id="yes">刪除</button></div>');
      sh.querySelector('#no').onclick = () => sh.close();
      sh.querySelector('#yes').onclick = async () => {
        sh.close();
        try { S.cats = await api('catdel', { name: c.name }); bustOptions(); if (S.mine) S.mine.categories = S.cats.list.length; toast('已刪除'); go('me/cats'); }
        catch (e) { toast(e.message); }
      };
    };
  }

  /* ---------- 管理帳戶 ---------- */
  async function renderAccts() {
    if (!S.accts) {
      showSkeleton('list');
      try { S.accts = await api('accts'); } catch (e) { return showState(e.message); }
    }
    const groups = {};
    S.accts.list.forEach(a => { (groups[a.owner || '共同'] = groups[a.owner || '共同'] || []).push(a); });
    let html = '';
    Object.keys(groups).forEach(k => {
      html += '<div class="grp-t">' + esc(k) + '</div><div class="card lst">' + groups[k].map(a =>
        '<button class="li-row" data-acct="' + esc(a.name) + '"><span class="li-2"><span>' + esc(acctName(a.name, k)) + '</span><small class="muted">' +
        esc([a.type, a.closing ? '每月 ' + a.closing + ' 號結帳' : '', a.debit ? '從 ' + acctName(a.debit, k) + ' 扣款' : ''].filter(Boolean).join('・')) +
        '</small></span><span class="chev">›</span></button>').join('') + '</div>';
    });
    html += subBar('＋ 新增', 'add');
    mount(html);
    document.getElementById('back').onclick = () => go('me');
    document.getElementById('add').onclick = () => go('me/acct/');
    app.querySelectorAll('[data-acct]').forEach(b => b.onclick = () => go('me/acct/' + encodeURIComponent(b.dataset.acct)));
  }

  /** 新增或修改帳戶：類型、所屬人、扣款帳戶用展開選項，結帳日只有信用卡才顯示 */
  function renderAcctEdit(name) {
    const A = S.accts;
    const a = name ? A.list.find(x => x.name === name) : null;
    if (name && !a) return go('me/accts');
    const d = { name: a ? a.name : '', type: a ? a.type : '信用卡', owner: a ? a.owner : S.me.name, debit: a ? a.debit : '', closing: a && a.closing ? a.closing : '' };
    const debits = ['不用'].concat(A.list.filter(x => x.name !== d.name && !/信用卡/.test(x.type)).map(x => x.name));
    const row = (key, label, val) => '<button class="frow" data-acc="' + key + '"><span class="k">' + label + '</span><span class="v" id="v-' + key + '">' + esc(val) + '</span><i class="chev-d"></i></button>';
    let html = '<div class="form">';
    html += '<div class="card f">' + (a
      ? '<div class="frow"><span class="k">名稱</span><span class="v">' + esc(acctName(a.name)) + '</span></div>'
      : '<div class="k" style="padding:14px 0 8px;font-weight:700">帳戶名稱</div><input id="aname" class="tin" type="text" maxlength="20" placeholder="例如 ' + esc(S.me.name) + '台新銀行">') + '</div>';
    html += '<div class="card f">' +
      row('type', '類型', d.type) + '<div class="acc" id="acc-type"><div>' + optGrid(A.types, d.type, 'type') + '</div></div>' +
      row('owner', '所屬人', d.owner) + '<div class="acc" id="acc-owner"><div>' + optGrid(A.owners, d.owner, 'owner') + '</div></div>' +
      row('debit', '扣款帳戶', acctName(d.debit) || '不用') + '<div class="acc" id="acc-debit"><div>' + optGrid(debits, d.debit || '不用', 'debit', n => acctName(n)) + '</div></div>' +
      '<div class="acc' + (/信用卡/.test(d.type) ? ' open' : '') + '" id="closingWrap"><div><label class="frow"><span class="k">結帳日</span>' +
      '<span class="amtbox"><input id="closing" inputmode="numeric" pattern="[0-9]*" value="' + d.closing + '" placeholder="例如 13" style="font-size:18px;width:4em"><span class="muted">號</span></span></label></div></div>' +
      '</div>';
    if (a) html += '<div class="muted note">帳戶名稱不能改，因為過去的紀錄都用這個名稱。試算表裡的全名是「' + esc(a.name) + '」。</div>';
    html += '</div>' + subBar('儲存', 'save', !!a);
    mount(html);

    const save = document.getElementById('save');
    const dirty = () => {
      if (!a) return !!(document.getElementById('aname').value.trim());
      return d.type !== a.type || d.owner !== a.owner || d.debit !== a.debit || String(d.closing) !== String(a.closing || '');
    };
    const upd = () => { save.disabled = !dirty(); };
    app.querySelectorAll('[data-acc]').forEach(b => b.onclick = () => toggleAcc(b.dataset.acc));
    const pick = (attr) => app.querySelectorAll('[data-' + attr + ']').forEach(b => b.onclick = () => {
      const v = b.dataset[attr];
      d[attr] = attr === 'debit' && v === '不用' ? '' : v;
      app.querySelectorAll('[data-' + attr + ']').forEach(x => x.classList.toggle('on', x === b));
      document.getElementById('v-' + attr).textContent = attr === 'debit' ? acctName(v) : v;
      if (attr === 'type') document.getElementById('closingWrap').classList.toggle('open', /信用卡/.test(v));
      setTimeout(() => toggleAcc(null), ANIM_ON ? PICK_MS : 0);
      upd();
    });
    pick('type'); pick('owner'); pick('debit');
    const cl = document.getElementById('closing');
    cl.oninput = () => { cl.value = cl.value.replace(/[^\d]/g, '').slice(0, 2); d.closing = cl.value; upd(); };
    const an = document.getElementById('aname');
    if (an) { an.oninput = upd; setTimeout(() => an.focus(), 320); }
    document.getElementById('back').onclick = () => go('me/accts');
    save.onclick = async () => {
      save.disabled = true; save.classList.add('busy');
      try {
        S.accts = await api('acctsave', { name: a ? a.name : an.value.trim(), isNew: !a,
          data: { type: d.type, owner: d.owner, debit: d.debit, closing: /信用卡/.test(d.type) ? d.closing : '' } });
        bustOptions();
        if (S.mine) S.mine.accounts = S.accts.list.length;
        toast(a ? '已儲存' : '已新增帳戶');
        go('me/accts');
      } catch (e) { save.classList.remove('busy'); upd(); toast(e.message); }
    };
  }

  /* ==========================================================
   * 繳費提醒：清單（還沒繳照到期日排、這個月已繳）＋新增／修改
   * ========================================================== */
  const WEEK = '日一二三四五六';
  const leftLabel = n => n == null ? '' : n < 0 ? '過期 ' + (-n) + ' 天' : n === 0 ? '今天到期' : '剩 ' + n + ' 天';

  async function renderBills() {
    if (!S.bills) {
      showSkeleton('list');
      try { S.bills = await api('bills'); } catch (e) { return showState(e.message); }
    }
    const B = S.bills;
    const f = S.billWho || '全部';
    const pass = b => f === '全部' || b.who === f;
    const row = (b, done) => {
      const dt = done ? b.paid : b.due;
      const d = new Date(dt + 'T00:00:00');
      const chip = done ? '已繳' : (b.soon || b.left < 0 ? leftLabel(b.left) : (d.getMonth() + 1) + '/' + d.getDate());
      return '<button class="bl' + (done ? ' done' : '') + '" data-bill="' + esc(b.id) + '"><span class="bl-d"><b>' + d.getDate() + '</b><small>週' + WEEK[d.getDay()] + '</small></span>' +
        '<span class="bl-n"><span>' + esc(b.name) + (done ? ' ✓' : '') + '</span><small class="muted">' + esc([b.who, b.cycle, acctName(b.account)].filter(Boolean).join('・')) + '</small></span>' +
        '<span class="bl-r"><b class="num">' + (b.amount == null ? '不固定' : money(b.amount)) + '</b><i class="bl-c' + (!done && (b.soon || b.left < 0) ? ' hot' : '') + '">' + chip + '</i></span></button>';
    };
    const unpaid = B.unpaid.filter(pass), paid = B.paid.filter(pass);
    const ym = thisMonth();
    let html = '<div class="hero"><div class="label">' + Number(ym.slice(5)) + ' 月還要繳</div><div class="big num" id="blTotal">' + money(B.monthLeft) + '</div>' +
      '<div class="foot" style="font-size:13px"><span>' + (B.monthLeftCount ? B.monthLeftCount + ' 筆還沒繳' + (B.unpaid.filter(x => x.amount == null && x.due.slice(0, 7) <= ym).length ? '（含金額不固定）' : '') : '這個月都繳完了') + '</span><span>' + (B.paid.length ? '已繳 ' + B.paid.length + ' 筆 ' + money(B.monthPaid) : '') + '</span></div></div>';
    html += '<div class="seg2 bl-f">' + ['全部'].concat(B.users, ['共同']).map(x => '<button class="' + (x === f ? 'on' : '') + '" data-bw="' + esc(x) + '">' + esc(x) + '</button>').join('') + '</div>';
    if (!B.list.length) {
      html += '<div class="card"><div class="muted" style="text-align:center;padding:24px 0;line-height:1.8">還沒有繳費提醒<br>車貸、電話費、牌照稅、信用卡帳單…<br>按下面「＋ 新增繳費」加進來</div></div>';
    } else {
      html += '<div class="card bl-card"><div class="sec">還沒繳</div>' + (unpaid.length ? unpaid.map(b => row(b, false)).join('') : '<div class="muted" style="padding:12px 0">沒有</div>') + '</div>';
      if (paid.length) html += '<div class="card bl-card"><div class="sec">這個月已繳</div>' + paid.map(b => row(b, true)).join('') + '</div>';
    }
    html += subBar('＋ 新增繳費', 'add');
    mount(html);
    document.getElementById('back').onclick = () => go('me');
    document.getElementById('add').onclick = () => go('me/bill/');
    app.querySelectorAll('[data-bill]').forEach(b => b.onclick = () => go('me/bill/' + encodeURIComponent(b.dataset.bill)));
    app.querySelectorAll('[data-bw]').forEach(b => b.onclick = () => {
      if (b.dataset.bw === f) return;
      const y = SC.scrollTop, dir = side(['全部'].concat(B.users, ['共同']), f, b.dataset.bw);
      S.billWho = b.dataset.bw;
      S.nextAnim = null;
      keepPill('.bl-f');                 // 整頁會重畫，先記住方塊的舊位置，重畫後從那裡滑過去
      renderBills();
      scrollToY(y);
      app.querySelectorAll('.bl-f ~ .card').forEach(c => play(c, dir));   // 只有篩選列下面的清單滑入
    });
  }

  /** 新增或修改一筆繳費 */
  async function renderBillEdit(id) {
    if (!S.bills) {
      showSkeleton('form');
      try { S.bills = await api('bills'); } catch (e) { return showState(e.message); }
    }
    const B = S.bills;
    const b = id ? B.list.find(x => x.id === id) : null;
    if (id && !b) return go('me/bills');
    const d = b ? Object.assign({}, b) : { name: '', amount: null, cycle: '每月', month: thisMonth().slice(5) * 1, day: '', who: S.me.name, account: '', lead: 3, record: false, category: '' };
    d.fixed = d.amount != null || !b;
    const LEADS = { 0: '當天', 1: '1 天前', 3: '3 天前', 7: '7 天前' };
    const row = (key, label, val) => '<button class="frow" data-acc="' + key + '"><span class="k">' + label + '</span><span class="v" id="v-' + key + '">' + esc(val) + '</span><i class="chev-d"></i></button>';
    const monthLabel = () => d.cycle === '每年' ? '哪個月繳' : '其中一個要繳的月份';
    let html = '<div class="form">';
    if (b) html += '<div class="card f info"><div class="frow"><span class="k">下一期</span><span class="v">' + (b.due ? b.due.slice(5).replace('-', '/') + '（' + leftLabel(b.left) + '）' : '—') + '</span></div>' +
      (b.paid ? '<div class="frow"><span class="k">上次繳</span><span class="v">' + b.paid.slice(5).replace('-', '/') + ' 那期</span></div>' : '') + '</div>';
    html += '<div class="card f"><div class="k" style="padding:14px 0 8px;font-weight:700">名稱</div><input id="bname" class="tin" type="text" maxlength="20" placeholder="例如 車貸、中華電信、牌照稅" value="' + esc(d.name) + '">' +
      '<div class="k" style="padding:2px 0 8px;font-weight:700">金額</div>' + optGrid(['固定金額', '每次不一樣'], d.fixed ? '固定金額' : '每次不一樣', 'fx').replace('class="opts"', 'class="opts two"') +
      '<div class="acc' + (d.fixed ? ' open' : '') + '" id="amtWrap"><div><label class="frow"><span class="k">每期</span><span class="amtbox"><input id="bamt" inputmode="numeric" pattern="[0-9]*" value="' + (d.amount || '') + '" placeholder="0" style="font-size:20px;width:6em;text-align:right"><span class="muted">元</span></span></label></div></div></div>';
    html += '<div class="card f">' +
      row('cycle', '多久繳一次', d.cycle) + '<div class="acc" id="acc-cycle"><div>' + optGrid(B.cycles, d.cycle, 'cy') + '</div></div>' +
      '<div class="acc' + (d.cycle !== '每月' ? ' open' : '') + '" id="monWrap"><div>' + row('mon', '<span id="monK">' + monthLabel() + '</span>', (d.month || 1) + ' 月') +
      '<div class="acc" id="acc-mon"><div>' + optGrid(Array.from({ length: 12 }, (_, i) => (i + 1) + ' 月'), (d.month || 1) + ' 月', 'mo').replace('class="opts"', 'class="opts four"') + '</div></div></div></div>' +
      '<label class="frow"><span class="k">幾號到期</span><span class="amtbox"><input id="bday" inputmode="numeric" pattern="[0-9]*" value="' + (d.day || '') + '" placeholder="例如 25" style="font-size:18px;width:4em;text-align:right"><span class="muted">號</span></span></label>' +
      row('who', '誰要繳', d.who) + '<div class="acc" id="acc-who"><div>' + optGrid(B.users.concat(['共同']), d.who, 'wh') + '</div></div>' +
      row('acct', '從哪裡付', acctName(d.account) || '不指定') + '<div class="acc" id="acc-acct"><div>' + optGrid(['不指定'].concat(B.accounts), d.account || '不指定', 'ac', n => acctName(n)) + '</div></div>' +
      '</div>';
    html += '<div class="card f"><div class="k" style="padding:14px 0 8px;font-weight:700">提前提醒（早上 8 點推到 LINE）</div>' +
      optGrid(Object.keys(LEADS).map(k => LEADS[k]), LEADS[d.lead] || '3 天前', 'ld').replace('class="opts"', 'class="opts four"') +
      '<button class="frow" id="recT"><span class="li-2"><span>繳完自動記一筆支出</span><small class="muted">金額每次不一樣、信用卡帳單建議關掉，避免重複記</small></span><i class="tg' + (d.record ? ' on' : '') + '"></i></button>' +
      '<div class="acc' + (d.record ? ' open' : '') + '" id="catWrap"><div>' + row('cat', '分類', d.category || '其他') +
      '<div class="acc" id="acc-cat"><div>' + optGrid(B.categories, d.category || '其他', 'ct') + '</div></div></div></div></div>';
    if (b) html += '<button class="btn dark" id="paid" style="width:100%;margin-bottom:10px">這期繳好了</button><button class="btn danger" id="del" style="width:100%">刪除這筆繳費</button>';
    html += '</div>' + subBar('儲存', 'save', !!b);
    mount(html);

    const save = document.getElementById('save');
    const val = () => ({
      id: b ? b.id : '', name: document.getElementById('bname').value.trim(),
      amount: d.fixed ? document.getElementById('bamt').value : '', cycle: d.cycle, month: d.month, day: document.getElementById('bday').value,
      who: d.who, account: d.account, lead: d.lead, record: d.record, category: d.category
    });
    const snap = JSON.stringify(val());
    const upd = () => { const v = val(); save.disabled = !v.name || !v.day || (d.fixed && !v.amount) || (b && JSON.stringify(v) === snap); };
    app.querySelectorAll('[data-acc]').forEach(x => x.onclick = () => toggleAcc(x.dataset.acc));
    const pick = (attr, fn) => app.querySelectorAll('[data-' + attr + ']').forEach(x => x.onclick = () => {
      app.querySelectorAll('[data-' + attr + ']').forEach(y => y.classList.toggle('on', y === x));
      fn(x.dataset[attr]);
      upd();
    });
    const close = () => setTimeout(() => toggleAcc(null), ANIM_ON ? PICK_MS : 0);
    pick('fx', v => { d.fixed = v === '固定金額'; document.getElementById('amtWrap').classList.toggle('open', d.fixed); });
    pick('cy', v => { d.cycle = v; document.getElementById('v-cycle').textContent = v; document.getElementById('monWrap').classList.toggle('open', v !== '每月'); document.getElementById('monK').textContent = monthLabel(); close(); });
    pick('mo', v => { d.month = parseInt(v, 10); document.getElementById('v-mon').textContent = v; close(); });
    pick('wh', v => { d.who = v; document.getElementById('v-who').textContent = v; close(); });
    pick('ac', v => { d.account = v === '不指定' ? '' : v; document.getElementById('v-acct').textContent = acctName(v); close(); });
    pick('ld', v => { d.lead = Number(Object.keys(LEADS).find(k => LEADS[k] === v)); });
    pick('ct', v => { d.category = v; document.getElementById('v-cat').textContent = v; close(); });
    document.getElementById('recT').onclick = () => {
      d.record = !d.record;
      document.querySelector('#recT .tg').classList.toggle('on', d.record);
      document.getElementById('catWrap').classList.toggle('open', d.record);
      if (d.record && !d.category) d.category = '其他';
      upd();
    };
    const amt = document.getElementById('bamt'), day = document.getElementById('bday');
    amt.oninput = () => { amt.value = amt.value.replace(/[^\d]/g, '').slice(0, 8); upd(); };
    day.oninput = () => { day.value = day.value.replace(/[^\d]/g, '').slice(0, 2); upd(); };
    document.getElementById('bname').oninput = upd;
    if (!b) setTimeout(() => document.getElementById('bname').focus(), 320);
    upd();
    document.getElementById('back').onclick = () => go('me/bills');
    const done = (r, msg) => { S.bills = r; if (S.mine) S.mine.bills = { count: r.list.length, soon: r.soon }; toast(msg); go('me/bills'); };
    save.onclick = async () => {
      save.disabled = true; save.classList.add('busy');
      try { done(await api('billsave', { data: val() }), b ? '已儲存' : '已新增繳費提醒'); }
      catch (e) { save.classList.remove('busy'); upd(); toast(e.message); }
    };
    if (b) {
      const pd = document.getElementById('paid');
      pd.onclick = async () => {
        pd.disabled = true; pd.classList.add('busy');
        try {
          const r = await api('billpaid', { id: b.id });
          S.bills = r; if (S.mine) S.mine.bills = { count: r.list.length, soon: r.soon };
          if (r.undo.tx) { S.monthStale = S.reportStale = true; delete S.monthCache[thisMonth()]; }   // 自動記了一筆支出，明細要重抓
          go('me/bills');
          toast(b.name + ' 這期繳好了', { label: '復原', run: async () => {
            try { S.bills = await api('billundo', r.undo); S.monthStale = true; if (pageHash() === '#me/bills') renderBills(); toast('已復原'); } catch (e) { toast(e.message); }
          } });
        } catch (e) { pd.disabled = false; pd.classList.remove('busy'); toast(e.message); }
      };
      document.getElementById('del').onclick = async () => {
        try { done(await api('billdel', { id: b.id }), '已刪除'); } catch (e) { toast(e.message); }
      };
    }
  }

  /* ==========================================================
   * 載具對帳：月底匯入載具後，把每張發票對到手動記過的那一筆
   * ========================================================== */
  async function renderRecon() {
    if (!S.recon) {
      showSkeleton('list');
      try { S.recon = await api('recon'); } catch (e) { return showState(e.message); }
    }
    const R = S.recon;
    const md = d => Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10));
    let html = '<div class="hero"><div class="label">待對帳的發票</div><div class="big num">' + R.list.length + ' 張</div>' +
      '<div class="foot" style="font-size:13px"><span>對上手記的那筆，發票號碼會帶進去</span></div></div>';
    if (!R.list.length) html += '<div class="card"><div class="muted" style="text-align:center;padding:24px 0;line-height:1.8">發票都對完了<br>下個月匯入載具後再來</div></div>';
    html += R.list.map(c => {
      const cands = c.cands.map(t => '<button class="rc-cand" data-link="' + esc(c.inv) + '" data-tx="' + esc(t.id) + '"><span class="li-2"><span>' + esc(t.item) + '</span><small class="muted">' +
        md(t.date) + '・' + esc(acctName(t.account) || t.category) + '</small></span><span class="num">' + money(t.amount) + '</span><span class="rc-yes">就是這筆</span></button>').join('');
      return '<div class="card rc" data-inv="' + esc(c.inv) + '">' +
        '<div class="row"><span class="muted" style="font-size:13px">' + md(c.date) + (c.owner ? '・' + esc(c.owner) + '的載具' : '') + (c.later ? '・之後再說' : '') + '</span><span class="tag">' + esc(c.guess) + '</span></div>' +
        '<div class="rc-top"><b>' + esc(c.store || '載具消費') + '</b><b class="num">' + money(c.amount) + '</b></div>' +
        (c.items.length ? '<div class="muted rc-items">' + c.items.map(esc).join('、') + '</div>' : '') +
        (cands.length ? '<div class="grp-t" style="margin:10px 0 4px">可能是你記過的</div>' + cands : '<div class="muted" style="font-size:13px;margin-top:8px">沒有找到金額、日期相近的手動紀錄</div>') +
        '<div class="rc-act"><button class="btn dark" data-add="' + esc(c.inv) + '">記成「' + esc(c.guess) + '」</button>' +
        '<button class="btn" data-cat="' + esc(c.inv) + '">改分類</button></div>' +
        '<div class="acc" id="rcCat-' + esc(c.inv) + '"><div>' + optGrid(R.categories, c.guess, 'rcc').replace(/data-rcc="/g, 'data-inv2="' + esc(c.inv) + '" data-rcc="') + '</div></div>' +
        '<div class="rc-act2">' + (R.excludedList || [R.excluded]).map(x => '<button data-ex="' + esc(c.inv) + '" data-exo="' + esc(x) + '">' + esc(x) + '的</button>').join('') +
        '<button data-later="' + esc(c.inv) + '">之後再說</button></div></div>';
    }).join('');
    html += subBar('', '');
    mount(html);
    document.getElementById('back').onclick = () => go('detail');
    // 做完一張：那張卡片馬上往上收起來（高度一起縮掉，不留空格），張數立刻減一；
    // 存檔在背景依序送出，可以連續一直按下一張，不用等。失敗才重新載入清單。
    const big = app.querySelector('.hero .big');
    const run = (inv, body, msg) => {
      const card = app.querySelector('.rc[data-inv="' + CSS.escape(inv) + '"]');
      if (!card || card.dataset.busy) return;
      card.dataset.busy = 1;
      card.style.height = card.offsetHeight + 'px';
      void card.offsetHeight;                       // 先固定住現在的高度，下一步才有收合動畫
      card.classList.add('rm');
      setTimeout(() => card.remove(), ANIM_ON ? 320 : 0);
      R.list = R.list.filter(x => x.inv !== inv);
      big.textContent = R.list.length + ' 張';
      if (S.month) S.month.pendingRecon = R.list.length;
      toast(msg);
      if (!R.list.length) setTimeout(() => { S.nextAnim = null; renderRecon(); }, 340);
      S.reconQ = (S.reconQ || Promise.resolve()).then(() => api('recondo', Object.assign({ inv: inv }, body)))
        .then(() => { S.monthStale = true; S.monthCache = {}; })
        .catch(async e => {
          toast(e.message);
          try { S.recon = await api('recon'); } catch (x) { /* 讀不到就維持原狀 */ }
          if (pageHash() === '#me/recon') { S.nextAnim = null; renderRecon(); }
        });
    };
    const find = inv => R.list.find(x => x.inv === inv);
    app.querySelectorAll('[data-link]').forEach(b => b.onclick = () => run(b.dataset.link, { do: 'link', tx: b.dataset.tx }, '已對上，發票號碼帶進那一筆了'));
    app.querySelectorAll('[data-add]').forEach(b => b.onclick = () => { const c = find(b.dataset.add); run(c.inv, { do: 'add', category: c.guess }, '記成' + c.guess); });
    app.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => document.getElementById('rcCat-' + b.dataset.cat).classList.toggle('open'));
    app.querySelectorAll('[data-rcc]').forEach(b => b.onclick = () => run(b.dataset.inv2, { do: 'add', category: b.dataset.rcc }, '記成' + b.dataset.rcc));
    app.querySelectorAll('[data-ex]').forEach(b => b.onclick = () => run(b.dataset.ex, { do: 'ex', owner: b.dataset.exo }, '標成' + b.dataset.exo + '的，不算進支出'));
    app.querySelectorAll('[data-later]').forEach(b => b.onclick = () => run(b.dataset.later, { do: 'later' }, '之後再說，排到最後'));
  }

  /* ==========================================================
   * 每月預算：總預算＋各分類預算，空白表示不設定
   * ========================================================== */
  function budgetLabel() {
    const B = S.budgets && S.budgets.settings;
    if (!B) return '';
    const n = Object.keys(B.cats).length;
    if (!B.total && !n) return '還沒設定';
    return B.total ? money(B.total) + (n ? '・' + n + ' 類' : '') : n + ' 個分類';
  }

  async function renderBudget() {
    if (!S.budgets) {
      showSkeleton('form');
      try { S.budgets = await api('budgets'); } catch (e) { return showState(e.message); }
    }
    const B = S.budgets;
    const st = {};
    B.cats.forEach(c => { st[c.name] = c; });
    // 一列：左邊名稱（下面小字寫這個月已花多少），右邊輸入金額
    const inp = (name, val, sub) => '<label class="frow bg-in"><span class="li-2"><span>' + esc(name) + '</span>' + (sub ? '<small class="muted">' + sub + '</small>' : '') + '</span>' +
      '<span class="amtbox"><input data-bn="' + esc(name) + '" inputmode="numeric" pattern="[0-9]*" placeholder="不設定" value="' + (val || '') + '" style="font-size:17px;width:6em;text-align:right"><span class="muted">元</span></span></label>';
    let html = '<div class="form"><div class="card f">' + inp('總預算', B.settings.total, B.total ? '這個月已花 ' + money(B.total.spent) : '兩個人每月全部的支出') + '</div>';
    html += '<div class="grp-t">分類預算</div><div class="card f">' + B.categories.map(c => inp(c, B.settings.cats[c], st[c] ? '這個月已花 ' + money(st[c].spent) : '')).join('') + '</div>';
    html += '<div class="muted note">每月 1 號重新計算。記帳時如果某個分類或總額用到 8 成以上，記帳卡片上會提醒還剩多少。分析頁也看得到每個預算的進度。</div></div>';
    html += subBar('儲存', 'save', true);
    mount(html);
    const save = document.getElementById('save');
    const orig = {};
    app.querySelectorAll('[data-bn]').forEach(x => {
      orig[x.dataset.bn] = x.value;
      x.oninput = () => {
        x.value = x.value.replace(/[^\d]/g, '').slice(0, 8);
        save.disabled = !Array.from(app.querySelectorAll('[data-bn]')).some(y => y.value !== orig[y.dataset.bn]);
      };
    });
    document.getElementById('back').onclick = () => go('me');
    save.onclick = async () => {
      // 只送有改過的欄位
      const items = Array.from(app.querySelectorAll('[data-bn]')).filter(x => x.value !== orig[x.dataset.bn]).map(x => ({ name: x.dataset.bn, amount: x.value }));
      save.disabled = true; save.classList.add('busy');
      try { S.budgets = await api('budgetsave', { items: items }); toast('預算已儲存'); go('me'); }
      catch (e) { save.classList.remove('busy'); save.disabled = false; toast(e.message); }
    };
  }

  /* ==========================================================
   * 自動分類規則：「品項有 7-11 就分到餐飲」
   * ========================================================== */
  async function renderRules() {
    if (!S.rules) {
      showSkeleton('list');
      try { S.rules = await api('rules'); } catch (e) { return showState(e.message); }
    }
    const R = S.rules;
    const nr = S.newRule || (S.newRule = { keyword: '', category: R.categories.indexOf('餐飲') >= 0 ? '餐飲' : (R.categories[0] || '其他') });
    const editing = !!nr.old;     // 點了下面某一條規則，就是在修改那一條
    let html = '<div class="form"><div class="card f' + (editing ? ' rl-editing' : '') + '"><div class="k" style="padding:14px 0 8px;font-weight:700">' +
      (editing ? '修改規則「' + esc(nr.old) + '」' : '新增規則') + '</div>' +
      '<input id="rkw" class="tin" type="text" maxlength="20" placeholder="品項裡有這些字，例如 7-11、星巴克" value="' + esc(nr.keyword) + '">' +
      '<button class="frow" data-acc="rcat"><span class="k">就分到</span><span class="v" id="v-rcat">' + esc(nr.category) + '</span><i class="chev-d"></i></button>' +
      '<div class="acc" id="acc-rcat"><div>' + optGrid(R.categories, nr.category, 'rc') + '</div></div>' +
      '<button class="btn dark" id="radd" style="width:100%;margin:6px 0 ' + (editing ? '8px' : '14px') + '" disabled>' + (editing ? '儲存修改' : '新增') + '</button>' +
      (editing ? '<button class="btn" id="rcancel" style="width:100%;margin:0 0 14px">取消修改</button>' : '') + '</div>';
    html += '<div class="grp-t">已經設定的規則</div><div class="card lst">' + (R.list.length ? R.list.map(r =>
      '<div class="li-row rl' + (nr.old === r.keyword ? ' on' : '') + '" data-redit="' + esc(r.keyword) + '" data-rcat="' + esc(r.category) + '"><span class="li-2"><span>' + esc(r.keyword) + '</span><small class="muted">→ ' + esc(r.category) + (r.by ? '・' + esc(r.by) + '設的' : '') + '</small></span>' +
      '<button class="rl-del" data-rdel="' + esc(r.keyword) + '">刪除</button></div>').join('')
      : '<div class="muted" style="padding:16px 0;text-align:center">還沒有規則</div>') + '</div>';
    html += '<div class="muted note">點一條規則就能修改關鍵字或分類。記帳和載具匯入時，品項裡有關鍵字就直接用你設的分類，比內建的判斷優先。在聊天室打「規則 7-11 餐飲」也能新增。</div></div>';
    html += subBar('', '');
    mount(html);
    const kw = document.getElementById('rkw'), add = document.getElementById('radd');
    // 修改時：內容跟原本一樣就不能按儲存
    const upd = () => { nr.keyword = kw.value; add.disabled = !kw.value.trim() || (editing && kw.value.trim() === nr.old && nr.category === nr.oldCat); };
    kw.oninput = upd; upd();
    app.querySelectorAll('[data-acc]').forEach(x => x.onclick = () => toggleAcc(x.dataset.acc));
    app.querySelectorAll('[data-rc]').forEach(x => x.onclick = () => {
      nr.category = x.dataset.rc;
      app.querySelectorAll('[data-rc]').forEach(y => y.classList.toggle('on', y === x));
      document.getElementById('v-rcat').textContent = nr.category;
      upd();
      setTimeout(() => toggleAcc(null), ANIM_ON ? PICK_MS : 0);
    });
    // 點規則那一列（不是刪除鈕）→ 帶到上面的表單修改
    app.querySelectorAll('[data-redit]').forEach(x => x.onclick = e => {
      if (e.target.closest('[data-rdel]')) return;
      S.newRule = { keyword: x.dataset.redit, category: x.dataset.rcat, old: x.dataset.redit, oldCat: x.dataset.rcat };
      S.nextAnim = null; renderRules(); scrollToY(0);
      setTimeout(() => { const k = document.getElementById('rkw'); if (k) k.focus(); }, 200);
    });
    const rc = document.getElementById('rcancel');
    if (rc) rc.onclick = () => { S.newRule = null; S.nextAnim = null; renderRules(); };
    add.onclick = async () => {
      add.disabled = true; add.classList.add('busy');
      const k = kw.value.trim();
      try {
        S.rules = await api('rulesave', { keyword: k, category: nr.category, old: nr.old || '' });
        toast(editing ? '規則已修改' : '以後「' + k + '」都會分到' + nr.category);
        S.newRule = null; S.nextAnim = null; renderRules();
      } catch (e) { add.classList.remove('busy'); upd(); toast(e.message); }
    };
    // 刪除：先讓那一列收起來，再換成新的清單
    app.querySelectorAll('[data-rdel]').forEach(x => x.onclick = async () => {
      const row = x.closest('.rl');
      row.classList.add('gone');
      try {
        S.rules = await api('ruledel', { keyword: x.dataset.rdel });
        if (S.newRule && S.newRule.old === x.dataset.rdel) S.newRule = null;     // 刪掉的正好是正在修改的那條
        toast('已刪除規則'); setTimeout(() => { S.nextAnim = null; renderRules(); }, 250);
      }
      catch (e) { row.classList.remove('gone'); toast(e.message); }
    });
    document.getElementById('back').onclick = () => go('me');
  }

  /* ---------- 單一欄位設定（手機條碼、薪水入帳日） ---------- */
  function renderField(f) {
    const d = S.mine || {};
    const isCarrier = f === 'carrier';
    if (!isCarrier && f !== 'salaryDay') return go('me');
    const cur = isCarrier ? (d.carrier || '') : (d.salaryDay || '');
    const html = '<div class="card f"><div class="k" style="padding:14px 0 8px;font-weight:700">' + (isCarrier ? '手機條碼' : '薪水入帳日') + '</div>' +
      '<input id="v" class="tin" ' + (isCarrier ? 'type="text" autocapitalize="characters" maxlength="8" placeholder="/ABC1234"' : 'inputmode="numeric" pattern="[0-9]*" placeholder="例如 5"') +
      ' value="' + esc(cur) + '"><div class="muted counter">' +
      (isCarrier ? '斜線開頭加 7 個字。匯入載具時用它判斷是誰的消費。' : '最早可能入帳的日子（1～28），從這天起每天早上問你薪水入帳了沒。') + '</div></div>' +
      subBar('儲存', 'save', true);
    mount(html);
    const inp = document.getElementById('v'), save = document.getElementById('save');
    inp.oninput = () => {
      if (isCarrier) inp.value = inp.value.toUpperCase(); else inp.value = inp.value.replace(/[^\d]/g, '').slice(0, 2);
      save.disabled = !inp.value || inp.value === String(cur);
    };
    setTimeout(() => inp.focus(), 320);
    document.getElementById('back').onclick = () => go('me');
    save.onclick = async () => {
      save.disabled = true; save.classList.add('busy');
      const ok = await saveMe(f, inp.value, '已儲存', true);
      if (ok) go('me'); else { save.classList.remove('busy'); save.disabled = false; }
    };
  }

  /* ---------- 記帳指令 ---------- */
  function renderHelp() {
    const html = '<div class="card"><div class="sec">在聊天室直接打字</div><p class="muted" style="margin:0 0 6px;font-size:13px">空格可有可無，金額寫在後面就好</p>' +
      HELP.map(h => '<div class="li help"><code>' + esc(h[0]) + '</code><span class="muted">' + esc(h[1]) + '</span></div>').join('') + '</div>' +
      '<div class="card"><div class="sec">記錯了怎麼辦</div><p class="muted" style="margin:0;font-size:14px;line-height:1.7">在「明細」點那一筆就能改；往左滑可以刪除，5 秒內可以復原。也可以按聊天室卡片上的「編輯」。</p></div>' +
      subBar('', '');
    mount(html);
    document.getElementById('back').onclick = () => go('me');
  }

  /* ==========================================================
   * 啟動
   * ========================================================== */
  /**
   * 啟動順序（為了打開就有畫面）：
   *   1. 有快取 → 立刻畫上次的資料
   *   2. LIFF 初始化，取得登入憑證
   *   3. 一次呼叫 boot，同時拿到使用者資料和這個月明細，悄悄更新畫面
   *   4. 背景預先載入分析、存款、我的，切分頁時就不用等
   */
  async function start() {
    if (!window.liff) return showState('請從 LINE 裡打開這個頁面');

    // 聊天室小按鈕用 ?p=頁面代號 打開（明細／分析／存款／我的）
    // LINE 第一次打開時，網址是 ?liff.state=%3Fp%3Dme，要等 liff.init 之後才會變成 ?p=me，
    // 所以兩種都要看，不然會先畫出明細再跳到我的
    // 聊天卡片上的「編輯」用 ?p=edit&id=交易ID 打開，直接進那一筆的編輯頁，返回時回到明細
    const startPage = () => {
      let q = new URLSearchParams(location.search);
      const st = q.get('liff.state');
      if (!q.get('p') && st) q = new URLSearchParams(st.replace(/^[^?]*\?/, ''));
      const p = q.get('p');
      if (p === 'edit' && q.get('id')) { S.formFrom = 'detail'; return 'edit/' + encodeURIComponent(q.get('id')); }
      if (p === 'inc' && q.get('id')) { S.formFrom = 'detail'; return 'inc/' + encodeURIComponent(q.get('id')); }
      if (p === 'bills') return 'me/bills';
      return ['detail', 'analysis', 'savings', 'me'].indexOf(p) >= 0 ? p : null;
    };
    const p = startPage();
    const h1 = location.hash.slice(1);
    S.page = isPage(h1) ? h1 : p || 'detail';

    // 一打開就先畫出這一頁的骨架，不會出現空白或閃一下別頁
    showSkeleton(skelKind(pageHash()));
    {
      // 骨架期間底部分頁也先亮在正確的那一頁；編輯頁先把分頁列收起來
      const h0 = S.page;
      const sub0 = /^(edit|inc|me)\//.test(h0);
      const tab0 = h0.startsWith('me/') ? 'me' : (sub0 ? 'detail' : h0);
      setTab(tab0);
      document.body.classList.toggle('form-mode', /^(edit|inc)\//.test(h0));
    }

    // 底部分頁
    document.querySelectorAll('.tabbar button').forEach(b => b.onclick = () => { go(b.dataset.tab); });

    const cached = loadCache();
    if (cached) {
      document.documentElement.style.setProperty('--accent', S.me.accent);
      window.addEventListener('hashchange', onHashChange);
      route();
    }

    try {
      await liff.init({ liffId: CFG.LIFF_ID });
      if (!liff.isLoggedIn()) { liff.login({ redirectUri: backUrl() }); return; }
      S.ready = true;
      readyDone();
      syncUrl();   // 登入資料用完了，現在才把頁面代號寫進網址
      // 直接打開編輯頁（聊天卡片的「編輯」）：這筆紀錄和選項跟 boot 同時抓，不要排在後面
      const em = S.page.match(/^(edit|inc)\/(.+)$/);
      if (em) {
        const eid = decodeURIComponent(em[2]);
        if (em[1] === 'edit' && !findLocal('tx', eid)) fetchTx(eid).catch(() => {});
        loadOptions().catch(() => {});
      }
      const seq0 = S.patchSeq;
      const b = await api('boot', { ym: S.ym });
      S.me = b.me;
      document.documentElement.style.setProperty('--accent', S.me.accent);   // 套用個人主題色
      // 等 boot 的期間如果已經存檔或刪除過，boot 帶回來的是改之前的內容，不能拿來蓋掉
      if (S.ym === b.month.ym && S.patchSeq === seq0) { S.month = b.month; S.monthStale = false; S.monthCache[S.ym] = S.month; }
    } catch (e) {
      if (!cached) return showState(e.message || String(e));
      return toast(e.message || String(e));
    }

    if (!cached) {
      window.addEventListener('hashchange', onHashChange);
      route();
    } else if ((pageHash() === '#detail') && S.month) {
      const y = SC.scrollTop; drawDetail(); scrollToY(y);
    } else if (formOpen()) {
      syncForm();   // 編輯頁已經畫好了，不重畫，避免把正在打的字洗掉；只核對成最新內容
    } else if (pageHash() === '#savings' || pageHash() === '#me') {
      // 這兩頁打開時已經在等登入、抓到資料會自己更新，再畫一次只會閃一下
    } else if (pageHash() === '#analysis' && !S.anaYear && S.month) {
      const y = SC.scrollTop; drawAnalysis(true); scrollToY(y);   // 只換數字，圖表不重跑動畫
    } else {
      route();   // 停在其他分頁時，讓它用新的登入狀態背景更新
    }

    // 預先載入其他分頁（不擋畫面，失敗就算了）
    const ym = thisMonth();
    api('report', { ym: ym }).then(d => { if (!S.report || S.report.ym === ym) { S.report = d; S.reportStale = false; } }).catch(() => {});
    api('savings').then(d => { S.savings = d; S.savingsFresh = true; }).catch(() => {});
    api('mine').then(d => { S.mine = d; S.mineFresh = true; }).catch(() => {});
    loadOptions().catch(() => {});   // 編輯頁要用的分類、帳戶選項
    prefetchMonth(shiftMonth(ym, -1)); prefetchMonth(shiftMonth(ym, -2));   // 前兩個月
    api('cats').then(d => { S.cats = d; }).catch(() => {});     // 管理分類
    api('accts').then(d => { S.accts = d; }).catch(() => {});   // 管理帳戶
    api('bills').then(d => { S.bills = d; }).catch(() => {});   // 繳費提醒
    api('budgets').then(d => { S.budgets = d; if (pageHash() === '#analysis' && !S.anaYear && S.month) drawAnaBody(true, true); }).catch(() => {});   // 預算
    api('rules').then(d => { S.rules = d; }).catch(() => {});   // 自動分類規則
  }

  start();
})();
