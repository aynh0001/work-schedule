/* 渲染进程共用的小工具（挂在 window.RS 上） */
(function () {
  const TYPES = { '值班': 'red', '会议': 'blue', '现场支持': 'teal', '对接沟通': 'purple', '其他': 'amber' };
  const DOW = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  const pad = n => String(n).padStart(2, '0');
  const todayStr = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const toMin = t => { const p = String(t || '0:0').split(':'); return (+p[0]) * 60 + (+(p[1] || 0)); };
  const addDays = (str, n) => { const d = new Date(str + 'T00:00:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const parseDate = str => new Date(str + 'T00:00:00');
  const dowOf = str => DOW[parseDate(str).getDay()];
  const fmtMD = str => { const d = parseDate(str); return (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日'; };
  const fmtMDshort = str => { const d = parseDate(str); return (d.getMonth() + 1) + '月' + d.getDate() + '日'; };
  const durMin = ev => Math.max(0, toMin(ev.end) - toMin(ev.start));
  const durText = min => { const h = Math.floor(min / 60), m = min % 60; return (h ? h + ' 小时' : '') + (m ? (h ? ' ' : '') + m + ' 分钟' : '') || '0 分钟'; };

  /* 标准化时间输入：9 / 900 / 9:0 / 09:00 / 0930 → "09:00"，非法返回 null */
  function normTime(v) {
    v = String(v || '').trim().replace(/[：.]/g, ':');
    if (!v) return null;
    let h, m;
    if (v.includes(':')) { const p = v.split(':'); h = parseInt(p[0], 10); m = parseInt(p[1] || '0', 10); }
    else if (/^\d{3,4}$/.test(v)) { h = parseInt(v.slice(0, v.length - 2), 10); m = parseInt(v.slice(-2), 10); }
    else if (/^\d{1,2}$/.test(v)) { h = parseInt(v, 10); m = 0; }
    else return null;
    if (!(h >= 0 && h <= 23 && m >= 0 && m <= 59)) return null;
    return pad(h) + ':' + pad(m);
  }

  function occursOn(ev, d) {
    if (!ev.date || d < ev.date) return false;
    if (d === ev.date) return true;
    if (ev.repeat === 'daily') return true;
    if (ev.repeat === 'weekly') return parseDate(d).getDay() === parseDate(ev.date).getDay();
    if (ev.repeat === 'monthly') return Number(d.slice(8, 10)) === Number(ev.date.slice(8, 10));
    return false;
  }

  function eventsOn(events, d) {
    return (events || []).filter(e => occursOn(e, d)).sort((a, b) => toMin(a.start) - toMin(b.start));
  }

  function isDone(ev, d) { return (ev.doneDates || []).includes(d); }

  /* done | overdue | doing | todo */
  function statusOf(ev, d) {
    if (isDone(ev, d)) return 'done';
    const today = todayStr();
    if (d < today) return 'overdue';
    if (d > today) return 'todo';
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    if (nowMin > toMin(ev.end)) return 'overdue';
    if (nowMin >= toMin(ev.start)) return 'doing';
    return 'todo';
  }

  const STATUS_TEXT = { done: '已完成', overdue: '已过期', doing: '进行中', todo: '待开始' };

  function conflictOf(events, date, start, end, exceptId) {
    return (events || []).filter(e =>
      e.id !== exceptId && occursOn(e, date) &&
      toMin(start) < toMin(e.end) && toMin(end) > toMin(e.start)
    );
  }

  /* 无边框窗口拖动：不依赖 CSS 拖拽区（-webkit-app-region 在 Wayland / 某些桌面环境下会失效），
     改为监听指针按下 + 位移，把位移交给主进程移动窗口。
     el 内命中 ignore 选择器的元素（按钮、输入框等）按下时不触发拖动。 */
  function enableDrag(el, opts) {
    if (!el) return;
    const o = opts || {};
    const ignore = o.ignore || 'button, input, textarea, select, a, [data-nodrag]';
    const threshold = o.threshold == null ? 3 : o.threshold;
    let pid = null, sx = 0, sy = 0, moved = false, raf = 0, lx = 0, ly = 0;

    const reset = () => {
      if (pid === null) return null;
      const wasMoved = moved;
      // 松开时把还没发出去的最后一帧位移补发，避免快速拖一下没反应
      if (raf) { cancelAnimationFrame(raf); raf = 0; if (wasMoved) window.api.dragMove(lx, ly); }
      pid = null; moved = false;
      el.classList.remove('dragging');
      window.api.dragEnd();
      return wasMoved;
    };

    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.isPrimary === false) return;
      if (e.target && e.target.closest && e.target.closest(ignore)) return;
      pid = e.pointerId; sx = e.screenX; sy = e.screenY; moved = false; raf = 0; lx = 0; ly = 0;
      try { el.setPointerCapture(pid); } catch (err) { /* 合成事件没有真实指针，忽略 */ }
    });

    el.addEventListener('pointermove', (e) => {
      if (pid === null || e.pointerId !== pid) return;
      const dx = e.screenX - sx, dy = e.screenY - sy;
      if (!moved) {
        if (Math.abs(dx) + Math.abs(dy) < threshold) return;   // 手抖不算拖动，保证还能当点击用
        moved = true;
        el.classList.add('dragging');
        window.api.dragStart();
        if (o.onStart) o.onStart();
      }
      lx = dx; ly = dy;
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (moved) window.api.dragMove(lx, ly); });
      e.preventDefault();
    });

    const onUp = (e) => {
      if (pid === null || e.pointerId !== pid) return;
      const wasMoved = reset();
      if (o.onEnd) o.onEnd(!!wasMoved);
    };
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    el.addEventListener('lostpointercapture', onUp);
  }

  window.RS = {
    TYPES, pad, todayStr, toMin, addDays, parseDate, dowOf, fmtMD, fmtMDshort,
    durMin, durText, normTime, occursOn, eventsOn, isDone, statusOf, STATUS_TEXT, conflictOf,
    colorOf: ev => TYPES[ev.type] || 'amber', enableDrag
  };
})();
