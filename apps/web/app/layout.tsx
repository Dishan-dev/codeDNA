import './globals.css';
import type { Metadata, Viewport } from 'next';
import { JetBrains_Mono, Overpass } from 'next/font/google';
import type { ReactNode } from 'react';

// Self-hosted at build time by next/font: visitors' browsers never contact Google.
// Overpass comes from Highway Gothic, the lettering on road signs: the app reads like a transit map.
const sans = Overpass({ subsets: ['latin'], variable: '--font-overpass', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'CodeDNA — learn how your app works', template: '%s · CodeDNA' },
  description: 'Understand real apps, including the one your AI built, through animated feature stories and hands-on challenges.',
};
export const viewport: Viewport = {
  themeColor: '#090c15',
  colorScheme: 'dark',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body className="min-h-screen bg-bg text-ink antialiased">
        <a href="#main" className="sr-only z-50 rounded-lg bg-accent px-4 py-2 text-on-accent focus:not-sr-only focus:fixed focus:left-4 focus:top-4">
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
