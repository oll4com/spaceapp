// Compatibility entry point; the policy is shared with worker and script children.
// The subpath, not "@space/runtime": the desktop's credential agent loads only this and stayed 75 MB with the whole package (19/12).
export { childProcessEnv } from "@space/runtime/child-process-env";
