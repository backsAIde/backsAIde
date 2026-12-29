<h1 align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/bilder/schriftzug-dunkel.svg"><img src="docs/bilder/schriftzug-hell.svg" alt="backsAIde" width="560"></picture></h1>

[Deutsch](README.md) · [English](README.en.md) · **Français** · [Español](README.es.md)

L'application et les manuels sont disponibles en allemand et en anglais.

Ton Second Brain privé, auto-hébergé : ton propre serveur de notes avec toutes tes notes au même endroit, chiffrées sur ton propre appareil, synchronisées avec
le navigateur, l'application mobile et les assistants IA. Logiciel libre sous licence AGPL-3.0-or-later.

## Nouveau dans cette version

<details open>
<summary><b>9.2.1</b> (29.12.2026) : page de connexion après un redémarrage</summary>

- **Corrigé :** depuis la 9.2.0, un serveur redémarré affichait l’erreur 500 au lieu de la page de connexion et ne
  pouvait plus être déverrouillé dans le navigateur. Mettez-le à jour avant le prochain redémarrage.
- **Agent de l’ordinateur (Windows) :** nouvel installateur, car un antivirus signalait l’ancien à tort. Installez-le
  par-dessus, l’appairage est conservé.
- **Mise à jour depuis la 9.2.0 :** installez par-dessus le serveur existant, les notes restent inchangées. Connectez-vous
  ensuite une fois en tant qu’administrateur. Détails dans `docs/versionen/9.2.1.md` et `CHANGELOG.md` (en allemand).

</details>

<details>
<summary><b>9.2.0</b> (19.12.2026) : inviter par lien, vidéos d'aide, stockage par coffre</summary>

- **Inviter par lien :** Administration › Invitations crée un lien (valable une fois, 1 à 7 jours). La personne saisit
  seulement son nom et reçoit un compte, un code QR pour l'app et un code d'appairage pour le navigateur. Du lien, seule
  une valeur de contrôle est enregistrée. Sur demande, le nouveau coffre reçoit quatre notes d'exemple.
- **Vidéos d'aide :** « Premiers pas » montre les étapes restantes avec de courtes vidéos. Chaque onglet a une place
  pour une vidéo ; un admin téléverse les siennes sous Administration › Vidéos d'aide, sans nouvelle compilation. Elles
  ne font pas partie de la sauvegarde. Désactivable comme module.
- **Stockage par coffre :** Administration › Stockage affiche l'espace utilisé ; une limite des pièces jointes par
  coffre est possible, aucune par défaut.
- **E-mail dans le menu**, activé dans le navigateur d'un seul bouton ; l'app explique la configuration sur le PC.
- **App mobile :** « Se connecter sur le PC » obtient un code d'appairage unique pour le navigateur ; l'app connaît
  l'adresse du serveur d'où elle a été téléchargée ; l'appairage avec double authentification fonctionne aussi sur des
  serveurs accessibles depuis internet.
- **Nouveaux serveurs :** tous les modules activés (commandes et vrai agent restent désactivés) ; au choix un e-mail à
  l'admin lors d'une nouvelle candidature. Code de l'authentificateur pour lancer un agent une seule fois par connexion
  du navigateur (30 minutes au plus).
- **Corrigé :** messages d'appairage plus clairs, avertissement en cas d'accès par adresse IP, `pair` en root dans
  Docker, installateur Linux avec le port 80 occupé, agent Windows avec une clé refusée.
- **Mise à jour depuis 9.1.3 :** installer le serveur par-dessus, les notes restent inchangées. L'exploitant confirme
  une fois la notice de confidentialité modifiée. Passer l'app Android et l'agent Windows en 9.2.0. Les manuels de
  9.1.2 restent valables. Détails dans `docs/versionen/9.2.0.md` et `CHANGELOG.md` (en allemand).

</details>

<details>
<summary><b>9.1.3</b> (14.12.2026) : voix de lecture au choix, logotype</summary>

