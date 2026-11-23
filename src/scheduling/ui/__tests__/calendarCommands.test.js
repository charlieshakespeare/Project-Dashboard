import { describe, it, expect } from "vitest";
import { loadState, applyCommand, invertCommand } from "../scheduleReducer.js";
import {
  WEEK_PRESETS, validateIntervals, makeSetWeekPatternCommand, makeAddExceptionCommand,
  makeUpdateExceptionCommand, makeDeleteExceptionCommand, partitionNewExceptions,
  makeAddHolidaysCommand, makeAddRdoCommand, makeRecordWetDayCommand,
  makeAssignTemplateCommand, diffTemplateUpdate, makeUpdateFromTemplateCommand,
} from "../calendarCommands.js";

function freshState({ calendarId = null } = {}) {
  return loadState({
    schedule: { id: "sched-1", project_id: "proj-1", name: "Test", kind: "xburo", version: 1, locked_by: "me", locked_at: new Date().toISOString(), start_date: "2026-01-05T08:00:00", status_date: null, calendar_id: calendarId, options: {}, extra: {} },
    calendars: calendarId ? [{ id: calendarId, program_id: null, schedule_id: "sched-1", name: "Standard", week: WEEK_PRESETS["5-day"], extra: {} }] : [],
    exceptions: [], tasks: [], links: [], baselines: [],
  });
}

function undoRedoRoundTrip(state, command) {
  const afterApply = applyCommand(state, command);
  const afterUndo = applyCommand(afterApply, invertCommand(command));
  const afterRedo = applyCommand(afterUndo, command);
  return { afterApply, afterUndo, afterRedo };
}

describe("validateIntervals", () => {
  it("accepts non-overlapping, in-range intervals", () => {
    expect(validateIntervals([{ from: 0, to: 60 }, { from: 60, to: 120 }])).toBeNull();
  });
  it("rejects overlapping intervals", () => {
    expect(validateIntervals([{ from: 0, to: 100 }, { from: 50, to: 150 }])).toMatch(/overlap/);
  });
  it("rejects out-of-range intervals", () => {
    expect(validateIntervals([{ from: -10, to: 60 }])).toMatch(/Invalid interval/);
    expect(validateIntervals([{ from: 0, to: 1500 }])).toMatch(/Invalid interval/);
    expect(validateIntervals([{ from: 100, to: 50 }])).toMatch(/Invalid interval/);
  });
});

describe("makeSetWeekPatternCommand", () => {
  it("creates the schedule's calendar and points schedule.calendar_id at it when none exists yet", () => {
    const state = freshState();
    const cmd = makeSetWeekPatternCommand(state, WEEK_PRESETS["5-day"]);
    expect(cmd.error).toBeUndefined();
    const applied = applyCommand(state, cmd);
    expect(applied.scheduleMeta.calendar_id).toBeTruthy();
    expect(applied.calendars[applied.scheduleMeta.calendar_id].week).toEqual(WEEK_PRESETS["5-day"]);
  });

  it("patches week on an existing calendar instead of creating a second one", () => {
    const state = freshState({ calendarId: "cal-1" });
    const cmd = makeSetWeekPatternCommand(state, WEEK_PRESETS["7-day"]);
    const applied = applyCommand(state, cmd);
    expect(Object.keys(applied.calendars)).toEqual(["cal-1"]);
    expect(applied.calendars["cal-1"].week).toEqual(WEEK_PRESETS["7-day"]);
  });

  it("returns null when the pattern is unchanged", () => {
    const state = freshState({ calendarId: "cal-1" });
    expect(makeSetWeekPatternCommand(state, WEEK_PRESETS["5-day"])).toBeNull();
  });

  it("returns an error for overlapping intervals instead of a command", () => {
    const state = freshState();
    const bad = { ...WEEK_PRESETS["5-day"], 2: [{ from: 0, to: 100 }, { from: 50, to: 150 }] };
    expect(makeSetWeekPatternCommand(state, bad).error).toMatch(/overlap/);
  });

  it("undo of create removes the calendar and resets calendar_id", () => {
    const state = freshState();
    const cmd = makeSetWeekPatternCommand(state, WEEK_PRESETS["5-day"]);
    const { afterUndo } = undoRedoRoundTrip(state, cmd);
    expect(afterUndo.scheduleMeta.calendar_id).toBeNull();
    expect(afterUndo.calendars).toEqual({});
  });
});

