import { useState, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, Lock, ServerCog, RotateCw, Copy, Download, ShieldCheck, Sparkles } from 'lucide-react';
import type { DeskSession, GeneratedDeskSession } from '@workspace/api-client-react';
import {
  useGetStageleftSession, getGetStageleftSessionQueryKey, loginStageleft, setupStageleft,
  generateStageleftAccess, logoutStageleft, errorMessage,
} from './hooks/use-api';
import { useTheme } from './hooks/use-theme';
import { DeskPage } from './DeskPage';

export const CREDENTIAL_LABEL = 'access token';

function Shell({ children }: { children: React.ReactNode }) {
  useTheme();
  return (
    <div className="min-h-[100dvh] bg-background text-foreground flex flex-col font-sans">
      <header className="h-12 md:h-14 flex items-center px-4 md:px-6 border-b border-border/60">
        <div className="font-bold text-[17px] md:text-lg tracking-[-0.4px]">StageLeft</div>
      </header>
      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-sm">{children}</div>
      </main>
    </div>
  );
}

function SignIn({ onSignedIn }: { onSignedIn: (s: DeskSession) => void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) return;
    setBusy(true); setError(null);
    try {
      const s = await loginStageleft({ password });
      if (!s.authenticated) { setError(`That ${CREDENTIAL_LABEL} did not work.`); return; }
      setPassword('');
      onSignedIn(s);
    } catch (err) {
      const status = (err as { status?: number }).status;
      setError(status === 401 || status === 403 ? `That ${CREDENTIAL_LABEL} did not work.` : status === 429 ? 'Too many attempts. Wait a moment and try again.' : errorMessage(err, 'Could not reach the server.'));
    } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="bg-card border border-border/60 rounded-2xl shadow-sm p-6 flex flex-col gap-4">
      <div className="text-muted-foreground/60"><Lock className="w-8 h-8" strokeWidth={1.5} /></div>
      <div>
        <h1 className="font-semibold text-lg mb-1">Your desk is locked</h1>
        <p className="text-sm text-muted-foreground leading-relaxed">Enter the Stage Left access token generated on your VPS. This device will receive a secure seven-day session.</p>
      </div>
      <input
        type="password" autoFocus autoComplete="current-password" value={password}
        aria-label="Stage Left access token"
        onChange={(e) => setPassword(e.target.value)} placeholder={CREDENTIAL_LABEL.charAt(0).toUpperCase() + CREDENTIAL_LABEL.slice(1)} maxLength={1024}
        data-testid="input-password"
        className="w-full h-11 px-4 rounded-full bg-background border border-border text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
      />
      {error && <p role="alert" className="text-sm text-destructive" data-testid="text-login-error">{error}</p>}
      <button type="submit" disabled={busy || !password} data-testid="button-sign-in"
        className="h-11 rounded-full bg-primary text-primary-foreground text-sm font-medium disabled:opacity-50 inline-flex items-center justify-center gap-2">
        {busy && <Loader2 className="h-4 w-4 animate-spin" />} Open desk
      </button>
    </form>
  );
}

function NotConfigured({ onConfigured }: { onConfigured: (session: DeskSession) => void }) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generated, setGenerated] = useState<string | null>(null);
  const [generatedSession, setGeneratedSession] = useState<DeskSession | null>(null);
  const [copied, setCopied] = useState(false);

  const submitToken = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!token) return;
    setBusy(true); setError(null);
    try {
      const result = await setupStageleft({ password: token });
      setToken('');
      onConfigured(result);
    } catch (err) {
      setError(errorMessage(err, 'Could not set up private access.'));
    } finally { setBusy(false); }
  };

  const generateToken = async () => {
    setBusy(true); setError(null);
    try {
      const result = await generateStageleftAccess() as GeneratedDeskSession;
      setGenerated(result.accessToken);
      setGeneratedSession(result);
    } catch (err) {
      setError(errorMessage(err, 'Could not generate access for this preview.'));
    } finally { setBusy(false); }
  };

  const downloadToken = () => {
    if (!generated) return;
    const blob = new Blob([`${generated}\n`], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = 'stageleft-preview-token.txt';
    anchor.click(); URL.revokeObjectURL(url);
  };

  if (generated) {
    return (
      <div className="bg-card border border-border/60 rounded-2xl shadow-sm p-6 flex flex-col gap-4">
        <div className="text-primary"><ShieldCheck className="w-8 h-8" strokeWidth={1.5} /></div>
        <div>
          <h1 className="font-semibold text-lg">Save your preview token</h1>
          <p className="mt-1 text-sm text-muted-foreground leading-relaxed">This token is only for this Replit preview. It is shown once. Save it before leaving this page.</p>
        </div>
        <input readOnly value={generated} aria-label="Generated Stage Left preview token" onFocus={(event) => event.currentTarget.select()}
          className="w-full h-11 px-3 rounded-xl bg-muted border border-border font-mono text-xs focus:outline-none focus:ring-2 focus:ring-primary/20" />
        <div className="flex gap-2">
          <button type="button" onClick={() => { void navigator.clipboard.writeText(generated).then(() => setCopied(true)).catch(() => setError('Clipboard access was blocked. Select the token and copy it manually.')); }}
            className="flex-1 h-10 rounded-full bg-primary text-primary-foreground text-sm font-medium inline-flex items-center justify-center gap-2">
            <Copy className="h-4 w-4" />{copied ? 'Copied' : 'Copy token'}
          </button>
          <button type="button" onClick={downloadToken} className="h-10 px-4 rounded-full border border-border text-sm font-medium inline-flex items-center justify-center gap-2">
            <Download className="h-4 w-4" />Save file
          </button>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <button type="button" onClick={() => generatedSession && onConfigured(generatedSession)}
          disabled={!generatedSession}
          className="self-start text-sm text-primary hover:underline">Continue to your desk</button>
      </div>
    );
  }

  return (
    <div className="bg-card border border-border/60 rounded-2xl shadow-sm p-6 flex flex-col gap-4" data-testid="status-not-configured">
      <div className="text-muted-foreground/60"><ServerCog className="w-8 h-8" strokeWidth={1.5} /></div>
      <div>
        <h1 className="font-semibold text-lg">Set up this private preview</h1>
        <p className="mt-1 text-sm text-muted-foreground leading-relaxed">You can paste a fresh Stage Left token here, or generate one just for this preview. This does not change the VPS app.</p>
      </div>
      <button type="button" onClick={generateToken} disabled={busy}
        className="h-11 rounded-full bg-primary text-primary-foreground text-sm font-medium disabled:opacity-50 inline-flex items-center justify-center gap-2">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Generate a preview token
      </button>
      <div className="flex items-center gap-3 text-xs text-muted-foreground"><span className="h-px flex-1 bg-border" /><span>or paste an existing token</span><span className="h-px flex-1 bg-border" /></div>
      <form onSubmit={submitToken} className="flex flex-col gap-3">
        <label htmlFor="preview-access-token" className="text-sm font-medium">Stage Left access token</label>
        <input id="preview-access-token" type="password" autoComplete="off" value={token} onChange={(event) => setToken(event.target.value)}
          placeholder="Paste a fresh 43-character token" maxLength={1024} data-testid="input-preview-token"
          className="w-full h-11 px-4 rounded-full bg-background border border-border text-sm font-mono focus:outline-none focus:ring-2 focus:ring-primary/20" />
        <button type="submit" disabled={busy || !token}
          className="h-10 rounded-full border border-border text-sm font-medium disabled:opacity-50">
          {busy ? 'Setting up…' : 'Use this token'}
        </button>
      </form>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <p className="text-xs text-muted-foreground/80 leading-relaxed">Only this preview is configured. A token posted in chat should not be reused; generate a new one.</p>
      <button onClick={() => window.location.reload()} className="self-start inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline" data-testid="button-reload">
        <RotateCw className="h-3.5 w-3.5" /> Reload status
      </button>
    </div>
  );
}

