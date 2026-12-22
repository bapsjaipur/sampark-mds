// src/components/shivir/ShivirRosterTab.jsx
import { useState, useMemo, useRef } from 'react';
import * as XLSX from 'xlsx';
import QRCode from 'qrcode';
import BulkIdCardStudioModal from './BulkIdCardStudioModal';
import QrStickerStudioModal from './QrStickerStudioModal';
import {
  Upload, FileSpreadsheet, Download, UserPlus, Search,
  Trash2, QrCode, AlertTriangle, CheckCircle2, Printer, Link2, Shield, Edit2,
} from 'lucide-react';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { Input, Select } from '../ui/Input';
import Modal from '../ui/Modal';
import {
  importShivirRosterBatch,
  addSingleRosterMember,
  deleteRosterMember,
  clearShivirRoster,
  ensureRosterQrTokens,
  assignCardCodeToMember,
  markRosterKitCollected,
  getQrPayload,
} from '../../services/shivirService';
import { saveShivirCache } from '../../lib/shivirOffline';
import { useToast } from '../../contexts/ToastContext';
import { confirmDialog } from '../ui/ConfirmHost';

function normalizeKey(k) {
  return String(k || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

const STANDARD_FIELD_OPTIONS = [
  { value: 'uniqueId', label: 'Unique ID *' },
  { value: 'fullName', label: 'Full Name *' },
  { value: 'mandal', label: 'Mandal' },
  { value: 'zoneKshetra', label: 'Zone / City / Address' },
  { value: 'sevaRole', label: 'Seva Role' },
  { value: 'mobileNo', label: 'Mobile No' },
  { value: 'status', label: 'Status' },
  { value: '__custom__', label: '+ Keep as Custom Column (Auto)' },
  { value: '__skip__', label: 'Skip (Ignore)' },
];

function autoGuessTarget(header) {
  const n = normalizeKey(header);
  if (['uniqueid', 'id', 'karyakarid', 'badgeid', 'code'].includes(n)) return 'uniqueId';
  if (['fullname', 'name', 'karyakarname', 'participantname'].includes(n)) return 'fullName';
  if (['mandal', 'programme', 'wing'].includes(n)) return 'mandal';
  if (['zonekshetra', 'zone', 'kshetra', 'area', 'city', 'address'].includes(n)) return 'zoneKshetra';
  if (['sevarole', 'role', 'seva', 'designation'].includes(n)) return 'sevaRole';
  if (['mobileno', 'mobile', 'phone', 'contact', 'whatsapp'].includes(n)) return 'mobileNo';
  if (['status'].includes(n)) return 'status';
  return '__custom__'; // Automatically preserve any extra Excel heading as a custom column!
}

export default function ShivirRosterTab({ shivir, roster, volunteer, canManage }) {
  const { showToast } = useToast();
  const fileRef = useRef(null);

  const [search, setSearch] = useState('');
  const [mandalFilter, setMandalFilter] = useState('all');
  const [rawExcelRows, setRawExcelRows] = useState(null);
  const [excelHeaders, setExcelHeaders] = useState([]);
  const [colMapping, setColMapping] = useState({});
  const [importing, setImporting] = useState(false);

  // Single Walk-in / Edit Person Modal
  const [addOpen, setAddOpen] = useState(false);
  const [editingMemberId, setEditingMemberId] = useState(null);
  const [addingNewZone, setAddingNewZone] = useState(false);
  const [newMember, setNewMember] = useState({
    uniqueId: '',
    fullName: '',
    mandal: shivir?.mandals?.[0] || '',
    zoneKshetra: '',
    sevaRole: '',
    mobileNo: '',
    status: 'Walk-in',
    customFields: {},
  });
  const formCfg = {
    showMandal: true,
    showZone: true,
    zoneLabel: 'Zone / Kshetra',
    showSevaRole: true,
    showMobile: true,
    showStatus: true,
    ...(shivir?.formConfig || {}),
  };
  const [savingMember, setSavingMember] = useState(false);

  // QR Badge Preview Modal
  const [badgeModal, setBadgeModal] = useState(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [studioOpen, setStudioOpen] = useState(false);
  const [stickerOpen, setStickerOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [generatingTokens, setGeneratingTokens] = useState(false);
  const [linkModal, setLinkModal] = useState(null);
  const [cardCodeInput, setCardCodeInput] = useState('');
  const [savingLink, setSavingLink] = useState(false);

  const mandalOptions = useMemo(() => {
    const set = new Set(roster.map((r) => r.mandal).filter(Boolean));
    return Array.from(set).sort();
  }, [roster]);

  const zoneOptions = useMemo(
    () => Array.from(new Set(roster.map((r) => String(r.zoneKshetra || '').trim()).filter(Boolean))).sort(),
    [roster]
  );

  const blankRosterIds = useMemo(
    () =>
      roster
        .filter((r) => !String(r.fullName || '').trim())
        .map((r) => String(r.uniqueId || r.id).trim())
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    [roster]
  );

  const filteredRoster = useMemo(() => {
    const q = search.trim().toLowerCase();
    return roster.filter((r) => {
      if (mandalFilter !== 'all' && r.mandal !== mandalFilter) return false;
      if (!q) return true;
      return (
        String(r.uniqueId || '').toLowerCase().includes(q) ||
        String(r.fullName || '').toLowerCase().includes(q) ||
        String(r.mobileNo || '').toLowerCase().includes(q) ||
        String(r.zoneKshetra || '').toLowerCase().includes(q)
      );
    });
  }, [roster, search, mandalFilter]);

  const { previewRows, duplicateIds, customColsInImport } = useMemo(() => {
    if (!rawExcelRows) return { previewRows: null, duplicateIds: [], customColsInImport: [] };
    const customCols = excelHeaders.filter((h) => colMapping[h] === '__custom__');
    const mapped = rawExcelRows
      .map((raw) => {
        const out = {
          uniqueId: '',
          fullName: '',
          mandal: '',
          zoneKshetra: '',
          sevaRole: '',
          mobileNo: '',
          status: 'Confirmed',
          customFields: {},
        };
        for (const h of excelHeaders) {
          const target = colMapping[h];
          const val = String(raw[h] ?? '').trim();
          if (!target || target === '__skip__') continue;
          if (target === '__custom__') {
            if (val) out.customFields[h] = val;
          } else {
            out[target] = target === 'uniqueId' ? val.toUpperCase() : val;
          }
        }
        return out;
      })
      .filter((r) => r.uniqueId || r.fullName);

    const seen = new Set();
    const dups = new Set();
    for (const r of mapped) {
      if (!r.uniqueId) continue;
      if (seen.has(r.uniqueId)) dups.add(r.uniqueId);
      seen.add(r.uniqueId);
    }
    return {
      previewRows: mapped,
      duplicateIds: Array.from(dups),
      customColsInImport: customCols,
    };
  }, [rawExcelRows, excelHeaders, colMapping]);

  const rosterCustomCols = useMemo(() => {
    const set = new Set(Array.isArray(shivir?.customColumns) ? shivir.customColumns : []);
    for (const r of roster) {
      if (r.customFields) {
        Object.keys(r.customFields).forEach((k) => set.add(k));
      }
    }
    return Array.from(set);
  }, [shivir?.customColumns, roster]);

  const handleFilePick = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
      if (!rawRows.length) {
        showToast({ type: 'info', message: 'The Excel file is empty.' });
        return;
      }
      const headers = Object.keys(rawRows[0] || {});
      const initialMap = {};
      for (const h of headers) {
        initialMap[h] = autoGuessTarget(h);
      }
      setExcelHeaders(headers);
      setColMapping(initialMap);
      setRawExcelRows(rawRows);
    } catch (err) {
      showToast({ type: 'error', message: `Could not parse Excel file: ${err?.message || err}` });
    } finally {
      e.target.value = '';
    }
  };

  const confirmImport = async () => {
    if (!previewRows?.length) return;
    const validRows = previewRows.filter((r) => r.uniqueId);
    if (!validRows.length) {
      showToast({ type: 'error', message: 'No valid rows with Unique_ID found. Check column mapping.' });
      return;
    }
    const blankCount = validRows.filter((r) => !r.fullName).length;
    setImporting(true);
    try {
      const mergedCustomCols = Array.from(new Set([...rosterCustomCols, ...customColsInImport]));
      const count = await importShivirRosterBatch(shivir.id, validRows, volunteer, {
        generateTokens: Boolean(shivir?.requireQrToken),
        customColumns: mergedCustomCols,
      });
      showToast({
        type: 'success',
        message: blankCount > 0
          ? `Imported ${count} rows into Shivir roster (${blankCount} blank/ID-only cards).`
          : `Imported ${count} participants into Shivir roster.`,
      });
      setRawExcelRows(null);
      setExcelHeaders([]);
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Roster import failed.' });
    } finally {
      setImporting(false);
    }
  };

  const downloadSampleTemplate = () => {
    const sample = [
      {
        Unique_ID: 'BM-001',
        Full_Name: 'Aarav Patel',
        Mandal: shivir?.mandals?.[0] || 'Bal Mandal',
        Zone_Kshetra: 'Vaishali Nagar',
        Seva_Role: 'Sanchalak',
        Mobile_No: '9876543210',
        Status: 'Confirmed',
      },
      {
        Unique_ID: 'YM-002',
        Full_Name: 'Rohan Sharma',
        Mandal: shivir?.mandals?.[1] || shivir?.mandals?.[0] || 'Yuvak Mandal',
        Zone_Kshetra: 'Mansarovar',
        Seva_Role: 'Gate Volunteer',
        Mobile_No: '9876501234',
        Status: 'Confirmed',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sample);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Karyakars_Roster');
    XLSX.writeFile(wb, `Shivir_Roster_Template_${shivir?.year || '2026'}.xlsx`);
  };

  /** Export UTF-8 CSV formatted for CorelDRAW & Adobe InDesign Variable Data Printing */
  const exportPrintMergeCSV = () => {
    if (!roster.length) {
      showToast({ type: 'info', message: 'Roster is empty.' });
      return;
    }
    const headers = [
      '#Unique_ID', 'Unique_ID', 'Full_Name', 'Mandal', 'Zone_Kshetra', 'Seva_Role', 'Mobile_No',
      ...rosterCustomCols,
    ];
    const escape = (val) => `"${String(val || '').replace(/"/g, '""')}"`;
    const lines = [
      headers.join(','),
      ...roster.map((r) =>
        [
          escape(getQrPayload(r, shivir)),
          escape(r.uniqueId),
          escape(r.fullName),
          escape(r.mandal),
          escape(r.zoneKshetra),
          escape(r.sevaRole),
          escape(r.mobileNo),
          ...rosterCustomCols.map((c) => escape(r.customFields?.[c] || '')),
        ].join(',')
      ),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Shivir_ID_PrintMerge_${shivir?.year || ''}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast({ type: 'success', message: 'Exported UTF-8 CSV for CorelDRAW / InDesign Data Merge.' });
  };

  const openBadgePreview = async (member) => {
    setBadgeModal(member);
    try {
      const payload = getQrPayload(member, shivir);
      const dataUrl = await QRCode.toDataURL(payload, {
        width: 220,
        margin: 2,
        errorCorrectionLevel: 'M',
      });
      setQrDataUrl(dataUrl);
    } catch {
      setQrDataUrl('');
    }
  };

  const handleGenerateMissingTokens = async () => {
    setGeneratingTokens(true);
    try {
      const count = await ensureRosterQrTokens(shivir.id, roster);
      showToast({
        type: 'success',
        message: count > 0 ? `Generated secret QR tokens for ${count} participants.` : 'All participants already have secret QR tokens.',
      });
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Failed to generate tokens.' });
    } finally {
      setGeneratingTokens(false);
    }
  };

  const openLinkModal = (member) => {
    setLinkModal(member);
    setCardCodeInput(member.activeCardCode || '');
  };

  const handleSaveCardLink = async (e) => {
    e.preventDefault();
    if (!linkModal) return;
    setSavingLink(true);
    try {
      await assignCardCodeToMember(shivir.id, linkModal.uniqueId, cardCodeInput, roster);
      showToast({
        type: 'success',
        message: cardCodeInput.trim()
          ? `Linked card ${cardCodeInput.trim().toUpperCase()} → ${linkModal.uniqueId} (${linkModal.fullName}).`
          : `Deactivated linked card for ${linkModal.uniqueId}.`,
      });
      setLinkModal(null);
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Failed to update card link.' });
    } finally {
      setSavingLink(false);
    }
  };

  const handleAddSingle = async (e) => {
    e.preventDefault();
    if (!newMember.uniqueId.trim() || !newMember.fullName.trim()) return;
    setSavingMember(true);
    try {
      await addSingleRosterMember(shivir.id, newMember, volunteer, {
        generateToken: Boolean(shivir?.requireQrToken),
      });
      showToast({ type: 'success', message: `Added ${newMember.fullName} (${newMember.uniqueId.toUpperCase()}).` });
      setAddOpen(false);
      setNewMember({
        uniqueId: '',
        fullName: '',
        mandal: shivir?.mandals?.[0] || '',
        zoneKshetra: '',
        sevaRole: '',
        mobileNo: '',
        status: 'Walk-in',
        customFields: {},
      });
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Failed to add member.' });
    } finally {
      setSavingMember(false);
    }
  };

  const handleDelete = async (member) => {
    const ok = await confirmDialog({
      title: `Remove ${member.fullName}?`,
      message: `Remove ${member.uniqueId} from this Shivir roster.`,
      confirmText: 'Remove',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await deleteRosterMember(shivir.id, member.uniqueId);
      showToast({ type: 'info', message: `Removed ${member.uniqueId}.` });
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Delete failed.' });
    }
  };

  const handleClearRoster = async () => {
    if (!roster.length) return;
    const ok = await confirmDialog({
      title: `Erase all ${roster.length} roster records?`,
      message: `This will clear the imported Excel database from "${shivir?.title}" so you can re-import fresh data.`,
      confirmText: 'Erase All',
      tone: 'danger',
    });
    if (!ok) return;
    setClearing(true);
    try {
      const count = await clearShivirRoster(shivir.id);
      saveShivirCache(shivir.id, { roster: [] });
      showToast({ type: 'success', message: `Erased ${count} roster records.` });
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Failed to erase roster.' });
    } finally {
      setClearing(false);
    }
  };

  const exportRosterExcel = () => {
    if (!roster.length) {
      showToast({ type: 'info', message: 'Roster is empty.' });
      return;
    }
    const rows = roster.map((r) => {
      const out = {
        Unique_ID: r.uniqueId,
        Full_Name: r.fullName,
        Mandal: r.mandal || '',
        Zone_Kshetra: r.zoneKshetra || '',
        Seva_Role: r.sevaRole || '',
        Mobile_No: r.mobileNo || '',
        Status: r.status || 'Confirmed',
        Active_Card_Code: r.activeCardCode || '',
      };
      for (const col of rosterCustomCols) {
        out[col] = r.customFields?.[col] || '';
      }
      return out;
    });
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Shivir_Roster');
    XLSX.writeFile(wb, `Shivir_${shivir?.year || ''}_Roster_Database.xlsx`);
    showToast({ type: 'success', message: `Exported ${roster.length} roster records to Excel.` });
  };

  const openAddPersonModal = () => {
    setEditingMemberId(null);
    setAddingNewZone(zoneOptions.length === 0);
    setNewMember({
      uniqueId: blankRosterIds[0] || '',
      fullName: '',
      mandal: shivir?.mandals?.[0] || '',
      zoneKshetra: '',
      sevaRole: '',
      mobileNo: '',
      status: 'Walk-in',
      customFields: {},
    });
    setAddOpen(true);
  };

  const openEditPersonModal = (member) => {
    setEditingMemberId(member.uniqueId);
    const curZone = String(member.zoneKshetra || '').trim();
    setAddingNewZone(Boolean(curZone && !zoneOptions.includes(curZone)) || zoneOptions.length === 0);
    setNewMember({
      uniqueId: member.uniqueId || '',
      fullName: member.fullName || '',
      mandal: member.mandal || '',
      zoneKshetra: member.zoneKshetra || '',
      sevaRole: member.sevaRole || '',
      mobileNo: member.mobileNo || '',
      status: member.status || 'Confirmed',
      customFields: { ...(member.customFields || {}) },
    });
    setAddOpen(true);
  };

  return (
    <div className="space-y-4">
      {/* Top Action Bar */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Master Roster & ID Card Database</h3>
            <p className="text-xs text-slate-500">
              Import Excel with fixed <code className="rounded bg-slate-100 px-1 text-[11px]">Unique_ID</code>s for instant QR scanning &amp; print merge.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" onClick={downloadSampleTemplate}>
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
              Sample Excel
            </Button>
            <Button size="sm" variant="secondary" onClick={exportRosterExcel} disabled={!roster.length}>
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
              Export Excel
            </Button>
            <Button size="sm" variant="secondary" onClick={exportPrintMergeCSV} disabled={!roster.length}>
              <Download className="h-3.5 w-3.5 text-sky-600" />
              ID Merge CSV
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setStudioOpen(true)} disabled={!roster.length}>
              <Printer className="h-3.5 w-3.5 text-orange-600" />
              Bulk ID Cards Studio
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setStickerOpen(true)} disabled={!roster.length}>
              <QrCode className="h-3.5 w-3.5 text-purple-600" />
              QR Stickers (Gumming Sheet)
            </Button>
            {shivir?.requireQrToken && roster.some((r) => !r.qrToken) && canManage && (
              <Button size="sm" variant="secondary" onClick={handleGenerateMissingTokens} disabled={generatingTokens}>
                <Shield className="h-3.5 w-3.5 text-emerald-600" />
                {generatingTokens ? 'Generating…' : 'Generate QR Tokens'}
              </Button>
            )}
            {canManage && (
              <>
                <Button size="sm" variant="secondary" onClick={openAddPersonModal}>
                  <UserPlus className="h-3.5 w-3.5" />
                  Add Person
                </Button>
                <Button size="sm" variant="accent" onClick={() => fileRef.current?.click()}>
                  <Upload className="h-3.5 w-3.5" />
                  Import Excel / CSV
                </Button>
                {roster.length > 0 && (
                  <Button size="sm" variant="danger" onClick={handleClearRoster} disabled={clearing}>
                    <Trash2 className="h-3.5 w-3.5" />
                    {clearing ? 'Erasing…' : 'Clear Roster'}
                  </Button>
                )}
                <input
                  ref={fileRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={handleFilePick}
                />
              </>
            )}
          </div>
        </div>
      </Card>

      {/* Excel Import Preview + Column Mapper */}
      {previewRows && (
        <Card className="border-orange-200 bg-orange-50/40 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-semibold text-slate-900">
                Import Preview ({previewRows.length} rows · {excelHeaders.length} columns detected)
              </h4>
              {duplicateIds.length > 0 ? (
                <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-amber-700">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Duplicate Unique_IDs found in file: {duplicateIds.slice(0, 5).join(', ')}
                  {duplicateIds.length > 5 ? ` (+${duplicateIds.length - 5} more)` : ''} — later rows will overwrite earlier ones.
                </p>
              ) : (
                <p className="mt-0.5 flex items-center gap-1.5 text-xs text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Zero duplicate Unique_IDs! Extra columns auto-create Custom Columns.
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="secondary" onClick={() => { setRawExcelRows(null); setExcelHeaders([]); }}>
                Cancel
              </Button>
              <Button size="sm" variant="accent" onClick={confirmImport} disabled={importing}>
                {importing ? 'Importing…' : `Confirm Import (${previewRows.length})`}
              </Button>
            </div>
          </div>

          {/* Interactive Column Heading Mapper */}
          <div className="rounded-lg border border-orange-200/70 bg-white p-3">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Excel Column Mapping (Unrecognized headings auto-create Custom Columns)
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {excelHeaders.map((h) => (
                <div key={h} className="flex items-center justify-between gap-2 rounded border border-slate-100 bg-slate-50/70 px-2.5 py-1.5 text-xs">
                  <span className="truncate font-medium text-slate-700" title={h}>{h}</span>
                  <Select
                    value={colMapping[h] || '__custom__'}
                    onChange={(e) => setColMapping((prev) => ({ ...prev, [h]: e.target.value }))}
                    className="w-44 text-[11px]"
                  >
                    {STANDARD_FIELD_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </Select>
                </div>
              ))}
            </div>
          </div>

          <div className="max-h-56 overflow-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2">Unique ID</th>
                  <th className="px-3 py-2">Full Name</th>
                  <th className="px-3 py-2">Mandal</th>
                  <th className="px-3 py-2">Zone / City</th>
                  <th className="px-3 py-2">Seva Role</th>
                  <th className="px-3 py-2">Mobile</th>
                  {customColsInImport.map((c) => (
                    <th key={c} className="px-3 py-2 text-orange-700">{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {previewRows.slice(0, 50).map((r, i) => (
                  <tr key={`${r.uniqueId}-${i}`}>
                    <td className="px-3 py-1.5 font-mono font-semibold text-slate-900">{r.uniqueId || '—'}</td>
                    <td className="px-3 py-1.5 text-slate-800">{r.fullName || '—'}</td>
                    <td className="px-3 py-1.5 text-slate-600">{r.mandal || '—'}</td>
                    <td className="px-3 py-1.5 text-slate-600">{r.zoneKshetra || '—'}</td>
                    <td className="px-3 py-1.5 text-slate-600">{r.sevaRole || '—'}</td>
                    <td className="px-3 py-1.5 text-slate-500">{r.mobileNo || '—'}</td>
                    {customColsInImport.map((c) => (
                      <td key={c} className="px-3 py-1.5 text-slate-600">{r.customFields?.[c] || '—'}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Search & Filter */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by Unique ID, Name, Mobile, Zone…"
            className="pl-9"
          />
        </div>
        <Select
          value={mandalFilter}
          onChange={(e) => setMandalFilter(e.target.value)}
          className="w-48"
        >
          <option value="all">All Mandals ({roster.length})</option>
          {mandalOptions.map((m) => (
            <option key={m} value={m}>
              {m} ({roster.filter((r) => r.mandal === m).length})
            </option>
          ))}
        </Select>
      </div>

      {/* Roster Table */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-100 bg-slate-50/70 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Unique ID</th>
                <th className="px-4 py-2.5">Full Name</th>
                <th className="px-4 py-2.5">Mandal</th>
                <th className="px-4 py-2.5">Zone / Kshetra</th>
                <th className="px-4 py-2.5">Seva Role</th>
                <th className="px-4 py-2.5">Mobile</th>
                {rosterCustomCols.map((c) => (
                  <th key={c} className="px-4 py-2.5 text-orange-700">{c}</th>
                ))}
                {shivir?.enableKitDistribution && (
                  <th className="px-4 py-2.5">{shivir.kitLabel || 'Kit'}</th>
                )}
                <th className="px-4 py-2.5 text-right">Badge / Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRoster.length === 0 ? (
                <tr>
                  <td colSpan={7 + rosterCustomCols.length + (shivir?.enableKitDistribution ? 1 : 0)} className="px-4 py-10 text-center text-slate-400">
                    {roster.length === 0
                      ? 'No participants imported yet. Click "Import Excel / CSV" to upload your Shivir roster.'
                      : 'No matching participants found.'}
                  </td>
                </tr>
              ) : (
                filteredRoster.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                      <div>{r.uniqueId}</div>
                      {r.activeCardCode && (
                        <span className="mt-0.5 inline-block rounded bg-purple-50 px-1.5 py-0.5 text-[10px] font-medium text-purple-700">
                          Card: {r.activeCardCode}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-800">
                      {r.fullName || <span className="italic text-slate-400">Blank / Unassigned</span>}
                    </td>
                    <td className="px-4 py-2.5">
                      {r.mandal ? <Badge tone="orange">{r.mandal}</Badge> : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">{r.zoneKshetra || '—'}</td>
                    <td className="px-4 py-2.5 text-slate-600">{r.sevaRole || '—'}</td>
                    <td className="px-4 py-2.5 text-slate-500">{r.mobileNo || '—'}</td>
                    {rosterCustomCols.map((c) => (
                      <td key={c} className="px-4 py-2.5 text-slate-600">{r.customFields?.[c] || '—'}</td>
                    ))}
                    {shivir?.enableKitDistribution && (
                      <td className="px-4 py-2.5">
                        <button
                          type="button"
                          disabled={!canManage}
                          onClick={async () => {
                            if (!canManage) return;
                            await markRosterKitCollected(shivir.id, r.uniqueId, {
                              collected: !r.kitCollected,
                              collectedBy: 'Admin Roster',
                            });
                            showToast({
                              type: 'info',
                              message: `${r.fullName}: ${!r.kitCollected ? 'Marked Collected' : 'Marked Pending'}`,
                            });
                          }}
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                            r.kitCollected
                              ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                          title={canManage ? 'Click to toggle collected status' : ''}
                        >
                          {r.kitCollected ? 'Collected' : 'Pending'}
                        </button>
                      </td>
                    )}
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => openBadgePreview(r)}
                          title="Preview QR ID Badge"
                        >
                          <QrCode className="h-3.5 w-3.5 text-slate-600" />
                          QR
                        </Button>
                        {canManage && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => openLinkModal(r)}
                            title="Activate / Link Pre-Printed QR Card"
                          >
                            <Link2 className="h-3.5 w-3.5 text-purple-600" />
                            Link
                          </Button>
                        )}
                        {canManage && (
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => openEditPersonModal(r)}
                            title="Edit person details"
                          >
                            <Edit2 className="h-3.5 w-3.5 text-slate-600" />
                          </Button>
                        )}
                        {canManage && (
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => handleDelete(r)}
                            title="Remove from roster"
                          >
                            <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Add / Edit Single Person Modal */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title={editingMemberId ? `Edit Person (${editingMemberId})` : 'Add Person to Shivir Roster'}
        size="md"
      >
        <form onSubmit={handleAddSingle} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label className="block text-xs font-medium text-slate-600">Unique ID *</label>
                {!editingMemberId && blankRosterIds.length > 0 && (
                  <span className="text-[10px] font-semibold text-emerald-700">
                    {blankRosterIds.length} blank card{blankRosterIds.length > 1 ? 's' : ''} ready
                  </span>
                )}
              </div>
              <Input
                value={newMember.uniqueId}
                onChange={(e) => setNewMember({ ...newMember, uniqueId: e.target.value })}
                placeholder="e.g. BM-105"
                disabled={Boolean(editingMemberId)}
                required
              />
              {!editingMemberId && blankRosterIds.length > 0 && (
                <Select
                  value={blankRosterIds.includes(newMember.uniqueId.trim()) ? newMember.uniqueId.trim() : ''}
                  onChange={(e) => {
                    if (e.target.value) setNewMember({ ...newMember, uniqueId: e.target.value });
                  }}
                  className="mt-1.5 h-8 text-xs"
                >
                  <option value="">Pick from blank IDs ({blankRosterIds.length}) or type custom above…</option>
                  {blankRosterIds.map((id) => (
                    <option key={id} value={id}>
                      {id} (Blank / Unassigned)
                    </option>
                  ))}
                </Select>
              )}
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Full Name *</label>
              <Input
                value={newMember.fullName}
                onChange={(e) => setNewMember({ ...newMember, fullName: e.target.value })}
                placeholder="Full Name"
                required
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {formCfg.showMandal && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Mandal</label>
                <Input
                  value={newMember.mandal}
                  onChange={(e) => setNewMember({ ...newMember, mandal: e.target.value })}
                  placeholder="e.g. Bal Mandal"
                />
              </div>
            )}
            {formCfg.showZone && (
              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-600">
                    {formCfg.zoneLabel || 'Zone / Kshetra'}
                  </label>
                  {zoneOptions.length > 0 && addingNewZone && (
                    <button
                      type="button"
                      onClick={() => {
                        setAddingNewZone(false);
                        setNewMember({ ...newMember, zoneKshetra: zoneOptions[0] || '' });
                      }}
                      className="text-[11px] font-medium text-orange-600 hover:text-orange-700"
                    >
                      Choose existing
                    </button>
                  )}
                </div>
                {zoneOptions.length > 0 && !addingNewZone ? (
                  <Select
                    value={zoneOptions.includes(newMember.zoneKshetra) ? newMember.zoneKshetra : ''}
                    onChange={(e) => {
                      if (e.target.value === '__new__') {
                        setAddingNewZone(true);
                        setNewMember({ ...newMember, zoneKshetra: '' });
                      } else {
                        setNewMember({ ...newMember, zoneKshetra: e.target.value });
                      }
                    }}
                  >
                    <option value="">Select {formCfg.zoneLabel || 'Zone'}…</option>
                    {zoneOptions.map((z) => (
                      <option key={z} value={z}>
                        {z}
                      </option>
                    ))}
                    <option value="__new__">+ Add New Zone…</option>
                  </Select>
                ) : (
                  <Input
                    value={newMember.zoneKshetra}
                    onChange={(e) => setNewMember({ ...newMember, zoneKshetra: e.target.value })}
                    placeholder="Type new zone (e.g. Vaishali Nagar)"
                  />
                )}
              </div>
            )}
            {formCfg.showSevaRole && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Seva Role</label>
                <Input
                  value={newMember.sevaRole}
                  onChange={(e) => setNewMember({ ...newMember, sevaRole: e.target.value })}
                  placeholder="e.g. Karyakar / Participant"
                />
              </div>
            )}
            {formCfg.showMobile && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Mobile No</label>
                <Input
                  value={newMember.mobileNo}
                  onChange={(e) => setNewMember({ ...newMember, mobileNo: e.target.value })}
                  placeholder="10-digit mobile"
                />
              </div>
            )}
            {formCfg.showStatus && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Status</label>
                <Input
                  value={newMember.status}
                  onChange={(e) => setNewMember({ ...newMember, status: e.target.value })}
                  placeholder="Walk-in / Confirmed"
                />
              </div>
            )}
            {rosterCustomCols.map((col) => (
              <div key={col}>
                <label className="mb-1 block text-xs font-medium text-orange-700">{col}</label>
                <Input
                  value={newMember.customFields?.[col] || ''}
                  onChange={(e) =>
                    setNewMember({
                      ...newMember,
                      customFields: { ...(newMember.customFields || {}), [col]: e.target.value },
                    })
                  }
                  placeholder={col}
                />
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <Button type="button" variant="secondary" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="accent" disabled={savingMember}>
              {savingMember ? 'Saving…' : 'Save Person'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* QR ID Badge Preview Modal */}
      <Modal
        open={Boolean(badgeModal)}
        onClose={() => setBadgeModal(null)}
        title="Shivir QR ID Badge Preview"
        size="sm"
      >
        {badgeModal && (
          <div className="flex flex-col items-center text-center">
            <div className="w-64 rounded-xl border-2 border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-[10px] font-bold uppercase tracking-widest text-orange-600">
                BAPS {shivir?.year} SHIVIR
              </p>
              <p className="mt-0.5 truncate text-xs font-medium text-slate-500">{shivir?.title}</p>
              <div className="my-3 flex justify-center">
                {qrDataUrl && (
                  <img
                    src={qrDataUrl}
                    alt={badgeModal.uniqueId}
                    className="h-40 w-40 rounded border border-slate-100 bg-white p-1"
                  />
                )}
              </div>
              <p className="font-mono text-lg font-extrabold tracking-wider text-slate-900">
                {badgeModal.uniqueId}
              </p>
              <p className="mt-1 text-sm font-bold text-slate-800">{badgeModal.fullName}</p>
              <p className="text-xs text-slate-500">
                {[badgeModal.mandal, badgeModal.zoneKshetra].filter(Boolean).join(' · ')}
              </p>
              {badgeModal.sevaRole && (
                <span className="mt-2 inline-block rounded-full bg-orange-50 px-2.5 py-0.5 text-[11px] font-semibold text-orange-700">
                  {badgeModal.sevaRole}
                </span>
              )}
            </div>
            <p className="mt-3 text-[11px] text-slate-400">
              QR encodes only <code className="font-mono text-slate-600">{badgeModal.uniqueId}</code> for instant scanning.
            </p>
            <div className="mt-4 flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => window.print()}>
                <Printer className="h-3.5 w-3.5" /> Print Badge
              </Button>
              <Button size="sm" variant="primary" onClick={() => setBadgeModal(null)}>
                Done
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <BulkIdCardStudioModal
        open={studioOpen}
        onClose={() => setStudioOpen(false)}
        shivir={shivir}
        roster={filteredRoster.length ? filteredRoster : roster}
      />
      <QrStickerStudioModal
        open={stickerOpen}
        onClose={() => setStickerOpen(false)}
        shivir={shivir}
        roster={filteredRoster.length ? filteredRoster : roster}
      />

      {/* Activate / Link Pre-Printed QR Card Modal */}
      <Modal
        open={Boolean(linkModal)}
        onClose={() => setLinkModal(null)}
        title="Activate / Link Pre-Printed QR Card"
        size="sm"
      >
        {linkModal && (
          <form onSubmit={handleSaveCardLink} className="space-y-3">
            <div className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs">
              <p className="font-semibold text-slate-900">{linkModal.fullName}</p>
              <p className="text-slate-500">
                Original Unique ID: <strong className="font-mono text-slate-800">{linkModal.uniqueId}</strong>
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                All attendance continues to save under their Original Unique ID. Linking a new card deactivates any old lost card automatically.
              </p>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Pre-Printed QR Card / Sticker Code (e.g. QR-0001)
              </label>
              <Input
                value={cardCodeInput}
                onChange={(e) => setCardCodeInput(e.target.value)}
                placeholder="Scan or type QR-0001 (leave blank to unlink)"
                className="font-mono uppercase"
                autoFocus
              />
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              <Button type="button" variant="secondary" onClick={() => setLinkModal(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="accent" disabled={savingLink}>
                {savingLink ? 'Saving…' : 'Save Card Link'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
