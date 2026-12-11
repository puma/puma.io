#!/usr/bin/env ruby
# frozen_string_literal: true

require "fileutils"
require "json"
require "yard"

puma_source = ARGV[0] || ENV.fetch("PUMA_SOURCE_DIR", "../puma")
out_dir     = ARGV[1] || File.expand_path("../src/content/docs/docs/reference", __dir__)
tag         = ARGV[2] || ENV.fetch("PUMA_TAG", "main")

dsl_path = File.join(puma_source, "lib/puma/dsl.rb")
abort "Missing #{dsl_path}" unless File.exist?(dsl_path)

YARD::Registry.clear
YARD::Parser::SourceParser.parse([dsl_path])

dsl_class = YARD::Registry.at("Puma::DSL")
abort "Could not find Puma::DSL in #{dsl_path}" unless dsl_class

CATEGORIES = [
  {
    slug: "binding",
    title: "Binding, Ports & SSL",
    description: "Bind TCP ports, UNIX domain sockets, TLS/SSL certificates, and systemd activated sockets.",
    methods: %w[bind port ssl_bind clear_binds! bind_to_activated_sockets],
  },
  {
    slug: "concurrency",
    title: "Threads & Concurrency",
    description: "Configure thread pools, I/O threads, request queueing, fibers, and selector backends.",
    methods: %w[threads max_io_threads fiber_per_request queue_requests io_selector_backend],
  },
  {
    slug: "cluster",
    title: "Cluster & Workers",
    description: "Configure multi-process workers, preloading, fork_worker, mold_worker, and worker health checks.",
    methods: %w[
      workers cluster single preload_app! fork_worker mold_worker
      worker_timeout worker_boot_timeout worker_shutdown_timeout
      worker_check_interval worker_culling_strategy wait_for_less_busy_worker
      silence_single_worker_warning silence_fork_callback_warning
    ],
  },
  {
    slug: "http",
    title: "Timeouts & HTTP",
    description: "Tune request timeouts, keep-alive limits, HTTP parser options, remote address handling, and Rack behavior.",
    methods: %w[
      first_data_timeout persistent_timeout idle_timeout shutdown_body_timeout
      enable_keep_alives max_keep_alive max_fast_inline early_hints
      http_content_length_limit allow_underscore_headers date_header
      set_remote_address rack_url_scheme nil_rack_input_on_empty_body
      continue_callback http_parser supported_http_methods
    ],
  },
  {
    slug: "hooks",
    title: "Lifecycle Hooks",
    description: "Run Ruby blocks on master boot, worker fork/boot/shutdown, refork, thread lifecycle, and out-of-band work.",
    methods: %w[
      after_booted after_stopped before_restart
      before_fork before_worker_fork after_worker_fork
      before_worker_boot before_worker_shutdown after_worker_shutdown
      before_refork after_refork after_mold_promotion before_mold_shutdown
      before_thread_start before_thread_exit out_of_band
    ],
  },
  {
    slug: "logging",
    title: "Logging, Errors & Control",
    description: "Control log output, formatters, low-level error handlers, pidfiles, state files, and the pumactl control server.",
    methods: %w[
      quiet debug log_requests stdout_redirect log_formatter custom_logger
      lowlevel_error_handler hook_error_handler shutdown_debug
      mutate_stdout_and_stderr_to_sync_on_write
      activate_control_app state_path state_permission pidfile tag
    ],
  },
  {
    slug: "app",
    title: "App Loading, Restarts & Plugins",
    description: "Configure Rack app loading, environment, working directory, plugins, bundler pruning, and shutdown behavior.",
    methods: %w[
      app rackup environment directory load plugin
      prune_bundler extra_runtime_dependencies
      restart_command force_shutdown_after drain_on_shutdown
      raise_exception_on_sigterm
    ],
  },
].freeze

# Build alias map: target_method_name -> [alias_names]
aliases_by_target = Hash.new { |h, k| h[k] = [] }
all_instance_methods = dsl_class.meths(scope: :instance, visibility: :public)

all_instance_methods.each do |m|
  next unless m.is_alias?
  orig = dsl_class.aliases[m]
  aliases_by_target[orig.to_s] << m.name.to_s if orig
end

# Collect real documented public DSL directives (skip internal plumbing & aliases)
directives = all_instance_methods.reject do |m|
  m.is_alias? ||
    m.name == :initialize ||
    m.name.to_s.start_with?("_") ||
    m.docstring.to_s.strip.empty?
end

# Map method -> category slug (honoring YARD @group if ever added to dsl.rb)
method_to_slug = {}
CATEGORIES.each do |cat|
  cat[:methods].each { |name| method_to_slug[name] = cat[:slug] }
end

