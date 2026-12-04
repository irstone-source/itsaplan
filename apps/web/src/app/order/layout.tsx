import type { Metadata } from 'next';

// Client pages opened by an unguessable token: never indexed or followed.
export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true },
};

export default function OrderLayout({ children }: { children: React.ReactNode }) {
  return children;
}
