/* ─────────────────────────────────────────────
   scheduler/app.js — หน้าจอระบบจัดเวร
   ข้อมูลทั้งหมดเก็บใน localStorage ของเบราว์เซอร์นี้ (สำรองเป็นไฟล์ได้ที่แท็บตั้งค่า)
   ───────────────────────────────────────────── */
(function () {
  'use strict';
  const S = window.Scheduler;
  const DF = window.SchedulerDefaults;
  const STORE_KEY = 'sc-duty-scheduler-v1';
  const DAYS = ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์'];
  const UNI = {
    student: { label: 'ชุดนักเรียน', short: 'นร.' },
    pe: { label: 'ชุดพละ', short: 'พละ' },
    color: { label: 'เสื้อกีฬาสี', short: 'กีฬาสี' }
  };
  const MC_LABEL = { A: 'พิธีกรกลุ่มหลัก', B: 'พิธีกรกลุ่มคู่', '': '—' };
  const TYPE_LABEL = { exec: 'เวรบริหาร', mc: 'พิธีกร (คู่ที่กำหนด)', flag: 'เชิญธง (ชาย–หญิง ชุดเดียวกัน)', normal: 'ทั่วไป' };

  /* ───────── state ───────── */
  const todayKey = () => S.keyOf(S.mondayOf(new Date()));
  let state = load() || DF.buildState(todayKey());
  state.currentWeek = todayKey();
  const ui = { tab: 'week', view: 'sheet', statsRange: '8', lastDiff: null, modal: null };
  const SH = window.SchedulerSheet;
  const leaveLabel = (week, id, d) => S.leaveNote(week, id, d) || 'ลา';

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      return raw ? migrate(JSON.parse(raw)) : null;
    } catch (e) { console.error(e); return null; }
  }
  function migrate(s) {
    const d = DF.buildState(todayKey());
    s.members = Array.isArray(s.members) ? s.members : [];
    s.members.forEach(m => { m.mc = m.mc || ''; m.role = m.role || 'normal'; m.gender = m.gender === 'M' ? 'M' : 'F'; m.cls = m.cls || ''; });
    s.classes = s.classes || {};
    s.stations = Array.isArray(s.stations) && s.stations.length ? s.stations : d.stations;
    // ข้อมูลรุ่นแรก: ยังไม่มี priority/lanes → เติมค่า, เปลี่ยนชื่อแบบเก่า, เรียงแถวตามรูปแบบตารางส่งกลุ่ม
    if (s.stations.some(st => st.priority === undefined && st.type === 'normal')) {
      const rank = sid => { const i = DF.STATIONS.findIndex(x => x.id === sid); return i < 0 ? 1000 : i; };
      s.stations.forEach(st => {
        const def = DF.STATIONS.find(x => x.id === st.id);
        if (st.priority === undefined) st.priority = def && def.priority ? def.priority : 2;
        if (st.lanes === undefined) st.lanes = !!(def && def.lanes);
      });
      s.stations = s.stations.map((st, i) => ({ st, i })).sort((a, b) => (rank(a.st.id) - rank(b.st.id)) || a.i - b.i).map(x => x.st);
    }
    // ชื่อจุดแบบเก่า → ชื่อปัจจุบัน (เช่น ประตู3 → ประตู4)
    s.stations.forEach(st => {
      const def = DF.STATIONS.find(x => x.id === st.id);
      if (def && (DF.OLD_NAMES[st.id] || []).includes(st.name)) st.name = def.name;
    });
    // v2: ทีมประจำประตู4 (12 คน วนเป็นคู่) + แยกชื่อ ฟ้า/5 กับ ฟ้า/8
    if (!(s.version >= 2)) {
      const fa = s.members.filter(m => m.name === 'ฟ้า');
      if (fa.length === 1 && fa[0].cls === '5/5') fa[0].name = 'ฟ้า/5';
      if (!s.stations.some(st => Array.isArray(st.pairs) && st.pairs.length)) DF.addTeam(s.members, s.stations);
      s.version = 2;
    }
    // v3: 5/7 ใส่พละวันอังคาร, สายเฉื่อยหน้าอาคาร5 ปกติ 5 คน (มาก่อน) หลังโดม 2 คนพอ
    if (!(s.version >= 3)) {
      s.classes['5/7'] = [1];
      const set = (id, v) => { const st = s.stations.find(x => x.id === id); if (st) Object.assign(st, v); };
      set('slow5', { ideal: 5, max: 6, priority: 3 });
      set('slowDome', { ideal: 2, max: 2, priority: 4 });
      s.version = 3;
    }
    s.settings = Object.assign({}, d.settings, s.settings || {});
    s.weeks = s.weeks || {};
    Object.values(s.weeks).forEach(S.normalizeWeek);
    s.currentWeek = s.currentWeek || d.currentWeek;
    return s;
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
    catch (e) { toast('บันทึกไม่สำเร็จ: ' + e.message, 'err'); }
  }
  function ensureWeek(key) {
    if (!state.weeks[key]) {
      state.weeks[key] = S.emptyWeek();
      state.weeks[key].exec = S.suggestExec(state, key);
    }
    return state.weeks[key];
  }
  const curWeek = () => ensureWeek(state.currentWeek);

  /* ───────── helpers ───────── */
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const member = id => state.members.find(m => m.id === id);
  const dayDate = (key, d) => S.addDays(S.parseKey(key), d);
  const thDate = (d, opt) => d.toLocaleDateString('th-TH', opt || { day: 'numeric', month: 'short' });
  const weekLabel = k => `${thDate(S.parseKey(k))} – ${thDate(dayDate(k, 4), { day: 'numeric', month: 'short', year: 'numeric' })}`;
  function nameOf(id, week) {
    const m = member(id);
    if (m) return m.name;
    if (week && week.names && week.names[id]) return week.names[id] + ' (ลบแล้ว)';
    return '(ไม่พบชื่อ)';
  }
  function stationName(id) {
    if (id === 'standby') return 'สำรอง/ว่าง';
    const s = S.stationById(state, id);
    return s ? s.name : id;
  }
  const clsCmp = (a, b) => {
    const pa = String(a).split('/').map(Number), pb = String(b).split('/').map(Number);
    return (pa[0] - pb[0]) || ((pa[1] || 0) - (pb[1] || 0)) || String(a).localeCompare(String(b));
  };
  const allClasses = () => [...new Set([...Object.keys(state.classes), ...state.members.map(m => m.cls).filter(Boolean)])].sort(clsCmp);
  const genderTag = g => `<span class="tag ${g === 'M' ? 'tag--m' : 'tag--f'}">${g === 'M' ? 'ช' : 'ญ'}</span>`;
  // ทีมประจำจุด (เวรวนเป็นคู่)
  const rotIds = () => S.rotationStations(state).map(s => s.id);
  const isRot = sid => rotIds().includes(sid);
  const mainStations = () => S.enabledStations(state).filter(s => !isRot(s.id));
  const needMin = () => mainStations().reduce((a, s) => a + (+s.min || 0), 0);
  const needIdeal = () => mainStations().reduce((a, s) => a + (+s.ideal || 0), 0);
  function pairIndexOf(id) {
    for (const st of S.rotationStations(state)) {
      const ps = S.pairsOf(state, st);
      for (let i = 0; i < ps.length; i++) if (ps[i].includes(id)) return { st, i };
    }
    return null;
  }
  function cleanPairs(ids) {
    state.stations.forEach(st => {
      if (!Array.isArray(st.pairs)) return;
      st.pairs = st.pairs.map(p => (p || []).filter(x => !ids.includes(x))).filter(p => p.length);
    });
  }
  function rangeText(s) {
    if (isRot(s.id)) return `${s.ideal} คน · ทีมประจำ วนเป็นคู่`;
    if (s.type === 'exec') return '1 คน · ฝ่ายบริหาร';
    if (s.type === 'mc') return '2 คน · คู่ที่กำหนด';
    if (s.type === 'flag') return '2 คน · ชาย–หญิง ชุดเดียวกัน';
    if (s.min === s.max) return `${s.min} คน`;
    return `${s.min}–${s.max} คน · ปกติ ${s.ideal}`;
  }

  let toastTimer = null;
  function toast(msg, kind) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast show' + (kind ? ' toast--' + kind : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = 'toast'; }, 2600);
  }
  function openModal(html) { $('#modal').innerHTML = html; $('#modalWrap').classList.remove('hidden'); }
  function closeModal() { $('#modalWrap').classList.add('hidden'); ui.modal = null; }

  /* ───────── render ───────── */
  function render() {
    const key = state.currentWeek;
    const week = ensureWeek(key);
    $('#weekLabel').textContent = 'สัปดาห์ ' + weekLabel(key);
    $('#weekPick').value = key;
    let errs = 0;
    if (week.plan) for (let d = 0; d < 5; d++) if (!week.dayOff[d]) errs += S.validateDay(state, week, d, week.plan[d]).filter(i => i.lv === 'error').length;
    document.querySelectorAll('.tabs [data-tab]').forEach(b => {
      b.classList.toggle('active', b.dataset.tab === ui.tab);
      if (b.dataset.tab === 'schedule') b.innerHTML = '② ตารางเวร' + (errs ? ` <span class="badge-n">${errs}</span>` : week.plan ? ' <span class="badge-ok">✓</span>' : '');
    });
    const fn = { week: renderWeekTab, schedule: renderScheduleTab, stats: renderStatsTab, members: renderMembersTab, settings: renderSettingsTab, help: renderHelpTab }[ui.tab];
    $('#main').innerHTML = fn();
  }

  /* ───────── แท็บ ①: เงื่อนไขสัปดาห์ ───────── */
  function renderWeekTab() {
    const key = state.currentWeek, week = curWeek();
    const execs = state.members.filter(m => m.role === 'exec');
    const sug = S.suggestExec(state, key);
    const sugM = member(sug);
    let h = '';
    if (week.plan) h += `<div class="banner banner--info">สัปดาห์นี้จัดเวรแล้ว ถ้ามีคนลาเพิ่มหรือเปลี่ยนชุดทีหลัง ให้แก้ในหน้านี้ แล้วไปที่ <a href="#" data-act="goto" data-tab="schedule">② ตารางเวร</a> กด <b>ปรับแก้ตามเงื่อนไขล่าสุด</b> ระบบจะย้ายเฉพาะคนที่จำเป็น</div>`;
    if (!state.members.length) h += `<div class="banner banner--err">ยังไม่มีรายชื่อสภา ไปเพิ่มที่แท็บ <a href="#" data-act="goto" data-tab="members">รายชื่อสภา</a></div>`;

    h += `<section class="card"><h2>1. เวรบริหารประจำสัปดาห์</h2>
      <p class="muted">ฝ่ายบริหารเป็นคนกำหนด คนที่เลือกจะอยู่เวรบริหารทั้งสัปดาห์ ถ้าวันไหนลา (ตั้งในข้อ 3) ระบบจะดึงฝ่ายบริหารคนอื่นที่ว่างมาแทนเฉพาะวันนั้น</p>
      <div class="row">
        <select data-act="set-exec"><option value="">— ยังไม่เลือก —</option>${execs.map(m => `<option value="${m.id}" ${m.id === week.exec ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
        ${sugM && sug !== week.exec ? `<span class="muted">ตามลำดับวนควรเป็น <b>${esc(sugM.name)}</b></span><button class="btn btn--sm" data-act="use-sug">ใช้คนนี้</button>` : ''}
        ${sugM && sug === week.exec ? '<span class="muted">✓ ตรงตามลำดับวน</span>' : ''}
      </div>
      ${execs.length ? '' : '<p class="text-err">ยังไม่มีสมาชิกที่เป็นฝ่ายบริหาร กำหนดได้ที่แท็บรายชื่อสภา</p>'}
    </section>`;

    h += `<section class="card"><h2>2. วันที่มีเวร</h2><p class="muted">กดเพื่อเปิด/ปิดวัน เช่น วันหยุด หรือวันที่ไม่ต้องเข้าเวร</p><div class="row">`;
    for (let d = 0; d < 5; d++) {
      const off = week.dayOff[d];
      h += `<button class="daytog ${off ? 'daytog--off' : ''}" data-act="day-toggle" data-d="${d}">${off ? '✕' : '✓'} ${DAYS[d]} <small>${thDate(dayDate(key, d))}</small></button>`;
    }
    h += `<span class="spacer"></span><button class="btn btn--sm" data-act="all-on">มีเวรทุกวัน</button><button class="btn btn--sm" data-act="all-off">ไม่มีเวรทั้งสัปดาห์</button></div></section>`;

    const classes = allClasses();
    const roster = S.rosterOf(state);
    const rows = state.members.map((m, i) => ({ m, i })).filter(x => !roster[x.m.id]).sort((a, b) => clsCmp(a.m.cls, b.m.cls) || a.i - b.i).map(x => x.m);
    // ทีมประจำจุด ต่อท้าย เรียงตามคู่
    const teamRows = [];
    S.rotationStations(state).forEach(st => {
      teamRows.push({ head: st });
      S.pairsOf(state, st).forEach((p, i) => p.forEach(pid => teamRows.push({ m: member(pid), pair: i + 1 })));
    });
    h += `<section class="card"><h2>3. ชุดที่ใส่ และการลา</h2>
      <p class="muted">ค่าเริ่มต้นมาจากตารางวันใส่พละของแต่ละห้อง (ตัวเลือกที่มี • คือค่าตามตาราง) ช่องที่ถูกแก้จะมีขอบประ วันพิเศษ เช่น ใส่เสื้อกีฬาสี ตั้งได้ทั้งวันที่หัวคอลัมน์ หรือตั้งรายห้อง/รายคน</p>
      <div class="row qa">
        <b>ตั้งรายห้อง:</b>
        <select id="qa-cls">${classes.map(c => `<option>${esc(c)}</option>`).join('')}</select>
        <select id="qa-day"><option value="all">ทุกวัน</option>${DAYS.map((n, d) => `<option value="${d}">${n}</option>`).join('')}</select>
        <select id="qa-uni"><option value="default">ตามตารางห้อง</option><option value="student">ชุดนักเรียน</option><option value="pe">ชุดพละ</option><option value="color">เสื้อกีฬาสี</option><option value="leave:">ลาทั้งห้อง</option><option value="leave:ลาไปค่าย">ลาไปค่ายทั้งห้อง</option><option value="unleave">ยกเลิกลาทั้งห้อง</option></select>
        <button class="btn btn--sm" data-act="class-apply">ใช้</button>
      </div>
      <div class="legend"><span class="lg lg--student">ชุดนักเรียน</span><span class="lg lg--pe">ชุดพละ</span><span class="lg lg--color">เสื้อกีฬาสี</span><span class="lg lg--leave">ลา</span><span class="lg lg--over">แก้จากค่าปกติ</span></div>
      <div class="table-wrap"><table class="grid"><thead><tr><th class="sticky-col">ชื่อ</th>`;
    for (let d = 0; d < 5; d++) {
      const off = week.dayOff[d];
      h += `<th class="${off ? 'dayoff' : ''}">${DAYS[d]} <span class="muted">${thDate(dayDate(key, d))}</span>${off ? '<div class="muted">ไม่มีเวร</div>' : `
        <select class="bulk" data-act="day-bulk" data-d="${d}"><option value="">ตั้งทั้งวัน…</option><option value="default">↺ ตามตารางห้อง</option><option value="student">ทุกคนชุดนักเรียน</option><option value="pe">ทุกคนชุดพละ</option><option value="color">ทุกคนเสื้อกีฬาสี</option><option value="clearleave">ยกเลิกการลาทั้งวัน</option></select>`}</th>`;
    }
    h += '</tr></thead><tbody>';
    for (const row of rows.map(m => ({ m })).concat(teamRows)) {
      if (row.head) {
        h += `<tr class="grp-row"><td class="sticky-col" colspan="6"><b>ทีมประจำ ${esc(row.head.name)}</b> <span class="muted">· อยู่แค่${esc(row.head.name)} วนกันทีละคู่ · ไม่นับในจำนวนคนด้านล่าง</span></td></tr>`;
        continue;
      }
      const m = row.m;
      const allLeave = [0, 1, 2, 3, 4].every(d => S.isLeave(week, m.id, d));
      h += `<tr class="${row.pair ? 'team-row' + (row.pair % 2 ? ' team-row--odd' : '') : ''}"><td class="sticky-col"><div class="pname">${esc(m.name)} ${genderTag(m.gender)}</div>
        <div class="psub">${row.pair ? `คู่ที่ ${row.pair}` : (esc(m.cls) || '—')}${m.role === 'exec' ? ' · บริหาร' : ''}${m.mc ? ' · ' + MC_LABEL[m.mc] : ''}
        <button class="linkbtn" data-act="leave-week" data-id="${m.id}">${allLeave ? 'ยกเลิกลา' : 'ลาทั้งสัปดาห์'}</button></div></td>`;
      for (let d = 0; d < 5; d++) {
        const leave = S.isLeave(week, m.id, d);
        const def = S.defaultUniform(state, m, d);
        const u = S.uniformOf(state, week, m, d);
        const note = S.leaveNote(week, m.id, d);
        const val = leave ? 'leave:' + note : u;
        const over = leave || (week.uniform[m.id] && week.uniform[m.id][d]);
        const reasons = DF.LEAVE_REASONS.concat(note && !DF.LEAVE_REASONS.includes(note) ? [note] : []);
        h += `<td class="${week.dayOff[d] ? 'dayoff' : ''}"><select class="cell cell--${leave ? 'leave' : u} ${over ? 'cell--over' : ''}" data-act="cell" data-id="${m.id}" data-d="${d}" ${week.dayOff[d] ? 'disabled' : ''}>
          ${['student', 'pe', 'color'].map(k => `<option value="${k}" ${val === k ? 'selected' : ''}>${UNI[k].label}${def === k ? ' •' : ''}</option>`).join('')}
          <option value="leave:" ${val === 'leave:' ? 'selected' : ''}>ลา</option>
          ${reasons.map(r => `<option value="leave:${esc(r)}" ${val === 'leave:' + r ? 'selected' : ''}>${esc(r)}</option>`).join('')}
          <option value="leave:?">ลา (พิมพ์เหตุผล…)</option></select></td>`;
      }
      h += '</tr>';
    }
    h += '</tbody><tfoot><tr><th class="sticky-col">สรุป</th>';
    const nMin = needMin(), nIdeal = needIdeal();
    for (let d = 0; d < 5; d++) {
      if (week.dayOff[d]) { h += '<td class="dayoff muted">ไม่มีเวร</td>'; continue; }
      const av = S.mainAvailableOn(state, week, d);
      const nMain = state.members.filter(m => !roster[m.id]).length;
      const men = av.filter(m => m.gender === 'M').length;
      const color = av.filter(m => S.uniformOf(state, week, m, d) === 'color').length;
      const cls = av.length < nMin ? 'text-err' : av.length < nIdeal ? 'text-warn' : 'text-ok';
      const team = S.rotationStations(state).map(st => {
        const ids = Object.keys(roster).filter(x => roster[x] === st.id);
        const here = ids.filter(x => !S.isLeave(week, x, d)).length;
        return `<br><span class="${here < st.min ? 'text-err' : 'muted'}">ทีม${esc(st.name)} มา ${here}/${ids.length}</span>`;
      }).join('');
      h += `<td><b class="${cls}">มา ${av.length}</b> · ลา ${nMain - av.length}<br><span class="muted">ชาย ${men} · หญิง ${av.length - men}${color ? ` · กีฬาสี ${color}` : ''}</span>${team}</td>`;
    }
    h += `</tr></tfoot></table></div>
      <p class="muted">สมาชิกหลักต้องมาอย่างน้อย ${nMin} คนต่อวัน (ปกติ ${nIdeal} คน) ถ้าคนมาเกินนี้ จะเพิ่มคนที่สายเฉื่อยจนเต็ม${rotIds().length ? ` · ${S.rotationStations(state).map(st => esc(st.name)).join(', ')} ใช้ทีมประจำแยกต่างหาก` : ''}</p>
    </section>
    <div class="row row--end"><button class="btn btn--pri" data-act="goto" data-tab="schedule">ไปหน้าตารางเวร →</button></div>`;
    return h;
  }

  /* ───────── แท็บ ②: ตารางเวร ───────── */
  function renderScheduleTab() {
    const key = state.currentWeek, week = curWeek();
    const sts = S.enabledStations(state);
    let h = `${ui.view === 'edit' ? `<h2 class="print-only">ตารางเวรสภานักเรียน สัปดาห์ ${esc(weekLabel(key))}</h2>` : ''}
      <div class="actions no-print">
        <button class="btn btn--pri" data-act="gen">${week.plan ? 'จัดใหม่ทั้งหมด (สุ่มใหม่)' : 'จัดเวรอัตโนมัติ'}</button>
        ${week.plan ? `<button class="btn btn--ok" data-act="repair">ปรับแก้ตามเงื่อนไขล่าสุด (เปลี่ยนน้อยที่สุด)</button>
        <span class="spacer"></span>
        <div class="seg">
          <button class="${ui.view === 'sheet' ? 'on' : ''}" data-act="view" data-v="sheet">ตารางสำหรับแคป / ส่งกลุ่ม</button>
          <button class="${ui.view === 'edit' ? 'on' : ''}" data-act="view" data-v="edit">แก้ไขตาราง</button>
        </div>` : ''}
      </div>`;
    if (!week.plan) {
      h += `<div class="card empty"><p>ยังไม่ได้จัดเวรสัปดาห์นี้</p><p class="muted">ตรวจเงื่อนไขในแท็บ ① ให้เรียบร้อย (เวรบริหาร วันหยุด คนลา ชุดที่ใส่) แล้วกด <b>จัดเวรอัตโนมัติ</b></p></div>`;
      return h;
    }
    const issues = [0, 1, 2, 3, 4].map(d => week.dayOff[d] ? [] : S.validateDay(state, week, d, week.plan[d]));
    const nErr = issues.flat().filter(i => i.lv === 'error').length;
    const nWarn = issues.flat().filter(i => i.lv === 'warn').length;
    if (nErr) h += `<div class="banner banner--err no-print">พบ ${nErr} จุดที่ผิดเงื่อนไข (ช่องสีแดง) ถ้าเพิ่งแก้คนลาหรือชุดที่ใส่ ให้กด <b>ปรับแก้ตามเงื่อนไขล่าสุด</b> หรือคลิกชื่อเพื่อสลับคนเอง</div>`;
    else if (nWarn) h += `<div class="banner banner--warn no-print">ครบตามเงื่อนไขขั้นต่ำแล้ว มี ${nWarn} ข้อสังเกต (ช่องสีเหลือง) เช่น บางจุดคนน้อยกว่าปกติเพราะคนไม่พอ</div>`;
    else h += `<div class="banner banner--ok no-print">ตารางถูกต้องตามเงื่อนไขทั้งหมด</div>`;

    if (ui.lastDiff && ui.lastDiff.key === key) h += renderDiff(week, ui.lastDiff.changes);
    if (ui.view === 'sheet') return h + renderSheetView(week, key);

    h += `<div class="row row--end no-print"><button class="btn btn--sm btn--danger-o" data-act="clear-plan">ลบตารางสัปดาห์นี้</button></div>
      <div class="table-wrap"><table class="sched"><thead><tr><th class="sticky-col">จุดเวร</th>`;
    for (let d = 0; d < 5; d++) {
      const locked = week.locked[d];
      h += `<th class="${week.dayOff[d] ? 'dayoff' : ''}">${DAYS[d]} <span class="muted">${thDate(dayDate(key, d))}</span>
        ${week.dayOff[d] ? '' : `<button class="lock no-print ${locked ? 'lock--on' : ''}" data-act="lock" data-d="${d}" title="ล็อกวันนี้ ระบบจะไม่เปลี่ยนตอนจัดใหม่/ปรับแก้">${locked ? 'ล็อกแล้ว' : 'ล็อก'}</button>`}</th>`;
    }
    h += '</tr></thead><tbody>';
    const rowsDef = sts.map(s => ({ id: s.id, name: s.name, sub: rangeText(s), type: s.type })).concat([{ id: 'standby', name: 'สำรอง/ว่าง', sub: 'ไม่ได้ลงจุด', type: 'standby' }]);
    for (const r of rowsDef) {
      h += `<tr class="${r.type === 'standby' ? 'row-standby' : ''}"><th class="sticky-col st">${esc(r.name)}<small>${esc(r.sub)}</small></th>`;
      for (let d = 0; d < 5; d++) {
        if (week.dayOff[d]) { h += '<td class="dayoff"></td>'; continue; }
        const plan = week.plan[d];
        if (!plan) { h += '<td class="cell-empty">ยังไม่จัด</td>'; continue; }
        const ids = r.id === 'standby' ? plan.standby : (plan.assign[r.id] || []);
        const iss = issues[d].filter(i => i.sid === r.id);
        const cls = iss.some(i => i.lv === 'error') ? 'has-err' : iss.length ? 'has-warn' : '';
        h += `<td class="${cls}" title="${esc(iss.map(i => i.msg).join('\n'))}">`;
        h += ids.map(id => chip(week, d, r, id)).join('');
        if (r.type !== 'standby') h += `<button class="add no-print" data-act="add" data-d="${d}" data-sid="${r.id}" title="เพิ่มคน">+</button>`;
        h += '</td>';
      }
      h += '</tr>';
    }
    // แถวคนลา
    h += '<tr class="row-leave"><th class="sticky-col st">ลา<small>ข้อมูลจากแท็บ ①</small></th>';
    for (let d = 0; d < 5; d++) {
      if (week.dayOff[d]) { h += '<td class="dayoff"></td>'; continue; }
      const lv = state.members.filter(m => S.isLeave(week, m.id, d));
      h += `<td>${lv.map(m => `<span class="chip chip--leave">${esc(m.name)} <small>${esc(leaveLabel(week, m.id, d))}</small></span>`).join('') || '<span class="muted">—</span>'}</td>`;
    }
    h += '</tr></tbody></table></div>';
    h += '<p class="muted no-print">คลิกชื่อเพื่อสลับ/เปลี่ยนคน · ปุ่ม + เพื่อดึงคนมาเพิ่ม · ล็อกวันที่ผ่านไปแล้ว เพื่อไม่ให้ระบบเปลี่ยนวันนั้น</p>';

    // ปัญหา/หมายเหตุรายวัน
    let notes = '';
    for (let d = 0; d < 5; d++) {
      if (week.dayOff[d]) continue;
      const p = week.plan[d];
      const items = issues[d].map(i => `<li class="${i.lv === 'error' ? 'text-err' : 'text-warn'}">${esc(i.msg)}</li>`)
        .concat((p && p.notes || []).map(n => `<li class="muted">${esc(n)}</li>`));
      if (items.length) notes += `<div class="daynote"><b>${DAYS[d]}</b><ul>${items.join('')}</ul></div>`;
    }
    if (notes) h += `<section class="card no-print"><h3>หมายเหตุและข้อควรตรวจ</h3>${notes}</section>`;
    return h;
  }
  function chip(week, d, r, id) {
    const m = member(id);
    const u = m ? S.uniformOf(state, week, m, d) : 'student';
    const bad = !m || S.isLeave(week, id, d);
    const extra = (r.type === 'mc' || r.type === 'flag') && m ? `<small>${m.gender === 'M' ? 'ช' : 'ญ'}·${UNI[u].short}</small>` : '';
    return `<button class="chip chip--${u} ${bad ? 'chip--bad' : ''}" data-act="chip" data-d="${d}" data-sid="${r.id}" data-id="${esc(id)}">${esc(nameOf(id, week))}${extra}</button>`;
  }
  function diffLines(week, changes) {
    const lines = [];
    const roster = S.rosterOf(state);
    for (const c of changes) {
      if (c.type === 'new') { lines.push({ d: c.d, text: 'จัดเวรวันนี้ใหม่ทั้งวัน' }); continue; }
      if (c.type === 'removed') { lines.push({ d: c.d, text: 'ยกเลิกเวรวันนี้' }); continue; }
      for (const x of c.list) {
        const off = roster[x.id] ? 'ไม่ได้เวรวันนี้' : 'ไม่อยู่ในตาราง';   // ทีมประจำจุดไม่ได้อยู่ทุกวัน
        const to = x.to ? stationName(x.to) : (S.isLeave(week, x.id, c.d) ? 'ลา' : off);
        const from = x.from ? stationName(x.from) : (roster[x.id] ? 'ไม่ได้เวร' : '—');
        lines.push({ d: c.d, text: `${nameOf(x.id, week)}: ${from} → ${to}` });
      }
    }
    return lines;
  }
  function renderDiff(week, changes) {
    const lines = diffLines(week, changes);
    let h = `<section class="card diff no-print"><div class="row"><h3>สิ่งที่เปลี่ยนจากตารางเดิม (${lines.length} รายการ)</h3><span class="spacer"></span>
      ${lines.length ? '<button class="btn btn--sm" data-act="copy-diff">คัดลอกประกาศการเปลี่ยนแปลง</button>' : ''}<button class="btn btn--sm" data-act="dismiss-diff">ปิด</button></div>`;
    if (!lines.length) h += '<p class="muted">ไม่มีการเปลี่ยนแปลง</p>';
    for (let d = 0; d < 5; d++) {
      const ls = lines.filter(l => l.d === d);
      if (ls.length) h += `<div class="daynote"><b>${DAYS[d]}</b><ul>${ls.map(l => `<li>${esc(l.text)}</li>`).join('')}</ul></div>`;
    }
    return h + '</section>';
  }

  /* ───────── ตารางสำหรับแคป ───────── */
  const SHEET_FONT = '"IBM Plex Sans Thai", "Leelawadee UI", Tahoma, sans-serif';
  function renderSheetView(week, key) {
    const theme = state.settings.sheetTheme || 'light';
    const sheet = SH.buildSheet(state, week, key, theme);
    return `<div class="actions no-print">
        <div class="seg">${Object.keys(SH.THEMES).map(k => `<button class="${theme === k ? 'on' : ''}" data-act="theme" data-v="${k}">${SH.THEMES[k].label}</button>`).join('')}</div>
        <span class="spacer"></span>
        <button class="btn btn--pri" data-act="png">บันทึกเป็นรูป (PNG)</button>
        <button class="btn" data-act="copy-img">คัดลอกรูป</button>
        <button class="btn" data-act="csv">Excel (CSV)</button>
        <button class="btn" data-act="copy">คัดลอกเป็นข้อความ</button>
        <button class="btn" data-act="print">พิมพ์</button>
      </div>
      <p class="muted no-print">แคปหน้าจอส่วนนี้ได้เลย หรือกด "บันทึกเป็นรูป" จะได้ไฟล์ภาพความละเอียดสูงไปส่งในกลุ่ม · อยากแก้ชื่อ กดปุ่ม "แก้ไขตาราง" ด้านบน</p>
      <div class="sheet-wrap">${sheetHtml(sheet)}</div>`;
  }
  function sheetHtml(sh) {
    const covered = new Set();
    const at = {};
    sh.cells.forEach(c => {
      at[c.r + ',' + c.c] = c;
      for (let i = 0; i < c.rs; i++) for (let j = 0; j < c.cs; j++) if (i || j) covered.add((c.r + i) + ',' + (c.c + j));
    });
    let h = `<table class="sheet" style="background:${sh.theme.bg};border-color:${sh.theme.border}"><colgroup>${sh.colW.map(w => `<col style="width:${w}px">`).join('')}</colgroup><tbody>`;
    for (let r = 0; r < sh.nRows; r++) {
      h += `<tr style="height:${sh.rowH}px">`;
      for (let c = 0; c < sh.nCols; c++) {
        const k = r + ',' + c;
        if (covered.has(k)) continue;
        const cell = at[k] || { rs: 1, cs: 1, text: '', fill: sh.theme.blank, color: sh.theme.text };
        h += `<td${cell.rs > 1 ? ` rowspan="${cell.rs}"` : ''}${cell.cs > 1 ? ` colspan="${cell.cs}"` : ''} style="background:${cell.fill};color:${cell.color};border-color:${sh.theme.border};${cell.bold ? 'font-weight:600;' : ''}${cell.valign === 'top' ? 'vertical-align:top;' : ''}">${esc(cell.text)}</td>`;
      }
      h += '</tr>';
    }
    return h + '</tbody></table>';
  }
  // วาดตารางลง canvas (ภาพ 2 เท่าให้คมชัดเวลาส่งในแชท)
  async function sheetCanvas(sh, scale) {
    scale = scale || 2;
    try { await document.fonts.load('14px "IBM Plex Sans Thai"'); await document.fonts.load('600 14px "IBM Plex Sans Thai"'); } catch (e) { /* ใช้ฟอนต์สำรอง */ }
    const xs = [0];
    sh.colW.forEach(w => xs.push(xs[xs.length - 1] + w));
    const W = xs[xs.length - 1], H = sh.nRows * sh.rowH;
    const cv = document.createElement('canvas');
    cv.width = W * scale; cv.height = H * scale;
    const g = cv.getContext('2d');
    g.scale(scale, scale);
    g.fillStyle = sh.theme.bg; g.fillRect(0, 0, W, H);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    // วาดช่องว่างทั้งหมดก่อน (เผื่อมีช่องที่ไม่ได้กำหนด)
    g.strokeStyle = sh.theme.border; g.lineWidth = 1;
    for (const c of sh.cells) {
      const x = xs[c.c], y = c.r * sh.rowH, w = xs[c.c + c.cs] - x, h = c.rs * sh.rowH;
      g.fillStyle = c.fill; g.fillRect(x, y, w, h);
      g.strokeRect(x + 0.5, y + 0.5, w, h);
      if (!c.text) continue;
      let size = 14;
      const weight = c.bold ? 600 : 400;
      g.font = `${weight} ${size}px ${SHEET_FONT}`;
      while (g.measureText(c.text).width > w - 8 && size > 9) { size -= 0.5; g.font = `${weight} ${size}px ${SHEET_FONT}`; }
      g.fillStyle = c.color;
      g.fillText(c.text, x + w / 2, c.valign === 'top' ? y + sh.rowH / 2 + 1 : y + h / 2 + 1);
    }
    g.strokeRect(0.5, 0.5, W - 1, H - 1);
    return cv;
  }
  async function sheetPngBlob() {
    const sh = SH.buildSheet(state, curWeek(), state.currentWeek, state.settings.sheetTheme || 'light');
    const cv = await sheetCanvas(sh, 2);
    return new Promise(res => cv.toBlob(res, 'image/png'));
  }

  /* ───────── ข้อความ / CSV ───────── */
  function buildText(week, key) {
    const lines = ['📋 ตารางเวรสภานักเรียน', `สัปดาห์ ${weekLabel(key)}`, ''];
    for (let d = 0; d < 5; d++) {
      const date = thDate(dayDate(key, d), { day: 'numeric', month: 'short' });
      if (week.dayOff[d]) { lines.push(`▫️ วัน${DAYS[d]} ${date}: ไม่มีเวร`, ''); continue; }
      const p = week.plan[d];
      lines.push(`🔹 วัน${DAYS[d]} ${date}`);
      if (!p) { lines.push('  (ยังไม่จัด)', ''); continue; }
      for (const s of S.enabledStations(state)) {
        lines.push(`• ${s.name}: ${(p.assign[s.id] || []).map(id => nameOf(id, week)).join(', ') || '-'}`);
      }
      if (p.standby.length) lines.push(`• สำรอง: ${p.standby.map(id => nameOf(id, week)).join(', ')}`);
      const lv = state.members.filter(m => S.isLeave(week, m.id, d));
      if (lv.length) lines.push(`• ลา: ${lv.map(m => `${m.name} (${leaveLabel(week, m.id, d)})`).join(', ')}`);
      lines.push('');
    }
    return lines.join('\n').trim();
  }
  function buildDiffText(week, key, changes) {
    const lines = ['📢 แจ้งเปลี่ยนแปลงเวร', `สัปดาห์ ${weekLabel(key)}`, ''];
    const ls = diffLines(week, changes);
    for (let d = 0; d < 5; d++) {
      const x = ls.filter(l => l.d === d);
      if (!x.length) continue;
      lines.push(`🔹 วัน${DAYS[d]} ${thDate(dayDate(key, d))}`);
      x.forEach(l => lines.push('• ' + l.text));
      lines.push('');
    }
    return lines.join('\n').trim();
  }
  function showCopy(title, text) {
    ui.modal = { kind: 'copy' };
    openModal(`<h3>${esc(title)}</h3><textarea id="copyText" class="copybox" readonly>${esc(text)}</textarea>
      <div class="row row--end"><button class="btn" data-act="close-modal">ปิด</button><button class="btn btn--pri" data-act="do-copy">คัดลอก</button></div>`);
  }
  function downloadFile(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /* ───────── modal แก้ตารางด้วยมือ ───────── */
  function eligible(week, d, sid, x, partnerIds) {
    const s = S.stationById(state, sid);
    if (!s || sid === 'standby') return true;
    const roster = S.rosterOf(state);
    if (isRot(sid)) return roster[x.id] === sid;
    if (roster[x.id]) return false;
    const allColor = S.dayIsAllColor(state, week, d);
    const colorOk = allColor || S.uniformOf(state, week, x, d) !== 'color';
    const partners = partnerIds.map(member).filter(Boolean);
    if (s.type === 'exec') return x.role === 'exec';
    if (s.type === 'mc') return !!x.mc && colorOk && partners.every(p => p.mc !== x.mc);
    if (s.type === 'flag') return colorOk && partners.every(p => p.gender !== x.gender && S.uniformOf(state, week, p, d) === S.uniformOf(state, week, x, d));
    return true;
  }
  function openPicker(kind, d, sid, pid) {
    const week = curWeek(), plan = week.plan[d];
    ui.modal = { kind, d, sid, pid };
    const inStation = sid === 'standby' ? plan.standby : (plan.assign[sid] || []);
    const partnerIds = inStation.filter(x => x !== pid);
    const cands = S.availableOn(state, week, d).filter(x => x.id !== pid && !(kind === 'add' && inStation.includes(x.id)))
      .map(x => ({ x, pos: S.positionOf(plan, x.id), ok: eligible(week, d, sid, x, partnerIds) }))
      .sort((a, b) => (b.ok - a.ok) || ((b.pos === 'standby') - (a.pos === 'standby')) || a.x.name.localeCompare(b.x.name, 'th'));
    const title = kind === 'chip'
      ? `เปลี่ยน <b>${esc(nameOf(pid, week))}</b> ที่ ${esc(stationName(sid))} · วัน${DAYS[d]}`
      : `เพิ่มคนเข้า ${esc(stationName(sid))} · วัน${DAYS[d]}`;
    const hint = kind === 'chip'
      ? 'เลือกคนที่จะมาแทน ถ้าคนนั้นอยู่จุดอื่น ระบบจะสลับที่ให้'
      : 'เลือกคนที่จะย้ายมาจุดนี้ (ที่เดิมของเขาจะว่างลง)';
    openModal(`<h3>${title}</h3><p class="muted">${hint} · ✓ = ตรงเงื่อนไขของจุดนี้</p>
      <div class="picker">${cands.map(c => {
        const u = S.uniformOf(state, week, c.x, d);
        return `<button class="pick ${c.ok ? '' : 'pick--no'}" data-act="pick" data-id="${c.x.id}">
          <span>${c.ok ? '✓' : '　'} <b>${esc(c.x.name)}</b> ${genderTag(c.x.gender)} <span class="lg lg--${u}">${UNI[u].short}</span></span>
          <span class="muted">${c.pos ? esc(stationName(c.pos)) : 'ไม่อยู่ในตาราง'}</span></button>`;
      }).join('') || '<p class="muted">ไม่มีคนว่าง</p>'}</div>
      <div class="row row--end">
        ${kind === 'chip' && sid !== 'standby' ? '<button class="btn" data-act="pick-standby">เอาออก (ย้ายไปสำรอง)</button>' : ''}
        <button class="btn" data-act="close-modal">ยกเลิก</button></div>`);
  }

  /* ───────── แท็บสถิติ ───────── */
  function renderStatsTab() {
    const key = state.currentWeek;
    let keys = Object.keys(state.weeks).filter(k => k <= key && state.weeks[k].plan).sort().reverse();
    if (ui.statsRange !== 'all') keys = keys.slice(0, +ui.statsRange);
    const cols = S.enabledStations(state).map(s => ({ id: s.id, name: s.name })).concat([{ id: 'standby', name: 'สำรอง' }]);
    const cnt = {}, names = {};
    let days = 0;
    keys.forEach(k => {
      const w = state.weeks[k];
      Object.assign(names, w.names);
      S.forEachActiveDay(w, (d, p) => {
        days++;
        S.forEachPos(p, (pid, sid) => { cnt[pid] = cnt[pid] || {}; cnt[pid][sid] = (cnt[pid][sid] || 0) + 1; });
      });
    });
    const ids = state.members.map(m => m.id).concat(Object.keys(cnt).filter(id => !member(id)));
    const colMax = {};
    cols.forEach(c => { colMax[c.id] = Math.max(1, ...ids.map(id => (cnt[id] && cnt[id][c.id]) || 0)); });
    let h = `<section class="card"><div class="row"><h2>สถิติการอยู่เวร</h2><span class="spacer"></span>
      <label>ช่วง: <select data-act="stats-range">${[['4', '4 สัปดาห์ล่าสุด'], ['8', '8 สัปดาห์ล่าสุด'], ['12', '12 สัปดาห์ล่าสุด'], ['all', 'ทั้งหมด']].map(([v, l]) => `<option value="${v}" ${ui.statsRange === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
      <p class="muted">นับถึงสัปดาห์ที่เลือกด้านบน · ${keys.length} สัปดาห์ · ${days} วันที่มีเวร · ช่องยิ่งเข้มยิ่งอยู่จุดนั้นบ่อย ระบบใช้ข้อมูลนี้ (ย้อนหลัง ${state.settings.historyWeeks} สัปดาห์) ในการเลี่ยงไม่ให้ซ้ำที่เดิม</p>`;
    if (!keys.length) return h + '<p class="muted">ยังไม่มีข้อมูล</p></section>';
    h += `<div class="table-wrap"><table class="stats"><thead><tr><th class="sticky-col">ชื่อ</th>${cols.map(c => `<th>${esc(c.name)}</th>`).join('')}<th>รวมวันที่อยู่เวร</th></tr></thead><tbody>`;
    for (const id of ids) {
      const c = cnt[id] || {};
      const total = Object.entries(c).filter(([sid]) => sid !== 'standby').reduce((a, [, v]) => a + v, 0);
      const nm = member(id) ? member(id).name : (names[id] || '?') + ' (ลบแล้ว)';
      h += `<tr><th class="sticky-col">${esc(nm)}</th>${cols.map(col => {
        const v = c[col.id] || 0;
        const a = v ? 0.1 + 0.6 * v / colMax[col.id] : 0;
        return `<td class="num" style="${v ? `background:rgba(26,122,109,${a.toFixed(2)})` : ''}">${v || ''}</td>`;
      }).join('')}<td class="num"><b>${total}</b></td></tr>`;
    }
    h += '</tbody></table></div></section>';
    h += `<section class="card"><h3>ประวัติเวรบริหารรายสัปดาห์</h3><ul class="plain">${keys.map(k => `<li><span class="muted">${esc(weekLabel(k))}</span> — ${esc(state.weeks[k].exec ? nameOf(state.weeks[k].exec, state.weeks[k]) : 'ไม่ได้เลือก')}</li>`).join('')}</ul></section>`;
    return h;
  }

  /* ───────── แท็บรายชื่อ ───────── */
  function renderMembersTab() {
    const ms = state.members;
    const roster = S.rosterOf(state);
    const men = ms.filter(m => m.gender === 'M').length;
    const menMain = ms.filter(m => m.gender === 'M' && !roster[m.id]).length;
    const execs = ms.filter(m => m.role === 'exec');
    const A = ms.filter(m => m.mc === 'A'), B = ms.filter(m => m.mc === 'B');
    const classes = allClasses();
    const noCls = [...new Set(ms.map(m => m.cls).filter(c => c && !state.classes[c]))];
    const dup = ms.map(m => m.name).filter((n, i, a) => a.indexOf(n) !== i);
    let h = `<section class="card"><h2>รายชื่อสภานักเรียน (${ms.length} คน)</h2>
      <p class="muted">ชาย ${men} · หญิง ${ms.length - men} · ฝ่ายบริหาร ${execs.length} (${esc(execs.map(m => m.name).join(', ') || '—')}) · พิธีกรกลุ่มหลัก ${A.length} (${esc(A.map(m => m.name).join(', ') || '—')}) · กลุ่มคู่ ${B.length} (${esc(B.map(m => m.name).join(', ') || '—')})</p>
      <p class="muted">พิธีกร = กลุ่มหลัก 1 คน คู่กับกลุ่มคู่ 1 คนเสมอ · ลำดับวนเวรบริหารเรียงตามลำดับในตารางนี้</p>
      ${S.rotationStations(state).map(st => `<p class="muted">ทีมประจำ<b>${esc(st.name)}</b> ${Object.keys(roster).filter(x => roster[x] === st.id).length} คน (ป้าย <span class="tag tag--team">${esc(st.name)}</span>) อยู่แค่${esc(st.name)} · จัดคู่ได้ที่แท็บตั้งค่า</p>`).join('')}`;
    if (noCls.length) h += `<p class="text-warn">ห้อง ${esc(noCls.join(', '))} ยังไม่มีตารางวันใส่พละ (จะถือว่าใส่ชุดนักเรียนทุกวัน) ตั้งได้ที่แท็บตั้งค่า</p>`;
    if (dup.length) h += `<p class="text-warn">มีชื่อซ้ำ: ${esc([...new Set(dup)].join(', '))} ควรเติมห้องหรือเลขกำกับเพื่อไม่ให้สับสน</p>`;
    if (menMain === 0 && ms.length) h += '<p class="text-err">ไม่มีสมาชิกชาย (นอกทีมประจำจุด) จะจัดเชิญธง (ชาย–หญิง) ไม่ได้</p>';
    h += `<datalist id="clsList">${classes.map(c => `<option value="${esc(c)}">`).join('')}</datalist>
      <div class="table-wrap"><table class="members"><thead><tr><th>#</th><th>ชื่อเล่น</th><th>เพศ</th><th>ห้อง</th><th>ตำแหน่ง</th><th>พิธีกร</th><th></th></tr></thead><tbody>`;
    ms.forEach((m, i) => {
      const rs = roster[m.id] ? S.stationById(state, roster[m.id]) : null;
      h += `<tr><td class="muted">${i + 1}</td>
        <td class="nowrap"><input type="text" value="${esc(m.name)}" data-act="mem-field" data-id="${m.id}" data-f="name">${rs ? ` <span class="tag tag--team">${esc(rs.name)}</span>` : ''}</td>
        <td><select data-act="mem-field" data-id="${m.id}" data-f="gender"><option value="F" ${m.gender === 'F' ? 'selected' : ''}>หญิง</option><option value="M" ${m.gender === 'M' ? 'selected' : ''}>ชาย</option></select></td>
        <td><input type="text" class="w-cls" list="clsList" value="${esc(m.cls)}" data-act="mem-field" data-id="${m.id}" data-f="cls"></td>
        <td><select data-act="mem-field" data-id="${m.id}" data-f="role"><option value="normal" ${m.role !== 'exec' ? 'selected' : ''}>สมาชิก</option><option value="exec" ${m.role === 'exec' ? 'selected' : ''}>ฝ่ายบริหาร</option></select></td>
        <td><select data-act="mem-field" data-id="${m.id}" data-f="mc"><option value="" ${!m.mc ? 'selected' : ''}>—</option><option value="A" ${m.mc === 'A' ? 'selected' : ''}>กลุ่มหลัก</option><option value="B" ${m.mc === 'B' ? 'selected' : ''}>กลุ่มคู่</option></select></td>
        <td class="nowrap"><button class="iconbtn" data-act="mem-up" data-id="${m.id}" title="เลื่อนขึ้น">↑</button><button class="iconbtn" data-act="mem-down" data-id="${m.id}" title="เลื่อนลง">↓</button><button class="iconbtn iconbtn--danger" data-act="mem-del" data-id="${m.id}" title="ลบ">ลบ</button></td></tr>`;
    });
    h += `<tr class="addrow"><td>+</td><td><input type="text" id="new-name" placeholder="ชื่อเล่น"></td>
      <td><select id="new-gender"><option value="F">หญิง</option><option value="M">ชาย</option></select></td>
      <td><input type="text" id="new-cls" class="w-cls" list="clsList" placeholder="5/5"></td>
      <td><select id="new-role"><option value="normal">สมาชิก</option><option value="exec">ฝ่ายบริหาร</option></select></td>
      <td><select id="new-mc"><option value="">—</option><option value="A">กลุ่มหลัก</option><option value="B">กลุ่มคู่</option></select></td>
      <td><button class="btn btn--sm btn--pri" data-act="add-member">เพิ่ม</button></td></tr>`;
    h += `</tbody></table></div></section>
    <section class="card"><h2>นำเข้ารายชื่อจากข้อความ</h2>
      <p class="muted">วางข้อความทีละบรรทัด รูปแบบ <code>ผู้หญิง:ลูกเกด 5/5</code> หรือ <code>ผู้ชายมาวิน 5/5</code> และวางตารางวันใส่พละในช่องเดียวกันได้ เช่น <code>5/8 ใส่พละวันจันทร์กับวันพุธ</code> ตำแหน่งบริหาร/พิธีกร ตั้งต่อในตารางด้านบน</p>
      <textarea id="imp-text" rows="8" placeholder="ผู้หญิง:ลูกเกด 5/5&#10;ผู้ชาย:มาวิน 5/5&#10;5/5 ใส่พละวันพฤหัสบดี"></textarea>
      <div class="row"><button class="btn" data-act="imp-append">เพิ่มต่อท้ายรายชื่อเดิม</button><button class="btn btn--danger-o" data-act="imp-replace">แทนที่รายชื่อทั้งหมด (สภาชุดใหม่)</button></div>
    </section>
    <section class="card"><h2>ลบรายชื่อ</h2><p class="muted">ตารางเวรเก่ายังเก็บชื่อไว้แสดงได้ แต่คนที่ถูกลบจะไม่ถูกจัดเวรอีก</p>
      <button class="btn btn--danger" data-act="mem-del-all">ลบรายชื่อทั้งหมด</button></section>`;
    return h;
  }
  function parseImport(text) {
    const members = [], classes = {}, bad = [];
    const dayWords = [['จันทร์', 0], ['อังคาร', 1], ['พุธ', 2], ['พฤหัส', 3], ['ศุกร์', 4]];
    for (let line of text.split(/\r?\n/)) {
      line = line.trim();
      if (!line) continue;
      let m = line.match(/^(ผู้หญิง|ผู้ชาย|หญิง|ชาย|ญ\.?|ช\.?)\s*[:：\-]?\s*(.+?)\s+(?:ม\.?\s*)?(\d+\s*\/\s*\d+)\s*$/);
      if (m) {
        members.push({ name: m[2].trim(), gender: /หญิง|ญ/.test(m[1]) ? 'F' : 'M', cls: m[3].replace(/\s/g, '') });
        continue;
      }
      m = line.match(/^(?:ม\.?\s*)?(\d+\s*\/\s*\d+)\s*(.*)$/);
      if (m && /พละ|จันทร์|อังคาร|พุธ|พฤหัส|ศุกร์/.test(m[2])) {
        classes[m[1].replace(/\s/g, '')] = dayWords.filter(([w]) => m[2].includes(w)).map(([, d]) => d);
        continue;
      }
      bad.push(line);
    }
    return { members, classes, bad };
  }

  /* ───────── แท็บตั้งค่า ───────── */
  function renderSettingsTab() {
    const sts = state.stations;
    let h = `<section class="card"><h2>จุดเวร</h2>
      <p class="muted">ลำดับในรายการ (↑↓) = ลำดับแถวในตาราง · ความสำคัญ = ใครได้คนก่อนตอนคนไม่พอ (1 = ก่อนสุด) · เวรบริหาร พิธีกร เชิญธง จัดก่อนเสมอ · ขั้นต่ำ = ต้องมี, ปกติ = จำนวนที่อยากได้, สูงสุด = รับคนเพิ่มได้ถึง · แยกแถว ม. = ในตารางสำหรับแคปแสดงเป็นแถว ม.1–ม.(สูงสุด) · กลุ่ม = จุดคล้ายกัน ระบบจะเลี่ยงไม่ให้คนวนอยู่กลุ่มเดิม</p>
      <div class="table-wrap"><table class="members"><thead><tr><th>เปิด</th><th>ชื่อจุด</th><th>ประเภท</th><th>ความสำคัญ</th><th>ขั้นต่ำ</th><th>ปกติ</th><th>สูงสุด</th><th>แยกแถว ม.</th><th>กลุ่ม</th><th></th></tr></thead><tbody>`;
    sts.forEach(s => {
      const fixed = s.type !== 'normal';
      h += `<tr class="${s.enabled === false ? 'row-off' : ''}"><td><input type="checkbox" data-act="st-field" data-id="${s.id}" data-f="enabled" ${s.enabled !== false ? 'checked' : ''}></td>
        <td><input type="text" value="${esc(s.name)}" data-act="st-field" data-id="${s.id}" data-f="name"></td>
        <td class="muted">${isRot(s.id) ? 'ทีมประจำ (วนคู่)' : TYPE_LABEL[s.type]}</td>
        <td>${fixed ? '<span class="muted">ก่อนสุด</span>' : `<input type="number" class="w-num" min="1" max="9" value="${s.priority || 2}" data-act="st-field" data-id="${s.id}" data-f="priority">`}</td>
        ${['min', 'ideal', 'max'].map(f => `<td><input type="number" class="w-num" min="0" max="30" value="${s[f]}" data-act="st-field" data-id="${s.id}" data-f="${f}" ${fixed ? 'disabled' : ''}></td>`).join('')}
        <td>${fixed ? '' : `<input type="checkbox" data-act="st-field" data-id="${s.id}" data-f="lanes" ${s.lanes ? 'checked' : ''}>`}</td>
        <td><input type="text" class="w-grp" value="${esc(s.group || '')}" data-act="st-field" data-id="${s.id}" data-f="group" ${fixed ? 'disabled' : ''}></td>
        <td class="nowrap"><button class="iconbtn" data-act="st-up" data-id="${s.id}">↑</button><button class="iconbtn" data-act="st-down" data-id="${s.id}">↓</button>${fixed ? '' : `<button class="iconbtn iconbtn--danger" data-act="st-del" data-id="${s.id}">ลบ</button>`}</td></tr>`;
    });
    h += `</tbody></table></div><div class="row"><button class="btn btn--sm" data-act="st-add">+ เพิ่มจุดเวรทั่วไป</button></div></section>`;
    h += renderTeamCard();

    const classes = Object.keys(state.classes).sort(clsCmp);
    h += `<section class="card"><h2>วันใส่ชุดพละของแต่ละห้อง</h2>
      <div class="table-wrap"><table class="members"><thead><tr><th>ห้อง</th>${DAYS.map(d => `<th>${d}</th>`).join('')}<th></th></tr></thead><tbody>
      ${classes.map(c => `<tr><td><b>${esc(c)}</b></td>${DAYS.map((n, d) => `<td><input type="checkbox" data-act="cls-day" data-cls="${esc(c)}" data-d="${d}" ${state.classes[c].includes(d) ? 'checked' : ''}></td>`).join('')}
        <td><button class="iconbtn iconbtn--danger" data-act="cls-del" data-cls="${esc(c)}">ลบ</button></td></tr>`).join('')}
      </tbody></table></div>
      <div class="row"><input type="text" id="new-cls-name" class="w-cls" placeholder="5/14"><button class="btn btn--sm" data-act="cls-add">+ เพิ่มห้อง</button></div></section>`;

    h += `<section class="card"><h2>การจัดเวร</h2>
      <label class="row"><input type="checkbox" data-act="set-execJoin" ${state.settings.execJoinNormal ? 'checked' : ''}> ฝ่ายบริหารที่ไม่ได้อยู่เวรบริหาร ให้ลงเวรจุดอื่นตามปกติ</label>
      <label class="row">ดูประวัติย้อนหลัง <input type="number" class="w-num" min="1" max="52" value="${state.settings.historyWeeks}" data-act="set-hist"> สัปดาห์ เพื่อเลี่ยงไม่ให้คนอยู่จุดเดิมซ้ำ</label></section>`;

    h += `<section class="card"><h2>สำรองข้อมูล</h2>
      <p class="muted">ข้อมูลทั้งหมดเก็บในเบราว์เซอร์เครื่องนี้เท่านั้น ถ้าล้างประวัติเบราว์เซอร์หรือเปลี่ยนเครื่อง ข้อมูลจะหาย ควรกดสำรองเป็นไฟล์ไว้เป็นระยะ หรือใช้ไฟล์นี้ย้ายข้อมูลไปเครื่องอื่น</p>
      <div class="row"><button class="btn btn--pri" data-act="export">ดาวน์โหลดไฟล์สำรอง (.json)</button>
      <label class="btn">นำเข้าไฟล์สำรอง<input type="file" accept=".json,application/json" data-act="import-file" hidden></label></div></section>
    <section class="card"><h2>ล้างข้อมูล</h2><div class="row">
      <button class="btn btn--danger-o" data-act="clear-history">ลบตารางเวรทุกสัปดาห์ (เก็บรายชื่อไว้)</button>
      <button class="btn btn--danger" data-act="reset-defaults">คืนค่าเริ่มต้นทั้งหมด</button></div></section>`;
    return h;
  }

  function renderTeamCard() {
    const teamSts = state.stations.filter(s => Array.isArray(s.pairs));
    const memberOpts = sel => `<option value="">—</option>` + state.members.map(m => `<option value="${m.id}" ${m.id === sel ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
    let h = `<section class="card"><h2>ทีมประจำจุด (เวรวนเป็นคู่)</h2>
      <p class="muted">คนในทีมจะอยู่แค่จุดนี้ ไม่ถูกจัดไปจุดอื่น (และไม่นับในจำนวนคนของจุดอื่น) · แต่ละวันระบบเลือก <b>คู่ที่ไม่ได้อยู่นานที่สุด</b> (ครั้งแรกเริ่มจากคู่ที่ 1 ตามลำดับ) ถ้ามีคนในคู่ลา คู่ถัดไปขึ้นแทน แล้วคู่ที่ถูกข้ามจะได้ขึ้นวันถัดไป · ถ้าไม่มีคู่ไหนมาครบ จะจับคนที่มาจากคนละคู่ให้อยู่ด้วยกัน</p>`;
    teamSts.forEach(st => {
      const pairs = st.pairs;
      h += `<h3>${esc(st.name)} <span class="muted">(${pairs.length} คู่)</span></h3>
        <div class="table-wrap"><table class="members"><thead><tr><th>คู่ที่</th><th>คนที่ 1</th><th>คนที่ 2</th><th></th></tr></thead><tbody>
        ${pairs.map((p, i) => `<tr><td><b>${i + 1}</b></td>${[0, 1].map(j => `<td><select data-act="pair-set" data-sid="${st.id}" data-i="${i}" data-j="${j}">${memberOpts(p[j])}</select></td>`).join('')}
          <td class="nowrap"><button class="iconbtn" data-act="pair-up" data-sid="${st.id}" data-i="${i}">↑</button><button class="iconbtn" data-act="pair-down" data-sid="${st.id}" data-i="${i}">↓</button><button class="iconbtn iconbtn--danger" data-act="pair-del" data-sid="${st.id}" data-i="${i}">ลบ</button></td></tr>`).join('')}
        </tbody></table></div>
        <div class="row"><button class="btn btn--sm" data-act="pair-add" data-sid="${st.id}">+ เพิ่มคู่</button><span class="spacer"></span><button class="btn btn--sm btn--danger-o" data-act="team-off" data-sid="${st.id}">เลิกใช้ทีมประจำที่${esc(st.name)} (กลับเป็นจุดทั่วไป)</button></div>`;
    });
    const free = state.stations.filter(s => s.type === 'normal' && !Array.isArray(s.pairs));
    if (free.length) h += `<div class="row"><select id="team-st">${free.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select><button class="btn btn--sm" data-act="team-on">ตั้งทีมประจำจุดนี้</button></div>`;
    h += `<p class="muted">เพิ่มชื่อคนใหม่ได้ที่แท็บรายชื่อสภาก่อน แล้วค่อยเลือกในตารางนี้ · เปลี่ยนแล้วกด <b>ปรับแก้ตามเงื่อนไขล่าสุด</b> ในหน้าตารางเวร</p></section>`;
    return h;
  }

  /* ───────── แท็บวิธีใช้ ───────── */
  function renderHelpTab() {
    return `<section class="card prose"><h2>วิธีใช้ทุกสัปดาห์</h2><ol>
      <li>เลือกสัปดาห์ที่มุมขวาบน (เปิดมาจะเป็นสัปดาห์ถัดไปให้อัตโนมัติ ถ้าเปิดวันเสาร์–อาทิตย์)</li>
      <li>แท็บ <b>① เงื่อนไขสัปดาห์</b>: เลือกเวรบริหาร (ระบบแนะนำคนถัดไปตามลำดับวน) ปิดวันที่ไม่มีเวร และตั้งคนลาหรือชุดพิเศษ เช่น เสื้อกีฬาสี</li>
      <li>แท็บ <b>② ตารางเวร</b>: กด <b>จัดเวรอัตโนมัติ</b> ระบบจะแสดง <b>ตารางสำหรับแคป</b> (รูปแบบเดียวกับตารางที่สภาใช้ แยกแถว ม.1–ม.6 สีประจำวัน คนลาอยู่ท้ายตาราง) กด <b>บันทึกเป็นรูป</b> หรือ <b>คัดลอกรูป</b> ไปวางในกลุ่มได้เลย เลือกโทนสว่าง/มืดได้</li>
      <li>ถ้าแถบด้านบนขึ้นสีแดง/เหลือง กด <b>แก้ไขตาราง</b> เพื่อดูว่าช่องไหนมีปัญหา</li>
      <li><b>มีคนมาลาทีหลัง หรือเปลี่ยนวันใส่ชุด</b>: แก้ในแท็บ ① แล้วกลับมากด <b>ปรับแก้ตามเงื่อนไขล่าสุด</b> ระบบจะย้ายเฉพาะคนที่จำเป็น แล้วแสดงรายการที่เปลี่ยนพร้อมปุ่มคัดลอกประกาศ</li>
      <li>ถ้าเลยวันไปแล้ว ให้กด <b>ล็อก</b> วันนั้น ระบบจะไม่แก้วันที่ล็อก</li>
      <li>แก้เอง: คลิกชื่อเพื่อเปลี่ยนหรือสลับคน กด + เพื่อดึงคนมาเพิ่ม ระบบจะตรวจเงื่อนไขให้ทันที</li>
      <li>ตารางที่จัดแล้วจะถูกใช้เป็นประวัติ เพื่อให้สัปดาห์ถัดไปไม่ซ้ำที่เดิม</li></ol></section>
    <section class="card prose"><h2>ระบบจัดเวรยังไง</h2>
      <p>ระบบจัดทีละวัน ตั้งแต่จันทร์ถึงศุกร์ แต่ละวันมี 3 ขั้น</p>
      <h3>ก่อนเริ่ม · ทีมประจำประตู4</h3>
      <p>12 คนที่ตั้งเป็นทีมประจำ (6 คู่) อยู่แค่ประตู4 วันละ 1 คู่ ไม่ถูกจัดไปจุดอื่น ระบบเลือก <b>คู่ที่ไม่ได้อยู่นานที่สุด</b> เสมอ จึงวนคู่ 1 → 2 → … → 6 → 1 ต่อเนื่องข้ามสัปดาห์ (ทุกคู่ได้เท่ากัน คู่ละ 5 ครั้งใน 6 สัปดาห์) ถ้าวันไหนมีคนในคู่ลา คู่ถัดไปขึ้นแทน และคู่ที่ถูกข้ามได้ขึ้นวันถัดไปทันที ไม่เสียรอบ ถ้าไม่มีคู่ไหนมาครบ จะจับคนที่มาจากคนละคู่ให้อยู่ด้วยกัน แก้คู่ได้ที่แท็บตั้งค่า</p>
      <h3>ขั้นที่ 1 · เวรบริหาร</h3>
      <p>ใช้คนที่ฝ่ายบริหารเลือกไว้ทั้งสัปดาห์ ถ้าวันไหนคนนั้นลา จะเลือกฝ่ายบริหารคนอื่นที่ว่าง โดยเลือกคนที่อยู่เวรบริหารมาน้อยกว่า</p>
      <h3>ขั้นที่ 2 · พิธีกร และเชิญธง (เลือกพร้อมกัน)</h3>
      <ul><li>พิธีกร = กลุ่มหลัก 1 คน (มาวิน/กระต่าย/ไจ๋) คู่กับกลุ่มคู่ 1 คน (ยีนส์/เดียร์/อาร์ต/ลันเต)</li>
      <li>เชิญธง = ชาย 1 + หญิง 1 ที่ใส่ชุดเดียวกัน (นักเรียน–นักเรียน หรือ พละ–พละ)</li>
      <li>คนที่ใส่เสื้อกีฬาสีจะไม่ถูกเลือกเป็นพิธีกรหรือเชิญธง ยกเว้นวันที่ทุกคนที่มาใส่กีฬาสีหมด</li>
      <li>ระบบลองทุกคู่ที่เป็นไปได้ แล้วเลือกชุดที่ได้ครบทั้งพิธีกรและเชิญธง และซ้ำน้อยที่สุด (เช่น ถ้ามีผู้ชายว่างคนเดียว จะไม่เอาเขาไปเป็นพิธีกร เพื่อให้เชิญธงยังจัดได้)</li>
      <li>กลุ่มพิธีกรมีคนน้อย จึงได้ขึ้นบ่อยกว่าคนอื่น แต่ระบบจะหมุนให้ไม่ขึ้นติดกันสองวัน</li></ul>
      <h3>ขั้นที่ 3 · จุดทั่วไป</h3>
      <p><b>3.1 คำนวณว่าแต่ละจุดได้กี่คน</b> จากจำนวนคนที่เหลือ</p>
      <ol><li>ให้ทุกจุดได้ "ขั้นต่ำ" ก่อน (ประตู 2, มุมรักสิรินธร 1, โรงรถ 1, จุดอื่น 1) เรียงตามลำดับความสำคัญ</li>
      <li>เติมจนถึง "ปกติ" (อาคาร 9 และห้องน้ำ 2 คน) ถ้าคนไม่พอจะเหลือจุดละ 1 คน</li>
      <li>สายเฉื่อยหน้าอาคาร5 ได้ก่อน (ปกติ 5 คน ถ้าเหลืออีกเติมได้ถึง 6) แล้วค่อยหลังโดม (2 คนพอ) · แก้จำนวน/ลำดับได้ในแท็บตั้งค่า</li></ol>
      <p><b>3.2 เลือกว่าใครอยู่จุดไหน</b> ด้วยคะแนนความซ้ำ (ยิ่งสูงยิ่งไม่ควรไป)</p>
      <table class="mini"><tr><td>อยู่จุดเดียวกับวันก่อนหน้า</td><td>+150</td></tr>
      <tr><td>อยู่จุดนี้แล้วในสัปดาห์นี้ (ต่อครั้ง)</td><td>+50</td></tr>
      <tr><td>อยู่จุดกลุ่มเดียวกันในสัปดาห์นี้ เช่น ประตู 1 แล้วประตู 2 (ต่อครั้ง)</td><td>+15</td></tr>
      <tr><td>เคยอยู่จุดนี้ในสัปดาห์ก่อน ๆ (ต่อครั้ง ลดลง 30% ทุกสัปดาห์ที่เก่าขึ้น)</td><td>+10</td></tr>
      <tr><td>สุ่มเล็กน้อย ให้ตารางไม่ซ้ำแบบเดิม</td><td>0–6</td></tr></table>
      <p>จากนั้นใช้ <b>Hungarian algorithm</b> ซึ่งเป็นวิธีจับคู่ที่รับประกันว่าได้คะแนนรวมต่ำที่สุดของทั้งวัน (ไม่ใช่สุ่มทีละคน) ผลคือแต่ละคนจะได้วนไปอยู่จุดที่ไม่ค่อยได้อยู่</p>
      <h3>โหมด "ปรับแก้ตามเงื่อนไขล่าสุด"</h3>
      <p>ใช้วิธีเดียวกัน แต่ให้โบนัสมากกับการ "อยู่ที่เดิม" ระบบจึงย้ายเฉพาะคนที่จำเป็น เช่น ถ้าเชิญธงลา จะดึงคนที่เหมาะที่สุดมาแทน แล้วเติมที่ว่างของคนนั้น ส่วนคนอื่นอยู่ที่เดิม</p>
      <h3>สีในตาราง</h3>
      <ul><li><span class="lg lg--err">แดง</span> ผิดเงื่อนไขที่ต้องมี เช่น คนลาแต่ยังอยู่ในตาราง หรือเชิญธงชุดไม่ตรงกัน</li>
      <li><span class="lg lg--warn">เหลือง</span> ข้อสังเกต เช่น จุดที่ปกติ 2 คนเหลือ 1 คนเพราะคนไม่พอ</li></ul>
    </section>`;
  }

  /* ───────── actions ───────── */
  function setUniform(week, m, d, v) {
    week.uniform[m.id] = week.uniform[m.id] || {};
    if (v === 'default' || v === S.defaultUniform(state, m, d)) delete week.uniform[m.id][d];
    else week.uniform[m.id][d] = v;
  }
  function setLeave(week, id, d, on, note) {
    week.leave[id] = week.leave[id] || [false, false, false, false, false];
    week.leave[id][d] = on;
    week.leaveNote = week.leaveNote || {};
    week.leaveNote[id] = week.leaveNote[id] || {};
    if (on && note) week.leaveNote[id][d] = note; else delete week.leaveNote[id][d];
  }
  function snapshotNames(ids) {
    Object.values(state.weeks).forEach(w => {
      ids.forEach(id => { const m = member(id); if (m) w.names[id] = m.name; });
    });
  }
  function moveItem(arr, id, dir) {
    const i = arr.findIndex(x => x.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  function runPlan(mode) {
    const key = state.currentWeek, week = curWeek();
    if (!state.members.length) { toast('ยังไม่มีรายชื่อสภา', 'err'); return; }
    const changes = S.planWeek(state, key, mode);
    ui.lastDiff = changes ? { key, changes } : null;
    save(); render();
    const n = changes ? diffLines(week, changes).length : 0;
    toast(mode === 'repair' ? (n ? `ปรับแก้แล้ว ย้าย ${n} รายการ` : 'ตารางตรงเงื่อนไขอยู่แล้ว ไม่ต้องเปลี่ยน') : 'จัดเวรเรียบร้อย', 'ok');
  }

  function handleClick(act, t) {
    const week = curWeek();
    const d = t.dataset.d !== undefined ? +t.dataset.d : null;
    const id = t.dataset.id;
    switch (act) {
      case 'goto': ui.tab = t.dataset.tab; window.scrollTo(0, 0); break;
      case 'week-prev': case 'week-next':
        state.currentWeek = S.keyOf(S.addDays(S.parseKey(state.currentWeek), act === 'week-prev' ? -7 : 7));
        ui.lastDiff = null; break;
      case 'week-today': state.currentWeek = todayKey(); ui.lastDiff = null; break;
      case 'use-sug': week.exec = S.suggestExec(state, state.currentWeek); break;
      case 'day-toggle': week.dayOff[d] = !week.dayOff[d]; break;
      case 'all-on': week.dayOff = [false, false, false, false, false]; break;
      case 'all-off': week.dayOff = [true, true, true, true, true]; break;
      case 'leave-week': {
        const all = [0, 1, 2, 3, 4].every(x => S.isLeave(week, id, x));
        week.leave[id] = [0, 1, 2, 3, 4].map(() => !all);
        break;
      }
      case 'class-apply': {
        const cls = $('#qa-cls').value, dv = $('#qa-day').value, u = $('#qa-uni').value;
        const days = dv === 'all' ? [0, 1, 2, 3, 4] : [+dv];
        const ms = state.members.filter(m => m.cls === cls);
        ms.forEach(m => days.forEach(x => {
          if (u.startsWith('leave:')) setLeave(week, m.id, x, true, u.slice(6));
          else if (u === 'unleave') setLeave(week, m.id, x, false);
          else setUniform(week, m, x, u);
        }));
        toast(`ตั้งค่าห้อง ${cls} (${ms.length} คน) แล้ว`, 'ok');
        break;
      }
      case 'gen':
        if (week.plan && !confirm('จัดใหม่ทั้งหมดจะสุ่มตารางใหม่ (ยกเว้นวันที่ล็อก)\nถ้าแค่มีคนลาเพิ่ม แนะนำให้ใช้ "ปรับแก้ตามเงื่อนไขล่าสุด" แทน\n\nต้องการจัดใหม่ทั้งหมด?')) return;
        runPlan('fresh'); return;
      case 'repair': runPlan('repair'); return;
      case 'copy': showCopy('ข้อความตารางเวร (วางในกลุ่มแชทได้เลย)', buildText(week, state.currentWeek)); return;
      case 'copy-diff': if (ui.lastDiff) showCopy('ประกาศการเปลี่ยนแปลง', buildDiffText(week, state.currentWeek, ui.lastDiff.changes)); return;
      case 'dismiss-diff': ui.lastDiff = null; break;
      case 'do-copy': {
        const ta = $('#copyText');
        ta.select();
        const ok = () => { toast('คัดลอกแล้ว', 'ok'); closeModal(); };
        if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(ta.value).then(ok, () => { document.execCommand('copy'); ok(); });
        else { document.execCommand('copy'); ok(); }
        return;
      }
      case 'csv': downloadFile(`ตารางเวร_${state.currentWeek}.csv`, SH.toCsv(SH.buildSheet(state, week, state.currentWeek, 'light')), 'text/csv;charset=utf-8'); return;
      case 'view': ui.view = t.dataset.v; render(); return;
      case 'theme': state.settings.sheetTheme = t.dataset.v; break;
      case 'png':
        sheetPngBlob().then(b => { downloadFile(`ตารางเวร_${state.currentWeek}.png`, b, 'image/png'); toast('บันทึกรูปแล้ว', 'ok'); });
        return;
      case 'copy-img':
        if (!navigator.clipboard || !window.ClipboardItem || !window.isSecureContext) { toast('เบราว์เซอร์นี้คัดลอกรูปไม่ได้ ใช้ "บันทึกเป็นรูป" แทน', 'err'); return; }
        navigator.clipboard.write([new ClipboardItem({ 'image/png': sheetPngBlob() })])
          .then(() => toast('คัดลอกรูปแล้ว วางในแชทได้เลย (Ctrl+V)', 'ok'), () => toast('คัดลอกรูปไม่สำเร็จ ใช้ "บันทึกเป็นรูป" แทน', 'err'));
        return;
      case 'print': window.print(); return;
      case 'clear-plan':
        if (!confirm('ลบตารางเวรของสัปดาห์นี้? (เงื่อนไขคนลา/ชุดยังอยู่)')) return;
        week.plan = null; ui.lastDiff = null; break;
      case 'lock': week.locked[d] = !week.locked[d]; break;
      case 'chip': openPicker('chip', d, t.dataset.sid, id); return;
      case 'add': openPicker('add', d, t.dataset.sid, null); return;
      case 'pick': {
        const mo = ui.modal, plan = week.plan[mo.d];
        if (mo.kind === 'chip') S.replaceInPlan(plan, mo.sid, mo.pid, id);
        else S.moveInPlan(plan, id, mo.sid);
        closeModal(); break;
      }
      case 'pick-standby': { const mo = ui.modal; S.moveInPlan(week.plan[mo.d], mo.pid, 'standby'); closeModal(); break; }
      case 'close-modal': closeModal(); return;
      case 'add-member': {
        const name = $('#new-name').value.trim();
        if (!name) { toast('ใส่ชื่อก่อน', 'err'); return; }
        state.members.push({ id: DF.uid(), name, gender: $('#new-gender').value, cls: $('#new-cls').value.replace(/\s/g, ''), role: $('#new-role').value, mc: $('#new-mc').value });
        toast(`เพิ่ม ${name} แล้ว`, 'ok');
        break;
      }
      case 'mem-up': case 'mem-down': moveItem(state.members, id, act === 'mem-up' ? -1 : 1); break;
      case 'mem-del': {
        const m = member(id);
        if (!m || !confirm(`ลบ ${m.name} ออกจากรายชื่อ?`)) return;
        snapshotNames([id]);
        state.members = state.members.filter(x => x.id !== id);
        cleanPairs([id]);
        toast(`ลบ ${m.name} แล้ว ถ้าสัปดาห์นี้จัดเวรไว้แล้ว ให้กดปรับแก้`, 'ok');
        break;
      }
      case 'mem-del-all':
        if (!confirm('ลบรายชื่อสมาชิกทั้งหมด?')) return;
        snapshotNames(state.members.map(m => m.id));
        cleanPairs(state.members.map(m => m.id));
        state.members = [];
        break;
      case 'imp-append': case 'imp-replace': {
        const r = parseImport($('#imp-text').value);
        if (!r.members.length && !Object.keys(r.classes).length) { toast('ไม่พบข้อมูลที่อ่านได้', 'err'); return; }
        if (act === 'imp-replace') {
          if (!confirm(`แทนที่รายชื่อเดิมทั้งหมดด้วย ${r.members.length} คนใหม่?\n(ประวัติตารางเก่ายังเก็บไว้)`)) return;
          snapshotNames(state.members.map(m => m.id));
          cleanPairs(state.members.map(m => m.id));
          state.members = [];
        }
        r.members.forEach(x => state.members.push({ id: DF.uid(), name: x.name, gender: x.gender, cls: x.cls, role: 'normal', mc: '' }));
        Object.assign(state.classes, r.classes);
        toast(`นำเข้า ${r.members.length} คน, ${Object.keys(r.classes).length} ห้อง` + (r.bad.length ? ` · อ่านไม่ได้ ${r.bad.length} บรรทัด` : ''), r.bad.length ? 'err' : 'ok');
        if (r.bad.length) setTimeout(() => alert('บรรทัดที่อ่านไม่ได้:\n' + r.bad.join('\n')), 50);
        break;
      }
      case 'st-up': case 'st-down': moveItem(state.stations, id, act === 'st-up' ? -1 : 1); break;
      case 'st-del': {
        const s = S.stationById(state, id);
        if (!confirm(`ลบจุด "${s.name}"?`)) return;
        state.stations = state.stations.filter(x => x.id !== id);
        break;
      }
      case 'pair-up': case 'pair-down': {
        const st = S.stationById(state, t.dataset.sid), i = +t.dataset.i, j = i + (act === 'pair-up' ? -1 : 1);
        if (j < 0 || j >= st.pairs.length) return;
        [st.pairs[i], st.pairs[j]] = [st.pairs[j], st.pairs[i]];
        break;
      }
      case 'pair-del': { const st = S.stationById(state, t.dataset.sid); st.pairs.splice(+t.dataset.i, 1); break; }
      case 'pair-add': { const st = S.stationById(state, t.dataset.sid); st.pairs.push([]); break; }
      case 'team-off': {
        const st = S.stationById(state, t.dataset.sid);
        if (!confirm(`เลิกใช้ทีมประจำที่ ${st.name}? คนในทีมจะกลับไปเป็นสมาชิกทั่วไป ถูกจัดไปจุดอื่นได้`)) return;
        delete st.pairs;
        break;
      }
      case 'team-on': { const st = S.stationById(state, $('#team-st').value); if (st) st.pairs = [[]]; break; }
      case 'st-add': state.stations.push({ id: 's' + DF.uid(), name: 'จุดใหม่', type: 'normal', min: 1, ideal: 1, max: 1, group: '', enabled: true, priority: 2, lanes: false }); break;
      case 'cls-add': {
        const c = $('#new-cls-name').value.replace(/\s/g, '');
        if (!c) return;
        state.classes[c] = state.classes[c] || [];
        break;
      }
      case 'cls-del': if (!confirm(`ลบห้อง ${t.dataset.cls}?`)) return; delete state.classes[t.dataset.cls]; break;
      case 'export': downloadFile(`duty-backup-${S.keyOf(new Date())}.json`, JSON.stringify(state, null, 1), 'application/json'); return;
      case 'clear-history':
        if (!confirm('ลบตารางเวรและเงื่อนไขของทุกสัปดาห์? (รายชื่อและการตั้งค่ายังอยู่)\nแนะนำให้ดาวน์โหลดไฟล์สำรองก่อน')) return;
        state.weeks = {}; ui.lastDiff = null; break;
      case 'reset-defaults':
        if (!confirm('คืนค่าเริ่มต้นทั้งหมด? รายชื่อ จุดเวร และตารางทุกสัปดาห์จะถูกลบ\nแนะนำให้ดาวน์โหลดไฟล์สำรองก่อน')) return;
        state = DF.buildState(todayKey()); ui.lastDiff = null; break;
      default: return;
    }
    save(); render();
  }

  function handleChange(act, t) {
    const week = curWeek();
    const d = t.dataset.d !== undefined ? +t.dataset.d : null;
    const id = t.dataset.id;
    switch (act) {
      case 'week-pick':
        if (!t.value) return;
        state.currentWeek = S.keyOf(S.mondayOf(S.parseKey(t.value)));
        ui.lastDiff = null; break;
      case 'set-exec': week.exec = t.value || null; break;
      case 'cell': {
        const m = member(id);
        if (t.value.startsWith('leave:')) {
          let note = t.value.slice(6);
          if (note === '?') {
            const typed = prompt(`เหตุผลการลาของ ${m.name} วัน${DAYS[d]} (เช่น ลาไปแข่งขัน)`, S.leaveNote(week, id, d));
            if (typed === null) { render(); return; }
            note = typed.trim();
          }
          setLeave(week, id, d, true, note);
        } else { setLeave(week, id, d, false); setUniform(week, m, d, t.value); }
        break;
      }
      case 'day-bulk': {
        const v = t.value;
        if (!v) return;
        state.members.forEach(m => {
          if (v === 'clearleave') setLeave(week, m.id, d, false);
          else setUniform(week, m, d, v);
        });
        break;
      }
      case 'mem-field': {
        const m = member(id), f = t.dataset.f;
        let v = t.value;
        if (f === 'name') { v = v.trim(); if (!v) { t.value = m.name; toast('ชื่อห้ามว่าง', 'err'); return; } }
        if (f === 'cls') v = v.replace(/\s/g, '');
        m[f] = v;
        save();
        if (t.tagName === 'SELECT') render(); else toast('บันทึกแล้ว', 'ok');
        return;
      }
      case 'st-field': {
        const s = S.stationById(state, id), f = t.dataset.f;
        if (f === 'enabled') { s.enabled = t.checked; break; }
        if (f === 'lanes') { s.lanes = t.checked; save(); return; }
        if (f === 'priority') { s.priority = Math.max(1, Math.min(9, parseInt(t.value, 10) || 2)); t.value = s.priority; save(); return; }
        if (f === 'name') { s.name = t.value.trim() || s.name; t.value = s.name; save(); return; }
        if (f === 'group') { s.group = t.value.trim(); save(); return; }
        const v = Math.max(0, parseInt(t.value, 10) || 0);
        s[f] = v;
        if (f === 'min') { s.ideal = Math.max(s.ideal, v); s.max = Math.max(s.max, v); }
        if (f === 'ideal') { s.min = Math.min(s.min, v); s.max = Math.max(s.max, v); }
        if (f === 'max') { s.ideal = Math.min(s.ideal, v); s.min = Math.min(s.min, v); }
        ['min', 'ideal', 'max'].forEach(k => { const el = document.querySelector(`[data-act="st-field"][data-id="${id}"][data-f="${k}"]`); if (el) el.value = s[k]; });
        save(); return;
      }
      case 'cls-day': {
        const arr = state.classes[t.dataset.cls];
        const i = arr.indexOf(d);
        if (t.checked && i < 0) arr.push(d);
        if (!t.checked && i >= 0) arr.splice(i, 1);
        arr.sort();
        break;
      }
      case 'pair-set': {
        const st = S.stationById(state, t.dataset.sid), i = +t.dataset.i, j = +t.dataset.j, v = t.value;
        const cur = [(st.pairs[i] || [])[0] || '', (st.pairs[i] || [])[1] || ''];
        cur[j] = v;
        // คนหนึ่งอยู่ได้คู่เดียว: เอาออกจากคู่อื่นก่อน
        if (v) state.stations.forEach(x => { if (Array.isArray(x.pairs)) x.pairs = x.pairs.map(q => (q || []).filter(y => y !== v)); });
        st.pairs[i] = [...new Set(cur.filter(Boolean))];
        break;
      }
      case 'set-execJoin': state.settings.execJoinNormal = t.checked; break;
      case 'set-hist': state.settings.historyWeeks = Math.max(1, Math.min(52, parseInt(t.value, 10) || 8)); break;
      case 'stats-range': ui.statsRange = t.value; break;
      case 'import-file': {
        const f = t.files[0];
        if (!f) return;
        f.text().then(txt => {
          let s;
          try { s = JSON.parse(txt); } catch (e) { toast('ไฟล์ไม่ถูกต้อง', 'err'); return; }
          if (!s || !Array.isArray(s.members) || typeof s.weeks !== 'object') { toast('ไม่ใช่ไฟล์สำรองของระบบนี้', 'err'); return; }
          if (!confirm(`นำเข้าไฟล์สำรอง: ${s.members.length} คน, ${Object.keys(s.weeks).length} สัปดาห์\nข้อมูลปัจจุบันจะถูกแทนที่ ต้องการทำต่อ?`)) return;
          state = migrate(s);
          state.currentWeek = todayKey();
          ui.lastDiff = null;
          save(); render(); toast('นำเข้าเรียบร้อย', 'ok');
        });
        return;
      }
      default: return;
    }
    save(); render();
  }

  /* ───────── events ───────── */
  document.addEventListener('click', e => {
    const tab = e.target.closest('.tabs [data-tab]');
    if (tab) { ui.tab = tab.dataset.tab; render(); return; }
    const t = e.target.closest('[data-act]');
    if (!t || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && t.type !== 'button')) return;
    if (t.tagName === 'A') e.preventDefault();
    handleClick(t.dataset.act, t);
  });
  document.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset && t.dataset.act) handleChange(t.dataset.act, t);
  });
  $('#modalWrap').addEventListener('click', e => { if (e.target.id === 'modalWrap') closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && ui.modal) closeModal(); });

  save();
  render();
})();
