// src/pages/PadhramaniPage.jsx — Padhramani event tracking
// Data model: padhramaniEvents/{id}
// {
//   name, scheduledDate, area,
//   assignedVolunteerId, assignedVolunteerName,  ← Karyakarta
//   secondVolunteerId, secondVolunteerName,       ← Santo 1
//   santo2Id, santo2Name,                         ← Santo 2
//   notes,
//   households: [{ householdId, address, area, primaryName, status }]
//   createdAt, updatedAt
// }
import { useEffect, useMemo, useState } from "react";
import {
  collection, addDoc, updateDoc, deleteDoc, doc, getDocs,
  onSnapshot, serverTimestamp, query, orderBy, where,
} from "firebase/firestore";
import {
  Plus, Download, Pencil, Trash2, ChevronDown,
  Home, CalendarDays, Users, GripVertical, X, MapPin, Route,
  FileDown, FileText,
} from "lucide-react";
import { exportPadhramaniDayPdf, exportBlankFormPdf, exportCampaignPdf } from "../lib/pdfExports";
import { db } from "../lib/firebase";
import { getDocs as getDocsMetered } from "../lib/fsMetered";
import { useAuth } from "../hooks/usePermissions";
import { useAreasAndMandals } from "../hooks/useAreasAndMandals";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { SubAreaSelect } from "../components/AreaMandalSelect";
import Modal from "../components/ui/Modal";
import { useToast } from "../contexts/ToastContext";
import { confirmDialog } from "../components/ui/ConfirmHost";
import RequirePermission from "../components/RequirePermission";
import CampaignSummary from "../components/admin-tools/CampaignSummary";

// ─────────────────────────────────────────────────────────────────────────────
// PHASE 43 — READS. Padhramani reads the whole `individuals` collection three
// ways: the primary-name lookup in each of the two scheduling modals, and the
// full member-details sweep behind the CSV export. getDocs() is billed on EVERY
// call even in production — the IndexedDB cache only ever helps listeners — so
// opening a modal twice cost ~3,100 reads twice over. This memoises the sweep for
// a short window so the two modals and the export share ONE fetch. The TTL
// matches the app's other short caches (countCache in useAllContacts, the
// shared-listener grace window); Padhramani planning targets existing families,
// so a few minutes' staleness in the members list is immaterial. Metered, so the
// one fetch it makes shows up on the usage dashboard instead of being invisible.
// ─────────────────────────────────────────────────────────────────────────────
let individualsCache = null; // { at:number, rows:Array } | null
const INDIVIDUALS_CACHE_TTL_MS = 5 * 60 * 1000;

async function loadAllIndividualsCached() {
  const now = Date.now();
  if (individualsCache && now - individualsCache.at < INDIVIDUALS_CACHE_TTL_MS) {
    return individualsCache.rows;
  }
  const snap = await getDocsMetered(collection(db, "individuals"));
  const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  individualsCache = { at: now, rows };
  return rows;
}

// ── Constants ──────────────────────────────────────────────────────────────────

