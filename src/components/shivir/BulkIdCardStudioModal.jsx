// src/components/shivir/BulkIdCardStudioModal.jsx
// 100% client-side Variable Data Printing (VDP) ID Card Studio (0 Firebase reads).
// Upload a blank single ID card template (PNG/JPG), position QR + Excel fields on one
// card, auto-shrink long names/cities/addresses to fit, and impose onto A4 / A3 / 12x18 / 13x19 sheets.

import { useState, useEffect, useMemo, useRef } from 'react';
import QRCode from 'qrcode';
import jsPDF from 'jspdf';
import {
  Upload, Printer, RotateCcw, Image as ImageIcon, Eye, ExternalLink,
  AlignLeft, AlignCenter, AlignRight, AlignJustify,
} from 'lucide-react';
import Modal from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';
import { getQrPayload } from '../../services/shivirService';
import { getShivirTemplateKey } from './ShivirSettingsTab';
import PrintGuideTip from './PrintGuideTip';
import { useToast } from '../../contexts/ToastContext';

const SHEET_PRESETS = {
  A4: { label: 'A4 (210 × 297 mm)', w: 210, h: 297 },
  '12x18': { label: '12 × 18 in (304.8 × 457.2 mm)', w: 304.8, h: 457.2 },
  '13x19': { label: '13 × 19 in (330.2 × 482.6 mm)', w: 330.2, h: 482.6 },
  A3: { label: 'A3 (297 × 420 mm)', w: 297, h: 420 },
  Letter: { label: 'Letter (215.9 × 279.4 mm)', w: 215.9, h: 279.4 },
  custom: { label: 'Custom Sheet Size (mm)…', w: 210, h: 297 },
};

const LAYOUT_STORAGE_KEY = 'mds_shivir_id_card_layout_v1';

const DEFAULT_FIELDS = {
  qr: { enabled: true, x: 6, y: 18, sizeMm: 22 },
  uniqueId: { enabled: true, label: 'Unique ID', x: 17, y: 80, maxW: 26, fontSize: 10, color: '#0f172a', bold: true, align: 'center' },
  fullName: { enabled: true, label: 'Full Name', x: 35, y: 30, maxW: 52, fontSize: 11, color: '#0f172a', bold: true, align: 'left' },
  mandal: { enabled: true, label: 'Mandal', x: 35, y: 44, maxW: 52, fontSize: 8.5, color: '#ea580c', bold: true, align: 'left' },
  zoneKshetra: { enabled: true, label: 'City / Zone / Address', x: 35, y: 57, maxW: 52, fontSize: 8, color: '#475569', bold: false, align: 'left' },
  sevaRole: { enabled: true, label: 'Seva Role', x: 35, y: 70, maxW: 52, fontSize: 8, color: '#334155', bold: true, align: 'left' },
  mobileNo: { enabled: false, label: 'Mobile No', x: 35, y: 83, maxW: 52, fontSize: 7.5, color: '#64748b', bold: false, align: 'left' },
};

const DEFAULT_SETTINGS = {
  sheetKey: '12x18',
  customSheetW: 304.8,
  customSheetH: 457.2,
  cardW: 86,
  cardH: 54,
  marginX: 10,
  marginY: 10,
  gapX: 4,
  gapY: 4,
  bleedMm: 0,
  cropMarks: true,
  fields: DEFAULT_FIELDS,
};

