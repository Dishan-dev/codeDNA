import { ImageResponse } from 'next/og';

/** The home-screen icon for phones: the CodeDNA mark (as in <Logo>) on the app's night background, drawn at build time. */
export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#090c15' }}>
        <div style={{ width: 136, height: 136, borderRadius: 68, display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffd21f', backgroundImage: 'radial-gradient(circle at 30% 25%, rgba(255,255,255,0.55), rgba(255,255,255,0) 60%)', boxShadow: '0 0 40px rgba(255,210,31,0.45)' }}>
          <svg width="85" height="85" viewBox="0 0 24 24" fill="none" stroke="#0c0e14" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 17h5l6-10h5" />
            <path d="M4 7h4" opacity=".55" />
            <circle cx="12" cy="12" r="2.6" fill="#0c0e14" stroke="none" />
          </svg>
        </div>
      </div>
    ),
    size,
  );
}
