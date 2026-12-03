import { describe, it, expect } from "vitest";
import { collectCalendarItems, getMyContactMatcher } from "../calendarItems.js";

describe("getMyContactMatcher", () => {
  const contacts = [
    { id: "c1", name: "Alice Smith", email: "alice@example.com", userId: "u1" },
    { id: "c2", name: "Bob Jones", email: "bob@example.com", userId: null },
    { id: "c3", name: "Charlie Brown", email: "charlie@example.com", userId: null },
  ];

  it("matches by userId or case-insensitive email", () => {
    const alice = getMyContactMatcher(contacts, { id: "u1", email: "other@example.com" });
    expect(alice.isMine({ assigneeId: "c1", assigneeName: "" })).toBe(true);
    expect(alice.isMine({ assigneeId: "c2", assigneeName: "Bob Jones" })).toBe(false);

    const bob = getMyContactMatcher(contacts, { id: "u99", email: "BOB@EXAMPLE.COM" });
    expect(bob.isMine({ assigneeId: "c2", assigneeName: "" })).toBe(true);
  });

  it("falls back to contact name when assigneeId is absent", () => {
    const bob = getMyContactMatcher(contacts, { id: "u99", email: "bob@example.com" });
    expect(bob.isMine({ assigneeId: null, assigneeName: "  bob jones " })).toBe(true);
    expect(bob.isMine({ assigneeId: null, assigneeName: "Charlie Brown" })).toBe(false);
  });

  it("does not match by name if a different assigneeId is explicitly linked", () => {
    const alice = getMyContactMatcher(contacts, { id: "u1", email: "alice@example.com" });
    expect(alice.isMine({ assigneeId: "c2", assigneeName: "Alice Smith" })).toBe(false);
  });
});

describe("collectCalendarItems", () => {
  const now = new Date(2026, 11, 3, 12, 0, 0).getTime(); // 2026-12-03

  it("collects actions, RFIs, variations, approvals, and assigned key risks with destination routes", () => {
    const projects = [
      {
        id: "p1",
        name: "Water Plant",
        actions: [
          { id: "a1", text: "Issue tender", owner: "Alice", assigneeId: "c1", dueDate: "2026-12-05", status: "new", closed: false, urgency: "high" },
        ],
        rfiRegister: [
          { id: "r1", ref: "RFI-001", subject: "Slab reinforcement", assignedTo: "Alice", assignedToId: "c1", dateDue: "2026-12-01", status: "open" },
          { id: "r2", ref: "RFI-002", subject: "Door hardware", assignedTo: "Bob", assignedToId: "c2", dateDue: "2026-11-20", status: "answered" },
        ],
        variationRegister: [
          { id: "v1", ref: "VAR-001", description: "Extra trenching", assignedTo: "Bob", assignedToId: "c2", dateDue: "2026-12-10", status: "submitted" },
          { id: "v2", ref: "VAR-002", description: "Signage credit", assignedTo: "Bob", assignedToId: "c2", dateDue: "2026-12-02", status: "approved" },
        ],
        approvals: [
          { id: "ap1", name: "BA Approval", owner: "Alice", ownerId: "c1", date: "2026-12-12", status: "in_progress" },
          { id: "ap2", name: "DA Approval", owner: "Alice", ownerId: "c1", date: "2026-11-01", status: "approved" },
        ],
        keyRisks: [
          { id: "k1", item: "Power connection delay", owner: "Alice", ownerId: "c1", decision_needed: "Approve generator" },
          { id: "k2", item: "Unassigned risk", owner: "", ownerId: null, decision_needed: "" },
        ],
      },
    ];

    const items = collectCalendarItems(projects, now);
    expect(items).toHaveLength(8);

    const rfiOpen = items.find((i) => i.uid === "rfi:r1");
    expect(rfiOpen).toMatchObject({
      kind: "rfi",
      title: "RFI-001: Slab reinforcement",
      assigneeId: "c1",
      closed: false,
      urgency: "high",
      destination: { page: "registers", subPage: "rfi" },
    });

    const rfiAnswered = items.find((i) => i.uid === "rfi:r2");
    expect(rfiAnswered.closed).toBe(true);
    expect(rfiAnswered.urgency).toBe("medium");

    const varPending = items.find((i) => i.uid === "variation:v1");
    expect(varPending).toMatchObject({
      kind: "variation",
      title: "VAR-001: Extra trenching",
      dueDate: "2026-12-10",
      closed: false,
      destination: { page: "registers", subPage: "variations" },
    });

    const varApproved = items.find((i) => i.uid === "variation:v2");
    expect(varApproved.closed).toBe(true);

    const apOpen = items.find((i) => i.uid === "approval:ap1");
    expect(apOpen).toMatchObject({
      kind: "approval",
      closed: false,
      destination: { page: "registers", subPage: "decisions" },
    });

    const apClosed = items.find((i) => i.uid === "approval:ap2");
    expect(apClosed.closed).toBe(true);

    const risk = items.find((i) => i.uid === "risk:k1");
    expect(risk).toMatchObject({
      kind: "risk",
      title: "Power connection delay",
      assigneeId: "c1",
      urgency: "high",
      destination: { page: "risks" },
    });
    expect(items.find((i) => i.uid === "risk:k2")).toBeUndefined();
  });

  it("includes assigned rows from customizable registerSheets and matches them to contacts", () => {
    const projects = [
      {
        id: "p1",
        name: "Civic Centre",
        actions: [],
        registerSheets: {
          rfi: {
            activeSheet: 0,
            sheets: [
              {
                name: "RFI Register",
                rows: [
                  ["RFI #", "Subject", "Assigned to", "Due date", "Status"],
                  ["RFI-010", "Clarify glazing", "Alice Smith", "2026-12-18", "Open"],
                ],
              },
            ],
          },
        },
      },
    ];
    const items = collectCalendarItems(projects, now);
    expect(items).toHaveLength(1);
    const alice = getMyContactMatcher(
      [{ id: "c1", name: "Alice Smith", email: "alice@example.com", userId: "u1" }],
      { id: "u1", email: "alice@example.com" },
    );
    expect(alice.isMine(items[0])).toBe(true);
    expect(items[0].destination).toEqual({
      page: "registers",
      subPage: "rfi",
      label: "RFI register",
    });
  });
});
