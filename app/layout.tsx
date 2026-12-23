import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'SEO Audit | Web & SEO',
  description:
    'Free SEO audit tool to analyze technical SEO, performance, Core Web Vitals, crawling, and on-page issues. Get actionable insights instantly.',
  icons: {
    icon: 'https://www.web-seo.pro/wp-content/uploads/2024/07/favicon4-1.png',
  },
  openGraph: {
    title: 'SEO Audit | Web & SEO',
    description:
      'Free SEO audit tool to analyze technical SEO, performance, Core Web Vitals, crawling, and on-page issues. Get actionable insights instantly.',
    images: [
      {
        url: 'https://www.web-seo.pro/wp-content/uploads/2025/01/cover.jpg',
      },
    ],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@100..125,400..800&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap" />
      </head>
      <body>{children}</body>
    </html>
  );
}
