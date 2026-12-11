import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { unified } from '@astrojs/markdown-remark';
import remarkPeleMermaid from './scripts/remark-pele-mermaid.mjs';

export default defineConfig({
  site: 'https://puma.io',
  markdown: {
    processor: unified({
      remarkPlugins: [remarkPeleMermaid],
    }),
  },
  integrations: [
    starlight({
      title: 'Puma',
      description: 'A fast, multi-threaded, and highly parallel HTTP/1.1 web server for Ruby and Rack.',
      logo: {
        src: './public/images/logos/downloads/standard-logo.svg',
        alt: 'Puma',
        replacesTitle: true,
      },
      favicon: '/images/logos/downloads/favicon.svg',
      components: {
        Footer: './src/components/Footer.astro',
      },
      head: [
        {
          tag: 'link',
          attrs: {
            rel: 'expect',
            blocking: 'render',
            href: '#__puma_ready',
          },
        },
      ],
      social: [
        { icon: 'github', label: 'GitHub', href: 'https://github.com/puma/puma' },
      ],
      customCss: [
        './src/styles/puma.css',
      ],
      sidebar: [
        {
          label: 'Core Guides',
          items: [
            { label: 'Configuration', slug: 'docs/configuration' },
            { label: 'Cluster Mode', slug: 'docs/cluster-mode' },
            { label: 'Architecture', slug: 'docs/architecture' },
            { label: 'Binding & Sockets', slug: 'docs/binding' },
            { label: 'HTTPS & SSL', slug: 'docs/ssl' },
            { label: 'Control Server & Stats', slug: 'docs/control-server' },
            { label: 'Restarts', slug: 'docs/restart' },
            { label: 'Signals', slug: 'docs/signals' },
            { label: 'Plugins', slug: 'docs/plugins' },
            { label: 'Glossary', slug: 'docs/glossary' },
          ],
        },
        {
          label: 'Configuration Reference',
          items: [
            { label: 'Config Generator', slug: 'config-generator' },
            { label: 'Overview & Env Vars', slug: 'docs/reference' },
            { label: 'Binding, Ports & SSL', slug: 'docs/reference/binding' },
            { label: 'Threads & Concurrency', slug: 'docs/reference/concurrency' },
            { label: 'Cluster & Workers', slug: 'docs/reference/cluster' },
            { label: 'Timeouts & HTTP', slug: 'docs/reference/http' },
            { label: 'Lifecycle Hooks', slug: 'docs/reference/hooks' },
            { label: 'Logging, Errors & Control', slug: 'docs/reference/logging' },
            { label: 'App Loading, Restarts & Plugins', slug: 'docs/reference/app' },
          ],
        },
        {
          label: 'Deployment',
          items: [
            { label: 'Deployment Overview', slug: 'docs/deployment' },
            { label: 'systemd', slug: 'docs/deployment/systemd' },
            { label: 'Kubernetes', slug: 'docs/deployment/kubernetes' },
            { label: 'nginx', slug: 'docs/deployment/nginx' },
            { label: 'FreeBSD rc.d', slug: 'docs/deployment/rc-d' },
            { label: 'Rails Development Mode', slug: 'docs/rails-dev-mode' },
          ],
        },
        {
          label: 'Build & Support',
          items: [
            { label: 'Compile Options', slug: 'docs/compile-options' },
            { label: 'Java / JRuby Options', slug: 'docs/java-options' },
            { label: 'Support Policy', slug: 'docs/puma-support' },
          ],
        },
        {
          label: 'Upgrading',
          items: [
            { label: 'Puma 8.0 Upgrade', slug: 'docs/upgrading/8-0' },
            { label: 'Puma 7.0 Upgrade', slug: 'docs/upgrading/7-0' },
            { label: 'Puma 6.0 Upgrade', slug: 'docs/upgrading/6-0' },
            { label: 'Puma 5.0 Upgrade', slug: 'docs/upgrading/5-0' },
          ],
        },
        {
          label: 'Internals & Brand',
          items: [
            { label: 'Ruby API Docs (YARD)', link: '/puma/' },
            { label: 'Logos & Brand Assets', slug: 'logos-and-assets' },
          ],
        },
      ],
    }),
  ],
});
