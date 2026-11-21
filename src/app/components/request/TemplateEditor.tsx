import {
  autocompletion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { defaultKeymap } from "@codemirror/commands";
import {
  EditorState,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  hoverTooltip,
  keymap,
  placeholder as placeholderExtension,
  tooltips,
} from "@codemirror/view";
import type { DecorationSet, ViewUpdate } from "@codemirror/view";
import { useEffect, useRef, type RefObject } from "react";

import {
  DYNAMIC_VARIABLES,
  isDynamicVariable,
  variableColor,
  type ScopeVariable,
} from "@/lib/variables";

type TemplateVariant = "url" | "compact" | "body";

type TemplateEditorProps = {
  value: string;
  onChange: (value: string) => void;
  variables: ScopeVariable[];
  onVariableClick: (token: string) => void;
  placeholder?: string;
  ariaLabel: string;
  variant?: TemplateVariant;
  className?: string;
};

const setVariablesEffect = StateEffect.define<ScopeVariable[]>();

const variablesField = StateField.define<ScopeVariable[]>({
  create: () => [],
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setVariablesEffect)) {
        return effect.value;
      }
    }
    return value;
  },
});

const tokenPattern = /\{\{\s*([^{}]+?)\s*\}\}/g;

type TokenInfo = { key: string; start: number; end: number };

function findTokenAt(text: string, position: number): TokenInfo | null {
  for (const match of text.matchAll(tokenPattern)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (position >= start && position <= end) {
      const key = match[1]?.trim();
      if (key) {
        return { key, start, end };
      }
    }
  }
  return null;
}

function buildDecorations(state: EditorState): DecorationSet {
  const variables = state.field(variablesField);
  const builder = new RangeSetBuilder<Decoration>();
  const text = state.doc.toString();

  for (const match of text.matchAll(tokenPattern)) {
    const start = match.index ?? 0;
    const token = match[1]?.trim();
    if (!token) {
      continue;
    }
    const variable = variables.find((item) => item.key === token);
    const color = isDynamicVariable(token)
      ? "var(--var-dynamic)"
      : variableColor(variable);
    builder.add(
      start,
      start + match[0].length,
      Decoration.mark({
        class: "cm-var-token",
        attributes: { style: `--cm-var-color:${color}` },
      }),
    );
  }

  return builder.finish();
}

