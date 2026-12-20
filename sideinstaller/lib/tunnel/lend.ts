import { toHex } from "../util"
import { startPythonHost, type LendOperation, type LendOperationResult } from "../pyhost"
import { TcpConnection } from "./tcp"

export interface AfcSession {
  operation(operation: LendOperation): Promise<LendOperationResult>
  progress(): Promise<number>
  end(): Promise<number>
}

export interface ConnectionLender {
  lendAfc(connection: unknown, packetNumber: number): Promise<AfcSession>
}

export function relayLender(relay: number): ConnectionLender {
  return {
    async lendAfc(connection, packetNumber) {
      if (!(connection instanceof TcpConnection)) throw new Error("lend: only this app's own TCP connections can be lent")
      const host = await startPythonHost()
      const handover = await connection.lend()
      const session = `${relay}-${handover.localPort}`
      try {
        await host.lendStart({
          relay, session, packet: packetNumber,
          connection: { ...handover, source: toHex(handover.source), destination: toHex(handover.destination) },
        })
      } catch (error) {
        connection.reclaim({ seq: handover.seq, ack: handover.ack, window: handover.window })
        throw error
      }
      return {
        operation: operation => host.lendOperation(relay, session, operation),
        progress: () => host.lendProgress(relay, session),
        async end() {
          try {
            const state = await host.lendEnd(relay, session)
            connection.reclaim(state)
            return state.packet
          } catch (error) {
            connection.abandon(error instanceof Error ? error : new Error(String(error)))
            throw error
          }
        },
      }
    },
  }
}
