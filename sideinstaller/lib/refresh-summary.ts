import type { RefreshJob, Translate } from "./engine-contracts"

export interface RefreshSummary {
  total: number
  refreshed: number
  failures: { name: string, reason: string }[]
  isFinished: boolean
  message: string | null
}

export function summarizeRefresh(jobs: readonly RefreshJob[], message: string | null = null): RefreshSummary {
  const failed = jobs.filter(job => job.state === "failed")
  const refreshed = jobs.filter(job => job.state === "done").length
  return {
    total: jobs.length,
    refreshed,
    failures: failed.map(({ name, reason }) => ({ name, reason })),
    isFinished: refreshed + failed.length === jobs.length,
    message,
  }
}

export function refreshReport(summary: RefreshSummary, t: Translate): string {
  if (summary.message !== null) return summary.message
  const count = t(summary.isFinished ? "intent.done" : "intent.unfinished", {
    refreshed: summary.refreshed, total: summary.total,
  })
  return [count, ...summary.failures.map(({ name, reason }) => t("apps.refreshFailed", { name, message: reason }))].join("\n")
}
