# Employer-side application limits

A stated limit is not a failure: the posting waits.

1. Compute when the limit expires from the message and the tracker
   (`space_job_applications_list`, imported rows too): N per X days → applied date of the
   Nth most recent application to that company + X days; per role every M months → last
   application to that role (renamed postings count) + M months; anything unclear →
   `space_job_question_ask`.
2. `space_job_application_update {id, status: "QUEUED", notBefore: "<YYYY-MM-DDT00:00:00Z>",
   notes: "limit: <text>"}`, then `space_job_report {outcome: "skipped"}`. `space_job_next`
   serves the posting again from that date and holds the company's other queued postings
   until then; a run left with only deferred postings ends with `QUEUE_DEFERRED`.
3. `space_job_memory_remember {kind: "COMPANY", company, tags: ["limit", "until:YYYY-MM-DD"],
   text: "<the limit and its expiry>"}`, and continue with other companies.
Outside a run, `space_job_pacing_check {site, company}` returns `allowed: false` with
`reason: "company limit until <date>"` while a company is held.
