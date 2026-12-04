import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";

const ACCENT = "#92D050";

export function AddContactMiniForm({ onCancel, onCreate, showOrganisation = false }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [organisation, setOrganisation] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await onCreate({
        name: name.trim(),
        email: email.trim() || null,
        organisation: showOrganisation ? (organisation.trim() || null) : null,
        isExternal: true,
        receivesReminders: false,
      });
    } catch (e2) {
      setErr(e2.message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="p-2 space-y-1.5">
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Name"
        required
        className="w-full rounded border border-gray-200 px-1.5 py-1 text-xs outline-none"
      />
      <input
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        type="email"
        placeholder="Email (optional)"
        className="w-full rounded border border-gray-200 px-1.5 py-1 text-xs outline-none"
      />
      {showOrganisation && (
        <input
          value={organisation}
          onChange={(e) => setOrganisation(e.target.value)}
          placeholder="Organisation (optional)"
          className="w-full rounded border border-gray-200 px-1.5 py-1 text-xs outline-none"
        />
      )}
      {err && <p className="text-xs text-red-500">{err}</p>}
      <div className="flex items-center gap-2 pt-0.5">
        <button
          type="submit"
          disabled={busy || !name.trim()}
          className="xb-head rounded px-2 py-1 text-xs text-black! disabled:opacity-50"
          style={{ background: ACCENT }}
        >
          {busy ? "Adding…" : "Add & assign"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="text-xs text-gray-400! hover:text-gray-600!"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

/**
 * Searchable contacts combobox with fixed-positioned dropdown so it is never
 * clipped inside overflow-x-auto tables or sticky headers.
 */
export default function ContactPicker({
  value = "",
  contactId = null,
  contacts = [],
  onTextChange,
  onSelect,
  onClear,
  onCreateContact,
  placeholder = "Search contacts…",
  className = "",
  inputClassName = "",
  showOrganisation = false,
}) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [coords, setCoords] = useState(null);
  const wrapRef = useRef(null);

  const query = String(value ?? "").trim().toLowerCase();
  const matches = query
    ? contacts.filter((c) =>
        (c.name ?? "").toLowerCase().includes(query)
        || (c.email ?? "").toLowerCase().includes(query)
        || (c.organisation ?? "").toLowerCase().includes(query)
      )
    : contacts;

  const linkedContact = contactId ? contacts.find((c) => c.id === contactId) : null;

  const close = () => {
    setOpen(false);
    setAdding(false);
  };

  const updateCoords = () => {
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const menuWidth = Math.max(240, rect.width);
    const left = Math.min(rect.left, Math.max(8, window.innerWidth - menuWidth - 8));
    const spaceBelow = window.innerHeight - rect.bottom;
    const openAbove = spaceBelow < 220 && rect.top > spaceBelow;
    setCoords({
      left,
      top: openAbove ? undefined : rect.bottom + 4,
      bottom: openAbove ? window.innerHeight - rect.top + 4 : undefined,
      width: menuWidth,
    });
  };

  useLayoutEffect(() => {
    if (!open) return undefined;
    updateCoords();
    const handle = () => updateCoords();
    window.addEventListener("scroll", handle, true);
    window.addEventListener("resize", handle);
    return () => {
      window.removeEventListener("scroll", handle, true);
      window.removeEventListener("resize", handle);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const linkedTitle = linkedContact
    ? [linkedContact.name, linkedContact.organisation, linkedContact.email].filter(Boolean).join(" · ")
    : "Linked contact";

  return (
    <div
      ref={wrapRef}
      className={`relative ${className}`}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) close();
      }}
    >
      <div className="flex items-center gap-1">
        {contactId && (
          <span
            className="h-1.5 w-1.5 rounded-full shrink-0"
            style={{ background: ACCENT }}
            title={linkedTitle}
          />
        )}
        <input
          type="text"
          value={value ?? ""}
          onChange={(e) => {
            setOpen(true);
            onTextChange?.(e.target.value);
          }}
          onFocus={() => setOpen(true)}
          placeholder={placeholder}
          className={
            inputClassName
            || "w-full min-w-0 bg-transparent outline-none rounded px-1 -mx-1 focus:bg-gray-100 text-inherit"
          }
        />
      </div>

      {open && coords && (
        <div
          style={{
            position: "fixed",
            left: coords.left,
            top: coords.top,
            bottom: coords.bottom,
            width: coords.width,
          }}
          className="z-[60] rounded border border-gray-200 bg-white shadow-lg text-xs max-h-60 overflow-auto text-left"
        >
          {adding && onCreateContact ? (
            <AddContactMiniForm
              showOrganisation={showOrganisation}
              onCancel={() => setAdding(false)}
              onCreate={async (fields) => {
                const created = await onCreateContact(fields);
                onSelect?.(created);
                close();
              }}
            />
          ) : (
            <>
              {matches.map((c) => {
                const selected = contactId === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      onSelect?.(c);
                      close();
                    }}
                    className={`flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left hover:bg-gray-50 ${
                      selected ? "bg-[#EAF6DA]/60 text-black! xb-head" : "text-gray-800!"
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      <span>{c.name}</span>
                      {c.email && (
                        <span className="ml-1.5 text-[0.6875rem] text-gray-400">{c.email}</span>
                      )}
                    </span>
                    {c.organisation && (
                      <span className="text-[0.6875rem] text-gray-400 truncate max-w-[5.625rem] shrink-0">
                        {c.organisation}
                      </span>
                    )}
                  </button>
                );
              })}
              {matches.length === 0 && (
                <div className="px-2.5 py-2 text-gray-400">No matching contacts.</div>
              )}
              {onCreateContact && (
                <button
                  type="button"
                  onClick={() => setAdding(true)}
                  className="flex w-full items-center gap-1 px-2.5 py-1.5 text-left text-gray-600! hover:bg-gray-50 border-t border-gray-100"
                >
                  <Plus size="0.75rem" /> Add new contact
                </button>
              )}
              {contactId && onClear && (
                <button
                  type="button"
                  onClick={() => {
                    onClear();
                    close();
                  }}
                  className="w-full px-2.5 py-1.5 text-left text-gray-400! hover:bg-gray-50 border-t border-gray-100"
                >
                  — Unassigned —
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
