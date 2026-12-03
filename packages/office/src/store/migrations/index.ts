import type { MigrationProvider } from "kysely/migration";
import { init } from "./0001_init.js";
import { eventDelivery } from "./0002_event_delivery.js";
import { conversationDelivery } from "./0004_conversation_delivery.js";
import { failureBackoff } from "./0005_failure_backoff.js";
import { pipelineTraces } from "./0006_pipeline_traces.js";
import { pipelineTracesRecorded } from "./0007_pipeline_traces_recorded.js";
import { doctorChecks } from "./0008_doctor_checks.js";
import { workItemRefs } from "./0009_work_item_refs.js";
import { runRuntime } from "./0010_run_runtime.js";
import { recallMoments } from "./0011_recall_moments.js";
import { runUsage } from "./0012_run_usage.js";
import { chatCursors } from "./0013_chat_cursors.js";
import { runLevel } from "./0014_run_level.js";
import { queueOrderAndPauses } from "./0003_queue_order_and_pauses.js";

export const migrationProvider: MigrationProvider = {
  async getMigrations() {
    return {
      "0001_init": init,
      "0002_event_delivery": eventDelivery,
      "0003_queue_order_and_pauses": queueOrderAndPauses,
      "0004_conversation_delivery": conversationDelivery,
      "0005_failure_backoff": failureBackoff,
      "0006_pipeline_traces": pipelineTraces,
      "0007_pipeline_traces_recorded": pipelineTracesRecorded,
      "0008_doctor_checks": doctorChecks,
      "0009_work_item_refs": workItemRefs,
      "0010_run_runtime": runRuntime,
      "0011_recall_moments": recallMoments,
      "0012_run_usage": runUsage,
      "0013_chat_cursors": chatCursors,
      "0014_run_level": runLevel,
    };
  },
};
