// src/components/shivir/QrStickerStudioModal.jsx
// 100% client-side QR Sticker / Gumming Sheet PDF Generator (0 Firebase reads).
// Supports A4, A3, 12x18", 13x19", Letter, and Custom Sheet sizes, with
// custom QR & sticker dimensions in mm, cm, or inches.

import { useState, useEffect, useMemo } from 'react';
import QRCode from 'qrcode';
import jsPDF from 'jspdf';
import { Printer, RotateCcw, QrCode, ExternalLink } from 'lucide-react';
import Modal from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';
import { getQrPayload } from '../../services/shivirService';
import PrintGuideTip from './PrintGuideTip';
import { useToast } from '../../contexts/ToastContext';

const SHEET_PRESETS = {
  A4: { label: 'A4 (210 × 297 mm)', wMm: 210, hMm: 297 },
  A3: { label: 'A3 (297 × 420 mm)', wMm: 297, hMm: 420 },
  '12x18': { label: '12 × 18 in (304.8 × 457.2 mm)', wMm: 304.8, hMm: 457.2 },
  '13x19': { label: '13 × 19 in (330.2 × 482.6 mm)', wMm: 330.2, hMm: 482.6 },
  Letter: { label: 'Letter (215.9 × 279.4 mm)', wMm: 215.9, hMm: 279.4 },
  custom: { label: 'Custom Sheet Size…', wMm: 210, hMm: 297 },
};

const UNIT_TO_MM = {
  mm: 1,
  cm: 10,
  in: 25.4,
};

const STORAGE_KEY = 'mds_shivir_qr_sticker_layout_v1';

const DEFAULT_CFG = {
  unit: 'mm',
  sheetKey: 'A4',
  customSheetW: 210,
  customSheetH: 297,
  stickerW: 26,
  stickerH: 30,
  qrSize: 20,
  marginX: 8,
  marginY: 8,
  gapX: 3,
  gapY: 3,
  showUniqueId: true,
  showName: false,
  idFontSize: 8.5,
  cutBorder: true,
};

function loadCfg() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...DEFAULT_CFG, ...JSON.parse(raw) } : DEFAULT_CFG;
  } catch {
    return DEFAULT_CFG;
  }
}

function roundVal(v) {
  return Math.round(v * 100) / 100;
}