export function SessionGate() {
  const queryClient = useQueryClient();
  const { data: session, isLoading, isError, refetch } = useGetStageleftSession({
    query: {
      queryKey: getGetStageleftSessionQueryKey(), retry: 1, staleTime: 30_000,
      refetchInterval: (query) => query.state.data?.configured ? 60_000 : false,
    },
  });

  useEffect(() => {
    const isSession = (key: readonly unknown[]) => JSON.stringify(key) === JSON.stringify(getGetStageleftSessionQueryKey());
    if (session && !session.authenticated) {
      void queryClient.cancelQueries({ predicate: (q) => !isSession(q.queryKey) });
      queryClient.removeQueries({ predicate: (q) => !isSession(q.queryKey) });
    }
    // Return to sign-in promptly after a revoked/expired session, rather than
    // leaving stale cards visible until the next status poll.
    const check = (error: unknown) => {
      if ((error as { status?: number } | null)?.status === 401) void refetch();
    };
    const stopQueries = queryClient.getQueryCache().subscribe((event) => {
      if (event.type === 'updated' && event.action.type === 'error' && !isSession(event.query.queryKey)) check(event.query.state.error);
    });
    const stopMutations = queryClient.getMutationCache().subscribe((event) => {
      if (event.type === 'updated' && event.action.type === 'error') check(event.mutation.state.error);
    });
    return () => { stopQueries(); stopMutations(); };
  }, [session?.authenticated, queryClient, refetch]);

  const handleSignedIn = (s: DeskSession) => {
    const { accessToken: _oneTimeToken, ...sessionData } = s as DeskSession & { accessToken?: string };
    queryClient.setQueryData(getGetStageleftSessionQueryKey(), sessionData);
  };

  const handleSignOut = async () => {
    await logoutStageleft();
    queryClient.clear();
    queryClient.setQueryData(getGetStageleftSessionQueryKey(), {
      authenticated: false, configured: true, authMode: session?.authMode ?? 'access-token', aiConfigured: session?.aiConfigured ?? false,
    });
  };

  if (isLoading) {
    return <Shell><div className="flex justify-center text-muted-foreground"><Loader2 className="h-6 w-6 animate-spin" /></div></Shell>;
  }
  if (isError || !session) {
    return (
      <Shell>
        <div className="bg-card border border-border/60 rounded-2xl shadow-sm p-6 flex flex-col gap-3" data-testid="status-session-error">
          <h1 className="font-semibold text-lg">Can't reach StageLeft</h1>
          <p className="text-sm text-muted-foreground">The server didn't answer. Check your connection and try again.</p>
          <button onClick={() => refetch()} className="self-start inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline" data-testid="button-retry-session">
            <RotateCw className="h-3.5 w-3.5" /> Try again
          </button>
        </div>
      </Shell>
    );
  }
  if (session.authenticated) return <DeskPage session={session} onSignOut={handleSignOut} />;
  if (!session.configured) return <Shell><NotConfigured onConfigured={handleSignedIn} /></Shell>;
  return <Shell><SignIn onSignedIn={handleSignedIn} /></Shell>;
}
