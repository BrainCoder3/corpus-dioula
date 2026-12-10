CREATE TABLE IF NOT EXISTS public.dioula_phrases (
    id integer PRIMARY KEY CHECK (id > 0),
    text text NOT NULL UNIQUE CHECK (char_length(btrim(text)) BETWEEN 1 AND 1000)
);

ALTER TABLE public.dioula_phrases
    ADD COLUMN IF NOT EXISTS prompt_fr text
        CHECK (prompt_fr IS NULL OR char_length(btrim(prompt_fr)) BETWEEN 1 AND 1000),
    ADD COLUMN IF NOT EXISTS category text
        CHECK (category IS NULL OR char_length(btrim(category)) BETWEEN 1 AND 120),
    ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS difficulty text NOT NULL DEFAULT 'facile'
        CHECK (difficulty IN ('facile', 'intermediaire', 'difficile')),
    ALTER COLUMN text DROP NOT NULL;

ALTER TABLE public.dioula_recordings
    ADD COLUMN IF NOT EXISTS phrase_id integer REFERENCES public.dioula_phrases (id),
    ADD COLUMN IF NOT EXISTS participant_transcript text NOT NULL DEFAULT ''
        CHECK (char_length(participant_transcript) <= 1000);

CREATE UNIQUE INDEX IF NOT EXISTS dioula_recordings_phrase_id_unique
    ON public.dioula_recordings (phrase_id)
    WHERE phrase_id IS NOT NULL;

-- The application role is created separately from the schema and can be absent on test branches.
DO $migration$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'dioula_app') THEN
        GRANT SELECT ON TABLE public.dioula_phrases TO dioula_app; END IF; END; $migration$;
