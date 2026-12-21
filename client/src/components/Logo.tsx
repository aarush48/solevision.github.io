import React from 'react';

/** Sole silhouette with camera / 3D grid lines — the SoleVision mark. */
export function LogoMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path
        d="M10.5 4.5c3.4 0 4.9 3.3 7.3 6.2 2 2.4 4.8 3.8 4.8 8.1 0 4.3-3.3 6.7-8.1 6.7-5.3 0-9.1-2.9-9.1-8.1 0-3.8 1.9-5.7 2.4-9 .4-2.4.9-3.9 2.7-3.9z"
        stroke="#ffffff"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path d="M6.6 16.4h10.6M9.4 20.2h8.6M11.4 24h5.2" stroke="#fbdcc6" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function Brand({ companyName, companyTagline, light = false }: { companyName: string; companyTagline?: string; light?: boolean }) {
  return (
    <div className="brand">
      <div className="brand-mark">
        <LogoMark />
      </div>
      <div style={{ minWidth: 0 }}>
        <div className="brand-name" style={light ? { color: '#2e1d14' } : undefined}>
          {companyName || 'SoleVision AI'}
        </div>
        <div className="brand-company" style={light ? { color: '#c25a2b' } : undefined}>
          {companyTagline || 'Photo to 3D shoe soles'}
        </div>
      </div>
    </div>
  );
}
