import React, { useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import { X } from './Icons';

export default function AccountModal({ isOpen, onClose, user, onUserUpdated }) {
  const [email, setEmail] = useState(user?.email ?? '');
  const [password, setPassword] = useState('');
  const [passwordConfirmation, setPasswordConfirmation] = useState('');
  const [emailCurrentPassword, setEmailCurrentPassword] = useState('');
  const [passwordCurrentPassword, setPasswordCurrentPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setEmail(user?.email ?? '');
      setMessage('');
      setError('');
      setEmailCurrentPassword('');
      setPasswordCurrentPassword('');
      setPassword('');
      setPasswordConfirmation('');
    }
  }, [isOpen, user?.email]);

  if (!isOpen) return null;

  const handleEmailUpdate = async (event) => {
    event.preventDefault();
    setMessage('');
    setError('');
    setIsSubmitting(true);
    try {
      const result = await apiRequest('/auth/account', {
        method: 'PUT',
        body: JSON.stringify({ currentPassword: emailCurrentPassword, email: email.trim() })
      });
      onUserUpdated(result.user);
      setEmailCurrentPassword('');
      setMessage(result.message);
    } catch (updateError) {
      console.error('Errore aggiornamento email:', updateError);
      setError(updateError instanceof Error ? updateError.message : 'Non è stato possibile aggiornare l’email.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePasswordUpdate = async (event) => {
    event.preventDefault();
    setMessage('');
    setError('');
    if (password !== passwordConfirmation) {
      setError('Le password non coincidono.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await apiRequest('/auth/account', {
        method: 'PUT',
        body: JSON.stringify({ currentPassword: passwordCurrentPassword, password })
      });
      onUserUpdated(result.user);
      setPasswordCurrentPassword('');
      setPassword('');
      setPasswordConfirmation('');
      setMessage('Password aggiornata correttamente.');
    } catch (updateError) {
      console.error('Errore aggiornamento password:', updateError);
      setError(updateError instanceof Error ? updateError.message : 'Non è stato possibile aggiornare la password.');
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
        aria-labelledby="account-title"
        className="w-full max-w-md rounded-3xl border border-slate-700 bg-slate-900 p-6 shadow-2xl sm:p-8"
      >
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-cyan-400">Area personale</p>
            <h2 id="account-title" className="mt-1 text-2xl font-extrabold text-white">Gestisci account</h2>
            <p className="mt-1 text-sm text-slate-400">{user?.email}</p>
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

        <form onSubmit={handleEmailUpdate} className="space-y-3 border-b border-slate-800 pb-5">
          <h3 className="text-sm font-bold text-white">Cambia email</h3>
          <input
            type="email"
            autoComplete="email"
            maxLength={254}
            aria-label="Nuovo indirizzo email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-3 text-sm text-white outline-none focus:border-cyan-500"
          />
          <input
            type="password"
            autoComplete="current-password"
            aria-label="Password attuale per cambiare email"
            placeholder="Password attuale"
            value={emailCurrentPassword}
            onChange={(event) => setEmailCurrentPassword(event.target.value)}
            required
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-3 text-sm text-white outline-none focus:border-cyan-500"
          />
          <button
            type="submit"
            disabled={isSubmitting || email.trim().toLowerCase() === user?.email?.toLowerCase()}
            className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm font-bold text-white transition hover:border-cyan-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Aggiorna email
          </button>
        </form>

        <form onSubmit={handlePasswordUpdate} className="mt-5 space-y-3">
          <h3 className="text-sm font-bold text-white">Cambia password</h3>
          <input
            type="password"
            autoComplete="current-password"
            aria-label="Password attuale"
            placeholder="Password attuale"
            value={passwordCurrentPassword}
            onChange={(event) => setPasswordCurrentPassword(event.target.value)}
            required
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-3 text-sm text-white outline-none focus:border-cyan-500"
          />
          <input
            type="password"
            autoComplete="new-password"
            minLength={12}
            aria-label="Nuova password"
            placeholder="Nuova password (almeno 12 caratteri)"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-3 text-sm text-white outline-none focus:border-cyan-500"
          />
          <input
            type="password"
            autoComplete="new-password"
            minLength={12}
            aria-label="Conferma nuova password"
            placeholder="Conferma nuova password"
            value={passwordConfirmation}
            onChange={(event) => setPasswordConfirmation(event.target.value)}
            required
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-3 text-sm text-white outline-none focus:border-cyan-500"
          />
          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 py-3 text-sm font-extrabold text-slate-950 transition hover:from-cyan-400 hover:to-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSubmitting ? 'Attendi…' : 'Aggiorna password'}
          </button>
        </form>

        {error && (
          <p role="alert" className="mt-4 rounded-xl border border-rose-500/30 bg-rose-950/30 p-3 text-sm text-rose-200">
            {error}
          </p>
        )}
        {message && (
          <p role="status" className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-950/30 p-3 text-sm text-emerald-200">
            {message}
          </p>
        )}
      </section>
    </div>
  );
}