export default function QrStickerStudioModal({ open, onClose, shivir, roster }) {
  const { showToast } = useToast();
  const [cfg, setCfg] = useState(loadCfg);
  const [sampleQr, setSampleQr] = useState('');
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState(0);
  const [previewingSheet, setPreviewingSheet] = useState(false);
  const [poolMode, setPoolMode] = useState('roster'); // 'roster' | 'blank_pool'
  const [poolPrefix, setPoolPrefix] = useState('QR-');
  const [poolStart, setPoolStart] = useState(1);
  const [poolCount, setPoolCount] = useState(100);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    } catch {
      // ignore
    }
  }, [cfg]);

  const activeItems = useMemo(() => {
    if (poolMode === 'blank_pool') {
      const n = Math.max(1, Math.min(2000, Number(poolCount) || 1));
      const start = Math.max(1, Number(poolStart) || 1);
      return Array.from({ length: n }, (_, idx) => {
        const num = String(start + idx).padStart(4, '0');
        const code = `${String(poolPrefix || 'QR-').toUpperCase()}${num}`;
        return { uniqueId: code, fullName: '', _isBlankPool: true };
      });
    }
    return roster;
  }, [poolMode, poolPrefix, poolStart, poolCount, roster]);

  const samplePerson = activeItems[0] || { uniqueId: 'BM-001', fullName: 'Sample Karyakar' };

  useEffect(() => {
    if (!open) return;
    const payload = samplePerson._isBlankPool
      ? samplePerson.uniqueId
      : getQrPayload(samplePerson, shivir) || 'BM-001';
    QRCode.toDataURL(payload, {
      width: 180,
      margin: 1,
      errorCorrectionLevel: 'M',
    })
      .then(setSampleQr)
      .catch(() => setSampleQr(''));
  }, [open, samplePerson, shivir]);

  const factor = UNIT_TO_MM[cfg.unit] || 1;
  const toMm = (val) => (Number(val) || 0) * factor;

  // Convert all numeric fields when user switches unit (mm <-> cm <-> in)
  const handleUnitChange = (newUnit) => {
    if (newUnit === cfg.unit) return;
    const oldF = UNIT_TO_MM[cfg.unit] || 1;
    const newF = UNIT_TO_MM[newUnit] || 1;
    const conv = (v) => roundVal(((Number(v) || 0) * oldF) / newF);
    setCfg((p) => ({
      ...p,
      unit: newUnit,
      customSheetW: conv(p.customSheetW),
      customSheetH: conv(p.customSheetH),
      stickerW: conv(p.stickerW),
      stickerH: conv(p.stickerH),
      qrSize: conv(p.qrSize),
      marginX: conv(p.marginX),
      marginY: conv(p.marginY),
      gapX: conv(p.gapX),
      gapY: conv(p.gapY),
    }));
  };

  const sheetMm = useMemo(() => {
    if (cfg.sheetKey === 'custom') {
      return {
        w: Math.max(20, toMm(cfg.customSheetW)),
        h: Math.max(20, toMm(cfg.customSheetH)),
      };
    }
    const preset = SHEET_PRESETS[cfg.sheetKey] || SHEET_PRESETS.A4;
    return { w: preset.wMm, h: preset.hMm };
  }, [cfg.sheetKey, cfg.customSheetW, cfg.customSheetH, factor]);

  const dimsMm = useMemo(() => {
    const stickerW = Math.max(10, toMm(cfg.stickerW));
    const stickerH = Math.max(10, toMm(cfg.stickerH));
    const qrSize = Math.min(stickerW - 2, Math.max(8, toMm(cfg.qrSize)));
    const marginX = Math.max(0, toMm(cfg.marginX));
    const marginY = Math.max(0, toMm(cfg.marginY));
    const gapX = Math.max(0, toMm(cfg.gapX));
    const gapY = Math.max(0, toMm(cfg.gapY));
    return { stickerW, stickerH, qrSize, marginX, marginY, gapX, gapY };
  }, [cfg, factor]);

  const grid = useMemo(() => {
    const usableW = Math.max(10, sheetMm.w - dimsMm.marginX * 2);
    const usableH = Math.max(10, sheetMm.h - dimsMm.marginY * 2);
    const cols = Math.max(1, Math.floor((usableW + dimsMm.gapX) / (dimsMm.stickerW + dimsMm.gapX)));
    const rows = Math.max(1, Math.floor((usableH + dimsMm.gapY) / (dimsMm.stickerH + dimsMm.gapY)));
    const perPage = cols * rows;
    const totalPages = Math.max(1, Math.ceil(activeItems.length / perPage));
    return { cols, rows, perPage, totalPages };
  }, [sheetMm, dimsMm, activeItems.length]);

  const buildStickerDoc = async (list, { showMarginGuide = false } = {}) => {
    const doc = new jsPDF({
      unit: 'mm',
      format: [sheetMm.w, sheetMm.h],
      orientation: sheetMm.w > sheetMm.h ? 'landscape' : 'portrait',
      compress: false, // Zero compression for high-DPI sharp QR stickers
    });

    const { cols, perPage } = grid;
    const { stickerW, stickerH, qrSize, marginX, marginY, gapX, gapY } = dimsMm;

    for (let i = 0; i < list.length; i++) {
      if (i % 25 === 0) {
        setProgress(i + 1);
        await new Promise((r) => setTimeout(r, 0));
      }
      const idxOnPage = i % perPage;
      if (i > 0 && idxOnPage === 0) doc.addPage([sheetMm.w, sheetMm.h]);

      if (idxOnPage === 0) {
        // Solid white full-sheet background so CorelDRAW reads exact sheet size
        doc.setFillColor(255, 255, 255);
        doc.rect(0, 0, sheetMm.w, sheetMm.h, 'F');
        if (showMarginGuide) {
          doc.setDrawColor(56, 189, 248);
          doc.setLineDashPattern([2, 2], 0);
          doc.rect(marginX, marginY, sheetMm.w - marginX * 2, sheetMm.h - marginY * 2);
          doc.setLineDashPattern([], 0);
        }
      }

      const col = idxOnPage % cols;
      const row = Math.floor(idxOnPage / cols);
      const x = marginX + col * (stickerW + gapX);
      const y = marginY + row * (stickerH + gapY);

      if (cfg.cutBorder) {
        doc.setDrawColor(15, 23, 42);
        doc.setLineWidth(0.15);
        const len = 2;
        const off = 0.4;
        doc.line(x - off - len, y, x - off, y);
        doc.line(x, y - off - len, x, y - off);
        doc.line(x + stickerW + off, y, x + stickerW + off + len, y);
        doc.line(x + stickerW, y - off - len, x + stickerW, y - off);
        doc.line(x - off - len, y + stickerH, x - off, y + stickerH);
        doc.line(x, y + stickerH + off, x, y + stickerH + off + len);
        doc.line(x + stickerW + off, y + stickerH, x + stickerW + off + len, y + stickerH);
        doc.line(x + stickerW, y + stickerH + off, x + stickerW, y + stickerH + off + len);
      }

      const person = list[i];
      const qrPayload = person._isBlankPool
        ? person.uniqueId
        : getQrPayload(person, shivir);
      const qrUrl = await QRCode.toDataURL(qrPayload, {
        width: 600,
        margin: 1,
        errorCorrectionLevel: 'M',
      });

      const qrX = x + (stickerW - qrSize) / 2;
      const topPad = cfg.showUniqueId || cfg.showName ? 1.5 : (stickerH - qrSize) / 2;
      const qrY = y + Math.max(1, topPad);
      doc.addImage(qrUrl, 'PNG', qrX, qrY, qrSize, qrSize, undefined, 'NONE');

      if (cfg.showUniqueId) {
        doc.setTextColor(15, 23, 42);
        doc.setFont('helvetica', 'bold');
        let pt = Number(cfg.idFontSize) || 8.5;
        doc.setFontSize(pt);
        const uidStr = String(person.uniqueId || '');
        while (pt > 5 && doc.getTextWidth(uidStr) > stickerW - 2) {
          pt -= 0.5;
          doc.setFontSize(pt);
        }
        doc.text(uidStr, x + stickerW / 2, qrY + qrSize + 3.5, { align: 'center' });
      }

      if (cfg.showName && person.fullName) {
        doc.setTextColor(71, 85, 105);
        doc.setFont('helvetica', 'normal');
        let pt = 6.5;
        doc.setFontSize(pt);
        let nameStr = String(person.fullName).trim();
        while (pt > 4.5 && doc.getTextWidth(nameStr) > stickerW - 2) {
          pt -= 0.5;
          doc.setFontSize(pt);
        }
        if (doc.getTextWidth(nameStr) > stickerW - 2) {
          while (nameStr.length > 3 && doc.getTextWidth(`${nameStr}…`) > stickerW - 2) {
            nameStr = nameStr.slice(0, -1);
          }
          nameStr = `${nameStr}…`;
        }
        const nameY = cfg.showUniqueId ? qrY + qrSize + 6.5 : qrY + qrSize + 3.5;
        doc.text(nameStr, x + stickerW / 2, nameY, { align: 'center' });
      }
    }
    return doc;
  };

  const handlePreviewOneSheet = async () => {
    if (!activeItems.length) {
      showToast({ type: 'info', message: 'No items to preview.' });
      return;
    }
    setPreviewingSheet(true);
    try {
      const sampleList = activeItems.slice(0, grid.perPage);
      const doc = await buildStickerDoc(sampleList, { showMarginGuide: true });
      const blobUrl = doc.output('bloburl');
      window.open(blobUrl, '_blank', 'noopener,noreferrer');
    } catch (err) {
      showToast({ type: 'error', message: `Preview failed: ${err?.message || err}` });
    } finally {
      setPreviewingSheet(false);
    }
  };

  const handleGeneratePDF = async () => {
    if (!activeItems.length) {
      showToast({ type: 'info', message: 'No items to print.' });
      return;
    }
    setGenerating(true);
    setProgress(0);
    try {
      const doc = await buildStickerDoc(activeItems, { showMarginGuide: false });
      doc.save(`Shivir_${shivir?.year || ''}_QR_Stickers_${activeItems.length}.pdf`);
      showToast({
        type: 'success',
        message: `Generated ${activeItems.length} QR stickers across ${grid.totalPages} ${cfg.sheetKey} gumming sheet(s).`,
      });
    } catch (err) {
      showToast({ type: 'error', message: `Sticker PDF failed: ${err?.message || err}` });
    } finally {
      setGenerating(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="QR Sticker / Gumming Sheet PDF Studio (0 Firebase Reads)" size="lg">
      <div className="space-y-4">
        {/* Sticker Source Mode: Roster vs Blank Pre-Printed Pool */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2.5">
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setPoolMode('roster')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                poolMode === 'roster' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
              }`}
            >
              Roster Stickers ({roster.length})
            </button>
            <button
              type="button"
              onClick={() => setPoolMode('blank_pool')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                poolMode === 'blank_pool' ? 'bg-orange-600 text-white' : 'bg-slate-100 text-slate-600'
              }`}
            >
              Blank Pre-Printed Pool (Activate Later)
            </button>
          </div>
          {poolMode === 'blank_pool' && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Input
                value={poolPrefix}
                onChange={(e) => setPoolPrefix(e.target.value)}
                placeholder="Prefix"
                className="w-20 text-xs"
              />
              <Input
                type="number"
                min="1"
                value={poolStart}
                onChange={(e) => setPoolStart(Number(e.target.value))}
                placeholder="Start #"
                className="w-20 text-xs"
              />
              <Input
                type="number"
                min="1"
                max="2000"
                value={poolCount}
                onChange={(e) => setPoolCount(Number(e.target.value))}
                placeholder="Qty"
                className="w-20 text-xs"
              />
            </div>
          )}
        </div>

        {/* Unit & Sheet Selector */}
        <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-100 bg-slate-50/70 p-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-500">
              Measurement Unit
            </label>
            <div className="flex rounded-lg border border-slate-200 bg-white p-0.5">
              {['mm', 'cm', 'in'].map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => handleUnitChange(u)}
                  className={`flex-1 rounded-md py-1 text-xs font-semibold transition-colors ${
                    cfg.unit === u ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {u === 'in' ? 'Inches' : u.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-500">
              Gumming Sheet Size
            </label>
            <Select
              value={cfg.sheetKey}
              onChange={(e) => setCfg((p) => ({ ...p, sheetKey: e.target.value }))}
              className="text-xs"
            >
              {Object.entries(SHEET_PRESETS).map(([k, v]) => (
                <option key={k} value={k}>{v.label}</option>
              ))}
            </Select>
          </div>
        </div>

        {/* Custom Sheet Dimensions */}
        {cfg.sheetKey === 'custom' && (
          <div className="grid grid-cols-2 gap-3 rounded-lg border border-orange-200 bg-orange-50/40 p-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600">
                Custom Sheet Width ({cfg.unit})
              </label>
              <Input
                type="number"
                step="0.1"
                value={cfg.customSheetW}
                onChange={(e) => setCfg((p) => ({ ...p, customSheetW: Number(e.target.value) }))}
                className="text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600">
                Custom Sheet Height ({cfg.unit})
              </label>
              <Input
                type="number"
                step="0.1"
                value={cfg.customSheetH}
                onChange={(e) => setCfg((p) => ({ ...p, customSheetH: Number(e.target.value) }))}
                className="text-xs"
              />
            </div>
          </div>
        )}

        {/* Sticker, QR & Margin Inputs */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div>
            <label className="block text-[10px] font-medium text-slate-500">Sticker W ({cfg.unit})</label>
            <Input
              type="number"
              step="0.1"
              value={cfg.stickerW}
              onChange={(e) => setCfg((p) => ({ ...p, stickerW: Number(e.target.value) }))}
              className="text-xs"
            />
          </div>
          <div>
            <label className="block text-[10px] font-medium text-slate-500">Sticker H ({cfg.unit})</label>
            <Input
              type="number"
              step="0.1"
              value={cfg.stickerH}
              onChange={(e) => setCfg((p) => ({ ...p, stickerH: Number(e.target.value) }))}
              className="text-xs"
            />
          </div>
          <div>
            <label className="block text-[10px] font-medium text-slate-500">QR Size ({cfg.unit})</label>
            <Input
              type="number"
              step="0.1"
              value={cfg.qrSize}
              onChange={(e) => setCfg((p) => ({ ...p, qrSize: Number(e.target.value) }))}
              className="text-xs"
            />
          </div>
          <div>
            <label className="block text-[10px] font-medium text-slate-500">ID Font (pt)</label>
            <Input
              type="number"
              step="0.5"
              min="5"
              max="16"
              value={cfg.idFontSize}
              onChange={(e) => setCfg((p) => ({ ...p, idFontSize: Number(e.target.value) }))}
              className="text-xs"
            />
          </div>
          <div>
            <label className="flex items-center text-[10px] font-medium text-slate-500">
              Margin X ({cfg.unit}) <PrintGuideTip type="margin" />
            </label>
            <Input
              type="number"
              step="0.1"
              value={cfg.marginX}
              onChange={(e) => setCfg((p) => ({ ...p, marginX: Number(e.target.value) }))}
              className="text-xs"
            />
          </div>
          <div>
            <label className="flex items-center text-[10px] font-medium text-slate-500">
              Margin Y ({cfg.unit}) <PrintGuideTip type="margin" />
            </label>
            <Input
              type="number"
              step="0.1"
              value={cfg.marginY}
              onChange={(e) => setCfg((p) => ({ ...p, marginY: Number(e.target.value) }))}
              className="text-xs"
            />
          </div>
          <div>
            <label className="flex items-center text-[10px] font-medium text-slate-500">
              Gap X ({cfg.unit}) <PrintGuideTip type="gap" />
            </label>
            <Input
              type="number"
              step="0.1"
              value={cfg.gapX}
              onChange={(e) => setCfg((p) => ({ ...p, gapX: Number(e.target.value) }))}
              className="text-xs"
            />
          </div>
          <div>
            <label className="flex items-center text-[10px] font-medium text-slate-500">
              Gap Y ({cfg.unit}) <PrintGuideTip type="gap" />
            </label>
            <Input
              type="number"
              step="0.1"
              value={cfg.gapY}
              onChange={(e) => setCfg((p) => ({ ...p, gapY: Number(e.target.value) }))}
              className="text-xs"
            />
          </div>
        </div>

        {/* Sticker Preview + Sheet Grid Summary */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-slate-100 p-4">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Single Sticker Preview
            </p>
            <div
              className="flex flex-col items-center justify-center rounded border border-dashed border-slate-400 bg-white p-2 shadow-sm"
              style={{
                width: `${Math.min(180, Math.max(90, dimsMm.stickerW * 3.5))}px`,
                minHeight: `${Math.min(190, Math.max(90, dimsMm.stickerH * 3.5))}px`,
              }}
            >
              {sampleQr && (
                <img
                  src={sampleQr}
                  alt="QR Sticker"
                  style={{
                    width: `${Math.min(140, Math.max(55, dimsMm.qrSize * 3.5))}px`,
                    height: `${Math.min(140, Math.max(55, dimsMm.qrSize * 3.5))}px`,
                  }}
                />
              )}
              {cfg.showUniqueId && (
                <span className="mt-1 font-mono text-xs font-extrabold text-slate-900">
                  {samplePerson.uniqueId}
                </span>
              )}
              {cfg.showName && (
                <span className="max-w-full truncate text-[10px] text-slate-500">
                  {samplePerson.fullName}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-lg border border-slate-100 p-4 text-xs">
            <div className="space-y-2">
              <p className="flex items-center gap-1.5 font-semibold text-slate-900">
                <QrCode className="h-4 w-4 text-orange-600" />
                Gumming Sheet Output
              </p>
              <p className="text-slate-600">
                Sheet: <strong>{roundVal(sheetMm.w)} × {roundVal(sheetMm.h)} mm</strong>
              </p>
              <p className="text-emerald-700 font-medium">
                Fits <strong>{grid.cols} × {grid.rows} = {grid.perPage} stickers/sheet</strong>
              </p>
              <p className="text-slate-500">
                Total pages for {activeItems.length} stickers: <strong>{grid.totalPages} page(s)</strong>
              </p>
            </div>

            <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-3">
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={cfg.showUniqueId}
                  onChange={(e) => setCfg((p) => ({ ...p, showUniqueId: e.target.checked }))}
                />
                Print Unique ID below QR (recommended)
              </label>
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={cfg.showName}
                  onChange={(e) => setCfg((p) => ({ ...p, showName: e.target.checked }))}
                />
                Print Full Name on sticker
              </label>
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={cfg.cutBorder}
                  onChange={(e) => setCfg((p) => ({ ...p, cutBorder: e.target.checked }))}
                />
                Draw cut/peel guide borders
              </label>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <Button size="sm" variant="ghost" onClick={() => setCfg(DEFAULT_CFG)}>
            <RotateCcw className="h-3.5 w-3.5" /> Reset Defaults
          </Button>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={onClose}>Close</Button>
            <Button variant="secondary" onClick={handlePreviewOneSheet} disabled={previewingSheet || !activeItems.length}>
              <ExternalLink className="h-4 w-4 text-sky-600" />
              {previewingSheet ? 'Opening…' : 'Preview 1 Sheet (New Tab)'}
            </Button>
            <Button variant="accent" onClick={handleGeneratePDF} disabled={generating || !activeItems.length}>
              <Printer className="h-4 w-4" />
              {generating ? `Building ${progress}/${activeItems.length}…` : `Generate ${activeItems.length} QR Stickers PDF`}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
