import type { ReactNode } from 'react';
import ClientOnboardHeader from './ClientOnboardHeader';

export default function ClientOnboardFrame({
  title,
  children,
}: {
  title?: string;
  children: ReactNode;
}) {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-2xl space-y-8 px-4 py-10">
        <ClientOnboardHeader title={title} />
        {children}
      </div>
    </main>
  );
}
