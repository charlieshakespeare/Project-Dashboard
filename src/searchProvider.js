import { createContext, useContext, useEffect } from "react";

/**
 * Lets a page override AppShell's default DOM-walking find-in-page
 * (useFindInPage in ProgramReviewDashboard.jsx) with its own
 * { search(term) -> matches, goTo(i), clear() }. Needed by anything that
 * virtualizes rows (the schedule grid/Gantt) — a TreeWalker over the live DOM
 * can never see a row that isn't mounted, by construction.
 *
 * AppShell owns the Provider (its value is the registration setter); a page
 * calls useRegisterPageSearchProvider(provider) and the registration is torn
 * down automatically on unmount/route change, reverting AppShell to its
 * default DOM search.
 */
export const PageSearchContext = createContext(null);

export function useRegisterPageSearchProvider(provider) {
  const register = useContext(PageSearchContext);
  useEffect(() => {
    if (!register) return;
    register(provider ?? null);
    return () => register(null);
  }, [register, provider]);
}
