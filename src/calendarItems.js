import {
  REGISTER_CATEGORIES,
  extractSheetCalendarRows,
  isRfiOverdue,
  RFI_STATUSES,
  VARIATION_STATUSES,
  statusMeta,
} from "./registers/registerModel.js";

export const CALENDAR_ITEM_KINDS = {
  action: { key: "action", label: "Action", short: "Action" },
  rfi: { key: "rfi", label: "RFI", short: "RFI" },
  variation: { key: "variation", label: "Variation", short: "VAR" },
  approval: { key: "approval", label: "Approval", short: "Approval" },
  "shop-drawing": { key: "shop-drawing", label: "Shop drawing", short: "Drawing" },
  risk: { key: "risk", label: "Key risk", short: "Risk" },
};

export const CALENDAR_KIND_ORDER = ["action", "rfi", "variation", "approval", "shop-drawing", "risk"];

const APPROVAL_STATUS_LABELS = {
  not_started: "Not started",
  in_progress: "In progress",
  approved: "Approved",
};

/**
 * Matches items belonging to the signed-in user:
 *  1. Direct contact link (`assigneeId` in contacts matching userId or email)
 *  2. Fallback by trimmed lowercased contact name when `assigneeId` is absent.
 */
export function getMyContactMatcher(contacts = [], currentUser = null) {
  const email = (currentUser?.email ?? "").trim().toLowerCase();
  const userId = currentUser?.id ?? null;

  const matchedContacts = (contacts ?? []).filter(
    (c) => (userId && c.userId === userId) || (email && (c.email ?? "").trim().toLowerCase() === email),
  );
  const contactIds = new Set(matchedContacts.map((c) => c.id));
  const contactNames = new Set(
    matchedContacts.map((c) => (c.name ?? "").trim().toLowerCase()).filter(Boolean),
  );

  return {
    contactIds,
    contactNames,
    isMine(item) {
      if (!item) return false;
      if (item.assigneeId) return contactIds.has(item.assigneeId);
      const name = (item.assigneeName ?? "").trim().toLowerCase();
      return Boolean(name && contactNames.has(name));
    },
  };
}

/**
 * Collects actions, register entries, approvals, and assigned key risks
 * into a uniform calendar/priority shape across projects.
 */
export function collectCalendarItems(projects = [], nowMs = Date.now()) {
  const items = [];

  for (const p of projects ?? []) {
    const projectId = p.id;
    const projectName = p.name || "Untitled project";

    for (const a of p.actions ?? []) {
      items.push({
        uid: `action:${a.id}`,
        id: a.id,
        kind: "action",
        projectId,
        projectName,
        title: a.text || "Untitled action",
        dueDate: a.dueDate ?? null,
        dueText: a.due ?? "",
        assigneeId: a.assigneeId ?? null,
        assigneeName: a.owner ?? "",
        closed: Boolean(a.closed),
        urgency: a.urgency ?? "medium",
        statusLabel: a.closed ? "Closed" : a.status === "carried" ? "Carried over" : "New this week",
        destination: { page: "actions", label: "project actions" },
        raw: a,
      });
    }

    for (const r of p.rfiRegister ?? []) {
      const closed = r.status === "answered" || r.status === "closed";
      const st = statusMeta(RFI_STATUSES, r.status);
      items.push({
        uid: `rfi:${r.id}`,
        id: r.id,
        kind: "rfi",
        projectId,
        projectName,
        title: r.ref ? `${r.ref}: ${r.subject || "Untitled RFI"}` : (r.subject || "Untitled RFI"),
        dueDate: r.dateDue || null,
        dueText: "",
        assigneeId: r.assignedToId ?? null,
        assigneeName: r.assignedTo ?? "",
        closed,
        urgency: !closed && isRfiOverdue(r, nowMs) ? "high" : "medium",
        statusLabel: st.label,
        destination: { page: "registers", subPage: "rfi", label: "RFI register" },
        raw: r,
      });
    }

    for (const v of p.variationRegister ?? []) {
      const closed = v.status === "approved" || v.status === "rejected" || v.status === "withdrawn";
      const st = statusMeta(VARIATION_STATUSES, v.status);
      items.push({
        uid: `variation:${v.id}`,
        id: v.id,
        kind: "variation",
        projectId,
        projectName,
        title: v.ref ? `${v.ref}: ${v.description || "Untitled variation"}` : (v.description || "Untitled variation"),
        dueDate: v.dateDue || null,
        dueText: "",
        assigneeId: v.assignedToId ?? null,
        assigneeName: v.assignedTo ?? "",
        closed,
        urgency: "medium",
        statusLabel: st.label,
        destination: { page: "registers", subPage: "variations", label: "variation register" },
        raw: v,
      });
    }

    for (const ap of p.approvals ?? []) {
      const closed = ap.status === "approved";
      items.push({
        uid: `approval:${ap.id}`,
        id: ap.id,
        kind: "approval",
        projectId,
        projectName,
        title: ap.name || "Untitled approval",
        dueDate: ap.date || null,
        dueText: "",
        assigneeId: ap.ownerId ?? null,
        assigneeName: ap.owner ?? "",
        closed,
        urgency: "medium",
        statusLabel: APPROVAL_STATUS_LABELS[ap.status] ?? "Not started",
        destination: { page: "registers", subPage: "decisions", label: "decisions & approvals" },
        raw: ap,
      });
    }

    for (const risk of p.keyRisks ?? []) {
      const hasOwner = Boolean(risk.ownerId || (risk.owner ?? "").trim());
      if (!hasOwner) continue;
      items.push({
        uid: `risk:${risk.id}`,
        id: risk.id,
        kind: "risk",
        projectId,
        projectName,
        title: risk.item || "Untitled risk",
        dueDate: null,
        dueText: "",
        assigneeId: risk.ownerId ?? null,
        assigneeName: risk.owner ?? "",
        closed: false,
        urgency: "high",
        statusLabel: risk.decision_needed ? `Decision needed: ${risk.decision_needed}` : "Active risk",
        destination: { page: "risks", label: "project risks" },
        raw: risk,
      });
    }

    for (const cat of REGISTER_CATEGORIES) {
      const wb = p.registerSheets?.[cat.key];
      if (!wb) continue;
      items.push(
        ...extractSheetCalendarRows(wb, {
          category: cat.key,
          projectId,
          projectName,
          nowMs,
        }),
      );
    }
  }

  return items;
}
