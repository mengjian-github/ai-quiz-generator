-- 0004_trial_task — record, on each AI job row, the access tier actually
-- reserved at creation ('free' when no paid entitlement backed the job,
-- 'paid' when an active paid order did). trial_task settlement reads it;
-- rows written before this policy keep NULL and settle with access NULL.
ALTER TABLE ai_jobs ADD COLUMN access TEXT;
