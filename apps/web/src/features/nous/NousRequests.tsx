import type { NousRequestStatus } from "@space/contracts";
import "./nous-requests.css";

export const STATUS_LABELS: Record<NousRequestStatus, string> = { DONE: "Done", ANSWERED: "Answered", IN_PROGRESS: "In progress", WAITS_FOR_YOU: "Waits for you", NOT_DONE: "Not done", NOT_ANSWERED: "Not answered yet" };
