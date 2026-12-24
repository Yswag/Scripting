import { concat, fromBase64, toBase64, toHex, type Bytes } from "../util"
import {
  LendError, startPythonHost,
  type LendOperation, type LendOperationResult, type LendStart, type LendState, type PythonHost, type StreamLeftover, type StreamOperation,
} from "../pyhost"
import { TcpConnection } from "./tcp"

export interface AfcSession {
  operation(operation: LendOperation): Promise<LendOperationResult>
  progress(): Promise<number>
  end(): Promise<number>
}

export interface StreamOpening {
  id: number
  connectionWindow: number
  streamWindow: number
  initialWindow: number
  unread: Bytes
  stopOn: Bytes[]
}

export interface StreamRemainder {
  received: Bytes
  ended: boolean
  connectionWindow: number
  initialWindow: number
}

export class StreamLoanError extends Error {
  constructor(message: string, readonly remainder: StreamRemainder | null) {
    super(message)
    this.name = "StreamLoanError"
  }
}

export interface StreamLoan {
  operation(operation: StreamOperation): Promise<LendOperationResult>
  progress(): Promise<number>
  end(): Promise<StreamRemainder>
}

export interface ConnectionLender {
  lendAfc(connection: unknown, packetNumber: number): Promise<AfcSession>
  lendStream(connection: unknown, opening: StreamOpening): Promise<StreamLoan>
}

interface Loan {
  host: PythonHost
  session: string
  end(): Promise<LendState>
  recover(error: unknown): void
}

function remainderOf(leftover: StreamLeftover | null): StreamRemainder | null {
  if (leftover === null) return null
  const { tcp, received, ...rest } = leftover
  return { ...rest, received: fromBase64(received) }
}

async function asStream<T>(work: Promise<T>): Promise<T> {
  try {
    return await work
  } catch (error) {
    throw new StreamLoanError(error instanceof Error ? error.message : String(error), error instanceof LendError ? remainderOf(error.stream) : null)
  }
}

async function handOver(
  relay: number, connection: unknown, work: (takeUnread: () => Bytes) => Pick<LendStart, "packet" | "stream">,
): Promise<Loan> {
  if (!(connection instanceof TcpConnection)) throw new Error("lend: only this app's own TCP connections can be lent")
  const host = await startPythonHost()
  const handover = await connection.lend()
  const session = `${relay}-${handover.localPort}`
  let unread: Bytes = new Uint8Array(0)
  try {
    await host.lendStart({
      relay, session, ...work(() => (unread = connection.takeUnread())),
      connection: { ...handover, source: toHex(handover.source), destination: toHex(handover.destination) },
    })
  } catch (error) {
    connection.returnUnread(unread)
    connection.reclaim({ seq: handover.seq, ack: handover.ack, window: handover.window })
    throw error
  }
  const recover = (error: unknown): void => {
    if (!connection.lent) return
    const left = error instanceof LendError ? error.stream : null
    if (left !== null) connection.reclaim(left.tcp)
    else connection.abandon(error instanceof Error ? error : new Error(String(error)))
  }
  return {
    host, session, recover,
    async end() {
      try {
        const state = await host.lendEnd(relay, session)
        connection.reclaim(state)
        return state
      } catch (error) {
        recover(error)
        throw error
      }
    },
  }
}

export function relayLender(relay: number): ConnectionLender {
  return {
    async lendAfc(connection, packetNumber) {
      const { host, session, end } = await handOver(relay, connection, () => ({ packet: packetNumber }))
      return {
        operation: operation => host.lendOperation(relay, session, operation),
        progress: () => host.lendProgress(relay, session),
        end: async () => (await end()).packet,
      }
    },
    async lendStream(connection, opening) {
      const { unread, stopOn, ...windows } = opening
      const { host, session, end, recover } = await handOver(relay, connection, takeUnread => ({
        stream: { ...windows, received: toBase64(concat(unread, takeUnread())), stopOn: stopOn.map(toHex) },
      }))
      return {
        operation: operation => asStream(host.lendOperation(relay, session, operation).catch((error: unknown) => {
          if (operation.kind === "package") recover(error)
          throw error
        })),
        progress: () => host.lendProgress(relay, session),
        async end() {
          const remainder = remainderOf((await asStream(end())).stream)
          if (remainder === null) throw new StreamLoanError("lend: the stream came back without what the device sent", null)
          return remainder
        },
      }
    },
  }
}
