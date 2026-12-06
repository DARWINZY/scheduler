/* ─────────────────────────────────────────────
   scheduler/sheet.js — ตารางสำหรับแคป/ส่งกลุ่ม
   สร้าง "แบบตาราง" ครั้งเดียว แล้วใช้วาดเป็น HTML, รูป PNG และ CSV ให้หน้าตาตรงกัน

   รูปแบบ (ตามตารางที่สภาใช้อยู่):
     แถว 1 : จำนวนคนที่มาแต่ละวัน
     แถว 2 : ช่วงวันที่ (ม่วง) + ชื่อวัน (สีประจำวัน)
     จุดที่ตั้ง "แยกแถว ม." : แถว ม.1–ม.6
     จุดอื่น              : 1 แถว ชื่อคั่นด้วย , (พิธีกร/เชิญธง คั่นด้วย -)
     เวรบริหาร            : แถวสีแดง
     ท้ายตาราง            : คนลาพร้อมเหตุผล
   ───────────────────────────────────────────── */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const S = isNode ? require('./algorithm.js') : root.Scheduler;

  const DAY_NAMES = ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัส', 'ศุกร์'];
  const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  const THEMES = {
    light: {
      label: 'สว่าง',
      bg: '#ffffff', border: '#a6a6a6', text: '#000000', blank: '#ffffff',
      title: '#b4a7d6', titleText: '#000000', execLabel: '#e06666', execCell: '#ea9999', off: '#d9d9d9', offText: '#666666',
      dayHead: ['#ffe599', '#d5a6bd', '#b6d7a8', '#f6b26b', '#8eaef0'],
      dayBody: ['#fff2cc', '#ead1dc', '#d9ead3', '#f9cb9c', '#a4c2f4']
    },
    dark: {
      label: 'มืด',
      bg: '#000000', border: '#5a5a5a', text: '#ffffff', blank: '#000000',
      title: '#3e3170', titleText: '#ffffff', execLabel: '#6e2222', execCell: '#5c1d1d', off: '#262626', offText: '#9a9a9a',
      dayHead: ['#4d4415', '#4b2739', '#2e4726', '#6e4116', '#1f3772'],
      dayBody: ['#3a3311', '#3a1e2c', '#22361c', '#573311', '#172a59']
    }
  };

  function weekTitle(key) {
    const a = S.parseKey(key), b = S.addDays(a, 4);
    return `${a.getDate()}-${b.getDate()} ${MONTHS_EN[b.getMonth()]}`;
  }

  function buildSheet(state, week, key, themeName) {
    const theme = THEMES[themeName] || THEMES.light;
    const mem = {};
    state.members.forEach(m => { mem[m.id] = m; });
    const name = id => (mem[id] ? mem[id].name : (week.names && week.names[id]) || '?');
    const cells = [];
    const add = c => cells.push(Object.assign({ rs: 1, cs: 1, fill: theme.blank, color: theme.text, bold: false, text: '' }, c));
    const off = d => !!week.dayOff[d];
    const plan = d => (!off(d) && week.plan && week.plan[d]) || null;
    const bodyFill = d => off(d) ? theme.off : theme.dayBody[d];
    const idsAt = (d, sid) => { const p = plan(d); return p ? (p.assign[sid] || []) : []; };

    // แถว 0: จำนวนคน
    add({ r: 0, c: 0, cs: 2 });
    for (let d = 0; d < 5; d++) {
      add({ r: 0, c: 2 + d, text: off(d) ? 'ไม่มีเวร' : `${S.mainAvailableOn(state, week, d).length} คน`, bold: true, color: off(d) ? theme.offText : theme.text });
    }
    // แถว 1: วันที่ + ชื่อวัน
    add({ r: 1, c: 0, cs: 2, text: weekTitle(key), fill: theme.title, color: theme.titleText, bold: true });
    for (let d = 0; d < 5; d++) add({ r: 1, c: 2 + d, text: DAY_NAMES[d], fill: off(d) ? theme.off : theme.dayHead[d], bold: true });

    let r = 2;
    for (const s of S.enabledStations(state)) {
      if (s.lanes && s.type === 'normal') {
        const n = Math.max(1, +s.max || 1);
        add({ r, c: 0, rs: n, text: s.name, valign: 'top' });
        for (let k = 0; k < n; k++) {
          add({ r: r + k, c: 1, text: 'ม.' + (k + 1) });
          for (let d = 0; d < 5; d++) {
            const ids = idsAt(d, s.id);
            // ถ้าแก้มือจนเกินจำนวนแถว ให้รวมคนที่เกินไว้แถวสุดท้าย
            const part = k < n - 1 ? ids.slice(k, k + 1) : ids.slice(k);
            add({ r: r + k, c: 2 + d, text: part.map(name).join(','), fill: bodyFill(d) });
          }
        }
        r += n;
      } else {
        const isExec = s.type === 'exec';
        const sep = (s.type === 'mc' || s.type === 'flag') ? '-' : ',';
        add({ r, c: 0, cs: 2, text: s.name, fill: isExec ? theme.execLabel : theme.blank, bold: isExec });
        for (let d = 0; d < 5; d++) {
          add({ r, c: 2 + d, text: idsAt(d, s.id).map(name).join(sep), fill: isExec && !off(d) ? theme.execCell : bodyFill(d), bold: isExec });
        }
        r++;
      }
    }

    // ท้ายตาราง: คนลา (+ เหตุผล) และคนสำรอง
    const foot = [0, 1, 2, 3, 4].map(d => {
      if (off(d)) return [];
      const lines = state.members.filter(m => S.isLeave(week, m.id, d)).map(m => `${m.name} ${S.leaveNote(week, m.id, d) || 'ลา'}`);
      const p = plan(d);
      if (p) p.standby.forEach(id => lines.push(`${name(id)} สำรอง`));
      return lines;
    });
    const nFoot = Math.max(0, ...foot.map(f => f.length));
    for (let i = 0; i < nFoot; i++) {
      add({ r, c: 0, cs: 2 });
      for (let d = 0; d < 5; d++) add({ r, c: 2 + d, text: foot[d][i] || '' });
      r++;
    }

    return { cells, nRows: r, nCols: 7, colW: [178, 46, 132, 132, 132, 132, 132], rowH: 28, theme };
  }

  // ตารางเป็น array 2 มิติ (ช่องที่ถูกรวมเก็บข้อความไว้ช่องซ้ายบน)
  function toMatrix(sheet) {
    const m = Array.from({ length: sheet.nRows }, () => new Array(sheet.nCols).fill(''));
    sheet.cells.forEach(c => { m[c.r][c.c] = c.text; });
    return m;
  }

  function toCsv(sheet) {
    const q = v => '"' + String(v).replace(/"/g, '""') + '"';
    return '﻿' + toMatrix(sheet).map(row => row.map(q).join(',')).join('\r\n');
  }

  const api = { THEMES, DAY_NAMES, weekTitle, buildSheet, toMatrix, toCsv };
  root.SchedulerSheet = api;
  if (isNode) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
