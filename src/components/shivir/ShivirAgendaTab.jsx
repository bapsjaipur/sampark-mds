// src/components/shivir/ShivirAgendaTab.jsx
// Shivir Master Agenda & Technical Cue Sheet Builder.
// Generates an illustrative, color-coded Landscape PDF for circulation to
// Management, Speakers, Light Cabin, AV Playback Cabin, Sound, and Stage teams.

import { useState, useMemo } from 'react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  Plus, Edit2, Trash2, Printer, Clock, Lightbulb,
  MonitorPlay, Volume2, Users, Mic, ListOrdered,
} from 'lucide-react';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { Input, Select } from '../ui/Input';
import Modal from '../ui/Modal';
import {
  saveShivirAgendaItem,
  deleteShivirAgendaItem,
} from '../../services/shivirService';
import { useToast } from '../../contexts/ToastContext';
import { confirmDialog } from '../ui/ConfirmHost';

const DEPT_FILTER_OPTIONS = [
  { key: 'all', label: 'Master Cue Sheet (All Departments)' },
  { key: 'speakers', label: 'Speakers & Management Only' },
  { key: 'light', label: 'Light Cabin Focus' },
  { key: 'av', label: 'AV / Playback Cabin Focus' },
  { key: 'stage', label: 'Sound, Stage & Volunteers Focus' },
];

const EMPTY_FORM = {
  id: null,
  eventDay: 'Day 1',
  sessionId: '',
  startTime: '09:00',
  endTime: '09:30',
  title: '',
  speaker: '',
  lightCue: '',
  avCue: '',
  soundCue: '',
  stageCue: '',
  notes: '',
  order: 1,
};

