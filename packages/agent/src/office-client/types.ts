import type { Logger } from "@outstaff/core";
import type {
  AgentStart,
  ErrorCode,
  LessonCheck,
  Link,
  Message,
  MessageType,
  PayloadOf,
  SessionUsageReport,
  QueuedAct,
  QueuedReport,
  WorkState,
} from "@outstaff/protocol";
import type { OfficeClient } from "#/verbs/office.types.js";

export type Offer = PayloadOf<"offer">;

/** What an accepted item runs on: the runtime adapter, and the model the person's level maps to there. */
export type RunOn = Omit<PayloadOf<"accept">, "workItemId">;

/** The team config as the office sends it in the `welcome`; the agent validates it before using it. */
export type Team = PayloadOf<"welcome">["team"];

/** The same shape as the office's clock, so one fake serves both. */
export interface ClientClock {
  now(): Date;
  setTimeout(fn: () => void, ms: number): () => void;
}

/** The part of a WebSocket the client uses; `ws` satisfies it. */
export interface ClientSocket {
  send(data: string): void;
  close(code?: number): void;
  terminate(): void;
  on(event: "open", listener: () => void): unknown;
  on(event: "message", listener: (data: { toString(): string }) => void): unknown;
  on(event: "close", listener: (code: number) => void): unknown;
  on(event: "error", listener: (err: Error) => void): unknown;
}

export interface OfficeConnectionOptions {
  /** For example ws://office:8787/agent. */
  url: string;
  person: string;
  token: string;
  agentVersion: string;

  /** How the agent's process started (`hello.start`); left out by a connection that is no agent process (`ost doctor`). */
  start?: AgentStart | undefined;
  clock?: ClientClock;
  logger?: Logger;
  socket?: (url: string) => ClientSocket;
  backoff?: { baseMs?: number; maxMs?: number };

  /** 0..1, for jitter. Default Math.random. */
  random?: () => number;

  /** How long a request waits for a connection and for its answer. Default 30000. */
  requestTimeoutMs?: number;
}

export type ConnectionState =
  | "idle"
  | "connecting"
  | "connected"
  | "backoff"
  | "stopped"
  | "rejected";

export interface OfficeConnection extends OfficeClient {
  start(): void;
  stop(): Promise<void>;
  state(): ConnectionState;

  /** Why the office refused the connection, when `state()` is `rejected`. */
  rejection(): { code: ErrorCode; message: string } | undefined;

  /** Resolves once connected; rejects if the office refuses the connection or the client stops. */
  whenConnected(): Promise<void>;

  /**
   * Work items offered by the office. Delivery is at least once, so the same item can come again after a
   * reconnect until it is accepted; handle an id twice.
   */
  offers(): AsyncIterable<Offer>;

  /** The team config of the last `welcome`; undefined until the first one. */
  teamConfig(): Team | undefined;

  /**
   * Called when a later `welcome` brings a team config that differs from the one before it. A change that came
   * before the handler was set is handed to it when it is set.
   */
  onTeamConfigChange(handler: (team: Team) => void): void;

  /**
   * Reports to requesters for the agent to post: the office hands them over each time the connection is established
   * and pushes new ones while it is up, and repeats each until `reportPosted`. The handler posts them; reports that
   * arrive before it is set wait for it.
   */
  onReports?(handler: (reports: QueuedReport[]) => void): void;

  /**
   * Acts for the agent to make as itself: the office hands over the unanswered ones each time the connection is
   * established and sends new ones while it is up, and repeats each until `actResult`. Acts that arrive before the
   * handler is set wait for it.
   */
  onActs(handler: (acts: QueuedAct[]) => void): void;

  /** Answers an act with what its changes did; the office stops sending it. */
  actResult(result: PayloadOf<"act_result">): Promise<void>;

  /** Takes the offer, saying which runtime adapter runs it and the model the person's level maps to there. */
  accept(workItemId: string, on: RunOn): Promise<void>;
  decline(workItemId: string, reason: string): Promise<void>;
  progress(workItemId: string, text: string): Promise<void>;

