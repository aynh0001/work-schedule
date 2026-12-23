/* 开发辅助脚本：自动截取各个界面，用于核对 UI（不参与正常运行）
   用法：electron scripts/shot.js  （需要环境变量 WORKNOTE_SHOT 指定输出目录） */
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const outDir = process.env.WORKNOTE_SHOT || path.join(__dirname, '..', 'shots');

/* 用独立的开发数据目录，避免动到真实数据 */
const devData = path.join(__dirname, '..', '.dev-data');
process.env.WORKNOTE_NO_NOTIFY = '1';   // 截图测试不往真实系统通知中心里发消息
process.env.WORKNOTE_AUTOSTART_DIR = path.join(__dirname, '..', '.dev-autostart');
try { fs.rmSync(devData, { recursive: true, force: true }); } catch (e) {}
app.setPath('userData', devData);

const { __debug } = require('../src/main.js');
const wait = ms => new Promise(r => setTimeout(r, ms));

async function cap(win, name) {
  if (!win || win.isDestroyed()) { console.log('skip (no window):', name); return; }
  const img = await win.webContents.capturePage();
  const buf = img.toPNG();
  fs.writeFileSync(path.join(outDir, name), buf);
  console.log('shot:', name, img.getSize());
}

app.whenReady().then(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  await wait(2600);
  const w = __debug.getWindows();
  console.log('windows:', Object.keys(w).filter(k => w[k]).join(','));

  // 1) 桌面便签（展开）
  w.noteWin.showInactive();
  await wait(900);
  await cap(w.noteWin, 'note.png');

  // 1b) 其余便签配色（雾蓝为默认，已在上图）
  for (const t of ['mint', 'sakura', 'sun']) {
    await w.noteWin.webContents.executeJavaScript(`window.api.setSettings({noteTheme:'${t}'})`);
    await wait(800);
    await cap(w.noteWin, 'note-' + t + '.png');
  }
  await w.noteWin.webContents.executeJavaScript("window.api.setSettings({noteTheme:'mist'})");
  await wait(600);

  // 1c) 便签上展开「记一条待办」表单
  await w.noteWin.webContents.executeJavaScript("document.getElementById('btnAdd').click()");
  await wait(700);
  await cap(w.noteWin, 'note-add.png');
  await w.noteWin.webContents.executeJavaScript("document.getElementById('a-cancel').click()");
  await wait(300);

  // 1c) 便签上展开「记一条待办」表单
  await w.noteWin.webContents.executeJavaScript("document.getElementById('btnAdd').click()");
  await wait(700);
  await cap(w.noteWin, 'note-add.png');
  await w.noteWin.webContents.executeJavaScript("document.getElementById('a-cancel').click()");
  await wait(300);

  // 2) 主窗口：日 / 月 / 全部 / 弹窗
  __debug.showMain();
  await wait(1800);
  const mw = __debug.getWindows().mainWin;
  await cap(mw, 'main-day.png');

  await mw.webContents.executeJavaScript("document.querySelector('.nav-item[data-view=month]').click()");
  await wait(700);
  await cap(mw, 'main-month.png');

  await mw.webContents.executeJavaScript("document.querySelector('.nav-item[data-view=all]').click()");
  await wait(700);
  await cap(mw, 'main-all.png');

  await mw.webContents.executeJavaScript("document.querySelector('.nav-item[data-view=today]').click(); document.getElementById('btnNew').click(); document.getElementById('d-start').value='14:00'; document.getElementById('d-end').value='16:00'; document.getElementById('d-start').dispatchEvent(new Event('input'));");
  await wait(800);
  await cap(mw, 'main-dialog.png');
  await mw.webContents.executeJavaScript("document.getElementById('dgCancel').click()");
  await wait(300);

  // 2b) 设置弹窗
  await mw.webContents.executeJavaScript("document.getElementById('btnSettings').click()");
  await wait(600);
  await cap(mw, 'main-settings.png');
  await mw.webContents.executeJavaScript("document.getElementById('setDone').click()");
  await wait(300);

  // 2b) 设置弹窗
  await mw.webContents.executeJavaScript("document.getElementById('btnSettings').click()");
  await wait(600);
  await cap(mw, 'main-settings.png');
  await mw.webContents.executeJavaScript("document.getElementById('setDone').click()");
  await wait(300);

  // 3) 到点提醒弹窗（走真实提醒链路：塞两条测试事件 → checkReminders 触发）
  const store = __debug.getStore();
  const pad = n => String(n).padStart(2, '0');
  const hm = d => pad(d.getHours()) + ':' + pad(d.getMinutes());
  const today = new Date();
  const ds = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;

  const mk = (o) => Object.assign({ date: ds, loc: '', type: '其他', note: '', remind: 30, repeat: 'none', doneDates: [], source: '测试' }, o);
  store.data.events.push(mk({
    id: 'shot-before', start: hm(new Date(Date.now() + 20 * 60000)), end: hm(new Date(Date.now() + 50 * 60000)),
    title: '夜间值班', loc: '一号楼值班室', note: '记得带钥匙和巡检表，与王工交接 UPS 状态', type: '值班'
  }));
  __debug.checkReminders();
  await wait(1300);
  await cap(__debug.getWindows().toastWin, 'toast-before.png');

  store.data.events.push(mk({
    id: 'shot-overdue', start: hm(new Date(Date.now() - 80 * 60000)), end: hm(new Date(Date.now() - 2 * 60000)),
    title: '客户对接电话', loc: '张经理 · 138****6621', type: '对接沟通'
  }));
  __debug.checkReminders();
  await wait(1300);
  await cap(__debug.getWindows().toastWin, 'toast-overdue.png');
  __debug.hideToast();
  // 复原测试数据，避免污染
  store.data.events = store.data.events.filter(e => e.id !== 'shot-before' && e.id !== 'shot-overdue');

  // 4) 便签收起成小条
  __debug.getWindows().noteWin.webContents.executeJavaScript("window.api.setSettings({collapsed:true})");
  await wait(1000);
  await cap(w.noteWin, 'note-collapsed.png');
  __debug.getWindows().noteWin.webContents.executeJavaScript("window.api.setSettings({collapsed:false})");

  await wait(400);
  console.log('done');
  app.exit(0);
});
