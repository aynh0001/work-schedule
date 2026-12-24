const { app, BrowserWindow, ipcMain, Tray, Menu, Notification, screen, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { Store, pad, dateStr, addDays } = require('./store');

/* ================= 基础状态 ================= */
let store;
let noteWin = null, mainWin = null, toastWin = null, tray = null;
let quitting = false;
let toastKey = null, toastTimer = null;
const snoozes = {};            // key -> 下次提醒时间戳
let moveTimer = null;
let dragState = null;          // 窗口拖动中：{ win, x, y, lx, ly }

const NOTE_W = 352;
const TOAST_W = 392;
const SOUND_LEAD_MIN = 30;        // 声音提醒默认从开始前 30 分钟开始（每条任务可用 soundLead 单独设置）
const SOUND_LEAD_MAX = 1440;      // 声音提前量最多 24 小时
const SOUND_REPEAT_MIN = 3;       // 没点「完成」时，每隔 3 分钟再次响铃提醒
const SOUND_REPEAT_MS = SOUND_REPEAT_MIN * 60000;
const RING_DURATION_MS = 30000;   // 每次响铃持续 30 秒（约 5 遍铃声），然后安静等下一轮
const OVERDUE_GRACE_MS = 30 * 60000; // 结束后 30 分钟内仍会提醒（过期未完成也按 3 分钟重复，最多到宽限期结束）

// 提醒窗里的铃声用 <audio> 播放；显式放开自动播放策略，保证没有用户点击时也能响
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const ICON = path.join(__dirname, '..', 'assets', 'icon.png');

/* 应用内部名用 ASCII 的 work-schedule：
   Linux 下 Electron 拿它设置 X11 的 WM_CLASS；之前用中文「工作日程」，X11 里会被桌面按 Latin-1 解成乱码，
   Dock / 任务栏就认不出这是 work-schedule.desktop，图标退成系统默认的“缺图标”，悬浮还显示 work-schedule。
   菜单和窗口上显示的中文名由 .desktop 的 Name=工作日程 决定，不受影响。 */
const _appDataDir = app.getPath('appData');
const _userDataBefore = app.getPath('userData');   // 默认是 ~/.config/工作日程；--user-data-dir 或测试脚本可能已改过
app.setName('work-schedule');
if (_userDataBefore === path.join(_appDataDir, '工作日程')) {
  // 改名后默认数据目录会变成 ~/.config/work-schedule，这里钉回原目录，老数据原样保留
  app.setPath('userData', _userDataBefore);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { showMain(); });
}

/* ================= 开机自启 ================= */
function autostartDir() {
  if (process.env.WORKNOTE_AUTOSTART_DIR) return process.env.WORKNOTE_AUTOSTART_DIR; // 测试用
  const cfg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(cfg, 'autostart');
}
function autostartPath() { return path.join(autostartDir(), 'work-schedule.desktop'); }

function autostartEnabled() {
  if (process.platform !== 'linux') {
    try { return !!app.getLoginItemSettings().openAtLogin; } catch (e) { return false; }
  }
  return fs.existsSync(autostartPath());
}

function autostartExec() {
  const exeDir = path.dirname(process.execPath);
  const startSh = path.join(exeDir, 'start.sh');   // 安装到 ~/apps/work-schedule 的布局
  if (fs.existsSync(startSh)) return `"${startSh}"`;
  if (process.defaultApp) return `"${process.execPath}" "${app.getAppPath()}" --no-sandbox --disable-gpu`;
  return `"${process.execPath}" --no-sandbox --disable-gpu`;
}

function setAutostart(on) {
  on = !!on;
  if (process.platform !== 'linux') {
    try {
      app.setLoginItemSettings({ openAtLogin: on, openAsHidden: false, path: process.execPath, args: process.defaultApp ? [app.getAppPath()] : [] });
      return { ok: true, enabled: autostartEnabled(), message: on ? '已设置为开机自动启动' : '已取消开机自动启动' };
    } catch (e) {
      return { ok: false, enabled: autostartEnabled(), message: '设置失败：' + e.message };
    }
  }
  const dir = autostartDir(), file = autostartPath();
  try {
    if (!on) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
      return { ok: true, enabled: false, message: '已取消开机自动启动' };
    }
    fs.mkdirSync(dir, { recursive: true });
    const content = [
      '[Desktop Entry]',
      'Type=Application',
      'Name=工作日程',
      'Comment=桌面便签与到点提醒',
      `Exec=${autostartExec()}`,
      'Icon=work-schedule',
      'Terminal=false',
      'X-GNOME-Autostart-enabled=true',
      ''
    ].join('\n');
    fs.writeFileSync(file, content, 'utf8');
    return { ok: true, enabled: true, message: `已开启开机自动启动（${file}）` };
  } catch (e) {
    return { ok: false, enabled: autostartEnabled(), message: '设置失败：' + e.message };
  }
}

