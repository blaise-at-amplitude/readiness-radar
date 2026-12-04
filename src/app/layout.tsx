import type { Metadata } from "next";

import "../index.css";

export const metadata: Metadata = {
  title: "Readiness Radar",
  description: "Training and live-session completion across Amplitude.",
  icons: { icon: "/favicon.svg" },
};

const THEME_SCRIPT = `try{var t=localStorage.getItem('radar.theme');var d=t?t==='dark':matchMedia('(prefers-color-scheme: dark)').matches;document.documentElement.classList.toggle('dark',d);document.documentElement.style.colorScheme=d?'dark':'light'}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
