import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "TikShorts — Video ngắn mỗi ngày",
  description: "Khám phá video ngắn, nhà sáng tạo và xu hướng mới.",
  applicationName: "TikShorts",
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "TikShorts" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
  themeColor: "#09090b",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="vi"><body>{children}</body></html>;
}