/* ================= 工具 ================= */
function todayStr() { return dateStr(new Date()); }

function occursOn(ev, d) {
  if (!ev.date || d < ev.date) return false;
  if (d === ev.date) return true;
  if (ev.repeat === 'daily') return true;
  if (ev.repeat === 'weekly') return new Date(d + 'T00:00:00').getDay() === new Date(ev.date + 'T00:00:00').getDay();
  if (ev.repeat === 'monthly') return Number(d.slice(8, 10)) === Number(ev.date.slice(8, 10));
  return false;
}

function toMin(t) { const p = String(t || '0:0').split(':'); return (+p[0]) * 60 + (+p[1]); }

function eventsOn(d) {
  return store.data.events
    .filter(e => occursOn(e, d))
    .sort((a, b) => toMin(a.start) - toMin(b.start));
}

function publicState() {
  return { events: store.data.events, settings: store.data.settings };
}

function persist() { store.save(); }

function broadcast() {
  const s = publicState();
  [noteWin, mainWin].forEach(w => { if (w && !w.isDestroyed()) w.webContents.send('db:changed', s); });
  refreshTray();
}

/* ================= 桌面便签窗口 ================= */
function createNote() {
  const { workArea } = screen.getPrimaryDisplay();
  const s = store.data.settings;
  const pos = (s.pos && Number.isFinite(s.pos.x)) ? s.pos : { x: workArea.x + workArea.width - NOTE_W - 24, y: workArea.y + 56 };

  const onTop = s.noteTop !== false;
  noteWin = new BrowserWindow({
    width: NOTE_W, height: 520, x: Math.round(pos.x), y: Math.round(pos.y),
    // 用 toolbar 类型：KWin 的 Liquid Glass / 圆角描边等特效只作用于普通窗口，
    // 用普通窗口时透明圆角/边缘会被糊成一圈毛玻璃并带一圈黑描边（普通窗口仍可聚焦、可拖动，也能正常置顶/取消置顶）
    type: 'toolbar',
    frame: false, transparent: true, resizable: true, maximizable: false, minimizable: false,
    alwaysOnTop: onTop, skipTaskbar: true, hasShadow: false, show: false, icon: ICON,
    backgroundColor: '#00000000', title: '工作日程 · 桌面便签',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, additionalArguments: ['--win=note'] }
  });
  noteWin.setAlwaysOnTop(onTop, onTop ? 'screen-saver' : 'normal');
  if (onTop) { try { noteWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (e) {} }
  noteWin.loadFile(path.join(__dirname, 'renderer', 'note.html'));

  noteWin.once('ready-to-show', () => { if (store.data.settings.noteVisible) noteWin.showInactive(); });

  const rememberPos = () => {
    clearTimeout(moveTimer);
    moveTimer = setTimeout(() => {
      if (!noteWin || noteWin.isDestroyed()) return;
      const b = noteWin.getBounds();
      store.data.settings.pos = { x: b.x, y: b.y };
      persist();
    }, 250);
  };
  noteWin.on('move', rememberPos);
  noteWin.on('moved', rememberPos);
  noteWin.on('show', refreshTray);
  noteWin.on('hide', refreshTray);
  noteWin.on('closed', () => { noteWin = null; });
}

function applyNoteTop() {
  if (!noteWin || noteWin.isDestroyed()) return;
  const top = store.data.settings.noteTop !== false;
  noteWin.setAlwaysOnTop(top, top ? 'screen-saver' : 'normal');
  try { noteWin.setVisibleOnAllWorkspaces(top, { visibleOnFullScreen: true }); } catch (e) {}
}

