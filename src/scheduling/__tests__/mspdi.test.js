import { describe, it, expect } from "vitest";
import { parseMspdi } from "../mspdi.js";

const WEEKDAY_BLOCK = (dayType, working) => working
  ? `<WeekDay><DayType>${dayType}</DayType><DayWorking>1</DayWorking>
      <WorkingTimes>
        <WorkingTime><FromTime>08:00:00</FromTime><ToTime>12:00:00</ToTime></WorkingTime>
        <WorkingTime><FromTime>13:00:00</FromTime><ToTime>17:00:00</ToTime></WorkingTime>
      </WorkingTimes>
    </WeekDay>`
  : `<WeekDay><DayType>${dayType}</DayType><DayWorking>0</DayWorking></WeekDay>`;

const SAMPLE_XML = `<?xml version="1.0"?>
<Project>
  <Name>Sample Program</Name>
  <StartDate>2026-03-02T08:00:00</StartDate>
  <StatusDate>2026-03-10T00:00:00</StatusDate>
  <CalendarUID>1</CalendarUID>
  <Calendars>
    <Calendar>
      <UID>1</UID>
      <Name>Standard</Name>
      <IsBaseCalendar>1</IsBaseCalendar>
      <BaseCalendarUID>-1</BaseCalendarUID>
      <WeekDays>
        ${WEEKDAY_BLOCK(1, false)}
        ${WEEKDAY_BLOCK(2, true)}
        ${WEEKDAY_BLOCK(3, true)}
        ${WEEKDAY_BLOCK(4, true)}
        ${WEEKDAY_BLOCK(5, true)}
        ${WEEKDAY_BLOCK(6, true)}
        ${WEEKDAY_BLOCK(7, false)}
      </WeekDays>
      <Exceptions>
        <Exception>
          <TimePeriod><FromDate>2026-12-25T00:00:00</FromDate><ToDate>2026-12-25T23:59:00</ToDate></TimePeriod>
          <Name>Christmas Day</Name>
          <DayWorking>0</DayWorking>
        </Exception>
      </Exceptions>
      <WorkWeeks></WorkWeeks>
    </Calendar>
  </Calendars>
  <Tasks>
    <Task><UID>0</UID><ID>0</ID><Name></Name></Task>
    <Task>
      <UID>1</UID><ID>1</ID><Name>Phase A</Name><OutlineLevel>1</OutlineLevel><Summary>1</Summary>
    </Task>
    <Task>
      <UID>2</UID><ID>2</ID><Name>Design</Name><OutlineLevel>2</OutlineLevel>
      <Duration>PT40H0M0S</Duration><DurationFormat>7</DurationFormat>
      <ConstraintType>0</ConstraintType><CalendarUID>1</CalendarUID><PercentComplete>0</PercentComplete>
      <Priority>500</Priority>
    </Task>
    <Task>
      <UID>3</UID><ID>3</ID><Name>Build</Name><OutlineLevel>2</OutlineLevel>
      <Duration>PT16H0M0S</Duration><DurationFormat>7</DurationFormat>
      <TotalSlack>0</TotalSlack><FreeSlack>0</FreeSlack><Critical>1</Critical>
      <PredecessorLink>
        <PredecessorUID>2</PredecessorUID>
        <Type>1</Type>
        <LinkLag>600</LinkLag>
        <LagFormat>7</LagFormat>
      </PredecessorLink>
    </Task>
    <Task>
      <UID>4</UID><ID>4</ID><Name>Done</Name><OutlineLevel>1</OutlineLevel><Milestone>1</Milestone>
      <Duration>PT0H0M0S</Duration>
    </Task>
  </Tasks>
</Project>`;

describe("parseMspdi", () => {
  const result = parseMspdi(SAMPLE_XML);

  it("parses project settings", () => {
    expect(result.project.name).toBe("Sample Program");
    expect(result.project.startDate).toBe("2026-03-02T08:00:00");
  });

  it("skips the UID-0 project-summary task", () => {
    expect(result.tasks.find((t) => t.uid === 0)).toBeUndefined();
    expect(result.tasks.length).toBe(4);
  });

  it("derives parentUid from OutlineLevel via a level stack", () => {
    const phaseA = result.tasks.find((t) => t.uid === 1);
    const design = result.tasks.find((t) => t.uid === 2);
    const build = result.tasks.find((t) => t.uid === 3);
    const done = result.tasks.find((t) => t.uid === 4);
    expect(phaseA.parentUid).toBeNull();
    expect(design.parentUid).toBe(1);
    expect(build.parentUid).toBe(1);
    expect(done.parentUid).toBeNull(); // sibling of Phase A, not nested under it
  });

  it("parses Duration as PT..H..M..S regardless of DurationFormat's display unit", () => {
    const design = result.tasks.find((t) => t.uid === 2);
    expect(design.durationMin).toBe(2400); // 40 hours
  });

  it("marks a milestone and gives it zero duration", () => {
    const done = result.tasks.find((t) => t.uid === 4);
    expect(done.isMilestone).toBe(true);
    expect(done.durationMin).toBe(0);
  });

  it("parses the PredecessorLink type from the verified (non-alphabetical) code table", () => {
    const link = result.links.find((l) => l.succUid === 3);
    expect(link.predUid).toBe(2);
    expect(link.type).toBe("FS"); // code 1
  });

  it("converts LinkLag from tenths of a minute to whole minutes", () => {
    const link = result.links.find((l) => l.succUid === 3);
    expect(link.lagMin).toBe(60); // 600 tenths = 60 minutes
  });

  it("resolves LagFormat 7 (days) to the working-time lag bucket", () => {
    const link = result.links.find((l) => l.succUid === 3);
    expect(link.lagFormat).toBe("working");
  });

  it("converts TotalSlack/FreeSlack from tenths of a minute to whole minutes", () => {
    const build = result.tasks.find((t) => t.uid === 3);
    expect(build.totalSlackMin).toBe(0);
    expect(build.freeSlackMin).toBe(0);
    expect(build.critical).toBe(true);
  });

  it("builds the calendar's week pattern from WeekDay/DayType/WorkingTimes", () => {
    const cal = result.calendars[0];
    expect(cal.week[1]).toEqual([]); // Sunday, nonworking
    expect(cal.week[2]).toEqual([{ from: 480, to: 720 }, { from: 780, to: 1020 }]); // Monday
    expect(cal.week[7]).toEqual([]); // Saturday, nonworking
  });

  it("parses a calendar Exception into a raw (unconverted) date-range record", () => {
    const cal = result.calendars[0];
    expect(cal.exceptions).toHaveLength(1);
    expect(cal.exceptions[0]).toMatchObject({
      startMinRaw: "2026-12-25T00:00:00",
      endMinRaw: "2026-12-25T23:59:00",
      working: false,
      name: "Christmas Day",
    });
  });

  it("keeps an unmapped element (e.g. Priority) verbatim under raw, for a lossless round-trip later", () => {
    const design = result.tasks.find((t) => t.uid === 2);
    expect(design.raw.Priority).toBe("500");
  });

  it("warns, rather than throws, on malformed XML", () => {
    expect(() => parseMspdi("<not valid xml")).not.toThrow();
    const bad = parseMspdi("<not valid xml");
    expect(bad.warnings.some((w) => w.type === "parse-error")).toBe(true);
  });
});
