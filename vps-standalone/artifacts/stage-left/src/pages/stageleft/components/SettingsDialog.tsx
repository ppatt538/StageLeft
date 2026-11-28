import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, LogOut, Key, Palette, RotateCcw, Save } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import type { DeskSession } from '@workspace/api-client-react';
import {
  getGetStageleftSettingsQueryKey, updateStageleftSettings, useGetStageleftSettings,
} from '@workspace/api-client-react';
import { THEME_OPTIONS, type Theme } from '../hooks/use-theme';
import { apiUrl, errorMessage } from '../hooks/use-api';

interface Props {
  open: boolean;
  onClose: () => void;
  session: DeskSession;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  onApiTokensOpen: () => void;
  onSignOut: () => Promise<void>;
}

function Row({ k, v, testId }: { k: string; v: React.ReactNode; testId: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5 border-b border-border/50 last:border-0">
      <span className="text-sm text-muted-foreground">{k}</span>
      <span className="text-sm font-medium text-foreground text-right" data-testid={testId}>{v}</span>
    </div>
  );
}

export function SettingsDialog({ open, onClose, session, theme, onThemeChange, onApiTokensOpen, onSignOut }: Props) {
  const queryClient = useQueryClient();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [systemPrompt, setSystemPrompt] = useState('');
  const [savingPrompt, setSavingPrompt] = useState(false);
  const [promptError, setPromptError] = useState<string | null>(null);
  const [promptSaved, setPromptSaved] = useState(false);
  const settingsQuery = useGetStageleftSettings({
    query: { enabled: open, staleTime: 0, refetchOnMount: 'always' },
  });

  useEffect(() => {
    if (open && settingsQuery.data) {
      setSystemPrompt(settingsQuery.data.systemPrompt);
      setPromptError(null);
      setPromptSaved(false);
    }
  }, [open, settingsQuery.data]);

  const savePrompt = async (value: string | null) => {
    setSavingPrompt(true); setPromptError(null); setPromptSaved(false);
    try {
      const result = await updateStageleftSettings({ systemPrompt: value });
      queryClient.setQueryData(getGetStageleftSettingsQueryKey(), result);
      setSystemPrompt(result.systemPrompt);
      setPromptSaved(true);
    } catch (err) {
      setPromptError(errorMessage(err, "Couldn't save the system prompt."));
    } finally { setSavingPrompt(false); }
  };

  const signOut = async () => {
    setSigningOut(true); setSignOutError(null);
    try { await onSignOut(); }
    catch (err) { setSignOutError(errorMessage(err, "Couldn't sign out. Check your connection and try again.")); }
    finally { setSigningOut(false); }
  };
  const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return 'Unknown'; } })();

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-2xl max-h-[90dvh] overflow-y-auto rounded-2xl">
        <DialogHeader>
          <DialogTitle className="tracking-tight">Settings</DialogTitle>
          <DialogDescription>This StageLeft desk runs on its own, separate from any other app.</DialogDescription>
        </DialogHeader>

        <div className="rounded-xl border border-border bg-card px-4">
          <Row k="Access" v={session.authMode === 'access-token' ? 'Private access token' : session.authMode} testId="text-auth-mode" />
          <Row k="Browser session" v="Expires after 7 days" testId="text-session-duration" />
          <Row k="AI capture" v={session.aiConfigured ? 'Configured' : 'Not configured'} testId="text-ai-status" />
          <Row k="Your time zone" v={tz} testId="text-timezone" />
          <Row k="API endpoint" v={<code className="font-mono text-xs">{apiUrl('/api/stageleft')}</code>} testId="text-api-base" />
        </div>

        {!session.aiConfigured && (
          <p className="text-xs text-muted-foreground leading-relaxed">
            Chat capture, web search and image reading need an AI provider configured on the server. Until then, use New card to capture by hand. Everything else works normally.
          </p>
        )}

        <section className="rounded-xl border border-border p-4 flex flex-col gap-3" aria-labelledby="system-prompt-title">
          <div>
            <h3 id="system-prompt-title" className="text-sm font-semibold">Default system prompt</h3>
            <p className="mt-1 text-xs text-muted-foreground leading-relaxed">
              Customize how AI handles captures and card actions. Live web research keeps its separate citation rules. Your version is saved to this desk and used on the next request; app-level response validation and safety checks stay in place.
            </p>
          </div>
          {settingsQuery.isLoading ? (
            <div className="min-h-48 flex items-center justify-center text-sm text-muted-foreground gap-2">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading prompt…
            </div>
          ) : settingsQuery.isError ? (
            <p role="alert" className="text-sm text-destructive">{errorMessage(settingsQuery.error, "Couldn't load the system prompt.")}</p>
          ) : (
            <>
              <textarea
                aria-label="Stage Left system prompt"
                data-testid="textarea-system-prompt"
                value={systemPrompt}
                onChange={(event) => { setSystemPrompt(event.target.value); setPromptSaved(false); }}
                maxLength={20000}
                rows={14}
                spellCheck={false}
                className="w-full min-h-64 resize-y rounded-xl border border-border bg-background px-3 py-2.5 text-xs leading-relaxed font-mono focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
              <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                <span>{settingsQuery.data?.customized ? 'Custom prompt saved' : 'Using the built-in default'}</span>
                <span>{systemPrompt.length.toLocaleString()} / 20,000</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void savePrompt(systemPrompt)}
                  disabled={savingPrompt || !systemPrompt.trim() || systemPrompt === settingsQuery.data?.systemPrompt}
                  data-testid="button-save-system-prompt"
                  className="h-9 px-3 rounded-lg bg-primary text-primary-foreground text-sm font-medium inline-flex items-center gap-2 disabled:opacity-50"
                >
                  {savingPrompt ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save prompt
                </button>
                <button
                  type="button"
                  onClick={() => void savePrompt(null)}
                  disabled={savingPrompt || !settingsQuery.data?.customized}
                  data-testid="button-reset-system-prompt"
                  className="h-9 px-3 rounded-lg border border-border text-sm font-medium inline-flex items-center gap-2 disabled:opacity-50"
                >
                  <RotateCcw className="h-4 w-4" /> Restore default
                </button>
                {promptSaved && <span role="status" className="text-xs text-emerald-700 dark:text-emerald-400">Prompt saved</span>}
              </div>
              {promptError && <p role="alert" className="text-sm text-destructive">{promptError}</p>}
            </>
          )}
        </section>

        <div className="flex flex-col gap-2">
          <section aria-labelledby="theme-options-title" className="rounded-xl border border-border p-4">
            <div className="flex items-center justify-between gap-3 mb-3">
              <h3 id="theme-options-title" className="text-sm font-semibold">Appearance</h3>
              <Palette className="h-4 w-4 text-muted-foreground" />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2" role="group" aria-label="Color theme">
              {THEME_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => onThemeChange(option.id)}
                  aria-pressed={theme === option.id}
                  data-testid={`button-theme-${option.id}`}
                  className={`min-h-16 rounded-xl border px-3 py-2 text-left transition-colors ${theme === option.id ? 'border-primary ring-2 ring-primary/25 bg-muted/50' : 'border-border hover:bg-muted/50'}`}
                >
                  <span className="flex items-center gap-1.5 mb-1.5" aria-hidden="true">
                    {option.swatches.map((color) => <span key={color} className="h-3.5 w-3.5 rounded-full border border-black/10" style={{ backgroundColor: color }} />)}
                  </span>
                  <span className="text-xs font-medium">{option.label}</span>
                </button>
              ))}
            </div>
          </section>
          <button onClick={() => { onClose(); onApiTokensOpen(); }} data-testid="button-settings-tokens" className="h-10 px-4 rounded-xl border border-border text-sm font-medium flex items-center gap-2 hover:bg-muted transition-colors">
            <Key className="h-4 w-4 text-muted-foreground" /> API access tokens
          </button>
          <button onClick={signOut} disabled={signingOut} data-testid="button-sign-out" className="h-10 px-4 rounded-xl border border-destructive/30 text-destructive text-sm font-medium flex items-center gap-2 hover:bg-destructive/10 transition-colors disabled:opacity-50">
            {signingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />} Sign out
          </button>
          {signOutError && <p role="alert" className="text-sm text-destructive">{signOutError}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
