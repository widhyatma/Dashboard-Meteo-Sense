import type { Metadata } from "next"
import { Inter } from "next/font/google"
import { VercelToolbar } from "@vercel/toolbar/next"
import "./globals.css"
import { ThemeProvider } from "@/components/theme-provider"
import { AuthProvider } from "@/context/AuthContext"

const inter = Inter({ subsets: ["latin"] });

const isNonProduction = process.env.VERCEL_ENV !== "production";

export const metadata: Metadata = {
  title: {
    template: "%s | Meteo Sense",
    default: "Meteo Sense",
  },
  description: "Penelitian dan Pengembangan Pemantauan Sains Atmosfer",
  keywords: [
    "Pemantauan",
    "Sains Atmosfer",
    "Penelitian",
    "Pengembangan",
    "Teknologi",
    "Sensor",
    "Aktuator",
    "Meteorologi",
    "Atmosfer",
    "Data",
    "IoT",
    "Cuaca",
    "Kualitas Udara",
    "Lingkungan",
  ],
  robots: isNonProduction
    ? {
        index: false,
        follow: false,
      }
    : {
        index: true,
        follow: true,
      },
  icons: {
    icon: [
      {
        url: "/img/logo.webp",
        href: "/img/logo.webp",
        sizes: "any",
        type: "image/webp",
      },
    ],
    apple: [
      {
        url: "/img/logo.webp",
        href: "/img/logo.webp",
        sizes: "180x180",
        type: "image/webp",
      },
    ],
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const shouldInjectToolbar = process.env.NODE_ENV === "development";

  return (
    <html lang="id" suppressHydrationWarning>
      <body className={inter.className}>
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem>
          <AuthProvider>
            {children}
          </AuthProvider>
        </ThemeProvider>
        {shouldInjectToolbar && <VercelToolbar />}
      </body>
    </html>
  );
}
