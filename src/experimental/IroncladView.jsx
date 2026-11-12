// Experimental Superdesign mockup — "Ironclad Project Management Control."
//
// Fully self-contained and isolated from the real app: its own file, its own
// route (/experimental/ironclad, wired in App.jsx), its own scoped <style>
// block, zero imports from or edits to ProgramReviewDashboard.jsx/db.js. Mounted
// outside the auth gate (same level as the public /share/:token route) since it
// has no real/sensitive data — everything below is the mockup's own static
// sample content, not live project data. Purely for visually evaluating this
// design direction; not wired to Supabase.
//
// Converted from the pasted Superdesign HTML export: class -> className,
// data-sd-id attributes stripped (Superdesign's own internal tracking, not
// meaningful here), iconify-icon swapped for the equivalent lucide-react icons
// already used elsewhere in this project, and the CSS's
// font-family: 'Space+Grotesk' fixed to the real Google Font name
// ('Space+Grotesk' doesn't exist as a family — that was a literal artifact of
// the mockup's own export, not an intentional style).
import {
  Factory, LayoutDashboard, HardHat, ListTodo, AlertTriangle, Gavel, LogOut,
  Search, Plus, CheckCircle2, FilePlus,
} from "lucide-react";

const IRONCLAD_CSS = `
  @import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@300;400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap');

  .ironclad-root {
    --industrial-green: #22c55e;
    --industrial-black: #0a0a0a;
    --industrial-grey: #171717;
    --industrial-metal: #262626;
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
  .ironclad-root .grid-line {
    background-image:
      linear-gradient(to right, rgba(255,255,255,0.05) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(255,255,255,0.05) 1px, transparent 1px);
    background-size: 20px 20px;
  }
  .ironclad-root ::-webkit-scrollbar { width: 8px; }
  .ironclad-root ::-webkit-scrollbar-track { background: var(--industrial-black); }
  .ironclad-root ::-webkit-scrollbar-thumb { background: var(--industrial-border); border-radius: 0px; }
  .ironclad-root ::-webkit-scrollbar-thumb:hover { background: var(--industrial-green); }
`;

const ACTIONS = [
  { id: "#ACT-9021", title: "Reinforce southern foundation columns", sub: "Structural stability phase A", initials: "MC", color: "bg-blue-500", owner: "Miller, C.", due: "OCT 24, 2023", status: "In Progress", statusClass: "border border-green-500/30 text-green-500" },
  { id: "#ACT-8845", title: "HVAC load balancing test", sub: "Systems integration", initials: "SD", color: "bg-orange-500", owner: "Dane, S.", due: "OCT 28, 2023", status: "Pending", statusClass: "border border-neutral-700 text-neutral-500" },
  { id: "#ACT-8721", title: "Steel girder quality audit", sub: "Material procurement", initials: "RK", color: "bg-neutral-600", owner: "Khan, R.", due: "DONE", status: "Complete", statusClass: "bg-green-500/10 text-green-500 border border-green-500/20" },
];

const RISKS = [
  { id: "#RSK-044", severity: "High Severity", severityClass: "text-red-500", borderClass: "border-red-600", title: "Material Price Volatility", desc: "Steel prices fluctuating +12% since Q3 procurement plan started.", avatars: [{ initials: "JP", bg: "bg-neutral-700" }, { initials: "+2", bg: "bg-neutral-800" }] },
  { id: "#RSK-052", severity: "Medium Severity", severityClass: "text-orange-500", borderClass: "border-orange-500", title: "Labor Supply Chain Gap", desc: "Shortage of certified welders for phase 4 nightly operations.", avatars: [{ initials: "AL", bg: "bg-neutral-700" }] },
];

const DECISIONS = [
  { id: "DEC-109 / 12.10.23", text: "Switched to carbon-negative concrete supplier for core footings." },
  { id: "DEC-108 / 11.10.23", text: "Approved overtime budget for site preparation team (Phase B)." },
  { id: "DEC-105 / 09.10.23", text: "Relocated crane B2 to the eastern quadrant for heavy lift ops." },
];

