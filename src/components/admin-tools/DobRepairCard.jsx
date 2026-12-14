// src/components/admin-tools/DobRepairCard.jsx
// Safe one-time repair tool for contacts imported with the SheetJS -1 day DOB
// bug (e.g. sheet had 14 Dec, MDS stored 13 Dec). Compares each row's mobile
// against Firestore and ONLY updates contacts where MDS DOB === (Sheet DOB - 1 day),
// leaving manually corrected DOBs, photos, notes, and statuses untouched.
import { useState } from 'react';
import * as XLSX from 'xlsx';
import { collection, doc, query, where, writeBatch, serverTimestamp } from 'firebase/firestore';
import { CalendarCheck2, Upload, CheckCircle2, Loader2 } from 'lucide-react';
import { db } from '../../lib/firebase';
import { getDocs } from '../../lib/fsMetered';
import { chunk } from '../../lib/firestoreHelpers';
import { toMonthDay } from '../../lib/dateHelpers';
import { parseSheetDate } from '../../services/historyImportService';
import { useToast } from '../../contexts/ToastContext';
import { confirmDialog } from '../ui/ConfirmHost';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';

function normalizeMobile(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 10) return digits;
  if (digits.length > 10) return digits.slice(-10);
  return '';
}

function prevDayIso(yyyyMmDd) {
  const parts = String(yyyyMmDd || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return '';
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] - 1));
  return dt.toISOString().slice(0, 10);
}

function pickCol(headers, aliases) {
  return headers.find((h) => aliases.includes(String(h).trim().toLowerCase())) || null;
}