function loadSavedSettings() {
  try {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      fields: {
        ...DEFAULT_FIELDS,
        ...(parsed.fields || {}),
      },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

const BUILTIN_PDF_FONTS = new Set(['helvetica', 'times', 'courier']);

const FONT_OPTIONS = [
  { value: 'helvetica', label: 'Helvetica (Standard Sans)', css: 'Helvetica, Arial, sans-serif' },
  { value: 'Poppins', label: 'Poppins (Modern Sans)', css: '"Poppins", sans-serif' },
  { value: 'Montserrat', label: 'Montserrat (Geometric)', css: '"Montserrat", sans-serif' },
  { value: 'times', label: 'Times (Classic Serif)', css: '"Times New Roman", serif' },
  { value: 'courier', label: 'Courier (Monospace)', css: '"Courier New", monospace' },
  { value: 'Great Vibes', label: 'Great Vibes (Calligraphy)', css: '"Great Vibes", cursive' },
  { value: 'Dancing Script', label: 'Dancing Script (Calligraphy)', css: '"Dancing Script", cursive' },
  { value: 'Pacifico', label: 'Pacifico (Bold Script)', css: '"Pacifico", cursive' },
  { value: 'Cinzel', label: 'Cinzel (Royal Engraved)', css: '"Cinzel", serif' },
  { value: 'Playfair Display', label: 'Playfair Display (Editorial)', css: '"Playfair Display", serif' },
];

function getFontCss(fontKey) {
  return FONT_OPTIONS.find((f) => f.value === fontKey)?.css || 'Helvetica, Arial, sans-serif';
}

/** Draws professional print-shop corner crop marks outside each card (never touches card artwork) */
function drawCornerCropMarks(doc, x, y, w, h, len = 2.5, offset = 0.6) {
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.15);
  // Top-left
  doc.line(x - offset - len, y, x - offset, y);
  doc.line(x, y - offset - len, x, y - offset);
  // Top-right
  doc.line(x + w + offset, y, x + w + offset + len, y);
  doc.line(x + w, y - offset - len, x + w, y - offset);
  // Bottom-left
  doc.line(x - offset - len, y + h, x - offset, y + h);
  doc.line(x, y + h + offset, x, y + h + offset + len);
  // Bottom-right
  doc.line(x + w + offset, y + h, x + w + offset + len, y + h);
  doc.line(x + w, y + h + offset, x + w, y + h + offset + len);
}

/** Auto-shrink font size in jsPDF for built-in vector fonts, supporting left/center/right/justify inside [xMm, xMm + maxWidthMm] */
function drawAutoFitText(doc, text, xMm, yMm, maxWidthMm, basePt, minPt = 5.5, align = 'left') {
  const str = String(text || '').trim();
  if (!str) return;
  let pt = basePt;
  doc.setFontSize(pt);
  while (pt > minPt && doc.getTextWidth(str) > maxWidthMm) {
    pt -= 0.5;
    doc.setFontSize(pt);
  }
  let finalStr = str;
  if (doc.getTextWidth(finalStr) > maxWidthMm) {
    while (finalStr.length > 3 && doc.getTextWidth(`${finalStr}…`) > maxWidthMm) {
      finalStr = finalStr.slice(0, -1);
    }
    finalStr = `${finalStr}…`;
  }
  if (align === 'center') {
    doc.text(finalStr, xMm + maxWidthMm / 2, yMm, { align: 'center' });
  } else if (align === 'right') {
    doc.text(finalStr, xMm + maxWidthMm, yMm, { align: 'right' });
  } else if (align === 'justify') {
    doc.text(finalStr, xMm, yMm, { align: 'justify', maxWidth: maxWidthMm });
  } else {
    doc.text(finalStr, xMm, yMm, { align: 'left' });
  }
}

/** High-DPI canvas renderer for Calligraphy & Google Fonts in jsPDF (zero compression) */
function drawAutoFitCustomFont(doc, text, xMm, yMm, maxWidthMm, basePt, fontFamily, bold, color, align = 'left') {
  const str = String(text || '').trim();
  if (!str) return;

  const pxPerMm = 16; // ~406 DPI crisp text
  const maxPx = Math.max(20, maxWidthMm * pxPerMm);
  const ptToPx = (pt) => (pt * 0.352778) * pxPerMm;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  let pt = basePt;
  const minPt = 5.5;
  const weight = bold ? '700' : '400';

  ctx.font = `${weight} ${ptToPx(pt)}px ${getFontCss(fontFamily)}`;
  while (pt > minPt && ctx.measureText(str).width > maxPx) {
    pt -= 0.5;
    ctx.font = `${weight} ${ptToPx(pt)}px ${getFontCss(fontFamily)}`;
  }

  let finalStr = str;
  if (ctx.measureText(finalStr).width > maxPx) {
    while (finalStr.length > 3 && ctx.measureText(`${finalStr}…`).width > maxPx) {
      finalStr = finalStr.slice(0, -1);
    }
    finalStr = `${finalStr}…`;
  }

  const fontPx = ptToPx(pt);
  const measuredW = ctx.measureText(finalStr).width;
  const boxW = Math.ceil(Math.max(maxPx, measuredW)) + 12;
  const textH = Math.ceil(fontPx * 1.5);
  canvas.width = boxW;
  canvas.height = textH;

  ctx.font = `${weight} ${fontPx}px ${getFontCss(fontFamily)}`;
  ctx.fillStyle = color || '#0f172a';
  ctx.textBaseline = 'alphabetic';
  const baselineY = Math.ceil(fontPx * 1.05);

  const words = finalStr.split(/\s+/);
  if (align === 'justify' && words.length > 1 && measuredW < maxPx * 0.96) {
    const wordsW = words.reduce((acc, w) => acc + ctx.measureText(w).width, 0);
    const space = (maxPx - wordsW) / (words.length - 1);
    let cx = 4;
    for (const w of words) {
      ctx.fillText(w, cx, baselineY);
      cx += ctx.measureText(w).width + space;
    }
  } else if (align === 'center') {
    ctx.textAlign = 'center';
    ctx.fillText(finalStr, maxPx / 2 + 4, baselineY);
  } else if (align === 'right') {
    ctx.textAlign = 'right';
    ctx.fillText(finalStr, maxPx + 4, baselineY);
  } else {
    ctx.fillText(finalStr, 4, baselineY);
  }

  const imgW = boxW / pxPerMm;
  const imgH = textH / pxPerMm;
  const drawY = yMm - baselineY / pxPerMm;
  doc.addImage(canvas.toDataURL('image/png'), 'PNG', xMm, drawY, imgW, imgH, undefined, 'NONE');
}

export default function BulkIdCardStudioModal({ open, onClose, shivir, roster }) {
  const { showToast } = useToast();
  const tplInputRef = useRef(null);
  const backTplInputRef = useRef(null);

  const [settings, setSettings] = useState(loadSavedSettings);
  const [templateDataUrl, setTemplateDataUrl] = useState('');
  const [templateFormat, setTemplateFormat] = useState('PNG');
  const [backTemplateDataUrl, setBackTemplateDataUrl] = useState('');
  const [backTemplateFormat, setBackTemplateFormat] = useState('PNG');
  const [activeFieldKey, setActiveFieldKey] = useState('fullName');
  const [sampleIdx, setSampleIdx] = useState(0);
  const [sampleQrUrl, setSampleQrUrl] = useState('');
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState(0);
  const [previewingSheet, setPreviewingSheet] = useState(false);
  const cardBoxRef = useRef(null);
  const draggingKeyRef = useRef(null);

  useEffect(() => {
    if (!open || templateDataUrl || !shivir?.id) return;
    try {
      const saved = localStorage.getItem(getShivirTemplateKey(shivir.id));
      if (saved) {
        setTemplateDataUrl(saved);
        setTemplateFormat(saved.startsWith('data:image/jpeg') ? 'JPEG' : 'PNG');
      }
    } catch {
      // ignore
    }
  }, [open, shivir?.id, templateDataUrl]);

  useEffect(() => {
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore storage quota errors
    }
  }, [settings]);

  const samplePerson = roster[sampleIdx] || {
    uniqueId: 'BM-001',
    fullName: 'Sample Karyakar Name',
    mandal: shivir?.mandals?.[0] || 'Bal Mandal',
    zoneKshetra: 'Vaishali Nagar, Jaipur',
    sevaRole: 'Sanchalak',
    mobileNo: '9876543210',
  };

  useEffect(() => {
    if (!open || templateDataUrl || !shivir?.id) return;
    try {
      const saved = localStorage.getItem(getShivirTemplateKey(shivir.id));
      if (saved) {
        setTemplateDataUrl(saved);
        setTemplateFormat(saved.startsWith('data:image/jpeg') ? 'JPEG' : 'PNG');
      }
    } catch {
      // ignore
    }
  }, [open, shivir?.id, templateDataUrl]);

  useEffect(() => {
    if (!open) return;
    QRCode.toDataURL(getQrPayload(samplePerson, shivir) || 'BM-001', {
      width: 180,
      margin: 1,
      errorCorrectionLevel: 'M',
    })
      .then(setSampleQrUrl)
      .catch(() => setSampleQrUrl(''));
  }, [open, samplePerson, shivir]);

  const sheet = useMemo(() => {
    if (settings.sheetKey === 'custom') {
      return {
        label: 'Custom',
        w: Math.max(40, Number(settings.customSheetW) || 210),
        h: Math.max(40, Number(settings.customSheetH) || 297),
      };
    }
    return SHEET_PRESETS[settings.sheetKey] || SHEET_PRESETS.A4;
  }, [settings.sheetKey, settings.customSheetW, settings.customSheetH]);

  // Calculate how many cards fit on the chosen sheet with margins & gaps
  const grid = useMemo(() => {
    const usableW = Math.max(10, sheet.w - settings.marginX * 2);
    const usableH = Math.max(10, sheet.h - settings.marginY * 2);
    const cols = Math.max(1, Math.floor((usableW + settings.gapX) / (settings.cardW + settings.gapX)));
    const rows = Math.max(1, Math.floor((usableH + settings.gapY) / (settings.cardH + settings.gapY)));
    const perPage = cols * rows;
    const totalPages = Math.max(1, Math.ceil(roster.length / perPage));
    return { cols, rows, perPage, totalPages };
  }, [sheet, settings.marginX, settings.marginY, settings.gapX, settings.gapY, settings.cardW, settings.cardH, roster.length]);

  const handleTemplateUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setTemplateDataUrl(String(reader.result || ''));
      setTemplateFormat(file.type.includes('jpeg') || file.type.includes('jpg') ? 'JPEG' : 'PNG');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleBackTemplateUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setBackTemplateDataUrl(String(reader.result || ''));
      setBackTemplateFormat(file.type.includes('jpeg') || file.type.includes('jpg') ? 'JPEG' : 'PNG');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  /** Generates a ready-to-test blank Shivir ID card template PNG on canvas */
  const useSampleBlankTemplate = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 1016; // ~300 DPI for 86mm x 54mm
    canvas.height = 638;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // White background
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Top Saffron Header
    ctx.fillStyle = '#ea580c';
    ctx.fillRect(0, 0, canvas.width, 96);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText(`BAPS ${shivir?.year || '2026'} SHIVIR`, 36, 52);
    ctx.font = '20px sans-serif';
    ctx.fillStyle = '#ffedd5';
    ctx.fillText(String(shivir?.title || 'Annual Seminar Pass').slice(0, 48), 36, 80);

    // Subtle QR Zone Box on Left
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 3;
    ctx.strokeRect(42, 120, 270, 270);

    // Bottom Accent Bar
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, canvas.height - 28, canvas.width, 28);

    setTemplateDataUrl(canvas.toDataURL('image/png'));
    setTemplateFormat('PNG');
    showToast({ type: 'success', message: 'Loaded sample blank ID card template.' });
  };

  const customCols = useMemo(() => {
    const set = new Set(Array.isArray(shivir?.customColumns) ? shivir.customColumns : []);
    for (const r of roster) {
      if (r.customFields) Object.keys(r.customFields).forEach((k) => set.add(k));
    }
    return Array.from(set);
  }, [shivir?.customColumns, roster]);

  const allTextKeys = useMemo(
    () => ['uniqueId', 'fullName', 'mandal', 'zoneKshetra', 'sevaRole', 'mobileNo', ...customCols.map((c) => `custom:${c}`)],
    [customCols]
  );

  const getFieldCfg = (key) => {
    if (settings.fields[key]) return settings.fields[key];
    return {
      enabled: false,
      label: key.replace(/^custom:/, ''),
      x: 35,
      y: 85,
      maxW: 52,
      fontSize: 8,
      color: '#334155',
      bold: false,
      align: 'left',
    };
  };

  const updateField = (key, patch) => {
    setSettings((prev) => ({
      ...prev,
      fields: {
        ...prev.fields,
        [key]: { ...getFieldCfg(key), ...patch },
      },
    }));
  };

  /** Drag-and-drop & click-to-place cursor handler on the card preview */
  const moveFieldToPointer = (clientX, clientY, key) => {
    const box = cardBoxRef.current;
    if (!box || !key) return;
    const rect = box.getBoundingClientRect();
    const xPct = Math.round(Math.max(0, Math.min(98, ((clientX - rect.left) / rect.width) * 100)) * 10) / 10;
    const yPct = Math.round(Math.max(2, Math.min(98, ((clientY - rect.top) / rect.height) * 100)) * 10) / 10;
    updateField(key, { x: xPct, y: yPct });
  };

  const buildPdfDoc = async (list, { showMarginGuide = false } = {}) => {
    const doc = new jsPDF({
      unit: 'mm',
      format: [sheet.w, sheet.h],
      orientation: sheet.w > sheet.h ? 'landscape' : 'portrait',
      compress: false,
    });

    const { cols, perPage } = grid;
    const { cardW, cardH, marginX, marginY, gapX, gapY, bleedMm = 0, cropMarks, fields } = settings;
    const bleed = Math.max(0, Number(bleedMm) || 0);

    const renderMirroredBackPage = (countOnPage) => {
      doc.addPage([sheet.w, sheet.h]);
      doc.setFillColor(255, 255, 255);
      doc.rect(0, 0, sheet.w, sheet.h, 'F');
      for (let j = 0; j < countOnPage; j++) {
        const col = j % cols;
        const row = Math.floor(j / cols);
        // Mirror column horizontally for duplex alignment
        const mCol = cols - 1 - col;
        const bx = marginX + mCol * (cardW + gapX);
        const by = marginY + row * (cardH + gapY);
        doc.addImage(
          backTemplateDataUrl,
          backTemplateFormat,
          bx - bleed,
          by - bleed,
          cardW + bleed * 2,
          cardH + bleed * 2,
          undefined,
          'NONE'
        );
        if (cropMarks) drawCornerCropMarks(doc, bx, by, cardW, cardH);
      }
    };

    for (let i = 0; i < list.length; i++) {
      if (i % 20 === 0) {
        setProgress(i + 1);
        await new Promise((r) => setTimeout(r, 0));
      }
      const idxOnPage = i % perPage;
      if (i > 0 && idxOnPage === 0) {
        if (backTemplateDataUrl) renderMirroredBackPage(perPage);
        doc.addPage([sheet.w, sheet.h]);
      }

      if (idxOnPage === 0) {
        // Solid white full-sheet background so CorelDRAW/Illustrator reads exact sheet MediaBox
        doc.setFillColor(255, 255, 255);
        doc.rect(0, 0, sheet.w, sheet.h, 'F');
        if (showMarginGuide) {
          doc.setDrawColor(56, 189, 248);
          doc.setLineDashPattern([2, 2], 0);
          doc.rect(marginX, marginY, sheet.w - marginX * 2, sheet.h - marginY * 2);
          doc.setLineDashPattern([], 0);
        }
      }

      const col = idxOnPage % cols;
      const row = Math.floor(idxOnPage / cols);
      const x = marginX + col * (cardW + gapX);
      const y = marginY + row * (cardH + gapY);

      if (templateDataUrl) {
        doc.addImage(
          templateDataUrl,
          templateFormat,
          x - bleed,
          y - bleed,
          cardW + bleed * 2,
          cardH + bleed * 2,
          undefined,
          'NONE'
        );
      } else {
        doc.setFillColor(255, 255, 255);
        doc.rect(x, y, cardW, cardH, 'F');
      }

      if (cropMarks) {
        drawCornerCropMarks(doc, x, y, cardW, cardH);
      }

      const person = list[i];

      if (fields.qr.enabled) {
        const qrUrl = await QRCode.toDataURL(getQrPayload(person, shivir), {
          width: 600,
          margin: 1,
          errorCorrectionLevel: 'M',
        });
        const qx = x + (fields.qr.x / 100) * cardW;
        const qy = y + (fields.qr.y / 100) * cardH;
        doc.addImage(qrUrl, 'PNG', qx, qy, fields.qr.sizeMm, fields.qr.sizeMm, undefined, 'NONE');
      }

      for (const k of allTextKeys) {
        const f = getFieldCfg(k);
        if (!f?.enabled) continue;
        const val = k.startsWith('custom:') ? person.customFields?.[k.slice(7)] : person[k];
        if (!val) continue;

        const tx = x + (f.x / 100) * cardW;
        const ty = y + (f.y / 100) * cardH;
        const fontKey = f.fontFamily || 'helvetica';
        if (BUILTIN_PDF_FONTS.has(fontKey)) {
          doc.setTextColor(f.color || '#0f172a');
          doc.setFont(fontKey, f.bold ? 'bold' : 'normal');
          drawAutoFitText(doc, val, tx, ty, f.maxW || 40, f.fontSize || 9, 5.5, f.align || 'left');
        } else {
          drawAutoFitCustomFont(
            doc,
            val,
            tx,
            ty,
            f.maxW || 40,
            f.fontSize || 9,
            fontKey,
            Boolean(f.bold),
            f.color || '#0f172a',
            f.align || 'left'
          );
        }
      }
    }
    if (backTemplateDataUrl && list.length > 0) {
      const rem = list.length % perPage || perPage;
      renderMirroredBackPage(rem);
    }
    return doc;
  };

  const handlePreviewOneSheet = async () => {
    if (!roster.length) {
      showToast({ type: 'info', message: 'Roster is empty.' });
      return;
    }
    setPreviewingSheet(true);
    try {
      const sampleList = roster.slice(0, grid.perPage);
      const doc = await buildPdfDoc(sampleList, { showMarginGuide: true });
      const blobUrl = doc.output('bloburl');
      window.open(blobUrl, '_blank', 'noopener,noreferrer');
    } catch (err) {
      showToast({ type: 'error', message: `Preview failed: ${err?.message || err}` });
    } finally {
      setPreviewingSheet(false);
    }
  };

  const handleGeneratePDF = async () => {
    if (!roster.length) {
      showToast({ type: 'info', message: 'Roster is empty.' });
      return;
    }
    setGenerating(true);
    setProgress(0);
    try {
      const doc = await buildPdfDoc(roster, { showMarginGuide: false });
      doc.save(`Shivir_${shivir?.year || ''}_ID_Cards_${roster.length}.pdf`);
      showToast({
        type: 'success',
        message: `Generated ${roster.length} ID cards across ${grid.totalPages} ${settings.sheetKey} sheet(s).`,
      });
    } catch (err) {
      showToast({ type: 'error', message: `PDF generation failed: ${err?.message || err}` });
    } finally {
      setGenerating(false);
    }
  };

  const activeField = getFieldCfg(activeFieldKey);
  const cardAspect = settings.cardW / settings.cardH;

  return (
    <Modal open={open} onClose={onClose} title="Bulk ID Card Print Studio (Client-Side · 0 Firebase Reads)" size="lg">
      <div className="space-y-4">
        {/* Step 1: Upload Template + Sheet Setup */}
        <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-100 bg-slate-50/70 p-3 sm:grid-cols-2">
          <div className="space-y-2">
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              1. Blank ID Card Template (PNG / JPG)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary" onClick={() => tplInputRef.current?.click()}>
                <Upload className="h-3.5 w-3.5" />
                {templateDataUrl ? 'Change Template' : 'Upload Blank Card'}
              </Button>
              <Button size="sm" variant="secondary" onClick={useSampleBlankTemplate}>
                <ImageIcon className="h-3.5 w-3.5 text-orange-600" />
                Use Sample Card
              </Button>
              {templateDataUrl && (
                <Button size="sm" variant="ghost" onClick={() => setTemplateDataUrl('')}>
                  Clear
                </Button>
              )}
              <Button size="sm" variant="secondary" onClick={() => backTplInputRef.current?.click()}>
                <Upload className="h-3.5 w-3.5 text-purple-600" />
                {backTemplateDataUrl ? 'Change Back Side' : 'Back Side (Duplex)'}
              </Button>
              {backTemplateDataUrl && (
                <Button size="sm" variant="ghost" onClick={() => setBackTemplateDataUrl('')}>
                  Clear Back
                </Button>
              )}
              <input
                ref={tplInputRef}
                type="file"
                accept="image/png,image/jpeg,image/jpg"
                className="hidden"
                onChange={handleTemplateUpload}
              />
              <input
                ref={backTplInputRef}
                type="file"
                accept="image/png,image/jpeg,image/jpg"
                className="hidden"
                onChange={handleBackTemplateUpload}
              />
            </div>
            <p className="text-[11px] text-slate-400">
              Upload your blank ID card background; fields &amp; QR will overlay onto every card.
            </p>
          </div>

          <div className="space-y-2">
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              2. Print Sheet &amp; Imposition Grid
            </label>
            <Select
              value={settings.sheetKey}
              onChange={(e) => setSettings((p) => ({ ...p, sheetKey: e.target.value }))}
              className="text-xs"
            >
              {Object.entries(SHEET_PRESETS).map(([k, v]) => (
                <option key={k} value={k}>{v.label}</option>
              ))}
            </Select>
            <p className="text-[11px] font-medium text-emerald-700">
              Fits {grid.cols} × {grid.rows} = <strong>{grid.perPage} cards/sheet</strong> ({grid.totalPages} pages for {roster.length} people)
            </p>
            {settings.sheetKey === 'custom' && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div>
                  <label className="block text-[10px] text-slate-500">Sheet W (mm)</label>
                  <Input
                    type="number"
                    step="0.5"
                    value={settings.customSheetW}
                    onChange={(e) => setSettings((p) => ({ ...p, customSheetW: Number(e.target.value) || 100 }))}
                    className="text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-500">Sheet H (mm)</label>
                  <Input
                    type="number"
                    step="0.5"
                    value={settings.customSheetH}
                    onChange={(e) => setSettings((p) => ({ ...p, customSheetH: Number(e.target.value) || 100 }))}
                    className="text-xs"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Card Size, Margins, Gaps & Bleed */}
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-7">
          <div>
            <label className="block text-[10px] font-medium text-slate-500">Card W (mm)</label>
            <Input
              type="number"
              step="0.5"
              value={settings.cardW}
              onChange={(e) => setSettings((p) => ({ ...p, cardW: Number(e.target.value) || 50 }))}
              className="text-xs"
            />
          </div>
          <div>
            <label className="block text-[10px] font-medium text-slate-500">Card H (mm)</label>
            <Input
              type="number"
              step="0.5"
              value={settings.cardH}
              onChange={(e) => setSettings((p) => ({ ...p, cardH: Number(e.target.value) || 50 }))}
              className="text-xs"
            />
          </div>
          <div>
            <label className="flex items-center text-[10px] font-medium text-slate-500">
              Margin X (mm) <PrintGuideTip type="margin" />
            </label>
            <Input
              type="number"
              step="0.5"
              value={settings.marginX}
              onChange={(e) => setSettings((p) => ({ ...p, marginX: Number(e.target.value) || 0 }))}
              className="text-xs"
            />
          </div>
          <div>
            <label className="flex items-center text-[10px] font-medium text-slate-500">
              Margin Y (mm) <PrintGuideTip type="margin" />
            </label>
            <Input
              type="number"
              step="0.5"
              value={settings.marginY}
              onChange={(e) => setSettings((p) => ({ ...p, marginY: Number(e.target.value) || 0 }))}
              className="text-xs"
            />
          </div>
          <div>
            <label className="flex items-center text-[10px] font-medium text-slate-500">
              Gap X (mm) <PrintGuideTip type="gap" />
            </label>
            <Input
              type="number"
              step="0.5"
              value={settings.gapX}
              onChange={(e) => setSettings((p) => ({ ...p, gapX: Number(e.target.value) || 0 }))}
              className="text-xs"
            />
          </div>
          <div>
            <label className="flex items-center text-[10px] font-medium text-slate-500">
              Gap Y (mm) <PrintGuideTip type="gap" />
            </label>
            <Input
              type="number"
              step="0.5"
              value={settings.gapY}
              onChange={(e) => setSettings((p) => ({ ...p, gapY: Number(e.target.value) || 0 }))}
              className="text-xs"
            />
          </div>
          <div>
            <label className="flex items-center text-[10px] font-medium text-slate-500">
              Bleed (mm) <PrintGuideTip type="bleed" />
            </label>
            <Input
              type="number"
              step="0.5"
              min="0"
              max="5"
              value={settings.bleedMm ?? 0}
              onChange={(e) => setSettings((p) => ({ ...p, bleedMm: Number(e.target.value) || 0 }))}
              className="text-xs"
            />
          </div>
        </div>

        {/* Interactive Single Card Preview + Field Position Editor */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left: Live Card Preview */}
          <div className="lg:col-span-7 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Eye className="h-3.5 w-3.5 text-orange-600" />
                Single Card Preview
              </span>
              {roster.length > 0 && (
                <div className="flex items-center gap-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setSampleIdx((i) => (i - 1 + roster.length) % roster.length)}
                    className="rounded border border-slate-200 bg-white px-2 py-0.5 font-medium text-slate-600 hover:bg-slate-50"
                  >
                    ‹ Prev
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={roster.length}
                    value={sampleIdx + 1}
                    onChange={(e) => {
                      const n = parseInt(e.target.value, 10);
                      if (!Number.isNaN(n) && n >= 1 && n <= roster.length) {
                        setSampleIdx(n - 1);
                      }
                    }}
                    className="w-12 rounded border border-slate-200 bg-white px-1 py-0.5 text-center font-mono text-[11px] text-slate-800"
                    title="Jump to person number"
                  />
                  <span className="text-slate-400">/ {roster.length}</span>
                  <button
                    type="button"
                    onClick={() => setSampleIdx((i) => (i + 1) % roster.length)}
                    className="rounded border border-slate-200 bg-white px-2 py-0.5 font-medium text-orange-600 hover:bg-orange-50"
                  >
                    Next ›
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center justify-center rounded-lg border border-slate-200 bg-slate-100 p-4">
              <div
                ref={cardBoxRef}
                onPointerMove={(e) => {
                  if (draggingKeyRef.current) {
                    moveFieldToPointer(e.clientX, e.clientY, draggingKeyRef.current);
                  }
                }}
                onPointerUp={() => { draggingKeyRef.current = null; }}
                onPointerLeave={() => { draggingKeyRef.current = null; }}
                onClick={(e) => {
                  if (e.target === e.currentTarget || e.target.tagName === 'IMG' && e.target.alt === 'Card Template') {
                    moveFieldToPointer(e.clientX, e.clientY, activeFieldKey);
                  }
                }}
                className="relative overflow-hidden rounded border border-slate-300 bg-white shadow-sm select-none cursor-crosshair touch-none"
                style={{
                  width: '100%',
                  maxWidth: '340px',
                  aspectRatio: `${cardAspect}`,
                }}
              >
                {templateDataUrl ? (
                  <img src={templateDataUrl} alt="Card Template" draggable={false} className="h-full w-full object-fill pointer-events-none" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-slate-200 pointer-events-none">
                    <ImageIcon className="h-10 w-10" />
                  </div>
                )}

                {/* QR Overlay */}
                {settings.fields.qr.enabled && sampleQrUrl && (
                  <img
                    src={sampleQrUrl}
                    alt="QR"
                    draggable={false}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setActiveFieldKey('qr');
                      draggingKeyRef.current = 'qr';
                    }}
                    className={`absolute cursor-grab active:cursor-grabbing bg-white ${activeFieldKey === 'qr' ? 'ring-2 ring-orange-500' : ''}`}
                    style={{
                      left: `${settings.fields.qr.x}%`,
                      top: `${settings.fields.qr.y}%`,
                      width: `${(settings.fields.qr.sizeMm / settings.cardW) * 100}%`,
                      aspectRatio: '1',
                    }}
                  />
                )}

                {/* Text Overlays with Max-Width Boundary Box */}
                {allTextKeys.map((k) => {
                  const f = getFieldCfg(k);
                  if (!f?.enabled) return null;
                  const val = k.startsWith('custom:')
                    ? samplePerson.customFields?.[k.slice(7)] || `[${k.slice(7)}]`
                    : samplePerson[k] || '';
                  const isSel = activeFieldKey === k;
                  return (
                    <div
                      key={k}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setActiveFieldKey(k);
                        draggingKeyRef.current = k;
                      }}
                      className={`absolute cursor-grab active:cursor-grabbing truncate leading-none px-0.5 ${
                        isSel ? 'border border-dashed border-orange-500 bg-orange-500/10' : ''
                      }`}
                      style={{
                        left: `${f.x}%`,
                        top: `${f.y}%`,
                        transform: 'translate(0, -80%)',
                        width: `${(f.maxW / settings.cardW) * 100}%`,
                        textAlign: f.align || 'left',
                        fontSize: `${Math.max(7, f.fontSize * 1.1)}px`,
                        fontFamily: getFontCss(f.fontFamily || 'helvetica'),
                        fontWeight: f.bold ? 700 : 400,
                        color: f.color,
                      }}
                    >
                      {val}
                    </div>
                  );
                })}
              </div>
            </div>
            <p className="text-[11px] text-slate-400">
              Drag any QR/text directly on the card, or click anywhere on the card to place the selected field.
            </p>
          </div>

          {/* Right: Field Controls */}
          <div className="lg:col-span-5 space-y-3 rounded-lg border border-slate-100 p-3">
            <div className="flex items-center justify-between">
              <Select
                value={activeFieldKey}
                onChange={(e) => setActiveFieldKey(e.target.value)}
                className="text-xs font-semibold"
              >
                <option value="qr">QR Code (Unique ID)</option>
                <option value="uniqueId">Unique ID Text</option>
                <option value="fullName">Full Name (Auto-fit)</option>
                <option value="mandal">Mandal (Auto-fit)</option>
                <option value="zoneKshetra">City / Zone / Address (Auto-fit)</option>
                <option value="sevaRole">Seva Role (Auto-fit)</option>
                <option value="mobileNo">Mobile No (Auto-fit)</option>
                {customCols.map((c) => (
                  <option key={c} value={`custom:${c}`}>Custom: {c} (Auto-fit)</option>
                ))}
              </Select>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setSettings(DEFAULT_SETTINGS)}
                title="Reset layout to defaults"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </Button>
            </div>

            {activeField && (
              <div className="space-y-2.5 text-xs">
                <label className="flex items-center gap-2 font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={activeField.enabled}
                    onChange={(e) => updateField(activeFieldKey, { enabled: e.target.checked })}
                  />
                  Show on ID Card
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10px] text-slate-500">X Position (%)</label>
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      value={activeField.x}
                      onChange={(e) => updateField(activeFieldKey, { x: Number(e.target.value) })}
                      className="text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500">Y Position (%)</label>
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      value={activeField.y}
                      onChange={(e) => updateField(activeFieldKey, { y: Number(e.target.value) })}
                      className="text-xs"
                    />
                  </div>
                </div>

                {activeFieldKey === 'qr' ? (
                  <div>
                    <label className="text-[10px] text-slate-500">QR Size (mm, ≥18mm recommended)</label>
                    <Input
                      type="number"
                      min="10"
                      max="50"
                      value={activeField.sizeMm}
                      onChange={(e) => updateField('qr', { sizeMm: Number(e.target.value) || 18 })}
                      className="text-xs"
                    />
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="text-[10px] text-slate-500">Font Style (Standard &amp; Calligraphy)</label>
                      <Select
                        value={activeField.fontFamily || 'helvetica'}
                        onChange={(e) => updateField(activeFieldKey, { fontFamily: e.target.value })}
                        className="text-xs"
                      >
                        {FONT_OPTIONS.map((fo) => (
                          <option key={fo.value} value={fo.value}>{fo.label}</option>
                        ))}
                      </Select>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10px] text-slate-500">Base Font (pt)</label>
                        <Input
                          type="number"
                          step="0.5"
                          min="5"
                          max="24"
                          value={activeField.fontSize}
                          onChange={(e) => updateField(activeFieldKey, { fontSize: Number(e.target.value) || 9 })}
                          className="text-xs"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-500">Max Width (mm)</label>
                        <Input
                          type="number"
                          min="10"
                          max="120"
                          value={activeField.maxW}
                          onChange={(e) => updateField(activeFieldKey, { maxW: Number(e.target.value) || 40 })}
                          className="text-xs"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <div className="flex items-center gap-0.5 rounded border border-slate-200 bg-slate-50 p-0.5">
                        {[
                          { k: 'left', Icon: AlignLeft, title: 'Align Left' },
                          { k: 'center', Icon: AlignCenter, title: 'Align Center' },
                          { k: 'right', Icon: AlignRight, title: 'Align Right' },
                          { k: 'justify', Icon: AlignJustify, title: 'Justify' },
                        ].map(({ k, Icon, title }) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => updateField(activeFieldKey, { align: k })}
                            title={title}
                            className={`rounded p-1 ${(activeField.align || 'left') === k ? 'bg-slate-900 text-white' : 'text-slate-500 hover:bg-white'}`}
                          >
                            <Icon className="h-3.5 w-3.5" />
                          </button>
                        ))}
                      </div>
                      <label className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={Boolean(activeField.bold)}
                          onChange={(e) => updateField(activeFieldKey, { bold: e.target.checked })}
                        />
                        Bold
                      </label>
                      <input
                        type="color"
                        value={activeField.color || '#0f172a'}
                        onChange={(e) => updateField(activeFieldKey, { color: e.target.value })}
                        className="h-7 w-10 cursor-pointer rounded border border-slate-200"
                      />
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <label className="flex items-center gap-2 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={settings.cropMarks}
              onChange={(e) => setSettings((p) => ({ ...p, cropMarks: e.target.checked }))}
            />
            Draw card cut/crop borders
          </label>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={onClose}>Close</Button>
            <Button variant="secondary" onClick={handlePreviewOneSheet} disabled={previewingSheet || !roster.length}>
              <ExternalLink className="h-4 w-4 text-sky-600" />
              {previewingSheet ? 'Opening…' : 'Preview 1 Sheet (New Tab)'}
            </Button>
            <Button variant="accent" onClick={handleGeneratePDF} disabled={generating || !roster.length}>
              <Printer className="h-4 w-4" />
              {generating ? `Generating ${progress}/${roster.length}…` : `Generate ${roster.length} ID Cards PDF`}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
