// src/components/shivir/ShivirAgendaTab.jsx
// Shivir Master Agenda & Technical Cue Sheet Builder.
// Generates an illustrative, color-coded Landscape PDF for circulation to
// Management, Speakers, Light Cabin, AV Playback Cabin, Sound, and Stage teams.

import { useState, useMemo, useRef } from 'react';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  Plus, Edit2, Trash2, Printer, Clock, Lightbulb,
  MonitorPlay, Volume2, Users, Mic, ListOrdered, GripVertical, ArrowUp, ArrowDown, Sparkles,
  FileSpreadsheet, Upload, Download,
} from 'lucide-react';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { Input, Select } from '../ui/Input';
import Modal from '../ui/Modal';
import {
  saveShivirAgendaItem,
  deleteShivirAgendaItem,
  saveShivirAgendaBatch,
  clearShivirAgenda,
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

const AGENDA_TEMPLATES = {
  inaugural: {
    label: 'Opening / Inaugural Session (5 cues)',
    items: [
      { eventDay: 'Day 1', startTime: '09:00', endTime: '09:15', title: 'Welcome & Seating Assembly', speaker: 'MC / Anchor', lightCue: 'Full Hall Lights 100%', avCue: 'Display Welcome Loop Slide + Soft Instrumental', soundCue: '1 Anchor Cordless Mic Live', stageCue: 'Volunteers guide guests to front rows' },
      { eventDay: 'Day 1', startTime: '09:15', endTime: '09:30', title: 'Deep Pragatya & Opening Stuti', speaker: 'Pujya Santo / Dignitaries', lightCue: 'Hall 30% Dim, Warm Spot on Deep', avCue: 'Show Shloka Slide on LED', soundCue: 'Choir / Stuti Track + Podium Mic', stageCue: '4 volunteers ready at Stage Left with Deep & Matchbox' },
      { eventDay: 'Day 1', startTime: '09:30', endTime: '10:15', title: 'Keynote Pravachan', speaker: 'Pujya Sant', lightCue: 'Podium Spot 100%, Hall 60%', avCue: 'Speaker Name Lower-Third + Keynote PPT', soundCue: 'Podium Mic + Backup Collar Mic', stageCue: 'Keep water & timer card ready' },
      { eventDay: 'Day 1', startTime: '10:15', endTime: '10:45', title: 'Theme AV & Group Activity', speaker: 'Activity Lead', lightCue: 'Hall Dark (10%) during Video, then 100%', avCue: 'Play Theme_Video.mp4 (Full Audio)', soundCue: 'Mute Stage Mics during Video, 2 Cordless Ready', stageCue: 'Distribute activity sheets' },
      { eventDay: 'Day 1', startTime: '10:45', endTime: '11:00', title: 'Aarti, Announcements & Break', speaker: 'MC / Coordinator', lightCue: 'Full Bright Hall Lights', avCue: 'Next Session Timing Slide', soundCue: 'Aarti Track + Anchor Mic', stageCue: 'Open Exit Gates & Tea Counters' },
    ],
  },
  fullday: {
    label: 'Full-Day Seminar Schedule (7 cues)',
    items: [
      { eventDay: 'Day 1', startTime: '08:30', endTime: '09:00', title: 'Registration & Morning Prathana', speaker: 'Gate & Choir Team', lightCue: 'Full Hall Lights', avCue: 'Welcome Banner + Schedule Slide', soundCue: 'Prathana Audio Track', stageCue: 'Gate QR Scanners Active' },
      { eventDay: 'Day 1', startTime: '09:00', endTime: '10:15', title: 'Morning Session 1: Keynote', speaker: 'Main Speaker', lightCue: 'Stage Spot 100%, Hall 70%', avCue: 'Session 1 PPT Slides', soundCue: 'Podium + Collar Mic', stageCue: 'Stage Timer 5m warning' },
      { eventDay: 'Day 1', startTime: '10:15', endTime: '10:45', title: 'Tea / Alpahar Break', speaker: 'Prasad Team', lightCue: 'Full Hall Lights', avCue: 'Countdown Timer Slide (30m)', soundCue: 'Background Bhajan Loop', stageCue: 'Direct crowd to Dining Hall' },
      { eventDay: 'Day 1', startTime: '10:45', endTime: '12:00', title: 'Interactive Workshop & Q&A', speaker: 'Panel / Moderators', lightCue: 'Full Stage + Audience Lights 80%', avCue: 'Q&A Topic Slide', soundCue: '3 Panel Mics + 2 Audience Runners', stageCue: '2 volunteers with cordless mics in aisles' },
      { eventDay: 'Day 1', startTime: '12:00', endTime: '14:00', title: 'Lunch & Vishram', speaker: 'Prasad Team', lightCue: 'Hall Dim 30%', avCue: 'Afternoon Session Reminder Slide', soundCue: 'Mute All Stage Mics', stageCue: 'Open Dining Counters' },
      { eventDay: 'Day 1', startTime: '14:00', endTime: '15:30', title: 'Afternoon Cultural / Skit & Pravachan', speaker: 'Youth / Bal Mandal', lightCue: 'Color Wash + Follow Spot for Skit', avCue: 'Skit SFX & Backdrop Visuals', soundCue: '4 Headsets / Lapels for Actors', stageCue: 'Props ready at Left & Right Wings' },
      { eventDay: 'Day 1', startTime: '15:30', endTime: '16:15', title: 'Sankalp & Closing Blessings', speaker: 'Senior Coordinator', lightCue: 'Warm Stage + Full Hall', avCue: 'Sankalp Pledge Slide', soundCue: 'Podium Mic + Closing Stuti', stageCue: 'Distribute Shivir Kit / Prasad at Exit' },
    ],
  },
  cultural: {
    label: 'Cultural, Drama & AV Session (5 cues)',
    items: [
      { eventDay: 'Day 1', startTime: '18:00', endTime: '18:15', title: 'Opening Bhajan & Introduction', speaker: 'Sangeet Mandal', lightCue: 'Warm Amber Wash on Stage', avCue: 'Evening Theme Graphic', soundCue: 'Tabla / Harmonium + 2 Vocal Mics', stageCue: 'Clear stage front for drama props' },
      { eventDay: 'Day 1', startTime: '18:15', endTime: '18:50', title: 'Stage Drama / Skit', speaker: 'Drama Team', lightCue: 'Blackout between scenes, Blue/Red cues per script', avCue: 'Play Scene SFX + Backdrop Video', soundCue: '5 Actor Mics (check battery)', stageCue: 'Stage crew moves props during 10s blackout' },
      { eventDay: 'Day 1', startTime: '18:50', endTime: '19:10', title: 'Documentary AV Playback', speaker: 'AV Team', lightCue: 'Full Blackout (0%)', avCue: 'Play Documentary_Final.mp4', soundCue: 'Mute all stage mics, Boost AV L/R', stageCue: 'Keep doors closed during video' },
      { eventDay: 'Day 1', startTime: '19:10', endTime: '19:40', title: 'Blessings & Reflections', speaker: 'Pujya Sant', lightCue: 'Warm White Stage Spot', avCue: 'Static Logo Slide', soundCue: 'Podium Mic Live', stageCue: 'Asan / Chair ready on center stage' },
      { eventDay: 'Day 1', startTime: '19:40', endTime: '20:00', title: 'Felicitation & Closing', speaker: 'MC', lightCue: 'Full Bright Hall', avCue: 'Thank You Slide', soundCue: '2 Cordless Mics', stageCue: 'Gifts / Mementos ready at Stage Right' },
    ],
  },
};

function timeToMins(t) {
  if (!t || !String(t).includes(':')) return null;
  const [h, m] = String(t).split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

function minsToTime(total) {
  const clamped = ((total % 1440) + 1440) % 1440;
  const h = String(Math.floor(clamped / 60)).padStart(2, '0');
  const m = String(clamped % 60).padStart(2, '0');
  return `${h}:${m}`;
}

function parseExcelTime(val) {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'number' && !Number.isNaN(val)) {
    const frac = val % 1;
    const totalMins = Math.round(frac * 1440);
    return minsToTime(totalMins);
  }
  const s = String(val).trim();
  const ampm = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)$/i);
  if (ampm) {
    let h = Number(ampm[1]);
    const m = Number(ampm[2]);
    const mer = ampm[3].toUpperCase();
    if (mer === 'PM' && h < 12) h += 12;
    if (mer === 'AM' && h === 12) h = 0;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  const hm = s.match(/^(\d{1,2}):(\d{2})/);
  if (hm) {
    return `${String(Number(hm[1])).padStart(2, '0')}:${hm[2]}`;
  }
  return s;
}

