/* 真实 Electron 端到端验收（独立数据目录，不影响真实数据）
   运行：electron scripts/e2e-test.js --no-sandbox --disable-gpu */
process.env.WORKNOTE_NO_AUTO_REMIND = '1'; // 关闭自动轮询，全部由用例手动触发，避免干扰
process.env.WORKNOTE_NO_NOTIFY = '1';      // 关闭系统通知，避免测试消息留在真实桌面的通知中心里

const { app } = require('electron');
const path = require('path');
const fs = require('fs');

const root = path.join(__dirname, '..');
const testData = path.join(root, '.dev-test-data');
process.env.WORKNOTE_AUTOSTART_DIR = path.join(root, '.dev-autostart'); // 测试开机自启写入独立目录，不动真实的 ~/.config/autostart
fs.rmSync(process.env.WORKNOTE_AUTOSTART_DIR, { recursive: true, force: true });
fs.rmSync(testData, { recursive: true, force: true });
app.setPath('userData', testData);

const { __debug } = require('../src/main.js');
const wait = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name); console.log('  ✗ ' + name + (extra != null ? ' — ' + extra : '')); }
}
function eq(name, actual, expected) { check(name, JSON.stringify(actual) === JSON.stringify(expected), `实际 ${JSON.stringify(actual)}，期望 ${JSON.stringify(expected)}`); }
function section(t) { console.log('\n## ' + t); }

const pad = n => String(n).padStart(2, '0');
const dstr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const at = off => { const d = new Date(Date.now() + off * 60000); return { d: dstr(d), hm: hm(d) }; };

