# Requests

A request carries the requester (a pane, an agent, Nous, a Dot or the operator), the brief, the formats, an optional
engine, brand kit and reference artifacts, and an optional callback (a Marketing Copilot post the delivery attaches to).

| Status | Meaning |
|---|---|
| `QUEUED` | Waiting; routed to a Design pane, or to none yet ("Open a Design pane" notification) |
| `TAKEN` | A Design pane took it with `space_design_next` |
| `IN_PROGRESS` | The designer is generating, rendering or asked a question |
| `NEEDS_APPROVAL` | Delivered by the designer; the pane's setting holds it for the operator's approval |
| `DELIVERED` | The requester has the assets (and a Marketing post its graphics); a corrected delivery replaces them |
| `FAILED` | The designer could not make it; `message` says why |
| `CANCELLED` | The requester or the operator cancelled it |

`variants` (1 to 3, default 1) asks for that many different directions in the first format; `chooser` says who picks:
the REQUESTER from the delivery (default for agents) or the OPERATOR on a Needs-you card (default for the operator's own
requests), after which only the chosen one is made in every format. An answered question returns the request to its
designer on the next `space_design_next`.

Routing: an explicit `designPaneId`, else an open Design pane in the requester's room, else the owner's most recently
active unpaused one. A request nobody takes for 30 minutes after it was taken goes back to the queue.

What a requester reads of each delivered asset (`space_design_request_status`, `space_design_request_wait`): `assetId`,
`artifactId`, `label`, `formatId`, `width` × `height` (measured from the file), `matchesFormat` (null for video, whose
size is not read), `description`, `madeBy` (`by` AGENT or OPERATOR, `runtimeId`, `model`), `engine` and `model` (the image
engine's), `parentAssetId`, `createdAt` and `replacedBy` (the newest later version in the same format and kind). A PNG
carries the same in iTXt chunks: `Title`, `Description`, `Software` and `spaceapp:design` (JSON).

Every step is in the pane's Requests tab and Activity; the operator answers questions and approves deliveries there.
Notifications: queued without a pane, a question, approval needed, a failure (attention) and a delivery (information),
per the pane's notification settings.
