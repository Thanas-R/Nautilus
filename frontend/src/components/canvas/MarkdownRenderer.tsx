import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";
import { useState, useEffect, useRef, useCallback, Component, ErrorInfo, ReactNode, memo } from "react";
import { Copy, Check, ImageOff } from "lucide-react";
import { imageCandidates } from "@/lib/imageUrl";

/*
 * Syntax highlighting is loaded on demand. Importing the Prism build and its
 * language definitions eagerly put roughly half a megabyte into the initial
 * bundle, even for boards that contain no code at all.
 */
type PrismLightModule = typeof import("react-syntax-highlighter/dist/esm/prism-light");
type OneDarkModule = typeof import("react-syntax-highlighter/dist/esm/styles/prism/one-dark");
type LoadedHighlighter = {
  Highlighter: PrismLightModule["default"];
  style: OneDarkModule["default"];
};

const LANGUAGE_MODULES: Record<string, () => Promise<{ default: unknown }>> = {
  bash: () => import("react-syntax-highlighter/dist/esm/languages/prism/bash"),
  c: () => import("react-syntax-highlighter/dist/esm/languages/prism/c"),
  cpp: () => import("react-syntax-highlighter/dist/esm/languages/prism/cpp"),
  css: () => import("react-syntax-highlighter/dist/esm/languages/prism/css"),
  diff: () => import("react-syntax-highlighter/dist/esm/languages/prism/diff"),
  go: () => import("react-syntax-highlighter/dist/esm/languages/prism/go"),
  java: () => import("react-syntax-highlighter/dist/esm/languages/prism/java"),
  javascript: () => import("react-syntax-highlighter/dist/esm/languages/prism/javascript"),
  json: () => import("react-syntax-highlighter/dist/esm/languages/prism/json"),
  jsx: () => import("react-syntax-highlighter/dist/esm/languages/prism/jsx"),
  markdown: () => import("react-syntax-highlighter/dist/esm/languages/prism/markdown"),
  python: () => import("react-syntax-highlighter/dist/esm/languages/prism/python"),
  rust: () => import("react-syntax-highlighter/dist/esm/languages/prism/rust"),
  sql: () => import("react-syntax-highlighter/dist/esm/languages/prism/sql"),
  tsx: () => import("react-syntax-highlighter/dist/esm/languages/prism/tsx"),
  typescript: () => import("react-syntax-highlighter/dist/esm/languages/prism/typescript"),
  yaml: () => import("react-syntax-highlighter/dist/esm/languages/prism/yaml"),
};

/** Common fence aliases mapped to the definition that should be registered. */
const LANGUAGE_ALIASES: Record<string, string> = {
  bash: "bash", sh: "bash", shell: "bash",
  c: "c", cpp: "cpp", css: "css",
  diff: "diff",
  go: "go", java: "java",
  javascript: "javascript", js: "javascript", jsx: "jsx",
  json: "json",
  markdown: "markdown", md: "markdown",
  python: "python", py: "python",
  rust: "rust", sql: "sql",
  tsx: "tsx", typescript: "typescript", ts: "typescript",
  yaml: "yaml", yml: "yaml",
};

let highlighterPromise: Promise<LoadedHighlighter> | null = null;
const registeredLanguages = new Set<string>();

async function loadHighlighter(language: string): Promise<LoadedHighlighter> {
  if (!highlighterPromise) {
    highlighterPromise = Promise.all([
      import("react-syntax-highlighter/dist/esm/prism-light"),
      import("react-syntax-highlighter/dist/esm/styles/prism/one-dark"),
    ]).then(([highlighter, styles]) => ({ Highlighter: highlighter.default, style: styles.default }));
  }
  const loaded = await highlighterPromise;
  const loader = LANGUAGE_MODULES[language];
  if (loader && !registeredLanguages.has(language)) {
    registeredLanguages.add(language);
    try {
      const definition = await loader();
      loaded.Highlighter.registerLanguage(language, definition.default as never);
    } catch {
      registeredLanguages.delete(language);
    }
  }
  return loaded;
}