function setNoteVisible(v) {
  store.data.settings.noteVisible = !!v;
  persist();
  if (!noteWin) { createNote(); return; }
  if (v) { noteWin.showInactive(); applyNoteTop(); }
  else noteWin.hide();
  refreshTray();
}

function toggleNote() {
  setNoteVisible(!(noteWin && noteWin.isVisible()));
  broadcast();
}

/* ================= 主窗口 ================= */
function createMain(showNow) {
  if (mainWin && !mainWin.isDestroyed()) return;
  mainWin = new BrowserWindow({
    width: 1240, height: 830, minWidth: 1040, minHeight: 680,
    frame: false, show: false, backgroundColor: '#eef0f5', title: '工作日程', icon: ICON,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, additionalArguments: ['--win=main'] }
  });
  mainWin.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWin.once('ready-to-show', () => { if (showNow) { mainWin.show(); mainWin.focus(); } });
  mainWin.on('close', (e) => { if (!quitting) { e.preventDefault(); mainWin.hide(); } });
  mainWin.on('closed', () => { mainWin = null; });
}

function showMain(view) {
  if (!mainWin || mainWin.isDestroyed()) createMain(true);
  else { if (mainWin.isMinimized()) mainWin.restore(); mainWin.show(); mainWin.focus(); }
  if (view) setTimeout(() => { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('nav', view); }, 260);
}

/* ================= 提醒弹窗 ================= */
function ensureToast() {
  if (toastWin && !toastWin.isDestroyed()) return toastWin;
  const { workArea } = screen.getPrimaryDisplay();
  toastWin = new BrowserWindow({
    width: TOAST_W, height: 190,
    x: workArea.x + workArea.width - TOAST_W - 22,
    y: workArea.y + workArea.height - 190 - 22,
    frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false,
    alwaysOnTop: true, skipTaskbar: true, hasShadow: false, show: false, focusable: true, icon: ICON,
    backgroundColor: '#00000000', title: '工作日程 · 提醒',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, additionalArguments: ['--win=toast'] }
  });
  toastWin.setAlwaysOnTop(true, 'screen-saver');
  try { toastWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (e) {}
  toastWin.loadFile(path.join(__dirname, 'renderer', 'toast.html'));
  toastWin.on('closed', () => { toastWin = null; });
  return toastWin;
}

function showToast(payload) {
  const w = ensureToast();
  toastKey = payload.key;
  const send = () => {
    if (w.isDestroyed()) return;
    w.webContents.send('toast:show', payload);
    // 不抢键盘焦点：每 3 分钟重复提醒时不会打断正在输入的内容；弹窗仍置顶、按钮可点
    w.showInactive();
    w.setAlwaysOnTop(true, 'screen-saver');
  };
  if (w.webContents.isLoading()) w.webContents.once('did-finish-load', send);
  else send();

  clearTimeout(toastTimer);
  // 响铃提醒：响铃结束后再留 5 秒自动收起；下一轮到点会重新弹出并响铃
  const life = payload.kind === 'overdue' ? 180000 : (payload.ring ? RING_DURATION_MS + 5000 : 120000);
  toastTimer = setTimeout(() => hideToast(), life);
}

function hideToast() {
  clearTimeout(toastTimer);
  toastKey = null;
  if (toastWin && !toastWin.isDestroyed()) {
    // 先让提醒窗停掉铃声并复位按钮，再隐藏窗口（隐藏的渲染进程里 <audio> 可能还会继续播）
    try { toastWin.webContents.send('toast:stop'); } catch (e) {}
    toastWin.hide();
  }
}

function notify(title, body, onClick) {
  if (process.env.WORKNOTE_NO_NOTIFY) return;   // 测试/截图时关闭系统通知，避免往真实桌面通知中心里塞测试消息
  if (!Notification.isSupported()) return;
  try {
    // 系统通知始终静音：是否响铃由每条任务自己的「声音提醒」开关决定，由提醒窗统一播放铃声，
    // 避免声音提醒关闭时系统通知还自己响一声
    const n = new Notification({ title, body, urgency: 'critical', timeoutType: 'never', icon: ICON, silent: true });
    n.on('click', onClick || (() => showMain()));
    n.show();
  } catch (e) { /* 某些 Linux 环境无通知服务，静默失败，弹窗仍然生效 */ }
}