const variableDecorations = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = buildDecorations(view.state);
    }

    update(update: ViewUpdate) {
      const variablesChanged = update.transactions.some((transaction) =>
        transaction.effects.some((effect) => effect.is(setVariablesEffect)),
      );
      if (update.docChanged || variablesChanged) {
        this.decorations = buildDecorations(update.state);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

const variableHover = hoverTooltip((view, position) => {
  const info = findTokenAt(view.state.doc.toString(), position);
  if (!info) {
    return null;
  }

  const variables = view.state.field(variablesField);
  const variable = variables.find((item) => item.key === info.key);
  const dynamic = isDynamicVariable(info.key);

  const dom = document.createElement("div");
  dom.className = "cm-var-hover";

  const key = document.createElement("div");
  key.className = "cm-var-hover-key";
  key.textContent = `{{${info.key}}}`;
  key.style.color = variable
    ? variableColor(variable)
    : dynamic
      ? "var(--var-dynamic)"
      : "var(--var-missing)";
  dom.appendChild(key);

  const meta = document.createElement("div");
  meta.className = "cm-var-hover-meta";
  meta.textContent = variable
    ? variable.scopeLabel
    : dynamic
      ? "Dynamic variable"
      : "Undefined";
  dom.appendChild(meta);

  if (variable) {
    const value = document.createElement("div");
    value.className = "cm-var-hover-value";
    value.textContent = variable.secret ? "•••• (secret)" : variable.value || "(empty)";
    dom.appendChild(value);
  }

  const hint = document.createElement("div");
  hint.className = "cm-var-hover-hint";
  hint.textContent = dynamic
    ? "Generated when the request is sent"
    : variable
      ? "Click to edit"
      : "Click to create";
  dom.appendChild(hint);

  return {
    pos: info.start,
    end: info.end,
    above: true,
    create: () => ({ dom }),
  };
});

function variableCompletion(context: CompletionContext): CompletionResult | null {
  const match = context.matchBefore(/\{\{[^{}]*$/);
  if (!match) {
    return null;
  }

  const typed = match.text.slice(2).toLowerCase();
  const variables = context.state.field(variablesField);
  const options = [
    ...variables.map((variable) => ({
      label: `{{${variable.key}}}`,
      detail: variable.scope,
      type: "variable",
    })),
    ...DYNAMIC_VARIABLES.map((key) => ({
      label: `{{${key}}}`,
      detail: "dynamic",
      type: "variable",
    })),
  ].filter((option) => option.label.toLowerCase().includes(typed));

  if (options.length === 0) {
    return null;
  }

  return {
    from: match.from,
    options,
    validFor: /^\{\{[^{}]*$/,
  };
}

function themeFor(variant: TemplateVariant): Extension {
  const fontSize = variant === "body" ? "11px" : variant === "compact" ? "11px" : "12px";
  const lineHeight = variant === "body" ? "20px" : variant === "compact" ? "28px" : "32px";
  const padding = variant === "body" ? "12px" : variant === "compact" ? "0" : "0 10px";

  return EditorView.theme({
    "&": {
      height: "100%",
      backgroundColor: "transparent",
      color: "var(--text)",
      fontSize,
    },
    ".cm-scroller": {
      fontFamily: "var(--font-code)",
      lineHeight,
      overflow: "auto",
    },
    ".cm-content": {
      padding,
      caretColor: "var(--text)",
      minHeight: variant === "body" ? "100%" : "auto",
    },
    ".cm-line": {
      padding: "0",
    },
    "&.cm-focused": {
      outline: "none",
    },
    ".cm-placeholder": {
      color: "var(--text-faint)",
    },
    ".cm-var-token": {
      backgroundColor: "color-mix(in srgb, var(--cm-var-color) 20%, transparent)",
      boxShadow: "inset 0 -1px 0 var(--cm-var-color)",
      borderRadius: "3px",
      cursor: "pointer",
    },
    ".cm-selectionBackground, ::selection": {
      backgroundColor: "color-mix(in srgb, var(--accent) 30%, transparent)",
    },
  });
}

function extensionsFor(input: {
  variant: TemplateVariant;
  ariaLabel: string;
  placeholder?: string;
  onVariableClickRef: RefObject<(token: string) => void>;
  onChangeRef: RefObject<(value: string) => void>;
  syncingRef: RefObject<boolean>;
}): Extension[] {
  const { variant, ariaLabel, placeholder, onVariableClickRef, onChangeRef, syncingRef } =
    input;

  const extensions: Extension[] = [
    variablesField,
    variableDecorations,
    variableHover,
    tooltips({ parent: document.body }),
    autocompletion({
      override: [variableCompletion],
      icons: false,
      activateOnTyping: true,
    }),
    placeholderExtension(placeholder ?? ""),
    themeFor(variant),
    EditorView.contentAttributes.of({
      "aria-label": ariaLabel,
      spellcheck: "false",
      autocapitalize: "off",
      autocomplete: "off",
    }),
    EditorView.updateListener.of((update) => {
      if (update.docChanged && !syncingRef.current) {
        onChangeRef.current(update.state.doc.toString());
      }
    }),
    keymap.of(defaultKeymap),
    EditorView.domEventHandlers({
      mousedown(event, view) {
        if (event.button !== 0) {
          return false;
        }
        const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
        if (position === null) {
          return false;
        }
        const info = findTokenAt(view.state.doc.toString(), position);
        if (!info) {
          return false;
        }
        event.preventDefault();
        onVariableClickRef.current(info.key);
        return true;
      },
    }),
  ];

  if (variant === "body") {
    extensions.push(
      EditorView.lineWrapping,
      keymap.of([
        {
          key: "Tab",
          run(view) {
            const { from, to } = view.state.selection.main;
            view.dispatch({
              changes: { from, to, insert: "\t" },
              selection: { anchor: from + 1 },
            });
            return true;
          },
        },
      ]),
    );
  } else {
    extensions.push(
      EditorState.transactionFilter.of((transaction) =>
        transaction.docChanged && transaction.newDoc.lines > 1 ? [] : transaction,
      ),
    );
  }

  return extensions;
}

export function TemplateEditor({
  value,
  onChange,
  variables,
  onVariableClick,
  placeholder,
  ariaLabel,
  variant = "url",
  className,
}: TemplateEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const syncingRef = useRef(false);
  const onChangeRef = useRef(onChange);
  const onVariableClickRef = useRef(onVariableClick);
  const initialRef = useRef({ value, variables, variant, ariaLabel, placeholder });

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    onVariableClickRef.current = onVariableClick;
  }, [onVariableClick]);

  useEffect(() => {
    if (!containerRef.current) {
      return;
    }

    const initial = initialRef.current;
    const state = EditorState.create({
      doc: initial.value,
      extensions: extensionsFor({
        variant: initial.variant,
        ariaLabel: initial.ariaLabel,
        placeholder: initial.placeholder,
        onVariableClickRef,
        onChangeRef,
        syncingRef,
      }),
    });
    const view = new EditorView({ state, parent: containerRef.current });
    view.dispatch({ effects: setVariablesEffect.of(initial.variables) });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    const current = view.state.doc.toString();
    if (current !== value) {
      syncingRef.current = true;
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
      syncingRef.current = false;
    }
  }, [value]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: setVariablesEffect.of(variables) });
  }, [variables]);

  return <div ref={containerRef} className={className} />;
}
