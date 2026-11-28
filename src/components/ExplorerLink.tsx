import { addressUrl, txUrl } from "@/lib/config";

/** A link to the block explorer when one is configured; otherwise the label alone (or nothing). */
export function ExplorerLink({ hash, address, className, children, fallback }: { hash?: string; address?: string; className?: string; children: React.ReactNode; fallback?: React.ReactNode }) {
  const href = hash ? txUrl(hash) : address ? addressUrl(address) : undefined;
  if (!href) return fallback === undefined ? null : <span className={className}>{fallback}</span>;
  return (
    <a className={className} href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}
