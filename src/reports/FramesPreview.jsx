import { useEffect, useRef, useState } from "react";

/**
 * Half-scale live preview of paginated page frames. `render()` returns a
 * promise of full-size frame elements (see exportPdf.js paginateIntoFrames);
 * it re-runs, debounced, whenever `deps` change.
 */
export default function FramesPreview({ render, deps, pageW = 794, pageH = 1123, note = "grey boxes are image placeholders" }) {
  const hostRef = useRef(null);
  const [pages, setPages] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const frames = await render();
        if (cancelled || !hostRef.current) return;
        hostRef.current.replaceChildren(...frames.map((f) => {
          const wrap = document.createElement("div");
          Object.assign(wrap.style, { width: `${pageW * 0.5}px`, height: `${pageH * 0.5}px`, marginBottom: "12px", boxShadow: "0 1px 4px rgba(0,0,0,.15)", overflow: "hidden", background: "#fff" });
          Object.assign(f.style, { transform: "scale(0.5)", transformOrigin: "top left" });
          wrap.appendChild(f);
          return wrap;
        }));
        setPages(frames.length);
        setError("");
      } catch (e) {
        if (!cancelled) setError(e.message);
      }
    }, 600);
    return () => { cancelled = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return (
    <div>
      <div className="mb-2 text-[0.6875rem] text-gray-400">{error ? <span className="text-red-500">{error}</span> : `${pages} page${pages === 1 ? "" : "s"}${note ? ` · ${note}` : ""}`}</div>
      <div ref={hostRef} />
    </div>
  );
}
