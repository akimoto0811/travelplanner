import { Suspense } from "react";
import { App } from "@/components/App";

async function Join({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <App joinToken={token} />;
}

export default function JoinPage(props: PageProps<"/join/[token]">) {
  return (
    <Suspense fallback={<div className="splash">Opening your invite…</div>}>
      <Join params={props.params} />
    </Suspense>
  );
}