  /**
   * Stores the runtime session of the item; the next offer of the item carries it. `model` is the concrete model
   * the runtime reports it runs.
   */
  session(workItemId: string, sessionId: string, model?: string): Promise<void>;
  journal(workItemId: string, text: string): Promise<void>;
  handBack(
    workItemId: string,
    result: {
      summary: string;

      /** The agent's message for the human the hand-back goes to. */
      message?: string | undefined;
      links?: Link[];
      status: "done" | "waiting" | "blocked" | "silent" | "interrupted";

      /** For a done hand-back: what there is to review or what finished, as the agent's check found it. */
      toReview?: string[];

      /** For a done hand-back on a ticket: the step the agent takes on the ticket once its pull request merges. */
      afterMerge?: string;

      /** Set when a trusted human commented or reviewed in the round: whether a lesson was asked for, and kept. */
      lesson?: LessonCheck;

      /** The round's usage per runtime session, in the latest running totals the runtime reported. */
      usage?: SessionUsageReport[];
    },
  ): Promise<void>;
  fail(workItemId: string, reason: string, usage?: SessionUsageReport[]): Promise<void>;

  /** Reports the runtime's usage windows; the office keeps the latest. */
  usage(windows: PayloadOf<"usage">["windows"]): Promise<void>;

  /** Reports the checks the agent ran at start; the office stores them with its own. */
  doctorReport(checks: PayloadOf<"doctor_report">["checks"]): Promise<void>;
  answer(questionId: string, answer: string): Promise<void>;

  /** The state of each of the items as the person may see it; an item of someone else is `not_yours`. */
  workStatus(workItemIds: string[]): Promise<WorkState[]>;
}

export interface ManualClientClock extends ClientClock {
  advance(ms: number): void;

  /** Resolves at the next `setTimeout` call of `ms`, not at one made before. */
  scheduled(ms: number): Promise<void>;
}

/** Sends one request and resolves to the office's answer. */
export type RequestFn = <T extends MessageType>(
  type: T,
  payload: PayloadOf<T>,
  timeoutMs?: number,
  wait?: boolean,
) => Promise<Message>;

/** How a request is sent when the connection is not up, or drops before the answer. */
export interface CallOptions {
  /** Sent once more on the next connection when the first went unanswered; for messages that are safe to repeat. */
  again?: boolean;

  /** Fails at once when the client is not connected, instead of waiting for the next connection. */
  now?: boolean;
}

/** Sends one request and resolves to the payload of the expected answer; an `error` answer rejects. */
export type CallFn = <T extends MessageType, R extends MessageType>(
  type: T,
  payload: PayloadOf<T>,
  expect: R,
  how?: CallOptions,
) => Promise<PayloadOf<R>>;

/** Sends one request the office answers with `ack`. */
export type AckFn = <T extends MessageType>(
  type: T,
  payload: PayloadOf<T>,
  how?: CallOptions,
) => Promise<void>;

export interface RequestsOptions {
  clock: ClientClock;
  requestTimeoutMs: number;
  state(): ConnectionState;

  /** Whether a socket is open to send on. */
  hasSocket(): boolean;

  /** Sends a message and returns its id. */
  send<T extends MessageType>(type: T, payload: PayloadOf<T>): string;
}

/** Requests waiting for their answer, and callers waiting for the connection. */
export interface Requests {
  request: RequestFn;
  call: CallFn;
  ack: AckFn;

  /** Hands an answer to the request it replies to; false when no request waits for it. */
  settle(m: Message): boolean;
  failPending(err: Error): void;
  settleWaiters(err?: Error): void;
  whenConnected(): Promise<void>;
}

/** Offers nobody has taken yet, and the readers waiting for one. */
export interface OfferQueue {
  push(offer: Offer): void;
  end(): void;
  iterable(done: () => boolean): AsyncIterable<Offer>;
}

/** The requests a connection makes on behalf of the agent, once it is up. */
export type OfficeMethods = Omit<
  OfficeConnection,
  | "start"
  | "stop"
  | "state"
  | "rejection"
  | "whenConnected"
  | "offers"
  | "onReports"
  | "onActs"
  | "teamConfig"
  | "onTeamConfigChange"
>;