export default function DobRepairCard() {
  const { showToast } = useToast();
  const [analyzing, setAnalyzing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [report, setReport] = useState(null);
  const [doneCount, setDoneCount] = useState(null);

  async function onFileChosen(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setAnalyzing(true);
    setReport(null);
    setDoneCount(null);

    try {
      const buf = await file.arrayBuffer();
      // Read WITHOUT cellDates: true so Excel serials stay exact in UTC.
      const wb = XLSX.read(buf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
      if (!rows.length) {
        showToast({ type: 'error', message: 'No rows found in that file.' });
        return;
      }

      const headers = Object.keys(rows[0]);
      const phoneCol = pickCol(headers, ['phone', 'mobile', 'mobile no', 'whatsapp', 'whatsapp no', 'contact']);
      const dobCol = pickCol(headers, ['dob', 'date of birth', 'birthday', 'birth date', 'janm']);
      const nameCol = pickCol(headers, ['name', 'full name']);

      if (!phoneCol || !dobCol) {
        showToast({ type: 'error', message: 'Could not find Phone and DOB columns in that sheet.' });
        return;
      }

      // Build mobile -> sheetDob map (skipping rows without valid mobile or DOB).
      const sheetByMobile = new Map();
      let rowsWithDob = 0;
      rows.forEach((r) => {
        const mobile = normalizeMobile(r[phoneCol]);
        const dob = parseSheetDate(r[dobCol]);
        if (!dob) return;
        rowsWithDob += 1;
        if (mobile && !sheetByMobile.has(mobile)) {
          sheetByMobile.set(mobile, {
            dob,
            prevDob: prevDayIso(dob),
            sheetName: nameCol ? String(r[nameCol] || '').trim() : '',
          });
        }
      });

      const mobiles = [...sheetByMobile.keys()];
      if (!mobiles.length) {
        showToast({ type: 'warning', message: 'No rows with both a 10-digit mobile and a valid DOB.' });
        return;
      }

      // Fetch only matching individuals in chunks of 30.
      const snaps = await Promise.all(
        chunk(mobiles, 30).map((slice) =>
          getDocs(query(collection(db, 'individuals'), where('mobile', 'in', slice))),
        ),
      );

      const toFix = [];
      let alreadyCorrect = 0;
      let other = 0;

      snaps.forEach((snap) => {
        snap.docs.forEach((d) => {
          const data = d.data();
          const m = normalizeMobile(data.mobile);
          const entry = sheetByMobile.get(m);
          if (!entry) return;

          if (data.dob === entry.prevDob) {
            toFix.push({
              id: d.id,
              name: data.name || entry.sheetName || 'Contact',
              mobile: m,
              currentDob: data.dob,
              newDob: entry.dob,
            });
          } else if (data.dob === entry.dob) {
            alreadyCorrect += 1;
          } else {
            other += 1;
          }
        });
      });

      setReport({
        fileName: file.name,
        rowsWithDob,
        toFix,
        alreadyCorrect,
        other,
      });
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Could not read that file.' });
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleFix() {
    if (!report?.toFix?.length) return;
    const ok = await confirmDialog({
      title: `Fix ${report.toFix.length} shifted DOB${report.toFix.length === 1 ? '' : 's'}?`,
      message:
        'Only contacts whose current DOB is exactly 1 day earlier than the sheet will be updated (dob + dobMonthDay).\n\n'
        + 'Photos, notes, statuses, and any DOBs you already corrected manually will NOT be touched.',
      confirmText: `Fix ${report.toFix.length} DOBs`,
    });
    if (!ok) return;

    setApplying(true);
    try {
      for (let i = 0; i < report.toFix.length; i += 400) {
        const batch = writeBatch(db);
        report.toFix.slice(i, i + 400).forEach((item) => {
          batch.update(doc(db, 'individuals', item.id), {
            dob: item.newDob,
            dobMonthDay: toMonthDay(item.newDob),
            updatedAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }
      setDoneCount(report.toFix.length);
      setReport((prev) => (prev ? { ...prev, toFix: [], alreadyCorrect: prev.alreadyCorrect + prev.toFix.length } : null));
      showToast({ type: 'success', message: `Fixed ${report.toFix.length} DOBs (+1 day) and updated birthday reminders.` });
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Failed to update DOBs.' });
    } finally {
      setApplying(false);
    }
  }

  return (
    <Card className="mt-4 p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <CalendarCheck2 className="h-4 w-4 text-orange-500" />
            Fix −1 Day Imported DOBs from Sheet
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Upload your original Excel/CSV sheet to fix contacts whose DOB shifted 1 day earlier (e.g. 14 Dec → 13 Dec). Manually corrected DOBs, photos, and notes are skipped and untouched.
          </p>
        </div>

        <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
          {analyzing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
          {analyzing ? 'Checking sheet…' : 'Upload Sheet (.xlsx / .csv)'}
          <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={onFileChosen} disabled={analyzing || applying} />
        </label>
      </div>

      {doneCount !== null && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          Updated {doneCount} contact{doneCount === 1 ? '' : 's'} to their exact sheet DOB.
        </div>
      )}

      {report && (
        <div className="mt-4 space-y-3 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap gap-2">
              <span className="rounded-full bg-amber-50 px-2.5 py-1 font-medium text-amber-800">
                {report.toFix.length} shifted (−1 day) to fix
              </span>
              <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-medium text-emerald-700">
                {report.alreadyCorrect} already correct (skipped)
              </span>
              {report.other > 0 && (
                <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-600">
                  {report.other} different/blank (skipped)
                </span>
              )}
            </div>

            {report.toFix.length > 0 && (
              <Button variant="accent" size="sm" onClick={handleFix} disabled={applying}>
                {applying ? 'Fixing…' : `Fix ${report.toFix.length} Shifted DOB${report.toFix.length === 1 ? '' : 's'}`}
              </Button>
            )}
          </div>

          {report.toFix.length > 0 && (
            <div className="max-h-56 overflow-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-slate-100 bg-slate-50 text-[11px] font-semibold text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Name</th>
                    <th className="px-3 py-2">Mobile</th>
                    <th className="px-3 py-2">Current MDS DOB</th>
                    <th className="px-3 py-2">Sheet DOB (New)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.toFix.slice(0, 100).map((item) => (
                    <tr key={item.id}>
                      <td className="px-3 py-1.5 font-medium text-slate-800">{item.name}</td>
                      <td className="px-3 py-1.5 font-mono text-slate-500">{item.mobile}</td>
                      <td className="px-3 py-1.5 font-mono text-rose-600">{item.currentDob}</td>
                      <td className="px-3 py-1.5 font-mono font-semibold text-emerald-700">{item.newDob}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {report.toFix.length > 100 && (
                <p className="border-t border-slate-100 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-500">
                  Showing first 100 of {report.toFix.length} contacts to fix.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
