/* ─────────────────────────────────────────────
   scheduler/algorithm.js — ตรรกะการจัดเวร (ไม่มีส่วนหน้าจอ)
   ทุกฟังก์ชันรับ state เข้ามา ไม่แตะ DOM จึงทดสอบแยกได้

   ลำดับการจัดในแต่ละวัน
     1) เวรบริหาร   : คนที่ฝ่ายบริหารกำหนดไว้ทั้งสัปดาห์ ถ้าลา → ดึงฝ่ายบริหารคนอื่น
     2) พิธีกร+เชิญธง: เลือก 2 คู่พร้อมกัน ให้ได้ครบทั้งคู่และซ้ำน้อยที่สุด
     3) จุดทั่วไป    : คำนวณจำนวนคนต่อจุด (ขั้นต่ำ → ปกติ → สูงสุด)
                       แล้วจับคู่คน↔ช่อง ด้วย Hungarian algorithm ให้ "คะแนนซ้ำ" รวมต่ำสุด
     0) ทีมประจำจุด  : จุดที่ตั้ง pairs ไว้ (เช่น ประตู4) ใช้เฉพาะคนในทีม วนเป็นคู่
                       คู่ที่ "ไม่ได้อยู่นานที่สุด" ได้ก่อน ทีมนี้ไม่ถูกจัดไปจุดอื่นเลย
   ───────────────────────────────────────────── */