/* 每条任务的声音提醒提前分钟数：老数据 / 非法值一律按默认 30 分钟处理 */
function soundLeadOf(ev) {
  const n = Math.round(Number(ev && ev.soundLead));
  if (!Number.isFinite(n) || n <= 0) return SOUND_LEAD_MIN;
  return Math.min(SOUND_LEAD_MAX, n);
}

/* ================= 提醒调度 ================= */
function fire(key, ev, d, kind) {
  store.data.fired[key] = Date.now();
  persist();

  const now = Date.now();
  const startMs = new Date(d + 'T' + ev.start + ':00').getTime();
  const minsLeft = Math.max(0, Math.round((startMs - now) / 60000));
  // 是否响铃：任务开启了声音提醒，并且已经进入它设置的「开始前 soundLead 分钟」窗口；过期未完成提醒也会响
  const ring = ev.sound !== false && (kind === 'overdue' || now >= startMs - soundLeadOf(ev) * 60000);
  const payload = {
    key, kind, id: ev.id, date: d,
    start: ev.start, end: ev.end, title: ev.title, loc: ev.loc || '',
    note: ev.note || '', type: ev.type || '其他', remind: ev.remind || 0, minsLeft,
    sound: ev.sound !== false, soundLead: soundLeadOf(ev), ring, repeatMin: SOUND_REPEAT_MIN
  };
  const body = [ev.loc, ev.note].filter(Boolean).join(' · ') || '点开查看详情';
  if (kind === 'before') {
    const lead = minsLeft > 0 ? `还有 ${minsLeft} 分钟 · ${body}` : `已到开始时间 · ${body}`;
    notify(`${ev.start} ${ev.title}`, lead, () => showMain());
  } else {
    notify(`已过时间未完成：${ev.title}`, `${ev.start}–${ev.end} · ${body}`, () => showMain());
  }
  showToast(payload);
}

function pruneFired() {
  const cut = Date.now() - 10 * 24 * 3600 * 1000;
  let changed = false;
  for (const k of Object.keys(store.data.fired)) {
    if (store.data.fired[k] < cut) { delete store.data.fired[k]; changed = true; }
  }
  if (changed) persist();
}

/* 清除某条任务（或某天某次）的提醒记录与「稍后提醒」，任务时间/完成状态变了就重新计算 */
function clearReminders(prefix, hideIfShowing) {
  for (const k of Object.keys(store.data.fired)) if (k.startsWith(prefix)) delete store.data.fired[k];
  for (const k of Object.keys(snoozes)) if (k.startsWith(prefix)) delete snoozes[k];
  if (hideIfShowing && toastKey && toastKey.startsWith(prefix)) hideToast();
}

