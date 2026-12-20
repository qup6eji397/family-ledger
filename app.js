/**
 * ============================================================
 * 家庭記帳｜LINE 內網頁（LIFF）主程式
 * ------------------------------------------------------------
 * 頁面（看網址 # 後面）：
 *   #detail        明細：月份結餘、待對帳提醒、篩選、按日期列出每一筆
 *   #edit/<交易ID>  點一筆進來編輯：改欄位、拆帳、改成分期、刪除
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
  /** 底部提示訊息 */
  function toast(msg) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2200);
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
  const PERSIST_APIS = ['boot', 'month', 'report', 'savings', 'mine', 'savupdate', 'goalsave', 'goalmove', 'goaldel', 'setme', 'update', 'delete', 'split', 'toinst'];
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
   * 頁面路由
   * ========================================================== */
  function route() {
    const h = location.hash.replace(/^#/, '');
    // 底部分頁亮起目前這頁（編輯頁屬於明細）
    const tab = h.startsWith('edit/') ? 'detail' : (h || 'detail');
    document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    if (h.startsWith('edit/')) { window.scrollTo(0, 0); return renderEdit(decodeURIComponent(h.slice(5))); }
    if (h === 'analysis') { window.scrollTo(0, 0); return renderAnalysis(true); }
    if (h === 'savings') { window.scrollTo(0, 0); return openCached('savings', 'savings', renderSavings); }
    if (h === 'me') { window.scrollTo(0, 0); return openCached('me', 'mine', renderMe); }
    return renderDetail(true, true);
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
          if (location.hash === '#' + hash) { const y = window.scrollY; render(d); window.scrollTo(0, y); } else S[key] = d;
        }).catch(() => {});
      }
    } else {
      render();
    }
  }

  /* ==========================================================
   * 明細頁
   * ========================================================== */
  /**
   * useCache：有這個月的資料就直接畫，不顯示「載入中」
   * restore：從編輯頁回來時，捲回原本看的位置
   * 資料被改過（S.monthStale）時，先畫舊的，再在背景重抓、悄悄更新畫面
   */
  async function renderDetail(useCache, restore) {
    const hasCache = useCache && S.month && S.month.ym === S.ym;
    if (!hasCache) {
      showState('載入中…');
      try { S.month = await api('month', { ym: S.ym, who: 'all' }); S.monthStale = false; }
      catch (e) { return showState(e.message); }
    }
    drawDetail();
    window.scrollTo(0, restore ? (S.detailScroll || 0) : 0);
    if (hasCache && S.monthStale) {
      const ym = S.ym;
      api('month', { ym: ym, who: 'all' }).then(d => {
        S.month = d; S.monthStale = false;
        // 使用者還停在明細、同一個月份才重畫，並保持捲動位置
        if ((location.hash === '' || location.hash === '#detail') && S.ym === ym) {
          const y = window.scrollY; drawDetail(); window.scrollTo(0, y);
        }
      }).catch(() => {});
    }
  }

  /** 用 S.month 畫明細頁 */
  function drawDetail() {
    const m = S.month;

    // 篩選：全部、每位使用者、共同
    const filters = ['all'].concat(S.me.users, ['共同']);
    const pass = r => S.who === 'all' ||
      (S.who === '共同' ? r.owner === '共同' : (r.owner === S.who || r.recorder === S.who));

    // 收入也放進當天的列表（綠色、不能在這裡編輯）
    const rows = m.records.filter(pass).map(r => Object.assign({ kind: 'tx' }, r))
      .concat(m.incomes.filter(i => S.who === 'all' || i.owner === S.who).map(i => Object.assign({ kind: 'inc' }, i)));

    // 依日期分組，新的在上面
    const days = {};
    rows.forEach(r => { (days[r.date] = days[r.date] || []).push(r); });
    const dates = Object.keys(days).sort().reverse();

    let html = monthBar();

    html += '<div class="hero"><div class="label">本月結餘</div>' +
      '<div class="big num">' + money(m.balance) + '</div>' +
      '<div class="foot"><span>收入 <b class="num">' + money(m.income) + '</b></span><span>支出 <b class="num">' + money(m.expense) + '</b></span></div></div>';

    if (m.pendingRecon > 0) {
      html += '<div class="notice"><span>還有 <b>' + m.pendingRecon + '</b> 張發票待對帳</span><span class="muted">在聊天室打「對帳」</span></div>';
    }

    html += '<div class="chips">' + filters.map(f =>
      '<button class="chip' + (S.who === f ? ' on' : '') + '" data-who="' + esc(f) + '">' + (f === 'all' ? '全部' : esc(f)) + '</button>').join('') + '</div>';

    if (!dates.length) html += '<div class="state">這個月還沒有紀錄</div>';

    dates.forEach(d => {
      const list = days[d];
      const dayOut = list.filter(r => r.kind === 'tx' && r.counted).reduce((s, r) => s + r.amount, 0);
      html += '<div class="day"><div class="day-head"><span>' + dayLabel(d) + '</span><span class="num">' + (dayOut ? '-' + money(dayOut) : '') + '</span></div>';
      list.forEach(r => {
        if (r.kind === 'inc') {
          // 收入和支出同樣格式：上面是「收入」＋帳戶小標籤，下面是品項；右邊保留箭頭的位置讓金額對齊
          html += '<div class="rec"><div class="main"><div class="cat">收入' + (r.account ? '<span class="tag">' + esc(r.account) + '</span>' : '') + '</div>' +
            '<div class="item">' + esc(r.item || '收入') + '</div></div>' +
            '<div class="amt inc num">+' + money(r.amount) + '<span class="chev" style="visibility:hidden">›</span></div></div>';
          return;
        }
        const tags = (r.source === '載具' ? '<span class="tag">載具</span>' : '') +
          (r.source === '分期' ? '<span class="tag">分期</span>' : '') +
          (!r.counted ? '<span class="tag">不算支出</span>' : '');
        html += '<button class="rec" data-id="' + esc(r.id) + '"><div class="main">' +
          '<div class="cat">' + esc(r.category) + (r.account ? '<span class="tag">' + esc(r.account) + '</span>' : '') + '</div>' +
          '<div class="item">' + esc(r.item || r.category) + tags + '</div></div>' +
          '<div class="amt num' + (r.counted ? '' : ' off') + '">-' + money(r.amount) + '<span class="chev">›</span></div></button>';
      });
      html += '</div>';
    });

    app.innerHTML = html;

    // 事件：切月份、篩選、點一筆
    bindMonthBar(renderDetail);
    app.querySelectorAll('[data-who]').forEach(b => b.onclick = () => { S.who = b.dataset.who; const y = window.scrollY; drawDetail(); window.scrollTo(0, y); });
    app.querySelectorAll('.rec[data-id]').forEach(b => b.onclick = () => {
      S.detailScroll = window.scrollY;   // 記住位置，回來時捲回這裡
      location.hash = 'edit/' + encodeURIComponent(b.dataset.id);
    });
  }

  /* ==========================================================
   * 月份列（明細、分析共用）
   * ========================================================== */
  function monthBar() {
    const [y, mm] = S.ym.split('-');
    return '<div class="card month-bar"><div class="arrows"><button data-m="-1" aria-label="上個月">‹</button></div>' +
      '<h1>' + y + ' 年 ' + Number(mm) + ' 月</h1>' +
      '<div class="arrows"><button data-m="1" aria-label="下個月"' + (S.ym >= thisMonth() ? ' disabled style="opacity:.3"' : '') + '>›</button></div></div>';
  }
  function bindMonthBar(render) {
    app.querySelectorAll('[data-m]').forEach(b => b.onclick = () => {
      if (b.disabled) return;
      S.ym = shiftMonth(S.ym, Number(b.dataset.m));
      render();
    });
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
      showState('載入中…');
      try { S.report = await api('report', { ym: S.ym }); S.reportStale = false; }
      catch (e) { return showState(e.message); }
    }
    drawAnalysis();
    if (hasCache && S.reportStale) {
      const ym = S.ym;
      api('report', { ym: ym }).then(d => {
        S.report = d; S.reportStale = false;
        if (location.hash === '#analysis' && S.ym === ym) { const y = window.scrollY; drawAnalysis(); window.scrollTo(0, y); }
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
    app.innerHTML = html;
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

    app.innerHTML = html;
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
    app.innerHTML = html;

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
   * 編輯頁
   * ========================================================== */
  /**
   * 編輯頁：明細裡已經有這筆就直接畫，不再呼叫 API；
   * t 有給（剛存檔回來的最新資料）就用 t。選項在背景先載入。
   */
  async function renderEdit(id, t) {
    t = t || (S.month && S.month.records.find(r => r.id === id));
    if (!t) {
      showState('載入中…');
      try { t = await api('tx', { id: id }); } catch (e) { return showState(e.message); }
    }
    loadOptions().catch(() => {});

    // 能不能改：只能改自己記的、分期款要到聊天室改整個分期
    const lockReason = !t.editable ? '這筆是 ' + t.recorder + ' 記的，只能看不能改'
      : (t.source === '分期' ? '分期款請在聊天室按「修正」改整個分期' : '');
    const canEdit = !lockReason;

    const field = (key, label, value) =>
      '<button class="field' + (canEdit ? '' : ' ro') + '" data-f="' + key + '"><span class="k">' + label + '</span>' +
      '<span>' + esc(value) + (canEdit ? '<span class="chev">›</span>' : '') + '</span></button>';

    let html = '<button class="back" id="back">‹ 回明細</button>';
    html += '<div class="card">' +
      '<div class="row"><b>' + esc(t.category) + '</b>' + (t.account ? '<span class="badge">' + esc(t.account) + '</span>' : '') + '</div>' +
      '<button class="amount-big num' + (canEdit ? '' : ' ro') + '" data-f="金額" style="padding:0">' + money(t.amount) + '<small>元</small></button>' +
      field('品項', '品項', t.item || '（空白）') +
      field('日期', '日期', dayLabel(t.date)) +
      field('分類', '分類', t.category) +
      field('帳戶', '帳戶', t.account || '（未填）') +
      field('歸屬', '歸屬', t.owner) +
      '<div class="field ro"><span class="k">記錄者</span><span>' + esc(t.recorder) + '</span></div>' +
      (t.invoice ? '<div class="field ro"><span class="k">發票</span><span class="muted">' + esc(t.invoice) + '</span></div>' : '') +
      '</div>';

    if (canEdit) {
      html += '<div class="btns"><button class="btn" id="split">拆帳</button><button class="btn" id="toinst">改成分期</button></div>' +
        '<button class="btn danger" id="del">刪除這筆</button>';
    } else {
      html += '<div class="state" style="padding:16px">' + esc(lockReason) + '</div>';
    }
    app.innerHTML = html;

    document.getElementById('back').onclick = () => { history.length > 1 ? history.back() : (location.hash = 'detail'); };
    if (!canEdit) return;

    app.querySelectorAll('[data-f]').forEach(b => b.onclick = () => editField(t, b.dataset.f));
    document.getElementById('split').onclick = () => splitSheet(t);
    document.getElementById('toinst').onclick = () => instSheet(t);
    document.getElementById('del').onclick = () => deleteSheet(t);
  }

  /** 編輯選項只載入一次 */
  async function loadOptions() {
    // 同時被呼叫多次時共用同一個請求
    if (!S.optionsP) S.optionsP = api('options').then(d => (S.options = d)).catch(e => { S.optionsP = null; throw e; });
    return S.optionsP;
  }

  /**
   * 改完資料後直接更新手上的明細（不整頁重抓），
   * 並標記明細、分析之後要在背景悄悄同步一次。
   */
  function patchMonth(id, newT) {
    S.reportStale = true;
    S.monthStale = true;
    if (!S.month) return;
    const i = S.month.records.findIndex(r => r.id === id);
    if (i < 0) return;
    const old = S.month.records[i];
    const before = old.counted ? old.amount : 0;
    const after = newT && newT.counted ? newT.amount : 0;
    if (newT) S.month.records[i] = newT; else S.month.records.splice(i, 1);
    S.month.expense += after - before;
    S.month.balance = S.month.income - S.month.expense;
  }

  /** 存一個欄位：只更新這一頁的內容，不顯示載入中 */
  async function saveField(t, f, v) {
    try {
      const nt = await api('update', { id: t.id, field: f, value: v });
      patchMonth(t.id, nt);
      renderEdit(t.id, nt);
      toast('已改' + f);
    } catch (e) { toast(e.message); }
  }

  /* ==========================================================
   * 底部選單
   * ========================================================== */

  /** 開一個底部選單，回傳選單本體，點外面就關掉 */
  function openSheet(inner) {
    const mask = document.createElement('div');
    mask.className = 'sheet-mask';
    mask.innerHTML = '<div class="sheet">' + inner + '</div>';
    mask.onclick = e => { if (e.target === mask) mask.remove(); };
    document.body.appendChild(mask);
    const sheet = mask.firstChild;
    sheet.close = () => mask.remove();
    return sheet;
  }

  /** 選項按鈕 */
  function optButtons(list, current) {
    return '<div class="opts">' + list.map(o =>
      '<button class="opt' + (o === current ? ' on' : '') + '" data-v="' + esc(o) + '">' + esc(o) + '</button>').join('') + '</div>';
  }

  /** 依欄位種類決定：用選的（分類、帳戶、歸屬）或用打的（金額、品項、日期） */
  async function editField(t, f) {
    let o;
    try { o = await loadOptions(); } catch (e) { return toast(e.message); }
    if (f === '分類' || f === '歸屬' || f === '帳戶') {
      let inner = '<h3>改' + f + '</h3>';
      if (f === '分類') inner += optButtons(o.categories, t.category);
      if (f === '歸屬') inner += optButtons(o.owners, t.owner);
      if (f === '帳戶') {
        // 自己的帳戶放最前面
        const owners = Object.keys(o.accounts).sort((a, b) => (a === o.me ? -1 : b === o.me ? 1 : 0));
        owners.forEach(k => { inner += '<div class="group">' + esc(k) + ' 的帳戶</div>' + optButtons(o.accounts[k], t.account); });
      }
      const sh = openSheet(inner);
      sh.querySelectorAll('.opt').forEach(b => b.onclick = () => { sh.close(); if (b.dataset.v !== t[f]) saveField(t, f, b.dataset.v); });
      return;
    }
    const type = f === '金額' ? 'inputmode="numeric" pattern="[0-9]*"' : (f === '日期' ? 'type="date"' : 'type="text" maxlength="50"');
    const val = f === '金額' ? t.amount : f === '日期' ? t.date : t.item;
    const sh = openSheet('<h3>改' + f + '</h3><input id="inp" ' + type + ' value="' + esc(val) + '">' +
      '<button class="btn dark" id="ok">儲存</button>');
    const inp = sh.querySelector('#inp');
    inp.focus();
    sh.querySelector('#ok').onclick = () => { sh.close(); saveField(t, f, inp.value); };
  }

  /** 拆帳：輸入要拆出來的金額和品項 */
  function splitSheet(t) {
    const sh = openSheet('<h3>拆帳</h3><p class="muted">從這筆 ' + money(t.amount) + ' 元拆出一部分，變成另一筆紀錄。</p>' +
      '<input id="amt" inputmode="numeric" pattern="[0-9]*" placeholder="拆出的金額，例如 300">' +
      '<input id="item" type="text" maxlength="50" placeholder="拆出的品項，例如 衛生紙">' +
      '<button class="btn dark" id="ok">拆開</button>');
    sh.querySelector('#amt').focus();
    sh.querySelector('#ok').onclick = async () => {
      const amount = sh.querySelector('#amt').value, item = sh.querySelector('#item').value;
      sh.close();
      try { const nt = await api('split', { id: t.id, amount: amount, item: item }); patchMonth(t.id, nt); renderEdit(t.id, nt); toast('已拆帳'); }
      catch (e) { toast(e.message); }
    };
  }

  /** 改成分期：選期數 */
  function instSheet(t) {
    const sh = openSheet('<h3>改成分期</h3><p class="muted">' + money(t.amount) + ' 元要分幾期？首期依帳戶的結帳日計算。</p>' +
      optButtons(['3', '6', '12', '18', '24', '30'], '') +
      '<input id="n" inputmode="numeric" pattern="[0-9]*" placeholder="其他期數" style="margin-top:10px">' +
      '<button class="btn dark" id="ok">確定</button>');
    const n = sh.querySelector('#n');
    sh.querySelectorAll('.opt').forEach(b => b.onclick = () => { n.value = b.dataset.v; });
    sh.querySelector('#ok').onclick = async () => {
      const periods = n.value;
      sh.close();
      try { await api('toinst', { id: t.id, periods: periods }); patchMonth(t.id, null); toast('已改成 ' + periods + ' 期'); location.hash = 'detail'; }
      catch (e) { toast(e.message); }
    };
  }

  /** 刪除：再確認一次 */
  function deleteSheet(t) {
    const sh = openSheet('<h3>刪除這筆？</h3><p class="muted">' + esc(t.item || t.category) + ' ' + money(t.amount) + ' 元，刪除後無法復原。</p>' +
      '<div class="btns"><button class="btn" id="no" style="background:#f1f1f1">不刪了</button><button class="btn danger" id="yes">確定刪除</button></div>');
    sh.querySelector('#no').onclick = () => sh.close();
    sh.querySelector('#yes').onclick = async () => {
      sh.close();
      try { await api('delete', { id: t.id }); patchMonth(t.id, null); toast('已刪除'); location.hash = 'detail'; }
      catch (e) { toast(e.message); }
    };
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
    document.querySelectorAll('.tabbar button').forEach(b => b.onclick = () => { location.hash = b.dataset.tab; });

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
      const y = window.scrollY; drawDetail(); window.scrollTo(0, y);
    } else {
      route();   // 停在其他分頁時，讓它用新的登入狀態背景更新
    }

    // 預先載入其他分頁（不擋畫面，失敗就算了）
    const ym = thisMonth();
    api('report', { ym: ym }).then(d => { if (!S.report || S.report.ym === ym) { S.report = d; S.reportStale = false; } }).catch(() => {});
    api('savings').then(d => { S.savings = d; S.savingsFresh = true; }).catch(() => {});
    api('mine').then(d => { S.mine = d; S.mineFresh = true; }).catch(() => {});
  }

  start();
})();
