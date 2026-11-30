import { useState, useRef, useEffect, useCallback } from 'react';
import { Paperclip, ArrowUp, X, ImageIcon, Loader2, RotateCcw, Mic } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { useSendChat, uploadDeskImage, undoDeskChat, errorMessage } from '../hooks/use-api';
import { useSpeechRecognition } from '../hooks/use-speech-recognition';
import { joinDictation } from '../lib/dictation';
import { cn } from '@/lib/utils';

interface UploadedFile {
  id: string;
  url: string;
  filename: string;
  mime: string;
}

interface ChatComposerProps {
  onCardCreated?: () => void;
  /** Called when the assistant answered with a live web search (saved to history). */
  onSearchResult?: () => void;
  /** False when the server has no AI provider configured; chat is disabled with an explanation. */
  aiConfigured?: boolean;
  onNewCard?: () => void;
}

function browserTimeZone(): string | undefined {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; }
}

export function ChatComposer({ onCardCreated, onSearchResult, aiConfigured = true, onNewCard }: ChatComposerProps) {
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState<UploadedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [undoVisible, setUndoVisible] = useState(false);
  const [undoMessageId, setUndoMessageId] = useState<string | null>(null);
  const [undoing, setUndoing] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speechPrefixRef = useRef('');

  const { toast } = useToast();
  const sendChat = useSendChat();
  const {
    supported: speechSupported, listening, transcript, interimTranscript,
    start: startListening, stop: stopListening, cancel: cancelListening, error: speechError,
  } = useSpeechRecognition((result) => setText(joinDictation(speechPrefixRef.current, result)));

  useEffect(() => {
    if (!speechError) return;
    if (speechError === 'not-allowed' || speechError === 'service-not-allowed') {
      toast({ description: 'Microphone access denied. Check your browser settings.', variant: 'destructive', duration: 4000 });
    } else if (speechError !== 'no-speech' && speechError !== 'aborted') {
      toast({ description: 'Voice input stopped unexpectedly. Please try again.', variant: 'destructive', duration: 3000 });
    }
  }, [speechError, toast]);

  const adjustHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, []);

  useEffect(() => { adjustHeight(); }, [text, interimTranscript, adjustHeight]);

  const handleMicToggle = () => {
    if (listening) { stopListening(); }
    else { speechPrefixRef.current = text; startListening(); }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;
    e.target.value = '';
    const images = files.filter((f) => f.type.startsWith('image/'));
    if (images.length < files.length) toast({ description: 'Only image files are supported.', duration: 3000 });
    if (!images.length) return;

    setUploading(true);
    const uploaded: UploadedFile[] = [];
    for (const file of images) {
      try {
        if (file.size > 10 * 1024 * 1024) throw new Error('Images must be 10 MB or smaller.');
        const data: UploadedFile = await uploadDeskImage({ file });
        uploaded.push(data);
      } catch (err) {
        toast({ description: `Failed to upload "${file.name}". ${errorMessage(err, '')}`.trim(), variant: 'destructive', duration: 4000 });
      }
    }
    setAttachments((prev) => [...prev, ...uploaded]);
    setUploading(false);
    textareaRef.current?.focus();
  };

  const removeAttachment = (id: string) => setAttachments((prev) => prev.filter((a) => a.id !== id));

  const effectiveText = listening
    ? joinDictation(speechPrefixRef.current, transcript, interimTranscript) || text
    : text;
  const canSend = aiConfigured && (effectiveText.trim().length > 0 || attachments.length > 0) && !sendChat.isPending && !uploading;

  const handleSend = () => {
    if (!canSend) return;
    // Capture the displayed draft explicitly; ignore any late browser result
    // rather than repopulating the composer after it has been sent.
    if (listening) cancelListening();

    const submittedText = effectiveText.trim() || (attachments.length > 0
      ? `Attach image: ${attachments.map((a) => a.filename).join(', ')}`
      : '');
    const mediaIds = attachments.map((a) => a.id);

    setText('');
    setAttachments([]);

    sendChat.mutate(
      { data: { message: submittedText, mediaIds: mediaIds.length ? mediaIds : undefined, timeZone: browserTimeZone() } },
      {
        onSuccess: (response) => {
          const changed = response.objectsChanged ?? [];
          if (changed.length > 0 && response.undoMessageId) {
            if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
            setUndoMessageId(response.undoMessageId);
            setUndoVisible(true);
            undoTimerRef.current = setTimeout(() => { setUndoVisible(false); setUndoMessageId(null); }, 30_000);
          }
          if (response.message?.meta?.webSearch === true) {
            // Search answers (and search failures) live in history; show them there.
            onSearchResult?.();
            if (changed.length > 0) onCardCreated?.();
            return;
          }
          toast({ description: response.message?.content ?? 'Done.', duration: 3000 });
          onCardCreated?.();
        },
        onError: (err) => {
          toast({ description: errorMessage(err, 'Something went wrong. Try again.'), variant: 'destructive', duration: 3000 });
        },
      },
    );
  };

  const handleUndo = async () => {
    if (!undoMessageId || undoing) return;
    setUndoing(true);
    try {
      await undoDeskChat(undoMessageId);
      toast({ description: 'Changes reversed.', duration: 3000 });
      setUndoVisible(false);
      setUndoMessageId(null);
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
      onCardCreated?.();
    } catch {
      toast({ description: 'Could not undo. Try again.', variant: 'destructive', duration: 3000 });
    } finally {
      setUndoing(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); }
  };

  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    if (listening) cancelListening();
    setText(e.target.value);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files);
    if (!files.length) return;
    const dt = new DataTransfer();
    files.forEach((f) => dt.items.add(f));
    const fakeInput = document.createElement('input');
    fakeInput.type = 'file';
    fakeInput.multiple = true;
    Object.defineProperty(fakeInput, 'files', { value: dt.files });
    handleFileChange({ target: fakeInput } as unknown as React.ChangeEvent<HTMLInputElement>);
  };

  const composedSpeech = listening ? joinDictation(speechPrefixRef.current, transcript, interimTranscript) : '';
  const displayValue = listening ? composedSpeech || '' : text;
  const isShowingInterim = listening && !!interimTranscript;
  const placeholder = !aiConfigured ? 'AI capture unavailable. Use New card instead.' : listening ? 'Listening…' : attachments.length > 0 ? 'Add a note about this image...' : 'Tell StageLeft what to capture...';

  return (
    <div
      className="fixed bottom-0 left-0 right-0 z-40 bg-background/95 md:bg-background/80 backdrop-blur-xl border-t border-border/50 pb-safe"
      onDrop={handleDrop}
      onDragOver={(e) => e.preventDefault()}
    >
      {undoVisible && (
        <div className="flex items-center justify-center gap-3 py-2 text-sm text-muted-foreground border-b border-border/40 bg-muted/30">
          <span className="text-foreground/70">Card created</span>
          <button
            className={cn('inline-flex items-center gap-1.5 font-medium text-primary hover:underline transition-opacity', undoing && 'opacity-50 pointer-events-none')}
            onClick={handleUndo}
          >
            {undoing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
            Undo
          </button>
          <button className="text-muted-foreground/60 hover:text-muted-foreground ml-1" onClick={() => setUndoVisible(false)} aria-label="Dismiss">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {!aiConfigured && (
        <div data-testid="status-ai-unconfigured" className="flex items-center justify-center gap-2 px-4 py-2 text-xs text-muted-foreground border-b border-border/40 bg-muted/30 text-center">
          <span>AI capture is not configured on this server, so chat is off. Cards can still be created and edited by hand.</span>
          {onNewCard && (
            <button onClick={onNewCard} className="font-medium text-primary hover:underline whitespace-nowrap" data-testid="button-new-card-ai-notice">New card</button>
          )}
        </div>
      )}

      <div className="max-w-3xl mx-auto px-3 md:px-6 pt-2 md:pt-3 pb-2 md:pb-4 w-full flex flex-col gap-1.5 md:gap-2">
        {(attachments.length > 0 || uploading) && (
          <div className="flex gap-2 flex-wrap px-1">
            {attachments.map((att) => (
              <div key={att.id} className="relative group flex-shrink-0">
                <div className="w-16 h-16 rounded-xl overflow-hidden border border-border shadow-sm bg-muted">
                  {att.mime.startsWith('image/') ? (
                    <img src={att.url} alt={att.filename} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <ImageIcon className="w-6 h-6 text-muted-foreground" />
                    </div>
                  )}
                </div>
                <button
                  onClick={() => removeAttachment(att.id)}
                  className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-foreground text-background flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shadow"
                  title="Remove"
                >
                  <X className="w-3 h-3" />
                </button>
                <p className="text-[10px] text-muted-foreground mt-1 max-w-[64px] truncate text-center">{att.filename}</p>
              </div>
            ))}
            {uploading && (
              <div className="w-16 h-16 rounded-xl border border-border bg-muted flex items-center justify-center flex-shrink-0">
                <Loader2 className="w-5 h-5 text-muted-foreground animate-spin" />
              </div>
            )}
          </div>
        )}

        <div className="flex items-end gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/gif,image/webp"
            multiple
            className="hidden"
            onChange={handleFileChange}
          />

          <div className="flex items-center gap-0.5 flex-shrink-0">
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading || listening || !aiConfigured}
              className={cn('p-3 rounded-full transition-colors',
                (uploading || listening || !aiConfigured) ? 'text-muted-foreground/30 cursor-not-allowed' : 'text-muted-foreground hover:text-foreground hover:bg-black/5',
              )}
              title="Attach image"
            >
              {uploading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Paperclip className="h-5 w-5" />}
            </button>

            {speechSupported && aiConfigured && (
              <button
                onClick={handleMicToggle}
                title={listening ? 'Stop dictation' : 'Voice input — tap to start'}
                aria-label={listening ? 'Stop dictation' : 'Start dictation'}
                aria-pressed={listening}
                disabled={sendChat.isPending || uploading}
                data-testid="button-dictation"
                className={cn('p-3 rounded-full transition-colors flex-shrink-0',
                  listening ? 'text-red-500 hover:text-red-600 hover:bg-red-50' : 'text-muted-foreground hover:text-foreground hover:bg-black/5',
                )}
              >
                {listening ? (
                  <span className="relative flex h-5 w-5 items-center justify-center">
                    <span className="animate-ping absolute inline-flex h-3 w-3 rounded-full bg-red-400 opacity-70" />
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-red-500" />
                  </span>
                ) : (
                  <Mic className="h-5 w-5" />
                )}
              </button>
            )}
          </div>

          <div className={cn(
            'flex-1 relative bg-card shadow-sm border rounded-[24px] overflow-hidden flex items-end transition-all',
            listening ? 'border-red-300 ring-1 ring-red-200' : 'border-border/60 focus-within:ring-1 focus-within:ring-primary/30',
          )}>
            <textarea
              ref={textareaRef}
              value={displayValue}
              onChange={handleTextChange}
              onKeyDown={handleKeyDown}
              placeholder={placeholder}
              className={cn(
                'w-full bg-transparent resize-none outline-none max-h-[120px] py-3.5 pl-4 pr-12 text-sm placeholder:text-muted-foreground/70',
                isShowingInterim ? 'text-foreground/50 italic' : 'text-foreground',
              )}
              rows={1}
              disabled={sendChat.isPending || !aiConfigured}
              data-testid="input-chat"
            />
            <button
              onClick={handleSend}
              disabled={!canSend}
              className="absolute right-2 bottom-2 p-2 rounded-full bg-primary text-white disabled:opacity-0 disabled:scale-90 scale-100 transition-all shadow-sm"
            >
              <ArrowUp className="h-4 w-4" strokeWidth={3} />
            </button>
          </div>
        </div>
        {listening && (
          <p className="px-1 text-xs text-muted-foreground" role="status">
            Listening — tap the microphone to stop. Stops after about 5 seconds of silence. Review text before sending.
          </p>
        )}
      </div>
    </div>
  );
}
