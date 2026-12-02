import type { Metadata } from "next";
import { Inter, Vazirmatn } from "next/font/google";
import { LanguageProvider } from "@/components/language-provider";
import { QueryProvider } from "@/components/query-provider";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
});

const vazirmatn = Vazirmatn({
  subsets: ["arabic", "latin"],
  variable: "--font-vazirmatn",
});

export const metadata: Metadata = {
  title: "Windscribe Panel — Control Plane & TLS Relay",
  description:
    "Multi-user Windscribe Admin Panel, MV3 Control Plane API, and TLS Relay Edge",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="fa"
      dir="rtl"
      className={`dark ${inter.variable} ${vazirmatn.variable}`}
      suppressHydrationWarning
    >
      <body
        className="min-h-screen bg-background text-foreground antialiased"
        style={{ fontFamily: "var(--font-vazirmatn), var(--font-inter), system-ui, sans-serif" }}
      >
        <QueryProvider>
          <LanguageProvider>
            <TooltipProvider>
              {children}
              <Toaster theme="dark" richColors position="top-center" />
            </TooltipProvider>
          </LanguageProvider>
        </QueryProvider>
      </body>
    </html>
  );
}
