CREATE TABLE IF NOT EXISTS dioula_recordings (
    id text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{32}$'),
    upload_fingerprint text NOT NULL CHECK (upload_fingerprint ~ '^[0-9a-f]{64}$'),
    speaker_code text NOT NULL CHECK (speaker_code ~ '^[A-Za-z0-9_-]{3,32}$'),
    prompt text NOT NULL CHECK (prompt IN ('salutation', 'trajet', 'ecole', 'marche', 'libre')),
    region text NOT NULL DEFAULT '' CHECK (char_length(region) <= 100),
    transcript text NOT NULL DEFAULT '' CHECK (char_length(transcript) <= 1000),
    duration_ms integer NOT NULL CHECK (duration_ms BETWEEN 1000 AND 25000),
    created_at timestamptz NOT NULL DEFAULT now(),
    consent_version text NOT NULL DEFAULT 'collecte-dioula-v1',
    verified boolean NOT NULL DEFAULT false,
    audio_mime text NOT NULL CHECK (audio_mime IN ('audio/webm', 'audio/ogg', 'audio/mp4', 'audio/wav')),
    audio bytea NOT NULL CHECK (octet_length(audio) BETWEEN 1 AND 2097152),
    CHECK (NOT verified OR btrim(transcript) <> '')
);

CREATE INDEX IF NOT EXISTS dioula_recordings_created_at_idx
    ON dioula_recordings (created_at DESC, id DESC);
