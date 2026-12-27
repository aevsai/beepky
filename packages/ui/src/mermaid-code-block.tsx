import { Dialog } from "@base-ui/react/dialog";
import type { NodeViewRenderer } from "@tiptap/core";
import "./styles/mermaid-code-block.css";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditorState,
  type NodeViewProps,
} from "@tiptap/react";
import { Maximize2, MoveHorizontal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Mounted, MountOptions } from "pele/lazy";

const diagramLabel = "Mermaid diagram";

type Result = { source: string; width?: number; error?: string };

function MermaidDrawing({
  source,
  expanded = false,
  onResult,
}: {
  source: string;
  expanded?: boolean;
  onResult?: (result: Result) => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    let cancelled = false;
    let drawing: Mounted | undefined;
    let observer: MutationObserver | undefined;
    const fail = (error: unknown) => {
      const message =
        error instanceof Error ? error.message : "Unable to render diagram.";
      onResult?.({ source, error: message.slice(0, 240) });
      if (expanded) host.textContent = message.slice(0, 240);
    };

    const timer = window.setTimeout(
      async () => {
        try {
          const [pele, { default: purifier }] = await Promise.all([
            import("pele/lazy"),
            import("dompurify"),
          ]);
          if (cancelled) return;
          await pele.load(pele.detectType(source));
          if (cancelled) return;
          const page = host.closest<HTMLElement>("[data-typeface]");
          const options = (): MountOptions => ({
            fontSize: parseFloat(getComputedStyle(host).fontSize) || 16,
            autoDirection: false,
            links: false,
            images: false,
            maxEdges: 500,
            zoom: expanded,
            sanitize: (svg) =>
              purifier.sanitize(svg, {
                USE_PROFILES: { svg: true, svgFilters: true },
                FORBID_TAGS: ["a", "image", "foreignObject", "style", "use"],
                FORBID_ATTR: ["href", "xlink:href", "src", "srcset"],
                RETURN_DOM_FRAGMENT: true,
              }),
            onRender: ({ width }) => {
              host.style.setProperty("--diagram-width", `${width}px`);
              onResult?.({ source, width });
              if (page?.dataset.typeface !== "Shantell Sans") return;
              const svg = host.querySelector<SVGSVGElement>("svg.pele");
              if (!svg) return;
              void import("./lib/sketch-mermaid")
                .then(({ sketchMermaid }) => {
                  if (!cancelled && host.contains(svg)) sketchMermaid(svg);
                })
                .catch(() => {
                  // Keep the original diagram if the optional sketch chunk is unavailable.
                });
            },
            onError: fail,
          });
          drawing = pele.mount(host, source, options());
          // Changing the page font can change label widths without resizing the host.
          if (page) {
            observer = new MutationObserver(() =>
              drawing?.update(source, options()),
            );
            observer.observe(page, {
              attributeFilter: ["data-typeface", "data-size"],
            });
          }
        } catch (error) {
          if (!cancelled) fail(error);
        }
      },
      expanded ? 0 : 180,
    ); // Don't parse intermediate editor/typewriter updates.

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      observer?.disconnect();
      drawing?.destroy();
      host.replaceChildren();
    };
  }, [source, expanded, onResult]);

  return (
    <span
      ref={ref}
      data-sensitive=""
      className={`editor-mermaid-drawing ${expanded ? "editor-mermaid-expanded" : ""}`}
    />
  );
}

