import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import { useAtomValue, useSetAtom } from 'jotai';
import { ThemeVars } from '../../themes/ThemeVars';
import { UILabel } from '../UILabel';
import { UINumber } from '../UINumber';
import { NumberParam } from '../NumberParam';
import { clamp } from '@0b5vr/experimental';
import {
  deckACodeAtom,
  deckBCodeAtom,
  deckACueStatusAtom,
  deckBCueStatusAtom,
  deckASelectionAtom,
  deckBSelectionAtom,
  deckAScrollLineAtom,
  deckBScrollLineAtom,
  deckBPMAtom,
  deckTimeAtom,
} from '../../stores/atoms/deck';
import { midiParamsAtom } from '../../stores/atoms/midi';
import { StuffContext } from '../../StuffContext';
import { MIDIMAN } from '../../../MIDIManager';
import WavenerdDeck from '@0b5vr/wavenerd-deck';

// == styles =======================================================================================
const StyledUILabel = styled(UILabel)`
  color: ${ThemeVars.headerFg};
`;

const ConnectButton = styled.div<{ connected?: boolean }>`
  font: 14px 'Roboto Mono', monospace;
  line-height: 1.0;
  padding: 2px 6px;
  cursor: pointer;
  color: ${({ connected }) => connected ? ThemeVars.green : ThemeVars.error};

  &:hover {
    opacity: 0.8;
  }

  &:active {
    opacity: 0.6;
  }
`;

const Button = styled.div<{ disabled?: boolean; blink?: boolean }>`
  font: 14px 'Roboto Mono', monospace;
  line-height: 1.0;
  padding: 2px 6px;
  cursor: ${({ disabled }) => disabled ? 'default' : 'pointer'};
  color: ${({ disabled }) => disabled ? ThemeVars.gray : ThemeVars.headerFg};
  transition: color 0.05s ease-out;
  ${({ blink }) => blink && `color: ${ThemeVars.green};`}

  &:hover {
    opacity: ${({ disabled }) => disabled ? 1.0 : 0.8};
  }

  &:active {
    opacity: ${({ disabled }) => disabled ? 1.0 : 0.6};
  }
`;

const URLInput = styled.input`
  font: 10px 'Roboto Mono', monospace;
  line-height: 1.0;
  background: ${ThemeVars.inputBack};
  color: ${ThemeVars.inputFore};
  border: none;
  outline: none;
  width: 280px;
  padding: 2px 4px;
`;

const TickValue = styled(NumberParam)`
  font: 14px 'Roboto Mono', monospace;
  line-height: 1.0;
  min-width: 40px;
`;

const Column = styled.div`
  display: flex;
  flex-direction: column;
  text-align: center;
`;

