// src/components/shivir/ShivirReportsTab.jsx
import { useState, useMemo } from 'react';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { FileSpreadsheet, FileText, Download, BarChart3 } from 'lucide-react';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Select } from '../ui/Input';
import { Badge } from '../ui/Badge';
import { useToast } from '../../contexts/ToastContext';

const PDF_SCOPE_OPTIONS = [
  { value: 'all', label: 'Full Detailed (Stats + Time Graph + Present + Absent)' },
  { value: 'present', label: 'Present Only (Stats + Time Graph + Check-in Times)' },
  { value: 'absent', label: 'Absent Only (Stats + Follow-up List)' },
  { value: 'master', label: 'Complete Roster List (All Present & Absent)' },
];

function formatTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function buildTimeBuckets(records, bucketMins = 15) {
  const counts = new Map();
  for (const r of records) {
    if (!r?.clientTimestamp) continue;
    const d = new Date(r.clientTimestamp);
    if (Number.isNaN(d.getTime())) continue;
    const totalM = d.getHours() * 60 + d.getMinutes();
    const bucketStart = Math.floor(totalM / bucketMins) * bucketMins;
    counts.set(bucketStart, (counts.get(bucketStart) || 0) + 1);
  }
  if (!counts.size) return [];
  const keys = Array.from(counts.keys()).sort((a, b) => a - b);
  return keys.map((m) => {
    const hh = String(Math.floor(m / 60)).padStart(2, '0');
    const mm = String(m % 60).padStart(2, '0');
    return { label: `${hh}:${mm}`, count: counts.get(m) || 0 };
  });
}

function hasNonLatin(str) {
  return /[^\x00-\xFF]/.test(String(str || ''));
}

function renderUnicodePng(text, { fontSizePt = 10, color = '#0f172a', bold = false, bg = null } = {}) {
  const scale = 4; // ~384 DPI crisp output
  const pxSize = fontSizePt * 1.333 * scale;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const fontSpec = `${bold ? 'bold ' : ''}${pxSize}px "Noto Sans Devanagari", "Nirmala UI", "Kohinoor Devanagari", system-ui, sans-serif`;
  ctx.font = fontSpec;
  const metrics = ctx.measureText(String(text || ''));
  const padX = 2 * scale;
  const wPx = Math.max(10, Math.ceil(metrics.width + padX * 2));
  const hPx = Math.ceil(pxSize * 1.45);
  canvas.width = wPx;
  canvas.height = hPx;

  if (bg) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, wPx, hPx);
  }
  ctx.font = fontSpec;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(String(text || ''), padX, hPx / 2);

  const pxPerMm = (96 / 25.4) * scale;
  return {
    dataUrl: canvas.toDataURL('image/png'),
    wMm: wPx / pxPerMm,
    hMm: hPx / pxPerMm,
  };
}

function drawSmartText(doc, text, x, y, { fontSizePt = 10, colorRgb = [15, 23, 42], bold = false, maxWidthMm = 180 } = {}) {
  const str = String(text || '');
  if (!hasNonLatin(str)) {
    doc.setFontSize(fontSizePt);
    doc.setFont(undefined, bold ? 'bold' : 'normal');
    doc.setTextColor(...colorRgb);
    doc.text(str, x, y);
    return;
  }
  const colorHex = `#${colorRgb.map((c) => Number(c).toString(16).padStart(2, '0')).join('')}`;
  const { dataUrl, wMm, hMm } = renderUnicodePng(str, { fontSizePt, color: colorHex, bold });
  const scaleDown = wMm > maxWidthMm ? maxWidthMm / wMm : 1;
  const finalW = wMm * scaleDown;
  const finalH = hMm * scaleDown;
  doc.addImage(dataUrl, 'PNG', x - 0.5, y - finalH * 0.68, finalW, finalH);
}

const UNICODE_TABLE_HOOKS = {
  didParseCell(data) {
    if (data.section === 'body' && hasNonLatin(data.cell.text?.join(' '))) {
      data.cell.rawUnicodeText = data.cell.text.join(' ');
      data.cell.text = [''];
    }
  },
  didDrawCell(data) {
    if (data.section === 'body' && data.cell.rawUnicodeText) {
      const cell = data.cell;
      const pad = 1.5;
      drawSmartText(data.doc, cell.rawUnicodeText, cell.x + pad, cell.y + cell.height / 2 + 1, {
        fontSizePt: cell.styles?.fontSize || 8,
        colorRgb: [15, 23, 42],
        maxWidthMm: Math.max(10, cell.width - pad * 2),
      });
    }
  },
};