function checkReminders() {
  const now = Date.now();
  const today = todayStr();
  const tomorrow = dateStr(addDays(new Date(), 1));

  for (const ev of store.data.events) {
    if (!ev.remind) continue; // 0 = 不提醒
    for (const d of [today, tomorrow]) {
      if (!occursOn(ev, d)) continue;
      if ((ev.doneDates || []).includes(d)) continue;

      const start = new Date(d + 'T' + ev.start + ':00').getTime();
      const end = new Date(d + 'T' + ev.end + ':00').getTime();
      if (Number.isNaN(start) || Number.isNaN(end)) continue;
      if (now > end + OVERDUE_GRACE_MS) continue;

      const key = ev.id + '|' + d + '|' + ev.start;
      const lateKey = key + '|late';
      const soundKey = key + '|sound';
      const beforeDue = start - ev.remind * 60000;
      const soundLead = soundLeadOf(ev);
      const soundDue = start - soundLead * 60000;   // 每条任务自己的开始前提前量（默认 30 分钟）
      const soundOn = ev.sound !== false;
      // 未点完成 → 排下一轮提醒（map 里存的是下次允许响铃的时间戳；超过 limit 就不再排）
      const armNext = (map, k, limit) => {
        const next = now + SOUND_REPEAT_MS;
        if (next <= limit) map[k] = next; else delete map[k];
      };

      // 开始前提醒 / 30 分钟声音提醒（只要还没结束就处理；进了 30 分钟窗口后由声音提醒接管并重复）
      if (now < end) {
        if (soundOn && now >= soundDue) {
          // 之前提前提醒登记的「稍后提醒」如果已经到点（尤其跨过了开始时间），仍照常补弹一次
          if (snoozes[key] && now >= snoozes[key] && (now >= start || store.data.fired[soundKey])) {
            delete snoozes[key];
            fire(key, ev, d, 'before');
            armNext(snoozes, soundKey, end - 1);   // 未完成则继续按间隔重复到任务结束
          } else {
            delete snoozes[key];   // 进入 30 分钟窗口，旧的提前提醒 / 稍后提醒作废，统一由下面的声音提醒负责
            let shouldFire = false;
            if (snoozes[soundKey]) {
              // 到下一轮时间（点了「知道了，本次静音」或者上一轮响完之后）：再次弹窗 + 响铃
              if (now >= snoozes[soundKey]) { delete snoozes[soundKey]; shouldFire = true; }
            } else if (!store.data.fired[soundKey]) {
              // 首次：到开始前 30 分钟（或新建时已经在 30 分钟内且还没开始）立即弹窗 + 响铃；
              // 同时写 fired[key]，这样「提前 15 分钟」这类更晚的提前量不会再重复弹一次
              if (now < start) { store.data.fired[key] = now; shouldFire = true; }
            } else if (now >= store.data.fired[soundKey] + SOUND_REPEAT_MS) {
              // 程序重启后内存里的下一轮时间丢了，按上次响铃时间补算，没完成仍然继续提醒
              shouldFire = true;
            }
            if (shouldFire) {
              fire(soundKey, ev, d, 'before');
              if (now >= start && !store.data.fired[key]) store.data.fired[key] = now;
              armNext(snoozes, soundKey, end - 1);   // 只要还没点完成 / 还没结束，每隔 3 分钟再提醒
            }
          }
        } else {
          // 常规开始前提醒（还没进 30 分钟窗口，或任务关闭了声音提醒）
          if (snoozes[key]) {
            if (now >= snoozes[key]) { delete snoozes[key]; fire(key, ev, d, 'before'); }
          } else if (now < start && now >= beforeDue && !store.data.fired[key]) {
            fire(key, ev, d, 'before');
          }
        }
      }

      // 结束后 5 分钟内仍未完成：弹过期提醒；开启声音提醒且没点完成的，在结束后 30 分钟内同样每隔 3 分钟再响
      if (now >= end) {
        delete snoozes[soundKey];   // 开始前 / 进行中的重复提醒到此为止，交接过期提醒
        const overdueLimit = end + OVERDUE_GRACE_MS;
        if (snoozes[lateKey]) {
          if (now >= snoozes[lateKey]) {
            delete snoozes[lateKey];
            fire(lateKey, ev, d, 'overdue');
            if (soundOn) armNext(snoozes, lateKey, overdueLimit);
          }
        } else if (now <= end + 5 * 60000 && !store.data.fired[lateKey]) {
          fire(lateKey, ev, d, 'overdue');
          if (soundOn) armNext(snoozes, lateKey, overdueLimit);
        } else if (soundOn && store.data.fired[lateKey] && now >= store.data.fired[lateKey] + SOUND_REPEAT_MS && now <= overdueLimit) {
          // 程序重启后恢复过期未完成的重复提醒
          fire(lateKey, ev, d, 'overdue');
          armNext(snoozes, lateKey, overdueLimit);
        }
      }
    }
  }
  pruneFired();
}

