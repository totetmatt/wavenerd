import { EditorView, KeyBinding, keymap } from '@codemirror/view';
import { defaultKeymap } from '@codemirror/commands';
import { cpp } from '@codemirror/lang-cpp';
import ReactCodeMirror, { Prec, ReactCodeMirrorRef } from '@uiw/react-codemirror';
import { forwardRef, useCallback, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import styled from 'styled-components';
import SimpleBar from 'simplebar-react';
import SimpleBarCore from 'simplebar-core';
import { backlayer } from '../codemirror/backlayer';
import { braceJumpKeymap } from '../codemirror/braceJumpKeymap';
import { ThemeVars } from '../themes/ThemeVars';
import { themes } from '../themes/themes';
import { useSettings } from '../stores/hooks/useSettings';
import { PrimitiveAtom, useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useAtomCallback } from 'jotai/utils';
import { createCMTheme } from '../codemirror/createCMTheme';
import { createErrorlayer } from '../codemirror/createErrorlayer';
import { StuffContext } from '../StuffContext';

// == styles =======================================================================================
const StyledReactCodeMirror = styled(ReactCodeMirror)<{ guttersEnabled: boolean }>`
  height: 100%;

  .cm-gutters {
    display: ${({ guttersEnabled }) => guttersEnabled ? 'inherit' : 'none'};
  }
`;

const StyledSimpleBar = styled(SimpleBar)`
  width: 100%;
  height: 100%;

  .simplebar-content {
    min-height: 100%;
  }
`;

const DraggingOverlay = styled.div`
  display: 'block';
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
  background: ${ThemeVars.fore};
  opacity: 0.125;
  pointer-events: 'auto';
`;

const Root = styled.div`
  transform: translateZ(0);
`;

// == utils ========================================================================================
/** Ref: https://developer.mozilla.org/en-US/docs/Web/API/UI_Events/Keyboard_event_code_values */
const codeToKeyNameMap = new Map([
  ['Escape', 'Esc'],
  ['Minus', '-'],
  ['Equal', '='],
  ['BracketLeft', '['],
  ['BracketRight', ']'],
  ['Semicolon', ';'],
  ['Quote', '\''],
  ['Backquote', '`'],
  ['Backslash', '\\'],
  ['Comma', ','],
  ['Period', '.'],
  ['Slash', '/'],
  ['NumpadMultiply', '*'],
  ['NumpadSubtract', '-'],
  ['NumpadAdd', '+'],
  ['NumpadDecimal', '.'],
  ['IntlBackslash', '\\'],
  ['NumpadEqual', '='],
  ['NumpadComma', ','],
  ['NumpadEnter', 'Enter'],
  ['NumpadDivide', '/'],
  ['ArrowUp', '↑'],
  ['ArrowLeft', '←'],
  ['ArrowRight', '→'],
  ['ArrowDown', '↓'],
]);

const keysIgnoreSet = new Set([
  'Control',
  'Shift',
  'Alt',
  'Meta',
]);

function getKeyName(event: KeyboardEvent): string {
  if (codeToKeyNameMap.has(event.code)) {
    return codeToKeyNameMap.get(event.code)!;
  }

  if (event.code.startsWith('Key') || event.code.startsWith('Digit') || event.code.startsWith('Numpad')) {
    return event.code.slice(-1);
  }

  return event.code;
}

function keyToLog(event: KeyboardEvent): string | null {
  if (keysIgnoreSet.has(event.key)) {
    return null;
  }

  let log = getKeyName(event);

  if (event.shiftKey) { log = 'Shift-' + log; }
  if (event.ctrlKey) { log = 'Ctrl-' + log; }
  if (event.metaKey) { log = 'Cmd-' + log; }
  if (event.altKey) { log = 'Alt-' + log; }

  return log;
}

// == component ====================================================================================
export const DeckEditor = forwardRef(({
  codeAtom,
  logsAtom,
  errorAtom,
  hasEditAtom,
  selectionAtom,
  scrollLineAtom,
  onCompile,
  onApply,
  onApplyImmediately,
  onBraceJump,
  memoryUpdateAtom,
  libraryOpeningAtom,
  className,
}: {
  codeAtom: PrimitiveAtom<string>;
  logsAtom: PrimitiveAtom<[ id: number, text: string ][]>;
  errorAtom: PrimitiveAtom<string | null>;
  hasEditAtom: PrimitiveAtom<boolean>;
  selectionAtom: PrimitiveAtom<{ anchor: number; head: number }>;
  scrollLineAtom: PrimitiveAtom<number>;
  onCompile: () => void;
  onApply: () => void;
  onApplyImmediately: () => void;
  onBraceJump?: (index: number) => void;
  memoryUpdateAtom: PrimitiveAtom<{ key: string; status: 'loaded' | 'loadfailed' | 'saved' } | null>;
  libraryOpeningAtom: PrimitiveAtom<boolean>;
  className?: string;
}, ref: React.Ref<{ focusEditor: () => void }>) => {
  const { storageManager } = useContext(StuffContext)!;

  const refCodeMirror = useRef<ReactCodeMirrorRef>(null);
  const refSimpleBar = useRef<SimpleBarCore | null>(null);
  const [simpleBarScrollEl, setSimpleBarScrollEl] = useState<HTMLElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [code, setCode] = useAtom(codeAtom);
  const setMemoryUpdate = useSetAtom(memoryUpdateAtom);
  const setLibraryOpening = useSetAtom(libraryOpeningAtom);
  const setHasEdit = useSetAtom(hasEditAtom);
  const setSelection = useSetAtom(selectionAtom);
  const selectionValue = useAtomValue(selectionAtom);
  const selectionRef = useRef({ anchor: 0, head: 0 });
  const setScrollLine = useSetAtom(scrollLineAtom);
  const scrollLineValue = useAtomValue(scrollLineAtom);
  const scrollLineRef = useRef(1);
  const scrollingExternallyRef = useRef(false);
  const themeString = useSettings('theme');
  const font = useSettings('editorFont');
  const fontVariantLigatures = useSettings('editorFontVariantLigatures');
  const guttersEnabled = useSettings('editorGuttersEnabled');

  useEffect(() => {
    const el = refSimpleBar.current?.getScrollElement() ?? null;
    setSimpleBarScrollEl(el);
  }, []);

  const theme = useMemo(() => {
    const theme = (themes[themeString] ?? themes['monokaiSharp']).theme;
    return createCMTheme(theme);
  }, [themeString]);

  const fontExtension = useMemo(() => {
    const theme = EditorView.theme({
      '.cm-scroller': {
        font,
        fontVariantLigatures,
      },
    });
    return [theme];
  }, [font, fontVariantLigatures]);

  // -- selection sync (editor → atom) --------------------------------------------------------------
  const selectionExtension = useMemo(() =>
    EditorView.updateListener.of((update) => {
      if (update.selectionSet) {
        const { anchor, head } = update.state.selection.main;
        const prev = selectionRef.current;
        if (anchor !== prev.anchor || head !== prev.head) {
          selectionRef.current = { anchor, head };
          setSelection({ anchor, head });
        }
      }
    }),
  [setSelection]);

  // -- selection sync (atom → editor) --------------------------------------------------------------
  useEffect(() => {
    const view = refCodeMirror.current?.view;
    if (!view) { return; }

    const prev = selectionRef.current;
    if (selectionValue.anchor === prev.anchor && selectionValue.head === prev.head) { return; }

    const docLength = view.state.doc.length;
    const anchor = Math.min(selectionValue.anchor, docLength);
    const head = Math.min(selectionValue.head, docLength);

    selectionRef.current = { anchor, head };
    view.dispatch({ selection: { anchor, head } });
  }, [selectionValue]);

  // -- scroll sync (editor → atom): read top line from SimpleBar scroll position -------------------
  useEffect(() => {
    if (!simpleBarScrollEl) { return; }

    const handleScroll = (): void => {
      if (scrollingExternallyRef.current) { return; }
      const view = refCodeMirror.current?.view;
      if (!view) { return; }
      const lineHeight = view.defaultLineHeight;
      const topLine = Math.max(1, Math.floor(simpleBarScrollEl.scrollTop / lineHeight) + 1);
      if (topLine !== scrollLineRef.current) {
        scrollLineRef.current = topLine;
        setScrollLine(topLine);
      }
    };

    simpleBarScrollEl.addEventListener('scroll', handleScroll, { passive: true });
    return () => simpleBarScrollEl.removeEventListener('scroll', handleScroll);
  }, [simpleBarScrollEl, setScrollLine]);

  // -- scroll sync (atom → editor): scroll SimpleBar so target line is at top ---------------------
  useEffect(() => {
    if (!simpleBarScrollEl) { return; }
    if (scrollLineValue === scrollLineRef.current) { return; }
    scrollLineRef.current = scrollLineValue;

    scrollingExternallyRef.current = true;

    requestAnimationFrame(() => {
      const view = refCodeMirror.current?.view;
      if (!view) {
        scrollingExternallyRef.current = false;
        return;
      }

      const lineHeight = view.defaultLineHeight;
      const targetTop = (scrollLineValue - 1) * lineHeight;
      simpleBarScrollEl.scrollTop = targetTop;

      requestAnimationFrame(() => { scrollingExternallyRef.current = false; });
    });
  }, [simpleBarScrollEl, scrollLineValue]);

  const addLog = useAtomCallback(useCallback((get, set, text: string) => {
    const logs = get(logsAtom);
    const id = (logs[0]?.[0] ?? 0) + 1;
    const log: [number, string] = [id, text];
    set(logsAtom, [log, ...logs].slice(0, 5));
  }, [logsAtom]));

  const handleLoadMemory = useCallback(async (key: string) => {
    const codeFile = await storageManager.getFile(`memories/${key}.glsl`);
    if (codeFile == null) {
      setMemoryUpdate({ key, status: 'loadfailed' });
      return;
    }

    const code = await codeFile.text();
    const to = refCodeMirror.current?.view?.state?.doc.length;
    refCodeMirror.current?.view?.dispatch(
      { changes: [
        { from: 0, to, insert: code },
      ] },
    );

    const headFile = await storageManager.getFile(`memories/${key}_head.txt`);
    const head = parseInt(await headFile?.text() ?? '0');
    const scrollEffect = EditorView.scrollIntoView(head, { y: 'center' });
    refCodeMirror.current?.view?.dispatch(
      { selection: { anchor: head, head } },
      { effects: scrollEffect },
    );

    setMemoryUpdate({ key, status: 'loaded' });
  }, [setMemoryUpdate]);

  const handleSaveMemory = useCallback(async (key: string) => {
    const head = refCodeMirror.current?.view?.state.selection.main.head ?? 0;
    await storageManager.save(`memories/${key}.glsl`, code);
    await storageManager.save(`memories/${key}_head.txt`, head.toString());

    setMemoryUpdate({ key, status: 'saved' });
  }, [code, setMemoryUpdate]);

  // -- keymap -------------------------------------------------------------------------------------
  const customKeymap: KeyBinding[] = useMemo(() => [
    {
      key: 'Mod-p',
      preventDefault: true,
      run: () => {
        setLibraryOpening(true);
        return false;
      },
    },
    {
      key: 'Mod-s',
      preventDefault: true,
      run: () => {
        onCompile();
        return false;
      },
    },
    {
      key: 'Mod-r',
      preventDefault: true,
      run: () => {
        onApply();
        return false;
      },
      shift: () => {
        onApplyImmediately();
        return false;
      },
    },
    ...[...Array(10)].flatMap((_, i) => [
      {
        key: `Mod-${i}`,
        preventDefault: true,
        run: () => {
          handleLoadMemory(i.toString());
          return true;
        },
        shift: () => {
          handleSaveMemory(i.toString());
          return false;
        },
      },
    ]),
    ...braceJumpKeymap({ onBraceJump }),
    ...defaultKeymap,
  ], [onCompile, onApply, onApplyImmediately, onBraceJump, setLibraryOpening, handleLoadMemory, handleSaveMemory]);

  // -- error layer --------------------------------------------------------------------------------
  const error = useAtomValue(errorAtom);
  const errorLines = useMemo(() => {
    if (error == null) {
      return [];
    }

    const lines: number[] = [];
    for (const match of error.matchAll(/ERROR: (\d+):(\d+)/g)) {
      lines.push(parseInt(match[2], 10));
    }

    return lines;
  }, [error]);
  const errorlayer = useMemo(() => createErrorlayer(errorLines), [errorLines]);

  // -- event handlers -----------------------------------------------------------------------------
  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      const log = keyToLog(event.nativeEvent);
      if (log) {
        addLog(log);
      }
    },
    [addLog],
  );

  const handleChange = useCallback(
    (value: string) => {
      setCode(value);
      setHasEdit(true);
    },
    [],
  );

  const handleFile = useCallback(
    (files: FileList) => {
      const file = files && files[0];
      if (file) {
        const reader = new FileReader();
        reader.onload = () => {
          const code = reader.result as string;
          setCode(code);
        };
        reader.readAsText(file);
      }
    },
    [],
  );

  const handleDragOver = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      event.stopPropagation();

      setIsDragging(true);
    },
    [],
  );

  const handleDragLeave = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      event.stopPropagation();

      setIsDragging(false);
    },
    [],
  );

  const handleDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      event.stopPropagation();

      setIsDragging(false);

      const files = event.dataTransfer.files;
      handleFile(files);
    },
    [handleFile],
  );

  // -- imperative handle --------------------------------------------------------------------------
  const focusEditor = useCallback(() => {
    refCodeMirror.current?.view?.focus();
  }, [refCodeMirror]);

  const jumpToLine = useCallback((line: number) => {
    const pos = refCodeMirror.current?.view?.state.doc.line(line).to;
    if (pos == null) {
      throw new Error('Unreachable. line is out of range');
    }

    const scrollEffect = EditorView.scrollIntoView(pos, { y: 'center' });

    refCodeMirror.current?.view?.dispatch(
      { selection: { anchor: pos, head: pos } },
      { effects: scrollEffect },
    );
  }, [refCodeMirror]);

  useImperativeHandle(
    ref,
    () => ({ focusEditor, jumpToLine }),
    [focusEditor, jumpToLine],
  );

  // -- component ----------------------------------------------------------------------------------
  return (
    <Root
      className={className}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <StyledSimpleBar ref={refSimpleBar}>
        <StyledReactCodeMirror
          ref={refCodeMirror}
          value={code}
          extensions={[
            cpp(),
            Prec.highest(keymap.of(customKeymap)),
            errorlayer,
            backlayer,
            selectionExtension,
          ]}
          theme={[
            theme.extensions,
            fontExtension,
          ]}
          guttersEnabled={guttersEnabled}
          onKeyDown={handleKeyDown}
          onChange={handleChange}
        />
      </StyledSimpleBar>
      {isDragging && <DraggingOverlay />}
    </Root>
  );
});
DeckEditor.displayName = 'DeckEditor';
