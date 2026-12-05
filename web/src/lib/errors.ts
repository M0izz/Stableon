import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError } from "viem";

export function explain(error: unknown): string {
  if (!(error instanceof Error)) return "Something went wrong. Try again.";
  const dup = /same RPC endpoint as existing network for chain \w+ \('([^']*)'\)/.exec(fullMessage(error));
  if (dup) {
    return `Your wallet already has a network ("${dup[1]}") using the same RPC address. Edit or remove that network in your wallet.`;
  }
  if (error instanceof BaseError) {
    if (error.walk((e) => e instanceof UserRejectedRequestError)) {
      return "You cancelled the request in your wallet. Nothing was sent.";
    }
    const revert = error.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      const name = revert.data?.errorName;
      if (name === "ConfirmationOfPayeeFailed") return "Confirmation of Payee rejected this contributor wallet/handle pair.";
      if (name === "InvalidPqPreimage") return "Invalid Post-Quantum hash-chain preimage: release blocked.";
      if (name === "VelocityCooldownActive") return "Velocity Circuit Breaker active: milestone release cooldown has not elapsed.";
      if (name === "ChallengeWindowActive") return "Challenge window is still open; backers can still inspect or freeze.";
      if (name === "RageQuitUnavailable") return "Rage-Quit refund is only enabled if a milestone misses its deadline, freezes, or cancels.";
      if (name === "VerifierNotActive") return "Selected verifier address must hold an active ERC-8004 Verifier/Agent passport.";
      if (name === "HandleAlreadyTaken") return "That normalized ERC-8004 handle is already claimed.";
      if (name === "InvalidOrSpoofedHandle") return "Handle rejected: only ASCII a-z, 0-9, '-' and '_' (3-32 chars) allowed.";
      if (name === "ZeroAmount") return "The amount must be greater than zero.";
      const reason = revert.reason ?? "";
      if (/exceeds balance|insufficient/i.test(reason)) return "Insufficient tUSD8 balance in your wallet.";
      if (/allowance/i.test(reason)) return "Approval is lower than the required amount. Approve tUSD8 first.";
      if (reason) return reason;
    }
    if (/insufficient funds/i.test(error.message)) {
      return "Not enough tQDAY for gas. Get test funds from the faucet or use Gasless mode.";
    }
    return error.shortMessage;
  }
  return error.message;
}

function fullMessage(error: unknown, depth = 0): string {
  if (!error || typeof error !== "object" || depth > 5) return "";
  const e = error as {
    message?: unknown;
    details?: unknown;
    cause?: unknown;
    data?: { cause?: unknown; message?: unknown };
  };
  return [e.message, e.details, e.data?.message, fullMessage(e.cause, depth + 1), fullMessage(e.data?.cause, depth + 1)]
    .filter((m) => typeof m === "string" && m)
    .join(" | ");
}
