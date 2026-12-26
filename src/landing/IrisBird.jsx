// A Íris em partes, para asas, cauda e olhos se mexerem. O traço é o mesmo de
// /assets/iris/explicando.svg; mudou lá, mude aqui.
export function IrisBird() {
  return (
    <svg className="lp-iris__bird" viewBox="0 0 440 440" aria-hidden="true">
      <defs>
        <linearGradient id="iris-body" x1="0" y1="0" x2=".5" y2="1"><stop offset="0" stopColor="#46B484" /><stop offset="1" stopColor="#1B7A58" /></linearGradient>
        <linearGradient id="iris-throat" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#E6FF8F" /><stop offset="1" stopColor="#B8E04A" /></linearGradient>
      </defs>
      <g transform="rotate(14 190 215)"><g className="lp-iris__wing">
        <path d="M196,196 C150,120 92,52 40,34 C30,58 44,92 66,116 C48,114 34,116 26,122 C34,148 62,170 90,180 C76,182 66,188 62,196 C88,218 140,232 190,236Z" fill="#8CCBA8" />
        <path d="M196,200 C160,146 112,100 72,82 C78,108 98,134 118,150 C104,150 96,154 92,160 C116,186 156,210 192,222Z" fill="#BFE6CF" />
      </g></g>
      <g className="lp-iris__tail">
        <path d="M168,318 C140,352 118,384 108,418 C124,424 138,416 148,404 C148,414 152,424 160,428 C174,420 182,406 186,392 C192,400 198,404 206,404 C212,378 212,350 208,322Z" fill="#1A7052" />
        <path d="M182,318 C164,350 152,378 150,402 C160,400 172,388 180,374 C184,384 190,390 196,390 C200,366 200,344 200,322Z" fill="#2B8F68" />
      </g>
      <path d="M172,150 C138,208 132,282 172,336 C224,342 300,284 296,188 Z" fill="url(#iris-body)" />
      <path d="M296,184 C304,262 246,326 184,338 C214,300 222,262 224,214Z" fill="#F3F5EE" />
      <g className="lp-iris__head">
        <circle cx="232" cy="142" r="76" fill="url(#iris-body)" />
        <path d="M172,96 C160,70 160,54 168,40 C180,52 190,62 200,72Z" fill="#2B8F68" /><path d="M190,82 C184,60 188,44 198,32 C208,46 212,58 214,72Z" fill="#46B484" />
        <path d="M302,166 C300,206 270,232 232,232 C206,230 184,216 172,194 C204,206 246,196 270,172 C282,162 296,160 302,166Z" fill="url(#iris-throat)" />
        <path d="M216,214 q8,8 16,0 M240,210 q8,8 16,0 M262,196 q8,7 14,0" stroke="#8DB52E" strokeWidth="4" fill="none" strokeLinecap="round" />
        <path d="M300,122 C340,112 384,96 428,72 C396,108 346,138 304,150 C312,140 310,130 300,122Z" fill="#F0B45A" /><path d="M302,140 C344,128 388,104 428,72" stroke="#C9852B" strokeWidth="3" fill="none" />
        <circle className="lp-iris__drop" cx="426" cy="74" r="11" fill="#C5F24A" />
        <circle cx="262" cy="130" r="27" fill="#F3F5EE" />
        <g className="lp-iris__eye"><g className="lp-iris__pupil">
          <circle cx="263" cy="131" r="17" fill="#0A2A20" /><circle cx="268.6" cy="124.5" r="6.1" fill="#fff" /><circle cx="257" cy="137.8" r="2.7" fill="#fff" opacity=".8" />
        </g></g>
        <path className="lp-iris__smile" d="M248,136 Q265,110 282,136" fill="none" stroke="#0A2A20" strokeWidth="7" strokeLinecap="round" />
        <circle className="lp-iris__lid" cx="262" cy="130" r="28" fill="#2F9A70" />
        <ellipse cx="238" cy="172" rx="14" ry="8" fill="#F7A993" opacity=".85" />
      </g>
      <g transform="rotate(-6 236 214)"><g className="lp-iris__arm">
        <path d="M222,232 C262,196 318,176 372,184 C368,206 350,220 330,226 C344,228 352,234 354,242 C334,262 298,268 270,264 C276,268 278,274 276,280 C252,284 230,270 222,232Z" fill="#5DB98A" />
        <path d="M228,232 C262,208 300,196 336,200 C326,214 306,222 288,226 C294,230 296,236 294,240 C270,250 242,248 228,232Z" fill="#8FDDB1" />
      </g></g>
    </svg>
  )
}
