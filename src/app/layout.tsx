import type { Metadata } from "next";
import { Montserrat } from "next/font/google";
import "./globals.css";
import Providers from "./providers";

const ui = Montserrat({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-ui" });

export const metadata: Metadata = {
  title: "Trackfy",
  description: "Rastreamento de funil e vendas para produtos low ticket",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="pt-BR" className={ui.variable}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
