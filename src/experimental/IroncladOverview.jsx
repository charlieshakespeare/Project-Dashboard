// Experimental Superdesign restyle of the REAL Overview page (ProgramReviewDashboard.jsx's
// Overview component), wired to real program data this time rather than the mockup's static
// sample content. Still fully isolated: its own file, its own route
// (/program/:id/ironclad, wired in App.jsx), its own scoped <style> block. The real
// Overview component is completely untouched — this reads the same db.loadProgramData()
// everyone else uses, but never writes anything: no editing here, purely a read-only
// visual evaluation of the design direction against real content. If the direction is
// kept, the next step is wiring real edits into the real Overview, not into this file.
import { useEffect, useState } from "react";
import { HardHat, Search, Plus, CheckCircle2, FilePlus, LogOut } from "lucide-react";
import * as db from "../db.js";
import { formatMoney } from "../format.js";

const IRONCLAD_CSS = `
  @import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@300;400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap');

  .ironclad-root {
    --industrial-green: #22c55e;
    --industrial-black: #0a0a0a;
    --industrial-grey: #171717;
    --industrial-border: #404040;
    font-family: 'Space Grotesk', sans-serif;
    background-color: var(--industrial-black);
    color: #ffffff;
  }
  .ironclad-root .mono { font-family: 'JetBrains Mono', monospace; }
  .ironclad-root .concrete-texture {
    background-image: url("https://www.transparenttextures.com/patterns/concrete-wall.png");
    background-color: var(--industrial-grey);
  }
  .ironclad-root .metal-shimmer {
    background: linear-gradient(135deg, rgba(255,255,255,0.05) 0%, rgba(255,255,255,0) 50%, rgba(255,255,255,0.05) 100%);
  }
  .ironclad-root .stamped-border { border: 1px solid var(--industrial-border); box-shadow: inset 0 0 10px rgba(0,0,0,0.5); }
  .ironclad-root ::-webkit-scrollbar { width: 8px; }
  .ironclad-root ::-webkit-scrollbar-track { background: var(--industrial-black); }
  .ironclad-root ::-webkit-scrollbar-thumb { background: var(--industrial-border); border-radius: 0px; }
  .ironclad-root ::-webkit-scrollbar-thumb:hover { background: var(--industrial-green); }
`;

// RAG health -> this theme's own dot colours (not the real app's RAG palette, since this
// is a from-scratch visual direction, not a reskin of the existing one).
const HEALTH_DOT = { green: "#22c55e", amber: "#f59e0b", red: "#ef4444" };