- **Voix de lecture au choix :** Réglages › Général › Voix de lecture, avec un extrait à écouter. « Automatique »
  prend la voix réglée dans la synthèse vocale de ton appareil.
- **App mobile :** elle lit avec la synthèse vocale réglée sur le téléphone. Des voix libres comme Piper via VoxSherpa
  (Play Store) ou SherpaTTS (F-Droid) fonctionnent donc aussi, sans Internet.
- **Voix en ligne** avec un interrupteur, désactivé par défaut. S'il est activé, le texte lu part chez le fournisseur
  de la voix (le plus souvent Google) ; voir `DATENSCHUTZ.md`.
- **Logotype :** les pages de connexion et de configuration affichent « AI » en pleine taille avec son dégradé ; sur
  ordinateur, la tête s'affiche en grand au-dessus. Le bouton « Notes » montre un carnet.
- **Mise à jour depuis 9.1.2 :** installer le serveur par-dessus, les notes restent inchangées. Passer l'app Android
  et l'agent Windows en 9.1.3. Les manuels de 9.1.2 restent valables. Détails dans `docs/versionen/9.1.3.md` (en
  allemand).

</details>

<details>
<summary><b>9.1.2</b> (10.12.2026) : agent Windows avec un installateur classique</summary>

- **Pourquoi cette refonte :** l'agent pour Windows a été refait **uniquement à cause des nombreux messages d'erreur
  et fausses alertes des antivirus**. Ils prenaient à tort l'ancien installateur (un script qui lance PowerShell) pour
  un logiciel malveillant et supprimaient des parties de l'agent. Les fonctions restent les mêmes.
- **Nouveau :** un installateur classique `backsAIde-Rechner-9.1.2-Setup.exe`. Il installe pour ton seul utilisateur,
  sans droits d'administrateur, avec une entrée dans Applications et le menu Démarrer. Désinstallation dans Paramètres
  Windows › Applications. Le programme n'est pas encore signé numériquement ; Windows peut avertir au premier lancement
  (« Informations complémentaires », « Exécuter quand même »).
- **Après un redémarrage du serveur**, l'agent indique clairement que le serveur est verrouillé (bulle sur l'icône) au
  lieu de « injoignable ». Après ta connexion, il se reconnecte tout seul.
- **Corrigé :** dans certaines langues du téléphone, l'application ne retrouvait pas les modifications faites hors
  ligne.
- **Mise à jour depuis 9.1.1 :** installer le serveur par-dessus, les notes restent inchangées. Agent : lancer le
  nouvel installateur, il retire l'ancienne version, l'appairage reste. Nouveaux manuels. Détails dans
  `docs/versionen/9.1.2.md` (en allemand).

</details>

<details>
<summary><b>9.1.1</b> (09.12.2026) : mise à jour de sécurité, à installer</summary>

- **Corrigé : bloquer le serveur avec une note piégée (ReDoS).** Des lignes très longues, construites exprès,
  pouvaient bloquer le serveur pour tout le monde, même après chaque redémarrage. 34 motifs dans le serveur, les
  requêtes et l'import tournent désormais en temps linéaire, 14 dans le navigateur et les extensions aussi. Trouvé lors
  d'une revue de code externe.
- **Renforcement :** les chemins WebSocket sont vérifiés comme les requêtes normales, la protection du courriel
  reconnaît les adresses NAT64, les installeurs Linux et Mac vérifient Node.js avec une somme fixe et ne téléchargent
  qu'en HTTPS.
- **Corrigé :** la page de connexion qui se rechargeait en boucle après l'expiration d'une session, les échecs
  d'enregistrement des notes partagées sont réessayés, nouveau certificat après un changement de domaine, tri avec
  trémas.
- **Mise à jour depuis 9.1.0 :** installer le serveur par-dessus, les notes restent inchangées. Passer l'app Android
  en 9.1.1. Détails dans `docs/versionen/9.1.1.md` (en allemand).

</details>

<details>
<summary><b>9.1.0</b> (09.12.2026) : texte depuis une photo, serveur d'essai sur invitation, saisie du cockpit comme dans Claude</summary>

