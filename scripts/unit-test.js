/* 纯 Node 单元测试：存储读写（首次运行 / 原子写入 / 损坏恢复）与日期时间工具
   运行：node scripts/unit-test.js */
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { Store } = require('../src/store');

let pass = 0, fail = 0;
function ok(name) { pass++; console.log('  ✓ ' + name); }
function bad(name, extra) { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
function check(name, cond, extra) { cond ? ok(name) : bad(name, extra); }
function eq(name, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  check(name, a === e, `实际 ${a}，期望 ${e}`);
}
function section(t) { console.log('\n## ' + t); }

/* ================= 存储 ================= */
section('Store 存储');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'worknote-test-'));
const dir = path.join(tmpRoot, 'data');
const file = path.join(dir, 'data.json');

const st = new Store(dir);
eq('首次运行 firstRun=true', st.firstRun, true);
eq('首次运行带 10 条示例', st.data.events.length, 10);
eq('默认便签配色 mist', st.data.settings.noteTheme, 'mist');
eq('默认便签可见', st.data.settings.noteVisible, true);
check('示例任务默认开启声音提醒', st.data.events.length === 10 && st.data.events.every(e => e.sound === true));
check('示例任务默认声音提醒提前 30 分钟', st.data.events.length === 10 && st.data.events.every(e => e.soundLead === 30));
st.save();
check('保存后 data.json 存在', fs.existsSync(file));
check('保存后无 .tmp 残留', !fs.existsSync(file + '.tmp'));
eq('落盘 JSON 可解析且 10 条', JSON.parse(fs.readFileSync(file, 'utf8')).events.length, 10);

const st2 = new Store(dir);
eq('再次加载 firstRun=false', st2.firstRun, false);
eq('再次加载数据一致', st2.data.events.length, 10);
eq('再次加载保留示例标记', st2.data.events.filter(e => e.demo).length, 10);

// 设置补齐
fs.writeFileSync(file, JSON.stringify({ settings: { noteTheme: 'mint' }, events: [{ id: 'x', title: 'a', date: '2026-12-15', start: '09:00', end: '10:00' }] }), 'utf8');
const st3 = new Store(dir);
eq('只存了部分 settings 时补齐默认值', st3.data.settings, { collapsed: false, noteVisible: true, noteTop: true, noteTheme: 'mint', pos: null, seeded: false });
eq('默认便签置顶 noteTop=true', st.data.settings.noteTop, true);
eq('保留已有事项', st3.data.events.length, 1);

// 损坏文件恢复
fs.writeFileSync(file, '{broken json', 'utf8');
const st4 = new Store(dir);
eq('损坏文件 → 不崩溃、空数据', st4.data.events.length, 0);
eq('损坏文件 → 不用示例覆盖', st4.data.events.filter(e => e.demo).length, 0);
check('损坏文件 → firstRun=false（不重新播种）', st4.firstRun === false);
const backups = fs.readdirSync(dir).filter(n => n.startsWith('data.json.broken-'));
check('损坏文件 → 生成备份文件', backups.length === 1, JSON.stringify(fs.readdirSync(dir)));
check('备份内容保留原文件', backups.length === 1 && fs.readFileSync(path.join(dir, backups[0]), 'utf8') === '{broken json');

// JSON 为 null / 数组
fs.writeFileSync(file, 'null', 'utf8');
const st5 = new Store(dir);
eq('data.json 为 null → 空数据不崩', st5.data.events.length, 0);
fs.writeFileSync(file, '[]', 'utf8');
const st6 = new Store(dir);
eq('data.json 为数组 → 空数据不崩', st6.data.events.length, 0);

fs.rmSync(tmpRoot, { recursive: true, force: true });

/* ================= common.js 工具 ================= */
section('common.js 工具');
const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'common.js'), 'utf8');
const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(code, ctx);
const RS = ctx.window.RS;

eq('normTime 9 → 09:00', RS.normTime('9'), '09:00');
eq('normTime 930 → 09:30', RS.normTime('930'), '09:30');
eq('normTime 0930 → 09:30', RS.normTime('0930'), '09:30');
eq('normTime 9:5 → 09:05', RS.normTime('9:5'), '09:05');
eq('normTime 9：30 全角冒号 → 09:30', RS.normTime('9：30'), '09:30');
eq('normTime 24:00 → null', RS.normTime('24:00'), null);
eq('normTime 12:60 → null', RS.normTime('12:60'), null);
eq('normTime 垃圾 → null', RS.normTime('abc'), null);