interface MarkdownRendererProps {
  content: string;
  className?: string;
  /** Inline styles for cards that need their own ink (e.g. sticky notes). */
  style?: React.CSSProperties;
  /**
   * Keep single line breaks. Sticky notes are written as plain text, so a
   * newline is a line break rather than a markdown soft wrap.
   */
  preserveLineBreaks?: boolean;
}

// ── Error Boundary ──────────────────────────────────────────────────────
class MarkdownErrorBoundary extends Component<
  { children: ReactNode; fallbackContent: string },
  { hasError: boolean }
> {
  constructor(props: { children: ReactNode; fallbackContent: string }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.warn("[MarkdownRenderer] Render error caught:", error.message, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="text-sm text-foreground/80 whitespace-pre-wrap break-words">
          {this.props.fallbackContent}
        </div>
      );
    }
    return this.props.children;
  }
}

// ── Content Sanitiser ───────────────────────────────────────────────────
/**
 * Repairs the mangled markdown that models sometimes emit, without touching
 * the words. Earlier versions removed every "null"/"undefined" and every
 * `<...>` run, which silently deleted prose ("the null hypothesis", "a
 * List<int>") and could eat a table's trailing pipes. This version only
 * removes things that would actually break the renderer.
 */
function sanitizeMarkdown(raw: string): string {
  if (!raw || typeof raw !== "string") return "";

  let text = raw;

  // A model that returns JSON-encoded text leaves literal backslash-n
  // sequences. Only convert when there are no real newlines at all, so code
  // samples that intentionally contain "\n" survive.
  if (!text.includes("\n") && text.includes("\\n")) {
    text = text.replace(/\\n/g, "\n").replace(/\\t/g, "\t");
  }

  // Stray HTML comments and script/style blocks cannot render inside a card.
  text = text.replace(/<!--[\s\S]*?-->/g, "");
  text = text.replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, "");

  // Normalise blockquotes: ensure space after >
  text = text.replace(/^>((?!\s))/gm, "> $1");

  // Collapse truly excessive blank lines but keep paragraph breaks.
  text = text.replace(/\n{4,}/g, "\n\n\n");

  return text.trim();
}

/** Turn single newlines into markdown hard breaks, leaving code fences alone. */
function hardenLineBreaks(markdown: string): string {
  return markdown
    .split(/(```[\s\S]*?```)/g)
    .map((chunk, index) => (index % 2 === 1 ? chunk : chunk.replace(/([^\n])\n(?!\n|$)/g, "$1  \n")))
    .join("");
}

