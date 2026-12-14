import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Sightform Agent Platform",
  description: "Sightform Agent Platform — map one painful workflow and ship automations you own, in your stack.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-variant="mono" data-theme="light">
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html:
              'try{if(localStorage.getItem("lg-transparency")==="reduced")document.documentElement.dataset.transparency="reduced";}catch(e){}',
          }}
        />
      </head>
      <body className="m-0 min-h-dvh">{children}</body>
    </html>
  );
}
