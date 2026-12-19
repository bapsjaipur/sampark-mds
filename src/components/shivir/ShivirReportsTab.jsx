// src/components/shivir/ShivirReportsTab.jsx
import { useState, useMemo } from 'react';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { FileSpreadsheet, FileText, Download } from 'lucide-react';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Select } from '../ui/Input';
import { Badge } from '../ui/Badge';
import { useToast } from '../../contexts/ToastContext';

export default function ShivirReportsTab({ shivir, sessions, roster, mergedAttendance }) {
  const { showToast } = useToast();
  const [selectedSessionId, setSelectedSessionId] = useState(sessions[0]?.id || '');

  const attendanceMap = useMemo(() => {
    // sessionId -> Map(uniqueId -> record)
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

    for (const r of roster) {
      const uid = String(r.uniqueId).toUpperCase();
      const rec = sMap.get(uid);
      const base = {
        Unique_ID: r.uniqueId,
        Full_Name: r.fullName,
        Mandal: r.mandal || '',
        Zone_Kshetra: r.zoneKshetra || '',
        Seva_Role: r.sevaRole || '',
        Mobile_No: r.mobileNo || '',
      };
      if (rec) {
        presentRows.push({
          ...base,
          Gate_Name: rec.gateName || '',
          Entry_Method: rec.entryMethod || 'QR',
          Scanned_By: rec.scannedBy || '',
          Time: rec.clientTimestamp ? new Date(rec.clientTimestamp).toLocaleString() : '',
        });
      } else {
        absentRows.push(base);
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
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(presentRows), 'Present');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(absentRows), 'Absent');
    XLSX.writeFile(wb, `Shivir_${shivir.year}_${session.sessionId}_Report.xlsx`);
    showToast({ type: 'success', message: `Exported ${session.sessionId} Excel report.` });
  };

  const exportSessionPDF = (sid) => {
    const session = sessions.find((s) => s.id === sid);
    if (!session) return;
    const sMap = attendanceMap.get(sid) || new Map();
    const presentCount = roster.filter((r) => sMap.has(String(r.uniqueId).toUpperCase())).length;
    const absentRows = roster.filter((r) => !sMap.has(String(r.uniqueId).toUpperCase()));
    const pct = roster.length ? Math.round((presentCount / roster.length) * 100) : 0;

    const doc = new jsPDF();
    doc.setFontSize(15);
    doc.text(`${shivir.title} (${shivir.year})`, 14, 16);
    doc.setFontSize(11);
    doc.text(`Session Report: ${session.sessionId} — ${session.sessionName}`, 14, 24);
    doc.setFontSize(9);
    doc.text(
      `${session.eventDay || ''} · ${session.startTime || ''}–${session.endTime || ''}   |   Registered: ${roster.length}   Present: ${presentCount} (${pct}%)   Absent: ${absentRows.length}`,
      14,
      31
    );

    // Mandal breakdown table
    const mandals = Array.from(new Set(roster.map((r) => r.mandal).filter(Boolean))).sort();
    if (mandals.length > 0) {
      autoTable(doc, {
        startY: 36,
        head: [['Mandal', 'Registered', 'Present', 'Absent', 'Attendance %']],
        body: mandals.map((m) => {
          const mList = roster.filter((r) => r.mandal === m);
          const mPres = mList.filter((r) => sMap.has(String(r.uniqueId).toUpperCase())).length;
          return [
            m,
            mList.length,
            mPres,
            mList.length - mPres,
            mList.length ? `${Math.round((mPres / mList.length) * 100)}%` : '0%',
          ];
        }),
        styles: { fontSize: 8 },
        headStyles: { fillColor: [234, 88, 12] },
      });
    }

    // Absentee list
    if (absentRows.length > 0) {
      const y = (doc.lastAutoTable?.finalY || 40) + 8;
      doc.setFontSize(10);
      doc.text(`Absentee Follow-up List (${absentRows.length})`, 14, y);
      autoTable(doc, {
        startY: y + 3,
        head: [['Unique ID', 'Full Name', 'Mandal', 'Zone', 'Mobile']],
        body: absentRows.map((r) => [r.uniqueId, r.fullName, r.mandal || '', r.zoneKshetra || '', r.mobileNo || '']),
        styles: { fontSize: 8 },
        headStyles: { fillColor: [30, 41, 59] },
      });
    }

    doc.save(`Shivir_${shivir.year}_${session.sessionId}_Summary.pdf`);
    showToast({ type: 'success', message: `Exported ${session.sessionId} PDF report.` });
  };

  const exportCombinedExcel = () => {
    const wb = XLSX.utils.book_new();

    // 1. Session Summary Sheet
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

    // 2. Full Matrix Sheet
    const matrixRows = roster.map((r) => {
      const uid = String(r.uniqueId).toUpperCase();
      const row = {
        Unique_ID: r.uniqueId,
        Full_Name: r.fullName,
        Mandal: r.mandal || '',
        Zone_Kshetra: r.zoneKshetra || '',
        Seva_Role: r.sevaRole || '',
        Mobile_No: r.mobileNo || '',
      };
      let totalAttended = 0;
      for (const s of sessions) {
        const present = attendanceMap.get(s.id)?.has(uid);
        row[s.sessionId] = present ? 'P' : 'A';
        if (present) totalAttended++;
      }
      row.Sessions_Attended = `${totalAttended}/${sessions.length}`;
      row.Attendance_Pct = sessions.length ? `${Math.round((totalAttended / sessions.length) * 100)}%` : '0%';
      return row;
    });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(matrixRows), 'Full_Attendance_Matrix');

    // 3. Mandal Breakdown Sheet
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
    doc.setFontSize(16);
    doc.text(`${shivir.title} (${shivir.year})`, 14, 16);
    doc.setFontSize(10);
    doc.text(
      `Combined Shivir Report · Mandals: ${(shivir.mandals || []).join(', ')} · Total Registered: ${roster.length}`,
      14,
      23
    );

    autoTable(doc, {
      startY: 29,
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
      styles: { fontSize: 8.5 },
      headStyles: { fillColor: [234, 88, 12] },
    });

    const mandals = Array.from(new Set(roster.map((r) => r.mandal).filter(Boolean))).sort();
    if (mandals.length > 0) {
      const y = (doc.lastAutoTable?.finalY || 35) + 8;
      doc.setFontSize(11);
      doc.text('Mandal-Wise Turnout', 14, y);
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
    }

    doc.save(`Shivir_${shivir.year}_Combined_Summary.pdf`);
    showToast({ type: 'success', message: 'Exported Combined Shivir PDF Report.' });
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {/* Combined Full Shivir Report */}
      <Card className="p-5 space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <Badge tone="orange">Full Event</Badge>
            <h3 className="mt-2 text-base font-semibold text-slate-900">Combined Full Shivir Report</h3>
            <p className="mt-1 text-xs text-slate-500">
              Complete multi-session matrix (S1–S{sessions.length || 1}), Mandal-wise comparison, and overall attendance percentages.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 pt-2">
          <Button variant="accent" onClick={exportCombinedExcel} disabled={!roster.length}>
            <FileSpreadsheet className="h-4 w-4" />
            Export Combined Excel (.xlsx)
          </Button>
          <Button variant="secondary" onClick={exportCombinedPDF} disabled={!roster.length}>
            <FileText className="h-4 w-4 text-rose-600" />
            Export Combined PDF
          </Button>
        </div>
      </Card>

      {/* Single Session Report */}
      <Card className="p-5 space-y-4">
        <div>
          <Badge tone="blue">Per Session</Badge>
          <h3 className="mt-2 text-base font-semibold text-slate-900">Individual Session Report</h3>
          <p className="mt-1 text-xs text-slate-500">
            Export Present list, Absentee follow-up list, and Mandal summary for any specific session.
          </p>
        </div>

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
            Session PDF
          </Button>
        </div>
      </Card>
    </div>
  );
}
