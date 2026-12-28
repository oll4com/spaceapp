# Review before submit (`settings.submitMode === "REVIEW"`)

`settings.submitMode === "REVIEW"`: `space_job_review_request {applicationId, fields: [{label,
value}…]}` with the final-step fields, then `space_job_review_wait {reviewId, waitMs: 120000}` in a
loop until `decided`. `approve` → submit; `edit` → apply every edit by ref, record the
fields again, submit; `reject` → `space_job_application_update {status: "FAILED", notes: "rejected
in review: <note>"}`.
