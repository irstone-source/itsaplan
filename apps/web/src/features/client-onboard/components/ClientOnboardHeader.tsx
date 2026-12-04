import { BrandMark, BrandName } from '@/components/brand/Branding';

export default function ClientOnboardHeader({ title }: { title?: string }) {
  return (
    <header className="flex items-center gap-3 border-b pb-5">
      <BrandMark className="size-9" />
      <span className="text-lg font-semibold">
        <BrandName />
      </span>
      {title && (
        <h1 className="ms-auto text-end text-sm font-medium text-muted-foreground" dir="auto">
          {title}
        </h1>
      )}
    </header>
  );
}