describe("exception CRUD", () => {
  it("adds, updates, and deletes an exception, each undoable", () => {
    const state = freshState({ calendarId: "cal-1" });
    const addCmd = makeAddExceptionCommand(state, "cal-1", { startDate: "2026-12-25", endDate: "2026-12-25", name: "Christmas Day", working: false });
    const afterAdd = applyCommand(state, addCmd);
    const id = addCmd.ops[0].id;
    expect(afterAdd.exceptions[id].name).toBe("Christmas Day");

    const updateCmd = makeUpdateExceptionCommand(afterAdd, id, { name: "Christmas Day (QLD)" });
    const afterUpdate = applyCommand(afterAdd, updateCmd);
    expect(afterUpdate.exceptions[id].name).toBe("Christmas Day (QLD)");

    const deleteCmd = makeDeleteExceptionCommand(afterUpdate, id);
    const afterDelete = applyCommand(afterUpdate, deleteCmd);
    expect(afterDelete.exceptions[id]).toBeUndefined();

    const { afterUndo } = undoRedoRoundTrip(afterAdd, updateCmd);
    expect(afterUndo.exceptions[id].name).toBe("Christmas Day");
  });

  it("rejects an end date before the start date", () => {
    const state = freshState({ calendarId: "cal-1" });
    expect(makeAddExceptionCommand(state, "cal-1", { startDate: "2026-12-25", endDate: "2026-12-20", name: "Bad", working: false }).error).toMatch(/End date/);
  });

  it("validates custom working intervals on a working exception", () => {
    const state = freshState({ calendarId: "cal-1" });
    const cmd = makeAddExceptionCommand(state, "cal-1", {
      startDate: "2026-12-25", endDate: "2026-12-25", name: "Special hours", working: true,
      intervals: [{ from: 0, to: 100 }, { from: 50, to: 150 }],
    });
    expect(cmd.error).toMatch(/overlap/);
  });
});

describe("partitionNewExceptions", () => {
  it("splits candidates into new vs. already-present by date+name+working", () => {
    const state = freshState({ calendarId: "cal-1" });
    const existingCmd = makeAddExceptionCommand(state, "cal-1", { startDate: "2026-12-25", endDate: "2026-12-25", name: "Christmas Day", working: false });
    const afterExisting = applyCommand(state, existingCmd);
    const existingRows = Object.values(afterExisting.exceptions).filter((e) => e.calendar_id === "cal-1");
    const { toAdd, duplicates } = partitionNewExceptions(existingRows, [
      { start_date: "2026-12-25", end_date: "2026-12-25", name: "Christmas Day", working: false },
      { start_date: "2026-12-26", end_date: "2026-12-26", name: "Boxing Day", working: false },
    ]);
    expect(duplicates).toHaveLength(1);
    expect(toAdd).toEqual([{ start_date: "2026-12-26", end_date: "2026-12-26", name: "Boxing Day", working: false }]);
  });
});

