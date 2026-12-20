let holders = 0

export interface PythonResult {
  exitCode: number
  output: string
  cancelled?: boolean
  timedOut?: boolean
}

export type PythonRunner = (script: string) => Promise<PythonResult>

let hosted: PythonRunner | null = null

export function setPythonRunner(runner: PythonRunner | null): void {
  hosted = runner
}

export function pythonHosted(): boolean {
  return hosted !== null
}

export function holdPython(): () => void {
  holders++
  let released = false
  return () => {
    if (released) return
    released = true
    holders--
  }
}

export function pythonHeld(): boolean {
  return holders > 0
}

export async function runPython(script: string): Promise<PythonResult> {
  if (hosted !== null) return hosted(script)
  const python: any = (globalThis as any).Python
  if (typeof python?.run !== "function") throw new Error("python: this run has no Python")
  return python.run(script)
}
