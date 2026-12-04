import ClientOnboardSessionPage from '@/features/client-onboard/ClientOnboardSessionPage';

export default async function Page({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  return <ClientOnboardSessionPage sessionId={sessionId} />;
}
