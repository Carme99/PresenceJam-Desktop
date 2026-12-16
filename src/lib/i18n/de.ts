/**
 * C6 i18n foundation (docs/scope-3.3.md §C6) — German dictionary.
 * Typed against `Dict`, so every English key must be present.
 */

import type { Dict } from './en';

export const de: Dict = {
  // ── common ────────────────────────────────────────────────────────
  'common.back': 'Zurück',
  'common.backToDashboard': 'Zurück zum Dashboard',
  'common.checkNow': 'Anmeldestatus prüfen',
  'common.connected': 'Verbunden',
  'common.dismiss': 'Ausblenden',
  'common.openSignInPage': 'Öffnen Sie die Microsoft-Anmeldeseite:',
  'common.enterCodeWhenAsked': 'Geben Sie diesen Code ein, wenn Sie dazu aufgefordert werden:',
  'common.moreActions': 'Weitere Aktionen',
  'common.launchAtLogin': 'Bei der Anmeldung starten',
  'common.loading': 'Wird geladen…',
  'common.notConnected': 'Nicht verbunden',
  'common.reconnecting': 'Neuverbindung…',
  'common.reconnect': 'Erneut verbinden',
  'common.retry': 'Wiederholen',
  'common.bootFailed': 'App-Status konnte nicht geladen werden.',
  'common.resetToDefault': 'Auf Standard zurücksetzen',
  'common.themeToggle': 'Design umschalten',
  'common.waiting': 'Warten…',
  'common.waitingForSignIn': 'Warten auf Anmeldung…',
  // Best-effort translation (no native review yet) — see wave/slice-e PR body.
  'common.codeExpiresIn': 'Code läuft in {time} ab',
  'common.codeExpired': 'Dieser Code ist abgelaufen — er kann nicht mehr verwendet werden.',
  'common.getNewCode': 'Neuen Code anfordern',
  'common.yes': 'Ja',
  'common.no': 'Nein',
  'common.tagline': 'Spotify → Teams-Status',

  // ── dashboard ─────────────────────────────────────────────────────
  'dashboard.spotifyOff': 'Spotify aus',
  'dashboard.teamsOff': 'Teams aus',
  'dashboard.syncing': 'Synchronisierung',
  'dashboard.logsDetachedTitle': 'Protokolle (abgekoppelt — klicken zum Fokussieren)',
  'dashboard.logsTitle': 'Protokolle',
  'dashboard.logsDetachedAria': 'Protokolle (in separatem Fenster abgekoppelt)',
  'dashboard.openLogsAria': 'Protokolle öffnen',
  'dashboard.diagnostics': 'Diagnose',
  'dashboard.openDiagnosticsAria': 'Diagnose öffnen',
  'dashboard.settingsDetachedTitle': 'Einstellungen (abgekoppelt — klicken zum Fokussieren)',
  'dashboard.settings': 'Einstellungen',
  'dashboard.settingsDetachedAria': 'Einstellungen (in separatem Fenster abgekoppelt)',
  'dashboard.openSettingsAria': 'Einstellungen öffnen',
  'dashboard.about': 'Über',
  'dashboard.aboutAria': 'Über PresenceJam',
  'dashboard.pauseSync': 'Synchronisierung pausieren',
  'dashboard.resumeSync': 'Synchronisierung fortsetzen',
  'dashboard.presenceGated': 'Status pausiert — Sie sind beschäftigt, in einem Anruf oder präsentieren',
  'dashboard.setupRequired': 'Einrichtung erforderlich',
  'dashboard.setupHint':
    'Verbinden Sie Spotify und Microsoft Teams, damit Ihre aktuell gespielten Titel Ihren Teams-Status steuern können.',
  'dashboard.continueSetup': 'Einrichtung fortsetzen',
  'dashboard.playing': 'Spielt',
  'dashboard.paused': 'Pausiert',
  'dashboard.liveStreamAria': 'Live-Stream — Position unbekannt',
  'dashboard.yourTeamsStatus': 'Ihr Teams-Status',
  'dashboard.nothingPlaying': 'Keine Wiedergabe',
  'dashboard.nothingPlayingHint':
    'Spielen Sie etwas auf Spotify ab — es erscheint in Ihrem Teams-Status.',
  'dashboard.syncCrashed':
    'Die Synchronisierung wurde unerwartet beendet. Drücken Sie Fortsetzen (▶), um sie neu zu starten.',
  'dashboard.credentialCheckFailed':
    'Ihre Anmeldedaten konnten nicht geprüft werden. Prüfen Sie Ihre Verbindung und versuchen Sie es erneut.',
  'dashboard.syncToggleFailed':
    'Die Synchronisierung konnte nicht gestartet/gestoppt werden. Versuchen Sie es erneut — bleibt das Problem, öffnen Sie die Diagnose über die Dashboard-Kopfzeile.',
  'dashboard.statusNotConfigured': 'Nicht konfiguriert',
  'dashboard.statusNoTrack': 'Kein Titel wird abgespielt',
  'dashboard.live': 'Live',
  'dashboard.refreshStatus': 'Status aktualisieren',
  'dashboard.refreshing': 'Wird aktualisiert…',
  'dashboard.refreshFailed':
    'Status konnte nicht aktualisiert werden. Bitte versuchen Sie es erneut.',
  'dashboard.refreshAria': 'Teams-Status jetzt aktualisieren',

  // ── logs ──────────────────────────────────────────────────────────
  'logs.title': 'Protokolle',
  'logs.filterAria': 'Protokollebenen-Filter',
  'logs.level.all': 'Alle',
  'logs.level.trace': 'Trace',
  'logs.level.debug': 'Debug',
  'logs.level.info': 'Info',
  'logs.level.warning': 'Warnung',
  'logs.level.error': 'Fehler',
  'logs.count_one': '{count} Eintrag',
  'logs.count_other': '{count} Einträge',
  // #1154: `{key}_few` — German has no CLDR `few`; mirrors `_other` for
  // Dict parity (only Polish selects `few` of the eight).
  'logs.count_few': '{count} Einträge',
  'logs.showingOf': '{shown} von {total} angezeigt',
  'logs.jumpToLatest': 'Zum Neuesten springen',
  'logs.popOut': 'Abkoppeln',
  'logs.clear': 'Leeren',
  'logs.openFolder': 'Ordner öffnen',
  'logs.empty': 'Noch keine Protokolleinträge',
  'logs.emptyHint':
    'Live-Einträge erscheinen hier, sobald die Synchronisierung läuft und Spotify spielt.',

  // ── settings ──────────────────────────────────────────────────────
  'settings.title': 'Einstellungen',
  'settings.popBackIn': 'Wieder andocken',
  'settings.popOutActionTitle': 'In ein eigenes Fenster abkoppeln',
  'settings.unsavedChanges': 'Ungespeicherte Änderungen',
  'settings.sectionSpotify': 'Spotify',
  'settings.sectionTeams': 'Microsoft Teams',
  'settings.sectionPresence': 'Präsenz',
  'settings.sectionStatusFormat': 'Statusformat',
  'settings.sectionPolling': 'Sync-Häufigkeit',
  'settings.sectionNotifications': 'Benachrichtigungen',
  'settings.sectionAppearance': 'Erscheinungsbild',
  'settings.sectionConnections': 'Verbindungen',
  'settings.sectionRules': 'Regeln',
  'settings.sectionAdvanced': 'Erweitert',
  'settings.sectionsAria': 'Einstellungsbereiche',
  'settings.connectionRequired': 'Erforderlich',
  'settings.connectionOptional': 'Optional',
  'settings.teamsRequiredHint':
    'Erforderlich. Verbinde dein Microsoft-365-Konto, damit PresenceJam deinen Teams-Status setzen kann.',
  'settings.spotifyOptionalHint':
    'Optional. Verbinde Spotify, damit PresenceJam anzeigen kann, was du hörst.',
  'settings.platformWindowsOnly': 'Nur unter Windows verfügbar.',
  'settings.clientId': 'Client-ID',
  'settings.clientIdPlaceholder': 'Spotify-Client-ID eingeben',
  'settings.clientSecret': 'Client-Secret',
  'settings.secretStoredHint':
    'Wird sicher im Schlüsselbund Ihres Betriebssystems gespeichert. Zum Ersetzen kehren Sie zum Dashboard zurück und wählen Sie „Einrichtung fortsetzen“.',
  'settings.secretNotConfigured': 'Nicht konfiguriert.',
  'settings.runOnboarding': 'Onboarding starten',
  'settings.toSetUpSpotify': 'um Spotify einzurichten.',
  'settings.reconnectSpotify': 'Spotify neu verbinden',
  'settings.completeAuthInBrowser':
    'Schließen Sie die Authentifizierung im Browser ab.',
  'settings.playbackScopeBanner':
    'Spotify hat Wiedergabesteuerungen hinzugefügt. Klicken Sie neben dieser Meldung auf „Erneut verbinden“, um sie zu aktivieren.',
  'settings.spotifySecretConflict':
    'Das Client-Secret in der Konfigurationsdatei weicht vom Schlüsselbund-Eintrag ab. Spotify neu verbinden, um das Problem zu beheben.',
  'settings.teamsAuthHint':
    'Die Teams-Authentifizierung verwendet Ihr Microsoft-365-Konto. Keine zusätzliche Konfiguration erforderlich.',
  'settings.presenceScopeBanner':
    'Teams hat Besprechungs-/Anruferkennung hinzugefügt. Klicken Sie neben dieser Meldung auf „Erneut verbinden“, um sie zu aktivieren.',
  'settings.availabilitySyncLabel':
    '„Verfügbar“ beim Hören anzeigen',
  'settings.availabilitySyncHint':
    'Standardmäßig aus. Wenn aktiviert, zeigt Teams „Verfügbar“ (statt „Beschäftigt“), während Musik spielt. Hinweis: Bei Anrufen und Besprechungen zeigt Teams weiterhin „Beschäftigt“.',
  'settings.presenceGateLabel':
    'Status bei Besprechungen/Anrufen/Nicht-stören pausieren',
  'settings.presenceGateHint':
    'Standardmäßig an. Überspringt das Schreiben Ihres Spotify-Status, während Teams meldet, dass Sie beschäftigt, in einer Besprechung, in einem Anruf oder beim Präsentieren sind.',
  'settings.formatTemplate': 'Formatvorlage',
  'settings.formatTemplatePlaceholder': '🎵 {artist} - {track} 🎧',
  'settings.livePreview': 'Live-Vorschau',
  'settings.placeholdersHint':
    'Verfügbare Platzhalter: {artist}, {track}, {album}, {emoji}, {device}, {playlist} (oder {context}), {progress}, {shuffle}, {repeat}. Shuffle und Repeat zeigen 🔀/🔁 nur, wenn sie aktiv sind.',
  'settings.profanityFilterLabel': 'Vulgärsprache im Status filtern',
  'settings.placeholderTextLabel': 'Platzhaltertext',
  'settings.placeholderTextHint':
    'Verwenden Sie {emoji} für den Wiedergabestatus (🎵 spielt / ⏸ pausiert). Wird angezeigt, wenn vulgäre Sprache in Titelinformationen erkannt wird.',
  'settings.placeholderTextPlaceholder': 'Hört gerade Spotify',
  'settings.profaneSampleToggle': 'Vorschau mit vulgärem Beispieltitel',
  'settings.defaultIntervalLabel': 'Standardintervall: {seconds}s',
  'settings.minIntervalLabel': 'Mindestintervall (s)',
  'settings.maxIntervalLabel': 'Maximalintervall (s)',
  'settings.clampHint':
    'Das Mindestintervall überschreitet das Maximalintervall — das Maximum wird als {max}s gespeichert.',
  'settings.notificationsHint':
    'Jede aktivierte Klasse zeigt eine Systembenachrichtigung — beim ersten Mal fragt das System nach der Berechtigung.',
  'settings.themeLabel': 'Design',
  'settings.themeDark': 'Dunkel',
  'settings.themeLight': 'Hell',
  'settings.languageLabel': 'Sprache',
  'settings.saveChanges': 'Änderungen speichern',
  'settings.saving': 'Speichern…',
  'settings.saved': 'Einstellungen gespeichert.',
  'settings.failedToSave': 'Einstellungen konnten nicht gespeichert werden — Ihre Eingaben sind erhalten. Versuchen Sie es erneut.',
  'settings.openLogsFolder': 'Protokollordner öffnen',
  'settings.previewUnavailable': '(Vorschau nicht verfügbar)',

  // ── diagnostics ───────────────────────────────────────────────────
  'diagnostics.title': 'Diagnose',
  'diagnostics.localOnlyHint':
    'Rein lokale Momentaufnahme — kann gefahrlos einem Fehlerbericht beigelegt werden.',
  'diagnostics.copy': 'Diagnose kopieren',
  'diagnostics.saveToFile': 'In Datei speichern',
  'diagnostics.copied': 'Diagnose in die Zwischenablage kopiert.',
  'diagnostics.copyFailed':
    'Kopieren fehlgeschlagen — verwenden Sie stattdessen „In Datei speichern“.',
  'diagnostics.savedToDownloads':
    'Diagnose in Ihrem Downloads-Ordner gespeichert.',
  'diagnostics.saveFailed':
    'Speichern fehlgeschlagen — verwenden Sie stattdessen „Diagnose kopieren“.',
  'diagnostics.collecting': 'Diagnosedaten werden gesammelt…',
  'diagnostics.collectFailed':
    'Sammeln der Diagnosedaten fehlgeschlagen',
  'diagnostics.versions': 'Versionen',
  'diagnostics.configuration': 'Konfiguration',
  'diagnostics.connections': 'Verbindungen',
  'diagnostics.recentLogLines': 'Letzte Protokollzeilen',
  'diagnostics.app': 'PresenceJam',
  'diagnostics.tauri': 'Tauri',
  'diagnostics.os': 'Betriebssystem',
  'diagnostics.osRelease': 'Version',
  'diagnostics.installFlavor': 'Installationsart',
  'diagnostics.unknown': 'unbekannt',
  'diagnostics.spotifyClientId': 'Spotify-Client-ID',
  'diagnostics.redirectUri': 'Redirect-URI',
  'diagnostics.notSet': '(nicht gesetzt)',
  'diagnostics.clientSecretKeychain': 'Client-Secret im Schlüsselbund',
  'diagnostics.clearOnPause': 'Status bei Pause löschen',
  'diagnostics.profanityFilter': 'Vulgärsprachen-Filter',
  'diagnostics.extraProfanityWords': 'Zusätzliche Vulgärwörter',
  'diagnostics.startMinimized': 'Minimiert starten',
  'diagnostics.availabilitySync': 'Teams-Verfügbarkeits-Sync',
  'diagnostics.presenceGate': 'Präsenz-Sperre',
  'diagnostics.pollInterval': 'Abrufintervall (Standard/min/max)',
  'diagnostics.logging': 'Protokollierung',
  'diagnostics.loggingEnabled': 'aktiviert ({level})',
  'diagnostics.loggingDisabled': 'deaktiviert',
  'diagnostics.respectManualStatus': 'Manuellen Status respektieren',
  'diagnostics.gateOutOfOffice': 'Bei Abwesenheit pausieren',
  'diagnostics.locale': 'Gebietsschema',
  'diagnostics.updateChannel': 'Update-Kanal',
  'diagnostics.configSnoozed': 'Synchronisierung pausiert',
  'diagnostics.launchAtLogin': 'Bei der Anmeldung starten',
  'diagnostics.statusRules': 'Statusregeln',
  'diagnostics.statusRulesValue': '{quiet}/{quietTotal} Ruhezeiten, {rules}/{rulesTotal} Track-Regeln aktiv',
  'diagnostics.spotifyConnected': 'Spotify verbunden',
  'diagnostics.spotifyTokenExpires': 'Spotify-Token läuft ab',
  'diagnostics.teamsConnected': 'Teams verbunden',
  'diagnostics.teamsTokenExpires': 'Teams-Token läuft ab',
  'diagnostics.expired': '(abgelaufen)',
  'diagnostics.keychainSpotifySecret':
    'Schlüsselbund: Spotify-Secret vorhanden',
  'diagnostics.keychainEncryptionKey':
    'Schlüsselbund: Token-Verschlüsselungsschlüssel vorhanden',
  'diagnostics.tokensNeverIncluded':
    'Token-Werte sind nie enthalten — nur Ablaufzeitstempel und Präsenzflags.',
  'diagnostics.noLogLinesYet': 'Noch keine Protokollzeilen verfügbar.',
  'diagnostics.failedInstallTitle': 'Fehlgeschlagene Update-Installation',
  'diagnostics.failedInstallVersion': 'Version',
  'diagnostics.failedInstallError': 'Fehler',
  'diagnostics.failedInstallTimestamp': 'Versuch um',
  'diagnostics.failedInstallDismissFailed':
    'Der Eintrag zur fehlgeschlagenen Installation konnte nicht verworfen werden.',
  'diagnostics.resetTokenStorage': 'Lokalen Token-Speicher zurücksetzen',
  'diagnostics.resetTokenConfirm':
    'Dadurch werden tokens.json samt Hilfsdateien und der gespeicherte Token-Verschlüsselungsschlüssel gelöscht. Sie müssen sich danach erneut anmelden. Fortfahren?',
  'diagnostics.resetTokenDone': 'Token-Speicher zurückgesetzt. Melden Sie sich erneut an, um fortzufahren.',
  'diagnostics.resetTokenFailed': 'Zurücksetzen fehlgeschlagen — {error}',
  'diagnostics.syncRunning': 'Synchronisierung läuft',
  'diagnostics.syncSnoozed': 'Pausiert',
  'diagnostics.syncSnoozeMinutes': 'noch {minutes} Min.',
  'diagnostics.syncManualStatusBlocks': 'Manueller Status hält Schreibvorgänge zurück',
  'diagnostics.syncPresenceGateReason': 'Grund der Anwesenheitssperre',
  'diagnostics.syncTransientFailures': 'Aufeinanderfolgende Auth-Fehler',
  'diagnostics.syncNetworkFailures': 'Aufeinanderfolgende Netzwerkfehler',

  // ── reconnect ─────────────────────────────────────────────────────
  'reconnect.title': 'Erneut verbinden',
  'reconnect.description':
    'Die Synchronisierung braucht Ihre Aufmerksamkeit. Verbinden Sie sich unten neu, um fortzufahren.',
  'reconnect.missingCredentials': 'Fehlende Anmeldedaten',
  'reconnect.failed': 'Fehlgeschlagen',
  'reconnect.readyToReconnect': 'Bereit zur Neuverbindung',
  'reconnect.spotifyOk': 'Spotify erfolgreich neu verbunden.',
  'reconnect.spotifyNotConfigured':
    'Spotify-Anmeldedaten sind auf diesem Rechner nicht konfiguriert.',
  'reconnect.completeAuthInOpenedBrowser':
    'Schließen Sie die Authentifizierung im geöffneten Browserfenster ab.',
  'reconnect.tryAgain': 'Erneut versuchen',
  'reconnect.clickBelowSpotify':
    'Klicken Sie unten, um Ihr Spotify-Konto neu zu verbinden.',
  'reconnect.teamsOk': 'Teams erfolgreich neu verbunden.',
  'reconnect.clickBelowTeams':
    'Klicken Sie unten, um Ihr Microsoft-Teams-Konto neu zu verbinden.',
  'reconnect.tokenStorageUnusable': 'Ihre gespeicherten Anmeldedaten können nicht gelesen werden — der gespeicherte Token-Verschlüsselungsschlüssel ist unbrauchbar.',
  'reconnect.resetTokenStorage': 'Lokalen Token-Speicher zurücksetzen',
  'reconnect.resetTokenConfirm':
    'Dadurch werden tokens.json samt Hilfsdateien und der gespeicherte Token-Verschlüsselungsschlüssel gelöscht. Sie müssen sich danach erneut anmelden. Fortfahren?',
  'reconnect.resetTokenDone': 'Token-Speicher zurückgesetzt. Melden Sie sich unten erneut an, um fortzufahren.',
  'reconnect.resetTokenFailed': 'Zurücksetzen fehlgeschlagen — {error}',
  'reconnect.missingCredsTitle': 'Spotify-Anmeldedaten vergessen?',
  'reconnect.reenterCredsHint':
    'Sie müssen Ihre Client-ID und Ihr Client-Secret erneut eingeben.',
  'reconnect.goToFullSetup': 'Zur vollständigen Einrichtung',
  'reconnect.reconnectTeams': 'Teams neu verbinden',

  // ── about ─────────────────────────────────────────────────────────
  'about.version': 'Version {version}',
  'about.description':
    'Zeigt, was Sie auf Spotify hören, automatisch in Ihrem Microsoft-Teams-Status.',
  'about.statusSync': 'Status-Sync',
  'about.live': 'Live',
  'about.auth': 'Anmeldung',
  'about.authMethod': 'Spotify + Microsoft',
  'about.storage': 'Speicher',
  'about.osKeychain': 'Betriebssystem-Schlüsselbund',
  'about.githubRepo': 'GitHub-Repository',
  'about.releases': 'Veröffentlichungen',
  'about.reportIssue': 'Problem melden',

  // ── update banner ─────────────────────────────────────────────────
  'update.available': 'Update v{version} verfügbar',
  'update.stagedQuit':
    'v{version} wird installiert, wenn Sie PresenceJam beenden',
  'update.downloadFailed': 'Download fehlgeschlagen — {error}',
  'update.downloadAndInstall': 'Herunterladen und installieren',
  'update.downloading': 'Wird heruntergeladen…',
  'update.installOnQuit': 'Beim Beenden installieren',
  'update.preparing': 'Wird vorbereitet…',
  'update.dismissAria': 'Update-Banner ausblenden',
  'update.confirmQuitInstall':
    'v{staged} beim Beenden installieren? Aktuelle Version: v{current}.',
  'update.confirmQuitInstallUnknown': 'v{staged} beim Beenden installieren?',
  'update.stagedVsCurrent':
    'v{staged} wird beim Beenden installiert (aktuell v{current})',
  'update.staleSkipped':
    'v{staged} wurde übersprungen — Ihre aktuelle v{current} ist neuer.',
  'update.staleSkippedUnknown':
    'v{staged} wurde übersprungen — es ist nicht neuer als Ihre aktuelle Version.',
  'update.installAnyway': 'Trotzdem installieren',
  // #894: eine .deb-/.rpm-Installation wird über den Paketmanager aktualisiert,
  // nicht über den eingebauten Updater — das Release-Manifest bietet nur die
  // AppImage-Nutzlast, die kein dieser Installer anwenden kann. Das Banner zeigt
  // den Befehl statt einer Installations-Schaltfläche.
  'update.packageManagedDeb':
    'v{version} ist verfügbar. Diese Kopie wurde als .deb-Paket installiert — Updates kommen aus apt.',
  'update.packageManagedRpm':
    'v{version} ist verfügbar. Diese Kopie wurde als .rpm-Paket installiert — Updates kommen aus dnf.',
  'update.packageManagerInstallDeb': 'sudo apt install ./{file}',
  'update.packageManagerInstallRpm': 'sudo dnf install ./{file}',

  // ── onboarding ────────────────────────────────────────────────────
  'onboarding.stepOf': 'Schritt {step} von 2',
  'onboarding.step1Title': 'Wo soll zugehört werden?',
  'onboarding.step1Intro': 'PresenceJam liest, was gerade läuft, und spiegelt es in Ihren Microsoft Teams-Status. Wählen Sie, wo zugehört werden soll – später in den Einstellungen änderbar.',
  'onboarding.getCredentials': 'Ihre Spotify-Anmeldedaten abrufen',
  'onboarding.instruction1':
    'Öffnen Sie das Spotify-Entwickler-Dashboard und erstellen Sie eine App.',
  'onboarding.instruction2':
    'Fügen Sie unter „Redirect URIs“ presencejam://callback hinzu (damit weiß Spotify, wohin Sie zurückkehren).',
  'onboarding.instruction3':
    'Kopieren Sie die Client-ID und das Client-Secret aus den App-Einstellungen.',
  'onboarding.clientIdPlaceholder': '32-stellige Spotify-Client-ID',
  'onboarding.clientSecretPlaceholder': 'Spotify-Client-Secret',
  'onboarding.connectSpotify': 'Spotify verbinden',
  'onboarding.signInWaiting': 'Spotify-Anmeldung wartet…',
  'onboarding.manualUrlHint':
    'Schließen Sie die Anmeldung bei Spotify in Ihrem Browser ab und fügen Sie unten die vollständige Adresse aus der Adressleiste ein.',
  'onboarding.manualUrlLabel': 'Spotify-Weiterleitungs-URL',
  'onboarding.manualUrlPlaceholder': 'presencejam://callback?code=…',
  'onboarding.submitCode': 'Code übermitteln',
  'onboarding.connectedToSpotify': 'Mit Spotify verbunden',
  'onboarding.continue': 'Weiter →',
  'onboarding.step2Title': 'Microsoft Teams verbinden',
  'onboarding.step2Intro':
    'Wir verwenden den Gerätecode-Flow von Microsoft — einen einmaligen Code, den Sie auf einer Microsoft-Seite eingeben. Keine zusätzliche Einrichtung nötig.',
  'onboarding.startMicrosoftSignIn': 'Microsoft Teams verbinden',
  'onboarding.connectedToTeams': 'Mit Microsoft Teams verbunden',
  'onboarding.settingUp': 'Einrichtung läuft…',
  'onboarding.finishSetup': 'Einrichtung abschließen',
  'onboarding.sourceLegend': 'Wiedergabequelle',
  'onboarding.sourceSystemTitle': 'Dieser Computer',
  'onboarding.sourceSystemRecommended': 'Empfohlen',
  'onboarding.sourceSystemHint': 'Liest die Mediensitzung, die Ihr System bereits verwaltet (Windows SMTC oder Linux MPRIS). Kein Spotify-Konto nötig.',
  'onboarding.sourceSpotifyTitle': 'Spotify-Konto',
  'onboarding.sourceSpotifyOptional': 'Optional',
  'onboarding.sourceSpotifyHint': 'Nutzt Ihr Spotify-Konto über eine selbst registrierte Spotify-Entwickler-App. Eine Anmeldung ist nötig.',
  'onboarding.sourceHealthChecking': 'Dieser Computer wird geprüft…',
  'onboarding.sourceHealthReady': 'Bereit — eine Mediensitzung ist verfügbar.',
  'onboarding.sourceHealthNoSession': 'Gerade ist kein Player geöffnet. Kein Problem — wir prüfen weiter.',
  'onboarding.sourceHealthUnsupported': 'Dieser Computer kann hier nicht als Wiedergabequelle dienen: Die System-Mediensitzung gibt es nur unter Windows und Linux.',
  'onboarding.sourceHealthError': 'Die System-Mediensitzung konnte nicht gelesen werden: {detail}',
  'onboarding.sourceHealthUnavailable': 'Die Mediensitzung dieses Computers konnte nicht geprüft werden.',
  'onboarding.spotifySourceReady': 'Spotify ist eingerichtet und verbunden.',
  'onboarding.spotifySourceNotConfigured': 'Spotify ist noch nicht eingerichtet — fügen Sie unten Ihre Zugangsdaten hinzu.',
  'onboarding.copyCode': 'Code kopieren',
  'onboarding.copyCodeCopied': 'Code in die Zwischenablage kopiert',
  'onboarding.copyCodeFailed': 'Der Code konnte nicht kopiert werden — markieren Sie ihn oben und kopieren Sie ihn manuell.',
  'onboarding.testStatus': 'Status testen',
  'onboarding.testingStatus': 'Wird getestet…',
  'onboarding.testReadOnlyNote': 'Nur eine Vorschau — es wird nichts an Teams gesendet und nichts gespeichert.',
  'onboarding.testOkTitle': 'PresenceJam würde diesen Status setzen:',
  'onboarding.testNoTrack': 'Es wird gerade nichts abgespielt, daher würde kein Status gesetzt.',
  'onboarding.testPausedTitle': 'Die Wiedergabe ist pausiert. PresenceJam würde setzen:',
  'onboarding.testPausedNothing': 'Die Wiedergabe ist pausiert und das Löschen beim Pausieren ist aus, daher würde nichts gesetzt.',
  'onboarding.testSuppressed': 'Eine Statusregel unterdrückt Ihren Status gerade ({reason}) — es würde nichts gesetzt.',
  'onboarding.testReasonQuietHours': 'Ruhezeiten',
  'onboarding.testReasonTrackRule': 'eine Titelregel',
  'onboarding.testReasonOther': 'eine lokale Regel',
  'onboarding.testSourceUnavailable': 'Die gewählte Wiedergabequelle ist nicht verfügbar. Verbinden oder konfigurieren Sie sie oder ändern Sie die Wiedergabequelle in den Einstellungen.',
  'onboarding.testTeamsNotConnected': 'Verbinden Sie oben Microsoft Teams und testen Sie dann erneut.',
  'onboarding.testError': 'Der Statustest ist fehlgeschlagen: {detail}',

  // ── validation / errors ───────────────────────────────────────────
  'validation.clientIdRequired': 'Die Spotify-Client-ID ist erforderlich.',
  'validation.clientIdFormat':
    'Die Spotify-Client-ID muss genau 32 hexadezimale Zeichen lang sein.',
  'validation.clientSecretRequired':
    'Das Spotify-Client-Secret ist erforderlich.',
  'validation.clientSecretTooShort':
    'Dieses Client-Secret sieht zu kurz aus — es sollte mindestens 32 Zeichen haben. Prüfen Sie, ob beim Kopieren etwas fehlt.',
  'validation.noCodeInUrl':
    'Diese URL enthält keinen Anmeldecode — fügen Sie die vollständige Adresse aus der Adressleiste Ihres Browsers ein, nachdem Spotify Sie weitergeleitet hat.',
  'validation.connectBothFirst':
    'Bitte verbinden Sie sowohl Spotify als auch Teams, bevor Sie die Einrichtung abschließen.',
  'validation.teamsRequired': 'Verbinden Sie Microsoft Teams, um die Einrichtung abzuschließen.',
  'validation.spotifyRequired': 'Verbinden Sie zuerst Spotify oder ändern Sie die Wiedergabequelle.',
  'validation.sourceUnavailable': 'Die System-Mediensitzung ist auf dieser Plattform nicht verfügbar. Wählen Sie stattdessen Spotify-Konto.',
  'validation.setupFailed': 'Einrichtung fehlgeschlagen: {error}',

  // ── routes / chrome ───────────────────────────────────────────────
  'routes.skipToMainContent': 'Zum Hauptinhalt springen',
  'routes.unknownPane': 'Unbekannter Bereich: {pane}',

  // ── feat/45-features: status rules (#432) + support snapshot (#434) ──
  'rules.sectionTitle': 'Statusregeln',
  'rules.sectionHint':
    'Ruhezeiten und Track-Regeln unterdrücken die Teams-Statusmeldung über denselben Anwesenheits-Gate-Pfad — eine abgelaufene Regel wird automatisch mitten im Track gepostet.',
  'rules.quietHoursLabel': 'Ruhezeiten',
  'rules.noQuietHours': 'Keine Ruhezeiten definiert — der Status wird zu allen Zeiten synchronisiert.',
  'rules.quietStart': 'Beginn der Ruhezeit',
  'rules.quietEnd': 'Ende der Ruhezeit',
  'rules.quietDays': 'Aktive Tage (nichts gewählt = jeden Tag)',
  'rules.dayEveryDay': 'Jeden Tag',
  'rules.day1': 'Mo',
  'rules.day2': 'Di',
  'rules.day3': 'Mi',
  'rules.day4': 'Do',
  'rules.day5': 'Fr',
  'rules.day6': 'Sa',
  'rules.day7': 'So',
  'rules.addQuietHours': 'Ruhezeit hinzufügen',
  'rules.trackRulesLabel': 'Track-Regeln',
  'rules.noTrackRules': 'Keine Track-Regeln definiert — alle Tracks werden normal synchronisiert.',
  'rules.artistPlaceholder': 'Interpret enthält…',
  'rules.trackPlaceholder': 'Titel enthält…',
  'rules.replacementPlaceholder': 'Stattdessen posten (leer = unterdrücken)',
  'rules.addTrackRule': 'Track-Regel hinzufügen',
  'rules.removeRule': 'Entfernen',
  'rules.ruleEnabled': 'Aktiviert',
  'logs.copySnapshot': 'Snapshot kopieren',
  'logs.snapshotCopied': 'Geschwärzter Snapshot in die Zwischenablage kopiert.',
  'logs.snapshotCopyFailed': 'Der Snapshot konnte nicht kopiert werden.',
  'logs.openFolderError':
    'Der Protokollordner konnte nicht geöffnet werden. Möglicherweise existiert er noch nicht — starten Sie die App neu, um ihn anzulegen.',
  // 4.6 additions
  'dashboard.availabilityListening': 'Wird gehört (verfügbar)',
  'dashboard.availabilityCleared': 'Verfügbarkeit zurückgesetzt',
  'settings.saveAndLeave': 'Speichern und verlassen',
  'settings.discardChanges': 'Änderungen verwerfen',
  'settings.stayHere': 'Hier bleiben',
  'settings.notificationsDenied':
    'Benachrichtigungen sind im System blockiert. Erlauben Sie sie in den Systemeinstellungen und aktivieren Sie die Option erneut.',
  'diagnostics.expiryBuffer': 'Puffer vor Token-Ablauf',
  'diagnostics.teamsRefreshTokenPresent': 'Teams-Aktualisierungstoken gespeichert',
  'reconnect.restartSignIn': 'Anmeldung neu starten',
  'update.stagingProgress': 'Update wird vorbereitet — {percent} %',
  'update.cancelStage': 'Abbrechen',
  'onboarding.submitting': 'Wird übermittelt…',
  'settings.episodeFormatHint':
    'Podcasts und Hörbücher nutzen eine eigene Vorlage – 🎙️ {show} - {episode} – Ihre Musikvorlage oben wird dafür nicht verwendet.',
  'reconnect.keychainUnavailableBadge':
    'Schlüsselbund nicht verfügbar',
  'reconnect.keychainUnavailableHint':
    'PresenceJam konnte Ihr gespeichertes Spotify-Client-Geheimnis nicht lesen: Der Systemschlüsselbund ist gesperrt oder fehlt. Entsperren Sie ihn (oder installieren Sie einen Secret-Service-Anbieter wie gnome-keyring) und versuchen Sie es erneut — das Geheimnis ist weiterhin gespeichert, Sie müssen Spotify also nicht erneut einrichten.',
  'settings.secretKeychainUnavailable':
    'Systemschlüsselbund nicht verfügbar — er ist möglicherweise gesperrt oder fehlt. Entsperren Sie ihn (oder installieren Sie einen Secret-Service-Anbieter), um Ihr gespeichertes Geheimnis zu verwenden; es ist weiterhin gespeichert.',
  'diagnostics.quarantineTitle': 'Einstellungen wurden zurückgesetzt',
  'diagnostics.quarantineBodyNow':
    'PresenceJam konnte Ihre Einstellungsdatei nicht lesen und hat deshalb jede Einstellung auf ihren Standardwert zurückgesetzt.',
  'diagnostics.quarantineBodyEarlier':
    'Ein früherer Start konnte Ihre Einstellungsdatei nicht lesen und hat sie auf ihre Standardwerte zurückgesetzt.',
  'diagnostics.quarantineBackupPresent':
    'Das unlesbare Original wurde neben Ihrer Einstellungsdatei als {name} aufbewahrt, sodass die darin enthaltenen Werte wiederhergestellt werden können.',
  'diagnostics.quarantineBackupMissing':
    'Das unlesbare Original liegt weiterhin neben Ihrer Einstellungsdatei als config.json.',
  'diagnostics.quarantineWhere':
    'Beide Dateien liegen im Ordner PresenceJam in Ihrem Benutzer-Konfigurationsordner – die Sicherung neben config.json.',
  // 4.6 additions (presence rules #634/#635/#636/#637 + #538 consumption sites)
  'rules.replacementClampHint':
    'Der Ersatzstatus ist auf {max} Zeichen begrenzt; der Rest wird nicht gepostet.',
  'rules.presenceLabel': 'Präsenz, solange diese Regel gilt',
  'rules.presenceNone': 'Präsenz nicht ändern',
  'rules.presenceHint':
    'Eine Regel kann die Teams-Verfügbarkeit/-Aktivität setzen, aber nur wenn „Verfügbarkeits-Sync“ aktiv ist; sie überschreibt nie einen Anruf, ein Meeting oder einen selbst gesetzten Status.',
  'settings.respectManualStatusLabel': 'Einen selbst gesetzten Status nie überschreiben',
  'settings.respectManualStatusHint':
    'Nutzt die Präsenzabfrage, die das Gate ohnehin durchführt — kein zusätzlicher Aufruf. Der Text bleibt erhalten, bis Sie ihn ändern oder er abläuft.',
  'settings.gateOutOfOfficeLabel': 'Pausieren, wenn ich abwesend bin',
  'settings.gateOutOfOfficeHint':
    'Überspringt die Statusaktualisierung, solange Ihre Teams-Abwesenheit aktiv ist. Eine Titelregel mit eigener Präsenzaktion hat Vorrang.',
  // Issue #872: das Gate auf Betriebssystem-Ebene (Vollbild-App,
  // Präsentation, Windows-Fokus-Assistent „Ruhezeit“). Standardmäßig
  // AUS — das 4.7-Verhalten bleibt unverändert, bis der Nutzer es
  // aktiviert.
  'settings.gateWhenPresentingLabel': 'Pausieren, wenn ich präsentiere',
  'settings.gateWhenPresentingHint':
    'Überspringt die Statusaktualisierung, wenn das Betriebssystem eine Vollbild-App, eine Präsentation oder die Ruhezeit meldet. Linux/macOS melden dieses Signal nicht — der Schalter bleibt dort wirkungslos.',
  // Issue #873: das Idle-Gate. `0` (Standard) entspricht dem 4.7-Verhalten
  // — die App bewirbt weiterhin das Hören, bis der Nutzer es aktiviert.
  'settings.idleAwayLabel': 'Pausieren, wenn der Schreibtisch inaktiv ist',
  'settings.idleAwayHint':
    'Bewirbt den Spotify-Status nicht mehr, sobald der Schreibtisch für diese Anzahl Sekunden keine Tastatur- oder Maus-Eingaben hatte. 60–3600; 0 deaktiviert. Linux/macOS melden dieses Signal nicht.',
  'settings.extraWordsLabel': 'Eigene Wörter für den Filter',
  'settings.extraWordsHint':
    'Ein Wort oder Ausdruck pro Zeile. Es gelten dieselben Wortgrenzen wie für die eingebaute Liste.',
  'settings.extraWordsPlaceholder': 'Wort oder Ausdruck',
  'settings.extraWordsClampHint':
    'Nur die ersten {max} Einträge mit {chars} Zeichen bleiben erhalten — {kept} werden gefiltert.',
  'settings.pauseBackoffMaxLabel': 'Obergrenze für Pausen-Backoff (Sekunden)',
  'settings.pauseBackoffClampHint':
    'Erlaubt sind {min}–{max} Sekunden; verwendet werden {effective}.',
  'dashboard.presenceGatedQuietHours': 'Status pausiert — Ruhezeiten sind aktiv',
  'dashboard.presenceGatedTrackRule': 'Status pausiert — eine Titelregel greift',
  'dashboard.presenceGatedManualStatus':
    'Status pausiert — Sie haben eine Statusmeldung selbst gesetzt',
  'dashboard.presenceGatedOutOfOffice': 'Status pausiert — Sie sind abwesend',
  'dashboard.presenceGatedPresenting':
    'Status pausiert — Sie präsentieren oder sind in einer Vollbild-App',
  'dashboard.presenceGatedQuietTime': 'Status pausiert — der Fokus-Assistent ist aktiv',
  'dashboard.presenceGatedIdle': 'Status pausiert — Schreibtisch ist inaktiv',
  // 4.7.0 — S6 (tray localization)
  'settings.languageHint':
    'Gilt auch für das Tray-Menü und das native Anwendungsmenü.',
  // Best-effort translation (no native review yet) — see #984.
  'settings.languageFollowSystemLabel': 'Systemsprache folgen',
  'settings.languageFollowSystemHint':
    'Wenn aktiviert, wird die Sprachauswahl oben ignoriert: Die App übernimmt bei jedem Start die Sprache Ihres Betriebssystems. Nicht unterstützte Systemsprachen fallen weiterhin auf Englisch zurück.',

  // Issue #932: das Banner war bisher nur für Teams
  // (`settings.teamsPersistWarning`, mit #562 hinzugefügt). Der neue
  // Spotify-Spiegel liefert denselben Text mit einem `{provider}`-
  // Platzhalter — die Settings-Karte übergibt den Anzeigenamen
  // (`Microsoft Teams` oder `Spotify`), sodass ein Banner beide Anbieter
  // abdeckt.
  // #932 B3 (rework): „die {provider}-Sitzung“ wird mit `provider =
  // "Microsoft Teams"` zu „die Microsoft Teams-Sitzung“ — im Deutschen
  // verlangt ein zusammengesetztes Eigenname-Bindestrich (Genitiv- bzw.
  // Kompositabindung). Stattdessen wird der Anbietername mit „von“ an
  // „Sitzung“ angeschlossen: das gilt für „Microsoft Teams“ und für
  // „Spotify“ gleichermassen und vermeidet die Bindestrichfalle ohne
  // eine separate deutsche Anbieterform.
  'settings.authPersistWarning':
    'Angemeldet, aber dieses Gerät konnte die Sitzung von {provider} nicht speichern — sie funktioniert bis zum Beenden. {provider} erneut verbinden, um das Speichern zu wiederholen.',

  // 4.7.0 — S4 (rules engine)
  'rules.quietWindowHint':
    'Ruhezeiten laufen über Mitternacht — 22:00–07:00 gilt durch die Nacht. Jede Hälfte gehört zu der Nacht, in der sie beginnt: Ist nur Montag ausgewählt, gilt der Zeitraum von Montagnacht bis Dienstagmorgen. Eine Endzeit von 00:00 bedeutet Mitternacht (Tagesende), und gleicher Beginn und Schluss passen nie.',
  'rules.pausePollingLabel': 'Abfrage in diesem Zeitraum anhalten',
  'rules.pausePollingHint':
    'Während dieses Zeitraums wird Spotify gar nicht abgefragt — kein Status, kein Teams-Aufruf. Die Abfrage läuft automatisch weiter, sobald der Zeitraum endet.',
  'rules.trackRulesOrderHint':
    'Regeln werden von oben nach unten geprüft — die erste passende gewinnt. Ohne Wochentage gilt eine Regel jeden Tag; eine Endzeit von 00:00 bedeutet Tagesende, und gleicher Beginn und Schluss passen nie. Ein Zeitraum über Mitternacht gehört zu der Nacht, in der er beginnt: Ist nur Montag ausgewählt, gilt 22:00–07:00 von Montagnacht bis Dienstagmorgen.',
  'rules.ruleStart': 'Beginn des Regelzeitraums',
  'rules.ruleEnd': 'Ende des Regelzeitraums',
  'rules.ruleDays': 'Aktive Tage dieser Regel (keine Auswahl = jeden Tag)',
  'rules.moveRuleUp': 'Regel {n} nach oben verschieben',
  'rules.moveRuleDown': 'Regel {n} nach unten verschieben',
  'rules.manualStatusLabel': 'Statustext für Pause und Stopp',
  'rules.manualStatusHint':
    'Der Text, der als Teams-Status gepostet wird, wenn die Wiedergabe pausiert bzw. nichts läuft. Das Musik-Emoji wird automatisch vorangestellt; ein leeres Feld stellt den Standard wieder her.',
  'rules.pausedStatusPlaceholder': 'Pausiert',
  'rules.stoppedStatusPlaceholder': 'Nichts läuft auf Spotify',

  // 4.7.0 — S5 (Protokollrotation + Einstellungen exportieren/importieren)
  'settings.sectionLogging': 'Protokollierung',
  'settings.loggingEnabledLabel': 'Protokolldatei schreiben',
  'settings.logLevelLabel': 'Protokollstufe',
  'settings.logMaxSizeLabel': 'Maximale Protokolldateigröße (MB)',
  'settings.logKeepFilesLabel': 'Aufzubewahrende archivierte Protokolldateien',
  'settings.logRotationHint':
    'Größenlimit und Anzahl der archivierten Dateien gelten ab dem nächsten Start von PresenceJam. Die gerade geschriebene Datei zählt nicht dazu: Der Protokollordner enthält höchstens eine Datei mehr als die hier eingestellte Anzahl. Das Ausschalten der Protokollierung oder eine andere Stufe wirkt sofort.',
  'settings.sectionBackup': 'Sicherung',
  'settings.backupHint':
    'Exportieren schreibt eine Kopie dieser Einstellungen, die Sie aufbewahren oder auf einen anderen Rechner übertragen können. Ihr Spotify-Client-Geheimnis bleibt im Systemschlüsselbund und ist nie enthalten — eine Datei, die eines enthält, wird beim Import abgelehnt.',
  'settings.backupExport': 'Einstellungen exportieren…',
  'settings.backupImport': 'Einstellungen importieren…',
  'settings.backupExportDialogTitle': 'PresenceJam-Einstellungen exportieren',
  'settings.backupImportDialogTitle': 'PresenceJam-Einstellungen importieren',
  'settings.backupConfirmOverwrite':
    'Beim Import werden alle aktuellen Einstellungen ersetzt. Die aktuelle Datei bleibt daneben als config.json.bak erhalten. Fortfahren?',
  'settings.backupExported': 'Einstellungen exportiert nach {path}',
  'settings.backupImported': 'Einstellungen importiert aus {path}',
  'settings.backupError': 'Die Sicherungsaktion konnte nicht abgeschlossen werden: {error}',

  // 4.7.0 — S9 (issue #677: die Tray-Pause, „Sync pausieren für …“)
  'dashboard.snoozeChip': 'Pausiert — noch {remaining} (bis {time})',
  'dashboard.snoozeResume': 'Jetzt fortsetzen',
  'dashboard.snoozeResuming': 'Wird fortgesetzt…',
  'dashboard.snoozeResumeFailed':
    'Die Synchronisierung konnte nicht fortgesetzt werden. Die Pause bleibt gespeichert — bitte erneut versuchen.',
  // Issue #736: die Live-Region des Chips kündigt Start/Ende nur einmal an;
  // der sekündliche Countdown ist nicht mehr in der Live-Region.
  // Abgeschlossen (nicht Verlauf wie „wird fortgesetzt"): passt zur
  // englischen Vorlage „Sync resumed" und wird unmittelbar nach dem
  // Aufwecken gesprochen, nicht währenddessen.
  'dashboard.snoozeStatusEnd': 'Synchronisierung läuft wieder',

  // 4.7.0 — S7 notifications (#675)
  'settings.notificationsTrackChange': 'Benachrichtigen, wenn der Titel wechselt',
  'settings.notificationsSyncStopped':
    'Benachrichtigen, wenn die Synchronisierung von selbst stoppt',
  'settings.notificationsAuthRequired':
    'Benachrichtigen, wenn ich mich erneut bei Teams anmelden muss',
  'settings.notificationsUpdateStaged':
    'Benachrichtigen, wenn ein Update beim Beenden installiert wird',
  'notifications.syncStoppedTitle': 'PresenceJam hat die Synchronisierung beendet',
  'notifications.syncStoppedBody':
    'Die Statussynchronisierung wurde von selbst beendet. Öffnen Sie PresenceJam, um sie neu zu starten.',
  'notifications.authRequiredTitle': 'Teams-Anmeldung erforderlich',
  'notifications.authRequiredBody':
    'Ihre Teams-Sitzung ist abgelaufen. Melden Sie sich erneut an, damit Ihr Status synchron bleibt.',
  'notifications.updateStagedTitle': 'Update bereit',
  'notifications.updateStagedBody': 'PresenceJam {version} wird beim Beenden installiert.',
  // 4.7.0 — update channel (#678)
  'settings.sectionUpdates': 'Updates',
  'settings.updateChannelLabel': 'Versionskanal',
  'settings.updateChannelStable': 'Stabil',
  'settings.updateChannelBeta': 'Beta',
  'settings.updateChannelHint':
    'Beta-Builds verwenden den rollierenden Beta-Feed, wenn er verfügbar ist; fehlt er oder ist er nicht neuer, greift der Beta-Kanal auf die stabile Version zurück. Beta-Builds werden nur beim Beenden installiert.',
  'update.betaOnQuitOnly':
    'Beta-Kanal: Updates werden beim Beenden installiert — auf Beta gibt es keinen Download-und-Neustart-Pfad.',
  // 4.7.0 — S8 global hotkeys
  'settings.sectionShortcuts': 'Globale Tastenkürzel',
  'settings.shortcutsHint':
    'Diese funktionieren auch, wenn das Fenster ausgeblendet ist. Klicken Sie in ein Feld und drücken Sie die gewünschte Kombination — das Feld zeichnet auf, was Sie drücken, nicht was Sie tippen.',
  'settings.shortcutTogglePlayback': 'Wiedergabe umschalten',
  'settings.shortcutToggleSync': 'Synchronisierung pausieren oder fortsetzen',
  'settings.shortcutUnbound': 'Nicht belegt — klicken und Kombination drücken',
  'settings.shortcutClear': 'Löschen',
  'settings.shortcutRegistered': 'Aktiv',
  'settings.shortcutNotRegistered': 'Auf diesem Desktop nicht registriert',
  'settings.shortcutCaptureReleased':
    'Während der Aufzeichnung freigegeben — die aktuelle Belegung würde sonst ausgelöst',
  'settings.shortcutRejected': 'Nicht verwendbar: {reason}',
  'settings.shortcutRegistrationFailed':
    'Registrierung auf diesem Desktop fehlgeschlagen: {reason}',
  // Issue #968: typisierte Ursachencodes aus dem Rust-Validator. Die
  // Settings-Karte ordnet jede `kind` einem Wörterbucheintrag zu, so dass
  // die Ablehnungsmeldung lokalisiert ist; `shortcutReasonUnknown` zeigt den
  // Freitext des Backends bei wirklich fremden Ablehnungen (Compositor-/
  // App-eigene Kombinationen).
  'settings.shortcutReasonNotAKey': '„{accelerator}“ ist keine erkannte Tastenkombination',
  'settings.shortcutReasonConflict':
    'Steht im Konflikt mit der Belegung {other} — eine Kombination kann nicht zwei Aktionen auslösen',
  // Issue #810: eine einzelne Taste würde systemweit abgefangen.
  'settings.shortcutReasonNeedsModifier':
    '„{accelerator}“ braucht mindestens einen Modifikator — eine einzelne Taste würde in jeder Anwendung abgefangen',
  'settings.shortcutReasonAutostart':
    '„Bei der Anmeldung starten“ fehlgeschlagen: {cause}',
  'settings.shortcutReasonUnknown': '{message}',
  'settings.shortcutReasonX11Unavailable':
    'Globale Tastenkürzel benötigen auf diesem Desktop eine erreichbare X11-Anzeige',
  'settings.shortcutReasonWorkerUnavailable':
    'Der Worker für globale Tastenkürzel konnte nicht überprüft werden; Tastenkürzel sind nicht verfügbar',
  // 4.7.0 — S12 Hygiene (Design/Dichte)
  'settings.themeSystem': 'System',
  'settings.themeHint':
    '„System“ folgt der Darstellung Ihres Betriebssystems; Dunkel und Hell bleiben fest gewählt.',
  'settings.densityCompactLabel': 'Kompakte Abstände',
  'settings.densityHint': 'Verkleinert Abstände und Schriftgrößen. Unabhängig vom Design.',
  // --- 5.0 wave1 i18n-lib ---
  // Key requests routed through this slice's dictionaries.
  'update.stagingProgressLabel': 'Update wird vorbereitet',
  'rules.presenceAvailable': 'Verfügbar',
  'rules.presenceBusyCall': 'Beschäftigt — In einem Anruf',
  'rules.presenceBusyConference': 'Beschäftigt — In einer Telefonkonferenz',
  'rules.presenceAway': 'Abwesend',
  'rules.presenceDndPresenting': 'Nicht stören — Präsentiert',
  // --- 5.0 wave3 features-presence ---
  'dashboard.manualStatusTitle': 'Manueller Status',
  'dashboard.manualStatusPlaceholder': 'Status festlegen, den dein Team eine Weile sehen kann',
  'dashboard.manualStatusExpiryLabel': 'Läuft ab nach',
  'dashboard.manualStatusExpiry15': '15 Minuten',
  'dashboard.manualStatusExpiry30': '30 Minuten',
  'dashboard.manualStatusExpiry60': '1 Stunde',
  'dashboard.manualStatusExpiry120': '2 Stunden',
  'dashboard.manualStatusSet': 'Status festlegen',
  'dashboard.manualStatusClear': 'Status löschen',
  'dashboard.manualStatusActive': 'Aktiv bis {expiry}',
  'dashboard.manualStatusActiveEmpty': 'Aktiv (läuft bald ab)',
  'dashboard.manualStatusRecentTitle': 'Letzte Status',
  'dashboard.manualStatusRecentEmpty': 'Noch keine letzten Status',
  'dashboard.manualStatusFiltered': 'Status wurde durch deinen Profanity-Filter umgeschrieben',
  'dashboard.activityTitle': 'Aktivität',
  'dashboard.activityEmpty': 'Noch keine Entscheidungen — starte die Synchronisierung, um zu sehen, was deine App gewählt hat',
  'dashboard.volumeLabel': 'Lautstärke',
  'dashboard.volumeAria': 'Spotify-Lautstärkeregler',
  'dashboard.seekAria': 'Zum Springen klicken',
  'dashboard.seekUnavailableAria': 'Dieses Gerät unterstützt kein Springen',

  // --- 5.0 wave3 features-outlook ---
  'rules.importWorkingHours': 'Outlook-Arbeitszeiten importieren',
  'rules.importWorkingHoursHint': 'Liest deinen Arbeitszeiten-Tab und wandelt jede arbeitsfreie Zeit in eine Ruhezeitenregel um. Vorschau vor dem Übernehmen.',
  'rules.importWorkingHoursPreviewTitle': 'Outlook-Arbeitszeiten-Vorschau',
  'rules.importWorkingHoursApply': 'Diese Regeln übernehmen',
  'rules.importWorkingHoursReplace': 'Bestehende Ruhezeitenregeln ersetzen',
  'rules.importWorkingHoursCancel': 'Abbrechen',
  'rules.importWorkingHoursReplaceHint': 'Ersetzt deine bestehenden Ruhezeitenregeln durch den importierten Satz. Häkchen entfernen, um beide zu behalten.',
  'rules.importWorkingHoursDaysLabel': 'Outlook meldet {days} Arbeitstage von {start} bis {end}',
  'rules.importWorkingHoursDaysAllOff': 'Outlook meldet keine Arbeitstage — nichts zu importieren',

  // --- 5.0 wave3 features-gating ---

  // --- 5.0 wave3 features-profiles ---
  'rules.testTitle': 'Diese Regeln testen',
  'rules.testHint':
    'Tippe einen Beispieltrack, wähle eine Tagesminute und einen Wochentag — du siehst sofort, welche Regel (falls eine) ausgelöst würde.',
  'rules.testArtistLabel': 'Künstler',
  'rules.testTrackLabel': 'Titel',
  'rules.testAlbumLabel': 'Album (optional)',
  'rules.testShowLabel': 'Sendung / Podcast (optional)',
  'rules.testDeviceLabel': 'Spotify-Gerät (optional)',
  'rules.testPlaylistLabel': 'Playlist-URI (optional)',
  'rules.testDurationLabel': 'Dauer (mm:ss, optional)',
  'rules.testWeekdayLabel': 'Wochentag',
  'rules.testMinuteLabel': 'Tagesminute (HH:MM)',
  'rules.testRun': 'Test ausführen',
  'rules.testRunning': 'Läuft …',
  'rules.testSummaryNoMatch': 'Keine Regel würde auf diesen Track passen.',
  'rules.testSummaryRuleMatched': 'Regel {index} würde auslösen: {summary}',
  'rules.testStepMatched': 'passt',
  'rules.testStepNotMatched': 'passt NICHT',
  'rules.testStepReason': 'Grund: {reason}',
  'rules.testStepDisabled': 'Regel ist deaktiviert',
  'rules.testStepScheduleOutside': 'Zeitfenster enthält diese Tagesminute nicht',
  'rules.testStepNegated': 'Negate hat die Bedingungen umgekehrt',
  'rules.matchKindLabel': 'Vergleichsart',
  'rules.matchKindSubstring': 'Teilzeichenkette (Standard)',
  'rules.matchKindExact': 'Exakte Übereinstimmung',
  'rules.matchKindGlob': 'Glob-Muster',
  'rules.albumSubstringLabel': 'Album enthält …',
  'rules.showSubstringLabel': 'Sendung enthält …',
  'rules.deviceSubstringLabel': 'Gerät enthält …',
  'rules.playlistUriLabel': 'Playlist-URI enthält …',
  'rules.minDurationLabel': 'Mindestdauer (Sekunden)',
  'rules.negateLabel': 'Negate (passt, wenn die Bedingungen NICHT zutreffen)',
  'rules.actionLabel': 'Aktion',
  'rules.actionSuppress': 'Status unterdrücken',
  'rules.actionReplace': 'Status ersetzen durch …',
  'rules.actionSnoozeMinutes': 'Sync pausieren für Minuten …',
  'rules.actionProfile': 'Zu Profil wechseln …',
  'rules.actionPresence': 'Präsenzpaar setzen …',
  'rules.actionReplaceStatusPlaceholder': 'Statustext',
  'rules.actionSnoozePlaceholder': 'Minuten',
  'rules.actionProfilePlaceholder': 'Profilname',
  'rules.actionAvailabilityPlaceholder': 'Verfügbarkeit',
  'rules.actionActivityPlaceholder': 'Aktivität',
  'dashboard.gateWhyTitle': 'Warum ist der Status pausiert?',
  'dashboard.gateWhyShow': 'Warum anzeigen',
  'dashboard.gateWhyHide': 'Warum verbergen',
  'dashboard.gateWhyEmpty': 'Kein aktives Gate — der Status wird normal synchronisiert.',

  'profiles.sectionTitle': 'Präsenzprofile',
  'profiles.sectionHint':
    'Speichere eine benannte Überlagerung (Statusformat, Tore, Regeln) und wechsle sie per Tray, Hotkey oder CLI.',
  'profiles.empty': 'Keine Profile definiert.',
  'profiles.addProfile': 'Profil hinzufügen',
  'profiles.removeProfile': 'Entfernen',
  'profiles.activeProfileLabel': 'Aktives Profil',
  'profiles.activeProfileNone': 'Keines — Basiskonfiguration verwenden',
  'profiles.overlayStatusFormatLabel': 'Statusformat',
  'profiles.overlayClearOnPauseLabel': 'Status bei Pause löschen',
  'profiles.overlayAvailabilitySyncLabel': 'Verfügbarkeit mit Teams synchronisieren',
  'profiles.overlayGateOutOfOfficeLabel': 'Gate bei „Außer Haus“',
  'profiles.overlayGatePresentingLabel': 'Gate bei Vollbild-Apps',
  'profiles.overlayIdleAwayLabel': 'Nach Leerlauf nicht mehr anzeigen (Sekunden)',
  'profiles.overlayPreferredPresenceLabel': 'Bevorzugte Präsenz',
  'profiles.overlayRulesLabel': 'Teilmenge der Regeln',
  'profiles.overlayRulesHint': 'Ersetzt die Basisregelliste, solange dieses Profil aktiv ist.',
  'profiles.overlayNotificationsLabel': 'Benachrichtigungen',
  'profiles.profileNameLabel': 'Profilname',
  'profiles.profileNamePlaceholder': 'z. B. Fokus, Workout',
  'profiles.profileNameDuplicate': 'Ein Profil mit diesem Namen existiert bereits.',
  'profiles.profileNameTooLong': 'Profilnamen dürfen höchstens 32 Zeichen lang sein.',
  'profiles.profileNameMissing': 'Profilname darf nicht leer sein.',
  'profiles.activeProfileUnknown': 'Unbekanntes Profil — Basiskonfiguration bleibt aktiv.',
  'tray.profilesMenu': 'Präsenzprofile',
  'tray.profilesMenuNone': 'Keine Profile definiert',
  'tray.profilesMenuActivateBase': 'Basiskonfiguration verwenden',
  'cli.profileFlag': 'Auf ein benanntes Präsenzprofil wechseln und beenden.',
  'cli.profileActive': 'Aktives Profil ist jetzt „{name}".',
  'cli.profileUnknown': 'Kein Profil namens „{name}" — Basiskonfiguration bleibt aktiv.',
  'settings.shortcutToggleProfile': 'Präsenzprofile wechseln',

  // --- 5.0 wave3 playback-source ---
  'onboarding.playbackSourceMacNote':
    'Sie verwenden macOS — hier ist nur die Spotify-Wiedergabequelle verfügbar. Die System-Mediensitzungsquelle (Windows SMTC / Linux MPRIS) ist auf macOS nicht verfügbar, daher fällt PresenceJam automatisch auf Spotify zurück. Wechseln Sie zu Spotify, falls der Einrichtungsassistent jemals „kein Titel" meldet, obwohl in einer anderen App Musik abgespielt wird.',
  // --- #1120: der Einstiegstext der Stummschaltung ist zählabhängig. Eine
  // einminütige Stummschaltung meldete bislang "Sync für 1 Minuten
  // pausiert"; im Singular heißt es "Minute".
  'dashboard.snoozeStatusStart_one': 'Sync für {minutes} Minute pausiert',
  'dashboard.snoozeStatusStart_other': 'Sync für {minutes} Minuten pausiert',
  // #1154: wie oben — kein CLDR-`few`; spiegelt `_other` für Dict-Parität.
  'dashboard.snoozeStatusStart_few': 'Sync für {minutes} Minuten pausiert',

  // --- #739: Name der Ansicht für die Navigationsansage.
  'onboarding.title': 'Einrichtung',

  // --- #954 / P7: the compact header's abbreviated sync badge. The full
  // "Synchronisierung" / "Synchronisation" label ellipsises into an unreadable
  // fragment at the 400px minimum, and a second badge row is worse. "Sync" is
  // the established short form in all three locales.
  'dashboard.syncingShort': 'Sync',
  // --- #966 / #981 Settings draft actions ---
  'settings.revertChanges': 'Änderungen verwerfen',
  'rules.undoRemove': 'Entfernen rückgängig machen',

  // --- V6 Studio app shell + History view ---
  'shell.navLabel': 'Hauptnavigation',
  'shell.now': 'Jetzt',
  'shell.history': 'Verlauf',
  'shell.settings': 'Einstellungen',
  'shell.logs': 'Protokolle',
  'shell.diagnostics': 'Diagnose',
  'shell.about': 'Über',
  'shell.topStatusIdle': 'Ruhend',
  'shell.topStatusSyncing': 'Synchronisiert',
  'shell.topStatusGated': 'Angehalten',
  'shell.topStatusPaused': 'Pausiert',
  'shell.topStatusSnoozed': 'Stummgeschaltet',
  'history.title': 'Verlauf',
  'history.subtitle': 'Was du gehört hast, nach Tagen gruppiert und nur auf diesem Computer gespeichert.',
  'history.loading': 'Verlauf wird geladen…',
  'history.error': 'Verlauf konnte nicht geladen werden.',
  'history.errorDetails': 'Technische Details',
  'history.refreshError': 'Verlauf konnte nicht aktualisiert werden. Die zuletzt geladenen Titel werden angezeigt.',
  'history.retry': 'Erneut versuchen',
  'history.refresh': 'Aktualisieren',
  'history.unknownDay': 'Unbekanntes Datum',
  'history.emptyTitle': 'Noch nichts aufgezeichnet',
  'history.emptyBody': 'Sobald die Aufzeichnung aktiv ist, landet jeder Titel hier, nach Tagen gruppiert.',
  'history.goNow': 'Zu „Jetzt“',
  'history.disabledTitle': 'Verlauf ist aus',
  'history.disabledBody': 'PresenceJam kann ein privates Protokoll deiner Wiedergabe führen. Nichts wird aufgezeichnet, bis du es einschaltest, und es verlässt diesen Computer nie.',
  'history.disabledAction': 'Verlauf einschalten',
  'history.captureOffTitle': 'Aufzeichnung ist aus',
  'history.captureOffBody': 'Es werden keine neuen Titel aufgezeichnet. Alles bisher Aufgezeichnete bleibt erhalten.',
  'history.filtersTitle': 'Filter',
  'history.searchLabel': 'Suchen',
  'history.searchPlaceholder': 'Titel, Interpret oder Album',
  'history.rangeLabel': 'Zeitraum',
  'history.rangeAll': 'Gesamter Zeitraum',
  'history.range7': '7 Tage',
  'history.range30': '30 Tage',
  'history.sourceLabel': 'Quelle',
  'history.sourceAll': 'Alle Quellen',
  'history.sourceSpotify': 'Spotify',
  'history.sourceComputer': 'Dieser Computer',
  'history.sourceUnknown': 'Unbekannt',
  'history.filtersClear': 'Filter zurücksetzen',
  'history.filtersSummary': '{shown} von {total} Wiedergaben',
  'history.truncatedNote': 'Es werden die letzten {shown} von {total} aufgezeichneten Titeln angezeigt.',
  'history.noMatchesTitle': 'Keine Titel passen zu diesen Filtern',
  'history.noMatchesBody': 'Versuche eine andere Suche, einen längeren Zeitraum oder eine andere Quelle.',
  'history.statsLabel': 'Hörstatistik',
  'history.statsPlays': 'Wiedergaben',
  'history.statsPlaysAllDetail': 'alle aufgezeichnet',
  'history.statsPlaysDetail': 'von {total} aufgezeichnet',
  'history.statsArtists': 'Interpreten',
  'history.statsArtistsDetail': 'verschiedene',
  'history.statsTime': 'Hörzeit',
  'history.statsTimeDetail': 'aus {count} Titeln summiert',
  'history.statsTimeUnknown': 'keine Dauern gemeldet',
  'history.statsBusiestDay': 'Aktivster Tag',
  'history.statsBusiestDayNone': 'noch keine Wiedergaben',
  'history.playCount_one': '{count} Wiedergabe',
  'history.playCount_other': '{count} Wiedergaben',
  'history.playCount_few': '{count} Wiedergaben',
  'history.durationHours': '{hours} Std. {minutes} Min.',
  'history.durationMinutes': '{minutes} Min.',
  'history.durationUnderMinute': 'unter einer Minute',
  'history.timelineTitle': 'Zeitverlauf',
  'history.recapTitle': 'Diese Woche',
  'history.recapPlays': 'Wiedergaben',
  'history.recapPlaysDetail': 'diese Woche',
  'history.recapLoadedNote': 'Die Summen umfassen nur die {shown} geladenen Wiedergaben von {total} aufgezeichneten.',
  'history.recapTime': 'Hörzeit',
  'history.recapTimeComplete': 'alle Wiedergaben mit Dauer',
  'history.recapArtists': 'Interpreten',
  'history.recapTopArtists': 'Top-Interpreten',
  'history.recapTopTracks': 'Top-Titel',
  'history.recapClock': 'Höruhr',
  'history.recapClockCaption': 'Wiedergaben nach Tagesstunde',
  'history.recapHourLabel': '{hour}:00 – {count}',
  'history.recapEmpty': 'Diese Woche noch nichts aufgezeichnet.',
  'history.recapFooter': 'Erstellt mit PresenceJam',
  'history.recapSavePng': 'Als PNG speichern',
  'history.recapSaving': 'Wird gezeichnet…',
  'history.recapSaved': 'Rückblick gespeichert.',
  'history.recapFailed': 'Das Bild konnte nicht erstellt werden. Versuche es erneut.',
  'history.recapSaveManual': 'Die Webview hat den Download blockiert. Rechtsklicke das Bild oben und wähle „Bild speichern unter…“.',
  'history.recapFallbackAlt': 'Bild des Wochenrückblicks',
  'history.actionsTitle': 'Verlaufsdaten',
  'history.exportLabel': 'Format',
  'history.exportJson': 'JSON',
  'history.exportCsv': 'CSV',
  'history.exportAction': 'Exportieren',
  'history.exportDone': 'Export gespeichert.',
  'history.exportFailed': 'Verlauf konnte nicht exportiert werden. Versuche es erneut.',
  'history.clearBody': 'Löscht jede aufgezeichnete Wiedergabe von diesem Computer. Die Aufzeichnung stoppt nur, wenn du sie oben ausschaltest.',
  'history.clearAction': 'Verlauf löschen',
  'history.clearConfirmTitle': 'Gesamten Verlauf löschen?',
  'history.clearConfirmBody': 'Das entfernt {count} aufgezeichnete Wiedergaben und kann nicht rückgängig gemacht werden.',
  'history.clearConfirmAction': 'Alles löschen',
  'history.clearCancel': 'Verlauf behalten',
  'history.cleared': 'Verlauf gelöscht.',
  'history.clearFailed': 'Verlauf konnte nicht gelöscht werden. Versuche es erneut.',
  'history.storageTitle': 'Aufzeichnung und Aufbewahrung',
  'history.recordLabel': 'Hörverlauf aufzeichnen',
  'history.recordHint': 'Standardmäßig aus. Einträge bleiben auf diesem Computer.',
  'history.recordOn': 'Aufzeichnung ist an.',
  'history.recordOff': 'Aufzeichnung ist aus.',
  'history.recordFailed': 'Aufzeichnung konnte nicht geändert werden. Versuche es erneut.',
  'history.retentionTitle': 'Aufbewahrung',
  'history.retentionDaysLabel': 'Wiedergaben aufbewahren (Tage)',
  'history.retentionDaysHint': '0 behält alles bis zur Eintragsbegrenzung. Sonst 7–3650 Tage.',
  'history.retentionMaxLabel': 'Maximale Einträge',
  'history.retentionMaxHint': 'Zwischen 100 und 500.000. Älteste Wiedergaben werden zuerst entfernt.',
  'history.retentionSave': 'Aufbewahrung speichern',
  'history.retentionSaved': 'Aufbewahrung gespeichert.',
  'history.retentionFailed': 'Aufbewahrung konnte nicht gespeichert werden. Versuche es erneut.',
  'history.retentionInvalid': 'Gib 0 oder 7–3650 Tage und 100–500.000 Einträge ein.',
  'history.kind.presenceUpdated': 'Status aktualisiert',
  'history.kind.presenceGated': 'Status pausiert',
  'history.kind.snoozeStart': 'Stummschaltung gestartet',
  'history.kind.snoozeEnd': 'Stummschaltung beendet',
  'history.kind.preferredPresenceArmed': 'Bevorzugte Präsenz aktiviert',
  'history.kind.preferredPresenceCleared': 'Bevorzugte Präsenz aufgehoben',
  'history.kind.other': 'Sonstige',
  'history.gateReason.quietHours': 'Ruhezeiten',
  'history.gateReason.trackRule': 'Titelregel passt',
  'history.gateReason.manualStatus': 'Manueller Status aktiv',
  'history.gateReason.outOfOffice': 'Abwesend',
  'history.gateReason.presenting': 'Präsentation läuft',
  'history.gateReason.quietTime': 'Fokus-Assistent ist aktiv',
  'history.gateReason.idle': 'Computer ist inaktiv',
  'history.gateReason.busyOrCall': 'Beschäftigt oder im Anruf',
  'history.gateReason.other': 'Status pausiert',
  'history.gateReason.calendar': 'Kalender',
  'history.gateReason.inAMeeting': 'In einer Besprechung',
  'history.gateReason.doNotDisturb': 'Bitte nicht stören',
  'history.gateReason.focusing': 'Fokus',
  'history.gateReason.snooze': 'Stummgeschaltet',
  'now.subtitle': 'Was Microsoft Teams gerade anzeigt – und was dahintersteht.',
  'now.stateLive': 'Aktiv',
  'now.statePosted': 'Veröffentlicht',
  'now.statePaused': 'Pausiert',
  'now.stateGated': 'Angehalten',
  'now.stateSnoozed': 'Stummgeschaltet',
  'now.stateNotSyncing': 'Nicht synchronisiert',
  'now.lastUpdated': 'Aktualisiert {time}',
  'now.nowPlaying': 'Läuft gerade',
  'now.source': 'Quelle',
  'now.quickActions': 'Schnellaktionen',
  'now.manualStatusOpen': 'Manuellen Status festlegen',
  'now.manualStatusMessageLabel': 'Statusnachricht',
  'now.snooze': 'Pausieren',
  'now.snooze15': '15 Minuten',
  'now.snooze30': '30 Minuten',
  'now.snooze60': '1 Stunde',
  'now.snoozeAction': '30 Minuten pausieren',
  'now.snoozeFailed': 'Synchronisierung konnte nicht pausiert werden. Bitte erneut versuchen.',
  'now.today': 'Heute',
  'now.viewHistory': 'Verlauf ansehen',
  'now.health': 'Verbindung und Zustand',
  'now.syncLabel': 'Synchronisierung',
  'now.actionNeeded': 'Handlungsbedarf',
  'now.profileLabel': 'Profil',
  'now.profileBase': 'Basiskonfiguration',
  'now.profileFailed': 'Profil konnte nicht gewechselt werden. Bitte erneut versuchen.',
  'now.historyOffTitle': 'Verlauf ist aus',
  'now.historyOffBody': 'Halte fest, was gesendet wurde und warum, und sieh es dir später im Verlauf an.',
  'now.historyOffAction': 'Einstellungen öffnen',

  // ── sources (V6-15) ───────────────────────────────────────────────
  'sources.label': 'Quelle',
  'sources.chipAria': '{label}: {detail}',
  'sources.spotify': 'Spotify',
  'sources.system': 'Dieser Computer',
  'sources.systemWindows': 'Dieser Computer · Windows-Mediasitzung',
  'sources.systemMpris': 'Dieser Computer · MPRIS',
  'sources.stateChecking': 'Wird geprüft…',
  'sources.stateUnknown': 'Nicht geprüft',
  'sources.stateReady': 'Bereit',
  'sources.stateNoSession': 'Keine Mediasitzung',
  'sources.stateNoActiveSession': 'Keine aktive Mediasitzung',
  'sources.stateUnsupported': 'Nicht verfügbar',
  'sources.stateNotConfigured': 'Nicht eingerichtet',
  'sources.stateError': 'Nicht erreichbar',
  'sources.playerCount_one': '{count} Mediasitzung',
  'sources.playerCount_other': '{count} Mediasitzungen',
  'sources.playerCount_few': '{count} Mediasitzungen',
  'sources.playerCountInactive_one': '{count} registrierte Sitzung, keine aktiv',
  'sources.playerCountInactive_other': '{count} registrierte Sitzungen, keine aktiv',
  'sources.playerCountInactive_few': '{count} registrierte Sitzungen, keine aktiv',
  'rules.editRule': 'Bearbeiten',
  'rules.untitledTrackRule': 'Unbenannte Titelregel',
  'rules.editorAddQuietTitle': 'Ruhezeiten hinzufügen',
  'rules.editorEditQuietTitle': 'Ruhezeiten bearbeiten',
  'rules.editorAddTrackRuleTitle': 'Titelregel hinzufügen',
  'rules.editorEditTrackRuleTitle': 'Titelregel bearbeiten',
  'rules.editorApply': 'Regel speichern',
  'rules.editorCancel': 'Abbrechen',
  'rules.editorClose': 'Editor schließen',
  'rules.replacementLabel': 'Stattdessen diesen Status posten',
  'rules.pausedStatusLabel': 'Statustext bei Pause',
  'rules.stoppedStatusLabel': 'Statustext bei Wiedergabestopp',
  'settings.advancedSupportTitle': 'Protokolle und Diagnose',
  'settings.advancedSupportHint': 'Öffne die Protokolle oder kopiere einen Diagnose-Schnappschuss für einen Fehlerbericht.',
  'settings.advancedOpenLogs': 'Protokolle öffnen',
  'settings.advancedOpenDiagnostics': 'Diagnose öffnen',
  'settings.restoreDefaultsTitle': 'Standardwerte wiederherstellen',
  'settings.restoreDefaultsHint': 'Setze jede Einstellung auf dieser Seite auf ihren Auslieferungswert zurück. Deine Konten bleiben angemeldet.',
  'settings.restoreDefaultsAction': 'Standardwerte wiederherstellen',
  'settings.restoreDefaultsConfirm': 'Alle Einstellungen auf den Standardwert zurücksetzen? Deine aktuellen Änderungen werden ersetzt. Darstellung (Design, Dichte, Sprache) und Benachrichtigungsschalter werden sofort angewendet; alle anderen Einstellungen werden gespeichert, wenn du „Änderungen speichern“ wählst.',
  'settings.restoreDefaultsConfirmAction': 'Ja, Standardwerte wiederherstellen',
  'settings.restoreDefaultsCancel': 'Abbrechen',
  'logs.searchPlaceholder': 'Protokoll durchsuchen',
  'logs.searchAria': 'Protokolleinträge durchsuchen',
  'logs.clearSearch': 'Suche löschen',
  'logs.refresh': 'Aktualisieren',
  'logs.refreshing': 'Wird aktualisiert…',
  'logs.loading': 'Protokollverlauf wird geladen…',
  'logs.loadError': 'Protokolldatei konnte nicht gelesen werden',
  'logs.loadErrorHint': 'Live-Einträge erscheinen weiterhin unten.',
  'logs.copyVisible': 'Sichtbare kopieren',
  'logs.visibleCopied_one': '{count} sichtbare Zeile kopiert.',
  'logs.visibleCopied_other': '{count} sichtbare Zeilen kopiert.',
  'logs.visibleCopied_few': '{count} sichtbare Zeilen kopiert.',
  'logs.visibleCopyFailed': 'Die sichtbaren Zeilen konnten nicht kopiert werden.',
  'logs.copyVisibleHint': '„Sichtbare kopieren“ enthält die Zeilen auf dem Bildschirm; „Snapshot kopieren“ ist die redigierte Support-Kopie.',
  'logs.noMatches': 'Keine Einträge passen zu diesen Filtern',
  'logs.noMatchesHint': 'Löschen Sie die Suche oder wählen Sie eine andere Stufe.',
  'logs.clearFilters': 'Filter löschen',
  'logs.matches_one': '{count} Treffer',
  'logs.matches_other': '{count} Treffer',
  'logs.matches_few': '{count} Treffer',
  'diagnostics.refresh': 'Diagnose aktualisieren',
  'diagnostics.copyGroup': '{group} kopieren',
  'diagnostics.groupCopied': '{group} in die Zwischenablage kopiert.',
  'diagnostics.groupCopyFailed': '{group} konnte nicht kopiert werden.',
  'diagnostics.settings': 'Einstellungen',
  'diagnostics.sync': 'Synchronisierung',
  'diagnostics.privacyTitle': 'Was dieser Snapshot enthält',
  'diagnostics.privacyIncluded': 'Enthalten: App-, Tauri-, Betriebssystem- und Installationsversionen, eine Einstellungsübersicht, Präsenzflags für Verbindungen und Schlüsselbund, Synchronisierungsstatus und das redigierte Protokollende.',
  'diagnostics.privacyExcluded': 'Nie enthalten: Zugriffs- oder Refresh-Tokens, das Spotify-Clientgeheimnis, der Token-Verschlüsselungsschlüssel, Ihr Wiedergabeverlauf oder vollständige Dateipfade.',
  'diagnostics.privacyRedaction': 'Das Protokollende und alle Pfade durchlaufen die Redaktion und Pfadbereinigung im Backend, bevor diese Seite oder „In Datei speichern“ sie sieht.',
  'about.licenseLabel': 'Lizenz',
  'about.licenseValue': 'MIT',
  'about.creditsTitle': 'Danksagung',
  'about.creditsBody': 'Entwickelt von Jack Lee und Mitwirkenden, mit Open-Source-Software aus den Danksagungen.',
  'about.acknowledgements': 'Danksagungen',
  'about.license': 'Lizenz',
  'about.linksAria': 'Projektlinks',
  'reconnect.manage': 'In Einstellungen verwalten',
  'reconnect.disconnectTitle': 'Gespeicherte Anmeldedaten',
  'reconnect.disconnectDescription': 'Entfernt die auf diesem Gerät gespeicherten Spotify- und Microsoft-Anmeldedaten.',
  'reconnect.disconnectConfirm': 'Dies trennt Spotify und Microsoft Teams und löscht die gespeicherten Tokens. Sie müssen sich erneut anmelden.',
  'reconnect.disconnectAction': 'Konten trennen',
  'reconnect.disconnectDone': 'Gespeicherte Anmeldedaten entfernt. Melden Sie sich erneut an, um die Synchronisierung fortzusetzen.',
  'reconnect.disconnectFailed': 'Gespeicherte Anmeldedaten konnten nicht entfernt werden — {error}',
  'update.channelStable': 'Stabiler Kanal',
  'update.channelBeta': 'Beta-Kanal',
  'update.versionPair': 'v{current} → v{next}',
  'update.releaseNotes': 'Versionshinweise',

};