(function (root) {
  'use strict';

  const DAY_COUNT = 5;

  // น้ำหนักคะแนน "ความซ้ำ" (ยิ่งสูง = ยิ่งไม่อยากให้ไปจุดนั้น)
  const W = {
    HIST: 10,      // ต่อครั้งที่เคยอยู่จุดนี้ในสัปดาห์ก่อน ๆ
    DECAY: 0.7,    // สัปดาห์ที่เก่าขึ้น 1 สัปดาห์ น้ำหนักเหลือ 70%
    WEEK: 50,      // ต่อครั้งที่อยู่จุดนี้แล้วในสัปดาห์เดียวกัน
    PREV: 150,     // อยู่จุดเดิมกับวันก่อนหน้า (ติดกัน)
    GROUP: 15,     // ต่อครั้งที่อยู่จุดกลุ่มเดียวกันในสัปดาห์นี้ (เช่น ประตู 1 → ประตู 2)
    NOISE: 6,      // สุ่มเล็กน้อย กันไม่ให้ผลออกมาเหมือนเดิมทุกครั้ง
    BAL: 40,       // ช่องเสริมลำดับถัดไปของจุดเดียวกัน (ให้สายเฉื่อย 2 จุดได้คนพอ ๆ กัน)
    KEEP: 100000,  // โหมดปรับแก้: โบนัสให้คนอยู่ที่เดิม
    BIG: 1e7       // ลงโทษกรณีจัดพิธีกร/เชิญธงไม่ได้
  };

  /* ───────── วันที่ ───────── */
  const pad = n => String(n).padStart(2, '0');
  const keyOf = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  function parseKey(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }
  function addDays(date, n) { const x = new Date(date); x.setDate(x.getDate() + n); return x; }
  // วันจันทร์ของสัปดาห์ที่จะจัด: ถ้าเป็นเสาร์/อาทิตย์ → จันทร์ถัดไป
  function mondayOf(date) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const wd = d.getDay();
    d.setDate(d.getDate() + (wd === 0 ? 1 : wd === 6 ? 2 : 1 - wd));
    return d;
  }
  const weeksBetween = (a, b) => Math.round((parseKey(b) - parseKey(a)) / (7 * 864e5));
  const clone = o => JSON.parse(JSON.stringify(o));

  /* ───────── ข้อมูลสัปดาห์ ───────── */
  function emptyWeek() {
    return {
      exec: null,
      dayOff: [false, false, false, false, false],
      locked: [false, false, false, false, false],
      leave: {},     // { memberId: [bool x5] }
      leaveNote: {}, // { memberId: { dayIndex: 'ลาป่วย' } } เหตุผลการลา (ไม่บังคับ)
      uniform: {},   // { memberId: { dayIndex: 'student'|'pe'|'color' } } เก็บเฉพาะที่ต่างจากค่าปกติ
      plan: null,    // [dayPlan|null x5]
      names: {}      // ชื่อสำรองไว้แสดง ถ้าสมาชิกถูกลบภายหลัง
    };
  }
  function normalizeWeek(w) {
    const e = emptyWeek();
    for (const k of Object.keys(e)) if (w[k] === undefined) w[k] = e[k];
    if (w.plan) {
      w.plan = Array.from({ length: DAY_COUNT }, (_, d) => {
        const p = w.plan[d];
        return p ? { assign: p.assign || {}, standby: p.standby || [], notes: p.notes || [] } : null;
      });
    }
    return w;
  }

  /* ───────── ตัวช่วยเรื่องคน ───────── */
  const isLeave = (week, id, d) => !!(week.leave[id] && week.leave[id][d]);
  const leaveNote = (week, id, d) => (week.leaveNote && week.leaveNote[id] && week.leaveNote[id][d]) || '';
  function defaultUniform(state, m, d) {
    const days = state.classes[m.cls];
    return days && days.indexOf(d) >= 0 ? 'pe' : 'student';
  }
  function uniformOf(state, week, m, d) {
    const o = week.uniform[m.id];
    return (o && o[d]) || defaultUniform(state, m, d);
  }
  const availableOn = (state, week, d) => state.members.filter(m => !isLeave(week, m.id, d));

  /* ───────── ทีมประจำจุด (เวรวนเป็นคู่) ─────────
     station.pairs = [[idA, idB], ...] → จุดนี้ใช้เฉพาะคนในรายการ และคนในรายการไม่ไปจุดอื่น */
  function pairsOf(state, st) {
    if (!st || !Array.isArray(st.pairs)) return [];
    const ok = new Set(state.members.map(m => m.id));
    return st.pairs.map(p => (p || []).filter(id => ok.has(id))).filter(p => p.length);
  }
  const rotationStations = state => enabledStations(state).filter(s => pairsOf(state, s).length);
  // { memberId: stationId } ของคนที่อยู่ทีมประจำจุด
  function rosterOf(state) {
    const r = {};
    rotationStations(state).forEach(s => pairsOf(state, s).forEach(p => p.forEach(id => { if (!r[id]) r[id] = s.id; })));
    return r;
  }
  // สมาชิกหลัก (ไม่นับทีมประจำจุด) ที่มาในวันนั้น
  function mainAvailableOn(state, week, d) {
    const r = rosterOf(state);
    return availableOn(state, week, d).filter(m => !r[m.id]);
  }
  // วันที่ "ทุกคนที่มา" ใส่เสื้อกีฬาสี → อนุญาตให้คนใส่กีฬาสีเป็นพิธีกร/เชิญธงได้
  function dayIsAllColor(state, week, d) {
    const a = mainAvailableOn(state, week, d);
    return a.length > 0 && a.every(m => uniformOf(state, week, m, d) === 'color');
  }

  const enabledStations = state => state.stations.filter(s => s.enabled !== false);
  const stationById = (state, id) => state.stations.find(s => s.id === id);

  /* ───────── ตัวช่วยเรื่องแผน ───────── */
  function forEachActiveDay(week, fn) {
    if (!week.plan) return;
    for (let d = 0; d < DAY_COUNT; d++) {
      if (week.dayOff[d]) continue;
      const p = week.plan[d];
      if (p) fn(d, p);
    }
  }
  function forEachPos(plan, fn) {
    for (const sid in plan.assign) for (const pid of plan.assign[sid]) fn(pid, sid);
    for (const pid of plan.standby || []) fn(pid, 'standby');
  }
  function posMap(plan) { const o = {}; if (plan) forEachPos(plan, (pid, sid) => { o[pid] = sid; }); return o; }
  function positionOf(plan, pid) {
    for (const sid in plan.assign) if (plan.assign[sid].includes(pid)) return sid;
    return plan.standby.includes(pid) ? 'standby' : null;
  }
  function listOf(plan, sid) {
    if (sid === 'standby') return plan.standby;
    if (!plan.assign[sid]) plan.assign[sid] = [];
    return plan.assign[sid];
  }
  function removeEverywhere(plan, pid) {
    for (const sid in plan.assign) plan.assign[sid] = plan.assign[sid].filter(x => x !== pid);
    plan.standby = plan.standby.filter(x => x !== pid);
  }
  // แก้มือ: เอา newPid มาแทน oldPid ที่จุด sid — ถ้า newPid อยู่จุดอื่น จะสลับที่กัน
  function replaceInPlan(plan, sid, oldPid, newPid) {
    const listA = listOf(plan, sid);
    const ia = listA.indexOf(oldPid);
    if (ia < 0) return;
    const posB = positionOf(plan, newPid);
    if (posB) {
      const listB = listOf(plan, posB);
      listB[listB.indexOf(newPid)] = oldPid;
      listA[ia] = newPid;
    } else {
      listA[ia] = newPid;
      plan.standby.push(oldPid);
    }
  }
  // แก้มือ: ย้าย pid ไปจุด sid (ที่เดิมจะว่างลง)
  function moveInPlan(plan, pid, sid) {
    removeEverywhere(plan, pid);
    listOf(plan, sid).push(pid);
  }
  function lastActivePlan(week) {
    let last = null;
    forEachActiveDay(week, (d, p) => { last = p; });
    return last;
  }

  /* ───────── เวรบริหาร: แนะนำคนถัดไปตามลำดับวน ───────── */
  function suggestExec(state, key) {
    const execs = state.members.filter(m => m.role === 'exec');
    if (!execs.length) return null;
    const prevKeys = Object.keys(state.weeks).filter(k => k < key && state.weeks[k].exec).sort();
    if (!prevKeys.length) return execs[0].id;
    const last = state.weeks[prevKeys[prevKeys.length - 1]].exec;
    const i = execs.findIndex(m => m.id === last);
    return execs[(i + 1) % execs.length].id;
  }

  /* ───────── Hungarian algorithm (หาการจับคู่ที่ต้นทุนรวมต่ำสุด) ─────────
     a: เมทริกซ์ n×m (n ≤ m) → คืนค่า array ว่าแถว i ได้คอลัมน์ไหน */
  function hungarian(a) {
    const n = a.length;
    if (!n) return [];
    const m = a[0].length;
    const u = new Array(n + 1).fill(0), v = new Array(m + 1).fill(0);
    const p = new Array(m + 1).fill(0), way = new Array(m + 1).fill(0);
    for (let i = 1; i <= n; i++) {
      p[0] = i;
      let j0 = 0;
      const minv = new Array(m + 1).fill(Infinity);
      const used = new Array(m + 1).fill(false);
      do {
        used[j0] = true;
        const i0 = p[j0];
        let delta = Infinity, j1 = -1;
        for (let j = 1; j <= m; j++) {
          if (used[j]) continue;
          const cur = a[i0 - 1][j - 1] - u[i0] - v[j];
          if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
          if (minv[j] < delta) { delta = minv[j]; j1 = j; }
        }
        for (let j = 0; j <= m; j++) {
          if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
        }
        j0 = j1;
      } while (p[j0] !== 0);
      do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
    }
    const res = new Array(n).fill(-1);
    for (let j = 1; j <= m; j++) if (p[j]) res[p[j] - 1] = j - 1;
    return res;
  }

  /* ───────── จำนวนคนต่อจุด ─────────
     รอบ 1: ให้ทุกจุดได้ "ขั้นต่ำ" (เรียงตามลำดับความสำคัญ)
     รอบ 2: เติมจนถึง "ปกติ"
     รอบ 3: คนที่เหลือ เติมจุดที่รับเพิ่มได้ (เช่น สายเฉื่อย ถึง 6) แบบเฉลี่ยกัน */
  function allocateCounts(stations, n, baseOnly) {
    const c = {};
    stations.forEach(s => { c[s.id] = 0; });
    let left = n;
    // เรียงตามความสำคัญ (priority น้อย = สำคัญกว่า) ถ้าเท่ากันใช้ลำดับในรายการ
    const byPriority = stations.map((s, i) => ({ s, i }))
      .sort((a, b) => ((+a.s.priority || 99) - (+b.s.priority || 99)) || a.i - b.i)
      .map(x => x.s);
    for (const phase of ['min', 'ideal']) {
      for (const s of byPriority) {
        const add = Math.min(left, Math.max(0, (+s[phase] || 0) - c[s.id]));
        c[s.id] += add; left -= add;
      }
    }
    while (left > 0 && !baseOnly) {
      let best = null, br = Infinity;
      for (const s of stations) {
        if (c[s.id] >= (+s.max || 0)) continue;
        const r = c[s.id] / s.max;
        if (r < br) { br = r; best = s; }
      }
      if (!best) break;
      c[best.id]++; left--;
    }
    return c;
  }

  /* ───────── คะแนนความซ้ำ ───────── */
  function buildHistory(state, key) {
    const h = {};
    const keys = Object.keys(state.weeks)
      .filter(k => k < key && state.weeks[k].plan)
      .sort().reverse()
      .slice(0, state.settings.historyWeeks || 8);
    for (const k of keys) {
      const w = Math.pow(W.DECAY, Math.max(1, weeksBetween(k, key)) - 1);
      forEachActiveDay(state.weeks[k], (d, plan) => {
        forEachPos(plan, (pid, sid) => { h[pid + '|' + sid] = (h[pid + '|' + sid] || 0) + w; });
      });
    }
    return h;
  }
  function makeCtx(state, hist, rng) {
    const groups = {};
    state.stations.forEach(s => { if (s.group) groups[s.id] = s.group; });
    return { hist, groups, rng, weekCount: {}, weekGroup: {}, prev: null, noise: {}, keepPos: null, rotLast: {}, dayNum: 0 };
  }
  // เลขวัน (นับต่อเนื่องข้ามสัปดาห์) ใช้เทียบว่าใครอยู่ล่าสุดเมื่อไร
  const dayNumOf = (key, d) => Math.round(parseKey(key) / 864e5) + d;
  // วันล่าสุดที่แต่ละคนอยู่จุดทีมประจำ (จากทุกสัปดาห์ก่อนหน้า ไม่จำกัดจำนวนสัปดาห์)
  function buildRotationLast(state, key) {
    const last = {};
    const rot = rotationStations(state).map(s => s.id);
    if (!rot.length) return last;
    Object.keys(state.weeks).filter(k => k < key && state.weeks[k].plan).forEach(k => {
      forEachActiveDay(state.weeks[k], (d, plan) => markRotation(last, rot, plan, dayNumOf(k, d)));
    });
    return last;
  }
  function markRotation(last, rot, plan, num) {
    rot.forEach(sid => (plan.assign[sid] || []).forEach(pid => {
      const k = sid + '|' + pid;
      if (!(last[k] >= num)) last[k] = num;
    }));
  }
  // เลือกคนสำหรับจุดทีมประจำ 1 วัน
  //   1) คู่ที่มาครบทั้งคู่ และ "ไม่ได้อยู่นานที่สุด" (เท่ากัน → ตามลำดับในรายการ)
  //   2) ถ้ายังไม่ครบจำนวน เติมจากคนในทีมที่มา (ไม่ได้อยู่นานที่สุดก่อน)
  function pickRotation(state, week, d, ctx, st) {
    const pairs = pairsOf(state, st);
    const lastOf = id => { const v = ctx.rotLast[st.id + '|' + id]; return v === undefined ? -Infinity : v; };
    const here = id => !isLeave(week, id, d);
    const want = Math.max(1, +st.ideal || 2);
    const full = pairs.map((p, i) => ({ p, i, last: Math.max(...p.map(lastOf)) }))
      .filter(x => x.p.every(here))
      .sort((a, b) => (a.last - b.last) || a.i - b.i);
    const chosen = full.length ? full[0].p.slice(0, Math.max(want, +st.max || want)) : [];
    const order = [];
    pairs.forEach(p => p.forEach(id => order.push(id)));
    const singles = order.filter(id => here(id) && !chosen.includes(id))
      .sort((a, b) => (lastOf(a) - lastOf(b)) || order.indexOf(a) - order.indexOf(b));
    while (chosen.length < want && singles.length) chosen.push(singles.shift());
    return { ids: chosen, fullPair: full.length ? full[0].i : -1 };
  }
  function absorb(ctx, plan) {
    const prev = {};
    forEachPos(plan, (pid, sid) => {
      const k = pid + '|' + sid;
      ctx.weekCount[k] = (ctx.weekCount[k] || 0) + 1;
      const g = ctx.groups[sid];
      if (g) ctx.weekGroup[pid + '|' + g] = (ctx.weekGroup[pid + '|' + g] || 0) + 1;
      prev[pid] = sid;
    });
    ctx.prev = prev;
  }
  function baseCost(ctx, pid, sid) {
    const k = pid + '|' + sid;
    let c = (ctx.hist[k] || 0) * W.HIST + (ctx.weekCount[k] || 0) * W.WEEK;
    if (ctx.prev && ctx.prev[pid] === sid) c += W.PREV;
    const g = ctx.groups[sid];
    if (g) c += (ctx.weekGroup[pid + '|' + g] || 0) * W.GROUP;
    if (ctx.noise[k] === undefined) ctx.noise[k] = ctx.rng() * W.NOISE;
    c += ctx.noise[k];
    if (ctx.keepPos && ctx.keepPos[pid] === sid) c -= W.KEEP;
    return c;
  }

  function bestFlagPair(state, week, d, ctx, cands, sid) {
    const men = cands.filter(m => m.gender === 'M');
    const women = cands.filter(m => m.gender === 'F');
    let best = null;
    for (const a of men) {
      for (const b of women) {
        if (uniformOf(state, week, a, d) !== uniformOf(state, week, b, d)) continue;
        const c = baseCost(ctx, a.id, sid) + baseCost(ctx, b.id, sid);
        if (!best || c < best.cost) best = { pair: [a, b], cost: c };
      }
    }
    return best;
  }

  /* ───────── จัดเวร 1 วัน ───────── */
  function planDay(state, week, d, ctx, keepPlan) {
    ctx.noise = {};
    ctx.keepPos = keepPlan ? posMap(keepPlan) : null;
    const sts = enabledStations(state);
    const plan = { assign: {}, standby: [], notes: [] };
    sts.forEach(s => { plan.assign[s.id] = []; });
    const avail = mainAvailableOn(state, week, d);   // ทีมประจำจุดไม่ไปจุดอื่น
    const used = new Set();

    // 0) ทีมประจำจุด (วนเป็นคู่)
    for (const st of rotationStations(state)) {
      const r = pickRotation(state, week, d, ctx, st);
      plan.assign[st.id] = r.ids;
      if (r.fullPair < 0 && r.ids.length) plan.notes.push(`${st.name}: ไม่มีคู่ที่มาครบ → ใช้ ${r.ids.map(id => (state.members.find(m => m.id === id) || {}).name).join(', ')}`);
      if (r.ids.length < (+st.min || 0)) plan.notes.push(`${st.name}: คนในทีมมาไม่พอ (${r.ids.length}/${st.min})`);
    }

    // 1) เวรบริหาร
    const execSt = sts.find(s => s.type === 'exec');
    if (execSt) {
      const primary = state.members.find(m => m.id === week.exec && m.role === 'exec');
      let chosen = null;
      if (primary && !isLeave(week, primary.id, d)) chosen = primary;
      else {
        const cands = avail.filter(m => m.role === 'exec')
          .sort((a, b) => baseCost(ctx, a.id, execSt.id) - baseCost(ctx, b.id, execSt.id));
        chosen = cands[0] || null;
        if (primary) plan.notes.push(chosen ? `${primary.name} ลา → ใช้ ${chosen.name} อยู่${execSt.name}แทน` : `${primary.name} ลา และไม่มีฝ่ายบริหารคนอื่นว่าง`);
        else plan.notes.push(chosen ? `ยังไม่ได้เลือก${execSt.name}ประจำสัปดาห์ → ใช้ ${chosen.name} ไปก่อน` : `ไม่มีฝ่ายบริหารว่างสำหรับ${execSt.name}`);
      }
      if (chosen) { plan.assign[execSt.id].push(chosen.id); used.add(chosen.id); }
    }

    // คนที่เหลือสำหรับเวรอื่น
    const pool = [];
    for (const m of avail) {
      if (used.has(m.id)) continue;
      if (m.role === 'exec' && !state.settings.execJoinNormal) { plan.standby.push(m.id); used.add(m.id); continue; }
      pool.push(m);
    }

    // 2) พิธีกร + เชิญธง (เลือกพร้อมกัน)
    const allColor = dayIsAllColor(state, week, d);
    const okSpecial = m => allColor || uniformOf(state, week, m, d) !== 'color';
    if (allColor) plan.notes.push('วันนี้ทุกคนใส่เสื้อกีฬาสี → ให้คนใส่กีฬาสีเป็นพิธีกร/เชิญธงได้');
    const mcSt = sts.find(s => s.type === 'mc');
    const flagSt = sts.find(s => s.type === 'flag');
    let mcOpts = [null];
    if (mcSt) {
      const A = pool.filter(m => m.mc === 'A' && okSpecial(m));
      const B = pool.filter(m => m.mc === 'B' && okSpecial(m));
      const o = [];
      A.forEach(a => B.forEach(b => o.push([a, b])));
      if (o.length) mcOpts = o;
    }
    const flagPool = pool.filter(okSpecial);
    let best = null;
    for (const mc of mcOpts) {
      let cost = 0;
      if (mcSt) cost += mc ? baseCost(ctx, mc[0].id, mcSt.id) + baseCost(ctx, mc[1].id, mcSt.id) : W.BIG;
      let flag = null;
      if (flagSt) {
        const taken = new Set(mc ? mc.map(m => m.id) : []);
        const f = bestFlagPair(state, week, d, ctx, flagPool.filter(m => !taken.has(m.id)), flagSt.id);
        flag = f ? f.pair : null;
        cost += f ? f.cost : W.BIG;
      }
      if (!best || cost < best.cost) best = { mc, flag, cost };
    }
    if (mcSt) {
      if (best.mc) best.mc.forEach(m => { plan.assign[mcSt.id].push(m.id); used.add(m.id); });
      else {
        const nA = pool.filter(m => m.mc === 'A' && okSpecial(m)).length;
        const nB = pool.filter(m => m.mc === 'B' && okSpecial(m)).length;
        plan.notes.push(`จัด${mcSt.name}ไม่ได้: กลุ่มหลักว่าง ${nA} คน, กลุ่มคู่ว่าง ${nB} คน` + (allColor ? '' : ' (ไม่นับคนใส่เสื้อกีฬาสี)'));
      }
    }
    if (flagSt) {
      if (best.flag) best.flag.forEach(m => { plan.assign[flagSt.id].push(m.id); used.add(m.id); });
      else plan.notes.push(`จัด${flagSt.name}ไม่ได้: ไม่มีคู่ชาย–หญิงที่ใส่ชุดเดียวกันว่าง` + (allColor ? '' : ' (ไม่นับคนใส่เสื้อกีฬาสี)'));
    }

    // 3) จุดทั่วไป
    //    ช่องบังคับ = ขั้นต่ำ + ปกติ (จำนวนตายตัว)
    //    ช่องเสริม  = ที่ว่างเกิน "ปกติ" (เช่น สายเฉื่อยคนที่ 2–6) ให้ Hungarian เลือกเองว่าจะใช้ช่องไหน
    //                ช่องเสริมลำดับที่ k ของจุดเดียวกันมีค่า k×BAL เพื่อให้กระจายเท่า ๆ กัน
    const rotIds = new Set(rotationStations(state).map(s => s.id));
    const normals = sts.filter(s => s.type === 'normal' && !rotIds.has(s.id));
    const rest = pool.filter(m => !used.has(m.id));
    const counts = allocateCounts(normals, rest.length, true);
    const slots = [];   // { sid, extra }
    normals.forEach(s => { for (let i = 0; i < counts[s.id]; i++) slots.push({ sid: s.id, extra: 0 }); });
    const nExtra = rest.length - slots.length;
    const optional = [];
    normals.forEach(s => { for (let k = 0; k < (+s.max || 0) - counts[s.id]; k++) optional.push({ sid: s.id, extra: k * W.BAL }); });
    const dummies = Math.max(0, optional.length - nExtra);
    slots.push(...optional);
    while (slots.length < rest.length + dummies) slots.push({ sid: 'standby', extra: 0 });
    if (rest.length) {
      const INF = 1e12;
      const cost = rest.map(m => slots.map(sl => baseCost(ctx, m.id, sl.sid) + sl.extra));
      // แถวหลอก = ช่องเสริมที่ไม่มีคนใช้ (รับได้เฉพาะช่องเสริม)
      for (let i = 0; i < dummies; i++) cost.push(slots.map(sl => optional.includes(sl) ? 0 : INF));
      const asg = hungarian(cost);
      rest.forEach((m, i) => {
        const sid = slots[asg[i]].sid;
        if (sid === 'standby') plan.standby.push(m.id); else plan.assign[sid].push(m.id);
      });
    }
    const short = normals.filter(s => counts[s.id] < s.ideal);
    if (short.length) plan.notes.push('คนไม่พอ: ' + short.map(s => `${s.name} ${counts[s.id]}/${s.ideal}`).join(', '));
    return plan;
  }

  /* ───────── จัดเวรทั้งสัปดาห์ ─────────
     mode 'fresh'  = จัดใหม่ทั้งหมด (ยกเว้นวันที่ล็อก)
     mode 'repair' = คงของเดิมไว้ให้มากที่สุด แก้เฉพาะส่วนที่ผิดเงื่อนไข */
  function planWeek(state, key, mode, rng) {
    const week = state.weeks[key];
    const old = week.plan ? clone(week.plan) : null;
    const ctx = makeCtx(state, buildHistory(state, key), rng || Math.random);
    ctx.rotLast = buildRotationLast(state, key);
    const rot = rotationStations(state).map(s => s.id);
    const prevWeek = state.weeks[keyOf(addDays(parseKey(key), -7))];
    if (prevWeek) { const lp = lastActivePlan(prevWeek); if (lp) ctx.prev = posMap(lp); }
    const plan = [];
    for (let d = 0; d < DAY_COUNT; d++) {
      if (week.dayOff[d]) { plan.push(null); continue; }
      let p;
      if (week.locked[d] && old && old[d]) p = old[d];
      else p = planDay(state, week, d, ctx, mode === 'repair' && old ? old[d] : null);
      plan.push(p);
      absorb(ctx, p);
      markRotation(ctx.rotLast, rot, p, dayNumOf(key, d));
    }
    week.plan = plan;
    state.members.forEach(m => { week.names[m.id] = m.name; });
    return old ? diffPlans(old, plan) : null;
  }

  function diffPlans(oldP, newP) {
    const out = [];
    for (let d = 0; d < DAY_COUNT; d++) {
      const a = oldP[d], b = newP[d];
      if (!a && !b) continue;
      if (!a) { out.push({ d, type: 'new', list: [] }); continue; }
      if (!b) { out.push({ d, type: 'removed', list: [] }); continue; }
      const pa = posMap(a), pb = posMap(b);
      const list = [];
      new Set([...Object.keys(pa), ...Object.keys(pb)]).forEach(id => {
        if (pa[id] !== pb[id]) list.push({ id, from: pa[id] || null, to: pb[id] || null });
      });
      if (list.length) out.push({ d, type: 'changed', list });
    }
    return out;
  }

  /* ───────── ตรวจตารางกับเงื่อนไข ─────────
     คืนค่า [{lv:'error'|'warn', msg, sid}] */
  function validateDay(state, week, d, plan) {
    const out = [];
    const E = (msg, sid) => out.push({ lv: 'error', msg, sid });
    const Wn = (msg, sid) => out.push({ lv: 'warn', msg, sid });
    if (!plan) { E('ยังไม่ได้จัดเวรวันนี้'); return out; }
    const mm = {};
    state.members.forEach(m => { mm[m.id] = m; });
    const seen = {};
    const allColor = dayIsAllColor(state, week, d);
    const check = (pid, label, sid) => {
      const m = mm[pid];
      if (!m) { E(`มีรายชื่อที่ถูกลบออกจากระบบแล้วอยู่ที่ ${label}`, sid); return null; }
      if (isLeave(week, pid, d)) E(`${m.name} ลา แต่ยังถูกจัดไว้ที่ ${label}`, sid);
      if (seen[pid]) E(`${m.name} ถูกจัดซ้ำ 2 ที่ (${seen[pid]} และ ${label})`, sid);
      seen[pid] = label;
      return m;
    };
    const colorCheck = (ms, s) => {
      if (allColor) return;
      ms.forEach(m => {
        if (uniformOf(state, week, m, d) === 'color') E(`${m.name} ใส่เสื้อกีฬาสี ไม่ควรอยู่${s.name} (ยกเว้นวันที่ทุกคนใส่กีฬาสี)`, s.id);
      });
    };
    let shortIdeal = false;
    const roster = rosterOf(state);
    const rotIds = new Set(rotationStations(state).map(s => s.id));
    for (const s of enabledStations(state)) {
      const ms = (plan.assign[s.id] || []).map(id => check(id, s.name, s.id)).filter(Boolean);
      const valid = ms.filter(m => !isLeave(week, m.id, d));
      const n = valid.length;
      if (rotIds.has(s.id)) {
        valid.forEach(m => { if (roster[m.id] !== s.id) E(`${m.name} ไม่ได้อยู่ทีมประจำ${s.name}`, s.id); });
      } else {
        valid.forEach(m => {
          if (roster[m.id]) { const rs = stationById(state, roster[m.id]); E(`${m.name} อยู่ทีมประจำ${rs ? rs.name : ''} ไม่ควรอยู่${s.name}`, s.id); }
        });
      }
      if (s.type === 'exec') {
        if (n < 1) E(`ไม่มีคนอยู่${s.name}`, s.id);
        if (n > 1) Wn(`${s.name}มีมากกว่า 1 คน`, s.id);
        valid.forEach(m => { if (m.role !== 'exec') E(`${m.name} ไม่ใช่ฝ่ายบริหาร แต่อยู่${s.name}`, s.id); });
      } else if (s.type === 'mc') {
        if (n < 2) E(`${s.name}ไม่ครบ 2 คน (มี ${n})`, s.id);
        else {
          const nA = valid.filter(m => m.mc === 'A').length, nB = valid.filter(m => m.mc === 'B').length;
          if (!(nA >= 1 && nB >= 1)) E(`คู่${s.name}ไม่ตรงรูปแบบ (ต้องเป็นกลุ่มหลัก 1 + กลุ่มคู่ 1)`, s.id);
          if (n > 2) Wn(`${s.name}มีมากกว่า 2 คน`, s.id);
        }
        colorCheck(valid, s);
      } else if (s.type === 'flag') {
        if (n < 2) E(`${s.name}ไม่ครบ 2 คน (มี ${n})`, s.id);
        else if (n === 2) {
          const [a, b] = valid;
          if (a.gender === b.gender) E(`${s.name}ต้องเป็นชาย–หญิง`, s.id);
          if (uniformOf(state, week, a, d) !== uniformOf(state, week, b, d)) E(`${s.name}ต้องใส่ชุดเดียวกัน`, s.id);
        } else Wn(`${s.name}มีมากกว่า 2 คน`, s.id);
        colorCheck(valid, s);
      } else {
        if (n < s.min) E(`${s.name} มี ${n} คน (ต้องมีอย่างน้อย ${s.min})`, s.id);
        else if (n < s.ideal) { Wn(`${s.name} มี ${n} คน (ปกติ ${s.ideal})`, s.id); if (!rotIds.has(s.id)) shortIdeal = true; }
        if (n > s.max) Wn(`${s.name} มี ${n} คน เกินสูงสุด ${s.max}`, s.id);
      }
    }
    const standbyValid = (plan.standby || []).map(id => check(id, 'สำรอง', 'standby')).filter(m => m && !isLeave(week, m.id, d) && !roster[m.id]);
    if (shortIdeal && standbyValid.length && state.settings.execJoinNormal) {
      Wn(`มีคนสำรองว่าง (${standbyValid.map(m => m.name).join(', ')}) แต่บางจุดยังขาดคน`, 'standby');
    }
    for (const sid in plan.assign) {
      if (!plan.assign[sid].length || enabledStations(state).some(s => s.id === sid)) continue;
      const st = stationById(state, sid);
      Wn(`มีคนอยู่ในจุดที่ถูกปิด/ลบไปแล้ว${st ? ' (' + st.name + ')' : ''}`);
    }
    const missing = mainAvailableOn(state, week, d).filter(m => !seen[m.id]);
    if (missing.length) Wn(`ยังไม่ถูกลงตาราง: ${missing.map(m => m.name).join(', ')}`);
    return out;
  }

  const api = {
    DAY_COUNT, W,
    keyOf, parseKey, addDays, mondayOf, weeksBetween, clone,
    emptyWeek, normalizeWeek,
    isLeave, leaveNote, defaultUniform, uniformOf, availableOn, dayIsAllColor,
    pairsOf, rotationStations, rosterOf, mainAvailableOn, dayNumOf,
    enabledStations, stationById,
    forEachActiveDay, forEachPos, posMap, positionOf, removeEverywhere, replaceInPlan, moveInPlan,
    suggestExec, hungarian, allocateCounts, planDay, planWeek, diffPlans, validateDay
  };
  root.Scheduler = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
