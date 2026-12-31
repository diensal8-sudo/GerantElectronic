import React, { useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import { X } from './Icons';

export default function AuthModal({
  isOpen,
  onClose,
  isApiConfigured,
  resetToken,
  onAuthenticated,
  onResetComplete
}) {
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirmation, setPasswordConfirmation] = useState('');
  const [fullName, setFullName] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) setMode(resetToken ? 'reset' : 'login');
  }, [isOpen, resetToken]);

  if (!isOpen) return null;

  const handleModeChange = (nextMode) => {
    setMode(nextMode);
    setMessage('');
    setError('');
    setPassword('');
    setPasswordConfirmation('');
  };

  const handleResendVerification = async () => {
    setMessage('');
    setError('');
    setIsSubmitting(true);
    try {
      const result = await apiRequest('/auth/resend-verification', {
        method: 'POST',
        body: JSON.stringify({ email })
      });
      setMessage(result.message);
    } catch (requestError) {
      console.error('Errore reinvio email di conferma:', requestError);
      setError(requestError instanceof Error ? requestError.message : 'Non è stato possibile inviare l’email.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setMessage('');
    setError('');

    if (!isApiConfigured) {
      setError('Il server account non è configurato. Completa le variabili Turso nel file .env.');
      return;
    }

    if (mode === 'reset' && password !== passwordConfirmation) {
      setError('Le password non coincidono.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (mode === 'register') {
        const result = await apiRequest('/auth/register', {
          method: 'POST',
          body: JSON.stringify({ email, password, fullName })
        });
        setPassword('');
        setMode('login');
        setMessage(result.message);
      } else if (mode === 'forgot') {
        const result = await apiRequest('/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email })
        });
        setMessage(result.message);
      } else if (mode === 'reset') {
        await apiRequest('/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ token: resetToken, password })
        });
        setPassword('');
        setPasswordConfirmation('');
        onResetComplete();
        setMessage('Password aggiornata. Accedi con la nuova password.');
        setMode('login');
      } else {
        const result = await apiRequest('/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password })
        });
        onAuthenticated(result.user);
        onClose();
      }
    } catch (authError) {
      console.error('Errore autenticazione:', authError);
      setError(
        authError instanceof Error
          ? authError.message
          : 'Non è stato possibile completare l’accesso. Riprova.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-black/80 p-4 backdrop-blur-md"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-title"
        className="w-full max-w-md rounded-3xl border border-slate-700 bg-slate-900 p-6 shadow-2xl sm:p-8"
      >
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-cyan-400">Area personale</p>
            <h2 id="auth-title" className="mt-1 text-2xl font-extrabold text-white">
              {mode === 'login' ? 'Accedi' : mode === 'register' ? 'Crea un account' : mode === 'forgot' ? 'Recupera password' : 'Imposta nuova password'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi"
            className="rounded-xl p-2 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {!isApiConfigured && (
          <p className="mb-5 rounded-xl border border-amber-500/30 bg-amber-950/30 p-3 text-sm leading-relaxed text-amber-100">
            Il database Turso non è ancora configurato sul server. Aggiungi URL e token Turso nel file .env e riavvia il progetto.
          </p>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && (
            <div>
              <label htmlFor="auth-name" className="mb-1 block text-xs font-semibold text-slate-300">
                Nome
              </label>
              <input
                id="auth-name"
                type="text"
                autoComplete="name"
                maxLength={100}
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                required
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-3 text-sm text-white outline-none focus:border-cyan-500"
              />
            </div>
          )}

          {mode !== 'reset' && (
            <div>
              <label htmlFor="auth-email" className="mb-1 block text-xs font-semibold text-slate-300">
                Email
              </label>
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                maxLength={254}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-3 text-sm text-white outline-none focus:border-cyan-500"
              />
            </div>
          )}

          {(mode === 'login' || mode === 'register' || mode === 'reset') && (
            <div>
              <label htmlFor="auth-password" className="mb-1 block text-xs font-semibold text-slate-300">
                Password {mode !== 'login' && '(almeno 12 caratteri)'}
              </label>
              <input
                id="auth-password"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                minLength={12}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-3 text-sm text-white outline-none focus:border-cyan-500"
              />
            </div>
          )}

          {mode === 'reset' && (
            <div>
              <label htmlFor="auth-password-confirm" className="mb-1 block text-xs font-semibold text-slate-300">
                Conferma password
              </label>
              <input
                id="auth-password-confirm"
                type="password"
                autoComplete="new-password"
                minLength={12}
                value={passwordConfirmation}
                onChange={(event) => setPasswordConfirmation(event.target.value)}
                required
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-3 text-sm text-white outline-none focus:border-cyan-500"
              />
            </div>
          )}

          {error && (
            <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-3 text-sm text-rose-200">
              {error}
            </p>
          )}
          {message && (
            <p role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-950/30 p-3 text-sm text-emerald-200">
              {message}
            </p>
          )}

          <button
            type="submit"
            disabled={!isApiConfigured || isSubmitting}
            className="w-full rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 py-3 text-sm font-extrabold text-slate-950 transition hover:from-cyan-400 hover:to-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSubmitting
              ? 'Attendi…'
              : mode === 'login'
                ? 'Accedi'
                : mode === 'register'
                  ? 'Registrati'
                  : mode === 'forgot'
                    ? 'Invia link di recupero'
                    : 'Aggiorna password'}
          </button>
        </form>

        {mode === 'login' && (
          <div className="mt-4 space-y-3">
            <button
              type="button"
              onClick={() => handleModeChange('forgot')}
              className="block w-full text-center text-sm font-semibold text-cyan-400 hover:text-cyan-300"
            >
              Password dimenticata?
            </button>
            {email.trim() && (
              <button
                type="button"
                onClick={handleResendVerification}
                disabled={!isApiConfigured || isSubmitting}
                className="block w-full text-center text-sm font-semibold text-slate-400 hover:text-cyan-300 disabled:opacity-50"
              >
                Reinvia email di conferma
              </button>
            )}
          </div>
        )}

        {(mode === 'login' || mode === 'register') && (
          <p className="mt-5 text-center text-sm text-slate-400">
            {mode === 'login' ? 'Non hai un account?' : 'Hai già un account?'}{' '}
            <button
              type="button"
              onClick={() => handleModeChange(mode === 'login' ? 'register' : 'login')}
              className="font-bold text-cyan-400 hover:text-cyan-300"
            >
              {mode === 'login' ? 'Registrati' : 'Accedi'}
            </button>
          </p>
        )}

        {(mode === 'forgot' || mode === 'reset') && (
          <button
            type="button"
            onClick={() => handleModeChange('login')}
            className="mt-5 block w-full text-center text-sm font-semibold text-cyan-400 hover:text-cyan-300"
          >
            Torna all’accesso
          </button>
        )}
      </section>
    </div>
  );
}