export default function ShivirAgendaTab({ shivir, sessions, agenda, canManage }) {
  const { showToast } = useToast();
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [dayFilter, setDayFilter] = useState('all');
  const [pdfDept, setPdfDept] = useState('all');

  const daysList = useMemo(() => {
    const s = new Set(agenda.map((a) => a.eventDay).filter(Boolean));
    return Array.from(s).sort();
  }, [agenda]);

  const sortedAgenda = useMemo(() => {
    return agenda
      .filter((a) => dayFilter === 'all' || a.eventDay === dayFilter)
      .slice()
      .sort((a, b) => {
        const d = String(a.eventDay || '').localeCompare(String(b.eventDay || ''));
        if (d !== 0) return d;
        const t = String(a.startTime || '').localeCompare(String(b.startTime || ''));
        if (t !== 0) return t;
        return (Number(a.order) || 0) - (Number(b.order) || 0);
      });
  }, [agenda, dayFilter]);

  const openNew = () => {
    setForm({
      ...EMPTY_FORM,
      sessionId: sessions[0]?.sessionId || '',
      order: agenda.length + 1,
    });
    setModalOpen(true);
  };

  const openEdit = (item) => {
    setForm({
      id: item.id,
      eventDay: item.eventDay || 'Day 1',
      sessionId: item.sessionId || '',
      startTime: item.startTime || '',
      endTime: item.endTime || '',
      title: item.title || '',
      speaker: item.speaker || '',
      lightCue: item.lightCue || '',
      avCue: item.avCue || '',
      soundCue: item.soundCue || '',
      stageCue: item.stageCue || '',
      notes: item.notes || '',
      order: item.order || 1,
    });
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.title.trim()) return;
    setSaving(true);
    try {
      await saveShivirAgendaItem(shivir.id, form);
      showToast({ type: 'success', message: 'Agenda cue item saved.' });
      setModalOpen(false);
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Failed to save agenda item.' });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item) => {
    const ok = await confirmDialog({
      title: `Delete agenda item?`,
      message: `Remove "${item.title}" from the cue sheet.`,
      confirmText: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await deleteShivirAgendaItem(shivir.id, item.id);
      showToast({ type: 'info', message: 'Agenda item deleted.' });
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Delete failed.' });
    }
  };

  /** Generate Illustrative Landscape Circulation PDF for Cabins, Speakers & Management */
  const exportIllustrativePDF = () => {
    if (!sortedAgenda.length) {
      showToast({ type: 'info', message: 'Add at least one agenda item before generating PDF.' });
      return;
    }

    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const pageW = 297;

    // 1. Illustrative Top Header Banner
    doc.setFillColor(15, 23, 42); // Slate-900
    doc.rect(0, 0, pageW, 28, 'F');
    doc.setFillColor(234, 88, 12); // Saffron accent strip
    doc.rect(0, 28, pageW, 2, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.text(`${shivir?.title || 'Shivir'} (${shivir?.year || ''}) — Master Agenda & Cue Sheet`, 14, 12);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    const metaParts = [
      shivir?.mandals?.length ? `Mandals: ${shivir.mandals.join(', ')}` : '',
      shivir?.venue ? `Venue: ${shivir.venue}` : '',
      shivir?.startDate ? `Dates: ${shivir.startDate}${shivir.endDate ? ` to ${shivir.endDate}` : ''}` : '',
    ].filter(Boolean);
    doc.text(metaParts.join('   |   '), 14, 19);

    const deptLabel = DEPT_FILTER_OPTIONS.find((d) => d.key === pdfDept)?.label || 'Master Cue Sheet';
    doc.setFillColor(234, 88, 12);
    doc.roundedRect(14, 21.5, 95, 5, 1, 1, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text(`CIRCULATION: ${deptLabel.toUpperCase()}`, 17, 25);

    // 2. Department Legend Strip
    doc.setTextColor(71, 85, 105);
    doc.setFontSize(8);
    doc.setFont('helvetica', 'bold');
    doc.text('DEPARTMENTS:', 14, 36);
    const legend = [
      { label: 'Program / Speaker', color: [30, 41, 59] },
      { label: 'Light Cabin', color: [217, 119, 6] },
      { label: 'AV / Playback Cabin', color: [2, 132, 199] },
      { label: 'Sound / Stage / Management', color: [5, 150, 105] },
    ];
    let lx = 43;
    for (const item of legend) {
      doc.setFillColor(...item.color);
      doc.circle(lx, 35, 1.5, 'F');
      doc.setTextColor(51, 65, 85);
      doc.setFont('helvetica', 'normal');
      doc.text(item.label, lx + 3.5, 36);
      lx += 48;
    }

    // 3. Build Columns Based on Selected Department Filter
    const cols = [
      { header: 'Day / Session', dataKey: 'daySession' },
      { header: 'Timing', dataKey: 'timing' },
      { header: 'Program Segment & Speaker', dataKey: 'program' },
    ];
    if (pdfDept === 'all' || pdfDept === 'light') {
      cols.push({ header: 'Light Cabin Cue', dataKey: 'light' });
    }
    if (pdfDept === 'all' || pdfDept === 'av') {
      cols.push({ header: 'AV / Playback Cabin Cue', dataKey: 'av' });
    }
    if (pdfDept === 'all' || pdfDept === 'stage' || pdfDept === 'speakers') {
      cols.push({ header: 'Sound, Stage & Management', dataKey: 'stage' });
    }

    const rows = sortedAgenda.map((item) => ({
      daySession: `${item.eventDay || 'Day 1'}${item.sessionId ? `\n[${item.sessionId}]` : ''}`,
      timing: `${item.startTime || '—'}\nto\n${item.endTime || '—'}`,
      program: [
        item.title,
        item.speaker ? `Speaker/Lead: ${item.speaker}` : '',
        item.notes ? `Note: ${item.notes}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      light: item.lightCue || '—',
      av: item.avCue || '—',
      stage: [
        item.soundCue ? `Sound: ${item.soundCue}` : '',
        item.stageCue ? `Stage/Mgmt: ${item.stageCue}` : '',
      ]
        .filter(Boolean)
        .join('\n') || '—',
    }));

    autoTable(doc, {
      startY: 40,
      columns: cols,
      body: rows,
      theme: 'grid',
      styles: {
        fontSize: 8.5,
        cellPadding: 3,
        valign: 'top',
        lineColor: [226, 232, 240],
        lineWidth: 0.25,
      },
      headStyles: {
        fillColor: [30, 41, 59],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8.5,
      },
      columnStyles: {
        daySession: { cellWidth: 26, fontStyle: 'bold', fillColor: [248, 250, 252] },
        timing: { cellWidth: 20, halign: 'center', fontStyle: 'bold' },
        program: { cellWidth: pdfDept === 'all' ? 62 : 95 },
        light: { fillColor: [255, 251, 235] },
        av: { fillColor: [240, 249, 255] },
        stage: { fillColor: [236, 253, 245] },
      },
      didDrawPage: (data) => {
        const pageCount = doc.internal.getNumberOfPages();
        doc.setFontSize(7.5);
        doc.setTextColor(148, 163, 184);
        doc.text(
          `${shivir?.title || 'Shivir'} (${shivir?.year || ''}) · For Management, Speakers, Light Cabin, AV Playback & Stage Teams`,
          14,
          203
        );
        doc.text(`Page ${data.pageNumber} of ${pageCount}`, pageW - 14, 203, { align: 'right' });
      },
    });

    doc.save(`Shivir_${shivir?.year || ''}_Agenda_${pdfDept}.pdf`);
    showToast({ type: 'success', message: 'Generated illustrative Agenda & Cue Sheet PDF.' });
  };

  return (
    <div className="space-y-4">
      {/* Top Controls */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Shivir Agenda &amp; Cabin Cue Sheet</h3>
            <p className="text-xs text-slate-500">
              Plan minute-by-minute segments with dedicated cues for Management, Speakers, Light Cabin, AV Playback &amp; Stage.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={pdfDept}
              onChange={(e) => setPdfDept(e.target.value)}
              className="w-56 text-xs"
            >
              {DEPT_FILTER_OPTIONS.map((o) => (
                <option key={o.key} value={o.key}>{o.label}</option>
              ))}
            </Select>
            <Button size="sm" variant="primary" onClick={exportIllustrativePDF} disabled={!sortedAgenda.length}>
              <Printer className="h-3.5 w-3.5" />
              Print Illustrative PDF
            </Button>
            {canManage && (
              <Button size="sm" variant="accent" onClick={openNew}>
                <Plus className="h-3.5 w-3.5" />
                Add Cue Item
              </Button>
            )}
          </div>
        </div>

        {daysList.length > 1 && (
          <div className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-100 pt-3">
            <button
              onClick={() => setDayFilter('all')}
              className={`rounded-full px-3 py-1 text-xs font-medium ${
                dayFilter === 'all' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
              }`}
            >
              All Days ({agenda.length})
            </button>
            {daysList.map((d) => (
              <button
                key={d}
                onClick={() => setDayFilter(d)}
                className={`rounded-full px-3 py-1 text-xs font-medium ${
                  dayFilter === d ? 'bg-orange-600 text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {d}
              </button>
            ))}
          </div>
        )}
      </Card>

      {/* Agenda Timeline Cards */}
      {sortedAgenda.length === 0 ? (
        <Card className="p-8 text-center">
          <ListOrdered className="mx-auto h-8 w-8 text-slate-300" />
          <p className="mt-2 text-sm font-medium text-slate-700">No agenda cues added yet</p>
          <p className="mt-1 text-xs text-slate-400">
            Add segments with Light, AV Playback, Sound &amp; Stage cues to circulate a master PDF to all teams.
          </p>
        </Card>
      ) : (
        <div className="space-y-3">
          {sortedAgenda.map((item) => (
            <Card key={item.id} className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="slate">{item.eventDay || 'Day 1'}</Badge>
                    {item.sessionId && <Badge tone="orange">{item.sessionId}</Badge>}
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700">
                      <Clock className="h-3.5 w-3.5 text-slate-400" />
                      {item.startTime || '—'} – {item.endTime || '—'}
                    </span>
                  </div>
                  <h4 className="text-sm font-bold text-slate-900">{item.title}</h4>
                  {item.speaker && (
                    <p className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                      <Mic className="h-3.5 w-3.5 text-orange-500" />
                      Speaker / Lead: {item.speaker}
                    </p>
                  )}
                </div>

                {canManage && (
                  <div className="flex items-center gap-1">
                    <Button size="icon" variant="ghost" onClick={() => openEdit(item)} title="Edit cue">
                      <Edit2 className="h-3.5 w-3.5" />
                    </Button>
                    <Button size="icon" variant="ghost" onClick={() => handleDelete(item)} title="Delete cue">
                      <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                    </Button>
                  </div>
                )}
              </div>

              {/* Department Cue Grid */}
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-lg border border-amber-100 bg-amber-50/50 p-2.5 text-xs">
                  <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-amber-700">
                    <Lightbulb className="h-3 w-3" /> Light Cabin
                  </p>
                  <p className="mt-1 text-slate-700">{item.lightCue || '—'}</p>
                </div>
                <div className="rounded-lg border border-sky-100 bg-sky-50/50 p-2.5 text-xs">
                  <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-sky-700">
                    <MonitorPlay className="h-3 w-3" /> AV / Playback
                  </p>
                  <p className="mt-1 text-slate-700">{item.avCue || '—'}</p>
                </div>
                <div className="rounded-lg border border-purple-100 bg-purple-50/50 p-2.5 text-xs">
                  <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-purple-700">
                    <Volume2 className="h-3 w-3" /> Sound / Mic
                  </p>
                  <p className="mt-1 text-slate-700">{item.soundCue || '—'}</p>
                </div>
                <div className="rounded-lg border border-emerald-100 bg-emerald-50/50 p-2.5 text-xs">
                  <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                    <Users className="h-3 w-3" /> Stage &amp; Management
                  </p>
                  <p className="mt-1 text-slate-700">{item.stageCue || '—'}</p>
                </div>
              </div>
              {item.notes && (
                <p className="mt-2 text-[11px] text-slate-500">
                  <strong>Note:</strong> {item.notes}
                </p>
              )}
            </Card>
          ))}
        </div>
      )}

      {/* Add / Edit Agenda Cue Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={form.id ? 'Edit Agenda Cue' : 'Add Agenda & Cabin Cue'}
        size="lg"
      >
        <form onSubmit={handleSave} className="space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Day</label>
              <Select value={form.eventDay} onChange={(e) => setForm({ ...form, eventDay: e.target.value })}>
                <option value="Day 1">Day 1</option>
                <option value="Day 2">Day 2</option>
                <option value="Day 3">Day 3</option>
                <option value="Day 4">Day 4</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Session</label>
              <Select value={form.sessionId} onChange={(e) => setForm({ ...form, sessionId: e.target.value })}>
                <option value="">General</option>
                {sessions.map((s) => (
                  <option key={s.id} value={s.sessionId}>{s.sessionId} · {s.sessionName}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Start Time</label>
              <Input type="time" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">End Time</label>
              <Input type="time" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Program Segment Title *</label>
              <Input
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="e.g. Deep Pragatya & Opening Stuti"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Speaker / Presenter / Lead</label>
              <Input
                value={form.speaker}
                onChange={(e) => setForm({ ...form, speaker: e.target.value })}
                placeholder="e.g. Pujya Sant / Karyakar Name"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-amber-700">Light Cabin Cue</label>
              <Input
                value={form.lightCue}
                onChange={(e) => setForm({ ...form, lightCue: e.target.value })}
                placeholder="e.g. Hall 20% dim, warm spot on podium"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-sky-700">AV / Playback Cabin Cue</label>
              <Input
                value={form.avCue}
                onChange={(e) => setForm({ ...form, avCue: e.target.value })}
                placeholder="e.g. Play Intro_2026.mp4, then PPT Slide 1-10"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-purple-700">Sound / Mic Cue</label>
              <Input
                value={form.soundCue}
                onChange={(e) => setForm({ ...form, soundCue: e.target.value })}
                placeholder="e.g. 2 Cordless + Podium mic live"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-700">Stage / Management / Other Dept Cue</label>
              <Input
                value={form.stageCue}
                onChange={(e) => setForm({ ...form, stageCue: e.target.value })}
                placeholder="e.g. 4 volunteers ready at Stage Left with Deep"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Additional Notes</label>
            <Input
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Any special transition or coordination note"
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" variant="accent" disabled={saving}>
              {saving ? 'Saving…' : 'Save Cue'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
