// src/components/shivir/ShivirModal.jsx
import { useState, useEffect } from 'react';
import Modal from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';
import { useAreasAndMandals } from '../../hooks/useAreasAndMandals';
import { cn } from '../../lib/cn';

export default function ShivirModal({ open, onClose, initial = null, onSave }) {
  const { mandals } = useAreasAndMandals();
  const currentYear = new Date().getFullYear();

  const [title, setTitle] = useState('');
  const [year, setYear] = useState(currentYear);
  const [selectedMandals, setSelectedMandals] = useState([]);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [venue, setVenue] = useState('');
  const [status, setStatus] = useState('active');
  const [requireQrToken, setRequireQrToken] = useState(false);
  const [enableKitDistribution, setEnableKitDistribution] = useState(false);
  const [kitLabel, setKitLabel] = useState('Shivir Kit / Coupon');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    if (initial) {
      setTitle(initial.title || '');
      setYear(initial.year || currentYear);
      setSelectedMandals(Array.isArray(initial.mandals) ? initial.mandals : []);
      setStartDate(initial.startDate || '');
      setEndDate(initial.endDate || '');
      setVenue(initial.venue || '');
      setStatus(initial.status || 'active');
      setRequireQrToken(Boolean(initial.requireQrToken));
      setEnableKitDistribution(Boolean(initial.enableKitDistribution));
      setKitLabel(initial.kitLabel || 'Shivir Kit / Coupon');
    } else {
      setTitle('');
      setYear(currentYear);
      setSelectedMandals([]);
      setStartDate('');
      setEndDate('');
      setVenue('');
      setStatus('active');
      setRequireQrToken(false);
      setEnableKitDistribution(false);
      setKitLabel('Shivir Kit / Coupon');
    }
    setError('');
  }, [open, initial, currentYear]);

  const toggleMandal = (name) => {
    setSelectedMandals((prev) =>
      prev.includes(name) ? prev.filter((m) => m !== name) : [...prev, name]
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!title.trim()) return setError('Please enter a Shivir name.');
    if (!selectedMandals.length) return setError('Select at least one Mandal (or multiple for a Mixed Shivir).');
    setSaving(true);
    setError('');
    try {
      await onSave({
        title: title.trim(),
        year: Number(year) || currentYear,
        mandals: selectedMandals,
        startDate,
        endDate,
        venue: venue.trim(),
        status,
        requireQrToken,
        enableKitDistribution,
        kitLabel: kitLabel.trim() || 'Shivir Kit / Coupon',
      });
      onClose();
    } catch (err) {
      setError(err?.message || 'Failed to save Shivir.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={initial ? 'Edit Shivir' : 'Create New Shivir (Seminar)'} size="md">
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600">Shivir Title *</label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Annual Karyakar & Bal Mandal Shivir"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Year *</label>
            <Input
              type="number"
              min="2020"
              max="2099"
              value={year}
              onChange={(e) => setYear(e.target.value)}
              required
            />
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label className="text-xs font-medium text-slate-600">
              Participating Mandals *{' '}
              <span className="font-normal text-slate-400">
                ({selectedMandals.length > 1 ? `Mixed Mandal (${selectedMandals.length})` : selectedMandals.length === 1 ? 'Single Mandal' : 'Select 1 or more'})
              </span>
            </label>
            <button
              type="button"
              onClick={() =>
                setSelectedMandals(
                  selectedMandals.length === mandals.length ? [] : mandals.map((m) => m.name)
                )
              }
              className="text-[11px] font-medium text-orange-600 hover:text-orange-700"
            >
              {selectedMandals.length === mandals.length ? 'Clear all' : 'Select all'}
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {mandals.map((m) => {
              const active = selectedMandals.includes(m.name);
              return (
                <button
                  key={m.name}
                  type="button"
                  onClick={() => toggleMandal(m.name)}
                  className={cn(
                    'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                    active
                      ? 'border-orange-500 bg-orange-50 text-orange-700'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  )}
                >
                  {m.name}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Start Date</label>
            <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">End Date</label>
            <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Venue / Hall</label>
            <Input
              value={venue}
              onChange={(e) => setVenue(e.target.value)}
              placeholder="e.g. BAPS Mandir Main Sabhagruh"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Status</label>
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
              <strong className="block text-slate-900">Secret QR Token Protection (Optional Anti-Spoofing)</strong>
              <span className="text-[11px] text-slate-500">
                Encodes <code className="rounded bg-white px-1">Unique_ID#TOKEN</code> into QR codes (including CorelDRAW/InDesign CSV) so third-party forged QRs are rejected at the gate.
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
              <strong className="block text-slate-900">Kit / Coupon / Seat Distribution Tracking (Optional)</strong>
              <span className="text-[11px] text-slate-500">
                Enable only if you want to scan QRs at a counter to track kit, food coupon, or batch/seat distribution and block duplicates.
              </span>
            </span>
          </label>
          {enableKitDistribution && (
            <div className="pl-6">
              <label className="mb-1 block text-[11px] font-medium text-slate-600">Distribution Item Label</label>
              <Input
                value={kitLabel}
                onChange={(e) => setKitLabel(e.target.value)}
                placeholder="e.g. Shivir Kit / Food Coupon / Seat Batch"
              />
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="accent" disabled={saving}>
            {saving ? 'Saving…' : initial ? 'Save Changes' : 'Create Shivir'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
