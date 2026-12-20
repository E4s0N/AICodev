import type { PullRequestChangeBreakdown } from "@aicodev/contracts";
import { summarizeChangedFiles } from "@aicodev/shared/changedFileKind";
import type { ProviderFileStats } from "@aicodev/source-control-core/server/PullRequestProvider";

export function toChangeBreakdown(stats: ProviderFileStats): PullRequestChangeBreakdown {
  if (stats.truncated) return null;
  return summarizeChangedFiles(stats.files);
}
