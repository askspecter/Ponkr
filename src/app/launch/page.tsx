import { PageHeader, PageShell } from "@/components/Page";
import { LaunchForm } from "./LaunchForm";

export const metadata = { title: "Launch a token" };

export default function Page() {
  return (
    <PageShell>
      <PageHeader
        eyebrow="Launch"
        title="Launch a token"
        description={<>One billion supply, all of it in its own Uniswap v4 pool with the launch liquidity locked forever. It trades from the first block. Prefer to talk it through? Ask the <a href="/chat" className="text-fg underline decoration-accent underline-offset-4">agent</a>.</>}
      />
      <LaunchForm />
    </PageShell>
  );
}
