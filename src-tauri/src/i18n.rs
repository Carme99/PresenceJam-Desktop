//! Rust-side UI string table for the native surfaces (4.7.0, issue #674).
//!
//! The webview owns its own dictionaries (`src/lib/i18n/{en,de,fr,es,it,pl,pt,nl}.ts`); this
//! module is the Rust counterpart for literals rendered outside the webview:
//! the tray menu, native application menu, and posted Teams fallbacks.
//!
//! [`Strings`] carries one field per user-visible literal and the eight tables
//! below must stay field-for-field identical. That is enforced, not assumed:
//! `tables_carry_an_identical_field_set` parses the struct declaration out of
//! this file and fails when a table misses a field or falls out of order, and
//! `no_user_visible_literal_stays_hard_coded` scans production literals in
//! `tray/`/`menu.rs` and fails when user-visible copy is not in these tables.
//! Deliberate exceptions, mirroring the frontend's documented limitation:
//! error strings surfaced through `invoke()` rejections or event payloads
//! (e.g. `playback-error`) stay English, and the app name ("PresenceJam",
//! the tray's no-track tooltip fallback) is a product name, not copy.

use std::sync::atomic::{AtomicU8, Ordering};

/// Every user-visible literal of the tray menu and the native application
/// menu. Plain `&'static str` fields so the tables below stay `const` data
/// the parity test can read field by field.
pub struct Strings {
    // ── Tray menu ───────────────────────────────────────────────────────────
    /// Show/Hide item while the main window is hidden.
    pub show_window: &'static str,
    /// Show/Hide item while the main window is visible.
    pub hide_window: &'static str,
    /// Tray item that raises the main window and opens the Dashboard.
    pub open_now: &'static str,
    /// Pause/Resume item while sync is running.
    pub pause_sync: &'static str,
    /// Pause/Resume item while sync is stopped.
    pub resume_sync: &'static str,
    pub open_settings: &'static str,
    pub open_logs_folder: &'static str,
    pub quit: &'static str,
    /// Play/Pause check item — the playing state is the native check mark.
    pub play_pause: &'static str,
    pub previous: &'static str,
    pub next: &'static str,
    /// Shuffle check item — the state is the native check mark.
    pub shuffle: &'static str,
    /// Repeat item labels: repeat has three states, so the mode is spelled out.
    pub repeat_off: &'static str,
    pub repeat_context: &'static str,
    pub repeat_track: &'static str,
    /// Devices submenu title.
    pub devices: &'static str,
    /// Disabled placeholder shown when no Spotify device is known.
    pub no_devices: &'static str,
    /// Up Next (queue) submenu title.
    pub up_next: &'static str,
    /// Disabled placeholder shown when the queue is empty.
    pub queue_empty: &'static str,
    // ── Tray status line and tooltip (issue #591) ───────────────────────────
    /// Leading status word: "Syncing — artist — track".
    pub status_syncing: &'static str,
    /// Leading status word: "Paused — artist — track".
    pub status_paused: &'static str,
    /// Whole status line while sync is stopped.
    pub status_not_syncing: &'static str,
    /// Whole status line while syncing with nothing playing.
    pub status_syncing_no_track: &'static str,
    // ── Posted Teams status fallbacks (issue #980) ─────────────────────────
    /// Safe text used when a profane track needs a replacement and the
    /// configured placeholder is blank, shipped English, or itself profane.
    pub placeholder_default: &'static str,
    /// Shipped default posted while playback is paused.
    pub status_paused_default: &'static str,
    /// Shipped default posted when no track is playing.
    pub status_stopped_default: &'static str,
    // ── Native application menu ─────────────────────────────────────────────
    pub menu_file: &'static str,
    pub menu_edit: &'static str,
    pub menu_view: &'static str,
    pub menu_help: &'static str,
    pub menu_settings: &'static str,
    pub menu_quit: &'static str,
    pub menu_show_dashboard: &'static str,
    pub menu_show_logs: &'static str,
    pub menu_about: &'static str,
    // ── Snooze submenu (4.7.0, S9 / issue #677) ────────────────────────────
    /// Title of the tray's "pause sync for a while" submenu.
    pub snooze_pause_menu: &'static str,
    pub snooze_30_minutes: &'static str,
    pub snooze_1_hour: &'static str,
    pub snooze_until_tomorrow: &'static str,
    /// Issue #867: only present while a busy Outlook meeting is in
    /// progress. The entry reads the calendar cache at click time; the
    /// label is the literal copy the tray shows.
    pub snooze_until_next_meeting_ends: &'static str,
    /// Only present while a snooze is active.
    pub snooze_resume_now: &'static str,
    /// Leading status word while snoozed: "Snoozed — 29 min left (→ 14:32)".
    pub snooze_paused: &'static str,
    /// Countdown unit, composed as `{word} — {n} {unit} (→ HH:MM)`.
    pub snooze_minutes_left: &'static str,
    // ── Manual-status submenu (issue #870) ───────────────────────────────────
    /// Title of the tray's "Recent statuses" submenu.
    pub manual_status_recent_menu: &'static str,
    /// Disabled placeholder shown when the recent ring is empty.
    pub manual_status_recent_empty: &'static str,
    /// "Clear manual status" entry, only present while a manual status is armed.
    pub manual_status_clear: &'static str,
    // ── Volume / Seek submenus (issue #871) ─────────────────────────────────
    /// Title of the tray's "Volume" submenu (issue #871). The entries
    /// themselves use the documented Spotify percentage (`{percent}` is
    /// substituted at build time).
    pub volume_menu: &'static str,
    /// Per-entry label of the Volume submenu (issue #871). The
    /// `{percent}` placeholder is replaced with the literal Spotify
    /// percentage at build time (0 / 25 / 50 / 75 / 100).
    pub volume_percent_label: &'static str,
    /// Title of the tray's "Seek" submenu (issue #871).
    pub seek_menu: &'static str,
    /// Label of the "seek back N seconds" entry (issue #871). The
    /// `{seconds}` placeholder is replaced with the literal second
    /// count (30 by default).
    pub seek_back_30s_label: &'static str,
    /// Label of the "seek forward N seconds" entry (issue #871).
    pub seek_forward_30s_label: &'static str,
    // ── Profile submenu (issue #869) ──────────────────────────────────────────
    /// Title of the tray's "Active profile" submenu (issue #869). The
    /// first entry is "Base configuration" (no profile); the rest are the
    /// configured profile names in their stored order. `clamp_presence_profiles`
    /// guarantees names are unique and ≤ 32 characters, so the submenu cannot
    /// have colliding labels.
    pub profile_menu: &'static str,
    /// Sentinel entry that clears the active profile. The contract is the
    /// same as the CLI's `--profile base` — switching back to "Base
    /// configuration" never rewrites the on-disk base values, the
    /// `effective_config` overlay just resolves to a no-op.
    pub profile_base: &'static str,
    /// Disabled placeholder shown when the profile list is empty.
    pub profile_empty: &'static str,
}

