<p align="center">
  <img src="icons/logo-wordmark.svg" alt="CleanWeb AdBlocker" width="280" />
</p>

# CleanWeb AdBlocker v2.0.0

Extension navigateur Manifest V3 légère, rapide et 100 % locale pour bloquer les publicités, traceurs, pop-ups et annonces YouTube — avec un logo vectoriel propre, un popup repensé et une page de paramètres complète.

## Nouveautés de la version 2.0.0

- **Identité visuelle & logo vectoriel** :
  - Nouveau logo vectoriel géométrisé (`icons/logo.svg`, `icons/logo-paused.svg`, `icons/logo-wordmark.svg`) et déclinaisons PNG nettes (`16`, `32`, `48`, `128 px`) avec changement automatique d'icône selon l'état (actif / en pause).
- **Moteur de filtrage renforcé (173 règles statiques + règles dynamiques)** :
  - 4 listes modulaires indépendantes : **Publicités** (75 règles), **Traceurs** (50 règles), **Pop-ups & crypto-mineurs** (30 règles), **Widgets sociaux** (18 règles).
  - Support complet de la **liste blanche** (règles dynamiques prioritaires `allowAllRequests` + `initiatorDomains`) et des **domaines bloqués personnalisés**.
  - **Correction majeure YouTube** : sauvegarde puis restaure automatiquement l'état du son (`muted`) et la vitesse de lecture (`playbackRate`) dès la fin de l'annonce.
  - **Sélecteur d'élément visuel** (Shadow DOM isolé) directement accessible depuis le popup pour masquer n'importe quel encart sur une page.
- **Interfaces corrigées & modernisées** :
  - **Popup (`360 px`)** : bouton d'alimentation tactile, contrôle par site en un clic, compteurs temps réel (page / aujourd'hui / total + données économisées), filtres rapides, mode compact et bascule thème sombre/clair.
  - **Page de paramètres (`options.html`)** : 5 sections dédiées (*Protection*, *Liste blanche*, *Filtres personnalisés*, *Statistiques & Journal*, *Apparence & Préférences*), bilingue **Français / English**, thèmes **Sombre / Clair / Système**, personnalisation du badge, et **export / import JSON**.
- **Fiabilité & migration** :
  - Préserve automatiquement le compteur et l'état des utilisateurs venant de la v1.0.0 lors de la mise à jour, sans jamais réinitialiser les préférences.

## Installation (Chrome, Edge, Brave, Opera)

1. Décompressez l'archive `cleanweb-adblocker-v2.0.0.zip` dans un dossier local permanent.
2. Ouvrez `chrome://extensions/` (ou `edge://extensions/`, `brave://extensions/`).
3. Activez le **Mode développeur** en haut à droite.
4. Cliquez sur **Charger l'extension non empaquetée** et sélectionnez le dossier contenant `manifest.json`.
5. Épinglez l'icône **CleanWeb** dans la barre d'outils pour accéder au popup et aux paramètres.

## Structure du projet

```text
cleanweb-adblocker/
├── manifest.json          # Manifest V3 (4 rulesets, icônes, options_ui)
├── background.js          # Service Worker (DNR statique/dynamique, badges, stats)
├── content.js             # Filtrage cosmétique, YouTube intelligent, sélecteur visuel
├── styles.css             # Règles CSS modulaires (pubs, YouTube, cookies, nuisances)
├── popup.html / .css / .js
├── options.html / .css / .js
├── shared/
│   ├── defaults.js        # Schéma de configuration, validation, formatage
│   ├── i18n.js            # Traductions FR / EN
│   └── tokens.css         # Design system (thèmes sombre & clair)
├── rules/
│   ├── ads.json           # 75 règles publicitaires & endpoints YouTube
│   ├── trackers.json      # 50 règles anti-traceurs
│   ├── popups.json        # 30 règles pop-ups, malvertising & mineurs
│   └── social.json        # 18 règles widgets sociaux traceurs
└── icons/
    ├── logo.svg / logo-paused.svg / logo-wordmark.svg
    └── icon-{16,32,48,128}.png & icon-paused-{16,32,48,128}.png
```
