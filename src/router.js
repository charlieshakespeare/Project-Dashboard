import { useEffect, useState } from "react";

/** Minimal pathname-based router — no library, just history.pushState + popstate.
    The app's surface is small (hub, /program/:id, /share/:token) so this is enough. */
export function useRoute() {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  return path;
}

export function navigate(path) {
  window.history.pushState({}, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

// Path builders — single source of truth for every /program/:id/... URL shape,
// so call sites never hand-assemble template strings.
export function programPath(programId) {
  return `/program/${encodeURIComponent(programId)}`;
}
export function programTeamPath(programId) {
  return `${programPath(programId)}/team`;
}
export function programContactsPath(programId) {
  return `${programPath(programId)}/contacts`;
}
export function programCalendarPath(programId) {
  return `${programPath(programId)}/calendar`;
}
export function programFeedbackPath(programId) {
  return `${programPath(programId)}/feedback`;
}
export const PROJECT_PAGES = ["overview", "actions", "program", "risks", "registers", "reports", "team", "samples"];
export function projectPath(programId, projectId, page = "overview") {
  const suffix = page && page !== "overview" ? `/${page}` : "";
  return `${programPath(programId)}/project/${encodeURIComponent(projectId)}${suffix}`;
}
export function projectRegisterPath(programId, projectId, category = null) {
  const base = projectPath(programId, projectId, "registers");
  return category ? `${base}/${encodeURIComponent(category)}` : base;
}
// The "program" page's own sub-tab (PB-3): .../program with no suffix is the
// Schedule builder (default); .../program/details is the Details page that
// used to be the whole of "program". Admin-gated — see scheduling/access.js.
export function projectProgramDetailsPath(programId, projectId) {
  return `${projectPath(programId, projectId, "program")}/details`;
}
