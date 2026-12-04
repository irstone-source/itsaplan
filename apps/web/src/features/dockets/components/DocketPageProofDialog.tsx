import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Send } from 'lucide-react';
import type { Proof, ProofDraft } from '@/lib/api/endpoints/factory';
import { ApiError } from '@/lib/api/core/client';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { useSendProof } from '../services/dockets.service';
import { withHoursLine } from '../utils/proofText';

// Nothing reaches the client until the approver clicks the send button here.
export default function DocketPageProofDialog({
  docketId,
  draft,
  onSent,
  onAlreadySent,
}: {
  docketId: number;
  draft: ProofDraft;
  onSent: (proof: Proof) => void;
  onAlreadySent: () => void;
}) {
  const t = useTranslations('factory.proof');
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState(draft.subject);
  const [text, setText] = useState(draft.text);
  const [summary, setSummary] = useState(draft.summary);
  const [includeHours, setIncludeHours] = useState(false);
  const [includeScreenshots, setIncludeScreenshots] = useState(false);
  const send = useSendProof(docketId);
  const ready = subject.trim() !== '' && text.trim() !== '' && summary.trim() !== '';

  function toggleHours(on: boolean) {
    setIncludeHours(on);
    setText((current) => withHoursLine(current, draft.hours, on));
  }

  function submit() {
    send.mutate(
      {
        subject: subject.trim(),
        text,
        summary: summary.trim(),
        includeHours,
        includeScreenshots,
      },
      {
        onSuccess: (proof) => {
          setOpen(false);
          onSent(proof);
        },
        onError: (error) => {
          if (error instanceof ApiError && error.status === 409) {
            setOpen(false);
            onAlreadySent();
          }
        },
      },
    );
  }

  const error = send.error instanceof ApiError && send.error.status !== 409 ? send.error : null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Send />
          {t('button')}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="proof-subject">{t('subject')}</Label>
            <Input
              id="proof-subject"
              dir="auto"
              maxLength={200}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="proof-text">{t('text')}</Label>
            <Textarea
              id="proof-text"
              dir="auto"
              rows={14}
              maxLength={10000}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="proof-summary">{t('summary')}</Label>
            <Textarea
              id="proof-summary"
              dir="auto"
              rows={4}
              maxLength={2000}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">{t('summaryHint')}</p>
          </div>
          <div className="flex flex-wrap gap-6">
            <Label className="flex items-center gap-2 font-normal">
              <Checkbox checked={includeHours} onCheckedChange={(v) => toggleHours(v === true)} />
              {t('includeHours', { hours: draft.hours.toFixed(1) })}
            </Label>
            <Label className="flex items-center gap-2 font-normal">
              <Checkbox
                checked={includeScreenshots}
                disabled={draft.screenshots === 0}
                onCheckedChange={(v) => setIncludeScreenshots(v === true)}
              />
              {t('includeScreenshots', { count: draft.screenshots })}
            </Label>
          </div>
          {error && (
            <p className="text-sm text-destructive-text" dir="auto">
              {error.status === 503 ? t('noEmail') : error.message}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button onClick={submit} disabled={!ready || send.isPending}>
            {t('send', { email: draft.to })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