function MermaidCodeBlock({ editor, node }: NodeViewProps) {
  const source = node.textContent;
  const [showCode, setShowCode] = useState(false);
  const [override, setOverride] = useState<boolean>();
  const preview = useRef<HTMLDivElement>(null);
  const [autoWide, setAutoWide] = useState(false);
  const [result, setResult] = useState<Result>();
  const current = result?.source === source ? result : undefined;
  const available = !!current && !current.error;
  const selectionInCode = useEditorState({
    editor,
    selector: ({ editor }) => {
      const { selection } = editor.state;
      return (
        (editor.isFocused || !selection.empty) &&
        (selection.$from.parent === node || selection.$to.parent === node)
      );
    },
  });
  const showPreview = available && !showCode && !selectionInCode;

  // Compare the drawing with the text column, not its widened preview.
  const width = showPreview && current.width;
  useEffect(() => {
    if (!width) return;
    const observer = new ResizeObserver(([entry]) => {
      // Table focus hides the diagram and temporarily replaces the column.
      if (preview.current?.offsetWidth)
        setAutoWide(width > entry.contentRect.width);
    });
    observer.observe(editor.view.dom);
    return () => observer.disconnect();
  }, [editor, width]);
  const wide = override ?? autoWide;

  return (
    <NodeViewWrapper
      className="editor-mermaid-block"
      data-preview={showPreview || undefined}
      data-diagram-wide={
        showPreview && wide ? (override ? "manual" : "auto") : undefined
      }
    >
      <div contentEditable={false} className="editor-mermaid-header">
        {!showPreview && <span>Mermaid</span>}
        {available && (
          <button
            type="button"
            className="editor-mermaid-action"
            onClick={() => setShowCode(showPreview)}
          >
            {showPreview ? "Show code" : "Show diagram"}
          </button>
        )}
        {showPreview && (
          <button
            type="button"
            className="editor-mermaid-action editor-mermaid-wide"
            title="Wide diagram"
            aria-label="Wide diagram"
            aria-pressed={wide}
            onClick={() => setOverride(wide === autoWide ? !wide : undefined)}
          >
            <MoveHorizontal size={14} aria-hidden />
          </button>
        )}
      </div>
      {current?.error && (
        <div
          contentEditable={false}
          role="status"
          data-sensitive=""
          className="editor-mermaid-error"
        >
          Couldn’t render diagram: {current.error}
        </div>
      )}
      <NodeViewContent<"pre">
        as="pre"
        hidden={showPreview}
        style={{ whiteSpace: "pre" }}
      />
      {!!source.trim() && (
        <div ref={preview} contentEditable={false} hidden={!showPreview}>
          <Dialog.Root>
            <Dialog.Trigger
              className="editor-mermaid-preview"
              aria-label="Expand Mermaid diagram"
              title="Expand Mermaid diagram"
            >
              <MermaidDrawing source={source} onResult={setResult} />
              <Maximize2
                size={14}
                strokeWidth={1.75}
                className="editor-mermaid-expand-icon"
                aria-hidden
              />
            </Dialog.Trigger>
            <Dialog.Portal
              container={editor.view.dom.closest<HTMLElement>(
                "[data-typeface]",
              )}
            >
              <Dialog.Backdrop className="editor-mermaid-backdrop" />
              <Dialog.Popup className="editor-mermaid-dialog">
                <div className="editor-mermaid-header">
                  <Dialog.Title>{diagramLabel}</Dialog.Title>
                  <Dialog.Description hidden>
                    Zoom in to explore and pan across the diagram.
                  </Dialog.Description>
                  <Dialog.Close
                    className="editor-mermaid-action"
                    aria-label="Close diagram"
                    title="Close diagram"
                  >
                    <X size={15} strokeWidth={1.75} />
                  </Dialog.Close>
                </div>
                <MermaidDrawing source={source} expanded />
              </Dialog.Popup>
            </Dialog.Portal>
          </Dialog.Root>
        </div>
      )}
    </NodeViewWrapper>
  );
}

export function mermaidNodeView(): NodeViewRenderer {
  const view = ReactNodeViewRenderer(MermaidCodeBlock, {
    contentDOMElementTag: "code",
    update: ({ newNode, updateProps }) => {
      if (String(newNode.attrs.language).toLowerCase() !== "mermaid")
        return false;
      updateProps();
      return true;
    },
  });
  // ProseMirror uses the schema's normal DOM when the node view provides none.
  return (props) =>
    String(props.node.attrs.language).toLowerCase() === "mermaid"
      ? view(props)
      : ({} as ReturnType<typeof view>);
}
