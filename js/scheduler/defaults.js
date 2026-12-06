/* ─────────────────────────────────────────────
   scheduler/defaults.js — ข้อมูลเริ่มต้น (ใช้ตอนเปิดครั้งแรก หรือกด "คืนค่าเริ่มต้น")
   หลังจากนั้นแก้ทุกอย่างได้จากหน้าเว็บ ข้อมูลจริงเก็บใน localStorage
   ───────────────────────────────────────────── */
(function (root) {
  'use strict';

  // วันใส่ชุดพละของแต่ละห้อง (0=จันทร์ 1=อังคาร 2=พุธ 3=พฤหัสบดี 4=ศุกร์)
  const CLASSES = {
    '5/2': [1], '5/3': [0], '5/4': [4], '5/5': [3], '5/6': [0], '5/7': [1],
    '5/8': [0, 2], '5/9': [1, 3], '5/11': [1], '5/12': [3], '5/13': [2], '5/16': [1]
  };

  // [ชื่อ, เพศ M/F, ห้อง]
  const MEMBERS = [
    ['ลูกเกด', 'F', '5/5'], ['มาวิน', 'M', '5/5'], ['เกรซ', 'F', '5/5'], ['กระต่าย', 'F', '5/5'],
    ['ตังค์', 'M', '5/5'], ['พีค', 'F', '5/6'], ['ยีนส์', 'F', '5/6'], ['ไตเติ้ล', 'M', '5/6'],
    ['ปลื้ม', 'M', '5/6'], ['ซานต้า', 'F', '5/6'], ['เอย', 'F', '5/7'], ['โฮป', 'F', '5/7'],
    ['ปูน', 'F', '5/8'], ['เดียร์', 'F', '5/9'], ['ลีอัน', 'F', '5/12'], ['อาร์ต', 'F', '5/12'],
    ['ลันเต', 'F', '5/12'], ['ไจ๋', 'F', '5/12'], ['ออกัส', 'F', '5/12'], ['ม่อน', 'F', '5/16'],
    ['น้ำหนึ่ง', 'F', '5/16'], ['ฟ้า/5', 'F', '5/5'], ['พิ้งกี้', 'F', '5/16'], ['ทอฝัน', 'F', '5/16'],
    ['เมย์', 'F', '5/5']
  ];
  // ทีมประจำประตู4: เวรแค่ประตู4 วนกันทีละคู่ [ชื่อ, เพศ] (ไม่ต้องใส่ห้อง เพราะไม่ได้เป็นพิธีกร/เชิญธง)
  const GATE4_TEAM = [
    [['เปียโน', 'F'], ['ชมพู่', 'F']],
    [['ใบหม่อน', 'F'], ['ธีร์', 'M']],
    [['วุ้นเส้น', 'F'], ['ฟ้า/8', 'F']],
    [['กาละแม', 'F'], ['ตองหนึ่ง', 'F']],
    [['แคมปัส', 'M'], ['มุกดา', 'F']],
    [['หมิว', 'F'], ['ข้าวหอม', 'F']]
  ];
  const GATE4_STATION = 'gate3';
  const EXEC = ['พิ้งกี้', 'เมย์', 'ทอฝัน'];          // ฝ่ายบริหาร (เรียงตามลำดับวน)
  const MC_A = ['มาวิน', 'กระต่าย', 'ไจ๋'];            // พิธีกรกลุ่มหลัก
  const MC_B = ['ยีนส์', 'เดียร์', 'อาร์ต', 'ลันเต'];   // พิธีกรกลุ่มคู่

  // type: exec | mc | flag | normal
  // pairs = [[idA,idB],...] → จุดนี้เป็น "ทีมประจำจุด" (ตั้งค่าใน buildState / หน้าตั้งค่า)
  // min = ต้องมีอย่างน้อย, ideal = ปกติ, max = สูงสุด
  // ลำดับในรายการ = ลำดับแถวในตาราง (ตามรูปแบบตารางที่ใช้ส่งกลุ่ม)
  // priority = ความสำคัญตอนคนไม่พอ (1 = ได้คนก่อน) ใช้กับจุดทั่วไป
  // lanes = แยกแถว ม.1–ม.(สูงสุด) ในตารางสำหรับแคป
  // group = จุดที่คล้ายกัน ระบบจะพยายามไม่ให้คนวนอยู่กลุ่มเดิมทั้งสัปดาห์
  const STATIONS = [
    { id: 'slow5', name: 'สายเฉื่อยหน้าอาคาร5', type: 'normal', min: 1, ideal: 1, max: 6, group: 'สายเฉื่อย', priority: 3, lanes: true },
    { id: 'slowDome', name: 'สายเฉื่อยหลังโดม', type: 'normal', min: 1, ideal: 1, max: 6, group: 'สายเฉื่อย', priority: 3, lanes: true },
    { id: 'mc', name: 'พิธีกร', type: 'mc', min: 2, ideal: 2, max: 2, group: '' },
    { id: 'flag', name: 'เชิญธง', type: 'flag', min: 2, ideal: 2, max: 2, group: '' },
    { id: 'exec', name: 'เวรบริหาร', type: 'exec', min: 1, ideal: 1, max: 1, group: '' },
    { id: 'gate1', name: 'ประตู1', type: 'normal', min: 2, ideal: 2, max: 2, group: 'ประตู', priority: 1 },
    { id: 'gate2', name: 'ประตู2', type: 'normal', min: 2, ideal: 2, max: 2, group: 'ประตู', priority: 1 },
    { id: 'gate3', name: 'ประตู4', type: 'normal', min: 2, ideal: 2, max: 2, group: 'ประตู', priority: 1 },
    { id: 'sirindhorn', name: 'มุมรักสิรินธร', type: 'normal', min: 1, ideal: 1, max: 1, group: '', priority: 1 },
    { id: 'slow9', name: 'สายเฉื่อยหน้าอาคาร9', type: 'normal', min: 1, ideal: 2, max: 2, group: 'สายเฉื่อย', priority: 2 },
    { id: 'wcBasket', name: 'ห้องน้ำสนามบาส', type: 'normal', min: 1, ideal: 2, max: 2, group: 'ห้องน้ำ', priority: 2 },
    { id: 'wc10', name: 'ห้องน้ำอาคาร10', type: 'normal', min: 1, ideal: 2, max: 2, group: 'ห้องน้ำ', priority: 2 },
    { id: 'garage', name: 'โรงรถหน้าสหกรณ์', type: 'normal', min: 1, ideal: 1, max: 1, group: '', priority: 1 }
  ];
  // ชื่อจุดเวอร์ชันก่อน ๆ (ข้อมูลที่บันทึกไว้แล้วจะถูกเปลี่ยนเป็นชื่อปัจจุบันให้อัตโนมัติ)
  // ชื่อที่ผู้ใช้ตั้งเองจะไม่ถูกแตะ
  const OLD_NAMES = {
    gate1: ['ประตู 1'], gate2: ['ประตู 2'], gate3: ['ประตู 3', 'ประตู3'],
    slow9: ['สายเฉื่อยหน้าอาคาร 9'], wc10: ['ห้องน้ำอาคาร 10'], slow5: ['สายเฉื่อยหน้าอาคาร 5']
  };

  const SETTINGS = { execJoinNormal: true, historyWeeks: 8, sheetTheme: 'light' };
  const LEAVE_REASONS = ['ลาป่วย', 'ลากิจ', 'ลาไปค่าย'];

  let seq = 0;
  const uid = () => 'm' + Date.now().toString(36) + (seq++).toString(36) + Math.random().toString(36).slice(2, 6);

  function buildState(currentWeek) {
    const members = MEMBERS.map(([name, gender, cls]) => ({
      id: uid(), name, gender, cls,
      role: EXEC.includes(name) ? 'exec' : 'normal',
      mc: MC_A.includes(name) ? 'A' : MC_B.includes(name) ? 'B' : ''
    }));
    // เรียงฝ่ายบริหารตามลำดับวนที่กำหนด (คนอื่นอยู่ตำแหน่งเดิม)
    const slots = [];
    members.forEach((m, i) => { if (m.role === 'exec') slots.push(i); });
    const execSorted = slots.map(i => members[i]).sort((a, b) => EXEC.indexOf(a.name) - EXEC.indexOf(b.name));
    slots.forEach((i, k) => { members[i] = execSorted[k]; });
    const stations = JSON.parse(JSON.stringify(STATIONS));
    addTeam(members, stations);
    return {
      version: 2,
      members,
      classes: JSON.parse(JSON.stringify(CLASSES)),
      stations,
      settings: Object.assign({}, SETTINGS),
      weeks: {},
      currentWeek
    };
  }

  // เพิ่มทีมประจำประตู4 (ใช้ทั้งตอนสร้างใหม่ และตอนอัปเกรดข้อมูลเดิม)
  function addTeam(members, stations) {
    const st = stations.find(s => s.id === GATE4_STATION);
    if (!st) return false;
    st.pairs = GATE4_TEAM.map(pair => pair.map(([name, gender]) => {
      let m = members.find(x => x.name === name);
      if (!m) { m = { id: uid(), name, gender, cls: '', role: 'normal', mc: '' }; members.push(m); }
      return m.id;
    }));
    return true;
  }

  root.SchedulerDefaults = { CLASSES, MEMBERS, EXEC, MC_A, MC_B, STATIONS, OLD_NAMES, SETTINGS, LEAVE_REASONS, GATE4_TEAM, GATE4_STATION, addTeam, buildState, uid };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SchedulerDefaults;
})(typeof window !== 'undefined' ? window : globalThis);
