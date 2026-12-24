/* 桌面便签逻辑 */
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MAX_ROWS = 8; // 便签上最多直接列 8 条，更多的提示去主窗口看

  let state = null;
  let lastSize = '';
  let addOpen = false;
  let confirmArmed = false;
  let rows = []; // 当前展示的待办（含日期与状态）

  /* ---------- 便签配色 ---------- */
  const THEMES = [
    ['mist', '雾蓝'],
    ['mint', '薄荷青'],
    ['sakura', '樱花粉'],
    ['sun', '暖阳黄']
  ];
  const themeOf = () => {
    const t = state && state.settings && state.settings.noteTheme;
    return THEMES.some(x => x[0] === t) ? t : 'mist';
  };
  const themeName = t => (THEMES.find(x => x[0] === t) || THEMES[0])[1];

  /* ---------- 尺寸自适应 ---------- */
  function measure() {
    // 同步测量，不走 requestAnimationFrame：窗口被遮挡/隐藏时 Chromium 会暂停 rAF 和 ResizeObserver 回调，
    // 等窗口再显示时尺寸就停在旧值；同步读 offsetHeight 会强制布局，任何情况下都能算准
    const collapsed = document.body.classList.contains('collapsed');
    const el = collapsed ? $('#bar') : $('#note');
    if (!el) return;
    const w = collapsed ? 302 : 352;
    // 窗口边界与纸面/小条完全重合（没有透明外边距），否则 KDE 的 Liquid Glass 等特效会把透明边糊成一圈毛玻璃
    const h = Math.ceil(el.offsetHeight);
    // 把当前窗口实际宽高也算进 key：万一被系统/窗口管理器改大了，下一次测量能立刻纠正回来
    const key = w + 'x' + h + '@' + window.innerWidth + 'x' + window.innerHeight;
    if (key !== lastSize) { lastSize = key; window.api.noteSize({ w, h }); }
  }

  /* ---------- 待办列表：只列未完成且未过期的（今天还没结束的 + 之后快到的；过期的不在便签上显示） ---------- */
  function isRealDate(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    if (!m) return false;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3];
  }

  function pendingList(events, today) {
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const horizon = RS.addDays(today, 60);   // 往后看 60 天
    const out = [];

    (events || []).forEach(ev => {
      if (!ev.date) return;
      if (!ev.repeat || ev.repeat === 'none') {
        if (ev.date < today || ev.date > horizon) return;          // 过期（含今天已结束）不显示
        if (RS.isDone(ev, ev.date)) return;
        if (ev.date === today && nowMin > RS.toMin(ev.end)) return;
        out.push({ ev, date: ev.date, status: RS.statusOf(ev, ev.date) });
        return;
      }
      // 重复事项：从今天（或起始日）往后展开，历史不补；今天已结束的那次也不显示
      for (let d = ev.date < today ? today : ev.date; d <= horizon; d = RS.addDays(d, 1)) {
        if (!RS.occursOn(ev, d) || RS.isDone(ev, d)) continue;
        if (d === today && nowMin > RS.toMin(ev.end)) continue;
        out.push({ ev, date: d, status: RS.statusOf(ev, d) });
      }
    });

    return out.sort((a, b) => a.date === b.date
      ? RS.toMin(a.ev.start) - RS.toMin(b.ev.start)
      : a.date.localeCompare(b.date));
  }

  function dayLabel(date, today) {
    if (date === today) return '今天';
    if (date === RS.addDays(today, 1)) return '明天';
    const p = date.split('-');
    return (+p[1]) + '/' + (+p[2]) + ' ' + RS.dowOf(date);
  }

  const PERSON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';

  /* ---------- 渲染 ---------- */
  function render() {
    if (!state) return;
    const today = RS.todayStr();
    const collapsed = !!state.settings.collapsed;
    document.body.classList.toggle('collapsed', collapsed);

    /* --- 配色主题 --- */
    const theme = themeOf();
    if (document.body.dataset.theme !== theme) document.body.dataset.theme = theme;
    $('#btnTheme').title = `换便签颜色（当前：${themeName(theme)}）`;

    /* --- 置顶状态 --- */
    const top = state.settings.noteTop !== false;
    $('#btnTop').classList.toggle('on', top);
    $('#btnTop').title = top ? '便签已置顶 · 点击取消置顶' : '便签未置顶 · 点击置顶';

    rows = pendingList(state.events, today);
    const nowItem = rows.find(r => r.status === 'doing');
    const nextItem = rows.find(r => r.status === 'todo');

    /* --- 顶部日期 --- */
    $('#date').innerHTML = esc(RS.fmtMD(today)) + ' <span>' + RS.dowOf(today) + '</span>';
    $('#meta').textContent = rows.length ? `${rows.length} 项待办` : '暂无待办安排';

    /* --- 待办列表 --- */
    const list = $('#list');
    if (!rows.length) {
      list.innerHTML = '<li class="empty">暂无待办安排</li>';
    } else {
      list.innerHTML = rows.slice(0, MAX_ROWS).map(({ ev, date, status }) => {
        const cls = status === 'doing' ? 'now' : (nextItem && ev === nextItem.ev && date === nextItem.date) ? 'next' : '';
        const badge = status === 'doing' ? '<span class="li-badge">进行中</span>' : '';
        const contact = ev.loc ? `<div class="li-sub">${PERSON_SVG}<span>${esc(ev.loc)}${ev.note ? ' · ' + esc(ev.note) : ''}</span></div>` : '';
        return `<li class="${cls}">
          <button class="ck" data-ck="${esc(ev.id)}" data-date="${esc(date)}" title="标记完成"></button>
          <div class="li-when">
            <span class="li-time">${esc(ev.start)}–${esc(ev.end)}</span>
            <span class="li-date">${esc(dayLabel(date, today))}</span>
          </div>
          <div class="li-main" data-open="1">
            <div class="li-tx">${esc(ev.title)}</div>
            ${contact}
          </div>
          ${badge}
        </li>`;
      }).join('');
    }

    /* --- 超出 8 条时的提示 --- */
    const foot = $('#foot');
    if (rows.length > MAX_ROWS) {
      foot.textContent = `还有 ${rows.length - MAX_ROWS} 项待办，打开主窗口查看全部`;
      foot.style.display = 'block';
    } else {
      foot.style.display = 'none';
    }

    /* --- 收起小条 --- */
    const dot = $('#barDot'), tx = $('#barTx');
    dot.className = 'dot';
    if (nowItem) {
      dot.classList.add('now');
      tx.innerHTML = `进行中 ${esc(nowItem.ev.start)} ${esc(nowItem.ev.title)}`;
    } else if (nextItem) {
      const dl = dayLabel(nextItem.date, today);
      tx.innerHTML = `下一项 ${dl === '今天' ? '' : esc(dl) + ' '}${esc(nextItem.ev.start)} ${esc(nextItem.ev.title)}`;
    } else {
      tx.textContent = '暂无待办安排';
    }

    measure();
  }

  /* ---------- 快速记一条 ---------- */
  const TITLE_RULES = [
    [/值班|值守/, '值班'],
    [/会|评审|培训|复盘/, '会议'],
    [/巡检|现场|验收|割接|演练|维修|支持/, '现场支持'],
    [/电话|对接|回访|沟通|汇报/, '对接沟通']
  ];
  const guessType = t => (TITLE_RULES.find(([re]) => re.test(t)) || [null, '其他'])[1];

  function openAdd() {
    if (state.settings.collapsed) window.api.setSettings({ collapsed: false });
    addOpen = true; confirmArmed = false;
    $('#addBox').style.display = 'flex';
    $('#addToggle').style.display = 'none';
    $('#a-hint').classList.remove('show');
    $('#a-save').textContent = '记下';
    $('#a-date').value = RS.todayStr();
    if (!$('#a-start').value) {
      const now = new Date();
      const m = now.getMinutes();
      const nextHalf = (m < 30 ? 30 : 60);
      const s = new Date(now.getTime()); s.setMinutes(nextHalf, 0, 0);
      $('#a-start').value = RS.pad(s.getHours()) + ':' + RS.pad(s.getMinutes());
      const e = new Date(s.getTime() + 60 * 60000);
      $('#a-end').value = RS.pad(e.getHours()) + ':' + RS.pad(e.getMinutes());
    }
    $('#a-title').value = ''; $('#a-loc').value = '';
    setTimeout(() => $('#a-title').focus(), 30);
    measure();
  }

  function closeAdd() {
    addOpen = false;
    $('#addBox').style.display = 'none';
    $('#addToggle').style.display = 'flex';
    measure();
  }

  function hint(msg) {
    const el = $('#a-hint');
    el.textContent = msg;
    el.classList.add('show');
  }

  async function saveAdd() {
    const s = RS.normTime($('#a-start').value);
    const e = RS.normTime($('#a-end').value);
    const title = $('#a-title').value.trim();
    const day = $('#a-date').value || RS.todayStr();
    if (!isRealDate(day)) return hint('日期不对，重新选一下日期');
    if (!s || !e) return hint('时间格式不对，写成 14:00 这样（写 1400 也可以）');
    if (RS.toMin(e) <= RS.toMin(s)) return hint('结束时间要晚于开始时间');
    if (!title) { $('#a-title').focus(); return hint('还没写要做什么'); }

    const hit = RS.conflictOf(state.events, day, s, e);
    if (hit.length && !confirmArmed) {
      confirmArmed = true;
      $('#a-save').textContent = '仍然记下';
      return hint(`这段时间已有：${hit.map(x => x.title + ' ' + x.start + '–' + x.end).join('、')}，重叠了，确定要记吗？`);
    }

    await window.api.saveEvent({
      date: day, start: s, end: e, title,
      loc: $('#a-loc').value.trim(),
      type: guessType(title), remind: 30, sound: true, soundLead: 30, repeat: 'none', note: '', source: '便签'
    });
    $('#a-save').textContent = '记下';
    closeAdd();
  }

  /* ---------- 拖动窗口：整张便签（标题、空白处、列表）都能拖 ---------- */
  RS.enableDrag($('#note'), { ignore: 'button, input, a, .li-main, .note-add, .add, [data-nodrag]' });
  let barDragged = false;
  RS.enableDrag($('#bar'), {
    threshold: 4,
    onEnd: (moved) => { if (moved) { barDragged = true; setTimeout(() => { barDragged = false; }, 400); } }
  });

  /* ---------- 事件绑定 ---------- */
  document.addEventListener('click', (ev) => {
    const ck = ev.target.closest('[data-ck]');
    if (ck) { window.api.toggleDone(ck.dataset.ck, ck.dataset.date || RS.todayStr()); return; }
    if (ev.target.closest('[data-open]')) { window.api.openMain(); return; }
  });

  $('#btnCollapse').addEventListener('click', () => window.api.setSettings({ collapsed: true }));
  $('#btnMain').addEventListener('click', () => window.api.openMain());
  $('#btnTop').addEventListener('click', () => window.api.setSettings({ noteTop: !(state.settings.noteTop !== false) }));
  $('#btnTheme').addEventListener('click', () => {
    const i = THEMES.findIndex(x => x[0] === themeOf());
    const next = THEMES[(i + 1) % THEMES.length][0];
    window.api.setSettings({ noteTheme: next });
  });
  $('#btnAdd').addEventListener('click', openAdd);
  $('#addToggle').addEventListener('click', openAdd);
  $('#a-cancel').addEventListener('click', closeAdd);
  $('#a-save').addEventListener('click', saveAdd);
  $('#a-title').addEventListener('keydown', e => { if (e.key === 'Enter') saveAdd(); });
  $('#a-loc').addEventListener('keydown', e => { if (e.key === 'Enter') saveAdd(); });
  ['#a-start', '#a-end', '#a-date'].forEach(sel => $(sel).addEventListener('input', () => { confirmArmed = false; $('#a-save').textContent = '记下'; }));
  $('#bar').addEventListener('click', () => {
    if (barDragged) { barDragged = false; return; }   // 刚才是在拖小条，不是点击展开
    window.api.setSettings({ collapsed: false });
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && addOpen) closeAdd(); });

  /* ---------- 尺寸自适应：内容一变（待办增删、输入框/提示出现、收起展开）就重新贴合高度） ---------- */
  function watchSize() {
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => measure());
      ['#note', '#bar'].forEach(sel => { const el = $(sel); if (el) ro.observe(el); });
    }
    // 用 MutationObserver 监听纸面内容变化（增删待办、展开/收起表单、提示出现、换色等），
    // 它作为微任务总会执行，不受窗口遮挡导致的渲染节流影响
    if (typeof MutationObserver === 'function' && $('#wrap')) {
      const mo = new MutationObserver(() => measure());
      mo.observe($('#wrap'), { subtree: true, childList: true, attributes: true, characterData: true });
      mo.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-theme'] });
    }
    window.addEventListener('resize', measure);
    document.addEventListener('visibilitychange', measure);
  }

  /* ---------- 启动 ---------- */
  watchSize();
  window.api.getState().then(s => { state = s; render(); });
  window.api.onState(s => { state = s; render(); });
  setInterval(() => render(), 30000);
})();
