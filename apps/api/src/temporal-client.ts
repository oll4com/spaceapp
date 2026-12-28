import { Client, Connection, ServiceError } from "@temporalio/client";
import { wakeNativeService } from "./native-demand.js";

/** The part of the Temporal workflow client the API starters use. */
export type TemporalWorkflowClient = { workflow: Pick<Client["workflow"], "start" | "signalWithStart" | "getHandle"> };

export interface TemporalClientLease {
  client: TemporalWorkflowClient;
  close(): Promise<void>;
}

/** Every API connection that will use Temporal; only the readiness check connects without waking it. */
export async function connectTemporal(address: string): Promise<Connection> {
  await wakeNativeService("temporal");
  return Connection.connect({ address, connectTimeout: "5s" });
}

/** Opens a short-lived client; injectable so tests can capture start options. */
export type TemporalClientFactory = (options: { address: string; namespace: string }) => Promise<TemporalClientLease>;

export const connectTemporalClient: TemporalClientFactory = async ({ address, namespace }) => {
  const connection = await connectTemporal(address)
    // A server that never answers rejects with a plain Error; typed here, so its code is TEMPORAL_UNAVAILABLE.
    .catch((cause: Error) => { throw cause instanceof ServiceError ? cause : new ServiceError("Failed to connect to Temporal server", { cause }); });
  return { client: new Client({ connection, namespace }), close: () => connection.close() };
};
