import type { ReactNode } from 'react';

export function PageContainer({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
      <h1 className="mb-5 text-2xl font-bold tracking-tight">{title}</h1>
      <div className="flex flex-col gap-5">{children}</div>
    </div>
  );
}
