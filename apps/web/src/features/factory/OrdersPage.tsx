'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useShellRoute } from '@/hooks/useShellRoute';
import { usePermissions } from '@/hooks/usePermissions';
import { usePaging } from '@/hooks/usePaging';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import SectionPageView from '@/components/common/page/SectionPageView';
import { EmptyState } from '@/components/common/page/EmptyState';
import ListPager from '@/components/common/ListPager';
import FactoryNewOrderDialog from './components/orders/FactoryNewOrderDialog';
import FactoryOrderSheet from './components/orders/FactoryOrderSheet';
import FactoryOrdersTable from './components/orders/FactoryOrdersTable';
import { useOrdersQuery } from './services/factory.service';

// Orders from the shop and orders entered by hand, each with its work packets.
export default function OrdersPage() {
  const t = useTranslations('factory.orders');
  const { projectKey } = useShellRoute();
  const { can } = usePermissions();
  const paging = usePaging();
  const { data, isPending } = useOrdersQuery(projectKey, paging.params);
  const [openId, setOpenId] = useState<number | null>(null);
  const canEdit = can('initiatives', 'edit');
  const open = data?.items.find((o) => o.id === openId) ?? null;
  useDocumentTitle(t('title'));

  return (
    <SectionPageView
      title={t('title')}
      description={t('description')}
      actions={projectKey && canEdit ? <FactoryNewOrderDialog projectKey={projectKey} /> : null}
      wide
    >
      {!isPending && data?.total === 0 ? (
        <EmptyState title={t('empty')} description={t('emptyDescription')} />
      ) : (
        <div className="space-y-4">
          <FactoryOrdersTable orders={data?.items ?? []} onOpen={(o) => setOpenId(o.id)} />
          {data && <ListPager paging={paging} total={data.total} />}
        </div>
      )}
      <FactoryOrderSheet order={open} canEdit={canEdit} onClose={() => setOpenId(null)} />
    </SectionPageView>
  );
}
