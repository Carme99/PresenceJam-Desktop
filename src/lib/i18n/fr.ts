/**
 * C6 i18n foundation (docs/scope-3.3.md §C6) — French dictionary.
 * Typed against `Dict`, so every English key must be present.
 */

import type { Dict } from './en';

export const fr: Dict = {
  // ── common ────────────────────────────────────────────────────────
  'common.back': 'Retour',
  'common.backToDashboard': 'Retour au tableau de bord',
  'common.checkNow': 'Vérifier l’état de connexion',
  'common.connected': 'Connecté',
  'common.dismiss': 'Fermer',
  'common.openSignInPage': 'Ouvrez la page de connexion Microsoft :',
  'common.enterCodeWhenAsked': 'Saisissez ce code quand on vous le demande :',
  'common.moreActions': 'Plus d’actions',
  'common.launchAtLogin': 'Lancer à l’ouverture de session',
  'common.loading': 'Chargement…',
  'common.notConnected': 'Non connecté',
  'common.reconnecting': 'Reconnexion…',
  'common.reconnect': 'Reconnecter',
  'common.resetToDefault': 'Rétablir les valeurs par défaut',
  'common.themeToggle': 'Changer de thème',
  'common.retry': 'Réessayer',
  'common.bootFailed': 'Impossible de charger l’état de l’application.',
  'common.waiting': 'En attente…',
  'common.waitingForSignIn': 'En attente de connexion…',
  // Best-effort translation (no native review yet) — see wave/slice-e PR body.
  'common.codeExpiresIn': 'Le code expire dans {time}',
  'common.codeExpired': 'Ce code a expiré — il ne peut plus être utilisé.',
  'common.getNewCode': 'Obtenir un nouveau code',
  'common.yes': 'Oui',
  'common.no': 'Non',
  'common.tagline': 'Spotify → Statut Teams',

  // ── dashboard ─────────────────────────────────────────────────────
  'dashboard.spotifyOff': 'Spotify désactivé',
  'dashboard.teamsOff': 'Teams désactivé',
  'dashboard.syncing': 'Synchronisation',
  'dashboard.logsDetachedTitle':
    'Journaux (détachés — cliquez pour activer)',
  'dashboard.logsTitle': 'Journaux',
  'dashboard.logsDetachedAria':
    'Journaux (détachés dans une fenêtre séparée)',
  'dashboard.openLogsAria': 'Ouvrir les journaux',
  'dashboard.diagnostics': 'Diagnostics',
  'dashboard.openDiagnosticsAria': 'Ouvrir les diagnostics',
  'dashboard.settingsDetachedTitle':
    'Paramètres (détachés — cliquez pour activer)',
  'dashboard.settings': 'Paramètres',
  'dashboard.settingsDetachedAria':
    'Paramètres (détachés dans une fenêtre séparée)',
  'dashboard.openSettingsAria': 'Ouvrir les paramètres',
  'dashboard.about': 'À propos',
  'dashboard.aboutAria': 'À propos de PresenceJam',
  'dashboard.pauseSync': 'Mettre la synchronisation en pause',
  'dashboard.resumeSync': 'Reprendre la synchronisation',
  'dashboard.presenceGated':
    'Statut en pause — vous êtes occupé, en appel ou en présentation',
  'dashboard.setupRequired': 'Configuration requise',
  'dashboard.setupHint':
    'Connectez Spotify et Microsoft Teams pour que vos titres en cours de lecture pilotent votre statut Teams.',
  'dashboard.continueSetup': 'Poursuivre la configuration',
  'dashboard.playing': 'En lecture',
  'dashboard.paused': 'En pause',
  'dashboard.liveStreamAria': 'Flux en direct — position inconnue',
  'dashboard.yourTeamsStatus': 'Votre statut Teams',
  'dashboard.nothingPlaying': 'Aucune lecture',
  'dashboard.nothingPlayingHint':
    'Lancez une lecture sur Spotify et elle apparaîtra dans votre statut Teams.',
  'dashboard.syncCrashed':
    'La synchronisation s’est arrêtée de façon inattendue. Appuyez sur Reprendre (▶) pour la relancer.',
  'dashboard.credentialCheckFailed':
    'Impossible de vérifier vos identifiants. Vérifiez votre connexion et réessayez.',
  'dashboard.syncToggleFailed':
    'Impossible de démarrer/arrêter la synchronisation. Réessayez — si le problème persiste, ouvrez Diagnostics depuis l’en-tête du tableau de bord.',
  'dashboard.statusNotConfigured': 'Non configuré',
  'dashboard.statusNoTrack': 'Aucun titre en lecture',
  'dashboard.live': 'En direct',
  'dashboard.refreshStatus': 'Actualiser le statut',
  'dashboard.refreshing': 'Actualisation…',
  'dashboard.refreshFailed':
    'Impossible d’actualiser le statut. Veuillez réessayer.',
  'dashboard.refreshAria': 'Actualiser le statut Teams maintenant',

  // ── logs ──────────────────────────────────────────────────────────
  'logs.title': 'Journaux',
  'logs.filterAria': 'Filtre de niveau de journal',
  'logs.level.all': 'Tous',
  'logs.level.trace': 'Trace',
  'logs.level.debug': 'Debug',
  'logs.level.info': 'Info',
  'logs.level.warning': 'Avertissement',
  'logs.level.error': 'Erreur',
  'logs.count_one': '{count} entrée',
  'logs.count_other': '{count} entrées',
  // #1154 : `{key}_few` — le français n’a pas de `few` CLDR ; reprend
  // `_other` pour la parité Dict (seul le polonais sélectionne `few`).
  'logs.count_few': '{count} entrées',
  'logs.showingOf': '{shown} sur {total} affichées',
  'logs.jumpToLatest': 'Aller aux plus récents',
  'logs.popOut': 'Détacher',
  'logs.clear': 'Effacer',
  'logs.openFolder': 'Ouvrir le dossier',
  'logs.empty': 'Aucune entrée de journal pour le moment',
  'logs.emptyHint':
    'Les entrées en direct apparaissent ici dès que la synchronisation démarre et que Spotify joue.',

  // ── settings ──────────────────────────────────────────────────────
  'settings.title': 'Paramètres',
  'settings.popBackIn': 'Rattacher',
  'settings.popOutActionTitle':
    'Détacher dans sa propre fenêtre',
  'settings.unsavedChanges': 'Modifications non enregistrées',
  'settings.sectionSpotify': 'Spotify',
  'settings.sectionTeams': 'Microsoft Teams',
  'settings.sectionPresence': 'Présence',
  'settings.sectionStatusFormat': 'Format du statut',
  'settings.sectionPolling': 'Fréquence de synchro',
  'settings.sectionNotifications': 'Notifications',
  'settings.sectionAppearance': 'Apparence',
  'settings.sectionConnections': 'Connexions',
  'settings.sectionRules': 'Règles',
  'settings.sectionAdvanced': 'Avancé',
  'settings.sectionsAria': 'Sections des paramètres',
  'settings.connectionRequired': 'Requis',
  'settings.connectionOptional': 'Facultatif',
  'settings.teamsRequiredHint':
    'Requis. Connectez votre compte Microsoft 365 pour que PresenceJam puisse définir votre statut Teams.',
  'settings.spotifyOptionalHint':
    'Facultatif. Connectez Spotify pour que PresenceJam affiche ce que vous écoutez.',
  'settings.platformWindowsOnly': 'Disponible uniquement sous Windows.',
  'settings.clientId': 'ID client',
  'settings.clientIdPlaceholder': 'Saisir l’ID client Spotify',
  'settings.clientSecret': 'Secret client',
  'settings.secretStoredHint':
    'Stocké en toute sécurité dans le trousseau de votre système. Pour le remplacer, retournez au tableau de bord et choisissez « Poursuivre la configuration ».',
  'settings.secretNotConfigured': 'Non configuré.',
  'settings.runOnboarding': 'Lancer l’onboarding',
  'settings.toSetUpSpotify': 'pour configurer Spotify.',
  'settings.reconnectSpotify': 'Reconnecter Spotify',
  'settings.completeAuthInBrowser':
    'Terminez l’authentification dans le navigateur.',
  'settings.playbackScopeBanner':
    'Spotify a ajouté des contrôles de lecture. Cliquez sur « Reconnecter » à côté de ce message pour les activer.',
  'settings.spotifySecretConflict':
    'Le secret client du fichier de configuration diffère de celui du trousseau. Reconnectez Spotify pour corriger cela.',
  'settings.teamsAuthHint':
    'L’authentification Teams utilise votre compte Microsoft 365. Aucune configuration supplémentaire requise.',
  'settings.presenceScopeBanner':
    'Teams a ajouté la détection des réunions/appels. Cliquez sur « Reconnecter » à côté de ce message pour l’activer.',
  'settings.availabilitySyncLabel':
    'Afficher « Disponible » pendant l’écoute',
  'settings.availabilitySyncHint':
    'Désactivé par défaut. Quand il est activé, Teams vous affiche « Disponible » (au lieu d’« Occupé ») pendant la lecture. Remarque : Teams affiche toujours « Occupé » pendant les appels et réunions.',
  'settings.presenceGateLabel':
    'Mettre le statut en pause pendant réunions/appels/Ne pas déranger',
  'settings.presenceGateHint':
    'Activé par défaut. Ignore l’écriture de votre statut Spotify quand Teams indique que vous êtes occupé, en réunion, en appel ou en train de présenter.',
  'settings.formatTemplate': 'Modèle de format',
  'settings.formatTemplatePlaceholder': '🎵 {artist} - {track} 🎧',
  'settings.livePreview': 'Aperçu en direct',
  'settings.placeholdersHint':
    'Paramètres disponibles : {artist}, {track}, {album}, {emoji}, {device}, {playlist} (ou {context}), {progress}, {shuffle}, {repeat}. Lecture aléatoire et Répétition n’affichent 🔀/🔁 que lorsqu’ils sont activés.',
  'settings.profanityFilterLabel':
    'Filtrer les grossièretés dans le statut',
  'settings.placeholderTextLabel': 'Texte de substitution',
  'settings.placeholderTextHint':
    'Utilisez {emoji} pour l’état de lecture (🎵 en lecture / ⏸ en pause). Affiché quand des grossièretés sont détectées dans les informations du titre.',
  'settings.placeholderTextPlaceholder': 'Écoute actuellement Spotify',
  'settings.profaneSampleToggle': 'Aperçu avec un titre grossier',
  'settings.defaultIntervalLabel': 'Intervalle par défaut : {seconds}s',
  'settings.minIntervalLabel': 'Intervalle min (s)',
  'settings.maxIntervalLabel': 'Intervalle max (s)',
  'settings.clampHint':
    'L’intervalle min dépasse l’intervalle max — le max sera enregistré comme {max}s.',
  'settings.notificationsHint':
    'Chaque classe activée affiche une notification système — la première peut demander l’autorisation à votre système.',
  'settings.themeLabel': 'Thème',
  'settings.themeDark': 'Sombre',
  'settings.themeLight': 'Clair',
  'settings.languageLabel': 'Langue',
  'settings.saveChanges': 'Enregistrer les modifications',
  'settings.saving': 'Enregistrement…',
  'settings.saved': 'Paramètres enregistrés.',
  'settings.failedToSave': 'Impossible d’enregistrer — vos modifications sont conservées. Réessayez.',
  'settings.openLogsFolder': 'Ouvrir le dossier des journaux',
  'settings.previewUnavailable': '(aperçu indisponible)',

  // ── diagnostics ───────────────────────────────────────────────────
  'diagnostics.title': 'Diagnostics',
  'diagnostics.localOnlyHint':
    'Instantané purement local — peut être joint sans risque à un rapport de bug.',
  'diagnostics.copy': 'Copier les diagnostics',
  'diagnostics.saveToFile': 'Enregistrer dans un fichier',
  'diagnostics.copied': 'Diagnostics copiés dans le presse-papiers.',
  'diagnostics.copyFailed':
    'Échec de la copie — utilisez plutôt « Enregistrer dans un fichier ».',
  'diagnostics.savedToDownloads':
    'Diagnostics enregistrés dans votre dossier de téléchargements.',
  'diagnostics.saveFailed':
    'Échec de l’enregistrement — utilisez plutôt « Copier les diagnostics ».',
  'diagnostics.collecting': 'Collecte des diagnostics…',
  'diagnostics.collectFailed': 'Échec de la collecte des diagnostics',
  'diagnostics.versions': 'Versions',
  'diagnostics.configuration': 'Configuration',
  'diagnostics.connections': 'Connexions',
  'diagnostics.recentLogLines': 'Lignes de journal récentes',
  'diagnostics.app': 'PresenceJam',
  'diagnostics.tauri': 'Tauri',
  'diagnostics.os': 'Système',
  'diagnostics.osRelease': 'Version',
  'diagnostics.installFlavor': 'Type d’installation',
  'diagnostics.unknown': 'inconnu',
  'diagnostics.spotifyClientId': 'ID client Spotify',
  'diagnostics.redirectUri': 'URI de redirection',
  'diagnostics.notSet': '(non défini)',
  'diagnostics.clientSecretKeychain': 'Secret client dans le trousseau',
  'diagnostics.clearOnPause': 'Effacer le statut en pause',
  'diagnostics.profanityFilter': 'Filtre de grossièretés',
  'diagnostics.extraProfanityWords': 'Mots grossiers supplémentaires',
  'diagnostics.startMinimized': 'Démarrer réduit',
  'diagnostics.availabilitySync': 'Synchro de disponibilité Teams',
  'diagnostics.presenceGate': 'Verrou de présence',
  'diagnostics.pollInterval':
    'Intervalle d’interrogation (défaut/min/max)',
  'diagnostics.logging': 'Journalisation',
  'diagnostics.loggingEnabled': 'activée ({level})',
  'diagnostics.loggingDisabled': 'désactivée',
  'diagnostics.respectManualStatus': 'Respecter le statut manuel',
  'diagnostics.gateOutOfOffice': 'Mettre en pause hors du bureau',
  'diagnostics.locale': 'Paramètres régionaux',
  'diagnostics.updateChannel': 'Canal de mise à jour',
  'diagnostics.configSnoozed': 'Synchronisation en pause',
  'diagnostics.launchAtLogin': 'Lancer à l’ouverture de session',
  'diagnostics.statusRules': 'Règles de statut',
  'diagnostics.statusRulesValue': '{quiet}/{quietTotal} heures silencieuses, {rules}/{rulesTotal} règles de piste actives',
  'diagnostics.spotifyConnected': 'Spotify connecté',
  'diagnostics.spotifyTokenExpires': 'Expiration du token Spotify',
  'diagnostics.teamsConnected': 'Teams connecté',
  'diagnostics.teamsTokenExpires': 'Expiration du token Teams',
  'diagnostics.expired': '(expiré)',
  'diagnostics.keychainSpotifySecret':
    'Trousseau : secret Spotify présent',
  'diagnostics.keychainEncryptionKey':
    'Trousseau : clé de chiffrement des tokens présente',
  'diagnostics.tokensNeverIncluded':
    'Les valeurs des tokens ne sont jamais incluses — uniquement les horodatages d’expiration et les indicateurs de présence.',
  'diagnostics.noLogLinesYet':
    'Aucune ligne de journal disponible pour le moment.',
  'diagnostics.failedInstallTitle': 'Échec de l’installation de la mise à jour',
  'diagnostics.failedInstallVersion': 'Version',
  'diagnostics.failedInstallError': 'Erreur',
  'diagnostics.failedInstallTimestamp': 'Tentative le',
  'diagnostics.failedInstallDismissFailed':
    'Impossible d’ignorer l’enregistrement de l’échec d’installation.',
  'diagnostics.resetTokenStorage': 'Réinitialiser le stockage local des tokens',
  'diagnostics.resetTokenConfirm':
    'Cela supprime tokens.json et ses fichiers annexes ainsi que la clé de chiffrement des tokens. Vous devrez vous reconnecter. Continuer ?',
  'diagnostics.resetTokenDone': 'Stockage des tokens réinitialisé. Reconnectez-vous pour reprendre.',
  'diagnostics.resetTokenFailed': 'Réinitialisation impossible — {error}',
  'diagnostics.syncRunning': 'Synchronisation en cours',
  'diagnostics.syncSnoozed': 'En pause',
  'diagnostics.syncSnoozeMinutes': '{minutes} min restantes',
  'diagnostics.syncManualStatusBlocks': 'Statut manuel bloquant les écritures',
  'diagnostics.syncPresenceGateReason': 'Motif du blocage de présence',
  'diagnostics.syncTransientFailures': 'Échecs d’authentification consécutifs',
  'diagnostics.syncNetworkFailures': 'Échecs réseau consécutifs',

  // ── reconnect ─────────────────────────────────────────────────────
  'reconnect.title': 'Reconnexion',
  'reconnect.description':
    'La synchronisation a besoin de votre attention. Reconnectez-vous ci-dessous pour la reprendre.',
  'reconnect.missingCredentials': 'Identifiants manquants',
  'reconnect.failed': 'Échec',
  'reconnect.readyToReconnect': 'Prêt à se reconnecter',
  'reconnect.spotifyOk': 'Spotify reconnecté avec succès.',
  'reconnect.spotifyNotConfigured':
    'Les identifiants Spotify ne sont pas configurés sur cette machine.',
  'reconnect.completeAuthInOpenedBrowser':
    'Terminez l’authentification dans la fenêtre de navigateur ouverte.',
  'reconnect.tryAgain': 'Réessayer',
  'reconnect.clickBelowSpotify':
    'Cliquez ci-dessous pour reconnecter votre compte Spotify.',
  'reconnect.teamsOk': 'Teams reconnecté avec succès.',
  'reconnect.clickBelowTeams':
    'Cliquez ci-dessous pour reconnecter votre compte Microsoft Teams.',
  'reconnect.tokenStorageUnusable': 'Vos identifiants enregistrés sont illisibles — la clé de chiffrement des tokens est inutilisable.',
  'reconnect.resetTokenStorage': 'Réinitialiser le stockage local des tokens',
  'reconnect.resetTokenConfirm':
    'Cela supprime tokens.json et ses fichiers annexes ainsi que la clé de chiffrement des tokens. Vous devrez vous reconnecter. Continuer ?',
  'reconnect.resetTokenDone': 'Stockage des tokens réinitialisé. Reconnectez-vous ci-dessous pour reprendre.',
  'reconnect.resetTokenFailed': 'Réinitialisation impossible — {error}',
  'reconnect.missingCredsTitle': 'Identifiants Spotify manquants ?',
  'reconnect.reenterCredsHint':
    'Vous devrez saisir à nouveau votre ID client et votre secret client.',
  'reconnect.goToFullSetup': 'Passer à la configuration complète',
  'reconnect.reconnectTeams': 'Reconnecter Teams',

  // ── about ─────────────────────────────────────────────────────────
  'about.version': 'Version {version}',
  'about.description':
    'Affiche automatiquement ce que vous écoutez sur Spotify dans votre statut Microsoft Teams.',
  'about.statusSync': 'Synchro du statut',
  'about.live': 'En direct',
  'about.auth': 'Connexion',
  'about.authMethod': 'Spotify + Microsoft',
  'about.storage': 'Stockage',
  'about.osKeychain': 'Trousseau du système',
  'about.githubRepo': 'Dépôt GitHub',
  'about.releases': 'Versions',
  'about.reportIssue': 'Signaler un problème',

  // ── update banner ─────────────────────────────────────────────────
  'update.available': 'Mise à jour v{version} disponible',
  'update.stagedQuit':
    'v{version} sera installée quand vous quitterez PresenceJam',
  'update.downloadFailed': 'Échec du téléchargement — {error}',
  'update.downloadAndInstall': 'Télécharger et installer',
  'update.downloading': 'Téléchargement…',
  'update.installOnQuit': 'Installer à la fermeture',
  'update.preparing': 'Préparation…',
  'update.dismissAria': 'Fermer la bannière de mise à jour',
  'update.confirmQuitInstall':
    'Installer v{staged} à la fermeture ? Version actuelle : v{current}.',
  'update.confirmQuitInstallUnknown': 'Installer v{staged} à la fermeture ?',
  'update.stagedVsCurrent':
    'v{staged} sera installée à la fermeture (actuelle v{current})',
  'update.staleSkipped':
    'v{staged} ignorée — votre v{current} actuelle est plus récente.',
  'update.staleSkippedUnknown':
    'v{staged} ignorée — elle n’est pas plus récente que votre version actuelle.',
  'update.installAnyway': 'Installer quand même',
  // #894 : une installation .deb/.rpm se met à jour via son gestionnaire de
  // paquets, pas via le moteur de mise à jour intégré — le manifeste de la
  // version ne propose que la charge AppImage, qu'aucun de ces installeurs ne
  // peut appliquer. La bannière affiche la commande au lieu d'un bouton.
  'update.packageManagedDeb':
    'v{version} est disponible. Cette copie a été installée comme paquet .deb — les mises à jour viennent d’apt.',
  'update.packageManagedRpm':
    'v{version} est disponible. Cette copie a été installée comme paquet .rpm — les mises à jour viennent de dnf.',
  'update.packageManagerInstallDeb': 'sudo apt install ./{file}',
  'update.packageManagerInstallRpm': 'sudo dnf install ./{file}',

  // ── onboarding ────────────────────────────────────────────────────
  'onboarding.stepOf': 'Étape {step} sur 2',
  'onboarding.step1Title': 'Où devons-nous écouter ?',
  'onboarding.step1Intro': 'PresenceJam lit ce qui est en cours de lecture et le reflète dans votre statut Microsoft Teams. Choisissez où écouter — modifiable plus tard dans les réglages.',
  'onboarding.getCredentials': 'Obtenir vos identifiants Spotify',
  'onboarding.instruction1':
    'Ouvrez le tableau de bord développeur Spotify et créez une application.',
  'onboarding.instruction2':
    'Sous « URI de redirection », ajoutez presencejam://callback (cela indique à Spotify où vous renvoyer).',
  'onboarding.instruction3':
    'Copiez l’ID client et le secret client depuis les paramètres de l’application.',
  'onboarding.clientIdPlaceholder': 'ID client Spotify à 32 caractères',
  'onboarding.clientSecretPlaceholder': 'Secret client Spotify',
  'onboarding.connectSpotify': 'Connecter Spotify',
  'onboarding.signInWaiting': 'Connexion Spotify en attente…',
  'onboarding.manualUrlHint':
    'Terminez la connexion Spotify dans votre navigateur, puis collez ci-dessous l’adresse complète de la barre d’adresse.',
  'onboarding.manualUrlLabel': 'URL de redirection Spotify',
  'onboarding.manualUrlPlaceholder': 'presencejam://callback?code=…',
  'onboarding.submitCode': 'Envoyer le code',
  'onboarding.connectedToSpotify': 'Connecté à Spotify',
  'onboarding.continue': 'Continuer →',
  'onboarding.step2Title': 'Connecter Microsoft Teams',
  'onboarding.step2Intro':
    'Nous utilisons le flux par code appareil de Microsoft — un code à usage unique à saisir sur une page Microsoft. Aucune configuration supplémentaire requise.',
  'onboarding.startMicrosoftSignIn': 'Connecter Microsoft Teams',
  'onboarding.connectedToTeams': 'Connecté à Microsoft Teams',
  'onboarding.settingUp': 'Configuration…',
  'onboarding.finishSetup': 'Terminer la configuration',
  'onboarding.sourceLegend': 'Source de lecture',
  'onboarding.sourceSystemTitle': 'Cet ordinateur',
  'onboarding.sourceSystemRecommended': 'Recommandé',
  'onboarding.sourceSystemHint': 'Lit la session multimédia déjà gérée par votre système (SMTC sous Windows, MPRIS sous Linux). Aucun compte Spotify requis.',
  'onboarding.sourceSpotifyTitle': 'Compte Spotify',
  'onboarding.sourceSpotifyOptional': 'Facultatif',
  'onboarding.sourceSpotifyHint': 'Utilise votre compte Spotify via une application développeur Spotify que vous enregistrez vous-même. Une connexion est nécessaire.',
  'onboarding.sourceHealthChecking': 'Vérification de cet ordinateur…',
  'onboarding.sourceHealthReady': 'Prêt — une session multimédia est disponible.',
  'onboarding.sourceHealthNoSession': 'Aucun lecteur n’est ouvert pour le moment. Ce n’est pas un problème — nous continuons à vérifier.',
  'onboarding.sourceHealthUnsupported': 'Cet ordinateur ne peut pas servir de source de lecture ici : la session multimédia du système n’existe que sous Windows et Linux.',
  'onboarding.sourceHealthError': 'Impossible de lire la session multimédia du système : {detail}',
  'onboarding.sourceHealthUnavailable': 'Impossible de vérifier la session multimédia de cet ordinateur.',
  'onboarding.spotifySourceReady': 'Spotify est configuré et connecté.',
  'onboarding.spotifySourceNotConfigured': 'Spotify n’est pas encore configuré — ajoutez vos identifiants ci-dessous.',
  'onboarding.copyCode': 'Copier le code',
  'onboarding.copyCodeCopied': 'Code copié dans le presse-papiers',
  'onboarding.copyCodeFailed': 'Impossible de copier le code — sélectionnez-le ci-dessus et copiez-le manuellement.',
  'onboarding.testStatus': 'Tester mon statut',
  'onboarding.testingStatus': 'Test en cours…',
  'onboarding.testReadOnlyNote': 'Aperçu uniquement — rien n’est envoyé à Teams et rien n’est enregistré.',
  'onboarding.testOkTitle': 'PresenceJam publierait ce statut :',
  'onboarding.testNoTrack': 'Rien n’est en cours de lecture, aucun statut ne serait publié.',
  'onboarding.testPausedTitle': 'La lecture est en pause. PresenceJam publierait :',
  'onboarding.testPausedNothing': 'La lecture est en pause et l’effacement à la pause est désactivé : rien ne serait publié.',
  'onboarding.testSuppressed': 'Une règle de statut masque votre statut en ce moment ({reason}) — rien ne serait publié.',
  'onboarding.testReasonQuietHours': 'heures calmes',
  'onboarding.testReasonTrackRule': 'une règle de titre',
  'onboarding.testReasonOther': 'une règle locale',
  'onboarding.testSourceUnavailable': 'La source de lecture choisie n’est pas disponible. Connectez-la ou configurez-la, ou changez la source de lecture dans les réglages.',
  'onboarding.testTeamsNotConnected': 'Connectez Microsoft Teams ci-dessus, puis relancez le test.',
  'onboarding.testError': 'Le test du statut a échoué : {detail}',

  // ── validation / errors ───────────────────────────────────────────
  'validation.clientIdRequired': 'L’ID client Spotify est requis.',
  'validation.clientIdFormat':
    'L’ID client Spotify doit comporter exactement 32 caractères hexadécimaux.',
  'validation.clientSecretRequired':
    'Le secret client Spotify est requis.',
  'validation.clientSecretTooShort':
    'Ce secret client semble trop court — il devrait comporter au moins 32 caractères. Vérifiez qu’il n’y a pas d’erreur de copier-coller.',
  'validation.noCodeInUrl':
    'Cette URL ne contient aucun code de connexion — collez l’adresse complète de la barre d’adresse de votre navigateur après la redirection Spotify.',
  'validation.connectBothFirst':
    'Veuillez connecter Spotify et Teams avant de terminer la configuration.',
  'validation.teamsRequired': 'Connectez Microsoft Teams pour terminer la configuration.',
  'validation.spotifyRequired': 'Connectez d’abord Spotify, ou changez la source de lecture.',
  'validation.sourceUnavailable': 'La session multimédia du système n’est pas disponible sur cette plateforme. Choisissez plutôt Compte Spotify.',
  'validation.setupFailed': 'Échec de la configuration : {error}',

  // ── routes / chrome ───────────────────────────────────────────────
  'routes.skipToMainContent': 'Aller au contenu principal',
  'routes.unknownPane': 'Volet inconnu : {pane}',

  // ── feat/45-features: status rules (#432) + support snapshot (#434) ──
  'rules.sectionTitle': 'Règles de statut',
  'rules.sectionHint':
    'Les heures silencieuses et les règles de piste suppriment le statut Teams via le même chemin de contrôle de présence — une règle expirée publie automatiquement en cours de piste.',
  'rules.quietHoursLabel': 'Heures silencieuses',
  'rules.noQuietHours': 'Aucune heure silencieuse définie — le statut se synchronise à toute heure.',
  'rules.quietStart': 'Début des heures silencieuses',
  'rules.quietEnd': 'Fin des heures silencieuses',
  'rules.quietDays': 'Jours actifs (aucun = tous les jours)',
  'rules.dayEveryDay': 'Tous les jours',
  'rules.day1': 'Lun',
  'rules.day2': 'Mar',
  'rules.day3': 'Mer',
  'rules.day4': 'Jeu',
  'rules.day5': 'Ven',
  'rules.day6': 'Sam',
  'rules.day7': 'Dim',
  'rules.addQuietHours': 'Ajouter des heures silencieuses',
  'rules.trackRulesLabel': 'Règles de piste',
  'rules.noTrackRules': 'Aucune règle de piste définie — toutes les pistes se synchronisent normalement.',
  'rules.artistPlaceholder': 'Artiste contient…',
  'rules.trackPlaceholder': 'Titre contient…',
  'rules.replacementPlaceholder': 'Publier ceci à la place (vide = masquer)',
  'rules.addTrackRule': 'Ajouter une règle de piste',
  'rules.removeRule': 'Supprimer',
  'rules.ruleEnabled': 'Activé',
  'logs.copySnapshot': 'Copier le snapshot',
  'logs.snapshotCopied': 'Snapshot censuré copié dans le presse-papiers.',
  'logs.snapshotCopyFailed': 'Impossible de copier le snapshot.',
  'logs.openFolderError':
    'Impossible d\'ouvrir le dossier des journaux. Il n\'existe peut-être pas encore — essayez de redémarrer l\'application pour le créer.',
  // 4.6 additions
  'dashboard.availabilityListening': 'Écoute en cours (disponible)',
  'dashboard.availabilityCleared': 'Disponibilité réinitialisée',
  'settings.saveAndLeave': 'Enregistrer et quitter',
  'settings.discardChanges': 'Abandonner les modifications',
  'settings.stayHere': 'Rester ici',
  'settings.notificationsDenied':
    'Les notifications sont bloquées par le système. Autorisez-les dans les réglages du système, puis réactivez cette option.',
  'diagnostics.expiryBuffer': 'Marge avant expiration du jeton',
  'diagnostics.teamsRefreshTokenPresent': 'Jeton de rafraîchissement Teams enregistré',
  'reconnect.restartSignIn': 'Redémarrer la connexion',
  'update.stagingProgress': 'Préparation de la mise à jour — {percent} %',
  'update.cancelStage': 'Annuler',
  'onboarding.submitting': 'Envoi…',
  'settings.episodeFormatHint':
    'Les podcasts et livres audio utilisent leur propre modèle — 🎙️ {show} - {episode} — votre modèle musical ci-dessus ne leur est pas appliqué.',
  'reconnect.keychainUnavailableBadge':
    'Trousseau indisponible',
  'reconnect.keychainUnavailableHint':
    'PresenceJam n’a pas pu lire votre secret client Spotify enregistré : le trousseau du système est verrouillé ou absent. Déverrouillez-le (ou installez un fournisseur Secret Service comme gnome-keyring), puis réessayez — le secret est toujours stocké, vous n’avez donc pas à reconfigurer Spotify.',
  'settings.secretKeychainUnavailable':
    'Trousseau du système indisponible — il est peut-être verrouillé ou absent. Déverrouillez-le (ou installez un fournisseur Secret Service) pour utiliser votre secret enregistré ; il est toujours stocké.',
  'diagnostics.quarantineTitle': 'Les réglages ont été réinitialisés',
  'diagnostics.quarantineBodyNow':
    'PresenceJam n’a pas pu lire votre fichier de réglages et a donc réinitialisé tous les réglages à leur valeur par défaut.',
  'diagnostics.quarantineBodyEarlier':
    'Un lancement précédent n’a pas pu lire votre fichier de réglages et l’a réinitialisé à ses valeurs par défaut.',
  'diagnostics.quarantineBackupPresent':
    'L’original illisible a été conservé à côté de votre fichier de réglages sous le nom {name}, afin que les valeurs qu’il contenait puissent être récupérées.',
  'diagnostics.quarantineBackupMissing':
    'L’original illisible se trouve toujours à côté de votre fichier de réglages sous le nom config.json.',
  'diagnostics.quarantineWhere':
    'Les deux fichiers se trouvent dans le dossier PresenceJam de votre dossier de configuration utilisateur — la sauvegarde à côté de config.json.',
  // 4.6 additions (presence rules #634/#635/#636/#637 + #538 consumption sites)
  'rules.replacementClampHint':
    'Le statut de remplacement est limité à {max} caractères ; le reste n’est pas publié.',
  'rules.presenceLabel': 'Présence pendant cette règle',
  'rules.presenceNone': 'Ne pas modifier ma présence',
  'rules.presenceHint':
    'Une règle peut définir la disponibilité/l’activité Teams, mais uniquement si « Synchronisation de la disponibilité » est activée ; elle ne prime jamais sur un appel, une réunion ou un statut que vous avez saisi.',
  'settings.respectManualStatusLabel': 'Ne jamais écraser un statut saisi manuellement',
  'settings.respectManualStatusHint':
    'Réutilise la lecture de présence déjà effectuée par le filtre, donc sans requête supplémentaire — le texte est respecté jusqu’à ce que vous le changiez ou qu’il expire.',
  'settings.gateOutOfOfficeLabel': 'Mettre en pause quand je suis absent',
  'settings.gateOutOfOfficeHint':
    'Ignore la mise à jour du statut tant que votre absence Teams est active. Une règle de piste avec sa propre action de présence est prioritaire.',
  // Issue #872 : la porte au niveau de l’OS (application plein écran,
  // présentation, mode « Heures calmes » de l’Assistance de concentration
  // Windows). Désactivée par défaut — le comportement 4.7 reste inchangé
  // tant que l’utilisateur ne l’active pas.
  'settings.gateWhenPresentingLabel': 'Mettre en pause quand je présente',
  'settings.gateWhenPresentingHint':
    'Ignore la mise à jour du statut quand l’OS signale une application plein écran, une présentation ou les Heures calmes. Linux/macOS ne signalent pas cet état — le bouton reste sans effet sur ces plateformes.',
  // Issue #873 : la porte d’inactivité. `0` (par défaut) correspond au
  // comportement 4.7 — l’application continue d’annoncer l’écoute tant
  // que l’utilisateur ne l’active pas.
  'settings.idleAwayLabel': 'Mettre en pause quand mon bureau est inactif',
  'settings.idleAwayHint':
    'N’annonce plus le statut Spotify une fois que le bureau n’a reçu aucune entrée clavier/souris pendant ce nombre de secondes. 60–3600 ; 0 désactive. Linux/macOS ne signalent pas cet état.',
  'settings.extraWordsLabel': 'Mots à filtrer personnalisés',
  'settings.extraWordsHint':
    'Un mot ou une expression par ligne. Les mêmes limites de mot que la liste intégrée s’appliquent.',
  'settings.extraWordsPlaceholder': 'mot ou expression',
  'settings.extraWordsClampHint':
    'Seules les {max} premières entrées de {chars} caractères sont conservées — {kept} seront filtrées.',
  'settings.pauseBackoffMaxLabel': 'Plafond du backoff en pause (secondes)',
  'settings.pauseBackoffClampHint':
    'Plage autorisée : {min}–{max} secondes ; {effective} sera utilisé.',
  'dashboard.presenceGatedQuietHours': 'Statut en pause — heures calmes actives',
  'dashboard.presenceGatedTrackRule': 'Statut en pause — une règle de piste correspond',
  'dashboard.presenceGatedManualStatus':
    'Statut en pause — vous avez saisi un statut manuellement',
  'dashboard.presenceGatedOutOfOffice': 'Statut en pause — vous êtes absent',
  'dashboard.presenceGatedPresenting':
    'Statut en pause — vous présentez ou êtes dans une application plein écran',
  'dashboard.presenceGatedQuietTime':
    'Statut en pause — l’Assistance de concentration est active',
  'dashboard.presenceGatedIdle': 'Statut en pause — bureau inactif',
  // 4.7.0 — S6 (tray localization)
  'settings.languageHint':
    'S’applique aussi au menu de la zone de notification et au menu natif de l’application.',
  // Best-effort translation (no native review yet) — see #984.
  'settings.languageFollowSystemLabel': 'Suivre la langue du système',
  'settings.languageFollowSystemHint':
    'Si activé, le sélecteur de langue ci-dessus est ignoré : l’application reprend la langue de votre système d’exploitation à chaque démarrage. Les langues système non prises en charge retombent toujours sur l’anglais.',

  // Issue #932 : la bannière était réservée à Teams
  // (`settings.teamsPersistWarning`, ajoutée avec #562). Le nouveau
  // miroir Spotify fournit le même texte avec un espace réservé
  // `{provider}` — la carte Paramètres transmet le nom affiché
  // (« Microsoft Teams » ou « Spotify »), ainsi une bannière unique
  // couvre les deux fournisseurs.
  'settings.authPersistWarning':
    'Connecté, mais cet appareil n’a pas pu enregistrer la session {provider} — elle fonctionne jusqu’à la fermeture. Reconnectez {provider} pour réessayer l’enregistrement.',

  // 4.7.0 — S4 (rules engine)
  'rules.quietWindowHint':
    'Les heures calmes passent minuit — 22:00–07:00 court toute la nuit. Chaque moitié appartient à la nuit où elle commence : si seul lundi est sélectionné, la plage couvre la nuit de lundi à mardi matin. Une heure de fin à 00:00 signifie minuit (la fin de la journée), et un début égal à la fin ne correspond jamais.',
  'rules.pausePollingLabel': 'Suspendre l’interrogation pendant cette plage',
  'rules.pausePollingHint':
    'Pendant cette plage, Spotify n’est pas interrogé du tout — aucun statut écrit, aucun appel Teams. L’interrogation reprend d’elle-même à la fin de la plage.',
  'rules.trackRulesOrderHint':
    'Les règles sont évaluées de haut en bas — la première qui correspond l’emporte. Sans jour sélectionné, une règle s’applique tous les jours ; une heure de fin à 00:00 signifie la fin de la journée, et un début égal à la fin ne correspond jamais. Une plage qui passe minuit appartient à la nuit où elle commence : si seul lundi est sélectionné, 22:00–07:00 couvre la nuit de lundi à mardi matin.',
  'rules.ruleStart': 'Début de la plage de la règle',
  'rules.ruleEnd': 'Fin de la plage de la règle',
  'rules.ruleDays': 'Jours actifs de cette règle (aucun sélectionné = tous les jours)',
  'rules.moveRuleUp': 'Déplacer la règle {n} vers le haut',
  'rules.moveRuleDown': 'Déplacer la règle {n} vers le bas',
  'rules.manualStatusLabel': 'Texte du statut en pause et à l’arrêt',
  'rules.manualStatusHint':
    'Texte publié comme statut Teams lorsque la lecture est en pause ou qu’il n’y a rien à jouer. L’émoji de musique est ajouté automatiquement ; vider le champ rétablit la valeur par défaut.',
  'rules.pausedStatusPlaceholder': 'En pause',
  'rules.stoppedStatusPlaceholder': 'Rien ne joue sur Spotify',

  // 4.7.0 — S5 (rotation des journaux + export/import des réglages)
  'settings.sectionLogging': 'Journalisation',
  'settings.loggingEnabledLabel': 'Écrire un fichier journal',
  'settings.logLevelLabel': 'Niveau de journalisation',
  'settings.logMaxSizeLabel': 'Taille maximale du fichier journal (Mo)',
  'settings.logKeepFilesLabel': 'Fichiers journaux archivés à conserver',
  'settings.logRotationHint':
    'La taille limite et le nombre de fichiers archivés s’appliquent au prochain démarrage de PresenceJam. Le fichier en cours d’écriture n’en fait pas partie : le dossier des journaux contient au plus un fichier de plus que le nombre indiqué ici. Désactiver la journalisation ou changer de niveau prend effet immédiatement.',
  'settings.sectionBackup': 'Sauvegarde',
  'settings.backupHint':
    'L’export écrit une copie de ces réglages que vous pouvez conserver ou transférer sur une autre machine. Votre secret client Spotify reste dans le trousseau du système et n’est jamais inclus — et un fichier qui en contient un est refusé à l’import.',
  'settings.backupExport': 'Exporter les réglages…',
  'settings.backupImport': 'Importer les réglages…',
  'settings.backupExportDialogTitle': 'Exporter les réglages PresenceJam',
  'settings.backupImportDialogTitle': 'Importer les réglages PresenceJam',
  'settings.backupConfirmOverwrite':
    'L’import remplace tous vos réglages actuels. Le fichier actuel est conservé à côté sous le nom config.json.bak. Continuer ?',
  'settings.backupExported': 'Réglages exportés vers {path}',
  'settings.backupImported': 'Réglages importés depuis {path}',
  'settings.backupError': 'L’action de sauvegarde n’a pas pu aboutir : {error}',

  // 4.7.0 — S9 (issue #677 : la pause depuis la barre de menus)
  'dashboard.snoozeChip': 'En pause — {remaining} restantes (jusqu’à {time})',
  'dashboard.snoozeResume': 'Reprendre maintenant',
  'dashboard.snoozeResuming': 'Reprise…',
  'dashboard.snoozeResumeFailed':
    'Impossible de reprendre la synchronisation. La pause reste enregistrée — réessayez.',
  // Issue #736 : la région live du chip n’annonce le début/fin qu’une seule fois ;
  // le compte à rebours à la seconde n’est plus dans la région live.
  'dashboard.snoozeStatusEnd': 'Synchronisation reprise',

  // 4.7.0 — S7 notifications (#675)
  'settings.notificationsTrackChange': 'Me notifier quand le titre change',
  'settings.notificationsSyncStopped':
    'Me notifier quand la synchronisation s’arrête d’elle-même',
  'settings.notificationsAuthRequired':
    'Me notifier quand je dois me reconnecter à Teams',
  'settings.notificationsUpdateStaged':
    'Me notifier quand une mise à jour s’installera à la fermeture',
  'notifications.syncStoppedTitle': 'PresenceJam a arrêté la synchronisation',
  'notifications.syncStoppedBody':
    'La synchronisation du statut s’est arrêtée d’elle-même. Ouvrez PresenceJam pour la relancer.',
  'notifications.authRequiredTitle': 'Connexion Teams requise',
  'notifications.authRequiredBody':
    'Votre session Teams a expiré. Reconnectez-vous pour que votre statut reste synchronisé.',
  'notifications.updateStagedTitle': 'Mise à jour prête',
  'notifications.updateStagedBody': 'PresenceJam {version} sera installé à la fermeture.',
  // 4.7.0 — update channel (#678)
  'settings.sectionUpdates': 'Mises à jour',
  'settings.updateChannelLabel': 'Canal de publication',
  'settings.updateChannelStable': 'Stable',
  'settings.updateChannelBeta': 'Bêta',
  'settings.updateChannelHint':
    'Les versions bêta utilisent le flux bêta roulant lorsqu’il est disponible ; s’il est absent ou ne propose pas de version plus récente, le canal Bêta revient à la version stable. Les versions bêta s’installent uniquement à la fermeture.',
  'update.betaOnQuitOnly':
    'Canal Bêta : les mises à jour s’installent à la fermeture — il n’y a pas de téléchargement suivi d’un redémarrage sur ce canal.',
  // 4.7.0 — S8 global hotkeys
  'settings.sectionShortcuts': 'Raccourcis globaux',
  'settings.shortcutsHint':
    'Ils fonctionnent même lorsque la fenêtre est masquée. Cliquez dans un champ et appuyez sur la combinaison voulue — le champ enregistre ce que vous appuyez, pas ce que vous tapez.',
  'settings.shortcutTogglePlayback': 'Basculer la lecture',
  'settings.shortcutToggleSync': 'Suspendre ou reprendre la synchronisation',
  'settings.shortcutUnbound': 'Non défini — cliquez et appuyez sur une combinaison',
  'settings.shortcutClear': 'Effacer',
  'settings.shortcutRegistered': 'Actif',
  'settings.shortcutNotRegistered': 'Non enregistré sur ce bureau',
  'settings.shortcutCaptureReleased':
    'Libéré pendant l’enregistrement — le raccourci actuel se déclencherait à la place',
  'settings.shortcutRejected': 'Inutilisable : {reason}',
  'settings.shortcutRegistrationFailed':
    'Échec de l’enregistrement sur ce bureau : {reason}',
  // Issue #968 : codes de raison typés provenant du validateur Rust. La carte
  // Paramètres associe chaque `kind` à une entrée du dictionnaire afin que
  // le message de rejet soit localisé ; `shortcutReasonUnknown` affiche le
  // texte brut du backend pour les refus vraiment étrangers (combinaisons
  // appartenant au compositeur / à une autre application). NBSPs around
  // guillemets and before `:` are mandatory (#907).
  'settings.shortcutReasonNotAKey':
    '« {accelerator} » n’est pas un raccourci reconnu',
  'settings.shortcutReasonConflict':
    'Est en conflit avec le raccourci {other} — une même combinaison ne peut pas piloter deux actions',
  // Issue #810 : une touche seule serait interceptée dans toutes les applications.
  'settings.shortcutReasonNeedsModifier':
    '« {accelerator} » a besoin d’au moins un modificateur — une touche seule serait interceptée dans toutes les applications',
  'settings.shortcutReasonAutostart':
    'Échec du lancement à l’ouverture de session : {cause}',
  'settings.shortcutReasonUnknown': '{message}',
  'settings.shortcutReasonX11Unavailable':
    'Les raccourcis globaux nécessitent un affichage X11 accessible sur ce bureau',
  'settings.shortcutReasonWorkerUnavailable':
    'Le processus des raccourcis globaux n’a pas pu être vérifié ; les raccourcis sont indisponibles',
  // 4.7.0 — S12 hygiène (thème/densité)
  'settings.themeSystem': 'Système',
  'settings.themeHint':
    '« Système » suit l’apparence de votre système d’exploitation ; Sombre et Clair restent fixes.',
  'settings.densityCompactLabel': 'Espacement compact',
  'settings.densityHint': 'Resserre les espacements et l’échelle typographique. Indépendant du thème.',
  // --- 5.0 wave1 i18n-lib ---
  // Key requests routed through this slice's dictionaries.
  'update.stagingProgressLabel': 'Préparation de la mise à jour',
  'rules.presenceAvailable': 'Disponible',
  'rules.presenceBusyCall': 'Occupé — En appel',
  'rules.presenceBusyConference': 'Occupé — En conférence téléphonique',
  'rules.presenceAway': 'Absent',
  'rules.presenceDndPresenting': 'Ne pas déranger — Présentation',
  // --- 5.0 wave3 features-presence ---
  'dashboard.manualStatusTitle': 'Statut manuel',
  'dashboard.manualStatusPlaceholder': 'Définir un statut visible par votre équipe pendant un moment',
  'dashboard.manualStatusExpiryLabel': 'Expire après',
  'dashboard.manualStatusExpiry15': '15 minutes',
  'dashboard.manualStatusExpiry30': '30 minutes',
  'dashboard.manualStatusExpiry60': '1 heure',
  'dashboard.manualStatusExpiry120': '2 heures',
  'dashboard.manualStatusSet': 'Définir le statut',
  'dashboard.manualStatusClear': 'Effacer le statut',
  'dashboard.manualStatusActive': 'Actif jusqu’à {expiry}',
  'dashboard.manualStatusActiveEmpty': 'Actif (expire bientôt)',
  'dashboard.manualStatusRecentTitle': 'Statuts récents',
  'dashboard.manualStatusRecentEmpty': 'Aucun statut récent pour l’instant',
  'dashboard.manualStatusFiltered': 'Le statut a été réécrit par votre filtre de vulgarité',
  'dashboard.activityTitle': 'Activité',
  'dashboard.activityEmpty':
    'Aucune décision pour l’instant — lancez la synchronisation pour voir ce que votre application a choisi',
  'dashboard.volumeLabel': 'Volume',
  'dashboard.volumeAria': 'Curseur de volume Spotify',
  'dashboard.seekAria': 'Cliquer pour chercher',
  'dashboard.seekUnavailableAria': 'Cet appareil ne prend pas en charge la recherche',

  // --- 5.0 wave3 features-outlook ---
  'rules.importWorkingHours': 'Importer les horaires Outlook',
  'rules.importWorkingHoursHint': 'Lit votre onglet Horaires de travail et transforme chaque plage hors travail en règle de plage calme. Aperçu avant application.',
  'rules.importWorkingHoursPreviewTitle': 'Aperçu des horaires Outlook',
  'rules.importWorkingHoursApply': 'Appliquer ces règles',
  'rules.importWorkingHoursReplace': 'Remplacer les règles de plages calmes existantes',
  'rules.importWorkingHoursCancel': 'Annuler',
  'rules.importWorkingHoursReplaceHint': 'Remplace vos règles de plages calmes existantes par le jeu importé. Décochez pour conserver les deux.',
  'rules.importWorkingHoursDaysLabel': 'Outlook indique {days} jours travaillés de {start} à {end}',
  'rules.importWorkingHoursDaysAllOff': 'Outlook n’indique aucun jour travaillé — rien à importer',

  // --- 5.0 wave3 features-gating ---

  // --- 5.0 wave3 features-profiles ---
  'rules.testTitle': 'Tester ces règles',
  'rules.testHint':
    'Saisissez un exemple de piste, choisissez une minute du jour et un jour de la semaine pour voir exactement quelle règle (le cas échéant) se déclencherait.',
  'rules.testArtistLabel': 'Artiste',
  'rules.testTrackLabel': 'Titre',
  'rules.testAlbumLabel': 'Album (facultatif)',
  'rules.testShowLabel': 'Émission / podcast (facultatif)',
  'rules.testDeviceLabel': 'Appareil Spotify (facultatif)',
  'rules.testPlaylistLabel': 'URI de playlist (facultatif)',
  'rules.testDurationLabel': 'Durée (mm:ss, facultatif)',
  'rules.testWeekdayLabel': 'Jour de la semaine',
  'rules.testMinuteLabel': 'Minute du jour (HH:MM)',
  'rules.testRun': 'Lancer le test',
  'rules.testRunning': 'En cours…',
  'rules.testSummaryNoMatch': 'Aucune règle ne correspondrait à cette piste.',
  'rules.testSummaryRuleMatched': 'La règle {index} se déclencherait : {summary}',
  'rules.testStepMatched': 'correspond',
  'rules.testStepNotMatched': 'ne correspond PAS',
  'rules.testStepReason': 'raison : {reason}',
  'rules.testStepDisabled': 'la règle est désactivée',
  'rules.testStepScheduleOutside': 'la plage horaire ne contient pas cette minute',
  'rules.testStepNegated': 'la négation a inversé les conditions',
  'rules.matchKindLabel': 'Style de correspondance',
  'rules.matchKindSubstring': 'Sous-chaîne (par défaut)',
  'rules.matchKindExact': 'Correspondance exacte',
  'rules.matchKindGlob': 'Motif glob',
  'rules.albumSubstringLabel': 'L’album contient…',
  'rules.showSubstringLabel': 'L’émission contient…',
  'rules.deviceSubstringLabel': 'L’appareil contient…',
  'rules.playlistUriLabel': 'L’URI de playlist contient…',
  'rules.minDurationLabel': 'Durée minimale (secondes)',
  'rules.negateLabel': 'Nier (correspond quand les conditions ne sont PAS remplies)',
  'rules.actionLabel': 'Action',
  'rules.actionSuppress': 'Supprimer le statut',
  'rules.actionReplace': 'Remplacer le statut par…',
  'rules.actionSnoozeMinutes': 'Suspendre la sync pendant … minutes',
  'rules.actionProfile': 'Basculer vers le profil…',
  'rules.actionPresence': 'Définir la paire de présence…',
  'rules.actionReplaceStatusPlaceholder': 'Texte du statut',
  'rules.actionSnoozePlaceholder': 'Minutes',
  'rules.actionProfilePlaceholder': 'Nom du profil',
  'rules.actionAvailabilityPlaceholder': 'Disponibilité',
  'rules.actionActivityPlaceholder': 'Activité',
  'dashboard.gateWhyTitle': 'Pourquoi le statut est-il suspendu ?',
  'dashboard.gateWhyShow': 'Afficher pourquoi',
  'dashboard.gateWhyHide': 'Masquer pourquoi',
  'dashboard.gateWhyEmpty': 'Aucun blocage actif — le statut se synchronise normalement.',

  'profiles.sectionTitle': 'Profils de présence',
  'profiles.sectionHint':
    'Enregistrez une superposition nommée (format de statut, barrières, règles) et basculez via la barre, un raccourci ou la CLI.',
  'profiles.empty': 'Aucun profil défini.',
  'profiles.addProfile': 'Ajouter un profil',
  'profiles.removeProfile': 'Supprimer',
  'profiles.activeProfileLabel': 'Profil actif',
  'profiles.activeProfileNone': 'Aucun — utiliser la configuration de base',
  'profiles.overlayStatusFormatLabel': 'Format du statut',
  'profiles.overlayClearOnPauseLabel': 'Effacer le statut en pause',
  'profiles.overlayAvailabilitySyncLabel': 'Synchroniser la disponibilité avec Teams',
  'profiles.overlayGateOutOfOfficeLabel': 'Bloquer sur « Absent du bureau »',
  'profiles.overlayGatePresentingLabel': 'Bloquer sur les applications plein écran',
  'profiles.overlayIdleAwayLabel': 'Arrêter d’annoncer après inactivité (secondes)',
  'profiles.overlayPreferredPresenceLabel': 'Présence préférée',
  'profiles.overlayRulesLabel': 'Sous-ensemble de règles',
  'profiles.overlayRulesHint': 'Remplace la liste de règles de base tant que ce profil est actif.',
  'profiles.overlayNotificationsLabel': 'Notifications',
  'profiles.profileNameLabel': 'Nom du profil',
  'profiles.profileNamePlaceholder': 'p. ex. Focus, Sport',
  'profiles.profileNameDuplicate': 'Un profil portant ce nom existe déjà.',
  'profiles.profileNameTooLong': 'Les noms de profil doivent contenir au plus 32 caractères.',
  'profiles.profileNameMissing': 'Le nom du profil ne peut pas être vide.',
  'profiles.activeProfileUnknown': 'Profil inconnu — la configuration de base reste active.',
  'tray.profilesMenu': 'Profils de présence',
  'tray.profilesMenuNone': 'Aucun profil défini',
  'tray.profilesMenuActivateBase': 'Utiliser la configuration de base',
  'cli.profileFlag': 'Basculer vers un profil de présence nommé et quitter.',
  'cli.profileActive': 'Le profil actif est désormais « {name} ».',
  'cli.profileUnknown': 'Aucun profil nommé « {name} » — la configuration de base reste active.',
  'settings.shortcutToggleProfile': 'Faire défiler les profils de présence',

  // --- 5.0 wave3 playback-source ---
  'onboarding.playbackSourceMacNote':
    "Vous êtes sur macOS — seule la source de lecture Spotify est disponible ici. La source de session multimédia système (Windows SMTC / Linux MPRIS) n’est pas disponible sur macOS, donc PresenceJam se replie automatiquement sur Spotify. Repassez sur Spotify si l’assistant de configuration indique « aucun titre » alors qu’une autre application diffuse de la musique.",
  // --- #1120: l’annonce d’entrée de la mise en sourdine s’accorde en
  // nombre. Une mise en sourdine d’une minute annonçait « 1 minutes ».
  'dashboard.snoozeStatusStart_one': 'Synchronisation en pause pour {minutes} minute',
  'dashboard.snoozeStatusStart_other': 'Synchronisation en pause pour {minutes} minutes',
  // #1154 : comme ci-dessus — pas de `few` CLDR ; reprend `_other`.
  'dashboard.snoozeStatusStart_few': 'Synchronisation en pause pour {minutes} minutes',

  // --- #739: nom de la vue, annoncé lors de la navigation.
  'onboarding.title': 'Configuration',

  // --- #954 / P7: the compact header's abbreviated sync badge. The full
  // "Synchronisierung" / "Synchronisation" label ellipsises into an unreadable
  // fragment at the 400px minimum, and a second badge row is worse. "Sync" is
  // the established short form in all three locales.
  'dashboard.syncingShort': 'Sync',
  // --- #966 / #981 Settings draft actions ---
  'settings.revertChanges': 'Revenir aux valeurs enregistrées',
  'rules.undoRemove': 'Annuler la suppression',

  // --- V6 Studio app shell + History view ---
  'shell.navLabel': 'Navigation principale',
  'shell.now': 'Maintenant',
  'shell.history': 'Historique',
  'shell.settings': 'Paramètres',
  'shell.logs': 'Journaux',
  'shell.diagnostics': 'Diagnostics',
  'shell.about': 'À propos',
  'shell.topStatusIdle': 'Inactif',
  'shell.topStatusSyncing': 'Synchronisation',
  'shell.topStatusGated': 'Retenu',
  'shell.topStatusPaused': 'En pause',
  'shell.topStatusSnoozed': 'Pause temporaire',
  'history.title': 'Historique',
  'history.subtitle': 'Ce que vous avez écouté, groupé par jour et conservé uniquement sur cet ordinateur.',
  'history.loading': 'Chargement de l’historique…',
  'history.error': 'Impossible de charger l’historique.',
  'history.errorDetails': 'Détails techniques',
  'history.refreshError': 'Impossible d’actualiser l’historique. Les derniers titres chargés sont affichés.',
  'history.retry': 'Réessayer',
  'history.refresh': 'Actualiser',
  'history.unknownDay': 'Date inconnue',
  'history.emptyTitle': 'Rien d’enregistré pour l’instant',
  'history.emptyBody': 'Une fois la capture active, chaque titre écouté apparaît ici, groupé par jour.',
  'history.goNow': 'Aller à Maintenant',
  'history.disabledTitle': 'L’historique est désactivé',
  'history.disabledBody': 'PresenceJam peut tenir un journal privé de ce que vous écoutez. Rien n’est enregistré tant que vous ne l’activez pas, et rien ne quitte cet ordinateur.',
  'history.disabledAction': 'Activer l’historique',
  'history.captureOffTitle': 'La capture est désactivée',
  'history.captureOffBody': 'Aucune nouvelle écoute n’est enregistrée. Tout ce qui a déjà été enregistré reste ici.',
  'history.filtersTitle': 'Filtres',
  'history.searchLabel': 'Rechercher',
  'history.searchPlaceholder': 'Titre, artiste ou album',
  'history.rangeLabel': 'Période',
  'history.rangeAll': 'Tout',
  'history.range7': '7 jours',
  'history.range30': '30 jours',
  'history.sourceLabel': 'Source',
  'history.sourceAll': 'Toutes les sources',
  'history.sourceSpotify': 'Spotify',
  'history.sourceComputer': 'Cet ordinateur',
  'history.sourceUnknown': 'Inconnue',
  'history.filtersClear': 'Réinitialiser les filtres',
  'history.filtersSummary': '{shown} écoutes sur {total}',
  'history.truncatedNote': 'Les {shown} dernières écoutes sur {total} enregistrées sont affichées.',
  'history.noMatchesTitle': 'Aucune écoute ne correspond à ces filtres',
  'history.noMatchesBody': 'Essayez une autre recherche, une période plus large ou une autre source.',
  'history.statsLabel': 'Totaux d’écoute',
  'history.statsPlays': 'Écoutes',
  'history.statsPlaysAllDetail': 'toutes enregistrées',
  'history.statsPlaysDetail': 'sur {total} enregistrées',
  'history.statsArtists': 'Artistes',
  'history.statsArtistsDetail': 'distincts',
  'history.statsTime': 'Temps d’écoute',
  'history.statsTimeDetail': 'additionné sur {count} écoutes',
  'history.statsTimeUnknown': 'durées non communiquées',
  'history.statsBusiestDay': 'Jour le plus actif',
  'history.statsBusiestDayNone': 'aucune écoute pour l’instant',
  'history.playCount_one': '{count} écoute',
  'history.playCount_other': '{count} écoutes',
  'history.playCount_few': '{count} écoutes',
  'history.durationHours': '{hours} h {minutes} min',
  'history.durationMinutes': '{minutes} min',
  'history.durationUnderMinute': 'moins d’une minute',
  'history.timelineTitle': 'Chronologie',
  'history.recapTitle': 'Cette semaine',
  'history.recapPlays': 'Écoutes',
  'history.recapPlaysDetail': 'cette semaine',
  'history.recapLoadedNote': 'Les totaux couvrent uniquement les {shown} écoutes chargées sur {total} enregistrées.',
  'history.recapTime': 'Temps d’écoute',
  'history.recapTimeComplete': 'toutes avec durée',
  'history.recapArtists': 'Artistes',
  'history.recapTopArtists': 'Artistes principaux',
  'history.recapTopTracks': 'Titres principaux',
  'history.recapClock': 'Horloge d’écoute',
  'history.recapClockCaption': 'Écoutes par heure de la journée',
  'history.recapHourLabel': '{hour}h – {count}',
  'history.recapEmpty': 'Rien d’enregistré cette semaine pour l’instant.',
  'history.recapFooter': 'Créé avec PresenceJam',
  'history.recapSavePng': 'Enregistrer en PNG',
  'history.recapSaving': 'Dessin en cours…',
  'history.recapSaved': 'Image du bilan enregistrée.',
  'history.recapFailed': 'Impossible de créer l’image. Réessayez.',
  'history.recapSaveManual': 'La webview a bloqué le téléchargement. Faites un clic droit sur l’image et choisissez Enregistrer l’image sous…',
  'history.recapFallbackAlt': 'Image du bilan hebdomadaire',
  'history.actionsTitle': 'Données de l’historique',
  'history.exportLabel': 'Format',
  'history.exportJson': 'JSON',
  'history.exportCsv': 'CSV',
  'history.exportAction': 'Exporter',
  'history.exportDone': 'Export enregistré.',
  'history.exportFailed': 'Impossible d’exporter l’historique. Réessayez.',
  'history.clearBody': 'Supprime chaque écoute enregistrée de cet ordinateur. La capture ne s’arrête que si vous la désactivez ci-dessus.',
  'history.clearAction': 'Effacer l’historique',
  'history.clearConfirmTitle': 'Supprimer tout l’historique',
  'history.clearConfirmBody': 'Cette action supprime {count} écoutes enregistrées et ne peut pas être annulée.',
  'history.clearConfirmAction': 'Tout supprimer',
  'history.clearCancel': 'Conserver l’historique',
  'history.cleared': 'Historique effacé.',
  'history.clearFailed': 'Impossible d’effacer l’historique. Réessayez.',
  'history.storageTitle': 'Capture et conservation',
  'history.recordLabel': 'Enregistrer l’historique d’écoute',
  'history.recordHint': 'Désactivé par défaut. Les entrées restent sur cet ordinateur.',
  'history.recordOn': 'La capture est activée.',
  'history.recordOff': 'La capture est désactivée.',
  'history.recordFailed': 'Impossible de modifier la capture. Réessayez.',
  'history.retentionTitle': 'Conservation',
  'history.retentionDaysLabel': 'Conserver les écoutes (jours)',
  'history.retentionDaysHint': '0 conserve tout jusqu’à la limite d’entrées. Sinon de 7 à 3650 jours.',
  'history.retentionMaxLabel': 'Entrées maximales',
  'history.retentionMaxHint': 'Entre 100 et 500 000. Les écoutes les plus anciennes partent d’abord.',
  'history.retentionSave': 'Enregistrer la conservation',
  'history.retentionSaved': 'Conservation enregistrée.',
  'history.retentionFailed': 'Impossible d’enregistrer la conservation. Réessayez.',
  'history.retentionInvalid': 'Saisissez 0 ou de 7 à 3650 jours, et de 100 à 500 000 entrées.',
  'history.kind.presenceUpdated': 'Statut mis à jour',
  'history.kind.presenceGated': 'Statut en pause',
  'history.kind.snoozeStart': 'Pause activée',
  'history.kind.snoozeEnd': 'Pause désactivée',
  'history.kind.preferredPresenceArmed': 'Présence préférée activée',
  'history.kind.preferredPresenceCleared': 'Présence préférée effacée',
  'history.kind.other': 'Autre',
  'history.gateReason.quietHours': 'Heures calmes',
  'history.gateReason.trackRule': 'Règle de titre correspondante',
  'history.gateReason.manualStatus': 'Statut manuel défini',
  'history.gateReason.outOfOffice': 'Absent du bureau',
  'history.gateReason.presenting': 'Présentation en cours',
  'history.gateReason.quietTime': 'Assistant de concentration activé',
  'history.gateReason.idle': 'Ordinateur inactif',
  'history.gateReason.busyOrCall': 'Occupé ou en appel',
  'history.gateReason.other': 'Statut en pause',
  'history.gateReason.calendar': 'Calendrier',
  'history.gateReason.inAMeeting': 'En réunion',
  'history.gateReason.doNotDisturb': 'Ne pas déranger',
  'history.gateReason.focusing': 'Concentration',
  'history.gateReason.snooze': 'Pause temporaire',
  'now.subtitle': 'Ce que Microsoft Teams affiche en ce moment et ce qui le détermine.',
  'now.stateLive': 'En direct',
  'now.statePosted': 'Publié',
  'now.statePaused': 'En pause',
  'now.stateGated': 'Retenu',
  'now.stateSnoozed': 'Pause temporaire',
  'now.stateNotSyncing': 'Synchronisation arrêtée',
  'now.lastUpdated': 'Mis à jour à {time}',
  'now.nowPlaying': 'Lecture en cours',
  'now.source': 'Source',
  'now.quickActions': 'Actions rapides',
  'now.manualStatusOpen': 'Définir un statut manuel',
  'now.manualStatusMessageLabel': 'Message de statut',
  'now.snooze': 'Pause temporaire',
  'now.snooze15': '15 minutes',
  'now.snooze30': '30 minutes',
  'now.snooze60': '1 heure',
  'now.snoozeAction': 'Pause de 30 minutes',
  'now.snoozeFailed': 'Impossible de mettre la synchronisation en pause. Réessayez.',
  'now.today': 'Aujourd’hui',
  'now.viewHistory': 'Voir l’historique',
  'now.health': 'Connexion et état',
  'now.syncLabel': 'Synchronisation',
  'now.actionNeeded': 'Action requise',
  'now.profileLabel': 'Profil',
  'now.profileBase': 'Configuration de base',
  'now.profileFailed': 'Impossible de changer de profil. Réessayez.',
  'now.historyOffTitle': 'L’historique est désactivé',
  'now.historyOffBody': 'Conservez une trace de ce qui a été publié et pourquoi, puis consultez-la dans l’historique.',
  'now.historyOffAction': 'Ouvrir les paramètres',

  // ── sources (V6-15) ───────────────────────────────────────────────
  'sources.label': 'Source',
  'sources.chipAria': '{label} : {detail}',
  'sources.spotify': 'Spotify',
  'sources.system': 'Cet ordinateur',
  'sources.systemWindows': 'Cet ordinateur · session multimédia Windows',
  'sources.systemMpris': 'Cet ordinateur · MPRIS',
  'sources.stateChecking': 'Vérification…',
  'sources.stateUnknown': 'Non vérifiée',
  'sources.stateReady': 'Prête',
  'sources.stateNoSession': 'Aucune session multimédia',
  'sources.stateNoActiveSession': 'Aucune session multimédia active',
  'sources.stateUnsupported': 'Non disponible',
  'sources.stateNotConfigured': 'Non configurée',
  'sources.stateError': 'Indisponible',
  'sources.playerCount_one': '{count} session multimédia',
  'sources.playerCount_other': '{count} sessions multimédia',
  'sources.playerCount_few': '{count} sessions multimédia',
  'sources.playerCountInactive_one': '{count} session enregistrée, aucune active',
  'sources.playerCountInactive_other': '{count} sessions enregistrées, aucune active',
  'sources.playerCountInactive_few': '{count} sessions enregistrées, aucune active',
  'rules.editRule': 'Modifier',
  'rules.untitledTrackRule': 'Règle de titre sans nom',
  'rules.editorAddQuietTitle': 'Ajouter des heures calmes',
  'rules.editorEditQuietTitle': 'Modifier les heures calmes',
  'rules.editorAddTrackRuleTitle': 'Ajouter une règle de titre',
  'rules.editorEditTrackRuleTitle': 'Modifier la règle de titre',
  'rules.editorApply': 'Enregistrer la règle',
  'rules.editorCancel': 'Annuler',
  'rules.editorClose': 'Fermer l’éditeur',
  'rules.replacementLabel': 'Statut à publier à la place',
  'rules.pausedStatusLabel': 'Texte de statut en pause',
  'rules.stoppedStatusLabel': 'Texte de statut à l’arrêt de la lecture',
  'settings.advancedSupportTitle': 'Journaux et diagnostics',
  'settings.advancedSupportHint': 'Ouvrez les journaux ou copiez un instantané de diagnostic pour un rapport de bogue.',
  'settings.advancedOpenLogs': 'Ouvrir les journaux',
  'settings.advancedOpenDiagnostics': 'Ouvrir les diagnostics',
  'settings.restoreDefaultsTitle': 'Rétablir les valeurs par défaut',
  'settings.restoreDefaultsHint': 'Rétablissez tous les réglages de cette page à leur valeur d’origine. Vos comptes restent connectés.',
  'settings.restoreDefaultsAction': 'Rétablir les valeurs par défaut',
  'settings.restoreDefaultsConfirm': 'Rétablir tous les réglages à leur valeur par défaut ? Vos modifications actuelles seront remplacées. L’apparence (thème, densité, langue) et les commutateurs de notifications s’appliquent immédiatement ; les autres réglages sont enregistrés lorsque vous choisissez Enregistrer les modifications.',
  'settings.restoreDefaultsConfirmAction': 'Oui, rétablir les valeurs par défaut',
  'settings.restoreDefaultsCancel': 'Annuler',
  'logs.searchPlaceholder': 'Rechercher dans les journaux',
  'logs.searchAria': 'Rechercher des entrées de journal',
  'logs.clearSearch': 'Effacer la recherche',
  'logs.refresh': 'Actualiser',
  'logs.refreshing': 'Actualisation…',
  'logs.loading': 'Chargement de l’historique…',
  'logs.loadError': 'Impossible de lire le fichier journal',
  'logs.loadErrorHint': 'Les entrées en direct continuent d’apparaître ci-dessous.',
  'logs.copyVisible': 'Copier les visibles',
  'logs.visibleCopied_one': '{count} ligne visible copiée.',
  'logs.visibleCopied_other': '{count} lignes visibles copiées.',
  'logs.visibleCopied_few': '{count} lignes visibles copiées.',
  'logs.visibleCopyFailed': 'Impossible de copier les lignes visibles.',
  'logs.copyVisibleHint': '« Copier les visibles » contient les lignes affichées ; « Copier le snapshot » est la copie d’assistance expurgée.',
  'logs.noMatches': 'Aucune entrée ne correspond à ces filtres',
  'logs.noMatchesHint': 'Effacez la recherche ou choisissez un autre niveau.',
  'logs.clearFilters': 'Effacer les filtres',
  'logs.matches_one': '{count} correspondance',
  'logs.matches_other': '{count} correspondances',
  'logs.matches_few': '{count} correspondances',
  'diagnostics.refresh': 'Actualiser les diagnostics',
  'diagnostics.copyGroup': 'Copier {group}',
  'diagnostics.groupCopied': '{group} copié dans le presse-papiers.',
  'diagnostics.groupCopyFailed': 'Impossible de copier {group}.',
  'diagnostics.settings': 'Réglages',
  'diagnostics.sync': 'Synchronisation',
  'diagnostics.privacyTitle': 'Ce que contient ce snapshot',
  'diagnostics.privacyIncluded': 'Inclus : versions de l’application, de Tauri, du système et de l’installation, un résumé des réglages, les indicateurs de connexion et de trousseau, l’état de synchronisation et la fin expurgée du journal.',
  'diagnostics.privacyExcluded': 'Jamais inclus : jetons d’accès ou de rafraîchissement, secret client Spotify, clé de chiffrement des jetons, historique d’écoute ou chemins de fichiers complets.',
  'diagnostics.privacyRedaction': 'La fin du journal et tous les chemins passent par l’expurgation et le nettoyage des chemins côté backend avant que cette page ou « Enregistrer dans un fichier » ne les voie.',
  'about.licenseLabel': 'Licence',
  'about.licenseValue': 'MIT',
  'about.creditsTitle': 'Crédits',
  'about.creditsBody': 'Développé par Jack Lee et des contributeurs, avec des logiciels libres listés dans les remerciements.',
  'about.acknowledgements': 'Remerciements',
  'about.license': 'Licence',
  'about.linksAria': 'Liens du projet',
  'reconnect.manage': 'Gérer dans les réglages',
  'reconnect.disconnectTitle': 'Données de connexion enregistrées',
  'reconnect.disconnectDescription': 'Supprime les données de connexion Spotify et Microsoft enregistrées sur cet appareil.',
  'reconnect.disconnectConfirm': 'Cela déconnecte Spotify et Microsoft Teams et supprime les jetons enregistrés. Vous devrez vous reconnecter.',
  'reconnect.disconnectAction': 'Déconnecter les comptes',
  'reconnect.disconnectDone': 'Données de connexion supprimées. Reconnectez-vous pour reprendre la synchronisation.',
  'reconnect.disconnectFailed': 'Impossible de supprimer les données de connexion — {error}',
  'update.channelStable': 'Canal stable',
  'update.channelBeta': 'Canal bêta',
  'update.versionPair': 'v{current} → v{next}',
  'update.releaseNotes': 'Notes de version',

};