const NAV = [
  { label: "Overview", icon: LayoutDashboard, active: false },
  { label: "Active Projects", icon: HardHat, active: true },
  { label: "Action Items", icon: ListTodo, active: false },
  { label: "Risk Registry", icon: AlertTriangle, active: false },
  { label: "Decision Log", icon: Gavel, active: false },
];

export default function IroncladView() {
  return (
    <div className="ironclad-root">
      <style>{IRONCLAD_CSS}</style>
      <div className="flex h-screen bg-black overflow-hidden">
        {/* SIDEBAR */}
        <aside className="w-64 flex flex-col border-r border-neutral-800 bg-[#0c0c0c] z-50">
          <div className="p-6 flex items-center gap-3 border-b border-neutral-800">
            <div className="w-10 h-10 bg-green-500 flex items-center justify-center rounded-sm">
              <Factory className="text-black" size={24} />
            </div>
            <span className="text-xl font-bold tracking-tighter uppercase">Ironclad<span className="text-green-500">.</span></span>
          </div>

          <nav className="flex-1 p-4 space-y-1">
            <div className="text-[10px] text-neutral-500 font-bold uppercase tracking-widest mb-4 mt-2 px-2">Navigation</div>
            {NAV.map(({ label, icon: Icon, active }) => (
              <a key={label} href="#"
                className={active
                  ? "flex items-center gap-3 px-3 py-2 text-white bg-neutral-900 border-l-2 border-green-500 group"
                  : "flex items-center gap-3 px-3 py-2 text-neutral-400 hover:text-white hover:bg-neutral-900 transition-all group border-l-2 border-transparent hover:border-green-500"}>
                <Icon className={active ? "text-green-500" : "group-hover:text-green-500"} size={18} />
                <span className="text-sm font-medium">{label}</span>
              </a>
            ))}
          </nav>

          <div className="p-4 border-t border-neutral-800">
            <div className="bg-neutral-900 p-3 flex items-center gap-3 border border-neutral-800">
              <div className="w-8 h-8 bg-neutral-700 rounded-sm overflow-hidden border border-neutral-600">
                <img src="https://api.dicebear.com/7.x/avataaars/svg?seed=Felix" alt="avatar" />
              </div>
              <div className="flex-1 overflow-hidden">
                <p className="text-xs font-bold truncate uppercase">T. Anderson</p>
                <p className="text-[10px] text-neutral-500 truncate">Site Manager</p>
              </div>
              <LogOut className="text-neutral-500 hover:text-green-500 cursor-pointer" size={16} />
            </div>
          </div>
        </aside>

        {/* MAIN CONTENT */}
        <main className="flex-1 flex flex-col relative overflow-y-auto">
          <div className="absolute inset-0 grid-line opacity-20 pointer-events-none" />

          {/* HEADER */}
          <header className="h-20 border-b border-neutral-800 px-8 flex items-center justify-between bg-black/50 backdrop-blur-md sticky top-0 z-40">
            <div className="flex flex-col">
              <div className="flex items-center gap-3">
                <span className="text-neutral-500 mono text-xs uppercase tracking-[0.2em]">Projects / Terminal-4 expansion</span>
                <span className="px-2 py-0.5 bg-green-500/10 text-green-500 border border-green-500/20 text-[10px] font-bold uppercase tracking-wider">Operational</span>
              </div>
              <h1 className="text-2xl font-black uppercase tracking-tight">Sector-7 Facility Upgrade</h1>
            </div>

            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2 border border-neutral-800 px-3 py-1.5 bg-neutral-900">
                <Search className="text-neutral-500" size={16} />
                <input type="text" placeholder="Search registry..." className="bg-transparent border-none text-sm focus:ring-0 text-white w-48 placeholder-neutral-600" />
              </div>
              <button className="bg-green-600 hover:bg-green-500 text-black font-black px-6 py-2 flex items-center gap-2 transition-all transform hover:-translate-y-0.5 active:translate-y-0">
                <Plus size={16} />
                NEW ACTION
              </button>
            </div>
          </header>

          <div className="p-8 space-y-8 relative">
            {/* TOP SECTION: STATS */}
            <section className="grid grid-cols-1 md:grid-cols-4 gap-6">
              <div className="concrete-texture stamped-border p-6 relative group overflow-hidden">
                <div className="metal-shimmer absolute inset-0 opacity-30" />
                <div className="relative z-10">
                  <p className="text-[10px] text-neutral-400 font-bold uppercase tracking-widest mb-1">Completion</p>
                  <h3 className="text-4xl font-black mono">74%</h3>
                  <div className="w-full bg-neutral-800 h-1.5 mt-4">
                    <div className="bg-green-500 h-full w-[74%] relative">
                      <div className="absolute top-0 right-0 h-full w-0.5 bg-white shadow-[0_0_8px_white]" />
                    </div>
                  </div>
                </div>
              </div>
              <div className="concrete-texture stamped-border p-6 relative overflow-hidden">
                <div className="metal-shimmer absolute inset-0 opacity-30" />
                <div className="relative z-10">
                  <p className="text-[10px] text-neutral-400 font-bold uppercase tracking-widest mb-1">Budget Utilized</p>
                  <h3 className="text-4xl font-black mono text-white">$4.2M</h3>
                  <p className="text-[10px] text-neutral-500 mt-2 mono">TOTAL ALLOCATION: $5.8M</p>
                </div>
              </div>
              <div className="concrete-texture stamped-border p-6 relative overflow-hidden">
                <div className="metal-shimmer absolute inset-0 opacity-30" />
                <div className="relative z-10">
                  <p className="text-[10px] text-neutral-400 font-bold uppercase tracking-widest mb-1">Open Risks</p>
                  <h3 className="text-4xl font-black mono text-red-500">12</h3>
                  <p className="text-[10px] text-neutral-500 mt-2 mono uppercase tracking-tighter">4 CRITICAL BLOCKERS</p>
                </div>
              </div>
              <div className="concrete-texture stamped-border p-6 relative overflow-hidden">
                <div className="metal-shimmer absolute inset-0 opacity-30" />
                <div className="relative z-10">
                  <p className="text-[10px] text-neutral-400 font-bold uppercase tracking-widest mb-1">Decisions</p>
                  <h3 className="text-4xl font-black mono">28</h3>
                  <p className="text-[10px] text-neutral-500 mt-2 mono uppercase tracking-tighter">Last recorded: 2h ago</p>
                </div>
              </div>
            </section>

            {/* MIDDLE SECTION: ACTIONS & RISKS */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
              {/* ACTION TRACKER */}
              <div className="lg:col-span-2">
                <div className="flex items-center justify-between mb-4 px-2">
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 bg-green-500" />
                    <h2 className="text-lg font-black uppercase tracking-wider">Action Registry</h2>
                  </div>
                  <a href="#" className="text-[10px] font-bold text-neutral-500 hover:text-green-500 uppercase tracking-widest">View Complete Log</a>
                </div>

                <div className="bg-neutral-900/50 border border-neutral-800 overflow-hidden">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="bg-neutral-900 border-b border-neutral-800 text-[10px] font-bold uppercase text-neutral-400 tracking-widest">
                        <th className="px-6 py-3">ID</th>
                        <th className="px-6 py-3">Description</th>
                        <th className="px-6 py-3">Owner</th>
                        <th className="px-6 py-3">Deadline</th>
                        <th className="px-6 py-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-800">
                      {ACTIONS.map((a) => (
                        <tr key={a.id} className="hover:bg-white/5 transition-colors group">
                          <td className="px-6 py-4 mono text-xs text-neutral-500">{a.id}</td>
                          <td className="px-6 py-4">
                            <p className="text-sm font-bold group-hover:text-green-500 transition-colors">{a.title}</p>
                            <p className="text-[10px] text-neutral-500">{a.sub}</p>
                          </td>
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-2">
                              <div className={`w-5 h-5 ${a.color} text-[8px] flex items-center justify-center font-black`}>{a.initials}</div>
                              <span className="text-xs font-medium">{a.owner}</span>
                            </div>
                          </td>
                          <td className="px-6 py-4 mono text-xs">{a.due}</td>
                          <td className="px-6 py-4">
                            <span className={`px-2 py-0.5 text-[9px] font-bold uppercase tracking-widest ${a.statusClass}`}>{a.status}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* RISK MATRIX */}
              <div>
                <div className="flex items-center gap-2 mb-4 px-2">
                  <div className="w-3 h-3 bg-red-500" />
                  <h2 className="text-lg font-black uppercase tracking-wider">High-Impact Risks</h2>
                </div>

                <div className="space-y-4">
                  {RISKS.map((r) => (
                    <div key={r.id} className={`bg-neutral-900 border-l-4 ${r.borderClass} p-4 stamped-border`}>
                      <div className="flex justify-between items-start">
                        <span className={`text-[10px] font-bold uppercase tracking-widest ${r.severityClass}`}>{r.severity}</span>
                        <span className="mono text-[10px] text-neutral-500">{r.id}</span>
                      </div>
                      <h4 className="text-sm font-bold mt-1 uppercase">{r.title}</h4>
                      <p className="text-xs text-neutral-400 mt-1">{r.desc}</p>
                      <div className="mt-4 pt-3 border-t border-neutral-800 flex items-center justify-between">
                        <div className="flex -space-x-2">
                          {r.avatars.map((av, i) => (
                            <div key={i} className={`w-6 h-6 border border-black ${av.bg} rounded-sm text-[8px] flex items-center justify-center font-black`}>{av.initials}</div>
                          ))}
                        </div>
                        <button className="text-[10px] font-bold border border-neutral-700 px-2 py-1 uppercase hover:bg-white hover:text-black transition-colors">Mitigate</button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* BOTTOM SECTION: DECISIONS */}
            <section className="space-y-4">
              <div className="flex items-center gap-2 px-2">
                <div className="w-3 h-3 bg-white" />
                <h2 className="text-lg font-black uppercase tracking-wider">Decision Ledger</h2>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                {DECISIONS.map((d) => (
                  <div key={d.id} className="bg-[#111] border border-neutral-800 p-4 group hover:border-green-500/50 transition-all cursor-default">
                    <div className="flex items-center justify-between mb-3">
                      <CheckCircle2 className="text-green-500" size={18} />
                      <span className="text-[9px] mono text-neutral-500">{d.id}</span>
                    </div>
                    <h5 className="text-xs font-bold uppercase tracking-tighter leading-tight">{d.text}</h5>
                  </div>
                ))}
                <div className="bg-[#111] border border-neutral-800 p-4 border-dashed flex flex-col items-center justify-center gap-2 group hover:bg-white/5 transition-all cursor-pointer">
                  <FilePlus className="text-neutral-500 group-hover:text-white" size={18} />
                  <span className="text-[10px] font-bold text-neutral-500 uppercase tracking-widest">Log Decision</span>
                </div>
              </div>
            </section>
          </div>

          {/* FOOTER STATUS BAR */}
          <footer className="h-10 border-t border-neutral-800 px-8 flex items-center justify-between bg-black z-40 text-[10px] font-bold uppercase tracking-widest text-neutral-500">
            <div className="flex items-center gap-6">
              <div className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
                SYSTEM LIVE
              </div>
              <div className="mono">LAT: 51.5074&deg; N | LON: 0.1278&deg; W</div>
            </div>
            <div className="flex items-center gap-4">
              <span>LAST SYNC: 2m 14s AGO</span>
              <span className="text-neutral-700">|</span>
              <span>VER 1.82.0-STABLE</span>
            </div>
          </footer>
        </main>
      </div>
    </div>
  );
}