/// English table — the source of truth the other seven mirror.
pub const EN: Strings = Strings {
    show_window: "Show Window",
    hide_window: "Hide Window",
    open_now: "Open Now",
    pause_sync: "Pause Sync",
    resume_sync: "Resume Sync",
    open_settings: "Open Settings",
    open_logs_folder: "Open Logs Folder",
    quit: "Quit",
    play_pause: "Play/Pause",
    previous: "Previous",
    next: "Next",
    shuffle: "Shuffle",
    repeat_off: "Repeat: Off",
    repeat_context: "Repeat: Context",
    repeat_track: "Repeat: Track",
    devices: "Devices",
    no_devices: "(no devices)",
    up_next: "Up Next",
    queue_empty: "(queue empty)",
    status_syncing: "Syncing",
    status_paused: "Paused",
    status_not_syncing: "Not syncing",
    status_syncing_no_track: "Syncing — no track",
    placeholder_default: "Currently Listening to Spotify",
    status_paused_default: "Paused",
    status_stopped_default: "Nothing playing on Spotify",
    menu_file: "File",
    menu_edit: "Edit",
    menu_view: "View",
    menu_help: "Help",
    menu_settings: "Settings...",
    menu_quit: "Quit PresenceJam",
    menu_show_dashboard: "Show Dashboard",
    menu_show_logs: "Show Logs",
    menu_about: "About PresenceJam",
    snooze_pause_menu: "Pause sync for…",
    snooze_30_minutes: "30 minutes",
    snooze_1_hour: "1 hour",
    snooze_until_tomorrow: "Until tomorrow",
    snooze_until_next_meeting_ends: "Until this meeting ends",
    snooze_resume_now: "Resume sync now",
    snooze_paused: "Snoozed",
    snooze_minutes_left: "min left",
    manual_status_recent_menu: "Recent statuses",
    manual_status_recent_empty: "(no recent statuses)",
    manual_status_clear: "Clear manual status",
    volume_menu: "Volume",
    volume_percent_label: "{percent}%",
    seek_menu: "Seek",
    seek_back_30s_label: "Back {seconds} s",
    seek_forward_30s_label: "Forward {seconds} s",
    // ── Profile submenu (issue #869) ──────────────────────────────────────────
    profile_menu: "Active profile",
    profile_base: "Base configuration",
    profile_empty: "(no profiles configured)",
};

/// German table.
pub const DE: Strings = Strings {
    show_window: "Fenster anzeigen",
    hide_window: "Fenster ausblenden",
    open_now: "Jetzt öffnen",
    pause_sync: "Synchronisierung pausieren",
    resume_sync: "Synchronisierung fortsetzen",
    open_settings: "Einstellungen öffnen",
    open_logs_folder: "Protokollordner öffnen",
    quit: "Beenden",
    play_pause: "Wiedergabe/Pause",
    previous: "Zurück",
    next: "Weiter",
    shuffle: "Zufallswiedergabe",
    repeat_off: "Wiederholen: Aus",
    repeat_context: "Wiederholen: Kontext",
    repeat_track: "Wiederholen: Titel",
    devices: "Geräte",
    no_devices: "(keine Geräte)",
    up_next: "Als Nächstes",
    queue_empty: "(Warteschlange leer)",
    status_syncing: "Synchronisiert",
    status_paused: "Pausiert",
    status_not_syncing: "Nicht synchronisiert",
    status_syncing_no_track: "Synchronisiert — kein Titel",
    placeholder_default: "Hört gerade Spotify",
    status_paused_default: "Pausiert",
    status_stopped_default: "Nichts läuft auf Spotify",
    menu_file: "Datei",
    menu_edit: "Bearbeiten",
    menu_view: "Ansicht",
    menu_help: "Hilfe",
    menu_settings: "Einstellungen...",
    menu_quit: "PresenceJam beenden",
    menu_show_dashboard: "Dashboard anzeigen",
    menu_show_logs: "Protokolle anzeigen",
    menu_about: "Über PresenceJam",
    snooze_pause_menu: "Sync pausieren für…",
    snooze_30_minutes: "30 Minuten",
    snooze_1_hour: "1 Stunde",
    snooze_until_tomorrow: "Bis morgen",
    snooze_until_next_meeting_ends: "Bis zum Ende dieses Termins",
    snooze_resume_now: "Sync jetzt fortsetzen",
    snooze_paused: "Sync pausiert",
    snooze_minutes_left: "Min. verbleibend",
    manual_status_recent_menu: "Letzte Status",
    manual_status_recent_empty: "(keine letzten Status)",
    manual_status_clear: "Status löschen",
    volume_menu: "Lautstärke",
    volume_percent_label: "{percent} %",
    seek_menu: "Spulen",
    seek_back_30s_label: "{seconds} s zurück",
    seek_forward_30s_label: "{seconds} s vor",
    // ── Profile submenu (issue #869) ──────────────────────────────────────────
    profile_menu: "Aktives Profil",
    profile_base: "Basiskonfiguration",
    profile_empty: "(keine Profile definiert)",
};

/// French table.
pub const FR: Strings = Strings {
    show_window: "Afficher la fenêtre",
    hide_window: "Masquer la fenêtre",
    open_now: "Ouvrir maintenant",
    pause_sync: "Suspendre la synchro",
    resume_sync: "Reprendre la synchro",
    open_settings: "Ouvrir les paramètres",
    open_logs_folder: "Ouvrir le dossier des journaux",
    quit: "Quitter",
    play_pause: "Lecture/Pause",
    previous: "Précédent",
    next: "Suivant",
    shuffle: "Lecture aléatoire",
    repeat_off: "Répéter : désactivé",
    repeat_context: "Répéter : contexte",
    repeat_track: "Répéter : titre",
    devices: "Appareils",
    no_devices: "(aucun appareil)",
    up_next: "À suivre",
    queue_empty: "(file vide)",
    status_syncing: "Synchronisation",
    status_paused: "En pause",
    status_not_syncing: "Non synchronisé",
    status_syncing_no_track: "Synchronisation — aucun titre",
    placeholder_default: "Écoute actuellement Spotify",
    status_paused_default: "En pause",
    status_stopped_default: "Rien ne joue sur Spotify",
    menu_file: "Fichier",
    menu_edit: "Édition",
    menu_view: "Affichage",
    menu_help: "Aide",
    menu_settings: "Paramètres...",
    menu_quit: "Quitter PresenceJam",
    menu_show_dashboard: "Afficher le tableau de bord",
    menu_show_logs: "Afficher les journaux",
    menu_about: "À propos de PresenceJam",
    snooze_pause_menu: "Suspendre la synchro pour…",
    snooze_30_minutes: "Pendant 30 minutes",
    snooze_1_hour: "Pendant 1 heure",
    snooze_until_tomorrow: "Jusqu’à demain",
    snooze_until_next_meeting_ends: "Jusqu’à la fin de cette réunion",
    snooze_resume_now: "Reprendre la synchro maintenant",
    snooze_paused: "Synchro en pause",
    snooze_minutes_left: "min restant",
    manual_status_recent_menu: "Statuts récents",
    manual_status_recent_empty: "(aucun statut récent)",
    manual_status_clear: "Effacer le statut manuel",
    volume_menu: "Volume sonore",
    volume_percent_label: "{percent} %",
    seek_menu: "Position",
    seek_back_30s_label: "Reculer de {seconds} s",
    seek_forward_30s_label: "Avancer de {seconds} s",
    // ── Profile submenu (issue #869) ──────────────────────────────────────────
    profile_menu: "Profil actif",
    profile_base: "Configuration de base",
    profile_empty: "(aucun profil configuré)",
};

