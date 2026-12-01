import { ONBOARDED_KEY } from "@/lib/firstRun";
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { ToastProvider } from "@/app/components/Toast";
import CommandPaletteProvider from "@/app/components/CommandPalette";
import { ThemeProvider } from "@/app/components/ThemeProvider";
import { SessionProvider } from "@/app/components/SessionProvider";
import GenerativeUiProviders from "@/app/components/GenerativeUiProviders";
import { SITE_DESCRIPTION, SITE_NAME, SITE_TAGLINE, siteUrl } from "@/lib/site";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: siteUrl() ?? undefined,
  title: { default: `${SITE_NAME}: ${SITE_TAGLINE}`, template: `%s | ${SITE_NAME}` },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  keywords: ["AI chat", "multi-model", "LLM workspace", "local models", "AI agents"],
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    title: `${SITE_NAME}: ${SITE_TAGLINE}`,
    description: SITE_DESCRIPTION,
  },
  twitter: { card: "summary_large_image", title: `${SITE_NAME}: ${SITE_TAGLINE}`, description: SITE_DESCRIPTION },
  robots: { index: true, follow: true },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      data-theme="dark"
      suppressHydrationWarning // first-run-gate below may add an attribute before hydration
    >
      <head>
        {/* First-run gate, run while the HTML is parsed (before the first paint; next/script's beforeInteractive waits for the
            client chunks): on "/" in a browser not yet marked onboarded, the signed-in home (data-home-gate, see HomeClient
            and globals.css) stays hidden until /api/profile answers. Inert elsewhere. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{location.pathname==="/"&&localStorage.getItem("${ONBOARDED_KEY}")!=="1"&&document.documentElement.setAttribute("data-first-run-check","")}catch(e){}`,
          }}
        />
      </head>
      <body className="min-h-full flex flex-col">
        <SessionProvider>
          <ThemeProvider>
            <ToastProvider>
              <CommandPaletteProvider>
                <GenerativeUiProviders>{children}</GenerativeUiProviders>
              </CommandPaletteProvider>
            </ToastProvider>
          </ThemeProvider>
        </SessionProvider>
      </body>
    </html>
  );
}
