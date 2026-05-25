export type EvoInstance = {
  instance?: { instanceName?: string; state?: string; status?: string };
  instanceName?: string;
  name?: string;
  state?: string;
  status?: string;
  connectionStatus?: string;
  ownerJid?: string;
  profileName?: string;
};

export function pickInstanceName(i: EvoInstance): string {
  return i.instance?.instanceName ?? i.instanceName ?? i.name ?? "";
}

export function pickInstanceState(i: EvoInstance): string {
  return (
    i.instance?.state ?? i.state ?? i.connectionStatus ?? i.instance?.status ?? i.status ?? "close"
  );
}
