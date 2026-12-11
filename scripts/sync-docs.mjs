import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE_ROOT = path.resolve(__dirname, '..');
const PUMA_SOURCE = path.resolve(
  SITE_ROOT,
  process.env.PUMA_SOURCE_DIR || '../puma'
);

if (!fs.existsSync(path.join(PUMA_SOURCE, 'docs'))) {
  console.error(`Could not find Puma docs at ${path.join(PUMA_SOURCE, 'docs')}`);
  console.error('Set PUMA_SOURCE_DIR to a local checkout of puma/puma.');
  process.exit(1);
}

// Detect version from lib/puma/const.rb unless explicitly overridden
function detectVersion(sourceDir) {
  const constRb = fs.readFileSync(path.join(sourceDir, 'lib/puma/const.rb'), 'utf8');
  const match = constRb.match(/PUMA_VERSION\s*=\s*(?:VERSION\s*=\s*)?["']([^"']+)["']/);
  return match ? match[1] : 'unknown';
}

const version = process.env.PUMA_VERSION || detectVersion(PUMA_SOURCE);
const tag = process.env.PUMA_TAG || `v${version}`;

// Walk docs/ recursively
function walkMarkdown(dir, base = dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkMarkdown(full, base));
    } else if (entry.name.endsWith('.md')) {
      results.push(path.relative(base, full).split(path.sep).join('/'));
    }
  }
  return results.sort();
}

// Map source relative path under docs/ -> Starlight route slug under /docs/
function toDocRoute(relPath) {
  if (relPath === 'deployment/README.md') return 'deployment';
  if (relPath === 'deployment/rc.d/README.md') return 'deployment/rc-d';
  if (relPath === 'GLOSSARY.md') return 'glossary';

  const upgradeMatch = relPath.match(/^upgrading\/(\d+)\.(\d+)-Upgrade\.md$/i);
  if (upgradeMatch) {
    return `upgrading/${upgradeMatch[1]}-${upgradeMatch[2]}`;
  }

  return relPath
    .replace(/\/README\.md$/i, '')
    .replace(/\.md$/i, '')
    .toLowerCase()
    .replace(/_/g, '-')
    .replace(/\./g, '-');
}

function toOutputPath(relPath) {
  const route = toDocRoute(relPath);
  if (relPath === 'deployment/README.md') {
    return path.join(SITE_ROOT, 'src/content/docs/docs/deployment/index.md');
  }
  return path.join(SITE_ROOT, 'src/content/docs/docs', `${route}.md`);
}

// Prototype Mermaid replacements for the 3 PNGs in docs/architecture.md (#3933).
// Once puma/puma#3933 replaces the PNGs with Mermaid directly, these are no-ops.
const ARCHITECTURE_MERMAID = {
  'images/puma-general-arch.png': [
    '```mermaid',
    'flowchart LR',
    '  Client[Client] -->|Connect| Socket[Socket]',
    '  Socket -.->|Listen| W1',
    '  Socket -.->|Listen| W2',
    '  subgraph Puma[Puma]',
    '    Runner[Master / Runner]',
    '    subgraph W1[Worker 1]',
    '      T1[Thread] ~~~ T2[Thread]',
    '    end',
    '    subgraph W2[Worker 2]',
    '      T3[Thread] ~~~ T4[Thread]',
    '    end',
    '  end',
    '```',
  ].join('\n'),
  'images/puma-connection-flow.png': [
    '```mermaid',
    'flowchart LR',
    '  subgraph Socket[Socket]',
    '    Backlog["Backlog<br/>Unaccepted"]',
    '  end',
    '  subgraph Worker[Worker]',
    '    Reactor["Reactor<br/>Accepted"]',
    '    Todo["Todo Queue<br/>Bytes Read"]',
    '    subgraph Pool[Thread Pool]',
    '      Idle["Idle Thread"]',
    '      Busy["Active Thread<br/>Rack App"]',
    '    end',
    '    Reactor -.-> Todo',
    '    Todo -.-> Pool',
    '  end',
    '  Backlog -.->|Accept| Reactor',
    '```',
  ].join('\n'),
  'images/puma-connection-flow-no-reactor.png': [
    '```mermaid',
    'flowchart LR',
    '  subgraph Socket[Socket]',
    '    Backlog["Backlog<br/>Unaccepted"]',
    '  end',
    '  subgraph Worker[Worker — queue_requests: false]',
    '    Todo["Todo Queue<br/>Accepted"]',
    '    subgraph Pool[Thread Pool]',
    '      T1["Thread<br/>Read Request"]',
    '      T2["Thread<br/>Rack App"]',
    '    end',
    '    Todo -.-> Pool',
    '  end',
    '  Backlog -.->|Accept| Todo',
    '```',
  ].join('\n'),
};