function drawHeaderBanner(doc, title, subtitle, metaLine) {
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 32, 'F');
  doc.setFillColor(234, 88, 12);
  doc.rect(0, 30, 210, 2, 'F');

  drawSmartText(doc, String(title || 'Shivir Report'), 14, 12, {
    fontSizePt: 14,
    colorRgb: [255, 255, 255],
    bold: true,
    maxWidthMm: 182,
  });

  drawSmartText(doc, String(subtitle || ''), 14, 19.5, {
    fontSizePt: 9.5,
    colorRgb: [253, 186, 116],
    bold: false,
    maxWidthMm: 182,
  });

  drawSmartText(doc, String(metaLine || ''), 14, 26, {
    fontSizePt: 8,
    colorRgb: [203, 213, 225],
    bold: false,
    maxWidthMm: 182,
  });
  doc.setTextColor(15, 23, 42);
}

function drawKpiRow(doc, y, cards) {
  const gap = 4;
  const totalW = 182;
  const w = (totalW - gap * (cards.length - 1)) / cards.length;
  cards.forEach((c, idx) => {
    const x = 14 + idx * (w + gap);
    doc.setFillColor(...c.bg);
    doc.setDrawColor(...c.border);
    doc.roundedRect(x, y, w, 18, 2, 2, 'FD');

    doc.setFontSize(7);
    doc.setFont(undefined, 'bold');
    doc.setTextColor(...c.labelColor);
    doc.text(c.label.toUpperCase(), x + 3.5, y + 6);

    doc.setFontSize(13);
    doc.setTextColor(...c.valColor);
    doc.text(String(c.value), x + 3.5, y + 14.5);
  });
  doc.setFont(undefined, 'normal');
  doc.setTextColor(15, 23, 42);
  return y + 23;
}

function drawProgressBar(doc, y, presentCount, totalCount) {
  const pct = totalCount ? Math.round((presentCount / totalCount) * 100) : 0;
  const barW = 182;
  doc.setFontSize(8);
  doc.setFont(undefined, 'bold');
  doc.setTextColor(51, 65, 85);
  doc.text(`Overall Turnout: ${pct}% (${presentCount} Present / ${Math.max(0, totalCount - presentCount)} Absent)`, 14, y);

  const barY = y + 2.5;
  doc.setFillColor(254, 226, 226);
  doc.roundedRect(14, barY, barW, 4.5, 1.5, 1.5, 'F');
  if (pct > 0) {
    doc.setFillColor(16, 185, 129);
    doc.roundedRect(14, barY, Math.max(3, (barW * pct) / 100), 4.5, 1.5, 1.5, 'F');
  }
  doc.setFont(undefined, 'normal');
  return barY + 10;
}

function drawBarChart(doc, y, title, items, barColor = [234, 88, 12]) {
  if (!items.length) return y;
  if (y > 225) {
    doc.addPage();
    y = 18;
  }

  doc.setFontSize(10);
  doc.setFont(undefined, 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(title, 14, y);
  doc.setFont(undefined, 'normal');

  const chartX = 14;
  const chartY = y + 4;
  const chartW = 182;
  const chartH = 38;

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(chartX, chartY, chartW, chartH + 10, 2, 2, 'FD');

  const displayItems = items.slice(0, 18);
  const maxVal = Math.max(1, ...displayItems.map((i) => i.count));
  const innerX = chartX + 8;
  const innerW = chartW - 16;
  const baseLineY = chartY + chartH - 2;
  const maxBarH = chartH - 12;

  // Baseline
  doc.setDrawColor(203, 213, 225);
  doc.line(innerX, baseLineY, innerX + innerW, baseLineY);

  const slotW = innerW / displayItems.length;
  const barW = Math.min(10, Math.max(3, slotW * 0.62));

  displayItems.forEach((item, idx) => {
    const bx = innerX + idx * slotW + (slotW - barW) / 2;
    const bh = Math.max(1.5, (item.count / maxVal) * maxBarH);
    const by = baseLineY - bh;

    doc.setFillColor(...barColor);
    doc.roundedRect(bx, by, barW, bh, 0.8, 0.8, 'F');

    doc.setFontSize(6.5);
    doc.setTextColor(51, 65, 85);
    doc.text(String(item.count), bx + barW / 2, by - 1.2, { align: 'center' });

    doc.setFontSize(6);
    doc.setTextColor(100, 116, 139);
    doc.text(String(item.label).slice(0, 7), bx + barW / 2, baseLineY + 4.5, { align: 'center' });
  });

  doc.setTextColor(15, 23, 42);
  return chartY + chartH + 15;
}

function addPdfFooters(doc) {
  const pageCount = doc.internal.getNumberOfPages();
  const stamp = new Date().toLocaleString();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(`Generated: ${stamp} · BAPS Jaipur MDS (Shivir Module)`, 14, 290);
    doc.text(`Page ${i} of ${pageCount}`, 196, 290, { align: 'right' });
  }
}