/// Spanish table (#984 — model-written, human review pending).
pub const ES: Strings = Strings {
    show_window: "Mostrar ventana",
    hide_window: "Ocultar ventana",
    open_now: "Abrir ahora",
    pause_sync: "Pausar sincronización",
    resume_sync: "Reanudar sincronización",
    open_settings: "Abrir ajustes",
    open_logs_folder: "Abrir carpeta de registros",
    quit: "Salir",
    play_pause: "Reproducir/Pausar",
    previous: "Anterior",
    next: "Siguiente",
    shuffle: "Aleatorio",
    repeat_off: "Repetir: desactivado",
    repeat_context: "Repetir: contexto",
    repeat_track: "Repetir: pista",
    devices: "Dispositivos",
    no_devices: "(sin dispositivos)",
    up_next: "A continuación",
    queue_empty: "(cola vacía)",
    status_syncing: "Sincronizando",
    status_paused: "En pausa",
    status_not_syncing: "Sin sincronizar",
    status_syncing_no_track: "Sincronizando — sin pista",
    placeholder_default: "Escuchando Spotify ahora",
    status_paused_default: "En pausa",
    status_stopped_default: "Nada sonando en Spotify",
    menu_file: "Archivo",
    menu_edit: "Editar",
    menu_view: "Ver",
    menu_help: "Ayuda",
    menu_settings: "Ajustes...",
    menu_quit: "Salir de PresenceJam",
    menu_show_dashboard: "Mostrar panel",
    menu_show_logs: "Mostrar registros",
    menu_about: "Acerca de PresenceJam",
    snooze_pause_menu: "Pausar sincronización…",
    snooze_30_minutes: "30 minutos",
    snooze_1_hour: "1 hora",
    snooze_until_tomorrow: "Hasta mañana",
    snooze_until_next_meeting_ends: "Hasta que termine esta reunión",
    snooze_resume_now: "Reanudar sincronización ahora",
    snooze_paused: "Sincronización en pausa",
    snooze_minutes_left: "min restantes",
    manual_status_recent_menu: "Estados recientes",
    manual_status_recent_empty: "(sin estados recientes)",
    manual_status_clear: "Borrar estado manual",
    volume_menu: "Volumen",
    volume_percent_label: "{percent} %",
    seek_menu: "Buscar",
    seek_back_30s_label: "Retroceder {seconds} s",
    seek_forward_30s_label: "Avanzar {seconds} s",
    // ── Profile submenu (issue #869) ──────────────────────────────────────────
    profile_menu: "Perfil activo",
    profile_base: "Configuración base",
    profile_empty: "(sin perfiles configurados)",
};

/// Italian table (#984 — model-written, human review pending).
pub const IT: Strings = Strings {
    show_window: "Mostra finestra",
    hide_window: "Nascondi finestra",
    open_now: "Apri ora",
    pause_sync: "Metti in pausa la sincronizzazione",
    resume_sync: "Riprendi la sincronizzazione",
    open_settings: "Apri impostazioni",
    open_logs_folder: "Apri cartella dei registri",
    quit: "Esci",
    play_pause: "Riproduci/Pausa",
    previous: "Precedente",
    next: "Successivo",
    shuffle: "Casuale",
    repeat_off: "Ripeti: disattivato",
    repeat_context: "Ripeti: contesto",
    repeat_track: "Ripeti: brano",
    devices: "Dispositivi",
    no_devices: "(nessun dispositivo)",
    up_next: "In coda",
    queue_empty: "(coda vuota)",
    status_syncing: "Sincronizzazione",
    status_paused: "In pausa",
    status_not_syncing: "Non sincronizzato",
    status_syncing_no_track: "Sincronizzazione — nessun brano",
    placeholder_default: "In ascolto di Spotify",
    status_paused_default: "In pausa",
    status_stopped_default: "Nulla in riproduzione su Spotify",
    menu_file: "File",
    menu_edit: "Modifica",
    menu_view: "Vista",
    menu_help: "Aiuto",
    menu_settings: "Impostazioni...",
    menu_quit: "Esci da PresenceJam",
    menu_show_dashboard: "Mostra pannello",
    menu_show_logs: "Mostra registri",
    menu_about: "Informazioni su PresenceJam",
    snooze_pause_menu: "Metti in pausa per…",
    snooze_30_minutes: "30 minuti",
    snooze_1_hour: "1 ora",
    snooze_until_tomorrow: "Fino a domani",
    snooze_until_next_meeting_ends: "Fino alla fine della riunione",
    snooze_resume_now: "Riprendi subito la sincronizzazione",
    snooze_paused: "Sincronizzazione in pausa",
    snooze_minutes_left: "min rimanenti",
    manual_status_recent_menu: "Stati recenti",
    manual_status_recent_empty: "(nessuno stato recente)",
    manual_status_clear: "Cancella stato manuale",
    volume_menu: "Volume",
    volume_percent_label: "{percent} %",
    seek_menu: "Posizione",
    seek_back_30s_label: "Indietro di {seconds} s",
    seek_forward_30s_label: "Avanti di {seconds} s",
    // ── Profile submenu (issue #869) ──────────────────────────────────────────
    profile_menu: "Profilo attivo",
    profile_base: "Configurazione di base",
    profile_empty: "(nessun profilo configurato)",
};

/// Polish table (#984 — model-written, human review pending).
pub const PL: Strings = Strings {
    show_window: "Pokaż okno",
    hide_window: "Ukryj okno",
    open_now: "Otwórz teraz",
    pause_sync: "Wstrzymaj synchronizację",
    resume_sync: "Wznów synchronizację",
    open_settings: "Otwórz ustawienia",
    open_logs_folder: "Otwórz folder dzienników",
    quit: "Zakończ",
    play_pause: "Odtwarzaj/Wstrzymaj",
    previous: "Poprzedni",
    next: "Następny",
    shuffle: "Losowo",
    repeat_off: "Powtarzanie: wyłączone",
    repeat_context: "Powtarzanie: kontekst",
    repeat_track: "Powtarzanie: utwór",
    devices: "Urządzenia",
    no_devices: "(brak urządzeń)",
    up_next: "Następne",
    queue_empty: "(pusta kolejka)",
    status_syncing: "Synchronizowanie",
    status_paused: "Wstrzymano",
    status_not_syncing: "Niezsynchronizowano",
    status_syncing_no_track: "Synchronizowanie — brak utworu",
    placeholder_default: "Słucha teraz Spotify",
    status_paused_default: "Wstrzymano",
    status_stopped_default: "Nic nie gra na Spotify",
    menu_file: "Plik",
    menu_edit: "Edycja",
    menu_view: "Widok",
    menu_help: "Pomoc",
    menu_settings: "Ustawienia...",
    menu_quit: "Zakończ PresenceJam",
    menu_show_dashboard: "Pokaż panel",
    menu_show_logs: "Pokaż dzienniki",
    menu_about: "O PresenceJam",
    snooze_pause_menu: "Wstrzymaj synchronizację na…",
    snooze_30_minutes: "30 minut",
    snooze_1_hour: "1 godzina",
    snooze_until_tomorrow: "Do jutra",
    snooze_until_next_meeting_ends: "Do końca tego spotkania",
    snooze_resume_now: "Wznów synchronizację teraz",
    snooze_paused: "Synchronizacja wstrzymana",
    snooze_minutes_left: "min pozostało",
    manual_status_recent_menu: "Ostatnie statusy",
    manual_status_recent_empty: "(brak ostatnich statusów)",
    manual_status_clear: "Wyczyść status ręczny",
    volume_menu: "Głośność",
    volume_percent_label: "{percent} %",
    seek_menu: "Przewijanie",
    seek_back_30s_label: "Cofnij {seconds} s",
    seek_forward_30s_label: "Przewiń {seconds} s",
    // ── Profile submenu (issue #869) ──────────────────────────────────────────
    profile_menu: "Aktywny profil",
    profile_base: "Konfiguracja bazowa",
    profile_empty: "(brak skonfigurowanych profili)",
};

