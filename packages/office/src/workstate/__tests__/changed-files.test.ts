import { createFakeVcs } from "@outstaff/core/fakes";
import type { FakeVcs } from "@outstaff/core/fakes";
import type { WorkflowEvent } from "@outstaff/core";
import { afterEach, describe, expect, it } from "vitest";
import { manualClock } from "#/clock.js";
import { REPO, teamConfig } from "#/intake/__tests__/test-support.js";
import { openStore } from "#/store/open.js";
import type { Store } from "#/store/types.js";
import { createWorkState } from "#/workstate/workstate.js";
import type { WorkState } from "#/workstate/types.js";

const SAM = "acme-sam[bot]";
const silent = { debug() {}, info() {}, warn() {}, error() {} };
const BY_PATH = { policies: { review: { paths: { "infra/**": ["devops"] } } } };

describe("the changed paths of a pull request", () => {
  let store: Store;
  let ws: WorkState;

  afterEach(async () => {
    await ws.stop();
    await store.close();
  });

  /** A work state over a fake code host that counts its reads of changed paths. */
  const setUp = async (extra: Record<string, unknown>) => {
    const clock = manualClock();
    store = await openStore("sqlite::memory:", { now: () => clock.now() });
    const vcs: FakeVcs = createFakeVcs({ now: clock.now });
    const reads: number[] = [];
    const real = vcs.changedFiles!.bind(vcs);
    vcs.changedFiles = async (repo, number) => {
      reads.push(number);
      return real(repo, number);
    };

    const seen: WorkflowEvent[] = [];
    ws = await createWorkState({
      store,
      ports: { vcs },
      team: teamConfig(extra),
      clock,
      logger: silent,
    });

    ws.onEvent((e) => void seen.push(e));
    return { vcs, reads, seen };
  };

  const open = async (vcs: FakeVcs, login = SAM) => {
    const p = await vcs.seed.pullRequest(REPO, { author: { login, kind: "agent" }, title: "p" });
    await ws.apply(
      {
        type: "pr.opened",
        subject: { pr: { repo: REPO, number: p.number } },
        actor: { kind: "agent", id: "sam" },
        data: {},
      },
      { source: "vcs", externalId: `opened-${p.number}`, trusted: true },
    );

    return p;
  };

  it("reads an agent's pull request's paths while the team names reviewers by path, again only on a new head", async () => {
    const { vcs, reads, seen } = await setUp(BY_PATH);
    const p = await open(vcs);
    const ref = { repo: REPO, number: p.number };
    expect(ws.pullRequest(ref)?.files).toEqual([`${p.head.ref}.txt`]);

    await ws.rescan();
    expect(reads).toEqual([p.number]);

    await vcs.seed.push(REPO, p.number, SAM);
    await ws.rescan();
    expect(reads).toEqual([p.number, p.number]);
    expect(seen.find((e) => e.type === "pr.synchronize")?.data).toMatchObject({
      filesBefore: [`${p.head.ref}.txt`],
    });
  });

  it("reads none without policies.review.paths, nor for a pull request no agent of the team opened", async () => {
    const off = await setUp({});
    const p = await open(off.vcs);
    expect(ws.pullRequest({ repo: REPO, number: p.number })?.files).toBeUndefined();
    expect(off.reads).toEqual([]);
    await ws.stop();
    await store.close();

    const on = await setUp(BY_PATH);
    const human = await open(on.vcs, "grace-lead");
    expect(ws.pullRequest({ repo: REPO, number: human.number })?.files).toBeUndefined();
    expect(on.reads).toEqual([]);
  });
});
