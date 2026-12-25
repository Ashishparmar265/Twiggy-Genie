import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Twiggy Genie — AI Food Delivery Assistant',
  description:
    'MCP-powered food ordering assistant with deterministic dietary & allergen guardrails and real-time order tracking.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="antialiased min-h-screen bg-[#090b10] text-slate-100">
        {children}
      </body>
    </html>
  );
}