- **Texte depuis une photo** (fonctionne avec Claude Code, désactivé par défaut) : prendre une photo ou choisir une
  image ; Claude Code sur ton propre ordinateur lit l'écriture manuscrite et imprimée et propose une note avec des
  dates, créée seulement après ta confirmation. Claude ne lit que cette photo ; le serveur retire d'abord les données
  de localisation. Nécessite l'agent Rechner 9.1.0.
- **Serveur d'essai** (désactivé par défaut) : d'autres personnes essaient backsAIde sur ton serveur grâce à un lien
  d'invitation personnel. Les comptes d'essai expirent, le coffre est réinitialisé après inactivité ; mail, Claude,
  cockpit, extensions et administration sont bloqués pour eux.
- **Cockpit des agents sur le téléphone :** saisie comme dans Claude ; « + » joint des images et des fichiers (PDF,
  Word, Excel, PowerPoint, texte, 10 Mo maximum chacun), un bouton rond envoie et arrête.
- **Interface :** logotype en haut, des lignes colorées montrent la synchronisation avec le serveur, logo fin sur les
  écrans d'accueil, de connexion et de verrouillage. Le graphe n'affiche les titres que sur demande. Les bandeaux déjà
  vus ne reviennent que s'ils changent. Les boutons ont partout de l'espace.
