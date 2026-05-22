export type NetworkName = "moonbeam" | "moonriver" | "moonbase";

export interface Network {
  name: NetworkName;
  /** Public WSS endpoint used when --endpoint is not given. */
  endpoint: string;
  /** Human-readable native token, for log formatting only. */
  token: string;
}

export const NETWORKS: Record<NetworkName, Network> = {
  moonbeam: {
    name: "moonbeam",
    endpoint: "wss://wss.api.moonbeam.network",
    token: "GLMR",
  },
  moonriver: {
    name: "moonriver",
    endpoint: "wss://wss.api.moonriver.moonbeam.network",
    token: "MOVR",
  },
  moonbase: {
    name: "moonbase",
    endpoint: "wss://wss.api.moonbase.moonbeam.network",
    token: "DEV",
  },
};

export function isNetworkName(value: string): value is NetworkName {
  return value === "moonbeam" || value === "moonriver" || value === "moonbase";
}