export default function IroncladOverview({ session, programId }) {
  const [state, setState] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await db.loadProgramData(programId);
        if (!cancelled) setState(data);
      } catch (e) {
        if (!cancelled) setError(e.message || "Couldn't load this program.");
      }
    })();
    return () => { cancelled = true; };
  }, [programId]);

  if (error) {
    return <div className="ironclad-root min-h-screen p-8"><style>{IRONCLAD_CSS}</style><p className="text-red-500 mono text-sm">{error}</p></div>;
  }
  if (!state) {
    return <div className="ironclad-root min-h-screen p-8"><style>{IRONCLAD_CSS}</style><p className="text-neutral-500 mono text-sm">Loading…</p></div>;
  }

  const { program, projects } = state;
  const totalBudget = projects.reduce((sum, p) => sum + (Number(p.budgetAmount) || 0), 0);
  const tbcCount = projects.filter((p) => p.budgetTbc).length;
  const atRisk = projects.filter((p) => p.health === "amber").length;
  const issues = projects.filter((p) => p.health === "red").length;
  const openCount = (p) => p.actions.filter((a) => !a.closed).length;

  // Real keyRisks/decisions live per-project (not aggregated anywhere in the real
  // Overview) — flattened here across the whole program, capped for the layout.
  const risks = projects
    .flatMap((p) => p.keyRisks.filter((r) => r.item).map((r) => ({ ...r, projectName: p.name })))
    .slice(0, 3);
  const decisions = projects
    .flatMap((p) => p.decisions.filter((d) => d.name).map((d) => ({ ...d, projectName: p.name })))
    .slice(0, 3);

  return (
    <div className="ironclad-root">
      <style>{IRONCLAD_CSS}</style>
      <div className="flex h-screen bg-black overflow-hidden">
        {/* SIDEBAR — real project list, not the mockup's generic nav */}
        <aside className="w-64 flex flex-col border-r border-neutral-800 bg-[#0c0c0c] z-50">
          <div className="p-6 flex items-center gap-3 border-b border-neutral-800">
            <div className="w-10 h-10 bg-green-500 flex items-center justify-center rounded-sm">
              <HardHat className="text-black" size={22} />
            </div>
            <span className="text-lg font-bold tracking-tighter uppercase truncate">{program.name || "Program"}<span className="text-green-500">.</span></span>
          </div>

          <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
            <div className="text-[10px] text-neutral-500 font-bold uppercase tracking-widest mb-4 mt-2 px-2">Projects</div>
            {projects.map((p) => (
              <div key={p.id} className="flex items-center gap-3 px-3 py-2 text-neutral-300 border-l-2 border-transparent hover:border-green-500 hover:bg-neutral-900 transition-all">
                <span className="w-2 h-2 rounded-full shrink-0" style={{ background: HEALTH_DOT[p.health] ?? HEALTH_DOT.green }} />
                <span className="text-sm font-medium truncate flex-1">{p.name || "Untitled"}</span>
                {openCount(p) > 0 && <span className="text-[10px] text-neutral-500 mono shrink-0">{openCount(p)}</span>}
              </div>
            ))}
            {projects.length === 0 && <p className="text-xs text-neutral-600 px-3">No projects.</p>}
          </nav>

          <div className="p-4 border-t border-neutral-800">
            <div className="bg-neutral-900 p-3 flex items-center gap-3 border border-neutral-800">
              <div className="flex-1 overflow-hidden">
                <p className="text-xs font-bold truncate">{session?.user?.email ?? "Signed in"}</p>
                <p className="text-[10px] text-neutral-500 truncate">Read-only design preview</p>
              </div>
              <LogOut className="text-neutral-500" size={16} />
            </div>
          </div>
        </aside>

        {/* MAIN CONTENT */}
        <main className="flex-1 flex flex-col relative overflow-y-auto">
          {/* HEADER — real program name / week-ending / rev */}
          <header className="h-20 border-b border-neutral-800 px-8 flex items-center justify-between bg-black/50 backdrop-blur-md sticky top-0 z-40">
            <div className="flex flex-col">
              <div className="flex items-center gap-3">
                <span className="text-neutral-500 mono text-xs uppercase tracking-[0.2em]">Program / Overview</span>
                <span className="px-2 py-0.5 bg-green-500/10 text-green-500 border border-green-500/20 text-[10px] font-bold uppercase tracking-wider">Rev {program.rev}</span>
              </div>
              <h1 className="text-2xl font-black uppercase tracking-tight truncate max-w-xl">{program.name || "Untitled program"}</h1>
            </div>

            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2 border border-neutral-800 px-3 py-1.5 bg-neutral-900">
                <Search className="text-neutral-500" size={16} />
                <input type="text" disabled placeholder="Search (visual only)" className="bg-transparent border-none text-sm focus:ring-0 text-white w-48 placeholder-neutral-600" />
              </div>
              <button disabled className="bg-green-600/60 text-black/70 font-black px-6 py-2 flex items-center gap-2 cursor-not-allowed">
                <Plus size={16} />
                NEW ACTION
              </button>
            </div>
          </header>

          <div className="p-8 space-y-8 relative">
            {/* STATS — same figures as the real Overview's KPI cards */}
            <section className="grid grid-cols-1 md:grid-cols-4 gap-6">
              <div className="concrete-texture stamped-border p-6 relative overflow-hidden">
                <div className="metal-shimmer absolute inset-0 opacity-30" />
                <div className="relative z-10">
                  <p className="text-[10px] text-neutral-400 font-bold uppercase tracking-widest mb-1">Total Projects</p>
                  <h3 className="text-4xl font-black mono">{projects.length}</h3>
                </div>
              </div>
              <div className="concrete-texture stamped-border p-6 relative overflow-hidden">
                <div className="metal-shimmer absolute inset-0 opacity-30" />
                <div className="relative z-10">
                  <p className="text-[10px] text-neutral-400 font-bold uppercase tracking-widest mb-1">Program Budget</p>
                  <h3 className="text-4xl font-black mono text-white">{formatMoney(totalBudget)}</h3>
                  {tbcCount > 0 && <p className="text-[10px] text-neutral-500 mt-2 mono">{tbcCount} TBC</p>}
                </div>
              </div>
              <div className="concrete-texture stamped-border p-6 relative overflow-hidden">
                <div className="metal-shimmer absolute inset-0 opacity-30" />
                <div className="relative z-10">
                  <p className="text-[10px] text-neutral-400 font-bold uppercase tracking-widest mb-1">At Risk</p>
                  <h3 className="text-4xl font-black mono text-orange-400">{atRisk}</h3>
                </div>
              </div>
              <div className="concrete-texture stamped-border p-6 relative overflow-hidden">
                <div className="metal-shimmer absolute inset-0 opacity-30" />
                <div className="relative z-10">
                  <p className="text-[10px] text-neutral-400 font-bold uppercase tracking-widest mb-1">Issues</p>
                  <h3 className="text-4xl font-black mono text-red-500">{issues}</h3>
                </div>
              </div>
            </section>

            {/* PROJECT TABLE + RISKS */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
              <div className="lg:col-span-2">
                <div className="flex items-center gap-2 mb-4 px-2">
                  <div className="w-3 h-3 bg-green-500" />
                  <h2 className="text-lg font-black uppercase tracking-wider">Project Registry</h2>
                </div>

                <div className="bg-neutral-900/50 border border-neutral-800 overflow-hidden">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="bg-neutral-900 border-b border-neutral-800 text-[10px] font-bold uppercase text-neutral-400 tracking-widest">
                        <th className="px-6 py-3">Project / Phase</th>
                        <th className="px-6 py-3">Budget</th>
                        <th className="px-6 py-3 text-center">Design</th>
                        <th className="px-6 py-3 text-center">RAG</th>
                        <th className="px-6 py-3">Next Milestone</th>
                        <th className="px-6 py-3 text-center">Open</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-800">
                      {projects.map((p) => (
                        <tr key={p.id} className="hover:bg-white/5 transition-colors group">
                          <td className="px-6 py-4">
                            <p className="text-sm font-bold group-hover:text-green-500 transition-colors">{p.name || "Untitled"}</p>
                            <p className="text-[10px] text-neutral-500">{p.phase || "—"}</p>
                          </td>
                          <td className="px-6 py-4 mono text-xs">{p.budgetTbc ? "TBC" : formatMoney(p.budgetAmount)}</td>
                          <td className="px-6 py-4 mono text-xs text-center text-neutral-400">{p.designStatus || "—"}</td>
                          <td className="px-6 py-4">
                            <div className="flex items-center justify-center gap-1.5">
                              <span className="w-2 h-2 rounded-full" title="Program" style={{ background: HEALTH_DOT[p.health] ?? HEALTH_DOT.green }} />
                              <span className="w-2 h-2 rounded-full" title="Budget" style={{ background: HEALTH_DOT[p.budgetHealth] ?? HEALTH_DOT.green }} />
                              <span className="w-2 h-2 rounded-full" title="Risk" style={{ background: HEALTH_DOT[p.riskHealth] ?? HEALTH_DOT.green }} />
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <p className="text-xs">{p.nextMilestone || "—"}</p>
                            {p.nextDate && <p className="text-[10px] text-neutral-500 mono">{p.nextDate}</p>}
                          </td>
                          <td className="px-6 py-4 text-center mono text-xs text-neutral-400">{openCount(p)}</td>
                        </tr>
                      ))}
                      {projects.length === 0 && (
                        <tr><td colSpan={6} className="px-6 py-4 text-xs text-neutral-600">No projects.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* RISKS — real keyRisks flattened across every project */}
              <div>
                <div className="flex items-center gap-2 mb-4 px-2">
                  <div className="w-3 h-3 bg-red-500" />
                  <h2 className="text-lg font-black uppercase tracking-wider">Key Risks</h2>
                </div>

                <div className="space-y-4">
                  {risks.map((r) => (
                    <div key={r.id} className="bg-neutral-900 border-l-4 border-red-600 p-4 stamped-border">
                      <div className="flex justify-between items-start">
                        <span className="text-[10px] font-bold text-red-500 uppercase tracking-widest truncate">{r.projectName}</span>
                        {r.owner && <span className="mono text-[10px] text-neutral-500 shrink-0">{r.owner}</span>}
                      </div>
                      <h4 className="text-sm font-bold mt-1">{r.item}</h4>
                      {r.treatment && <p className="text-xs text-neutral-400 mt-1">{r.treatment}</p>}
                    </div>
                  ))}
                  {risks.length === 0 && <p className="text-xs text-neutral-600">No risks logged.</p>}
                </div>
              </div>
            </div>

            {/* DECISIONS — real decisions flattened across every project */}
            <section className="space-y-4">
              <div className="flex items-center gap-2 px-2">
                <div className="w-3 h-3 bg-white" />
                <h2 className="text-lg font-black uppercase tracking-wider">Recent Decisions</h2>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                {decisions.map((d) => (
                  <div key={d.id} className="bg-[#111] border border-neutral-800 p-4">
                    <div className="flex items-center justify-between mb-3">
                      <CheckCircle2 className="text-green-500" size={18} />
                      <span className="text-[9px] mono text-neutral-500 truncate">{d.projectName}{d.date ? ` / ${d.date}` : ""}</span>
                    </div>
                    <h5 className="text-xs font-bold uppercase tracking-tighter leading-tight">{d.name}</h5>
                  </div>
                ))}
                {decisions.length === 0 && (
                  <div className="bg-[#111] border border-neutral-800 border-dashed p-4 flex flex-col items-center justify-center gap-2">
                    <FilePlus className="text-neutral-500" size={18} />
                    <span className="text-[10px] font-bold text-neutral-500 uppercase tracking-widest">No decisions logged</span>
                  </div>
                )}
              </div>
            </section>
          </div>

          <footer className="h-10 border-t border-neutral-800 px-8 flex items-center justify-between bg-black z-40 text-[10px] font-bold uppercase tracking-widest text-neutral-500">
            <div className="flex items-center gap-6">
              <div className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
                READ-ONLY DESIGN PREVIEW
              </div>
            </div>
            <div className="flex items-center gap-4">
              <span>WEEK ENDING {program.weekEnding || "—"}</span>
              <span className="text-neutral-700">|</span>
              <span>REV {program.rev}</span>
            </div>
          </footer>
        </main>
      </div>
    </div>
  );
}