function yamlQuote(str) {
  return JSON.stringify(str);
}

// Convert a single docs markdown file for Starlight
function transformMarkdown(relPath, raw, routeMap) {
  let body = raw.replace(/\r\n/g, '\n');

  // Normalize capitalized code fence languages for Shiki / Expressive Code (e.g. ```Dockerfile -> ```dockerfile)
  body = body.replace(/^```([A-Z][A-Za-z0-9_-]*)/gm, (_, lang) => `\`\`\`${lang.toLowerCase()}`);

  // Prototype #3933 swap for architecture.md PNGs -> Mermaid blocks
  if (relPath === 'architecture.md') {
    for (const [imgPath, mermaidBlock] of Object.entries(ARCHITECTURE_MERMAID)) {
      const escaped = imgPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      body = body.replace(new RegExp(`!\\[[^\\]]*\\]\\(${escaped}\\)`, 'g'), mermaidBlock);
    }
  }

  // Extract first H1 for Starlight frontmatter title and remove the duplicate H1
  let title = path.basename(relPath, '.md').replace(/[_-]/g, ' ');
  const h1Match = body.match(/^#\s+(.+?)\s*$/m);
  if (h1Match) {
    title = h1Match[1].replace(/`/g, '').trim();
    body = body.replace(/^#\s+.+?\n+/, '');
  }
  if (relPath === 'GLOSSARY.md') title = 'Glossary';

  // Rewrite relative markdown links & images
  const sourceDir = path.posix.dirname(relPath);
  body = body.replace(/(!?)\[([^\]]*)\]\(([^)\s]+)\)/g, (full, bang, label, target) => {
    if (/^(https?:|mailto:|#)/i.test(target)) return full;

    const [cleanTarget, hash] = target.split('#');
    const anchor = hash ? `#${hash}` : '';

    // Images inside docs/images/
    if (bang === '!') {
      const resolved = path.posix.normalize(path.posix.join(sourceDir, cleanTarget));
      if (resolved.startsWith('images/')) {
        return `![${label}](/docs-images/${resolved.slice('images/'.length)})`;
      }
      return full;
    }

    // Resolve path relative to docs/
    const resolvedFromDocs = path.posix.normalize(path.posix.join(sourceDir, cleanTarget));

    // Link stays inside docs/
    if (!resolvedFromDocs.startsWith('..')) {
      if (routeMap.has(resolvedFromDocs)) {
        return `[${label}](/docs/${routeMap.get(resolvedFromDocs)}/${anchor})`;
      }
      // Directory link like deployment/
      const asReadme = path.posix.join(resolvedFromDocs, 'README.md');
      if (routeMap.has(asReadme)) {
        return `[${label}](/docs/${routeMap.get(asReadme)}/${anchor})`;
      }
      // Non-markdown file inside docs/ (e.g. rc.d/puma) -> link to GitHub
      return `[${label}](https://github.com/puma/puma/blob/${tag}/docs/${resolvedFromDocs}${anchor})`;
    }

    // Link points outside docs/ (e.g. ../lib/puma/dsl.rb, ../../History.md)
    const repoRel = path.posix.normalize(path.posix.join('docs', resolvedFromDocs));
    return `[${label}](https://github.com/puma/puma/blob/${tag}/${repoRel}${anchor})`;
  });

  const frontmatter = [
    '---',
    `title: ${yamlQuote(title)}`,
    `editUrl: ${yamlQuote(`https://github.com/puma/puma/edit/main/docs/${relPath}`)}`,
    '---',
    '',
  ].join('\n');

  return frontmatter + body.trimStart();
}

// Clean generated output directories
const docsOutDir = path.join(SITE_ROOT, 'src/content/docs/docs');
const imagesOutDir = path.join(SITE_ROOT, 'public/docs-images');
const generatedDir = path.join(SITE_ROOT, 'src/generated');

fs.rmSync(docsOutDir, { recursive: true, force: true });
fs.rmSync(imagesOutDir, { recursive: true, force: true });
fs.mkdirSync(docsOutDir, { recursive: true });
fs.mkdirSync(imagesOutDir, { recursive: true });
fs.mkdirSync(generatedDir, { recursive: true });

// 1. Sync Markdown guides
const docsSrcDir = path.join(PUMA_SOURCE, 'docs');
const mdFiles = walkMarkdown(docsSrcDir);
const routeMap = new Map(mdFiles.map((rel) => [rel, toDocRoute(rel)]));

for (const rel of mdFiles) {
  const raw = fs.readFileSync(path.join(docsSrcDir, rel), 'utf8');
  const outFile = toOutputPath(rel);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, transformMarkdown(rel, raw, routeMap));
}

