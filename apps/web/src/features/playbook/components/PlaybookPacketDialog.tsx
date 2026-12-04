import { useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { Package } from 'lucide-react';
import type { PlaybookItem } from '@/lib/api/endpoints/playbook';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { packetInput, packetOf, packetProblem } from '../utils/packet';
import { useUpdatePlaybookItem } from '../services/playbook.service';
import PlaybookPacketFields from './PlaybookPacketFields';

export default function PlaybookPacketDialog({
  projectKey,
  item,
}: {
  projectKey: string;
  item: PlaybookItem;
}) {
  const t = useTranslations('factory.packet');
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState(() => packetOf(item));
  const update = useUpdatePlaybookItem(projectKey);
  const problem = packetProblem(fields);

  function openChange(next: boolean) {
    if (next) setFields(packetOf(item));
    setOpen(next);
  }

  function save() {
    update.mutate(
      { id: item.id, patch: packetInput(fields) },
      {
        onSuccess: () => {
          toast.success(t('saved'));
          setOpen(false);
        },
      },
    );
  }

  return (
    <Dialog open={open} onOpenChange={openChange}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          className={item.stripePriceId ? 'text-primary' : 'text-muted-foreground'}
          aria-label={t('title')}
        >
          <Package className="size-3.5" />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle dir="auto">{t('titleFor', { title: item.title })}</DialogTitle>
        </DialogHeader>
        <PlaybookPacketFields projectKey={projectKey} value={fields} onChange={setFields} />
        {problem && <p className="text-sm text-destructive-text">{t(`problems.${problem}`)}</p>}
        <DialogFooter>
          <Button onClick={save} disabled={problem != null || update.isPending}>
            {t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
