<script lang="ts">
  import { currentView } from '#lib/stores/app';
  import PageHeader from './PageHeader.svelte';
  import Logo from './Logo.svelte';
  import { t } from '#lib/i18n';
  import type { TKey } from '#lib/i18n';

  // One build string: package version + ISO build date, injected by
  // vite.config.js. About renders it exactly once.
  const BUILD = import.meta.env.VITE_APP_BUILD ?? 'dev build';
  let { inShell = false }: { inShell?: boolean } = $props();

  // Real destinations only — no placeholder links.
  const REPO = 'https://github.com/Carme99/PresenceJam-Desktop';
  const LINKS: { key: TKey; href: string }[] = [
    { key: 'about.githubRepo', href: REPO },
    { key: 'about.releases', href: `${REPO}/releases` },
    { key: 'about.reportIssue', href: `${REPO}/issues` },
    { key: 'about.acknowledgements', href: `${REPO}/blob/main/ACKNOWLEDGEMENTS.md` },
    { key: 'about.license', href: `${REPO}/blob/main/LICENSE` }
  ] as const;

  function goBack() {
    currentView.set('dashboard');
  }
</script>

<div class="about">
  <PageHeader title="PresenceJam" onBack={goBack} hideBack={inShell} showLogo={false} showThemeToggle={false} />

  <!-- #742: the skip link's target is the body below the header. Only one
       view mounts at a time, so the id stays unique per document. -->
  <main class="about-card" id="main-content" tabindex="-1">
    <header class="identity">
      <div class="logo-wrap"><Logo size={56} title={null} /></div>
      <div class="identity-text">
        <p class="tagline">{t('common.tagline')}</p>
        <p class="version">{t('about.version', { version: BUILD })}</p>
      </div>
    </header>

    <p class="description">{t('about.description')}</p>

    <dl class="facts">
      <div>
        <dt>{t('about.statusSync')}</dt>
        <dd>{t('about.live')}</dd>
      </div>
      <div>
        <dt>{t('about.auth')}</dt>
        <dd>{t('about.authMethod')}</dd>
      </div>
      <div>
        <dt>{t('about.storage')}</dt>
        <dd>{t('about.osKeychain')}</dd>
      </div>
      <div>
        <dt>{t('about.licenseLabel')}</dt>
        <dd>{t('about.licenseValue')}</dd>
      </div>
    </dl>

    <section class="credits" aria-label={t('about.creditsTitle')}>
      <h2>{t('about.creditsTitle')}</h2>
      <p>{t('about.creditsBody')}</p>
    </section>

    <nav class="links" aria-label={t('about.linksAria')}>
      {#each LINKS as link (link.key)}
        <a href={link.href} target="_blank" rel="noopener noreferrer">
          {t(link.key)}
          <span class="external" aria-hidden="true">↗</span>
        </a>
      {/each}
    </nav>
  </main>
</div>

<style>
  .about {
    height: 100%;
    min-height: 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    padding: var(--sp-5);
    max-width: 860px;
    margin: 0 auto;
    overflow-y: auto;
  }
  .about-card {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    padding: var(--sp-5);
    background: var(--bg-surface);
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    min-width: 0;
  }
  .identity {
    display: flex;
    align-items: center;
    gap: var(--sp-4);
    min-width: 0;
  }
  .logo-wrap {
    width: 64px;
    height: 64px;
    border-radius: var(--r-lg);
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .identity-text {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    min-width: 0;
  }
  .tagline {
    margin: 0;
    font-size: var(--fs-lg);
    font-weight: 600;
    color: var(--fg);
  }
  .version {
    margin: 0;
    align-self: flex-start;
    font-size: var(--fs-xs);
    color: var(--fg-muted);
    padding: 2px var(--sp-2);
    border: 1px solid var(--border);
    border-radius: var(--r-pill);
    background: var(--bg-elevated);
    font-variant-numeric: tabular-nums;
  }
  .description {
    margin: 0;
    max-width: 68ch;
    color: var(--fg-muted);
    font-size: var(--fs-base);
    line-height: var(--lh-normal);
  }
  .facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: var(--sp-3);
    margin: 0;
    padding: var(--sp-3) 0;
    border-top: 1px solid var(--border);
    border-bottom: 1px solid var(--border);
  }
  .facts > div {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .facts dt {
    font-size: var(--fs-xs);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--fg-subtle);
    font-weight: 600;
  }
  .facts dd {
    margin: 0;
    font-size: var(--fs-sm);
    color: var(--fg);
    font-weight: 600;
  }
  .credits h2 {
    margin: 0 0 var(--sp-1);
    font-size: var(--fs-xs);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--fg-subtle);
    font-weight: 600;
  }
  .credits p {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
    line-height: var(--lh-normal);
  }
  .links {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2) var(--sp-4);
  }
  .links a {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-1);
    min-height: 24px;
    color: var(--accent-text);
    font-size: var(--fs-sm);
    font-weight: 600;
    text-decoration: none;
  }
  .links a:hover { text-decoration: underline; }
  .links a:focus-visible {
    outline: 2px solid var(--accent-text);
    outline-offset: 2px;
  }
  .external { color: var(--fg-subtle); font-size: var(--fs-xs); }
</style>