export default function ShivirReportsTab({ shivir, sessions, roster, mergedAttendance }) {
  const { showToast } = useToast();
  const [selectedSessionId, setSelectedSessionId] = useState(sessions[0]?.id || '');
  const [sessionPdfScope, setSessionPdfScope] = useState('all');
  const [fullPdfScope, setFullPdfScope] = useState('all');

  const attendanceMap = useMemo(() => {
    const map = new Map();
    for (const s of sessions) map.set(s.id, new Map());
    for (const a of mergedAttendance) {
      if (!map.has(a.sessionId)) map.set(a.sessionId, new Map());
      map.get(a.sessionId).set(String(a.uniqueId || '').trim().toUpperCase(), a);
    }
    return map;
  }, [sessions, mergedAttendance]);

  const exportSessionExcel = (sid) => {
    const session = sessions.find((s) => s.id === sid);
    if (!session) return;
    const sMap = attendanceMap.get(sid) || new Map();

    const presentRows = [];
    const absentRows = [];
    const allRows = [];

    for (const r of roster) {
      const uid = String(r.uniqueId).toUpperCase();
      const rec = sMap.get(uid);
      const base = {
        Unique_ID: r.uniqueId,
        Full_Name: r.fullName || '',
        Mandal: r.mandal || '',
        Zone_Kshetra: r.zoneKshetra || '',
        Seva_Role: r.sevaRole || '',
        Mobile_No: r.mobileNo || '',
      };
      if (rec) {
        const pRow = {
          ...base,
          Status: 'Present',
          Check_In_Time: formatTime(rec.clientTimestamp),
          Gate_Name: rec.gateName || '',
          Entry_Method: rec.entryMethod || 'QR',
          Scanned_By: rec.scannedBy || '',
        };
        presentRows.push(pRow);
        allRows.push(pRow);
      } else {
        absentRows.push(base);
        allRows.push({ ...base, Status: 'Absent', Check_In_Time: '', Gate_Name: '', Entry_Method: '', Scanned_By: '' });
      }
    }

    const summary = [
      { Metric: 'Shivir', Value: `${shivir.title} (${shivir.year})` },
      { Metric: 'Session', Value: `${session.sessionId} — ${session.sessionName}` },
      { Metric: 'Day & Timing', Value: `${session.eventDay} | ${session.startTime || ''} – ${session.endTime || ''}` },
      { Metric: 'Total Registered', Value: roster.length },
      { Metric: 'Present', Value: presentRows.length },
      { Metric: 'Absent', Value: absentRows.length },
      { Metric: 'Attendance %', Value: roster.length ? `${Math.round((presentRows.length / roster.length) * 100)}%` : '0%' },
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), 'Summary');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(allRows), 'All_Participants');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(presentRows), 'Present_Only');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(absentRows), 'Absent_Only');
    XLSX.writeFile(wb, `Shivir_${shivir.year}_${session.sessionId}_Report.xlsx`);
    showToast({ type: 'success', message: `Exported ${session.sessionId} Excel report.` });
  };

  const exportSessionPDF = (sid) => {
    const session = sessions.find((s) => s.id === sid);
    if (!session) return;
    const sMap = attendanceMap.get(sid) || new Map();

    const presentList = [];
    const absentList = [];
    const allList = [];
    const sessionRecords = [];

    for (const r of roster) {
      const uid = String(r.uniqueId).toUpperCase();
      const rec = sMap.get(uid);
      if (rec) {
        sessionRecords.push(rec);
        presentList.push({ r, rec });
        allList.push({ r, rec, status: 'Present' });
      } else {
        absentList.push(r);
        allList.push({ r, rec: null, status: 'Absent' });
      }
    }

    const pct = roster.length ? Math.round((presentList.length / roster.length) * 100) : 0;
    const doc = new jsPDF();

    drawHeaderBanner(
      doc,
      `${shivir.title} (${shivir.year})`,
      `Session Report: ${session.sessionId} — ${session.sessionName}`,
      `${session.eventDay || ''} · ${session.startTime || '—'}–${session.endTime || '—'} · Venue: ${shivir.venue || '—'}`
    );

    let y = drawKpiRow(doc, 38, [
      { label: 'Registered', value: roster.length, bg: [248, 250, 252], border: [226, 232, 240], labelColor: [100, 116, 139], valColor: [15, 23, 42] },
      { label: 'Present', value: presentList.length, bg: [236, 253, 245], border: [167, 243, 208], labelColor: [4, 120, 87], valColor: [6, 95, 70] },
      { label: 'Absent', value: absentList.length, bg: [255, 241, 242], border: [254, 205, 211], labelColor: [190, 18, 60], valColor: [159, 18, 57] },
      { label: 'Turnout', value: `${pct}%`, bg: [255, 247, 237], border: [254, 215, 170], labelColor: [194, 65, 12], valColor: [154, 52, 18] },
    ]);

    y = drawProgressBar(doc, y, presentList.length, roster.length);

    // Arrival Time Graph (15-min intervals)
    if (sessionPdfScope !== 'absent') {
      const buckets = buildTimeBuckets(sessionRecords, 15);
      if (buckets.length > 0) {
        y = drawBarChart(doc, y, `Arrival Time Distribution (${session.sessionId} · 15-min intervals)`, buckets, [234, 88, 12]);
      }
    }

    // Mandal Breakdown
    const mandals = Array.from(new Set(roster.map((r) => r.mandal).filter(Boolean))).sort();
    if (mandals.length > 0) {
      doc.setFontSize(10);
      doc.setFont(undefined, 'bold');
      doc.text('Mandal Breakdown', 14, y);
      doc.setFont(undefined, 'normal');
      autoTable(doc, {
        startY: y + 3,
        head: [['Mandal', 'Registered', 'Present', 'Absent', 'Attendance %']],
        body: mandals.map((m) => {
          const mList = roster.filter((r) => r.mandal === m);
          const mPres = mList.filter((r) => sMap.has(String(r.uniqueId).toUpperCase())).length;
          return [m, mList.length, mPres, mList.length - mPres, mList.length ? `${Math.round((mPres / mList.length) * 100)}%` : '0%'];
        }),
        styles: { fontSize: 8 },
        headStyles: { fillColor: [234, 88, 12] },
      });
      y = (doc.lastAutoTable?.finalY || y) + 8;
    }

    // Zone Breakdown
    const zones = Array.from(new Set(roster.map((r) => r.zoneKshetra).filter(Boolean))).sort();
    if (zones.length > 0) {
      if (y > 235) { doc.addPage(); y = 18; }
      doc.setFontSize(10);
      doc.setFont(undefined, 'bold');
      doc.text('Zone / Kshetra Breakdown', 14, y);
      doc.setFont(undefined, 'normal');
      autoTable(doc, {
        startY: y + 3,
        head: [['Zone / Kshetra', 'Registered', 'Present', 'Absent', 'Attendance %']],
        body: zones.map((z) => {
          const zList = roster.filter((r) => r.zoneKshetra === z);
          const zPres = zList.filter((r) => sMap.has(String(r.uniqueId).toUpperCase())).length;
          return [z, zList.length, zPres, zList.length - zPres, zList.length ? `${Math.round((zPres / zList.length) * 100)}%` : '0%'];
        }),
        styles: { fontSize: 8 },
        headStyles: { fillColor: [2, 132, 199] },
      });
      y = (doc.lastAutoTable?.finalY || y) + 8;
    }

    // Gate-Wise Breakdown
    const gateCounts = new Map();
    for (const rec of sessionRecords) {
      const g = rec.gateName || 'Unassigned Gate';
      gateCounts.set(g, (gateCounts.get(g) || 0) + 1);
    }
    if (gateCounts.size > 0 && sessionPdfScope !== 'absent') {
      if (y > 235) { doc.addPage(); y = 18; }
      doc.setFontSize(10);
      doc.setFont(undefined, 'bold');
      doc.text('Gate / Station Check-in Summary', 14, y);
      doc.setFont(undefined, 'normal');
      autoTable(doc, {
        startY: y + 3,
        head: [['Gate / Station · Volunteer', 'Scans Count']],
        body: Array.from(gateCounts.entries()).sort((a, b) => b[1] - a[1]),
        styles: { fontSize: 8 },
        headStyles: { fillColor: [15, 23, 42] },
      });
      y = (doc.lastAutoTable?.finalY || y) + 8;
    }

    // Present Only List
    if ((sessionPdfScope === 'all' || sessionPdfScope === 'present') && presentList.length > 0) {
      if (y > 230) { doc.addPage(); y = 18; }
      doc.setFontSize(10);
      doc.setFont(undefined, 'bold');
      doc.setTextColor(4, 120, 87);
      doc.text(`Present Participants (${presentList.length})`, 14, y);
      doc.setTextColor(15, 23, 42);
      doc.setFont(undefined, 'normal');
      autoTable(doc, {
        startY: y + 3,
        head: [['Unique ID', 'Full Name', 'Mandal', 'Zone', 'Check-in Time', 'Gate']],
        body: presentList.map(({ r, rec }) => [
          r.uniqueId,
          r.fullName || '—',
          r.mandal || '—',
          r.zoneKshetra || '—',
          formatTime(rec.clientTimestamp),
          rec.gateName || '—',
        ]),
        styles: { fontSize: 7.5 },
        headStyles: { fillColor: [5, 150, 105] },
      });
      y = (doc.lastAutoTable?.finalY || y) + 8;
    }

    // Absent Only List
    if ((sessionPdfScope === 'all' || sessionPdfScope === 'absent') && absentList.length > 0) {
      if (y > 230) { doc.addPage(); y = 18; }
      doc.setFontSize(10);
      doc.setFont(undefined, 'bold');
      doc.setTextColor(190, 18, 60);
      doc.text(`Absentee Follow-up List (${absentList.length})`, 14, y);
      doc.setTextColor(15, 23, 42);
      doc.setFont(undefined, 'normal');
      autoTable(doc, {
        startY: y + 3,
        head: [['Unique ID', 'Full Name', 'Mandal', 'Zone', 'Seva Role', 'Mobile']],
        body: absentList.map((r) => [r.uniqueId, r.fullName || '—', r.mandal || '—', r.zoneKshetra || '—', r.sevaRole || '—', r.mobileNo || '—']),
        styles: { fontSize: 7.5 },
        headStyles: { fillColor: [225, 29, 72] },
      });
    }

    // Complete Master List
    if (sessionPdfScope === 'master') {
      if (y > 230) { doc.addPage(); y = 18; }
      doc.setFontSize(10);
      doc.setFont(undefined, 'bold');
      doc.text(`Complete Participant List (${allList.length})`, 14, y);
      doc.setFont(undefined, 'normal');
      autoTable(doc, {
        startY: y + 3,
        head: [['Unique ID', 'Full Name', 'Mandal', 'Zone', 'Status', 'Check-in Time', 'Gate']],
        body: allList.map(({ r, rec, status }) => [
          r.uniqueId,
          r.fullName || '—',
          r.mandal || '—',
          r.zoneKshetra || '—',
          status,
          rec ? formatTime(rec.clientTimestamp) : '—',
          rec?.gateName || '—',
        ]),
        styles: { fontSize: 7.5 },
        headStyles: { fillColor: [30, 41, 59] },
      });
    }

    addPdfFooters(doc);
    doc.save(`Shivir_${shivir.year}_${session.sessionId}_${sessionPdfScope}_Report.pdf`);
    showToast({ type: 'success', message: `Exported detailed ${session.sessionId} PDF report.` });
  };

  const exportCombinedExcel = () => {
    const wb = XLSX.utils.book_new();

    const sessionSummary = sessions.map((s) => {
      const sMap = attendanceMap.get(s.id) || new Map();
      const pres = roster.filter((r) => sMap.has(String(r.uniqueId).toUpperCase())).length;
      return {
        Session_ID: s.sessionId,
        Session_Name: s.sessionName,
        Day: s.eventDay,
        Timing: `${s.startTime || ''} - ${s.endTime || ''}`,
        Registered: roster.length,
        Present: pres,
        Absent: roster.length - pres,
        Attendance_Pct: roster.length ? `${Math.round((pres / roster.length) * 100)}%` : '0%',
      };
    });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sessionSummary), 'Session_Summary');

    const matrixRows = roster.map((r) => {
      const uid = String(r.uniqueId).toUpperCase();
      const row = {
        Unique_ID: r.uniqueId,
        Full_Name: r.fullName || '',
        Mandal: r.mandal || '',
        Zone_Kshetra: r.zoneKshetra || '',
        Seva_Role: r.sevaRole || '',
        Mobile_No: r.mobileNo || '',
      };
      let totalAttended = 0;
      for (const s of sessions) {
        const rec = attendanceMap.get(s.id)?.get(uid);
        row[s.sessionId] = rec ? `P (${formatTime(rec.clientTimestamp)})` : 'A';
        if (rec) totalAttended++;
      }
      row.Sessions_Attended = `${totalAttended}/${sessions.length}`;
      row.Attendance_Pct = sessions.length ? `${Math.round((totalAttended / sessions.length) * 100)}%` : '0%';
      return row;
    });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(matrixRows), 'Full_Attendance_Matrix');

    const mandals = Array.from(new Set(roster.map((r) => r.mandal).filter(Boolean))).sort();
    if (mandals.length > 0) {
      const mandalRows = mandals.map((m) => {
        const mList = roster.filter((r) => r.mandal === m);
        const obj = { Mandal: m, Registered: mList.length };
        for (const s of sessions) {
          const sMap = attendanceMap.get(s.id) || new Map();
          obj[s.sessionId] = mList.filter((r) => sMap.has(String(r.uniqueId).toUpperCase())).length;
        }
        return obj;
      });
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(mandalRows), 'Mandal_Breakdown');
    }

    XLSX.writeFile(wb, `Shivir_${shivir.year}_Combined_Full_Report.xlsx`);
    showToast({ type: 'success', message: 'Exported Combined Full Shivir Excel Report.' });
  };

  const exportCombinedPDF = () => {
    const doc = new jsPDF();
    const uniquePresentIds = new Set(mergedAttendance.map((a) => String(a.uniqueId || '').trim().toUpperCase()));
    const presentRoster = roster.filter((r) => uniquePresentIds.has(String(r.uniqueId).toUpperCase()));
    const neverAttendedRoster = roster.filter((r) => !uniquePresentIds.has(String(r.uniqueId).toUpperCase()));
    const overallPct = roster.length ? Math.round((presentRoster.length / roster.length) * 100) : 0;

    drawHeaderBanner(
      doc,
      `${shivir.title} (${shivir.year})`,
      'Combined Full-Event Executive Attendance Report',
      `Mandals: ${(shivir.mandals || []).join(', ') || 'All'} · Venue: ${shivir.venue || '—'} · Dates: ${shivir.startDate || '—'} to ${shivir.endDate || '—'}`
    );

    let y = drawKpiRow(doc, 38, [
      { label: 'Registered', value: roster.length, bg: [248, 250, 252], border: [226, 232, 240], labelColor: [100, 116, 139], valColor: [15, 23, 42] },
      { label: 'Unique Present', value: presentRoster.length, bg: [236, 253, 245], border: [167, 243, 208], labelColor: [4, 120, 87], valColor: [6, 95, 70] },
      { label: 'Never Checked In', value: neverAttendedRoster.length, bg: [255, 241, 242], border: [254, 205, 211], labelColor: [190, 18, 60], valColor: [159, 18, 57] },
      { label: 'Overall Turnout', value: `${overallPct}%`, bg: [255, 247, 237], border: [254, 215, 170], labelColor: [194, 65, 12], valColor: [154, 52, 18] },
    ]);

    y = drawProgressBar(doc, y, presentRoster.length, roster.length);

    // Session-by-Session Turnout Bar Chart
    if (sessions.length > 0) {
      const sessionBars = sessions.map((s) => {
        const sMap = attendanceMap.get(s.id) || new Map();
        const pres = roster.filter((r) => sMap.has(String(r.uniqueId).toUpperCase())).length;
        return { label: s.sessionId, count: pres };
      });
      y = drawBarChart(doc, y, 'Session-by-Session Attendance Count', sessionBars, [16, 185, 129]);
    }

    // Overall Arrival Time Distribution (30-min intervals across event)
    if (fullPdfScope !== 'absent') {
      const timeBuckets = buildTimeBuckets(mergedAttendance, 30);
      if (timeBuckets.length > 0) {
        y = drawBarChart(doc, y, 'Overall Arrival Time Distribution (30-min intervals)', timeBuckets, [234, 88, 12]);
      }
    }

    // Session Summary Table
    doc.setFontSize(10);
    doc.setFont(undefined, 'bold');
    doc.text('Session-by-Session Breakdown', 14, y);
    doc.setFont(undefined, 'normal');
    autoTable(doc, {
      startY: y + 3,
      head: [['Session', 'Day & Timing', 'Present', 'Absent', '%']],
      body: sessions.map((s) => {
        const sMap = attendanceMap.get(s.id) || new Map();
        const pres = roster.filter((r) => sMap.has(String(r.uniqueId).toUpperCase())).length;
        return [
          `${s.sessionId} · ${s.sessionName}`,
          `${s.eventDay} (${s.startTime || ''}–${s.endTime || ''})`,
          pres,
          roster.length - pres,
          roster.length ? `${Math.round((pres / roster.length) * 100)}%` : '0%',
        ];
      }),
      styles: { fontSize: 8 },
      headStyles: { fillColor: [234, 88, 12] },
      ...UNICODE_TABLE_HOOKS,
    });
    y = (doc.lastAutoTable?.finalY || y) + 8;

    // Mandal Breakdown
    const mandals = Array.from(new Set(roster.map((r) => r.mandal).filter(Boolean))).sort();
    if (mandals.length > 0) {
      if (y > 230) { doc.addPage(); y = 18; }
      doc.setFontSize(10);
      doc.setFont(undefined, 'bold');
      doc.text('Mandal-Wise Turnout', 14, y);
      doc.setFont(undefined, 'normal');
      autoTable(doc, {
        startY: y + 3,
        head: [['Mandal', 'Registered', ...sessions.map((s) => s.sessionId)]],
        body: mandals.map((m) => {
          const mList = roster.filter((r) => r.mandal === m);
          return [
            m,
            mList.length,
            ...sessions.map((s) => {
              const sMap = attendanceMap.get(s.id) || new Map();
              return mList.filter((r) => sMap.has(String(r.uniqueId).toUpperCase())).length;
            }),
          ];
        }),
        styles: { fontSize: 8 },
        headStyles: { fillColor: [30, 41, 59] },
      });
      y = (doc.lastAutoTable?.finalY || y) + 8;
    }

    // Zone Breakdown
    const zones = Array.from(new Set(roster.map((r) => r.zoneKshetra).filter(Boolean))).sort();
    if (zones.length > 0) {
      if (y > 230) { doc.addPage(); y = 18; }
      doc.setFontSize(10);
      doc.setFont(undefined, 'bold');
      doc.text('Zone / Kshetra Turnout', 14, y);
      doc.setFont(undefined, 'normal');
      autoTable(doc, {
        startY: y + 3,
        head: [['Zone / Kshetra', 'Registered', ...sessions.map((s) => s.sessionId)]],
        body: zones.map((z) => {
          const zList = roster.filter((r) => r.zoneKshetra === z);
          return [
            z,
            zList.length,
            ...sessions.map((s) => {
              const sMap = attendanceMap.get(s.id) || new Map();
              return zList.filter((r) => sMap.has(String(r.uniqueId).toUpperCase())).length;
            }),
          ];
        }),
        styles: { fontSize: 8 },
        headStyles: { fillColor: [2, 132, 199] },
      });
      y = (doc.lastAutoTable?.finalY || y) + 8;
    }

    const buildMatrixRow = (r) => {
      const uid = String(r.uniqueId).toUpperCase();
      let cnt = 0;
      const sessCols = sessions.map((s) => {
        const rec = attendanceMap.get(s.id)?.get(uid);
        if (rec) {
          cnt++;
          return formatTime(rec.clientTimestamp).replace(/:\d{2}\s/, ' ');
        }
        return '—';
      });
      return [
        r.uniqueId,
        r.fullName || '—',
        r.zoneKshetra || '—',
        ...sessCols,
        `${cnt}/${sessions.length}`,
      ];
    };

    if ((fullPdfScope === 'all' || fullPdfScope === 'present') && presentRoster.length > 0) {
      if (y > 225) { doc.addPage(); y = 18; }
      doc.setFontSize(10);
      doc.setFont(undefined, 'bold');
      doc.setTextColor(4, 120, 87);
      doc.text(`Present Participants with Check-in Times (${presentRoster.length})`, 14, y);
      doc.setTextColor(15, 23, 42);
      doc.setFont(undefined, 'normal');
      autoTable(doc, {
        startY: y + 3,
        head: [['ID', 'Full Name', 'Zone', ...sessions.map((s) => s.sessionId), 'Score']],
        body: presentRoster.map(buildMatrixRow),
        styles: { fontSize: 7 },
        headStyles: { fillColor: [5, 150, 105] },
      });
      y = (doc.lastAutoTable?.finalY || y) + 8;
    }

    if ((fullPdfScope === 'all' || fullPdfScope === 'absent') && neverAttendedRoster.length > 0) {
      if (y > 225) { doc.addPage(); y = 18; }
      doc.setFontSize(10);
      doc.setFont(undefined, 'bold');
      doc.setTextColor(190, 18, 60);
      doc.text(`Absent Across All Sessions (${neverAttendedRoster.length})`, 14, y);
      doc.setTextColor(15, 23, 42);
      doc.setFont(undefined, 'normal');
      autoTable(doc, {
        startY: y + 3,
        head: [['Unique ID', 'Full Name', 'Mandal', 'Zone', 'Seva Role', 'Mobile']],
        body: neverAttendedRoster.map((r) => [r.uniqueId, r.fullName || '—', r.mandal || '—', r.zoneKshetra || '—', r.sevaRole || '—', r.mobileNo || '—']),
        styles: { fontSize: 7.5 },
        headStyles: { fillColor: [225, 29, 72] },
      });
    }

    if (fullPdfScope === 'master') {
      if (y > 225) { doc.addPage(); y = 18; }
      doc.setFontSize(10);
      doc.setFont(undefined, 'bold');
      doc.text(`Complete Full-Event Roster (${roster.length})`, 14, y);
      doc.setFont(undefined, 'normal');
      autoTable(doc, {
        startY: y + 3,
        head: [['ID', 'Full Name', 'Zone', ...sessions.map((s) => s.sessionId), 'Score']],
        body: roster.map(buildMatrixRow),
        styles: { fontSize: 7 },
        headStyles: { fillColor: [30, 41, 59] },
      });
    }

    addPdfFooters(doc);
    doc.save(`Shivir_${shivir.year}_Full_Event_${fullPdfScope}_Report.pdf`);
    showToast({ type: 'success', message: 'Exported Combined Full-Event PDF Report.' });
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {/* Combined Full Shivir Report */}
      <Card className="p-5 space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <Badge tone="orange">Full Event</Badge>
            <h3 className="mt-2 flex items-center gap-1.5 text-base font-semibold text-slate-900">
              <BarChart3 className="h-4 w-4 text-orange-600" />
              Combined Full Shivir Report
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Executive overview with KPI cards, Session &amp; Arrival Time graphs, Mandal/Zone breakdowns, and check-in timestamps.
            </p>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">PDF Report Scope</label>
          <Select value={fullPdfScope} onChange={(e) => setFullPdfScope(e.target.value)}>
            {PDF_SCOPE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </Select>
        </div>

        <div className="flex flex-wrap gap-2 pt-1">
          <Button variant="accent" onClick={exportCombinedExcel} disabled={!roster.length}>
            <FileSpreadsheet className="h-4 w-4" />
            Export Combined Excel (.xlsx)
          </Button>
          <Button variant="secondary" onClick={exportCombinedPDF} disabled={!roster.length}>
            <FileText className="h-4 w-4 text-rose-600" />
            Export Full-Event PDF
          </Button>
        </div>
      </Card>

      {/* Single Session Report */}
      <Card className="p-5 space-y-4">
        <div>
          <Badge tone="blue">Per Session</Badge>
          <h3 className="mt-2 flex items-center gap-1.5 text-base font-semibold text-slate-900">
            <BarChart3 className="h-4 w-4 text-sky-600" />
            Individual Session Report
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            Detailed stats, 15-min Arrival Time Graph, Mandal/Zone/Gate summary, Present (with exact time) &amp; Absent lists.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Select Session</label>
            <Select
              value={selectedSessionId || sessions[0]?.id || ''}
              onChange={(e) => setSelectedSessionId(e.target.value)}
            >
              {sessions.length === 0 ? (
                <option value="">No sessions available</option>
              ) : (
                sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.sessionId} · {s.eventDay} — {s.sessionName}
                  </option>
                ))
              )}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">PDF Report Scope</label>
            <Select value={sessionPdfScope} onChange={(e) => setSessionPdfScope(e.target.value)}>
              {PDF_SCOPE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </Select>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            onClick={() => exportSessionExcel(selectedSessionId || sessions[0]?.id)}
            disabled={!sessions.length || !roster.length}
          >
            <Download className="h-4 w-4" />
            Session Excel (.xlsx)
          </Button>
          <Button
            variant="secondary"
            onClick={() => exportSessionPDF(selectedSessionId || sessions[0]?.id)}
            disabled={!sessions.length || !roster.length}
          >
            <FileText className="h-4 w-4 text-rose-600" />
            Export Session PDF
          </Button>
        </div>
      </Card>
    </div>
  );
}
