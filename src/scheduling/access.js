/** The single place the schedule builder's beta gate is decided — UX-only
    (RLS on the schedule_* tables, per PB-2, is the real enforcement). */
export function canSeeScheduleBuilder(isAdmin) {
  return !!isAdmin;
}
