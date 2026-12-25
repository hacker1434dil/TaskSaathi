import { useEffect, useRef, useState } from 'react';
import { Mic, Square, X } from 'lucide-react';

interface VoiceRecorderButtonProps {
  onRecordingComplete: (audioBlob: Blob, durationSeconds?: number) => void;
  onError: (msg: string) => void;
  disabled?: boolean;
  compact?: boolean;
}

const MAX_RECORD_SECONDS = 30;

export function VoiceRecorderButton({
  onRecordingComplete,
  onError,
  disabled = false,
  compact = false,
}: VoiceRecorderButtonProps) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const canceledRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number | null>(null);

  const stopStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  };

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearTimer();
      stopStream();
    };
  }, []);

  const stopRecording = (cancel = false) => {
    canceledRef.current = cancel;
    clearTimer();
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    } else {
      stopStream();
      setRecording(false);
      setElapsed(0);
    }
  };

  const startRecording = async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      onError('Audio recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      canceledRef.current = false;

      const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const chosenType = preferredTypes.find((t) =>
        typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)
      );

      const recorder = chosenType ? new MediaRecorder(stream, { mimeType: chosenType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const wasCanceled = canceledRef.current;
        const mime = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mime });
        const recordedDuration =
          startedAtRef.current !== null
            ? Number(Math.min(MAX_RECORD_SECONDS, Math.max(0.1, (Date.now() - startedAtRef.current) / 1000)).toFixed(2))
            : undefined;
        startedAtRef.current = null;
        chunksRef.current = [];
        stopStream();
        setRecording(false);
        setElapsed(0);
        if (!wasCanceled && blob.size > 0) {
          onRecordingComplete(blob, recordedDuration);
        }
      };

      recorder.start();
      setRecording(true);
      setElapsed(0);
      const startedAt = Date.now();
      startedAtRef.current = startedAt;
      timerRef.current = window.setInterval(() => {
        const secs = Math.floor((Date.now() - startedAt) / 1000);
        setElapsed(secs);
        if (secs >= MAX_RECORD_SECONDS) {
          stopRecording(false);
        }
      }, 250);
    } catch {
      stopStream();
      onError('Microphone permission was denied or unavailable.');
    }
  };

  if (recording) {
    return (
      <div className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300">
        <span className="font-mono text-xs font-semibold tabular-nums">
          {String(elapsed).padStart(2, '0')}s / {MAX_RECORD_SECONDS}s
        </span>
        <button
          type="button"
          onClick={() => stopRecording(false)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium whitespace-nowrap"
          aria-label="Stop and transcribe"
        >
          <Square className="w-3 h-3 fill-current" />
          Stop
        </button>
        <button
          type="button"
          onClick={() => stopRecording(true)}
          className="p-1 text-red-600 dark:text-red-300 hover:text-red-800 dark:hover:text-white"
          aria-label="Cancel recording"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={startRecording}
      disabled={disabled}
      aria-label="Record voice command"
      className={
        compact
          ? 'inline-flex items-center justify-center w-10 h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-violet-600 hover:text-violet-700 dark:hover:text-violet-400 transition-colors disabled:opacity-50 shrink-0'
          : 'inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-semibold transition-colors whitespace-nowrap disabled:opacity-50'
      }
    >
      <Mic className="w-4 h-4" />
      {!compact && <span>Start Voice Command</span>}
    </button>
  );
}