function normalizeSessionId(val) {
  let s = String(val || '').trim();
  if (!s) return '';
  // Convert Devanagari digits ०-९ to 0-9
  s = s.replace(/[\u0966-\u096F]/g, (ch) => String(ch.charCodeAt(0) - 0x0966));
  // Convert Hindi session prefix स1 -> S1
  s = s.replace(/^स\s*/i, 'S');
  return s;
}

function mapExcelRowToCue(rawRow, idx) {
  const norm = {};
  for (const [k, v] of Object.entries(rawRow || {})) {
    const key = String(k || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    norm[key] = v;
  }
  const pick = (...keys) => {
    for (const k of keys) {
      if (norm[k] !== undefined && norm[k] !== null && String(norm[k]).trim() !== '') {
        return String(norm[k]).trim();
      }
    }
    return '';
  };
  const pickRaw = (...keys) => {
    for (const k of keys) {
      if (norm[k] !== undefined && norm[k] !== null && norm[k] !== '') return norm[k];
    }
    return '';
  };

  return {
    eventDay: pick('eventday', 'day', 'date') || 'Day 1',
    sessionId: normalizeSessionId(pick('sessionid', 'session', 'sessioncode')),
    startTime: parseExcelTime(pickRaw('starttime', 'start', 'from', 'timefrom')),
    endTime: parseExcelTime(pickRaw('endtime', 'end', 'to', 'timeto')),
    title: pick('segmenttitle', 'title', 'segment', 'program', 'topic', 'agendaitem', 'cue'),
    speaker: pick('speakerlead', 'speaker', 'lead', 'anchor', 'mc', 'presenter'),
    lightCue: pick('lightcabincue', 'lightcue', 'light', 'lighting', 'lights'),
    avCue: pick('avplaybackcue', 'avcue', 'av', 'playback', 'video', 'led', 'ppt'),
    soundCue: pick('soundmiccue', 'soundcue', 'sound', 'audio', 'mic', 'mics'),
    stageCue: pick('stagevolunteerscue', 'stagecue', 'stage', 'volunteers', 'props'),
    notes: pick('managementnotes', 'notes', 'note', 'remarks', 'remark'),
    order: Number(pick('order', 'sr', 'srno', 'seq')) || idx + 1,
  };
}

const MONTH_NAME_MAP = {
  jan: 1, january: 1, जनवरी: 1,
  feb: 2, february: 2, फरवरी: 2, फ़रवरी: 2,
  mar: 3, march: 3, मार्च: 3,
  apr: 4, april: 4, अप्रैल: 4,
  may: 5, मई: 5,
  jun: 6, june: 6, जून: 6,
  jul: 7, july: 7, जुलाई: 7,
  aug: 8, august: 8, अगस्त: 8,
  sep: 9, sept: 9, september: 9, सितंबर: 9, सितम्बर: 9,
  oct: 10, october: 10, अक्टूबर: 10,
  nov: 11, november: 11, नवंबर: 11, नवम्बर: 11,
  dec: 12, december: 12, दिसंबर: 12, दिसम्बर: 12,
};

function parseDaySortKey(eventDay) {
  const s = String(eventDay || '').trim();
  if (!s) return { type: 2, num: 0, text: '' };

  // 1. ISO date YYYY-MM-DD
  const iso = s.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) {
    return { type: 0, num: Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])), text: s };
  }
  // 2. DD/MM/YYYY or DD-MM-YYYY
  const dmy = s.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (dmy) {
    const yr = Number(dmy[3]) < 100 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
    return { type: 0, num: Date.UTC(yr, Number(dmy[2]) - 1, Number(dmy[1])), text: s };
  }
  // 3. "25 दिसंबर 2026" or "25 Dec 2026"
  const named = s.match(/(\d{1,2})\s+([^\s\d,-]+)(?:\s*,?\s*(\d{4}))?/i);
  if (named) {
    const mNum = MONTH_NAME_MAP[named[2].toLowerCase()];
    if (mNum) {
      const yr = named[3] ? Number(named[3]) : new Date().getFullYear();
      return { type: 0, num: Date.UTC(yr, mNum - 1, Number(named[1])), text: s };
    }
  }
  // 4. Hindi/English day ordinals ("प्रथम", "द्वितीय", "तृतीय", "Day 1", etc.)
  const ordinals = [
    [/प्रथम|पहला|\b1st\b/i, 1],
    [/द्वितीय|दूसरा|\b2nd\b/i, 2],
    [/तृतीय|तीसरा|\b3rd\b/i, 3],
    [/चतुर्थ|चौथा|\b4th\b/i, 4],
    [/पंचम|पांचवा|\b5th\b/i, 5],
  ];
  for (const [re, n] of ordinals) {
    if (re.test(s)) return { type: 1, num: n, text: s };
  }
  const dayNum = s.match(/\d+/);
  if (dayNum) return { type: 1, num: Number(dayNum[0]), text: s };

  return { type: 2, num: 0, text: s };
}