const Root = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
`;

// == constants ====================================================================================
const BLOCK_SIZE = 128;

// == helpers ======================================================================================
function wsSend(ws: WebSocket | null, payload: unknown): void {
  if (ws == null || ws.readyState !== WebSocket.OPEN) { return; }
  ws.send(JSON.stringify(payload));
}

function seekTo(deck: WavenerdDeck, time: number): void {
  const d = deck as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const blocksForTime = Math.floor(time * deck.sampleRate / BLOCK_SIZE);
  d.__blockOffset = d.__bufferWriteBlocks - blocksForTime;
  deck.beatManager.reset();
  deck.applyCueImmediately();
  d.__emit('rewind');
}

// == components ===================================================================================
export function HeaderWebSocket({ className }: { className?: string }) {
  const [isConnected, setIsConnected] = useState(false);
  const [mode, setMode] = useState<'sender' | 'grabber'>('sender');
  const [url, setUrl] = useState('ws://localhost:8080');
  const [tickMs, setTickMs] = useState(300);
  const [grabberBlink, setGrabberBlink] = useState(false);
  const tickMsRef = useRef(300);
  const grabberBlinkTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const { hostDeck, deckA, deckB } = useContext(StuffContext)!;
  const prevGrabberCueA = useRef('none');
  const prevGrabberCueB = useRef('none');

  const deckACode = useAtomValue(deckACodeAtom);
  const deckBCode = useAtomValue(deckBCodeAtom);
  const deckACueStatus = useAtomValue(deckACueStatusAtom);
  const deckBCueStatus = useAtomValue(deckBCueStatusAtom);
  const deckASelection = useAtomValue(deckASelectionAtom);
  const deckBSelection = useAtomValue(deckBSelectionAtom);
  const deckAScrollLine = useAtomValue(deckAScrollLineAtom);
  const deckBScrollLine = useAtomValue(deckBScrollLineAtom);
  const bpm = useAtomValue(deckBPMAtom);
  const time = useAtomValue(deckTimeAtom);
  const midiParams = useAtomValue(midiParamsAtom);

  const setDeckACode = useSetAtom(deckACodeAtom);
  const setDeckBCode = useSetAtom(deckBCodeAtom);
  const setDeckACueStatus = useSetAtom(deckACueStatusAtom);
  const setDeckBCueStatus = useSetAtom(deckBCueStatusAtom);
  const setDeckASelection = useSetAtom(deckASelectionAtom);
  const setDeckBSelection = useSetAtom(deckBSelectionAtom);
  const setDeckAScrollLine = useSetAtom(deckAScrollLineAtom);
  const setDeckBScrollLine = useSetAtom(deckBScrollLineAtom);

  // -- sender: keep a ref with the latest state snapshot -------------------------------------------
  const senderDataRef = useRef({
    shaderCode: { deckA: deckACode, deckB: deckBCode },
    cueStatus: { deckA: deckACueStatus, deckB: deckBCueStatus },
    selection: { deckA: deckASelection, deckB: deckBSelection },
    scrollLine: { deckA: deckAScrollLine, deckB: deckBScrollLine },
    bpm,
    time,
    midiParams,
  });

  useEffect(() => {
    senderDataRef.current = {
      shaderCode: { deckA: deckACode, deckB: deckBCode },
      cueStatus: { deckA: deckACueStatus, deckB: deckBCueStatus },
      selection: { deckA: deckASelection, deckB: deckBSelection },
      scrollLine: { deckA: deckAScrollLine, deckB: deckBScrollLine },
      bpm,
      time,
      midiParams,
    };
  }, [deckACode, deckBCode, deckACueStatus, deckBCueStatus, deckASelection, deckBSelection, deckAScrollLine, deckBScrollLine, bpm, time, midiParams]);

  // -- sender: send unified state at tick interval --------------------------------------------------
  useEffect(() => {
    if (!isConnected || mode !== 'sender') { return; }

    const interval = setInterval(() => {
      wsSend(wsRef.current, senderDataRef.current);
    }, tickMsRef.current);

    return () => clearInterval(interval);
  }, [isConnected, mode, tickMs]);

  // -- grabber: apply received state ---------------------------------------------------------------
  const grabberFirstMessage = useRef(true);

  useEffect(() => {
    const ws = wsRef.current;
    if (!isConnected || mode !== 'grabber' || ws == null) { return; }

    grabberFirstMessage.current = true;
    prevGrabberCueA.current = 'none';
    prevGrabberCueB.current = 'none';

    ws.onmessage = (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);

        setGrabberBlink(true);
        if (grabberBlinkTimer.current) { clearTimeout(grabberBlinkTimer.current); }
        grabberBlinkTimer.current = setTimeout(() => setGrabberBlink(false), 80);

        const isFirst = grabberFirstMessage.current;
        grabberFirstMessage.current = false;

        if (data.shaderCode) {
          if (data.shaderCode.deckA != null) { setDeckACode(data.shaderCode.deckA); }
          if (data.shaderCode.deckB != null) { setDeckBCode(data.shaderCode.deckB); }
        }

        if (isFirst) {
          const targetTime = data.time ?? 0;
          seekTo(hostDeck, targetTime);

          const codeA = data.shaderCode?.deckA;
          const codeB = data.shaderCode?.deckB;
          if (codeA != null) { deckA.compile(codeA).then(() => deckA.applyCueImmediately()); }
          if (codeB != null) { deckB.compile(codeB).then(() => deckB.applyCueImmediately()); }
        }

        if (data.cueStatus) {
          if (data.cueStatus.deckA != null) {
            if (!isFirst && data.cueStatus.deckA !== 'none' && prevGrabberCueA.current === 'none') {
              const code = data.shaderCode?.deckA;
              if (code != null) {
                deckA.compile(code).then(() => deckA.applyCueImmediately());
              }
            }
            prevGrabberCueA.current = data.cueStatus.deckA;
            setDeckACueStatus(data.cueStatus.deckA);
          }

          if (data.cueStatus.deckB != null) {
            if (!isFirst && data.cueStatus.deckB !== 'none' && prevGrabberCueB.current === 'none') {
              const code = data.shaderCode?.deckB;
              if (code != null) {
                deckB.compile(code).then(() => deckB.applyCueImmediately());
              }
            }
            prevGrabberCueB.current = data.cueStatus.deckB;
            setDeckBCueStatus(data.cueStatus.deckB);
          }
        }

        if (data.selection) {
          if (data.selection.deckA != null) { setDeckASelection(data.selection.deckA); }
          if (data.selection.deckB != null) { setDeckBSelection(data.selection.deckB); }
        }

        if (data.scrollLine) {
          if (data.scrollLine.deckA != null) { setDeckAScrollLine(data.scrollLine.deckA); }
          if (data.scrollLine.deckB != null) { setDeckBScrollLine(data.scrollLine.deckB); }
        }

        if (data.bpm != null) {
          hostDeck.bpm = data.bpm;
        }

        if (data.midiParams != null) {
          for (const [paramKey, value] of Object.entries(data.midiParams)) {
            MIDIMAN.setValue(paramKey, value as number);
          }
        }
      } catch {
        // ignore malformed messages
      }
    };

    return () => {
      ws.onmessage = () => {};
    };
  }, [isConnected, mode, hostDeck, setDeckACode, setDeckBCode, setDeckACueStatus, setDeckBCueStatus, setDeckASelection, setDeckBSelection, setDeckAScrollLine, setDeckBScrollLine]);

  // -- handlers -----------------------------------------------------------------------------------
  const handleConnect = useCallback(() => {
    if (isConnected) {
      wsRef.current?.close();
      wsRef.current = null;
      setIsConnected(false);
    } else {
      try {
        const ws = new WebSocket(url);

        ws.onopen = () => {
          setIsConnected(true);
        };

        ws.onmessage = () => {
          // onmessage is replaced by the grabber effect when in grabber mode
        };

        ws.onclose = () => {
          setIsConnected(false);
          wsRef.current = null;
        };

        ws.onerror = () => {
          setIsConnected(false);
          wsRef.current = null;
        };

        wsRef.current = ws;
      } catch {
        setIsConnected(false);
      }
    }
  }, [isConnected, url]);

  const handleToggleMode = useCallback(() => {
    if (isConnected) { return; }
    setMode((prev) => prev === 'sender' ? 'grabber' : 'sender');
  }, [isConnected]);

  const handleURLChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setUrl(e.target.value);
  }, []);

  const handleTickChange = useCallback((value: number) => {
    const clamped = clamp(Math.round(value), 10, 1000);
    setTickMs(clamped);
    tickMsRef.current = clamped;
  }, []);

  return (
    <Root
      className={className}
      data-stalker="WebSocket&#10;Connect to a WebSocket server as Sender or Grabber"
    >
      <Column>
        <StyledUILabel text="WS" />
        <ConnectButton
          connected={isConnected}
          onClick={handleConnect}
          data-stalker={isConnected ? 'Disconnect from WebSocket' : 'Connect to WebSocket'}
        >
          {isConnected ? 'ON' : 'OFF'}
        </ConnectButton>
      </Column>

      <Column>
        <StyledUILabel text="MODE" />
        <Button
          disabled={isConnected}
          blink={grabberBlink && mode === 'grabber'}
          onClick={handleToggleMode}
          data-stalker={isConnected ? 'Disconnect to change mode' : `Mode: ${mode}\nClick to toggle`}
        >
          {mode === 'sender' ? 'SND' : 'GRB'}
        </Button>
      </Column>

      <Column>
        <StyledUILabel text="URL" />
        <URLInput
          value={url}
          onChange={handleURLChange}
          disabled={isConnected}
          data-stalker="WebSocket server URL"
        />
      </Column>

      <Column>
        <StyledUILabel text="TICK" />
        <TickValue
          type="int"
          value={tickMs}
          onChange={handleTickChange}
          deltaCoarse={10}
          deltaFine={1}
        >
          <UINumber
            text={tickMs.toString().padStart(4, ' ') + 'ms'}
            activeColor={ThemeVars.headerFg}
            inactiveColor={ThemeVars.gray}
          />
        </TickValue>
      </Column>
    </Root>
  );
}
