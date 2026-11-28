import { foldAll, unfoldAll } from "@codemirror/language";
import { openSearchPanel } from "@codemirror/search";
import { EditorState } from "@codemirror/state";
import { EditorView, drawSelection } from "@codemirror/view";
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";

import {
  codeEditorTheme,
  codeExtensions,
  type CodeLanguage,
} from "@/lib/codeMirrorExtensions";

export type CodeViewerHandle = {
  openSearch: () => void;
  foldAll: () => void;
  unfoldAll: () => void;
  focus: () => void;
};

type CodeViewerProps = {
  value: string;
  language: CodeLanguage;
  ariaLabel: string;
  className?: string;
};

export const CodeViewer = forwardRef<CodeViewerHandle, CodeViewerProps>(
  function CodeViewer({ value, language, ariaLabel, className }, ref) {
    const containerRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    const initialValueRef = useRef(value);

    useImperativeHandle(ref, () => ({
      openSearch: () => {
        const view = viewRef.current;
        if (view) {
          view.focus();
          openSearchPanel(view);
        }
      },
      foldAll: () => {
        const view = viewRef.current;
        if (view) {
          foldAll(view);
        }
      },
      unfoldAll: () => {
        const view = viewRef.current;
        if (view) {
          unfoldAll(view);
        }
      },
      focus: () => viewRef.current?.focus(),
    }));

    useEffect(() => {
      if (!containerRef.current) {
        return;
      }
      const state = EditorState.create({
        doc: initialValueRef.current,
        extensions: [
          ...codeExtensions({
            language,
            lineNumbers: true,
            readOnly: true,
            wrap: true,
          }),
          drawSelection(),
          codeEditorTheme("viewer"),
          EditorView.contentAttributes.of({
            "aria-label": ariaLabel,
            spellcheck: "false",
            tabindex: "0",
          }),
        ],
      });
      const view = new EditorView({ state, parent: containerRef.current });
      viewRef.current = view;
      return () => {
        view.destroy();
        viewRef.current = null;
      };
    }, [language, ariaLabel]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) {
        return;
      }
      const current = view.state.doc.toString();
      if (current !== value) {
        view.dispatch({
          changes: { from: 0, to: current.length, insert: value },
        });
      }
    }, [value]);

    return <div ref={containerRef} className={className} />;
  },
);
