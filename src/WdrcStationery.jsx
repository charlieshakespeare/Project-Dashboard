// Razor-sharp vector recreations of Western Downs Regional Council's
// letterhead header and geometric mosaic footer for Monthly Project Status Reports.
// Renders identically in the live preview and in html2canvas/jsPDF exports.

export function WdrcHeader() {
  return (
    <div className="mb-4 w-full select-none" style={{ lineHeight: 1 }}>
      <svg
        viewBox="0 0 794 96"
        width="794"
        height="96"
        xmlns="http://www.w3.org/2000/svg"
        style={{ display: "block", width: "100%", height: "auto" }}
      >
        {/* Left decorative sage blocks */}
        <rect x="44" y="0" width="16" height="58" fill="#D5DACB" />
        <rect x="60" y="0" width="19" height="58" fill="#B5C09E" />
        <rect x="108" y="34" width="32" height="39" fill="#DCE0D3" />

        {/* Main light-sage header banner */}
        <rect x="162" y="0" width="520" height="74" fill="#DCE0D3" />

        {/* Overlapping lower-left accent blocks under banner */}
        <rect x="256" y="54" width="22" height="29" fill="#C7CFBA" />
        <rect x="278" y="54" width="18" height="40" fill="#B5C09E" />

        {/* Customer Contact text block */}
        <text x="344" y="23" fontFamily="'Segoe UI', Arial, sans-serif" fontSize="11" fill="#A83226">
          Customer Contact{" "}
          <tspan fontWeight="700">1300 COUNCIL (1300 268 624)</tspan>
        </text>
        <text x="344" y="37" fontFamily="'Segoe UI', Arial, sans-serif" fontSize="11" fill="#A83226">
          07 4679 4000
        </text>
        <text x="344" y="52" fontFamily="'Segoe UI', Arial, sans-serif" fontSize="11" fontWeight="700" fill="#4E5B26">
          www.wdrc.qld.gov.au
        </text>
        <text x="344" y="66" fontFamily="'Segoe UI', Arial, sans-serif" fontSize="11" fill="#6B754B">
          info@wdrc.qld.gov.au
        </text>

        {/* Right: Western Downs Regional Council logo block */}
        <g transform="translate(686, 0)">
          {/* Blue top block */}
          <rect x="0" y="0" width="76" height="40" fill="#0095DA" />
          <text
            x="38"
            y="36"
            textAnchor="middle"
            fontFamily="'Arial Narrow', 'Segoe UI', Arial, sans-serif"
            fontSize="14"
            fontWeight="700"
            letterSpacing="0.4"
            fill="#FFFFFF"
          >
            WESTERN
          </text>
          {/* White gap + red stripe + white gap */}
          <rect x="0" y="40" width="76" height="2.5" fill="#FFFFFF" />
          <rect x="0" y="42.5" width="76" height="5" fill="#C1272D" />
          <rect x="0" y="47.5" width="76" height="2.5" fill="#FFFFFF" />
          {/* Olive green bottom block */}
          <rect x="0" y="50" width="76" height="34" fill="#4E5B26" />
          <text
            x="38"
            y="71"
            textAnchor="middle"
            fontFamily="'Arial Narrow', 'Segoe UI', Arial, sans-serif"
            fontSize="21"
            fontWeight="700"
            letterSpacing="0.3"
            fill="#FFFFFF"
          >
            DOWNS
          </text>
          {/* Regional Council subtext */}
          <text
            x="38"
            y="94"
            textAnchor="middle"
            fontFamily="'Arial Narrow', 'Segoe UI', Arial, sans-serif"
            fontSize="9.5"
            fontWeight="700"
            letterSpacing="0.4"
            fill="#1F2937"
          >
            REGIONAL COUNCIL
          </text>
        </g>
      </svg>
    </div>
  );
}

export function WdrcFooter() {
  // Pure geometric rects & polygons (no SVG <pattern> url() refs) so html2canvas renders reliably.
  const redStripes = Array.from({ length: 8 }, (_, i) => 116 + i * 12);
  return (
    <div className="mt-4 w-full select-none" style={{ lineHeight: 1 }}>
      <svg
        viewBox="0 0 794 34"
        width="794"
        height="34"
        xmlns="http://www.w3.org/2000/svg"
        style={{ display: "block", width: "100%", height: "auto" }}
      >
        {/* Left olive + red block */}
        <rect x="44" y="6" width="92" height="24" fill="#4E5B26" />
        <rect x="136" y="6" width="35" height="24" fill="#C1272D" />

        {/* Middle geometric mosaic strip */}
        <g transform="translate(220, 6)">
          <rect x="0" y="0" width="18" height="24" fill="#4E5B26" />
          <rect x="18" y="0" width="10" height="24" fill="#B5C09E" />
          <rect x="28" y="0" width="9" height="24" fill="#C1272D" />
          <rect x="37" y="0" width="5" height="24" fill="#FFFFFF" />
          <rect x="42" y="0" width="46" height="24" fill="#4E5B26" />
          <polygon points="42,24 88,0 116,24" fill="#C7CFBA" />
          {/* Red diagonal stripes (explicit polygons) */}
          <rect x="116" y="0" width="108" height="24" fill="#DCE0D3" />
          {redStripes.map((x) => (
            <polygon
              key={x}
              points={`${x},24 ${x + 6},24 ${x + 18},0 ${x + 12},0`}
              fill="#C1272D"
            />
          ))}
          <polygon points="108,0 128,24 108,24" fill="#C7CFBA" />
          <polygon points="200,0 236,0 236,24" fill="#0095DA" />
          <polygon points="236,0 280,0 256,24 236,24" fill="#4E5B26" />
          <polygon points="256,24 280,0 280,24" fill="#BFE4F7" />
          <rect x="280" y="0" width="18" height="24" fill="#4E5B26" />
          <rect x="298" y="0" width="5" height="24" fill="#FFFFFF" />
          <rect x="303" y="0" width="8" height="24" fill="#4E5B26" />
        </g>

        {/* Right-middle sage/olive/blue block */}
        <g transform="translate(536, 6)">
          <rect x="0" y="0" width="22" height="24" fill="#DCE0D3" />
          <rect x="22" y="0" width="10" height="24" fill="#B5C09E" />
          <rect x="32" y="0" width="22" height="24" fill="#4E5B26" />
          <rect x="54" y="0" width="36" height="24" fill="#0095DA" />
        </g>

        {/* Far-right mosaic block */}
        <g transform="translate(640, 6)">
          <rect x="0" y="0" width="14" height="24" fill="#4E5B26" />
          <rect x="14" y="0" width="12" height="24" fill="#B5C09E" />
          <rect x="26" y="0" width="8" height="24" fill="#0095DA" />
          <rect x="34" y="0" width="10" height="24" fill="#C1272D" />
          <rect x="44" y="0" width="6" height="24" fill="#FFFFFF" />
          <rect x="50" y="0" width="76" height="24" fill="#0095DA" />
          <polygon points="78,0 126,0 108,24" fill="#B5C09E" />
          <polygon points="84,0 88,0 94.7,13.3 88,8" fill="#0095DA" />
          <polygon points="94,0 98,0 109.2,22.4 108,24 104.7,21.3" fill="#0095DA" />
          <polygon points="104,0 108,0 115.2,14.4 112.8,17.6" fill="#0095DA" />
          <polygon points="114,0 118,0 121.2,6.4 118.8,9.6" fill="#0095DA" />
        </g>
      </svg>
    </div>
  );
}
