-- 027: Per-competition and per-round past paper selection persistence
ALTER TABLE competitions
  ADD COLUMN IF NOT EXISTS past_papers_configured boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS selected_past_paper_ids jsonb,
  ADD COLUMN IF NOT EXISTS excluded_past_paper_ids jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE exam_rounds
  ADD COLUMN IF NOT EXISTS past_papers_configured boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS selected_past_paper_ids jsonb,
  ADD COLUMN IF NOT EXISTS excluded_past_paper_ids jsonb NOT NULL DEFAULT '[]'::jsonb;
