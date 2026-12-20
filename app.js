/**
 * ============================================================
 * 家庭記帳｜LINE 內網頁（LIFF）主程式
 * ------------------------------------------------------------
 * 頁面（看網址 # 後面）：
 *   #detail        明細：月份結餘、待對帳提醒、篩選、按日期列出每一筆
 *   #edit/<交易ID>  點一筆進來編輯：改欄位、拆帳、改成分期、刪除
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
    const body = Object.assign({ api: name, idToken: liff.getIDToken() }, params || {});
    const res = await fetch(CFG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    });
    const j = await res.json();
    if (!j.ok) {
      // 憑證過期：重新登入一次
      if (/過期/.test(j.error || '')) { liff.logout(); liff.login({ redirectUri: location.href }); }
      throw new Error(j.error || '發生錯誤');
    }
    return j.data;
  }

  /* ==========================================================
   * 頁面路由
   * ========================================================== */
  function route() {
    const h = location.hash.replace(/^#/, '');
    // 底部分頁亮起目前這頁（編輯頁屬於明細）
    const tab = h.startsWith('edit/') ? 'detail' : (h || 'detail');
    document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    window.scrollTo(0, 0);
    if (h.startsWith('edit/')) return renderEdit(decodeURIComponent(h.slice(5)));
    if (h === 'analysis') return renderAnalysis();
    if (h === 'savings') return renderComing('存款', '存款頁正在製作中。現在可以先在聊天室按「存款」小按鈕，看可以撐幾個月和存錢目標。');
    if (h === 'me') return renderComing('我的', '設定頁正在製作中。現在可以先在聊天室打「設定」，改主題色、提醒和手機條碼。');
    return renderDetail();
  }

  /** 還沒做好的分頁：顯示說明 */
  function renderComing(title, msg) {
    app.innerHTML = '<div class="card"><h1 style="font-size:18px;margin:0 0 8px">' + esc(title) + '</h1>' +
      '<p class="muted" style="line-height:1.7;margin:0">' + esc(msg) + '</p></div>';
  }

  /* ==========================================================
   * 明細頁
   * ========================================================== */
  async function renderDetail(useCache) {
    if (!useCache || !S.month || S.month.ym !== S.ym) {
      showState('載入中…');
      try { S.month = await api('month', { ym: S.ym, who: 'all' }); }
      catch (e) { return showState(e.message); }
    }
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
          html += '<div class="rec"><div class="main"><div class="cat">收入</div><div class="item">' + esc(r.item || '收入') +
            '<span class="tag">' + esc(r.owner) + '</span></div></div><div class="amt inc num">+' + money(r.amount) + '</div></div>';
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
    app.querySelectorAll('[data-who]').forEach(b => b.onclick = () => { S.who = b.dataset.who; renderDetail(true); });
    app.querySelectorAll('.rec[data-id]').forEach(b => b.onclick = () => { location.hash = 'edit/' + encodeURIComponent(b.dataset.id); });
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
   * 分析頁：分類圓餅圖（直接用明細的資料算，不另外呼叫）
   * ========================================================== */
  const PIE_COLORS = ['#a9bdb1', '#d9bcb8', '#d9f55b', '#c9b79c', '#9fb3c8', '#e3c58f', '#cfcfcf'];
  S.anaMode = 'out';   // out：支出／in：收入

  async function renderAnalysis(useCache) {
    if (!useCache || !S.month || S.month.ym !== S.ym) {
      showState('載入中…');
      try { S.month = await api('month', { ym: S.ym, who: 'all' }); }
      catch (e) { return showState(e.message); }
    }
    const m = S.month;
    const out = S.anaMode === 'out';

    // 依分類（收入用品項）加總，由大到小；超過 6 類的併成「其他」
    const sums = {};
    if (out) m.records.filter(r => r.counted).forEach(r => { sums[r.category] = (sums[r.category] || 0) + r.amount; });
    else m.incomes.forEach(r => { const k = r.item || '收入'; sums[k] = (sums[k] || 0) + r.amount; });
    let list = Object.keys(sums).map(k => ({ name: k, amt: sums[k] })).sort((a, b) => b.amt - a.amt);
    if (list.length > 7) {
      const rest = list.slice(6).reduce((s, x) => s + x.amt, 0);
      list = list.slice(0, 6).concat([{ name: '其餘', amt: rest }]);
    }
    const total = list.reduce((s, x) => s + x.amt, 0);

    // 用 SVG 圓環畫圓餅圖：每一段是一條 stroke-dasharray 的圓弧
    const R = 70, C = 2 * Math.PI * R;
    let offset = 0;
    const arcs = list.map((x, i) => {
      const len = total ? x.amt / total * C : 0;
      const seg = '<circle r="' + R + '" cx="100" cy="100" fill="none" stroke="' + PIE_COLORS[i % PIE_COLORS.length] +
        '" stroke-width="34" stroke-dasharray="' + Math.max(len - 2, 0) + ' ' + C + '" stroke-dashoffset="' + (-offset) + '" transform="rotate(-90 100 100)"/>';
      offset += len;
      return seg;
    }).join('');

    let html = monthBar();
    html += '<div class="card"><div class="seg"><button data-mode="out" class="' + (out ? 'on' : '') + '">支出</button>' +
      '<button data-mode="in" class="' + (out ? '' : 'on') + '">收入</button></div>';
    if (!total) {
      html += '<div class="state" style="padding:30px">這個月沒有' + (out ? '支出' : '收入') + '</div></div>';
    } else {
      html += '<svg class="donut" width="200" height="200" viewBox="0 0 200 200">' + arcs +
        '<text x="100" y="88" text-anchor="middle" font-size="12" fill="#6b6b6b">總' + (out ? '支出' : '收入') + '</text>' +
        '<text x="100" y="114" text-anchor="middle" font-size="24" font-weight="700" fill="#141414">' + money(total) + '</text></svg></div>';
      html += '<div class="card legend">' + list.map((x, i) =>
        '<div class="li"><span class="dot" style="background:' + PIE_COLORS[i % PIE_COLORS.length] + '"></span>' +
        '<span>' + esc(x.name) + '</span><span class="pct">' + Math.round(x.amt / total * 100) + '%</span>' +
        '<b class="num">' + money(x.amt) + '</b></div>').join('') + '</div>';
    }
    app.innerHTML = html;
    bindMonthBar(renderAnalysis);
    app.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { S.anaMode = b.dataset.mode; renderAnalysis(true); });
  }

  /* ==========================================================
   * 編輯頁
   * ========================================================== */
  async function renderEdit(id) {
    showState('載入中…');
    let t;
    try {
      [t] = await Promise.all([api('tx', { id: id }), loadOptions()]);
    } catch (e) { return showState(e.message); }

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

    document.getElementById('back').onclick = () => { location.hash = 'detail'; };
    if (!canEdit) return;

    app.querySelectorAll('[data-f]').forEach(b => b.onclick = () => editField(t, b.dataset.f));
    document.getElementById('split').onclick = () => splitSheet(t);
    document.getElementById('toinst').onclick = () => instSheet(t);
    document.getElementById('del').onclick = () => deleteSheet(t);
  }

  /** 編輯選項只載入一次 */
  async function loadOptions() {
    if (!S.options) S.options = await api('options');
    return S.options;
  }

  /** 存一個欄位，成功後回到同一頁並讓明細重新載入 */
  async function saveField(t, f, v) {
    try {
      await api('update', { id: t.id, field: f, value: v });
      S.month = null;            // 明細要重抓
      toast('已改' + f);
      renderEdit(t.id);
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
  function editField(t, f) {
    const o = S.options;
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
      try { await api('split', { id: t.id, amount: amount, item: item }); S.month = null; toast('已拆帳'); renderEdit(t.id); }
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
      try { await api('toinst', { id: t.id, periods: periods }); S.month = null; toast('已改成 ' + periods + ' 期'); location.hash = 'detail'; }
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
      try { await api('delete', { id: t.id }); S.month = null; toast('已刪除'); location.hash = 'detail'; }
      catch (e) { toast(e.message); }
    };
  }

  /* ==========================================================
   * 啟動
   * ========================================================== */
  async function start() {
    if (!window.liff) return showState('請從 LINE 裡打開這個頁面');
    try {
      await liff.init({ liffId: CFG.LIFF_ID });
      if (!liff.isLoggedIn()) { liff.login({ redirectUri: location.href }); return; }
      S.me = await api('me');
      document.documentElement.style.setProperty('--accent', S.me.accent);   // 套用個人主題色
    } catch (e) { return showState(e.message || String(e)); }

    // 底部分頁
    document.querySelectorAll('.tabbar button').forEach(b => b.onclick = () => { location.hash = b.dataset.tab; });

    window.addEventListener('hashchange', route);
    route();
  }

  start();
})();