describe("makeAddHolidaysCommand / makeAddRdoCommand / makeRecordWetDayCommand", () => {
  it("adds multiple exceptions as one undoable command", () => {
    const state = freshState({ calendarId: "cal-1" });
    const cmd = makeAddHolidaysCommand(state, "cal-1", [
      { start_date: "2026-12-25", end_date: "2026-12-25", name: "Christmas Day", working: false, intervals: null },
      { start_date: "2026-12-26", end_date: "2026-12-26", name: "Boxing Day", working: false, intervals: null },
    ]);
    expect(cmd.ops).toHaveLength(2);
    const { afterUndo } = undoRedoRoundTrip(state, cmd);
    expect(afterUndo.exceptions).toEqual({});
  });

  it("makeAddRdoCommand skips dates already recorded on the calendar", () => {
    const state = freshState({ calendarId: "cal-1" });
    const first = applyCommand(state, makeAddRdoCommand(state, "cal-1", ["2026-02-13"]));
    const second = makeAddRdoCommand(first, "cal-1", ["2026-02-13", "2026-02-27"]);
    expect(second.ops).toHaveLength(1);
    expect(second.ops[0].after.start_date).toBe("2026-02-27");
  });

  it("makeRecordWetDayCommand folds a note into the exception name", () => {
    const state = freshState({ calendarId: "cal-1" });
    const cmd = makeRecordWetDayCommand(state, "cal-1", ["2026-03-01"], "site flooded");
    expect(cmd.ops[0].after.name).toBe("Wet weather (site flooded)");
  });
});

describe("template assignment and update-from-template", () => {
  const template = { id: "tmpl-1", name: "XBURO standard", week: WEEK_PRESETS["5-day"] };
  const templateExceptions = [
    { start_date: "2026-12-25", end_date: "2026-12-25", name: "Christmas Day", working: false, intervals: null },
  ];

  it("copies the template's week and exceptions into a new, independent schedule-owned calendar", () => {
    const state = freshState();
    const cmd = makeAssignTemplateCommand(state, template, templateExceptions);
    const applied = applyCommand(state, cmd);
    const newCalId = cmd.ops[0].id;
    expect(applied.calendars[newCalId].week).toEqual(WEEK_PRESETS["5-day"]);
    expect(applied.calendars[newCalId].extra.templateSourceId).toBe("tmpl-1");
    const copiedExceptionIds = Object.keys(applied.exceptions);
    expect(copiedExceptionIds).toHaveLength(1);
    expect(applied.exceptions[copiedExceptionIds[0]].name).toBe("Christmas Day");
    // schedule.calendar_id is untouched — assigning doesn't force it as the default
    expect(applied.scheduleMeta.calendar_id).toBeNull();
  });

  it("diffTemplateUpdate finds additions and removals relative to the stored snapshot, not the live calendar", () => {
    const state = freshState();
    const assigned = applyCommand(state, makeAssignTemplateCommand(state, template, templateExceptions));
    const newCalId = Object.keys(assigned.calendars)[0];

    // user manually adds an unrelated exception directly on the copy — must survive any diff/update
    const userAdded = applyCommand(assigned, makeAddExceptionCommand(assigned, newCalId, { startDate: "2026-06-01", endDate: "2026-06-01", name: "Site closure", working: false }));

    const updatedTemplateExceptions = [
      { start_date: "2026-12-26", end_date: "2026-12-26", name: "Boxing Day", working: false, intervals: null }, // Christmas Day removed, Boxing Day added
    ];
    const { toAdd, toRemove } = diffTemplateUpdate(userAdded.calendars[newCalId], updatedTemplateExceptions);
    expect(toAdd).toEqual(updatedTemplateExceptions);
    expect(toRemove.map((e) => e.name)).toEqual(["Christmas Day"]);

    const updateCmd = makeUpdateFromTemplateCommand(userAdded, newCalId, updatedTemplateExceptions);
    const applied = applyCommand(userAdded, updateCmd);
    const names = Object.values(applied.exceptions).map((e) => e.name).sort();
    expect(names).toEqual(["Boxing Day", "Site closure"]); // Christmas Day removed, Boxing Day added, user's own exception untouched
  });

  it("returns null when the template hasn't changed since the last sync", () => {
    const state = freshState();
    const assigned = applyCommand(state, makeAssignTemplateCommand(state, template, templateExceptions));
    const newCalId = Object.keys(assigned.calendars)[0];
    expect(makeUpdateFromTemplateCommand(assigned, newCalId, templateExceptions)).toBeNull();
  });
});