by_category = Hash.new { |h, k| h[k] = [] }
uncategorized = []

directives.each do |m|
  name = m.name.to_s
  slug = method_to_slug[name]
  if slug
    by_category[slug] << m
  else
    uncategorized << m
  end
end

# Sort methods inside each category in the curated order (any extras alphabetically)
CATEGORIES.each do |cat|
  order = cat[:methods].each_with_index.to_h
  by_category[cat[:slug]].sort_by! { |m| [order.fetch(m.name.to_s, 999), m.name.to_s] }
end

# Map method name -> Starlight route + anchor for internal cross-links
def anchor_for(name)
  name.downcase.gsub(/[^a-z0-9_-]/, "")
end

method_links = {}
directives.each do |m|
  name = m.name.to_s
  slug = method_to_slug[name] || "other"
  method_links[name] = "/docs/reference/#{slug}/##{anchor_for(name)}"
end

def resolve_yard_link(ref, label, method_links)
  clean = ref.strip
  # Internal DSL method reference: #foo, foo, or Puma::DSL#foo
  if clean =~ /\A(?:Puma::DSL)?#?([a-z0-9_]+[!?]?)\z/ && method_links.key?($1)
    name = $1
    text = label && !label.empty? ? label : "`#{name}`"
    return "[#{text}](#{method_links[name]})"
  end

  # External URL in braces: {https://... label}
  if clean.start_with?("http://", "https://")
    text = label && !label.empty? ? label : clean
    return "[#{text}](#{clean})"
  end

  # Puma Ruby API class/method reference -> /puma/Puma/...
  if clean =~ /\A(Puma(?:::[A-Za-z0-9_]+)*)(?:([#.])([a-zA-Z0-9_]+[!?=]?))?\z/
    klass, sep, meth = $1, $2, $3
    url = "/puma/#{klass.gsub("::", "/")}.html"
    if meth
      kind = sep == "." ? "class_method" : "instance_method"
      url += "##{meth}-#{kind}"
    end
    text = label && !label.empty? ? label : "`#{clean}`"
    return "[#{text}](#{url})"
  end

  text = label && !label.empty? ? label : "`#{clean}`"
  text
end

def normalize_prose(text, method_links)
  return "" if text.nil? || text.strip.empty?

  lines = text.gsub("\r\n", "\n").split("\n")
  out = []
  in_fence = false
  in_indented_code = false
  indented_buf = []

  flush_indented = lambda do
    if in_indented_code
      # Trim trailing blank lines in code buffer
      indented_buf.pop while indented_buf.last == ""
      out << "```ruby"
      out.concat(indented_buf)
      out << "```"
      out << ""
      indented_buf.clear
      in_indented_code = false
    end
  end

  lines.each_with_index do |line, i|
    if line.strip.start_with?("```")
      flush_indented.call
      in_fence = !in_fence
      out << line
      next
    end

    if in_fence
      out << line
      next
    end

    # Detect standalone 4-space indented RDoc code block (not a nested markdown list)
    prev_blank = (i == 0) || out.empty? || out.last.strip.empty?
    if !in_indented_code && prev_blank && line.start_with?("  ") &&
       !line.lstrip.start_with?("*", "-", "+", "1.", "2.", "3.") &&
       (line.start_with?("    ") || line =~ /\A  [a-z_][a-z0-9_]*[\s(]/ || line =~ /\A  #/ || line =~ /\A  \|/)
      in_indented_code = true
      indented_buf << line.sub(/\A  /, "")
      next
    end

    if in_indented_code
      if line.strip.empty?
        indented_buf << ""
        next
      elsif line.start_with?("  ")
        indented_buf << line.sub(/\A  /, "")
        next
      else
        flush_indented.call
      end
    end

    # Skip code spans when rewriting inline RDoc +token+ and YARD {Ref}
    segments = line.split(/(`[^`]+`)/)
    transformed = segments.map do |seg|
      if seg.start_with?("`") && seg.end_with?("`")
        seg
      else
        # YARD {Ref} or {Ref Label}
        s = seg.gsub(/\{([^\s}]+)(?:\s+([^}]+))?\}/) do
          resolve_yard_link($1, $2, method_links)
        end
        # RDoc +code+ inline spans (avoid URLs and arithmetic)
        s = s.gsub(/(^|[\s(\['"])\+([A-Za-z0-9_:@\/.,*<>=-][A-Za-z0-9_:@\/.,*<>=\s-]*?)\+(?=[\s).,;:'"!?]|$)/) do
          "#{$1}`#{$2}`"
        end
        # Escape bare HTML-like angle brackets in prose (e.g. <host>) outside links
        s = s.gsub(/(?<![a-zA-Z0-9\/])<([a-z_][a-z0-9_-]*)>/i, '`<\1>`')
        s
      end
    end.join

    out << transformed
  end

  flush_indented.call
  out.join("\n").strip
end

def format_signature(meth)
  params = meth.parameters.map do |name, default|
    default ? "#{name} = #{default}" : name.to_s
  end
  params.empty? ? meth.name.to_s : "#{meth.name}(#{params.join(", ")})"
end

def escape_html(str)
  str.to_s
     .gsub("&", "&amp;")
     .gsub("<", "&lt;")
     .gsub(">", "&gt;")
     .gsub('"', "&quot;")
end

def render_method(meth, aliases, tag, method_links)
  name = meth.name.to_s
  sig  = format_signature(meth)
  line = meth.line
  src_url = "https://github.com/puma/puma/blob/#{tag}/lib/puma/dsl.rb#L#{line}"

  versions = meth.tags(:version).map { |t| t.text.to_s.strip }.reject(&:empty?)
  notes    = meth.tags(:note)
  params   = meth.tags(:param)
  examples = meth.tags(:example)
  sees     = meth.tags(:see)

  parts = []
  parts << "## #{name}"
  parts << ""

  badges = []
  versions.each do |v|
    label = v.start_with?("v") ? v : "v#{v}"
    badges << %(<span class="dsl-badge dsl-badge-version">#{escape_html(label)}</span>)
  end
  aliases.each do |al|
    badges << %(<span class="dsl-badge dsl-badge-alias">alias: <code>#{escape_html(al)}</code></span>)
  end
  badges << %(<a class="dsl-src-link" href="#{src_url}">dsl.rb:#{line}</a>)

  parts << %(<div class="dsl-sig"><code>#{escape_html(sig)}</code><span class="dsl-sig-meta" data-pagefind-ignore>#{badges.join("")}</span></div>)
  parts << ""

  prose = normalize_prose(meth.docstring.to_s, method_links)
  unless prose.empty?
    parts << prose
    parts << ""
  end

  unless params.empty?
    parts << "**Parameters**"
    parts << ""
    params.each do |p|
      type_str = p.types && !p.types.empty? ? " _(#{p.types.join(", ")})_" : ""
      desc = normalize_prose(p.text.to_s, method_links).gsub("\n", " ")
      parts << "- `#{p.name}`#{type_str}#{desc.empty? ? "" : " — #{desc}"}"
    end
    parts << ""
  end

  notes.each do |n|
    note_body = normalize_prose(n.text.to_s, method_links)
    next if note_body.empty?
    parts << ":::note"
    parts << note_body
    parts << ":::"
    parts << ""
  end

  examples.each do |ex|
    ex_title = ex.name.to_s.strip.gsub(/\+([A-Za-z0-9_:-]+)\+/, '\1').sub(/:\z/, "")
    ex_code  = ex.text.to_s.rstrip
    next if ex_code.empty?
    if ex_title.empty?
      parts << "```ruby"
    else
      parts << "```ruby title=#{JSON.generate(ex_title)}"
    end
    parts << ex_code
    parts << "```"
    parts << ""
  end

  unless sees.empty?
    links = sees.map do |s|
      resolve_yard_link(s.name.to_s, s.text.to_s.strip, method_links)
    end
    parts << "**See also:** #{links.join(", ")}"
    parts << ""
  end

  parts.join("\n")
end

FileUtils.rm_rf(out_dir)
FileUtils.mkdir_p(out_dir)

categories_to_write = CATEGORIES.dup
unless uncategorized.empty?
  warn "[generate-dsl-docs] Uncategorized DSL methods: #{uncategorized.map(&:name).join(", ")}"
  categories_to_write << {
    slug: "other",
    title: "Other Directives",
    description: "Additional Puma::DSL configuration directives.",
    methods: uncategorized.map { |m| m.name.to_s },
  }
  by_category["other"] = uncategorized.sort_by { |m| m.name.to_s }
end

HOOKS_TIMELINE_DIAGRAM = <<~MARKDOWN
  ## Hook Execution Timeline

  This timeline shows **which process or thread runs each hook** and in what order during cluster boot, request handling, reforking, and shutdown.

  ```mermaid
  sequenceDiagram
    participant M as Master
    participant W as Worker
    participant T as Thread
    Note over M: before_fork
    Note over M: before_worker_fork
    M->>W: fork()
    Note over M: after_worker_fork
    Note over W: before_worker_boot
    Note over M: after_booted
    W->>T: spawn
    Note over T: before_thread_start
    T->>T: Rack app.call(env)
    Note over T: out_of_band (idle)
    opt Refork / Mold
      Note over W: before_refork -> after_refork
      Note over W: after_mold_promotion / before_mold_shutdown
    end
    Note over M: before_restart (on restart)
    Note over T: before_thread_exit
    Note over W: before_worker_shutdown
    W-->>M: exit
    Note over M: after_worker_shutdown
    Note over M: after_stopped
  ```

MARKDOWN

# Write one Starlight Markdown page per category
categories_to_write.each do |cat|
  meths = by_category[cat[:slug]]
  next if meths.empty?

  frontmatter = [
    "---",
    "title: #{JSON.generate(cat[:title])}",
    "description: #{JSON.generate(cat[:description])}",
    "editUrl: #{JSON.generate("https://github.com/puma/puma/edit/main/lib/puma/dsl.rb")}",
    "---",
    "",
  ].join("\n")

  intro = "#{cat[:description]} All directives below are available inside `config/puma.rb` (extracted directly from [`lib/puma/dsl.rb`](https://github.com/puma/puma/blob/#{tag}/lib/puma/dsl.rb)).\n\n"
  intro += HOOKS_TIMELINE_DIAGRAM if cat[:slug] == "hooks"
  body  = meths.map { |m| render_method(m, aliases_by_target[m.name.to_s], tag, method_links) }.join("\n---\n\n")

  File.write(File.join(out_dir, "#{cat[:slug]}.md"), frontmatter + intro + body)
end

# Write Configuration Reference index page with category cards, env vars, and A-Z index
index_lines = [
  "---",
  'title: "Configuration Reference"',
  'description: "Complete reference for all config/puma.rb DSL directives and environment variables."',
  'editUrl: "https://github.com/puma/puma/edit/main/lib/puma/dsl.rb"',
  "---",
  "",
  "Every directive available in `config/puma.rb`, generated directly from [`Puma::DSL`](https://github.com/puma/puma/blob/#{tag}/lib/puma/dsl.rb) for Puma **#{tag}**. For config file lookup order and starter examples, see the [Configuration Guide](/docs/configuration/).",
  "",
  "## Categories",
  "",
  '<div class="dsl-dir-grid not-content">',
]

categories_to_write.each do |cat|
  meths = by_category[cat[:slug]]
  next if meths.empty?
  sample = meths.first(4).map { |m| "<code>#{escape_html(m.name.to_s)}</code>" }.join(" ")
  index_lines << <<~HTML.chomp
    <a class="dsl-dir-card" href="/docs/reference/#{cat[:slug]}/">
      <div class="dsl-dir-head">
        <strong>#{escape_html(cat[:title])}</strong>
        <span class="dsl-dir-count">#{meths.size}</span>
      </div>
      <p>#{escape_html(cat[:description])}</p>
      <div class="dsl-dir-sample">#{sample}</div>
    </a>
  HTML
end

index_lines << "</div>"
index_lines << ""
index_lines << "## Environment Variables"
index_lines << ""
index_lines << "Puma reads these environment variables automatically (overridden by explicit values in `config/puma.rb` or CLI flags):"
index_lines << ""
index_lines << "| Variable | Purpose | Related directive |"
index_lines << "| --- | --- | --- |"
index_lines << "| `WEB_CONCURRENCY` | Number of cluster worker processes (integer or `auto`) | [`workers`](/docs/reference/cluster/#workers) |"
index_lines << "| `PUMA_MIN_THREADS` / `MIN_THREADS` | Minimum threads per worker | [`threads`](/docs/reference/concurrency/#threads) |"
index_lines << "| `PUMA_MAX_THREADS` / `MAX_THREADS` | Maximum threads per worker | [`threads`](/docs/reference/concurrency/#threads) |"
index_lines << "| `PUMA_PERSISTENT_TIMEOUT` | Keep-alive idle timeout in seconds | [`persistent_timeout`](/docs/reference/http/#persistent_timeout) |"
index_lines << "| `PUMA_FIBER_PER_REQUEST` | Run each request in a fresh Fiber | [`fiber_per_request`](/docs/reference/concurrency/#fiber_per_request) |"
index_lines << "| `APP_ENV` / `RACK_ENV` / `RAILS_ENV` | Application environment & config lookup | [`environment`](/docs/reference/app/#environment) |"
index_lines << "| `PUMA_LOG_CONFIG` | Print resolved configuration at boot | — |"
index_lines << ""
index_lines << "## All Directives (A–Z)"
index_lines << ""

az_links = directives.sort_by { |m| m.name.to_s }.map do |m|
  name = m.name.to_s
  "[`#{name}`](#{method_links[name]})"
end

index_lines << az_links.join(" · ")
index_lines << ""

File.write(File.join(out_dir, "index.md"), index_lines.join("\n"))

puts "Generated #{categories_to_write.size} DSL reference pages (#{directives.size} directives) into #{out_dir}"