app.whenReady().then(async () => {
  await wait(2600);
  const wins = () => __debug.getWindows();
  const js = (w, code) => w.webContents.executeJavaScript(code);
  const click = (w, sel) => js(w, `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
  const setVal = (w, sel, val) => js(w, `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.value = ${JSON.stringify(val)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const setSel = (w, sel, val) => js(w, `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.value = ${JSON.stringify(val)}; el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  const getState = w => js(w, 'window.api.getState()');
  const noteWin = wins().noteWin, mainWin = wins().mainWin;
  const store = __debug.getStore();

  try {
    /* ================= 1. 启动 ================= */
    section('启动与初始状态');
    check('便签窗口已创建', !!noteWin);
    check('主窗口首次运行已打开', !!mainWin);
    eq('应用内部名为 ASCII（Linux WM_CLASS 才能关联到 work-schedule.desktop）', app.getName(), 'work-schedule');
    eq('应用改名后测试数据目录仍隔离（没被改回真实目录）', app.getPath('userData'), testData);
    eq('package.json 指定 desktopName', require('../package.json').desktopName, 'work-schedule.desktop');
    check('托盘已创建且可用', !!__debug.getTray() && !__debug.getTray().isDestroyed());
    eq('首次运行 10 条示例', store.data.events.length, 10);
    check('data.json 已落盘', fs.existsSync(path.join(testData, 'data.json')));
    check('底部版本/入口正常（主窗口标题）', (await js(mainWin, 'document.title')) === '工作日程');

    noteWin.showInactive();
    await wait(500);
    eq('便签默认主题为雾蓝 mist', await js(noteWin, 'document.body.dataset.theme'), 'mist');
    check('主窗口默认今天视图有时间轴', await js(mainWin, "!!document.querySelector('.tl-card')"));
    eq('今天时间轴渲染 5 条示例', await js(mainWin, "document.querySelectorAll('.ev').length"), 5);
    check('顶部统计卡片存在', await js(mainWin, "!!document.querySelector('#todayTools .stats')"));
    check('右侧快速记录表单存在', await js(mainWin, "!!document.querySelector('#quickForm #quickSave')"));

    /* ================= 2. 桌面便签 ================= */
    section('桌面便签：配色 / 收起展开 / 快速记一条');
    await click(noteWin, '#btnTheme');
    await wait(400);
    eq('点调色按钮切到薄荷青', (await getState(noteWin)).settings.noteTheme, 'mint');
    eq('便签主题同步为 mint', await js(noteWin, 'document.body.dataset.theme'), 'mint');
    check('按钮提示显示当前配色', (await js(noteWin, "document.getElementById('btnTheme').title")).includes('薄荷青'));
    await click(noteWin, '#btnTheme'); await wait(250);
    await click(noteWin, '#btnTheme'); await wait(250);
    await click(noteWin, '#btnTheme'); await wait(350);
    eq('循环切换 4 次回到 mist', (await getState(noteWin)).settings.noteTheme, 'mist');

    await click(noteWin, '#btnCollapse');
    await wait(450);
    eq('点收起 → settings.collapsed', (await getState(noteWin)).settings.collapsed, true);
    eq('收起后显示小条', await js(noteWin, "getComputedStyle(document.getElementById('bar')).display"), 'flex');
    eq('收起后隐藏便签纸', await js(noteWin, "getComputedStyle(document.getElementById('note')).display"), 'none');
    await click(noteWin, '#bar');
    await wait(450);
    eq('点小条 → 重新展开', (await getState(noteWin)).settings.collapsed, false);

    await click(noteWin, '#btnAdd');
    await wait(200);
    await setVal(noteWin, '#a-start', '2330');
    await setVal(noteWin, '#a-end', '2355');
    await setVal(noteWin, '#a-title', '便签新增E2E');
    await setVal(noteWin, '#a-loc', '值班室');
    await click(noteWin, '#a-save');
    await wait(350);
    let st = await getState(noteWin);
    const noteAdded = st.events.find(e => e.title === '便签新增E2E');
    check('便签快速记一条已保存', !!noteAdded);
    check('时间输入 2330/2355 自动规范为 23:30/23:55', noteAdded && noteAdded.start === '23:30' && noteAdded.end === '23:55', noteAdded && (noteAdded.start + '-' + noteAdded.end));
    check('来源记为便签', noteAdded && noteAdded.source === '便签');

    // 便签上的时间冲突二次确认
    const countBeforeConflict = st.events.length;
    await click(noteWin, '#btnAdd');
    await wait(200);
    await setVal(noteWin, '#a-start', '23:30');
    await setVal(noteWin, '#a-end', '23:55');
    await setVal(noteWin, '#a-title', '便签冲突E2E');
    await click(noteWin, '#a-save');
    await wait(200);
    check('便签冲突先提示不保存', (await js(noteWin, "document.getElementById('a-hint').textContent")).includes('重叠'));
    eq('冲突提示时未新增', (await getState(noteWin)).events.length, countBeforeConflict);
    eq('确认按钮变为“仍然记下”', await js(noteWin, "document.getElementById('a-save').textContent"), '仍然记下');
    await click(noteWin, '#a-save');
    await wait(350);
    st = await getState(noteWin);
    eq('确认后保存成功', st.events.length, countBeforeConflict + 1);
    check('冲突事项已入库', st.events.some(e => e.title === '便签冲突E2E'));
    for (const t of ['便签新增E2E', '便签冲突E2E']) {
      const ev = st.events.find(e => e.title === t);
      if (ev) await js(noteWin, `window.api.removeEvent(${JSON.stringify(ev.id)})`);
    }
    await wait(350);

    // 便签只列未完成待办（可跨天）并显示联系人；点方框按事项自己的日期打勾
    const fut = new Date(); fut.setDate(fut.getDate() + 5);
    const futDate = dstr(fut);
    await click(noteWin, '#btnAdd');
    await wait(200);
    await setVal(noteWin, '#a-date', futDate);
    await setVal(noteWin, '#a-start', '10:00');
    await setVal(noteWin, '#a-end', '11:00');
    await setVal(noteWin, '#a-title', '便签未来E2E');
    await setVal(noteWin, '#a-loc', '李工 13800000000');
    await click(noteWin, '#a-save');
    await wait(450);
    st = await getState(noteWin);
    const futEv = st.events.find(e => e.title === '便签未来E2E');
    check('便签可记到指定日期', !!(futEv && futEv.date === futDate && futEv.start === '10:00' && futEv.loc === '李工 13800000000'), futEv && JSON.stringify(futEv));
    const rowInfo = await js(noteWin, `(() => {
      const li = [...document.querySelectorAll('#list li')].find(x => x.querySelector('.li-tx') && x.querySelector('.li-tx').textContent === '便签未来E2E');
      return li ? { sub: li.querySelector('.li-sub') ? li.querySelector('.li-sub').textContent : '', date: li.querySelector('.li-date') ? li.querySelector('.li-date').textContent : '', ck: li.querySelector('.ck') ? li.querySelector('.ck').dataset.date : '' } : null;
    })()`);
    check('便签列出未来日期的待办', !!rowInfo);
    check('待办条目显示联系人', !!(rowInfo && rowInfo.sub.includes('李工 13800000000')), rowInfo && rowInfo.sub);
    check('待办条目显示日期与星期', !!(rowInfo && rowInfo.date.includes('/') && rowInfo.date.includes('周')), rowInfo && rowInfo.date);
    check('打勾按钮带事项当天日期', !!(rowInfo && rowInfo.ck === futDate), rowInfo && rowInfo.ck);
    await js(noteWin, `document.querySelector('#list .ck[data-date="${futDate}"]').click()`);
    await wait(450);
    const stillThere = await js(noteWin, `!![...document.querySelectorAll('#list li')].find(x => x.querySelector('.li-tx') && x.querySelector('.li-tx').textContent === '便签未来E2E')`);
    check('打勾后从便签待办列表消失', !stillThere);
    st = await getState(noteWin);
    const futDone = st.events.find(e => e.title === '便签未来E2E');
    check('完成记录写在事项自己那一天', !!(futDone && (futDone.doneDates || []).includes(futDate)), futDone && JSON.stringify(futDone.doneDates));
    if (futEv) await js(noteWin, `window.api.removeEvent(${JSON.stringify(futEv.id)})`);
    await wait(350);

    /* ================= 3. 主窗口各视图 ================= */
    section('主窗口：今天 / 月历 / 全部 / 已完成 / 已过期');
    await click(mainWin, '.nav-item[data-view="today"]');
    await wait(250);
    check('回到今天视图', await js(mainWin, "!!document.querySelector('.tl-card')"));

    await click(mainWin, '.nav-item[data-view="month"]');
    await wait(300);
    const cellCount = await js(mainWin, "document.querySelectorAll('.cal .cell').length");
    check('月历格子为 7 的倍数', cellCount >= 28 && cellCount % 7 === 0, String(cellCount));
    check('月历今天格子存在且高亮', await js(mainWin, "!!document.querySelector('.cell.today')"));
    const hNow = new Date();
    check('月历标题为当前年月', (await js(mainWin, "document.getElementById('hTitle').textContent")).includes(`${hNow.getFullYear()} 年 ${hNow.getMonth() + 1} 月`));
    check('月历每格都有日期', await js(mainWin, "[...document.querySelectorAll('.cal .cell')].every(c => c.dataset.date && /^\\d{4}-\\d{2}-\\d{2}$/.test(c.dataset.date))"));

    await click(mainWin, '.cal-head [data-cal="-1"]');
    await wait(200);
    const prevM = new Date(hNow.getFullYear(), hNow.getMonth() - 1, 1);
    check('切到上个月', (await js(mainWin, "document.getElementById('hTitle').textContent")).includes(`${prevM.getFullYear()} 年 ${prevM.getMonth() + 1} 月`));
    await click(mainWin, '.cal-head [data-cal="0"]');
    await wait(200);
    check('“回到本月”生效', (await js(mainWin, "document.getElementById('hTitle').textContent")).includes(`${hNow.getFullYear()} 年 ${hNow.getMonth() + 1} 月`));

    const otherDay = await js(mainWin, "(() => { const c = [...document.querySelectorAll('.cal .cell:not(.out)')].find(x => x.dataset.date !== RS.todayStr()); return c ? c.dataset.date : ''; })()");
    await click(mainWin, `.cell[data-date="${otherDay}"]`);
    await wait(250);
    check('点月历日期查看当天时间轴', await js(mainWin, "!!document.querySelector('.tl-card')"));
    check('显示“正在查看”提示条', (await js(mainWin, "document.getElementById('todayTools').textContent")).includes('正在查看'));
    await click(mainWin, '[data-act="backToday"]');
    await wait(250);
    check('点“回到今天”恢复', (await js(mainWin, "document.getElementById('hTitle').textContent")).startsWith('今天'));

    // 双击日期快速新增
    await click(mainWin, '.nav-item[data-view="month"]');
    await wait(250);
    await js(mainWin, `(() => { const c = document.querySelector('.cell[data-date="${otherDay}"]'); c.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); })()`);
    await wait(250);
    check('双击月历日期打开新增弹窗', !(await js(mainWin, "document.getElementById('mask').classList.contains('hidden')")));
    eq('弹窗日期预填为所点日期', await js(mainWin, "document.getElementById('d-date').value"), otherDay);
    await click(mainWin, '#dgCancel');
    await wait(200);

    // 全部 + 搜索
    await click(mainWin, '.nav-item[data-view="all"]');
    await wait(300);
    eq('全部视图显示 10 条', await js(mainWin, "document.querySelectorAll('.li-card').length"), 10);
    await setVal(mainWin, '#search', '值班');
    await wait(250);
    const sVal = await getState(mainWin);
    const expectMatch = sVal.events.filter(e => [e.title, e.loc, e.note].some(x => String(x || '').toLowerCase().includes('值班'))).length;
    eq('搜索“值班”命中数正确', await js(mainWin, "document.querySelectorAll('.li-card').length"), expectMatch);
    await setVal(mainWin, '#search', '');
    await wait(250);
    eq('清空搜索恢复 10 条', await js(mainWin, "document.querySelectorAll('.li-card').length"), 10);

    // 今天视图搜索后清空，应回到今天视图
    await click(mainWin, '.nav-item[data-view="today"]');
    await wait(250);
    await setVal(mainWin, '#search', '值班');
    await wait(250);
    check('今天视图输入搜索自动切到结果列表', await js(mainWin, "!!document.querySelector('.li-card') && !document.querySelector('.tl-card')"));
    await setVal(mainWin, '#search', '');
    await wait(250);
    check('清空搜索后返回原来的今天视图', await js(mainWin, "!!document.querySelector('.tl-card') && !document.querySelector('.li-card')"));

    // 已完成
    await click(mainWin, '.nav-item[data-view="done"]');
    await wait(250);
    check('已完成视图有记录', (await js(mainWin, "document.querySelectorAll('.li-card.done').length")) >= 1);
    check('已完成卡片带“已完成”徽标', (await js(mainWin, "document.querySelector('.li-card .li-bd').textContent")).includes('已完成'));

    /* ================= 3b. 过期事项 ================= */
    section('过期事项：历史遗漏 / 打勾 / 顺延 / 徽标');
    const today = dstr(new Date());
    const oldDate = await js(mainWin, "RS.addDays(RS.todayStr(), -5)");
    await js(mainWin, `window.api.saveEvent({ date: ${JSON.stringify(today)}, start: '00:01', end: '00:02', title: 'E2E过期今天', loc: '', type: '其他', remind: 0, repeat: 'none', note: '' })`);
    await js(mainWin, `window.api.saveEvent({ date: ${JSON.stringify(oldDate)}, start: '00:01', end: '00:02', title: 'E2E过期五天前', loc: '', type: '其他', remind: 0, repeat: 'none', note: '' })`);
    await wait(350);
    const noteOd = await js(noteWin, `(() => ({
      tx: [...document.querySelectorAll('#list .li-tx')].map(x => x.textContent),
      meta: document.getElementById('meta').textContent,
      bar: document.getElementById('barTx').textContent
    }))()`);
    check('便签不显示已过期事项（今天已结束的与更早的都不显示）', !noteOd.tx.includes('E2E过期今天') && !noteOd.tx.includes('E2E过期五天前'), JSON.stringify(noteOd.tx));
    check('便签待办计数不含已过期', !noteOd.meta.includes('已过期'), noteOd.meta);
    check('便签收起小条不提示已过期', !noteOd.bar.includes('已过期'), noteOd.bar);
    await click(mainWin, '.nav-item[data-view="overdue"]');
    await wait(300);
    const overdueText = await js(mainWin, "document.getElementById('mainBody').textContent");
    check('已过期视图含今天的过期事项', overdueText.includes('E2E过期今天'));
    check('已过期视图也含更早（5 天前）的过期事项', overdueText.includes('E2E过期五天前'));
    const badgeNum = Number(await js(mainWin, "document.getElementById('n-overdue').textContent"));
    check('侧栏过期徽标数量 ≥ 2', badgeNum >= 2, String(badgeNum));

    // 过期卡片打勾完成 → 从过期列表消失
    await js(mainWin, "(() => { const c = [...document.querySelectorAll('.li-card')].find(x => x.textContent.includes('E2E过期今天')); c.querySelector('.ck').click(); })()");
    await wait(350);
    let s2 = await getState(mainWin);
    const od = s2.events.find(e => e.title === 'E2E过期今天');
    check('过期卡片打勾写入 doneDates', od && (od.doneDates || []).includes(today));
    check('打勾后从已过期列表消失', !(await js(mainWin, "document.getElementById('mainBody').textContent")).includes('E2E过期今天'));

    // 顺延到明天
    await js(mainWin, `window.api.saveEvent({ date: ${JSON.stringify(today)}, start: '00:03', end: '00:04', title: 'E2E顺延', loc: '', type: '其他', remind: 0, repeat: 'none', note: '' })`);
    await wait(300);
    await click(mainWin, '.nav-item[data-view="today"]');
    await wait(300);
    check('今天视图出现过期提醒条', (await js(mainWin, "document.getElementById('todayTools').textContent")).includes('E2E顺延'));
    await click(mainWin, '[data-act="postpone"]');
    await wait(350);
    s2 = await getState(mainWin);
    const postponed = s2.events.find(e => e.title === 'E2E顺延');
    const tomorrow = await js(mainWin, "RS.addDays(RS.todayStr(), 1)");
    eq('顺延后日期变为明天', postponed && postponed.date, tomorrow);
    check('顺延后提示条清除', !(await js(mainWin, "document.getElementById('todayTools').textContent")).includes('E2E顺延'));

    // 清理 3 条测试事项
    for (const t of ['E2E过期今天', 'E2E过期五天前', 'E2E顺延']) {
      const ev = s2.events.find(e => e.title === t);
      if (ev) await js(mainWin, `window.api.removeEvent(${JSON.stringify(ev.id)})`);
    }
    await wait(350);

    /* ================= 3c. 快速记录 ================= */
    section('右侧快速记录：校验 / 保存 / 冲突确认');
    await click(mainWin, '.nav-item[data-view="today"]');
    await wait(250);
    await setVal(mainWin, '#q-date', '2026-02-31');
    await setVal(mainWin, '#q-start', '1230');
    await setVal(mainWin, '#q-end', '1330');
    await setVal(mainWin, '#q-title', 'E2E非法日期');
    await click(mainWin, '#quickSave');
    await wait(200);
    check('不存在的日期被拦截', (await js(mainWin, "document.querySelector('#quickForm .tip').textContent")).includes('日期格式'));
    check('非法日期未入库', !(await getState(mainWin)).events.some(e => e.title === 'E2E非法日期'));

    await setVal(mainWin, '#q-date', today);
    await setVal(mainWin, '#q-start', '1230');
    await setVal(mainWin, '#q-end', '1330');
    await setVal(mainWin, '#q-title', 'E2E快速记录');
    await setVal(mainWin, '#q-loc', '机房');
    await setVal(mainWin, '#q-type', '值班');
    check('快速记录默认开启声音提醒', await js(mainWin, "document.getElementById('q-sound').checked && !document.getElementById('q-sound').disabled && document.getElementById('q-soundHint').textContent.includes('30 分钟')"));
    await setVal(mainWin, '#q-remind', '60');
    check('快速记录把提醒改成 1 小时：声音提醒仍默认开启', await js(mainWin, "document.getElementById('q-sound').checked && document.getElementById('q-soundHint').textContent.includes('30 分钟')"));
    await click(mainWin, '#quickSave');
    await wait(400);
    let s3 = await getState(mainWin);
    const q1 = s3.events.find(e => e.title === 'E2E快速记录');
    check('快速记录已保存', !!q1);
    check('快速记录字段正确', q1 && q1.start === '12:30' && q1.end === '13:30' && q1.remind === 60 && q1.type === '值班' && q1.source === '快速记录', q1 && JSON.stringify({ s: q1.start, e: q1.end, r: q1.remind, t: q1.type }));
    check('快速记录默认把声音提醒存为开启', q1 && q1.sound === true, q1 && String(q1.sound));
    check('保存后出现在今天时间轴', (await js(mainWin, "document.getElementById('mainBody').textContent")).includes('E2E快速记录'));

    // 同一时间段冲突 → 二次确认
    const cntQ = s3.events.length;
    await setVal(mainWin, '#q-date', today);
    await setVal(mainWin, '#q-start', '12:30');
    await setVal(mainWin, '#q-end', '13:30');
    await setVal(mainWin, '#q-title', 'E2E快速冲突');
    await click(mainWin, '#quickSave');
    await wait(250);
    check('快速记录冲突先提示', (await js(mainWin, "document.querySelector('#quickForm .tip').textContent")).includes('重叠'));
    eq('冲突提示时未保存', (await getState(mainWin)).events.length, cntQ);
    eq('按钮变为“仍然保存”', await js(mainWin, "document.getElementById('quickSave').textContent"), '仍然保存');
    await click(mainWin, '#quickSave');
    await wait(400);
    s3 = await getState(mainWin);
    eq('再次点击后保存成功', s3.events.length, cntQ + 1);
    eq('保存后按钮文字复位', await js(mainWin, "document.getElementById('quickSave').textContent"), '保存到日程');
    for (const t of ['E2E快速记录', 'E2E快速冲突']) {
      const ev = s3.events.find(e => e.title === t);
      if (ev) await js(mainWin, `window.api.removeEvent(${JSON.stringify(ev.id)})`);
    }
    await wait(350);

    // 快速记录：声音提醒开关的禁用联动 / 关闭后保存
    await setVal(mainWin, '#q-remind', '0');
    await wait(100);
    check('快速记录：提醒选“不提醒”时声音开关置灰并说明', await js(mainWin, "document.getElementById('q-sound').disabled && document.getElementById('q-soundRow').classList.contains('off') && document.getElementById('q-soundHint').textContent.includes('不提醒')"));
    await setVal(mainWin, '#q-remind', '30');
    await wait(100);
    check('快速记录：提醒改回后声音开关恢复可用并说明每 3 分钟再提醒', await js(mainWin, "!document.getElementById('q-sound').disabled && !document.getElementById('q-soundRow').classList.contains('off') && document.getElementById('q-soundHint').textContent.includes('每 3 分钟再提醒')"));
    await setVal(mainWin, '#q-date', today);
    await setVal(mainWin, '#q-start', '2110');
    await setVal(mainWin, '#q-end', '2120');
    await setVal(mainWin, '#q-title', 'E2E静音记录');
    await js(mainWin, "(() => { const el = document.getElementById('q-sound'); el.checked = false; el.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await click(mainWin, '#quickSave');
    await wait(400);
    s3 = await getState(mainWin);
    const qm = s3.events.find(e => e.title === 'E2E静音记录');
    check('快速记录：关闭声音提醒后保存为 sound=false（仍保留弹窗提醒）', !!qm && qm.sound === false && qm.remind === 30, qm && JSON.stringify({ sound: qm.sound, remind: qm.remind }));
    check('快速记录：保存提示说明不响铃', (await js(mainWin, "document.querySelector('#quickForm .tip').textContent")).includes('不响铃'));
    check('快速记录：保存后声音提醒开关复位为开启', await js(mainWin, "document.getElementById('q-sound').checked === true && !document.getElementById('q-sound').disabled"));
    if (qm) { await js(mainWin, `window.api.removeEvent(${JSON.stringify(qm.id)})`); await wait(300); }

    // 快速记录：声音提醒提前时间可选 / 保存 / 复位 / 禁用联动
    check('快速记录：声音提醒提前时间可选 5/10/15/30/60/120 分钟，默认 30 分钟', await js(mainWin, "(() => { const s = document.getElementById('q-soundLead'); return !!s && s.value === '30' && Array.from(s.options).map(o => o.value).join(',') === '5,10,15,30,60,120' && !s.disabled; })()"));
    await setSel(mainWin, '#q-soundLead', '15');
    await wait(120);
    check('快速记录：改提前时间为 15 分钟后提示同步更新', (await js(mainWin, "document.getElementById('q-soundHint').textContent")).includes('开始前 15 分钟响铃'));
    await setVal(mainWin, '#q-remind', '30');
    await setVal(mainWin, '#q-date', today);
    await setVal(mainWin, '#q-start', '2100');
    await setVal(mainWin, '#q-end', '2110');
    await setVal(mainWin, '#q-title', 'E2E响铃提前');
    await click(mainWin, '#quickSave');
    await wait(400);
    s3 = await getState(mainWin);
    const ql = s3.events.find(e => e.title === 'E2E响铃提前');
    check('快速记录：保存声音提前时间为 15 分钟', !!ql && ql.sound === true && ql.soundLead === 15 && ql.remind === 30, ql && JSON.stringify({ sound: ql.sound, soundLead: ql.soundLead, remind: ql.remind }));
    check('快速记录：保存成功提示含所选提前时间', (await js(mainWin, "document.querySelector('#quickForm .tip').textContent")).includes('开始前 15 分钟响铃'));
    check('快速记录：保存后提前时间复位为 30 分钟', await js(mainWin, "document.getElementById('q-soundLead').value === '30' && document.getElementById('q-soundHint').textContent.includes('30 分钟')"));
    check('列表里声音标记提示所选提前时间', await (async () => {
      await click(mainWin, '.nav-item[data-view="all"]'); await wait(300);
      const title = await js(mainWin, `(() => { const c = [...document.querySelectorAll('.li-card')].find(x => x.textContent.includes('E2E响铃提前')); const b = c && c.querySelector('.li-bell'); return b ? b.title : ''; })()`);
      await click(mainWin, '.nav-item[data-view="today"]'); await wait(250);
      return title.includes('开始前 15 分钟响铃');
    })());
    // 关闭声音提醒后提前时间选择禁用；提醒选“不提醒”也禁用
    await js(mainWin, "(() => { const el = document.getElementById('q-sound'); el.checked = false; el.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await wait(100);
    check('快速记录：关闭声音提醒时提前时间选择置灰', await js(mainWin, "document.getElementById('q-soundLead').disabled && document.getElementById('q-leadRow').classList.contains('off') && document.getElementById('q-soundHint').textContent.includes('已关闭')"));
    await js(mainWin, "(() => { const el = document.getElementById('q-sound'); el.checked = true; el.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await wait(100);
    check('快速记录：重新打开声音提醒后提前时间恢复可用', await js(mainWin, "!document.getElementById('q-soundLead').disabled && !document.getElementById('q-leadRow').classList.contains('off')"));
    if (ql) { await js(mainWin, `window.api.removeEvent(${JSON.stringify(ql.id)})`); await wait(300); }

    /* ================= 3d. 新增 / 编辑 / 删除弹窗 ================= */
    section('弹窗：校验 / 冲突预警 / 编辑 / 二次确认删除');
    await click(mainWin, '#btnNew');
    await wait(250);
    check('新增弹窗打开', !(await js(mainWin, "document.getElementById('mask').classList.contains('hidden')")));
    eq('新增弹窗标题', await js(mainWin, "document.getElementById('dgTitle').textContent"), '新增工作安排');
    check('弹窗：声音提醒默认开启并说明每 3 分钟再提醒', await js(mainWin, "document.getElementById('d-sound').checked && !document.getElementById('d-sound').disabled && document.getElementById('d-soundHint').textContent.includes('每 3 分钟再提醒')"));
    check('弹窗：声音提醒提前时间可选且默认 30 分钟', await js(mainWin, "(() => { const s = document.getElementById('d-soundLead'); return !!s && s.value === '30' && !s.disabled && Array.from(s.options).map(o => o.value).join(',') === '5,10,15,30,60,120'; })()"));
    await setVal(mainWin, '#d-date', '2026-02-31');
    await setVal(mainWin, '#d-start', '09:00');
    await setVal(mainWin, '#d-end', '10:00');
    await setVal(mainWin, '#d-title', 'E2E非法日期弹窗');
    await click(mainWin, '#dgSave');
    await wait(200);
    check('弹窗拦截不存在的日期', (await js(mainWin, "document.getElementById('dgErr').classList.contains('show') && document.getElementById('dgErr').textContent.includes('日期')")));
    check('非法日期未入库', !(await getState(mainWin)).events.some(e => e.title === 'E2E非法日期弹窗'));

    // 时间倒挂
    await setVal(mainWin, '#d-date', today);
    await setVal(mainWin, '#d-start', '10:00');
    await setVal(mainWin, '#d-end', '09:00');
    await click(mainWin, '#dgSave');
    await wait(150);
    check('弹窗拦截结束早于开始', (await js(mainWin, "document.getElementById('dgErr').textContent")).includes('晚于开始'));
    // 空标题
    await setVal(mainWin, '#d-start', '09:00');
    await setVal(mainWin, '#d-end', '10:00');
    await setVal(mainWin, '#d-title', '');
    await click(mainWin, '#dgSave');
    await wait(150);
    check('弹窗拦截空标题', (await js(mainWin, "document.getElementById('dgErr').textContent")).includes('不能为空'));

    // 正常新增（选 12-25 不冲突，声音提前 10 分钟）
    await setVal(mainWin, '#d-date', '2026-12-25');
    await setVal(mainWin, '#d-start', '0900');
    await setVal(mainWin, '#d-end', '1000');
    await setVal(mainWin, '#d-title', 'E2E弹窗事项');
    await setSel(mainWin, '#d-soundLead', '10');
    await wait(100);
    check('弹窗：改提前时间为 10 分钟后提示同步更新', (await js(mainWin, "document.getElementById('d-soundHint').textContent")).includes('开始前 10 分钟响铃'));
    await click(mainWin, '#dgSave');
    await wait(400);
    check('新增弹窗保存后关闭', await js(mainWin, "document.getElementById('mask').classList.contains('hidden')"));
    let s4 = await getState(mainWin);
    const dlgEv = s4.events.find(e => e.title === 'E2E弹窗事项');
    check('弹窗新增已入库且时间规范', dlgEv && dlgEv.date === '2026-12-25' && dlgEv.start === '09:00' && dlgEv.end === '10:00', dlgEv && `${dlgEv.date} ${dlgEv.start}-${dlgEv.end}`);
    check('弹窗新增默认把声音提醒存为开启', dlgEv && dlgEv.sound === true, dlgEv && String(dlgEv.sound));
    check('弹窗新增保存声音提前时间为 10 分钟', dlgEv && dlgEv.soundLead === 10, dlgEv && String(dlgEv.soundLead));

    // 编辑
    await click(mainWin, '.nav-item[data-view="all"]');
    await wait(300);
    const idDlg = (await getState(mainWin)).events.find(e => e.title === 'E2E弹窗事项').id;
    await js(mainWin, `document.querySelector('.li-card[data-id="${idDlg}"]').click()`);
    await wait(250);
    eq('点卡片打开编辑弹窗', await js(mainWin, "document.getElementById('dgTitle').textContent"), '编辑工作安排');
    check('编辑回填原内容', (await js(mainWin, "document.getElementById('d-title').value")) === 'E2E弹窗事项');
    check('编辑弹窗回填已保存的声音提前时间（10 分钟）并同步提示', await js(mainWin, "document.getElementById('d-soundLead').value === '10' && document.getElementById('d-soundHint').textContent.includes('开始前 10 分钟响铃')"));
    await setVal(mainWin, '#d-remind', '0');
    await wait(100);
    check('弹窗：提醒选“不提醒”时声音开关置灰并说明', await js(mainWin, "document.getElementById('d-sound').disabled && document.getElementById('d-soundRow').classList.contains('off') && document.getElementById('d-soundHint').textContent.includes('不提醒')"));
    check('弹窗：提醒选“不提醒”时提前时间选择也置灰', await js(mainWin, "document.getElementById('d-soundLead').disabled && document.getElementById('d-leadRow').classList.contains('off')"));
    await setVal(mainWin, '#d-remind', '30');
    await wait(100);
    check('弹窗：提醒改回后声音开关恢复可用', await js(mainWin, "!document.getElementById('d-sound').disabled && !document.getElementById('d-soundRow').classList.contains('off') && document.getElementById('d-soundHint').textContent.includes('每 3 分钟再提醒')"));
    check('弹窗：提醒改回后提前时间选择恢复可用', await js(mainWin, "!document.getElementById('d-soundLead').disabled && !document.getElementById('d-leadRow').classList.contains('off')"));
    await js(mainWin, "document.getElementById('d-sound').checked = false");
    await setVal(mainWin, '#d-title', 'E2E弹窗事项改');
    await click(mainWin, '#dgSave');
    await wait(400);
    s4 = await getState(mainWin);
    check('编辑保存成功（同 id 更新）', s4.events.filter(e => e.id === idDlg).length === 1 && s4.events.find(e => e.id === idDlg).title === 'E2E弹窗事项改');
    check('编辑弹窗关闭声音提醒后保存为 sound=false', s4.events.find(e => e.id === idDlg).sound === false);
    check('编辑后声音提前时间仍保留为 10 分钟', s4.events.find(e => e.id === idDlg).soundLead === 10);

    // 删除需二次确认
    await click(mainWin, '.nav-item[data-view="all"]');
    await wait(250);
    await js(mainWin, `document.querySelector('.li-card[data-id="${idDlg}"]').click()`);
    await wait(250);
    check('重新打开编辑弹窗：声音提醒保持为关闭', await js(mainWin, "!document.getElementById('d-sound').checked && !document.getElementById('d-sound').disabled"));
    check('重新打开编辑弹窗：声音关闭时提前时间选择也禁用', await js(mainWin, "document.getElementById('d-soundLead').disabled && document.getElementById('d-leadRow').classList.contains('off')"));
    await click(mainWin, '#dgDelete');
    await wait(150);
    eq('第一次点删除只进入确认态', await js(mainWin, "document.getElementById('dgDelete').textContent"), '再点一次确认删除');
    check('第一次点删除数据仍在', (await getState(mainWin)).events.some(e => e.id === idDlg));
    await click(mainWin, '#dgDelete');
    await wait(350);
    check('第二次点删除才真正删除', !(await getState(mainWin)).events.some(e => e.id === idDlg));
    check('删除后弹窗关闭', await js(mainWin, "document.getElementById('mask').classList.contains('hidden')"));

    // 弹窗冲突预警：与 09:00 部门周会重叠
    await click(mainWin, '#btnNew');
    await wait(250);
    await setVal(mainWin, '#d-date', today);
    await setVal(mainWin, '#d-start', '09:00');
    await setVal(mainWin, '#d-end', '10:30');
    await setVal(mainWin, '#d-title', 'E2E弹窗冲突');
    await wait(200);
    check('弹窗实时显示时间重叠预警', !(await js(mainWin, "document.getElementById('conflict').classList.contains('hidden')")));
    check('冲突预警列出已有事项', (await js(mainWin, "document.getElementById('conflictTx').textContent")).includes('部门周会'));
    await click(mainWin, '#dgSave');
    await wait(200);
    check('第一次保存被冲突拦截', (await js(mainWin, "document.getElementById('dgErr').textContent")).includes('重叠'));
    eq('按钮变为“仍然保存”', await js(mainWin, "document.getElementById('dgSave').textContent"), '仍然保存');
    await click(mainWin, '#dgSave');
    await wait(350);
    s4 = await getState(mainWin);
    check('确认后冲突事项保存成功', s4.events.some(e => e.title === 'E2E弹窗冲突'));
    const conflictId = s4.events.find(e => e.title === 'E2E弹窗冲突').id;
    await js(mainWin, `window.api.removeEvent(${JSON.stringify(conflictId)})`);
    await wait(300);

    /* ================= 3e. 便签显隐 ================= */
    section('便签显隐开关');
    await click(mainWin, '.nav-item[data-view="today"]');
    await wait(200);
    await click(mainWin, '#noteToggle');
    await wait(400);
    eq('主窗口“收起”便签 → noteVisible=false', (await getState(mainWin)).settings.noteVisible, false);
    check('便签窗口已隐藏', !noteWin.isVisible());
    await click(mainWin, '#noteToggle');
    await wait(500);
    eq('再次点击 → noteVisible=true', (await getState(mainWin)).settings.noteVisible, true);
    check('便签窗口重新显示', noteWin.isVisible());
    check('便签位置未被破坏', !!noteWin.getBounds().width);

    /* ================= 3f. 设置：便签显隐 / 置顶 / 开机自启 ================= */
    section('设置弹窗：显示便签 / 便签置顶 / 开机自动启动');
    eq('默认便签置顶 noteTop=true', (await getState(mainWin)).settings.noteTop, true);
    await click(mainWin, '#btnSettings');
    await wait(400);
    check('设置弹窗已打开', !(await js(mainWin, "document.getElementById('setMask').classList.contains('hidden')")));
    check('显示便签开关已勾选', await js(mainWin, "document.getElementById('setNoteVisible').checked"));
    check('便签置顶开关已勾选', await js(mainWin, "document.getElementById('setNoteTop').checked"));
    check('开机自启默认未勾选', !(await js(mainWin, "document.getElementById('setAutoStart').checked")));

    await click(mainWin, '#setNoteTop');
    await wait(400);
    eq('关闭便签置顶 → noteTop=false', (await getState(mainWin)).settings.noteTop, false);
    eq('便签窗口不再置顶', noteWin.isAlwaysOnTop(), false);
    eq('便签上的图钉同步取消高亮', await js(noteWin, "document.getElementById('btnTop').classList.contains('on')"), false);
    await click(noteWin, '#btnTop');
    await wait(400);
    eq('点便签图钉重新置顶', (await getState(noteWin)).settings.noteTop, true);
    eq('便签窗口恢复置顶', noteWin.isAlwaysOnTop(), true);
    eq('设置弹窗开关同步勾选', await js(mainWin, "document.getElementById('setNoteTop').checked"), true);

    await click(mainWin, '#setNoteVisible');
    await wait(500);
    eq('设置里关闭显示便签 → noteVisible=false', (await getState(mainWin)).settings.noteVisible, false);
    check('便签窗口已隐藏（设置生效）', !noteWin.isVisible());
    await click(mainWin, '#setNoteVisible');
    await wait(500);
    eq('设置里打开显示便签 → noteVisible=true', (await getState(mainWin)).settings.noteVisible, true);
    check('便签窗口重新显示（设置生效）', noteWin.isVisible());

    await click(mainWin, '#setAutoStart');
    await wait(600);
    check('开机自启开关已勾选', await js(mainWin, "document.getElementById('setAutoStart').checked"));
    const autoFile = path.join(root, '.dev-autostart', 'work-schedule.desktop');
    check('已生成 autostart 桌面项', fs.existsSync(autoFile));
    if (fs.existsSync(autoFile)) {
      const txt = fs.readFileSync(autoFile, 'utf8');
      check('autostart 项包含 Exec', /^Exec=.+$/m.test(txt));
      check('autostart 项标明启用', txt.includes('X-GNOME-Autostart-enabled=true'));
      check('autostart 项包含启动命令', txt.includes('electron') || txt.includes('start.sh') || txt.includes('work-schedule'));
    }
    check('设置弹窗显示成功提示', (await js(mainWin, "document.getElementById('setTip').textContent")).includes('开机自动启动'));
    await click(mainWin, '#setAutoStart');
    await wait(600);
    check('取消后 autostart 文件已删除', !fs.existsSync(autoFile));
    await click(mainWin, '#setDone');
    await wait(300);
    check('设置弹窗关闭', await js(mainWin, "document.getElementById('setMask').classList.contains('hidden')"));

    /* ================= 4. 提醒链路 ================= */
    section('到点提醒：开始前 / 稍后提醒 / 过期未完成 / 不提醒');
    const h = new Date().getHours();
    const safeWindow = h >= 1 && h <= 21; // 避开跨午夜边界
    if (!safeWindow) {
      console.log('  （当前时间靠近午夜，跳过时间相关的提醒用例）');
    } else {
      store.data.events.length = 0;
      store.data.fired = {};
      __debug.hideToast();
      await wait(200);
      const ringOf = async (w) => w ? js(w, 'window.__ringState ? window.__ringState() : null') : null;
      const resetReminders = async () => {
        store.data.events.length = 0;
        store.data.fired = {};
        __debug.hideToast();
        for (const k of Object.keys(__debug.getSnoozes())) delete __debug.getSnoozes()[k];
        await wait(250);
      };

      // 4.1 开始前提醒（此任务关闭了声音提醒）
      const b = at(20), be = at(50);
      const evBefore = { id: 't-before', date: b.d, start: b.hm, end: be.hm, title: 'E2E值班', loc: '值班室', note: '带钥匙', type: '值班', remind: 30, sound: false, repeat: 'none', doneDates: [], createdAt: Date.now() };
      store.data.events.push(evBefore);
      const key1 = `t-before|${b.d}|${b.hm}`;
      __debug.checkReminders();
      await wait(800);
      check('开始前提醒写入 fired', !!store.data.fired[key1]);
      let tw = wins().toastWin;
      check('提醒弹窗已弹出', !!tw && tw.isVisible());
      let tText = tw ? await js(tw, "document.getElementById('t').textContent") : '';
      check('提醒文案含实际剩余分钟', /还有 \d+ 分钟/.test(tText), tText);
      const minsLeftText = Number((tText.match(/还有 (\d+) 分钟/) || [])[1]);
      check('剩余分钟约 20（不是设置的 30）', minsLeftText >= 17 && minsLeftText <= 21, String(minsLeftText));
      check('提醒文案含标题与时间', tText.includes('E2E值班') && tText.includes(b.hm), tText);
      let rs = await ringOf(tw);
      check('关闭声音提醒的任务：提前弹窗正常弹出但不响铃', !!rs && rs.ring === false && rs.uiRinging === false && rs.ringBarShown === false && rs.paused === true && rs.plays === 0, JSON.stringify(rs));
      check('不响铃时按钮仍是普通文案', !(await js(tw, "document.getElementById('acts').textContent")).includes('停止响铃'));

      // 4.2 稍后提醒（10 分钟）
      const oldFired1 = store.data.fired[key1];
      await click(tw, '[data-a="snooze"]');
      await wait(350);
      check('点“10 分钟后再提醒”后弹窗关闭', !tw.isVisible());
      check('稍后提醒已登记', !!__debug.getSnoozes()[key1]);
      __debug.getSnoozes()[key1] = Date.now() - 1000; // 模拟 10 分钟已到
      __debug.checkReminders();
      await wait(800);
      check('稍后提醒到点会重新弹出', tw.isVisible() && store.data.fired[key1] > oldFired1);
      check('稍后提醒触发后清除', !__debug.getSnoozes()[key1]);
      await click(tw, '[data-a="close"]');
      await wait(300);
      check('点“知道了”关闭提醒弹窗', !tw.isVisible());

      // 4.3 稍后提醒跨过开始时间仍补弹
      store.data.events.length = 0; store.data.fired = {}; __debug.hideToast();
      const l1 = at(-1), l1e = at(29);
      const evLate = { id: 't-snooze-late', date: l1.d, start: l1.hm, end: l1e.hm, title: 'E2E跨点', loc: '', note: '', type: '其他', remind: 30, repeat: 'none', doneDates: [], createdAt: Date.now() };
      store.data.events.push(evLate);
      const key2 = `t-snooze-late|${l1.d}|${l1.hm}`;
      store.data.fired[key2] = Date.now() - 120000;        // 开始前已经提醒过
      __debug.getSnoozes()[key2] = Date.now() - 1000;      // 稍后提醒到点时已经开场
      __debug.checkReminders();
      await wait(800);
      tw = wins().toastWin;
      check('稍后提醒跨过开始时间仍会补弹', !!tw && tw.isVisible() && store.data.fired[key2] > Date.now() - 5000);
      tText = tw ? await js(tw, "document.getElementById('t').textContent") : '';
      check('开场后补弹文案为“已到开始时间”', tText.includes('已到开始时间'), tText);
      __debug.hideToast();
      await wait(200);

      // 4.4 开始前已提醒过，结束后仍未完成 → 仍要弹过期提醒
      store.data.events.length = 0; store.data.fired = {}; __debug.hideToast();
      const p = at(-21), pe = at(-1);
      const evOver = { id: 't-overdue', date: p.d, start: p.hm, end: pe.hm, title: 'E2E过期提醒', loc: '机房', note: '', type: '其他', remind: 30, repeat: 'none', doneDates: [], createdAt: Date.now() };
      store.data.events.push(evOver);
      const key3 = `t-overdue|${p.d}|${p.hm}`, lateKey3 = key3 + '|late';
      store.data.fired[key3] = Date.now() - 40 * 60000;    // 模拟开始前提醒已弹过
      __debug.checkReminders();
      await wait(800);
      tw = wins().toastWin;
      check('开始前提醒过，过期未完成仍会再提醒', !!store.data.fired[lateKey3] && !!tw && tw.isVisible());
      tText = tw ? await js(tw, "document.getElementById('t').textContent") : '';
      check('过期提醒文案正确', tText.includes('已过时间还没完成') && tText.includes('E2E过期提醒'), tText);
      const oldLate = store.data.fired[lateKey3];
      await click(tw, '[data-a="snooze"]');
      await wait(350);
      check('过期弹窗可“稍后提醒”', !!__debug.getSnoozes()[lateKey3] && !tw.isVisible());
      __debug.getSnoozes()[lateKey3] = Date.now() - 1000;
      __debug.checkReminders();
      await wait(800);
      check('过期稍后提醒到点再弹', tw.isVisible() && store.data.fired[lateKey3] > oldLate);
      await click(tw, '[data-a="done"]');
      await wait(400);
      check('过期弹窗“标记完成”写入 doneDates', (evOver.doneDates || []).includes(p.d));
      check('标记完成弹窗关闭', !tw.isVisible());
      __debug.checkReminders();
      await wait(300);
      check('已完成事项不再提醒', !tw.isVisible());

      // 4.5 不提醒 / 已完成不提醒
      store.data.events.length = 0; store.data.fired = {}; __debug.hideToast();
      const n1 = at(10), n1e = at(40);
      store.data.events.push(
        { id: 't-noremind', date: n1.d, start: n1.hm, end: n1e.hm, title: 'E2E不提醒', loc: '', note: '', type: '其他', remind: 0, repeat: 'none', doneDates: [], createdAt: Date.now() },
        { id: 't-done', date: n1.d, start: n1.hm, end: n1e.hm, title: 'E2E已完成', loc: '', note: '', type: '其他', remind: 30, repeat: 'none', doneDates: [n1.d], createdAt: Date.now() }
      );
      __debug.checkReminders();
      await wait(400);
      check('提醒=0 不弹', !Object.keys(store.data.fired).some(k => k.startsWith('t-noremind|')));
      check('已完成事项不弹', !Object.keys(store.data.fired).some(k => k.startsWith('t-done|')));
      check('上述情况不弹提醒窗', !wins().toastWin || !wins().toastWin.isVisible());

      /* ---------- 4.6 任务级声音提醒：开始前 30 分钟响铃，没点完成就每隔 3 分钟再提醒 ---------- */
      section('声音提醒：开始前 30 分钟响铃 / 未完成每 3 分钟重复 / 标记完成才停');
      const mkRingEv = (id, st, en, extra) => Object.assign({
        id, date: st.d, start: st.hm, end: en.hm, title: 'E2E响铃任务', loc: '值班室', note: '',
        type: '值班', remind: 30, sound: true, repeat: 'none', doneDates: [], createdAt: Date.now()
      }, extra || {});

      // 4.6.1 进入开始前 30 分钟：弹窗 + 铃声同时开始
      await resetReminders();
      const r1 = at(20), r1e = at(50);
      store.data.events.push(mkRingEv('t-ring', r1, r1e));
      const r1Key = `t-ring|${r1.d}|${r1.hm}`, r1Sound = r1Key + '|sound';
      __debug.checkReminders();
      await wait(1000);
      tw = wins().toastWin;
      rs = await ringOf(tw);
      check('进入开始前 30 分钟：同时写入声音提醒与提前提醒记录', !!store.data.fired[r1Sound] && !!store.data.fired[r1Key]);
      check('进入开始前 30 分钟：弹窗与响铃同时开始', !!tw && tw.isVisible() && __debug.getToastKey() === r1Sound);
      let rText = tw ? await js(tw, "document.getElementById('t').textContent") : '';
      const rMins = Number((rText.match(/还有 (\d+) 分钟/) || [])[1]);
      check('响铃弹窗文案为实际剩余分钟（约 20 分钟）', rText.includes('E2E响铃任务') && rMins >= 17 && rMins <= 21, rText);
      check('铃声实际播放中（<audio> 未暂停、循环、进度在走、无报错）', !!rs && rs.ring === true && rs.uiRinging === true && rs.ringBarShown === true && rs.timer === true && rs.paused === false && rs.muted === false && rs.loop === true && rs.plays === 1 && rs.duration === 6 && rs.repeatMin === 3 && rs.audioError === null && rs.errors.length === 0 && /chime\.wav$/.test(rs.src) && rs.currentTime > 0, JSON.stringify(rs));
      const rLayout = await js(tw, "(() => { const c = document.getElementById('card'); return { display: getComputedStyle(c).display, cardH: c.offsetHeight, innerH: window.innerHeight, text: document.body.innerText }; })()");
      check('响铃时提醒卡片真实可见且窗口高度贴合内容（不被样式误隐藏/裁切）', rLayout.display !== 'none' && rLayout.cardH > 120 && rLayout.innerH >= rLayout.cardH && rLayout.innerH <= rLayout.cardH + 30 && rLayout.text.includes('正在响铃') && rLayout.text.includes('标记完成'), JSON.stringify({ display: rLayout.display, cardH: rLayout.cardH, innerH: rLayout.innerH }));
      check('响铃时显示“正在响铃 · 未完成每 3 分钟再提醒”', (await js(tw, "document.getElementById('ringTx').textContent")).includes('正在响铃') && (await js(tw, "document.getElementById('ringTx').textContent")).includes('每 3 分钟再提醒'));
      const acts1 = await js(tw, "document.getElementById('acts').textContent");
      check('响铃提醒提供“知道了，本次静音”和“标记完成”', acts1.includes('知道了，本次静音') && acts1.includes('标记完成'), acts1);
      const ct1 = rs ? rs.currentTime : 0;
      await wait(700);
      rs = await ringOf(tw);
      check('铃声播放进度持续推进（不是只摆样子）', !!rs && rs.paused === false && rs.currentTime > ct1, `第一次 ${ct1}s，0.7 秒后 ${rs && rs.currentTime}s`);
      await click(tw, '[data-a="close"]');
      await wait(450);
      rs = await ringOf(tw);
      check('点“知道了，本次静音”：弹窗关闭、本轮铃声停止、响铃状态复位', !tw.isVisible() && !!rs && rs.paused === true && rs.timer === false && rs.uiRinging === false && rs.ringBarShown === false, JSON.stringify(rs));
      const next1 = __debug.getSnoozes()[r1Sound];
      check('只静音本轮：下一轮重复提醒仍已排队（约 3 分钟后）', !!next1 && next1 - Date.now() > 150000 && next1 - Date.now() <= 181000, String(next1 && Math.round((next1 - Date.now()) / 1000)) + 's 后');

      // 4.6.2 没点完成 → 到下一轮继续弹窗响铃；点「标记完成」才彻底停止
      const oldR1 = store.data.fired[r1Sound];
      __debug.getSnoozes()[r1Sound] = Date.now() - 1000;   // 模拟 3 分钟到了
      __debug.checkReminders();
      await wait(1000);
      tw = wins().toastWin;
      rs = await ringOf(tw);
      rText = tw ? await js(tw, "document.getElementById('t').textContent") : '';
      check('没点完成：到下一轮再次弹窗并响铃', tw.isVisible() && __debug.getToastKey() === r1Sound && store.data.fired[r1Sound] > oldR1 && !!rs && rs.ring === true && rs.paused === false && rs.timer === true && rs.plays === 1 && rText.includes('E2E响铃任务'), JSON.stringify(rs));
      const next2 = __debug.getSnoozes()[r1Sound];
      check('这一轮响完后继续排下一轮（直到点完成）', !!next2 && next2 - Date.now() > 150000 && next2 - Date.now() <= 181000, String(next2 && Math.round((next2 - Date.now()) / 1000)) + 's 后');
      await click(tw, '[data-a="done"]');
      await wait(550);
      rs = await ringOf(tw);
      const evDone1 = store.data.events.find(e => e.id === 't-ring');
      check('点“标记完成”：写入完成、弹窗关闭、铃声停止', !!evDone1 && (evDone1.doneDates || []).includes(r1.d) && !tw.isVisible() && !!rs && rs.paused === true && rs.timer === false && rs.uiRinging === false, JSON.stringify(rs));
      check('点“标记完成”后清掉后续所有排队中的重复提醒', !__debug.getSnoozes()[r1Sound] && !__debug.getSnoozes()[r1Key], JSON.stringify(Object.keys(__debug.getSnoozes())));
      const fDone1 = store.data.fired[r1Sound];
      __debug.checkReminders();
      await wait(500);
      check('已标记完成后：不再重复弹窗、不再响铃', !tw.isVisible() && store.data.fired[r1Sound] === fDone1);

      // 4.6.2b 在便签/主窗口勾选完成同样会立刻停铃并取消后续重复
      await resetReminders();
      const r2 = at(20), r2e = at(50);
      store.data.events.push(mkRingEv('t-ring-check', r2, r2e));
      const r2Key = `t-ring-check|${r2.d}|${r2.hm}`, r2Sound = r2Key + '|sound';
      __debug.checkReminders();
      await wait(900);
      tw = wins().toastWin;
      rs = await ringOf(tw);
      check('勾选完成前正在响铃并已排下一轮', tw.isVisible() && !!rs && rs.ring === true && rs.paused === false && !!__debug.getSnoozes()[r2Sound]);
      await js(noteWin, `window.api.toggleDone('t-ring-check', ${JSON.stringify(r2.d)})`);
      await wait(500);
      rs = await ringOf(tw);
      const evDone2 = store.data.events.find(e => e.id === 't-ring-check');
      check('在便签/主窗口勾选完成：立刻停铃、收起弹窗、清掉后续重复', !!evDone2 && (evDone2.doneDates || []).includes(r2.d) && !tw.isVisible() && !!rs && rs.paused === true && rs.timer === false && !__debug.getSnoozes()[r2Sound], JSON.stringify(rs));

      // 4.6.3 提醒选 15 分钟 + 声音开启：实际 30 分钟就响铃，之后不重复弹
      await resetReminders();
      const r3 = at(20), r3e = at(50);
      store.data.events.push(mkRingEv('t-ring-15', r3, r3e, { remind: 15 }));
      const r3Key = `t-ring-15|${r3.d}|${r3.hm}`, r3Sound = r3Key + '|sound';
      __debug.checkReminders();
      await wait(1000);
      tw = wins().toastWin;
      rs = await ringOf(tw);
      check('提前 15 分钟 + 声音开启：30 分钟就弹窗并响铃', !!store.data.fired[r3Sound] && !!store.data.fired[r3Key] && tw.isVisible() && __debug.getToastKey() === r3Sound && !!rs && rs.ring === true && rs.paused === false, JSON.stringify(rs));
      await click(tw, '[data-a="close"]');
      await wait(400);
      const f3 = store.data.fired[r3Sound];
      __debug.checkReminders();
      await wait(350);
      check('同一任务不会在更晚的提前量重复弹窗', !tw.isVisible() && store.data.fired[r3Sound] === f3);

      // 4.6.4 提前 2 小时 + 声音开启：早于 30 分钟窗口只弹窗、不响铃
      await resetReminders();
      const r4 = at(60), r4e = at(90);
      store.data.events.push(mkRingEv('t-ring-120', r4, r4e, { remind: 120 }));
      const r4Key = `t-ring-120|${r4.d}|${r4.hm}`, r4Sound = r4Key + '|sound';
      __debug.checkReminders();
      await wait(900);
      tw = wins().toastWin;
      rs = await ringOf(tw);
      check('提前 2 小时：提前 1 小时先弹窗，但还没到 30 分钟窗口不响铃', !!store.data.fired[r4Key] && !store.data.fired[r4Sound] && tw.isVisible() && __debug.getToastKey() === r4Key && !!rs && rs.ring === false && rs.uiRinging === false && rs.ringBarShown === false && rs.paused === true && rs.plays === 0 && !(await js(tw, "document.getElementById('acts').textContent")).includes('停止响铃'), JSON.stringify(rs));
      await click(tw, '[data-a="close"]');
      await wait(400);

      // 4.6.5 关闭声音提醒：30 分钟内照常弹窗，但不响铃
      await resetReminders();
      const r5 = at(20), r5e = at(50);
      store.data.events.push(mkRingEv('t-no-ring', r5, r5e, { sound: false }));
      const r5Key = `t-no-ring|${r5.d}|${r5.hm}`, r5Sound = r5Key + '|sound';
      __debug.checkReminders();
      await wait(900);
      tw = wins().toastWin;
      rs = await ringOf(tw);
      check('关闭声音提醒：30 分钟内仍弹窗，但不响铃、不走声音提醒记录', !!store.data.fired[r5Key] && !store.data.fired[r5Sound] && tw.isVisible() && __debug.getToastKey() === r5Key && !!rs && rs.ring === false && rs.uiRinging === false && rs.ringBarShown === false && rs.paused === true && rs.plays === 0, JSON.stringify(rs));
      check('关闭声音提醒时弹窗按钮仍是普通文案', !(await js(tw, "document.getElementById('acts').textContent")).includes('停止响铃'));
      await click(tw, '[data-a="close"]');
      await wait(400);

      // 4.6.6 提醒=不提醒 时，即使声音开关开着也不弹不响
      await resetReminders();
      const r6 = at(20), r6e = at(50);
      store.data.events.push(mkRingEv('t-ring-off', r6, r6e, { remind: 0 }));
      __debug.checkReminders();
      await wait(450);
      check('提醒=不提醒（声音开关开着）：不弹窗也不响铃', !Object.keys(store.data.fired).some(k => k.startsWith('t-ring-off|')) && !wins().toastWin.isVisible());

      // 4.6.7 过期未完成 + 声音开启：继续响铃；点「标记完成」会停铃
      await resetReminders();
      const r7 = at(-21), r7e = at(-1);
      store.data.events.push(mkRingEv('t-ring-over', r7, r7e, { title: 'E2E响铃过期' }));
      const r7Key = `t-ring-over|${r7.d}|${r7.hm}`, r7Late = r7Key + '|late';
      __debug.checkReminders();
      await wait(1000);
      tw = wins().toastWin;
      rs = await ringOf(tw);
      rText = tw ? await js(tw, "document.getElementById('t').textContent") : '';
      check('过期未完成 + 声音开启：过期弹窗也会响铃', !!store.data.fired[r7Late] && tw.isVisible() && __debug.getToastKey() === r7Late && rText.includes('已过时间还没完成') && !!rs && rs.ring === true && rs.paused === false && rs.duration === 6, JSON.stringify(rs));
      await click(tw, '[data-a="done"]');
      await wait(450);
      rs = await ringOf(tw);
      const overEv = store.data.events.find(e => e.id === 't-ring-over');
      check('过期弹窗点“标记完成”：写入完成、弹窗关闭、铃声停止', !!overEv && (overEv.doneDates || []).includes(r7.d) && !tw.isVisible() && !!rs && rs.paused === true && rs.timer === false && rs.uiRinging === false, JSON.stringify(rs));

      // 4.6.8 编辑正在响铃的任务：旧提醒失效、弹窗收起、铃声停止
      await resetReminders();
      const r8 = at(20), r8e = at(50);
      const evR8 = mkRingEv('t-ring-edit', r8, r8e, { title: 'E2E响铃待编辑' });
      store.data.events.push(evR8);
      __debug.checkReminders();
      await wait(900);
      tw = wins().toastWin;
      rs = await ringOf(tw);
      check('编辑前任务正在响铃', tw.isVisible() && !!rs && rs.ring === true && rs.paused === false);
      await js(mainWin, `window.api.saveEvent(${JSON.stringify(Object.assign({}, evR8, { title: 'E2E响铃已编辑' }))})`);
      await wait(550);
      rs = await ringOf(tw);
      check('编辑正在响铃的任务：弹窗收起、铃声停止、旧触发记录清空', !tw.isVisible() && !!rs && rs.paused === true && rs.timer === false && rs.uiRinging === false && !Object.keys(store.data.fired).some(k => k.startsWith('t-ring-edit|')), JSON.stringify(rs));
      store.data.events = store.data.events.filter(e => e.id !== 't-ring-edit');

      /* ---------- 4.6.9 每条任务的声音提醒提前时间可自定义 ---------- */
      section('声音提醒提前时间：每条任务可设 5 分钟 / 15 分钟 / 1 小时 / 2 小时等');

      // a) 提前 45 分钟：距开始 40 分钟（默认 30 分钟窗口之外）就响铃
      await resetReminders();
      const sl1 = at(40), sl1e = at(70);
      store.data.events.push(mkRingEv('t-lead45', sl1, sl1e, { soundLead: 45 }));
      const sl1Key = `t-lead45|${sl1.d}|${sl1.hm}`, sl1Sound = sl1Key + '|sound';
      __debug.checkReminders();
      await wait(1000);
      tw = wins().toastWin;
      rs = await ringOf(tw);
      check('声音提前 45 分钟：距开始 40 分钟就弹窗并响铃', !!store.data.fired[sl1Sound] && !!store.data.fired[sl1Key] && tw.isVisible() && __debug.getToastKey() === sl1Sound && !!rs && rs.ring === true && rs.paused === false && rs.plays === 1, JSON.stringify(rs));
      await click(tw, '[data-a="close"]');
      await wait(400);

      // b) 提前 10 分钟 + 弹窗提前 30 分钟：距开始 20 分钟只弹窗不响铃
      await resetReminders();
      const sl2 = at(20), sl2e = at(50);
      store.data.events.push(mkRingEv('t-lead10-early', sl2, sl2e, { soundLead: 10 }));
      const sl2Key = `t-lead10-early|${sl2.d}|${sl2.hm}`, sl2Sound = sl2Key + '|sound';
      __debug.checkReminders();
      await wait(900);
      tw = wins().toastWin;
      rs = await ringOf(tw);
      check('提前 10 分钟响铃：距开始 20 分钟只弹窗不响铃（还没进 10 分钟窗口）', !!store.data.fired[sl2Key] && !store.data.fired[sl2Sound] && tw.isVisible() && __debug.getToastKey() === sl2Key && !!rs && rs.ring === false && rs.paused === true && rs.plays === 0, JSON.stringify(rs));
      await click(tw, '[data-a="close"]');
      await wait(400);

      // c) 提前 10 分钟：距开始 8 分钟进入窗口 → 弹窗并响铃
      await resetReminders();
      const sl3 = at(8), sl3e = at(40);
      store.data.events.push(mkRingEv('t-lead10', sl3, sl3e, { soundLead: 10 }));
      const sl3Key = `t-lead10|${sl3.d}|${sl3.hm}`, sl3Sound = sl3Key + '|sound';
      __debug.checkReminders();
      await wait(1000);
      tw = wins().toastWin;
      rs = await ringOf(tw);
      check('声音提前 10 分钟：距开始 8 分钟进入窗口后弹窗并响铃', !!store.data.fired[sl3Sound] && !!store.data.fired[sl3Key] && tw.isVisible() && __debug.getToastKey() === sl3Sound && !!rs && rs.ring === true && rs.paused === false, JSON.stringify(rs));
      await click(tw, '[data-a="close"]');
      await wait(400);

      // d) 提前 2 小时 + 弹窗提前 30 分钟：距开始 90 分钟就响铃，之后 30 分钟不再重复弹
      await resetReminders();
      const sl4 = at(90), sl4e = at(120);
      store.data.events.push(mkRingEv('t-lead120', sl4, sl4e, { remind: 30, soundLead: 120 }));
      const sl4Key = `t-lead120|${sl4.d}|${sl4.hm}`, sl4Sound = sl4Key + '|sound';
      __debug.checkReminders();
      await wait(1000);
      tw = wins().toastWin;
      rs = await ringOf(tw);
      check('声音提前 2 小时：距开始 90 分钟就弹窗并响铃', !!store.data.fired[sl4Sound] && !!store.data.fired[sl4Key] && tw.isVisible() && __debug.getToastKey() === sl4Sound && !!rs && rs.ring === true && rs.paused === false, JSON.stringify(rs));
      await click(tw, '[data-a="close"]');
      await wait(400);
      const sf4 = store.data.fired[sl4Sound];
      __debug.checkReminders();
      await wait(350);
      check('提前 2 小时响铃后，更晚的提前 30 分钟不会重复弹窗', !tw.isVisible() && store.data.fired[sl4Sound] === sf4);

      // e) 保存时规范化：非法值按 30、过大限制 24 小时
      await resetReminders();
      const mkLeadSave = (extra) => js(mainWin, `window.api.saveEvent(Object.assign({ date: ${JSON.stringify(today)}, start: '23:50', end: '23:55', title: 'E2E提前量规范化', loc: '', type: '其他', remind: 30, sound: true, repeat: 'none', note: '' }, ${JSON.stringify(extra)}))`);
      await mkLeadSave({ soundLead: 'abc' });
      await wait(250);
      let leadEv = (await getState(mainWin)).events.find(e => e.title === 'E2E提前量规范化');
      check('非法提前时间保存时按默认 30 分钟处理', leadEv && leadEv.soundLead === 30, leadEv && String(leadEv.soundLead));
      await js(mainWin, `window.api.saveEvent(${JSON.stringify(Object.assign({}, leadEv, { soundLead: 99999 }))})`);
      await wait(250);
      leadEv = (await getState(mainWin)).events.find(e => e.title === 'E2E提前量规范化');
      check('过大的提前时间限制为 24 小时（1440 分钟）', leadEv && leadEv.soundLead === 1440, leadEv && String(leadEv.soundLead));
      await js(mainWin, `window.api.saveEvent(${JSON.stringify(Object.assign({}, leadEv, { soundLead: -5 }))})`);
      await wait(250);
      leadEv = (await getState(mainWin)).events.find(e => e.title === 'E2E提前量规范化');
      check('负数提前时间保存时按默认 30 分钟处理', leadEv && leadEv.soundLead === 30, leadEv && String(leadEv.soundLead));
      await js(mainWin, `window.api.saveEvent(${JSON.stringify(Object.assign({}, leadEv, { soundLead: 7 }))})`);
      await wait(250);
      leadEv = (await getState(mainWin)).events.find(e => e.title === 'E2E提前量规范化');
      check('自定义提前时间（7 分钟）原样保存', leadEv && leadEv.soundLead === 7, leadEv && String(leadEv.soundLead));

      // 清理
      store.data.events.length = 0;
      store.data.fired = {};
      __debug.hideToast();
      for (const k of Object.keys(__debug.getSnoozes())) delete __debug.getSnoozes()[k];
    }

    /* ================= 4d. 便签自适应高度 ================= */
    section('便签自适应高度：只占内容区域');
    noteWin.showInactive();
    await js(noteWin, 'window.api.setSettings({ collapsed: false })');
    await wait(600);
    const noteDims = () => js(noteWin, `(() => {
      const n = document.getElementById('note') || document.getElementById('bar');
      const b = document.getElementById('bar').offsetHeight;
      return { innerH: window.innerHeight, innerW: window.innerWidth, noteH: n.offsetHeight, barH: b, collapsed: document.body.classList.contains('collapsed') };
    })()`);
    const origListHtml = await js(noteWin, "document.getElementById('list').innerHTML");
    // 1. 当前展开状态：窗口高度 = 便签内容高度 + 固定留白（上 12 + 下 12 + 底部 6），没有多余空白
    let nd = await noteDims();
    const hBase = noteWin.getBounds().height;
    check('展开时窗口高度贴合便签内容（底部无多余空白）', Math.abs(hBase - nd.noteH) <= 1 && Math.abs(nd.innerH - nd.noteH) <= 1, `窗口 ${hBase} / 内容 ${nd.noteH} / 视口 ${nd.innerH}`);
    // 2. 只剩 1 条内容 → 窗口贴合这一条的高度
    await js(noteWin, `document.getElementById('list').innerHTML = ${JSON.stringify('<li class="empty">只有一条</li>')}`);
    await wait(500);
    nd = await noteDims();
    const hOne = noteWin.getBounds().height;
    check('只剩 1 条时窗口贴合这一条的高度', Math.abs(hOne - nd.noteH) <= 1, `单条窗口 ${hOne} / 内容 ${nd.noteH}`);
    // 3. 内容变多 → 窗口自动增高
    await js(noteWin, `document.getElementById('list').innerHTML = new Array(6).fill('<li class="empty">占位待办</li>').join('')`);
    await wait(500);
    nd = await noteDims();
    const hMany = noteWin.getBounds().height;
    check('待办变多时窗口自动增高并贴合内容', Math.abs(hMany - nd.noteH) <= 1 && hMany > hOne, `增高后 ${hMany}（单条 ${hOne}）/ 内容 ${nd.noteH}`);
    // 4. 内容再变回 1 条 → 窗口自动缩回
    await js(noteWin, `document.getElementById('list').innerHTML = ${JSON.stringify('<li class="empty">只有一条</li>')}`);
    await wait(500);
    nd = await noteDims();
    const hOne2 = noteWin.getBounds().height;
    check('内容变少后窗口自动缩回并贴合内容', Math.abs(hOne2 - hOne) <= 1 && Math.abs(hOne2 - nd.noteH) <= 1 && hOne2 < hMany, `缩回后 ${hOne2}（增高时 ${hMany}）/ 内容 ${nd.noteH}`);
    // 内容恢复 → 窗口回到原高度
    await js(noteWin, `document.getElementById('list').innerHTML = ${JSON.stringify(origListHtml)}`);
    await wait(500);
    check('内容恢复后窗口高度也恢复', Math.abs(noteWin.getBounds().height - hBase) <= 1, `恢复后 ${noteWin.getBounds().height}，原 ${hBase}`);
    // 5. 打开“记一条待办”表单 → 变高；取消 → 缩回
    await click(noteWin, '#addToggle');
    await wait(450);
    nd = await noteDims();
    const hAdd = noteWin.getBounds().height;
    check('展开快速记录表单时窗口跟着变高且贴合', Math.abs(hAdd - nd.noteH) <= 1 && hAdd > hBase, `表单窗口 ${hAdd} / 内容 ${nd.noteH}（原 ${hBase}）`);
    await click(noteWin, '#a-cancel');
    await wait(450);
    check('取消记录后窗口缩回原高度', Math.abs(noteWin.getBounds().height - hBase) <= 1, `取消后 ${noteWin.getBounds().height}，原 ${hBase}`);
    // 6. 收起小条 → 高度只有小条那么高
    await js(noteWin, 'window.api.setSettings({ collapsed: true })');
    await wait(600);
    nd = await noteDims();
    const hBar = noteWin.getBounds().height;
    check('收起成小条后窗口只有小条高（无残留高度）', nd.collapsed && Math.abs(hBar - nd.barH) <= 1 && hBar <= 70, `小条窗口 ${hBar} / 小条 ${nd.barH}`);
    await js(noteWin, 'window.api.setSettings({ collapsed: false })');
    await wait(600);
    check('重新展开后高度恢复贴合', Math.abs(noteWin.getBounds().height - hBase) <= 1, `展开后 ${noteWin.getBounds().height}，原 ${hBase}`);

    /* ================= 4e. 窗口拖动（不依赖系统拖拽区） ================= */
    section('窗口拖动：整张便签 / 收起小条 / 主窗口标题栏');
    noteWin.showInactive();
    await js(noteWin, 'window.api.setSettings({ collapsed: false })');
    await wait(650);

    // 用合成 PointerEvent 模拟“按下 → 移动 → 松开”（环境里无法注入真实鼠标）
    const synthDrag = (w, x, y, dx, dy) => js(w, `(() => {
      const x = ${x}, y = ${y}, dx = ${dx}, dy = ${dy};
      const target = document.elementFromPoint(x, y);
      if (!target) return 'none';
      const mk = (type, extra) => new PointerEvent(type, Object.assign({
        bubbles: true, cancelable: true, pointerId: 7, pointerType: 'mouse', isPrimary: true,
        button: 0, buttons: 1, clientX: x, clientY: y, screenX: 800 + x, screenY: 500 + y
      }, extra));
      target.dispatchEvent(mk('pointerdown'));
      for (let i = 1; i <= 4; i++) target.dispatchEvent(mk('pointermove', { screenX: 800 + x + dx * i / 4, screenY: 500 + y + dy * i / 4 }));
      target.dispatchEvent(mk('pointerup', { buttons: 0, screenX: 800 + x + dx, screenY: 500 + y + dy }));
      return target.tagName + '.' + (target.className || '') + '#' + (target.id || '');
    })()`);
    const centerOf = (w, sel, fx = 0.5, fy = 0.5) => js(w, `(() => {
      const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width * ${fx}), y: Math.round(r.top + r.height * ${fy}) };
    })()`);
    const readDisk = () => JSON.parse(fs.readFileSync(path.join(testData, 'data.json'), 'utf8'));

    // 1. 便签标题区（日期文字）拖动
    let nb0 = noteWin.getBounds();
    let np = await centerOf(noteWin, '#date', 0.35, 0.5);
    await synthDrag(noteWin, np.x, np.y, -70, 88);
    await wait(450);
    let nb1 = noteWin.getBounds();
    eq('按住便签顶部日期区可拖动窗口', { dx: nb1.x - nb0.x, dy: nb1.y - nb0.y }, { dx: -70, dy: 88 });
    eq('拖动后便签尺寸保持不变（不会越拖越大）', { w: nb1.width, h: nb1.height }, { w: nb0.width, h: nb0.height });

    // 1b. 连续多帧拖动（模拟真实鼠标边拖边移动，覆盖 Electron 非 100% 缩放下 setPosition 把窗口撑大的问题）
    const sizeBeforeMany = { w: noteWin.getBounds().width, h: noteWin.getBounds().height };
    const posBeforeMany = { x: noteWin.getBounds().x, y: noteWin.getBounds().y };
    await js(noteWin, `(async () => {
      const t = document.querySelector('#date');
      const r = t.getBoundingClientRect();
      const x = Math.round(r.left + r.width * 0.3), y = Math.round(r.top + r.height * 0.5);
      const mk = (type, sx, sy) => new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 9, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1, clientX: x, clientY: y, screenX: sx, screenY: sy });
      t.dispatchEvent(mk('pointerdown', 900, 500));
      for (let i = 1; i <= 36; i++) {
        t.dispatchEvent(mk('pointermove', 900 - i * 2, 500 + i));
        await new Promise(res => setTimeout(res, 16));
      }
      t.dispatchEvent(mk('pointerup', 828, 536));
      await new Promise(res => setTimeout(res, 80));
    })()`);
    await wait(450);
    const nbMany = noteWin.getBounds();
    const sizeMany = { w: nbMany.width, h: nbMany.height };
    check('连续多帧拖动后位置跟上了', nbMany.x < posBeforeMany.x && nbMany.y > posBeforeMany.y, `移动前 ${JSON.stringify(posBeforeMany)}，移动后 ${JSON.stringify({ x: nbMany.x, y: nbMany.y })}`);
    check('连续多帧拖动后窗口尺寸不变（修复拖动变大 bug）', Math.abs(sizeMany.w - sizeBeforeMany.w) <= 1 && Math.abs(sizeMany.h - sizeBeforeMany.h) <= 1, `拖动前 ${JSON.stringify(sizeBeforeMany)}，拖动后 ${JSON.stringify(sizeMany)}`);
    nb1 = nbMany;

    // 2. 便签列表里的时间列（非按钮、非“打开主窗口”区域）也能拖
    const dragDay = dstr(new Date(Date.now() + 86400000));
    await js(noteWin, `window.api.saveEvent({ date: ${JSON.stringify(dragDay)}, start: '15:00', end: '16:00', title: 'E2E拖动测试行', loc: '', type: '其他', remind: 0, repeat: 'none', note: '' })`);
    await wait(450);
    np = await centerOf(noteWin, '.note-list .li-when', 0.5, 0.5);
    if (np) {
      await synthDrag(noteWin, np.x, np.y, 34, -22);
      await wait(450);
      const nb2 = noteWin.getBounds();
      eq('从便签列表的时间列也能拖动', { dx: nb2.x - nb1.x, dy: nb2.y - nb1.y }, { dx: 34, dy: -22 });
      nb1 = nb2;
    } else {
      check('列表里有可测试的待办行', false, '没有 .li-when');
    }
    const dragEv = (await getState(noteWin)).events.find(e => e.title === 'E2E拖动测试行');
    if (dragEv) { await js(noteWin, `window.api.removeEvent(${JSON.stringify(dragEv.id)})`); await wait(300); }

    // 3. 位置写入设置并落盘
    await wait(350);
    const posDisk = readDisk().settings.pos;
    eq('拖动后便签位置写入 data.json', posDisk, { x: nb1.x, y: nb1.y });

    // 4. 按在按钮上不会触发拖动（也不会误触按钮）
    np = await centerOf(noteWin, '#btnTop', 0.5, 0.5);
    await synthDrag(noteWin, np.x, np.y, 45, 45);
    await wait(350);
    eq('按住便签上的按钮拖动不会移动窗口', noteWin.getBounds().x + ',' + noteWin.getBounds().y, nb1.x + ',' + nb1.y);
    eq('按钮上的误拖不会改变置顶状态', (await getState(noteWin)).settings.noteTop, true);

    // 5. 收起成小条后，拖小条能移动，且不会被当成“点击展开”
    await js(noteWin, 'window.api.setSettings({ collapsed: true })');
    await wait(650);
    const cb0 = noteWin.getBounds();
    np = await centerOf(noteWin, '#bar', 0.25, 0.5);
    await synthDrag(noteWin, np.x, np.y, 55, -36);
    await wait(450);
    const cb1 = noteWin.getBounds();
    check('收起成小条后也能拖动', Math.abs((cb1.x - cb0.x) - 55) <= 1 && (cb1.y - cb0.y) === -36, `实际 ${JSON.stringify({ dx: cb1.x - cb0.x, dy: cb1.y - cb0.y })}`);
    eq('拖小条不会被误判成点击展开', (await getState(noteWin)).settings.collapsed, true);
    await wait(450);
    await click(noteWin, '#bar');
    await wait(500);
    eq('小条正常点击仍能展开', (await getState(noteWin)).settings.collapsed, false);
    await wait(400);

    // 6. 主窗口标题栏拖动
    mainWin.show();
    await wait(350);
    const mb0 = mainWin.getBounds();
    let mp = await centerOf(mainWin, '.tb-title', 0.5, 0.5);
    await synthDrag(mainWin, mp.x, mp.y, -46, 64);
    await wait(450);
    const mb1 = mainWin.getBounds();
    eq('按住主窗口标题栏可拖动', { dx: mb1.x - mb0.x, dy: mb1.y - mb0.y }, { dx: -46, dy: 64 });

    // 7. 按在标题栏按钮上拖动不会移动主窗口
    mp = await centerOf(mainWin, '#btnSettings', 0.5, 0.5);
    if (mp && !(await js(mainWin, "document.getElementById('setMask').classList.contains('hidden')"))) {
      // 设置弹窗若已打开会遮住标题栏，先关掉
      await js(mainWin, "document.getElementById('setClose').click()");
      await wait(300);
      mp = await centerOf(mainWin, '#btnSettings', 0.5, 0.5);
    }
    await synthDrag(mainWin, mp.x, mp.y, 50, 50);
    await wait(350);
    const mb2 = mainWin.getBounds();
    eq('按住标题栏按钮拖动不会移动主窗口', { dx: mb2.x - mb1.x, dy: mb2.y - mb1.y }, { dx: 0, dy: 0 });

    // 8. 最大化时拖标题栏：先还原再跟随拖动
    mainWin.maximize();
    await wait(650);
    if (mainWin.isMaximized()) {
      const mx0 = mainWin.getBounds();
      mp = await centerOf(mainWin, '.tb-title', 0.5, 0.5);
      await synthDrag(mainWin, mp.x, mp.y, 40, 30);
      await wait(500);
      const mx1 = mainWin.getBounds();
      eq('最大化时拖标题栏会先还原窗口', mainWin.isMaximized(), false);
      check('还原后位置跟随拖动变化', mx1.x !== mx0.x || mx1.y !== mx0.y, `还原前 ${JSON.stringify(mx0)}，还原后 ${JSON.stringify(mx1)}`);
    } else {
      check('主窗口可最大化（跳过最大化拖动用例）', false, 'maximize() 未生效');
    }

    /* ================= 5. 落盘校验 ================= */
    section('数据落盘与同步');
    noteWin.showInactive();
    await wait(300);
    await js(noteWin, "window.api.saveEvent({ date: '2026-12-25', start: '10:00', end: '11:00', title: 'E2E落盘校验', loc: '', type: '其他', remind: 30, repeat: 'none', note: '' })");
    await wait(350);
    const saved = JSON.parse(fs.readFileSync(path.join(testData, 'data.json'), 'utf8'));
    const diskEv = saved.events.find(e => e.title === 'E2E落盘校验');
    check('通过界面保存同步写入 data.json', !!diskEv);
    check('落盘后没有 .tmp 残留文件', !fs.existsSync(path.join(testData, 'data.json.tmp')));
    if (diskEv) {
      await js(noteWin, `window.api.removeEvent(${JSON.stringify(diskEv.id)})`);
      await wait(300);
    }
    const saved2 = JSON.parse(fs.readFileSync(path.join(testData, 'data.json'), 'utf8'));
    check('删除也同步落盘', !saved2.events.some(e => e.title === 'E2E落盘校验'));

    check('测试结束后窗口仍正常运行', !mainWin.isDestroyed() && !noteWin.isDestroyed());
  } catch (e) {
    fail++;
    failures.push('异常中断: ' + e.message);
    console.error('\n[E2E] 执行异常:', e);
  }

  console.log(`\n==== 端到端测试：${pass} 通过，${fail} 失败 ====`);
  if (failures.length) console.log('失败项：\n - ' + failures.join('\n - '));
  app.exit(fail ? 1 : 0);
});
