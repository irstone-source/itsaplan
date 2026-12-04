import { useRef } from 'react';
import { useTranslations } from 'next-intl';
import { Paperclip } from 'lucide-react';
import type { OnboardingForm } from '@/lib/api/endpoints/onboarding';
import { ApiError } from '@/lib/api/core/client';
import { Button } from '@/components/ui/button';
import { useUploadOnboardingFile } from '../services/clientOnboard.service';

const MAX_FILES = 10;

function size(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// Each file uploads as soon as it is picked and is listed once the server has it.
export default function ClientOnboardFiles({
  token,
  files,
  readOnly,
}: {
  token: string;
  files: OnboardingForm['files'];
  readOnly: boolean;
}) {
  const t = useTranslations('clientOnboard');
  const input = useRef<HTMLInputElement>(null);
  const upload = useUploadOnboardingFile(token);
  const full = files.length >= MAX_FILES;

  async function pick(list: FileList | null) {
    for (const file of Array.from(list ?? []).slice(0, MAX_FILES - files.length)) {
      await upload.mutateAsync(file).catch(() => undefined);
    }
    if (input.current) input.current.value = '';
  }

  const error = upload.error;
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-medium">{t('files')}</h2>
      {!readOnly && <p className="text-sm text-muted-foreground">{t('filesHint')}</p>}
      {files.length > 0 && (
        <ul className="space-y-1 text-sm">
          {files.map((f, i) => (
            <li key={`${f.filename}-${i}`} className="flex items-center gap-2">
              <Paperclip className="size-3.5 text-muted-foreground" aria-hidden />
              <span dir="auto" className="truncate">
                {f.filename}
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">{size(f.bytes)}</span>
            </li>
          ))}
        </ul>
      )}
      {!readOnly &&
        (full ? (
          <p className="text-sm text-muted-foreground">{t('filesFull')}</p>
        ) : (
          <>
            <input
              ref={input}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => void pick(e.target.files)}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={upload.isPending}
              onClick={() => input.current?.click()}
            >
              <Paperclip />
              {upload.isPending ? t('uploading') : t('addFiles')}
            </Button>
          </>
        ))}
      {error && (
        <p className="text-sm text-destructive-text">
          {error instanceof ApiError && error.status === 413 ? t('fileTooLarge') : t('fileFailed')}
        </p>
      )}
    </section>
  );
}
