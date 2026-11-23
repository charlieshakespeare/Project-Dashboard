import { useEffect, useRef, useState } from "react";
import * as db from "../../db.js";
import { saveChanges, ScheduleLockError, ScheduleVersionConflictError } from "../scheduleDb.js";
import { isDirty, snapshotDirty, buildSavePayload } from "./scheduleReducer.js";

/**
 * Debounced autosave — reuses db.createPatchDebouncer (the same 400ms-by-default
 * helper every other write in the app goes through) rather than inventing a new
 * one, just with a 1500ms delay and a single fixed key (only one schedule is ever
 * open at a time in this page).
 *
 * Returns { status, conflict, reload } — status is "saved" | "saving" | "unsaved" | "failed".
 * On a version_conflict/lock_not_held, autosave freezes (no further attempts) and
 * `conflict` is set; local edits stay visible and editable, nothing is discarded
 * until the caller invokes `reload()`.
 */
export function useAutosave(scheduleId, state, dispatch, canEdit) {
  const [status, setStatus] = useState("saved");
  const [conflict, setConflict] = useState(null);
  const scheduler = useRef(db.createPatchDebouncer(1500)).current;
  const frozenRef = useRef(false);

  useEffect(() => {
    if (!canEdit || frozenRef.current || !isDirty(state)) {
      if (!isDirty(state) && status !== "saving") setStatus("saved");
      return;
    }
    setStatus("unsaved");
    const snapshot = snapshotDirty(state);
    const payload = buildSavePayload(state, snapshot);
    scheduler("schedule", { snapshot, payload }, async ({ snapshot: snap, payload: pay }) => {
      setStatus("saving");
      try {
        const newVersion = await saveChanges(scheduleId, state.scheduleMeta.version, pay);
        dispatch({ type: "MARK_SAVED", payload: { ...snap, newVersion } });
        setStatus("saved");
      } catch (e) {
        if (e instanceof ScheduleVersionConflictError || e instanceof ScheduleLockError) {
          frozenRef.current = true;
          setConflict(e.message);
        } else {
          setStatus("failed");
        }
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, canEdit]);

  useEffect(() => {
    const handler = (e) => { if (isDirty(state)) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [state]);

  // Flush on unmount (route/tab change) — best effort, matches the app's
  // existing `schedule.flush()`-on-route-change convention elsewhere.
  useEffect(() => () => scheduler.flush(), [scheduler]);

  const acknowledgeConflict = () => {
    frozenRef.current = false;
    setConflict(null);
  };

  return { status, conflict, acknowledgeConflict };
}
