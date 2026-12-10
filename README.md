# Corpus dioula

Prototype de collecte audio et de transcription humaine pour préparer un jeu d’évaluation de la reconnaissance vocale en dioula.

## Collecter en ligne

- [Formulaire de collecte](https://corpus-dioula-noe.vercel.app/). Une courte page présente le projet à la première visite. Le volontaire choisit une phrase du quotidien en français parmi trois niveaux, chacun organisé par rubrique, la traduit à voix haute en dioula puis envoie son enregistrement. Il peut écrire en dioula ce qu’il a dit. Les phrases à enregistrer sont affichées en premier. Une fois l’extrait reçu, la phrase est barrée et placée en bas pour tous les visiteurs.
- [Gestion du corpus](https://corpus-dioula-noe.vercel.app/gestion). Après connexion, les extraits dont la transcription de référence est vide apparaissent en premier. Tu peux écouter, transcrire, valider, supprimer et exporter les paires audio-texte vérifiées.
- [Démo pour le CV](https://corpus-dioula-noe.vercel.app/?demo). Chaque visiteur peut essayer le même parcours avec son micro. Les essais de la démo restent dans son navigateur.

Les contributions en ligne sont conservées dans le projet Neon `corpus-dioula`, sur sa branche `main`. La branche `test-collecte` permet de vérifier les évolutions du schéma. Le serveur Vercel utilise un rôle SQL limité à la lecture du catalogue et à la gestion des enregistrements de cette collecte.

Chaque extrait reste lié à la phrase française choisie. Si le volontaire écrit ce qu’il a dit en dioula, sa proposition reste disponible pour la relecture. Écoute l’audio, saisis ou corrige le texte effectivement prononcé et valide la transcription. Si tu retires un extrait associé à une phrase active, elle redevient disponible.

Le catalogue public contient 90 phrases originales réparties en trois niveaux et six rubriques dans `phrases-quotidien.json`. Le fichier `phrases-seed.json` conserve le premier catalogue, issu de [FLORES-200](https://github.com/facebookresearch/flores/tree/main/flores200) par Meta AI / NLLB Team (2022), sous licence [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

## Déployer

1. Applique `schema.sql`, puis `phrase-collection.sql` à la base Neon. Importe `id`, `fr`, `category` et `difficulty` de `phrases-quotidien.json` vers `id`, `prompt_fr`, `category` et `difficulty` de `public.dioula_phrases`, avec `active = true`. Pour retirer une phrase du catalogue public, passe son champ `active` à `false` en conservant son identifiant et ses enregistrements.
2. Renseigne les variables secrètes `DATABASE_URL`, `DIOULA_ADMIN_HASH` (hachage SHA-256 hexadécimal du mot de passe de gestion) et `DIOULA_SESSION_KEY` (clé aléatoire de session) dans Vercel.
3. Lance `npm ci` puis `npm run build` pour vérifier la compilation. Vercel sert les fichiers de `public-site/` et la fonction `api/collecte.js`.

Les exports de gestion contiennent les fichiers audio d’origine et le manifeste CSV des extraits vérifiés.

## Préparer une évaluation

Pour un premier essai, vérifie plusieurs voix et thèmes et consigne le nombre de locuteurs et de paires vérifiées. Conserve des codes distincts entre les groupes d’entraînement et d’évaluation si tu utilises ces données pour les deux. Les transcriptions humaines servent de référence pour comparer les sorties d’un système de reconnaissance.
