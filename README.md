# Corpus dioula

A small web platform I built to collect spoken Dioula and turn it into verified audio–text pairs.

I speak Dioula. When I tested speech recognition tools on it, they did badly. Whisper does not list Dioula among its languages, and models that do cover it, like Meta's MMS, have very little data behind them. Before I can say how badly a model does, I need a test set with real speakers and transcriptions I trust. This project is how I am building that test set.

**Try it:** [demo](https://corpus-dioula-noe.vercel.app/?demo) (your recordings stay in your browser, nothing is sent)

Version française : [README.fr.md](README.fr.md)

## How it works

1. A volunteer picks a short everyday sentence in French. There are 90 of them: 30 easy, 30 intermediate, 30 hard, spread over six themes (greetings, family and home, the market, getting around, school and work, asking for help).
2. They say it aloud in Dioula and record it in the browser (25 seconds max).
3. If they can, they also write down what they said in Dioula.
4. In a private admin page, I listen to each clip, write or correct the reference transcription, and mark it verified.
5. Verified pairs are exported as audio files plus a CSV manifest, ready to score an ASR model (WER / CER).

Each sentence is recorded only once. Once a clip comes in, the sentence moves to the bottom of the list for everyone, so the corpus spreads across all the sentences instead of piling up on the first ones.

## Where it stands

- Ten volunteers have tested the platform so far.
- Goal: about 100 different voices before running a first evaluation.
- Next step: score `facebook/mms-1b-all` and a fine-tuned Dioula Whisper on the verified clips, and look at which kinds of sentences fail.

## Choices I made

- **Consent first.** No recording is accepted without explicit consent, and each volunteer is identified only by a code, not a name.
- **Limits on uploads.** Audio is capped at 2 MB and 25 s, and every field is checked on the server and again in the database.
- **The admin side is locked down.** The password is stored only as a SHA-256 hash, sessions are signed cookies (HttpOnly, SameSite=Strict, 8 hours), and the database role used by the app can only touch this collection.
- **Strict browser headers.** Only the microphone is allowed; a Content-Security-Policy blocks outside scripts.

## Limits

- Few speakers so far, and most of them are students, so accents and ages are not varied enough yet.
- The prompts are French sentences translated on the spot, not spontaneous speech. People may simplify when they translate.
- There is no agreed spelling for written Dioula, so two correct transcriptions can differ. That makes WER harsh; CER is probably fairer here.
- No evaluation has been run yet. This repo is the data side only.

## Stack

Plain JavaScript (no framework), a Vercel serverless function (`api/collecte.js`), and a Neon PostgreSQL database.

## Run your own copy

1. Apply `schema.sql`, then `phrase-collection.sql`, to a PostgreSQL database. Load `phrases-quotidien.json` into `public.dioula_phrases` with `active = true`.
2. Set three secrets: `DATABASE_URL`, `DIOULA_ADMIN_HASH` (SHA-256 hex of the admin password) and `DIOULA_SESSION_KEY` (a random key).
3. `npm ci && npm run build`, then deploy on Vercel.

## Credits

The first sentence list (`phrases-seed.json`) came from [FLORES-200](https://github.com/facebookresearch/flores/tree/main/flores200) by Meta AI / NLLB Team (2022), under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The 90 everyday sentences now used are my own.
