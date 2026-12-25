import type { Metadata } from 'next';
import { JetBrains_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Twiggy Genie — AI Food Delivery Assistant',
  description:
    'MCP-powered food ordering workspace with deterministic dietary & allergen guardrails, transparent tool traces, and real-time order tracking.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${plusJakartaSans.variable} ${jetbrainsMono.variable}`}
    >
      <body className="antialiased min-h-screen bg-[#FAFAFA] text-[#111827] font-sans selection:bg-[#FFEDD5] selection:text-[#9A3412]">
        {children}
      </body>
    </html>
  );
}