/* ================= 托盘 ================= */
function refreshTray() {
  if (!tray) return;
  const today = todayStr();
  const list = eventsOn(today);
  const todo = list.filter(e => !(e.doneDates || []).includes(today)).length;
  const hasDemo = store.data.events.some(e => e.demo);
  const visible = !!(noteWin && noteWin.isVisible());
  const themes = [['mist', '雾蓝'], ['mint', '薄荷青'], ['sakura', '樱花粉'], ['sun', '暖阳黄']];
  const curTheme = store.data.settings.noteTheme || 'mist';

  tray.setToolTip(`工作日程 · 今日 ${list.length} 项，待办 ${todo} 项`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `今天 ${list.length} 项 · 待办 ${todo} 项`, enabled: false },
    { type: 'separator' },
    { label: visible ? '收起桌面便签' : '显示桌面便签', click: toggleNote },
    { label: '便签颜色', submenu: themes.map(([id, name]) => ({
        label: name, type: 'radio', checked: curTheme === id,
        click: () => { store.data.settings.noteTheme = id; persist(); broadcast(); }
      })) },
    { label: '便签置顶', type: 'checkbox', checked: store.data.settings.noteTop !== false,
      click: (mi) => { store.data.settings.noteTop = mi.checked; persist(); applyNoteTop(); broadcast(); } },
    { label: '打开主窗口', click: () => showMain() },
    { type: 'separator' },
    { label: '清空示例数据', enabled: hasDemo, click: clearDemo },
    { label: '退出', click: () => { quitting = true; app.quit(); } }
  ]));
}

function createTray() {
  try {
    let img = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'tray.png'));
    if (img.isEmpty()) img = nativeImage.createFromPath(ICON);
    tray = new Tray(img);
    tray.on('click', toggleNote);
    tray.on('double-click', () => showMain());
    refreshTray();
  } catch (e) {
    console.warn('[tray] 不可用，将不创建托盘:', e.message);
    tray = null;
  }
}

function clearDemo() {
  store.data.events = store.data.events.filter(e => !e.demo);
  store.data.settings.seeded = false;
  persist();
  broadcast();
}

