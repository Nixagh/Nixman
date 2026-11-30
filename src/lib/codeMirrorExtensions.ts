import { defaultKeymap } from "@codemirror/commands";
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { json } from "@codemirror/lang-json";
import { javascript } from "@codemirror/lang-javascript";
import { search, searchKeymap } from "@codemirror/search";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { tags } from "@lezer/highlight";

export type CodeLanguage = "json" | "javascript" | "text";

const highlightStyle = HighlightStyle.define([
  { tag: tags.propertyName, color: "var(--accent)" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--success)" },
  { tag: [tags.number, tags.integer, tags.float], color: "var(--warning)" },
  {
    tag: [tags.bool, tags.null, tags.atom],
    color: "var(--var-dynamic)",
  },
  { tag: [tags.keyword, tags.operator], color: "var(--var-environment)" },
  { tag: [tags.function(tags.variableName), tags.definition(tags.variableName)], color: "var(--var-collection)" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: "var(--text-faint)", fontStyle: "italic" },
  { tag: [tags.punctuation, tags.bracket], color: "var(--text-muted)" },
  { tag: tags.invalid, color: "var(--danger)" },
]);

export function languageExtension(language: CodeLanguage): Extension {
  if (language === "json") {
    return json();
  }
  if (language === "javascript") {
    return javascript();
  }
  return [];
}

export function codeExtensions(input: {
  language: CodeLanguage;
  lineNumbers?: boolean;
  readOnly?: boolean;
  wrap?: boolean;
}): Extension[] {
  const { language, lineNumbers: showLines = false, readOnly = false, wrap = false } =
    input;
  const features: Extension[] = [];
  if (showLines) {
    features.push(lineNumbers());
  }
  if (language !== "text") {
    features.push(
      languageExtension(language),
      syntaxHighlighting(highlightStyle),
      bracketMatching(),
      indentOnInput(),
    );
  }
  if (language === "json" || language === "javascript") {
    features.push(foldGutter());
  }
  features.push(
    search({ top: true }),
    keymap.of([...foldKeymap, ...searchKeymap]),
  );
  if (wrap) {
    features.push(EditorView.lineWrapping);
  }
  if (readOnly) {
    features.push(
      // Keep the content editable in the DOM sense: `editable(false)` also
      // stops copy events, so Ctrl+C on a selected response body does nothing.
      // The read-only facet rejects every doc change from typing or pasting.
      EditorState.readOnly.of(true),
      keymap.of(defaultKeymap),
    );
  }
  return features;
}

export function codeGutterTheme(): Extension {
  return EditorView.theme({
    ".cm-lineNumbers .cm-gutterElement": {
      boxSizing: "border-box",
      width: "42px",
      minWidth: "42px",
      padding: "0 8px",
    },
    ".cm-foldGutter .cm-gutterElement": {
      boxSizing: "border-box",
      width: "14px",
      padding: "0 3px",
      cursor: "pointer",
    },
  });
}

export function codeEditorTheme(variant: "editor" | "viewer"): Extension {
  return [
    codeGutterTheme(),
    EditorView.theme({
    "&": {
      height: "100%",
      backgroundColor: "transparent",
      color: "var(--text)",
      fontSize: variant === "viewer" ? "11px" : "11px",
    },
    ".cm-scroller": {
      fontFamily: "var(--font-code)",
      lineHeight: "20px",
      overflow: "auto",
    },
    ".cm-content": {
      padding: variant === "viewer" ? "6px 0" : "10px 0",
      caretColor: "var(--text)",
      minHeight: "100%",
      userSelect: "text",
    },
    "&.cm-focused": {
      outline: "none",
    },
    ".cm-gutters": {
      backgroundColor: "transparent",
      borderRight: "1px solid var(--border)",
      color: "var(--text-faint)",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "transparent",
      color: "var(--text-muted)",
    },
    ".cm-activeLine": {
      backgroundColor: "color-mix(in srgb, var(--accent) 5%, transparent)",
    },
    ".cm-cursor": {
      borderLeftWidth: "1px",
      borderLeftColor: "var(--text)",
    },
    ".cm-selectionLayer .cm-selectionBackground": {
      backgroundColor: "color-mix(in srgb, var(--accent) 18%, transparent)",
    },
    ".cm-panels": {
      backgroundColor: "var(--surface-2)",
      color: "var(--text)",
    },
    }),
  ];
}
