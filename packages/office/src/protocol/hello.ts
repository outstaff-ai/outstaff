import { PROTOCOL_VERSION, type MessageOf } from "@outstaff/protocol";
import { CLOSE_AUTH, CLOSE_REPLACED, CLOSE_VERSION } from "./constants.js";
import type { Connection, HelloContext } from "./types.js";

/**
 * What the agent was offline for, handed to it in the `welcome`: the reports it posts and the acts it makes, as itself.
 * Either list is empty when it cannot be read; the agent gets it on its next connection.
 */
async function queuedFor(ctx: HelloContext, person: string) {
  const { opts, log } = ctx;
  const none = (what: string) => (err: unknown) => {
    log.warn(`could not collect the queued ${what} of an agent`, { person, error: String(err) });
    return [];
  };

  return {
    reports: (await opts.chat?.queued(person).catch(none("reports"))) ?? [],
    acts: (await opts.acts?.deliver(person).catch(none("acts"))) ?? [],
  };
}

/** Authenticates a new connection, replaces an older one of the same person and sends the `welcome`. */
export async function handleHello(
  ctx: HelloContext,
  c: Connection,
  m: MessageOf<"hello">,
): Promise<void> {
  const { opts, conns, heartbeatMs, log, send, sendError, armIdle, connected } = ctx;
  const { source, auth } = opts;
  const { person, token, protocolVersion } = m.payload;
  if (protocolVersion !== PROTOCOL_VERSION) {
    sendError(
      c,
      "version_mismatch",
      `Protocol version ${protocolVersion} is not supported; this office speaks ${PROTOCOL_VERSION}.`,
      m.id,
    );

    c.ws.close(CLOSE_VERSION, "version mismatch");
    return;
  }

  if (!(await auth.verify(person, token))) {
    log.warn("agent authentication failed", { person });
    sendError(c, "auth_failed", "Unknown person or wrong token.", m.id);
    c.ws.close(CLOSE_AUTH, "authentication failed");
    return;
  }

  if (c.ws.readyState !== c.ws.OPEN) {
    return;
  }

  // Before this connection is the person's, so nothing is offered on it until the office's view matches the agent's.
  const resume = await source.reconcile(person, m.payload.running, m.payload.start);
  const old = conns.get(person);
  c.person = person;
  conns.set(person, c);
  if (old) {
    sendError(old, "replaced", "Another connection for this person took over.");
    old.ws.close(CLOSE_REPLACED, "replaced");
  }

  armIdle(c, heartbeatMs * 3);
  const { reports, acts } = await queuedFor(ctx, person);
  send(
    c,
    "welcome",
    {
      protocolVersion: PROTOCOL_VERSION,
      heartbeatMs,
      team: opts.team,
      resume,
      ...(reports.length ? { reports } : {}),
      ...(acts.length ? { acts } : {}),
    },
    m.id,
  );

  log.info("agent connected", { person });
  connected(person);
}