const daily = { date: '2026-12-14', start: '09:00', end: '10:00', repeat: 'daily' };
eq('每天重复：次日命中', RS.occursOn(daily, '2026-12-15'), true);
eq('每天重复：起始日前不命中', RS.occursOn(daily, '2026-12-13'), false);
const weekly = { date: '2026-12-14', start: '09:00', end: '10:00', repeat: 'weekly' }; // 周一
eq('每周重复：下周一命中', RS.occursOn(weekly, '2026-12-21'), true);
eq('每周重复：周二不命中', RS.occursOn(weekly, '2026-12-15'), false);
const monthly = { date: '2026-01-15', start: '09:00', end: '10:00', repeat: 'monthly' };
eq('每月重复：3 月 15 命中', RS.occursOn(monthly, '2026-03-15'), true);
eq('每月重复：3 月 16 不命中', RS.occursOn(monthly, '2026-03-16'), false);
const once = { date: '2026-12-15', start: '09:00', end: '10:00', repeat: 'none' };
eq('不重复：当天命中', RS.occursOn(once, '2026-12-15'), true);
eq('不重复：次日不命中', RS.occursOn(once, '2026-12-16'), false);

const evs = [
  { id: 'a', date: '2026-12-15', start: '10:00', end: '11:00', repeat: 'none' },
  { id: 'b', date: '2026-12-15', start: '14:00', end: '15:00', repeat: 'none' },
  { id: 'c', date: '2026-12-10', start: '10:00', end: '11:00', repeat: 'weekly' }
];
eq('冲突检测：10:30–12:00 与 a 重叠', RS.conflictOf(evs, '2026-12-15', '10:30', '12:00').map(e => e.id), ['a']);
eq('冲突检测：排除自身 id', RS.conflictOf(evs, '2026-12-15', '10:30', '12:00', 'a').length, 0);
eq('冲突检测：首尾相接不算冲突', RS.conflictOf(evs, '2026-12-15', '11:00', '12:00').length, 0);
eq('冲突检测：重复事项也参与（12-17 周四命中 c）', RS.conflictOf(evs, '2026-12-17', '10:15', '10:45').map(e => e.id), ['c']);

eq('statusOf：已打勾 → done', RS.statusOf({ start: '00:00', end: '23:59', doneDates: ['2026-12-10'] }, '2026-12-10'), 'done');
eq('statusOf：过去日期未完成 → overdue', RS.statusOf({ start: '09:00', end: '10:00', doneDates: [] }, '2026-12-10'), 'overdue');
eq('statusOf：未来日期 → todo', RS.statusOf({ start: '09:00', end: '10:00', doneDates: [] }, '2099-01-01'), 'todo');

eq('fmtMD', RS.fmtMD('2026-12-15'), '12 月 15 日');
eq('dowOf（2026-12-15 周二）', RS.dowOf('2026-12-15'), '周二');
eq('addDays 跨月', RS.addDays('2026-12-31', 1), '2027-01-01');
eq('durText', RS.durText(90), '1 小时 30 分钟');

/* ================= 提醒铃声资源 ================= */
section('提醒铃声资源（assets/chime.wav）');
const wav = fs.readFileSync(path.join(__dirname, '..', 'assets', 'chime.wav'));
check('chime.wav 存在且为 RIFF/WAVE', wav.length > 100000 && wav.toString('ascii', 0, 4) === 'RIFF' && wav.toString('ascii', 8, 12) === 'WAVE');
eq('chime.wav 为 16-bit 单声道 44.1kHz PCM', { fmt: wav.readUInt16LE(20), ch: wav.readUInt16LE(22), sr: wav.readUInt32LE(24), bits: wav.readUInt16LE(34) }, { fmt: 1, ch: 1, sr: 44100, bits: 16 });
const wavSamples = (wav.length - 44) / 2;
const wavDur = wavSamples / 44100;
check('chime.wav 时长约 6 秒（循环节拍 = 每 6 秒一遍铃声）', Math.abs(wavDur - 6) < 0.01, wavDur.toFixed(3));
function wavStats(fromSec, toSec) {
  const i0 = Math.floor(fromSec * 44100), i1 = Math.min(wavSamples, Math.floor(toSec * 44100));
  let sum = 0, peak = 0, v;
  for (let i = i0; i < i1; i++) { v = wav.readInt16LE(44 + i * 2) / 32768; sum += v * v; peak = Math.max(peak, Math.abs(v)); }
  return { rms: Math.sqrt(sum / Math.max(1, i1 - i0)), peak };
}
const wavHead = wavStats(0, 1.2), wavTail = wavStats(3.0, 5.9);
check('铃声开头 1.2 秒有清晰的声音能量（三连音）', wavHead.rms > 0.03, 'rms=' + wavHead.rms.toFixed(4));
check('铃声后半段留出静音间隔（不会一直连着响）', wavTail.rms < 0.002, 'rms=' + wavTail.rms.toFixed(5));
check('铃声峰值不超过 0.9、不削波', wavStats(0, 6).peak <= 0.9 && wavStats(0, 6).peak > 0.5, 'peak=' + wavStats(0, 6).peak.toFixed(3));

console.log(`\n==== 单元测试：${pass} 通过，${fail} 失败 ====`);
process.exit(fail ? 1 : 0);