- **Navigateur :** la touche retour revient pas à pas comme sur le téléphone. De nouvelles notes peuvent être créées
  hors ligne (gardées seulement dans la page ouverte jusqu'au retour de la connexion). **Android :** prévient une fois,
  discrètement, quand l'agent Rechner est absent depuis un moment.
- **Installateurs Linux et Mac derrière ton propre serveur web :** message clair pour un certificat auto-signé, plus de
  commande certbot pour une simple adresse IP.
- **Mise à jour depuis 9.0.0 :** installer le serveur par-dessus, les notes restent inchangées. Les administrateurs
  confirment une fois l'avis de confidentialité complété. Passer l'agent Rechner et l'app Android en 9.1.0. Les manuels
  de 9.0.0 restent valables. Détails dans `docs/versionen/9.1.0.md` (en allemand).

</details>

<details>
<summary><b>9.0.0</b> (08.12.2026) : nouveau design, cockpit des agents sur le téléphone, une recherche pour tout</summary>

Première publication depuis 8.5.1, contient aussi 8.6.0, 8.7.0 et 8.8.0 (construites seulement en interne).

- **Nouveau design « papier et violet » :** papier chaud, violet seulement là où tu peux agir, clair et sombre lisibles
  selon WCAG AA. Polices servies par ton propre serveur, aucune requête vers Google. Un en-tête sur chaque page, un
  seul bandeau visible au plus (les autres derrière la cloche), l'administration montre d'abord les problèmes, les
  administrateurs peuvent redémarrer le serveur.
- **Cockpit des agents dans l'app Android :** confirmer les sessions Claude sur ton propre PC avec l'empreinte, le
  visage ou le code PIN au lieu du code. Le terminal remplit l'écran, ligne de saisie propre, retour en arrière par
  balayage. Si un PC ne répond pas, la session démarre sur le suivant.
- **Une recherche pour tout :** trouve aussi les fonctions et les réglages. **L'appairage** utilise toujours l'adresse
  publique. **Évaluer** mène aux GitHub Discussions ; backsAIde n'envoie rien.
- **App Android :** clair et sombre comme le téléphone, verrouillage plus calme ; rouvre le serveur après un
  redémarrage. Les modifications hors ligne partent plus tard ; plus de plantage au démarrage sous Android 15.
- **Sécurité :** les chemins avec des segments point ou vides sont refusés (ancien depuis 6.3). Agent Rechner : un
  seul interrupteur pour les commandes (PowerShell et Bash ensemble), verrouillé par défaut.
- **Mise à jour depuis 8.5.1 :** installer le serveur par-dessus, les notes restent inchangées. Passer l'agent Rechner
  et l'app Android en 9.0.0, puis vérifier l'interrupteur des commandes dans l'icône de l'agent. **Avec Docker :**
  ajouter la ligne `- KILL` sous `cap_add` dans ton propre `compose.yaml`. Nouveaux manuels. Détails dans
  `docs/versionen/8.6.0.md` à `9.0.0.md` (en allemand).

</details>

<details>
<summary><b>8.5.1</b> (30.11.2026) : l'agent Rechner se connecte de nouveau</summary>

- **Agent Rechner :** la version 8.5.0 ne se connectait plus au serveur et redémarrait sans cesse. Corrigé, merci
  d'installer l'agent Rechner 8.5.1.
- **Serveurs plus anciens :** l'app et l'agent Rechner se connectent de nouveau aux serveurs antérieurs à 8.5.0.
- Revue de sécurité : `rechner status` n'envoie la clé qu'après confirmation de l'identité du serveur.
  Détails dans `docs/versionen/8.5.1.md` (en allemand).

</details>

<details>
<summary><b>8.5.0</b> (30.11.2026) : identité du serveur, pièces jointes, réveil depuis la veille</summary>

- **Identité du serveur :** avant tout envoi, l'app et l'agent Rechner vérifient que c'est bien ton serveur qui répond.
  Si un autre répond à ton adresse (par exemple sur un Wi-Fi étranger), rien ne part. Claude reçoit un mot de contrôle.
  Le serveur surveille aussi les journaux publics de certificats pour son adresse.
- **E-mail avec pièces jointes :** depuis l'appareil ou les notes, conservées au transfert. Au-delà de 14 Mo, envoi en
  plusieurs mails ; un seul fichier plus grand part comme lien de téléchargement après confirmation (7 jours, révocable).
- **Réveil :** l'agent Rechner et l'app réveillent un serveur endormi sur le réseau domestique et préviennent s'il est
  éteint ; en déplacement, un poste de réveil ou le routeur aide.
- **Cockpit des agents :** une session sur le PC survit à une coupure de connexion jusqu'à 10 minutes.
- Contient tous les changements de 8.4.0 à 8.4.2. Merci d'installer l'agent Rechner 8.5.0. Nouveaux manuels.
  Détails dans `docs/versionen/8.5.0.md` (en allemand).

</details>

<details>
<summary><b>8.4.2</b> (29.11.2026) : le Rechner-Agent se reconnecte après un redémarrage du serveur, message exact</summary>

- Le Rechner-Agent reste actif quand le serveur redémarre (par exemple pour une mise à jour) et se reconnecte. Jusqu'ici
  il pouvait s'arrêter sans prévenir.
- Si le Rechner-Agent n'est pas connecté et que Claude n'est pas installé sur le serveur, le cockpit le dit exactement,
  avec la marche à suivre (avant : un message erroné sur les notes).
- Merci d'installer le Rechner-Agent 8.4.2. Détails dans `docs/versionen/8.4.2.md`.

</details>

<details>
<summary><b>8.4.1</b> (29.11.2026) : corrections après le premier test réel</summary>

- Le navigateur ne vous déconnecte qu'après 10 minutes sans saisie (avant : 5).
- Les propositions de départ de la configuration sont des cartes et non plus des ovales ; le texte ne touche plus le bord.
- Rechner-Agent : l'appairage avec une empreinte fonctionne aussi avec un certificat Let's Encrypt.
- Un message clair quand le code de l'application d'authentification est refusé.

- Détails dans `docs/versionen/8.4.1.md`.

</details>

<details>
<summary><b>8.4.0</b> (29.11.2026) : cockpit des agents : un avis au lieu d’erreurs, limite de sessions</summary>



- Sur les serveurs sans dossier d'agents, le cockpit affiche une remarque au lieu d'erreurs ; les démarrages
  simultanés respectent la limite de sessions.
- Pi et Linux : lancer une fois `sudo backsaide-systemteile`. Le chat sur le PC demande le Rechner-Agent 8.4.0.
- Notes de confidentialité et de licences complétées (détails dans `docs/versionen/8.4.0.md`).

</details>

<details>
<summary><b>8.3.1</b> (28.11.2026) : mise à jour depuis l'interface réparée sur Pi et Linux</summary>

- Sur le Raspberry Pi et sous Linux, « Installer maintenant » s'arrêtait jusqu'ici sans message : les réglages de protection du service empêchaient la copie de l'ancien programme. Désormais, les mises à jour y sont vraiment installées.
- Si le durcissement interdit un appel système, le serveur signale une erreur au lieu de s'arrêter sans message.
- Les serveurs en 8.2.x ou 8.3.0 sur Pi ou Linux ont besoin une fois d'un petit réglage supplémentaire (commandes dans `docs/versionen/8.3.1.md`) ou de l'installateur.
- Code à deux facteurs : le curseur est dans le champ du code dès qu'il est demandé, même après un code erroné.

</details>

<details>
<summary><b>8.3.0</b> (28.11.2026) : réseau domestique pour le cockpit, mise à jour automatique, signal de vie, « Was ist neu »</summary>

- Redémarrage sans blocage : le serveur s'arrête désormais en quelques secondes, même si un navigateur ou l'application
  est connecté (jusqu'ici jusqu'à 90 secondes).
- Nouveau : « Was ist neu » (What's new). Après chaque mise à jour, chaque personne voit une fois ce qui a changé,
  indiqué comme mise à jour de sécurité ou nouvelles fonctions. Plus tard sous Menü › Über (Menu › About).
- Nouveau, facultatif et désactivé par défaut : mise à jour automatique. Seul le propriétaire l'active
  (Einstellungen › Update, Settings › Update). Seules sont installées les mises à jour signées publiées depuis au moins
  48 heures, la nuit entre 3 et 5 heures, après une sauvegarde récente et seulement sans session de cockpit en cours.
- Nouveau, facultatif et désactivé par défaut : signal de vie et alarme vers un service de surveillance (Healthchecks
  ou Uptime Kuma, aussi auto-hébergé). Si le serveur tombe en panne ou si les échecs de connexion se multiplient, le
  propriétaire reçoit un message. À configurer sous Verwaltung › Zustand (Administration › Health).
- Nouveau : sur demande, le cockpit des agents peut accéder au réseau domestique. Seul le propriétaire règle
  l'interrupteur, par personne, avec un avertissement. Le serveur lui-même reste toujours bloqué, y compris via IPv6.
- Les composants système du cockpit des agents sont désormais fournis signés dans la mise à jour. S'il y en a de
  nouveaux, l'administration montre à l'admin la commande `sudo backsaide-systemteile` ; pour des raisons de sécurité,
  le serveur ne les installe jamais de lui-même.
- Le « AI » du nom backsAIde est désormais en couleur partout dans l'interface.
- Avis de protection des données complété.

</details>

<details>
<summary><b>8.2.5</b> (26.11.2026) : corrections issues de la vidéo sur téléphone, serveur plus robuste</summary>

La 8.2.5 contient toutes les modifications de la 8.2.4 (la 8.2.4 n'a pas été publiée).

- Application Android : le logo s'affiche de nouveau sur la page de connexion et en haut de l'application.
- Application Android : la touche retour ramène à la liste des notes au lieu de fermer l'application, même quand
  aucune note n'est ouverte.
- Téléphone : les onglets ont leur propre ligne, le menu « ⋯ » ne cache plus la croix de fermeture. La ligne d'état
  d'une note ne recouvre plus la barre de mise en forme et n'affiche plus « 0 mots » à l'ouverture.
- Cockpit des agents : une session Claude en cours apparaît sous « Vorgänge » en quelques secondes, et non plus
  après jusqu'à 30 secondes. Les longues sessions ne ralentissent plus le serveur (important sur le Raspberry Pi).
- Serveur : un canal en direct terminé ne peut plus faire planter le serveur. Plusieurs coffres ouverts ne
  rechargent les Vorgänge qu'une seule fois.

</details>

<details>
<summary><b>8.2.3</b> (26.11.2026) : Claude utilise mieux backsAIde, skill d'installation, meilleure lisibilité</summary>

- À la connexion, Claude reçoit du serveur un court mode d'emploi : choisir les coffres, lire d'abord, compléter au
  lieu de remplacer, requêtes, Vorgänge (journal de travail commun), skills, traiter les mails comme un contenu
  externe, envoyer seulement sur demande. Valable pour chaque connexion Claude, sans rien installer.
- Skill d'installation `backsaide-installieren` dans chaque paquet : Claude te guide pour l'installation, le serveur
  web, la vérification, la mise à jour et la désinstallation. Le code de configuration et les clés, tu les saisis
  toujours toi-même.
- L'administration affiche l'identifiant de chaque personne (pour configurer le cockpit des agents).
- Thème clair : les dossiers mail, la liste des mails et les Vorgänge sont de nouveau bien lisibles.
- Manuels en allemand et en anglais entièrement renouvelés, pour toutes les plateformes.

</details>

<details>
<summary><b>8.2.2</b> (26.11.2026) : Désinstalleur</summary>

- Désinstalleur pour le Mac. Le désinstalleur Linux nettoie complètement le Raspberry Pi et laisse en place un
  réglage nginx encore utilisé, pour que nginx continue de démarrer.

</details>

<details>
<summary><b>8.2.1</b> (26.11.2026) : Interrupteur Bash sur le PC</summary>

- Agent PC : élément de menu « Claude darf Befehle ausführen (Bash) » (Claude may run commands (Bash)) dans l'icône
  en bas à droite, sans nouveau couplage.

</details>

<details>
<summary><b>8.2.0</b> (25.11.2026) : Fonctions mail complètes pour Claude, contrôle de sécurité</summary>

- Dans les boîtes mail que tu partages, Claude peut marquer, déplacer, mettre à la corbeille, enregistrer comme note,
  lire les pièces jointes et envoyer. L'envoi attend ton clic, sauf si tu l'autorises expressément pour une boîte mail.
- Renommer et déplacer des dossiers entiers ; renouveler la clé principale.
- Contrôle de sécurité complet avec contre-vérification indépendante : nouveau code 2FA pour les nouvelles clés
  Claude et les couplages, protection contre les sites tiers, nouvelles clés utilisateur lors du blocage d'un
  appareil, secret de proxy contre les fausses adresses d'expéditeur, verrouillage réseau plus strict pour le cockpit
  des agents.

</details>

<details>
<summary><b>8.1</b> (25.11.2026) : Module e-mail</summary>

- Lire, répondre, transférer et enregistrer comme note tes propres boîtes mail (par exemple AOL, GMX, mail.de).

</details>

<details>
<summary><b>8.0</b> (25.11.2026) : Noyau et modules</summary>

- 14 modules à activer et désactiver (l'admin les autorise, chaque personne choisit pour elle-même), suggestions de
  démarrage après la configuration, d'autres serveurs MCP pour Claude dans le cockpit des agents.

</details>

Toutes les versions : [`CHANGELOG.md`](CHANGELOG.md), détails de chaque version dans
[`docs/versionen/`](docs/versionen/).

## Qu'est-ce que backsAIde ?

backsAIde est un serveur auto-hébergé pour des notes au format Markdown. Il fonctionne sur un Raspberry Pi, un serveur
Linux, un NAS, un Mac ou un ordinateur Windows. Tu ouvres tes notes dans le navigateur ou dans l'application Android ;
plusieurs personnes peuvent écrire en même temps dans la même note. L'utilisation s'inspire de logiciels de notes
connus ; le code est entièrement un code propre.

**Aucune télémétrie :** le programme n'envoie de lui-même aucune donnée au titulaire des droits ni à des tiers. Tes
notes restent sur ton serveur.

## Fonctions (état 8.5)

- **Plusieurs utilisateurs et coffres :** admins et membres, coffres personnels et partagés, rôles (propriétaire,
  éditeur, lecteur) et exceptions par dossier ou par note. Chaque coffre a sa propre clé ; les notes sont stockées
  chiffrées sur le disque.
- **Connexion sans mot de passe :** clé d'accès (passkey) par appareil, connexion à deux facteurs, clés de secours,
  couplage de nouveaux appareils par code ou code QR.
- **Éditeur :** aperçu en direct, vue source et vue lecture, liens wiki, intégrations, callouts, tâches, tableaux,
  propriétés, formules (KaTeX), diagrammes (Mermaid), affichage PDF.
- **Collaboration en temps réel :** écriture simultanée sans copies de conflit (Yjs), affichage de présence, versions
  et corbeille.
- **Espace de travail :** onglets et groupes d'onglets, graphe, rétroliens, plan, signets, calendrier, tableau
  d'affichage (JSON Canvas), vues de base de données (`.base`), recherche avec opérateurs, modèles et notes
  quotidiennes.
- **Modules :** noyau plus 14 modules à activer et désactiver, par exemple e-mail, cockpit des agents, agent PC,
  skills, extensions. Désactiver ne supprime jamais de données.
- **E-mail :** lire et répondre à tes propres boîtes mail, envoyer des pièces jointes (gros fichiers en lien de téléchargement), enregistrer comme note ; Claude seulement dans les boîtes
  mail que tu partages.
- **Connexion IA (MCP) :** avec ton autorisation, Claude ou un autre assistant lit et écrit des notes, utilise
  requêtes, tâches, skills et Vorgänge (journal de travail commun). Droits par coffre et par dossier. Ce que
  l'assistant lit est transmis à son fournisseur.
- **Cockpit des agents :** Claude Code dans le navigateur et sur le téléphone, chaque personne dans son propre espace
  isolé (Linux et Raspberry Pi). Accès au réseau domestique sur demande, activé seulement par le propriétaire, par
  personne.
- **Agent PC :** Claude travaille sur ton propre PC Windows et se signale à backsAIde ; des commandes seulement si tu
  les autorises sur le PC.
- **Import et export :** import depuis Obsidian, Evernote, Notion, Joplin, Google Keep et d'autres programmes. Export
  en ZIP Markdown, Word et Excel, déménagement d'un coffre entier.
- **Application Android :** même interface que dans le navigateur, copie hors ligne avec synchronisation ultérieure.
- **Identité du serveur :** l'app et l'agent Rechner vérifient avant chaque envoi qu'ils parlent à ton serveur ; mot
  de contrôle pour Claude ; alerte en cas de certificat étranger pour ton adresse.
- **Réveil :** l'agent Rechner et l'app réveillent les serveurs endormis (PC, Mac, NAS) sur le réseau domestique, un
  poste de réveil en déplacement.
- **Exploitation :** HTTPS avec Let's Encrypt ou certificat de réseau domestique, sauvegarde quotidienne,
  restauration dans le navigateur, mises à jour signées, désinstalleurs pour toutes les plateformes, « Was ist neu »
  après chaque mise à jour. Facultatif et désactivé par défaut : mise à jour automatique ainsi que signal de vie et
  alarme vers un service de surveillance.

## Installation

Paquets prêts à l'emploi : [Releases](https://github.com/backsAIde/backsAIde/releases). Chaque paquet contient un
manuel en PDF et le skill `backsaide-installieren`, avec lequel Claude te guide pendant l'installation.

| Plateforme | Dossier | Remarque |
| --- | --- | --- |
| Raspberry Pi 4 (configuré depuis le PC Windows) | `installer/windows`, `installer/pi` | écrit la carte mémoire et configure le Pi |
| Linux (Debian, Ubuntu ; x64 et arm64) | `installer/linux` | aussi pour les serveurs cloud |
| NAS avec Docker | `installer/nas` | guide `ANLEITUNG-NAS.md`, en anglais `NAS-GUIDE-EN.md` |
| Mac | `installer/mac` | macOS 12 ou plus récent, **entièrement non testé** |
| Windows comme serveur | `installer/windows-server` | |

> **Remarque sur le Mac :** la version Mac n’a jamais été testée. Elle n’a jamais été installée ni utilisée sur un vrai Mac. Utilise-la seulement pour essayer et signale les problèmes dans les issues.

Facultatif et désactivé par défaut : mise à jour automatique (seulement des versions signées, 48 heures d'attente, la
nuit) et signal de vie vers un service de surveillance (Healthchecks ou Uptime Kuma). Seul le propriétaire du serveur
active l'un ou l'autre ; le titulaire des droits ne reçoit aucune donnée à cette occasion.

Depuis le code source (Node.js 22.13 ou plus récent) :

```
npm ci
npm run check         # build UI, type check, lint, tests
npm start             # start a development server
npm run build:server  # build the server bundle into dist/
```

Documentation pour les développeurs : `docs/ENTWICKLUNG.md`.

## À découvrir aussi : tokenspAIre

[tokenspAIre](https://github.com/backsAIde/tokenspAIre) est un outil gratuit et indépendant pour Claude Code (licence MIT). Il mesure la charge de base fixe de tokens que relit chaque étape, la réduit sans rien supprimer et compare la consommation avant et après. Chaque modification peut être annulée. Il fonctionne aussi sans backsAIde.

## Licence

Copyright (C) 2026 Timo Kaepplinger.

backsAIde est un logiciel libre : tu peux l'utiliser, le partager et le modifier selon les termes de la GNU Affero
General Public License, version 3 ou (à ton choix) toute version ultérieure, à titre privé comme professionnel et
sans frais. Texte de la licence : `LICENSE.txt`, mention de droit d'auteur : `NOTICE`, licences des composants tiers :
`LIZENZEN.md`. Quiconque propose une version modifiée sur un réseau doit en proposer le code source aux utilisateurs
(AGPL section 13). Quiconque modifie backsAIde règle pour cela `SOURCE_URL` dans `packages/core/src/index.ts` sur son
propre dépôt ; c'est là que pointent les liens vers le code source dans l'application et sur la page `/download`.

Timo Kaepplinger utilise le nom backsAIde pour le projet original. Merci de diffuser les versions modifiées sous un
autre nom ; cela ne limite pas les droits accordés par l'AGPL.

Obsidian, Evernote, Notion, Joplin, Google Keep, Logseq, Claude, Anthropic, Raspberry Pi, GitHub, Healthchecks, Uptime
Kuma et les autres noms cités ici sont des marques de leurs titulaires. Ils ne sont cités qu'à titre descriptif (par exemple comme source d'import) ;
backsAIde n'a aucun lien avec eux.



**Aucune garantie :** backsAIde est fourni gratuitement et sans garantie, dans la mesure permise par la loi (AGPL
sections 15 et 16). La responsabilité légale pour faute intentionnelle et négligence grave, pour les atteintes à la
vie, au corps ou à la santé et selon la loi allemande sur la responsabilité du fait des produits
(Produkthaftungsgesetz) reste inchangée.

**Aucune promesse de support :** il n'y a pas de support garanti. Les mises à jour paraissent de façon volontaire,
sans engagement. Cela vaut aussi pour la mise à jour automatique : c'est une commodité, et non une promesse que des
mises à jour paraîtront ou seront exemptes d'erreurs.

## Participer et sécurité

- Contributions : `CONTRIBUTING.md` (Developer Certificate of Origin, règle de la salle blanche).
- Merci de signaler les failles de sécurité de façon confidentielle : `SECURITY.md`.
- Protection des données du logiciel : `DATENSCHUTZ.md`. Mentions légales : `IMPRESSUM.md`.
- Tu utilises backsAIde dans une association ou une entreprise ? Dis-le-nous volontiers à info@backsAIde.de.
  Facultatif, rien n'est signalé automatiquement.

Les anciennes versions jusqu'à 6.x sont conservées en lecture seule dans l'archive ; seule la version 8.x est encore
développée.
