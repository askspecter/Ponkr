// Node-only startup work: warm the token list caches in the background so first page loads
// are fast. Imported from instrumentation.ts only on the nodejs runtime.
import { listTokens } from "./lib/server/tokens";

if (!process.env.DISABLE_WARMUP) {
  setTimeout(() => {
    const warm = () => Promise.all([listTokens({ sort: "new", limit: 24 }), listTokens({ sort: "mcap", limit: 24 })]).catch(() => {});
    void warm();
    setInterval(warm, 60_000);
  }, 1000);
}
