/**
 * ============================================================
 * 家庭記帳｜LINE 內網頁（LIFF）主程式
 * ------------------------------------------------------------
 * 頁面（看網址 # 後面）：
 *   #detail        明細：月份結餘、待對帳提醒、篩選、按日期列出每一筆
 *   #edit/<交易ID>  點一筆支出進來編輯（欄位在原地展開，按「儲存」一次送出）
 *   #inc/<收入ID>   點一筆收入進來編輯（可以跟支出互換）
 *   #analysis      分析：月報（誰付的、比上月）＋分類圓餅圖
 *   #savings       存款：可以撐幾個月、更新餘額、存錢目標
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
  function scrollToY(y) { SC.scrollTop = y; }

  /**
   * 換頁：用 replaceState 改網址，不新增瀏覽紀錄。
   * 新增紀錄的話 LINE 會把上方標題列換成有網址、返回鍵的瀏覽器模式。
   */
  function go(page) {
    history.replaceState(null, '', location.pathname + location.search + '#' + page);
    route();
  }

  /** 全域狀態 */
  const S = {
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
  function showState(msg) { app.innerHTML = '<div class="state">' + esc(msg) + '</div>'; }

  /* ==========================================================
   * 呼叫 Apps Script
   * 用 text/plain 送出，瀏覽器就不會先發跨網域預檢（Apps Script 不支援）
   * ========================================================== */
  async function api(name, params) {
    // LIFF 還沒初始化好（正在顯示快取畫面）時不送請求，等 boot 之後再更新
    if (!S.ready) throw new Error('尚未登入');
    const body = Object.assign({ api: name, idToken: liff.getIDToken() }, params || {});
    const res = await fetch(CFG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    });
    const j = await res.json();
    if (j.ok && PERSIST_APIS.indexOf(name) >= 0) setTimeout(persist, 0);   // 存一份到手機，下次打開先顯示
    if (!j.ok) {
      // 憑證過期：重新登入一次
      if (/過期/.test(j.error || '')) { liff.logout(); liff.login({ redirectUri: location.href }); }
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
  const PERSIST_APIS = ['boot', 'month', 'report', 'savings', 'mine', 'savupdate', 'goalsave', 'goalmove', 'goaldel', 'setme', 'savetx', 'saveinc', 'convert', 'delete', 'delinc', 'undo', 'undoinc', 'split', 'toinst'];
  function persist() {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({
        me: S.me, month: S.month, report: S.report, savings: S.savings, mine: S.mine, at: Date.now()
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
  const ANIM_ON = !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  function mount(html) {
    app.innerHTML = html;
    app.classList.remove('loading');
    const a = S.nextAnim;
    S.nextAnim = null;
    if (!a || !ANIM_ON) return;
    app.classList.remove('in-r', 'in-l', 'in-f');
    void app.offsetWidth;            // 強制重新計算，讓動畫可以重播
    app.classList.add(a);
  }

  /** 數字從舊值滾動到新值（結餘、收入、支出） */
  function countUp(el, from, to) {
    if (!el) return;
    if (!ANIM_ON || from === to || from == null) { el.textContent = money(to); return; }
    const t0 = performance.now(), dur = 450;
    const step = now => {
      const p = Math.min((now - t0) / dur, 1);
      const e = 1 - Math.pow(1 - p, 3);          // easeOutCubic
      el.textContent = money(Math.round(from + (to - from) * e));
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
    const h = location.hash.replace(/^#/, '') || 'detail';
    const isForm = h.startsWith('edit/') || h.startsWith('inc/');
    const prev = S.lastHash || '';
    const prevForm = prev.startsWith('edit/') || prev.startsWith('inc/');
    // 動畫方向：進編輯頁從右邊滑入、回明細從左邊滑入、換分頁淡入
    S.nextAnim = isForm ? 'in-r' : (prevForm ? 'in-l' : (prev && prev !== h ? 'in-f' : null));
    S.lastHash = h;

    const tab = isForm ? 'detail' : h;
    document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    document.body.classList.toggle('form-mode', isForm);   // 編輯頁隱藏底部分頁，改顯示儲存列

    if (h.startsWith('edit/')) { scrollToY(0); return openForm('tx', decodeURIComponent(h.slice(5))); }
    if (h.startsWith('inc/')) { scrollToY(0); return openForm('inc', decodeURIComponent(h.slice(4))); }
    if (h === 'analysis') { scrollToY(0); return renderAnalysis(true); }
    if (h === 'savings') { scrollToY(0); return openCached('savings', 'savings', renderSavings); }
    if (h === 'me') { scrollToY(0); return openCached('me', 'mine', renderMe); }
    return renderDetail(true, prevForm);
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
          if (location.hash === '#' + hash) { const y = SC.scrollTop; render(d); scrollToY(y); } else S[key] = d;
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
  function monthBar(withSearch) {
    const [y, mm] = S.ym.split('-');
    S.pickYear = S.pickYear || Number(y);
    const now = thisMonth();
    let months = '';
    for (let m = 1; m <= 12; m++) {
      const ym = S.pickYear + '-' + String(m).padStart(2, '0');
      months += '<button class="mo' + (ym === S.ym ? ' on' : '') + '" data-ym="' + ym + '"' + (ym > now ? ' disabled' : '') + '>' + m + ' 月</button>';
    }
    return '<div class="card mp">' +
      '<div class="mp-head"><button class="mp-title" id="mpToggle">' + y + ' 年 ' + Number(mm) + ' 月<i class="chev-d"></i></button>' +
      (withSearch ? '<button class="icon-btn" id="srToggle" aria-label="搜尋"><svg viewBox="0 0 24 24" width="20" height="20"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 20l-4-4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>' : '') +
      '</div>' +
      '<div class="acc" id="mpAcc"><div><div class="mp-year"><button data-y="-1" aria-label="前一年">‹</button><b>' + S.pickYear + '</b>' +
      '<button data-y="1" aria-label="下一年"' + (S.pickYear >= Number(now.slice(0, 4)) ? ' disabled' : '') + '>›</button></div>' +
      '<div class="mo-grid">' + months + '</div></div></div>' +
      (withSearch ? '<div class="acc" id="srAcc"><div><div class="sr-box"><input id="srInput" type="search" placeholder="搜尋品項、分類、帳戶" value="' + esc(S.q || '') + '">' +
        '<button class="link" id="srAll">搜尋全部月份</button></div></div></div>' : '') +
      '</div>';
  }

  /** 綁定月份選擇器；onChange 在換月份後呼叫 */
  function bindMonthBar(onChange) {
    const acc = document.getElementById('mpAcc');
    const tg = document.getElementById('mpToggle');
    tg.onclick = () => { acc.classList.toggle('open'); tg.classList.toggle('open'); };
    if (S.mpOpen) { acc.classList.add('open'); tg.classList.add('open'); S.mpOpen = false; }
    app.querySelectorAll('[data-y]').forEach(b => b.onclick = () => {
      if (b.disabled) return;
      S.pickYear += Number(b.dataset.y);
      S.mpOpen = true;                      // 換年份後保持展開
      const card = app.querySelector('.mp');
      const tmp = document.createElement('div');
      tmp.innerHTML = monthBar(!!document.getElementById('srToggle'));
      card.replaceWith(tmp.firstChild);
      bindMonthBar(onChange);
      if (S.bindSearch) S.bindSearch();
    });
    app.querySelectorAll('.mo').forEach(b => b.onclick = () => {
      if (b.disabled) return;
      acc.classList.remove('open'); tg.classList.remove('open');
      if (b.dataset.ym === S.ym) return;
      S.ym = b.dataset.ym;
      setTimeout(onChange, ANIM_ON ? 180 : 0);    // 等收合動畫跑一點再換內容
    });
  }

  /* ==========================================================
   * 明細頁
   * ========================================================== */
  S.monthCache = {};   // 看過的月份暫存，切回來不用再等

  /**
   * useCache：有這個月的資料就直接畫
   * restore：從編輯頁回來時，捲回原本看的位置
   * 資料被改過（S.monthStale）時，先畫舊的，再在背景重抓、悄悄更新
   */
  async function renderDetail(useCache, restore) {
    if (S.month && S.month.ym !== S.ym && S.monthCache[S.ym]) S.month = S.monthCache[S.ym];
    const hasCache = useCache !== false && S.month && S.month.ym === S.ym;
    if (!hasCache) {
      // 已經有畫面時只把列表變淡，不整頁換成「載入中」
      if (app.querySelector('.hero')) app.classList.add('loading'); else showState('載入中…');
      try { S.month = await api('month', { ym: S.ym, who: 'all' }); S.monthStale = false; S.monthCache[S.ym] = S.month; }
      catch (e) { app.classList.remove('loading'); return toast(e.message); }
    }
    drawDetail();
    scrollToY(restore ? (S.detailScroll || 0) : 0);
    if (hasCache && S.monthStale) refreshMonthQuietly();
  }

  /** 背景重抓這個月，抓到後保持捲動位置重畫 */
  function refreshMonthQuietly() {
    const ym = S.ym;
    api('month', { ym: ym, who: 'all' }).then(d => {
      S.monthCache[ym] = d;
      if (S.ym !== ym) return;
      S.month = d; S.monthStale = false;
      if (location.hash === '' || location.hash === '#detail') { const y = SC.scrollTop; drawDetail(true); scrollToY(y); }
    }).catch(() => {});
  }

  /** 依目前篩選算出結餘卡片要顯示的數字 */
  function heroNumbers(who) {
    const m = S.month;
    const passTx = r => who === 'all' || (who === '共同' ? r.owner === '共同' : (r.owner === who || r.recorder === who));
    const expense = m.records.filter(r => r.counted && passTx(r)).reduce((s, r) => s + r.amount, 0);
    const income = m.incomes.filter(i => who === 'all' || i.owner === who).reduce((s, r) => s + r.amount, 0);
    const label = who === 'all' ? '本月結餘' : (who === '共同' ? '共同支出' : who + '的結餘');
    const big = who === '共同' ? expense : income - expense;
    return { expense: expense, income: income, label: label, big: big };
  }

  /** 畫整個明細頁（quiet：背景更新，不跑進場動畫、不重設數字動畫） */
  function drawDetail(quiet) {
    const m = S.month;
    const n = heroNumbers(S.who);
    const filters = ['all'].concat(S.me.users, ['共同']);
    const whoName = f => f === 'all' ? '全部' : f;

    let html = monthBar(true);
    html += '<div class="hero"><div class="row"><div class="label" id="heroLabel">' + esc(n.label) + '</div>' +
      '<button class="who-btn" id="whoBtn">' + esc(whoName(S.who)) + '<i class="chev-d sm"></i></button></div>' +
      '<div class="big num" id="heroBig">' + (n.big < 0 ? '−' : '') + money(Math.abs(n.big)) + '</div>' +
      '<div class="foot"><span>收入 <b class="num" id="heroInc">' + money(n.income) + '</b></span><span>支出 <b class="num" id="heroExp">' + money(n.expense) + '</b></span></div>' +
      '<div class="pop" id="whoPop">' + filters.map(f => {
        const x = heroNumbers(f);
        return '<button class="pop-i' + (f === S.who ? ' on' : '') + '" data-who="' + esc(f) + '"><span>' + esc(whoName(f)) + '</span><span class="num">' +
          (x.big < 0 ? '−' : '') + money(Math.abs(x.big)) + '</span></button>';
      }).join('') + '</div></div>';

    if (m.pendingRecon > 0) {
      html += '<div class="notice"><span>還有 <b>' + m.pendingRecon + '</b> 張發票待對帳</span><span class="muted">在聊天室打「對帳」</span></div>';
    }
    html += '<div id="list"></div>';
    if (quiet) { const keep = S.nextAnim; S.nextAnim = null; mount(html); S.nextAnim = keep; } else mount(html);
    drawList();

    // 數字滾動：跟上次顯示的不一樣才滾
    if (!quiet && S.shown && S.shown.who === S.who) {
      const big = document.getElementById('heroBig');
      if (S.shown.big !== n.big && n.big >= 0 && S.shown.big >= 0) countUp(big, S.shown.big, n.big);
      countUp(document.getElementById('heroInc'), S.shown.income, n.income);
      countUp(document.getElementById('heroExp'), S.shown.expense, n.expense);
    }
    S.shown = { who: S.who, big: n.big, income: n.income, expense: n.expense };

    bindMonthBar(() => renderDetail());
    bindSearch();
    S.bindSearch = bindSearch;

    // 篩選下拉選單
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
      document.getElementById('heroLabel').textContent = nn.label;
      pop.querySelectorAll('.pop-i').forEach(x => x.classList.toggle('on', x.dataset.who === S.who));
      const big = document.getElementById('heroBig');
      if (old.big >= 0 && nn.big >= 0) countUp(big, old.big, nn.big); else big.textContent = (nn.big < 0 ? '−' : '') + money(Math.abs(nn.big));
      countUp(document.getElementById('heroInc'), old.income, nn.income);
      countUp(document.getElementById('heroExp'), old.expense, nn.expense);
      S.shown = { who: S.who, big: nn.big, income: nn.income, expense: nn.expense };
      drawList(true);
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
      else if (S.q || S.searchAll) { S.q = ''; inp.value = ''; S.searchAll = null; drawList(true); }
    };
    inp.oninput = () => { S.q = inp.value.trim(); S.searchAll = null; drawList(true); };
    document.getElementById('srAll').onclick = async () => {
      if (!S.q) return toast('先輸入要找的字');
      const box = document.getElementById('list');
      box.classList.add('dim');
      try { S.searchAll = await api('search', { q: S.q }); drawList(true); }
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
      inner = '<div class="main"><div class="cat inc-c">收入' + (r.account ? '<span class="tag">' + esc(r.account) + '</span>' : '') + dateTxt + '</div>' +
        '<div class="item">' + esc(r.item || '收入') + '</div></div>' +
        '<div class="amt inc num">+' + money(r.amount) + '<span class="chev">›</span></div>';
    } else {
      const tags = (r.source === '載具' ? '<span class="tag">載具</span>' : '') +
        (r.source === '分期' ? '<span class="tag">分期</span>' : '') +
        (!r.counted ? '<span class="tag">不算支出</span>' : '');
      inner = '<div class="main"><div class="cat">' + esc(r.category) + (r.account ? '<span class="tag">' + esc(r.account) + '</span>' : '') + dateTxt + '</div>' +
        '<div class="item">' + esc(r.item || r.category) + tags + '</div></div>' +
        '<div class="amt num' + (r.counted ? '' : ' off') + '">-' + money(r.amount) + '<span class="chev">›</span></div>';
    }
    const hl = S.highlight === r.id ? ' flash' : '';
    return '<div class="swr' + hl + '" data-id="' + esc(r.id) + '" data-kind="' + kind + '">' +
      (canSwipe ? '<button class="sw-del" aria-label="刪除"><svg viewBox="0 0 24 24" width="22" height="22"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg></button>' : '') +
      '<div class="rec' + (canSwipe ? ' can-sw' : '') + '">' + inner + '</div></div>';
  }

  /** 只重畫列表（篩選、搜尋時用，不動上面的卡片和輸入框） */
  function drawList(fade) {
    const box = document.getElementById('list');
    if (!box) return;
    let html = '';
    const q = (S.q || '').toLowerCase();
    const hit = r => !q || [r.item, r.category, r.account].some(s => String(s || '').toLowerCase().indexOf(q) >= 0);

    if (S.searchAll) {
      // 全部月份的搜尋結果
      const all = S.searchAll.records.map(r => ({ r: r, k: 'tx' })).concat(S.searchAll.incomes.map(r => ({ r: r, k: 'inc' })))
        .sort((a, b) => (a.r.date < b.r.date ? 1 : -1));
      html += '<div class="sec-t">全部月份找到 ' + all.length + ' 筆「' + esc(S.searchAll.q) + '」</div>';
      html += all.length ? '<div class="day">' + all.map(x => rowHtml(x.r, x.k, true)).join('') + '</div>' : '<div class="state">找不到</div>';
    } else {
      const m = S.month;
      const pass = r => S.who === 'all' || (S.who === '共同' ? r.owner === '共同' : (r.owner === S.who || r.recorder === S.who));
      const rows = m.records.filter(r => pass(r) && hit(r)).map(r => ({ r: r, k: 'tx' }))
        .concat(m.incomes.filter(i => (S.who === 'all' || i.owner === S.who) && hit(i)).map(i => ({ r: i, k: 'inc' })));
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
    if (fade && ANIM_ON) { box.classList.remove('fade-in'); void box.offsetWidth; box.classList.add('fade-in'); }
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
  }

  function bindRows(box) {
    box.querySelectorAll('.swr').forEach(el => {
      const rec = el.querySelector('.rec');
      const kind = el.dataset.kind, id = el.dataset.id;

      // 點一下：打開的列先收起來，其他情況進編輯頁
      rec.addEventListener('click', () => {
        if (el.classList.contains('open') || swOpenEl) { closeSwipe(swOpenEl); return; }
        S.detailScroll = SC.scrollTop;
        go((kind === 'inc' ? 'inc/' : 'edit/') + encodeURIComponent(id));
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
      if (location.hash === '' || location.hash === '#detail') { const y = SC.scrollTop; drawDetail(); scrollToY(y); }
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

  async function loadOptions() {
    // 同時被呼叫多次時共用同一個請求
    if (!S.optionsP) S.optionsP = api('options').then(d => (S.options = d)).catch(e => { S.optionsP = null; throw e; });
    return S.optionsP;
  }

  async function openForm(kind, id) {
    let r = S.month && (kind === 'inc' ? S.month.incomes : S.month.records).find(x => x.id === id);
    if (!r && S.searchAll) r = (kind === 'inc' ? S.searchAll.incomes : S.searchAll.records).find(x => x.id === id);
    if (!r) {
      if (kind === 'inc') return go('detail');
      showState('載入中…');
      try { r = await api('tx', { id: id }); } catch (e) { return showState(e.message); }
    }
    if (!S.options) {
      if (!S.optionsP) showState('載入中…');
      try { await loadOptions(); } catch (e) { return showState(e.message); }
    }
    E.kind = kind;
    E.orig = r;
    // 草稿：type 是目前選的屬性（支出 tx／收入 inc），可以切換
    E.d = { type: kind, amount: r.amount, date: r.date, item: r.item || '', category: r.category || '其他',
      account: r.account || '', owner: r.owner || S.me.name };
    E.lock = !r.editable ? '這筆是 ' + (r.recorder || '另一半') + ' 記的，只能看不能改'
      : (kind === 'tx' && r.source === '分期' ? '分期款請在聊天室按「修正」改整個分期' : '');
    E.canEdit = !E.lock;
    E.calYm = r.date.slice(0, 7);
    drawForm();
  }

  /** 日期文字：2026 年 12 月 20 日（日） */
  function longDate(iso) {
    const d = new Date(iso + 'T00:00:00');
    return d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日（' + '日一二三四五六'[d.getDay()] + '）';
  }

  function optGrid(list, cur, attr) {
    return '<div class="opts">' + list.map(o =>
      '<button class="opt' + (o === cur ? ' on' : '') + '" data-' + attr + '="' + esc(o) + '">' + esc(o) + '</button>').join('') + '</div>';
  }

  function accountOpts() {
    const o = S.options;
    const owners = Object.keys(o.accounts).sort((a, b) => (a === o.me ? -1 : b === o.me ? 1 : 0));
    return owners.map(k => '<div class="group">' + esc(k) + ' 的帳戶</div>' + optGrid(o.accounts[k], E.d.account, 'acct')).join('');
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
      '<input id="item" class="tin" type="text" maxlength="50" value="' + esc(d.item) + '" placeholder="例如 午餐"' + dis + '></div>';

    // 帳戶＋歸屬
    h += '<div class="card f">' +
      '<button class="frow" data-acc="acct"' + dis + '><span class="k">帳戶</span><span class="v" id="v-acct">' + esc(d.account || '未填') + '</span><i class="chev-d"></i></button>' +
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
    b.disabled = !dirty || !(Number(E.d.amount) > 0);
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
    document.getElementById('back').onclick = () => { go('detail'); };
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
      document.getElementById(label).textContent = d[key];
      setTimeout(() => toggleAcc(null), ANIM_ON ? 120 : 0);
      updateSaveBtn();
    });
    pick('cat', 'category', 'v-cat');
    pick('acct', 'account', 'v-acct');
    function bindOwnerOpts() { pick('owner', 'owner', 'v-owner'); }
    bindOwnerOpts();

    const amt = document.getElementById('amt');
    // 金額欄寬度跟著數字長度，正負號才會貼在數字旁邊
    const fit = () => { amt.style.width = (Math.max(amt.value.length, 1) * 0.62 + 0.4) + 'em'; };
    fit();
    amt.onfocus = () => { toggleAcc(null); setTimeout(() => amt.select(), 0); };
    amt.oninput = () => { amt.value = amt.value.replace(/[^\d]/g, ''); d.amount = Number(amt.value) || 0; fit(); updateSaveBtn(); };
    const item = document.getElementById('item');
    item.onfocus = () => toggleAcc(null);
    item.oninput = () => { d.item = item.value.trim(); updateSaveBtn(); };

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
    const go = ym => { E.calYm = ym; drawCal(); };
    box.querySelectorAll('[data-cm]').forEach(b => b.onclick = () => go(shiftMonth(E.calYm, Number(b.dataset.cm))));
    box.querySelector('#calY').onchange = e => go(e.target.value + '-' + String(m).padStart(2, '0'));
    box.querySelector('#calM').onchange = e => go(y + '-' + String(e.target.value).padStart(2, '0'));
    box.querySelectorAll('[data-day]').forEach(b => b.onclick = () => {
      if (!E.canEdit) return;
      E.d.date = b.dataset.day;
      box.querySelectorAll('.dd').forEach(x => x.classList.toggle('on', x === b));
      document.getElementById('v-date').textContent = longDate(E.d.date);
      setTimeout(() => toggleAcc(null), ANIM_ON ? 160 : 0);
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
      go('detail');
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
      go('detail');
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
      '<input id="item2" type="text" maxlength="50" placeholder="拆出的品項，例如 衛生紙">' +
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
        go('detail');
      } catch (e) { toast(e.message); }
    };
  }


  /* ==========================================================
   * 分析頁（＝聊天室的「本月」月報＋分類圓餅圖）
   * ========================================================== */
  const PIE_COLORS = ['#a9bdb1', '#d9bcb8', '#d9f55b', '#c9b79c', '#9fb3c8', '#e3c58f', '#cfcfcf'];
  S.anaMode = 'out';   // out：支出／in：收入

  /** 依金額畫 SVG 圓環；list = [{name, amt}] */
  function donut(list, total, label) {
    const R = 70, C = 2 * Math.PI * R;
    let offset = 0;
    const arcs = list.map((x, i) => {
      const len = total ? x.amt / total * C : 0;
      const seg = '<circle r="' + R + '" cx="100" cy="100" fill="none" stroke="' + PIE_COLORS[i % PIE_COLORS.length] +
        '" stroke-width="34" stroke-dasharray="' + Math.max(len - 2, 0) + ' ' + C + '" stroke-dashoffset="' + (-offset) + '" transform="rotate(-90 100 100)"/>';
      offset += len;
      return seg;
    }).join('');
    return '<svg class="donut" width="200" height="200" viewBox="0 0 200 200">' + arcs +
      '<text x="100" y="88" text-anchor="middle" font-size="12" fill="#6b6b6b">' + label + '</text>' +
      '<text x="100" y="114" text-anchor="middle" font-size="24" font-weight="700" fill="#141414">' + money(total) + '</text></svg>';
  }

  /** 超過 7 類的併成「其餘」 */
  function topN(list) {
    if (list.length <= 7) return list;
    const rest = list.slice(6).reduce((s, x) => s + x.amt, 0);
    return list.slice(0, 6).concat([{ name: '其餘', amt: rest }]);
  }

  async function renderAnalysis(useCache) {
    const hasCache = useCache && S.report && S.report.ym === S.ym;
    if (!hasCache) {
      if (app.querySelector('.hero')) app.classList.add('loading'); else showState('載入中…');
      try { S.report = await api('report', { ym: S.ym }); S.reportStale = false; }
      catch (e) { return showState(e.message); }
    }
    drawAnalysis();
    if (hasCache && S.reportStale) {
      const ym = S.ym;
      api('report', { ym: ym }).then(d => {
        S.report = d; S.reportStale = false;
        if (location.hash === '#analysis' && S.ym === ym) { const y = SC.scrollTop; drawAnalysis(); scrollToY(y); }
      }).catch(() => {});
    }
  }

  function drawAnalysis() {
    const r = S.report;
    const out = S.anaMode === 'out';
    const later = r.isNow ? '，月底前還會變動' : '';

    let html = monthBar();

    // 月報摘要：收入、支出、結餘、存下幾 %、比上個月
    html += '<div class="hero"><div class="label">' + (r.isNow ? '到 ' + r.today.slice(5).replace('-', '/') + ' 為止' : '整個月') + '</div>' +
      '<div class="big num">' + (r.balance < 0 ? '−' : '') + money(Math.abs(r.balance)) + '</div>' +
      '<div class="foot"><span>收入 <b class="num">' + money(r.income) + '</b></span><span>支出 <b class="num">' + money(r.expense) + '</b></span></div></div>';

    const notes = [];
    notes.push('共 ' + r.count + ' 筆支出');
    if (r.income > 0 && r.balance > 0) notes.push('存下收入的 ' + Math.round(r.balance / r.income * 100) + '%' + later);
    if (r.prevExpense > 0) {
      const d = r.expense - r.prevExpense;
      notes.push('支出比上個月' + (d >= 0 ? '多 ' : '少 ') + money(Math.abs(d)) + '（' + Math.round(Math.abs(d) / r.prevExpense * 100) + '%）' + later);
    }
    if (r.excluded) notes.push(r.excluded.names + '用載具 ' + r.excluded.count + ' 筆 ' + money(r.excluded.amount) + '，不算在支出內');
    html += '<div class="card">' + notes.map(n => '<div class="muted" style="padding:3px 0">' + esc(n) + '</div>').join('') + '</div>';

    // 誰付的
    if (r.bySource.length) {
      html += '<div class="card legend"><div class="sec">誰付的</div>' + r.bySource.map(x =>
        '<div class="li two"><span>' + esc(x.name) + '</span><b class="num">' + money(x.amt) + '</b></div>').join('') + '</div>';
    }

    // 分類圓餅圖
    const list = topN(out ? r.byCat : r.byIncome);
    const total = list.reduce((s, x) => s + x.amt, 0);
    html += '<div class="card"><div class="seg"><button data-mode="out" class="' + (out ? 'on' : '') + '">支出</button>' +
      '<button data-mode="in" class="' + (out ? '' : 'on') + '">收入</button></div>';
    if (!total) {
      html += '<div class="state" style="padding:30px">這個月沒有' + (out ? '支出' : '收入') + '</div></div>';
    } else {
      html += donut(list, total, '總' + (out ? '支出' : '收入')) + '</div>';
      html += '<div class="card legend">' + list.map((x, i) =>
        '<div class="li"><span class="dot" style="background:' + PIE_COLORS[i % PIE_COLORS.length] + '"></span>' +
        '<span>' + esc(x.name) + '</span><span class="pct">' + Math.round(x.amt / total * 100) + '%</span>' +
        '<b class="num">' + money(x.amt) + '</b></div>').join('') + '</div>';
    }
    mount(html);
    bindMonthBar(renderAnalysis);
    app.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { S.anaMode = b.dataset.mode; drawAnalysis(); });
  }

  /* ==========================================================
   * 存款頁
   * ========================================================== */
  async function renderSavings(data) {
    if (!data) {
      showState('載入中…');
      try { data = await api('savings'); S.savingsFresh = true; } catch (e) { return showState(e.message); }
    }
    const d = S.savings = data;
    const m = d.runway;
    const pct = Math.min(m == null ? 0 : m / 12, 1) * 100;   // 進度條以 12 個月為滿

    let html = '<div class="hero"><div class="label">萬一沒有收入，可以撐</div>' +
      '<div class="big num">' + (m == null ? '—' : m) + '<small style="font-size:18px;margin-left:6px">個月</small>' +
      '<span class="lv">' + esc(d.level) + '</span></div>' +
      '<div class="bar"><i style="width:' + pct + '%"></i><em style="left:25%"></em><em style="left:50%"></em></div>' +
      '<div class="foot" style="font-size:12px"><span>3 個月</span><span>6 個月</span><span>12</span></div>' +
      '<div style="font-size:12px;margin-top:8px">' + (d.hasData ? '存款 ÷ 近 3 個月平均支出 ' + money(d.avg) + '（' + d.updated.slice(5).replace('-', '/') + ' 更新）' : '還沒輸入過存款餘額，按下面「更新餘額」') + '</div></div>';

    html += '<div class="card legend">' +
      '<div class="li two"><span>儲蓄帳戶合計</span><b class="num">' + money(d.total) + '</b></div>' +
      (d.prevTotal != null ? '<div class="li two"><span>比上個月</span><b class="num">' + (d.total >= d.prevTotal ? '+' : '−') + money(Math.abs(d.total - d.prevTotal)) + '</b></div>' : '') +
      '<div class="li two"><span>還在繳的分期</span><b class="num">' + money(d.instRemain) + '</b></div></div>';

    // 存錢目標
    html += '<div class="card"><div class="row"><div class="sec" style="margin:0">存錢目標</div><span class="muted" style="font-size:12px">依順序分配</span></div>';
    if (!d.goals.length) html += '<div class="muted" style="padding:10px 0">還沒有目標</div>';
    d.goals.forEach((g, i) => {
      const done = g.target > 0 && g.got >= g.target;
      html += '<button class="goal" data-goal="' + i + '"><div class="row"><b>' + esc(g.name) + (done ? ' ✓' : '') + '</b>' +
        '<span class="num" style="font-size:14px">' + money(g.got) + ' / ' + money(g.target) + '</span></div>' +
        '<div class="bar thin"><i style="width:' + (g.target ? Math.min(g.got / g.target, 1) * 100 : 0) + '%"></i></div>' +
        (g.months ? '<div class="muted" style="font-size:12px">' + g.months + ' 個月支出</div>' : '') + '</button>';
    });
    html += '</div>';

    html += '<div class="btns"><button class="btn dark" id="upd">更新餘額</button>' +
      '<button class="btn" id="addgoal"' + (d.goals.length >= d.maxGoals ? ' disabled style="opacity:.4"' : '') + '>新增目標</button></div>' +
      '<div class="muted" style="text-align:center;font-size:12px">每月 ' + d.remindDay + ' 號提醒' + esc(d.updater) + '更新</div>';

    mount(html);
    document.getElementById('upd').onclick = savUpdateSheet;
    const ag = document.getElementById('addgoal');
    ag.onclick = () => { if (!ag.disabled) goalSheet(null); };
    app.querySelectorAll('[data-goal]').forEach(b => b.onclick = () => goalSheet(d.goals[Number(b.dataset.goal)], Number(b.dataset.goal)));
  }

  /** 更新餘額：每個儲蓄帳戶一個輸入框，空白的不動 */
  function savUpdateSheet() {
    const d = S.savings;
    if (!d.accounts.length) return toast('請先在帳戶表新增類型是「儲蓄」的帳戶');
    const sh = openSheet('<h3>更新存款餘額</h3><p class="muted">沒變的帳戶留空白就好。</p>' +
      d.accounts.map((a, i) => '<div class="group">' + esc(a.name) + (a.balance != null ? '（上次 ' + money(a.balance) + '）' : '') + '</div>' +
        '<input data-acc="' + i + '" inputmode="numeric" pattern="[0-9]*" placeholder="新的餘額">').join('') +
      '<button class="btn dark" id="ok">儲存</button>');
    sh.querySelector('input').focus();
    sh.querySelector('#ok').onclick = async () => {
      const balances = {};
      sh.querySelectorAll('[data-acc]').forEach(inp => { balances[d.accounts[Number(inp.dataset.acc)].name] = inp.value; });
      sh.close();
      try { const r = await api('savupdate', { balances: balances }); S.reportStale = true; toast('存款已更新'); renderSavings(r); }
      catch (e) { toast(e.message); }
    };
  }

  /** 新增或修改目標；g 為 null 表示新增 */
  function goalSheet(g, idx) {
    const d = S.savings;
    const byMonths = g ? g.months > 0 : false;
    let inner = '<h3>' + (g ? '修改目標' : '新增目標') + '</h3>' +
      '<input id="gname" type="text" maxlength="20" placeholder="名稱，例如 寶寶基金" value="' + esc(g ? g.name : '') + '">' +
      '<div class="seg" id="gtype"><button data-t="amt" class="' + (byMonths ? '' : 'on') + '">固定金額</button><button data-t="mon" class="' + (byMonths ? 'on' : '') + '">幾個月支出</button></div>' +
      '<input id="gval" inputmode="numeric" pattern="[0-9]*" placeholder="' + (byMonths ? '月數，例如 6' : '金額，例如 100000') + '" value="' + (g ? (byMonths ? g.months : g.target) : '') + '">' +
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
    const run = async (name, params, msg) => {
      sh.close();
      try { renderSavings(await api(name, params)); toast(msg); } catch (e) { toast(e.message); }
    };
    sh.querySelector('#ok').onclick = () => {
      const v = sh.querySelector('#gval').value;
      run('goalsave', { row: g ? g.row : '', name: sh.querySelector('#gname').value,
        amount: type === 'amt' ? v : '', months: type === 'mon' ? v : '' }, '目標已儲存');
    };
    if (g) {
      const up = sh.querySelector('#up'), down = sh.querySelector('#down');
      up.onclick = () => { if (!up.disabled) run('goalmove', { row: g.row, dir: 'up' }, '已往上移'); };
      down.onclick = () => { if (!down.disabled) run('goalmove', { row: g.row, dir: 'down' }, '已往下移'); };
      sh.querySelector('#del').onclick = () => run('goaldel', { row: g.row }, '目標已刪除');
    }
  }

  /* ==========================================================
   * 我的：本週打勾、個人設定、怎麼記帳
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

  async function renderMe(data) {
    if (!data) {
      showState('載入中…');
      try { data = await api('mine'); S.mineFresh = true; } catch (e) { return showState(e.message); }
    }
    const d = S.mine = data;
    const wk = '一二三四五六日';

    let html = '<div class="card row" style="justify-content:flex-start"><span class="avatar">' + esc(d.name.slice(0, 1)) + '</span>' +
      '<div><b style="font-size:17px">' + esc(d.name) + '</b><div class="muted" style="font-size:12px">' + esc(d.theme) + '・' + esc(d.remind) + '提醒</div></div></div>';

    // 本週記帳：兩個人一週七天打勾
    html += '<div class="card"><div class="row"><div class="sec" style="margin:0">這週記帳</div><span class="muted" style="font-size:12px">記帳或按「今天沒花錢」都算</span></div>';
    d.week.forEach(u => {
      html += '<div class="week"><span class="wn">' + esc(u.name) + '</span>' + u.days.map((x, i) =>
        '<span class="wd"><small>' + wk[i] + '</small><i class="' + (x.done ? 'ok' : (x.future ? 'fu' : '')) + '">' + (x.done ? '✓' : '') + '</i></span>').join('') + '</div>';
    });
    html += '</div>';

    // 我的設定
    html += '<div class="card"><div class="sec">我的設定</div>' +
      '<div class="field ro"><span>主題色</span><span class="sw">' + THEMES.map(t =>
        '<button class="swatch' + (d.theme === t[0] ? ' on' : '') + '" data-theme="' + t[0] + '" style="background:' + t[1] + '" aria-label="' + t[0] + '"></button>').join('') + '</span></div>' +
      '<div class="field ro"><span>提醒</span><span class="mini">' + ['每日', '每週', '關'].map(t =>
        '<button class="' + (d.remind === t ? 'on' : '') + '" data-remind="' + t + '">' + t + '</button>').join('') + '</span></div>' +
      '<button class="field" data-set="carrier"><span>手機條碼</span><span>' + esc(d.carrier || '還沒設定') + '<span class="chev">›</span></span></button>' +
      '<button class="field" data-set="salaryDay"><span>薪水入帳日</span><span>' + (d.salaryDay ? d.salaryDay + ' 號' : '還沒設定') + '<span class="chev">›</span></span></button></div>';

    // 怎麼記帳
    html += '<div class="card"><div class="sec">怎麼記帳</div><p class="muted" style="margin:0 0 6px;font-size:13px">在聊天室直接打字，空格可有可無</p>' +
      HELP.map(h => '<div class="li help"><code>' + esc(h[0]) + '</code><span class="muted">' + esc(h[1]) + '</span></div>').join('') +
      '<p class="muted" style="margin:10px 0 0;font-size:13px">記錯了：在「明細」點那一筆就能改，或按聊天室卡片上的「編輯」。</p></div>';

    html += '<div class="muted" style="text-align:center;font-size:12px;padding:4px 0 10px">帳戶、分類、爸媽的消費請在試算表修改</div>';
    mount(html);

    const save = async (field, value, msg) => {
      try {
        const r = await api('setme', { field: field, value: value });
        if (r.accent) document.documentElement.style.setProperty('--accent', r.accent);
        toast(msg); renderMe(r);
      } catch (e) { toast(e.message); }
    };
    app.querySelectorAll('[data-theme]').forEach(b => b.onclick = () => { if (b.dataset.theme !== d.theme) save('theme', b.dataset.theme, '主題色已換成' + b.dataset.theme); });
    app.querySelectorAll('[data-remind]').forEach(b => b.onclick = () => { if (b.dataset.remind !== d.remind) save('remind', b.dataset.remind, '提醒改成' + b.dataset.remind); });
    app.querySelectorAll('[data-set]').forEach(b => b.onclick = () => {
      const f = b.dataset.set;
      const isCarrier = f === 'carrier';
      const sh = openSheet('<h3>' + (isCarrier ? '手機條碼' : '薪水入帳日') + '</h3>' +
        '<p class="muted">' + (isCarrier ? '斜線開頭加 7 個字，例如 /ABC1234。匯入載具時用它判斷是誰的消費。' : '最早可能入帳的日子，從這天起每天早上問你薪水入帳了沒。') + '</p>' +
        '<input id="v" ' + (isCarrier ? 'type="text" autocapitalize="characters" maxlength="8"' : 'inputmode="numeric" pattern="[0-9]*"') +
        ' value="' + esc(isCarrier ? d.carrier : (d.salaryDay || '')) + '"><button class="btn dark" id="ok">儲存</button>');
      sh.querySelector('#v').focus();
      sh.querySelector('#ok').onclick = () => { const v = sh.querySelector('#v').value; sh.close(); save(f, v, '已儲存'); };
    });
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
    const p = new URLSearchParams(location.search).get('p');
    if (p && !location.hash) history.replaceState(null, '', location.pathname + location.search + '#' + p);

    // 底部分頁
    document.querySelectorAll('.tabbar button').forEach(b => b.onclick = () => { go(b.dataset.tab); });

    const cached = loadCache();
    if (cached) {
      document.documentElement.style.setProperty('--accent', S.me.accent);
      window.addEventListener('hashchange', route);
      route();
    }

    try {
      await liff.init({ liffId: CFG.LIFF_ID });
      if (!liff.isLoggedIn()) { liff.login({ redirectUri: location.href }); return; }
      S.ready = true;
      const b = await api('boot', { ym: S.ym });
      S.me = b.me;
      document.documentElement.style.setProperty('--accent', S.me.accent);   // 套用個人主題色
      if (S.ym === b.month.ym) { S.month = b.month; S.monthStale = false; }
    } catch (e) {
      if (!cached) return showState(e.message || String(e));
      return toast(e.message || String(e));
    }

    if (!cached) {
      window.addEventListener('hashchange', route);
      route();
    } else if ((location.hash === '' || location.hash === '#detail') && S.month) {
      const y = SC.scrollTop; drawDetail(); scrollToY(y);
    } else {
      route();   // 停在其他分頁時，讓它用新的登入狀態背景更新
    }

    // 預先載入其他分頁（不擋畫面，失敗就算了）
    const ym = thisMonth();
    api('report', { ym: ym }).then(d => { if (!S.report || S.report.ym === ym) { S.report = d; S.reportStale = false; } }).catch(() => {});
    api('savings').then(d => { S.savings = d; S.savingsFresh = true; }).catch(() => {});
    api('mine').then(d => { S.mine = d; S.mineFresh = true; }).catch(() => {});
    loadOptions().catch(() => {});   // 編輯頁要用的分類、帳戶選項
  }

  start();
})();
