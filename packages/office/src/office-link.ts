import type { PrRef } from "@outstaff/core";
import type { LinkRole } from "@outstaff/protocol";
import {
  createOfficeLink,
  type OfficeLink,
  type OfficeLinkOptions,
  type SubjectLinks,
} from "./link/index.js";
import type { ComponentHealth, CreateOfficeInput } from "./office.types.js";
import type { ProtocolServer } from "./protocol/index.js";
import type { OfficePorts } from "./types.js";
import type { Logger } from "@outstaff/core";
import type { WorkState } from "./workstate/index.js";

/** The office secret the office authenticates to the service at the other end of its link with. */
const LINK_TOKEN = "OUTSTAFF_LINK_TOKEN";

/** Where the office's adapters say tickets, pull requests and documents live, for the office link. */
export const subjectLinks = (ports: OfficePorts): SubjectLinks => ({
  ...(ports.tracker ? { ticket: (key: string) => ports.tracker!.links.issue(key) } : {}),
  pr: (pr: PrRef) => ports.vcs.links.pr(pr.repo, pr.number),
  ...(ports.knowledge ? { doc: (id: string) => ports.knowledge!.links.doc(id) } : {}),
});

/** Every catalog role for the `people` feed, by id, with its title and the levels it offers. */
export const linkRoles = (catalog: CreateOfficeInput["catalog"]): LinkRole[] =>
  Object.entries(catalog?.roles ?? {})
    .map(([role, r]) => ({ role, title: r.title, levels: [...(r.levels ?? [])] }))
    .toSorted((a, b) => a.role.localeCompare(b.role));

/** The link's state for the office's health: visible, never fatal. */
export const linkHealth = (link: OfficeLink): ComponentHealth => {
  const s = link.status();
  return { ok: true, detail: s.lastError ? `${s.state}; ${s.lastError}` : s.state };
};

/**
 * Proposed (decision 0016): the office connects out to a monitoring or management service, when the team file names
 * one and the office has its token. Absent otherwise.
 */
export function createLinkForOffice(deps: {
  input: CreateOfficeInput;
  ports: OfficePorts;
  protocol: ProtocolServer;
  doctor: OfficeLinkOptions["doctor"];
  usage?: OfficeLinkOptions["usage"];
  judge: NonNullable<OfficeLinkOptions["judge"]>;
  workState: NonNullable<OfficeLinkOptions["workState"]> & Pick<WorkState, "waitingOnHumans">;
  log: Logger;
}): OfficeLink | undefined {
  const { input, ports, protocol, doctor, usage, judge, workState, log } = deps;
  const { team, store, clock } = input;
  const token = input.secrets.get(LINK_TOKEN);
  if (!team.link || !token) {
    return undefined;
  }

  return createOfficeLink({
    url: team.link.url,
    token,
    team,
    store,
    links: subjectLinks(ports),
    roles: linkRoles(input.catalog),
    identity: {
      team: team.team.name,
      version: input.options?.officeVersion ?? "unknown",
    },
    doctor,
    usage,
    actions: team.link.actions,
    judge,
    workState,
    waiting: () => deps.workState.waitingOnHumans(),
    connected: () => protocol.connected(),
    clock,
    logger: log,
  });
}
