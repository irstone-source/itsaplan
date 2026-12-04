import ClientOnboardPage from '@/features/client-onboard/ClientOnboardPage';

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ClientOnboardPage token={token} />;
}
