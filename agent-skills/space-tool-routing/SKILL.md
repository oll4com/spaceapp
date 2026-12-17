---
name: space-tool-routing
description: "For ‘which model are you?’, run space-capability model once (MCP: space_current_model). Distinguish the selection from Azure response and usage evidence. Also covers Space tool routing and per-model overrides."
metadata:
  category: DOMAIN_POLICY
---

# Space tool routing

When asked which model you are, run `space-capability model` once as a standalone command in
this pane, or call `space_current_model` with `{}` via the dispatcher. Use one, not both.
Report briefly in the user's language:

- `AZURE_CONFIRMED`: give `azureUsageModel` and `azureUsageVersion`. If `requestedModel` is an
  alias, name it separately. Azure's completed response and usage record agree for the request
  that invoked the tool. This is not independent proof of weights or of a later response.
- `MODEL_MISMATCH`: say what disagreed. Distinguish `selectedModel`, `requestedModel` (deployment),
  `azureResponseModel` and the usage record. A mismatch does not establish deception.
- `UNVERIFIED`: state what Azure reported, if anything, in the response or usage record, and
  what check is missing. Otherwise label `modelId`/`providerId` as the selection only, `launch_setting` as just
  a launch setting, or say unknown. A picker or a legacy result without verification is not proof.

If asked later to recheck delayed usage, run `space-capability model-recheck <evidenceRef>` with
the prior result's reference in the same thread. Label this as the **earlier** request. Never
substitute the latest log, read other sessions or credentials, or send an inference probe.

Read the current model AND runtime input capabilities. Model names do not prove
that browser tools or image attachments are available in this session.

For a routing explanation, use the existing Settings panel or the bounded
`space-capability plan` command. Neither starts an MCP backend. List one
backend's tools with `space-capability info <server>` (names and summaries), then
read the input schema of the tool you need with `space-capability info <server> <tool>`.

Operator overrides select Automatic, Native only, Allow fallback or Disabled.
Allow fallback does not authorize sending native-vision images to another model.
Workflow skills and external summarization are opt-in.

When invoking a protected Space operation through native shell, pass the same
allowlisted backend/tool/arguments to `space-capability call` on stdin. Preserve
the backend's real authentication, approval and evidence checks. Do not recreate
its credentials or claim a direct replacement has equivalent access.

Check route decisions, cold startup, first call and warm-call timing separately.
Do not start every backend merely to inspect or explain the routing policy.