/* ================= IPC ================= */
function registerIpc() {
  ipcMain.handle('db:get', () => publicState());

  ipcMain.handle('db:save', (e, ev) => {
    const list = store.data.events;
    const now = Date.now();
    // 声音提醒开关与提前量：老数据没有字段时按“开启 / 30 分钟”处理；新保存的统一规范化
    const patch = Object.assign({}, ev);
    if ('sound' in patch) patch.sound = patch.sound !== false;
    if ('soundLead' in patch) patch.soundLead = soundLeadOf({ soundLead: patch.soundLead });
    if (ev.id) {
      const i = list.findIndex(x => x.id === ev.id);
      if (i >= 0) {
        const merged = Object.assign({}, list[i], patch, { updatedAt: now });
        if (merged.sound === undefined) merged.sound = true;
        merged.soundLead = soundLeadOf(merged);
        delete merged.demo; // 用户改过的示例数据就归自己了，清空示例时不再删掉
        list[i] = merged;
      } else {
        const rec = Object.assign({ doneDates: [], createdAt: now }, patch, { updatedAt: now });
        rec.sound = rec.sound !== false;
        rec.soundLead = soundLeadOf(rec);
        list.push(rec);
      }
      // 改了时间/日期/提醒设置后，旧触发记录与稍后提醒作废，新时间到点仍会提醒；正在弹的提醒也一起收起
      clearReminders(ev.id + '|', true);
    } else {
      const rec = Object.assign({ doneDates: [], createdAt: now }, patch, { updatedAt: now });
      rec.id = 'e-' + now.toString(36) + Math.random().toString(36).slice(2, 6);
      rec.sound = rec.sound !== false;
      rec.soundLead = soundLeadOf(rec);
      delete rec.demo;
      list.push(rec);
      // 修改了时间/日期后，旧的触发记录作废，保证新时间能重新提醒
      clearReminders(rec.id + '|', true);
    }
    persist(); broadcast();
    return { ok: true };
  });

  ipcMain.handle('db:remove', (e, id) => {
    store.data.events = store.data.events.filter(x => x.id !== id);
    clearReminders(id + '|', true);
    persist(); broadcast();
    return { ok: true };
  });

  ipcMain.handle('db:toggle', (e, { id, date }) => {
    const ev = store.data.events.find(x => x.id === id);
    if (!ev) return { ok: false };
    ev.doneDates = ev.doneDates || [];
    const i = ev.doneDates.indexOf(date);
    if (i >= 0) ev.doneDates.splice(i, 1);
    else ev.doneDates.push(date);
    if (i >= 0) {
      // 取消完成后允许重新提醒
      clearReminders(id + '|' + date + '|' + ev.start, false);
    } else {
      // 标记完成：正在响的铃声 / 弹窗立即停掉
      if (toastKey && toastKey.startsWith(id + '|' + date + '|')) hideToast();
      for (const k of Object.keys(snoozes)) if (k.startsWith(id + '|' + date + '|')) delete snoozes[k];
    }
    persist(); broadcast();
    return { ok: true, done: i < 0 };
  });

  ipcMain.handle('db:settings', (e, patch) => {
    const p = patch || {};
    Object.assign(store.data.settings, p);
    persist();
    // 立刻真正显示/隐藏便签窗口（之前只改设置，窗口没有跟着收起）
    if (Object.prototype.hasOwnProperty.call(p, 'noteVisible')) setNoteVisible(!!p.noteVisible);
    if (Object.prototype.hasOwnProperty.call(p, 'noteTop')) applyNoteTop();
    broadcast();
    return { ok: true };
  });

  ipcMain.handle('db:clearDemo', () => { clearDemo(); return { ok: true }; });

  ipcMain.handle('app:autostart', (e, on) => {
    if (on === undefined || on === null) {
      return { ok: true, enabled: autostartEnabled(), platform: process.platform, file: process.platform === 'linux' ? autostartPath() : '' };
    }
    return Object.assign({ platform: process.platform, file: process.platform === 'linux' ? autostartPath() : '' }, setAutostart(on));
  });

  /* 无边框窗口拖动：由渲染层把指针位移传过来，主进程直接改窗口坐标。
     不依赖系统的 app-region 拖拽区（在 Wayland / 某些桌面环境下会失效）。 */
  dragState = null;
  ipcMain.on('win:drag', (e, msg) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || win.isDestroyed()) return;
    const phase = msg && msg.phase;
    if (phase === 'start') {
      const b = win.getBounds();
      const st = { win, x: b.x, y: b.y, lx: b.x, ly: b.y, w: b.width, h: b.height };
      // 最大化时先还原，并让鼠标落在还原后标题栏相同的相对位置
      if (win.isMaximized()) {
        const cur = screen.getCursorScreenPoint();
        const nb = win.getNormalBounds();   // 还原后的尺寸（最大化时 getBounds 是全屏尺寸）
        const relX = b.width ? (cur.x - b.x) / b.width : 0.5;
        const relY = Math.max(0, Math.min(cur.y - b.y, 18));
        st.x = st.lx = Math.round(cur.x - relX * nb.width);
        st.y = st.ly = Math.round(cur.y - relY);
        st.w = nb.width; st.h = nb.height;
        // Linux(X11/KWin) 的 unmaximize 是异步的：立刻 setBounds 时窗口还是最大化状态会被忽略，
        // 之前因此出现过「已还原但尺寸仍是全屏」；等系统真正还原后再把位置和尺寸钉到位
        const place = () => {
          if (win.isDestroyed()) return;
          // 用 lx/ly（拖动中实时更新的最新位置）而不是初始 x/y：若 unmaximize 还没真正完成时
          // 已经收到了 move，等还原完成后再按最新位置落位，避免“还原后又弹回原位”
          win.setBounds({ x: st.lx, y: st.ly, width: st.w, height: st.h }, false);
        };
        win.unmaximize();
        if (win.isMaximized()) win.once('unmaximize', place); else place();
      }
      dragState = st;
    } else if (phase === 'move') {
      if (!dragState || dragState.win !== win) return;
      const nx = dragState.x + Math.round(+msg.dx || 0);
      const ny = dragState.y + Math.round(+msg.dy || 0);
      if (nx === dragState.lx && ny === dragState.ly) return;
      dragState.lx = nx; dragState.ly = ny;
      // 同上：用 setBounds 固定宽高，避免拖动过程中窗口不断变大
      win.setBounds({ x: nx, y: ny, width: dragState.w, height: dragState.h }, false);
    } else if (phase === 'end') {
      if (!dragState || dragState.win !== win) return;
      const st = dragState;
      dragState = null;
      // 部分窗口管理器（如 KWin 最大化还原动画期间）会吞掉过渡中的 setBounds：
      // 松手后若窗口还没落到最后一次拖动的位置，补几次直到落位（用户又开始新拖动就放弃）
      const settle = (tries) => {
        if (win.isDestroyed()) return;
        if (dragState && dragState.win === win) return;
        const cur = win.getBounds();
        if (cur.x === st.lx && cur.y === st.ly && cur.width === st.w && cur.height === st.h) return;
        win.setBounds({ x: st.lx, y: st.ly, width: st.w, height: st.h }, false);
        if (tries > 0) setTimeout(() => settle(tries - 1), 130);
      };
      setTimeout(() => settle(3), 90);
      const b = win.getBounds();
      if (win === noteWin) { store.data.settings.pos = { x: b.x, y: b.y }; persist(); }
    }
  });

  ipcMain.handle('win:openMain', (e, view) => { showMain(view); return { ok: true }; });
  ipcMain.handle('win:min', () => { if (mainWin) mainWin.minimize(); });
  ipcMain.handle('win:max', () => { if (mainWin) { mainWin.isMaximized() ? mainWin.unmaximize() : mainWin.maximize(); } });
  ipcMain.handle('win:close', () => {
    if (tray) { if (mainWin) mainWin.hide(); }
    else { quitting = true; app.quit(); }   // 没有托盘时直接退出，避免窗口藏起来找不到
  });
  ipcMain.handle('app:quit', () => { quitting = true; app.quit(); });

  /* 便签自适应高度 */
  ipcMain.handle('note:size', (e, size) => {
    if (!noteWin || noteWin.isDestroyed()) return;
    const w = Math.max(200, Math.round(size.w || NOTE_W));
    const h = Math.max(30, Math.round(size.h || 100));
    const b = noteWin.getBounds();
    if (b.width !== w || b.height !== h) {
      noteWin.setBounds({ x: b.x, y: b.y, width: w, height: h }, false);
      store.data.settings.pos = { x: b.x, y: b.y };
    }
  });

  ipcMain.handle('toast:size', (e, size) => {
    if (!toastWin || toastWin.isDestroyed()) return;
    const { workArea } = screen.getPrimaryDisplay();
    const h = Math.max(80, Math.round(size.h || 180));
    const w = Math.round(size.w || TOAST_W);
    toastWin.setBounds({ x: workArea.x + workArea.width - w - 22, y: workArea.y + workArea.height - h - 22, width: w, height: h }, false);
  });

  ipcMain.handle('toast:close', () => { hideToast(); });
  ipcMain.handle('toast:snooze', (e, { key, minutes }) => {
    if (key) snoozes[key] = Date.now() + (minutes || 10) * 60000;
    hideToast();
    return { ok: true };
  });
  ipcMain.handle('toast:done', (e, { key, id, date }) => {
    const ev = store.data.events.find(x => x.id === id);
    if (ev) {
      ev.doneDates = Array.from(new Set([...(ev.doneDates || []), date]));
      // 点了「标记完成」= 不用再提醒了：把这次任务之后所有排队中的重复响铃 / 稍后提醒都清掉
      const prefix = id + '|' + date + '|';
      for (const k of Object.keys(snoozes)) if (k.startsWith(prefix)) delete snoozes[k];
      persist(); broadcast();
    }
    hideToast();
    return { ok: true };
  });
}

/* ================= 启动 ================= */
app.whenReady().then(() => {
  app.setAppUserModelId('com.worknote.schedule');
  store = new Store(app.getPath('userData'));
  if (store.firstRun) persist();

  registerIpc();
  createTray();
  createNote();

  // 首次运行展示一次主窗口，让人知道工具长什么样；之后只在托盘和便签里
  if (store.firstRun) createMain(true);

  if (!process.env.WORKNOTE_NO_AUTO_REMIND) {   // 端到端测试时关闭自动轮询，避免干扰用例
    setInterval(checkReminders, 15000);
    setTimeout(checkReminders, 2500);
  }
});

app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => {
  if (!tray) app.quit(); // 没有托盘时，关掉窗口就退出，避免“隐身”
});
app.on('activate', () => showMain());

/* 开发/验证辅助：供截图脚本调用（正常运行时不使用） */
module.exports = {
  __debug: {
    getWindows: () => ({ noteWin, mainWin, toastWin }),
    showMain, showToast, hideToast, toggleNote, clearDemo, checkReminders,
    getStore: () => store, getSnoozes: () => snoozes, getTray: () => tray, getToastKey: () => toastKey,
    autostartEnabled, setAutostart
  }
};
