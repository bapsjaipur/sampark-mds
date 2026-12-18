// src/components/shivir/ShivirSettingsTab.jsx
// Dedicated Settings & Custom Form Builder for each Shivir.
// Controls Shivir metadata, Secret QR Token Protection, which fields appear in
// the "Add Person" form, Custom Columns, and the default Blank ID Card Template.

import { useState, useEffect, useRef } from 'react';
import {
  Settings, Plus, Trash2, Save, Shield, Upload, Image as ImageIcon, CheckCircle2, Clock, MapPin, AlertTriangle,
} from 'lucide-react';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';
import { updateShivir, clearShivirAttendance } from '../../services/shivirService';
import { useToast } from '../../contexts/ToastContext';
import { confirmDialog } from '../ui/ConfirmHost';
import { useVolunteers } from '../../hooks/useVolunteers';
import {
  getShivirTemplateKey,
  loadShivirTemplate,
  saveShivirTemplate,
  clearShivirTemplate,
} from '../../lib/shivirTemplateStore';

export { getShivirTemplateKey };

const DEFAULT_FORM_CONFIG = {
  showMandal: true,
  showZone: true,
  zoneLabel: 'Zone / Kshetra',
  showSevaRole: true,
  showMobile: true,
  showStatus: true,
};

export default function ShivirSettingsTab({ shivir, sessions = [] }) {
  const { showToast } = useToast();
  const { volunteers } = useVolunteers();
  const tplRef = useRef(null);

  const [requireQrToken, setRequireQrToken] = useState(Boolean(shivir?.requireQrToken));
  const [enableKitDistribution, setEnableKitDistribution] = useState(Boolean(shivir?.enableKitDistribution));
  const [kitLabel, setKitLabel] = useState(shivir?.kitLabel || 'Shivir Kit / Coupon');
  const [status, setStatus] = useState(shivir?.status || 'active');
  const [venue, setVenue] = useState(shivir?.venue || '');
  const [sessionMode, setSessionMode] = useState(shivir?.sessionMode || 'auto');
  const [windowBeforeMins, setWindowBeforeMins] = useState(shivir?.windowBeforeMins ?? 30);
  const [windowAfterMins, setWindowAfterMins] = useState(shivir?.windowAfterMins ?? 0);
  const [skipAttendanceWindow, setSkipAttendanceWindow] = useState(Boolean(shivir?.skipAttendanceWindow));
  const [formCfg, setFormCfg] = useState(() => ({
    ...DEFAULT_FORM_CONFIG,
    ...(shivir?.formConfig || {}),
  }));
  const [customColumns, setCustomColumns] = useState(() =>
    Array.isArray(shivir?.customColumns) ? shivir.customColumns : []
  );
  const [newColName, setNewColName] = useState('');
  const [gateStations, setGateStations] = useState(() =>
    Array.isArray(shivir?.gateStations) ? shivir.gateStations : []
  );
  const [newGateName, setNewGateName] = useState('');
  const [newGateVolunteerId, setNewGateVolunteerId] = useState('');
  const [clearSessionId, setClearSessionId] = useState('all');
  const [clearingAtt, setClearingAtt] = useState(false);
  const [saving, setSaving] = useState(false);

  const [defaultTpl, setDefaultTpl] = useState('');

  useEffect(() => {
    setRequireQrToken(Boolean(shivir?.requireQrToken));
    setEnableKitDistribution(Boolean(shivir?.enableKitDistribution));
    setKitLabel(shivir?.kitLabel || 'Shivir Kit / Coupon');
    setStatus(shivir?.status || 'active');
    setVenue(shivir?.venue || '');
    setSessionMode(shivir?.sessionMode || 'auto');
    setWindowBeforeMins(shivir?.windowBeforeMins ?? 30);
    setWindowAfterMins(shivir?.windowAfterMins ?? 0);
    setSkipAttendanceWindow(Boolean(shivir?.skipAttendanceWindow));
    setFormCfg({ ...DEFAULT_FORM_CONFIG, ...(shivir?.formConfig || {}) });
    setCustomColumns(Array.isArray(shivir?.customColumns) ? shivir.customColumns : []);
    setGateStations(Array.isArray(shivir?.gateStations) ? shivir.gateStations : []);
    let cancelled = false;
    loadShivirTemplate(shivir?.id).then((tpl) => {
      if (!cancelled) setDefaultTpl(tpl || '');
    });
    return () => {
      cancelled = true;
    };
  }, [shivir]);

  const addCustomCol = () => {
    const clean = newColName.trim();
    if (!clean) return;
    if (customColumns.includes(clean)) {
      showToast({ type: 'info', message: `"${clean}" already exists.` });
      return;
    }
    setCustomColumns((prev) => [...prev, clean]);
    setNewColName('');
  };

  const removeCustomCol = (col) => {
    setCustomColumns((prev) => prev.filter((c) => c !== col));
  };

  const addGateStation = () => {
    const clean = newGateName.trim();
    if (!clean) return;
    if (gateStations.some((g) => g.name.toLowerCase() === clean.toLowerCase())) {
      showToast({ type: 'info', message: `"${clean}" gate spot already exists.` });
      return;
    }
    const vol = volunteers.find((v) => v.id === newGateVolunteerId);
    setGateStations((prev) => [
      ...prev,
      {
        name: clean,
        assignedVolunteers: vol ? [{ id: vol.id, name: vol.name }] : [],
      },
    ]);
    setNewGateName('');
    setNewGateVolunteerId('');
  };

  const removeGateStation = (name) => {
    setGateStations((prev) => prev.filter((g) => g.name !== name));
  };

  const getGateVolunteers = (g) => {
    if (Array.isArray(g.assignedVolunteers)) return g.assignedVolunteers;
    if (g.assignedVolunteerId) {
      return [{ id: g.assignedVolunteerId, name: g.assignedVolunteerName || 'Volunteer' }];
    }
    return [];
  };

  const addVolunteerToGate = (gateName, volId) => {
    if (!volId) return;
    const vol = volunteers.find((v) => v.id === volId);
    if (!vol) return;
    setGateStations((prev) =>
      prev.map((g) => {
        if (g.name !== gateName) return g;
        const current = getGateVolunteers(g);
        if (current.some((v) => v.id === vol.id)) return g;
        return {
          ...g,
          assignedVolunteers: [...current, { id: vol.id, name: vol.name }],
          assignedVolunteerId: '',
          assignedVolunteerName: '',
        };
      })
    );
  };

  const removeVolunteerFromGate = (gateName, volId) => {
    setGateStations((prev) =>
      prev.map((g) => {
        if (g.name !== gateName) return g;
        const current = getGateVolunteers(g);
        return {
          ...g,
          assignedVolunteers: current.filter((v) => v.id !== volId),
          assignedVolunteerId: '',
          assignedVolunteerName: '',
        };
      })
    );
  };

  const handleUploadTemplate = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) {
      showToast({ type: 'error', message: 'Image exceeds 25 MB limit. Please use a file under 25 MB.' });
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || '');
      try {
        await saveShivirTemplate(shivir.id, dataUrl);
        setDefaultTpl(dataUrl);
        showToast({ type: 'success', message: 'Saved default Blank ID Card template (up to 25 MB supported).' });
      } catch {
        showToast({ type: 'error', message: 'Could not save template in browser storage.' });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const clearTemplate = async () => {
    await clearShivirTemplate(shivir.id);
    setDefaultTpl('');
    showToast({ type: 'info', message: 'Cleared default ID Card template.' });
  };

  const handleClearAttendance = async () => {
    const isAll = clearSessionId === 'all';
    const sessObj = sessions.find((s) => s.id === clearSessionId);
    const scopeLabel = isAll
      ? 'ALL sessions of this Shivir'
      : `session "${sessObj?.sessionId || clearSessionId} — ${sessObj?.sessionName || ''}"`;

    const ok = await confirmDialog({
      title: isAll ? 'Clear ALL Attendance?' : `Clear Attendance for ${sessObj?.sessionId || 'Session'}?`,
      message: `This will permanently delete all attendance records for ${scopeLabel}. This cannot be undone.`,
      confirmText: 'Yes, Clear Attendance',
      tone: 'danger',
    });
    if (!ok) return;

    setClearingAtt(true);
    try {
      const count = await clearShivirAttendance(shivir.id, clearSessionId);
      showToast({
        type: 'success',
        message: `Cleared ${count} attendance record(s) from ${scopeLabel}.`,
      });
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Failed to clear attendance.' });
    } finally {
      setClearingAtt(false);
    }
  };

  const handleSaveAll = async () => {
    setSaving(true);
    try {
      await updateShivir(shivir.id, {
        status,
        venue: venue.trim(),
        requireQrToken,
        enableKitDistribution,
        kitLabel: kitLabel.trim() || 'Shivir Kit / Coupon',
        sessionMode,
        windowBeforeMins: Math.max(0, Number(windowBeforeMins) || 0),
        windowAfterMins: Math.max(0, Number(windowAfterMins) || 0),
        skipAttendanceWindow,
        formConfig: formCfg,
        customColumns,
        gateStations,
      });
      showToast({ type: 'success', message: 'Shivir settings & custom form saved.' });
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Failed to save settings.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* 1. General & Security Settings */}
      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Settings className="h-4 w-4 text-orange-600" />
              Shivir Settings &amp; Security
            </h3>
            <p className="text-xs text-slate-500">
              Configure event status, venue, QR security, custom Add Person fields, and default ID card template.
            </p>
          </div>
          <Button size="sm" variant="accent" onClick={handleSaveAll} disabled={saving}>
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving…' : 'Save Settings'}
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Venue / Hall</label>
            <Input value={venue} onChange={(e) => setVenue(e.target.value)} placeholder="Venue" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Shivir Status</label>
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="upcoming">Upcoming</option>
              <option value="active">Active (Live)</option>
              <option value="completed">Completed</option>
            </Select>
          </div>
        </div>

        <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
          <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={requireQrToken}
              onChange={(e) => setRequireQrToken(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              <strong className="flex items-center gap-1 text-slate-900">
                <Shield className="h-3.5 w-3.5 text-emerald-600" />
                Secret QR Token Protection (Anti-Spoofing)
              </strong>
              <span className="text-[11px] text-slate-500">
                When enabled, QR codes encode <code className="rounded bg-white px-1">Unique_ID#TOKEN</code> so third-party forged QRs are rejected at the gate.
              </span>
            </span>
          </label>
        </div>

        <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3 space-y-2">
          <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={enableKitDistribution}
              onChange={(e) => setEnableKitDistribution(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              <strong className="flex items-center gap-1 text-slate-900">
                Kit / Coupon / Seat Distribution Tracking (Optional)
              </strong>
              <span className="text-[11px] text-slate-500">
                Enable only when needed to scan QRs for kit, food coupon, or batch/seat distribution and block duplicate collection.
              </span>
            </span>
          </label>
          {enableKitDistribution && (
            <div className="pl-6 max-w-sm">
              <label className="mb-1 block text-[11px] font-medium text-slate-600">Distribution Item Label</label>
              <Input
                value={kitLabel}
                onChange={(e) => setKitLabel(e.target.value)}
                placeholder="e.g. Shivir Kit / Food Coupon"
              />
            </div>
          )}
        </div>
      </Card>

      {/* 2. Attendance Timing Window & Active Session Mode */}
      <Card className="p-4 sm:p-5 space-y-4">
        <div>
          <h4 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <Clock className="h-4 w-4 text-orange-600" />
            Attendance Timing Window &amp; Session Selection
          </h4>
          <p className="text-xs text-slate-500">
            Control when volunteers can mark attendance. Outside the window, only Shivir Admin can mark attendance.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Active Session Selection</label>
            <Select value={sessionMode} onChange={(e) => setSessionMode(e.target.value)}>
              <option value="auto">Automatic (By Session Time)</option>
              <option value="manual">Manual (Admin &ldquo;Set Active&rdquo;)</option>
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Open Before Start (mins)</label>
            <Input
              type="number"
              min="0"
              max="240"
              value={windowBeforeMins}
              onChange={(e) => setWindowBeforeMins(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Close After End (mins)</label>
            <Input
              type="number"
              min="0"
              max="240"
              value={windowAfterMins}
              onChange={(e) => setWindowAfterMins(e.target.value)}
            />
          </div>
        </div>

        <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
          <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={skipAttendanceWindow}
              onChange={(e) => setSkipAttendanceWindow(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              <strong className="block text-slate-900">Skip Timing Window Restriction (Default: OFF)</strong>
              <span className="text-[11px] text-slate-500">
                When enabled, volunteers can mark attendance anytime without waiting for the 30 min / 1 hr window.
              </span>
            </span>
          </label>
        </div>
      </Card>

      {/* 2b. Fixed Gate / Station Spots (Optional Auto-Assign Volunteer) */}
      <Card className="p-4 sm:p-5 space-y-4">
        <div>
          <h4 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <MapPin className="h-4 w-4 text-orange-600" />
            Fixed Gate / Station Spots
          </h4>
          <p className="text-xs text-slate-500">
            Pre-define Gate Spots so volunteers simply select their gate from a dropdown instead of typing it. Optionally assign a volunteer to auto-select their gate on login.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Input
            value={newGateName}
            onChange={(e) => setNewGateName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addGateStation();
              }
            }}
            placeholder="e.g. Gate A - Main Hall"
          />
          <Select value={newGateVolunteerId} onChange={(e) => setNewGateVolunteerId(e.target.value)}>
            <option value="">Optional: Auto-assign volunteer…</option>
            {volunteers.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </Select>
          <Button size="sm" variant="secondary" type="button" onClick={addGateStation}>
            <Plus className="h-3.5 w-3.5" /> Add Gate Spot
          </Button>
        </div>

        {gateStations.length > 0 ? (
          <div className="space-y-2">
            {gateStations.map((g) => {
              const assigned = getGateVolunteers(g);
              return (
                <div
                  key={g.name}
                  className="flex flex-col gap-2 rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1.5 min-w-0">
                    <span className="block font-semibold text-slate-800">{g.name}</span>
                    {assigned.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {assigned.map((v) => (
                          <span
                            key={v.id}
                            className="inline-flex items-center gap-1 rounded-full border border-orange-200 bg-orange-50 px-2 py-0.5 text-[11px] font-medium text-orange-800"
                          >
                            {v.name}
                            <button
                              type="button"
                              onClick={() => removeVolunteerFromGate(g.name, v.id)}
                              className="ml-0.5 text-orange-500 hover:text-rose-600"
                              title="Remove volunteer"
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-[11px] text-slate-400">Any volunteer (manual pick)</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Select
                      value=""
                      onChange={(e) => addVolunteerToGate(g.name, e.target.value)}
                      className="h-8 text-xs w-48"
                    >
                      <option value="">+ Assign volunteer…</option>
                      {volunteers
                        .filter((v) => !assigned.some((a) => a.id === v.id))
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                    </Select>
                    <button
                      type="button"
                      onClick={() => removeGateStation(g.name)}
                      className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      title="Remove Gate Spot"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-[11px] text-slate-400">
            No fixed gate spots configured yet (volunteers will see a free-text gate input until you add spots and click Save Settings).
          </p>
        )}
      </Card>

      {/* 3. Custom "Add Person" Form Builder */}
      <Card className="p-4 sm:p-5 space-y-4">
        <div>
          <h4 className="text-sm font-semibold text-slate-900">Add Person Form &amp; Custom Columns</h4>
          <p className="text-xs text-slate-500">
            Choose which standard fields appear in the &ldquo;Add Person&rdquo; form and add custom columns (e.g. Room No, Bus No, Age, City).
          </p>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 text-xs">
          <label className="flex items-center gap-2 rounded-lg border border-slate-100 p-2.5">
            <input
              type="checkbox"
              checked={formCfg.showMandal}
              onChange={(e) => setFormCfg((p) => ({ ...p, showMandal: e.target.checked }))}
            />
            Show Mandal field
          </label>
          <label className="flex items-center gap-2 rounded-lg border border-slate-100 p-2.5">
            <input
              type="checkbox"
              checked={formCfg.showZone}
              onChange={(e) => setFormCfg((p) => ({ ...p, showZone: e.target.checked }))}
            />
            Show Zone / City / Address
          </label>
          <label className="flex items-center gap-2 rounded-lg border border-slate-100 p-2.5">
            <input
              type="checkbox"
              checked={formCfg.showSevaRole}
              onChange={(e) => setFormCfg((p) => ({ ...p, showSevaRole: e.target.checked }))}
            />
            Show Seva Role field
          </label>
          <label className="flex items-center gap-2 rounded-lg border border-slate-100 p-2.5">
            <input
              type="checkbox"
              checked={formCfg.showMobile}
              onChange={(e) => setFormCfg((p) => ({ ...p, showMobile: e.target.checked }))}
            />
            Show Mobile No field
          </label>
          <label className="flex items-center gap-2 rounded-lg border border-slate-100 p-2.5">
            <input
              type="checkbox"
              checked={formCfg.showStatus}
              onChange={(e) => setFormCfg((p) => ({ ...p, showStatus: e.target.checked }))}
            />
            Show Status field
          </label>
          <div>
            <Input
              value={formCfg.zoneLabel}
              onChange={(e) => setFormCfg((p) => ({ ...p, zoneLabel: e.target.value }))}
              placeholder="Label for Zone/City field"
              className="text-xs"
            />
          </div>
        </div>

        <div className="border-t border-slate-100 pt-3 space-y-2.5">
          <label className="block text-xs font-semibold text-slate-700">
            Custom Form Fields ({customColumns.length})
          </label>
          <div className="flex gap-2">
            <Input
              value={newColName}
              onChange={(e) => setNewColName(e.target.value)}
              placeholder="Add custom field (e.g. Room_No, Bus_No, TShirt_Size)"
              className="max-w-sm text-xs"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addCustomCol();
                }
              }}
            />
            <Button type="button" size="sm" variant="secondary" onClick={addCustomCol}>
              <Plus className="h-3.5 w-3.5" /> Add Field
            </Button>
          </div>

          {customColumns.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {customColumns.map((col) => (
                <span
                  key={col}
                  className="inline-flex items-center gap-1.5 rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-xs font-medium text-orange-800"
                >
                  {col}
                  <button
                    type="button"
                    onClick={() => removeCustomCol(col)}
                    className="text-orange-500 hover:text-rose-600"
                    title="Remove field"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </Card>

      {/* 3. Default Blank ID Card Template */}
      <Card className="p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <ImageIcon className="h-4 w-4 text-orange-600" />
              Default Blank ID Card Template (1 Saved Template)
            </h4>
            <p className="text-xs text-slate-500">
              Upload your blank ID card PNG/JPG once here; Bulk ID Cards Studio will load it automatically.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => tplRef.current?.click()}>
              <Upload className="h-3.5 w-3.5" />
              {defaultTpl ? 'Replace Template' : 'Upload Template'}
            </Button>
            {defaultTpl && (
              <Button size="sm" variant="danger" onClick={clearTemplate}>
                Remove
              </Button>
            )}
            <input
              ref={tplRef}
              type="file"
              accept="image/png,image/jpeg,image/jpg"
              className="hidden"
              onChange={handleUploadTemplate}
            />
          </div>
        </div>

        {defaultTpl && (
          <div className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50/40 p-3">
            <img src={defaultTpl} alt="Default ID Template" className="h-16 rounded border border-slate-200 bg-white" />
            <div className="text-xs text-emerald-800">
              <p className="flex items-center gap-1 font-semibold">
                <CheckCircle2 className="h-3.5 w-3.5" /> Default template saved for this Shivir
              </p>
              <p className="text-[11px] opacity-80">Ready in Bulk ID Cards Studio.</p>
            </div>
          </div>
        )}
      </Card>

      {/* 5. Danger Zone: Clear Attendance (Session-wise or All Sessions) */}
      <Card className="border-rose-200 bg-rose-50/30 p-4 sm:p-5 space-y-3">
        <div>
          <h4 className="flex items-center gap-1.5 text-sm font-semibold text-rose-900">
            <AlertTriangle className="h-4 w-4 text-rose-600" />
            Clear Attendance Records (Admin Only)
          </h4>
          <p className="text-xs text-rose-700/80">
            Reset attendance for a specific session (e.g. after testing) or clear all sessions for this Shivir.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Select
            value={clearSessionId}
            onChange={(e) => setClearSessionId(e.target.value)}
            className="sm:w-72"
          >
            <option value="all">All Sessions (Entire Shivir)</option>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.sessionId} · {s.eventDay} — {s.sessionName}
              </option>
            ))}
          </Select>
          <Button
            size="sm"
            variant="dangerSolid"
            onClick={handleClearAttendance}
            disabled={clearingAtt}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {clearingAtt ? 'Clearing…' : 'Clear Attendance'}
          </Button>
        </div>
      </Card>
    </div>
  );
}