/// Brazilian-Portuguese table (#984 — model-written, human review pending).
pub const PT: Strings = Strings {
    show_window: "Mostrar janela",
    hide_window: "Ocultar janela",
    open_now: "Abrir agora",
    pause_sync: "Pausar sincronização",
    resume_sync: "Retomar sincronização",
    open_settings: "Abrir configurações",
    open_logs_folder: "Abrir pasta de registros",
    quit: "Sair",
    play_pause: "Tocar/Pausar",
    previous: "Anterior",
    next: "Próxima",
    shuffle: "Aleatório",
    repeat_off: "Repetir: desligado",
    repeat_context: "Repetir: contexto",
    repeat_track: "Repetir: faixa",
    devices: "Dispositivos",
    no_devices: "(sem dispositivos)",
    up_next: "A seguir",
    queue_empty: "(fila vazia)",
    status_syncing: "Sincronizando",
    status_paused: "Pausado",
    status_not_syncing: "Sem sincronização",
    status_syncing_no_track: "Sincronizando — sem faixa",
    placeholder_default: "Ouvindo Spotify agora",
    status_paused_default: "Pausado",
    status_stopped_default: "Nada tocando no Spotify",
    menu_file: "Arquivo",
    menu_edit: "Editar",
    menu_view: "Exibir",
    menu_help: "Ajuda",
    menu_settings: "Configurações...",
    menu_quit: "Sair do PresenceJam",
    menu_show_dashboard: "Mostrar painel",
    menu_show_logs: "Mostrar registros",
    menu_about: "Sobre o PresenceJam",
    snooze_pause_menu: "Pausar sincronização por…",
    snooze_30_minutes: "30 minutos",
    snooze_1_hour: "1 hora",
    snooze_until_tomorrow: "Até amanhã",
    snooze_until_next_meeting_ends: "Até o fim desta reunião",
    snooze_resume_now: "Retomar sincronização agora",
    snooze_paused: "Sincronização pausada",
    snooze_minutes_left: "min restantes",
    manual_status_recent_menu: "Status recentes",
    manual_status_recent_empty: "(sem status recentes)",
    manual_status_clear: "Limpar status manual",
    volume_menu: "Volume",
    volume_percent_label: "{percent} %",
    seek_menu: "Posição",
    seek_back_30s_label: "Voltar {seconds} s",
    seek_forward_30s_label: "Avançar {seconds} s",
    // ── Profile submenu (issue #869) ──────────────────────────────────────────
    profile_menu: "Perfil ativo",
    profile_base: "Configuração base",
    profile_empty: "(sem perfis configurados)",
};

/// Dutch table (#984 — model-written, human review pending).
pub const NL: Strings = Strings {
    show_window: "Venster tonen",
    hide_window: "Venster verbergen",
    open_now: "Nu openen",
    pause_sync: "Synchronisatie pauzeren",
    resume_sync: "Synchronisatie hervatten",
    open_settings: "Instellingen openen",
    open_logs_folder: "Logmap openen",
    quit: "Afsluiten",
    play_pause: "Afspelen/Pauzeren",
    previous: "Vorige",
    next: "Volgende",
    shuffle: "Willekeurig",
    repeat_off: "Herhalen: uit",
    repeat_context: "Herhalen: context",
    repeat_track: "Herhalen: nummer",
    devices: "Apparaten",
    no_devices: "(geen apparaten)",
    up_next: "Hierna",
    queue_empty: "(wachtrij leeg)",
    status_syncing: "Synchroniseren",
    status_paused: "Gepauzeerd",
    status_not_syncing: "Niet synchroniseren",
    status_syncing_no_track: "Synchroniseren — geen nummer",
    placeholder_default: "Luistert nu naar Spotify",
    status_paused_default: "Gepauzeerd",
    status_stopped_default: "Niets speelt op Spotify",
    menu_file: "Bestand",
    menu_edit: "Bewerken",
    menu_view: "Weergave",
    menu_help: "Help",
    menu_settings: "Instellingen...",
    menu_quit: "PresenceJam afsluiten",
    menu_show_dashboard: "Dashboard tonen",
    menu_show_logs: "Logboeken tonen",
    menu_about: "Over PresenceJam",
    snooze_pause_menu: "Synchronisatie pauzeren voor…",
    snooze_30_minutes: "30 minuten",
    snooze_1_hour: "1 uur",
    snooze_until_tomorrow: "Tot morgen",
    snooze_until_next_meeting_ends: "Tot het einde van deze vergadering",
    snooze_resume_now: "Synchronisatie nu hervatten",
    snooze_paused: "Synchronisatie gepauzeerd",
    snooze_minutes_left: "min resterend",
    manual_status_recent_menu: "Recente statussen",
    manual_status_recent_empty: "(geen recente statussen)",
    manual_status_clear: "Handmatige status wissen",
    volume_menu: "Volume",
    volume_percent_label: "{percent} %",
    seek_menu: "Zoeken",
    seek_back_30s_label: "{seconds} s terug",
    seek_forward_30s_label: "{seconds} s vooruit",
    // ── Profile submenu (issue #869) ──────────────────────────────────────────
    profile_menu: "Actief profiel",
    profile_base: "Basisconfiguratie",
    profile_empty: "(geen profielen ingesteld)",
};

/// Canonical locale tags, in table order. The value persisted in
/// `AppConfig::locale` is always one of these.
pub const LOCALES: [&str; 8] = ["en", "de", "fr", "es", "it", "pl", "pt", "nl"];

/// Lowercased base language subtag: `"DE_at"`/`"de-AT"` → `"de"`.
fn base_tag(locale: &str) -> String {
    locale
        .split(['-', '_'])
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
}