// 2. Copy docs/images/
const srcImagesDir = path.join(docsSrcDir, 'images');
if (fs.existsSync(srcImagesDir)) {
  for (const entry of fs.readdirSync(srcImagesDir)) {
    fs.copyFileSync(path.join(srcImagesDir, entry), path.join(imagesOutDir, entry));
  }
}

// 3. Write release metadata for landing page / navbar
const releaseMeta = {
  version,
  tag,
  repoUrl: 'https://github.com/puma/puma',
  syncedAt: new Date().toISOString(),
};
fs.writeFileSync(
  path.join(generatedDir, 'release.json'),
  JSON.stringify(releaseMeta, null, 2) + '\n'
);

console.log(`Synced ${mdFiles.length} docs from ${PUMA_SOURCE} (${tag})`);

// 3b. Generate native Starlight Configuration Reference pages from lib/puma/dsl.rb
const yardBin = process.env.YARD_BIN;
const bundleEnv = {
  ...process.env,
  BUNDLE_GEMFILE: path.join(SITE_ROOT, 'Gemfile'),
};
const dslOutDir = path.join(SITE_ROOT, 'src/content/docs/docs/reference');
try {
  if (yardBin) {
    const rubyBin =
      process.env.RUBY_BIN ||
      (yardBin.includes('/') ? path.join(path.dirname(yardBin), 'ruby') : 'ruby');
    execFileSync(
      rubyBin,
      [path.join(__dirname, 'generate-dsl-docs.rb'), PUMA_SOURCE, dslOutDir, tag],
      { cwd: SITE_ROOT, stdio: 'inherit' }
    );
  } else {
    execFileSync(
      'bundle',
      ['exec', 'ruby', path.join(__dirname, 'generate-dsl-docs.rb'), PUMA_SOURCE, dslOutDir, tag],
      { cwd: SITE_ROOT, env: bundleEnv, stdio: 'inherit' }
    );
  }
} catch (err) {
  console.error(`Failed to generate DSL reference docs: ${err.message}`);
  process.exit(1);
}