function compareEventDays(aDay, bDay) {
  const a = parseDaySortKey(aDay);
  const b = parseDaySortKey(bDay);
  if (a.type !== b.type) return a.type - b.type;
  if (a.num !== b.num) return a.num - b.num;
  return a.text.localeCompare(b.text, undefined, { numeric: true });
}

export default function ShivirAgendaTab({ shivir, sessions, agenda, canManage }) {
  const { showToast } = useToast();
  const fileInputRef = useRef(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [dayFilter, setDayFilter] = useState('all');
  const [pdfDept, setPdfDept] = useState('all');
  const [autoShiftTime, setAutoShiftTime] = useState(true);
  const [draggedId, setDraggedId] = useState(null);
  const [tplKey, setTplKey] = useState('');
  const [importPreview, setImportPreview] = useState(null);
  const [importMode, setImportMode] = useState('append'); // 'append' | 'replace'
  const [importing, setImporting] = useState(false);

  const daysList = useMemo(() => {
    const s = new Set(agenda.map((a) => a.eventDay).filter(Boolean));
    return Array.from(s).sort(compareEventDays);
  }, [agenda]);

  const sortedAgenda = useMemo(() => {
    return agenda
      .filter((a) => dayFilter === 'all' || a.eventDay === dayFilter)
      .slice()
      .sort((a, b) => {
        const d = compareEventDays(a.eventDay, b.eventDay);
        if (d !== 0) return d;
        const ta = timeToMins(a.startTime);
        const tb = timeToMins(b.startTime);
        if (ta !== null && tb !== null && ta !== tb) return ta - tb;
        const o = (Number(a.order) || 0) - (Number(b.order) || 0);
        if (o !== 0) return o;
        return String(a.startTime || '').localeCompare(String(b.startTime || ''));
      });
  }, [agenda, dayFilter]);

  const handleLoadTemplate = async (key) => {
    const tpl = AGENDA_TEMPLATES[key];
    if (!tpl) return;
    setTplKey('');
    const baseOrder = agenda.length;
    const defaultSid = sessions[0]?.sessionId || '';
    const targetDay = dayFilter !== 'all' ? dayFilter : 'Day 1';
    const items = tpl.items.map((item, idx) => ({
      ...item,
      eventDay: targetDay,
      sessionId: defaultSid,
      order: baseOrder + idx + 1,
    }));
    try {
      await saveShivirAgendaBatch(shivir.id, items);
      showToast({ type: 'success', message: `Added ${items.length} cues from "${tpl.label}". Edit anytime!` });
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Failed to load template.' });
    }
  };

  const applyReorder = async (fromIdx, toIdx) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || toIdx >= sortedAgenda.length) return;
    const list = sortedAgenda.slice();
    const [moved] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, moved);

    // Group by eventDay to preserve order & optionally recalculate sequential timings
    const byDay = new Map();
    for (const item of list) {
      const day = item.eventDay || 'Day 1';
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day).push(item);
    }

    const updates = [];
    for (const [, dayItems] of byDay.entries()) {
      let cursorMins = timeToMins(dayItems[0]?.startTime) ?? 9 * 60;
      dayItems.forEach((it, idx) => {
        const sM = timeToMins(it.startTime);
        const eM = timeToMins(it.endTime);
        const duration = sM !== null && eM !== null && eM > sM ? eM - sM : 20;
        let nextStart = it.startTime;
        let nextEnd = it.endTime;
        if (autoShiftTime) {
          nextStart = minsToTime(cursorMins);
          nextEnd = minsToTime(cursorMins + duration);
          cursorMins += duration;
        }
        updates.push({
          ...it,
          startTime: nextStart,
          endTime: nextEnd,
          order: idx + 1,
        });
      });
    }

    try {
      await saveShivirAgendaBatch(shivir.id, updates);
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Failed to reorder cues.' });
    }
  };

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
      daySession: `${item.eventDay || 'Day 1'}${item.sessionId ? `\n[${normalizeSessionId(item.sessionId)}]` : ''}`,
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

  const downloadSampleAgendaExcel = () => {
    const sampleRows = AGENDA_TEMPLATES.inaugural.items.map((it, idx) => ({
      'Order': idx + 1,
      'Event Day': it.eventDay,
      'Session ID': sessions[0]?.sessionId || 'S1',
      'Start Time': it.startTime,
      'End Time': it.endTime,
      'Segment / Title': it.title,
      'Speaker / Lead': it.speaker,
      'Light Cabin Cue': it.lightCue,
      'AV / Playback Cue': it.avCue,
      'Sound / Mic Cue': it.soundCue,
      'Stage / Volunteers Cue': it.stageCue,
      'Management Notes': idx === 0 ? 'Doors open 15 mins prior' : '',
    }));
    const instructions = [
      { Field: 'Event Day', Format: 'e.g. Day 1, Day 2', Notes: 'Used to group and filter multi-day Shivir schedules.' },
      { Field: 'Session ID', Format: 'e.g. S1, S2 (optional)', Notes: 'Links the cue to a Shivir session.' },
      { Field: 'Start Time / End Time', Format: 'HH:MM (24h) or Excel Time', Notes: 'e.g. 09:00 or 9:00 AM — auto-parsed on import.' },
      { Field: 'Segment / Title', Format: 'Required text', Notes: 'Rows without a Segment / Title are skipped.' },
      { Field: 'Cabin Cues', Format: 'Light, AV, Sound, Stage', Notes: 'Leave blank if a department has no cue for that segment.' },
    ];
    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.json_to_sheet(sampleRows);
    ws1['!cols'] = [
      { wch: 7 }, { wch: 11 }, { wch: 11 }, { wch: 11 }, { wch: 11 },
      { wch: 28 }, { wch: 20 }, { wch: 28 }, { wch: 30 }, { wch: 26 }, { wch: 28 }, { wch: 24 },
    ];
    const ws2 = XLSX.utils.json_to_sheet(instructions);
    ws2['!cols'] = [{ wch: 22 }, { wch: 26 }, { wch: 52 }];
    XLSX.utils.book_append_sheet(wb, ws1, 'Agenda_Cue_Sheet');
    XLSX.utils.book_append_sheet(wb, ws2, 'Instructions');
    XLSX.writeFile(wb, `Shivir_Agenda_CueSheet_Sample.xlsx`);
    showToast({ type: 'success', message: 'Downloaded sample Agenda & Cue Sheet Excel template.' });
  };

  const exportAgendaExcel = () => {
    if (!sortedAgenda.length) return;
    const rows = sortedAgenda.map((a, idx) => ({
      'Order': idx + 1,
      'Event Day': a.eventDay || 'Day 1',
      'Session ID': normalizeSessionId(a.sessionId),
      'Start Time': a.startTime || '',
      'End Time': a.endTime || '',
      'Segment / Title': a.title || '',
      'Speaker / Lead': a.speaker || '',
      'Light Cabin Cue': a.lightCue || '',
      'AV / Playback Cue': a.avCue || '',
      'Sound / Mic Cue': a.soundCue || '',
      'Stage / Volunteers Cue': a.stageCue || '',
      'Management Notes': a.notes || '',
    }));
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [
      { wch: 7 }, { wch: 11 }, { wch: 11 }, { wch: 11 }, { wch: 11 },
      { wch: 28 }, { wch: 20 }, { wch: 28 }, { wch: 30 }, { wch: 26 }, { wch: 28 }, { wch: 24 },
    ];
    XLSX.utils.book_append_sheet(wb, ws, 'Agenda_Cue_Sheet');
    XLSX.writeFile(wb, `Shivir_${shivir?.year || ''}_Agenda_CueSheet.xlsx`);
    showToast({ type: 'success', message: `Exported ${rows.length} agenda cue(s) to Excel.` });
  };

  const handleAgendaExcelFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const sheetName = wb.SheetNames[0];
      const rawRows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: '' });
      const parsed = rawRows
        .map((r, idx) => mapExcelRowToCue(r, idx))
        .filter((c) => c.title);
      if (!parsed.length) {
        showToast({
          type: 'error',
          message: 'No valid cue rows found. Ensure a "Segment / Title" (or "Title") column is filled.',
        });
        return;
      }
      setImportMode(agenda.length > 0 ? 'append' : 'replace');
      setImportPreview({ fileName: file.name, rows: parsed });
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Could not read Excel file.' });
    }
  };

  const confirmImportAgenda = async () => {
    if (!importPreview?.rows?.length) return;
    setImporting(true);
    try {
      if (importMode === 'replace' && agenda.length > 0) {
        await clearShivirAgenda(shivir.id);
      }
      const startOrder = importMode === 'replace' ? 1 : agenda.length + 1;
      const items = importPreview.rows.map((r, idx) => ({
        ...r,
        order: startOrder + idx,
      }));
      await saveShivirAgendaBatch(shivir.id, items);
      showToast({
        type: 'success',
        message: `Imported ${items.length} agenda cue(s) (${importMode === 'replace' ? 'replaced existing' : 'appended'}).`,
      });
      setImportPreview(null);
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Failed to import agenda cues.' });
    } finally {
      setImporting(false);
    }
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
            <Button size="sm" variant="secondary" onClick={exportAgendaExcel} disabled={!sortedAgenda.length}>
              <Download className="h-3.5 w-3.5 text-emerald-600" />
              Export Excel
            </Button>
            {canManage && (
              <>
                <Button size="sm" variant="secondary" onClick={downloadSampleAgendaExcel} title="Download Sample Excel Template">
                  <FileSpreadsheet className="h-3.5 w-3.5 text-sky-600" />
                  Sample Excel
                </Button>
                <Button size="sm" variant="secondary" onClick={() => fileInputRef.current?.click()}>
                  <Upload className="h-3.5 w-3.5 text-orange-600" />
                  Import Excel
                </Button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleAgendaExcelFile}
                  className="hidden"
                />
                <Select
                  value={tplKey}
                  onChange={(e) => handleLoadTemplate(e.target.value)}
                  className="w-52 text-xs"
                >
                  <option value="">+ Load Frequent Template…</option>
                  {Object.entries(AGENDA_TEMPLATES).map(([k, v]) => (
                    <option key={k} value={k}>{v.label}</option>
                  ))}
                </Select>
                <Button size="sm" variant="accent" onClick={openNew}>
                  <Plus className="h-3.5 w-3.5" />
                  Add Cue Item
                </Button>
              </>
            )}
          </div>
        </div>

        {canManage && sortedAgenda.length > 1 && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs">
            <span className="text-slate-500">
              Drag cards by the grip handle (or use ↑ / ↓) to reorder sequence.
            </span>
            <label className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={autoShiftTime}
                onChange={(e) => setAutoShiftTime(e.target.checked)}
              />
              Auto-adjust timings when reordered
            </label>
          </div>
        )}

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
          {sortedAgenda.map((item, idx) => (
            <Card
              key={item.id}
              draggable={canManage}
              onDragStart={() => setDraggedId(item.id)}
              onDragOver={(e) => {
                if (canManage) e.preventDefault();
              }}
              onDrop={() => {
                if (!canManage || !draggedId || draggedId === item.id) return;
                const fromIdx = sortedAgenda.findIndex((x) => x.id === draggedId);
                setDraggedId(null);
                if (fromIdx !== -1) applyReorder(fromIdx, idx);
              }}
              className={`p-4 transition-all ${draggedId === item.id ? 'opacity-50 ring-2 ring-orange-400' : ''}`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  {canManage && (
                    <div className="mt-0.5 cursor-grab active:cursor-grabbing text-slate-300 hover:text-slate-500" title="Drag to reorder">
                      <GripVertical className="h-4 w-4" />
                    </div>
                  )}
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="slate">{item.eventDay || 'Day 1'}</Badge>
                      {item.sessionId && <Badge tone="orange">{normalizeSessionId(item.sessionId)}</Badge>}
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
                </div>

                {canManage && (
                  <div className="flex items-center gap-1">
                    <Button
                      size="icon"
                      variant="ghost"
                      disabled={idx === 0}
                      onClick={() => applyReorder(idx, idx - 1)}
                      title="Move up"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      disabled={idx === sortedAgenda.length - 1}
                      onClick={() => applyReorder(idx, idx + 1)}
                      title="Move down"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </Button>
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

      {/* Excel Import Preview Modal */}
      <Modal
        open={Boolean(importPreview)}
        onClose={() => setImportPreview(null)}
        title={`Import Agenda from Excel (${importPreview?.rows?.length || 0} cues)`}
        size="xl"
      >
        {importPreview && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <span>
                File: <strong className="text-slate-900">{importPreview.fileName}</strong> ·{' '}
                <strong className="text-emerald-700">{importPreview.rows.length}</strong> valid cue(s) parsed
              </span>
              {agenda.length > 0 && (
                <div className="flex items-center gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
                    <input
                      type="radio"
                      name="agendaImportMode"
                      checked={importMode === 'append'}
                      onChange={() => setImportMode('append')}
                    />
                    Append to Existing ({agenda.length})
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-rose-700">
                    <input
                      type="radio"
                      name="agendaImportMode"
                      checked={importMode === 'replace'}
                      onChange={() => setImportMode('replace')}
                    />
                    Replace All Existing
                  </label>
                </div>
              )}
            </div>

            <div className="max-h-72 overflow-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-100 text-[10px] uppercase text-slate-600">
                  <tr>
                    <th className="px-2.5 py-2">Day</th>
                    <th className="px-2.5 py-2">Time</th>
                    <th className="px-2.5 py-2">Segment / Title</th>
                    <th className="px-2.5 py-2">Speaker</th>
                    <th className="px-2.5 py-2">Light</th>
                    <th className="px-2.5 py-2">AV</th>
                    <th className="px-2.5 py-2">Sound</th>
                    <th className="px-2.5 py-2">Stage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {importPreview.rows.map((r, i) => (
                    <tr key={i}>
                      <td className="px-2.5 py-1.5 whitespace-nowrap">{r.eventDay}</td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap font-mono">{r.startTime || '—'}–{r.endTime || '—'}</td>
                      <td className="px-2.5 py-1.5 font-medium text-slate-900">{r.title}</td>
                      <td className="px-2.5 py-1.5 text-slate-600">{r.speaker || '—'}</td>
                      <td className="px-2.5 py-1.5 text-amber-800">{r.lightCue || '—'}</td>
                      <td className="px-2.5 py-1.5 text-sky-800">{r.avCue || '—'}</td>
                      <td className="px-2.5 py-1.5 text-purple-800">{r.soundCue || '—'}</td>
                      <td className="px-2.5 py-1.5 text-emerald-800">{r.stageCue || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              <Button type="button" variant="secondary" onClick={() => setImportPreview(null)}>
                Cancel
              </Button>
              <Button type="button" variant="accent" onClick={confirmImportAgenda} disabled={importing}>
                {importing ? 'Importing…' : `Import ${importPreview.rows.length} Cue(s)`}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
