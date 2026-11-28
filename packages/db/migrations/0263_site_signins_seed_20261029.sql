-- 0263 seeded the operator's own site sign-ins (29/10, clipboard:JGn3FVMhA7K0). It ran on the operator's instance, where the rows
-- live in site_sign_ins; the runner never re-runs an applied id. Its body listed the operator's accounts and reached the public repo,
-- so it is now a no-op (leak audit 11/12, nous_msg:acd310138c884a25835b02a1). Public installs inserted nothing (operator-only WHERE).
SELECT 1;
