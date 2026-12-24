const fs = require('fs');
const path = require('path');

/* ---------- 日期小工具 ---------- */
function pad(n) { return String(n).padStart(2, '0'); }
function dateStr(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function addDays(base, n) { const d = new Date(base); d.setDate(d.getDate() + n); return d; }

/* ---------- 首次运行的示例数据（相对今天生成） ---------- */
function seedEvents() {
  const now = new Date();
  const t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const D = n => dateStr(addDays(t0, n));
  const mk = (o) => Object.assign({
    id: 'seed-' + Math.random().toString(36).slice(2, 9),
    loc: '', type: '其他', note: '', remind: 30, sound: true, soundLead: 30, repeat: 'none',
    source: '示例', doneDates: [], demo: true, createdAt: Date.now()
  }, o);

  const list = [
    mk({ date: D(-1), start: '09:00', end: '10:00', title: '安全生产培训', loc: '培训室', type: '会议', doneDates: [D(-1)] }),
    mk({ date: D(0),  start: '09:00', end: '10:30', title: '部门周会', loc: '三楼会议室 A · 6 人', type: '会议' }),
    mk({ date: D(0),  start: '11:00', end: '12:00', title: '客户对接电话', loc: '张经理 · 138****6621', type: '对接沟通' }),
    mk({ date: D(0),  start: '14:00', end: '15:30', title: '系统巡检（内网）', loc: 'B 区机房 · 带巡检表', type: '现场支持' }),
    mk({ date: D(0),  start: '16:00', end: '17:00', title: '月度报表整理', loc: '工位 · 需财务数据', type: '其他' }),
    mk({ date: D(0),  start: '19:00', end: '21:00', title: '夜间值班', loc: '一号楼值班室', type: '值班', note: '记得带钥匙和巡检表' }),
    mk({ date: D(2),  start: '08:00', end: '12:00', title: '现场支持', loc: '客户现场 · 带工具包', type: '现场支持' }),
    mk({ date: D(4),  start: '13:30', end: '17:00', title: '系统割接演练', loc: '机房 · 需提前报备', type: '值班' }),
    mk({ date: D(8),  start: '09:00', end: '12:00', title: '季度复盘会', loc: '大会议室', type: '会议' }),
    mk({ date: D(14), start: '19:00', end: '21:00', title: '夜间值班', loc: '一号楼值班室', type: '值班' })
  ];
  return list;
}

function defaultData(firstRun) {
  return {
    events: firstRun ? seedEvents() : [],
    settings: {
      collapsed: false,
      noteVisible: true,
      noteTop: true,
      noteTheme: 'mist',
      pos: null,
      seeded: firstRun
    },
    fired: {}
  };
}

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'data.json');
    this.firstRun = !fs.existsSync(this.file);
    this.data = this.load();
  }

  load() {
    if (!fs.existsSync(this.file)) return defaultData(true);
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const base = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
      const data = Object.assign(defaultData(false), base);
      data.settings = Object.assign(defaultData(false).settings, base.settings || {});
      data.events = Array.isArray(base.events) ? base.events : [];
      data.fired = base.fired && typeof base.fired === 'object' ? base.fired : {};
      return data;
    } catch (e) {
      // 文件损坏：先备份原文件，再以空数据启动（不要用示例数据覆盖现场）
      let backup = '';
      try {
        backup = `${this.file}.broken-${Date.now()}`;
        fs.writeFileSync(backup, fs.readFileSync(this.file), 'utf8');
      } catch (_) { backup = ''; }
      console.error(`[store] data.json 读取失败${backup ? '，已备份到 ' + backup : '（备份失败）'}:`, e.message);
      return defaultData(false);
    }
  }

  save() {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      // 先写临时文件再改名，避免写一半断电/崩溃把数据文件写坏
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (e) {
      console.error('[store] save failed:', e.message);
    }
  }
}

module.exports = { Store, pad, dateStr, addDays };
