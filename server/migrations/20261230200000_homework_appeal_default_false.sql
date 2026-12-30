-- migrate:up

-- Appeals are closed by default until a teacher explicitly enables them.
ALTER TABLE learn_homework_submissions
  ALTER COLUMN can_appeal SET DEFAULT false;

-- migrate:down

ALTER TABLE learn_homework_submissions
  ALTER COLUMN can_appeal SET DEFAULT true;