// 3c. Generate /llms.txt and /llms-full.txt for AI agents & coding tools
function generateLlmsFiles() {
  const siteBase = 'https://puma.io';
  const guideLinks = mdFiles.map((rel) => {
    const route = toDocRoute(rel);
    const outFile = toOutputPath(rel);
    const md = fs.readFileSync(outFile, 'utf8');
    const titleMatch = md.match(/^title:\s*"(.+)"$/m);
    const title = titleMatch ? titleMatch[1] : route;
    return { title, url: `${siteBase}/docs/${route}/`, file: outFile };
  });

  const refOrder = [
    ['index.md', 'Configuration Reference Overview & Env Vars', '/docs/reference/'],
    ['binding.md', 'Binding, Ports & SSL', '/docs/reference/binding/'],
    ['concurrency.md', 'Threads & Concurrency', '/docs/reference/concurrency/'],
    ['cluster.md', 'Cluster & Workers', '/docs/reference/cluster/'],
    ['http.md', 'Timeouts & HTTP', '/docs/reference/http/'],
    ['hooks.md', 'Lifecycle Hooks', '/docs/reference/hooks/'],
    ['logging.md', 'Logging, Errors & Control', '/docs/reference/logging/'],
    ['app.md', 'App Loading, Restarts & Plugins', '/docs/reference/app/'],
  ];

  const refLinks = refOrder
    .map(([file, title, urlPath]) => ({
      title,
      url: `${siteBase}${urlPath}`,
      file: path.join(dslOutDir, file),
    }))
    .filter((entry) => fs.existsSync(entry.file));

  const llmsTxt = [
    `# Puma (${tag})`,
    '',
    '> Puma is a simple, fast, multi-threaded, and highly parallel HTTP/1.1 web server for Ruby and Rack applications, and the default web server for Ruby on Rails.',
    '',
    `Full single-file documentation bundle: ${siteBase}/llms-full.txt`,
    '',
    '## Guides',
    '',
    ...guideLinks.map((g) => `- [${g.title}](${g.url})`),
    '',
    '## Configuration Reference (config/puma.rb)',
    '',
    ...refLinks.map((r) => `- [${r.title}](${r.url})`),
    '',
    '## Tools & API',
    '',
    `- [Interactive config/puma.rb Generator](${siteBase}/config-generator/)`,
    `- [Ruby API Documentation (YARD)](${siteBase}/puma/)`,
    `- [Source Code on GitHub](https://github.com/puma/puma/tree/${tag})`,
    '',
  ].join('\n');

  const stripFrontmatterAndHtml = (raw) =>
    raw
      .replace(/^---\n[\s\S]*?\n---\n+/, '')
      .replace(/<div class="dsl-sig"><code>([^<]+)<\/code>[\s\S]*?<\/div>/g, 'Signature: `$1`')
      .replace(/<[^>]+>/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

  const fullSections = [
    `# Puma ${version} (${tag}) — Complete Documentation`,
    '',
    `Source: https://puma.io | GitHub: https://github.com/puma/puma/tree/${tag}`,
    '',
  ];

  for (const item of [...guideLinks, ...refLinks]) {
    const raw = fs.readFileSync(item.file, 'utf8');
    fullSections.push(`---\n\n# ${item.title}\n\nURL: ${item.url}\n\n${stripFrontmatterAndHtml(raw)}\n`);
  }

  fs.writeFileSync(path.join(SITE_ROOT, 'public/llms.txt'), llmsTxt);
  fs.writeFileSync(path.join(SITE_ROOT, 'public/llms-full.txt'), fullSections.join('\n'));
  console.log(`Generated public/llms.txt and public/llms-full.txt (${guideLinks.length + refLinks.length} sections)`);
}

generateLlmsFiles();

// 4. Generate standard YARD API docs into public/puma/
if (process.env.SKIP_YARD !== '1') {
  const yardOut = path.join(SITE_ROOT, 'public/puma');
  fs.rmSync(yardOut, { recursive: true, force: true });
  const yardArgs = [
    'doc',
    '--output-dir',
    yardOut,
    '--title',
    `Puma ${version} API Documentation`,
    '--readme',
    'README.md',
    '--no-private',
    '--markup',
    'markdown',
    '--no-cache',
    '--no-yardopts',
    '--quiet',
    'lib/**/*.rb',
    'ext/puma_http11/*.c',
    '-',
    'History.md',
    'LICENSE',
  ];
  try {
    if (yardBin) {
      execFileSync(yardBin, yardArgs, { cwd: PUMA_SOURCE, stdio: 'inherit' });
    } else {
      execFileSync('bundle', ['exec', 'yard', ...yardArgs], {
        cwd: PUMA_SOURCE,
        env: bundleEnv,
        stdio: 'inherit',
      });
    }
    console.log(`Generated standard YARD API docs into public/puma/`);

    // 5. Emit static HTML redirect stubs for legacy puma/file.<name>.html URLs
    const legacyRedirects = {
      'file.architecture.html': '/docs/architecture/',
      'file.compile_options.html': '/docs/compile-options/',
      'file.deployment.html': '/docs/deployment/',
      'file.fork_worker.html': '/docs/cluster-mode/',
      'file.java_options.html': '/docs/java-options/',
      'file.kubernetes.html': '/docs/deployment/kubernetes/',
      'file.nginx.html': '/docs/deployment/nginx/',
      'file.plugins.html': '/docs/plugins/',
      'file.rails_dev_mode.html': '/docs/rails-dev-mode/',
      'file.restart.html': '/docs/restart/',
      'file.signals.html': '/docs/signals/',
      'file.stats.html': '/docs/control-server/',
      'file.systemd.html': '/docs/deployment/systemd/',
      'file.5.0-Upgrade.html': '/docs/upgrading/5-0/',
      'file.6.0-Upgrade.html': '/docs/upgrading/6-0/',
      'file.7.0-Upgrade.html': '/docs/upgrading/7-0/',
      'file.8.0-Upgrade.html': '/docs/upgrading/8-0/',
    };

    for (const [legacyFile, dest] of Object.entries(legacyRedirects)) {
      const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Redirecting to ${dest}</title>
  <meta http-equiv="refresh" content="0; url=${dest}">
  <link rel="canonical" href="https://puma.io${dest}">
</head>
<body>
  <p>Moved to <a href="${dest}">${dest}</a>.</p>
</body>
</html>
`;
      fs.writeFileSync(path.join(yardOut, legacyFile), html);
    }
    console.log(`Wrote ${Object.keys(legacyRedirects).length} legacy file.*.html redirects`);
  } catch (err) {
    console.warn(`Skipping YARD generation (${err.message})`);
  }
}
