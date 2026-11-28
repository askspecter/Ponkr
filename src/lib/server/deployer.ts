import "server-only";
import { createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { elysium } from "../config";
import { markViaApp } from "./indexer";
import { rpc, SERVER_RPC } from "./rpc";
import { buildLaunch, launchedFrom, type LaunchInput } from "./tx";
import { kvGet, kvIncr } from "./store";

/**
 * Gas-sponsored launches: the platform wallet pays the launch fee and gas (in HYPE) and sets the
 * user's address as the creator fee recipient, so 100% of creator fees go to the user.
 */
export function deployerEnabled() {
  return Boolean(process.env.DEPLOYER_PRIVATE_KEY);
}

function account() {
  const pk = process.env.DEPLOYER_PRIVATE_KEY as Hex | undefined;
  if (!pk) throw new Error("Sponsored launches are not configured on this server.");
  return privateKeyToAccount(pk);
}

const MAX_PER_DAY = Number(process.env.SPONSORED_LAUNCHES_PER_DAY || 3);

/** Limits sponsored launches per identity (wallet / X user / api key). */
export async function checkLaunchQuota(identity: string) {
  const key = `launch-quota:${new Date().toISOString().slice(0, 10)}:${identity}`;
  const used = Number(await kvGet(key, 0));
  if (used >= MAX_PER_DAY) throw new Error(`Daily sponsored launch limit reached (${MAX_PER_DAY}/day). Try again tomorrow or launch from your own wallet.`);
  return () => kvIncr(key, 2 * 86400);
}

export async function sponsoredLaunch(input: LaunchInput, identity: string) {
  if (input.initialBuyEth && Number(input.initialBuyEth) > 0) {
    throw new Error("Sponsored launches cannot include an initial buy. Launch from your own wallet to make a first buy at launch.");
  }
  const commit = await checkLaunchQuota(identity);
  const acct = account();
  const built = await buildLaunch(input, acct.address);
  const wallet = createWalletClient({ account: acct, chain: elysium, transport: http(SERVER_RPC) });
  const hash = await wallet.sendTransaction({ to: built.tx.to, data: built.tx.data, value: BigInt(built.tx.value) });
  const receipt = await rpc().waitForTransactionReceipt({ hash, timeout: 60_000 });
  if (receipt.status !== "success") throw new Error(`Launch transaction reverted: ${hash}`);
  const launched = launchedFrom(receipt.logs as never) ?? built.predicted;
  await commit();
  if (launched?.token) await markViaApp(launched.token);
  return { txHash: hash, token: launched?.token, poolId: launched?.poolId, feeRecipient: input.feeRecipient, symbol: built.params.symbol, name: built.params.name };
}