/// Canonical tag for a stored `AppConfig::locale`.
///
/// `None` is the documented pre-4.7 state and an empty string is what a
/// hand-edited config may carry — both mean English without a warning. An
/// *unknown* tag (`"zz"`, `"ja"`) also falls back to English but logs the
/// fallback, so a typo'd locale is visible in the log instead of silent.
/// Longest-tag-first (#984): the exact regional tag `pt-BR` resolves to the
/// Brazilian-Portuguese table before any bare-base fallback is consulted.
pub fn resolve_tag(locale: Option<&str>) -> &'static str {
    let Some(raw) = locale.map(str::trim).filter(|value| !value.is_empty()) else {
        return "en";
    };
    if raw.eq_ignore_ascii_case("pt-BR") {
        return "pt";
    }
    match base_tag(raw).as_str() {
        "en" => "en",
        "de" => "de",
        "fr" => "fr",
        "es" => "es",
        "it" => "it",
        "pl" => "pl",
        "pt" => "pt",
        "nl" => "nl",
        unknown => {
            log::warn!("[I18N] unknown locale '{}' — falling back to 'en'", unknown);
            "en"
        }
    }
}

/// The table for a canonical tag. Anything unrecognised reads as English,
/// so a caller can never render a half-translated menu.
pub fn strings_for(tag: &str) -> &'static Strings {
    match tag {
        "de" => &DE,
        "fr" => &FR,
        "es" => &ES,
        "it" => &IT,
        "pl" => &PL,
        "pt" => &PT,
        "nl" => &NL,
        _ => &EN,
    }
}

/// The installed locale table, owned by one [`crate::AppState`] (issue #758
/// slice 3). Two states hold two indices, so two builders can install two
/// languages and render two tables — a single process-wide static could
/// never do that.
pub struct LocaleState {
    index: AtomicU8,
}

impl LocaleState {
    pub fn new() -> Self {
        Self {
            index: AtomicU8::new(0),
        }
    }

    /// Canonical tag of the installed table.
    pub fn tag(&self) -> &'static str {
        let index = self.index.load(Ordering::Relaxed) as usize % LOCALES.len();
        LOCALES[index]
    }

    /// The installed table — what every tray/menu build renders from.
    pub fn strings(&self) -> &'static Strings {
        let index = self.index.load(Ordering::Relaxed) as usize % LOCALES.len();
        strings_for(LOCALES[index])
    }

    /// Installs `locale` on this state and returns the canonical tag it
    /// resolved to. Callers persist that tag, so the stored value and the
    /// rendered tables cannot disagree.
    pub fn install(&self, locale: Option<&str>) -> &'static str {
        let tag = resolve_tag(locale);
        let index = LOCALES.iter().position(|known| *known == tag).unwrap_or(0) as u8;
        self.index.store(index, Ordering::Relaxed);
        tag
    }

    /// Installs the locale stored in the `AppState` config that owns this
    /// table. A missing config (before the startup load) or a pre-4.7 file
    /// keeps English. Idempotent, so the tray and app-menu setup can both
    /// call it.
    pub fn install_from_config_value(&self, state: &crate::AppState) -> &'static str {
        let locale = state
            .config
            .get()
            .as_ref()
            .and_then(|cfg| cfg.locale.clone());
        self.install(locale.as_deref())
    }

    /// Installs the locale of a just-persisted config on this state and
    /// reports whether that changed the installed table.
    ///
    /// `true` means the native surfaces render different labels from now on
    /// and must be repainted; `false` means the config write did not touch
    /// the language (the common case for every other field), so no rebuild
    /// is warranted.
    ///
    /// Every config write path converges through this — the `set_locale`
    /// command and `after_persist`, which the generic save/update/import
    /// paths share — so a locale arriving through an imported config cannot
    /// leave the tray and the app menu in the previous language (4.7.0,
    /// issue #674).
    pub fn install_from_config(&self, cfg: &crate::config::AppConfig) -> bool {
        let previous = self.index.load(Ordering::Relaxed);
        self.install(cfg.locale.as_deref());
        self.index.load(Ordering::Relaxed) != previous
    }
}

