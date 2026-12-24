/* 主窗口逻辑 */
(function () {
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const HOUR_PX = 50;
  const TYPE_LIST = ['值班', '会议', '现场支持', '对接沟通', '其他'];
  const SOUND_LEAD_MIN = 30;       // 声音提醒默认提前量（与主进程一致，每条任务可单独设置）
  const SOUND_LEAD_MAX = 1440;     // 声音提前量最多 24 小时
  const SOUND_LEAD_OPTIONS = [5, 10, 15, 30, 60, 120];
  const SOUND_REPEAT_MIN = 3;      // 没点完成时每隔 3 分钟再提醒（与主进程一致）
  const BELL_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 8h18s-3-1-3-8"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>';

  /* 声音提醒提前量：规范化 + 显示文案（30 → "30 分钟"，60 → "1 小时"） */
  function normLead(v) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n) || n <= 0) return SOUND_LEAD_MIN;
    return Math.min(SOUND_LEAD_MAX, n);
  }
  function leadLabel(min) {
    const n = normLead(min);
    if (n >= 60 && n % 60 === 0) return `${n / 60} 小时`;
    return `${n} 分钟`;
  }
  function setLeadSelect(sel, v) {
    if (!sel) return;
    const n = normLead(v);
    if (!Array.from(sel.options).some(o => Number(o.value) === n)) {
      const o = document.createElement('option');
      o.value = String(n); o.textContent = leadLabel(n);
      sel.appendChild(o);
    }
    sel.value = String(n);
  }

  let state = { events: [], settings: {} };
  let view = 'today';
  let dayDate = RS.todayStr();
  let calYM = null;            // {y, m} m: 0-11
  let searchTerm = '';
  let searchFrom = null;       // 搜索前所在的视图，清空搜索后返回
  let editing = null;          // 正在编辑的事件
  let dlgArmed = false;
  let delArmed = false;
  let quickArmed = false;
  let quickTipTimer = null;
  let dlgDate = null;

  /* ================= 日期/时间格式化 ================= */
  const fmtMDW = d => `${RS.parseDate(d).getMonth() + 1} 月 ${RS.parseDate(d).getDate()} 日 ${RS.dowOf(d)}`;
  function normDate(v) {
    v = String(v || '').trim().replace(/[\/.年月]/g, '-').replace(/日/g, '').replace(/-+$/, '');
    const m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (!m) return null;
    const y = +m[1], mo = +m[2], da = +m[3];
    if (mo < 1 || mo > 12 || da < 1 || da > 31) return null;
    const dt = new Date(y, mo - 1, da);       // 拦掉 2026-02-31 这类不存在的日期
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== da) return null;
    return `${y}-${RS.pad(mo)}-${RS.pad(da)}`;
  }
  function untilText(startStr, date) {
    const t = new Date(date + 'T' + startStr + ':00').getTime() - Date.now();
    if (t <= 0) return '';
    const mins = Math.round(t / 60000);
    if (mins < 60) return `还有 ${mins} 分钟`;
    return `还有 ${Math.floor(mins / 60)} 小时 ${mins % 60} 分`;
  }

  /* ================= 数据派生 ================= */
  function overdueList() {
    const today = RS.todayStr();
    const floor = RS.addDays(today, -30); // 重复事项最多回看最近 30 天，避免历史刷屏
    const out = [];
    state.events.forEach(ev => {
      if (!ev.date || ev.date > today) return;
      if (!ev.repeat || ev.repeat === 'none') {
        if (RS.statusOf(ev, ev.date) === 'overdue') out.push({ ev, date: ev.date });
        return;
      }
      const from = ev.date < floor ? floor : ev.date;
      for (let d = from; d <= today; d = RS.addDays(d, 1)) {
        if (RS.occursOn(ev, d) && RS.statusOf(ev, d) === 'overdue') out.push({ ev, date: d });
      }
    });
    return out.sort((a, b) => a.date === b.date ? RS.toMin(a.ev.start) - RS.toMin(b.ev.start) : b.date.localeCompare(a.date));
  }

  function weekStats() {
    const today = RS.todayStr();
    const d0 = new Date(today + 'T00:00:00');
    const monOffset = (d0.getDay() + 6) % 7;
    const monday = RS.addDays(today, -monOffset);
    let done = 0, todo = 0, late = 0, doing = 0;
    for (let i = 0; i < 7; i++) {
      const d = RS.addDays(monday, i);
      RS.eventsOn(state.events, d).forEach(ev => {
        const st = RS.statusOf(ev, d);
        if (st === 'done') done++;
        else if (st === 'overdue') late++;
        else if (st === 'doing') doing++;
        else todo++;
      });
    }
    return { done, todo, late, doing };
  }

  /* ================= 头部 ================= */
  function renderHead() {
    const today = RS.todayStr();
    const h1 = $('#hTitle'), sub = $('#hSub');

    if (view === 'today') {
      const isToday = dayDate === today;
      h1.innerHTML = isToday
        ? `今天 · ${fmtMDW(dayDate).replace(/ (周.)$/, ' <span>$1</span>')}`
        : `${fmtMDW(dayDate).replace(/ (周.)$/, ' <span>$1</span>')}`;
      const list = RS.eventsOn(state.events, dayDate);
      const doing = list.find(e => RS.statusOf(e, dayDate) === 'doing');
      const next = list.find(e => RS.statusOf(e, dayDate) === 'todo');
      const late = list.filter(e => RS.statusOf(e, dayDate) === 'overdue');
      const left = list.filter(e => !RS.isDone(e, dayDate)).length;
      let s = '';
      if (!list.length) s = '这一天还没有安排，收到通知就记到右边 →';
      else if (doing) s = `进行中：<b>${esc(doing.title)}</b> ${esc(doing.start)}–${esc(doing.end)}` + (next ? ` · 下一项 ${esc(next.start)} ${esc(next.title)}` : '');
      else if (late.length) s = `有 <b>${late.length}</b> 项已过时间还没完成，别忘了`;
      else if (next) s = `下一项：<b>${esc(next.start)} ${esc(next.title)}</b>（${untilText(next.start, dayDate)}）`;
      else if (left === 0) s = '这一天的安排都完成了 ✓';
      else s = '';
      sub.innerHTML = s;
    } else if (view === 'month') {
      const cnt = state.events.length;
      h1.innerHTML = `${calYM.y} 年 ${calYM.m + 1} 月 <span>共 ${cnt} 项安排</span>`;
      sub.textContent = '点任意一天查看当天时间轴，双击日期可快速新增';
    } else if (view === 'all') {
      h1.innerHTML = `全部安排 <span>共 ${state.events.length} 项</span>`;
      sub.textContent = '按日期从近到远排列，点任意一条可编辑，方框可打勾完成';
    } else if (view === 'done') {
      const n = state.events.reduce((a, e) => a + (e.doneDates || []).length, 0);
      h1.innerHTML = `已完成 <span>共 ${n} 条记录</span>`;
      sub.textContent = '做完的都在这里留痕，点掉勾可以恢复';
    } else if (view === 'overdue') {
      const n = overdueList().length;
      h1.innerHTML = `已过期 <span>${n} 项未完成</span>`;
      sub.textContent = '过了时间还没打勾的安排；可以补做，也可以顺延到明天';
    }

    $('#segDay').classList.toggle('on', view === 'today');
    $('#segMonth').classList.toggle('on', view === 'month');
    $$('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.view === view));
  }

  function renderCounts() {
    const today = RS.todayStr();
    $('#n-today').textContent = RS.eventsOn(state.events, today).length;
    $('#n-all').textContent = state.events.length;
    $('#n-done').textContent = state.events.reduce((a, e) => a + (e.doneDates || []).length, 0);
    const od = overdueList().length;
    $('#n-overdue').textContent = od;
    $('#n-overdue').style.display = od ? '' : 'none';

    const w = weekStats();
    const total = w.done + w.todo + w.late + w.doing;
    $('#weekBar').innerHTML = total ? [
      w.done ? `<i style="width:${w.done / total * 100}%;background:#2f6bff"></i>` : '',
      w.doing + w.todo ? `<i style="width:${(w.doing + w.todo) / total * 100}%;background:#0d9f8f"></i>` : '',
      w.late ? `<i style="width:${w.late / total * 100}%;background:#e5484d"></i>` : ''
    ].join('') : '<i style="width:100%;background:#eef0f5"></i>';
    $('#weekLegend').innerHTML = `<span>已完成 <b>${w.done}</b></span><span>待办 <b>${w.doing + w.todo}</b></span><span>过期 <b>${w.late}</b></span>`;
  }

  /* ================= 今日 / 指定日 视图 ================= */
  function renderDay() {
    const d = dayDate;
    const today = RS.todayStr();
    const list = RS.eventsOn(state.events, d);
    const st = list.map(ev => RS.statusOf(ev, d));
    const done = st.filter(x => x === 'done').length;
    const doing = st.filter(x => x === 'doing').length;
    const late = st.filter(x => x === 'overdue').length;
    const todo = st.filter(x => x === 'todo').length;
    const totalMin = list.reduce((a, e) => a + RS.durMin(e), 0);

    let tools = `<div class="stats">
      <div class="stat"><div class="k"><i></i>${d === today ? '今日安排' : '当日安排'}</div><div class="v">${list.length}</div></div>
      <div class="stat"><div class="k"><i style="background:#0d9f8f"></i>已完成</div><div class="v">${done}</div></div>
      <div class="stat go"><div class="k"><i></i>进行中</div><div class="v">${doing}</div></div>
      <div class="stat"><div class="k"><i style="background:#c9ced8"></i>待开始</div><div class="v">${todo}</div></div>
      <div class="stat warn"><div class="k"><i></i>已过期</div><div class="v">${late}</div></div>
    </div>`;

    const lateEv = list.find((e, i) => st[i] === 'overdue');
    if (lateEv) {
      tools += `<div class="alert">
        <div class="ic">!</div>
        <div><b>${esc(lateEv.title)}</b> ${esc(lateEv.start)}–${esc(lateEv.end)} 已过时间还没完成${late > 1 ? `（当天共 ${late} 项过期）` : ''}，别忘了。</div>
        <div class="acts">
          <button data-act="done" data-id="${esc(lateEv.id)}" data-date="${d}">标记完成</button>
          ${lateEv.repeat === 'none' ? `<button data-act="postpone" data-id="${esc(lateEv.id)}" data-date="${d}">顺延到明天</button>` : ''}
        </div>
      </div>`;
    }
    if (d !== today) {
      tools += `<div class="alert" style="background:#f7faff;border-color:#dfe9fd;color:#3a4a6b">
        <div class="ic" style="background:#2f6bff">i</div>
        <div>正在查看 ${fmtMDW(d)} 的安排</div>
        <div class="acts"><button data-act="backToday" style="border-color:#cfdcfb;color:#2f6bff">回到今天</button></div>
      </div>`;
    }
    $('#todayTools').innerHTML = tools;

    /* 时间轴 */
    let startH = 8, endH = 22;
    list.forEach(e => {
      startH = Math.min(startH, Math.floor(RS.toMin(e.start) / 60));
      endH = Math.max(endH, Math.ceil(RS.toMin(e.end) / 60));
    });
    startH = Math.max(0, startH); endH = Math.min(24, endH);

    let grid = '';
    for (let h = startH; h < endH; h++) grid += `<div class="hour half"><span class="hour-l">${RS.pad(h)}:00</span></div>`;

    let evs = '';
    list.forEach((ev, i) => {
      const s = RS.statusOf(ev, d);
      const top = (RS.toMin(ev.start) - startH * 60) / 60 * HOUR_PX;
      const h = Math.max(RS.durMin(ev) / 60 * HOUR_PX - 5, 26);
      const badge = s === 'todo' ? '' : `<span class="ev-badge">${RS.STATUS_TEXT[s]}</span>`;
      evs += `<div class="ev c-${RS.colorOf(ev)} ${s}" data-id="${esc(ev.id)}" data-date="${d}" style="top:${top}px;height:${h}px">
        <div class="ev-t"><span class="ev-time">${esc(ev.start)}–${esc(ev.end)}</span><span class="ev-name">${esc(ev.title)}</span>${badge}</div>
        ${h >= 38 && (ev.loc || ev.note) ? `<div class="ev-m">${esc(ev.loc || ev.note)}</div>` : ''}
      </div>`;
    });

    let nowHtml = '';
    if (d === today) {
      const n = new Date();
      const nowMin = n.getHours() * 60 + n.getMinutes();
      if (nowMin >= startH * 60 && nowMin <= endH * 60) {
        const top = (nowMin - startH * 60) / 60 * HOUR_PX;
        nowHtml = `<div class="now" style="top:${top}px"><span class="lbl">现在 ${RS.pad(n.getHours())}:${RS.pad(n.getMinutes())}</span></div>`;
      }
    }

    const emptyHtml = list.length ? '' : `<div class="tl-empty"><b>${d === today ? '今天' : '这一天'}还没有安排</b><br>收到通知后，点右上角「＋ 新增安排」或右侧「快速记录」，<br>把 日期 + 几点到几点 + 做什么 记下来，到点会弹窗提醒你。</div>`;

    const html = `<div class="tl-card">
      <div class="tl-head">
        <span class="t">${d === today ? '今日时间轴' : '时间轴'}</span>
        <span class="hint">${RS.pad(startH)}:00 — ${RS.pad(endH)}:00 · ${totalMin ? '共 ' + RS.durText(totalMin) : '暂无安排'}</span>
        <div class="right">
          <span><i style="background:#2f6bff"></i>会议/对接</span>
          <span><i style="background:#0d9f8f"></i>现场/巡检</span>
          <span><i style="background:#e5484d"></i>值班</span>
        </div>
      </div>
      <div class="tl-scroll"><div class="tl">
        <div class="tl-grid">${grid}</div>
        <div class="tl-ev">${evs}</div>
        ${emptyHtml}${nowHtml}
      </div></div>
    </div>`;

    $('#mainBody').innerHTML = html;

    // 让“现在”线滚到可视区域
    const sc = document.querySelector('.tl-scroll');
    if (sc) {
      const nowEl = sc.querySelector('.now');
      const focusTop = nowEl ? parseFloat(nowEl.style.top) : 0;
      sc.scrollTop = Math.max(0, focusTop - 140);
    }
  }

  /* ================= 月历 ================= */
  function renderMonth() {
    const y = calYM.y, m = calYM.m;
    const today = RS.todayStr();
    const first = new Date(y, m, 1);
    const offset = (first.getDay() + 6) % 7;
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const totalCells = Math.ceil((offset + daysInMonth) / 7) * 7;
    const start = new Date(y, m, 1 - offset);

    let cnt = 0;
    for (let i = 0; i < totalCells; i++) {
      const dt = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      if (dt.getMonth() === m) cnt += RS.eventsOn(state.events, `${dt.getFullYear()}-${RS.pad(dt.getMonth() + 1)}-${RS.pad(dt.getDate())}`).length;
    }

    let dows = ['一', '二', '三', '四', '五', '六', '日'].map((d, i) => `<div class="cal-dow${i >= 5 ? ' we' : ''}">周${d}</div>`).join('');

    let cells = '';
    for (let i = 0; i < totalCells; i++) {
      const dt = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const key = `${dt.getFullYear()}-${RS.pad(dt.getMonth() + 1)}-${RS.pad(dt.getDate())}`;
      const out = dt.getMonth() !== m;
      const isToday = key === today;
      const dayEvents = RS.eventsOn(state.events, key);
      let chips = '';
      dayEvents.slice(0, 2).forEach(e => {
        const st = RS.statusOf(e, key);
        chips += `<div class="chip c-${RS.colorOf(e)}${st === 'done' ? ' done' : ''}"><b>${esc(e.start)}</b><span class="ct">${esc(e.title)}</span></div>`;
      });
      if (dayEvents.length > 2) chips += `<div class="more">+${dayEvents.length - 2} 项</div>`;
      cells += `<div class="cell${out ? ' out' : ''}${isToday ? ' today' : ''}" data-date="${key}"><div class="dn">${dt.getDate()}</div>${chips}</div>`;
    }

    $('#mainBody').innerHTML = `
      <div class="cal-head">
        <button class="nav-btn" data-cal="-1" title="上个月">‹</button>
        <button class="nav-btn" data-cal="1" title="下个月">›</button>
        <button class="today-btn" data-cal="0">回到本月</button>
        <span style="font-size:11.5px;color:#98a0ad;margin-left:4px">本月共 ${cnt} 项安排</span>
        <span style="margin-left:auto;font-size:11.5px;color:#98a0ad">点日期查看当天时间轴 · 双击日期快速新增</span>
      </div>
      <div class="cal-wrap">
        <div class="cal-dow-row">${dows}</div>
        <div class="cal">${cells}</div>
      </div>`;
  }

  /* ================= 列表视图（全部 / 已完成 / 已过期） ================= */
  function listCard(ev, d, extra) {
    const st = extra || RS.statusOf(ev, d);
    const badge = st === 'todo' ? '' : `<span class="li-bd ${st}">${RS.STATUS_TEXT[st]}</span>`;
    const sub = [ev.loc, ev.repeat && ev.repeat !== 'none' ? '重复：' + ({ daily: '每天', weekly: '每周', monthly: '每月' }[ev.repeat]) : '', ev.note].filter(Boolean).join(' · ');
    return `<div class="li-card c-${RS.colorOf(ev)}${st === 'done' ? ' done' : ''}" data-id="${esc(ev.id)}" data-date="${d}">
      <button class="ck" data-ck="${esc(ev.id)}" data-date="${d}" title="${st === 'done' ? '取消完成' : '标记完成'}"></button>
      <span class="li-tm">${esc(ev.start)}–${esc(ev.end)}</span>
      <div class="li-b">
        <div class="li-t">${esc(ev.title)}</div>
        ${sub ? `<div class="li-s">${esc(sub)}</div>` : ''}
      </div>
      ${ev.remind && ev.sound !== false ? `<span class="li-bell" title="声音提醒：开始前 ${leadLabel(ev.soundLead)}响铃，未完成每 ${SOUND_REPEAT_MIN} 分钟再提醒">${BELL_SVG}</span>` : ''}
      <span class="li-type">${esc(ev.type || '其他')}</span>
      ${badge}
    </div>`;
  }

  function renderList() {
    const today = RS.todayStr();
    const q = searchTerm.trim().toLowerCase();
    const match = ev => !q || (ev.title || '').toLowerCase().includes(q) || (ev.loc || '').toLowerCase().includes(q) || (ev.note || '').toLowerCase().includes(q);

    let groups = []; // [{date, items:[{ev,date,st}]}]

    if (view === 'all') {
      const map = {};
      state.events.filter(match).forEach(ev => {
        (map[ev.date] = map[ev.date] || []).push(ev);
      });
      groups = Object.keys(map).sort().map(d => ({
        date: d,
        items: map[d].sort((a, b) => RS.toMin(a.start) - RS.toMin(b.start)).map(ev => ({ ev, date: d }))
      }));
      // 过去的日期倒序放到后面看不出重点，改为：今天及以后升序在前，过去的倒序在后
      const future = groups.filter(g => g.date >= today).sort((a, b) => a.date.localeCompare(b.date));
      const past = groups.filter(g => g.date < today).sort((a, b) => b.date.localeCompare(a.date));
      groups = [...future, ...past];
    } else if (view === 'done') {
      const map = {};
      state.events.filter(match).forEach(ev => {
        (ev.doneDates || []).forEach(d => { (map[d] = map[d] || []).push(ev); });
      });
      groups = Object.keys(map).sort().reverse().map(d => ({
        date: d,
        items: map[d].sort((a, b) => RS.toMin(a.start) - RS.toMin(b.start)).map(ev => ({ ev, date: d, st: 'done' }))
      }));
    } else if (view === 'overdue') {
      const items = overdueList().filter(x => match(x.ev));
      const map = {};
      items.forEach(x => { (map[x.date] = map[x.date] || []).push(x); });
      groups = Object.keys(map).sort().reverse().map(d => ({ date: d, items: map[d] }));
    }

    if (!groups.length) {
      const txt = q ? `没有找到和「${esc(searchTerm)}」相关的安排` : (view === 'done' ? '还没有完成记录，做完一件事就在时间轴或列表里打勾' : view === 'overdue' ? '没有过期未完成的安排，保持住' : '还没有任何安排，点右上角「＋ 新增安排」记第一条');
      $('#mainBody').innerHTML = `<div class="blank">${txt}</div>`;
      return;
    }

    $('#mainBody').innerHTML = `<div class="body-scroll">` + groups.map(g => {
      const late = g.items.filter(x => (x.st || RS.statusOf(x.ev, x.date)) === 'overdue').length;
      const isToday = g.date === today;
      return `<div class="list-day">
        <div class="list-day-h"><b>${fmtMDW(g.date)}</b>${isToday ? '<span style="color:#2f6bff;font-weight:600">今天</span>' : ''}${late ? `<span class="late">${late} 项过期</span>` : ''}<span>${g.items.length} 项</span></div>
        ${g.items.map(x => listCard(x.ev, x.date, x.st)).join('')}
      </div>`;
    }).join('') + `</div>`;
  }

  /* ================= 右侧状态 ================= */
  function renderRail() {
    const vis = state.settings.noteVisible !== false;
    const top = state.settings.noteTop !== false;
    $('#noteCardTitle').textContent = vis ? (top ? '桌面便签 · 已置顶' : '桌面便签 · 不置顶') : '桌面便签 · 已隐藏';
    $('#noteState').textContent = vis ? (top ? '显示中 · 始终在其他窗口前面' : '显示中 · 不置顶，会被其他窗口遮挡') : '已隐藏 · 可在设置或托盘里重新显示';
    $('#noteToggle').textContent = vis ? '隐藏' : '显示';
    $('#demoCard').style.display = state.events.some(e => e.demo) ? 'flex' : 'none';
  }

  /* ================= 设置弹窗 ================= */
  function syncSettingsUI() {
    if (!state) return;
    $('#setNoteVisible').checked = state.settings.noteVisible !== false;
    $('#setNoteTop').checked = state.settings.noteTop !== false;
  }
  function setTip(msg, isErr) {
    const el = $('#setTip');
    el.textContent = msg || '';
    el.classList.toggle('show', !!msg);
    el.classList.toggle('err', !!isErr);
  }
  async function openSettings() {
    syncSettingsUI();
    setTip('');
    $('#setMask').classList.remove('hidden');
    try {
      const info = await window.api.getAutostart();
      $('#setAutoStart').checked = !!info.enabled;
      if (info.message) setTip(info.message, !info.ok);
      else if (info.enabled && info.file) setTip('开机自启已启用：' + info.file);
    } catch (e) { /* 查询失败时保持未勾选 */ }
  }
  function closeSettings() { $('#setMask').classList.add('hidden'); setTip(''); }

  /* ================= 总渲染 ================= */
  function render() {
    if (!calYM) { const t = new Date(); calYM = { y: t.getFullYear(), m: t.getMonth() }; }
    renderHead();
    renderCounts();
    $('#todayTools').innerHTML = '';
    if (view === 'today') renderDay();
    else if (view === 'month') renderMonth();
    else renderList();
    renderRail();
  }

  function switchView(v) {
    view = v;
    if (v === 'today' || v === 'month') {
      searchTerm = ''; searchFrom = null;
      const box = $('#search'); if (box) box.value = '';
    }
    if (v === 'today') { dayDate = RS.todayStr(); const t = new Date(); calYM = { y: t.getFullYear(), m: t.getMonth() }; }
    if (v === 'month') { const d = RS.parseDate(dayDate); calYM = { y: d.getFullYear(), m: d.getMonth() }; }
    render();
  }

  /* ================= 声音提醒开关 + 提前时间（快速记录 q / 弹窗 d 共用） ================= */
  function syncSoundRow(prefix) {
    const remind = $('#' + prefix + '-remind');
    const cb = $('#' + prefix + '-sound');
    const row = $('#' + prefix + '-soundRow');
    const hint = $('#' + prefix + '-soundHint');
    const leadSel = $('#' + prefix + '-soundLead');
    const leadRow = $('#' + prefix + '-leadRow');
    if (!remind || !cb || !row || !hint) return;
    const lead = Number(remind.value);
    const noRemind = !lead;
    const off = noRemind || !cb.checked;
    const soundLead = leadSel ? normLead(leadSel.value) : SOUND_LEAD_MIN;
    cb.disabled = noRemind;
    row.classList.toggle('off', noRemind);
    row.title = noRemind ? '提醒设为「不提醒」时不会响铃' : '';
    if (leadSel) leadSel.disabled = off;
    if (leadRow) leadRow.classList.toggle('off', off);
    if (noRemind) hint.textContent = '已设为「不提醒」，不会响铃也不会弹窗';
    else if (!cb.checked) hint.textContent = '已关闭：到点只弹窗，不响铃';
    else hint.textContent = `开始前 ${leadLabel(soundLead)}响铃，未完成每 ${SOUND_REPEAT_MIN} 分钟再提醒`;
  }

  /* ================= 快速记录（右侧） ================= */
  function defaultQuickTimes() {
    const n = new Date();
    const m = n.getMinutes();
    const s = new Date(n); s.setMinutes(m < 30 ? 30 : 60, 0, 0);
    const e = new Date(s.getTime() + 3600000);
    return { s: RS.pad(s.getHours()) + ':' + RS.pad(s.getMinutes()), e: RS.pad(e.getHours()) + ':' + RS.pad(e.getMinutes()) };
  }
  function resetQuickForm() {
    const t = defaultQuickTimes();
    $('#q-date').value = dayDate || RS.todayStr();
    $('#q-start').value = t.s;
    $('#q-end').value = t.e;
    $('#q-title').value = '';
    $('#q-loc').value = '';
    $('#q-type').value = '其他';
    $('#q-remind').value = '30';
    $('#q-sound').checked = true;
    setLeadSelect($('#q-soundLead'), SOUND_LEAD_MIN);
    syncSoundRow('q');
    quickArmed = false;
    $('#quickSave').textContent = '保存到日程';
    const tip = document.querySelector('#quickForm .tip');
    tip.textContent = '保存后自动插入当天时间轴；若与其他安排时间重叠，会先提示你确认。';
    tip.style.color = '';
    ['q-date', 'q-start', 'q-end'].forEach(id => $('#' + id).classList.remove('bad'));
  }

  function quickTip(msg, isErr) {
    // 新提示出现时取消上一次安排的“恢复默认提示”定时器，避免旧定时器把新提示覆盖掉
    if (quickTipTimer) { clearTimeout(quickTipTimer); quickTipTimer = null; }
    const tip = document.querySelector('#quickForm .tip');
    tip.textContent = msg;
    tip.style.color = isErr ? '#c0393e' : '';
  }

  async function quickSave() {
    const date = normDate($('#q-date').value);
    const s = RS.normTime($('#q-start').value);
    const e = RS.normTime($('#q-end').value);
    const title = $('#q-title').value.trim();
    ['q-date', 'q-start', 'q-end'].forEach(id => $('#' + id).classList.remove('bad'));

    if (!date) { $('#q-date').classList.add('bad'); return quickTip('日期格式写成 2026-12-15 这样', true); }
    if (!s || !e) { $('#q-start').classList.add('bad'); $('#q-end').classList.add('bad'); return quickTip('时间写成 14:00 这样（写 1400 也可以）', true); }
    if (RS.toMin(e) <= RS.toMin(s)) { $('#q-end').classList.add('bad'); return quickTip('结束时间要晚于开始时间', true); }
    if (!title) { $('#q-title').focus(); return quickTip('还没写要做什么', true); }

    const hit = RS.conflictOf(state.events, date, s, e);
    if (hit.length && !quickArmed) {
      quickArmed = true;
      $('#quickSave').textContent = '仍然保存';
      quickTip(`⚠ ${date} 这段时间已有：${hit.map(x => x.title + ' ' + x.start + '–' + x.end).join('、')}，时间重叠，确定要保存吗？`, true);
      return;
    }

    const remVal = Number($('#q-remind').value);
    const sndOn = $('#q-sound').checked;
    const sndLead = normLead($('#q-soundLead').value);
    await window.api.saveEvent({
      date, start: s, end: e, title,
      loc: $('#q-loc').value.trim(),
      type: $('#q-type').value,
      remind: remVal,
      sound: sndOn,
      soundLead: sndLead,
      repeat: 'none', note: '', source: '快速记录'
    });
    $('#quickSave').textContent = '保存到日程';
    resetQuickForm();
    if (date !== dayDate && view === 'today') { dayDate = date; }
    if (view === 'today' || view === 'all') render();
    const okTip = !remVal ? '已记好 ✓ 设为不提醒：不会弹窗也不会响铃'
      : (sndOn ? `已记好 ✓ 开始前 ${leadLabel(sndLead)}响铃，未完成每 ${SOUND_REPEAT_MIN} 分钟再提醒` : '已记好 ✓ 到点会弹窗提醒你（不响铃）');
    quickTip(okTip);
    quickTipTimer = setTimeout(() => {
      quickTipTimer = null;
      if (!quickArmed) quickTip('保存后自动插入当天时间轴；若与其他安排时间重叠，会先提示你确认。');
    }, 2600);
  }

  /* ================= 弹窗 ================= */
  const mask = $('#mask');
  function openDialog(ev, date) {
    editing = ev || null;
    dlgDate = date || dayDate || RS.todayStr();
    dlgArmed = false;
    delArmed = false;
    $('#dgDelete').textContent = '删除这条';
    $('#dgErr').classList.remove('show');
    $('#conflict').classList.add('hidden');
    $('#dgTitle').textContent = ev ? '编辑工作安排' : '新增工作安排';
    $('#dgDelete').classList.toggle('hidden', !ev);
    $('#dgSave').textContent = '保存';

    if (ev) {
      $('#d-date').value = ev.date;
      $('#d-start').value = ev.start;
      $('#d-end').value = ev.end;
      $('#d-title').value = ev.title || '';
      $('#d-loc').value = ev.loc || '';
      $('#d-type').value = ev.type || '其他';
      $('#d-repeat').value = ev.repeat || 'none';
      $('#d-remind').value = String(ev.remind == null ? 30 : ev.remind);
      $('#d-note').value = ev.note || '';
    } else {
      const t = defaultQuickTimes();
      $('#d-date').value = dlgDate;
      $('#d-start').value = t.s;
      $('#d-end').value = t.e;
      $('#d-title').value = '';
      $('#d-loc').value = '';
      $('#d-type').value = '其他';
      $('#d-repeat').value = 'none';
      $('#d-remind').value = '30';
      $('#d-note').value = '';
    }
    $('#d-sound').checked = ev ? ev.sound !== false : true;
    setLeadSelect($('#d-soundLead'), ev ? ev.soundLead : SOUND_LEAD_MIN);
    syncSoundRow('d');
    mask.classList.remove('hidden');
    checkDialogConflict();
    setTimeout(() => $('#d-title').focus(), 30);
  }
  function closeDialog() { mask.classList.add('hidden'); editing = null; delArmed = false; }

  function dialogValues() {
    return {
      date: normDate($('#d-date').value),
      start: RS.normTime($('#d-start').value),
      end: RS.normTime($('#d-end').value),
      title: $('#d-title').value.trim()
    };
  }
  function checkDialogConflict() {
    const v = dialogValues();
    const box = $('#conflict');
    if (!v.date || !v.start || !v.end || RS.toMin(v.end) <= RS.toMin(v.start)) { box.classList.add('hidden'); return; }
    const hit = RS.conflictOf(state.events, v.date, v.start, v.end, editing ? editing.id : null);
    if (hit.length) {
      $('#conflictTx').innerHTML = `这段时间已有安排：<b>${hit.map(x => esc(x.title) + ' ' + x.start + '–' + x.end).join('、')}</b>，保存后会出现重叠。确认仍要保存吗？`;
      box.classList.remove('hidden');
    } else box.classList.add('hidden');
  }
  function dlgErr(msg) {
    const el = $('#dgErr');
    if (!msg) { el.classList.remove('show'); return; }
    el.textContent = msg; el.classList.add('show');
  }

  async function saveDialog() {
    const v = dialogValues();
    ['d-date', 'd-start', 'd-end'].forEach(id => $('#' + id).classList.remove('bad'));
    if (!v.date) { $('#d-date').classList.add('bad'); return dlgErr('日期格式写成 2026-12-15 这样'); }
    if (!v.start || !v.end) { $('#d-start').classList.add('bad'); $('#d-end').classList.add('bad'); return dlgErr('时间写成 14:00 这样（写 1400 也可以）'); }
    if (RS.toMin(v.end) <= RS.toMin(v.start)) { $('#d-end').classList.add('bad'); return dlgErr('结束时间要晚于开始时间'); }
    if (!v.title) { $('#d-title').focus(); return dlgErr('工作内容不能为空'); }

    const hit = RS.conflictOf(state.events, v.date, v.start, v.end, editing ? editing.id : null);
    if (hit.length && !dlgArmed) {
      dlgArmed = true;
      $('#dgSave').textContent = '仍然保存';
      return dlgErr('时间和其他安排重叠，确认后再点一次「仍然保存」');
    }
    dlgErr('');

    const payload = {
      id: editing ? editing.id : undefined,
      date: v.date, start: v.start, end: v.end, title: v.title,
      loc: $('#d-loc').value.trim(),
      type: $('#d-type').value,
      repeat: $('#d-repeat').value,
      remind: Number($('#d-remind').value),
      sound: $('#d-sound').checked,
      soundLead: normLead($('#d-soundLead').value),
      note: $('#d-note').value.trim()
    };
    await window.api.saveEvent(payload);
    const savedDate = v.date;
    closeDialog();
    if (view === 'today') { dayDate = savedDate; const dd = RS.parseDate(savedDate); calYM = { y: dd.getFullYear(), m: dd.getMonth() }; }
    render();
  }

  /* ================= 事件绑定 ================= */
  function bind() {
    // 导航
    $$('.nav-item, .seg button').forEach(el => el.addEventListener('click', () => switchView(el.dataset.view)));

    $('#btnNew').addEventListener('click', () => openDialog(null, dayDate));
    $('#wMin').addEventListener('click', () => window.api.min());
    $('#wMax').addEventListener('click', () => window.api.max());
    $('#wClose').addEventListener('click', () => window.api.close());

    $('#search').addEventListener('input', e => {
      searchTerm = e.target.value;
      if (searchTerm.trim()) {
        if (view !== 'all' && view !== 'done' && view !== 'overdue') { searchFrom = view; view = 'all'; }
      } else if (searchFrom) {
        view = searchFrom; searchFrom = null;   // 清空搜索后回到原来的视图
      }
      render();
    });

    $('#quickSave').addEventListener('click', quickSave);
    ['q-date', 'q-start', 'q-end', 'q-title'].forEach(id => {
      $('#' + id).addEventListener('input', () => {
        quickArmed = false; $('#quickSave').textContent = '保存到日程';
        $('#' + id).classList.remove('bad');
      });
    });
    $('#q-title').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); quickSave(); } });
    // 提醒选「不提醒」时，声音提醒开关置灰并说明不会响铃；切换开关 / 提前时间时同步提示与禁用状态
    ['input', 'change'].forEach(evt => $('#q-remind').addEventListener(evt, () => syncSoundRow('q')));
    ['input', 'change'].forEach(evt => $('#d-remind').addEventListener(evt, () => syncSoundRow('d')));
    ['q-sound', 'q-soundLead'].forEach(id => $('#' + id).addEventListener('change', () => syncSoundRow('q')));
    ['d-sound', 'd-soundLead'].forEach(id => $('#' + id).addEventListener('change', () => syncSoundRow('d')));

    $('#noteToggle').addEventListener('click', () => window.api.setSettings({ noteVisible: !(state.settings.noteVisible !== false) }));
    $('#clearDemo').addEventListener('click', () => window.api.clearDemo());

    // 设置
    $('#btnSettings').addEventListener('click', openSettings);
    $('#setClose').addEventListener('click', closeSettings);
    $('#setDone').addEventListener('click', closeSettings);
    $('#setMask').addEventListener('click', e => { if (e.target === $('#setMask')) closeSettings(); });
    $('#setNoteVisible').addEventListener('change', e => window.api.setSettings({ noteVisible: e.target.checked }));
    $('#setNoteTop').addEventListener('change', e => window.api.setSettings({ noteTop: e.target.checked }));
    $('#setAutoStart').addEventListener('change', async e => {
      const res = await window.api.setAutostart(e.target.checked);
      e.target.checked = !!res.enabled;
      setTip(res.message || '', !res.ok);
    });

    // 主区点击（委托）
    $('#mainBody').addEventListener('click', (e) => {
      const calBtn = e.target.closest('[data-cal]');
      if (calBtn) {
        const n = Number(calBtn.dataset.cal);
        if (n === 0) { const t = new Date(); calYM = { y: t.getFullYear(), m: t.getMonth() }; }
        else { const d = new Date(calYM.y, calYM.m + n, 1); calYM = { y: d.getFullYear(), m: d.getMonth() }; }
        render(); return;
      }
      const cell = e.target.closest('.cell');
      if (cell) { dayDate = cell.dataset.date; view = 'today'; render(); return; }

      const ck = e.target.closest('[data-ck]');
      if (ck) { window.api.toggleDone(ck.dataset.ck, ck.dataset.date); return; }

      const li = e.target.closest('.li-card');
      if (li) {
        const ev = state.events.find(x => x.id === li.dataset.id);
        if (ev) openDialog(ev, li.dataset.date);
        return;
      }
      const evEl = e.target.closest('.ev');
      if (evEl) {
        const ev = state.events.find(x => x.id === evEl.dataset.id);
        if (ev) openDialog(ev, evEl.dataset.date);
      }
    });
    $('#mainBody').addEventListener('dblclick', (e) => {
      const cell = e.target.closest('.cell');
      if (cell) { openDialog(null, cell.dataset.date); }
    });

    // 今日工具条（过期提醒条按钮）
    $('#todayTools').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      if (act === 'backToday') { dayDate = RS.todayStr(); render(); return; }
      if (act === 'done') { await window.api.toggleDone(b.dataset.id, b.dataset.date); return; }
      if (act === 'postpone') {
        const ev = state.events.find(x => x.id === b.dataset.id);
        if (!ev) return;
        await window.api.saveEvent(Object.assign({}, ev, { date: RS.addDays(b.dataset.date, 1) }));
      }
    });

    // 弹窗
    $('#dgClose').addEventListener('click', closeDialog);
    $('#dgCancel').addEventListener('click', closeDialog);
    mask.addEventListener('mousedown', e => { if (e.target === mask) closeDialog(); });
    $('#dgSave').addEventListener('click', saveDialog);
    $('#dgDelete').addEventListener('click', async () => {
      if (!editing) return;
      if (!delArmed) { delArmed = true; $('#dgDelete').textContent = '再点一次确认删除'; return; }
      await window.api.removeEvent(editing.id);
      closeDialog(); render();
    });
    ['d-date', 'd-start', 'd-end'].forEach(id => $('#' + id).addEventListener('input', () => {
      dlgArmed = false; $('#dgSave').textContent = '保存';
      $('#' + id).classList.remove('bad');
      dlgErr('');
      checkDialogConflict();
    }));
    ['d-title', 'd-loc', 'd-note', 'd-type', 'd-repeat', 'd-remind'].forEach(id => $('#' + id).addEventListener('input', () => {
      dlgArmed = false; $('#dgSave').textContent = '保存'; dlgErr('');
    }));
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !mask.classList.contains('hidden')) closeDialog();
      if (e.key === 'Escape' && !$('#setMask').classList.contains('hidden')) closeSettings();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !mask.classList.contains('hidden')) saveDialog();
    });
  }

  /* ================= 启动 ================= */
  RS.enableDrag(document.querySelector('.titlebar'), { ignore: 'button, input, .wbtn, .tb-btn, [data-nodrag]' });
  window.api.getState().then(s => {
    state = s;
    resetQuickForm();
    bind();
    render();
  });
  window.api.onState(s => {
    state = s;
    render();
    if (!$('#setMask').classList.contains('hidden')) syncSettingsUI();
  });
  window.api.onNav(v => switchView(v || 'today'));
  setInterval(() => { if (view === 'today' && document.querySelector('.tl-scroll')) render(); renderCounts(); }, 30000);
})();
