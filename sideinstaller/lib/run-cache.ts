export class RunCache {
  private readonly entries = new Map<string, Promise<unknown>>()

  once<T>(key: string, make: () => Promise<T>): Promise<T> {
    const held = this.entries.get(key)
    if (held !== undefined) return held as Promise<T>
    const made = make()
    this.entries.set(key, made)
    made.catch(() => {
      if (this.entries.get(key) === made) this.entries.delete(key)
    })
    return made
  }

  put<T>(key: string, value: T): void {
    this.entries.set(key, Promise.resolve(value))
  }
}