// ── YouTube Embed ───────────────────────────────────────────────────────
const YOUTUBE_URL = /^(?:https?:\/\/)?(?:www\.)?(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/;

function YouTubeEmbed({ url }: { url: string }) {
  const [showPlayer, setShowPlayer] = useState(false);
  const videoId = url.match(YOUTUBE_URL)?.[1];
  if (!videoId) return null;

  return (
    <div className="my-3 overflow-hidden rounded-lg border border-border/40 shadow-sm">
      {showPlayer ? (
        <iframe
          width="100%"
          height="200"
          src={`https://www.youtube.com/embed/${videoId}?autoplay=1`}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
          className="border-0"
        />
      ) : (
        <div className="group relative cursor-pointer" onClick={() => setShowPlayer(true)}>
          <img
            src={`https://img.youtube.com/vi/${videoId}/mqdefault.jpg`}
            alt="YouTube thumbnail"
            className="h-auto w-full"
          />
          <div className="absolute inset-0 flex items-center justify-center bg-black/20 transition-colors group-hover:bg-black/30">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-600 shadow-lg">
              <svg className="ml-0.5 h-5 w-5 text-white" fill="currentColor" viewBox="0 0 20 20">
                <path d="M6.3 2.841A1.5 1.5 0 004 4.11V15.89a1.5 1.5 0 002.3 1.269l9.344-5.89a1.5 1.5 0 000-2.538L6.3 2.84z" />
              </svg>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Mermaid Diagram ─────────────────────────────────────────────────────
function MermaidDiagram({ code }: { code: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [svg, setSvg] = useState<string>("");
  const [error, setError] = useState<string>("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const mermaid = (await import("mermaid")).default;
        mermaid.initialize({
          startOnLoad: false,
          theme: document.documentElement.classList.contains("dark") ? "dark" : "default",
          securityLevel: "loose",
        });
        const id = `mermaid-${Math.random().toString(36).slice(2)}`;
        const { svg: renderedSvg } = await mermaid.render(id, code.trim());
        if (!cancelled) setSvg(renderedSvg);
      } catch (err) {
        if (!cancelled) setError(String(err));
      }
    })();
    return () => { cancelled = true; };
  }, [code]);

  if (error) {
    return (
      <pre className="mb-3 overflow-x-auto rounded-lg border border-destructive/30 bg-destructive/5 p-3 font-mono text-xs text-destructive">
        <code>{code}</code>
        <div className="mt-2 text-[10px] text-destructive/60">Diagram could not be rendered</div>
      </pre>
    );
  }

  if (!svg) {
    return (
      <div className="mb-3 flex items-center justify-center rounded-lg border border-border/40 bg-muted/20 p-4">
        <span className="text-xs text-muted-foreground">Rendering diagram…</span>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="my-3 overflow-x-auto rounded-lg border border-border/40 bg-background/50 p-3"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

// ── Syntax-Highlighted Code Block ───────────────────────────────────────
function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const [loaded, setLoaded] = useState<{ language: string; highlighter: LoadedHighlighter } | null>(null);
  const canonical = LANGUAGE_ALIASES[language];

  useEffect(() => {
    if (!canonical) {
      setLoaded(null);
      return;
    }
    let cancelled = false;
    loadHighlighter(canonical)
      .then((highlighter) => {
        if (!cancelled) setLoaded({ language: canonical, highlighter });
      })
      .catch(() => {
        // Highlighting is a nicety; plain code still renders below.
      });
    return () => {
      cancelled = true;
    };
  }, [canonical]);

  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => setCopied(false));
  }, [code]);

  const active = loaded && loaded.language === canonical ? loaded.highlighter : null;
  const Highlighter = active?.Highlighter;

  return (
    <div className="group relative mb-3 overflow-hidden rounded-lg border border-border/40">
      <div className="flex items-center justify-between border-b border-border/30 bg-muted/40 px-3 py-1.5">
        <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          {language}
        </span>
        <button
          type="button"
          data-export-ignore="controls"
          onClick={handleCopy}
          className="nodrag flex items-center gap-1 rounded p-1 text-[10px] text-muted-foreground transition-colors hover:text-foreground"
        >
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      {Highlighter && active ? (
        <Highlighter
          language={canonical}
          style={active.style}
          showLineNumbers
          lineNumberStyle={{
            minWidth: "2.5em",
            paddingRight: "1em",
            color: "rgba(255,255,255,0.25)",
            fontSize: "0.7rem",
            userSelect: "none",
          }}
          customStyle={{
            margin: 0,
            borderRadius: 0,
            fontSize: "0.8rem",
            background: "rgba(0, 0, 0, 0.6)",
          }}
          wrapLongLines
        >
          {code}
        </Highlighter>
      ) : (
        <pre className="m-0 overflow-x-auto bg-black/60 p-3 font-mono text-[0.8rem] leading-relaxed text-white/90">
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}

// ── Inline Image ────────────────────────────────────────────────────────
// URLs that already painted once are shown immediately on remount. React Flow
// can rewrap a node when the viewport or selection changes; without this cache
// the <img> hides itself again and the card visibly blinks.
const paintedImages = new Set<string>();

const MarkdownImage = memo(function MarkdownImage({ src, alt }: { src?: string; alt?: string }) {
  // Every remote picture goes through the backend proxy first (same origin),
  // then the original URL. The proxy makes export-to-PNG reliable: a
  // cross-origin <img> taints the export canvas, a proxied one does not.
  const candidates = imageCandidates(src);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState(() => candidates.some((url) => paintedImages.has(url)));
  const [failed, setFailed] = useState(false);
  const currentSrc = candidates[attempt];

  useEffect(() => {
    setAttempt(0);
    setFailed(false);
    setLoaded(candidates.some((url) => paintedImages.has(url)));
    // candidates is derived from src; listing src keeps the reset exact.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  if (!currentSrc) {
    return (
      <span className="my-3 flex items-center gap-2 rounded-lg border border-border/50 bg-muted/20 px-3 py-2 text-[11px] text-muted-foreground">
        <ImageOff className="h-3.5 w-3.5 shrink-0" />
        {alt || "Image unavailable"}
      </span>
    );
  }

  return (
    <span
      data-card-image
      className={cn(
        "my-3 block w-full overflow-hidden rounded-lg border border-border/40 bg-muted/20 shadow-sm",
        !loaded && "hidden",
      )}
    >
      <img
        key={currentSrc}
        src={currentSrc}
        alt={alt ?? ""}
        onLoad={() => {
          paintedImages.add(currentSrc);
          setLoaded(true);
          setFailed(false);
        }}
        onError={() => {
          // Try the next candidate (proxy → original). Only give up once both
          // have failed, and never hide the whole block on the first error.
          if (attempt < candidates.length - 1) {
            setLoaded(false);
            setAttempt((value) => value + 1);
          } else {
            setFailed(true);
          }
        }}
        className="block max-h-60 w-full object-contain"
        loading="eager"
        decoding="async"
        referrerPolicy="no-referrer"
      />
      {failed && (
        <span className="flex items-center gap-1.5 border-t border-border/30 bg-background/60 px-2.5 py-1 text-[10px] text-muted-foreground">
          <ImageOff className="h-3 w-3" /> {alt || "Image unavailable"}
        </span>
      )}
      {alt && !failed && (
        <span className="block border-t border-border/30 bg-background/55 px-2.5 py-1 text-center text-[10px] italic leading-snug text-muted-foreground/75">
          {alt}
        </span>
      )}
    </span>
  );
});

// ── Main Renderer ───────────────────────────────────────────────────────
function MarkdownRendererComponent({ content, className, style, preserveLineBreaks }: MarkdownRendererProps) {
  const sanitized = sanitizeMarkdown(content);
  const source = preserveLineBreaks && sanitized ? hardenLineBreaks(sanitized) : sanitized;

  // If content is empty after sanitisation, show nothing
  if (!source) return null;

  return (
    <MarkdownErrorBoundary fallbackContent={sanitized}>
      <div className={cn("markdown-content min-w-0 break-words [overflow-wrap:anywhere]", className)} style={style}>
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            h1: ({ children }) => (
              <h1 className="mb-3 mt-4 text-[1.45em] font-bold leading-tight first:mt-0">{children}</h1>
            ),
            h2: ({ children }) => (
              <h2 className="mb-2 mt-3 text-[1.25em] font-semibold leading-tight first:mt-0">{children}</h2>
            ),
            h3: ({ children }) => (
              <h3 className="mb-1.5 mt-2 text-[1.1em] font-semibold leading-snug first:mt-0">{children}</h3>
            ),
            h4: ({ children }) => (
              <h4 className="mb-1 mt-2 text-[1em] font-semibold first:mt-0">{children}</h4>
            ),
            h5: ({ children }) => (
              <h5 className="mb-1 mt-1.5 text-[0.92em] font-medium first:mt-0">{children}</h5>
            ),
            h6: ({ children }) => (
              <h6 className="mb-1 mt-1 text-[0.86em] font-medium first:mt-0">{children}</h6>
            ),
            p: ({ children }) => {
              // A bare YouTube link becomes a player, but a link inside a
              // sentence keeps its text and is rendered inline.
              const items = Array.isArray(children) ? children : [children];
              const only = items.length === 1 ? items[0] : undefined;
              if (typeof only === "string" && YOUTUBE_URL.test(only.trim())) {
                return <YouTubeEmbed url={only.trim()} />;
              }
              return <p className="mb-2.5 leading-relaxed last:mb-0">{children}</p>;
            },
            ul: ({ children }) => (
              <ul className="mb-3 list-disc space-y-1.5 pl-5 marker:text-muted-foreground/60">{children}</ul>
            ),
            ol: ({ children }) => (
              <ol className="mb-3 list-decimal space-y-1.5 pl-5 marker:text-muted-foreground/60">{children}</ol>
            ),
            li: ({ children }) => <li className="leading-relaxed">{children}</li>,
            code: ({ children, className: codeClassName }) => {
              if (codeClassName === "language-mermaid") {
                return <MermaidDiagram code={String(children)} />;
              }

              if (!codeClassName) {
                return (
                  <code className="rounded-md border border-border/50 bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-[0.85em] font-medium text-foreground/80">
                    {children}
                  </code>
                );
              }

              const language = codeClassName.replace("language-", "") || "text";
              const codeString = String(children).replace(/\n$/, "");
              return <CodeBlock language={language} code={codeString} />;
            },
            pre: ({ children }) => {
              const child = Array.isArray(children) ? children[0] : children;
              if (child && typeof child === "object" && "props" in child) {
                const childProps = child.props as { className?: string };
                // The code component owns the block (and the mermaid diagram).
                if (childProps?.className?.startsWith("language-")) return <>{children}</>;
              }
              return (
                <pre className="mb-3 overflow-x-auto rounded-lg border border-border/40 bg-muted/25 p-3 font-mono text-sm">
                  {children}
                </pre>
              );
            },
            blockquote: ({ children }) => (
              <blockquote className="my-3 rounded-r-lg border-l-2 border-foreground/20 bg-muted/20 py-2 pl-4 pr-3">
                <div className="italic">{children}</div>
              </blockquote>
            ),
            a: ({ href, children }) => {
              if (href && YOUTUBE_URL.test(href)) return <YouTubeEmbed url={href} />;
              return (
                <a
                  href={href}
                  className="font-medium underline decoration-foreground/30 underline-offset-2 transition-colors hover:decoration-foreground"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {children}
                </a>
              );
            },
            strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
            em: ({ children }) => <em className="font-medium italic">{children}</em>,
            del: ({ children }) => <del className="text-muted-foreground/50 line-through">{children}</del>,
            hr: () => <hr className="my-4 border-t border-border/40" />,
            img: ({ src, alt }) => (
              <MarkdownImage src={typeof src === "string" ? src : undefined} alt={alt} />
            ),
            // Tables get their own horizontal scroller so a wide table never
            // pushes the card wider than its measure.
            table: ({ children }) => (
              <div className="mb-3 w-full overflow-x-auto rounded-lg border border-border/40">
                <table className="w-full min-w-[320px] border-collapse text-[0.95em]">{children}</table>
              </div>
            ),
            thead: ({ children }) => (
              <thead style={{ backgroundColor: "hsl(var(--card-accent, var(--topic-green)) / 0.08)" }}>
                {children}
              </thead>
            ),
            tbody: ({ children }) => <tbody>{children}</tbody>,
            tr: ({ children }) => (
              <tr className="border-b border-border/20 last:border-b-0">{children}</tr>
            ),
            th: ({ children, style: cellStyle }) => (
              <th
                className="whitespace-normal border-b px-3 py-2 text-left align-top font-semibold text-[0.9em]"
                style={{
                  borderColor: "hsl(var(--card-accent, var(--topic-green)) / 0.22)",
                  color: "hsl(var(--card-accent, var(--topic-green)))",
                  ...(cellStyle as React.CSSProperties),
                }}
              >
                {children}
              </th>
            ),
            td: ({ children, style: cellStyle }) => (
              <td
                className="whitespace-normal border-b border-border/20 px-3 py-2 align-top text-[0.9em] text-foreground/80"
                style={cellStyle as React.CSSProperties}
              >
                {children}
              </td>
            ),
            input: ({ type, checked, ...rest }) => {
              if (type === "checkbox") {
                return <input type="checkbox" checked={checked} readOnly className="mr-2 accent-primary" {...rest} />;
              }
              return null;
            },
            section: ({ children, ...props }) => <section {...props}>{children}</section>,
          }}
        >
          {source}
        </ReactMarkdown>
      </div>
    </MarkdownErrorBoundary>
  );
}

export const MarkdownRenderer = memo(MarkdownRendererComponent);
