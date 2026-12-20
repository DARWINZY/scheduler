/* ─────────────────────────────────────────────
   tests/scheduler.test.js — ชุดทดสอบระบบจัดเวร
   รันได้ 2 แบบ:
     1) node tests/scheduler.test.js
     2) เปิด tests/scheduler-tests.html ในเบราว์เซอร์
   ทุกเทสใช้ตัวสุ่มแบบกำหนด seed ผลจึงออกมาเหมือนเดิมทุกครั้ง
   ───────────────────────────────────────────── */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const S = isNode ? require('../js/scheduler/algorithm.js') : root.Scheduler;
  const D = isNode ? require('../js/scheduler/defaults.js') : root.SchedulerDefaults;
  const SH = isNode ? require('../js/scheduler/sheet.js') : root.SchedulerSheet;

  const KEY = '2026-12-07';
  const DAYS = ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์'];

  /* ───────── ตัวช่วย ───────── */
  function seeded(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }
  function setup() { return D.buildState(KEY); }
  function weekKey(i) { return S.keyOf(S.addDays(S.parseKey(KEY), 7 * i)); }
  function newWeek(state, key) {
    state.weeks[key] = S.emptyWeek();
    state.weeks[key].exec = S.suggestExec(state, key);
    return state.weeks[key];
  }
  const id = (state, name) => {
    const m = state.members.find(x => x.name === name);
    if (!m) throw new Error('ไม่พบชื่อ ' + name);
    return m.id;
  };
  const nm = (state, pid) => (state.members.find(m => m.id === pid) || {}).name || '?';
  const names = (state, ids) => ids.map(x => nm(state, x));
  const errorsOf = (state, week) => {
    const out = [];
    for (let d = 0; d < 5; d++) {
      if (week.dayOff[d]) continue;
      S.validateDay(state, week, d, week.plan[d]).filter(i => i.lv === 'error').forEach(i => out.push(`${DAYS[d]}: ${i.msg}`));
    }
    return out;
  };
  const leave = (week, pid, days) => {
    week.leave[pid] = week.leave[pid] || [false, false, false, false, false];
    days.forEach(d => { week.leave[pid][d] = true; });
  };

  /* ───────── ตัวตรวจ "กฎ" แบบละเอียด (ใช้ในเทสแบบสุ่มจำนวนมาก) ─────────
     ตรวจตามที่ผู้ใช้กำหนด และเช็กว่าถ้าจัดพิธีกร/เชิญธงไม่ได้ ต้องเป็นเพราะจัดไม่ได้จริง ๆ */
  function checkInvariants(state, week, d, plan) {
    const probs = [];
    const st = S.enabledStations(state);
    const avail = S.mainAvailableOn(state, week, d);   // สมาชิกหลัก (ไม่นับทีมประจำจุด)
    const roster = S.rosterOf(state);
    const rot = S.rotationStations(state);
    const rotIds = rot.map(s => s.id);
    const mem = {}; state.members.forEach(m => { mem[m.id] = m; });
    const uni = m => S.uniformOf(state, week, m, d);
    const allColor = S.dayIsAllColor(state, week, d);
    const okSpecial = m => allColor || uni(m) !== 'color';

    // ทุกคนที่มา อยู่ในตาราง 1 ที่พอดี / คนลาไม่ถูกจัด
    const seen = {};
    S.forEachPos(plan, (pid, sid) => {
      if (seen[pid]) probs.push(`${nm(state, pid)} ซ้ำ 2 ที่`);
      seen[pid] = sid;
      if (S.isLeave(week, pid, d)) probs.push(`${nm(state, pid)} ลาแต่ถูกจัด`);
    });
    avail.forEach(m => { if (!seen[m.id]) probs.push(`${m.name} มาแต่ไม่อยู่ในตาราง`); });

    // ทีมประจำจุด: อยู่แค่จุดของตัวเอง / จุดนั้นมีแต่คนในทีม / ได้ครบเท่าที่คนในทีมมา
    S.forEachPos(plan, (pid, sid) => {
      if (roster[pid] && roster[pid] !== sid) probs.push(`${nm(state, pid)} (ทีม${roster[pid]}) ไปอยู่ ${sid}`);
      if (rotIds.includes(sid) && roster[pid] !== sid) probs.push(`${nm(state, pid)} ไม่ใช่ทีมแต่อยู่ ${sid}`);
    });
    rot.forEach(s => {
      const here = Object.keys(roster).filter(x => roster[x] === s.id && !S.isLeave(week, x, d)).length;
      const n = (plan.assign[s.id] || []).length;
      if (n !== Math.min(here, s.ideal)) probs.push(`${s.name} มี ${n} คน (ทีมมา ${here})`);
      const pairs = S.pairsOf(state, s);
      const fullOk = pairs.some(pr => pr.every(x => !S.isLeave(week, x, d)));
      if (fullOk && !pairs.some(pr => pr.length === n && pr.every(x => plan.assign[s.id].includes(x)))) probs.push(`${s.name} มีคู่ที่มาครบ แต่ไม่ได้จัดเป็นคู่`);
    });

    const execIds = plan.assign.exec || [];
    if (avail.some(m => m.role === 'exec') && execIds.length !== 1) probs.push('มีฝ่ายบริหารว่างแต่เวรบริหารไม่ใช่ 1 คน');
    execIds.forEach(x => { if (mem[x].role !== 'exec') probs.push('เวรบริหารไม่ใช่ฝ่ายบริหาร'); });

    const mc = (plan.assign.mc || []).map(x => mem[x]);
    if (mc.length) {
      if (mc.length !== 2 || !mc.some(m => m.mc === 'A') || !mc.some(m => m.mc === 'B')) probs.push('คู่พิธีกรผิดรูปแบบ');
      if (!mc.every(okSpecial)) probs.push('พิธีกรใส่กีฬาสีทั้งที่ไม่ใช่วันกีฬาสีทั้งหมด');
    }
    const fl = (plan.assign.flag || []).map(x => mem[x]);
    if (fl.length) {
      if (fl.length !== 2 || fl[0].gender === fl[1].gender) probs.push('เชิญธงไม่ใช่ชาย–หญิง');
      if (fl.length === 2 && uni(fl[0]) !== uni(fl[1])) probs.push('เชิญธงชุดไม่ตรงกัน');
      if (!fl.every(okSpecial)) probs.push('เชิญธงใส่กีฬาสีทั้งที่ไม่ใช่วันกีฬาสีทั้งหมด');
    }

    // ถ้าพิธีกร/เชิญธงว่าง ต้องพิสูจน์ได้ว่าจัดให้ครบไม่ได้จริง
    const pool = avail.filter(m => !execIds.includes(m.id) && okSpecial(m) && (state.settings.execJoinNormal || m.role !== 'exec'));
    const mcPairs = [];
    pool.filter(m => m.mc === 'A').forEach(a => pool.filter(m => m.mc === 'B').forEach(b => mcPairs.push([a, b])));
    const flagPairs = [];
    pool.filter(m => m.gender === 'M').forEach(a => pool.filter(m => m.gender === 'F' && uni(m) === uni(a)).forEach(b => flagPairs.push([a, b])));
    const bothPossible = mcPairs.some(p => flagPairs.some(f => !f.some(x => p.includes(x))));
    if (bothPossible && (!mc.length || !fl.length)) probs.push('จัดพิธีกรและเชิญธงให้ครบได้ แต่ระบบจัดไม่ครบ');
    if (!mc.length && mcPairs.length && !flagPairs.length) probs.push('จัดพิธีกรได้แต่ปล่อยว่าง');
    if (!fl.length && flagPairs.length && !mcPairs.length) probs.push('จัดเชิญธงได้แต่ปล่อยว่าง');

    // จุดทั่วไป: ถ้าคนพอ ต้องได้ขั้นต่ำครบทุกจุด และไม่มีจุดไหนเกินสูงสุด
    const normals = st.filter(s => s.type === 'normal' && !rotIds.includes(s.id));
    const restCount = normals.reduce((a, s) => a + (plan.assign[s.id] || []).length, 0) + plan.standby.length;
    const sumMin = normals.reduce((a, s) => a + s.min, 0);
    normals.forEach(s => {
      const n = (plan.assign[s.id] || []).length;
      if (restCount >= sumMin && n < s.min) probs.push(`${s.name} ต่ำกว่าขั้นต่ำทั้งที่คนพอ`);
      if (n > s.max) probs.push(`${s.name} เกินสูงสุด`);
    });
    // มีคนสำรอง ทั้งที่ยังมีจุดรับเพิ่มได้ = ผิด
    const room = normals.some(s => (plan.assign[s.id] || []).length < s.max);
    if (state.settings.execJoinNormal && plan.standby.length && room) probs.push('มีคนสำรองทั้งที่จุดยังรับเพิ่มได้');
    return probs;
  }

  /* ───────── ชุดเทส ───────── */
  const tests = [];
  const test = (group, name, fn) => tests.push({ group, name, fn });

  // ── 1. เงื่อนไขพื้นฐาน
  test('พื้นฐาน', 'สัปดาห์ปกติ 25 คน: ทุกวันถูกเงื่อนไขทั้งหมด และทุกคนได้ลงเวรวันละ 1 จุด', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    S.planWeek(s, KEY, 'fresh', seeded(1));
    t.eq(errorsOf(s, w), [], 'ไม่มีข้อผิดพลาด');
    for (let d = 0; d < 5; d++) t.eq(checkInvariants(s, w, d, w.plan[d]), [], `${DAYS[d]} ผ่านกฎทุกข้อ`);
    t.showWeek(s, w);
  });
  test('พื้นฐาน', 'จำนวนคนต่อจุดตามที่กำหนด (25 คน + ทีมประตู4 12 คน)', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    S.planWeek(s, KEY, 'fresh', seeded(2));
    const p = w.plan[0], c = sid => p.assign[sid].length;
    t.eq([c('gate1'), c('gate2'), c('gate3')], [2, 2, 2], 'ประตู 1/2/4 จุดละ 2 คน');
    t.eq([c('sirindhorn'), c('garage')], [1, 1], 'มุมรักสิรินธร 1, โรงรถ 1');
    t.eq([c('slow9'), c('wcBasket'), c('wc10')], [2, 2, 2], 'อาคาร 9 / ห้องน้ำ ได้ 2 คนตามปกติ');
    t.ok(c('slow5') >= 5 && c('slow5') <= 6, `สายเฉื่อยหน้าอาคาร5 = ${c('slow5')} (ปกติ 5 คน สูงสุด 6)`);
    t.eq(c('slowDome'), 2, 'สายเฉื่อยหลังโดม 2 คนพอ');
  });

  // ── 2. พิธีกร
  test('พิธีกร', 'ทุกวันเป็นคู่ (มาวิน/กระต่าย/ไจ๋) + (ยีนส์/เดียร์/อาร์ต/ลันเต) เท่านั้น', (t) => {
    const s = setup(); const A = D.MC_A, B = D.MC_B;
    for (let i = 0; i < 4; i++) { newWeek(s, weekKey(i)); S.planWeek(s, weekKey(i), 'fresh', seeded(10 + i)); }
    let days = 0, bad = 0;
    for (let i = 0; i < 4; i++) S.forEachActiveDay(s.weeks[weekKey(i)], (d, p) => {
      days++;
      const [a, b] = names(s, p.assign.mc);
      if (!(A.includes(a) && B.includes(b))) bad++;
    });
    t.eq(bad, 0, `ตรวจ ${days} วัน คู่ผิดรูปแบบ 0 วัน`);
  });
  test('พิธีกร', 'กลุ่มหลัก 3 คนหมุนกัน ไม่ขึ้นติดกัน 2 วัน', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    S.planWeek(s, KEY, 'fresh', seeded(3));
    const seq = w.plan.map(p => nm(s, p.assign.mc[0]));
    t.note('ลำดับกลุ่มหลัก: ' + seq.join(' → '));
    t.ok(seq.every((x, i) => i === 0 || x !== seq[i - 1]), 'ไม่มีใครขึ้นติดกัน');
  });
  test('พิธีกร', 'คนใส่เสื้อกีฬาสีไม่ถูกเลือก (บางคนใส่กีฬาสี)', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    ['มาวิน', 'กระต่าย', 'ยีนส์', 'เดียร์'].forEach(n => { w.uniform[id(s, n)] = { 0: 'color', 1: 'color', 2: 'color', 3: 'color', 4: 'color' }; });
    S.planWeek(s, KEY, 'fresh', seeded(4));
    const used = new Set();
    w.plan.forEach(p => p.assign.mc.forEach(x => used.add(nm(s, x))));
    t.eq([...used].filter(n => ['มาวิน', 'กระต่าย', 'ยีนส์', 'เดียร์'].includes(n)), [], 'มาวิน กระต่าย ยีนส์ เดียร์ (ใส่กีฬาสี) ไม่ได้เป็นพิธีกรเลย');
    t.eq(new Set(w.plan.map(p => nm(s, p.assign.mc[0]))).size, 1, 'กลุ่มหลักเหลือไจ๋คนเดียว จึงเป็นไจ๋ทุกวัน');
    t.eq(errorsOf(s, w), [], 'ไม่มีข้อผิดพลาด');
  });
  test('พิธีกร', 'วันที่ทุกคนใส่กีฬาสี → เลือกคนใส่กีฬาสีได้ตามปกติ', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    s.members.forEach(m => { w.uniform[m.id] = { 4: 'color' }; });
    S.planWeek(s, KEY, 'fresh', seeded(5));
    const p = w.plan[4];
    t.eq(p.assign.mc.length, 2, 'วันศุกร์ (กีฬาสีทั้งหมด) มีพิธีกร 2 คน');
    t.eq(p.assign.flag.length, 2, 'และมีเชิญธง 2 คน');
    t.ok(p.notes.some(n => n.includes('ทุกคนใส่เสื้อกีฬาสี')), 'มีหมายเหตุแจ้งว่าเป็นวันกีฬาสีทั้งหมด');
    t.eq(errorsOf(s, w), [], 'ไม่มีข้อผิดพลาด');
  });

  // ── 3. เชิญธง
  test('เชิญธง', 'ทุกวันเป็นชาย–หญิง และชุดเดียวกัน (นร.–นร. หรือ พละ–พละ)', (t) => {
    const s = setup();
    for (let i = 0; i < 4; i++) { newWeek(s, weekKey(i)); S.planWeek(s, weekKey(i), 'fresh', seeded(20 + i)); }
    let days = 0; const bad = [];
    for (let i = 0; i < 4; i++) {
      const w = s.weeks[weekKey(i)];
      S.forEachActiveDay(w, (d, p) => {
        days++;
        const [a, b] = p.assign.flag.map(x => s.members.find(m => m.id === x));
        if (a.gender === b.gender || S.uniformOf(s, w, a, d) !== S.uniformOf(s, w, b, d)) bad.push(d);
      });
    }
    t.eq(bad.length, 0, `ตรวจ ${days} วัน ผิดเงื่อนไข 0 วัน`);
  });
  test('เชิญธง', 'วันจันทร์ ผู้ชายที่ใส่พละ (ห้อง 5/6) ต้องคู่กับผู้หญิงที่ใส่พละ', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    ['มาวิน', 'ตังค์'].forEach(n => leave(w, id(s, n), [0]));   // เหลือชาย 5/6 (ใส่พละวันจันทร์)
    S.planWeek(s, KEY, 'fresh', seeded(6));
    const [a, b] = w.plan[0].assign.flag.map(x => s.members.find(m => m.id === x));
    t.note(`จันทร์: ${a.name} (${a.cls}) + ${b.name} (${b.cls})`);
    t.eq([S.uniformOf(s, w, a, 0), S.uniformOf(s, w, b, 0)], ['pe', 'pe'], 'ทั้งคู่ใส่ชุดพละ');
  });
  test('เชิญธง', 'เหลือผู้ชายว่างคนเดียว (มาวิน ซึ่งเป็นพิธีกรได้ด้วย) → ระบบให้มาวินเชิญธง ไม่เอาไปเป็นพิธีกร', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    ['ตังค์', 'ไตเติ้ล', 'ปลื้ม'].forEach(n => leave(w, id(s, n), [0, 1, 2, 3, 4]));
    S.planWeek(s, KEY, 'fresh', seeded(7));
    t.ok(w.plan.every(p => names(s, p.assign.flag).includes('มาวิน')), 'มาวินเชิญธงทุกวัน');
    t.ok(w.plan.every(p => !names(s, p.assign.mc).includes('มาวิน')), 'มาวินไม่ได้เป็นพิธีกรเลย');
    t.eq(errorsOf(s, w), [], 'ไม่มีข้อผิดพลาด');
  });
  test('เชิญธง', 'ผู้ชายลาหมด → จัดเชิญธงไม่ได้ ระบบแจ้งเตือน แต่จุดอื่นยังจัดได้ครบ', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    ['มาวิน', 'ตังค์', 'ไตเติ้ล', 'ปลื้ม'].forEach(n => leave(w, id(s, n), [2]));
    S.planWeek(s, KEY, 'fresh', seeded(8));
    const p = w.plan[2];
    t.eq(p.assign.flag.length, 0, 'วันพุธไม่มีเชิญธง');
    t.ok(p.notes.some(n => n.includes('จัดเชิญธงไม่ได้')), 'มีหมายเหตุอธิบายเหตุผล');
    t.ok(errorsOf(s, w).some(e => e.includes('เชิญธงไม่ครบ')), 'หน้าเว็บจะขึ้นช่องสีแดงที่เชิญธง');
    t.eq(checkInvariants(s, w, 2, p), [], 'ส่วนอื่นถูกกฎทั้งหมด');
  });

  // ── 4. เวรบริหาร
  test('เวรบริหาร', 'คนที่ฝ่ายบริหารกำหนดอยู่เวรบริหารทั้งสัปดาห์', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    w.exec = id(s, 'ทอฝัน');
    S.planWeek(s, KEY, 'fresh', seeded(9));
    t.eq(w.plan.map(p => nm(s, p.assign.exec[0])), ['ทอฝัน', 'ทอฝัน', 'ทอฝัน', 'ทอฝัน', 'ทอฝัน'], 'ทอฝันทุกวัน');
  });
  test('เวรบริหาร', 'วันที่คนนั้นลา → ดึงฝ่ายบริหารคนอื่นมาแทนเฉพาะวันนั้น', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    w.exec = id(s, 'พิ้งกี้');
    leave(w, id(s, 'พิ้งกี้'), [2]);
    S.planWeek(s, KEY, 'fresh', seeded(10));
    const seq = w.plan.map(p => nm(s, p.assign.exec[0]));
    t.note('เวรบริหาร: ' + seq.join(', '));
    t.ok(seq[2] === 'เมย์' || seq[2] === 'ทอฝัน', 'วันพุธเป็นเมย์หรือทอฝัน');
    t.eq([seq[0], seq[1], seq[3], seq[4]], ['พิ้งกี้', 'พิ้งกี้', 'พิ้งกี้', 'พิ้งกี้'], 'วันอื่นยังเป็นพิ้งกี้');
  });
  test('เวรบริหาร', 'สัปดาห์ถัดไปแนะนำคนถัดไปตามลำดับวน พิ้งกี้ → เมย์ → ทอฝัน → พิ้งกี้', (t) => {
    const s = setup(); const seq = [];
    for (let i = 0; i < 4; i++) { const w = newWeek(s, weekKey(i)); seq.push(nm(s, w.exec)); S.planWeek(s, weekKey(i), 'fresh', seeded(30 + i)); }
    t.eq(seq, ['พิ้งกี้', 'เมย์', 'ทอฝัน', 'พิ้งกี้'], seq.join(' → '));
  });
  test('เวรบริหาร', 'ฝ่ายบริหารอีก 2 คนลงเวรจุดอื่นตามปกติ (ปิดตัวเลือกได้)', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    S.planWeek(s, KEY, 'fresh', seeded(11));
    const pos = S.posMap(w.plan[0]);
    t.ok(pos[id(s, 'เมย์')] !== 'standby' && pos[id(s, 'ทอฝัน')] !== 'standby', `เมย์ อยู่ ${pos[id(s, 'เมย์')]}, ทอฝัน อยู่ ${pos[id(s, 'ทอฝัน')]}`);
    s.settings.execJoinNormal = false;
    S.planWeek(s, KEY, 'fresh', seeded(11));
    const sb = names(s, w.plan[0].standby);
    t.ok(sb.includes('เมย์') && sb.includes('ทอฝัน'), 'เมื่อปิดตัวเลือก เมย์และทอฝันไปอยู่สำรอง');
  });

  // ── 5. วันหยุด
  test('วันหยุด', 'ปิดวันจันทร์ → วันจันทร์ไม่มีตาราง วันอื่นจัดตามปกติ', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    w.dayOff[0] = true;
    S.planWeek(s, KEY, 'fresh', seeded(12));
    t.eq(w.plan[0], null, 'จันทร์ว่าง');
    t.ok(w.plan.slice(1).every(Boolean), 'อังคาร–ศุกร์มีตาราง');
    t.eq(errorsOf(s, w), [], 'ไม่มีข้อผิดพลาด');
  });
  test('วันหยุด', 'ไม่มีเวรทั้งสัปดาห์', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    w.dayOff = [true, true, true, true, true];
    S.planWeek(s, KEY, 'fresh', seeded(13));
    t.ok(w.plan.every(p => p === null), 'ทุกวันว่าง');
  });

  // ── 6. คนไม่พอ
  test('คนไม่พอ', 'มา 16 คน (พอดีขั้นต่ำ เพราะประตู4 ใช้ทีมประจำ) → อาคาร 9 / ห้องน้ำ ตัดเหลือ 1, สายเฉื่อยจุดละ 1', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    ['ลูกเกด', 'เกรซ', 'พีค', 'ซานต้า', 'เอย', 'โฮป', 'ปูน', 'ม่อน', 'น้ำหนึ่ง'].forEach(n => leave(w, id(s, n), [0]));
    S.planWeek(s, KEY, 'fresh', seeded(14));
    const p = w.plan[0], c = sid => p.assign[sid].length;
    t.eq(S.mainAvailableOn(s, w, 0).length, 16, 'มา 16 คน (ไม่นับทีมประตู4)');
    t.eq([c('gate1'), c('gate2'), c('gate3'), c('sirindhorn'), c('garage')], [2, 2, 2, 1, 1], 'จุดที่ "ต้องมี" ได้ครบ');
    t.eq([c('slow9'), c('wcBasket'), c('wc10'), c('slow5'), c('slowDome')], [1, 1, 1, 1, 1], 'จุด 2 คนตัดเหลือ 1, สายเฉื่อยจุดละ 1');
    t.eq(errorsOf(s, w), [], 'ไม่มีข้อผิดพลาด (มีแค่คำเตือนสีเหลือง)');
  });
  test('คนไม่พอ', 'มา 18 คน → เติมคนที่ 2 ให้อาคาร 9 และห้องน้ำสนามบาสก่อน (ตามลำดับความสำคัญ)', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    ['ลูกเกด', 'เกรซ', 'พีค', 'ซานต้า', 'เอย', 'โฮป', 'ปูน'].forEach(n => leave(w, id(s, n), [0]));
    S.planWeek(s, KEY, 'fresh', seeded(15));
    const p = w.plan[0], c = sid => p.assign[sid].length;
    t.eq([c('slow9'), c('wcBasket'), c('wc10'), c('slow5'), c('slowDome')], [2, 2, 1, 1, 1], 'อาคาร 9 = 2, ห้องน้ำสนามบาส = 2, ห้องน้ำอาคาร 10 = 1');
  });
  test('คนไม่พอ', 'มา 12 คน (ขาดหนัก) → จุดสำคัญได้ก่อน ระบบแจ้งจุดที่ขาด', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    s.members.filter(m => !['มาวิน', 'ตังค์', 'ไจ๋', 'ยีนส์', 'พิ้งกี้'].includes(m.name)).slice(0, 13).forEach(m => leave(w, m.id, [0]));
    S.planWeek(s, KEY, 'fresh', seeded(16));
    const p = w.plan[0];
    t.eq(S.mainAvailableOn(s, w, 0).length, 12, 'มา 12 คน (ไม่นับทีมประตู4)');
    t.ok(p.assign.exec.length === 1 && p.assign.mc.length === 2 && p.assign.flag.length === 2, 'เวรบริหาร พิธีกร เชิญธง ครบ');
    t.ok(['gate1', 'gate2', 'gate3'].every(g => p.assign[g].length === 2), 'ประตูทั้ง 3 ครบ');
    t.ok(p.notes.some(n => n.startsWith('คนไม่พอ')), 'มีหมายเหตุ: ' + (p.notes.find(n => n.startsWith('คนไม่พอ')) || ''));
    t.eq(checkInvariants(s, w, 0, p), [], 'ไม่ผิดกฎข้ออื่น');
  });

  // ── 7. ไม่ซ้ำที่เดิม
  test('ไม่ซ้ำที่เดิม', '12 สัปดาห์: ไม่มีใครอยู่จุดทั่วไปเดิม 2 วันติดกันเลย', (t) => {
    const s = setup(); let consec = 0, total = 0;
    for (let i = 0; i < 12; i++) { newWeek(s, weekKey(i)); S.planWeek(s, weekKey(i), 'fresh', seeded(40 + i)); }
    let prev = null;
    for (let i = 0; i < 12; i++) {
      S.forEachActiveDay(s.weeks[weekKey(i)], (d, p) => {
        const pm = S.posMap(p);
        for (const [pid, sid] of Object.entries(pm)) {
          const st = S.stationById(s, sid);
          if (!st || st.type !== 'normal') continue;
          total++;
          if (prev && prev[pid] === sid) consec++;
        }
        prev = pm;
      });
    }
    t.eq(consec, 0, `ตรวจ ${total} ครั้ง ซ้ำวันติดกัน ${consec} ครั้ง (รวมข้ามสัปดาห์ ศุกร์→จันทร์)`);
  });
  test('ไม่ซ้ำที่เดิม', '12 สัปดาห์: ในสัปดาห์เดียวกันแทบไม่กลับไปจุดเดิม', (t) => {
    // หน้าอาคาร5 รับวันละ 5–6 คน (สัปดาห์ละ ~30 ที่) มากกว่าจำนวนคน → บางคนต้องได้ซ้ำ จึงนับแยก
    const s = setup(); let rep = 0, total = 0, slow5Over = 0;
    for (let i = 0; i < 12; i++) {
      const w = newWeek(s, weekKey(i)); S.planWeek(s, weekKey(i), 'fresh', seeded(60 + i));
      const seen = {};
      S.forEachActiveDay(w, (d, p) => S.forEachPos(p, (pid, sid) => {
        const st = S.stationById(s, sid);
        if (!st || st.type !== 'normal') return;
        seen[pid + sid] = (seen[pid + sid] || 0) + 1;
        if (sid === 'slow5') { if (seen[pid + sid] > 2) slow5Over++; return; }
        total++;
        if (seen[pid + sid] > 1) rep++;
      }));
    }
    t.ok(rep / total < 0.03, `จุดอื่นซ้ำในสัปดาห์ ${rep}/${total} ครั้ง (${(100 * rep / total).toFixed(1)}%)`);
    t.eq(slow5Over, 0, 'ไม่มีใครอยู่หน้าอาคาร5 เกิน 2 วันในสัปดาห์เดียว');
  });
  test('ไม่ซ้ำที่เดิม', '12 สัปดาห์: แต่ละคนได้หมุนครบทุกจุด ไม่กระจุกจุดเดียว', (t) => {
    const s = setup();
    for (let i = 0; i < 12; i++) { newWeek(s, weekKey(i)); S.planWeek(s, weekKey(i), 'fresh', seeded(80 + i)); }
    const rotIds = S.rotationStations(s).map(x => x.id);
    const normals = S.enabledStations(s).filter(x => x.type === 'normal' && !rotIds.includes(x.id));
    const cnt = {};
    for (let i = 0; i < 12; i++) S.forEachActiveDay(s.weeks[weekKey(i)], (d, p) => S.forEachPos(p, (pid, sid) => {
      cnt[pid] = cnt[pid] || {}; cnt[pid][sid] = (cnt[pid][sid] || 0) + 1;
    }));
    const roster = S.rosterOf(s);
    const regular = s.members.filter(m => !m.mc && m.role !== 'exec' && m.gender === 'F' && !roster[m.id]);
    // สัดส่วนเฉลี่ยของแต่ละจุด (สายเฉื่อยรับหลายคน จึงมีสัดส่วนสูงกว่าจุดอื่นโดยธรรมชาติ)
    const all = {}; let allTot = 0;
    regular.forEach(m => normals.forEach(st => { const v = (cnt[m.id] || {})[st.id] || 0; all[st.id] = (all[st.id] || 0) + v; allTot += v; }));
    let worst = 0, worstName = '', missing = [];
    regular.forEach(m => {
      const c = cnt[m.id] || {};
      const tot = normals.reduce((a, st) => a + (c[st.id] || 0), 0);
      normals.forEach(st => {
        const share = (c[st.id] || 0) / tot - all[st.id] / allTot;
        if (share > worst) { worst = share; worstName = `${m.name} @ ${st.name}`; }
        if (!c[st.id]) missing.push(`${m.name} ไม่เคยอยู่ ${st.name}`);
      });
    });
    t.ok(worst <= 0.08, `คนที่อยู่จุดเดียวมากเกินค่าเฉลี่ยของจุดนั้นมากที่สุด = +${(worst * 100).toFixed(0)}% (${worstName})`);
    t.eq(missing, [], 'สมาชิกทั่วไปทุกคนได้อยู่ครบทุกจุดใน 12 สัปดาห์');
    let bad = 0, days = 0;
    for (let i = 0; i < 12; i++) S.forEachActiveDay(s.weeks[weekKey(i)], (d, p) => {
      days++;
      if (p.assign.slowDome.length > 1 && p.assign.slow5.length < 5) bad++;
    });
    t.eq(bad, 0, `หน้าอาคาร5 ได้ครบ 5 คนก่อนหลังโดมจะได้คนที่ 2 ทั้ง ${days} วัน`);
  });

  // ── 8. แก้ไขทีหลัง (ปรับแก้แบบเปลี่ยนน้อยที่สุด)
  test('แก้ไขทีหลัง', 'จัดเสร็จแล้วมีคนลาวันอังคาร → ปรับแก้ เปลี่ยนเฉพาะวันอังคาร และย้ายคนน้อยที่สุด', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    S.planWeek(s, KEY, 'fresh', seeded(17));
    const flagPerson = w.plan[1].assign.flag.find(x => s.members.find(m => m.id === x).gender === 'F');
    leave(w, flagPerson, [1]);
    t.ok(errorsOf(s, w).length > 0, `${nm(s, flagPerson)} (เชิญธงวันอังคาร) ลา → ตารางเดิมขึ้นสีแดง`);
    const diff = S.planWeek(s, KEY, 'repair', seeded(99));
    t.eq(diff.map(c => c.d), [1], 'เปลี่ยนแค่วันอังคาร');
    t.note('สิ่งที่เปลี่ยน: ' + diff[0].list.map(x => `${nm(s, x.id)} ${x.from || '-'}→${x.to || 'ลา'}`).join(', '));
    t.ok(diff[0].list.length <= 4, `ย้าย ${diff[0].list.length} คน (≤ 4)`);
    t.eq(errorsOf(s, w), [], 'หลังปรับแก้ไม่มีข้อผิดพลาด');
  });
  test('แก้ไขทีหลัง', 'เปลี่ยนวันใส่ชุดทีหลัง (ห้อง 5/12 ใส่กีฬาสีวันพฤหัส) → คน 5/12 ออกจากพิธีกร/เชิญธง', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    S.planWeek(s, KEY, 'fresh', seeded(18));
    const before = S.clone(w.plan);
    s.members.filter(m => m.cls === '5/12').forEach(m => { w.uniform[m.id] = { 3: 'color' }; });
    const diff = S.planWeek(s, KEY, 'repair', seeded(98));
    const thu = w.plan[3];
    const special = [...thu.assign.mc, ...thu.assign.flag].map(x => s.members.find(m => m.id === x));
    t.ok(special.every(m => m.cls !== '5/12'), 'พิธีกร/เชิญธงวันพฤหัสไม่มีคน 5/12: ' + special.map(m => m.name).join(', '));
    t.ok(diff.every(c => c.d === 3), 'วันอื่นไม่เปลี่ยน');
    t.eq(JSON.stringify(w.plan[0]), JSON.stringify(before[0]), 'วันจันทร์เหมือนเดิมทุกช่อง');
    t.eq(errorsOf(s, w), [], 'ไม่มีข้อผิดพลาด');
  });
  test('แก้ไขทีหลัง', 'ล็อกวันจันทร์แล้วกดจัดใหม่ทั้งหมด → วันจันทร์ไม่เปลี่ยน', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    S.planWeek(s, KEY, 'fresh', seeded(19));
    const mon = JSON.stringify(w.plan[0]), tue = JSON.stringify(w.plan[1]);
    w.locked[0] = true;
    S.planWeek(s, KEY, 'fresh', seeded(1234));
    t.eq(JSON.stringify(w.plan[0]), mon, 'วันจันทร์เหมือนเดิม');
    t.ok(JSON.stringify(w.plan[1]) !== tue, 'วันอังคาร (ไม่ล็อก) ถูกสุ่มใหม่');
  });
  test('แก้ไขทีหลัง', 'ไม่มีอะไรเปลี่ยน แล้วกดปรับแก้ → ตารางเหมือนเดิมทุกช่อง', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    S.planWeek(s, KEY, 'fresh', seeded(20));
    const diff = S.planWeek(s, KEY, 'repair', seeded(555));
    t.eq(diff, [], 'ไม่มีการเปลี่ยนแปลง');
  });
  test('แก้ไขทีหลัง', 'แก้ด้วยมือ: สลับคน 2 จุด แล้วระบบตรวจเงื่อนไขทันที', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    S.planWeek(s, KEY, 'fresh', seeded(21));
    const p = w.plan[0];
    const man = p.assign.flag.find(x => s.members.find(m => m.id === x).gender === 'M');
    const woman = p.assign.gate1.find(x => s.members.find(m => m.id === x).gender === 'F');
    S.replaceInPlan(p, 'flag', man, woman);
    t.ok(p.assign.gate1.includes(man) && p.assign.flag.includes(woman), `สลับ ${nm(s, man)} ↔ ${nm(s, woman)} สำเร็จ`);
    t.ok(errorsOf(s, w).some(e => e.includes('ชาย–หญิง')), 'ระบบแจ้งว่าเชิญธงไม่ใช่ชาย–หญิง');
  });

  // ── 9. รายชื่อ
  test('รายชื่อ', 'ลบสมาชิก แล้วปรับแก้ → คนนั้นหายจากตาราง ไม่มีข้อผิดพลาด', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    S.planWeek(s, KEY, 'fresh', seeded(22));
    const gone = id(s, 'ปลื้ม');
    s.members = s.members.filter(m => m.id !== gone);
    t.ok(errorsOf(s, w).some(e => e.includes('ถูกลบ')), 'ก่อนปรับแก้ ระบบแจ้งว่ามีชื่อที่ถูกลบในตาราง');
    S.planWeek(s, KEY, 'repair', seeded(23));
    t.ok(w.plan.every(p => S.positionOf(p, gone) === null), 'ปลื้มไม่อยู่ในตารางแล้ว');
    t.eq(errorsOf(s, w), [], 'ไม่มีข้อผิดพลาด');
  });
  test('รายชื่อ', 'เพิ่มสมาชิกใหม่ แล้วปรับแก้ → คนใหม่ได้ลงเวรทุกวัน', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    S.planWeek(s, KEY, 'fresh', seeded(24));
    s.members.push({ id: 'new1', name: 'สมาชิกใหม่', gender: 'M', cls: '5/2', role: 'normal', mc: '' });
    S.planWeek(s, KEY, 'repair', seeded(25));
    const seq = w.plan.map(p => S.positionOf(p, 'new1'));
    t.ok(seq.every(x => x !== null), 'อยู่ในตารางทุกวัน: ' + seq.map(x => S.stationById(s, x) ? S.stationById(s, x).name : x).join(', '));
    t.ok(seq.every((x, i) => i === 0 || x === 'standby' || x !== seq[i - 1]), 'คนใหม่ไม่ได้อยู่จุดเดิม 2 วันติดกัน (ปรับแก้ไม่ย้ายคนเดิม ถ้าทุกจุดเต็มแล้ว คนใหม่เป็นสำรอง)');
    S.planWeek(s, KEY, 'fresh', seeded(27));
    const sb = w.plan.map(p => p.standby.map(x => nm(s, x)).join(','));
    t.ok(new Set(sb).size === 5, 'มี 26 คน (เกินที่ว่าง 1) → จัดใหม่แล้ววนคนสำรองไม่ซ้ำกันทุกวัน: ' + sb.join(' / '));
    t.eq(errorsOf(s, w), [], 'ไม่มีข้อผิดพลาด');
  });
  test('รายชื่อ', 'สภาชุดใหม่ (ลบทั้งหมด ใส่ใหม่ 22 คน) จัดได้ปกติ', (t) => {
    const s = setup();
    const ns = [];
    for (let i = 0; i < 22; i++) ns.push({ id: 'n' + i, name: 'คนที่' + (i + 1), gender: i % 4 === 0 ? 'M' : 'F', cls: ['5/2', '5/5', '5/8', '5/12'][i % 4], role: i < 3 ? 'exec' : 'normal', mc: i >= 3 && i < 6 ? 'A' : i >= 6 && i < 10 ? 'B' : '' });
    s.members = ns;
    const w = newWeek(s, KEY);
    S.planWeek(s, KEY, 'fresh', seeded(26));
    for (let d = 0; d < 5; d++) t.eq(checkInvariants(s, w, d, w.plan[d]), [], `${DAYS[d]} ผ่านกฎทุกข้อ`);
  });

  test('คนไม่พอ', 'คนขาด → เติมสายเฉื่อยหน้าอาคาร5 ก่อนหลังโดม (มา 16–25 คน)', (t) => {
    const order = ['ลูกเกด', 'เกรซ', 'พีค', 'ซานต้า', 'เอย', 'โฮป', 'ปูน', 'ม่อน', 'น้ำหนึ่ง'];
    for (let k = 0; k <= order.length; k++) {
      const s = setup(); const w = newWeek(s, KEY);
      order.slice(0, k).forEach(n => leave(w, id(s, n), [0]));
      S.planWeek(s, KEY, 'fresh', seeded(90 + k));
      const p = w.plan[0], a = p.assign.slow5.length, b = p.assign.slowDome.length;
      t.ok(b <= 2 && (b < 2 || a >= 5) && (a <= 1 || p.assign.slow9.length === 2), `มา ${25 - k} คน → หน้าอาคาร5 ${a}, หลังโดม ${b}`);
    }
  });

  // ── 9.5 ทีมประจำประตู4 (12 คน วนเป็นคู่)
  const PAIRS = D.GATE4_TEAM.map(p => p.map(([n]) => n));
  const pairNo = (s, ids) => {
    const nms = names(s, ids).sort().join(',');
    const i = PAIRS.findIndex(p => p.slice().sort().join(',') === nms);
    return i < 0 ? names(s, ids).join('+') : i + 1;
  };
  function teamWeeks(n, seed, tweak) {
    const s = setup();
    for (let i = 0; i < n; i++) {
      const w = newWeek(s, weekKey(i));
      if (tweak) tweak(s, w, i);
      S.planWeek(s, weekKey(i), 'fresh', seeded(seed + i));
    }
    return s;
  }
  test('ทีมประจำประตู4', 'ทีม 12 คนอยู่แค่ประตู4 และประตู4 มีแต่คนในทีม (6 สัปดาห์)', (t) => {
    const s = teamWeeks(6, 300);
    const team = new Set(PAIRS.flat().map(n => id(s, n)));
    let other = [], outsider = [], wrongCount = 0;
    for (let i = 0; i < 6; i++) S.forEachActiveDay(s.weeks[weekKey(i)], (d, p) => {
      S.forEachPos(p, (pid, sid) => {
        if (team.has(pid) && sid !== 'gate3') other.push(`${nm(s, pid)}@${sid}`);
        if (!team.has(pid) && sid === 'gate3') outsider.push(nm(s, pid));
      });
      if (p.assign.gate3.length !== 2) wrongCount++;
    });
    t.eq(other, [], 'คนในทีมไม่ถูกจัดไปจุดอื่น (รวมถึงสำรอง)');
    t.eq(outsider, [], 'สมาชิกหลักไม่ถูกจัดไปประตู4');
    t.eq(wrongCount, 0, 'ประตู4 มี 2 คนทุกวัน');
    t.eq(errorsOf(s, s.weeks[KEY]), [], 'ไม่มีข้อผิดพลาด');
    t.showWeek(s, s.weeks[KEY]);
  });
  test('ทีมประจำประตู4', 'วนตามลำดับคู่: สัปดาห์แรก จ–ศ = คู่ 1–5, สัปดาห์ถัดไป จ = คู่ 6 แล้ววนกลับคู่ 1', (t) => {
    const s = teamWeeks(2, 310);
    const w1 = s.weeks[weekKey(0)].plan.map(p => pairNo(s, p.assign.gate3));
    const w2 = s.weeks[weekKey(1)].plan.map(p => pairNo(s, p.assign.gate3));
    t.eq(w1, [1, 2, 3, 4, 5], 'สัปดาห์ 1: ' + w1.join(' → '));
    t.eq(w2, [6, 1, 2, 3, 4], 'สัปดาห์ 2: ' + w2.join(' → '));
  });
  test('ทีมประจำประตู4', '6 สัปดาห์ (30 วัน): ทุกคู่ได้เวรเท่ากัน คู่ละ 5 ครั้ง และไม่มีคู่ไหนอยู่ 2 วันติด', (t) => {
    const s = teamWeeks(6, 320);
    const cnt = [0, 0, 0, 0, 0, 0], seq = [];
    for (let i = 0; i < 6; i++) S.forEachActiveDay(s.weeks[weekKey(i)], (d, p) => { const k = pairNo(s, p.assign.gate3); seq.push(k); cnt[k - 1]++; });
    t.eq(cnt, [5, 5, 5, 5, 5, 5], 'จำนวนครั้งของคู่ 1–6');
    t.ok(seq.every((x, i) => i === 0 || x !== seq[i - 1]), 'ไม่มีคู่ซ้ำวันติดกัน');
  });
  test('ทีมประจำประตู4', 'คนในคู่ลา → คู่ถัดไปขึ้นแทนวันนั้น แล้วคู่ที่ข้ามได้ขึ้นวันถัดไป (ไม่เสียรอบ)', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    leave(w, id(s, 'ธีร์'), [1]);   // คู่ 2 (ใบหม่อน–ธีร์) ลาวันอังคาร
    S.planWeek(s, KEY, 'fresh', seeded(330));
    const seq = w.plan.map(p => pairNo(s, p.assign.gate3));
    t.eq(seq, [1, 3, 2, 4, 5], 'จ–ศ: ' + seq.join(' → '));
    t.ok(S.positionOf(w.plan[1], id(s, 'ใบหม่อน')) === null, 'วันอังคาร ใบหม่อน (คู่ของคนที่ลา) ไม่ถูกดึงไปจุดอื่น');
    t.eq(errorsOf(s, w), [], 'ไม่มีข้อผิดพลาด');
  });
  test('ทีมประจำประตู4', 'ลาทีหลัง แล้วกดปรับแก้ → เปลี่ยนแค่คนในทีมประตู4 สมาชิกหลักอยู่ที่เดิม', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    S.planWeek(s, KEY, 'fresh', seeded(340));
    leave(w, id(s, 'วุ้นเส้น'), [2]);  // คู่ 3 ลาวันพุธ
    const diff = S.planWeek(s, KEY, 'repair', seeded(341));
    const seq = w.plan.map(p => pairNo(s, p.assign.gate3));
    t.eq(seq, [1, 2, 4, 3, 5], 'คู่ 3 ↔ คู่ 4 สลับวันพุธ/พฤหัส: ' + seq.join(' → '));
    const roster = S.rosterOf(s);
    const moved = [].concat(...diff.map(x => x.list)).filter(c => !roster[c.id]);
    t.eq(moved.map(c => nm(s, c.id)), [], 'สมาชิกหลักไม่ถูกย้าย');
    t.eq(errorsOf(s, w), [], 'ไม่มีข้อผิดพลาด');
  });
  test('ทีมประจำประตู4', 'ไม่มีคู่ไหนมาครบ → จับคนที่มาจากคนละคู่มาอยู่ด้วยกัน', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    PAIRS.forEach((p, i) => { if (i < 4) leave(w, id(s, p[1]), [0]); else p.forEach(n => leave(w, id(s, n), [0])); });
    S.planWeek(s, KEY, 'fresh', seeded(350));
    t.eq(names(s, w.plan[0].assign.gate3), ['เปียโน', 'ใบหม่อน'], 'วันจันทร์ประตู4 = คนที่มาจากคู่ 1 และคู่ 2');
    t.ok(w.plan[0].notes.some(n => n.includes('ไม่มีคู่ที่มาครบ')), 'มีหมายเหตุแจ้ง');
    t.eq(checkInvariants(s, w, 0, w.plan[0]), [], 'ผ่านกฎทุกข้อ');
  });
  test('ทีมประจำประตู4', 'ตรวจเงื่อนไข: เอาสมาชิกหลักไปประตู4 หรือเอาคนในทีมไปจุดอื่น = ผิด', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    S.planWeek(s, KEY, 'fresh', seeded(360));
    const p = w.plan[0];
    const teamA = p.assign.gate3[0], mainB = p.assign.gate1[0];
    S.replaceInPlan(p, 'gate3', teamA, mainB);   // สลับคนในทีมกับคนประตู1
    const errs = S.validateDay(s, w, 0, p).filter(i => i.lv === 'error').map(i => i.msg);
    t.ok(errs.some(e => e.includes('ไม่ได้อยู่ทีมประจำ')), 'แจ้ง: ' + (errs.find(e => e.includes('ไม่ได้อยู่ทีมประจำ')) || ''));
    t.ok(errs.some(e => e.includes('อยู่ทีมประจำ') && e.includes('ไม่ควรอยู่')), 'แจ้ง: ' + (errs.find(e => e.includes('ไม่ควรอยู่')) || ''));
  });
  test('ทีมประจำประตู4', 'ทีมประตู4 ไม่ถูกนับเป็น "ยังไม่ถูกลงตาราง" และหัวตารางนับเฉพาะสมาชิกหลัก', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    S.planWeek(s, KEY, 'fresh', seeded(370));
    const warns = S.validateDay(s, w, 0, w.plan[0]).map(i => i.msg);
    t.ok(!warns.some(x => x.includes('ยังไม่ถูกลงตาราง')), 'ไม่มีคำเตือนคนตกหล่น');
    t.eq(SH.toMatrix(SH.buildSheet(s, w, KEY, 'light'))[0][2], '25 คน', 'หัวตารางวันจันทร์ = 25 คน');
  });

  // ── 10. ตารางสำหรับแคป (รูปแบบเดียวกับตารางที่สภาใช้)
  function sheetFixture() {
    const s = setup(); const w = newWeek(s, KEY);
    leave(w, id(s, 'ปลื้ม'), [0]); w.leaveNote[id(s, 'ปลื้ม')] = { 0: 'ลาป่วย' };
    leave(w, id(s, 'ไจ๋'), [0]); w.leaveNote[id(s, 'ไจ๋')] = { 0: 'ลาไปค่าย' };
    leave(w, id(s, 'มาวิน'), [4]);
    S.planWeek(s, KEY, 'fresh', seeded(27));
    const sh = SH.buildSheet(s, w, KEY, 'light');
    return { s, w, sh, m: SH.toMatrix(sh) };
  }
  test('ตารางสำหรับแคป', 'หัวตาราง: จำนวนคนที่มาแต่ละวัน + ช่วงวันที่ + ชื่อวัน', (t) => {
    const { m } = sheetFixture();
    t.eq(m[0].slice(2), ['23 คน', '25 คน', '25 คน', '25 คน', '24 คน'], 'แถวแรก = จำนวนคนที่มา (จันทร์ลา 2, ศุกร์ลา 1)');
    t.eq(m[1][0], '7-11 December', 'ช่วงวันที่แบบ "7-11 December"');
    t.eq(m[1].slice(2), ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัส', 'ศุกร์'], 'ชื่อวัน');
  });
  test('ตารางสำหรับแคป', 'สายเฉื่อยแยกแถว ม.1–ม.6 เติมจากบนลงล่าง', (t) => {
    const { s, w, m } = sheetFixture();
    t.eq(m[2][0], 'สายเฉื่อยหน้าอาคาร5', 'แถวแรกของตารางคือสายเฉื่อยหน้าอาคาร5');
    t.eq(m.slice(2, 8).map(r => r[1]), ['ม.1', 'ม.2', 'ม.3', 'ม.4', 'ม.5', 'ม.6'], 'มีแถว ม.1–ม.6');
    t.eq(m[8][0], 'สายเฉื่อยหลังโดม', 'ต่อด้วยสายเฉื่อยหลังโดม');
    t.eq(m.slice(8, 10).map(r => r[1]), ['ม.1', 'ม.2'], 'หลังโดมมีแค่ ม.1–ม.2');
    const tue = w.plan[1].assign.slow5.map(x => nm(s, x));
    t.eq(m.slice(2, 2 + tue.length).map(r => r[3]), tue, 'วันอังคารเติมชื่อตาม ม.1, ม.2, … : ' + tue.join(', '));
    t.ok(m.slice(2 + tue.length, 8).every(r => r[3] === ''), 'แถวที่เหลือว่าง');
  });
  test('ตารางสำหรับแคป', 'ลำดับแถวและรูปแบบชื่อตรงกับตารางเดิม', (t) => {
    const { s, w, m, sh } = sheetFixture();
    const labels = m.slice(10).map(r => r[0]).filter(Boolean);
    t.eq(labels.slice(0, 11), ['พิธีกร', 'เชิญธง', 'เวรบริหาร', 'ประตู1', 'ประตู2', 'ประตู4', 'มุมรักสิรินธร', 'สายเฉื่อยหน้าอาคาร9', 'ห้องน้ำสนามบาส', 'ห้องน้ำอาคาร10', 'โรงรถหน้าสหกรณ์'], 'ลำดับแถว: พิธีกร → เชิญธง → เวรบริหาร → ประตู → … → โรงรถ');
    const mcRow = m.find(r => r[0] === 'พิธีกร');
    t.eq(mcRow[2], names(s, w.plan[0].assign.mc).join('-'), `พิธีกรคั่นด้วย "-": ${mcRow[2]}`);
    const g1 = m.find(r => r[0] === 'ประตู1');
    t.eq(g1[2], names(s, w.plan[0].assign.gate1).join(','), `ประตูคั่นด้วย ",": ${g1[2]}`);
    const execCell = sh.cells.find(c => c.text === 'เวรบริหาร');
    t.eq(execCell.fill, SH.THEMES.light.execLabel, 'แถวเวรบริหารเป็นสีแดง');
    const monCell = sh.cells.find(c => c.r === 2 && c.c === 2);
    t.eq(monCell.fill, SH.THEMES.light.dayBody[0], 'คอลัมน์วันจันทร์เป็นสีเหลือง');
  });
  test('ตารางสำหรับแคป', 'ท้ายตาราง: คนลาพร้อมเหตุผล', (t) => {
    const { m } = sheetFixture();
    const foot = m.slice(m.findIndex(r => r[0] === 'โรงรถหน้าสหกรณ์') + 1);
    t.eq(foot.map(r => r[2]).filter(Boolean).sort(), ['ไจ๋ ลาไปค่าย', 'ปลื้ม ลาป่วย'].sort(), 'จันทร์: ปลื้ม ลาป่วย, ไจ๋ ลาไปค่าย');
    t.eq(foot.map(r => r[6]).filter(Boolean), ['มาวิน ลา'], 'ศุกร์: มาวิน ลา (ไม่ระบุเหตุผล)');
  });
  test('ตารางสำหรับแคป', 'วันหยุดแสดง "ไม่มีเวร" ช่องเป็นสีเทา และ CSV เปิดใน Excel ได้', (t) => {
    const s = setup(); const w = newWeek(s, KEY);
    w.dayOff[2] = true;
    S.planWeek(s, KEY, 'fresh', seeded(28));
    const sh = SH.buildSheet(s, w, KEY, 'dark');
    const m = SH.toMatrix(sh);
    t.eq(m[0][4], 'ไม่มีเวร', 'หัวคอลัมน์วันพุธ = ไม่มีเวร');
    t.ok(sh.cells.filter(c => c.c === 4 && c.r > 1).every(c => c.fill === SH.THEMES.dark.off), 'ช่องวันพุธเป็นสีเทาทั้งคอลัมน์');
    const csv = SH.toCsv(sh);
    t.ok(csv.charCodeAt(0) === 0xfeff, 'CSV มี BOM ให้ Excel อ่านภาษาไทยถูก');
    t.eq(csv.split('\r\n').length, sh.nRows, `CSV มี ${sh.nRows} แถวเท่ากับตาราง`);
  });

  // ── 11. ทดสอบหนัก: สุ่มสถานการณ์จำนวนมาก
  test('ทดสอบหนัก', 'สุ่ม 300 สัปดาห์ (คนลา/กีฬาสี/วันหยุด แบบสุ่ม) → ไม่ผิดกฎเลยสักวัน', (t) => {
    const s = setup(); const r = seeded(2026);
    let days = 0; const fails = [];
    for (let i = 0; i < 300; i++) {
      const k = weekKey(i);
      const w = newWeek(s, k);
      const leaveRate = r() * 0.35;   // บางสัปดาห์ลาเยอะมาก
      s.members.forEach(m => { for (let d = 0; d < 5; d++) if (r() < leaveRate) leave(w, m.id, [d]); });
      for (let d = 0; d < 5; d++) {
        if (r() < 0.08) w.dayOff[d] = true;
        const x = r();
        if (x < 0.08) s.members.forEach(m => { w.uniform[m.id] = Object.assign(w.uniform[m.id] || {}, { [d]: 'color' }); });
        else if (x < 0.25) {
          const cls = Object.keys(s.classes)[Math.floor(r() * 12)];
          s.members.filter(m => m.cls === cls).forEach(m => { w.uniform[m.id] = Object.assign(w.uniform[m.id] || {}, { [d]: 'color' }); });
        }
      }
      S.planWeek(s, k, 'fresh', r);
      // ครึ่งหนึ่ง: มีคนลาเพิ่มทีหลังแล้วปรับแก้
      if (r() < 0.5) {
        for (let j = 0; j < 3; j++) leave(w, s.members[Math.floor(r() * s.members.length)].id, [Math.floor(r() * 5)]);
        S.planWeek(s, k, 'repair', r);
      }
      S.forEachActiveDay(w, (d, p) => {
        days++;
        checkInvariants(s, w, d, p).forEach(x => fails.push(`สัปดาห์ ${k} ${DAYS[d]}: ${x}`));
      });
    }
    t.eq(fails.slice(0, 5), [], `ตรวจ ${days} วัน พบปัญหา ${fails.length} ครั้ง`);
  });

  /* ───────── ตัวรันเทส ───────── */
  function run() {
    const results = [];
    for (const tc of tests) {
      const checks = [], notes = [];
      let weekTable = null;
      const t = {
        ok: (cond, msg) => checks.push({ pass: !!cond, msg }),
        eq: (a, b, msg) => {
          const pass = JSON.stringify(a) === JSON.stringify(b);
          checks.push({ pass, msg: pass ? msg : `${msg} — ได้ ${JSON.stringify(a)} แต่ควรเป็น ${JSON.stringify(b)}` });
        },
        note: msg => notes.push(msg),
        showWeek: (s, w) => {
          weekTable = S.enabledStations(s).map(st => [st.name].concat(w.plan.map(p => p ? names(s, p.assign[st.id] || []).join(', ') : '—')));
        }
      };
      const t0 = Date.now();
      try { tc.fn(t); } catch (e) { checks.push({ pass: false, msg: 'เกิดข้อผิดพลาด: ' + (e.stack || e) }); }
      results.push({ group: tc.group, name: tc.name, checks, notes, weekTable, ms: Date.now() - t0, pass: checks.length > 0 && checks.every(c => c.pass) });
    }
    return results;
  }

  const api = { run, DAYS };
  if (isNode) {
    module.exports = api;
    if (require.main === module) {
      const res = run();
      let group = '';
      for (const r of res) {
        if (r.group !== group) { group = r.group; console.log(`\n■ ${group}`); }
        console.log(`  ${r.pass ? '✓' : '✗'} ${r.name}  (${r.ms} ms)`);
        r.checks.forEach(c => console.log(`      ${c.pass ? '·' : '✗'} ${c.msg}`));
        r.notes.forEach(n => console.log(`      ℹ ${n}`));
        if (r.weekTable) {
          console.log('      ตัวอย่างตาราง:');
          r.weekTable.forEach(row => console.log('        ' + row[0].padEnd(22) + row.slice(1).map(x => x.padEnd(26)).join('')));
        }
      }
      const passed = res.filter(r => r.pass).length;
      console.log(`\nผลรวม: ผ่าน ${passed}/${res.length} เทส`);
      process.exit(passed === res.length ? 0 : 1);
    }
  } else {
    root.SchedulerTests = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
