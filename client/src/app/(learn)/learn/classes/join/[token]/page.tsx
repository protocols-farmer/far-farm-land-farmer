// src/app/(learn)/learn/classes/join/[token]/page.tsx
import ClassJoinView from "@/components/layouts/pages/learn/ClassJoinView";

export default async function LearnClassJoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ClassJoinView key={token} token={token} />;
}
