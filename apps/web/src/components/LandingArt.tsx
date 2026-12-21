import { ChartNoAxesCombined, SlidersHorizontal, Wallet } from "lucide-react";

const steps = [Wallet, ChartNoAxesCombined, null, SlidersHorizontal];

function Dollar() {
  return <path d="M-15 -31a34 34 0 0 0 0 62M15 -31a34 34 0 0 1 0 62M12 -12C9 -24 -13 -21 -13 -10S13 -4 13 9S-10 23 -13 11M0 -26v7M0 19v7" stroke="currentColor" strokeWidth="5" strokeLinecap="round" fill="none"/>;
}

export function GuideArt({step}:{step:number}) {
  const Icon=steps[step];
  return <div className="ky-guide-art" aria-hidden="true">
    <svg viewBox="-300 -210 600 420" fill="none">
      <defs>
        <linearGradient id="ky-metal" x1="0" y1="0" x2=".8" y2="1">
          <stop stopColor="#fff"/><stop offset=".32" stopColor="#bcd6ff"/>
          <stop offset=".5" stopColor="#536fbb"/><stop offset=".71" stopColor="#edf3ff"/><stop offset="1" stopColor="#647dc0"/>
        </linearGradient>
        <radialGradient id="ky-enamel" cx=".32" cy=".16" r=".9">
          <stop stopColor="#7d9eff"/><stop offset=".45" stopColor="#294fb2"/><stop offset=".8" stopColor="#12275a"/><stop offset="1" stopColor="#06112d"/>
        </radialGradient>
        <radialGradient id="ky-bead" cx=".28" cy=".2" r=".8">
          <stop stopColor="white"/><stop offset=".4" stopColor="#9dbfff"/><stop offset=".86" stopColor="#172a60"/><stop offset="1" stopColor="#485f9d"/>
        </radialGradient>
      </defs>
      <g stroke="url(#ky-metal)">
        <circle r="166" opacity=".35"/><circle r="138" opacity=".6" strokeDasharray="1 6"/>
        <circle r="180" strokeWidth="9" strokeDasharray="1 7" opacity=".45"/>
        {Array.from({length:16},(_,i)=><ellipse key={i} rx="230" ry="83" transform={"rotate("+(i*3-40)+")"} opacity={i%5===0?.85:.22}/>)}
        <ellipse rx="225" ry="70" transform="rotate(52)" opacity=".5"/>
        <g fill="url(#ky-bead)">
          <circle cx="-176" cy="86" r="18"/><circle cx="144" cy="116" r="8"/>
          <circle cx="167" cy="-134" r="12"/><circle cx="-130" cy="-104" r="6"/>
        </g>
        <g transform="rotate(-13) skewY(-3) scale(.93 1)">
          <circle cx="7" cy="5" r="98" fill="#060e25"/>
          <circle r="98" fill="url(#ky-metal)"/>
          <circle r="94" fill="url(#ky-enamel)" strokeWidth="2"/>
          <circle r="86" strokeWidth="5" strokeDasharray="1 4"/>
          <circle r="78" opacity=".65"/>
          <g color="#f2f8ff" stroke="none">
            {Icon ? <Icon x="-44" y="-44" width="88" height="88" strokeWidth={1.5}/> :
              step===2 ? <g transform="scale(1.52)"><Dollar/></g> :
              <path d="M-39 4a40 40 0 0 1 71-29M39 -4a40 40 0 0 1-71 29M-50 14 50-34M-50 34 50-14" stroke="currentColor" strokeWidth="9"/>}
          </g>
        </g>
        <path d="M-230 0a230 83 0 0 0 460 0" transform="rotate(-29)" strokeWidth="2"/>
      </g>
    </svg>
    <span className="ky-ticks"/>
  </div>;
}

export function RuleArt({index}:{index:number}) {
  return <svg className="ky-rule-art" aria-hidden="true" viewBox="0 0 360 166" fill="none">
    <defs>
      <linearGradient id={"ky-rim-"+index} x1="0" x2="1" y1=".2" y2=".8">
        <stop stopColor="#5b7bc5"/><stop offset=".42" stopColor="#eff8ff"/><stop offset="1" stopColor="#7595f4"/>
      </linearGradient>
    </defs>
    <g stroke={"url(#ky-rim-"+index+")"}>
      {index===0 && Array.from({length:10},(_,i)=>
        <path key={i} d="M180 18 270 57 180 96 90 57Z" transform={"translate(0 "+i*6+")"} opacity={i===0||i===9?1:.52} fill={i===0?"#7599ff36":"none"}/>)}
      {index===1 && [-1,1].map(side=><g key={side} transform={"translate("+(180+side*45)+" 83)"}>
        {Array.from({length:18},(_,i)=><ellipse key={i} rx="70" ry="35" transform={"rotate("+(side*(i*4-34))+")"} opacity=".65"/>)}
      </g>)}
      {index===2 && <g transform="translate(180 69) rotate(-16)">
        {Array.from({length:8},(_,i)=><ellipse key={i} cy={32-i*4.6} rx="82" ry="47" fill="#142554"/>)}
        <ellipse rx="74" ry="41" strokeDasharray="2 3"/>
        <g color="#dde8ff" transform="scale(1.4 .87)"><Dollar/></g>
      </g>}
    </g>
  </svg>;
}
