import OrderPublicPage from '@/features/factory/OrderPublicPage';

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <OrderPublicPage token={token} />;
}
