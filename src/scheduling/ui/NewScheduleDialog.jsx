import { useState } from "react";

const ACCENT = "#92D050";

export function NewScheduleDialog({ onCancel, onCreate }) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState("xburo");
  const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const handleCreate = async () => {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await onCreate({ name: name.trim() || "Untitled schedule", kind, startDate });
    } catch (e) {
      setError(e.message);
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4">
      <div className="w-full max-w-sm rounded-lg bg-white p-5 shadow-xl">
        <div className="xb-head text-sm text-black mb-3">New schedule</div>
        <div className="space-y-3">
          <label className="block">
            <span className="text-[0.6875rem] text-gray-400">Name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Untitled schedule"
              className="mt-1 w-full rounded border border-gray-200 px-2 py-1.5 text-sm outline-none focus:border-gray-400" />
          </label>
          <label className="block">
            <span className="text-[0.6875rem] text-gray-400">Kind</span>
            <select value={kind} onChange={(e) => setKind(e.target.value)}
              className="mt-1 w-full rounded border border-gray-200 bg-white px-2 py-1.5 text-sm outline-none">
              <option value="xburo">XBuro</option>
              <option value="contractor">Contractor</option>
            </select>
          </label>
          <label className="block">
            <span className="text-[0.6875rem] text-gray-400">Start date</span>
            <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)}
              className="mt-1 w-full rounded border border-gray-200 px-2 py-1.5 text-sm outline-none" />
          </label>
          <p className="text-[0.6875rem] text-gray-400">
            Starts with the built-in Mon–Fri, 8–12 &amp; 1–5 calendar — set up a real one from the toolbar's Calendars button once the schedule is created.
          </p>
          {error && <p className="text-xs text-red-500">{error}</p>}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onCancel} disabled={saving} className="rounded border border-gray-200 px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-50">
            Cancel
          </button>
          <button onClick={handleCreate} disabled={saving} className="xb-head rounded px-3 py-1.5 text-sm text-black disabled:opacity-50" style={{ background: ACCENT }}>
            {saving ? "Creating…" : "Create"}
          </button>
        </div>
      </div>
    </div>
  );
}