export const HH_STATUSES = {
  pending:   { label: "Pending",   color: "bg-slate-100 text-slate-600 border-slate-200" },
  completed: { label: "Visited",   color: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  not_home:  { label: "Not home",  color: "bg-amber-50 text-amber-700 border-amber-200" },
  cancelled: { label: "Cancelled", color: "bg-rose-50 text-rose-600 border-rose-200" },
};

// ── Helpers ────────────────────────────────────────────────────────────────────

function formatDate(str) {
  if (!str) return "—";
  const d = new Date(str + "T00:00:00");
  return isNaN(d) ? str : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function downloadCSV(csv, filename) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function getCampaignOptions() {
  return ['Uncategorized'];
}

// 7.4 — Nearest-neighbor TSP heuristic for "Suggest order"
function geoDistSq(a, b) {
  const dlat = a.lat - b.lat;
  const dlng = a.lng - b.lng;
  return dlat * dlat + dlng * dlng;
}

function nearestNeighborSort(items) {
  const withLoc = items.filter((h) => h.location?.lat && h.location?.lng);
  const noLoc = items.filter((h) => !h.location?.lat || !h.location?.lng);
  if (withLoc.length < 2) return items;
  const remaining = [...withLoc];
  const result = [remaining.splice(0, 1)[0]];
  while (remaining.length > 0) {
    const last = result[result.length - 1];
    let bestIdx = 0;
    let bestDist = Infinity;
    remaining.forEach((h, i) => {
      const d = geoDistSq(last.location, h.location);
      if (d < bestDist) { bestDist = d; bestIdx = i; }
    });
    result.push(remaining.splice(bestIdx, 1)[0]);
  }
  return [...result, ...noLoc];
}

// 7.3 — Build Google Maps directions URL from an ordered list of locations
function buildMapsRouteUrl(households) {
  const locs = households.map((h) => h.location).filter((l) => l?.lat && l?.lng);
  if (locs.length === 0) return null;
  if (locs.length === 1) return `https://www.google.com/maps?q=${locs[0].lat},${locs[0].lng}`;
  const origin = locs[0];
  const dest = locs[locs.length - 1];
  const waypoints = locs.slice(1, -1).slice(0, 8); // Maps URL supports up to 8 waypoints
  let url = `https://www.google.com/maps/dir/?api=1&origin=${origin.lat},${origin.lng}&destination=${dest.lat},${dest.lng}`;
  if (waypoints.length > 0) {
    url += `&waypoints=${waypoints.map((l) => `${l.lat},${l.lng}`).join("|")}`;
  }
  return url;
}

async function loadVolunteersAndRoles() {
  const [volSnap, roleSnap] = await Promise.all([
    getDocs(query(collection(db, "volunteers"), orderBy("name"))),
    getDocs(collection(db, "roles")),
  ]);
  const allVols = volSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const roles = roleSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

  console.log("[Santo debug] All roles:", roles);
  console.log("[Santo debug] All vols:", allVols);

  const santoIds = new Set(
    roles.filter((r) => r.name?.toLowerCase().includes("santo")).map((r) => r.id)
  );
  console.log("[Santo debug] Santo role IDs identified:", [...santoIds]);

  const result = {
    nonSanto: allVols.filter((v) => !santoIds.has(v.roleRef)),
    santo: allVols.filter((v) => santoIds.has(v.roleRef)),
  };
  console.log("[Santo debug] Filtered santo list size:", result.santo.length);
  return result;
}

// ── VolunteerDropdown ──────────────────────────────────────────────────────────

function VolunteerDropdown({ label, value, onChange, volunteers }) {
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-slate-600">{label}</label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm focus:outline-none focus:ring-1 focus:ring-slate-300"
      >
        <option value="">Unassigned</option>
        {volunteers.map((v) => (
          <option key={v.id} value={v.id}>{v.name}</option>
        ))}
      </select>
    </div>
  );
}

// ── AreaStats ──────────────────────────────────────────────────────────────────

function AreaStats({ events }) {
  const stats = useMemo(() => {
    const map = {};
    events.forEach((ev) => {
      const area = ev.area || "Unknown";
      if (!map[area]) map[area] = { events: 0, total: 0, visited: 0 };
      map[area].events += 1;
      (ev.households || []).forEach((hh) => {
        map[area].total += 1;
        if (hh.status === "completed") map[area].visited += 1;
      });
    });
    return Object.entries(map).sort((a, b) => b[1].total - a[1].total);
  }, [events]);

  if (stats.length === 0) return null;

  return (
    <div className="mb-6">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
        Area-wise Stats
      </p>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
        {stats.map(([area, s]) => (
          <div key={area} className="rounded-xl border border-slate-100 bg-white p-3 shadow-sm">
            <p className="truncate text-sm font-semibold text-slate-800">{area}</p>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-xl font-bold text-orange-500">{s.total}</span>
              <span className="text-xs text-slate-400">households</span>
            </div>
            <div className="mt-0.5 flex gap-3 text-xs">
              <span className="font-medium text-emerald-600">{s.visited} visited</span>
              <span className="text-slate-400">{s.events} event{s.events !== 1 ? "s" : ""}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── HouseholdPicker ────────────────────────────────────────────────────────────

function HouseholdPicker({ selected, setSelected, allHouseholds, primaryNames, excludeIds, excludeLoading }) {
  const [search, setSearch] = useState("");
  const [dragIdx, setDragIdx] = useState(null);
  const [overIdx, setOverIdx] = useState(null);

  const selectedIds = useMemo(() => new Set(selected.map((h) => h.householdId)), [selected]);

  // DIAGNOSTIC LOG (TEMPORARY)
  useEffect(() => {
    console.log("[Picker debug] excludeIds size:", excludeIds?.size);
  }, [excludeIds]);

  const results = useMemo(() => allHouseholds.filter((h) => {
    if (selectedIds.has(h.id)) return false;
    if (excludeIds?.has(h.id)) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      h.address?.toLowerCase().includes(q) ||
      h.area?.toLowerCase().includes(q) ||
      primaryNames[h.id]?.toLowerCase().includes(q)
    );
  }), [allHouseholds, selectedIds, excludeIds, search, primaryNames]);

  function add(hh) {
    setSelected((prev) => [
      ...prev,
      {
        householdId: hh.id,
        address: hh.address || "",
        area: hh.area || "",
        primaryName: primaryNames[hh.id] || "",
        status: "pending",
        location: hh.location || null, // 7.3/7.4 — stored for map view and route sorting
      },
    ]);
  }

  function remove(id) {
    setSelected((prev) => prev.filter((h) => h.householdId !== id));
  }

  function onDrop(e, i) {
    e.preventDefault();
    if (dragIdx === null || dragIdx === i) { setDragIdx(null); setOverIdx(null); return; }
    const next = [...selected];
    const [moved] = next.splice(dragIdx, 1);
    next.splice(i, 0, moved);
    setSelected(next);
    setDragIdx(null); setOverIdx(null);
  }

  return (
    <div className="flex gap-4" style={{ height: 360 }}>
      <div className="flex flex-1 flex-col min-w-0">
        <p className="mb-1.5 text-xs font-semibold text-slate-600">Search &amp; add households</p>
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Name, address, area…"
          className="mb-2 shrink-0"
        />
        <div className="flex-1 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-50">
          {results.slice(0, 80).map((h) => (
            <button
              key={h.id} type="button" onClick={() => add(h)}
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-orange-50 transition-colors"
            >
              <Plus className="h-3.5 w-3.5 shrink-0 text-orange-400" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-slate-800">
                  {primaryNames[h.id] || h.address || "No address"}
                </p>
                <p className="truncate text-xs text-slate-400">
                  {h.address}{h.area ? ` · ${h.area}` : ""}
                </p>
              </div>
            </button>
          ))}
          {results.length === 0 && (
            <p className="py-8 text-center text-xs text-slate-400">
              {search.trim() ? "No matches" : allHouseholds.length === 0 ? "No households found" : "All available households added"}
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-1 flex-col min-w-0">
        <div className="mb-1.5 flex items-center justify-between">
          <p className="text-xs font-semibold text-slate-600">
            Visit order
            {selected.length > 0 && (
              <span className="ml-1 font-normal text-slate-400">{selected.length} · drag to reorder</span>
            )}
          </p>
          {selected.length >= 2 && (
            <button
              type="button"
              onClick={() => setSelected(nearestNeighborSort(selected.map((hh) => {
                const data = allHouseholds.find((h) => h.id === hh.householdId);
                return { ...hh, location: hh.location ?? data?.location ?? null };
              })))}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 transition hover:bg-orange-50 hover:border-orange-300 hover:text-orange-700"
              title="Sort by nearest-neighbor route"
            >
              <Route className="h-3 w-3" /> Suggest order
            </button>
          )}
        </div>
        <div className="flex-1 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-50">
          {selected.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-400">← Pick households on the left</p>
          ) : (
            selected.map((hh, i) => (
              <div
                key={hh.householdId}
                draggable
                onDragStart={() => setDragIdx(i)}
                onDragOver={(e) => { e.preventDefault(); setOverIdx(i); }}
                onDrop={(e) => onDrop(e, i)}
                onDragEnd={() => { setDragIdx(null); setOverIdx(null); }}
                className={[
                  "flex cursor-grab items-center gap-2 px-2 py-2.5 select-none active:cursor-grabbing",
                  dragIdx === i ? "opacity-40 bg-slate-50" : "",
                  overIdx === i && dragIdx !== i ? "border-t-2 border-orange-400" : "",
                ].join(" ")}
              >
                <GripVertical className="h-4 w-4 shrink-0 text-slate-300" />
                <span className="w-5 shrink-0 text-center text-xs font-semibold text-slate-400">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-slate-800">{hh.primaryName || hh.address || "—"}</p>
                  {hh.address && hh.primaryName && (
                    <p className="truncate text-xs text-slate-400">
                      {hh.address}{hh.area ? ` · ${hh.area}` : ""}
                    </p>
                  )}
                </div>
                <button
                  type="button" onClick={() => remove(hh.householdId)}
                  className="shrink-0 rounded p-0.5 text-slate-300 hover:text-rose-400 transition-colors"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
        {/* 7.3 — Map link when at least one household has a geocoded location */}
        {(() => {
          const url = buildMapsRouteUrl(selected);
          return url ? (
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline"
            >
              <MapPin className="h-3 w-3" /> View route on Google Maps
            </a>
          ) : null;
        })()}
      </div>
    </div>
  );
}

// ── ScheduleEventModal (create & full edit for admin) ──────────────────────────

function ScheduleEventModal({ onClose, editEvent = null, prefillHouseholdId = null, options = [] }) {
  const { volunteer: currentUser, hasPermission } = useAuth();
  const isAdmin = hasPermission("manage_users") || hasPermission("view_all_contacts");

  const finalOptions = options.length > 0 ? options : getCampaignOptions();

  const { showToast } = useToast();
  const { areas } = useAreasAndMandals();
  const [step, setStep] = useState(1);
  const [volunteers, setVolunteers] = useState({ nonSanto: [], santo: [] });
  const [allHouseholds, setAllHouseholds] = useState([]);
  const [allEvents, setAllEvents] = useState([]);
  const [primaryNames, setPrimaryNames] = useState({});
  const [excludeIds, setExcludeIds] = useState(new Set());
  const [excludeLoading, setExcludeLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const isEdit = Boolean(editEvent);

  const [form, setForm] = useState(() => {
    if (editEvent) return {
      name: editEvent.name || "",
      campaign: editEvent.campaign || "General / Other",
      scheduledDate: editEvent.scheduledDate || "",
      area: editEvent.area || "",
      subArea: editEvent.subArea || "",
      assignedVolunteerId: editEvent.assignedVolunteerId || "",
      assignedVolunteerName: editEvent.assignedVolunteerName || "",
      secondVolunteerId: editEvent.secondVolunteerId || "",
      secondVolunteerName: editEvent.secondVolunteerName || "",
      santo2Id: editEvent.santo2Id || "",
      santo2Name: editEvent.santo2Name || "",
      notes: editEvent.notes || "",
    };

    // Auto-select the current non-admin volunteer as Karyakarta if applicable
    return {
      name: "",
      campaign: getCampaignOptions()[0], // Default to current season
      scheduledDate: "",
      area: (currentUser?.assignedAreas || [])[0] || "",
      subArea: "",
      assignedVolunteerId: isAdmin ? "" : currentUser?.id || "",
      assignedVolunteerName: isAdmin ? "" : currentUser?.name || "",
      secondVolunteerId: "",
      secondVolunteerName: "",
      santo2Id: "",
      santo2Name: "",
      notes: "",
    };
  });

  const [selected, setSelected] = useState(
    editEvent?.households ? [...editEvent.households] : []
  );

  // PHASE 43 — a Padhramani can be filed under a specific sub-area of its area.
  // The sub-area picker appears only when the chosen area actually has sub-areas.
  const areaHasSubs = useMemo(() => {
    if (!form.area) return false;
    const def = areas.find((a) => a.name === form.area);
    return Array.isArray(def?.subAreas) && def.subAreas.length > 0;
  }, [areas, form.area]);

  useEffect(() => {
    let hhQuery = collection(db, "households");

    if (!isAdmin && currentUser?.assignedAreas?.length > 0) {
      // Scoped queries to bypass firestore.rules permission denied errors
      const areasToQuery = currentUser.assignedAreas.slice(0, 30);
      hhQuery = query(hhQuery, where("area", "in", areasToQuery));
      // Individuals don't have 'area' field consistently searchable without Household joins in some structures,
      // so if the rule allows reading them via an in-memory check, we MUST fetch them via their mandals or rely
      // on the fact that if this query fails, we should just query households and fetch individuals strictly
      // where householdId is in those loaded households.
      // Actually, wait! The rule for individuals: `canReadIndividual` allows read for `view_assigned_contacts`!
      // Let's check `canReadIndividual`: `return c.perms.hasAny(['view_all_contacts', 'view_assigned_contacts', 'edit_contacts']);`
      // So ALL volunteers with edit_contacts CAN read the full `individuals` collection! No scoping needed!
    }

    // Load households: do not orderBy("address") in firestore when querying by "area in"
    // to prevent requiring a composite index. We will sort them client-side instead.
    Promise.all([
      loadVolunteersAndRoles(),
      getDocs(hhQuery),
      loadAllIndividualsCached(),
      getDocs(collection(db, "padhramaniEvents")),
    ]).then(([vols, hhSnap, individuals, evSnap]) => {
      setVolunteers(vols);
      let hhs = hhSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

      if (!isAdmin && currentUser?.assignedAreas?.length > 0) {
        hhs = hhs.filter(hh => currentUser.assignedAreas.includes(hh.area));
      }

      // Sort client-side
      hhs.sort((a, b) => (a.address || "").localeCompare(b.address || ""));

      setAllHouseholds(hhs);
      setAllEvents(evSnap.docs.map(d => ({id: d.id, ...d.data()})));
      const names = {};
      individuals.forEach((ind) => {
        if (!ind.householdId) return;
        if (ind.isPrimary || !names[ind.householdId]) names[ind.householdId] = ind.name;
      });
      setPrimaryNames(names);
      setExcludeLoading(false);

      if (prefillHouseholdId && !isEdit) {
        const hh = hhs.find((h) => h.id === prefillHouseholdId);
        if (hh) {
          setSelected([{
            householdId: hh.id,
            address: hh.address || "",
            area: hh.area || "",
            primaryName: names[hh.id] || "",
            status: "pending",
          }]);
        }
      }
    });
  }, [prefillHouseholdId, isEdit]);

  // Update excludeIds whenever campaign changes
  useEffect(() => {
    const used = new Set();
    const currentCampaign = form.campaign || "General / Other";

    allEvents.forEach((d) => {
      const evCampaign = d.campaign || "General / Other";
      if (evCampaign !== currentCampaign) return;

      const hhList = d.households || d.Households || [];
      if (isEdit && d.id === editEvent?.id) return;
      hhList.forEach((hh) => {
        if (!hh) return;
        const hid = typeof hh === "string" ? hh : (hh.householdId || hh.id || hh.toString());
        if (hid && typeof hid === "string" && hid.length > 5) {
            used.add(hid);
        }
      });
    });
    setExcludeIds(used);
  }, [form.campaign, allEvents, isEdit, editEvent?.id]);

  function pickVol(list, idField, nameField, id) {
    const v = list.find((x) => x.id === id);
    setForm((f) => ({ ...f, [idField]: id, [nameField]: v?.name || "" }));
  }

  async function handleSave() {
    if (!form.scheduledDate) {
      showToast({ type: "error", message: "Date is required." });
      return;
    }
    setSaving(true);
    try {
      const autoName = form.name.trim() ||
        `${form.area || "Padhramani"} – ${formatDate(form.scheduledDate)}`;
      const payload = {
        name: autoName,
        campaign: form.campaign || "General / Other",
        scheduledDate: form.scheduledDate,
        area: form.area || null,
        // Only persist a sub-area when the chosen area offers one; a value left
        // over from a previous area is dropped so it can't read as "has one".
        subArea: areaHasSubs ? (form.subArea || null) : null,
        assignedVolunteerId: form.assignedVolunteerId || null,
        assignedVolunteerName: form.assignedVolunteerName || null,
        secondVolunteerId: form.secondVolunteerId || null,
        secondVolunteerName: form.secondVolunteerName || null,
        santo2Id: form.santo2Id || null,
        santo2Name: form.santo2Name || null,
        // santoRefs — array-contains index used by SantoSchedulePage to query
        // "my schedule" without a composite index on multiple individual fields.
        santoRefs: [form.secondVolunteerId, form.santo2Id].filter(Boolean),
        notes: form.notes || null,
        households: selected,
        updatedAt: serverTimestamp(),
      };
      if (isEdit) {
        await updateDoc(doc(db, "padhramaniEvents", editEvent.id), payload);
        showToast({ type: "success", message: "Event updated." });
      } else {
        await addDoc(collection(db, "padhramaniEvents"), {
          ...payload,
          createdAt: serverTimestamp(),
        });
        showToast({ type: "success", message: "Padhramani scheduled." });
      }
      onClose();
    } catch (err) {
      showToast({ type: "error", message: err.message || "Couldn't save." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={isEdit ? "Edit Padhramani Event" : "Schedule Padhramani"}
      size="lg"
    >
      <div className="mb-5 flex items-center gap-2">
        {[{ n: 1, label: "Event details" }, { n: 2, label: "Households" }].map((s, i) => (
          <div key={s.n} className="flex items-center gap-2">
            {i > 0 && <div className="h-px w-6 bg-slate-200" />}
            <div className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
              step === s.n ? "bg-orange-100 text-orange-700"
              : step > s.n ? "bg-emerald-50 text-emerald-600"
              : "bg-slate-100 text-slate-400"
            }`}>
              <span>{s.n}</span><span>{s.label}</span>
            </div>
          </div>
        ))}
      </div>

      {step === 1 ? (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Event name (optional)</label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder={`e.g. ${form.area || "Area"} Padhramani`}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Campaign / Season</label>
              <select
                value={form.campaign}
                onChange={(e) => setForm({ ...form, campaign: e.target.value })}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm focus:outline-none focus:ring-1 focus:ring-slate-300"
              >
                {finalOptions.map((opt) => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Date <span className="text-rose-500">*</span>
              </label>
              <Input
                type="date"
                value={form.scheduledDate}
                onChange={(e) => setForm({ ...form, scheduledDate: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Area</label>
              <select
                value={form.area}
                onChange={(e) => setForm({ ...form, area: e.target.value, subArea: "" })}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm focus:outline-none focus:ring-1 focus:ring-slate-300"
              >
                <option value="">Select area…</option>
                {areas.map((a) => <option key={a.name} value={a.name}>{a.name}</option>)}
              </select>
            </div>
          </div>
          {/* PHASE 43 — sub-area of the chosen area, shown only when it has some. */}
          {areaHasSubs && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Sub-area (optional)</label>
              <SubAreaSelect
                areaName={form.area}
                value={form.subArea}
                onChange={(e) => setForm({ ...form, subArea: e.target.value })}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm focus:outline-none focus:ring-1 focus:ring-slate-300"
              />
            </div>
          )}
          {isAdmin ? (
            <VolunteerDropdown
              label="Karyakarta (Volunteer)"
              value={form.assignedVolunteerId}
              onChange={(id) => pickVol(volunteers.nonSanto, "assignedVolunteerId", "assignedVolunteerName", id)}
              volunteers={volunteers.nonSanto}
            />
          ) : (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Karyakarta</label>
              <div className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-sm text-slate-700 font-medium">
                {form.assignedVolunteerName || "Self"}
              </div>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <VolunteerDropdown
              label="Santo 1"
              value={form.secondVolunteerId}
              onChange={(id) => pickVol(volunteers.santo, "secondVolunteerId", "secondVolunteerName", id)}
              volunteers={volunteers.santo}
            />
            <VolunteerDropdown
              label="Santo 2"
              value={form.santo2Id}
              onChange={(id) => pickVol(volunteers.santo, "santo2Id", "santo2Name", id)}
              volunteers={volunteers.santo.filter(v => v.id !== form.secondVolunteerId)}
            />
          </div>
          {volunteers.santo.length === 0 && volunteers.nonSanto.length > 0 && (
            <p className="text-xs text-amber-600">
              No volunteers with a "Santo" role found — create a role named "Santo" in Admin first.
            </p>
          )}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Notes</label>
            <textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              rows={2}
              placeholder="Optional…"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-slate-300"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button variant="accent" onClick={() => setStep(2)} disabled={!form.scheduledDate}>
              Next: Add Households →
            </Button>
          </div>
        </div>
      ) : (
        <>
          <HouseholdPicker
            selected={selected}
            setSelected={setSelected}
            allHouseholds={allHouseholds}
            primaryNames={primaryNames}
            excludeIds={excludeIds}
            excludeLoading={excludeLoading}
          />
          <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
            <Button variant="ghost" onClick={() => setStep(1)}>← Back</Button>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={onClose}>Cancel</Button>
              <Button variant="accent" onClick={handleSave} disabled={saving}>
                {saving
                  ? "Saving…"
                  : isEdit
                  ? "Save changes"
                  : `Schedule · ${selected.length} household${selected.length !== 1 ? "s" : ""}`}
              </Button>
            </div>
          </div>
        </>
      )}
    </Modal>
  );
}

// ── EditHouseholdsModal (karyakarta: household list & order only) ──────────────

function EditHouseholdsModal({ event, onClose }) {
  const { volunteer: currentUser, hasPermission } = useAuth();
  const isAdmin = hasPermission("manage_users") || hasPermission("view_all_contacts");

  const { showToast } = useToast();
  const [allHouseholds, setAllHouseholds] = useState([]);
  const [allEvents, setAllEvents] = useState([]);
  const [primaryNames, setPrimaryNames] = useState({});
  const [excludeIds, setExcludeIds] = useState(new Set());
  const [excludeLoading, setExcludeLoading] = useState(true);
  const [selected, setSelected] = useState([...(event.households || [])]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let hhQuery = collection(db, "households");
    if (!isAdmin && currentUser?.assignedAreas?.length > 0) {
      hhQuery = query(hhQuery, where("area", "in", currentUser.assignedAreas.slice(0, 30)));
    }

    Promise.all([
      getDocs(hhQuery),
      loadAllIndividualsCached(),
      getDocs(collection(db, "padhramaniEvents")),
    ]).then(([hhSnap, individuals, evSnap]) => {
      let hhs = hhSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

      if (!isAdmin && currentUser?.assignedAreas?.length > 0) {
        hhs = hhs.filter(hh => currentUser.assignedAreas.includes(hh.area));
      }

      // Sort client-side to prevent index requirements
      hhs.sort((a, b) => (a.address || "").localeCompare(b.address || ""));

      setAllHouseholds(hhs);
      const names = {};
      individuals.forEach((ind) => {
        if (!ind.householdId) return;
        if (ind.isPrimary || !names[ind.householdId]) names[ind.householdId] = ind.name;
      });
      setPrimaryNames(names);

      const used = new Set();
      evSnap.docs.forEach((d) => {
        if (d.id === event.id) return;
        const data = d.data();
        const hhList = data.households || data.Households || [];
        hhList.forEach((hh) => {
          const hid = typeof hh === "string" ? hh : (hh.householdId || hh.id);
          if (hid) used.add(hid);
        });
      });
      console.log("[EditHouseholds debug] events found:", evSnap.docs.length, "| households excluded:", used.size);
      setExcludeIds(used);
      setExcludeLoading(false);
    });
  }, [event.id]);

  async function handleSave() {
    setSaving(true);
    try {
      await updateDoc(doc(db, "padhramaniEvents", event.id), {
        households: selected,
        updatedAt: serverTimestamp(),
      });
      showToast({ type: "success", message: "Households updated." });
      onClose();
    } catch (err) {
      showToast({ type: "error", message: err.message || "Couldn't save." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Edit Households" size="lg">
      <HouseholdPicker
        selected={selected}
        setSelected={setSelected}
        allHouseholds={allHouseholds}
        primaryNames={primaryNames}
        excludeIds={excludeIds}
        excludeLoading={excludeLoading}
      />
      <div className="mt-4 flex justify-end gap-2 border-t border-slate-100 pt-3">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="accent" onClick={handleSave} disabled={saving}>
          {saving ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </Modal>
  );
}

// ── EventCard ──────────────────────────────────────────────────────────────────

export function EventCard({ event, isAdmin, currentUserId, onEdit, onDelete, onUpdateHouseholdStatus }) {
  const [expanded, setExpanded] = useState(false);
  const [printing, setPrinting] = useState(false);

  async function handlePrint() {
    setPrinting(true);
    try { await exportPadhramaniDayPdf(event); } finally { setPrinting(false); }
  }
  const hhs = event.households || [];
  const visited = hhs.filter((h) => h.status === "completed").length;
  const isAssignedKaryakarta = event.assignedVolunteerId === currentUserId;
  // Santo volunteers can update household visit status but cannot edit/delete the event
  const isSantoOnEvent =
    event.santoRefs?.includes(currentUserId) ||
    event.secondVolunteerId === currentUserId ||
    event.santo2Id === currentUserId;
  const canUpdateStatus = isAdmin || isAssignedKaryakarta || isSantoOnEvent;
  const canEditEvent = isAdmin || isAssignedKaryakarta;

  const volunteerParts = [
    event.assignedVolunteerName,
    event.secondVolunteerName,
    event.santo2Name,
  ].filter(Boolean);

  return (
    <div className="rounded-xl border border-slate-100 bg-white shadow-sm overflow-hidden">
      <button
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-start gap-3 p-4 text-left hover:bg-slate-50/70 transition-colors"
      >
        <div className="mt-0.5 rounded-lg bg-orange-50 p-2 shrink-0">
          <CalendarDays className="h-4 w-4 text-orange-500" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold text-slate-900">
              {event.name || formatDate(event.scheduledDate)}
            </p>
            {event.area && (
              <span className="rounded-full bg-orange-100 px-2 py-0.5 text-xs font-medium text-orange-700">
                {event.area}
              </span>
            )}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1">
              <CalendarDays className="h-3 w-3" />{formatDate(event.scheduledDate)}
            </span>
            {volunteerParts.length > 0 && (
              <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                <Users className="h-3 w-3" />{volunteerParts.join(" · ")}
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <Home className="h-3 w-3" />
              {hhs.length} household{hhs.length !== 1 ? "s" : ""}
              {hhs.length > 0 && (
                <span className="ml-1 font-medium text-emerald-600">· {visited} visited</span>
              )}
            </span>
          </div>
          {event.notes && (
            <p className="mt-0.5 text-xs italic text-slate-400 truncate max-w-sm">{event.notes}</p>
          )}
        </div>
        <ChevronDown className={`h-4 w-4 text-slate-400 shrink-0 mt-1 transition-transform duration-200 ${expanded ? "rotate-180" : ""}`} />
      </button>

      {expanded && (
        <div className="border-t border-slate-100">
          <div className="max-h-80 overflow-y-auto">
            {hhs.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">No households added yet.</p>
            ) : (
              <div className="divide-y divide-slate-50">
                {hhs.map((hh, i) => (
                  <div key={hh.householdId} className="flex items-center gap-3 px-4 py-2.5">
                    <span className="w-5 shrink-0 text-center text-xs font-semibold text-slate-300">{i + 1}</span>
                    <div className="flex-1 min-w-0">
                      <p className="truncate text-sm font-medium text-slate-800">
                        {hh.primaryName || hh.address || "—"}
                        {hh.location?.lat && (
                          <MapPin className="ml-1 inline h-3 w-3 text-emerald-400" />
                        )}
                      </p>
                      {hh.primaryName && hh.address && (
                        <p className="truncate text-xs text-slate-400">
                          {hh.address}{hh.area ? ` · ${hh.area}` : ""}
                        </p>
                      )}
                    </div>
                    {canUpdateStatus ? (
                      <select
                        value={hh.status || "pending"}
                        onChange={(e) => onUpdateHouseholdStatus(i, e.target.value)}
                        className="h-7 rounded-md border border-slate-200 bg-white px-1.5 text-xs focus:outline-none shrink-0"
                      >
                        {Object.entries(HH_STATUSES).map(([k, v]) => (
                          <option key={k} value={k}>{v.label}</option>
                        ))}
                      </select>
                    ) : (
                      <span className={`rounded-full border px-2 py-0.5 text-xs font-medium shrink-0 ${HH_STATUSES[hh.status || "pending"]?.color}`}>
                        {HH_STATUSES[hh.status || "pending"]?.label}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Footer: route link + print button, then edit controls */}
          <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2">
            {(() => {
              const url = buildMapsRouteUrl(hhs);
              return url ? (
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:underline"
                >
                  <MapPin className="h-3.5 w-3.5" /> View route on Google Maps
                </a>
              ) : <span />;
            })()}
            <button
              type="button"
              onClick={handlePrint}
              disabled={printing}
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-50 transition-colors disabled:opacity-50"
            >
              <FileDown className="h-3.5 w-3.5" />
              {printing ? "Generating…" : "Print schedule"}
            </button>
          </div>

          {canEditEvent && (
            <div className="flex items-center justify-end gap-2 border-t border-slate-100 px-4 py-2.5">
              <Button variant="ghost" size="sm" onClick={() => onEdit(event)}>
                <Pencil className="h-3.5 w-3.5" />
                {isAdmin ? "Edit event" : "Edit households"}
              </Button>
              {isAdmin && (
                <button
                  onClick={() => onDelete(event.id)}
                  className="rounded-md px-2.5 py-1.5 text-xs font-medium text-rose-500 hover:bg-rose-50 inline-flex items-center gap-1.5 transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Main page ──────────────────────────────────────────────────────────────────

export default function PadhramaniPage() {
  const { volunteer: currentUser, hasPermission } = useAuth();
  const isAdmin = hasPermission("manage_users") || hasPermission("view_all_contacts");

  const { showToast } = useToast();
  const [events, setEvents] = useState([]);
  const [dbCampaigns, setDbCampaigns] = useState([]);
  const [dbCampaignMeta, setDbCampaignMeta] = useState({});
  const [globalHouseholdCount, setGlobalHouseholdCount] = useState(0);
  const [loading, setLoading] = useState(true);

  // We need getCountFromServer for the global total, imported already
  useEffect(() => {
    if (!isAdmin) return;
    import("firebase/firestore").then(({ getCountFromServer }) => {
      getCountFromServer(collection(db, "households"))
        .then(snap => setGlobalHouseholdCount(snap.data().count))
        .catch(console.error);
    });
  }, [isAdmin]);
  const [selectedCampaign, setSelectedCampaign] = useState(() => {
    return localStorage.getItem('mds_last_padhramani_campaign') || null;
  });
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [editEvent, setEditEvent] = useState(null);
  const [editHouseholdsEvent, setEditHouseholdsEvent] = useState(null);

  useEffect(() => {
    const unsubEvents = onSnapshot(
      query(collection(db, "padhramaniEvents"), orderBy("scheduledDate", "desc")),
      (snap) => {
        let allDocs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

        // 1. Filter out events if not Admin (Admin sees all)
        if (!isAdmin && currentUser?.id) {
          allDocs = allDocs.filter(
            (ev) =>
              ev.assignedVolunteerId === currentUser.id ||
              ev.secondVolunteerId === currentUser.id ||
              ev.santo2Id === currentUser.id ||
              (ev.santoRefs && ev.santoRefs.includes(currentUser.id))
          );
        }

        setEvents(allDocs);
        setLoading(false);
      },
      (err) => {
        console.error("padhramaniEvents:", err.message);
        setLoading(false);
      }
    );

    const unsubCampaigns = onSnapshot(collection(db, "campaigns"), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      setDbCampaigns(list.map((c) => c.name).filter(Boolean));
      const meta = {};
      list.forEach((c) => {
        if (c.name) meta[c.name] = { startDate: c.startDate || '', endDate: c.endDate || '' };
      });
      setDbCampaignMeta(meta);
    });

    return () => { unsubEvents(); unsubCampaigns(); };
  }, [isAdmin, currentUser?.id]);

  // Determine available campaign options dynamically, prioritizing currently
  // active campaigns (by startDate/endDate) for today's date.
  const campaignOptions = useMemo(() => {
    const existingCampaigns = events.map((e) => e.campaign).filter(Boolean);
    const seen = new Map();
    [...dbCampaigns, ...existingCampaigns].forEach((raw) => {
      const clean = String(raw || '').trim();
      if (!clean || clean.toLowerCase() === 'uncategorized') return;
      const key = clean.toLowerCase();
      if (!seen.has(key)) seen.set(key, clean);
    });
    const todayIso = todayStr();

    const rankOf = (name) => {
      const m = dbCampaignMeta[name];
      if (!m || (!m.startDate && !m.endDate)) return 2; // undated
      const s = m.startDate || '';
      const e = m.endDate || '';
      if ((!s || s <= todayIso) && (!e || e >= todayIso)) return 0; // active today
      if (s && s > todayIso) return 1; // upcoming
      return 3; // ended
    };

    const sorted = [...seen.values()].sort((a, b) => {
      const ra = rankOf(a);
      const rb = rankOf(b);
      if (ra !== rb) return ra - rb;
      const sa = dbCampaignMeta[a]?.startDate || '';
      const sb = dbCampaignMeta[b]?.startDate || '';
      if (sa !== sb) return sb.localeCompare(sa);
      return b.localeCompare(a);
    });

    // Always append "Uncategorized" at the very end
    return [...sorted, 'Uncategorized'];
  }, [events, dbCampaigns, dbCampaignMeta]);

  // Persist campaign selection on change, and auto-select a smart default on load
  useEffect(() => {
    if (selectedCampaign && campaignOptions.includes(selectedCampaign)) {
      localStorage.setItem('mds_last_padhramani_campaign', selectedCampaign);
    } else if (!selectedCampaign && campaignOptions.length > 0) {
      // If nothing matches or loaded for first time, pick the first valid campaign
      // (which is the top sorted one), unless there are none, then Uncategorized.
      const smartDefault = campaignOptions[0] !== 'Uncategorized' ? campaignOptions[0] : 'Uncategorized';
      setSelectedCampaign(smartDefault);
    }
  }, [selectedCampaign, campaignOptions]);

  // Filter events based on selected campaign
  const filteredEvents = useMemo(() => {
    if (selectedCampaign === 'Uncategorized') {
      return events.filter(e => !e.campaign);
    }
    return events.filter(e => (e.campaign || "General / Other") === selectedCampaign);
  }, [events, selectedCampaign]);

  const today = todayStr();
  const upcoming = useMemo(
    () =>
      filteredEvents
        .filter((e) => (e.scheduledDate || "") >= today)
        .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate)),
    [filteredEvents, today]
  );
  const past = useMemo(
    () => filteredEvents.filter((e) => (e.scheduledDate || "") < today),
    [filteredEvents, today]
  );

  const totalHouseholds = useMemo(
    () => filteredEvents.reduce((n, e) => n + (e.households?.length || 0), 0),
    [filteredEvents]
  );
  const totalVisited = useMemo(
    () =>
      filteredEvents.reduce(
        (n, e) => n + (e.households || []).filter((h) => h.status === "completed").length,
        0
      ),
    [filteredEvents]
  );

  async function handleDelete(eventId) {
    const ok = await confirmDialog({
      title: "Remove this Padhramani event?",
      confirmText: "Remove",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await deleteDoc(doc(db, "padhramaniEvents", eventId));
      showToast({ type: "success", message: "Event removed." });
    } catch (err) {
      showToast({ type: "error", message: err.message || "Couldn't delete." });
    }
  }

  function handleEdit(event) {
    if (isAdmin) {
      setEditEvent(event);
    } else {
      setEditHouseholdsEvent(event);
    }
  }

  async function handleUpdateHouseholdStatus(event, hhIndex, newStatus) {
    const updated = (event.households || []).map((hh, i) =>
      i === hhIndex ? { ...hh, status: newStatus } : hh
    );
    try {
      await updateDoc(doc(db, "padhramaniEvents", event.id), {
        households: updated,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      showToast({ type: "error", message: err.message || "Couldn't update status." });
    }
  }

  const handleExportPDF = async () => {
    await exportCampaignPdf(selectedCampaign, filteredEvents, globalHouseholdCount);
  };

  const exportCSV = async () => {
    // Members for the household lookup — shared, cached fetch (see loadAllIndividualsCached).
    const allIndividuals = await loadAllIndividualsCached();

    // Create map for householdId -> individualList
    const membersByHH = {};
    allIndividuals.forEach(ind => {
        if (!ind.householdId) return;
        if (!membersByHH[ind.householdId]) membersByHH[ind.householdId] = [];
        membersByHH[ind.householdId].push(ind);
    });

    const rows = [];
    filteredEvents.forEach((ev) => {
      (ev.households || []).forEach((hh) => {
        const hhMembers = membersByHH[hh.householdId] || [];
        const memberDetails = hhMembers.map(m => `${m.name} (${m.relation || "Member"}) - ${m.mobile || ""}`).join(", ");

        rows.push(
          [
            ev.scheduledDate || "", ev.name || "", ev.area || "",
            ev.assignedVolunteerName || "",
            ev.secondVolunteerName || "",
            ev.santo2Name || "",
            hh.primaryName || hh.address || "",
            hh.address || "", hh.area || "",
            HH_STATUSES[hh.status || "pending"]?.label || "Pending",
            memberDetails
          ]
            .map((v) => `"${String(v).replace(/"/g, '""')}"`)
            .join(",")
        );
      });
    });
    const header = ["Date","Event","Area","Karyakarta","Santo 1","Santo 2","Household","Address","HH Area","Status", "Family Members (Details)"];
    downloadCSV([header.join(","), ...rows].join("\n"), `padhramani-${today}-${selectedCampaign.replace(/\s+/g, '-')}.csv`);
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
      {/* Header */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">Padhramani</h1>
          <p className="text-sm text-slate-400">
            {filteredEvents.length} event{filteredEvents.length !== 1 ? "s" : ""} ·{" "}
            {totalHouseholds} households · {totalVisited} visited
          </p>
        </div>
        {/* flex-wrap, and short labels below sm. Unwrapped, these five controls
            were 821px wide on a 375px phone — the whole page scrolled sideways
            and "Schedule Padhramani" sat off-screen, which is the one button
            this screen exists for. */}
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedCampaign}
            onChange={(e) => setSelectedCampaign(e.target.value)}
            className="h-9 w-full min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 text-sm focus:outline-none focus:ring-1 focus:ring-slate-300 sm:w-auto"
          >
            {campaignOptions.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <Button variant="secondary" onClick={() => exportBlankFormPdf()}>
            <FileText className="h-3.5 w-3.5" /> Blank form
          </Button>
          <Button variant="secondary" onClick={exportCSV}>
            <Download className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Export&nbsp;</span>CSV
          </Button>
          <Button variant="secondary" onClick={handleExportPDF}>
            <FileText className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Campaign Report&nbsp;</span>PDF
          </Button>
          <RequirePermission permission="edit_contacts">
            <Button variant="accent" onClick={() => setScheduleOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Schedule<span className="hidden sm:inline">&nbsp;Padhramani</span>
            </Button>
          </RequirePermission>
        </div>
      </div>

      {/* Area-wise stats */}
      <CampaignSummary events={filteredEvents} isAdmin={isAdmin} assignedAreas={currentUser?.assignedAreas || []} />
      <AreaStats events={filteredEvents} />

      {/* Content */}
      {loading ? (
        <div className="space-y-2">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-xl bg-slate-100" />
          ))}
        </div>
      ) : events.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 py-20 text-center">
          <CalendarDays className="mx-auto h-8 w-8 text-slate-300 mb-3" />
          <p className="font-medium text-slate-500">No Padhramani events yet</p>
          <p className="mt-1 text-sm text-slate-400">
            Click "Schedule Padhramani" to create one.
          </p>
        </div>
      ) : (
        <>
          {upcoming.length > 0 && (
            <section className="mb-8">
              <div className="mb-3 flex items-center gap-2">
                <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-semibold text-blue-700">
                  Upcoming Padhramani
                </span>
                <span className="text-xs text-slate-400">
                  {upcoming.length} event{upcoming.length !== 1 ? "s" : ""}
                </span>
              </div>
              <div className="space-y-2">
                {upcoming.map((ev) => (
                  <EventCard
                    key={ev.id} event={ev}
                    isAdmin={isAdmin} currentUserId={currentUser?.id}
                    onEdit={handleEdit} onDelete={handleDelete}
                    onUpdateHouseholdStatus={(i, s) => handleUpdateHouseholdStatus(ev, i, s)}
                  />
                ))}
              </div>
            </section>
          )}

          {past.length > 0 && (
            <section>
              <div className="mb-3 flex items-center gap-2">
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                  Past Padhramani
                </span>
                <span className="text-xs text-slate-400">
                  {past.length} event{past.length !== 1 ? "s" : ""}
                </span>
              </div>
              <div className="space-y-2">
                {past.map((ev) => (
                  <EventCard
                    key={ev.id} event={ev}
                    isAdmin={isAdmin} currentUserId={currentUser?.id}
                    onEdit={handleEdit} onDelete={handleDelete}
                    onUpdateHouseholdStatus={(i, s) => handleUpdateHouseholdStatus(ev, i, s)}
                  />
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {scheduleOpen && (
        <ScheduleEventModal options={campaignOptions} onClose={() => setScheduleOpen(false)} />
      )}
      {editEvent && (
        <ScheduleEventModal options={campaignOptions} editEvent={editEvent} onClose={() => setEditEvent(null)} />
      )}
      {editHouseholdsEvent && (
        <EditHouseholdsModal event={editHouseholdsEvent} onClose={() => setEditHouseholdsEvent(null)} />
      )}
    </div>
  );
}

// Exported for HouseholdDetailPage
export function SchedulePadhramaniModal({ householdId, onClose }) {
  return <ScheduleEventModal onClose={onClose} prefillHouseholdId={householdId} />;
}
