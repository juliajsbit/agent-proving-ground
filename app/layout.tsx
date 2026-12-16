import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Agent Proving Ground",
  description: "Evaluate live customer-facing AI agents on trajectories, end state and policy.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="top">
          <Link href="/" className="brand">Agent Proving Ground</Link>
          <Link href="/">Runs</Link>
          <Link href="/review">Review queue</Link>
          <Link href="/calibration">Judge calibration</Link>
          <Link href="/monitor">Drift monitor</Link>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
