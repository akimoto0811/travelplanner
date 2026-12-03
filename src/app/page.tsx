import { Suspense } from "react";
import { App } from "@/components/App";

export default function Home() {
  return (
    <Suspense fallback={<div className="splash">Loading Wayfare…</div>}>
      <App />
    </Suspense>
  );
}
