import React from 'react';

/**
 * Simple shooting guide for each upload slot. Each drawing shows the sole and
 * where the camera should be for that angle.
 */
function SoleFlat({ x = 100, y = 78, w = 46, h = 96, tread = false }: { x?: number; y?: number; w?: number; h?: number; tread?: boolean }) {
  // top-view sole outline centred on (x, y)
  const rx = w / 2;
  const top = y - h / 2;
  const d = `M ${x} ${top}
             C ${x + rx * 1.15} ${top} ${x + rx} ${top + h * 0.22} ${x + rx} ${top + h * 0.45}
             C ${x + rx} ${y + h * 0.05} ${x + rx * 0.72} ${y + h * 0.15} ${x + rx * 0.7} ${y + h * 0.32}
             C ${x + rx * 0.66} ${y + h * 0.46} ${x} ${y + h * 0.5} ${x} ${y + h * 0.5}
             C ${x} ${y + h * 0.5} ${x - rx * 0.66} ${y + h * 0.46} ${x - rx * 0.7} ${y + h * 0.32}
             C ${x - rx * 0.72} ${y + h * 0.15} ${x - rx} ${y + h * 0.05} ${x - rx} ${top + h * 0.45}
             C ${x - rx} ${top + h * 0.22} ${x - rx * 1.15} ${top} ${x} ${top} Z`;
  return (
    <g>
      <path d={d} fill="#ffffff" stroke="#3a2619" strokeWidth="3" strokeLinejoin="round" />
      {tread && (
        <g stroke="#c25a2b" strokeWidth="2.4" strokeLinecap="round" fill="none">
          <path d={`M ${x - rx * 0.62} ${top + h * 0.2} H ${x + rx * 0.62}`} />
          <path d={`M ${x - rx * 0.72} ${top + h * 0.32} H ${x + rx * 0.72}`} />
          <path d={`M ${x - rx * 0.62} ${top + h * 0.44} H ${x + rx * 0.62}`} />
          <path d={`M ${x - rx * 0.5} ${top + h * 0.57} H ${x + rx * 0.5}`} />
          <path d={`M ${x - rx * 0.42} ${top + h * 0.7} H ${x + rx * 0.42}`} />
          <path d={`M ${x - rx * 0.3} ${top + h * 0.83} H ${x + rx * 0.3}`} />
        </g>
      )}
      {!tread && (
        <path
          d={`M ${x - rx * 0.55} ${top + h * 0.28} C ${x - rx * 0.1} ${top + h * 0.2} ${x + rx * 0.35} ${top + h * 0.34} ${x + rx * 0.5} ${top + h * 0.5} C ${x + rx * 0.3} ${top + h * 0.72} ${x - rx * 0.25} ${top + h * 0.76} ${x - rx * 0.45} ${top + h * 0.6}`}
          fill="none"
          stroke="#b3a090"
          strokeWidth="2"
          strokeDasharray="5 5"
          strokeLinecap="round"
        />
      )}
    </g>
  );
}

function Camera({ x, y, rotate = 0, scale = 1 }: { x: number; y: number; rotate?: number; scale?: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${rotate}) scale(${scale})`}>
      <rect x="-17" y="-11" width="34" height="23" rx="5" fill="#2e1d14" />
      <rect x="-8" y="-16" width="15" height="7" rx="2.5" fill="#2e1d14" />
      <circle cx="0" cy="0.5" r="7.5" fill="#c25a2b" stroke="#ffffff" strokeWidth="2" />
      <circle cx="-2" cy="-1.5" r="2" fill="#fbdcc6" />
    </g>
  );
}

function Arrow({ x1, y1, x2, y2 }: { x1: number; y1: number; x2: number; y2: number }) {
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const hl = 9;
  const a1 = ang + Math.PI - 0.45;
  const a2 = ang + Math.PI + 0.45;
  return (
    <g stroke="#c25a2b" strokeWidth="3" strokeLinecap="round" fill="none">
      <path d={`M ${x1} ${y1} L ${x2} ${y2}`} strokeDasharray="6 6" />
      <path d={`M ${x2 + Math.cos(a1) * hl} ${y2 + Math.sin(a1) * hl} L ${x2} ${y2} L ${x2 + Math.cos(a2) * hl} ${y2 + Math.sin(a2) * hl}`} strokeDasharray="0" />
    </g>
  );
}

export function AngleGuide({ angle }: { angle: string }) {
  let content: React.ReactNode;
  switch (angle) {
    case 'top':
      content = (
        <>
          <SoleFlat x={100} y={82} tread={false} />
          <Camera x={34} y={30} rotate={35} scale={0.82} />
          <Arrow x1={52} y1={42} x2={86} y2={62} />
        </>
      );
      break;
    case 'bottom':
      content = (
        <>
          <SoleFlat x={100} y={82} tread />
          <Camera x={34} y={30} rotate={35} scale={0.82} />
          <Arrow x1={52} y1={42} x2={86} y2={62} />
        </>
      );
      break;
    case 'front':
      content = (
        <>
          <SoleFlat x={118} y={80} w={40} h={92} tread />
          <Camera x={40} y={80} />
          <Arrow x1={62} y1={80} x2={90} y2={80} />
        </>
      );
      break;
    case 'back':
      content = (
        <>
          <SoleFlat x={82} y={80} w={40} h={92} tread />
          <Camera x={160} y={80} />
          <Arrow x1={138} y1={80} x2={110} y2={80} />
        </>
      );
      break;
    case 'left':
      content = (
        <>
          <SoleFlat x={122} y={80} w={36} h={96} tread />
          <Camera x={40} y={58} />
          <Arrow x1={60} y1={62} x2={96} y2={72} />
        </>
      );
      break;
    case 'right':
      content = (
        <>
          <SoleFlat x={78} y={80} w={36} h={96} tread />
          <Camera x={160} y={58} />
          <Arrow x1={140} y1={62} x2={104} y2={72} />
        </>
      );
      break;
    case 'front_angled':
      content = (
        <>
          <g transform="rotate(-24 104 80)">
            <SoleFlat x={104} y={80} w={38} h={92} tread />
          </g>
          <Camera x={40} y={112} rotate={-25} />
          <Arrow x1={62} y1={104} x2={92} y2={92} />
        </>
      );
      break;
    case 'rear_angled':
      content = (
        <>
          <g transform="rotate(24 96 80)">
            <SoleFlat x={96} y={80} w={38} h={92} tread />
          </g>
          <Camera x={160} y={112} rotate={25} />
          <Arrow x1={138} y1={104} x2={108} y2={92} />
        </>
      );
      break;
    default:
      content = (
        <>
          <SoleFlat x={86} y={80} w={50} h={98} tread />
          <g transform="translate(126 96)">
            <circle r="24" fill="rgba(194,90,43,0.14)" stroke="#c25a2b" strokeWidth="4" />
            <path d="M 15 15 L 32 32" stroke="#c25a2b" strokeWidth="6" strokeLinecap="round" />
          </g>
        </>
      );
  }
  return (
    <svg viewBox="0 0 200 150" role="img" aria-hidden="true">
      <defs>
        <pattern id={`grid-${angle}`} width="16" height="16" patternUnits="userSpaceOnUse">
          <path d="M16 0H0V16" fill="none" stroke="rgba(46,29,20,0.06)" strokeWidth="1" />
        </pattern>
      </defs>
      <rect width="200" height="150" fill={`url(#grid-${angle})`} />
      <ellipse cx="100" cy="136" rx="58" ry="7" fill="rgba(46,29,20,0.08)" />
      {content}
    </svg>
  );
}
