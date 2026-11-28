# Architecture de HydroPilot

## Vue d'ensemble

HydroPilot est une application locale composée de deux processus :

```text
Navigateur
   │
   ▼
Next.js (3000) ── proxy /backend-api ──▶ FastAPI (8000)
                                           │
                                           ├─ fichiers DBF EPEOR
                                           ├─ cache local backend/cache/
                                           └─ SQLite backend/users.db
```

Le frontend sert l'interface et les exports. Le backend charge les données DBF,
construit les index métier, expose l'API et gère l'authentification.

## Organisation des dossiers

- `src/app/` : route principale App Router, composants d'interface, styles et hooks.
- `src/app/lib/` et `src/lib/` : accès API, internationalisation et utilitaires partagés.
- `backend/main.py` : point d'entrée FastAPI et implémentation actuelle des routes métier.
- `backend/security.py` : validation des identifiants, mots de passe et mises à jour utilisateurs.
- `backend/payer_classification.py` : classification des historiques de paiement.
- `backend/tests/` : tests unitaires et d'intégration légère du backend.
- `e2e/` : scénarios Playwright exécutés contre le frontend.
- `scripts/` : scripts d'entretien et de diagnostic locaux.
- `public/` : logos et ressources statiques.
- `backend/cache/`, `backend/users.db` et `backend/epeor_config.json` : données générées localement, ignorées par Git.

## Flux de configuration

1. `EPEOR_DATA_DIR`, lorsqu'il pointe vers un dossier contenant `ABONNE.DBF`, est prioritaire.
2. Sinon, le backend lit `backend/epeor_config.json`.
3. Le frontend utilise `BACKEND_URL` pour son rewrite serveur vers FastAPI.
4. Le navigateur utilise le proxy same-origin `/backend-api` par défaut.

Les secrets et fichiers `.env*` restent locaux. Les variables `NEXT_PUBLIC_*` ne
doivent jamais contenir de secret, car elles sont exposées au navigateur.

## Points de maintenance

`backend/main.py` concentre encore la majorité du domaine métier. Les nouveaux
changements devraient être isolés dans un module dédié dès qu'une fonctionnalité
possède sa propre logique ou ses propres tests. Le découpage recommandé est :

```text
backend/
  api/             routes et schémas HTTP
  domain/          calculs métier purs
  infrastructure/  chargement DBF, cache et SQLite
```

Cette migration doit se faire progressivement, route par route, en conservant les
tests existants comme filet de sécurité.

## Vérifications locales

Depuis `epeor-analytics/` :

```powershell
..\.venv\Scripts\python.exe -m pytest backend/tests -q
npm run lint
npx tsc --noEmit
npm run build
```

Les tests E2E nécessitent Chromium installé pour Playwright et un backend
accessible si le scénario utilise des données réelles.
