import { createHash } from "node:crypto";

/**
 * Names the container as deployed: its host name (the container), the agent's version (the image), its memory limit
 * and its environment. A restart of the same container keeps all four; a redeploy changes at least one. Only a hash
 * leaves the container, so the environment's values are never sent.
 */
export function deploymentOf(input: {
  hostname: string;
  agentVersion: string;
  memoryLimit: number | undefined;
  env: NodeJS.ProcessEnv;
}): string {
  const env = Object.entries(input.env).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash("sha256")
    .update(JSON.stringify([input.hostname, input.agentVersion, input.memoryLimit ?? "none", env]))
    .digest("hex")
    .slice(0, 16);
}
