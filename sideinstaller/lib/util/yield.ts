export async function yieldToRuntime(): Promise<void> {
  const thread: any = (globalThis as any).Thread
  if (thread === undefined) return
  await thread.runInBackground(() => 0)
}