impl Default for LocaleState {
    /// Required by `clippy::new_without_default`. `Default::default()`
    /// installs English, identical to `LocaleState::new()`.
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
impl Strings {
    /// `(field name, value)` pairs in declaration order. Used by the parity
    /// test so the tables are compared as data, not only by their type.
    fn values(&self) -> Vec<(&'static str, &'static str)> {
        vec![
            ("show_window", self.show_window),
            ("hide_window", self.hide_window),
            ("open_now", self.open_now),
            ("pause_sync", self.pause_sync),
            ("resume_sync", self.resume_sync),
            ("open_settings", self.open_settings),
            ("open_logs_folder", self.open_logs_folder),
            ("quit", self.quit),
            ("play_pause", self.play_pause),
            ("previous", self.previous),
            ("next", self.next),
            ("shuffle", self.shuffle),
            ("repeat_off", self.repeat_off),
            ("repeat_context", self.repeat_context),
            ("repeat_track", self.repeat_track),
            ("devices", self.devices),
            ("no_devices", self.no_devices),
            ("up_next", self.up_next),
            ("queue_empty", self.queue_empty),
            ("status_syncing", self.status_syncing),
            ("status_paused", self.status_paused),
            ("status_not_syncing", self.status_not_syncing),
            ("status_syncing_no_track", self.status_syncing_no_track),
            ("placeholder_default", self.placeholder_default),
            ("status_paused_default", self.status_paused_default),
            ("status_stopped_default", self.status_stopped_default),
            ("menu_file", self.menu_file),
            ("menu_edit", self.menu_edit),
            ("menu_view", self.menu_view),
            ("menu_help", self.menu_help),
            ("menu_settings", self.menu_settings),
            ("menu_quit", self.menu_quit),
            ("menu_show_dashboard", self.menu_show_dashboard),
            ("menu_show_logs", self.menu_show_logs),
            ("menu_about", self.menu_about),
            ("snooze_pause_menu", self.snooze_pause_menu),
            ("snooze_30_minutes", self.snooze_30_minutes),
            ("snooze_1_hour", self.snooze_1_hour),
            ("snooze_until_tomorrow", self.snooze_until_tomorrow),
            (
                "snooze_until_next_meeting_ends",
                self.snooze_until_next_meeting_ends,
            ),
            ("snooze_resume_now", self.snooze_resume_now),
            ("snooze_paused", self.snooze_paused),
            ("snooze_minutes_left", self.snooze_minutes_left),
            ("manual_status_recent_menu", self.manual_status_recent_menu),
            (
                "manual_status_recent_empty",
                self.manual_status_recent_empty,
            ),
            ("manual_status_clear", self.manual_status_clear),
            ("volume_menu", self.volume_menu),
            ("volume_percent_label", self.volume_percent_label),
            ("seek_menu", self.seek_menu),
            ("seek_back_30s_label", self.seek_back_30s_label),
            ("seek_forward_30s_label", self.seek_forward_30s_label),
            ("profile_menu", self.profile_menu),
            ("profile_base", self.profile_base),
            ("profile_empty", self.profile_empty),
        ]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Field names declared by `pub struct Strings` in this file, in order.
    /// Parsed from source so a field added without a value in the tables
    /// cannot slip through.
    fn declared_field_names(src: &str) -> Vec<String> {
        let header = "pub struct Strings {";
        let start = src
            .find(header)
            .unwrap_or_else(|| panic!("i18n.rs must declare `{}`", header));
        let body = &src[start + header.len()..];
        let end = body
            .find("\n}")
            .unwrap_or_else(|| panic!("`{}` is never closed", header));
        body[..end]
            .lines()
            .map(str::trim)
            .filter(|line| line.starts_with("pub "))
            .filter_map(|line| line.trim_start_matches("pub ").split(':').next())
            .map(|name| name.trim().to_string())
            .filter(|name| !name.is_empty())
            .collect()
    }

    /// Production half of a sibling module — everything before its inline test
    /// module, so a scan can never match the assertions themselves.
    fn prod_source(src: &str) -> &str {
        src.split("#[cfg(test)]\nmod tests")
            .next()
            .unwrap_or_else(|| panic!("module has no #[cfg(test)] mod tests block"))
    }

    /// Returns every double-quoted string literal in `src` after lexing
    /// comments, char literals, raw strings, and ordinary strings. A single
    /// pass keeps `//` inside a URL (or a string) from changing the scan.
    /// Byte-wise indexing is safe because every control byte examined below
    /// is ASCII and all returned slice boundaries follow those bytes.
    fn lexed_double_quoted_literals(src: &str) -> Vec<&str> {
        let bytes = src.as_bytes();
        let mut literals = Vec::new();
        let mut cursor = 0;

        while cursor < bytes.len() {
            match bytes[cursor] {
                b'/' if bytes.get(cursor + 1) == Some(&b'/') => {
                    cursor += 2;
                    while cursor < bytes.len() && bytes[cursor] != b'\n' {
                        cursor += 1;
                    }
                }
                b'/' if bytes.get(cursor + 1) == Some(&b'*') => {
                    cursor += 2;
                    let mut depth = 1usize;
                    while cursor < bytes.len() && depth > 0 {
                        if bytes.get(cursor..cursor + 2) == Some(&b"/*"[..]) {
                            depth += 1;
                            cursor += 2;
                        } else if bytes.get(cursor..cursor + 2) == Some(&b"*/"[..]) {
                            depth -= 1;
                            cursor += 2;
                        } else {
                            cursor += 1;
                        }
                    }
                }
                b'\'' => {
                    if let Some(end) = char_literal_end(bytes, cursor) {
                        cursor = end + 1;
                    } else {
                        // A lifetime such as `'static` is not a char literal.
                        cursor += 1;
                    }
                }
                b'r' if bytes.get(cursor + 1) == Some(&b'"')
                    || bytes.get(cursor + 1) == Some(&b'#') =>
                {
                    let mut quote = cursor + 1;
                    while bytes.get(quote) == Some(&b'#') {
                        quote += 1;
                    }
                    if bytes.get(quote) != Some(&b'"') {
                        cursor += 1;
                        continue;
                    }

                    let hashes = quote - cursor - 1;
                    let content_start = quote + 1;
                    let mut end = content_start;
                    let mut closed = false;
                    while end < bytes.len() {
                        if bytes[end] == b'"'
                            && bytes
                                .get(end + 1..end + 1 + hashes)
                                .is_some_and(|suffix| suffix.iter().all(|byte| *byte == b'#'))
                        {
                            literals.push(&src[content_start..end]);
                            cursor = end + 1 + hashes;
                            closed = true;
                            break;
                        }
                        end += 1;
                    }
                    if !closed {
                        cursor = bytes.len();
                    }
                }
                b'b' if bytes.get(cursor + 1) == Some(&b'"') => {
                    if let Some(end) = ordinary_string_end(bytes, cursor + 1) {
                        literals.push(&src[cursor + 2..end]);
                        cursor = end + 1;
                    } else {
                        cursor = bytes.len();
                    }
                }
                b'"' => {
                    if let Some(end) = ordinary_string_end(bytes, cursor) {
                        literals.push(&src[cursor + 1..end]);
                        cursor = end + 1;
                    } else {
                        cursor = bytes.len();
                    }
                }
                _ => cursor += 1,
            }
        }

        literals
    }

    /// Finds a char literal without mistaking a lifetime for one. ASCII chars
    /// close immediately; escaped and non-ASCII chars may span a few bytes.
    fn char_literal_end(bytes: &[u8], start: usize) -> Option<usize> {
        let first = start + 1;
        if first >= bytes.len() || bytes[first] == b'\'' {
            return None;
        }
        if bytes[first] == b'\\' {
            let mut cursor = first + 1;
            if cursor >= bytes.len() || bytes[cursor] == b'\n' {
                return None;
            }
            match bytes[cursor] {
                b'x' => cursor = (cursor + 3).min(bytes.len()),
                b'u' if bytes.get(cursor + 1) == Some(&b'{') => {
                    cursor += 2;
                    while cursor < bytes.len() && bytes[cursor] != b'}' {
                        cursor += 1;
                    }
                    cursor = (cursor + 1).min(bytes.len());
                }
                _ => cursor = (cursor + 1).min(bytes.len()),
            }
            return (bytes.get(cursor) == Some(&b'\'')).then_some(cursor);
        }
        if bytes[first].is_ascii() {
            return (bytes.get(first + 1) == Some(&b'\'')).then_some(first + 1);
        }
        let mut cursor = first;
        while cursor < bytes.len() && cursor <= first + 4 && bytes[cursor] != b'\n' {
            if bytes[cursor] == b'\'' {
                return Some(cursor);
            }
            cursor += 1;
        }
        None
    }

    /// Finds the closing quote of an ordinary string, honoring backslash
    /// escapes so escaped quotes do not terminate the literal.
    fn ordinary_string_end(bytes: &[u8], start: usize) -> Option<usize> {
        let mut cursor = start + 1;
        while cursor < bytes.len() {
            match bytes[cursor] {
                b'\\' => cursor = (cursor + 2).min(bytes.len()),
                b'"' => return Some(cursor),
                _ => cursor += 1,
            }
        }
        None
    }

    /// Deliberate non-copy literals in the native modules. These are stable
    /// menu/window/event ids, action and log context, documented English
    /// backend errors, the product name, accelerators, or format-only pieces;
    /// none is rendered as tray/menu copy. A new entry here needs that same
    /// user-visible-exception justification.
    const NATIVE_LITERAL_ALLOWLIST: &[&str] = &[
        "show_hide_window",
        "open_now",
        "pause_sync",
        "resume_sync",
        "current_track",
        "sync_status",
        "play_pause",
        "previous",
        "next",
        "shuffle",
        "repeat",
        "devices",
        "queue",
        "devices|",
        "snooze|30m",
        "snooze|1h",
        "snooze|tomorrow",
        "snooze|next_meeting",
        "snooze|resume",
        "snooze|",
        "tomorrow",
        "next_meeting",
        "resume",
        "manualstatus|",
        "manualstatus|clear",
        "volume|",
        "seek|",
        "profile|base",
        "profile|",
        "settings",
        "open_logs",
        "quit",
        "show_dashboard",
        "show_logs",
        "about",
        "main",
        "empty",
        "none",
        "transfer",
        "pause",
        "play",
        "snooze",
        "profile",
        "volume",
        "seek",
        "dashboard",
        "logs",
        "macos",
        "linux",
        "toggle-pause",
        "navigate",
        "open-logs-folder",
        "play/pause state",
        "playback-error",
        "tray-click",
        "playback-state-changed",
        "app-shutdown",
        "show-about",
        "pause/resume",
        "profile (empty placeholder)",
        "manual status clear",
        "manual status pick (stale)",
        "manual status pick",
        "volume (stale)",
        "seek (stale)",
        "seek (no track)",
        "transfer device list",
        "tray icon",
        "refresh_tray_from_state",
        "<id len={}>",
        "<legacy index={}>",
        "<invalid>",
        "{}|none",
        "{}|none|{}",
        "{PROFILE_ITEM_PREFIX}empty",
        "{MANUAL_STATUS_ITEM_PREFIX}{idx}",
        "{MANUAL_STATUS_ITEM_PREFIX}none",
        "{VOLUME_ITEM_PREFIX}{percent}",
        "CmdOrCtrl+,",
        "CmdOrCtrl+Shift+L",
        "CmdOrCtrl+Q",
        "CmdOrCtrl+1",
        "CmdOrCtrl+2",
        "PresenceJam",
        "Tray already initialized",
        "No default icon",
        "unknown panic",
        "Tray not initialized",
        "No active playback device - pick one from the tray Devices menu",
        "Failed to set tray menu: {}",
        "{} unavailable: {}",
        "main window not found",
        "Failed to set window menu: {}",
    ];

    /// True for copy-like literals: either whitespace makes them a phrase, or
    /// three ASCII letters catch single-word native labels such as "Quit".
    fn looks_like_native_copy(value: &str) -> bool {
        value.contains(' ') || value.bytes().filter(u8::is_ascii_alphabetic).count() >= 3
    }

    /// True for format-only decorations. Once `{...}` placeholders are
    /// removed, no ASCII letters remain (for example `🎵 {} - {}` or `✓ {}`).
    fn is_format_only_literal(value: &str) -> bool {
        let mut rest = value;
        while let Some(start) = rest.find('{') {
            let after = &rest[start..];
            let Some(end) = after.find('}') else {
                break;
            };
            rest = &after[end + 1..];
            rest = rest.trim_start_matches('{');
        }
        !rest.bytes().any(|byte| byte.is_ascii_alphabetic())
    }

    /// Scans already-isolated production source and returns copy-like literals
    /// absent from the explicit native exception list. Table values are not an
    /// exemption: rendering a literal directly is still an i18n violation.
    fn native_literal_offenders(src: &str) -> Vec<String> {
        let mut offenders: Vec<String> = lexed_double_quoted_literals(src)
            .into_iter()
            .filter(|value| looks_like_native_copy(value))
            .filter(|value| !NATIVE_LITERAL_ALLOWLIST.contains(value))
            .filter(|value| !value.starts_with("[TRAY]") && !value.starts_with("[MENU]"))
            .filter(|value| !is_format_only_literal(value))
            .map(|value| format!("{:?}", value))
            .collect();
        offenders.sort_unstable();
        offenders.dedup();
        offenders
    }

    /// Mirrors the frontend's `Dict` parity test: the eight tables describe
    /// exactly the fields `Strings` declares, in the same order.
    ///
    /// Why a source scan survives here (issue #778 allows exactly this
    /// shape): the invariant is the declared-field list parsed from this
    /// module's own source; the struct declaration is not runtime behaviour,
    /// so the field set is pinned at the source.
    #[test]
    fn tables_carry_an_identical_field_set() {
        let declared = declared_field_names(include_str!("i18n.rs"));
        assert!(
            declared.len() > 20,
            "the parser must find the whole struct, found {:?}",
            declared
        );
        for (tag, table) in [
            ("en", &EN),
            ("de", &DE),
            ("fr", &FR),
            ("es", &ES),
            ("it", &IT),
            ("pl", &PL),
            ("pt", &PT),
            ("nl", &NL),
        ] {
            let names: Vec<String> = table
                .values()
                .iter()
                .map(|(name, _)| (*name).to_string())
                .collect();
            assert_eq!(
                names, declared,
                "the `{}` table must cover every `Strings` field in declaration order",
                tag
            );
        }
    }

    /// A table that is a copy of English would render a non-English UI as English.
    /// (#984 — the five new tables are model-written; this pins that they are
    /// real translations, not English passed through, pending human review.)
    /// A handful of fields are legitimate cognates — the correct word in the
    /// target language happens to match English — and are allowlisted by
    /// (tag, field) pair, never by pattern: Italian macOS "File", Dutch
    /// "Help", and "Volume" as the standard audio term in Italian,
    /// Portuguese and Dutch (French says "Volume sonore", Spanish "Volumen").
    #[test]
    fn non_english_tables_translate_every_field() {
        const COGNATES: &[(&str, &str)] = &[
            ("it", "menu_file"),
            ("nl", "menu_help"),
            ("it", "volume_menu"),
            ("pt", "volume_menu"),
            ("nl", "volume_menu"),
        ];
        let en = EN.values();
        for (tag, table) in [
            ("de", &DE),
            ("fr", &FR),
            ("es", &ES),
            ("it", &IT),
            ("pl", &PL),
            ("pt", &PT),
            ("nl", &NL),
        ] {
            for ((name, english), (_, translated)) in en.iter().zip(table.values()) {
                let english: &'static str = english;
                let name: &'static str = name;
                if COGNATES.contains(&(tag, name)) {
                    continue;
                }
                assert_ne!(
                    translated, english,
                    "the `{}` table still carries the English copy for `{}`",
                    tag, name
                );
                assert!(
                    !translated.trim().is_empty(),
                    "the `{}` table is empty for `{}`",
                    tag,
                    name
                );
            }
        }
    }

    /// Issue #674: a locale the binary does not know must render English and
    /// say so, and the tag a caller persists must be one of `LOCALES`.
    /// Issue #984: the five new tags resolve, and `pt-BR` beats `pt`.
    #[test]
    fn unknown_locale_falls_back_to_english() {
        assert_eq!(resolve_tag(None), "en", "the pre-4.7 default is English");
        assert_eq!(resolve_tag(Some("")), "en", "a blank tag is not a locale");
        assert_eq!(resolve_tag(Some("   ")), "en");
        assert_eq!(resolve_tag(Some("zz")), "en", "an unknown tag falls back");
        assert_eq!(resolve_tag(Some("ja")), "en", "Japanese is not shipped");
        assert_eq!(resolve_tag(Some("pt-BR")), "pt", "the regional tag wins");
        assert_eq!(resolve_tag(Some("PT-br")), "pt", "case is folded");
        assert_eq!(resolve_tag(Some("es-ES")), "es");
        assert_eq!(resolve_tag(Some("it")), "it");
        assert_eq!(resolve_tag(Some("pl-PL")), "pl");
        assert_eq!(resolve_tag(Some("pt")), "pt");
        assert_eq!(resolve_tag(Some("nl_NL")), "nl");
        assert_eq!(resolve_tag(Some("en-GB")), "en");
        assert_eq!(
            resolve_tag(Some("DE-at")),
            "de",
            "case and region are folded"
        );
        assert_eq!(resolve_tag(Some("fr_CA")), "fr");
        assert!(LOCALES.contains(&resolve_tag(Some("zz"))));
        assert_eq!(
            strings_for("zz").show_window,
            EN.show_window,
            "an uncanonical tag must never render a half-translated menu"
        );
        assert_eq!(
            strings_for("pt").show_window,
            PT.show_window,
            "the Portuguese table must reach the builders"
        );
    }

    /// The tray/menu builders render from the owned [`LocaleState`], which is
    /// installed from the mounted config — this is the startup path in one
    /// test.
    #[test]
    fn install_from_config_value_selects_the_table() {
        let state = crate::AppState::new();
        assert_eq!(
            state.locale.install_from_config_value(&state),
            "en",
            "before the config load there is no locale, so English"
        );
        assert_eq!(state.locale.strings().show_window, EN.show_window);

        {
            let mut guard = state.config.get_mut();
            *guard = Some(std::sync::Arc::new(crate::config::AppConfig {
                locale: Some("de".to_string()),
                ..Default::default()
            }));
        }
        assert_eq!(state.locale.install_from_config_value(&state), "de");
        assert_eq!(
            state.locale.strings().show_window,
            DE.show_window,
            "the installed locale must reach the builders through the owned table"
        );

        {
            let mut guard = state.config.get_mut();
            *guard = Some(std::sync::Arc::new(crate::config::AppConfig {
                locale: Some("zz".to_string()),
                ..Default::default()
            }));
        }
        assert_eq!(state.locale.install_from_config_value(&state), "en");
        assert_eq!(state.locale.strings().show_window, EN.show_window);
    }

    /// Every config write path converges on this helper (4.7.0, issue #674):
    /// it installs the persisted locale and tells the caller whether the
    /// visible surfaces actually need relabelling.
    #[test]
    fn install_from_config_reports_only_real_locale_changes() {
        let state = crate::AppState::new();
        let cfg = |locale: Option<&str>| crate::config::AppConfig {
            locale: locale.map(str::to_string),
            ..Default::default()
        };

        assert!(
            state.locale.install_from_config(&cfg(Some("de"))),
            "switching to a new locale must ask for a repaint"
        );
        assert_eq!(state.locale.strings().show_window, DE.show_window);
        assert!(
            !state.locale.install_from_config(&cfg(Some("de"))),
            "the same locale again must not rebuild the menus"
        );
        assert!(state.locale.install_from_config(&cfg(Some("fr"))));
        assert!(
            state.locale.install_from_config(&cfg(None)),
            "clearing the field is a change back to the English default"
        );
        assert!(
            !state.locale.install_from_config(&cfg(None)),
            "the English default is stable"
        );
        assert_eq!(state.locale.strings().show_window, EN.show_window);
    }

    /// Issue #758 slice 3 (final): two `AppState`s hold two locale tables.
    /// Installing German on one and French on the other renders the German
    /// table from the first and the French table from the second, with
    /// neither observing the other. Fails pre-fix by construction: a single
    /// process-wide `CURRENT` static cannot hold two locales at once, so the
    /// second install would overwrite the first.
    #[test]
    fn two_app_states_do_not_share_the_locale_table() {
        let first = crate::AppState::new();
        let second = crate::AppState::new();
        assert_eq!(first.locale.install(Some("de")), "de");
        assert_eq!(second.locale.install(Some("fr")), "fr");
        assert_eq!(
            first.locale.strings().show_window,
            DE.show_window,
            "the first state must keep rendering German after the second installs French"
        );
        assert_eq!(
            second.locale.strings().show_window,
            FR.show_window,
            "the second state must render French"
        );
        assert_eq!(first.locale.tag(), "de");
        assert_eq!(second.locale.tag(), "fr");
    }

    /// Issue #843: scan forward, not only for table values reappearing in the
    /// two modules that build native surfaces. A new English-only label must
    /// enter all eight tables before it can live there.
    ///
    /// Why a source scan survives here (issue #778 allows exactly this
    /// shape): the invariant is zero copy-like literals outside the tables
    /// and allowlist; literal placement across modules is structural, so the
    /// sweep is pinned at the source.
    #[test]
    fn no_user_visible_literal_stays_hard_coded() {
        let mut offenders = Vec::new();
        for (module, src) in [
            ("tray/mod.rs", include_str!("tray/mod.rs")),
            ("tray/cache.rs", include_str!("tray/cache.rs")),
            ("tray/dedup.rs", include_str!("tray/dedup.rs")),
            ("tray/snooze.rs", include_str!("tray/snooze.rs")),
            ("tray/devices.rs", include_str!("tray/devices.rs")),
            ("tray/actions.rs", include_str!("tray/actions.rs")),
            ("menu.rs", include_str!("menu.rs")),
        ] {
            offenders.extend(
                native_literal_offenders(prod_source(src))
                    .into_iter()
                    .map(|literal| format!("{} hard-codes {}", module, literal)),
            );
        }
        assert!(
            offenders.is_empty(),
            "user-visible literals must come from the i18n tables: {:?}",
            offenders
        );
    }

    /// Proves translated table values remain offenses when hard-coded, while
    /// the same label supplied through a field reference is accepted.
    #[test]
    fn native_literal_scanner_rejects_translated_copy_and_accepts_field_reference() {
        let source = r#"
            let s = state.locale.strings();
            MenuItemBuilder::with_id(ID_KNOWN_ACTION, s.next);
            MenuItemBuilder::with_id(ID_ENGLISH_ACTION, "Next");
            MenuItemBuilder::with_id(ID_FRENCH_ACTION, "Suivant");
            MenuItemBuilder::with_id(ID_NEW_ACTION, "Brand new action");
        "#;

        assert_eq!(
            native_literal_offenders(source),
            vec![r#""Brand new action""#, r#""Next""#, r#""Suivant""#,]
        );
    }

    /// URL punctuation inside a string must not turn the string into a
    /// comment, and both ordinary and raw URL strings must still be scanned.
    #[test]
    fn native_literal_scanner_keeps_urls_inside_strings() {
        let source = r##"
            let endpoint = "https://example.test/Copy";
            let raw_endpoint = r#"https://example.test/Raw copy"#;
        "##;

        assert_eq!(
            native_literal_offenders(source),
            vec![
                r#""https://example.test/Copy""#,
                r#""https://example.test/Raw copy""#,
            ]
        );
    }

    /// Quoted copy in line and block comments is not a native literal.
    #[test]
    fn native_literal_scanner_ignores_line_and_block_comments() {
        let source = r#"
            // "Commented copy" https://example.test
            /* "Block-commented copy"
               /* nested "still commented" */
            */
            let s = state.locale.strings();
            MenuItemBuilder::with_id(ID_KNOWN_ACTION, s.next);
        "#;

        assert!(native_literal_offenders(source).is_empty());
    }
    /// Char literals and lifetimes must not be mistaken for string starts;
    /// a real string after them is still scanned.
    #[test]
    fn native_literal_scanner_handles_char_boundaries() {
        let source = r#"
            let quote = '"';
            let apostrophe = '\'';
            let emoji = '😀';
            let lifetime: &'static str = "Visible copy";
        "#;

        assert_eq!(native_literal_offenders(source), vec![r#""Visible copy""#]);
    }
}
